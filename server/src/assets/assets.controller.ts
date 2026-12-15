import { Body, Controller, Delete, Get, Param, Post, Query, UseGuards } from '@nestjs/common';
import { AssetsService } from './assets.service';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { AuthUser, CurrentUser } from '../common/decorators/current-user.decorator';
import { CorpPermissionGuard } from '../access/corp-permission.guard';
import { RequireCorpPermission } from '../access/corp-permission.decorator';

@Controller('assets')
@UseGuards(JwtAuthGuard)
export class AssetsController {
  constructor(private readonly svc: AssetsService) {}

  /** 资产列表 */
  @Get()
  list(
    @CurrentUser() user: AuthUser,
    @Query('ownerType') ownerType?: string,
    @Query('ownerId') ownerId?: string,
    @Query('typeId') typeId?: string,
    @Query('search') search?: string,
    @Query('page') page = '1',
    @Query('pageSize') pageSize = '20',
  ) {
    return this.svc.list({ ownerType, ownerId: ownerId ? +ownerId : undefined, typeId: typeId ? +typeId : undefined, search, page: +page, pageSize: +pageSize }, user);
  }

  /** 个人资产：仅当前身份可见角色，含汇总 */
  @Get('my')
  my(
    @CurrentUser() user: AuthUser,
    @Query('characterId') characterId?: string,
    @Query('typeId') typeId?: string,
    @Query('search') search?: string,
    @Query('page') page = '1',
    @Query('pageSize') pageSize = '20',
  ) {
    return this.svc.myAssets(user.sub, {
      characterId: characterId ? +characterId : undefined,
      typeId: typeId ? +typeId : undefined,
      search, page: +page, pageSize: +pageSize,
    });
  }

  /** 物品持有者明细：个人资产收口到可见角色 */
  @Get('holders')
  holders(
    @CurrentUser() user: AuthUser,
    @Query('typeId') typeId: string,
    @Query('ownerType') ownerType?: string,
    @Query('page') page = '1',
    @Query('pageSize') pageSize = '20',
  ) {
    return this.svc.holders(user.sub, { typeId: +typeId, ownerType, page: +page, pageSize: +pageSize });
  }

  /** 资产汇总 */
  @Get('summary')
  summary(@CurrentUser() user: AuthUser, @Query('ownerType') ownerType?: string, @Query('ownerId') ownerId?: string) {
    return this.svc.summary({ ownerType, ownerId: ownerId ? +ownerId : undefined }, user);
  }

  /** 蓝图库 */
  @Get('blueprints')
  blueprints(
    @CurrentUser() user: AuthUser,
    @Query('ownerType') ownerType?: string,
    @Query('ownerId') ownerId?: string,
    @Query('search') search?: string,
    @Query('page') page = '1',
    @Query('pageSize') pageSize = '20',
  ) {
    return this.svc.blueprints({ ownerType, ownerId: ownerId ? +ownerId : undefined, search, page: +page, pageSize: +pageSize }, user);
  }

  // ---------- 变动流水 ----------
  @Post('logs')
  @UseGuards(JwtAuthGuard, CorpPermissionGuard)
  @RequireCorpPermission('asset:view', { orgParam: 'orgId', orgSource: 'body' })
  logTake(@Body() body: any, @CurrentUser() user: AuthUser) {
    return this.svc.logTake(body, user);
  }

  @Get('logs')
  listLogs(
    @CurrentUser() user: AuthUser,
    @Query('orgId') orgId?: string,
    @Query('action') action?: string,
    @Query('page') page = '1',
    @Query('pageSize') pageSize = '50',
  ) {
    return this.svc.listLogs({ orgId: orgId ? +orgId : undefined, action, page: +page, pageSize: +pageSize }, user);
  }

  // ---------- 材料缺口 ----------
  @Post('needs')
  @UseGuards(JwtAuthGuard, CorpPermissionGuard)
  @RequireCorpPermission('asset:view', { orgParam: 'orgId', orgSource: 'body' })
  upsertNeed(@Body() body: any, @CurrentUser() user: AuthUser) {
    return this.svc.upsertNeed(body, user);
  }

  @Delete('needs/:id')
  @UseGuards(JwtAuthGuard, CorpPermissionGuard)
  @RequireCorpPermission('asset:view', { orgParam: 'orgId', orgSource: 'query' })
  removeNeed(@Param('id') id: string, @Query('orgId') orgId: string, @CurrentUser() user: AuthUser) {
    return this.svc.removeNeed(+id, user);
  }

  @Get('needs')
  listNeeds(@Query('orgId') orgId: string, @CurrentUser() user: AuthUser) {
    return this.svc.listNeeds(+orgId, user);
  }

  @Get('gaps')
  gaps(@Query('orgId') orgId: string, @CurrentUser() user: AuthUser) {
    return this.svc.gapReport(+orgId, user);
  }
}
