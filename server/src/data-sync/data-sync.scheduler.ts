import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { DataSyncService } from './data-sync.service';

/**
 * 全部数据同步定时任务（统一在此声明，调度配置见 SyncStatusService.SYNC_SCHEDULES）：
 * - 系统字典（星图 / 物品 / 市场价）：每周日凌晨 5 点，增量更新
 * - KB 击杀记录：每小时第 20 分钟（与整点同步错开），增量落库
 * - 角色/组织：每小时整点；token 刷新仍在 EsiSchedulerService（每 10 分钟）
 * - 公开情报：每天 04:00
 * 每次执行都会记录运行时间与规模，供系统设置页查询。
 */
@Injectable()
export class DataSyncScheduler {
  private readonly logger = new Logger(DataSyncScheduler.name);

  constructor(private readonly sync: DataSyncService) {}

  @Cron('0 5 * * 0', { name: 'system-data-weekly' })
  async syncSystemData() {
    const r = await this.sync.runScheduled('system');
    this.logger.log(`系统数据定时同步：${r.status}；${r.scaleText}`);
  }

  @Cron('0 20 * * * *', { name: 'killmails-hourly' })
  async syncKillmails() {
    const r = await this.sync.runScheduled('killmails');
    this.logger.log(`KB 定时同步：${r.status}；${r.scaleText}`);
  }

  @Cron('0 0 * * * *', { name: 'players-hourly' })
  async syncPlayers() {
    const r = await this.sync.runScheduled('players');
    this.logger.log(`角色/组织定时同步：${r.status}；${r.scaleText}`);
  }

  @Cron('0 0 4 * * *', { name: 'public-intel-daily' })
  async syncPublicIntel() {
    const r = await this.sync.runScheduled('public');
    this.logger.log(`公开情报定时同步：${r.status}；${r.scaleText}`);
  }
}
