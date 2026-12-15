import { Column, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';

/**
 * EVE Killmail 击杀记录（结构化）。
 * 由 ESI /characters/{id}/killmails/recent/ 与 /corporations/{id}/killmails/recent/ 拉取列表，
 * 再从公共详情接口 /killmails/{id}/{hash}/ 拉取详情拆解落库。
 */
@Entity('killmails')
@Index(['killmailId'], { unique: true })
@Index(['killTime'])
@Index(['victimCharacterId'])
@Index(['victimShipTypeId'])
export class Killmail {
  @PrimaryGeneratedColumn()
  id: number;

  /** ESI killmail_id */
  @Column({ type: 'bigint' })
  killmailId: number;

  /** ESI killmail_hash（40 位十六进制） */
  @Column({ type: 'varchar', length: 64 })
  hash: string;

  @Column({ type: 'datetime' })
  killTime: Date;

  @Column({ type: 'integer' })
  solarSystemId: number;

  @Column({ nullable: true })
  solarSystemName: string | null;

  // ---- 被害方 ----
  @Column({ type: 'integer', nullable: true })
  victimCharacterId: number | null;
  @Column({ nullable: true })
  victimCharacterName: string | null;
  @Column({ type: 'integer', nullable: true })
  victimCorporationId: number | null;
  @Column({ nullable: true })
  victimCorporationName: string | null;
  @Column({ type: 'integer', nullable: true })
  victimAllianceId: number | null;
  @Column({ nullable: true })
  victimAllianceName: string | null;
  @Column({ type: 'integer', nullable: true })
  victimShipTypeId: number | null;
  @Column({ nullable: true })
  victimShipName: string | null;
  /** 损失估值（ISK，按被毁物品与船只市场价估算） */
  @Column({ type: 'real', default: 0 })
  victimValue: number;

  // ---- 最终击杀者 ----
  @Column({ type: 'integer', nullable: true })
  finalAttackerCharacterId: number | null;
  @Column({ nullable: true })
  finalAttackerCharacterName: string | null;
  @Column({ type: 'integer', nullable: true })
  finalAttackerCorporationId: number | null;
  @Column({ nullable: true })
  finalAttackerCorporationName: string | null;
  @Column({ type: 'integer', nullable: true })
  finalAttackerShipTypeId: number | null;
  @Column({ nullable: true })
  finalAttackerShipName: string | null;

  @Column({ type: 'integer', default: 0 })
  attackerCount: number;

  /** 参与者（victim + attackers）结构化行，用于参与查询与权限过滤 */
  @Column({ type: 'text', nullable: true })
  participantsJson: string | null;

  /** 被毁/掉落物品明细 JSON */
  @Column({ type: 'text', nullable: true })
  itemsJson: string | null;

  @Column({ type: 'datetime', default: () => 'CURRENT_TIMESTAMP' })
  createdAt: Date;
}

/** Killmail 参与者：角色维度索引，支持「我参与的击杀」高效查询与权限过滤 */
@Entity('killmail_participants')
@Index(['killmailId', 'characterId', 'side'], { unique: true })
@Index(['characterId'])
@Index(['corporationId'])
export class KillmailParticipant {
  @PrimaryGeneratedColumn()
  id: number;

  @Column({ type: 'bigint' })
  killmailId: number;

  @Column({ type: 'integer' })
  characterId: number;

  @Column({ nullable: true })
  characterName: string | null;

  @Column({ type: 'integer', nullable: true })
  corporationId: number | null;

  @Column({ nullable: true })
  corporationName: string | null;

  @Column({ type: 'integer', nullable: true })
  allianceId: number | null;

  @Column({ type: 'integer', nullable: true })
  shipTypeId: number | null;

  /** victim 或 attacker */
  @Column({ type: 'varchar', length: 16 })
  side: 'victim' | 'attacker';

  /** 是否为最终击杀者（仅 attacker 有效） */
  @Column({ type: 'boolean', default: false })
  finalAttacker: boolean;

  /** ESI damage_done（伤害量） */
  @Column({ type: 'real', default: 0 })
  damageDone: number;

  @Column({ type: 'datetime', default: () => 'CURRENT_TIMESTAMP' })
  createdAt: Date;
}
