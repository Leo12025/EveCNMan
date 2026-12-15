import { Body, Controller, Delete, Get, Param, Post, Query, UseGuards } from '@nestjs/common';
import { DiplomacyService } from './diplomacy.service';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { RolesGuard } from '../common/guards/roles.guard';
import { CurrentUser, AuthUser } from '../common/decorators/current-user.decorator';
import { CorpPermissionGuard } from '../access/corp-permission.guard';
import { RequireCorpPermission } from '../access/corp-permission.decorator';

@Controller('diplomacy')
@UseGuards(JwtAuthGuard, RolesGuard)
export class DiplomacyController {
  constructor(private readonly svc: DiplomacyService) {}

  @Get()
  list(@Query('orgId') orgId: string, @CurrentUser() user: AuthUser) {
    return this.svc.list(+orgId, user);
  }

  @Get('relation/:relation')
  relation(@Query('orgId') orgId: string, @Param('relation') relation: any, @CurrentUser() user: AuthUser) {
    return this.svc.relationList(+orgId, relation, user);
  }

  @Post()
  @UseGuards(JwtAuthGuard, CorpPermissionGuard)
  @RequireCorpPermission('diplomacy:manage', { orgParam: 'orgId', orgSource: 'body' })
  upsert(@Body() body: any, @CurrentUser() user: AuthUser) {
    return this.svc.upsert(body, user);
  }

  @Delete(':id')
  @UseGuards(JwtAuthGuard, CorpPermissionGuard)
  @RequireCorpPermission('diplomacy:manage', { orgParam: 'orgId', orgSource: 'query' })
  remove(@Param('id') id: string, @Query('orgId') orgId: string, @CurrentUser() user: AuthUser) {
    return this.svc.remove(+id, user);
  }

  @Post('transfers')
  @UseGuards(JwtAuthGuard, CorpPermissionGuard)
  @RequireCorpPermission('diplomacy:manage', { orgParam: 'fromOrgId', orgSource: 'body' })
  createTransfer(@Body() body: any, @CurrentUser() user: AuthUser) {
    return this.svc.createTransfer(body, user);
  }

  @Get('transfers')
  listTransfers(@CurrentUser() user: AuthUser, @Query('status') status?: string) {
    return this.svc.listTransfers(status, user);
  }

  @Post('transfers/:id/review')
  @UseGuards(JwtAuthGuard, CorpPermissionGuard)
  @RequireCorpPermission('diplomacy:manage', { orgParam: 'orgId', orgSource: 'body' })
  reviewTransfer(@Param('id') id: string, @Body('approve') approve: boolean, @CurrentUser() user: AuthUser, @Body('note') note?: string) {
    return this.svc.reviewTransfer(+id, approve, note, user);
  }

  @Post('transfers/:id/complete')
  @UseGuards(JwtAuthGuard, CorpPermissionGuard)
  @RequireCorpPermission('diplomacy:manage', { orgParam: 'orgId', orgSource: 'body' })
  completeTransfer(@Param('id') id: string, @CurrentUser() user: AuthUser) {
    return this.svc.completeTransfer(+id, user);
  }
}
