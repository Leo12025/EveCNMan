import { CanActivate, ExecutionContext, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { WRITE_FEATURE_META } from '../decorators/require-write-feature.decorator';
import { WRITE_FEATURE_MAP } from '../../esi/write-features';
import { EsiWriteFlag, EveAccount } from '../entities';

/**
 * ESI 写操作守卫：
 * 1. 功能必须由超级管理员在后台开启（默认全部关闭）
 * 2. 当前用户必须拥有目标角色（本人或平台归属）
 * 3. 目标角色必须授予该功能所需的全部 scope
 */
@Injectable()
export class EsiWriteGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    @InjectRepository(EsiWriteFlag) private readonly flags: Repository<EsiWriteFlag>,
    @InjectRepository(EveAccount) private readonly accounts: Repository<EveAccount>,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const feature = this.reflector.getAllAndOverride<string>(WRITE_FEATURE_META, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (!feature) return true;

    const def = WRITE_FEATURE_MAP.get(feature);
    if (!def) throw new ForbiddenException(`未知的 ESI 写功能：${feature}`);

    const flag = await this.flags.findOne({ where: { feature } });
    if (!flag?.enabled) {
      throw new ForbiddenException(`「${def.label}」未开放，请联系超级管理员在系统设置中启用`);
    }

    const req = context.switchToHttp().getRequest();
    const user = req.user;
    if (!user) throw new ForbiddenException('未登录');

    const characterId = Number(req.params?.id ?? req.params?.characterId);
    if (!Number.isFinite(characterId)) throw new NotFoundException('角色不存在');

    const account = await this.accounts.findOne({
      where: { characterId },
      relations: ['user', 'platformUser'],
    });
    if (!account) throw new NotFoundException('角色未绑定，请先完成授权');
    if (account.user?.id !== user.sub && account.platformUser?.id !== user.sub) {
      throw new ForbiddenException('无权操作该角色');
    }

    const granted = new Set((account.scopes || '').split(/\s+/).filter(Boolean));
    const missing = def.scopes.filter((s) => !granted.has(s));
    if (missing.length) {
      throw new ForbiddenException(`角色缺少所需权限：${missing.join('、')}，请重新授权并勾选对应 scope`);
    }

    req.esiAccount = account;
    return true;
  }
}
