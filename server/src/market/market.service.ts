import { BadRequestException, Injectable, Logger, NotFoundException, Optional } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { InjectRepository } from '@nestjs/typeorm';
import { In, Repository } from 'typeorm';
import { MarketOrder, OrderState } from './order.entity';
import { PriceWatch } from './price-watch.entity';
import { PriceHistory } from './price-history.entity';
import { MarketPrice } from './market-price.entity';
import { EsiService } from '../esi/esi.service';
import { AccessActor, CorpAccessService } from '../access/corp-access.service';
import { EveAccount } from '../common/entities/eve-account.entity';
import { EveAccountToken } from '../common/entities/eve-account-token.entity';
import { Diplomacy } from '../common/entities';
import { CharacterSkill } from '../common/entities/skill.entity';
import { CreateOrderDto, CreateWatchDto, ImportOrdersDto, ListOrdersDto } from './dto/market.dto';
import { UniverseService } from '../universe/universe.service';

const CHAR_ORDER_SCOPE = 'esi-markets.read_character_orders.v1';
const CORP_ORDER_SCOPE = 'esi-markets.read_corporation_orders.v1';
const STRUCTURE_ORDER_SCOPE = 'esi-markets.structure_markets.v1';

/** ESI 订单状态归一到挂单台账的三种本地状态 */
function normalizeOrderState(raw: any): OrderState {
  const s = String(raw?.state || '').toLowerCase();
  if (s === 'cancelled' || s === 'canceled') return 'cancelled';
  if (s === 'expired' || s === 'closed' || s === 'fulfilled') return 'closed';
  return 'open';
}

function fmtIsk(v: number): string {
  return Number(v || 0).toLocaleString('zh-CN', { maximumFractionDigits: 2 });
}

/** 按剩余挂单量加权的最优 5% 订单均价；空单簿返回 0 */
function weightedTop(orders: any[], ratio: number, descending: boolean): number {
  const sorted = [...orders].sort((a, b) =>
    descending ? Number(b.price) - Number(a.price) : Number(a.price) - Number(b.price));
  const picked = sorted.slice(0, Math.max(1, Math.ceil(sorted.length * ratio)));
  if (!picked.length) return 0;
  const volume = picked.reduce((n, o) => n + (Number(o.volume_remain) || 0), 0);
  if (volume <= 0) return Number(picked[0].price) || 0;
  return picked.reduce((n, o) => n + (Number(o.price) || 0) * (Number(o.volume_remain) || 0), 0) / volume;
}

