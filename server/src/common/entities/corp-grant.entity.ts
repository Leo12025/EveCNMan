import { Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn, Unique, UpdateDateColumn } from 'typeorm';

/** 军团级权限等级：officer=军团管理员，director=总监（含敏感财务/资产权限） */
export type CorpGrantLevel = 'officer' | 'director';

/** 军团级授权状态 */
export type CorpGrantStatus = 'active' | 'expired' | 'revoked';

/**
 * 军团授权：平台角色之外的第二条权限线。
 * 一个用户可对多个军团持有不同等级授权；授权必须经 ESI scope + 游戏内角色 + 实时接口验证。
 */
@Entity('corp_grants')
@Unique(['userId', 'orgId'])
export class CorpGrant {
  @PrimaryGeneratedColumn()
  id: number;

  @Index()
  @Column({ type: 'int' })
  userId: number;

  @Index()
  @Column({ type: 'int' })
  orgId: number;

  @Column({ type: 'int' })
  characterId: number;

  @Column({ type: 'varchar', default: 'officer' })
  level: CorpGrantLevel;

  /** 是否把同联盟下属军团也纳入可见范围（默认关闭，避免自动扩大数据边界） */
  @Column({ default: false })
  includeAlliance: boolean;

  @Column({ type: 'text', nullable: true })
  scopesSnapshot: string | null;

  @Column({ type: 'text', nullable: true })
  verifiedRoles: string | null;

  @Column({ type: 'varchar', default: 'active' })
  status: CorpGrantStatus;

  @Column({ nullable: true })
  verifiedAt: Date | null;

  @Column({ nullable: true })
  expiresAt: Date | null;

  @Column({ nullable: true })
  revokedAt: Date | null;

  @CreateDateColumn()
  createdAt: Date;

  @UpdateDateColumn()
  updatedAt: Date;
}
