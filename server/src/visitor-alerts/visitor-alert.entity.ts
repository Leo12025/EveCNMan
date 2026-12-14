import { Column, CreateDateColumn, Entity, PrimaryGeneratedColumn } from 'typeorm';

export type VisitorVerdict = 'allow' | 'warn' | 'red' | 'unknown';
export type VisitorStatus = 'pending' | 'confirmed' | 'dismissed';

/** 来人预警：客户端提交本地出现的角色名，服务端识别身份并按外交名单判定许可 */
@Entity('visitor_alerts')
export class VisitorAlert {
  @PrimaryGeneratedColumn()
  id: number;

  /** 提交的角色名（原始输入） */
  @Column()
  submittedName: string;

  /** 提交人（平台用户 ID / 用户名） */
  @Column({ nullable: true })
  submittedBy: number | null;

  @Column({ nullable: true })
  submittedByUsername: string | null;

  /** 识别出的角色 */
  @Column({ type: 'integer', nullable: true })
  characterId: number | null;

  @Column({ nullable: true })
  characterName: string | null;

  @Column({ type: 'integer', nullable: true })
  corporationId: number | null;

  @Column({ nullable: true })
  corporationName: string | null;

  @Column({ type: 'integer', nullable: true })
  allianceId: number | null;

  @Column({ nullable: true })
  allianceName: string | null;

  /** 许可判定：allow 蓝名/成员放行，warn 中立提醒，red 红名警告，unknown 无法识别 */
  @Column({ type: 'varchar', length: 16, default: 'unknown' })
  verdict: VisitorVerdict;

  /** 命中的外交关系 */
  @Column({ type: 'varchar', length: 16, nullable: true })
  relation: 'blue' | 'neutral' | 'red' | null;

  /** 判定来源：rule-character / rule-alliance / rule-corporation / member / diplomacy / default */
  @Column({ type: 'varchar', length: 24, nullable: true })
  matchSource: string | null;

  /** 判定理由（可读文本） */
  @Column({ type: 'varchar', length: 255, nullable: true })
  reason: string | null;

  /** 是否触发提示（放行=false） */
  @Column({ default: true })
  shouldAlert: boolean;

  @Column({ type: 'text', nullable: true })
  note: string | null;

  @Column({ type: 'varchar', length: 16, default: 'pending' })
  status: VisitorStatus;

  @CreateDateColumn()
  createdAt: Date;
}
