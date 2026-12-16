import { UniverseService } from '../src/universe/universe.service';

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
