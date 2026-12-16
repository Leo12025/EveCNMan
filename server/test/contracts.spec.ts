import { ForbiddenException } from '@nestjs/common';
import { ContractsService } from '../src/contracts/contracts.service';

function makeRepo(seed: any[] = []) {
  let seq = 1;
  return {
    findOne: jest.fn().mockResolvedValue(undefined),
    find: jest.fn().mockResolvedValue(seed),
    create: jest.fn((patch: any) => ({ id: seq++, ...patch })),
    merge: jest.fn((target: any, source: any) => Object.assign(target, source)),
    save: jest.fn(async (entity: any) => entity),
    delete: jest.fn().mockResolvedValue({ affected: 0 }),
    createQueryBuilder: jest.fn(),
  };
}

function makeQueryBuilder(result: any = [[], 0]) {
  const qb: any = {
    where: jest.fn().mockReturnThis(),
    andWhere: jest.fn().mockReturnThis(),
    orderBy: jest.fn().mockReturnThis(),
    addOrderBy: jest.fn().mockReturnThis(),
    skip: jest.fn().mockReturnThis(),
    take: jest.fn().mockReturnThis(),
    getManyAndCount: jest.fn().mockResolvedValue(result),
    getOne: jest.fn().mockResolvedValue(null),
    select: jest.fn().mockReturnThis(),
    addSelect: jest.fn().mockReturnThis(),
    getRawMany: jest.fn().mockResolvedValue([]),
  };
  return qb;
}

function createService(options: { access?: any } = {}) {
  const contracts = makeRepo();
  const items = makeRepo();
  const bids = makeRepo();
  const accounts = { findOne: jest.fn(), find: jest.fn().mockResolvedValue([]), save: jest.fn(async (a: any) => a) };
  const orgs = { findOne: jest.fn() };
  const esi = {
    getCharacterContracts: jest.fn().mockResolvedValue([]),
    getCharacterContractItems: jest.fn().mockResolvedValue([]),
    getCharacterContractBids: jest.fn().mockResolvedValue([]),
    getCorpContracts: jest.fn().mockResolvedValue([]),
    getCorpContractItems: jest.fn().mockResolvedValue([]),
    getCorpContractBids: jest.fn().mockResolvedValue([]),
    resolveNames: jest.fn().mockResolvedValue({}),
    refreshAccessToken: jest.fn(),
  };
  const access = options.access || {
    isPlatformPrivileged: jest.fn(() => false),
    scopeFor: jest.fn().mockResolvedValue({ unrestricted: true, orgIds: [], characterIds: [] }),
    assertCan: jest.fn().mockResolvedValue(undefined),
  };
  const svc = new ContractsService(
    contracts as any,
    items as any,
    bids as any,
    accounts as any,
    orgs as any,
    esi as any,
    access as any,
  );
  return { svc, contracts, items, bids, accounts, orgs, esi, access };
}

const account: any = { id: 1, characterId: 111, characterName: '张三', accessToken: 'tok', scopes: '' };
const org: any = { id: 981, name: '第三位面', type: 'corporation' };

describe('ContractsService 同步幂等', () => {
  it('重复同步同一合同不会重复写入头/物品/出价', async () => {
    const { svc, contracts, items, bids, esi } = createService();
    const existingContract = { id: 7, ownerType: 'character', ownerId: 111, externalContractId: 1001 };
    contracts.findOne.mockResolvedValue(existingContract);
    items.find.mockResolvedValue([{ id: 3, contractId: 7, recordId: 5 }]);
    bids.find.mockResolvedValue([{ id: 4, contractId: 7, bidId: 77 }]);
    esi.getCharacterContracts.mockResolvedValue([{ contract_id: 1001, status: 'outstanding', title: '交易' }]);
    esi.getCharacterContractItems.mockResolvedValue([{ record_id: 5, type_id: 123 }]);
    esi.getCharacterContractBids.mockResolvedValue([{ bid_id: 77, price: 10 }]);

    const first = await svc.syncCharacterContracts(account, 'tok');
    const second = await svc.syncCharacterContracts(account, 'tok');

    expect(first).toEqual({ contracts: 1, items: 1, bids: 1, failed: 0 });
    expect(second).toEqual(first);
    expect(contracts.create).not.toHaveBeenCalled();
    expect(items.create).not.toHaveBeenCalled();
    expect(bids.create).not.toHaveBeenCalled();
    expect(contracts.save).toHaveBeenCalledTimes(2);
    expect(items.delete).not.toHaveBeenCalled();
    expect(bids.delete).not.toHaveBeenCalled();
    expect(existingContract).toEqual(expect.objectContaining({ id: 7, status: 'outstanding' }));
  });

  it('清理本次同步中已消失的旧物品与旧出价', async () => {
    const { svc, contracts, items, bids, esi } = createService();
    const existingContract = { id: 7, ownerType: 'character', ownerId: 111, externalContractId: 1001 };
    contracts.findOne.mockResolvedValue(existingContract);
    items.find.mockResolvedValue([{ id: 3, contractId: 7, recordId: 5 }, { id: 8, contractId: 7, recordId: 6 }]);
    bids.find.mockResolvedValue([{ id: 4, contractId: 7, bidId: 77 }, { id: 9, contractId: 7, bidId: 88 }]);
    esi.getCharacterContracts.mockResolvedValue([{ contract_id: 1001 }]);
    esi.getCharacterContractItems.mockResolvedValue([{ record_id: 5, type_id: 123 }]);
    esi.getCharacterContractBids.mockResolvedValue([{ bid_id: 77, price: 10 }]);

    await svc.syncCharacterContracts(account, 'tok');

    expect(items.delete).toHaveBeenCalledWith([8]);
    expect(bids.delete).toHaveBeenCalledWith([9]);
  });
});

