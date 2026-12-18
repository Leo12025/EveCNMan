import { Controller, Get, Param, Post, Res, StreamableFile, UseGuards } from '@nestjs/common';
import { createReadStream } from 'fs';
import { Response } from 'express';
import { SystemService } from './system.service';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { RolesGuard } from '../common/guards/roles.guard';
import { Roles } from '../common/decorators/roles.decorator';

@Controller('system')
export class SystemController {
  constructor(private readonly system: SystemService) {}

  /** 超级管理员：触发数据库备份 */
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('super_admin')
  @Post('backup')
  backup() {
    return this.system.backup();
  }

  /** 超级管理员：列出历史备份 */
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('super_admin')
  @Get('backups')
  list() {
    return this.system.listBackups();
  }

  /** 超级管理员：下载指定备份（文件名严格校验） */
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('super_admin')
  @Get('backups/:name/download')
  async download(@Param('name') name: string, @Res({ passthrough: true }) res: Response) {
    const file = await this.system.getBackupFile(name);
    res.setHeader('Content-Type', 'application/gzip');
    res.setHeader('Content-Disposition', `attachment; filename="${file.name}"`);
    res.setHeader('Content-Length', String(file.size));
    return new StreamableFile(createReadStream(file.path));
  }

  /** 超级管理员：从指定备份恢复数据库（恢复后需重启后端） */
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('super_admin')
  @Post('backups/:name/restore')
  restore(@Param('name') name: string) {
    return this.system.restoreBackup(name);
  }

  /** 超级管理员：将历史明文 token 加密（库升级迁移） */
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('super_admin')
  @Post('encrypt-legacy-tokens')
  encryptLegacy() {
    return this.system.encryptLegacyTokens();
  }

  /** 超级管理员：手动清理过期日志/告警（定时任务每天 04:30 自动执行） */
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('super_admin')
  @Post('cleanup')
  cleanup() {
    return this.system.cleanup();
  }
}
