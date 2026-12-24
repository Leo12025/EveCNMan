import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { SCOPE_REGISTRY } from './scope-registry';

const SCOPE_LABELS = new Map<string, string>(SCOPE_REGISTRY.map((s) => [s.id, s.label]));

/** 把 ESI scope 转为可读中文名，便于提示用户勾选哪一项 */
export function scopeLabel(scope: string): string {
  return SCOPE_LABELS.get(scope) || scope;
}

export function grantedScopesOf(scopes?: string | null): Set<string> {
  return new Set((scopes || '').split(/[\s,]+/).filter(Boolean));
}

export function missingScopes(required: string[], granted?: string | null): string[] {
  const have = grantedScopesOf(granted);
  return required.filter((s) => s && !have.has(s));
}

/** 从 403 的 WWW-Authenticate / body 中提取 ESI 声明缺失的 scope */
export function extractScopesFromAuthError(error: any): string[] {
  const header = String(error?.response?.headers?.['www-authenticate'] || '');
  const body = error?.response?.data || {};
  const raw = typeof body?.scope === 'string'
    ? body.scope
    : String(header.match(/scope="([^"]+)"/i)?.[1] || '');
  return raw.split(/\s+/).filter(Boolean);
}

export function isInsufficientScopeError(error: any): boolean {
  if (error?.response?.status !== 403) return false;
  const header = String(error?.response?.headers?.['www-authenticate'] || '');
  const body = error?.response?.data || {};
  return /insufficient_scope/i.test(header)
    || body?.error === 'insufficient_scope'
    || extractScopesFromAuthError(error).length > 0;
}

/**
 * SSO token 交换返回 invalid_grant 时的明确提示。
 * 区分「授权码过期」与「refresh_token 真正过期」，并说明短期 access_token 会自动续期。
 */
export function describeInvalidGrant(grantType: string, description?: string): string {
  const detail = description ? `（ESI 原始说明：${description}）` : '';
  if (grantType === 'authorization_code') {
    return `EVE 授权码已失效或已过期（授权码有效期很短，请复制完整回调 URL 后立即提交），请重新发起角色授权${detail}`;
  }
  return [
    'EVE 长期授权（refresh_token）已失效或过期，需要在「系统设置 → 绑定与授权」重新完成 ESI 角色授权。',
    '说明：短期 access_token 过期属正常情况，系统会自动用 refresh_token 续期；只有 refresh_token 失效才需要重新授权。',
    detail,
  ].filter(Boolean).join('');
}

export function invalidGrantException(grantType: string, description?: string): BadRequestException {
  return new BadRequestException(describeInvalidGrant(grantType, description));
}

/** 缺少 scope 的明确提示：不是授权过期，而是授权范围不足 */
export function describeMissingScope(
  required: string[],
  granted?: string | null,
  error?: any,
  actionHint = '系统设置 → 绑定与授权',
): string {
  const fromError = extractScopesFromAuthError(error);
  const scopes = [...new Set([...missingScopes(required, granted), ...fromError, ...(fromError.length ? [] : required)])];
  const names = scopes.map((s) => `${scopeLabel(s)}（${s}）`).join('、');
  return `缺少必要 ESI 权限：${names}。这不是授权过期，请在「${actionHint}」重新授权并勾选对应权限后重试。`;
}

export function missingScopeException(
  required: string[],
  granted?: string | null,
  error?: any,
  actionHint?: string,
): ForbiddenException {
  return new ForbiddenException(describeMissingScope(required, granted, error, actionHint));
}

/** 刷新失败：区分「没有 refresh_token」与「refresh_token 已失效」 */
export function describeRefreshFailure(error: any, characterName?: string): string {
  const msg = String(error?.message || error || '未知错误');
  const prefix = characterName ? `${characterName}：` : '';
  if (msg.includes('refresh_token') && (msg.includes('已失效') || msg.includes('重新完成'))) {
    return `${prefix}${msg}`;
  }
  if (/无 refresh_token|没有 refresh_token|缺少长期授权/.test(msg)) {
    return `${prefix}该角色缺少长期授权（refresh_token），无法自动续期短期 access_token，请在「系统设置 → 绑定与授权」重新完成 ESI 授权。`;
  }
  return `${prefix}ESI 授权刷新失败：${msg}。若反复出现，请在「系统设置 → 绑定与授权」重新完成 ESI 授权。`;
}

export function refreshFailureException(error: any, characterName?: string): BadRequestException {
  return new BadRequestException(describeRefreshFailure(error, characterName));
}

/** 刷新成功但重试仍失败：403 归类为 scope/职位问题，其他归类为 ESI 暂时不可用 */
export function describePostRefreshFailure(
  error: any,
  requiredScopes: string[],
  granted?: string | null,
  characterName?: string,
): string {
  const status = error?.response?.status;
  const prefix = characterName ? `${characterName}：` : '';
  if (status === 403) {
    if (isInsufficientScopeError(error) || (requiredScopes.length && missingScopes(requiredScopes, granted).length)) {
      return describeMissingScope(requiredScopes, granted, error);
    }
    return `${prefix}ESI 授权有效但访问被拒绝（403）：该角色可能缺少游戏内军团总监/CEO 职位，或未勾选 ${requiredScopes.join('、') || '对应 ESI 权限'}，请在「系统设置 → 绑定与授权」确认权限后重试。`;
  }
  return `${prefix}短期 access_token 已自动续期，但 ESI 仍返回 ${status ?? '未知错误'}，请稍后重试或重新完成授权。`;
}

export function postRefreshFailureException(
  error: any,
  requiredScopes: string[],
  granted?: string | null,
  characterName?: string,
): BadRequestException | ForbiddenException {
  const message = describePostRefreshFailure(error, requiredScopes, granted, characterName);
  return error?.response?.status === 403 ? new ForbiddenException(message) : new BadRequestException(message);
}
