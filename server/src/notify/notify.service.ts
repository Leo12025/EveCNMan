import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, Repository } from 'typeorm';
import { Notification, NotifyChannel } from './notification.entity';
import { NotifyConfig } from './notify-config.entity';
import { PushQueueItem } from './push-queue.entity';
import { isSafeWebhookUrl } from './webhook-url.util';

@Injectable()
export class NotifyService {
  private readonly logger = new Logger(NotifyService.name);

  constructor(
    @InjectRepository(Notification) private readonly notes: Repository<Notification>,
    @InjectRepository(NotifyConfig) private readonly configs: Repository<NotifyConfig>,
    @InjectRepository(PushQueueItem) private readonly queue: Repository<PushQueueItem>,
  ) {}

  /** 推送：写入站内信 + 异步投递外部 webhook */
  async push(opts: {
    title: string;
    body: string;
    channel?: NotifyChannel;
    userId?: number;
    event?: string;
    meta?: Record<string, any>;
  }) {
    const note = await this.notes.save(
      this.notes.create({
        userId: opts.userId,
        channel: opts.channel || 'inapp',
        title: opts.title,
        body: opts.body,
        meta: opts.meta ? JSON.stringify(opts.meta) : null,
        status: 'pending',
      }),
    );
    if (opts.channel && opts.channel !== 'inapp') {
      await this.dispatchExternal(note, opts.event, opts.meta);
    } else {
      note.status = 'sent';
      await this.notes.save(note);
    }
    return note;
  }

  /** 根据事件匹配启用的 webhook 配置并投递 */
  async dispatchExternal(note: Notification, event?: string, meta?: Record<string, any>) {
    const enabled = await this.configs.find({ where: { enabled: true } });
    const matched = enabled.filter((c) => c.events === '*' || (event && c.events.split(',').includes(event)));
    let sent = false;
    for (const cfg of matched) {
      try {
        // bot 渠道：入队供插件轮询拉取，服务端无需直连客户端（规避 localhost/内网 URL 限制）
        if (cfg.type === 'bot') {
          await this.queue.save(
            this.queue.create({
              event: event || 'event',
              title: note.title,
              body: note.body,
              meta: meta ? JSON.stringify(meta) : null,
            }),
          );
          sent = true;
          continue;
        }
        if (!isSafeWebhookUrl(cfg.url)) {
          this.logger.warn(`webhook ${cfg.name} URL 不安全，已跳过`);
          continue;
        }
        const payload = this.buildPayload(cfg.type, note, meta);
        const res = await fetch(cfg.url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        });
        if (res.ok) sent = true;
        else this.logger.warn(`webhook ${cfg.name} 投递失败: ${res.status}`);
      } catch (e: any) {
        this.logger.warn(`webhook ${cfg.name} 异常: ${e?.message}`);
      }
    }
    note.status = sent ? 'sent' : 'failed';
    note.error = sent ? null : 'no channel delivered';
    await this.notes.save(note);
    return sent;
  }

  /**
   * 是否已推送过带指定 meta 标记的同类通知（用于月度等周期性去重）。
   * meta 以 JSON 字符串存储，这里用 LIKE 精确匹配 {"key":"value"} 片段。
   */
  async hasPushedMeta(title: string, metaKey: string, metaValue: string): Promise<boolean> {
    const count = await this.notes
      .createQueryBuilder('n')
      .where('n.title = :title', { title })
      .andWhere('n.meta LIKE :pattern', { pattern: `%"${metaKey}":"${metaValue}"%` })
      .getCount();
    return count > 0;
  }

  /** 机器人插件轮询待推送内容（按 id 升序，逐步推送） */
  async pendingPush(limit = 20) {
    const take = Math.max(1, Math.min(100, Number(limit) || 20));
    const items = await this.queue.find({ where: { status: 'pending' }, order: { id: 'ASC' }, take });
    return items.map((i) => ({
      id: i.id,
      event: i.event,
      title: i.title,
      message: i.body,
      meta: i.meta ? JSON.parse(i.meta) : null,
      createdAt: i.createdAt,
    }));
  }

  /** 机器人插件确认已推送：只把仍为 pending 的记录标记为 sent */
  async ackPush(ids: number[]) {
    const valid = (ids || []).filter((id) => Number.isInteger(id) && id > 0);
    if (!valid.length) return { ok: true, acked: 0 };
    const r = await this.queue.createQueryBuilder()
      .update(PushQueueItem)
      .set({ status: 'sent', sentAt: new Date() })
      .where('id IN (:...ids)', { ids: valid })
      .andWhere('status = :status', { status: 'pending' })
      .execute();
    return { ok: true, acked: r.affected ?? 0 };
  }

  private buildPayload(type: string, note: Notification, meta?: Record<string, any>) {
    const text = `**${note.title}**\n${note.body}`;
    if (type === 'discord') return { content: text, embeds: meta ? [{ description: JSON.stringify(meta).slice(0, 1000) }] : [] };
    if (type === 'qq') return { msg_type: 'text', content: { text } };
    if (type === 'wechat') return { msgtype: 'text', text: { content: text } };
    return { text };
  }

  list(userId?: number, page = 1, pageSize = 50) {
    const qb = this.notes.createQueryBuilder('n').orderBy('n.createdAt', 'DESC');
    if (userId) qb.andWhere('n.userId = :u OR n.userId IS NULL', { u: userId });
    qb.skip((page - 1) * pageSize).take(pageSize);
    return qb.getManyAndCount();
  }

  markRead(id: number, userId: number) {
    return this.notes
      .createQueryBuilder()
      .update(Notification)
      .set({ read: true })
      .where('id = :id', { id })
      .andWhere('(userId = :u OR userId IS NULL)', { u: userId })
      .execute();
  }

  listConfigs() {
    return this.configs.find();
  }

  upsertConfig(body: any) {
    // bot 类型不入队走 HTTP 直连，URL 仅作备注（可留空），无需公网校验
    if (body?.type !== 'bot' && body?.url !== undefined && !isSafeWebhookUrl(body.url)) {
      throw new BadRequestException('Webhook URL 必须是公网 http/https 地址，且不能指向内网');
    }
    const payload = { ...body, url: body?.type === 'bot' ? (body.url || '') : body.url };
    if (body.id) return this.configs.save(payload);
    return this.configs.save(this.configs.create(payload));
  }

  removeConfig(id: number) {
    return this.configs.delete(id);
  }
}
