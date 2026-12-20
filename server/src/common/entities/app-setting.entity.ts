import { Column, Entity, PrimaryColumn, UpdateDateColumn } from 'typeorm';

/** 后台可配置项（key/value），当前用于登录方式开关 */
@Entity('app_settings')
export class AppSetting {
  @PrimaryColumn({ type: 'varchar', length: 80 })
  key: string;

  @Column({ type: 'varchar', length: 200 })
  value: string;

  @UpdateDateColumn()
  updatedAt: Date;
}
