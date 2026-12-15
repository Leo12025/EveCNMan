import { StructuresService } from '../src/structures/structures.service';

describe('StructuresService upsert', () => {
  function createService(repo: any) {
    return new StructuresService(
      repo,
      {} as any,
      {} as any,
      {} as any,
      { create: jest.fn() } as any,
      {} as any,
    );
  }

  it('updates an existing structure by id even when its owner changes', async () => {
    const previous = {
      id: '1',
      corporationId: 10,
      allianceId: 99,
      aclHash: null,
    };
    const repo = {
      find: jest.fn()
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([previous]),
      create: jest.fn(() => ({})),
      save: jest.fn(async (entity: any) => entity),
      delete: jest.fn(),
    };
    const service = createService(repo);

    await service.saveStructures(20, [{
      structure_id: 1,
      name: '前线精炼厂',
      type_id: 35834,
      system_id: 30000142,
      state: 'shield_vulnerable',
      fuel_expires: '2026-12-16T00:00:00.000Z',
      state_timer_start: '2026-12-15T00:00:00.000Z',
      state_timer_end: '2026-12-15T04:00:00.000Z',
      reinforce_hour: 22,
    }]);

    expect(repo.create).not.toHaveBeenCalled();
    expect(repo.save).toHaveBeenCalledTimes(1);
    const saved = repo.save.mock.calls[0][0];
    expect(saved.id).toBe('1');
    expect(saved.corporationId).toBe(20);
    expect(saved.allianceId).toBe(99);
    expect(saved.fuelExpiresAt).toBe('2026-12-16T00:00:00.000Z');
    expect(saved.stateTimerEnd).toBe('2026-12-15T04:00:00.000Z');
    expect(saved.reinforceHour).toBe(22);
  });

  it('deduplicates repeated structure ids in one sync payload', async () => {
    const repo = {
      find: jest.fn()
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([]),
      create: jest.fn(() => ({})),
      save: jest.fn(async (entity: any) => entity),
      delete: jest.fn(),
    };
    const service = createService(repo);

    const count = await service.saveStructures(20, [
      { structure_id: 1, type_id: 35834, system_id: 30000142, state: 'online' },
      { structure_id: 1, type_id: 35834, system_id: 30000142, state: 'shield_vulnerable' },
    ]);

    expect(count).toBe(1);
    expect(repo.create).toHaveBeenCalledTimes(1);
    expect(repo.save).toHaveBeenCalledTimes(1);
  });

  it('clears only the synced owner when a shared structure goes offline', async () => {
    const scoped = {
      id: '1',
      corporationId: 20,
      allianceId: 99,
      aclHash: null,
    };
    const repo = {
      find: jest.fn()
        .mockResolvedValueOnce([scoped])
        .mockResolvedValueOnce([]),
      create: jest.fn(() => ({})),
      save: jest.fn(async (entity: any) => entity),
      delete: jest.fn(),
    };
    const service = createService(repo);

    await service.saveStructures(20, [
      { structure_id: 2, type_id: 35834, system_id: 30000143, state: 'online' },
    ]);

    expect(repo.delete).not.toHaveBeenCalled();
    expect(repo.save).toHaveBeenCalledWith(expect.objectContaining({ id: '1', corporationId: null, allianceId: 99 }));
  });

  it('falls back to an update when sqlite reports a duplicate structure id', async () => {
    const existing = { id: '1', corporationId: 10, allianceId: null, aclHash: null };
    const repo = {
      find: jest.fn()
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([]),
      findOne: jest.fn().mockResolvedValue(existing),
      create: jest.fn(() => ({})),
      merge: jest.fn((target: any, source: any) => Object.assign(target, source)),
      save: jest.fn()
        .mockRejectedValueOnce(new Error('UNIQUE constraint failed: structures.id'))
        .mockResolvedValueOnce(undefined),
      delete: jest.fn(),
    };
    const service = createService(repo);

    await expect(service.saveStructures(20, [{
      structure_id: 1,
      type_id: 35834,
      system_id: 30000142,
      state: 'online',
      fuel_expires: '2026-12-16T00:00:00.000Z',
    }])).resolves.toBe(1);

    expect(repo.findOne).toHaveBeenCalledWith({ where: { id: '1' } });
    expect(repo.save).toHaveBeenCalledTimes(2);
    expect(existing).toEqual(expect.objectContaining({
      corporationId: 20,
      fuelExpiresAt: '2026-12-16T00:00:00.000Z',
    }));
  });

  it('matches numeric ids loaded from sqlite with stringified ESI ids', async () => {
    // SQLite 中 bigint 主键读回为 number，ESI 的 structure_id 经归一化后是 string。
    const previous = { id: 1, corporationId: 10, allianceId: 99, aclHash: null };
    const repo = {
      find: jest.fn()
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([previous]),
      create: jest.fn(() => ({})),
      save: jest.fn(async (entity: any) => entity),
      delete: jest.fn(),
    };
    const service = createService(repo);

    await service.saveStructures(10, [
      { structure_id: '1', type_id: 35834, system_id: 30000142, state: 'online' },
    ]);

    expect(repo.create).not.toHaveBeenCalled();
    expect(repo.save).toHaveBeenCalledTimes(1);
    const saved = repo.save.mock.calls[0][0];
    expect(saved.id).toBe(1);
    expect(saved.corporationId).toBe(10);
    // 未显式传入 allianceId 时应沿用已有归属，而不是清空为 null。
    expect(saved.allianceId).toBe(99);
  });
});
