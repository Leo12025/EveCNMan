import 'reflect-metadata';
import { DataSyncService } from '../src/data-sync/data-sync.service';
import { KillmailService } from '../src/killmail/killmail.service';
import { SyncStatusService, SYNC_SCHEDULES } from '../src/common/sync-status.service';

function createDataSync(overrides: Record<string, any> = {}) {
  const universe = overrides.universe ?? {
    syncUniverse: jest.fn(async () => ({ systems: 10, names: 20, stargates: 5 })),
    syncItemTypes: jest.fn(async () => ({ types: 100, groups: 8, categories: 3 })),
  };
  const market = overrides.market ?? { syncPrices: jest.fn(async () => ({ synced: 30 })) };
  const killmails = overrides.killmails ?? {
    syncAllEligible: jest.fn(async () => ({ characters: 2, corporations: 1, found: 7, saved: 5, failed: 0, errors: [] })),
  };
  const esiSync = overrides.esiSync ?? {
    syncAllBound: jest.fn(async () => ({ characters: 3, organizations: 1, alliances: 0, failed: 0, skipped: false })),
    syncPublicExtras: jest.fn(async () => ({ war: 4, sovereignty: 2 })),
  };
  const logs = overrides.logs ?? {
    create: jest.fn((v: any) => ({ ...v })),
    save: jest.fn(async (v: any) => v),
  };
  const statusStore = overrides.statusStore ?? new SyncStatusService();
  const service = new DataSyncService(
    universe as any,
    market as any,
    killmails as any,
    esiSync as any,
    logs as any,
    statusStore as any,
  );
  return { service, universe, market, killmails, esiSync, logs, statusStore };
}

describe('DataSyncService 统一同步编排', () => {
  it('默认快速同步覆盖全部四个维度并汇总结果', async () => {
    const { service, universe, market, killmails, esiSync, logs } = createDataSync();
    const res = await service.quickSync();

    expect(res.ok).toBe(true);
    expect(res.parts).toEqual(['system', 'killmails', 'players', 'public']);
    expect(universe.syncUniverse).toHaveBeenCalledTimes(1);
    expect(universe.syncItemTypes).toHaveBeenCalledTimes(1);
    expect(market.syncPrices).toHaveBeenCalledTimes(1);
    expect(killmails.syncAllEligible).toHaveBeenCalledTimes(1);
    expect(esiSync.syncAllBound).toHaveBeenCalledTimes(1);
    expect(esiSync.syncPublicExtras).toHaveBeenCalledTimes(1);
    expect(res.results.system.starmap.systems).toBe(10);
    expect(res.results.killmails.saved).toBe(5);
    expect(res.results.players.characters).toBe(3);
    expect(res.results.public.war).toBe(4);
    // 每个维度写一条同步日志
    expect(logs.save).toHaveBeenCalledTimes(4);
  });

  it('按 parts 仅执行指定维度', async () => {
    const { service, universe, killmails, esiSync } = createDataSync();
    const res = await service.quickSync(['killmails']);

    expect(res.parts).toEqual(['killmails']);
    expect(killmails.syncAllEligible).toHaveBeenCalledTimes(1);
    expect(universe.syncUniverse).not.toHaveBeenCalled();
    expect(esiSync.syncAllBound).not.toHaveBeenCalled();
  });

  it('未知 part 被过滤，全部无效时不执行任何维度', async () => {
    const { service, universe } = createDataSync();
    const mixed = await service.quickSync(['system', 'bogus' as any]);
    expect(mixed.parts).toEqual(['system']);
    const none = await service.quickSync(['bogus' as any]);
    expect(none.parts).toEqual([]);
    expect(universe.syncUniverse).toHaveBeenCalledTimes(1); // 仅 mixed 调用一次
  });

  it('单项失败不阻断其余维度，并在结果中标记失败', async () => {
    const killmails = {
      syncAllEligible: jest.fn(async () => { throw new Error('ESI 不可用'); }),
    };
    const { service, esiSync, logs } = createDataSync({ killmails });
    const res = await service.quickSync(['killmails', 'public']);

    expect(res.ok).toBe(false);
    expect(res.results.killmails).toEqual({ error: 'ESI 不可用' });
    expect(res.results.public.war).toBe(4);
    expect(esiSync.syncPublicExtras).toHaveBeenCalledTimes(1);
    expect(logs.save).toHaveBeenCalledTimes(2);
  });

  it('系统数据单项失败被隔离，其他项仍返回计数', async () => {
    const universe = {
      syncUniverse: jest.fn(async () => { throw new Error('universe down'); }),
      syncItemTypes: jest.fn(async () => ({ types: 100 })),
    };
    const { service } = createDataSync({ universe });
    const r = await service.syncSystemData();

    expect(r.starmap).toBeNull();
    expect(r.itemTypes.types).toBe(100);
    expect(r.marketPrices.synced).toBe(30);
    expect(r.errors).toHaveLength(1);
    expect(r.errors[0]).toContain('universe down');
  });

  it('快速同步进行中再次调用返回 running，不重复执行', async () => {
    let release: () => void = () => {};
    const gate = new Promise<void>((r) => { release = r; });
    const killmails = { syncAllEligible: jest.fn(async () => { await gate; return { saved: 1 }; }) };
    const { service, killmails: km } = createDataSync({ killmails });

    const first = service.quickSync(['killmails']);
    const second = await service.quickSync(['killmails']);
    expect(second.running).toBe(true);
    expect(second.ok).toBe(false);
    expect(km.syncAllEligible).toHaveBeenCalledTimes(1);

    release();
    await first;
    expect(service.status().running).toBe(false);
  });
});

