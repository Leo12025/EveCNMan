import { Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';

/** ESI 写操作审计日志：谁、何时、以哪个角色、执行了什么操作、结果如何 */
@Entity('esi_write_audits')
export class EsiWriteAudit {
  @PrimaryGeneratedColumn()
  id: number;

  @Index()
  @Column({ type: 'int', nullable: true })
  actorId: number | null;

  @Column({ nullable: true })
  actorUsername: string | null;

  @Column({ nullable: true })
  actorRole: string | null;

  @Index()
  @Column({ type: 'int' })
  characterId: number;

  @Index()
  @Column()
  feature: string;

  @Column()
  action: string;

  @Column({ default: true })
  success: boolean;

  @Column({ type: 'text', nullable: true })
  detail: string | null;

  @Column({ type: 'text', nullable: true })
  error: string | null;

  @Column({ type: 'int', nullable: true })
  durationMs: number | null;

  @CreateDateColumn()
  createdAt: Date;
}
