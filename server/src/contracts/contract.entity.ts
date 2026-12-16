import { Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn, UpdateDateColumn } from 'typeorm';

/**
 * 合同头：角色/军团视角的合同记录。
 * 幂等键为 ownerType + ownerId + externalContractId（ESI 的 contract_id 在不同所有者下会重复）。
 */
@Entity('contracts')
@Index('UQ_contracts_owner_external', ['ownerType', 'ownerId', 'externalContractId'], { unique: true })
@Index('IDX_contracts_status', ['status'])
@Index('IDX_contracts_type', ['type'])
@Index('IDX_contracts_issued', ['issuedAt'])
@Index('IDX_contracts_owner', ['ownerType', 'ownerId'])
export class Contract {
  @PrimaryGeneratedColumn()
  id: number;

  /** character | corporation | alliance */
  @Column()
  ownerType: string;

  /** 角色 ID 或组织 ID */
  @Column({ type: 'integer' })
  ownerId: number;

  /** ESI 合同 ID */
  @Column({ type: 'integer' })
  externalContractId: number;

  /** item_exchange / public / auction / courier / loan */
  @Column({ nullable: true })
  type: string;

  /** outstanding / in_progress / finished / cancelled / expired / rejected / failed / completed */
  @Column({ nullable: true })
  status: string;

  @Column({ nullable: true })
  title: string;

  @Column({ type: 'integer', nullable: true })
  issuerId: number;

  @Column({ nullable: true })
  issuerName: string;

  @Column({ type: 'integer', nullable: true })
  assigneeId: number;

  @Column({ nullable: true })
  assigneeName: string;

  @Column({ type: 'integer', nullable: true })
  acceptorId: number;

  @Column({ nullable: true })
  acceptorName: string;

  @Column({ type: 'double', default: 0 })
  price: number;

  @Column({ type: 'double', default: 0 })
  reward: number;

  @Column({ type: 'double', default: 0 })
  collateral: number;

  @Column({ type: 'datetime', nullable: true })
  issuedAt: Date;

  @Column({ type: 'datetime', nullable: true })
  expiresAt: Date;

  @Column({ type: 'datetime', nullable: true })
  acceptedAt: Date;

  @Column({ type: 'datetime', nullable: true })
  completedAt: Date;

  /** 原始 ESI 合同头 JSON */
  @Column({ type: 'text', nullable: true })
  raw: string;

  @CreateDateColumn()
  createdAt: Date;

  @UpdateDateColumn()
  updatedAt: Date;
}
