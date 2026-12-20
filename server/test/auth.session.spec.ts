import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { AuthService } from '../src/auth/auth.service';
import { AuthSettingsService } from '../src/auth/auth-settings.service';
import { AuthController } from '../src/auth/auth.controller';
import { JwtStrategy } from '../src/auth/jwt.strategy';
import { hashPassword } from '../src/auth/password.util';
import type { TokenPair, VerifyInfo } from '../src/esi/esi.service';

const verify: VerifyInfo = {
  CharacterID: 123,
  CharacterName: 'Tester',
  CorporationID: 98000001,
  CorporationName: 'Test Corp',
  AllianceID: null,
  AllianceName: null,
  Scopes: 'esi-skills.read_skills.v1',
} as VerifyInfo;

const tokens: TokenPair = {
  accessToken: 'access',
  refreshToken: 'refresh',
  expiresIn: 1200,
  scopes: 'esi-skills.read_skills.v1',
};

function makeService(platformUser?: any) {
  const users = {
    findOne: jest.fn(async ({ where }: any) => {
      if (where.username === 'eve:123') return null;
      if (where.username === 'eve_123') return null;
      return null;
    }),
    create: jest.fn((data: any) => data),
    save: jest.fn(async (data: any) => ({ id: data.username === 'eve:123' ? 1 : 2, ...data })),
    createQueryBuilder: jest.fn(() => ({
      addSelect: jest.fn().mockReturnThis(),
      where: jest.fn().mockReturnThis(),
      getOne: jest.fn().mockResolvedValue(platformUser ?? null),
    })),
  };
  const accounts = {
    find: jest.fn().mockResolvedValue([]),
    findOne: jest.fn().mockResolvedValue(null),
    create: jest.fn((data: any) => data),
    merge: jest.fn((a: any, b: any) => ({ ...a, ...b })),
    save: jest.fn(async (data: any) => ({ id: 10, ...data })),
  };
  const jwt = { sign: jest.fn(() => 'signed-token'), decode: jest.fn() };
  const esi = {
    enabled: true,
    buildAuthorizeUrl: jest.fn(async () => 'https://sso.example/authorize'),
    buildAuthorizeUrlWithScopes: jest.fn(async () => 'https://sso.example/authorize'),
    classifyScopes: jest.fn(() => ({ personal: true, corp: false })),
    hasCorpAuth: jest.fn(() => false),
    personalScopes: [],
    corpScopes: [],
    scopeCatalog: jest.fn(() => ({ personalScopes: ['esi-skills.read_skills.v1'], corpScopes: [] })),
  };
  const tokens = {
    findOne: jest.fn().mockResolvedValue(null),
    find: jest.fn().mockResolvedValue([]),
    create: jest.fn((data: any) => data),
    save: jest.fn(async (data: any) => data),
  };
  const sync = { ensureAccountOrgs: jest.fn().mockResolvedValue({ created: 0 }) };
  const access = {
    grantsOf: jest.fn().mockResolvedValue([]),
    verifyAndGrant: jest.fn().mockResolvedValue({ id: 1, orgId: 98000001, level: 'officer' }),
  };
  const service = new AuthService(esi as any, jwt as any, users as any, accounts as any, tokens as any, sync as any, access as any);
  return { service, jwt, users, tokens };
}

