import 'reflect-metadata';
import { DataSource } from 'typeorm';
import { Killmail, KillmailCelestial, KillmailParticipant } from '../src/common/entities/killmail.entity';
import { KillmailService } from '../src/killmail/killmail.service';
import { KillmailMarketService } from '../src/killmail/killmail-market.service';
import { KillmailCelestialService } from '../src/killmail/killmail-celestial.service';
import { MarketPrice } from '../src/market/market-price.entity';
import { AuthUser } from '../src/common/decorators/current-user.decorator';

const admin: AuthUser = { sub: 1, username: 'admin', role: 'admin' };
const member: AuthUser = { sub: 2, username: 'member', role: 'member' };

function seedKillmail(
  killmailId: number,
  victim: Partial<Killmail>,
  victimCharId: number,
  victimCorpId: number,
  attackerCharId: number,
  attackerCorpId: number,
) {
  return {
    killmail: {
      killmailId,
      hash: `hash-${killmailId}`,
      killTime: new Date('2026-01-01T00:00:00Z'),
      solarSystemId: 30000142,
      solarSystemName: 'Jita',
      victimValue: 1_000_000,
      attackerCount: 1,
      participantsJson: '[]',
      itemsJson: '[]',
      ...victim,
    } as Killmail,
    participants: [
      {
        killmailId,
        characterId: victimCharId,
        characterName: `char-${victimCharId}`,
        corporationId: victimCorpId,
        side: 'victim',
        finalAttacker: false,
        damageDone: 0,
      } as KillmailParticipant,
      {
        killmailId,
        characterId: attackerCharId,
        characterName: `char-${attackerCharId}`,
        corporationId: attackerCorpId,
        side: 'attacker',
        finalAttacker: true,
        damageDone: 100,
      } as KillmailParticipant,
    ],
  };
}

describe('KillmailService', () => {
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
    const seeds = [
      seedKillmail(1001, {
        victimCharacterId: 10,
        victimCharacterName: 'char-10',
        victimCorporationId: 100,
        victimShipTypeId: 1,
        victimShipName: 'Rifter',
        finalAttackerCharacterId: 20,
        finalAttackerCorporationId: 200,
        victimValue: 1_000_000,
        itemsJson: JSON.stringify([
          { itemTypeId: 1, name: 'Rifter', quantityDestroyed: 1, quantityDropped: 0, value: 1_000_000 },
          { itemTypeId: 2, name: 'Incursus', quantityDestroyed: 0, quantityDropped: 2, value: 400_000 },
        ]),
      }, 10, 100, 20, 200),
      seedKillmail(1002, {
        victimCharacterId: 20,
        victimCharacterName: 'char-20',
        victimCorporationId: 200,
        victimShipTypeId: 2,
        victimShipName: 'Incursus',
        finalAttackerCharacterId: 10,
        finalAttackerCorporationId: 100,
        victimValue: 2_000_000,
      }, 20, 200, 10, 100),
      seedKillmail(1003, {
        victimCharacterId: 30,
        victimCharacterName: 'char-30',
        victimCorporationId: 300,
        victimShipTypeId: 3,
        victimShipName: 'Slasher',
        finalAttackerCharacterId: 40,
        finalAttackerCorporationId: 400,
        victimValue: 500_000,
      }, 30, 300, 40, 400),
    ];
    for (const s of seeds) {
      await killmails.save(killmails.create(s.killmail));
      await participants.save(participants.create(s.participants));
    }

    const marketPrices = ds.getRepository(MarketPrice);
    await marketPrices.save([
      marketPrices.create({ typeId: 1, averagePrice: 1_500_000, adjustedPrice: 1_400_000 }),
      marketPrices.create({ typeId: 2, averagePrice: 0, adjustedPrice: 900_000 }),
    ]);

    const mockEsi = {
      resolveNames: jest.fn().mockResolvedValue({}),
      getMarketPrices: jest.fn().mockResolvedValue([]),
      getMarketOrders: jest.fn().mockResolvedValue([]),
    } as any;
    service = new KillmailService(
      killmails,
      participants,
      { find: jest.fn().mockResolvedValue([]) } as any,
      { find: jest.fn().mockResolvedValue([]), findOne: jest.fn() } as any,
      { find: jest.fn().mockResolvedValue([]) } as any,
      { findOne: jest.fn().mockResolvedValue({ name: 'Jita' }) } as any,
      marketPrices,
      mockEsi,
      { visibleCharacterIds: jest.fn().mockResolvedValue([10]) } as any,
      {
        isPlatformPrivileged: jest.fn((role?: string) => ['super_admin', 'admin', 'officer'].includes(role || '')),
        visibleOrgIds: jest.fn().mockResolvedValue([]),
      } as any,
      new KillmailMarketService(mockEsi, marketPrices),
      new KillmailCelestialService(mockEsi, ds.getRepository(KillmailCelestial)),
    );
  });

  afterAll(async () => {
    await ds.destroy();
  });

  it('管理员统计覆盖全部击杀', async () => {
    const stats = await service.stats(admin);
    expect(stats.total).toBe(3);
    expect(stats.kills).toBe(3);
    expect(stats.losses).toBe(3);
    expect(stats.killValue).toBe(3_500_000);
    expect(stats.lossValue).toBe(3_500_000);
    expect(stats.topShips).toHaveLength(3);
  });

  it('普通用户统计只计入可见角色参与的击杀', async () => {
    const stats = await service.stats(member);
    expect(stats.total).toBe(2);
    expect(stats.kills).toBe(1);
    expect(stats.losses).toBe(1);
    expect(stats.killValue).toBe(2_000_000);
    expect(stats.lossValue).toBe(1_000_000);
  });

  it('列表按 side 过滤并遵循可见范围', async () => {
    const all = await service.list(member, {});
    expect(all.total).toBe(2);
    const attacker = await service.list(member, { side: 'attacker' });
    expect(attacker.total).toBe(1);
    expect(attacker.items[0].killmailId).toBe(1002);
  });

  it('详情拒绝查看不可见击杀', async () => {
    await expect(service.detail(1001, member)).resolves.toMatchObject({ killmailId: 1001 });
    await expect(service.detail(1003, member)).rejects.toThrow('无权查看该击杀记录');
  });

  it('详情返回当前市场价并与损失时估值对比', async () => {
    const detail = await service.detail(1001, admin);
    expect(detail.items[0]).toMatchObject({ currentPrice: 1_500_000, currentValue: 1_500_000 });
    // 均价为 0 时回退到调整价
    expect(detail.items[1]).toMatchObject({ currentPrice: 900_000, currentValue: 1_800_000 });
    expect(detail.itemCurrentValue).toBe(3_300_000);
    expect(detail.itemHistoricalValue).toBe(1_400_000);
  });
});
