import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { UniverseService } from '../universe/universe.service';
import { MarketService } from '../market/market.service';
import { KillmailService } from '../killmail/killmail.service';
import { EsiSyncService } from '../esi/esi.sync.service';
import { SyncLog } from '../common/entities/sync-log.entity';
import { SyncSource, SyncStatusService, SyncRunStatus } from '../common/sync-status.service';

export type SyncPart = 'system' | 'killmails' | 'players' | 'public';

export const ALL_SYNC_PARTS: SyncPart[] = ['system', 'killmails', 'players', 'public'];

interface RunDescription {
  status: SyncRunStatus;
  scale: Record<string, number>;
  scaleText: string;
  message?: string;
}

interface ExecuteResult {
  detail: any;
  ok: boolean;
  status: SyncRunStatus;
  scaleText: string;
}

/**
 * 统一同步编排：把原本分散在各页面手动触发的同步收敛为可定时、可一键调用的入口。
 * - system：星图 / 物品字典 / 市场参考价（公开数据，增量同步）
 * - killmails：角色 / 军团近期击杀（按 scope 授权）
 * - players：已绑定角色 + 已管理军团/联盟
 * - public：战争 / 主权 / 势力战争 / 入侵
 *
 * 每次执行（定时或快速同步）都把时间、耗时与规模写入共享的 SyncStatusService，
 * 供系统设置页的 GET /sync/status 查询。
 */
@Injectable()
export class DataSyncService {
  private readonly logger = new Logger(DataSyncService.name);
  private quickSyncing = false;

  constructor(
    private readonly universe: UniverseService,
    private readonly market: MarketService,
    private readonly killmails: KillmailService,
    private readonly esiSync: EsiSyncService,
    @InjectRepository(SyncLog) private readonly logs: Repository<SyncLog>,
    private readonly statusStore: SyncStatusService,
  ) {}

  /** 系统数据：星图 / 物品字典 / 市场参考价，逐项容错，单项失败不影响其他项 */
  async syncSystemData(): Promise<Record<string, any> & { errors: string[] }> {
    const detail: Record<string, any> = {};
    const errors: string[] = [];
    const tasks: Array<[string, () => Promise<any>]> = [
      ['starmap', () => this.universe.syncUniverse()],
      ['itemTypes', () => this.universe.syncItemTypes()],
      ['marketPrices', () => this.market.syncPrices()],
    ];
    for (const [name, fn] of tasks) {
      try {
        detail[name] = await fn();
      } catch (e: any) {
        detail[name] = null;
        errors.push(`${name}: ${e?.message || e}`);
        this.logger.warn(`系统数据同步 ${name} 失败: ${e?.message || e}`);
      }
    }
    return { ...detail, errors };
  }

  /** KB 击杀记录：遍历全部具备授权的角色与军团，增量落库 */
  async syncKillmails() {
    return this.killmails.syncAllEligible();
  }

  /** 玩家数据：已绑定角色 + 已管理军团/联盟 */
  async syncPlayers() {
    return this.esiSync.syncAllBound();
  }

  /** 公开情报：战争 / 主权 / 势力战争 / 入侵 */
  async syncPublicIntel() {
    return this.esiSync.syncPublicExtras();
  }

  /** 定时任务入口：执行单个维度并记录运行时间/规模 */
  async runScheduled(part: SyncPart) {
    return this.executePart(part, 'schedule');
  }

  /**
   * 一键快速同步。默认覆盖全部维度，可通过 parts 指定子集。
   * 串行执行避免打满国服 ESI 错误额度；整体防重入，重复调用直接返回 running 状态。
   */
  async quickSync(parts?: SyncPart[]): Promise<{
    ok: boolean;
    running?: boolean;
    parts: SyncPart[];
    startedAt: string;
    finishedAt?: string;
    durationMs?: number;
    results: Record<string, any>;
  }> {
    const selected = (parts?.length ? parts : ALL_SYNC_PARTS).filter((p) => ALL_SYNC_PARTS.includes(p));
    if (this.quickSyncing) {
      return { ok: false, running: true, parts: selected, startedAt: new Date().toISOString(), results: {} };
    }
    this.quickSyncing = true;
    const startedAt = new Date();
    const results: Record<string, any> = {};
    try {
      for (const part of selected) {
        const r = await this.executePart(part, 'quick');
        results[part] = r.detail;
      }
      return {
        ok: selected.every((p) => this.statusStore.get(p)?.status !== 'failed'),
        parts: selected,
        startedAt: startedAt.toISOString(),
        finishedAt: new Date().toISOString(),
        durationMs: Date.now() - startedAt.getTime(),
        results,
      };
    } finally {
      this.quickSyncing = false;
    }
  }

  /** 查询全部同步任务的调度与最后一次运行记录 */
  status() {
    return {
      running: this.quickSyncing,
      tasks: this.statusStore.snapshot(),
    };
  }

