import { Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';
import { CorpGrantLevel } from './corp-grant.entity';

/** 军团授权审计：授权、重验、过期、撤销的完整轨迹 */
@Entity('corp_grant_audits')
export class CorpGrantAudit {
  @PrimaryGeneratedColumn()
  id: number;

  @Index()
  @Column({ type: 'int' })
  userId: number;

  @Index()
  @Column({ type: 'int' })
  orgId: number;

  @Column({ type: 'int', nullable: true })
  characterId: number | null;

  @Column({ type: 'varchar' })
  action: 'grant' | 'revalidate' | 'expire' | 'revoke' | 'deny';

  @Column({ type: 'varchar', nullable: true })
  level: CorpGrantLevel | null;

  @Column({ default: true })
  success: boolean;

  @Column({ type: 'text', nullable: true })
  detail: string | null;

  @CreateDateColumn()
  createdAt: Date;
}
