/** 平台账号用户名规范化与保留前缀规则。 */
export function normalizeUsername(value: unknown): string {
  return String(value || '').trim();
}

/**
 * 识别编码损坏的用户名：U+FFFD 是错误字节序列被 UTF-8 解码后的替换符；
 * 纯问号字符串则是同一问题的另一种落库形态（例如 GBK 中文被按 ASCII 转码）。
 */
export function isCorruptedUsername(value: unknown): boolean {
  const name = normalizeUsername(value);
  return !name || name.includes('\uFFFD') || /^\?+$/.test(name) || /[\u0000-\u001F\u007F]/.test(name);
}

/** 列表展示用：损坏用户名改为可读占位名，避免把乱码直接呈现给管理员。 */
export function displayUsername(value: unknown, fallback: string): string {
  return isCorruptedUsername(value) ? fallback : normalizeUsername(value);
}

/** eve: / eve_ 前缀保留给角色身份与 EVE 角色授权自动建号，用户不可自注册占用。 */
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
