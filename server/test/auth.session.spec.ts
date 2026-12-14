import { AuthService } from '../src/auth/auth.service';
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
    findOne: jest.fn().mockResolvedValue(null),
    create: jest.fn((data: any) => data),
    save: jest.fn(async (data: any) => ({ id: 10, ...data })),
  };
  const jwt = { sign: jest.fn(() => 'signed-token'), decode: jest.fn() };
  const esi = {
    enabled: true,
    classifyScopes: jest.fn(() => ({ personal: true, corp: false })),
    personalScopes: [],
    corpScopes: [],
  };
  const sync = { ensureAccountOrgs: jest.fn().mockResolvedValue({ created: 0 }) };
  const service = new AuthService(esi as any, jwt as any, users as any, accounts as any, sync as any);
  return { service, jwt, users };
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
