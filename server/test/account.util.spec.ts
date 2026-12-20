import {
  displayUsername,
  isCorruptedUsername,
  isReservedUsername,
  platformUsernameForCharacter,
  roleForSession,
} from '../src/auth/account.util';

describe('account.util', () => {
  it('保留 eve: 与 eve_ 前缀', () => {
    expect(isReservedUsername('eve:123')).toBe(true);
    expect(isReservedUsername('eve_123')).toBe(true);
    expect(isReservedUsername(' normal_user ')).toBe(false);
  });

  it('EVE 角色授权自动建号使用稳定用户名', () => {
    expect(platformUsernameForCharacter(98765432)).toBe('eve_98765432');
  });

  it('EVE 角色身份会话固定 member，平台账号保留自身角色', () => {
    expect(roleForSession('eve', 'admin')).toBe('member');
    expect(roleForSession('platform', 'admin')).toBe('admin');
  });

  it('识别编码损坏的用户名并给出可读展示名', () => {
    expect(isCorruptedUsername('\uFFFD\uFFFDʾ\uFFFD\uFFFD\uFFFD\uFFFD员')).toBe(true);
    expect(isCorruptedUsername('?????')).toBe(true);
    expect(isCorruptedUsername('演示管理员')).toBe(false);
    expect(displayUsername('?????', '待修复用户名 #14')).toBe('待修复用户名 #14');
    expect(displayUsername('leo', '待修复用户名 #9')).toBe('leo');
  });
});
