import { Column, Entity, Index, PrimaryGeneratedColumn, UpdateDateColumn } from 'typeorm';

/** 角色已学技能：由 ESI /characters/{id}/skills/ 全量覆盖同步，字段结构化便于筛选与聚合 */
@Entity('character_skills')
@Index(['characterId', 'skillId'], { unique: true })
@Index(['characterId'])
@Index(['skillId'])
@Index(['groupId'])
export class CharacterSkill {
  @PrimaryGeneratedColumn()
  id: number;

  @Column({ type: 'integer' })
  characterId: number;

  @Column({ type: 'integer' })
  skillId: number;

  @Column()
  name: string;

  @Column({ type: 'integer', nullable: true })
  groupId: number | null;

  @Column({ type: 'integer', nullable: true })
  categoryId: number | null;

  @Column({ type: 'integer', default: 0 })
  trainedLevel: number;

  @Column({ type: 'integer', default: 0 })
  skillpoints: number;

  @UpdateDateColumn()
  updatedAt: Date;
}

/** 角色技能队列：由 ESI /characters/{id}/skillqueue/ 全量覆盖同步 */
@Entity('character_skill_queues')
@Index(['characterId'])
export class CharacterSkillQueue {
  @PrimaryGeneratedColumn()
  id: number;

  @Column({ type: 'integer' })
  characterId: number;

  @Column({ type: 'integer' })
  skillId: number;

  @Column()
  name: string;

  @Column({ type: 'integer' })
  queuePosition: number;

  @Column({ type: 'datetime', nullable: true })
  finishDate: Date | null;

  @Column({ type: 'integer', default: 0 })
  levelStart: number;

  @Column({ type: 'integer', default: 1 })
  levelEnd: number;

  @UpdateDateColumn()
  updatedAt: Date;
}
