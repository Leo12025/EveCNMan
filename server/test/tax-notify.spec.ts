import { EsiSyncService } from '../src/esi/esi.sync.service';

/**
 * 组织同步每小时都会重算月度军税账单。
 * 只有账单内容真正变化时才应推送，避免「月度军税账单已生成」刷屏。
 */
describe('EsiSyncService.aggregateTaxes 推送去重', () => {
  function makeCtx(existing: any[], aggregated: any[]) {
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
    const notify = { push: jest.fn().mockResolvedValue(undefined) };
    return {
      ctx: { journals: { createQueryBuilder: jest.fn(() => query) }, taxes, notify },
      taxes,
      notify,
    };
  }

  const org: any = { id: 1, name: '测试军团' };
  const aggregated = [{ ym: '2026-12', characterId: 100, characterName: '甲', total: 5000 }];
  const sameExisting = [{ year: 2026, month: 12, characterId: 100, amount: 5000 }];

  it('账单内容不变时不推送', async () => {
    const c = makeCtx(sameExisting, aggregated);

    await EsiSyncService.prototype['aggregateTaxes'].call(c.ctx as any, org);

    expect(c.notify.push).not.toHaveBeenCalled();
  });

  it('账单金额变化时才推送', async () => {
    const c = makeCtx([{ year: 2026, month: 12, characterId: 100, amount: 4000 }], aggregated);

    await EsiSyncService.prototype['aggregateTaxes'].call(c.ctx as any, org);

    expect(c.notify.push).toHaveBeenCalledTimes(1);
    expect(c.notify.push.mock.calls[0][0].title).toBe('月度军税账单已生成');
  });

  it('首次生成账单时推送', async () => {
    const c = makeCtx([], aggregated);

    await EsiSyncService.prototype['aggregateTaxes'].call(c.ctx as any, org);

    expect(c.notify.push).toHaveBeenCalledTimes(1);
  });
});