describe('AuthService SSO 会话签发', () => {
  it('未验密时签发 EVE 角色身份会话', async () => {
    const { service, jwt } = makeService();
    await service.loginWithCharacter(verify, tokens);
    expect(jwt.sign).toHaveBeenCalledWith(expect.objectContaining({ sub: 1, kind: 'eve', role: 'member' }));
  });

  it('验密后签发平台账号会话', async () => {
    const platform = {
      id: 5,
      username: 'boss',
      kind: 'platform',
      role: 'admin',
      isActive: true,
      passwordHash: hashPassword('platform-pass'),
    };
    const { service, jwt } = makeService(platform);
    await service.loginWithCharacter(verify, tokens, { username: 'boss', password: 'platform-pass' });
    expect(jwt.sign).toHaveBeenCalledWith(expect.objectContaining({ sub: 5, kind: 'platform', role: 'admin' }));
  });

  it('全量模式同时写入 personal 与 corp token', async () => {
    const { service, tokens } = makeService();
    const corpTokens = {
      accessToken: 'access',
      refreshToken: 'refresh',
      expiresIn: 3600,
      scopes: 'esi-skills.read_skills.v1 esi-wallet.read_corporation_wallets.v1',
    };
    await service.loginWithCharacter(verify, corpTokens, undefined, 'both');
    const kinds = tokens.save.mock.calls.map((call: any[]) => call[0].kind);
    expect(kinds).toContain('corp');
    expect(kinds).toContain('personal');
  });

  it('军团管理模式只写入 corp token', async () => {
    const { service, tokens } = makeService();
    const corpTokens = {
      accessToken: 'access',
      refreshToken: 'refresh',
      expiresIn: 3600,
      scopes: 'esi-skills.read_skills.v1 esi-wallet.read_corporation_wallets.v1',
    };
    await service.loginWithCharacter(verify, corpTokens, undefined, 'corp');
    const kinds = tokens.save.mock.calls.map((call: any[]) => call[0].kind);
    expect(kinds).toEqual(['corp']);
  });

  it('授权 state 保存当前平台身份与请求 scopes', async () => {
    const { service } = makeService();
    const scopes = ['esi-skills.read_skills.v1', 'esi-corporations.read_divisions.v1'];
    const { state } = await service.buildAuthorizeUrl('corp', scopes, 'both', 42);
    expect(service.verifySsoState(state)).toMatchObject({ mode: 'both', actorUserId: 42, scopes });
  });

  it('SSO 未返回 scope 字段时全量仍写入个人与军团 token', async () => {
    const { service, tokens } = makeService();
    const emptyScopeTokens = { accessToken: 'access', refreshToken: 'refresh', expiresIn: 3600, scopes: '' };
    await service.loginWithCharacter(
      verify,
      emptyScopeTokens,
      undefined,
      'both',
      ['esi-skills.read_skills.v1', 'esi-corporations.read_divisions.v1'],
    );
    const rows = tokens.save.mock.calls.map((call: any[]) => call[0]);
    expect(rows.map((row: any) => row.kind)).toEqual(['corp', 'personal']);
    expect(rows.find((row: any) => row.kind === 'personal').scopes).toBe('esi-skills.read_skills.v1');
  });

  it('平台身份重新授权只更新绑定关系，不签发新的 SSO 会话', async () => {
    const { service, jwt, users } = makeService();
    const platform = { id: 42, username: 'boss', kind: 'platform', role: 'admin', isActive: true };
    users.findOne.mockImplementation(async ({ where }: any) => (where.id === 42 ? platform : null));
    await service.bindVerifiedCharacter(42, verify, tokens, 'personal', ['esi-skills.read_skills.v1']);
    expect(jwt.sign).not.toHaveBeenCalled();
  });

  it('粘贴码时拒绝把他人发起的授权绑定到当前账号', async () => {
    const { service } = makeService();
    const { state } = await service.buildAuthorizeUrl('personal', ['esi-skills.read_skills.v1'], 'personal', 42);
    await expect(
      service.bindCharacterToUser(7, `https://sso.example/callback?code=abc&state=${state}`),
    ).rejects.toThrow(/其他登录用户/);
  });

  it('SSO 回调识别已登录身份后保持平台会话并跳回设置页', async () => {
    const callbackTokens = { accessToken: 'access', refreshToken: 'refresh', expiresIn: 3600, scopes: '' };
    const auth = {
      verifySsoState: jest.fn(() => ({ mode: 'both' as const, scopes: ['scope-a'], actorUserId: 7 })),
      exchangeCode: jest.fn().mockResolvedValue(callbackTokens),
      verifyCharacter: jest.fn().mockResolvedValue(verify),
      bindVerifiedCharacter: jest.fn().mockResolvedValue({}),
      loginWithCharacter: jest.fn(),
    };
    const result = await new AuthController(auth as any).callback('code', 'state');
    expect(result.url).toContain('#/settings?auth=done');
    expect(auth.bindVerifiedCharacter).toHaveBeenCalledWith(7, verify, callbackTokens, 'both', ['scope-a']);
    expect(auth.loginWithCharacter).not.toHaveBeenCalled();
  });

  it('角色身份 token 通过校验且角色固定为 member', async () => {
    const users = {
      findOne: jest.fn().mockResolvedValue({
        id: 1,
        username: 'eve:123',
        kind: 'eve',
        role: 'admin',
        isActive: true,
      }),
    };
    const strategy = new JwtStrategy(users as any);
    const result = await strategy.validate({ sub: 1, username: 'eve:123', role: 'admin', kind: 'eve' });
    expect(result).toMatchObject({ sub: 1, kind: 'eve', role: 'member' });
  });
});

describe('AuthSettingsService 登录方式开关', () => {
  it('默认全部开启，更新后持久化并拒绝非法值', async () => {
    const store = new Map<string, string>();
    const repo = {
      findOne: jest.fn(async ({ where }: any) =>
        store.has(where.key) ? { key: where.key, value: store.get(where.key) } : null),
      create: jest.fn((value: any) => value),
      save: jest.fn(async (value: any) => { store.set(value.key, value.value); return value; }),
    };
    const service = new AuthSettingsService(repo as any);

    expect(await service.all()).toEqual({
      esiLoginEnabled: true, passwordLoginEnabled: true, registrationEnabled: true,
    });
    await service.update({ esiLoginEnabled: false });
    expect(await service.isEnabled('esi')).toBe(false);
    expect(await service.isEnabled('password')).toBe(true);
    await expect(service.update({ registrationEnabled: 'yes' as any })).rejects.toBeInstanceOf(BadRequestException);
  });

  it('后台关闭的登录方式在服务端被拒绝', async () => {
    const settings = { isEnabled: jest.fn(async (feature: string) => feature === 'register') };
    const auth = {
      loginWithPassword: jest.fn(),
      register: jest.fn(),
      buildAuthorizeUrl: jest.fn(),
      verifySsoState: jest.fn(() => ({ mode: 'personal', scopes: [] })),
    };
    const controller = new AuthController(auth as any, settings as any);

    await expect(controller.login({ username: 'a', password: 'b' } as any)).rejects.toBeInstanceOf(ForbiddenException);
    await expect(controller.authorizeUrl('personal')).rejects.toBeInstanceOf(ForbiddenException);
    // 回调内部统一转成前端错误跳转，不会泄漏内部异常
    await expect(controller.callback('code', 'state')).resolves.toMatchObject({
      url: expect.stringContaining('error=exchange_failed'),
    });
    await controller.register({ username: 'abc', password: '12345678' } as any);
    expect(auth.register).toHaveBeenCalled();
    expect(auth.buildAuthorizeUrl).not.toHaveBeenCalled();
  });
});
