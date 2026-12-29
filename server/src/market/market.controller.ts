import { Body, Controller, Get, Param, Post, Query, UseGuards } from '@nestjs/common';
import { MarketService } from './market.service';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { RolesGuard } from '../common/guards/roles.guard';
import { Roles } from '../common/decorators/roles.decorator';
import { CurrentUser, AuthUser } from '../common/decorators/current-user.decorator';
import { CorpPermissionGuard } from '../access/corp-permission.guard';
import { RequireCorpPermission } from '../access/corp-permission.decorator';
import {
  CancelOrderDto,
  CreateOrderDto,
  CreateWatchDto,
  ImportOrdersDto,
  ListOrdersDto,
  StructureOrdersDto,
} from './dto/market.dto';

@Controller('market')
@UseGuards(JwtAuthGuard, RolesGuard)
export class MarketController {
  constructor(private readonly svc: MarketService) {}

  @Post('orders')
  @UseGuards(JwtAuthGuard, CorpPermissionGuard)
  @RequireCorpPermission('market:manage', { orgParam: 'orgId', orgSource: 'body' })
  create(@Body() body: CreateOrderDto, @CurrentUser() user: AuthUser) {
    return this.svc.createOrder(body, user);
  }

  @Get('prices')
  prices() {
    return this.svc.pricesList();
  }

  /** 管理员：同步 ESI 全市场参考价（定时任务之外也可手动触发） */
  @Post('sync-prices')
  @Roles('admin')
  syncPrices() {
    return this.svc.syncPrices();
  }

  @Get('orders/stats')
  orderStats(@CurrentUser() user: AuthUser, @Query() query: ListOrdersDto) {
    return this.svc.orderStats(query, user);
  }

  /** 挂单盈亏：开放挂单按参考价估算浮动盈亏 */
  @Get('orders/pnl')
  orderPnl(@CurrentUser() user: AuthUser) {
    return this.svc.orderPnl(user);
  }

  /** 从 ESI 角色/军团订单导入本地台账（仅已授权范围，按 esiOrderId 去重） */
  @Post('orders/import')
  importOrders(@Body() body: ImportOrdersDto, @CurrentUser() user: AuthUser) {
    return this.svc.importOrders(body, user);
  }

  @Get('orders')
  list(@CurrentUser() user: AuthUser, @Query() query: ListOrdersDto) {
    return this.svc.listOrders(query, user);
  }

  @Post('orders/:id/cancel')
  @UseGuards(JwtAuthGuard, CorpPermissionGuard)
  @RequireCorpPermission('market:manage', { orgParam: 'orgId', orgSource: 'body' })
  cancel(@Param('id') id: string, @Body() body: CancelOrderDto, @CurrentUser() user: AuthUser) {
    return this.svc.cancelOrder(+id, user);
  }

  @Post('watches')
  @UseGuards(JwtAuthGuard, CorpPermissionGuard)
  @RequireCorpPermission('market:manage', { orgParam: 'orgId', orgSource: 'body' })
  watch(@Body() body: CreateWatchDto, @CurrentUser() user: AuthUser) {
    return this.svc.watch(body, user);
  }

  @Get('watches')
  listWatches(@CurrentUser() user: AuthUser, @Query('typeId') typeId?: string) {
    return this.svc.listWatches(typeId ? +typeId : undefined, user);
  }

  /** 市场详情：订单簿 + 历史 + 参考价 + 技能/声望税率估算 */
  @Get('detail')
  detail(
    @Query('typeId') typeId: string,
    @Query('regionId') regionId: string,
    @Query('days') days: string,
    @CurrentUser() user: AuthUser,
  ) {
    return this.svc.detail(+typeId, +regionId, days ? +days : 30, user);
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

  /** 区域在售物品类型（复用 ESI /markets/{region}/types/） */
  @Get('region-types/:regionId')
  regionTypes(@Param('regionId') regionId: string, @CurrentUser() user: AuthUser) {
    return this.svc.regionTypes(+regionId, user);
  }

  /** 建筑市场挂单：token 取当前用户绑定的角色 */
  @Get('structure-orders/:structureId')
  structureOrders(
    @Param('structureId') structureId: string,
    @Query() query: StructureOrdersDto,
    @CurrentUser() user: AuthUser,
  ) {
    return this.svc.structureOrders(+structureId, user, query.accountId);
  }
}
