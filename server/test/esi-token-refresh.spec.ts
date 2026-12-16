import { EsiSyncService } from '../src/esi/esi.sync.service';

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
