import { Controller, Get, Header, Query, UseGuards } from '@nestjs/common';
import { DashboardService } from './dashboard.service';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { RolesGuard } from '../common/guards/roles.guard';
import { CurrentUser, AuthUser } from '../common/decorators/current-user.decorator';

@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('dashboard')
export class DashboardController {
  constructor(private readonly dashboard: DashboardService) {}

  @Get('overview')
  overview(@CurrentUser() user: AuthUser) {
    return this.dashboard.overview({ sub: user.sub, role: user.role });
  }

  @Get('charts')
  charts(@CurrentUser() user: AuthUser) {
    return this.dashboard.charts({ sub: user.sub, role: user.role });
  }

  @Get('rankings')
  rankings(@CurrentUser() user: AuthUser) {
    return this.dashboard.rankings({ sub: user.sub, role: user.role });
  }

  /** CSV 导出：members / assets / taxes / rankings（按可见范围） */
  @Get('export')
  @Header('Content-Type', 'text/csv; charset=utf-8')
  @Header('Content-Disposition', 'attachment; filename="export.csv"')
  export(@CurrentUser() user: AuthUser, @Query('type') type: string, @Query('orgId') orgId?: string) {
    return this.dashboard.exportCsv(type as any, { orgId: orgId ? +orgId : undefined }, { sub: user.sub, role: user.role });
  }
}
