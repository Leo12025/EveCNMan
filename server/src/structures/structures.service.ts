import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Brackets, In, Repository } from 'typeorm';
import { createHash } from 'crypto';
import { Structure } from '../common/entities/structure.entity';
import { Organization } from '../common/entities/organization.entity';
import { UniverseType, UniverseGroup } from '../common/entities/universe.entity';
import { StructureAlertService } from './structure-alert.service';
import { AccessActor, CorpAccessService } from '../access/corp-access.service';

export interface StructureQuery {
  corporationId?: number;
  allianceId?: number;
  systemId?: number;
  typeId?: number;
  state?: string;
  search?: string;
  page?: number;
  pageSize?: number;
}

/** 建筑归属过滤：军团与联盟二选一（联盟建筑无 corporationId） */
export type StructureFilter = { corporationId?: number; allianceId?: number };

/** 由 ESI 结构 ACL（角色权限映射）计算稳定摘要，用于变更检测 */
function aclToHash(acl: any): string | null {
  if (!acl || typeof acl !== 'object') return null;
  const norm = Object.keys(acl)
    .sort()
    .map((k) => `${k}:${JSON.stringify(acl[k])}`)
    .join('|');
  return createHash('sha1').update(norm).digest('hex').slice(0, 16);
}

@Injectable()
export class StructuresService {
  private readonly logger = new Logger(StructuresService.name);

  constructor(
    @InjectRepository(Structure) private readonly repo: Repository<Structure>,
    @InjectRepository(Organization) private readonly orgs: Repository<Organization>,
    @InjectRepository(UniverseType) private readonly types: Repository<UniverseType>,
    @InjectRepository(UniverseGroup) private readonly groups: Repository<UniverseGroup>,
    private readonly alertSvc: StructureAlertService,
    private readonly access: CorpAccessService,
  ) {}

  /** 堡垒级建筑 typeId 集合（按物品字典中分组名"堡垒"动态判定，避免硬编码 type_id） */
  private citadelTypeIdsCache: Set<number> | null = null;
  private async citadelTypeIds(): Promise<Set<number>> {
    if (this.citadelTypeIdsCache) return this.citadelTypeIdsCache;
    const groupRows = await this.groups
      .createQueryBuilder('g')
      .where('lower(g.name) = :n1 OR lower(g.name) = :n2', { n1: '堡垒', n2: 'citadel' })
      .getMany();
    const groupIds = groupRows.map((g) => g.groupId);
    const rows = groupIds.length
      ? await this.types.createQueryBuilder('t').select('t.typeId', 'typeId').where('t.groupId IN (:...ids)', { ids: groupIds }).getRawMany()
      : [];
    this.citadelTypeIdsCache = new Set(rows.map((r) => Number(r.typeId)));
    return this.citadelTypeIdsCache;
  }

  private isStructureIdConflict(error: unknown): boolean {
    const code = (error as { code?: string })?.code;
    const message = String((error as { message?: string })?.message || error || '');
    return message.includes('UNIQUE constraint failed: structures.id') || code === 'SQLITE_CONSTRAINT_UNIQUE';
  }

  /** SQLite 中 bigint 主键读回为 number，而 ESI 传入多为 number/string；统一为十进制字符串键。 */
  private structureKey(value: unknown): string | null {
    if (value == null) return null;
    const key = String(value).trim();
    return /^\d+$/.test(key) && key !== '0' ? key : null;
  }

  /** 保存建筑；即使并发或旧记录查询遗漏，也把主键冲突降级为按 ID 更新 */
  private async persistStructure(entity: Structure, id: string): Promise<void> {
    try {
      await this.repo.save(entity);
    } catch (error) {
      if (!this.isStructureIdConflict(error)) throw error;
      const existing = await this.repo.findOne({ where: { id } });
      if (!existing) throw error;
      this.repo.merge(existing, entity);
      await this.repo.save(existing);
    }
  }

  /** 保存某军团的全部建筑；传入 allianceId 时同时标记所属联盟（upsert + 权限变更检测） */
  async saveStructures(corporationId: number, raw: any[], allianceId?: number): Promise<number> {
    return this.upsertStructures({ corporationId, allianceId }, raw);
  }

  /** 仅演示数据使用：ESI 没有联盟建筑端点，真实联盟建筑来自下辖军团 */
  async saveAllianceStructures(allianceId: number, raw: any[]): Promise<number> {
    return this.upsertStructures({ allianceId }, raw);
  }

