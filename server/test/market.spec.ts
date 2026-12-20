import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { BadRequestException } from '@nestjs/common';
import { MarketService } from '../src/market/market.service';
import { MarketController } from '../src/market/market.controller';
import {
  CreateOrderDto,
  CreateWatchDto,
  ImportOrdersDto,
  ListOrdersDto,
} from '../src/market/dto/market.dto';
import { ROLES_KEY } from '../src/common/decorators/roles.decorator';
import { DataSource } from 'typeorm';
import { AddMarketTables1797900000000 } from '../src/database/migrations/1797900000000-AddMarketTables';

/** 模拟 QueryBuilder：对 h.date >= :from 应用与 SQLite 相同的字符串日期过滤 */
function qbWith(rows: any[]) {
  let from: string | null = null;
  const qb: any = {
    where: jest.fn(() => qb),
    andWhere: jest.fn((clause: string, params?: any) => {
      if (clause.includes('h.date >= :from')) from = params?.from ?? null;
      return qb;
    }),
    orderBy: jest.fn(() => qb),
    getMany: jest.fn(async () => rows.filter((r) => !from || r.date >= from)),
  };
  return qb;
}

function qbWithRows(rows: any[]) {
  const qb: any = {
    where: jest.fn(() => qb),
    andWhere: jest.fn(() => qb),
    getMany: jest.fn(async () => rows),
  };
  return qb;
}

function createService(overrides: Record<string, any> = {}) {
  const defaults: Record<string, any> = {
    orders: {
      create: jest.fn((v: any) => ({ ...v })),
      save: jest.fn(async (v: any) => v),
      find: jest.fn(async () => []),
      findOne: jest.fn(async () => null),
      update: jest.fn(async () => ({ affected: 1 })),
      createQueryBuilder: jest.fn(() => qbWith([])),
    },
    watches: {
      create: jest.fn((v: any) => ({ ...v })),
      save: jest.fn(async (v: any) => v),
      find: jest.fn(async () => []),
      createQueryBuilder: jest.fn(() => qbWith([])),
      update: jest.fn(async () => ({ affected: 1 })),
    },
    history: {
      create: jest.fn((v: any) => ({ ...v })),
      save: jest.fn(async (v: any) => v),
      findOne: jest.fn(async () => null),
      createQueryBuilder: jest.fn(() => qbWith([])),
    },
    prices: { save: jest.fn(async (v: any) => v), find: jest.fn(async () => []), findOne: jest.fn(async () => null) },
    accounts: { find: jest.fn(async () => []), save: jest.fn(async (v: any) => v) },
    tokens: { findOne: jest.fn(async () => null), save: jest.fn(async (v: any) => v) },
    esi: {
      getMarketPrices: jest.fn(async () => []),
      getMarketHistory: jest.fn(async () => []),
      getMarketOrders: jest.fn(async () => []),
      getCharacterOrders: jest.fn(async () => []),
      getCorpOrders: jest.fn(async () => []),
      refreshAccessToken: jest.fn(),
      getMarketRegionTypes: jest.fn(async () => []),
      getMarketStructureOrders: jest.fn(async () => []),
    },
    access: {
      scopeFor: jest.fn(async () => ({ unrestricted: true, orgIds: [] as number[], characterIds: [] as number[] })),
      can: jest.fn(async () => true),
      assertCan: jest.fn(async () => undefined),
      applyOrgColumnScope: jest.fn(),
      isPlatformPrivileged: jest.fn(() => true),
    },
    skills: { createQueryBuilder: jest.fn(() => qbWithRows([])) },
    diplomacy: { createQueryBuilder: jest.fn(() => qbWithRows([])) },
  };
  const deps = { ...defaults, ...overrides };
  const service = new MarketService(
    deps.orders, deps.watches, deps.history, deps.prices,
    deps.accounts, deps.tokens, deps.esi, deps.access,
    overrides.universe, deps.skills, deps.diplomacy,
  );
  return { service, deps };
}

