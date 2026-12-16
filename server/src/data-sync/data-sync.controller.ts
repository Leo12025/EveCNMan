import { Body, Controller, Get, Post, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { RolesGuard } from '../common/guards/roles.guard';
import { Roles } from '../common/decorators/roles.decorator';
import { DataSyncService, SyncPart } from './data-sync.service';

@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('sync')
export class DataSyncController {
  constructor(private readonly sync: DataSyncService) {}

  /** 管理员：一键快速同步（默认全部维度，可指定 parts 子集） */
  @Post('quick')
  @Roles('admin')
  quick(@Body() body?: { parts?: SyncPart[] }) {
    return this.sync.quickSync(body?.parts);
  }

  /** 同步状态：各维度上次执行时间与防重入状态 */
  @Get('status')
  status() {
    return this.sync.status();
  }
}
