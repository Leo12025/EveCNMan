import { Column, Entity, Index, PrimaryColumn } from 'typeorm';

/** ESI /markets/prices/ 全市场参考价（按 typeId 存均价与调整价） */
@Entity('market_prices')
export class MarketPrice {
  @PrimaryColumn({ type: 'integer' })
  typeId: number;

  @Column({ type: 'double', default: 0 })
  averagePrice: number;

  @Column({ type: 'double', default: 0 })
  adjustedPrice: number;

  @Column({ type: 'datetime', default: () => 'CURRENT_TIMESTAMP' })
  syncedAt: Date;
}