describe('同步状态查询（调度时间 + 最后规模）', () => {
  it('status 返回全部任务的调度配置与最后运行记录', async () => {
    const { service, statusStore } = createDataSync();
    await service.quickSync(['system', 'killmails']);

    const snapshot = service.status().tasks;
    expect(snapshot).toHaveLength(SYNC_SCHEDULES.length);
    expect(snapshot.map((t: any) => t.key)).toEqual([
      'system', 'killmails', 'players', 'public', 'tokens', 'backup', 'cleanup', 'news',
    ]);

    const system = snapshot.find((t: any) => t.key === 'system')!;
    expect(system.cronText).toBe('每周日 05:00');
    expect(system.lastRun).not.toBeNull();
    expect(system.lastRun.status).toBe('success');
    expect(system.lastRun.source).toBe('quick');
    expect(system.lastRun.scale).toMatchObject({ systems: 10, stargates: 5, types: 100, prices: 30 });
    expect(system.lastRun.scaleText).toContain('星系 10');

    const kb = snapshot.find((t: any) => t.key === 'killmails')!;
    expect(kb.cronText).toBe('每小时第 20 分钟');
    expect(kb.lastRun.scale).toMatchObject({ characters: 2, corporations: 1, found: 7, saved: 5 });
    expect(kb.lastRun.scaleText).toContain('新增 5');

    // 未运行过的任务 lastRun 为 null
    const backup = snapshot.find((t: any) => t.key === 'backup')!;
    expect(backup.cronText).toBe('每 24 小时');
    expect(backup.lastRun).toBeNull();
  });

  it('定时任务入口也写入状态，来源标记为 schedule', async () => {
    const { service, statusStore } = createDataSync();
    await service.runScheduled('players');

    const run = statusStore.get('players')!;
    expect(run).toBeDefined();
    expect(run.source).toBe('schedule');
    expect(run.scale).toMatchObject({ characters: 3, organizations: 1, alliances: 0 });
    expect(run.scaleText).toContain('角色 3');
  });

  it('系统数据部分失败标记为 partial，规模仅统计成功项', async () => {
    const universe = {
      syncUniverse: jest.fn(async () => { throw new Error('universe down'); }),
      syncItemTypes: jest.fn(async () => ({ types: 100, groups: 8, categories: 3 })),
    };
    const { service, statusStore } = createDataSync({ universe });
    await service.quickSync(['system']);

    const run = statusStore.get('system')!;
    expect(run.status).toBe('partial');
    expect(run.scale.systems).toBe(0);
    expect(run.scale.types).toBe(100);
    expect(run.message).toContain('universe down');
  });

  it('演示环境跳过玩家同步时记录为部分成功并说明原因', async () => {
    const esiSync = {
      syncAllBound: jest.fn(async () => ({ characters: 0, organizations: 0, alliances: 0, failed: 0, skipped: true })),
      syncPublicExtras: jest.fn(async () => ({})),
    };
    const { service, statusStore } = createDataSync({ esiSync });
    await service.runScheduled('players');

    const run = statusStore.get('players')!;
    expect(run.status).toBe('partial');
    expect(run.scaleText).toContain('演示环境跳过');
  });

  it('SyncStatusService 仅保留每个任务最后一次运行', () => {
    const store = new SyncStatusService();
    store.record('tokens', {
      durationMs: 10, status: 'success', source: 'schedule',
      scale: { refreshed: 1 }, scaleText: '成功 1',
    });
    const first = store.get('tokens')!.at;
    store.record('tokens', {
      durationMs: 20, status: 'partial', source: 'schedule',
      scale: { refreshed: 0, failed: 1 }, scaleText: '失败 1',
    });
    const last = store.get('tokens')!;
    expect(Date.parse(last.at)).toBeGreaterThanOrEqual(Date.parse(first));
    expect(last.status).toBe('partial');
    expect(last.scale).toEqual({ refreshed: 0, failed: 1 });
    expect(store.snapshot().find((t) => t.key === 'tokens')!.lastRun).toBe(last);
  });
});

