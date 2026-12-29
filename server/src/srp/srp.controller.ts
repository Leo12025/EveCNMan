import { Body, Controller, Delete, Get, Param, Post, Query, UseGuards } from '@nestjs/common';
import { SrpService } from './srp.service';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { RolesGuard } from '../common/guards/roles.guard';
import { CurrentUser, AuthUser } from '../common/decorators/current-user.decorator';
import { CorpPermissionGuard } from '../access/corp-permission.guard';
import { RequireCorpPermission } from '../access/corp-permission.decorator';

@Controller('srp')
@UseGuards(JwtAuthGuard, RolesGuard)
export class SrpController {
  constructor(private readonly svc: SrpService) {}

  @Get('rules')
  rules(@Query('orgId') orgId: string, @CurrentUser() user: AuthUser) {
    return this.svc.listRules(+orgId, user);
  }

  @Post('rules')
  @UseGuards(JwtAuthGuard, CorpPermissionGuard)
  @RequireCorpPermission('srp:approve', { orgParam: 'orgId', orgSource: 'body' })
  upsertRule(@Body() body: any, @CurrentUser() user: AuthUser) {
    return this.svc.upsertRule(body, user);
  }

  @Delete('rules/:id')
  @UseGuards(JwtAuthGuard, CorpPermissionGuard)
  @RequireCorpPermission('srp:approve', { orgParam: 'orgId', orgSource: 'query' })
  removeRule(@Param('id') id: string, @Query('orgId') orgId: string, @CurrentUser() user: AuthUser) {
    return this.svc.removeRule(+id, user);
  }

  @Post('import')
  @UseGuards(JwtAuthGuard, CorpPermissionGuard)
  @RequireCorpPermission('srp:approve', { orgParam: 'orgId', orgSource: 'body' })
  import(@Body() body: any, @CurrentUser() user: AuthUser) {
    return this.svc.importKillmail(body, user);
  }

  /** 估值预览：从 killmail 自动计算损失与建议报销金额（不创建申请） */
  @Get('estimate')
  estimate(
    @Query('killmailId') killmailId: string,
    @Query('hash') hash: string,
    @Query('orgId') orgId: string,
  ) {
    return this.svc.estimate(+killmailId, hash || '', orgId ? +orgId : undefined);
  }

  @Get('claims')
  list(@CurrentUser() user: AuthUser, @Query('orgId') orgId?: string, @Query('status') status?: string, @Query('page') page = '1', @Query('pageSize') pageSize = '50') {
    return this.svc.listClaims({ orgId: orgId ? +orgId : undefined, status, page: +page, pageSize: +pageSize }, user);
  }

  @Post('claims/:id/review')
  @UseGuards(JwtAuthGuard, CorpPermissionGuard)
  @RequireCorpPermission('srp:approve', { orgParam: 'orgId', orgSource: 'body' })
  review(@Param('id') id: string, @CurrentUser() user: AuthUser, @Body('approve') approve: boolean, @Body('reason') reason?: string) {
    return this.svc.review(+id, { id: user.sub } as any, approve, reason, user);
  }

  @Post('claims/:id/paid')
  @UseGuards(JwtAuthGuard, CorpPermissionGuard)
  @RequireCorpPermission('srp:approve', { orgParam: 'orgId', orgSource: 'body' })
  paid(@Param('id') id: string, @CurrentUser() user: AuthUser, @Body('ref') ref?: string) {
    return this.svc.markPaid(+id, ref, user);
  }

  @Get('monthly')
  monthly(@Query('orgId') orgId: string, @CurrentUser() user: AuthUser) {
    return this.svc.monthlyStats(+orgId, user);
  }
}
