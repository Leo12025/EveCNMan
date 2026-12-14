import { isSafeWebhookUrl } from '../src/notify/webhook-url.util';

describe('isSafeWebhookUrl', () => {
  it('允许公网 http/https', () => {
    expect(isSafeWebhookUrl('https://discord.com/api/webhooks/abc')).toBe(true);
    expect(isSafeWebhookUrl('http://example.com/hook')).toBe(true);
  });

  it('拒绝内网与本地地址', () => {
    expect(isSafeWebhookUrl('http://localhost:3000/hook')).toBe(false);
    expect(isSafeWebhookUrl('http://127.0.0.1/hook')).toBe(false);
    expect(isSafeWebhookUrl('http://192.168.1.1/hook')).toBe(false);
    expect(isSafeWebhookUrl('file:///etc/passwd')).toBe(false);
    expect(isSafeWebhookUrl('not-a-url')).toBe(false);
  });
});
