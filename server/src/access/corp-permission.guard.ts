import { CanActivate, ExecutionContext, ForbiddenException, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { CorpAccessService, AccessActor } from './corp-access.service';
import { CORP_PERMISSION_KEY, CorpPermissionMeta } from './corp-permission.decorator';

@Injectable()
export class CorpPermissionGuard implements CanActivate {
  constructor(private readonly reflector: Reflector, private readonly access: CorpAccessService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const meta = this.reflector.getAllAndOverride<CorpPermissionMeta>(CORP_PERMISSION_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (!meta) return true;

    const req = context.switchToHttp().getRequest();
    const actor = req.user as AccessActor | undefined;
    if (!actor) throw new ForbiddenException('未登录');

    const source = meta.orgSource || 'query';
    const key = meta.orgParam || 'orgId';
    const raw = source === 'params' ? req.params?.[key] : source === 'body' ? req.body?.[key] : req.query?.[key];
    const orgId = Number(raw);
    if (!Number.isFinite(orgId) || orgId <= 0) {
      throw new ForbiddenException('缺少目标组织，无法校验军团权限');
    }
    await this.access.assertCan(actor, orgId, meta.permission);
    return true;
  }
}