  private runPart(part: SyncPart): Promise<any> {
    switch (part) {
      case 'system': return this.syncSystemData();
      case 'killmails': return this.syncKillmails();
      case 'players': return this.syncPlayers();
      case 'public': return this.syncPublicIntel();
    }
  }

  /** 执行 + 计时 + 记录状态与规模 + 写同步日志 */
  private async executePart(part: SyncPart, source: SyncSource): Promise<ExecuteResult> {
    const t0 = Date.now();
    let detail: any;
    let ok = true;
    try {
      detail = await this.runPart(part);
    } catch (e: any) {
      ok = false;
      detail = { error: e?.message || e };
      this.logger.warn(`同步 ${part} 失败: ${e?.message || e}`);
    }
    const durationMs = Date.now() - t0;
    const desc = describeRun(part, detail, ok);
    this.statusStore.record(part, {
      durationMs,
      status: desc.status,
      source,
      scale: desc.scale,
      scaleText: desc.scaleText,
      ...(desc.message ? { message: desc.message } : {}),
    });
    await this.writeLog(part, source, desc, durationMs);
    return { detail, ok, status: desc.status, scaleText: desc.scaleText };
  }

  private async writeLog(part: SyncPart, source: SyncSource, desc: RunDescription, durationMs: number) {
    const label = source === 'schedule' ? '定时同步' : source === 'quick' ? '快速同步' : '手动同步';
    const message = `${label} ${part}：${desc.status}；${desc.scaleText}` + (desc.message ? `；${desc.message}` : '');
    await this.logs.save(this.logs.create({
      source: `${source}:${part}`,
      entityId: 0,
      status: desc.status === 'failed' ? 'failed' : desc.status === 'partial' ? 'partial' : 'success',
      message: message.slice(0, 1000),
      durationMs,
    }));
  }
}

/** 把同步结果压成结构化规模与一行可读文本 */
function describeRun(part: SyncPart, detail: any, ok: boolean): RunDescription {
  const num = (v: any) => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
  const errors: string[] = Array.isArray(detail?.errors) ? detail.errors.filter(Boolean) : [];

  if (part === 'system') {
    const sm = detail?.starmap ?? {};
    const it = detail?.itemTypes ?? {};
    const mp = detail?.marketPrices ?? {};
    const scale: Record<string, number> = {
      systems: num(sm.systems), stargates: num(sm.stargates), regions: num(sm.regions),
      types: num(it.types), groups: num(it.groups), categories: num(it.categories), prices: num(mp.synced),
    };
    return {
      status: !ok || errors.length >= 3 ? 'failed' : errors.length ? 'partial' : 'success',
      scale,
      scaleText: `星系 ${scale.systems} / 星门 ${scale.stargates} / 区域 ${scale.regions} / 物品 ${scale.types} / 分组 ${scale.groups} / 类别 ${scale.categories} / 价格 ${scale.prices}`,
      ...(errors.length ? { message: errors.join('；') } : {}),
    };
  }

  if (part === 'killmails') {
    const scale: Record<string, number> = {
      characters: num(detail?.characters), corporations: num(detail?.corporations),
      found: num(detail?.found), saved: num(detail?.saved), failed: num(detail?.failed),
    };
    const errs: string[] = Array.isArray(detail?.errors) ? detail.errors.filter(Boolean) : [];
    return {
      status: !ok ? 'failed' : errs.length || scale.failed ? 'partial' : 'success',
      scale,
      scaleText: `角色 ${scale.characters} / 军团 ${scale.corporations} / 发现 ${scale.found} / 新增 ${scale.saved} / 失败 ${scale.failed}`,
      ...(errs.length ? { message: errs.slice(0, 5).join('；') } : {}),
    };
  }

  if (part === 'players') {
    const scale: Record<string, number> = {
      characters: num(detail?.characters), organizations: num(detail?.organizations),
      alliances: num(detail?.alliances), failed: num(detail?.failed),
    };
    return {
      status: !ok ? 'failed' : detail?.skipped ? 'partial' : scale.failed ? 'partial' : 'success',
      scale,
      scaleText: detail?.skipped
        ? '演示环境跳过（无真实 ESI 授权账号）'
        : `角色 ${scale.characters} / 军团 ${scale.organizations} / 联盟 ${scale.alliances} / 失败 ${scale.failed}`,
    };
  }

  const scale: Record<string, number> = {
    war: num(detail?.war), sovereignty: num(detail?.sovereignty),
    fw: num(detail?.fw), incursion: num(detail?.incursion),
  };
  return {
    status: ok ? 'success' : 'failed',
    scale,
    scaleText: `战争 ${scale.war} / 主权 ${scale.sovereignty} / FW ${scale.fw} / 入侵 ${scale.incursion}`,
  };
}
