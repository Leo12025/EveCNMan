import { Body, Controller, Get, Param, Post, Query, UseGuards } from '@nestjs/common';
import { FleetService } from './fleet.service';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { RolesGuard } from '../common/guards/roles.guard';
import { CurrentUser, AuthUser } from '../common/decorators/current-user.decorator';
import { CorpPermissionGuard } from '../access/corp-permission.guard';
import { RequireCorpPermission } from '../access/corp-permission.decorator';

@Controller('fleets')
@UseGuards(JwtAuthGuard, RolesGuard)
export class FleetController {
  constructor(private readonly svc: FleetService) {}

  @Post()
  @UseGuards(JwtAuthGuard, CorpPermissionGuard)
  @RequireCorpPermission('fleet:manage', { orgParam: 'orgId', orgSource: 'body' })
  create(@Body() body: any, @CurrentUser() user: AuthUser) {
    return this.svc.create(body, user);
  }

  @Get()
  list(@CurrentUser() user: AuthUser, @Query('orgId') orgId?: string, @Query('status') status?: string) {
    return this.svc.list({ orgId: orgId ? +orgId : undefined, status }, user);
  }

  @Post('signups')
  signup(@Body() body: any, @CurrentUser() user: AuthUser) {
    return this.svc.signup(body, user);
  }

  @Post('signups/:id/attendance')
  @UseGuards(JwtAuthGuard, CorpPermissionGuard)
  @RequireCorpPermission('fleet:manage', { orgParam: 'orgId', orgSource: 'body' })
  attendance(@Param('id') id: string, @Body('attended') attended: boolean, @CurrentUser() user: AuthUser) {
    return this.svc.setAttendance(+id, attended, user);
  }

  @Get('stats/participation')
  participation(@Query('orgId') orgId: string, @CurrentUser() user: AuthUser) {
    return this.svc.participationStats(+orgId, user);
  }

  @Get(':id')
  detail(@Param('id') id: string, @CurrentUser() user: AuthUser) {
    return this.svc.detail(+id, user);
  }

  @Post(':id')
  @UseGuards(JwtAuthGuard, CorpPermissionGuard)
  @RequireCorpPermission('fleet:manage', { orgParam: 'orgId', orgSource: 'body' })
  update(@Param('id') id: string, @Body() body: any, @CurrentUser() user: AuthUser) {
    return this.svc.update(+id, body, user);
  }

  @Post(':id/ping')
  @UseGuards(JwtAuthGuard, CorpPermissionGuard)
  @RequireCorpPermission('fleet:manage', { orgParam: 'orgId', orgSource: 'body' })
  ping(@Param('id') id: string, @Body('channels') channels: string, @CurrentUser() user: AuthUser) {
    return this.svc.sendPing(+id, channels || 'discord', user);
  }
}
