import { EsiSyncService } from '../src/esi/esi.sync.service';
import { EsiService } from '../src/esi/esi.service';
import { EsiTokenService } from '../src/esi/esi-token.service';

/**
 * 定时刷新 token 时需同步 eve_account_tokens 独立行，
 * 否则设置页（读取独立行）会一直显示「已过期」而镜像已是最新。
 */
describe('EsiSyncService.refreshAccountToken', () => {
  function makeCtx(rows: any[], refreshed: any) {
    return {
      esi: { refreshAccessToken: jest.fn().mockResolvedValue(refreshed) },
      tokens: {
        find: jest.fn().mockResolvedValue(rows),
        save: jest.fn(async (r: any) => r),
      },
      accounts: {
        save: jest.fn(async (a: any) => a),
        merge: jest.fn((a: any, patch: any) => Object.assign(a, patch)),
      },
    };
  }

  it('personal/corp 共用 refresh token 时只刷新一次，并同步两行与镜像', async () => {
    const rows = [
      { kind: 'personal', accessToken: 'old-p', refreshToken: 'rt', tokenExpiresAt: new Date('2020-01-01'), scopes: 's1' },
      { kind: 'corp', accessToken: 'old-c', refreshToken: 'rt', tokenExpiresAt: new Date('2020-01-01'), scopes: 's1 s2' },
    ];
    const c = makeCtx(rows, { accessToken: 'new-token', refreshToken: 'rt', expiresIn: 1200, scopes: 's1 s2' });
    const account: any = {
      id: 1,
      accessToken: 'old-c',
      refreshToken: 'rt',
      tokenExpiresAt: new Date('2020-01-01'),
      scopes: 's1 s2',
    };

    const result = await EsiSyncService.prototype.refreshAccountToken.call(c as any, account);

    // 国服两枚 token 共用 refresh token：只调用一次，避免二次刷新失效
    expect(c.esi.refreshAccessToken).toHaveBeenCalledTimes(1);
    expect(c.tokens.save).toHaveBeenCalledTimes(2);
    rows.forEach((row) => {
      expect(row.accessToken).toBe('new-token');
      expect(row.tokenExpiresAt.getTime()).toBeGreaterThan(Date.now());
    });
    // 兼容镜像同步更新，scope 取并集，access token 优先 corp
    expect(result.accessToken).toBe('new-token');
    expect(result.scopes).toBe('s1 s2');
    expect(result.tokenExpiresAt.getTime()).toBeGreaterThan(Date.now());
  });

  it('无独立 token 行时沿用镜像兼容刷新', async () => {
    const c = makeCtx([], { accessToken: 'new-token', refreshToken: 'rt2', expiresIn: 1200, scopes: 's1' });
    const account: any = {
      id: 2,
      accessToken: 'old',
      refreshToken: 'rt',
      tokenExpiresAt: new Date('2020-01-01'),
      scopes: 's1',
    };

    const result = await EsiSyncService.prototype.refreshAccountToken.call(c as any, account);

    expect(result.accessToken).toBe('new-token');
    expect(result.refreshToken).toBe('rt2');
    expect(result.tokenExpiresAt.getTime()).toBeGreaterThan(Date.now());
    expect(c.tokens.save).not.toHaveBeenCalled();
  });
});

/** 国服 refresh_token 轮换：旧 token 立即失效，后到者需自动衔接到最新值 */
describe('EsiService.refreshAccessToken 轮换衔接', () => {
  function tokenPair(accessToken: string, refreshToken: string) {
    return { accessToken, refreshToken, expiresIn: 1200, scopes: 's1' };
  }

  it('并发刷新同一枚 token 时，后到者自动跟随轮换链，不会用失效的旧值', async () => {
    const service = new EsiService();
    const tokenRequest = jest
      .fn()
      .mockResolvedValueOnce(tokenPair('a2', 'rt2'))
      .mockResolvedValueOnce(tokenPair('a3', 'rt3'));
    (service as any).tokenRequest = tokenRequest;

    const first = await service.refreshAccessToken('rt1');
    expect(first.accessToken).toBe('a2');
    // 模拟另一个同步任务仍持有已被轮换的旧 token
    const second = await service.refreshAccessToken('rt1');
    expect(second.accessToken).toBe('a3');

    expect(tokenRequest).toHaveBeenCalledTimes(2);
    const used = tokenRequest.mock.calls.map((c: any[]) => c[0].get('refresh_token'));
    expect(used).toEqual(['rt1', 'rt2']);
  });

  it('同一 token 的并发请求被串行化，不会同时 exchange', async () => {
    const service = new EsiService();
    let release!: (p: any) => void;
    const gate = new Promise((r) => (release = r));
    let active = 0;
    let maxActive = 0;
    const tokenRequest = jest.fn(async () => {
      active++;
      maxActive = Math.max(maxActive, active);
      await gate;
      active--;
      return tokenPair('a2', 'rt2');
    });
    (service as any).tokenRequest = tokenRequest;

    const p1 = service.refreshAccessToken('rt1');
    const p2 = service.refreshAccessToken('rt1');
    // 让第一次 exchange 进入等待态后，再放行
    await Promise.resolve();
    await Promise.resolve();
    release(undefined);
    await Promise.all([p1, p2]);

    expect(maxActive).toBe(1);
  });
});

/** 统一 token 服务：刷新一次 exchange，双表回写，scope 取并集 */
describe('EsiTokenService.doRefresh 双表回写', () => {
  function makeCtx(refreshed: any) {
    return {
      esi: { refreshAccessToken: jest.fn().mockResolvedValue(refreshed) },
      accounts: { findOne: jest.fn(), save: jest.fn(async (a: any) => a), merge: jest.fn((a: any, p: any) => Object.assign(a, p)) },
      tokens: { find: jest.fn(), save: jest.fn(async (r: any) => r) },
      logger: { log: jest.fn() },
      chains: new Map(),
      serialize: EsiTokenService.prototype['serialize'],
    };
  }

  it('刷新一次并同步所有 active 独立行与镜像，scope 取并集', async () => {
    const rows = [
      { kind: 'personal', accessToken: 'old-p', refreshToken: 'rt', tokenExpiresAt: new Date('2020-01-01'), scopes: 's1' },
      { kind: 'corp', accessToken: 'old-c', refreshToken: 'rt', tokenExpiresAt: new Date('2020-01-01'), scopes: 's1 s2' },
    ];
    const c = makeCtx(tokenPair('new', 'rt', 's1 s2'));
    const account: any = { id: 1, characterName: '测试', accessToken: 'old-c', refreshToken: 'rt', tokenExpiresAt: new Date('2020-01-01'), scopes: 's1 s2' };

    const token = await EsiTokenService.prototype['doRefresh'].call(c as any, account, rows);

    expect(token).toBe('new');
    expect(c.esi.refreshAccessToken).toHaveBeenCalledTimes(1);
    expect(c.tokens.save).toHaveBeenCalledTimes(2);
    rows.forEach((r) => expect(r.accessToken).toBe('new'));
    expect(account.scopes).toBe('s1 s2');
    expect(account.accessToken).toBe('new');
  });

  function tokenPair(accessToken: string, refreshToken: string, scopes: string) {
    return { accessToken, refreshToken, expiresIn: 1200, scopes };
  }
});
