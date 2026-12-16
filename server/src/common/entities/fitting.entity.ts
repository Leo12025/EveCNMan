import { Column, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';

/** 角色保存的舰船配装（ESI /characters/{id}/fittings/ 同步落库） */
@Entity('fittings')
export class Fitting {
  @PrimaryGeneratedColumn()
  id: number;

  @Index()
  @Column({ type: 'int' })
  characterId: number;

  @Column({ nullable: true })
  characterName: string | null;

  @Index()
  @Column({ type: 'int' })
  fittingId: number;

  @Column()
  name: string;

  @Column({ type: 'int' })
  shipTypeId: number;

  @Column({ nullable: true })
  shipTypeName: string | null;

  /** 配装物品：[{flag, quantity, typeId, name}] */
  @Column({ type: 'text', nullable: true })
  itemsJson: string | null;

  @Column({ type: 'datetime', default: () => 'CURRENT_TIMESTAMP' })
  syncedAt: Date;
}
