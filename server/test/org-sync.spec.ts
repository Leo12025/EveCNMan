import { EsiSyncService, ESI_SCOPES } from '../src/esi/esi.sync.service';

function createService() {
  const query = {
    where: jest.fn().mockReturnThis(),
    getCount: jest.fn().mockResolvedValue(1),
  };
  const accounts = {
    createQueryBuilder: jest.fn(() => query),
    findOne: jest.fn(),
    save: jest.fn(async (a: any) => a),
  };
  const orgs = {
    findOne: jest.fn(),
    save: jest.fn(async (o: any) => o),
    merge: jest.fn((_target: any, source: any) => source),
  };
  const memberships = {
    find: jest.fn().mockResolvedValue([]),
    findOne: jest.fn(),
    create: jest.fn((m: any) => m),
    save: jest.fn(async (m: any) => m),
  };
  const logs = {
    create: jest.fn((l: any) => l),
    save: jest.fn(async (l: any) => l),
  };
  const esi = {
    hasCorpAuth: jest.fn((s?: string | null) => !!s && s.includes(ESI_SCOPES.CORP_STRUCTURES)),
    refreshAccessToken: jest.fn(),
    getCorporationWallets: jest.fn(),
    getCorporationWalletJournal: jest.fn().mockResolvedValue([]),
    getCorporationMembers: jest.fn(),
    getCorporationStructures: jest.fn(),
    resolveNames: jest.fn().mockResolvedValue({}),
    getCorporation: jest.fn(),
  };
  const service = new EsiSyncService(
    esi as any,
    accounts as any,
    orgs as any,
    memberships as any,
    {} as any,
    {} as any,
    logs as any,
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
    {} as any,
  );
  return { service, esi, accounts, orgs, memberships, logs };
}