  /**
   * 统一 upsert：按建筑 ID 全局定位记录，避免军团/联盟维度切换时主键冲突。
   * 同一建筑可同时属于军团和联盟；下线时只解除当前维度归属，不误删另一维度的记录。
   */
  private async upsertStructures(owner: StructureFilter, raw: any[]): Promise<number> {
    if (!raw?.length) return 0;
    // 同一批数据按归一化 ID 去重，避免异常上游重复记录导致主键冲突。
    const entries: { id: string; raw: any }[] = [];
    const seen = new Set<string>();
    for (const s of raw) {
      const id = this.structureKey(s?.structure_id);
      if (!id || seen.has(id)) continue;
      seen.add(id);
      entries.push({ id, raw: s });
    }
    if (!entries.length) return 0;
    const incomingIds = new Set(entries.map((e) => e.id));
    const scopedExisting = await this.repo.find({
      where: owner.corporationId != null ? { corporationId: owner.corporationId } : { allianceId: owner.allianceId },
    });
    const previous = await this.repo.find({ where: { id: In([...incomingIds]) } });
    const byId = new Map<string, Structure>();
    for (const e of previous) {
      const key = this.structureKey(e.id);
      if (key) byId.set(key, e);
    }
    const isAllianceOnly = owner.corporationId == null;
    const citadelIds = await this.citadelTypeIds().catch(() => new Set<number>());
    for (const { id, raw: s } of entries) {
      const prev = byId.get(id);
      const aclHash = aclToHash(s.acl);
      const entity = prev || this.repo.create({ id });
      // 未提供的维度保留已有归属，避免覆盖军团/联盟关联。
      entity.corporationId = owner.corporationId ?? prev?.corporationId ?? null;
      entity.allianceId = owner.allianceId ?? prev?.allianceId ?? null;
      entity.name = s.name ?? null;
      entity.typeId = s.type_id;
      entity.systemId = s.system_id ?? null;
      entity.profileId = s.profile_id ?? null;
      // 国服 ESI v4 真实字段；旧演示字段仅作兼容回退。
      entity.state = s.state ?? null;
      entity.fuelExpiresAt = s.fuel_expires ?? null;
      entity.fuelExpiresHours = s.fuel_expires_hours ?? null;
      entity.stateTimerStart = s.state_timer_start ?? null;
      entity.stateTimerEnd = s.state_timer_end ?? null;
      entity.reinforceHour = s.reinforce_hour ?? null;
      entity.nextReinforceHour = s.next_reinforce_hour ?? null;
      entity.nextReinforceApply = s.next_reinforce_apply ?? null;
      entity.unanchorsAt = s.unanchors_at ?? null;
      entity.nextVulnerableStart = s.next_vulnerable_window_start ?? s.vulnerable_start_time ?? null;
      entity.nextVulnerableEnd = s.next_vulnerable_window_end ?? s.vulnerable_end_time ?? null;
      entity.reinforcingTime = s.reinforcing_time ?? null;
      entity.services = s.services ? JSON.stringify(s.services) : null;
      entity.isCitadel = citadelIds.has(Number(s.type_id));
      entity.aclHash = aclHash;
      await this.persistStructure(entity, id);
      // 权限变更（仅军团端点提供 acl）：已有记录且摘要不同 -> 生成告警
      if (!isAllianceOnly && prev && prev.aclHash && aclHash && prev.aclHash !== aclHash) {
        try {
          await this.alertSvc.create(
            id,
            'permission-change',
            '结构权限已变更',
            `建筑 ${s.type_id} (${id}) 的访问权限配置发生变化，请核实是否授权合规。`,
          );
        } catch (e) {
          this.logger.warn(`结构权限变更告警失败 ${id}: ${(e as Error).message}`);
        }
      }
    }
    // 已下线的结构：仅解除当前维度归属，另一维度仍使用时保留记录。
    for (const e of scopedExisting) {
      const existingId = this.structureKey(e.id);
      if (existingId && incomingIds.has(existingId)) continue;
      if (owner.corporationId != null && e.allianceId != null) {
        e.corporationId = null;
        await this.repo.save(e);
      } else if (owner.allianceId != null && e.corporationId != null) {
        e.allianceId = null;
        await this.repo.save(e);
      } else {
        await this.repo.delete({ id: e.id });
      }
    }
    return entries.length;
  }

  /** 由过滤条件构造 TypeORM where（军团/联盟二选一） */
  private whereFor(filter: StructureFilter) {
    if (filter.corporationId != null) return { corporationId: filter.corporationId };
    if (filter.allianceId != null) return { allianceId: filter.allianceId };
    return {};
  }

  /** 批量解析星系/类型名称（由调用方填充，避免循环依赖） */
  async resolveNames(filter: StructureFilter, resolve: (ids: number[]) => Promise<Record<number, { name: string }>>) {
    const list = await this.repo.find({ where: this.whereFor(filter) });
    const systemIds = [...new Set(list.map((s) => s.systemId).filter(Boolean))] as number[];
    const typeIds = [...new Set(list.map((s) => s.typeId).filter(Boolean))] as number[];
    const [systems, types] = await Promise.all([
      systemIds.length ? resolve(systemIds) : Promise.resolve({} as Record<number, { name: string }>),
      typeIds.length ? resolve(typeIds) : Promise.resolve({} as Record<number, { name: string }>),
    ]);
    for (const s of list) {
      s.systemName = systems[s.systemId]?.name || s.systemName;
      s.typeName = types[s.typeId]?.name || s.typeName;
    }
    await this.repo.save(list);
  }

