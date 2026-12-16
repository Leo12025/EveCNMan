import { Body, Controller, Get, Param, Post, Query, UseGuards } from '@nestjs/common';
import { MarketService } from './market.service';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { RolesGuard } from '../common/guards/roles.guard';
import { CurrentUser, AuthUser } from '../common/decorators/current-user.decorator';
import { CorpPermissionGuard } from '../access/corp-permission.guard';
import { RequireCorpPermission } from '../access/corp-permission.decorator';

@Controller('market')
@UseGuards(JwtAuthGuard, RolesGuard)
export class MarketController {
  constructor(private readonly svc: MarketService) {}

  @Post('orders')
  @UseGuards(JwtAuthGuard, CorpPermissionGuard)
  @RequireCorpPermission('market:manage', { orgParam: 'orgId', orgSource: 'body' })
  create(@Body() body: any, @CurrentUser() user: AuthUser) {
    return this.svc.createOrder(body, user);
  }

  @Get('prices')
  prices() {
    return this.svc.pricesList();
  }

  /** 管理员：同步 ESI 全市场参考价 */
  @Post('sync-prices')
  syncPrices() {
    return this.svc.syncPrices();
  }

  @Get('orders')
  list(
    @CurrentUser() user: AuthUser,
    @Query('orgId') orgId?: string,
    @Query('side') side?: string,
    @Query('state') state?: string,
  ) {
    return this.svc.listOrders({ orgId: orgId ? +orgId : undefined, side, state }, user);
  }

  @Post('orders/:id/cancel')
  @UseGuards(JwtAuthGuard, CorpPermissionGuard)
  @RequireCorpPermission('market:manage', { orgParam: 'orgId', orgSource: 'body' })
  cancel(@Param('id') id: string, @Body() body: any, @CurrentUser() user: AuthUser) {
    return this.svc.cancelOrder(+id, user);
  }

  @Post('watches')
  @UseGuards(JwtAuthGuard, CorpPermissionGuard)
  @RequireCorpPermission('market:manage', { orgParam: 'orgId', orgSource: 'body' })
  watch(@Body() body: any, @CurrentUser() user: AuthUser) {
    return this.svc.watch(body, user);
  }

  @Get('watches')
  listWatches(@CurrentUser() user: AuthUser, @Query('typeId') typeId?: string) {
    return this.svc.listWatches(typeId ? +typeId : undefined, user);
  }

  @Get('compare')
  compare(@Query('typeId') typeId: string, @Query('regions') regions: string, @CurrentUser() user: AuthUser) {
    const ids = (regions || '').split(',').map((r) => +r).filter(Boolean);
    return this.svc.compare(+typeId, ids, user);
  }

  @Get('history')
  history(
    @Query('regionId') regionId: string,
    @Query('typeId') typeId: string,
    @Query('typeName') typeName: string,
    @Query('days') days: string,
    @CurrentUser() user: AuthUser,
  ) {
    return this.svc.historyTrend(+regionId, +typeId, typeName || '', days ? +days : 30, user);
  }
}