describe('AddMarketTables 生产迁移', () => {
  it('up 建表并补齐告警列，down 完整回滚', async () => {
    const ds = new DataSource({
      type: 'better-sqlite3',
      database: ':memory:',
      entities: [],
      synchronize: false,
    });
    await ds.initialize();
    const qr = ds.createQueryRunner();
    // 模拟 InitialSchema 已建好的 price_watches
    await qr.query('CREATE TABLE "price_watches" ("id" integer PRIMARY KEY AUTOINCREMENT NOT NULL, "typeId" integer NOT NULL)');
    const migration = new AddMarketTables1797900000000();
    try {
      await migration.up(qr);
      expect(await qr.hasTable('market_prices')).toBe(true);
      expect(await qr.hasTable('price_history')).toBe(true);
      for (const col of ['watchPrice', 'alertMessage', 'lastAlertAt']) {
        expect(await qr.hasColumn('price_watches', col)).toBe(true);
      }
      // 重复执行不因列已存在而报错
      await migration.up(qr);

      await migration.down(qr);
      expect(await qr.hasTable('market_prices')).toBe(false);
      expect(await qr.hasTable('price_history')).toBe(false);
      expect(await qr.hasColumn('price_watches', 'alertMessage')).toBe(false);
    } finally {
      await qr.release();
      await ds.destroy();
    }
  });
});

describe('MarketService 参考价同步', () => {
  it('按 typeId 去重 upsert 并写入 syncedAt', async () => {
    const { service, deps } = createService();
    deps.esi.getMarketPrices.mockResolvedValue([
      { type_id: 100, average_price: 10, adjusted_price: 11 },
      { type_id: 100, average_price: 20, adjusted_price: 21 }, // 同源重复
      { type_id: 0, average_price: 99 }, // 非法 typeId
      { type_id: 200, average_price: 30, adjusted_price: 31 },
    ]);

    const result = await service.syncPrices();

    expect(result.synced).toBe(2);
    expect(result.syncedAt).toBeInstanceOf(Date);
    expect(deps.prices.save).toHaveBeenCalledTimes(1);
    const saved = deps.prices.save.mock.calls[0][0];
    expect(saved).toHaveLength(2);
    expect(saved[0]).toMatchObject({ typeId: 100, averagePrice: 20, adjustedPrice: 21 });
    expect(saved[1]).toMatchObject({ typeId: 200, averagePrice: 30 });
    expect(saved[0].syncedAt).toBe(result.syncedAt);
  });
});

describe('MarketService historyTrend 的 days 过滤', () => {
  const old = '2020-01-01';
  const recent = () => new Date().toISOString().slice(0, 10);
  const rows = [
    { date: old, avgPrice: 1, highest: 1, lowest: 1, volume: 1 },
    { date: recent(), avgPrice: 2, highest: 2, lowest: 2, volume: 2 },
  ];

  it('缓存命中时也按 days 过滤', async () => {
    const { service, deps } = createService({
      history: {
        create: jest.fn((v: any) => ({ ...v })),
        save: jest.fn(async (v: any) => v),
        findOne: jest.fn(async () => ({ generatedAt: Date.now() - 1000 })),
        createQueryBuilder: jest.fn(() => qbWith(rows)),
      },
    });
    const result = await service.historyTrend(10000001, 587, ' Tritanium ', 7);
    expect(result).toHaveLength(1);
    expect(result[0].date).toBe(recent());
    expect(deps.esi.getMarketHistory).not.toHaveBeenCalled();
  });

  it('ESI 失败回退时按 days 过滤', async () => {
    const { service, deps } = createService();
    deps.esi.getMarketHistory.mockRejectedValue(new Error('ESI down'));
    deps.history.createQueryBuilder.mockImplementation(() => qbWith(rows));
    const result = await service.historyTrend(10000001, 587, '', 7);
    expect(result).toHaveLength(1);
    expect(result[0].date).toBe(recent());
  });

  it('ESI 成功写入后返回也按 days 过滤，且只落库窗口内数据', async () => {
    const { service, deps } = createService();
    deps.esi.getMarketHistory.mockResolvedValue([
      { date: old, average: 1, highest: 1, lowest: 1, volume: 1 },
      { date: recent(), average: 2, highest: 2, lowest: 2, volume: 2 },
    ]);
    deps.history.findOne.mockImplementation(async (opts: any) =>
      opts?.where?.date ? null : null,
    );
    deps.history.createQueryBuilder.mockImplementation(() => qbWith(rows));

    const result = await service.historyTrend(10000001, 587, '', 7);

    expect(result).toHaveLength(1);
    expect(result[0].date).toBe(recent());
    expect(deps.history.save).toHaveBeenCalledTimes(1);
    expect(deps.history.save.mock.calls[0][0].date).toBe(recent());
  });
});

