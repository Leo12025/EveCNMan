const PRIVATE_IPV4 = /^(10\.|127\.|169\.254\.|172\.(1[6-9]|2\d|3[01])\.|192\.168\.|0\.)/;

/** 仅允许公网 http/https Webhook，阻止本地与常见内网地址（SSRF 基础防护）。 */
export function isSafeWebhookUrl(value: unknown): boolean {
  if (typeof value !== 'string' || !value.trim()) return false;
  let url: URL;
  try {
    url = new URL(value.trim());
  } catch {
    return false;
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return false;
  const host = url.hostname.toLowerCase();
  if (host === 'localhost' || host === '::1' || host.endsWith('.localhost')) return false;
  if (PRIVATE_IPV4.test(host)) return false;
  return true;
}
