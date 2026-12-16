import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Cron, CronExpression } from '@nestjs/schedule';
import { Repository } from 'typeorm';
import { EveAccount } from '../common/entities/eve-account.entity';
import { EsiSyncService } from './esi.sync.service';
import { SyncStatusService } from '../common/sync-status.service';

/**
 * ESI 维护定时任务：
 * - 每 10 分钟刷新临近过期的 access token（运行记录写入同步状态，供系统设置查询）
 * 数据同步类任务已统一收敛到 DataSyncScheduler。
 */
@Injectable()
export class EsiSchedulerService {
  private readonly logger = new Logger(EsiSchedulerService.name);

  constructor(
    @InjectRepository(EveAccount) private readonly accounts: Repository<EveAccount>,
    private readonly sync: EsiSyncService,
    private readonly statusStore: SyncStatusService,
  ) {}

  @Cron(CronExpression.EVERY_10_MINUTES)
  async refreshTokens() {
    const t0 = Date.now();
    const now = Date.now();
    const soon = new Date(now + 10 * 60 * 1000);
    const accounts = await this.accounts
      .createQueryBuilder('a')
      .where('a.refreshToken IS NOT NULL')
      .andWhere('(a.tokenExpiresAt IS NULL OR a.tokenExpiresAt < :soon)', { soon })
      .getMany();
    let refreshed = 0;
    let failed = 0;
    for (const a of accounts) {
      try {
        await this.sync.refreshAccountToken(a);
        refreshed++;
        this.logger.log(`刷新 token 成功: ${a.characterName}`);
      } catch (e: any) {
        failed++;
        this.logger.warn(`刷新 token 失败 ${a.characterName}: ${e.message}`);
      }
    }
    this.statusStore.record('tokens', {
      durationMs: Date.now() - t0,
      status: failed ? 'partial' : 'success',
      source: 'schedule',
      scale: { refreshed, failed, candidates: accounts.length },
      scaleText: `候选 ${accounts.length} / 成功 ${refreshed} / 失败 ${failed}`,
    });
  }
}
