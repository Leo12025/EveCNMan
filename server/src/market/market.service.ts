import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { MarketOrder, OrderState } from './order.entity';
import { PriceWatch } from './price-watch.entity';
import { PriceHistory } from './price-history.entity';
import { MarketPrice } from './market-price.entity';
import { EsiService } from '../esi/esi.service';
import { AccessActor, CorpAccessService } from '../access/corp-access.service';

@Injectable()
export class MarketService {
  constructor(
    @InjectRepository(MarketOrder) private readonly orders: Repository<MarketOrder>,
    @InjectRepository(PriceWatch) private readonly watches: Repository<PriceWatch>,
    @InjectRepository(PriceHistory) private readonly history: Repository<PriceHistory>,
    @InjectRepository(MarketPrice) private readonly prices: Repository<MarketPrice>,
    private readonly esi: EsiService,
    private readonly access?: CorpAccessService,
  ) {}

  async createOrder(dto: Partial<MarketOrder>, actor?: AccessActor) {
    if (actor) await this.access.assertCan(actor, Number(dto.orgId), 'market:manage');
    return this.orders.save(this.orders.create({ ...dto, state: dto.state || 'open' }));
  }

  async listOrders(query: { orgId?: number; side?: string; state?: string }, actor?: AccessActor) {
    const qb = this.orders.createQueryBuilder('o').orderBy('o.createdAt', 'DESC');
    if (actor) this.access.applyOrgColumnScope(qb, await this.access.scopeFor(actor), 'o.orgId');
    if (query.orgId) qb.andWhere('o.orgId = :o', { o: query.orgId });
    if (query.side) qb.andWhere('o.side = :s', { s: query.side });
    if (query.state) qb.andWhere('o.state = :st', { st: query.state });
    return qb.getMany();
  }

  async cancelOrder(id: number, actor?: AccessActor) {
    const order = await this.orders.findOne({ where: { id } });
    if (!order) throw new NotFoundException('订单不存在');
    if (actor) await this.access.assertCan(actor, order.orgId, 'market:manage');
    return this.orders.update(id, { state: 'cancelled' });
  }

  /** 设置价格监控目标（orgId 仅用于军团权限校验，监控表本身为全局参考数据） */
  async watch(dto: Partial<PriceWatch> & { orgId?: number }, actor?: AccessActor) {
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
    const now = Date.now();
    const since = now - days * 24 * 3600_000;
    const cached = await this.history.findOne({
      where: { regionId, typeId },
      order: { generatedAt: 'DESC' },
    });
    // 3 小时内已有缓存则直接返回
    if (cached && now - Number(cached.generatedAt) < 3 * 3600_000) {
      const rows = await this.fetchSeries(regionId, typeId);
      return rows.filter((r: any) => r.date && new Date(r.date).getTime() >= since);
    }
    let raw: any[] = [];
    try {
      raw = await this.esi.getMarketHistory(regionId, typeId);
    } catch {
      return this.fetchSeries(regionId, typeId);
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
    return this.fetchSeries(regionId, typeId);
  }

  private async fetchSeries(regionId: number, typeId: number) {
    const rows = await this.history
      .createQueryBuilder('h')
      .where('h.regionId = :r AND h.typeId = :t', { r: regionId, t: typeId })
      .orderBy('h.date', 'ASC')
      .getMany();
    return rows.map((r) => ({
      date: r.date,
      avgPrice: r.avgPrice,
      highest: r.highest,
      lowest: r.lowest,
      volume: r.volume,
    }));
  }

  /** 同步 ESI 全市场参考价（约 1 万条，数量少） */
  async syncPrices() {
    const rows = await this.esi.getMarketPrices();
    const list = (rows || [])
      .filter((r: any) => Number(r.type_id) > 0)
      .map((r: any) => ({
        typeId: Number(r.type_id),
        averagePrice: Number(r.average_price || 0),
        adjustedPrice: Number(r.adjusted_price || 0),
      }));
    for (let i = 0; i < list.length; i += 400) {
      await this.prices.save(list.slice(i, i + 400));
    }
    return { synced: list.length };
  }

  /** 查询本地参考价（配装估值用） */
  async pricesList() {
    return this.prices.find({ select: ['typeId', 'averagePrice', 'adjustedPrice', 'syncedAt'] });
  }
}
