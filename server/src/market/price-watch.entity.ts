import { Column, Entity, PrimaryGeneratedColumn } from 'typeorm';

/** 多区域价格监控记录（按 typeId×region 记录最新价） */
@Entity('price_watches')
export class PriceWatch {
  @PrimaryGeneratedColumn()
  id: number;

  @Column({ type: 'integer' })
  typeId: number;

  @Column({ nullable: true })
  typeName: string;

  @Column({ type: 'integer' })
  regionId: number;

  @Column({ nullable: true })
  regionName: string;

  @Column({ type: 'real' })
  buy: number;

  @Column({ type: 'real' })
  sell: number;

  @Column({ type: 'bigint', default: 0 })
  volume: number;

  /** 断货标记 */
  @Column({ default: false })
  outOfStock: boolean;

  /** 到价提醒阈值（最优卖价 <= 该值时产生告警） */
  @Column({ type: 'real', nullable: true })
  watchPrice: number;

  /** 最近一次触发的告警文案，未触发为 null */
  @Column({ type: 'varchar', nullable: true })
  alertMessage: string;

  /** 最近一次触发告警的时间 */
  @Column({ type: 'datetime', nullable: true })
  lastAlertAt: Date;

  @Column({ type: 'datetime', default: () => 'CURRENT_TIMESTAMP' })
  updatedAt: Date;
}
