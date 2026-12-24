import 'reflect-metadata';
import { DataSource } from 'typeorm';
import { Killmail, KillmailCelestial, KillmailParticipant } from '../src/common/entities/killmail.entity';
import { KillmailService } from '../src/killmail/killmail.service';
import { KillmailMarketService } from '../src/killmail/killmail-market.service';
import { KillmailCelestialService } from '../src/killmail/killmail-celestial.service';
import { describeFlag } from '../src/killmail/killmail-flags';
import { MarketPrice } from '../src/market/market-price.entity';

const admin: any = { sub: 1, username: 'admin', role: 'admin' };

describe('Killmail 详情增强', () => {
  let ds: DataSource;
  let service: KillmailService;

  beforeAll(async () => {
    ds = new DataSource({
      type: 'better-sqlite3',
      database: ':memory:',
      entities: [Killmail, KillmailParticipant, KillmailCelestial, MarketPrice],
      synchronize: true,
      dropSchema: true,
    });
    await ds.initialize();
    const killmails = ds.getRepository(Killmail);
    const participants = ds.getRepository(KillmailParticipant);
    const celestials = ds.getRepository(KillmailCelestial);
    const prices = ds.getRepository(MarketPrice);

    await killmails.save([
      killmails.create({
        killmailId: 9001,
        hash: 'hash-9001',
        killTime: new Date('2026-12-24T11:27:10Z'),
        solarSystemId: 30000142,
        solarSystemName: 'Jita',
        victimCharacterId: 100,
        victimCharacterName: 'Pilot A',
        victimCorporationId: 1000,
        victimCorporationName: 'Corp A',
        victimShipTypeId: 587,
        victimShipName: 'Rifter',
        victimValue: 20_000_000,
        victimDamageTaken: 2602,
        securityStatus: 0.945,
        victimPositionJson: JSON.stringify({ x: 0, y: 0, z: 0 }),
        attackerCount: 1,
        participantsJson: JSON.stringify([{
          character_id: 200,
          character_name: 'Pilot B',
          corporation_id: 2000,
          damage_done: 2602,
          final_blow: true,
          ship_type_id: 582,
          weapon_type_id: 2488,
        }]),
        itemsJson: JSON.stringify([
          { itemTypeId: 2048, name: 'Damage Control II', quantityDestroyed: 1, quantityDropped: 0, flag: 11, value: 1_000_000 },
          { itemTypeId: 12267, name: 'Heavy Missile Launcher I', quantityDestroyed: 0, quantityDropped: 2, flag: 27, value: 800_000 },
          { itemTypeId: 28668, name: 'Cargo Item', quantityDestroyed: 0, quantityDropped: 100, flag: 5, value: 5_000_000 },
        ]),
      }),
      killmails.create({
        killmailId: 9002,
        hash: 'hash-9002',
        killTime: new Date('2026-12-24T11:30:00Z'),
        solarSystemId: 30000142,
        solarSystemName: 'Jita',
        victimCharacterId: 100,
        victimCharacterName: 'Pilot A',
        victimShipTypeId: 584,
        victimShipName: 'Rifter',
        victimValue: 1_000,
      }),
    ]);
    await participants.save([
      participants.create({ killmailId: 9001, characterId: 100, characterName: 'Pilot A', side: 'victim' }),
      participants.create({ killmailId: 9001, characterId: 200, characterName: 'Pilot B', side: 'attacker', finalAttacker: true, damageDone: 2602 }),
    ]);
    await celestials.save(celestials.create({
      entityId: 40009082,
      systemId: 30000142,
      name: 'Jita IV',
      category: 'planet',
      x: 0,
      y: 2_000_000,
      z: 0,
    }));
    await prices.save([
      prices.create({ typeId: 587, averagePrice: 100_000 }),
      prices.create({ typeId: 2048, averagePrice: 500_000 }),
      prices.create({ typeId: 12267, averagePrice: 400_000 }),
      prices.create({ typeId: 28668, averagePrice: 50_000 }),
    ]);

    const mockEsi: any = {
      getMarketOrders: jest.fn(async (regionId: number) => regionId !== 10000002 ? [] : [
        { type_id: 587, location_id: 60003760, price: 200_000, is_buy_order: false },
        { type_id: 587, location_id: 60003760, price: 150_000, is_buy_order: true },
        { type_id: 2048, location_id: 60003760, price: 600_000, is_buy_order: false },
        { type_id: 12267, location_id: 60003760, price: 410_000, is_buy_order: false },
        { type_id: 28668, location_id: 60003760, price: 55_000, is_buy_order: false },
        { type_id: 28668, location_id: 60003760, price: 45_000, is_buy_order: true },
      ]),
      resolveNames: jest.fn(async () => ({})),
    };
    const markets = new KillmailMarketService(mockEsi, prices);
    const celestialService = new KillmailCelestialService(mockEsi, celestials);
    service = new KillmailService(
      killmails,
      participants,
      {} as any,
      {} as any,
      { find: jest.fn(async () => [{ typeId: 2488, name: '200mm Railgun I' }, { typeId: 582, name: 'Tristan' }]) } as any,
      { findOne: jest.fn(async () => ({ name: 'Jita', security: 0.945, regionId: 10000002 })) } as any,
      prices,
      mockEsi,
      {} as any,
      { isPlatformPrivileged: jest.fn(() => true), visibleOrgIds: jest.fn(async () => []) } as any,
      markets,
      celestialService,
    );
  });

  afterAll(async () => {
    await ds.destroy();
  });

  it('识别 EVE 装配槽位 flag', () => {
    expect(describeFlag(5)).toMatchObject({ group: '货舱', fitted: false });
    expect(describeFlag(11)).toMatchObject({ group: '低槽', slot: '低槽1', fitted: true });
    expect(describeFlag(27)).toMatchObject({ group: '高槽', slot: '高槽1', fitted: true });
    expect(describeFlag(92)).toMatchObject({ group: '改装件', fitted: true });
    expect(describeFlag(125)).toMatchObject({ group: '子系统', fitted: true });
    expect(describeFlag(87)).toMatchObject({ group: '无人机', fitted: true });
  });

  it('市场估值按站点最优卖价/收价计算掉落与摧毁', async () => {
    const market = new KillmailMarketService(
      { getMarketOrders: jest.fn(async () => []) } as any,
      ds.getRepository(MarketPrice),
    );
    const result = await market.valuation(
      587,
      [{ itemTypeId: 2048, quantityDestroyed: 1, quantityDropped: 0 }],
      { id: 'region:10000002', label: '区域', regionId: 10000002 },
    );
    // 订单不可用时回退到全市场均价
    expect(result.source).toBe('fallback');
    expect(result.shipValue).toBe(100_000);
    expect(result.destroyedValue).toBe(600_000);
    expect(result.totalValue).toBe(600_000);
    expect(result.quotes[2048]).toEqual({ minSell: 500_000, maxBuy: 500_000 });
  });

  it('详情返回伤害、安全等级、天体距离、物品分组与市场估值', async () => {
    const d = await service.detail(9001, admin, 'jita');
    expect(d.damageTaken).toBe(2602);
    expect(d.securityStatus).toBe(0.945);
    expect(d.nearestCelestial).toMatchObject({ name: 'Jita IV', distanceKm: 2000 });
    expect(d.market.id).toBe('jita');
    expect(d.shipValue).toBe(200_000);
    expect(d.droppedValue).toBe(410_000 * 2 + 55_000 * 100);
    expect(d.destroyedValue).toBe(200_000 + 600_000);
    expect(d.totalValue).toBe(d.droppedValue + d.destroyedValue);
    expect(d.itemGroups.map((g: any) => g.group)).toEqual(expect.arrayContaining(['低槽', '高槽', '货舱']));
    expect(d.fittedItems).toHaveLength(2);
    expect(d.rawAttackers[0]).toMatchObject({ weapon_type_id: 2488, final_blow: true });
    expect(d.related.map((r: any) => r.killmailId)).toContain(9002);
    expect(d.externalLinks.killboard).toBe('https://kb.ceve-market.org/kill/9001/');
    expect(d.externalLinks.fitting).toBe('/#/fitting-lab?killmail=9001');
  });

  it('可切换市场并保留权限校验所需字段', async () => {
    const d = await service.detail(9001, admin, 'amarr');
    expect(d.market.id).toBe('amarr');
    // 阿玛尔区域无订单，回退到全市场均价
    expect(d.valuationSource).toBe('fallback');
    expect(d.quotes[587].minSell).toBe(100_000);
  });
});