describe('MarketService 价格监控刷新', () => {
  it('计算买/卖/量、断货标记并在到价时写告警', async () => {
    const { service, deps } = createService();
    deps.watches.find.mockResolvedValue([
      { id: 1, typeId: 587, regionId: 10000001, typeName: '三钛合金', regionName: '吉他', watchPrice: 1100 },
      { id: 2, typeId: 34, regionId: 10000002, typeName: '其他', watchPrice: null },
    ]);
    deps.esi.getMarketOrders.mockResolvedValue([
      { is_buy_order: true, price: 900, volume_remain: 10 },
      { is_buy_order: false, price: 1050, volume_remain: 20 },
      { is_buy_order: false, price: 1200, volume_remain: 5 },
    ]);

    const result = await service.refreshWatches();

    expect(result).toEqual({ refreshed: 2, alerts: 1 });
    const first = deps.watches.update.mock.calls[0][1];
    expect(first).toMatchObject({ buy: 900, sell: 1050, volume: 35, outOfStock: false });
    expect(first.alertMessage).toContain('已到监控价');
    expect(first.lastAlertAt).toBeInstanceOf(Date);
    const second = deps.watches.update.mock.calls[1][1];
    expect(second.alertMessage).toBeNull();
    expect(second.lastAlertAt).toBeNull();
  });

  it('无挂单时标记断货', async () => {
    const { service, deps } = createService();
    deps.watches.find.mockResolvedValue([{ id: 3, typeId: 1, regionId: 2 }]);
    deps.esi.getMarketOrders.mockResolvedValue([]);
    await service.refreshWatches();
    expect(deps.watches.update.mock.calls[0][1]).toMatchObject({
      buy: 0, sell: 0, volume: 0, outOfStock: true,
    });
  });
});

