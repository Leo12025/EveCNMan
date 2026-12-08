/** 平台账号用户名规范化与保留前缀规则。 */
export function normalizeUsername(value: unknown): string {
  return String(value || '').trim();
}

/** eve: / eve_ 前缀保留给角色身份与 SSO 自动建号，用户不可自注册占用。 */
export function isReservedUsername(username: string): boolean {
  return /^eve[:_]/i.test(normalizeUsername(username));
}

/** SSO 首次登录时自动创建的平台账号用户名，稳定且唯一。 */
export function platformUsernameForCharacter(characterId: number): string {
  return `eve_${characterId}`;
}

/** EVE 角色身份会话固定 member，平台账号才使用自身平台角色 */
export function roleForSession(kind: string | undefined, role: string): string {
  return kind === 'eve' ? 'member' : role;
}
