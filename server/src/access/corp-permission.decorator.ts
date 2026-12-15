import { SetMetadata } from '@nestjs/common';
import { CorpPermission } from './corp-access.service';

export const CORP_PERMISSION_KEY = 'corp_permission';

export interface CorpPermissionMeta {
  permission: CorpPermission;
  orgParam?: string;
  orgSource?: 'params' | 'query' | 'body';
}

export type CorpPermissionOptions = Partial<Omit<CorpPermissionMeta, 'permission'>>;

/**
 * 军团级权限守卫元数据。平台 super_admin/admin 自动放行；普通用户需持有对应组织的有效 ESI 验证授权。
 */
export function RequireCorpPermission(
  permission: CorpPermission,
  options: CorpPermissionOptions = { orgParam: 'orgId', orgSource: 'query' },
) {
  return SetMetadata(CORP_PERMISSION_KEY, { ...options, permission } as CorpPermissionMeta);
}