describe('MarketService ESI 订单导入', () => {
  it('按 esiOrderId 去重，更新时保留本地 watchPrice', async () => {
    const { service, deps } = createService();
    deps.accounts.find.mockResolvedValue([
      { id: 1, characterId: 9001, corporationId: 100, scopes: 'esi-markets.read_character_orders.v1 esi-markets.read_corporation_orders.v1', accessToken: 't', tokenExpiresAt: new Date(Date.now() + 3600_000) },
    ]);
    deps.tokens.findOne.mockResolvedValue({
      scopes: 'esi-markets.read_character_orders.v1 esi-markets.read_corporation_orders.v1',
      accessToken: 't', tokenExpiresAt: new Date(Date.now() + 3600_000),
    });
    const mk = (id: number, price: number) => ({
      order_id: id, type_id: 587, region_id: 10000001, price,
      volume_remain: 5, volume_total: 10, is_buy_order: true, state: 'open',
    });
    deps.esi.getCharacterOrders.mockResolvedValue([mk(1, 10), mk(2, 20)]);
    deps.esi.getCorpOrders.mockResolvedValue([mk(1, 11), mk(3, 30)]);
    deps.orders.find.mockResolvedValue([{ id: 9, esiOrderId: 1, watchPrice: 888, state: 'open', orgId: 100 }]);

    const result = await service.importOrders({ source: 'all' } as ImportOrdersDto);

    expect(result.scanned).toBe(4);
    expect(result.imported).toBe(2);
    expect(result.updated).toBe(1);
    const saved = deps.orders.save.mock.calls[0][0];
    expect(saved).toHaveLength(3);
    const existing = saved.find((o: any) => o.id === 9);
    expect(existing.watchPrice).toBe(888);
    expect(existing.price).toBe(11);
    expect(saved.filter((o: any) => o.esiOrderId === 1)).toHaveLength(1);
  });

  it('导入时用 Universe 字典一次性补齐物品与区域名称', async () => {
    const universe = {
      resolve: jest.fn(async () => ({ 587: '三钛合金', 10000001: '吉他' })),
    };
    const { service, deps } = createService({ universe });
    deps.accounts.find.mockResolvedValue([
      { id: 1, characterId: 9001, corporationId: 100, scopes: 'esi-markets.read_character_orders.v1', accessToken: 't', tokenExpiresAt: new Date(Date.now() + 3600_000) },
    ]);
    deps.tokens.findOne.mockResolvedValue({
      scopes: 'esi-markets.read_character_orders.v1', accessToken: 't', tokenExpiresAt: new Date(Date.now() + 3600_000),
    });
    const mk = (id: number) => ({
      order_id: id, type_id: 587, region_id: 10000001, price: 10,
      volume_remain: 5, volume_total: 10, is_buy_order: true, state: 'open',
    });
    deps.esi.getCharacterOrders.mockResolvedValue([mk(1), mk(2)]);

    const result = await service.importOrders({ source: 'all' } as ImportOrdersDto);

    expect(result.imported).toBe(2);
    expect(universe.resolve).toHaveBeenCalledTimes(1);
    expect(universe.resolve).toHaveBeenCalledWith([587, 10000001]);
    const saved = deps.orders.save.mock.calls[0][0];
    expect(saved).toHaveLength(2);
    for (const row of saved) {
      expect(row).toMatchObject({ typeName: '三钛合金', regionName: '吉他' });
    }
  });

  it('更新已有订单时保留本地已登记的名称', async () => {
    const universe = {
      resolve: jest.fn(async () => ({ 587: 'ESI 名称', 10000001: 'ESI 区域' })),
    };
    const { service, deps } = createService({ universe });
    deps.accounts.find.mockResolvedValue([
      { id: 1, characterId: 9001, corporationId: 100, scopes: 'esi-markets.read_character_orders.v1', accessToken: 't', tokenExpiresAt: new Date(Date.now() + 3600_000) },
    ]);
    deps.tokens.findOne.mockResolvedValue({
      scopes: 'esi-markets.read_character_orders.v1', accessToken: 't', tokenExpiresAt: new Date(Date.now() + 3600_000),
    });
    deps.esi.getCharacterOrders.mockResolvedValue([
      { order_id: 1, type_id: 587, region_id: 10000001, price: 10, volume_remain: 5, volume_total: 10, is_buy_order: true, state: 'open' },
      { order_id: 2, type_id: 587, region_id: 10000001, price: 20, volume_remain: 5, volume_total: 10, is_buy_order: true, state: 'open' },
    ]);
    deps.orders.find.mockResolvedValue([{
      id: 9, esiOrderId: 1, watchPrice: 888, state: 'open', orgId: 100,
      typeName: '本地名称', regionName: '本地区域',
    }]);

    await service.importOrders({ source: 'all' } as ImportOrdersDto);

    const saved = deps.orders.save.mock.calls[0][0];
    const existing = saved.find((o: any) => o.id === 9);
    expect(existing).toMatchObject({ typeName: '本地名称', regionName: '本地区域', watchPrice: 888 });
    const created = saved.find((o: any) => o.esiOrderId === 2);
    expect(created).toMatchObject({ typeName: 'ESI 名称', regionName: 'ESI 区域' });
  });

  it('Universe 解析失败时订单仍导入且名称留空', async () => {
    const universe = { resolve: jest.fn(async () => { throw new Error('universe down'); }) };
    const { service, deps } = createService({ universe });
    deps.accounts.find.mockResolvedValue([
      { id: 1, characterId: 9001, corporationId: 100, scopes: 'esi-markets.read_character_orders.v1', accessToken: 't', tokenExpiresAt: new Date(Date.now() + 3600_000) },
    ]);
    deps.tokens.findOne.mockResolvedValue({
      scopes: 'esi-markets.read_character_orders.v1', accessToken: 't', tokenExpiresAt: new Date(Date.now() + 3600_000),
    });
    deps.esi.getCharacterOrders.mockResolvedValue([
      { order_id: 1, type_id: 587, region_id: 10000001, price: 10, volume_remain: 5, volume_total: 10, is_buy_order: true, state: 'open' },
    ]);

    await expect(service.importOrders({ source: 'all' } as ImportOrdersDto)).resolves.toMatchObject({ imported: 1 });
    const saved = deps.orders.save.mock.calls[0][0][0];
    expect(saved.typeName).toBeUndefined();
    expect(saved.regionName).toBeUndefined();
  });

  it('建筑市场订单同样补齐名称', async () => {
    const universe = {
      resolve: jest.fn(async () => ({ 587: '三钛合金', 10000002: '吉他' })),
    };
    const { service, deps } = createService({ universe });
    deps.accounts.find.mockResolvedValue([
      { id: 1, characterId: 9001, corporationId: 100, scopes: 'esi-markets.structure_markets.v1', accessToken: 't', tokenExpiresAt: new Date(Date.now() + 3600_000) },
    ]);
    deps.tokens.findOne.mockResolvedValue({
      scopes: 'esi-markets.structure_markets.v1', accessToken: 't', tokenExpiresAt: new Date(Date.now() + 3600_000),
    });
    deps.esi.getMarketStructureOrders.mockResolvedValue([
      { order_id: 55, type_id: 587, region_id: 10000002, price: 10, volume_remain: 5, volume_total: 10, is_buy_order: false, state: 'open' },
    ]);

    const rows = await service.structureOrders(123, { role: 'admin' } as any);

    expect(universe.resolve).toHaveBeenCalledWith([587, 10000002]);
    expect(rows[0]).toMatchObject({ esiOrderId: 55, typeName: '三钛合金', regionName: '吉他' });
  });
});