describe('ContractsService 角色/军团同步', () => {
  it('角色同步批量解析名称并落库 items/bids', async () => {
    const { svc, contracts, items, bids, esi } = createService();
    esi.getCharacterContracts.mockResolvedValue([{
      contract_id: 1001,
      type: 'public',
      status: 'outstanding',
      title: '军械交易',
      issuer_id: 111,
      assignee_id: 222,
      price: 100,
      reward: 0,
      collateral: 20,
      issued: '2026-12-01T00:00:00.000Z',
    }]);
    esi.getCharacterContractItems.mockResolvedValue([
      { record_id: 1, type_id: 12345, item_id: 987, quantity: 2, is_included: true },
    ]);
    esi.getCharacterContractBids.mockResolvedValue([
      { bid_id: 55, bidder_id: 9001, price: 120, date: '2026-12-02T00:00:00.000Z' },
    ]);
    esi.resolveNames.mockResolvedValue({ 111: { name: '张三' }, 222: { name: '李四' }, 9001: { name: '竞价者' } });

    const counts = await svc.syncCharacterContracts(account, 'tok');

    expect(counts).toEqual({ contracts: 1, items: 1, bids: 1, failed: 0 });
    expect(esi.resolveNames).toHaveBeenCalledWith(expect.arrayContaining([111, 222, 9001]));
    expect(contracts.save).toHaveBeenCalledWith(expect.objectContaining({
      ownerType: 'character', ownerId: 111, externalContractId: 1001,
      issuerName: '张三', assigneeName: '李四', price: 100, collateral: 20,
    }));
    expect(items.save).toHaveBeenCalledWith(expect.arrayContaining([
      expect.objectContaining({ recordId: 1, typeId: 12345, itemId: 987, quantity: 2, isIncluded: true }),
    ]));
    expect(bids.save).toHaveBeenCalledWith(expect.arrayContaining([
      expect.objectContaining({ bidId: 55, bidderId: 9001, bidderName: '竞价者', price: 120 }),
    ]));
  });

  it('军团同步使用军团合同 items/bids 接口', async () => {
    const { svc, esi, contracts } = createService();
    esi.getCorpContracts.mockResolvedValue([{ contract_id: 2001, status: 'outstanding' }]);
    esi.getCorpContractItems.mockResolvedValue([{ record_id: 1, type_id: 456 }]);
    esi.getCorpContractBids.mockResolvedValue([{ bid_id: 66, bidder_id: 9002, price: 500 }]);

    const counts = await svc.syncCorporationContracts(org, 'corp-token');


    expect(counts).toEqual({ contracts: 1, items: 1, bids: 1, failed: 0 });
    expect(esi.getCorpContractItems).toHaveBeenCalledWith(981, 2001, 'corp-token');
    expect(esi.getCorpContractBids).toHaveBeenCalledWith(981, 2001, 'corp-token');
    expect(contracts.save).toHaveBeenCalledWith(expect.objectContaining({ ownerType: 'corporation', ownerId: 981 }));
  });

  it('单个合同明细失败只记 failed，不影响其他合同', async () => {
    const { svc, contracts, esi } = createService();
    esi.getCharacterContracts.mockResolvedValue([
      { contract_id: 1001, status: 'outstanding' },
      { contract_id: 1002, status: 'finished' },
    ]);
    esi.getCharacterContractItems.mockImplementation((_cid: number, contractId: number) => {
      if (contractId === 1001) return Promise.reject(new Error('403 forbidden'));
      return Promise.resolve([{ record_id: 2, type_id: 999 }]);
    });
    esi.resolveNames.mockRejectedValue(new Error('names unavailable'));

    const counts = await svc.syncCharacterContracts(account, 'tok');

    expect(counts.contracts).toBe(2);
    expect(counts.items).toBe(1);
    expect(counts.failed).toBeGreaterThanOrEqual(1);
    expect(contracts.save).toHaveBeenCalledTimes(2);
  });
});

