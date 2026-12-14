import { isReservedUsername, platformUsernameForCharacter, roleForSession } from '../src/auth/account.util';

describe('account.util', () => {
  it('保留 eve: 与 eve_ 前缀', () => {
    expect(isReservedUsername('eve:123')).toBe(true);
    expect(isReservedUsername('eve_123')).toBe(true);
    expect(isReservedUsername(' normal_user ')).toBe(false);
  });

  it('SSO 自动建号使用稳定用户名', () => {
    expect(platformUsernameForCharacter(98765432)).toBe('eve_98765432');
  });

  it('EVE 角色身份会话固定 member，平台账号保留自身角色', () => {
    expect(roleForSession('eve', 'admin')).toBe('member');
    expect(roleForSession('platform', 'admin')).toBe('admin');
  });
});
