import { CorpAccessService, ActorScope } from '../src/access/corp-access.service';

function makeService(overrides: any = {}) {
  const grants = {
    find: jest.fn().mockResolvedValue(overrides.grantRows ?? []),
    findOne: jest.fn().mockResolvedValue(overrides.existingGrant ?? null),
    create: jest.fn((data: any) => data),
    merge: jest.fn((a: any, b: any) => ({ ...a, ...b })),
    save: jest.fn(async (data: any) => ({ id: 1, ...data })),
  };
  const audits = {
    create: jest.fn((data: any) => data),
    save: jest.fn(async (data: any) => data),
  };
  const accounts = {
    find: jest.fn().mockResolvedValue([]),
    findOne: jest.fn().mockResolvedValue(null),
    save: jest.fn(async (data: any) => data),
  };
  const tokens = {
    findOne: jest.fn().mockResolvedValue(overrides.corpToken ?? null),
    find: jest.fn().mockResolvedValue([]),
    save: jest.fn(async (data: any) => data),
  };
  const memberships = { find: jest.fn().mockResolvedValue([]) };
  const orgs = { find: jest.fn().mockResolvedValue([]), findOne: jest.fn().mockResolvedValue(null) };
  const esi = {
    hasCorpAuth: jest.fn((scopes?: string) => Boolean(scopes && scopes.includes('esi-corporations.read_divisions.v1'))),
    getCharacter: jest.fn().mockResolvedValue({ corporation_id: 100 }),
    getCorporation: jest.fn().mockResolvedValue({ ceo_id: 999 }),
    getCharacterCorporationRoles: jest.fn().mockResolvedValue([{ corporationId: 100, roles: ['Director'] }]),
    getCorporationDivisions: jest.fn().mockResolvedValue({ divisions: [] }),
    refreshAccessToken: jest.fn(),
  };
  const service = new CorpAccessService(
    esi as any,
    grants as any,
    audits as any,
    accounts as any,
    memberships as any,
    orgs as any,
    tokens as any,
  );
  return { service, grants, audits, accounts, esi };
}

const activeGrant = (level: 'officer' | 'director', expiresAt?: Date) => ({
  id: 1,
  userId: 7,
  orgId: 100,
  characterId: 123,
  level,
  includeAlliance: false,
  status: 'active',
  expiresAt: expiresAt ?? new Date(Date.now() + 3_600_000),
});

