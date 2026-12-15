import { Body, Controller, Get, Post, Query, UseGuards } from '@nestjs/common';
import { TaxesService } from './taxes.service';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { RolesGuard } from '../common/guards/roles.guard';
import { Roles } from '../common/decorators/roles.decorator';
import { CurrentUser, AuthUser } from '../common/decorators/current-user.decorator';
import { CorpPermissionGuard } from '../access/corp-permission.guard';
import { RequireCorpPermission } from '../access/corp-permission.decorator';

@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('taxes')
export class TaxesController {
  constructor(private readonly taxes: TaxesService) {}

  @Get()
  list(
    @CurrentUser() user: AuthUser,
    @Query('orgId') orgId?: string,
    @Query('year') year?: string,
    @Query('month') month?: string,
    @Query('search') search?: string,
    @Query('page') page?: string,
    @Query('pageSize') pageSize?: string,
  ) {
    return this.taxes.list({
      orgId: orgId ? Number(orgId) : undefined,
      year: year ? Number(year) : undefined,
      month: month ? Number(month) : undefined,
      search,
      page: page ? Number(page) : undefined,
      pageSize: pageSize ? Number(pageSize) : undefined,
    }, user);
  }

  @Get('monthly-summary')
  monthlySummary(@CurrentUser() user: AuthUser, @Query('orgId') orgId?: string) {
    return this.taxes.monthlySummary(user, orgId ? Number(orgId) : undefined);
  }

  @Get('ranking')
  ranking(@CurrentUser() user: AuthUser, @Query('limit') limit?: string) {
    return this.taxes.memberRanking(limit ? Number(limit) : 20, undefined, user);
  }

  @Get('trend')
  trend(@CurrentUser() user: AuthUser, @Query('months') months?: string) {
    return this.taxes.trend(months ? Number(months) : 6, user);
  }

  @Post('import')
  @UseGuards(JwtAuthGuard, CorpPermissionGuard)
  @RequireCorpPermission('tax:import', { orgParam: 'orgId', orgSource: 'body' })
  importRecord(@Body() dto: any) {
    return this.taxes.importRecord(dto);
  }
}
