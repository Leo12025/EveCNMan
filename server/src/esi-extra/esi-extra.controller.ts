import { Controller, Get, Param, Query, UseGuards } from '@nestjs/common';
import { EsiExtraService } from './esi-extra.service';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { RolesGuard } from '../common/guards/roles.guard';
import { CurrentUser, AuthUser } from '../common/decorators/current-user.decorator';

@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('esi-extra')
export class EsiExtraController {
  constructor(private readonly extra: EsiExtraService) {}

  @Get('domains')
  domains() {
    return this.extra.domains();
  }

  /** 通用领域数据查询（按角色可见范围） */
  @Get('records')
  records(
    @CurrentUser() user: AuthUser,
    @Query('domain') domain?: string,
    @Query('ownerId') ownerId?: string,
    @Query('search') search?: string,
    @Query('page') page?: string,
    @Query('pageSize') pageSize?: string,
  ) {
    return this.extra.list(
      { sub: user.sub, role: user.role },
      {
        domain,
        ownerId: ownerId ? Number(ownerId) : undefined,
        search,
        page: page ? Number(page) : undefined,
        pageSize: pageSize ? Number(pageSize) : undefined,
      },
    );
  }

  @Get('stats')
  stats(@CurrentUser() user: AuthUser) {
    return this.extra.stats({ sub: user.sub, role: user.role });
  }

  /** 读取单封邮件正文（角色本人 + read_mail scope） */
  @Get('mail/:mailId/detail')
  mailDetail(
    @CurrentUser() user: AuthUser,
    @Param('mailId') mailId: string,
    @Query('characterId') characterId: string,
  ) {
    return this.extra.mailDetail(
      { sub: user.sub, role: user.role },
      Number(characterId),
      Number(mailId),
    );
  }

  // ---- C 类组合洞察 ----
  @Get('insights/member-profiles')
  memberProfiles(@CurrentUser() user: AuthUser, @Query('orgId') orgId?: string) {
    return this.extra.memberProfiles({ sub: user.sub, role: user.role }, orgId ? Number(orgId) : undefined);
  }

  @Get('insights/finance-audit')
  financeAudit(@CurrentUser() user: AuthUser, @Query('orgId') orgId?: string) {
    return this.extra.financeAudit({ sub: user.sub, role: user.role }, orgId ? Number(orgId) : undefined);
  }

  @Get('insights/asset-valuation')
  assetValuation(@CurrentUser() user: AuthUser) {
    return this.extra.assetValuation({ sub: user.sub, role: user.role });
  }

  @Get('insights/killboard')
  killboard(@CurrentUser() user: AuthUser) {
    return this.extra.killboard({ sub: user.sub, role: user.role });
  }

  @Get('insights/background-check')
  backgroundCheck(@CurrentUser() user: AuthUser, @Query('characterId') characterId: string) {
    return this.extra.backgroundCheck({ sub: user.sub, role: user.role }, Number(characterId));
  }

  @Get('insights/coalition')
  coalition(@CurrentUser() user: AuthUser) {
    return this.extra.coalition({ sub: user.sub, role: user.role });
  }

  /** 手动触发扩展领域同步（当前用户角色） */
  @Get('sync/:id')
  async sync(@CurrentUser() user: AuthUser, @Query('id') id?: string) {
    return { ok: true, message: '请使用角色详情或组织页的同步按钮，扩展领域随常规同步一并拉取' };
  }
}