describe('ContractsService 查询筛选', () => {
  it('列表应用状态/类型/归属/关键字/日期/金额/分页条件', async () => {
    const { svc, contracts } = createService();
    const qb = makeQueryBuilder([[], 0]);
    contracts.createQueryBuilder.mockReturnValue(qb);

    const result = await svc.list({
      status: 'outstanding', type: 'public', ownerType: 'corporation', ownerId: 981,
      keyword: '军械', dateFrom: '2026-01-01', dateTo: '2026-12-16',
      minValue: 10, maxValue: 1000, page: 2, pageSize: 20,
    });

    expect(result).toEqual({ items: [], total: 0, page: 2, pageSize: 20 });
    const clauses = qb.andWhere.mock.calls.map((c: any) => c[0]);
    expect(clauses.some((s: string) => s.includes('c.status = :status'))).toBe(true);
    expect(clauses.some((s: string) => s.includes('c.type = :type'))).toBe(true);
    expect(clauses.some((s: string) => s.includes('c.ownerType = :ownerType'))).toBe(true);
    expect(clauses.some((s: string) => s.includes('c.ownerId = :ownerId'))).toBe(true);
    expect(clauses.some((s: string) => s.includes('c.title LIKE :kw'))).toBe(true);
    expect(clauses.some((s: string) => s.includes('c.issuedAt >= :dateFrom'))).toBe(true);
    expect(clauses.some((s: string) => s.includes('c.issuedAt <= :dateTo'))).toBe(true);
    expect(clauses.some((s: string) => s.includes('max(c.price, c.reward) >= :minValue'))).toBe(true);
    expect(clauses.some((s: string) => s.includes('max(c.price, c.reward) <= :maxValue'))).toBe(true);
    expect(qb.andWhere).toHaveBeenCalledWith(
      expect.stringContaining('c.issuedAt <= :dateTo'),
      { dateTo: '2026-12-16T23:59:59.999Z' },
    );
    expect(qb.skip).toHaveBeenCalledWith(20);
    expect(qb.take).toHaveBeenCalledWith(20);
  });

  it('统计按状态汇总并按可见范围收口', async () => {
    const { svc, contracts } = createService();
    const qb = makeQueryBuilder();
    qb.getRawMany.mockResolvedValue([
      { status: 'outstanding', type: 'public', price: 100, reward: 0 },
      { status: 'outstanding', type: 'courier', price: 0, reward: 50 },
      { status: 'finished', type: 'public', price: 20, reward: 0 },
    ]);
    contracts.createQueryBuilder.mockReturnValue(qb);

    const stats = await svc.stats({ sub: 1, role: 'user' });

    expect(stats).toEqual({
      total: 3,
      active: 2,
      totalValue: 170,
      byStatus: { outstanding: 2, finished: 1 },
      byType: { public: 2, courier: 1 },
    });
  });
});

describe('ContractsService 权限与 token', () => {
  it('非本人且非管理员触发角色同步时拒绝', async () => {
    const { svc, accounts } = createService();
    accounts.findOne.mockResolvedValue({ ...account, user: { id: 42 } });

    await expect(svc.syncCharacterByAccountId(1, { sub: 99, role: 'user' })).rejects.toThrow(ForbiddenException);
  });

  it('本人角色同步通过，过期 token 只刷新一次', async () => {
    const { svc, accounts, esi } = createService();
    const own = {
      ...account,
      user: { id: 42 },
      accessToken: 'old',
      refreshToken: 'refresh',
      tokenExpiresAt: new Date(Date.now() - 1000),
    };
    accounts.findOne.mockResolvedValue(own);
    esi.refreshAccessToken.mockResolvedValue({ accessToken: 'fresh', refreshToken: 'refresh2', expiresIn: 3600 });
    esi.getCharacterContracts.mockResolvedValue([]);

    const result = await svc.syncCharacterByAccountId(1, { sub: 42, role: 'user' });

    expect(result.ok).toBe(true);
    expect(esi.refreshAccessToken).toHaveBeenCalledTimes(1);
    expect(accounts.save).toHaveBeenCalledTimes(1);
    expect(esi.getCharacterContracts).toHaveBeenCalledWith(111, 'fresh');
  });

  it('军团同步校验组织权限并委托 assertCan', async () => {
    const { svc, orgs, accounts, access, esi } = createService();
    orgs.findOne.mockResolvedValue(org);
    accounts.find.mockResolvedValue([{
      characterId: 5,
      accessToken: 'corp-token',
      tokenExpiresAt: new Date(Date.now() + 600_000),
      scopes: 'esi-contracts.read_corporation_contracts.v1',
    }]);
    const actor = { sub: 42, role: 'user' };

    await svc.syncCorporationByOrgId(981, actor);

    expect(access.assertCan).toHaveBeenCalledWith(actor, 981, 'esi:sync');
    expect(esi.getCorpContracts).toHaveBeenCalledWith(981, 'corp-token');
  });

  it('无可用军团授权角色时明确报错', async () => {
    const { svc, orgs, accounts } = createService();
    orgs.findOne.mockResolvedValue(org);
    accounts.find.mockResolvedValue([{ characterId: 5, accessToken: null }]);

    await expect(svc.syncCorporationByOrgId(981, undefined)).rejects.toThrow(/SSO 授权/);
  });
});
