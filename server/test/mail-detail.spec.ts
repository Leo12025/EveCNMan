import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { EsiExtraService, mailBodyToText } from '../src/esi-extra/esi-extra.service';

const MAIL_SCOPE = 'esi-mail.read_mail.v1';

describe('mailBodyToText', () => {
  it('strips markup, decodes entities and preserves line breaks', () => {
    expect(mailBodyToText('<p>你好<br />世界</p>')).toBe('你好\n世界');
    expect(mailBodyToText('&nbsp;&amp;&lt;&gt;&quot;&#39;')).toBe('&<>"\'');
  });
});

describe('EsiExtraService.mailDetail', () => {
  const actor = { sub: 42, role: 'user' };
  const account = {
    id: 7,
    characterId: 9001,
    characterName: '测试角色',
    scopes: MAIL_SCOPE,
    user: { id: 42 },
    platformUser: null,
    accessToken: 'old-token',
    refreshToken: 'refresh-token',
    tokenExpiresAt: new Date(Date.now() - 1000),
  };
  const tokenRow = {
    accountId: 7,
    kind: 'personal',
    status: 'active',
    scopes: MAIL_SCOPE,
    accessToken: 'old-token',
    refreshToken: 'refresh-token',
    tokenExpiresAt: new Date(Date.now() - 1000),
  };

  let accounts: any;
  let tokens: any;
  let esi: any;
  let universe: any;
  let service: EsiExtraService;

  beforeEach(() => {
    accounts = { findOne: jest.fn().mockResolvedValue({ ...account }) };
    tokens = {
      findOne: jest.fn().mockResolvedValue({ ...tokenRow }),
      save: jest.fn().mockImplementation(async (row) => row),
    };
    esi = {
      getMailDetail: jest.fn(),
      refreshAccessToken: jest.fn().mockResolvedValue({
        accessToken: 'fresh-token',
        refreshToken: 'refresh-token-2',
        expiresIn: 3600,
        scopes: MAIL_SCOPE,
      }),
    };
    universe = { resolve: jest.fn().mockResolvedValue({ 100: '发件人', 200: '收件人' }) };
    service = new EsiExtraService(
      {} as any,
      accounts,
      {} as any,
      {} as any,
      {} as any,
      tokens,
      esi,
      universe,
      {} as any,
    );
  });

  it('rejects a user who does not own the character', async () => {
    await expect(service.mailDetail({ sub: 99, role: 'user' }, 9001, 123))
      .rejects.toBeInstanceOf(ForbiddenException);
    expect(esi.getMailDetail).not.toHaveBeenCalled();
  });

  it('rejects a personal token without read_mail scope', async () => {
    tokens.findOne.mockResolvedValue({ ...tokenRow, scopes: 'esi-mail.organize_mail.v1' });
    await expect(service.mailDetail(actor, 9001, 123))
      .rejects.toBeInstanceOf(ForbiddenException);
    await expect(service.mailDetail(actor, 9001, 123))
      .rejects.toThrow('这不是授权过期');
    expect(esi.refreshAccessToken).not.toHaveBeenCalled();
  });

  it('refreshes an expired token, resolves names and returns plain-text body', async () => {
    esi.getMailDetail.mockResolvedValue({
      mail_id: 123,
      subject: '测试邮件',
      from: 100,
      timestamp: '2026-12-15T10:00:00Z',
      read: true,
      labels: [1],
      recipients: [{ recipient_id: 200, recipient_type: 'character' }],
      body: '<p>你好<br />世界</p>',
    });

    const result = await service.mailDetail(actor, 9001, 123);

    expect(esi.refreshAccessToken).toHaveBeenCalledWith('refresh-token');
    expect(tokens.save).toHaveBeenCalled();
    expect(esi.getMailDetail).toHaveBeenCalledWith(9001, 123, 'fresh-token');
    expect(result).toMatchObject({
      mailId: 123,
      characterId: 9001,
      characterName: '测试角色',
      subject: '测试邮件',
      fromName: '发件人',
      bodyText: '你好\n世界',
    });
    expect(result.recipients[0]).toMatchObject({ recipientId: 200, name: '收件人' });
  });
});
