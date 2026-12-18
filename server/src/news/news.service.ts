import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Cron } from '@nestjs/schedule';
import { Repository } from 'typeorm';
import { EsiRecord } from '../common/entities/esi-record.entity';
import { NotifyService } from '../notify/notify.service';
import { SyncStatusService } from '../common/sync-status.service';

const NEWS_DOMAIN = 'netease-news';
const NEWS_LIST_URL = 'https://evepc.163.com/news/';

export interface NewsEntry {
  externalId: string;
  url: string;
  title: string;
  time: string;
  summary: string;
  kind: string;
  occurredAt: Date | null;
}

/**
 * 国服官网公告同步。
 * 官网（evepc.163.com/news）没有公开 API，仅有静态 HTML 列表页，
 * 因此只抓第一页最新公告，按 URL 中的文章 ID 做增量识别。
 */
@Injectable()
export class NewsService implements OnModuleInit {
  private readonly logger = new Logger(NewsService.name);
  private syncing = false;

  constructor(
    @InjectRepository(EsiRecord) private readonly records: Repository<EsiRecord>,
    private readonly notify: NotifyService,
    private readonly statusStore: SyncStatusService,
  ) {}

  /**
   * 启动时若公告库为空立即补一次同步。
   * 否则新部署/清空数据后要等到每天 04:10 的定时任务才有内容，页面会一直显示为空。
   */
  async onModuleInit() {
    try {
      if (await this.records.count({ where: { domain: NEWS_DOMAIN } })) return;
      this.logger.log('公告库为空，启动时执行一次官网公告同步');
      await this.sync();
    } catch (e: any) {
      this.logger.warn(`启动时公告同步失败（将在定时任务重试）: ${e?.message || e}`);
    }
  }

  @Cron('10 4 * * *', { name: 'news-daily' })
  async scheduledSync() {
    try {
      const r = await this.sync();
      this.statusStore.record('news', {
        durationMs: r.durationMs,
        status: 'success',
        source: 'schedule',
        scale: { listed: r.listed, added: r.added },
        scaleText: `列表 ${r.listed} / 新增 ${r.added}`,
      });
    } catch (e: any) {
      this.logger.warn(`官网公告定时同步失败: ${e?.message || e}`);
      this.statusStore.record('news', {
        durationMs: 0,
        status: 'failed',
        source: 'schedule',
        scale: {},
        scaleText: '同步失败',
        message: String(e?.message || e),
      });
    }
  }

  /** 抓取官网第一页并增量落库；首次同步不推送 */
  async sync() {
    if (this.syncing) return { ok: true, listed: 0, added: 0, skipped: true, durationMs: 0 };
    const t0 = Date.now();
    this.syncing = true;
    try {
      const html = await this.fetchHtml(NEWS_LIST_URL);
      const entries = this.parse(html);
      const known = await this.records.find({ where: { domain: NEWS_DOMAIN }, select: ['externalId'] });
      const knownSet = new Set(known.map((r) => r.externalId));
      const isFirstSync = knownSet.size === 0;
      const fresh = entries.filter((e) => !knownSet.has(e.externalId));

      for (const item of fresh) {
        await this.records.save(
          this.records.create({
            domain: NEWS_DOMAIN,
            externalId: item.externalId,
            ownerType: 'global',
            ownerId: 0,
            title: item.title,
            occurredAt: item.occurredAt,
            raw: JSON.stringify(item),
          }),
        );
      }

      if (fresh.length && !isFirstSync) {
        try {
          await this.notify.push({
            title: '国服官网新公告',
            body: fresh.map((i) => `· ${i.title}`).join('\n'),
            channel: 'webhook',
            event: 'news',
            meta: { count: fresh.length, urls: fresh.map((i) => i.url) },
          });
        } catch (e: any) {
          this.logger.warn(`新公告推送失败: ${e?.message || e}`);
        }
      }
      return { ok: true, listed: entries.length, added: fresh.length, isFirstSync, durationMs: Date.now() - t0 };
    } catch (e) {
      this.logger.error(`官网公告同步失败: ${(e as Error).message}`);
      throw e;
    } finally {
      this.syncing = false;
    }
  }

  /** 查询已落库公告（按发布日期倒序） */
  async list(page = 1, pageSize = 20) {
    const [items, total] = await this.records.findAndCount({
      where: { domain: NEWS_DOMAIN },
      order: { occurredAt: 'DESC', id: 'DESC' },
      skip: (Math.max(1, page) - 1) * pageSize,
      take: pageSize,
    });
    return {
      items: items.map((r) => {
        const meta = this.parseRaw(r.raw);
        return {
          id: r.id,
          title: r.title,
          url: meta.url || '',
          kind: meta.kind || '',
          summary: meta.summary || '',
          occurredAt: r.occurredAt,
        };
      }),
      total,
    };
  }

  private async fetchHtml(url: string): Promise<string> {
    const res = await fetch(url, {
      headers: { 'User-Agent': 'Mozilla/5.0 (compatible; EveManNewsSync/1.0)' },
      signal: AbortSignal.timeout(20000),
    });
    if (!res.ok) throw new Error(`官网返回 HTTP ${res.status}`);
    return res.text();
  }

  /** 解析静态列表页；只取 <ul class="list"> 内的条目 */
  parse(html: string): NewsEntry[] {
    const block = html.match(/<ul class="list">([\s\S]*?)<\/ul>/)?.[1] || '';
    const out: NewsEntry[] = [];
    const liRe = /<li>([\s\S]*?)<\/li>/g;
    let m: RegExpExecArray | null;
    while ((m = liRe.exec(block))) {
      const row = m[1];
      const link = row.match(/href="(https:\/\/evepc\.163\.com\/news\/(\d{8})\/(\d+)_(\d+)\.html)"/);
      if (!link) continue;
      const text = (re: RegExp) => row.match(re)?.[1]?.trim() || '';
      const date = link[2];
      const occurredAt = /^\d{8}$/.test(date)
        ? new Date(`${date.slice(0, 4)}-${date.slice(4, 6)}-${date.slice(6, 8)}T00:00:00+08:00`)
        : null;
      out.push({
        externalId: `${link[2]}_${link[3]}_${link[4]}`,
        url: link[1],
        title: text(/title="([^"]*)"/),
        time: text(/class="time">([^<]*)</),
        summary: text(/class="comment">([^<]*)</),
        kind: text(/data-name="([^"]*)"/),
        occurredAt,
      });
    }
    return out;
  }

  private parseRaw(raw: string | null): Record<string, any> {
    if (!raw) return {};
    try {
      return JSON.parse(raw);
    } catch {
      return {};
    }
  }
}
