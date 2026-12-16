import { Column, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';

/** 合同出价：幂等键为 ESI bid_id（全局唯一） */
@Entity('contract_bids')
@Index('UQ_contract_bids_bid', ['bidId'], { unique: true })
@Index('IDX_contract_bids_contract', ['contractId'])
export class ContractBid {
  @PrimaryGeneratedColumn()
  id: number;

  /** 本库 contracts.id */
  @Column({ type: 'integer' })
  contractId: number;

  @Column({ type: 'integer' })
  bidId: number;

  @Column({ type: 'integer', nullable: true })
  bidderId: number;

  @Column({ nullable: true })
  bidderName: string;

  @Column({ type: 'double', default: 0 })
  price: number;

  @Column({ type: 'datetime', nullable: true })
  date: Date;

  @Column({ type: 'text', nullable: true })
  raw: string;
}
