import { Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn, UpdateDateColumn } from 'typeorm';

/**
 * ESI 扩展数据通用记录：统一承载邮件、采矿、合同、市场订单、舰队、日历、战争、主权、行星、统计等领域。
 * domain 区分业务域；ownerType/ownerId 标记归属（角色或组织），用于可见范围过滤；
 * raw 保存原始 ESI 响应 JSON，value/occurredAt 提供通用排序与聚合字段。
 */
@Entity('esi_records')
@Index(['domain', 'ownerType', 'ownerId'])
@Index(['domain', 'externalId'])
export class EsiRecord {
  @PrimaryGeneratedColumn()
  id: number;

  /** 业务域：mail/mining/mining-extraction/contract/order/fleet/calendar/war/sovereignty/planet/stats/... */
  @Column({ type: 'varchar', length: 48 })
  domain: string;

  /** ESI 原始对象 ID（邮件 ID / 合同 ID / 观察者 ID 等） */
  @Column({ type: 'varchar', length: 64, nullable: true })
  externalId: string | null;

  /** 归属类型：character / corporation / alliance */
  @Column({ type: 'varchar', length: 16, default: 'character' })
  ownerType: string;

  /** 归属 ID（角色 ID / 组织 ID） */
  @Column({ type: 'integer' })
  ownerId: number;

  @Column({ nullable: true })
  ownerName: string;

  /** 显示的标题/名称（邮件主题、合同描述、舰队名等） */
  @Column({ nullable: true })
  title: string;

  /** 关联角色/组织 ID（发件人、承包方、目标等） */
  @Column({ type: 'integer', nullable: true })
  relatedId: number | null;

  @Column({ nullable: true })
  relatedName: string;

  /** 通用数值（数量/金额/价值） */
  @Column({ type: 'real', default: 0 })
  value: number;

  /** 事件发生时间（邮件日期/开采时间/合同过期等） */
  @Column({ type: 'datetime', nullable: true })
  occurredAt: Date | null;

  /** 原始 ESI 响应 */
  @Column({ type: 'text', nullable: true })
  raw: string;

  @CreateDateColumn()
  createdAt: Date;

  @UpdateDateColumn()
  updatedAt: Date;
}
