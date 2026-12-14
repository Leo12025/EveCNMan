import { Column, Entity, PrimaryColumn, UpdateDateColumn } from 'typeorm';

/** ESI 写操作功能开关：每个 feature 一条记录，缺省视为关闭 */
@Entity('esi_write_flags')
export class EsiWriteFlag {
  /** 对应 write-features.ts 中的 feature key */
  @PrimaryColumn()
  feature: string;

  @Column({ default: false })
  enabled: boolean;

  @Column({ type: 'int', nullable: true })
  updatedBy: number | null;

  @UpdateDateColumn()
  updatedAt: Date;
}
