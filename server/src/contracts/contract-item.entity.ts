import { Column, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';

/** 合同物品明细：幂等键为本库合同 id + ESI record_id */
@Entity('contract_items')
@Index('UQ_contract_items_contract_record', ['contractId', 'recordId'], { unique: true })
@Index('IDX_contract_items_contract', ['contractId'])
export class ContractItem {
  @PrimaryGeneratedColumn()
  id: number;

  /** 本库 contracts.id */
  @Column({ type: 'integer' })
  contractId: number;

  /** ESI record_id；缺失时用列表序号兜底 */
  @Column({ type: 'integer' })
  recordId: number;

  @Column({ type: 'integer' })
  typeId: number;

  /** ESI item_id，部分合同物品没有实例 id */
  @Column({ type: 'integer', nullable: true })
  itemId: number;

  @Column({ type: 'integer', default: 0 })
  quantity: number;

  /** true=合同提供给对方，false=合同向对方索取 */
  @Column({ type: 'boolean', default: true })
  isIncluded: boolean;

  @Column({ type: 'text', nullable: true })
  raw: string;
}
