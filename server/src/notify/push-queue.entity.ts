import { Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';

/**
 * 外部客户端（如 AstrBot 插件）待推送队列。
 * 服务端只负责入队与确认；客户端通过 GET /notify/queue/pending 拉取，
 * 推送成功后 POST /notify/queue/ack 确认，避免服务端直连客户端受 URL/网络限制。
 */
@Entity('push_queue')
export class PushQueueItem {
  @PrimaryGeneratedColumn()
  id: number;

  /** 事件名（tax/srp/ping/new-item 等），客户端可按此过滤 */
  @Index()
  @Column({ type: 'varchar', length: 64 })
  event: string;

  @Column()
  title: string;

  @Column({ type: 'text' })
  body: string;

  /** 附加数据 JSON */
  @Column({ type: 'text', nullable: true })
  meta: string | null;

  @Index()
  @Column({ type: 'varchar', length: 16, default: 'pending' })
  status: 'pending' | 'sent' | 'failed';

  @CreateDateColumn()
  createdAt: Date;

  @Column({ type: 'datetime', nullable: true })
  sentAt: Date | null;
}
