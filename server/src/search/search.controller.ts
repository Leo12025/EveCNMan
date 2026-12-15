import { Controller, Get, Query, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { RolesGuard } from '../common/guards/roles.guard';
import { CurrentUser, AuthUser } from '../common/decorators/current-user.decorator';
import { SearchService } from './search.service';

@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('search')
export class SearchController {
  constructor(private readonly search: SearchService) {}

  /** 应用数据全局搜索（成员/组织/建筑/情报/税务/钱包/击杀/技能），按当前用户权限收敛 */
  @Get('app')
  app(@Query('q') q: string, @Query('limit') limit = '5', @CurrentUser() user: AuthUser) {
    return this.search.searchApp(q || '', user, Number(limit));
  }
}
