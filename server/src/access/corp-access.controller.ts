import { Body, Controller, Delete, Get, Param, Post, UseGuards } from '@nestjs/common';
import { CorpAccessService } from './corp-access.service';
import { CurrentUser, AuthUser } from '../common/decorators/current-user.decorator';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { CorpGrantLevel } from '../common/entities/corp-grant.entity';

@UseGuards(JwtAuthGuard)
@Controller('access')
export class CorpAccessController {
  constructor(private readonly access: CorpAccessService) {}

  /** 当前用户已验证的军团授权（前端权限模型数据源） */
  @Get('grants')
  grants(@CurrentUser() user: AuthUser) {
    return this.access.grantsOf(user.sub);
  }

  /** 主动验证某个已绑定角色的军团授权；验证通过才获得 officer/director 权限 */
  @Post('grants/verify')
  verify(
    @CurrentUser() user: AuthUser,
    @Body() body: { accountId: number; orgId?: number; includeAlliance?: boolean; requestedLevel?: CorpGrantLevel },
  ) {
    return this.access.verifyOwnedAccount(user.sub, Number(body.accountId), {
      orgId: body.orgId ? Number(body.orgId) : undefined,
      includeAlliance: body.includeAlliance,
      requestedLevel: body.requestedLevel,
    });
  }

  @Delete('grants/:orgId')
  revoke(@CurrentUser() user: AuthUser, @Param('orgId') orgId: string) {
    return this.access.revoke(user.sub, Number(orgId)).then(() => ({ ok: true }));
  }
}
