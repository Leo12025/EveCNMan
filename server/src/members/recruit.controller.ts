import { Body, Controller, Get, Param, Post, Query, UseGuards } from '@nestjs/common';
import { RecruitService } from './recruit.service';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { CurrentUser, AuthUser } from '../common/decorators/current-user.decorator';
import { CorpPermissionGuard } from '../access/corp-permission.guard';
import { RequireCorpPermission } from '../access/corp-permission.decorator';

@Controller('recruits')
export class RecruitController {
  constructor(private readonly svc: RecruitService) {}

  @Get()
  @UseGuards(JwtAuthGuard)
  list(
    @CurrentUser() user: AuthUser,
    @Query('status') status?: string,
    @Query('orgId') orgId?: string,
    @Query('page') page?: string,
    @Query('pageSize') pageSize?: string,
  ) {
    return this.svc.list({ status, orgId: orgId ? +orgId : undefined, page: page ? +page : 1, pageSize: pageSize ? +pageSize : 50 }, user);
  }

  @Post()
  @UseGuards(JwtAuthGuard)
  submit(@Body() body: any, @CurrentUser() user: AuthUser) {
    return this.svc.submit(body, user);
  }

  @Get('gate')
  @UseGuards(JwtAuthGuard)
  gate(@Query('orgId') orgId: string, @Query('orgType') orgType = 'corporation', @CurrentUser() user: AuthUser) {
    return this.svc.getGate(+orgId, orgType, user);
  }

  @Post('gate')
  @UseGuards(JwtAuthGuard, CorpPermissionGuard)
  @RequireCorpPermission('recruit:review', { orgParam: 'orgId', orgSource: 'body' })
  upsertGate(@Body() body: any, @CurrentUser() user: AuthUser) {
    return this.svc.upsertGate(body.orgId, body.orgType || 'corporation', body, user);
  }

  @Post(':id/review')
  @UseGuards(JwtAuthGuard, CorpPermissionGuard)
  @RequireCorpPermission('recruit:review', { orgParam: 'orgId', orgSource: 'body' })
  review(@Param('id') id: string, @CurrentUser() user: AuthUser, @Body('approve') approve: boolean, @Body('note') note?: string) {
    return this.svc.review(+id, { id: user.sub } as any, approve, note, user);
  }

  @Post(':id/join')
  @UseGuards(JwtAuthGuard, CorpPermissionGuard)
  @RequireCorpPermission('recruit:review', { orgParam: 'orgId', orgSource: 'body' })
  join(@Param('id') id: string, @Body('characterId') characterId: number, @CurrentUser() user: AuthUser) {
    return this.svc.join(+id, characterId, user);
  }

  @Post('leave')
  @UseGuards(JwtAuthGuard, CorpPermissionGuard)
  @RequireCorpPermission('recruit:review', { orgParam: 'orgId', orgSource: 'body' })
  leave(@CurrentUser() user: AuthUser, @Body('characterId') characterId: number, @Body('orgId') orgId: number, @Body('reason') reason?: string) {
    return this.svc.leave(characterId, orgId, reason, user);
  }
}
