import { Controller, Get, NotFoundException, Param, Post, Query, UseGuards } from '@nestjs/common';
import { ContractsService } from './contracts.service';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { RolesGuard } from '../common/guards/roles.guard';
import { CurrentUser, AuthUser } from '../common/decorators/current-user.decorator';
import { CorpPermissionGuard } from '../access/corp-permission.guard';
import { RequireCorpPermission } from '../access/corp-permission.decorator';

@Controller('contracts')
@UseGuards(JwtAuthGuard, RolesGuard)
export class ContractsController {
  constructor(private readonly svc: ContractsService) {}

  /** 统计必须声明在 :id 之前，避免被详情路由吞掉 */
  @Get('stats')
  stats(@CurrentUser() user: AuthUser) {
    return this.svc.stats({ sub: user.sub, role: user.role });
  }

  /** 合同流分析：对手资金流向、月度趋势、高频物品与异常告警 */
  @Get('flows')
  flows(@CurrentUser() user: AuthUser) {
    return this.svc.flows({ sub: user.sub, role: user.role });
  }

  /** 手动同步角色合同（仅本人角色 / 平台管理员） */
  @Post('sync/character/:accountId')
  syncCharacter(@Param('accountId') accountId: string, @CurrentUser() user: AuthUser) {
    return this.svc.syncCharacterByAccountId(Number(accountId), { sub: user.sub, role: user.role });
  }

  /** 手动同步军团合同（需组织 esi:sync 权限） */
  @Post('sync/corporation/:orgId')
  @UseGuards(JwtAuthGuard, CorpPermissionGuard)
  @RequireCorpPermission('esi:sync', { orgParam: 'orgId', orgSource: 'params' })
  syncCorporation(@Param('orgId') orgId: string, @CurrentUser() user: AuthUser) {
    return this.svc.syncCorporationByOrgId(Number(orgId), { sub: user.sub, role: user.role });
  }

  /** 列表：status/type/ownerType/ownerId/keyword/dateFrom/dateTo/minValue/maxValue + 分页 */
  @Get()
  list(
    @CurrentUser() user: AuthUser,
    @Query('status') status?: string,
    @Query('type') type?: string,
    @Query('ownerType') ownerType?: string,
    @Query('ownerId') ownerId?: string,
    @Query('keyword') keyword?: string,
    @Query('dateFrom') dateFrom?: string,
    @Query('dateTo') dateTo?: string,
    @Query('minValue') minValue?: string,
    @Query('maxValue') maxValue?: string,
    @Query('page') page?: string,
    @Query('pageSize') pageSize?: string,
  ) {
    return this.svc.list(
      {
        status,
        type,
        ownerType,
        ownerId: ownerId ? Number(ownerId) : undefined,
        keyword,
        dateFrom,
        dateTo,
        minValue: minValue ? Number(minValue) : undefined,
        maxValue: maxValue ? Number(maxValue) : undefined,
        page: page ? Number(page) : undefined,
        pageSize: pageSize ? Number(pageSize) : undefined,
      },
      { sub: user.sub, role: user.role },
    );
  }

  /** 详情：含 items/bids */
  @Get(':id')
  async detail(@Param('id') id: string, @CurrentUser() user: AuthUser) {
    const detail = await this.svc.detail(Number(id), { sub: user.sub, role: user.role });
    if (!detail) throw new NotFoundException('合同不存在');
    return detail;
  }
}
