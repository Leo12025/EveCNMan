import { Injectable } from '@nestjs/common';

export type SyncTaskKey = 'system' | 'killmails' | 'players' | 'public' | 'tokens' | 'backup' | 'cleanup' | 'news';
export type SyncSource = 'schedule' | 'quick' | 'manual';
export type SyncRunStatus = 'success' | 'partial' | 'failed';

export interface SyncSchedule {
  key: SyncTaskKey;
  label: string;
  cron: string;
  cronText: string;
  category: 'data' | 'maintenance';
}

/** 全部同步任务的调度配置（与实际的 @Cron 声明保持一致） */
export const SYNC_SCHEDULES: SyncSchedule[] = [
  { key: 'system', label: '系统字典（星图/物品/市场价）', cron: '0 5 * * 0', cronText: '每周日 05:00', category: 'data' },
  { key: 'killmails', label: 'KB 击杀记录', cron: '0 20 * * * *', cronText: '每小时第 20 分钟', category: 'data' },
  { key: 'players', label: '角色/组织数据', cron: '0 0 * * * *', cronText: '每小时整点', category: 'data' },
  { key: 'public', label: '公开情报（战争/主权/FW/入侵）', cron: '0 0 4 * * *', cronText: '每天 04:00', category: 'data' },
  { key: 'tokens', label: 'Token 刷新', cron: '0 */10 * * * *', cronText: '每 10 分钟', category: 'maintenance' },
  { key: 'backup', label: '数据库备份', cron: '24h interval', cronText: '每 24 小时', category: 'maintenance' },
  { key: 'cleanup', label: '过期数据清理', cron: '30 4 * * *', cronText: '每天 04:30', category: 'maintenance' },
  { key: 'news', label: '国服官网公告', cron: '10 4 * * *', cronText: '每天 04:10', category: 'data' },
];

export interface SyncRunRecord {
  key: SyncTaskKey;
  at: string;
  durationMs: number;
  status: SyncRunStatus;
  source: SyncSource;
  scale: Record<string, number>;
  scaleText: string;
  message?: string;
}

/**
 * 同步状态存储：定时任务、快速同步、手动触发都写入这里，
 * 系统设置页通过 GET /sync/status 一次查询全部任务的调度与最后一次运行规模。
 * 进程内存储，重启后为空（历史记录仍可在同步日志中查询）。
 */
@Injectable()
export class SyncStatusService {
  private readonly records = new Map<SyncTaskKey, SyncRunRecord>();

  record(key: SyncTaskKey, input: Omit<SyncRunRecord, 'key' | 'at'> & { at?: string }): SyncRunRecord {
    const rec: SyncRunRecord = {
      key,
      at: input.at ?? new Date().toISOString(),
      durationMs: input.durationMs ?? 0,
      status: input.status,
      source: input.source,
      scale: input.scale ?? {},
      scaleText: input.scaleText ?? '',
      ...(input.message ? { message: input.message.slice(0, 1000) } : {}),
    };
    this.records.set(key, rec);
    return rec;
  }

  get(key: SyncTaskKey): SyncRunRecord | undefined {
    return this.records.get(key);
  }

  snapshot(): Array<SyncSchedule & { lastRun: SyncRunRecord | null }> {
    return SYNC_SCHEDULES.map((s) => ({ ...s, lastRun: this.records.get(s.key) ?? null }));
  }
}
