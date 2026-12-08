const PLACEHOLDERS = new Set([
  'please-change-me-to-a-random-string',
  'change-me',
  'changeme',
  'dev-only',
]);

export function isProduction(): boolean {
  return (process.env.NODE_ENV || '').toLowerCase() === 'production';
}

export function isPlaceholderSecret(value?: string | null): boolean {
  const trimmed = (value || '').trim();
  return !trimmed || PLACEHOLDERS.has(trimmed);
}

/** 生产环境要求显式配置安全密钥；本地开发使用固定回退值，便于开箱即用。 */
export function requireSecret(name: string, devFallback: string): string {
  const value = (process.env[name] || '').trim();
  if (!isPlaceholderSecret(value)) return value;
  if (isProduction()) {
    throw new Error(`[eveMan] ${name} 未配置或仍为占位值，生产环境拒绝启动`);
  }
  return devFallback;
}
