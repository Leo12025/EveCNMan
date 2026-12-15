import { Column, CreateDateColumn, Entity, Index, PrimaryColumn, UpdateDateColumn } from 'typeorm';

/** 军团建筑 / 联盟建筑（Upwell 结构 + 前哨 + POCO 等）。
 *  真实数据来自 esi-corporations.read_structures.v1；ESI 没有联盟建筑端点。
 *  联盟维度通过联盟下辖军团的建筑并按 allianceId 标记实现，同一条记录可同时有 corporationId 与 allianceId。 */
@Entity('structures')
@Index(['corporationId'])
@Index(['allianceId'])
@Index(['typeId'])
@Index(['systemId'])
export class Structure {
  /** 建筑实例 ID（ESI structure_id，全局唯一） */
  @PrimaryColumn({ type: 'bigint' })
  id: string;

  /** 所属军团 ID（联盟建筑为 null） */
  @Column({ type: 'integer', nullable: true })
  corporationId: number | null;

  /** 所属联盟 ID（军团建筑为 null；联盟建筑端点不返回 owning corporation，故仅记录联盟） */
  @Column({ type: 'integer', nullable: true })
  allianceId: number | null;

  /** 建筑类型 type_id（星城/精炼厂/钻井平台等） */
  @Column({ type: 'integer' })
  typeId: number;

  /** 建筑类型名称（resolveNames 解析） */
  @Column({ nullable: true })
  typeName: string;

  /** 所在星系 ID */
  @Column({ type: 'integer', nullable: true })
  systemId: number;

  /** 星系名称 */
  @Column({ nullable: true })
  systemName: string;

  /** 所在星座 ID */
  @Column({ type: 'integer', nullable: true })
  constellationId: number;

  /** 所在星域 ID */
  @Column({ type: 'integer', nullable: true })
  regionId: number;

  /** 所在星域名称 */
  @Column({ nullable: true })
  regionName: string;

  /** 建筑自定义名称（ESI name） */
  @Column({ nullable: true })
  name: string | null;

  /** 配置文件 ID（钻井平台等） */
  @Column({ type: 'integer', nullable: true })
  profileId: number;

  /** 状态：国服 ESI v4 的 state 枚举，如 shield_vulnerable / armor_reinforce / unanchored */
  @Column({ nullable: true })
  state: string;

  /** 燃料耗尽时间（ESI fuel_expires，ISO） */
  @Column({ type: 'varchar', nullable: true })
  fuelExpiresAt: string | null;

  /** 剩余燃料小时：仅旧的演示字段使用，真实数据由 fuelExpiresAt 动态计算 */
  @Column({ type: 'integer', nullable: true })
  fuelExpiresHours: number;

  /** 当前状态开始时间（ESI state_timer_start） */
  @Column({ type: 'varchar', nullable: true })
  stateTimerStart: string | null;

  /** 当前状态结束/下一次状态切换时间（ESI state_timer_end） */
  @Column({ type: 'varchar', nullable: true })
  stateTimerEnd: string | null;

  /** 加固小时 0-23（ESI reinforce_hour，决定 4 小时易损窗口） */
  @Column({ type: 'integer', nullable: true })
  reinforceHour: number | null;

  /** 下次生效的加固小时（ESI next_reinforce_hour） */
  @Column({ type: 'integer', nullable: true })
  nextReinforceHour: number | null;

  /** 下次加固小时变更的生效时间（ESI next_reinforce_apply） */
  @Column({ type: 'varchar', nullable: true })
  nextReinforceApply: string | null;

  /** 解锚完成时间（ESI unanchors_at） */
  @Column({ type: 'varchar', nullable: true })
  unanchorsAt: string | null;

  /** 下一次 vulnerable 窗口（旧演示字段） */
  @Column({ type: 'varchar', nullable: true })
  nextVulnerableStart: string | null;

  /** 下一次 vulnerable 窗口结束（旧演示字段） */
  @Column({ type: 'varchar', nullable: true })
  nextVulnerableEnd: string | null;

  /** 加固时间（旧演示字段；真实数据使用 reinforceHour） */
  @Column({ type: 'varchar', nullable: true })
  reinforcingTime: string | null;

  /** 服务模块列表（ESI services，JSON 字符串） */
  @Column({ type: 'text', nullable: true })
  services: string;

  /** 当前权限 ACL 摘要（角色→权限 的哈希，用于检测权限变更） */
  @Column({ type: 'varchar', nullable: true })
  aclHash: string | null;

  /** 是否为要塞/指挥要塞（幅度加成） */
  @Column({ default: false })
  isCitadel: boolean;

  /** 备注（管理员填写） */
  @Column({ type: 'text', nullable: true })
  note: string;

  @CreateDateColumn()
  createdAt: Date;

  @UpdateDateColumn()
  updatedAt: Date;
}