  /**
   * 回填星域/星座信息：由调用方把 systemId 解析为
   * { constellationId, regionId, regionName }（ESI 系统→星座→星域链路）。
   * 军团/联盟建筑通用。
   */
  async enrichLocations(
    filter: StructureFilter,
    resolve: (systemIds: number[]) => Promise<Record<number, { constellationId: number; regionId: number; regionName: string }>>,
  ) {
    const list = await this.repo.find({ where: this.whereFor(filter) });
    const systemIds = [...new Set(list.map((s) => s.systemId).filter(Boolean))] as number[];
    if (!systemIds.length) return;
    const map = await resolve(systemIds);
    let changed = false;
    for (const s of list) {
      const info = s.systemId != null ? map[s.systemId] : undefined;
      if (info) {
        s.constellationId = info.constellationId ?? s.constellationId;
        s.regionId = info.regionId ?? s.regionId;
        s.regionName = info.regionName ?? s.regionName;
        changed = true;
      }
    }
    if (changed) await this.repo.save(list);
  }

  async list(query: StructureQuery, actor: AccessActor) {
    const page = query.page || 1;
    const pageSize = Math.min(query.pageSize || 50, 200);
    const where = this.repo.createQueryBuilder('s');
    this.access.applyOrgColumnScope(where, await this.access.scopeFor(actor), 's.corporationId');
    if (query.corporationId) where.andWhere('s.corporationId = :cid', { cid: query.corporationId });
    if (query.allianceId) where.andWhere('s.allianceId = :aid', { aid: query.allianceId });
    if (query.systemId) where.andWhere('s.systemId = :sid', { sid: query.systemId });
    if (query.typeId) where.andWhere('s.typeId = :tid', { tid: query.typeId });
    if (query.state) where.andWhere('s.state = :state', { state: query.state });
    if (query.search) {
      where.andWhere(
        new Brackets((q) => {
          q.where('s.name LIKE :s', { s: `%${query.search}%` })
            .orWhere('s.typeName LIKE :s', { s: `%${query.search}%` })
            .orWhere('s.systemName LIKE :s', { s: `%${query.search}%` })
            .orWhere('s.regionName LIKE :s', { s: `%${query.search}%` })
            .orWhere('s.note LIKE :s', { s: `%${query.search}%` })
            .orWhere('s.id LIKE :s', { s: `%${query.search}%` });
        }),
      );
    }
    const [items, total] = await where.getManyAndCount();
    const sorted = items.sort((a, b) => Number(b.id) - Number(a.id));
    const slice = sorted.slice((page - 1) * pageSize, page * pageSize);
    const now = Date.now();
    const enriched = slice.map((s) => {
      const expiresMs = s.fuelExpiresAt ? new Date(s.fuelExpiresAt).getTime() : NaN;
      const fuelHoursLeft = Number.isFinite(expiresMs)
        ? Math.max(0, Math.ceil((expiresMs - now) / 3_600_000))
        : (s.fuelExpiresHours ?? null);
      return { ...s, fuelHoursLeft };
    });
    return { items: enriched, total, page, pageSize };
  }

  /** 按军团/联盟统计：总数、按状态、按星系、按类型 */
  async stats(corporationId?: number, allianceId?: number, actor?: AccessActor) {
    const qb = this.repo.createQueryBuilder('s');
    if (corporationId != null) qb.andWhere('s.corporationId = :cid', { cid: corporationId });
    if (allianceId != null) qb.andWhere('s.allianceId = :aid', { aid: allianceId });
    if (actor) this.access.applyOrgColumnScope(qb, await this.access.scopeFor(actor), 's.corporationId');
    const all = await qb.getMany();
    const byState: Record<string, number> = {};
    const bySystem: Record<string, { name: string; count: number }> = {};
    const byType: Record<string, { name: string; count: number }> = {};
    for (const s of all) {
      byState[s.state || 'unknown'] = (byState[s.state || 'unknown'] || 0) + 1;
      const sysKey = s.systemName || `sys ${s.systemId}`;
      bySystem[sysKey] = bySystem[sysKey] || { name: sysKey, count: 0 };
      bySystem[sysKey].count++;
      const typeKey = s.typeName || `type ${s.typeId}`;
      byType[typeKey] = byType[typeKey] || { name: typeKey, count: 0 };
      byType[typeKey].count++;
    }
    return {
      total: all.length,
      byState,
      bySystem: Object.values(bySystem).sort((a, b) => b.count - a.count),
      byType: Object.values(byType).sort((a, b) => b.count - a.count),
    };
  }

  async updateNote(id: string, note: string, actor: AccessActor) {
    const s = await this.repo.findOne({ where: { id } });
    if (!s) return null;
    // 按建筑真实归属校验（守卫只校验请求体声明的组织），避免跨组织改备注
    await this.access.assertCan(actor, s.corporationId ?? s.allianceId ?? 0, 'structure:alert');
    s.note = note;
    return this.repo.save(s);
  }

  /** 本地建筑展示名（建筑类型 @ 星系），未记录到该建筑时返回 null */
  async displayName(id: string): Promise<string | null> {
    const s = await this.repo.findOne({ where: { id } });
    if (!s) return null;
    const parts = [s.typeName, s.systemName].filter(Boolean);
    return parts.length ? parts.join(' @ ') : null;
  }
}