describe('CorpAccessService 军团授权口径', () => {
  it('平台 super_admin/admin/officer 始终全量，不受军团授权影响', async () => {
    const { service } = makeService();
    for (const role of ['super_admin', 'admin', 'officer']) {
      const scope = await service.scopeFor({ sub: 1, role });
      expect(scope.unrestricted).toBe(true);
      expect(service.isPlatformPrivileged(role)).toBe(true);
    }
  });

  it('无有效授权的普通用户可见组织为空，查询被收口为空集', async () => {
    const { service } = makeService();
    const scope = await service.scopeFor({ sub: 7, role: 'member' });
    expect(scope.unrestricted).toBe(false);
    expect(scope.orgIds).toEqual([]);
    let sql = '';
    const params: any = {};
    service.applyOrgColumnScope(
      { andWhere: (s: string, p: any) => { sql = s; Object.assign(params, p); } } as any,
      scope as ActorScope,
      't.orgId',
    );
    expect(sql).toBe('1 = 0');
  });

  it('officer 只能使用军团管理员权限点，不能执行总监权限点', async () => {
    const { service } = makeService({ grantRows: [activeGrant('officer')] });
    expect(await service.can({ sub: 7, role: 'member' }, 100, 'org:view')).toBe(true);
    expect(await service.can({ sub: 7, role: 'member' }, 100, 'wallet:view')).toBe(false);
    expect(await service.can({ sub: 7, role: 'member' }, 200, 'org:view')).toBe(false);
  });

  it('director 可以使用总监权限点，过期授权立即失效', async () => {
    const ok = makeService({ grantRows: [activeGrant('director')] });
    expect(await ok.service.can({ sub: 7, role: 'member' }, 100, 'wallet:view')).toBe(true);

    const expired = makeService({
      grantRows: [activeGrant('director', new Date(Date.now() - 1000))],
    });
    expect(await expired.service.can({ sub: 7, role: 'member' }, 100, 'wallet:view')).toBe(false);
  });

  it('ESI 验证：缺少军团 scope 直接拒绝并留审计', async () => {
    const { service, audits, esi } = makeService();
    esi.hasCorpAuth.mockReturnValue(false);
    const account = { id: 1, characterId: 123, corporationId: 100, scopes: 'esi-skills.read_skills.v1' } as any;
    await expect(service.verifyAndGrant(7, account)).rejects.toThrow(/未完成军团 ESI 授权/);
    expect(audits.save).toHaveBeenCalledWith(expect.objectContaining({ action: 'deny', success: false }));
  });

  it('ESI 验证以 corp token 为准，不受个人 token scope 影响', async () => {
    const corpToken = {
      id: 1,
      accountId: 1,
      kind: 'corp',
      scopes: 'esi-corporations.read_divisions.v1',
      accessToken: 'corp-token',
      refreshToken: null,
      tokenExpiresAt: new Date(Date.now() + 3_600_000),
      status: 'active',
    };
    const { service, esi } = makeService({ corpToken });
    const account = {
      id: 1,
      characterId: 123,
      corporationId: 100,
      scopes: 'esi-skills.read_skills.v1',
      accessToken: 'personal-token',
    } as any;
    await expect(service.verifyAndGrant(7, account)).resolves.toMatchObject({ level: 'director' });
    expect(esi.getCharacterCorporationRoles).toHaveBeenCalledWith(123, 'corp-token');
  });

  it('平台账号名下角色可验证军团授权：查询需加载归属关系', async () => {
    const corpToken = {
      id: 1,
      accountId: 1,
      kind: 'corp',
      scopes: 'esi-corporations.read_divisions.v1',
      accessToken: 'corp-token',
      refreshToken: null,
      tokenExpiresAt: new Date(Date.now() + 3_600_000),
      status: 'active',
    };
    const { service, accounts } = makeService({ corpToken });
    accounts.findOne.mockResolvedValue({
      id: 1,
      characterId: 123,
      corporationId: 100,
      scopes: corpToken.scopes,
      user: { id: 1, kind: 'eve' },
      platformUser: { id: 7, kind: 'platform' },
    });
    await expect(service.verifyOwnedAccount(7, 1, { requestedLevel: 'director' })).resolves.toMatchObject({ level: 'director' });
    expect(accounts.findOne).toHaveBeenCalledWith({
      where: { id: 1 },
      relations: ['user', 'platformUser'],
    });
  });

  it('兼容 /roles/ 返回的 roles_at_* 对象结构并识别 Director', async () => {
    const { service, esi } = makeService();
    esi.getCharacterCorporationRoles.mockResolvedValue({
      roles: ['Director'],
      roles_at_base: ['Director'],
      roles_at_hq: [],
      roles_at_other: [],
    });
    const account = {
      id: 1,
      characterId: 123,
      corporationId: 100,
      scopes: 'esi-corporations.read_divisions.v1',
      accessToken: 'token',
      tokenExpiresAt: new Date(Date.now() + 3_600_000),
    } as any;
    await expect(service.verifyAndGrant(7, account, { requestedLevel: 'director' })).resolves.toMatchObject({ level: 'director' });
  });

  it('公开信息显示角色已离开目标军团时拒绝验证', async () => {
    const { service, audits, esi } = makeService();
    esi.getCharacter.mockResolvedValue({ corporation_id: 999 });
    const account = {
      id: 1,
      characterId: 123,
      corporationId: 100,
      scopes: 'esi-corporations.read_divisions.v1',
      accessToken: 'token',
      tokenExpiresAt: new Date(Date.now() + 3_600_000),
    } as any;
    await expect(service.verifyAndGrant(7, account)).rejects.toThrow(/当前不属于目标军团/);
    expect(audits.save).toHaveBeenCalledWith(expect.objectContaining({ action: 'deny', success: false }));
  });

  it('ESI 验证：scope + 游戏内 Director + 实测接口通过才写入总监授权', async () => {
    const { service, grants, audits, esi } = makeService();
    const account = {
      id: 1,
      characterId: 123,
      corporationId: 100,
      scopes: 'esi-corporations.read_divisions.v1',
      accessToken: 'token',
      tokenExpiresAt: new Date(Date.now() + 3_600_000),
    } as any;
    const grant = await service.verifyAndGrant(7, account, { requestedLevel: 'director' });
    expect(grant.level).toBe('director');
    expect(esi.getCharacterCorporationRoles).toHaveBeenCalledWith(123, 'token');
    expect(esi.getCorporationDivisions).toHaveBeenCalledWith(100, 'token');
    expect(grants.save).toHaveBeenCalled();
    expect(audits.save).toHaveBeenCalledWith(expect.objectContaining({ action: 'grant', success: true }));
  });
});
