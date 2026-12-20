import { EsiSyncService } from '../src/esi/esi.sync.service';

/**
 * 组织同步每小时都会重算月度军税账单。
 * 「月度军税账单已生成」每个组织每个自然月只应推送 1 次。
 */
describe('EsiSyncService.aggregateTaxes 月度推送去重', () => {
  function makeCtx(existing: any[], aggregated: any[], pushedKeys: string[] = []) {
    const query = {
      select: jest.fn().mockReturnThis(),
      addSelect: jest.fn().mockReturnThis(),
      where: jest.fn().mockReturnThis(),
      groupBy: jest.fn().mockReturnThis(),
      getRawMany: jest.fn().mockResolvedValue(aggregated),
    };
    const taxes = {
      find: jest.fn().mockResolvedValue(existing),
      delete: jest.fn().mockResolvedValue({ affected: existing.length }),
      findOne: jest.fn().mockResolvedValue(null),
      create: jest.fn((o: any) => o),
      save: jest.fn(async (o: any) => o),
    };
    const notify = {
      push: jest.fn(async (o: any) => { pushedKeys.push(o.meta.pushKey); return o; }),
      hasPushedMeta: jest.fn(async (_t: string, _k: string, v: string) => pushedKeys.includes(v)),
    };
    return {
      ctx: { journals: { createQueryBuilder: jest.fn(() => query) }, taxes, notify },
      taxes,
      notify,
      pushedKeys,
    };
  }

  const org: any = { id: 1, name: '测试军团' };
  const aggregated = [{ ym: '2026-12', characterId: 100, characterName: '甲', total: 5000 }];

  it('本月首次生成账单时推送一次', async () => {
    const c = makeCtx([], aggregated);

    await EsiSyncService.prototype['aggregateTaxes'].call(c.ctx as any, org);

    expect(c.notify.push).toHaveBeenCalledTimes(1);
    expect(c.notify.push.mock.calls[0][0].meta.pushKey).toMatch(/^1:\d{4}-\d{2}$/);
  });

  it('本月已推送过则不再推送（即使金额变化）', async () => {
    const c = makeCtx([], aggregated);
    // 预置本月已推送记录
    const bj = new Date(Date.now() + 8 * 3600_000);
    const month = `${bj.getUTCFullYear()}-${String(bj.getUTCMonth() + 1).padStart(2, '0')}`;
    c.pushedKeys.push(`1:${month}`);

    await EsiSyncService.prototype['aggregateTaxes'].call(c.ctx as any, org);

    expect(c.notify.push).not.toHaveBeenCalled();
  });

  it('不同组织各自独立推送', async () => {
    const c = makeCtx([], aggregated);

    await EsiSyncService.prototype['aggregateTaxes'].call(c.ctx as any, org);
    await EsiSyncService.prototype['aggregateTaxes'].call(c.ctx as any, { id: 2, name: '另一军团' });

    expect(c.pushedKeys).toHaveLength(2);
    expect(c.pushedKeys[0]).not.toBe(c.pushedKeys[1]);
  });
});
