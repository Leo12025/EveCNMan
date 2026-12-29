import { Body, Controller, Get, Param, Post, Query, UseGuards } from '@nestjs/common';
import { IndustryService } from './industry.service';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { RolesGuard } from '../common/guards/roles.guard';
import { CurrentUser, AuthUser } from '../common/decorators/current-user.decorator';
import { CorpPermissionGuard } from '../access/corp-permission.guard';
import { RequireCorpPermission } from '../access/corp-permission.decorator';

@Controller('industry')
@UseGuards(JwtAuthGuard, RolesGuard)
export class IndustryController {
  constructor(private readonly svc: IndustryService) {}

  @Post('jobs')
  @UseGuards(JwtAuthGuard, CorpPermissionGuard)
  @RequireCorpPermission('industry:manage', { orgParam: 'orgId', orgSource: 'body' })
  create(@Body() body: any, @CurrentUser() user: AuthUser) {
    return this.svc.createJob(body, user);
  }

  @Get('jobs')
  list(@CurrentUser() user: AuthUser, @Query('orgId') orgId?: string, @Query('status') status?: string) {
    return this.svc.listJobs({ orgId: orgId ? +orgId : undefined, status }, user);
  }

  @Post('jobs/:id')
  @UseGuards(JwtAuthGuard, CorpPermissionGuard)
  @RequireCorpPermission('industry:manage', { orgParam: 'orgId', orgSource: 'body' })
  update(@Param('id') id: string, @Body() body: any, @CurrentUser() user: AuthUser) {
    return this.svc.updateJob(+id, body, user);
  }

  @Get('costs')
  costs(@Query('orgId') orgId: string, @CurrentUser() user: AuthUser) {
    return this.svc.costSummary(+orgId, user);
  }

  /** 制造成本核算：材料参考价成本与产值/利润估算 */
  @Get('cost-calc')
  costCalc(@Query('orgId') orgId: string, @CurrentUser() user: AuthUser) {
    return this.svc.costCalc(+orgId, user);
  }

  @Post('ledgers')
  @UseGuards(JwtAuthGuard, CorpPermissionGuard)
  @RequireCorpPermission('industry:manage', { orgParam: 'orgId', orgSource: 'body' })
  upsertLedger(@Body() body: any, @CurrentUser() user: AuthUser) {
    return this.svc.upsertLedger(body, user);
  }

  @Get('ledgers')
  listLedgers(
    @CurrentUser() user: AuthUser,
    @Query('orgId') orgId?: string,
    @Query('period') period?: string,
    @Query('characterId') characterId?: string,
  ) {
    return this.svc.listLedgers({ orgId: orgId ? +orgId : undefined, period, characterId: characterId ? +characterId : undefined }, user);
  }

  @Get('mining-report')
  miningReport(@Query('orgId') orgId: string, @Query('period') period: string, @CurrentUser() user: AuthUser) {
    return this.svc.miningReport(+orgId, period, user);
  }
}
