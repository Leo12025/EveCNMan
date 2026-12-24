import 'reflect-metadata';
import { BadRequestException, ForbiddenException } from '@nestjs/common';
import {
  describeInvalidGrant,
  describeMissingScope,
  describePostRefreshFailure,
  describeRefreshFailure,
  isInsufficientScopeError,
  missingScopes,
} from '../src/esi/esi-auth-error';
import { KillmailService } from '../src/killmail/killmail.service';

const CHARACTER_KILLMAIL_SCOPE = 'esi-killmails.read_killmails.v1';

describe('ESI 鉴权错误分类提示', () => {
  it('区分授权码过期与 refresh_token 失效，并说明短期 token 自动续期', () => {
    const code = describeInvalidGrant('authorization_code', 'Invalid authorization code');
    expect(code).toContain('授权码');
    expect(code).toContain('Invalid authorization code');

    const refresh = describeInvalidGrant('refresh_token', 'Expired refresh token');
    expect(refresh).toContain('refresh_token');
    expect(refresh).toContain('重新完成 ESI 角色授权');
    expect(refresh).toContain('短期 access_token 过期属正常情况');
    expect(refresh).toContain('Expired refresh token');
  });

  it('识别 403 insufficient_scope（响应头或 body）并给出中文 scope 名', () => {
    const headerErr = {
      response: {
        status: 403,
        headers: { 'www-authenticate': `Bearer error="insufficient_scope", scope="${CHARACTER_KILLMAIL_SCOPE}"` },
        data: {},
      },
    };
    const bodyErr = {
      response: { status: 403, headers: {}, data: { error: 'insufficient_scope', scope: CHARACTER_KILLMAIL_SCOPE } },
    };
    expect(isInsufficientScopeError(headerErr)).toBe(true);
    expect(isInsufficientScopeError(bodyErr)).toBe(true);
    expect(isInsufficientScopeError({ response: { status: 403, headers: {}, data: {} } })).toBe(false);
    expect(missingScopes([CHARACTER_KILLMAIL_SCOPE], 'esi-wallet.read_character_wallet.v1')).toEqual([CHARACTER_KILLMAIL_SCOPE]);

    const msg = describeMissingScope([CHARACTER_KILLMAIL_SCOPE], '', headerErr);
    expect(msg).toContain('角色击毁记录');
    expect(msg).toContain(CHARACTER_KILLMAIL_SCOPE);
    expect(msg).toContain('这不是授权过期');
  });

  it('区分缺少 refresh_token 与 refresh_token 已失效', () => {
    expect(describeRefreshFailure(new BadRequestException('无 refresh_token'), '测试角色')).toContain('缺少长期授权');
    const expired = describeInvalidGrant('refresh_token');
    expect(describeRefreshFailure(new BadRequestException(expired), '测试角色')).toContain(expired);
    expect(describeRefreshFailure(new BadRequestException(expired), '测试角色')).not.toContain('刷新失败：');
  });

  it('刷新后仍 403 时区分 scope 不足与游戏内职位不足', () => {
    const scopeMsg = describePostRefreshFailure(
      { response: { status: 403, headers: {}, data: { error: 'insufficient_scope', scope: CHARACTER_KILLMAIL_SCOPE } } },
      [CHARACTER_KILLMAIL_SCOPE],
      '',
    );
    expect(scopeMsg).toContain('缺少必要 ESI 权限');
    expect(scopeMsg).toContain('不是授权过期');

    const roleMsg = describePostRefreshFailure(
      { response: { status: 403, headers: {}, data: {} } },
      [CHARACTER_KILLMAIL_SCOPE],
      CHARACTER_KILLMAIL_SCOPE,
      '测试角色',
    );
    expect(roleMsg).toContain('游戏内军团总监/CEO 职位');
  });

  it('KillmailService：短期 token 过期自动刷新，不误报授权过期', async () => {
    const account: any = {
      id: 1,
      characterName: '测试角色',
      characterId: 100,
      accessToken: 'short-expired',
      refreshToken: 'long-valid',
      scopes: CHARACTER_KILLMAIL_SCOPE,
      tokenExpiresAt: new Date('2020-01-01'),
    };
    const esi: any = {
      getCharacterKillmailsList: jest.fn()
        .mockRejectedValueOnce({ response: { status: 401, headers: {}, data: {} } })
        .mockResolvedValueOnce([{ killmail_id: 1, killmail_hash: 'abc' }]),
      refreshAccessToken: jest.fn().mockResolvedValue({ accessToken: 'short-new', refreshToken: 'long-rotated', expiresIn: 1200 }),
    };
    const tokenService: any = { refresh: jest.fn().mockResolvedValue('short-new') };
    const service = new KillmailService(
      {} as any, {} as any, {} as any, {} as any, {} as any, {} as any, {} as any,
      esi, {} as any, {} as any, {} as any, {} as any, tokenService,
    );
    const res = await (service as any).withToken(account, CHARACTER_KILLMAIL_SCOPE,
      (t: string) => esi.getCharacterKillmailsList(100, t));
    expect(res).toEqual([{ killmail_id: 1, killmail_hash: 'abc' }]);
    expect(tokenService.refresh).toHaveBeenCalledTimes(1);
    expect(esi.refreshAccessToken).not.toHaveBeenCalled();
  });

  it('KillmailService：403 明确为缺少 scope 时不触发刷新', async () => {
    const account: any = {
      id: 1,
      characterName: '测试角色',
      accessToken: 'short-valid',
      refreshToken: 'long-valid',
      scopes: '',
    };
    const esi: any = {
      getCharacterKillmailsList: jest.fn().mockRejectedValue({
        response: { status: 403, headers: {}, data: { error: 'insufficient_scope', scope: CHARACTER_KILLMAIL_SCOPE } },
      }),
      refreshAccessToken: jest.fn(),
    };
    const service = new KillmailService(
      {} as any, {} as any, {} as any, {} as any, {} as any, {} as any, {} as any,
      esi, {} as any, {} as any, {} as any, {} as any,
    );
    await expect((service as any).withToken(account, CHARACTER_KILLMAIL_SCOPE,
      (t: string) => esi.getCharacterKillmailsList(100, t))).rejects.toThrow(ForbiddenException);
    await expect((service as any).withToken(account, CHARACTER_KILLMAIL_SCOPE,
      (t: string) => esi.getCharacterKillmailsList(100, t))).rejects.toThrow('这不是授权过期');
    expect(esi.refreshAccessToken).not.toHaveBeenCalled();
  });

  it('KillmailService：refresh_token 失效时明确提示必须重新授权', async () => {
    const account: any = {
      id: 1,
      characterName: '测试角色',
      accessToken: 'short-expired',
      refreshToken: 'long-expired',
      scopes: CHARACTER_KILLMAIL_SCOPE,
    };
    const esi: any = {
      getCharacterKillmailsList: jest.fn().mockRejectedValue({ response: { status: 401, headers: {}, data: {} } }),
      refreshAccessToken: jest.fn().mockRejectedValue(new BadRequestException(describeInvalidGrant('refresh_token'))),
    };
    const service = new KillmailService(
      {} as any, {} as any, {} as any, {} as any, {} as any, {} as any, {} as any,
      esi, {} as any, {} as any, {} as any, {} as any,
    );
    await expect((service as any).withToken(account, CHARACTER_KILLMAIL_SCOPE,
      (t: string) => esi.getCharacterKillmailsList(100, t))).rejects.toThrow('长期授权（refresh_token）已失效');
  });
});