describe('组织架构同步：token 预检与公开同步回退', () => {
  const scopes = [
    ESI_SCOPES.CORP_MEMBERS,
    ESI_SCOPES.CORP_WALLETS,
    ESI_SCOPES.CORP_STRUCTURES,
  ].join(' ');

  it('军团 token 即将过期时只刷新一次，并用新 token 探测钱包与成员接口', async () => {
    const { service, esi, accounts } = createService();
    const director: any = {
      characterId: 93510906,
      characterName: 'l微风吹过l',
      corporationId: 98106504,
      accessToken: 'expired-token',
      refreshToken: 'refresh-old',
      tokenExpiresAt: new Date(Date.now() + 1_000),
      scopes,
    };
    const wallets = [{ division: 1, balance: 1234 }];
    esi.refreshAccessToken.mockResolvedValue({
      accessToken: 'fresh-token',
      refreshToken: 'refresh-new',
      expiresIn: 3600,
      scopes,
    });
    esi.getCorporationWallets.mockResolvedValue(wallets);
    esi.getCorporationMembers.mockResolvedValue([111, 222]);

    const probed = await (service as any).prepareDirectorToken(
      { id: 98106504 },
      director,
      scopes.split(/\s+/),
    );

    expect(probed).toEqual({ memberIds: [111, 222], wallets });
    expect(esi.refreshAccessToken).toHaveBeenCalledTimes(1);
    expect(esi.refreshAccessToken).toHaveBeenCalledWith('refresh-old');
    expect(esi.getCorporationWallets).toHaveBeenCalledWith(98106504, 'fresh-token');
    expect(esi.getCorporationMembers).toHaveBeenCalledWith(98106504, 'fresh-token');
    expect(accounts.save).toHaveBeenCalledTimes(1);
    expect(director.accessToken).toBe('fresh-token');
    expect(director.refreshToken).toBe('refresh-new');
  });

  it('未过期但没有可探测的军团权限时不会额外刷新或探测', async () => {
    const { service, esi, accounts } = createService();
    const director: any = {
      characterId: 93510906,
      characterName: 'l微风吹过l',
      accessToken: 'valid-token',
      refreshToken: 'refresh-old',
      tokenExpiresAt: new Date(Date.now() + 600_000),
      scopes: ESI_SCOPES.CORP_STRUCTURES,
    };

    const probed = await (service as any).prepareDirectorToken(
      { id: 98106504 },
      director,
      [ESI_SCOPES.CORP_STRUCTURES],
    );

    expect(probed).toEqual({ memberIds: null, wallets: null });
    expect(esi.refreshAccessToken).not.toHaveBeenCalled();
    expect(esi.getCorporationWallets).not.toHaveBeenCalled();
    expect(esi.getCorporationMembers).not.toHaveBeenCalled();
    expect(accounts.save).not.toHaveBeenCalled();
  });

  it('l微风吹过l 的授权失效时立即回退公开同步，不逐域重试失效 token', async () => {
    const { service, esi, accounts, orgs, memberships, logs } = createService();
    const org: any = {
      id: 98106504,
      name: '第三位面',
      type: 'corporation',
      esiMemberCount: 321,
    };
    orgs.findOne.mockResolvedValue(org);
    memberships.find.mockResolvedValue([
      { characterId: 93510906, orgId: 98106504, isActive: true },
    ]);
    const director: any = {
      characterId: 93510906,
      characterName: 'l微风吹过l',
      corporationId: 98106504,
      accessToken: 'unusable-token',
      refreshToken: 'bad-refresh',
      tokenExpiresAt: new Date(Date.now() + 600_000),
      scopes,
    };
    accounts.findOne.mockResolvedValue(director);
    esi.getCorporationWallets.mockRejectedValue({ response: { status: 403 } });
    esi.refreshAccessToken.mockRejectedValue(new Error('Invalid refresh token. Unable to migrate grant.'));
    esi.getCorporation.mockResolvedValue({ member_count: 321 });

    const result = await service.syncOrg(98106504);

    expect(result.ok).toBe(true);
    expect(result.counts.members).toBe(321);
    expect(result.warnings?.[0]).toContain('l微风吹过l');
    expect(result.warnings?.[0]).toContain('SSO 授权已失效');
    expect(accounts.findOne).toHaveBeenCalledWith({ where: { characterId: 93510906 } });
    expect(esi.getCorporationWallets).toHaveBeenCalledTimes(1);
    expect(esi.refreshAccessToken).toHaveBeenCalledWith('bad-refresh');
    expect(esi.getCorporationMembers).not.toHaveBeenCalled();
    expect(esi.getCorporationWalletJournal).not.toHaveBeenCalled();
    expect(esi.getCorporationStructures).not.toHaveBeenCalled();
    expect(esi.getCorporation).toHaveBeenCalledWith(98106504);
    expect(logs.save).toHaveBeenCalledWith(expect.objectContaining({ status: 'partial' }));
  });

  it('建筑接口 403 时按权限不足处理，不提示重新授权', async () => {
    const { service, esi } = createService();
    const director: any = {
      characterId: 93510906,
      characterName: 'l微风吹过l',
      corporationId: 98106504,
      accessToken: 'valid-token',
      refreshToken: 'refresh-old',
      tokenExpiresAt: new Date(Date.now() + 600_000),
      scopes: ESI_SCOPES.CORP_STRUCTURES,
    };
    esi.getCorporationStructures.mockRejectedValue({ response: { status: 403 } });
    esi.refreshAccessToken.mockResolvedValue({
      accessToken: 'fresh-token',
      expiresIn: 3600,
    });
    jest.spyOn(service as any, 'syncOrgExtras').mockResolvedValue({});
    const counts: Record<string, number> = {};
    const warnings: string[] = [];

    const ok = await (service as any).syncOrgFromEsi(
      { id: 98106504, type: 'corporation' },
      director,
      counts,
      warnings,
    );

    expect(ok).toBe(true);
    expect(warnings).toEqual([
      '建筑未同步：l微风吹过l 没有建筑 SSO 权限或游戏内建筑管理角色',
    ]);
    expect(esi.getCorporationStructures).toHaveBeenCalledTimes(2);
  });
});
