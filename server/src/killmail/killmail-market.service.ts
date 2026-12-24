import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, Repository } from 'typeorm';
import { EsiService } from '../esi/esi.service';
import { MarketPrice } from '../market/market-price.entity';

export interface MarketQuote {
  minSell: number;
  maxBuy: number;
}

export interface MarketOption {
  id: string;
  label: string;
  regionId: number;
  /** 指定空间站/建筑时仅统计该 location_id 的挂单 */
  locationId?: number;
}

export interface MarketValuation {
  market: MarketOption;
  quotes: Record<number, MarketQuote>;
  /** orders=实时挂单最优价；fallback=ESI 不可用时的全市场参考价 */
  source: 'orders' | 'fallback';
  shipValue: number;
  droppedValue: number;
  destroyedValue: number;
  totalValue: number;
}

/** 常用贸易中心（国服 Space Station ID 与 SDE 一致） */
export const TRADE_HUBS: MarketOption[] = [
  { id: 'jita', label: '吉他是4 · 加达里海军组装车间', regionId: 10000002, locationId: 60003760 },
  { id: 'amarr', label: '阿玛尔八区 · 阿玛尔帝国装配厂', regionId: 10000043, locationId: 60008494 },
  { id: 'dodixie', label: '多尼六区 · 伊特龙联合会生产车间', regionId: 10000032, locationId: 60011866 },
  { id: 'rens', label: '雷恩三区 · 米玛塔尔装配车间', regionId: 10000030, locationId: 60005686 },
  { id: 'hek', label: '赫克四区 · 联合矿业有限公司', regionId: 10000040, locationId: 60010926 },
];

interface RegionCache {
  at: number;
  orders: any[];
}

const TTL_MS = 3 * 60_000;

@Injectable()
export class KillmailMarketService {
  private readonly logger = new Logger(KillmailMarketService.name);
  private readonly cache = new Map<number, RegionCache>();
  private readonly inflight = new Map<number, Promise<any[]>>();

  constructor(
    private readonly esi: EsiService,
    @InjectRepository(MarketPrice) private readonly prices: Repository<MarketPrice>,
  ) {}

  /** 市场下拉选项：贸易中心 + 击杀所在区域 */
  options(regionId?: number | null): MarketOption[] {
    const out = [...TRADE_HUBS];
    if (regionId && Number.isFinite(regionId) && regionId > 0) {
      out.push({ id: `region:${regionId}`, label: `区域 #${regionId} 最优价`, regionId });
    }
    return out;
  }

  resolveOption(marketId?: string, regionId?: number | null): MarketOption {
    const options = this.options(regionId);
    if (marketId) {
      const hit = options.find((o) => o.id === marketId);
      if (hit) return hit;
    }
    return options[0];
  }

  /** 一次性拉取区域全量订单并缓存，供同区域多个市场/物品复用，避免 N+1 打满国服 ESI 错误额度 */
  private async regionOrders(regionId: number): Promise<any[]> {
    const cached = this.cache.get(regionId);
    if (cached && Date.now() - cached.at < TTL_MS) return cached.orders;
    let pending = this.inflight.get(regionId);
    if (!pending) {
      pending = this.esi.getMarketOrders(regionId)
        .then((orders: any[]) => {
          this.cache.set(regionId, { at: Date.now(), orders: orders || [] });
          return orders || [];
        })
        .catch((e: any) => {
          this.logger.warn(`区域 ${regionId} 订单拉取失败，回退到全市场参考价：${e?.message || e}`);
          return [];
        })
        .finally(() => this.inflight.delete(regionId));
      this.inflight.set(regionId, pending);
    }
    return pending;
  }

