import { Body, Controller, Get, Param, Post, Query, UseGuards } from '@nestjs/common';
import { StructureAlertService } from './structure-alert.service';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { RolesGuard } from '../common/guards/roles.guard';
import { CurrentUser, AuthUser } from '../common/decorators/current-user.decorator';
import { CorpPermissionGuard } from '../access/corp-permission.guard';
import { RequireCorpPermission } from '../access/corp-permission.decorator';

@Controller('structure-alerts')
@UseGuards(JwtAuthGuard, RolesGuard)
export class StructureAlertController {
  constructor(private readonly svc: StructureAlertService) {}

  @Post('generate')
  @UseGuards(JwtAuthGuard, CorpPermissionGuard)
  @RequireCorpPermission('structure:alert', { orgParam: 'corporationId', orgSource: 'body' })
  generate(@CurrentUser() user: AuthUser, @Body('corporationId') corporationId: number, @Query('allianceId') allianceId?: string) {
    return this.svc.generateAlerts({
      corporationId: Number(corporationId),
      allianceId: allianceId ? +allianceId : undefined,
    }, user);
  }

  @Get()
  list(@CurrentUser() user: AuthUser, @Query('corporationId') corporationId?: string, @Query('limit') limit = '50') {
    return this.svc.list(corporationId ? +corporationId : undefined, +limit, user);
  }

  @Post(':id/resolve')
  @UseGuards(JwtAuthGuard, CorpPermissionGuard)
  @RequireCorpPermission('structure:alert', { orgParam: 'orgId', orgSource: 'body' })
  resolve(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body('orgId') orgId?: number) {
    return this.svc.resolve(+id, user);
  }
}