describe('MarketService 市场详情', () => {
  it('按订单量加权计算前 5% 均价、税后利润与历史指标，并复用快照缓存', async () => {
    const { service, deps } = createService();
    deps.esi.getMarketOrders.mockResolvedValue([
      { is_buy_order: false, price: 100, volume_remain: 100 },
      { is_buy_order: false, price: 110, volume_remain: 100 },
      { is_buy_order: true, price: 50, volume_remain: 100 },
      { is_buy_order: true, price: 40, volume_remain: 100 },
    ]);
    deps.prices.findOne.mockResolvedValue({ averagePrice: 120 });
    deps.history.createQueryBuilder.mockImplementation(() => qbWith([
      { date: '2026-12-01', avgPrice: 80, highest: 90, lowest: 70, volume: 100 },
      { date: '2026-12-02', avgPrice: 100, highest: 110, lowest: 90, volume: 300 },
    ]));

    const res: any = await service.detail(587, 10000001, 30);
    await service.detail(587, 10000001, 30);

    expect(res.bestSell).toBe(100);
    expect(res.bestBuy).toBe(50);
    expect(res.midPrice).toBe(75);
    expect(res.spread).toBe(50);
    expect(res.top5SellPrice).toBe(100);
    expect(res.top5BuyPrice).toBe(50);
    expect(res.taxRate).toBe(0.09);
    expect(res.profit).toBeCloseTo(100 * 0.91 - 50);
    expect(res.dailyVolume).toBe(200);
    expect(res.tradeDays).toBe('2/30');
    expect(res.median30).toBe(90);
    expect(res.globalAvg).toBe(120);
    expect(deps.esi.getMarketOrders).toHaveBeenCalledTimes(1);
  });

  it('按会计学/经纪人关系技能与外交声望估算税率', async () => {
    const { service, deps } = createService();
    deps.skills.createQueryBuilder.mockReturnValue(qbWithRows([
      { skillId: 16622, name: 'Accounting', trainedLevel: 5 },
      { skillId: 34489, name: 'Broker Relations', trainedLevel: 5 },
    ]));
    deps.diplomacy.createQueryBuilder.mockReturnValue(qbWithRows([
      { relation: 'blue', standing: 10 },
    ]));

    const res: any = await service.detail(587, 10000001, 30, { role: 'user', sub: 1 } as any);

    expect(res.taxEstimate).toMatchObject({
      accountingLevel: 5, brokerLevel: 5, standing: 10,
      transactionTax: 0.04, brokerFee: 0.005, rate: 0.045,
      source: 'estimate',
    });
  });

  it('无可见范围时返回不可见详情，不拉取 ESI', async () => {
    const { service, deps } = createService({
      access: {
        scopeFor: jest.fn(async () => ({ unrestricted: false, orgIds: [], characterIds: [] })),
      },
    });

    const res: any = await service.detail(587, 10000001, 30, { role: 'user', sub: 1 } as any);

    expect(res.visible).toBe(false);
    expect(deps.esi.getMarketOrders).not.toHaveBeenCalled();
  });
});

