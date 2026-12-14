import { Column, Entity, Index, PrimaryColumn } from 'typeorm';

/**
 * EVE Universe 统一字典：星系 / 星座 / 区域 / 类型 / 分组 / 类别 / 空间站 / 建筑 / 种族 / 势力等。
 * category 区分类型，entityId 为 ESI 原始 ID，name 为中文/英文名称（跟随 ESI language header）。
 */
@Entity('universe_names')
@Index(['category', 'name'])
export class UniverseName {
  @PrimaryColumn({ type: 'varchar', length: 24 })
  category: string;

  @PrimaryColumn({ type: 'bigint' })
  @Index()
  entityId: number;

  @Column({ type: 'varchar', length: 255 })
  name: string;

  /** 补充属性（如星系的 constellation_id / region_id、类型的 group_id 等） */
  @Column({ type: 'text', nullable: true })
  meta: string | null;

  @Column({ type: 'datetime', default: () => 'CURRENT_TIMESTAMP' })
  syncedAt: Date;
}

/** 星系拓扑：记录星系→星座→区域归属，以及星门连接关系（用于星图渲染与航线） */
@Entity('universe_systems')
@Index(['regionId', 'constellationId'])
export class UniverseSystem {
  @PrimaryColumn({ type: 'integer' })
  systemId: number;

  @Column({ type: 'varchar', length: 255 })
  name: string;

  @Column({ type: 'integer', nullable: true })
  constellationId: number | null;

  @Column({ type: 'integer', nullable: true })
  regionId: number | null;

  @Column({ type: 'real', default: 0 })
  security: number;

  @Column({ type: 'text', nullable: true })
  stargates: string | null;

  @Column({ type: 'text', nullable: true })
  planets: string | null;

  @Column({ type: 'datetime', default: () => 'CURRENT_TIMESTAMP' })
  syncedAt: Date;
}

/** 星门连接：记录星门 → 目的地星系，用于星图中显示「星门通向哪个星系」及点击跳转 */
@Entity('universe_stargates')
@Index(['systemId'])
@Index(['destinationSystemId'])
export class UniverseStargate {
  @PrimaryColumn({ type: 'integer' })
  stargateId: number;

  @Column({ type: 'integer' })
  systemId: number;

  @Column({ type: 'integer' })
  destinationSystemId: number;

  @Column({ type: 'integer', nullable: true })
  destinationStargateId: number | null;

  @Column({ type: 'varchar', length: 255, nullable: true })
  name: string | null;
}
