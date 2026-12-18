import { Controller, Get, Post, Query, UseGuards } from '@nestjs/common';
import { NewsService } from './news.service';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { RolesGuard } from '../common/guards/roles.guard';
import { Roles } from '../common/decorators/roles.decorator';

@Controller('news')
export class NewsController {
  constructor(private readonly news: NewsService) {}

  /** 已同步的国服官网公告列表 */
  @Get()
  @UseGuards(JwtAuthGuard)
  list(@Query('page') page = '1', @Query('pageSize') pageSize = '20') {
    return this.news.list(Number(page) || 1, Number(pageSize) || 20);
  }

  /** 管理员：手动触发同步 */
  @Post('sync')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('admin')
  sync() {
    return this.news.sync();
  }
}