describe('MarketService 定时订单导入', () => {
  it('每 6 小时委托全量导入（无 actor）', async () => {
    const { service } = createService();
    const spy = jest.spyOn(service, 'importOrders').mockResolvedValue({ scanned: 2, imported: 1, updated: 1 });

    await service.handleOrderImportCron();

    expect(spy).toHaveBeenCalledTimes(1);
    expect(spy).toHaveBeenCalledWith({ source: 'all' });
  });

  it('导入锁被占用时跳过定时任务', async () => {
    const { service } = createService();
    const spy = jest.spyOn(service, 'importOrders').mockResolvedValue({ scanned: 2, imported: 1, updated: 1 });
    (service as any).importRunning = true;

    await expect(service.handleOrderImportCron()).resolves.toBeUndefined();

    expect(spy).not.toHaveBeenCalled();
  });
});

describe('MarketService 撤单校验', () => {
  it('重复撤单抛出 BadRequestException', async () => {
    const { service, deps } = createService();
    deps.orders.findOne.mockResolvedValue({ id: 1, orgId: 100, state: 'cancelled' });
    await expect(service.cancelOrder(1)).rejects.toBeInstanceOf(BadRequestException);
    expect(deps.orders.update).not.toHaveBeenCalled();
  });

  it('正常撤单执行状态更新', async () => {
    const { service, deps } = createService();
    deps.orders.findOne.mockResolvedValue({ id: 2, orgId: 100, state: 'open' });
    await service.cancelOrder(2);
    expect(deps.orders.update).toHaveBeenCalledWith(2, { state: 'cancelled' });
  });
});

describe('DTO 校验与权限元数据', () => {
  it('创建挂单拒绝非法方向与负价格', async () => {
    const dto = plainToInstance(CreateOrderDto, {
      orgId: 1, orgType: 'corporation', typeId: 587, regionId: 10000001,
      side: 'hold', price: -1, volumeRemain: 0,
    });
    const errors = await validate(dto);
    expect(errors.map((e) => e.property)).toEqual(expect.arrayContaining(['side', 'price', 'volumeRemain']));
  });

  it('列表查询把字符串数字转为数值（transform 语义）', async () => {
    const dto = plainToInstance(ListOrdersDto, {
      orgId: '12', typeId: '587', side: 'buy', state: 'open',
    });
    const errors = await validate(dto);
    expect(errors).toHaveLength(0);
    expect(dto.orgId).toBe(12);
    expect(dto.typeId).toBe(587);
  });

  it('创建监控接受 watchPrice 阈值', async () => {
    const dto = plainToInstance(CreateWatchDto, {
      orgId: 1, typeId: 587, regionId: 10000001, watchPrice: 1000,
    });
    expect(await validate(dto)).toHaveLength(0);
  });

  it('导入来源仅允许 character/corporation/all', async () => {
    const invalid = plainToInstance(ImportOrdersDto, { source: 'guild' });
    expect(await validate(invalid)).toHaveLength(1);
  });

  it('sync-prices 端点声明 @Roles(admin)', () => {
    const roles = Reflect.getMetadata(ROLES_KEY, MarketController.prototype.syncPrices);
    expect(roles).toEqual(['admin']);
  });
});
