import { AssetsService } from '../src/assets/assets.service';
import { SrpService } from '../src/srp/srp.service';
import { StructureAlertService } from '../src/structures/structure-alert.service';
import { EsiSyncService } from '../src/esi/esi.sync.service';
import { ALLIANCES } from '../src/esi/mock-data';
import { Structure } from '../src/common/entities/structure.entity';
import { StructureAlert } from '../src/structures/structure-alert.entity';
import { SrpClaim } from '../src/srp/srp.entity';
import { SrpRule } from '../src/srp/srp-rule.entity';
import { Fleet } from '../src/fleet/fleet.entity';

describe('数据完整性与分页', () => {
  it('蓝图接口执行服务端分页并限制每页大小', async () => {
    const qb: any = {
      where: jest.fn().mockReturnThis(),
      andWhere: jest.fn().mockReturnThis(),
      orderBy: jest.fn().mockReturnThis(),
      skip: jest.fn().mockReturnThis(),
      take: jest.fn().mockReturnThis(),
      getManyAndCount: jest.fn().mockResolvedValue([[{ id: 1 }], 42]),
    };
    const assets = { createQueryBuilder: jest.fn(() => qb) };
    const service = new AssetsService(assets as any, {} as any, {} as any, {} as any, {} as any, {} as any);

    const result = await service.blueprints({ page: 2, pageSize: 0 });
    expect(qb.skip).toHaveBeenCalledWith(20);
    expect(qb.take).toHaveBeenCalledWith(20);
    expect(result).toEqual({ items: [{ id: 1 }], total: 42, page: 2, pageSize: 20 });

    await service.blueprints({ page: 1, pageSize: 500 });
    expect(qb.take).toHaveBeenLastCalledWith(200);
  });

  it('SRP 导入保存真实 killmail hash，拒绝无效 hash', async () => {
    const claims = {
      create: jest.fn((data: any) => data),
      save: jest.fn(async (data: any) => ({ id: 1, ...data })),
    };
    const esi = {
      getKillmail: jest.fn().mockResolvedValue({
        victim: { ship_type_id: 123, character_id: 456, items: [] },
      }),
      resolveName: jest.fn().mockResolvedValue('Ship'),
    };
    const access = { assertCan: jest.fn().mockResolvedValue(undefined) };
    const service = new SrpService(claims as any, { find: jest.fn().mockResolvedValue([]) } as any, esi as any, {} as any, access as any);
    const actor = { sub: 1, role: 'super_admin' } as any;
    const hash = 'a'.repeat(40);

    const saved = await service.importKillmail({ orgId: 1, orgType: 'corporation', killmailId: 999, hash }, actor);
    expect(saved.killmailHash).toBe(hash);
    await expect(
      service.importKillmail({ orgId: 1, orgType: 'corporation', killmailId: 999, hash: 'short' }, actor),
    ).rejects.toThrow(/hash 无效/);
  });

  it('结构告警按字符串保存大结构 ID', async () => {
    const alerts = {
      create: jest.fn((data: any) => data),
      save: jest.fn(async (data: any) => ({ id: 1, ...data })),
    };
    const service = new StructureAlertService(alerts as any, {} as any, {} as any);
    const bigId = '9007199254740993123';

    await service.create(bigId, 'permission-change', 'title', 'message');
    expect(alerts.create).toHaveBeenCalledWith(expect.objectContaining({ structureId: bigId }));
  });

  it('清空演示数据时清理结构、告警、SRP、舰队等派生表', async () => {
    const demoOrgId = ALLIANCES[0].id;
    const orgs = {
      find: jest.fn().mockResolvedValue([{ id: demoOrgId }]),
      delete: jest.fn().mockResolvedValue({ affected: 1 }),
    };
    const memberships = {
      find: jest.fn().mockResolvedValue([{ characterId: 555 }]),
      delete: jest.fn().mockResolvedValue({ affected: 1 }),
    };
    const tables = new Map<any, string>([
      [Fleet, 'fleets'],
      [Structure, 'structures'],
      [StructureAlert, 'structure_alerts'],
      [SrpClaim, 'srp_claims'],
      [SrpRule, 'srp_rules'],
    ]);
    const queries: string[] = [];
    const dataSource = {
      getRepository: jest.fn(() => ({ find: jest.fn().mockResolvedValue([{ id: 77 }]) })),
      getMetadata: jest.fn((target: any) => ({
        tableName: tables.get(target) || target.name,
        findColumnWithPropertyName: (name: string) => ({ databaseName: name }),
      })),
      driver: { escape: (name: string) => `"${name}"` },
      query: jest.fn(async (sql: string) => {
        queries.push(sql);
        return { changes: 1 };
      }),
    };
    const service = new EsiSyncService(
      {} as any,
      {} as any,
      {} as any, // tokens
      orgs as any,
      memberships as any,
      {} as any,
      { delete: jest.fn().mockResolvedValue({ affected: 1 }) } as any,
      { delete: jest.fn().mockResolvedValue({ affected: 1 }) } as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      dataSource as any,
    );

    const result = await service.clearDemoData();
    expect(result.deletedOrgs).toBe(1);
    expect(result.related.structures).toBeGreaterThan(0);
    expect(queries.join('\n')).toContain('DELETE FROM "structures"');
    expect(queries.join('\n')).toContain('DELETE FROM "structure_alerts"');
    expect(queries.join('\n')).toContain('DELETE FROM "srp_claims"');
    expect(queries.join('\n')).toContain('DELETE FROM "fleets"');
  });
});