  /** 批量查询 typeId -> { minSell, maxBuy } */
  async quotes(typeIds: number[], option: MarketOption): Promise<{ quotes: Record<number, MarketQuote>; source: 'orders' | 'fallback' }> {
    const unique = [...new Set(typeIds.filter((id) => Number.isFinite(id) && id > 0))];
    if (!unique.length) return { quotes: {}, source: 'orders' };
    const wanted = new Set(unique);
    const orders = await this.regionOrders(option.regionId);
    const quotes: Record<number, MarketQuote> = {};
    const regionQuotes: Record<number, MarketQuote> = {};
    let matched = 0;
    for (const o of orders) {
      const typeId = Number(o?.type_id);
      if (!wanted.has(typeId)) continue;
      const price = Number(o?.price) || 0;
      if (price <= 0) continue;
      const inStation = option.locationId == null || Number(o?.location_id) === option.locationId;
      const target = inStation ? quotes : regionQuotes;
      const q = target[typeId] || { minSell: 0, maxBuy: 0 };
      if (o.is_buy_order) q.maxBuy = Math.max(q.maxBuy, price);
      else q.minSell = q.minSell > 0 ? Math.min(q.minSell, price) : price;
      target[typeId] = q;
      if (inStation) matched++;
    }
    // 站点无单时回退到同区域最优价，再回退到全市场参考价
    const missing = unique.filter((id) => !quotes[id] || (!quotes[id].minSell && !quotes[id].maxBuy));
    const fallbackIds: number[] = [];
    for (const id of missing) {
      const rq = regionQuotes[id];
      if (rq && (rq.minSell || rq.maxBuy)) quotes[id] = rq;
      else fallbackIds.push(id);
    }
    if (fallbackIds.length) {
      const fallback = await this.fallbackQuotes(fallbackIds);
      for (const id of fallbackIds) {
        const q = quotes[id] || { minSell: 0, maxBuy: 0 };
        quotes[id] = {
          minSell: q.minSell || fallback[id]?.minSell || 0,
          maxBuy: q.maxBuy || fallback[id]?.maxBuy || 0,
        };
      }
    }
    return { quotes, source: matched > 0 || Object.keys(regionQuotes).length > 0 ? 'orders' : 'fallback' };
  }

  private async fallbackQuotes(typeIds: number[]): Promise<Record<number, MarketQuote>> {
    const rows = typeIds.length
      ? await this.prices.find({ where: { typeId: In(typeIds) }, select: ['typeId', 'averagePrice', 'adjustedPrice'] })
      : [];
    const out: Record<number, MarketQuote> = {};
    for (const r of rows) {
      const price = Number(r.averagePrice) || Number(r.adjustedPrice) || 0;
      out[Number(r.typeId)] = { minSell: price, maxBuy: price };
    }
    return out;
  }

  /**
   * 按选定市场重算 killmail 估值：
   * - 舰船 hull 计入摧毁价值
   * - 物品按 quantityDestroyed / quantityDropped 分别汇总
   * - 总价值 = 掉落价值 + 摧毁价值
   */
  async valuation(
    shipTypeId: number | null | undefined,
    items: Array<{ itemTypeId: number; quantityDestroyed?: number; quantityDropped?: number }>,
    option: MarketOption,
    regionId?: number | null,
  ): Promise<MarketValuation> {
    const typeIds = [...items.map((i) => Number(i.itemTypeId)), ...(shipTypeId ? [Number(shipTypeId)] : [])];
    const { quotes, source } = await this.quotes(typeIds, option);
    const priceOf = (id: number) => quotes[id]?.minSell || 0;
    const shipValue = shipTypeId ? priceOf(Number(shipTypeId)) : 0;
    let droppedValue = 0;
    let destroyedValue = 0;
    for (const item of items) {
      const unit = priceOf(Number(item.itemTypeId));
      droppedValue += unit * (Number(item.quantityDropped) || 0);
      destroyedValue += unit * (Number(item.quantityDestroyed) || 0);
    }
    destroyedValue += shipValue;
    return {
      market: option,
      quotes,
      source,
      shipValue,
      droppedValue,
      destroyedValue,
      totalValue: droppedValue + destroyedValue,
    };
  }
}