function median(values: number[]): number {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

function volatilityRating(pct: number): string {
  if (pct < 10) return '稳定';
  if (pct < 30) return '小幅波动';
  if (pct < 60) return '波动大';
  return '剧烈波动';
}

@Injectable()
export class MarketService {
  private readonly logger = new Logger(MarketService.name);
  /** 任务重入锁：Cron 与手动触发共用，避免重复拉取 ESI 打满错误额度 */
  private priceSyncRunning = false;
  private watchRefreshRunning = false;
  private importRunning = false;
  /** 市场详情快照缓存：订单变化快，60 秒即过期；相同 key 的请求共用一次拉取 */
  private readonly detailCache = new Map<string, { at: number; value: any }>();
  private readonly detailInflight = new Map<string, Promise<any>>();

  constructor(
    @InjectRepository(MarketOrder) private readonly orders: Repository<MarketOrder>,
    @InjectRepository(PriceWatch) private readonly watches: Repository<PriceWatch>,
    @InjectRepository(PriceHistory) private readonly history: Repository<PriceHistory>,
    @InjectRepository(MarketPrice) private readonly prices: Repository<MarketPrice>,
    @InjectRepository(EveAccount) private readonly accounts: Repository<EveAccount>,
    @InjectRepository(EveAccountToken) private readonly tokens: Repository<EveAccountToken>,
    private readonly esi: EsiService,
    private readonly access?: CorpAccessService,
    @Optional() private readonly universe?: UniverseService,
    @Optional() @InjectRepository(CharacterSkill) private readonly skills?: Repository<CharacterSkill>,
    @Optional() @InjectRepository(Diplomacy) private readonly diplomacy?: Repository<Diplomacy>,
  ) {}

  // ------------------------------------------------------------ 挂单台账 ----

  async createOrder(dto: CreateOrderDto, actor?: AccessActor) {
    if (actor) await this.access.assertCan(actor, Number(dto.orgId), 'market:manage');
    return this.orders.save(
      this.orders.create({ ...dto, state: dto.state || 'open' } as Partial<MarketOrder>),
    );
  }

  async listOrders(query: ListOrdersDto, actor?: AccessActor) {
    const qb = this.orders.createQueryBuilder('o').orderBy('o.createdAt', 'DESC');
    if (actor) this.access.applyOrgColumnScope(qb, await this.access.scopeFor(actor), 'o.orgId');
    if (query.orgId) qb.andWhere('o.orgId = :o', { o: query.orgId });
    if (query.side) qb.andWhere('o.side = :s', { s: query.side });
    if (query.state) qb.andWhere('o.state = :st', { st: query.state });
    if (query.typeId) qb.andWhere('o.typeId = :t', { t: query.typeId });
    if (query.regionId) qb.andWhere('o.regionId = :r', { r: query.regionId });
    if (query.orgType) qb.andWhere('o.orgType = :ot', { ot: query.orgType });
    if (query.minPrice != null) qb.andWhere('o.price >= :minP', { minP: query.minPrice });
    if (query.maxPrice != null) qb.andWhere('o.price <= :maxP', { maxP: query.maxPrice });
    if (query.from) qb.andWhere('o.createdAt >= :from', { from: query.from });
    if (query.to) qb.andWhere('o.createdAt <= :to', { to: query.to });
    return qb.getMany();
  }

  async cancelOrder(id: number, actor?: AccessActor) {
    const order = await this.orders.findOne({ where: { id } });
    if (!order) throw new NotFoundException('订单不存在');
    if (actor) await this.access.assertCan(actor, order.orgId, 'market:manage');
    if (order.state === 'cancelled') throw new BadRequestException('订单已撤销，请勿重复撤单');
    return this.orders.update(id, { state: 'cancelled' });
  }

  /** 本地挂单状态统计（口径与挂单列表一致） */
  async orderStats(query: ListOrdersDto, actor?: AccessActor) {
    const rows = await this.listOrders(query, actor);
    const stats = {
      total: rows.length,
      open: 0,
      closed: 0,
      cancelled: 0,
      buy: 0,
      sell: 0,
      imported: 0,
      openValue: 0,
    };
    for (const o of rows) {
      if (o.state in stats) (stats as any)[o.state] += 1;
      if (o.side === 'buy') stats.buy += 1;
      else stats.sell += 1;
      if (o.esiOrderId) stats.imported += 1;
      if (o.state === 'open') stats.openValue += Number(o.price || 0) * Number(o.volumeRemain || 0);
    }
    return stats;
  }

  /** 挂单盈亏统计：开放挂单按市场参考价估算浮动盈亏 */
  async orderPnl(actor?: AccessActor) {
    const rows = await this.listOrders({}, actor);
    const typeIds = [...new Set(rows.map((o) => Number(o.typeId)).filter((id) => id > 0))];
    const priceMap = new Map<number, number>();
    if (typeIds.length) {
      const refs = await this.prices.find({ where: { typeId: In(typeIds) } });
      for (const r of refs) priceMap.set(r.typeId, Number(r.averagePrice) || 0);
    }
    // 参考价缺失的开放挂单，回退用本地 price_history 最近均价（区域口径更贴近挂单）
    const openRows = rows.filter((o) => o.state === 'open' && !(priceMap.get(Number(o.typeId)) > 0));
    for (const o of openRows.slice(0, 200)) {
      try {
        const latest = await this.history.findOne({ where: { regionId: o.regionId, typeId: o.typeId }, order: { date: 'DESC' } });
        if (latest && Number(latest.avgPrice) > 0) priceMap.set(o.typeId, Number(latest.avgPrice));
      } catch { /* 缺历史则跳过该单估值 */ }
    }

    let openValue = 0;
    let unrealizedNet = 0;
    let unrealizedPositive = 0;
    let favorable = 0;
    const items = rows
      .filter((o) => o.state === 'open')
      .map((o) => {
        const volume = Number(o.volumeRemain) || 0;
        const ref = priceMap.get(Number(o.typeId)) || 0;
        openValue += (Number(o.price) || 0) * volume;
        // 卖单高于参考价为溢价空间，买单低于参考价为议价空间；反向即为浮亏
        const unrealized = ref > 0 ? (o.side === 'sell' ? (Number(o.price) - ref) * volume : (ref - Number(o.price)) * volume) : 0;
        unrealizedNet += unrealized;
        if (unrealized > 0) {
          unrealizedPositive += unrealized;
          favorable += 1;
        }
        return {
          id: o.id,
          esiOrderId: o.esiOrderId,
          typeId: o.typeId,
          typeName: o.typeName || `#${o.typeId}`,
          regionName: o.regionName || null,
          side: o.side,
          price: o.price,
          volumeRemain: volume,
          refPrice: ref,
          unrealized: Math.round(unrealized),
        };
      })
      .sort((a, b) => Math.abs(b.unrealized) - Math.abs(a.unrealized))
      .slice(0, 50);

    const closedRows = rows.filter((o) => o.state !== 'open');
    return {
      openCount: rows.filter((o) => o.state === 'open').length,
      closedCount: closedRows.length,
      cancelledCount: rows.filter((o) => o.state === 'cancelled').length,
      openValue: Math.round(openValue),
      unrealizedNet: Math.round(unrealizedNet),
      unrealizedPositive: Math.round(unrealizedPositive),
      favorableCount: favorable,
      closedValue: Math.round(closedRows.reduce((s, o) => s + (Number(o.price) || 0) * (Number(o.volumeTotal) || 0), 0)),
      items,
      note: '浮动盈亏 = (挂单价 − 参考价) × 剩余量（卖单）/ (参考价 − 挂单价) × 剩余量（买单），参考价取市场均价缓存，缺参考价回退本地历史均价；未计入税费',
    };
  }

  // ------------------------------------------------------------ 价格监控 ----

  /** 设置价格监控目标（orgId 仅用于军团权限校验，监控表本身为全局参考数据） */
  async watch(dto: CreateWatchDto, actor?: AccessActor) {
    if (actor) await this.access.assertCan(actor, Number(dto.orgId), 'market:manage');
    return this.watches.save(this.watches.create(dto));
  }

  async listWatches(typeId?: number, actor?: AccessActor) {
    if (actor) {
      // 价格监控表没有 orgId/角色列，仅按统一可见范围决定是否返回数据
      const scope = await this.access.scopeFor(actor);
      if (!scope.unrestricted && !scope.orgIds.length && !scope.characterIds.length) return [];
    }
    const qb = this.watches.createQueryBuilder('w');
    if (typeId) qb.andWhere('w.typeId = :t', { t: typeId });
    return qb.getMany();
  }

  /**
   * 刷新全部价格监控：按 regionId+typeId 拉 ESI 订单，计算最优买/卖价与挂单量，
   * 设置 watchPrice 的行在到价时写 alertMessage / lastAlertAt。
   */
  async refreshWatches() {
    if (this.watchRefreshRunning) return { refreshed: 0, alerts: 0, skipped: true };
    this.watchRefreshRunning = true;
    try {
      const all = await this.watches.find();
      let refreshed = 0;
      let alerts = 0;
      for (const w of all) {
        try {
          const orders = await this.esi.getMarketOrders(w.regionId, w.typeId);
          let buy = 0;
          let sell = Infinity;
          let volume = 0;
          for (const o of orders || []) {
            const price = Number(o.price) || 0;
            volume += Number(o.volume_remain) || 0;
            if (o.is_buy_order) buy = Math.max(buy, price);
            else sell = Math.min(sell, price);
          }
          const bestSell = sell === Infinity ? 0 : sell;
          const outOfStock = buy <= 0 || bestSell <= 0 || volume <= 0;
          let alertMessage: string | null = null;
          let lastAlertAt: Date | null = null;
          const target = Number(w.watchPrice);
          const reference = bestSell || buy;
          if (Number.isFinite(target) && target > 0 && reference > 0 && reference <= target) {
            const label = w.typeName || `#${w.typeId}`;
            const region = w.regionName || `#${w.regionId}`;
            alertMessage = `${label} 在 ${region} 最优价 ${fmtIsk(reference)} ISK 已到监控价 ${fmtIsk(target)} ISK`;
            lastAlertAt = new Date();
            alerts += 1;
          }
          await this.watches.update(w.id, {
            buy,
            sell: bestSell,
            volume,
            outOfStock,
            alertMessage,
            lastAlertAt,
            updatedAt: new Date(),
          });
          refreshed += 1;
        } catch (e) {
          this.logger.warn(`价格监控 ${w.id} 刷新失败：${(e as Error).message}`);
        }
      }
      return { refreshed, alerts };
    } finally {
      this.watchRefreshRunning = false;
    }
  }

  /** 每 15 分钟自动刷新监控（锁防止上轮未结束就重入） */
  @Cron('0 */15 * * * *')
  async handleWatchRefreshCron(): Promise<void> {
    try {
      const result = await this.refreshWatches();
      if (!result.skipped) this.logger.log(`定时刷新价格监控：${result.refreshed} 项，告警 ${result.alerts} 项`);
    } catch (e) {
      this.logger.error(`定时刷新价格监控异常：${(e as Error).message}`);
    }
  }

  // ------------------------------------------------------------ 行情查询 ----

  /** 无可见范围时返回空集，避免未绑定任何组织/角色的用户读取行情 */
  private async hasVisibility(actor?: AccessActor): Promise<boolean> {
    if (!actor) return true;
    const scope = await this.access.scopeFor(actor);
    return scope.unrestricted || scope.orgIds.length > 0 || scope.characterIds.length > 0;
  }

  /** 多区域比价：从 ESI 拉取指定物品在各区域的最新价 */
  async compare(typeId: number, regionIds: number[], actor?: AccessActor) {
    if (!(await this.hasVisibility(actor))) return [];
    const results: Array<{ regionId: number; buy: number; sell: number; volume: number }> = [];
    for (const regionId of regionIds) {
      try {
        const orders = await this.esi.getMarketOrders(regionId, typeId);
        let buy = 0, sell = Infinity, volume = 0;
        for (const o of orders || []) {
          volume += o.volume_remain || 0;
          if (o.is_buy_order) buy = Math.max(buy, o.price);
          else sell = Math.min(sell, o.price);
        }
        results.push({ regionId, buy, sell: sell === Infinity ? 0 : sell, volume });
      } catch {
        results.push({ regionId, buy: 0, sell: 0, volume: 0 });
      }
    }
    return results;
  }

  /** 价格走势：拉取 ESI 历史并缓存到 price_history，返回按日期排序序列 */
  async historyTrend(regionId: number, typeId: number, typeName = '', days = 30, actor?: AccessActor) {
    if (!(await this.hasVisibility(actor))) return [];
    const safeDays = Number.isFinite(days) && days > 0 ? Math.min(days, 3650) : 30;
    const now = Date.now();
    const since = now - safeDays * 24 * 3600_000;
    const cached = await this.history.findOne({
      where: { regionId, typeId },
      order: { generatedAt: 'DESC' },
    });
    // 3 小时内已有缓存则直接返回（同样按 days 过滤）
    if (cached && now - Number(cached.generatedAt) < 3 * 3600_000) {
      return this.fetchSeries(regionId, typeId, since);
    }
    let raw: any[] = [];
    try {
      raw = await this.esi.getMarketHistory(regionId, typeId);
    } catch {
      // ESI 失败回退也要按 days 过滤，避免返回超出区间的历史数据
      return this.fetchSeries(regionId, typeId, since);
    }
    const rows = (raw || []).filter((r) => r.date && new Date(r.date).getTime() >= since);
    for (const r of rows) {
      const date = (r.date || '').slice(0, 10);
      const existing = await this.history.findOne({ where: { regionId, typeId, date } });
      const avg = Number(r.average ?? 0);
      const highest = Number(r.highest ?? 0);
      const lowest = Number(r.lowest ?? 0);
      const volume = Number(r.volume ?? 0);
      if (existing) {
        Object.assign(existing, { avgPrice: avg, highest, lowest, volume, generatedAt: now });
        await this.history.save(existing);
      } else {
        await this.history.save(
          this.history.create({ regionId, typeId, typeName, date, avgPrice: avg, highest, lowest, volume, generatedAt: now }),
        );
      }
    }
    // 写入成功后返回也按 days 过滤（三条路径口径一致）
    return this.fetchSeries(regionId, typeId, since);
  }

  /** since 为毫秒时间戳；用 YYYY-MM-DD 字符串比较，SQLite 索引可命中 */
  private async fetchSeries(regionId: number, typeId: number, since?: number) {
    const qb = this.history
      .createQueryBuilder('h')
      .where('h.regionId = :r AND h.typeId = :t', { r: regionId, t: typeId });
    if (since) qb.andWhere('h.date >= :from', { from: new Date(since).toISOString().slice(0, 10) });
    const rows = await qb.orderBy('h.date', 'ASC').getMany();
    return rows.map((r) => ({
      date: r.date,
      avgPrice: r.avgPrice,
      highest: r.highest,
      lowest: r.lowest,
      volume: r.volume,
    }));
  }

  // ------------------------------------------------------------ 市场详情 ----

  /** 市场详情聚合：订单簿 + 30 天历史 + 全服参考价 + 个性化税率 */
  async detail(typeId: number, regionId: number, days = 30, actor?: AccessActor) {
    if (!Number.isFinite(typeId) || typeId <= 0 || !Number.isFinite(regionId) || regionId <= 0) {
      throw new BadRequestException('typeId 与 regionId 必须为正整数');
    }
    if (!(await this.hasVisibility(actor))) {
      return { typeId, regionId, visible: false, rating: '无权查看', tradeDays: `0/${days}` };
    }
    const safeDays = Math.min(365, Math.max(1, Math.floor(Number(days) || 30)));
    const [snapshot, tax, names] = await Promise.all([
      this.marketSnapshot(regionId, typeId, safeDays),
      this.estimateTax(actor),
      this.resolveMarketNames(typeId, regionId),
    ]);

    const valid = (o: any) => Number(o?.price) > 0 && Number(o?.volume_remain) > 0;
    const buys = snapshot.orders.filter((o: any) => o?.is_buy_order && valid(o));
    const sells = snapshot.orders.filter((o: any) => !o?.is_buy_order && valid(o));
    const bestBuy = Math.max(0, ...buys.map((o: any) => Number(o.price)));
    const bestSellRaw = Math.min(Infinity, ...sells.map((o: any) => Number(o.price)));
    const bestSell = Number.isFinite(bestSellRaw) ? bestSellRaw : 0;
    const buyVolume = buys.reduce((n: number, o: any) => n + Number(o.volume_remain), 0);
    const sellVolume = sells.reduce((n: number, o: any) => n + Number(o.volume_remain), 0);
    const midPrice = (bestBuy + bestSell) / 2;
    const spread = Math.max(0, bestSell - bestBuy);
    const spreadPct = midPrice > 0 ? (spread / midPrice) * 100 : 0;
    const profit = bestSell * (1 - tax.rate) - bestBuy;
    const profitRatePct = bestBuy > 0 ? (profit / bestBuy) * 100 : 0;

    const series = snapshot.history || [];
    const volumes = series.map((r: any) => Number(r.volume) || 0);
    const avgs = series.map((r: any) => Number(r.avgPrice) || 0).filter((v: number) => v > 0);
    const traded = volumes.filter((v: number) => v > 0).length;
    const dailyVolume = series.length ? volumes.reduce((a: number, b: number) => a + b, 0) / series.length : 0;
    const last = series[series.length - 1] as any;
    const avgPriceChangePct = avgs.length > 1 ? ((avgs[avgs.length - 1] - avgs[0]) / avgs[0]) * 100 : 0;
    const minAvg = avgs.length ? Math.min(...avgs) : 0;
    const maxAvg = avgs.length ? Math.max(...avgs) : 0;
    const volatilityPct = minAvg > 0 ? ((maxAvg - minAvg) / minAvg) * 100 : 0;
    const intradayPct = last && Number(last.lowest) > 0
      ? ((Number(last.highest) - Number(last.lowest)) / Number(last.lowest)) * 100 : 0;
    const median30 = median(avgs);
    const deviationPct = median30 > 0 ? ((bestSell - median30) / median30) * 100 : 0;

    return {
      typeId, regionId, days: safeDays,
      typeName: names[typeId] || `#${typeId}`,
      regionName: names[regionId] || `#${regionId}`,
      updatedAt: new Date().toISOString(),
      visible: true,
      bestSell, bestBuy, midPrice, spread, spreadPct,
      sellOrders: sells.length, sellVolume, buyOrders: buys.length, buyVolume,
      taxRate: tax.rate, taxEstimate: tax,
      profit, profitRatePct,
      dailyVolume, avgPriceChangePct, globalAvg: snapshot.globalAvg,
      rating: volatilityRating(volatilityPct),
      tradeDayCount: traded, tradeDays: `${traded}/${safeDays}`,
      volatilityPct, intradayPct,
      buySellRatio: sellVolume > 0 ? buyVolume / sellVolume : 0,
      top5SellPrice: weightedTop(sells, 0.05, false),
      top5BuyPrice: weightedTop(buys, 0.05, true),
      median30, deviationPct,
    };
  }

  /** 60 秒快照 + 单飞：多用户同时打开抽屉只打一次 ESI */
  private async marketSnapshot(regionId: number, typeId: number, days: number) {
    const key = `${regionId}:${typeId}:${days}`;
    const cached = this.detailCache.get(key);
    if (cached && Date.now() - cached.at < 60_000) return cached.value;
    const inflight = this.detailInflight.get(key);
    if (inflight) return inflight;
    const task = (async () => {
      const [orders, history, global] = await Promise.all([
        this.esi.getMarketOrders(regionId, typeId).catch(() => [] as any[]),
        this.historyTrend(regionId, typeId, '', days).catch(() => [] as any[]),
        this.prices.findOne({ where: { typeId } }).catch(() => null),
      ]);
      const value = { orders: orders || [], history: history || [], globalAvg: Number(global?.averagePrice || 0) };
      this.detailCache.set(key, { at: Date.now(), value });
      return value;
    })();
    this.detailInflight.set(key, task);
    try {
      return await task;
    } finally {
      this.detailInflight.delete(key);
    }
  }

  private async resolveMarketNames(typeId: number, regionId: number) {
    if (!this.universe) return {} as Record<number, string>;
    try {
      return await this.universe.resolve([typeId, regionId]) || {};
    } catch {
      return {} as Record<number, string>;
    }
  }

  /**
   * 税率估算：会计学每级 -0.5%，经纪人关系每级 -0.1%，
   * 外交蓝名单声望每点 -0.15%（最多 -1.5%）。仅作估算，实际以交易站点为准。
   */
  private async estimateTax(actor?: AccessActor) {
    const baseTax = 0.08;
    const baseBroker = 0.01;
    const fallback = {
      rate: baseTax + baseBroker, transactionTax: baseTax, brokerFee: baseBroker,
      accountingLevel: 0, brokerLevel: 0, standing: 0, standingBonus: 0,
      source: 'default', note: '未读取到角色技能/外交数据，按基础税率估算',
    };
    if (!actor || !this.skills || !this.diplomacy || !this.access) return fallback;

    let scope: Awaited<ReturnType<CorpAccessService['scopeFor']>>;
    try { scope = await this.access.scopeFor(actor); } catch { return fallback; }

    let accounting = 0;
    let broker = 0;
    try {
      const qb = this.skills.createQueryBuilder('s')
        .where('(s.skillId IN (:...ids) OR LOWER(s.name) IN (:...names))', {
          ids: [16622, 34489],
          names: ['accounting', '会计学', 'broker relations', '经纪人关系'],
        });
      if (!scope.unrestricted && scope.characterIds.length) {
        qb.andWhere('s.characterId IN (:...cids)', { cids: scope.characterIds });
      }
      for (const row of await qb.getMany()) {
        const id = Number(row.skillId);
        const name = String(row.name || '').toLowerCase();
        const level = Math.max(0, Math.min(5, Number(row.trainedLevel) || 0));
        if (id === 16622 || name === 'accounting' || name === '会计学') accounting = Math.max(accounting, level);
        if (id === 34489 || name.includes('broker') || name.includes('经纪人')) broker = Math.max(broker, level);
      }
    } catch { /* 技能表不可用时退回基础税率 */ }

    let standing = 0;
    try {
      const qb = this.diplomacy.createQueryBuilder('d').where("d.relation = 'blue'");
      if (!scope.unrestricted && scope.orgIds.length) qb.andWhere('d.orgId IN (:...oids)', { oids: scope.orgIds });
      standing = Math.max(0, ...(await qb.getMany()).map((d) => Number(d.standing) || 0));
    } catch { /* 外交表不可用时忽略声望加成 */ }

    const standingBonus = Math.min(0.015, standing * 0.0015);
    const transactionTax = Math.max(0, baseTax - accounting * 0.005 - standingBonus);
    const brokerFee = Math.max(0.005, baseBroker - broker * 0.001);
    return {
      rate: transactionTax + brokerFee, transactionTax, brokerFee,
      accountingLevel: accounting, brokerLevel: broker, standing, standingBonus,
      source: 'estimate', note: '按会计学/经纪人关系技能与外交蓝名单声望估算，实际税率以交易站点为准',
    };
  }

  // ------------------------------------------------------------ 参考价同步 ----

  /** 同步 ESI 全市场参考价（约 1 万条）：按 typeId upsert 并写入 syncedAt */
  async syncPrices() {
    const rows = await this.esi.getMarketPrices();
    const byType = new Map<number, { typeId: number; averagePrice: number; adjustedPrice: number }>();
    for (const r of rows || []) {
      const typeId = Number(r.type_id);
      if (!Number.isFinite(typeId) || typeId <= 0) continue;
      // 同源重复 typeId 以最后一条为准，避免同批 save 触发主键冲突
      byType.set(typeId, {
        typeId,
        averagePrice: Number(r.average_price || 0),
        adjustedPrice: Number(r.adjusted_price || 0),
      });
    }
    const list = [...byType.values()];
    const syncedAt = new Date();
    for (let i = 0; i < list.length; i += 400) {
      // MarketPrice.typeId 为主键，save 即按 typeId upsert；显式写入 syncedAt
      await this.prices.save(list.slice(i, i + 400).map((r) => ({ ...r, syncedAt })) as any);
    }
    return { synced: list.length, syncedAt };
  }

  /** 每小时同步全市场参考价 */
  @Cron(CronExpression.EVERY_HOUR)
  async handlePriceSyncCron(): Promise<void> {
    if (this.priceSyncRunning) {
      this.logger.warn('上次参考价同步尚未结束，跳过本轮定时任务');
      return;
    }
    this.priceSyncRunning = true;
    try {
      const result = await this.syncPrices();
      this.logger.log(`定时同步 ESI 参考价：${result.synced} 条`);
    } catch (e) {
      this.logger.error(`定时同步 ESI 参考价失败：${(e as Error).message}`);
    } finally {
      this.priceSyncRunning = false;
    }
  }

  /** 查询本地参考价（配装估值用） */
  async pricesList() {
    return this.prices.find({ select: ['typeId', 'averagePrice', 'adjustedPrice', 'syncedAt'] });
  }

  // ------------------------------------------------------------ ESI 扩展 ----

  /** 区域在售物品类型（ESI /markets/{region}/types/） */
  async regionTypes(regionId: number, actor?: AccessActor) {
    if (!(await this.hasVisibility(actor))) return [];
    return this.esi.getMarketRegionTypes(regionId);
  }

  private hasScope(scopes: string | null | undefined, scope: string): boolean {
    return new Set((scopes || '').split(/[\s,]+/).filter(Boolean)).has(scope);
  }

  /** 取指定账号的有效 token（独立 personal/corp token 优先，必要时刷新） */
  private async freshToken(account: EveAccount, kind: 'personal' | 'corp' = 'personal'): Promise<string> {
    const row = await this.tokens.findOne({
      where: { accountId: account.id, kind, status: 'active' },
    });
    const source: EveAccount | EveAccountToken = row || account;
    const expires = source.tokenExpiresAt ? new Date(source.tokenExpiresAt).getTime() : 0;
    if (source.accessToken && expires > Date.now() + 60_000) return source.accessToken;
    if (!source.refreshToken) throw new BadRequestException('角色授权已过期，请重新授权');
    const pair = await this.esi.refreshAccessToken(source.refreshToken);
    source.accessToken = pair.accessToken;
    if (pair.refreshToken) source.refreshToken = pair.refreshToken;
    source.tokenExpiresAt = new Date(Date.now() + pair.expiresIn * 1000);
    if (pair.scopes) source.scopes = pair.scopes;
    await (row ? this.tokens.save(row) : this.accounts.save(account));
    return source.accessToken;
  }

  private ownsAccount(account: EveAccount, actor?: AccessActor): boolean {
    if (!actor) return true;
    if (this.access?.isPlatformPrivileged(actor.role)) return true;
    return account.user?.id === actor.sub || account.platformUser?.id === actor.sub;
  }

  /** 建筑市场挂单：token 使用当前用户绑定的角色（可指定 accountId） */
  async structureOrders(structureId: number, actor: AccessActor, accountId?: number) {
    const all = await this.accounts.find({ relations: ['user', 'platformUser'] });
    const candidates = all.filter((a) => this.ownsAccount(a, actor) && (accountId == null || a.id === accountId));
    for (const account of candidates) {
      const tokenRow = await this.tokens.findOne({
        where: { accountId: account.id, kind: 'personal', status: 'active' },
      });
      if (!this.hasScope(tokenRow?.scopes ?? account.scopes, STRUCTURE_ORDER_SCOPE)) continue;
      try {
        const token = await this.freshToken(account, 'personal');
        const orders = this.normalizeImportedOrders(await this.esi.getMarketStructureOrders(structureId, token));
        await this.enrichOrderNames(orders);
        return orders;
      } catch (e) {
        this.logger.warn(`建筑 ${structureId} 订单读取失败（角色 ${account.characterId}）：${(e as Error).message}`);
      }
    }
    throw new BadRequestException('当前账号未绑定具备「建筑市场」权限的角色，请重新授权后重试');
  }

  private normalizeImportedOrders(raw: any[]): Array<Record<string, any>> {
    return (raw || [])
      .filter((o) => Number(o.order_id) > 0)
      .map((o) => ({
        esiOrderId: Number(o.order_id),
        typeId: Number(o.type_id) || 0,
        regionId: Number(o.region_id) || 0,
        price: Number(o.price) || 0,
        volumeRemain: Number(o.volume_remain) || 0,
        volumeTotal: Number(o.volume_total) || 0,
        side: o.is_buy_order ? ('buy' as const) : ('sell' as const),
        state: normalizeOrderState(o),
        issued: o.issued || null,
      }));
  }

  /** 用 Universe 字典补齐订单物品的 typeName / regionName；已有名称不覆盖，解析失败只告警 */
  private async enrichOrderNames(orders: Array<Record<string, any>>): Promise<void> {
    if (!this.universe || !orders.length) return;
    const ids = [...new Set(
      orders
        .flatMap((o) => [Number(o.typeId), Number(o.regionId)])
        .filter((id) => Number.isFinite(id) && id > 0),
    )];
    if (!ids.length) return;
    let names: Record<number, string> = {};
    try {
      names = await this.universe.resolve(ids);
    } catch (e) {
      this.logger.warn(`订单 ID 名称解析失败：${(e as Error).message}`);
      return;
    }
    for (const order of orders) {
      if (!order.typeName) order.typeName = names[Number(order.typeId)];
      if (!order.regionName) order.regionName = names[Number(order.regionId)];
    }
  }

  /** 从 ESI 角色/军团订单导入到本地挂单台账（按 esiOrderId 去重 upsert） */
  async importOrders(dto: ImportOrdersDto, actor?: AccessActor) {
    if (this.importRunning) return { scanned: 0, imported: 0, updated: 0, skipped: true };
    this.importRunning = true;
    try {
      const scope = actor ? await this.access.scopeFor(actor) : { unrestricted: true, orgIds: [] as number[], characterIds: [] as number[] };
      const allAccounts = await this.accounts.find({ relations: ['user', 'platformUser'] });
      const accounts = allAccounts.filter(
        (a) => this.ownsAccount(a, actor) && (dto.accountId == null || a.id === dto.accountId),
      );
      const pending: Array<{ order: Record<string, any>; orgId: number; orgType: string }> = [];

      if (dto.source === 'character' || dto.source === 'all') {
        for (const account of accounts) {
          if (!scope.unrestricted && !scope.characterIds.includes(account.characterId)) continue;
          const row = await this.tokens.findOne({
            where: { accountId: account.id, kind: 'personal', status: 'active' },
          });
          if (!this.hasScope(row?.scopes ?? account.scopes, CHAR_ORDER_SCOPE)) continue;
          try {
            const token = await this.freshToken(account, 'personal');
            const raw = await this.esi.getCharacterOrders(account.characterId, token);
            for (const order of this.normalizeImportedOrders(raw)) {
              pending.push({ order, orgId: account.corporationId || 0, orgType: 'character' });
            }
          } catch (e) {
            this.logger.warn(`角色 ${account.characterId} 订单导入失败：${(e as Error).message}`);
          }
        }
      }

      if (dto.source === 'corporation' || dto.source === 'all') {
        const orgIds = dto.orgId
          ? [dto.orgId]
          : [...new Set(accounts.map((a) => a.corporationId).filter((id): id is number => Number(id) > 0))];
        for (const orgId of orgIds) {
          if (!scope.unrestricted && !scope.orgIds.includes(orgId)) continue;
          if (actor && !(await this.access.can(actor, orgId, 'market:manage'))) continue;
          const account = accounts.find((a) => a.corporationId === orgId);
          if (!account) continue;
          const row = await this.tokens.findOne({
            where: { accountId: account.id, kind: 'corp', status: 'active' },
          });
          if (!this.hasScope(row?.scopes ?? account.scopes, CORP_ORDER_SCOPE)) continue;
          try {
            const token = await this.freshToken(account, 'corp');
            const raw = await this.esi.getCorpOrders(orgId, token);
            for (const order of this.normalizeImportedOrders(raw)) {
              pending.push({ order, orgId, orgType: 'corporation' });
            }
          } catch (e) {
            this.logger.warn(`军团 ${orgId} 订单导入失败：${(e as Error).message}`);
          }
        }
      }

      // 一次性解析本批订单涉及的物品/区域 ID，避免逐条查询字典
      await this.enrichOrderNames(pending.map((p) => p.order));

      // 同一个 ESI 订单可能同时出现在角色/军团接口，按 esiOrderId 去重（后出现的军团视角覆盖角色视角）
      const unique = new Map<number, { order: Record<string, any>; orgId: number; orgType: string }>();
      for (const item of pending) unique.set(item.order.esiOrderId, item);
      const items = [...unique.values()];
      const ids = items.map((i) => i.order.esiOrderId);
      const existing = ids.length ? await this.orders.find({ where: { esiOrderId: In(ids) } }) : [];
      const byEsiId = new Map(existing.map((o) => [Number(o.esiOrderId), o]));

      let imported = 0;
      let updated = 0;
      const toSave: MarketOrder[] = [];
      for (const item of items) {
        const { esiOrderId, ...fields } = item.order;
        const found = byEsiId.get(esiOrderId);
        if (found) {
          // 保留本地登记的 watchPrice 与手工改过的 state，只刷新行情字段
          Object.assign(found, {
            ...fields,
            typeName: found.typeName || fields.typeName,
            regionName: found.regionName || fields.regionName,
            orgId: found.orgId || item.orgId,
            orgType: found.orgType || item.orgType,
            watchPrice: found.watchPrice,
          });
          toSave.push(found);
          updated += 1;
        } else {
          toSave.push(
            this.orders.create({
              ...fields,
              esiOrderId,
              orgId: item.orgId,
              orgType: item.orgType,
              typeName: fields.typeName ? String(fields.typeName) : undefined,
              regionName: fields.regionName ? String(fields.regionName) : undefined,
              state: fields.state as OrderState,
            } as Partial<MarketOrder>),
          );
          imported += 1;
        }
      }
      for (let i = 0; i < toSave.length; i += 400) {
        await this.orders.save(toSave.slice(i, i + 400));
      }
      return { scanned: pending.length, imported, updated };
    } finally {
      this.importRunning = false;
    }
  }

  /** 每 6 小时导入一次角色/军团订单；与手动导入共用 importRunning 锁，避免重入 */
  @Cron(CronExpression.EVERY_6_HOURS)
  async handleOrderImportCron(): Promise<void> {
    if (this.importRunning) {
      this.logger.warn('上次订单导入尚未结束，跳过本轮定时任务');
      return;
    }
    try {
      const result = await this.importOrders({ source: 'all' });
      if (!result.skipped) {
        this.logger.log(`定时导入 ESI 订单：扫描 ${result.scanned} 条，新增 ${result.imported} 条，更新 ${result.updated} 条`);
      }
    } catch (e) {
      this.logger.error(`定时导入 ESI 订单失败：${(e as Error).message}`);
    }
  }
}