describe('KillmailService 批量同步', () => {
  const KILL_SCOPE = 'esi-killmails.read_killmails.v1';
  const CORP_SCOPE = 'esi-killmails.read_corporation_killmails.v1';

  function createKillmailService(accounts: any[], orgs: any[]) {
    const esi = {
      getCharacterKillmailsList: jest.fn(async () => [{ killmail_id: 1, killmail_hash: 'a'.repeat(64) }]),
      getCorporationKillmails: jest.fn(async () => [{ killmail_id: 2, killmail_hash: 'b'.repeat(64) }]),
      refreshAccessToken: jest.fn(),
    };
    const service = new KillmailService(
      {} as any, {} as any,
      { find: jest.fn(async () => accounts), save: jest.fn(async (a: any) => a) } as any,
      { find: jest.fn(async () => orgs) } as any,
      {} as any, {} as any, {} as any,
      esi as any,
      {} as any,
      { isPlatformPrivileged: jest.fn(() => false) } as any,
      {} as any,
      {} as any,
    );
    // 让 saveKillmails 变成可控桩，避免依赖真实详情接口
    (service as any).saveKillmails = jest.fn(async (pairs: any[]) => ({
      saved: pairs.length, skipped: 0, failed: 0,
    }));
    return { service, esi };
  }

  it('仅同步具备角色击杀 scope 且有 token 的角色', async () => {
    const accounts = [
      { id: 1, characterId: 11, characterName: 'A', scopes: KILL_SCOPE, accessToken: 't1' },
      { id: 2, characterId: 12, characterName: 'B', scopes: '', accessToken: 't2' },
      { id: 3, characterId: 13, characterName: 'C', scopes: KILL_SCOPE, accessToken: null },
    ];
    const { service } = createKillmailService(accounts, []);
    const r = await service.syncAllEligible();

    expect(r.characters).toBe(1);
    expect(r.saved).toBe(1);
    expect(r.failed).toBe(0);
  });

  it('军团击杀按具备军团 scope 的角色去重到军团维度', async () => {
    const accounts = [
      { id: 1, characterId: 11, characterName: 'A', scopes: CORP_SCOPE, corporationId: 100, accessToken: 't1' },
      { id: 2, characterId: 12, characterName: 'B', scopes: CORP_SCOPE, corporationId: 100, accessToken: 't2' },
    ];
    const orgs = [{ id: 100, type: 'corporation', name: 'Corp' }];
    const { service, esi } = createKillmailService(accounts, orgs);
    const r = await service.syncAllEligible();

    expect(r.corporations).toBe(1);
    expect(esi.getCorporationKillmails).toHaveBeenCalledTimes(1);
  });

  it('单个角色失败不影响其余角色，失败计入汇总', async () => {
    const accounts = [
      { id: 1, characterId: 11, characterName: 'A', scopes: KILL_SCOPE, accessToken: 't1' },
      { id: 2, characterId: 12, characterName: 'B', scopes: KILL_SCOPE, accessToken: 't2' },
    ];
    const { service } = createKillmailService(accounts, []);
    (service as any).syncCharacterCore = jest.fn()
      .mockRejectedValueOnce(new Error('boom'))
      .mockResolvedValueOnce({ found: 1, saved: 1 });
    const r = await service.syncAllEligible();

    expect(r.characters).toBe(1);
    expect(r.failed).toBe(1);
    expect(r.errors[0]).toContain('boom');
  });
});
