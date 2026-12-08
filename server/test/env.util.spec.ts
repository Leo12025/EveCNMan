import { isPlaceholderSecret, requireSecret } from '../src/common/env.util';

function restoreEnv(name: string, value: string | undefined) {
  if (value === undefined) delete process.env[name];
  else process.env[name] = value;
}

describe('env.util', () => {
  const originalNodeEnv = process.env.NODE_ENV;
  const originalJwtSecret = process.env.JWT_SECRET;

  afterEach(() => {
    restoreEnv('NODE_ENV', originalNodeEnv);
    restoreEnv('JWT_SECRET', originalJwtSecret);
  });

  it('识别空值与占位密钥', () => {
    expect(isPlaceholderSecret('')).toBe(true);
    expect(isPlaceholderSecret('please-change-me-to-a-random-string')).toBe(true);
    expect(isPlaceholderSecret('a-real-random-secret')).toBe(false);
  });

  it('生产环境拒绝占位密钥', () => {
    process.env.NODE_ENV = 'production';
    process.env.JWT_SECRET = 'please-change-me-to-a-random-string';
    expect(() => requireSecret('JWT_SECRET', 'fallback')).toThrow(/JWT_SECRET/);
  });

  it('本地开发未配置时使用回退值', () => {
    process.env.NODE_ENV = 'development';
    delete process.env.JWT_SECRET;
    expect(requireSecret('JWT_SECRET', 'fallback')).toBe('fallback');
  });
});
