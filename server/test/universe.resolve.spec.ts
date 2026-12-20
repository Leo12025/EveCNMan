import { UniverseService } from '../src/universe/universe.service';
import { MapService } from '../src/universe/map.service';

describe('UniverseService.resolve', () => {
  it('物品类型 ID 优先从本地 universe_types 解析，不再空等 universe/names', async () => {
    const esi = { resolveNames: jest.fn().mockResolvedValue({}) };
    const names = { find: jest.fn().mockResolvedValue([]) };
    const types = {
      find: jest.fn().mockResolvedValue([{ typeId: 32205, name: '中央墓地' }]),
    };
    const svc = new UniverseService(
      esi as any,
      names as any,
      {} as any,
      {} as any,
      types as any,
      {} as any,
      {} as any,
      { find: jest.fn().mockResolvedValue([]) } as any, // typeEffects
    );

    const result = await svc.resolve([32205, 910604]);

    expect(result[32205]).toBe('中央墓地');
    expect(esi.resolveNames).toHaveBeenCalledTimes(1);
    expect(esi.resolveNames.mock.calls[0][0]).toEqual([910604]);
  });
});

describe('UniverseService 新物品发现推送', () => {
  function makeSvc(knownTypeIds: number[], push: jest.Mock) {
    const esi = {
      resolveNames: jest.fn().mockResolvedValue({}),
      getAll: jest.fn((url: string) => {
        if (url.includes('categories')) return Promise.resolve([]);
        if (url.includes('groups')) return Promise.resolve([]);
        return Promise.resolve([1, 2, 3]);
      }),
      getUniverseTypeDirect: jest.fn((id: number) => Promise.resolve({ type_id: id, name: `物品${id}`, published: true })),
    };
    const qb = {
      insert: jest.fn().mockReturnThis(), into: jest.fn().mockReturnThis(),
      values: jest.fn().mockReturnThis(), orIgnore: jest.fn().mockReturnThis(), execute: jest.fn().mockResolvedValue({}),
    };
    const types = {
      find: jest.fn().mockResolvedValue(knownTypeIds.map((id) => ({ typeId: id }))),
      createQueryBuilder: jest.fn().mockReturnValue(qb),
    };
    const svc = new UniverseService(
      esi as any,
      { find: jest.fn().mockResolvedValue([]) } as any,
      {} as any,
      {} as any,
      types as any,
      { find: jest.fn().mockResolvedValue([]), createQueryBuilder: jest.fn().mockReturnValue(qb) } as any,
      { find: jest.fn().mockResolvedValue([]), createQueryBuilder: jest.fn().mockReturnValue(qb) } as any,
      { find: jest.fn().mockResolvedValue([]) } as any,
      { push } as any,
    );
    return { svc, esi };
  }

  it('每 5 个一组推送，超过则分组', async () => {
    const push = jest.fn().mockResolvedValue(undefined);
    const { svc } = makeSvc([1], push);
    const details = Array.from({ length: 12 }, (_, i) => ({ type_id: i + 10, name: `物品${i + 10}`, published: true }));

    await (svc as any).pushNewTypes(details);

    expect(push).toHaveBeenCalledTimes(3);
    expect(push.mock.calls[0][0].meta.typeIds).toEqual([10, 11, 12, 13, 14]);
    expect(push.mock.calls[1][0].meta.typeIds).toEqual([15, 16, 17, 18, 19]);
    expect(push.mock.calls[2][0].meta.typeIds).toEqual([20, 21]);
    // 走 new-item 事件，webhook 可订阅
    expect(push.mock.calls[0][0].event).toBe('new-item');
  });

  it('首轮全量同步（字典为空）不推送新增', async () => {
    const push = jest.fn().mockResolvedValue(undefined);
    const { svc } = makeSvc([], push);
    const spy = jest.spyOn(svc as any, 'pushNewTypes');

    await svc.syncItemTypes();

    expect(spy).not.toHaveBeenCalled();
    expect(push).not.toHaveBeenCalled();
  });

  it('增量同步发现新物品时触发推送', async () => {
    const push = jest.fn().mockResolvedValue(undefined);
    const { svc } = makeSvc([1], push);

    await svc.syncItemTypes();

    // 已有 1 条 → 非首轮；ESI 返回 [1,2,3] → 新增 2、3 两个，推送 1 组
    expect(push).toHaveBeenCalledTimes(1);
    expect(push.mock.calls[0][0].meta.typeIds).toEqual([2, 3]);
  });
});

describe('MapService.graph 所属势力', () => {
  it('节点携带主权归属与拥有者名称，并复用主权快照缓存', async () => {
    const esi = {
      getSovereigntyMap: jest.fn().mockResolvedValue([
        { solar_system_id: 100, alliance_id: 99000001, corporation_id: null, faction_id: null },
      ]),
      resolveNames: jest.fn().mockResolvedValue({ 99000001: '测试联盟' }),
    };
    const systems = {
      find: jest.fn().mockResolvedValue([
        { systemId: 100, name: '测试星系', security: 0.2, regionId: 1, constellationId: 2, stargates: '[]', planets: '[]' },
      ]),
    };
    const names = { find: jest.fn().mockResolvedValue([]) };
    const stargates = { find: jest.fn().mockResolvedValue([]) };
    const svc = new MapService(esi as any, systems as any, names as any, stargates as any);

    const first = await svc.graph();
    await svc.graph();

    expect(first.nodes[0].sovereignty).toEqual({
      allianceId: 99000001, corporationId: null, factionId: null,
      ownerId: 99000001, ownerName: '测试联盟',
    });
    expect(esi.getSovereigntyMap).toHaveBeenCalledTimes(1);
    expect(esi.resolveNames).toHaveBeenCalledTimes(1);
  });
});
