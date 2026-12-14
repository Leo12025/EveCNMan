import { Column, CreateDateColumn, Entity, PrimaryGeneratedColumn } from 'typeorm';

export type VisitorRuleScope = 'character' | 'corporation' | 'alliance';
export type VisitorRuleAction = 'allow' | 'warn' | 'red';

/**
 * 来人许可规则：可精确到角色/军团/联盟三级。
 * 判定优先级：角色 > 联盟 > 军团 > 本组织成员 > 外交名单 > 默认。
 */
@Entity('visitor_rules')
export class VisitorRule {
  @PrimaryGeneratedColumn()
  id: number;

  @Column({ type: 'varchar', length: 20 })
  scope: VisitorRuleScope;

  @Column({ type: 'integer' })
  targetId: number;

  @Column({ nullable: true })
  targetName: string | null;

  @Column({ type: 'varchar', length: 10 })
  action: VisitorRuleAction;

  /** 优先级：数值越大越优先，同级按角色>联盟>军团 */
  @Column({ type: 'integer', default: 0 })
  priority: number;

  @Column({ default: true })
  enabled: boolean;

  @Column({ type: 'text', nullable: true })
  note: string | null;

  @CreateDateColumn()
  createdAt: Date;
}
