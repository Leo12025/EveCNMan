import { Injectable, Logger, Optional } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, Repository } from 'typeorm';
import { EsiService } from '../esi/esi.service';
import { NotifyService } from '../notify/notify.service';
import { UniverseName, UniverseSystem, UniverseStargate, UniverseType, UniverseGroup, UniverseCategory, UniverseTypeEffect } from '../common/entities';

/** EVE dogma 槽位 effectId → 前端展示名（顺序即优先级） */
const SLOT_EFFECTS: Array<{ effectId: number; slot: string }> = [
  { effectId: 12, slot: '高槽' }, // hiPower
  { effectId: 13, slot: '中槽' }, // medPower
  { effectId: 11, slot: '低槽' }, // loPower
  { effectId: 2663, slot: '改装件' }, // rigSlot
  { effectId: 3772, slot: '子系统' }, // subSystem
];

@Injectable()
export class UniverseService {
  private readonly logger = new Logger(UniverseService.name);
  private syncing = false;

  constructor(
    private readonly esi: EsiService,
    @InjectRepository(UniverseName) private readonly names: Repository<UniverseName>,
    @InjectRepository(UniverseSystem) private readonly systems: Repository<UniverseSystem>,
    @InjectRepository(UniverseStargate) private readonly stargates: Repository<UniverseStargate>,
    @InjectRepository(UniverseType) private readonly types: Repository<UniverseType>,
    @InjectRepository(UniverseGroup) private readonly groups: Repository<UniverseGroup>,
    @InjectRepository(UniverseCategory) private readonly categories: Repository<UniverseCategory>,
    @InjectRepository(UniverseTypeEffect) private readonly typeEffects: Repository<UniverseTypeEffect>,
    @Optional() private readonly notify?: NotifyService,
  ) {}

  /** 批量 ID → 名称：优先本地字典，缺失回源 ESI 并落库缓存 */
  async resolve(ids: number[]): Promise<Record<number, string>> {
    const unique = [...new Set(ids.filter((id) => Number.isFinite(id) && id > 0))];
    const result: Record<number, string> = {};
    if (!unique.length) return result;
    const stored = await this.names.find({ where: unique.map((id) => ({ entityId: id })) });
    const known = new Map(stored.map((n) => [n.entityId, n.name]));
    const missing: number[] = [];
    for (const id of unique) {
      if (known.has(id)) result[id] = known.get(id)!;
      else missing.push(id);
    }
    // 物品类型 ID 通常在 universe_types 字典中，universe/names 不保证返回；先查本地类型表。
    if (missing.length) {
      const typeRows = await this.types.find({
        where: { typeId: In(missing) },
        select: ['typeId', 'name'],
      });
      const typeKnown = new Set<number>();
      for (const row of typeRows) {
        if (!row?.name) continue;
        result[row.typeId] = row.name;
        typeKnown.add(row.typeId);
      }
      for (let i = missing.length - 1; i >= 0; i--) {
        if (typeKnown.has(missing[i])) missing.splice(i, 1);
      }
    }
    if (missing.length) {
      const live = await this.esi.resolveNames(missing);
      const batch: any[] = [];
      for (const id of missing) {
        const item = live[id];
        if (!item?.name) continue;
        result[id] = item.name;
        batch.push({ entityId: id, category: item.category, name: item.name, meta: null, syncedAt: new Date() });
      }
      if (batch.length) {
        for (let i = 0; i < batch.length; i += 500) {
          await this.names.createQueryBuilder().insert().into(UniverseName)
            .values(batch.slice(i, i + 500))
            .orIgnore()
            .execute();
        }
      }
    }
    return result;
  }

  /**
   * 月球名称解析：/universe/names 不支持 moon 类别，逐个走 /universe/moons/{id}。
   * 结果写入统一字典（category=moon）永久缓存；单次最多 80 个，并发 8。
   */
  async resolveMoons(ids: number[]): Promise<Record<number, string>> {
    const unique = [...new Set(ids.filter((id) => Number.isFinite(id) && id > 0))].slice(0, 80);
    const result: Record<number, string> = {};
    if (!unique.length) return result;
    const stored = await this.names.find({ where: unique.map((id) => ({ category: 'moon', entityId: id })) });
    const known = new Set<number>();
    for (const row of stored) {
      if (!row?.name) continue;
      result[row.entityId] = row.name;
      known.add(row.entityId);
    }
    const missing = unique.filter((id) => !known.has(id));
    for (let i = 0; i < missing.length; i += 8) {
      const rows = await Promise.all(missing.slice(i, i + 8).map(async (id) => {
        try {
          const moon = await this.esi.getUniverseMoon(id);
          return moon?.name ? { id, name: moon.name } : null;
        } catch {
          return null; // 失效 ID 跳过，不影响其余月球
        }
      }));
      const batch = rows
        .filter((r): r is { id: number; name: string } => r != null)
        .map((r) => ({ category: 'moon', entityId: r.id, name: r.name, meta: null, syncedAt: new Date() }));
      for (const r of rows) if (r) result[r.id] = r.name;
      if (batch.length) {
        await this.names.createQueryBuilder().insert().into(UniverseName)
          .values(batch)
          .orIgnore()
          .execute();
      }
    }
    return result;
  }

  async search(keyword: string, category?: string, limit = 30) {
    if (!keyword) return [];
    const qb = this.names.createQueryBuilder('n')
      .where('lower(n.name) LIKE lower(:kw)', { kw: `%${keyword}%` })
      .take(Math.min(Math.max(limit, 1), 100));
    if (category) qb.andWhere('n.category = :category', { category });
    return qb.getMany();
  }

  /**
   * 全局搜索：一次请求聚合 EVE 静态字典（星系/星座/区域/角色/军团/联盟）与物品类型字典。
   * 结果按 type 分组，前端命令面板直接渲染并跳转；纯本地字典查询，无外部 ESI 调用。
   */
  async globalSearch(keyword: string, limit = 8) {
    const kw = (keyword || '').trim();
    if (!kw) return [] as Array<{ type: string; id: number; name: string; meta?: any }>;
    const cap = Math.min(Math.max(limit, 1), 20);
    const like = `%${kw}%`;
    const [names, types] = await Promise.all([
      this.names.createQueryBuilder('n')
        .where('lower(n.name) LIKE lower(:kw)', { kw: like })
        .orderBy('LENGTH(n.name)', 'ASC')
        .take(cap * 3)
        .getMany(),
      this.types.createQueryBuilder('t')
        .select('t.typeId', 'typeId')
        .addSelect('t.name', 'name')
        .addSelect('t.groupId', 'groupId')
        .where('lower(t.name) LIKE lower(:kw)', { kw: like })
        .orderBy('LENGTH(t.name)', 'ASC')
        .take(cap)
        .getRawMany(),
    ]);
    // 数字 ID 精确命中：优先展示（如直接搜 30000142）
    const numeric = /^\d+$/.test(kw) ? Number(kw) : null;
    const byIdName = numeric != null
      ? await this.names.find({ where: { entityId: numeric } })
      : [];
    const byIdType = numeric != null
      ? await this.types.findOne({ where: { typeId: numeric } })
      : null;

    const seen = new Set<string>();
    const out: Array<{ type: string; id: number; name: string; meta?: any }> = [];
    const push = (type: string, id: number, name: string, meta?: any) => {
      const k = `${type}:${id}`;
      if (seen.has(k)) return;
      seen.add(k);
      out.push({ type, id, name, ...(meta ? { meta } : {}) });
    };
    // ID 精确命中优先
    for (const n of byIdName) push(n.category, Number(n.entityId), n.name);
    if (byIdType) push('type', byIdType.typeId, byIdType.name);
    // 名称模糊命中
    for (const n of names) push(n.category, Number(n.entityId), n.name);
    for (const t of types) push('type', Number(t.typeId), t.name, { groupId: t.groupId == null ? null : Number(t.groupId) });
    // 每类限条数，保持顺序
    const counts: Record<string, number> = {};
    return out.filter((r) => {
      counts[r.type] = (counts[r.type] || 0) + 1;
      return counts[r.type] <= cap;
    });
  }

  /** 同步全部星系/星座/区域字典与拓扑（ESI 公开数据，无需授权） */
  async syncUniverse(): Promise<{ systems: number; constellations: number; regions: number; names: number; stargates: number }> {
    if (this.syncing) return { systems: 0, constellations: 0, regions: 0, names: 0, stargates: 0 };
    this.syncing = true;
    try {
      // 列表端点只返回 ID 数组，需逐个拉详情（详情自带 name/security/stargates 等）
      const [systemIds, constellationIds, regionIds] = await Promise.all([
        this.esi.getAll<number>('/universe/systems/'),
        this.esi.getAll<number>('/universe/constellations/'),
        this.esi.getAll<number>('/universe/regions/'),
      ]);
      const syncedAt = new Date();

      const knownConst = new Set((await this.names.find({ where: { category: 'constellation' }, select: ['entityId'] })).map((n) => n.entityId));
      const knownRegion = new Set((await this.names.find({ where: { category: 'region' }, select: ['entityId'] })).map((n) => n.entityId));
      const constDetails = await this.fetchAll((id) => this.esi.getUniverseConstellation(id), constellationIds.filter((id) => !knownConst.has(id)));
      const regionDetails = await this.fetchAll((id) => this.esi.getUniverseRegion(id), regionIds.filter((id) => !knownRegion.has(id)));
      const storedConst = await this.names.find({ where: { category: 'constellation' } });
      const constMap = new Map<any, any>();
      for (const row of storedConst) {
        try { const o = JSON.parse(row.meta || 'null'); if (o?.region_id) constMap.set(row.entityId, o); } catch { /* ignore */ }
      }
      for (const c of constDetails) constMap.set(c.constellation_id, c);
      const nameBatch: any[] = [];
      for (const c of constDetails) {
        nameBatch.push({ entityId: c.constellation_id, category: 'constellation', name: c.name || `#${c.constellation_id}`, meta: JSON.stringify(c), syncedAt });
      }
      for (const r of regionDetails) {
        nameBatch.push({ entityId: r.region_id, category: 'region', name: r.name || `#${r.region_id}`, meta: JSON.stringify(r), syncedAt });
      }

      const knownSystems = new Set((await this.systems.find({ select: ['systemId'] })).map((s) => s.systemId));
      const pendingSystemIds = systemIds.filter((id) => !knownSystems.has(id));
      this.logger.log(`星系全量 ${systemIds.length}，已存 ${knownSystems.size}，待拉详情 ${pendingSystemIds.length}`);
      const systemDetails = await this.fetchAll((id) => this.esi.getUniverseSystem(id), pendingSystemIds);
      const sysBatch = systemDetails.map((s) => {
        const c = constMap.get(s.constellation_id);
        nameBatch.push({ entityId: s.system_id, category: 'system', name: s.name || `#${s.system_id}`, meta: JSON.stringify(s), syncedAt });
        return {
          systemId: s.system_id,
          name: s.name || `System ${s.system_id}`,
          constellationId: s.constellation_id ?? null,
          regionId: c?.region_id ?? null,
          security: Number(s.security ?? 0),
          stargates: JSON.stringify(s.stargates ?? []),
          planets: JSON.stringify([...(s.planets ?? [])].map((p: any) => p.planet_id)),
          syncedAt,
        };
      });
      for (let i = 0; i < sysBatch.length; i += 500) {
        await this.systems.createQueryBuilder().insert().into(UniverseSystem)
          .values(sysBatch.slice(i, i + 500))
          .orIgnore()
          .execute();
      }
      for (let i = 0; i < nameBatch.length; i += 500) {
        await this.names.createQueryBuilder().insert().into(UniverseName)
          .values(nameBatch.slice(i, i + 500))
          .orIgnore()
          .execute();
      }

      // 星门连接：拉详情得到 destination.system_id，落库供地图显示目的地与点击跳转
      const gateCount = await this.syncStargates();
      return { systems: sysBatch.length, constellations: constDetails.length, regions: regionDetails.length, names: nameBatch.length, stargates: gateCount };
    } catch (e) {
      this.logger.error(`同步 Universe 失败: ${(e as Error).message}`);
      throw e;
    } finally {
      this.syncing = false;
    }
  }

  /** 拉取星门目的地并落库（增量：已存在的星门跳过） */
  private async syncStargates(): Promise<number> {
    const allSystems = await this.systems.find({ select: ['systemId', 'stargates'] });
    const known = new Set((await this.stargates.find({ select: ['stargateId'] })).map((g) => g.stargateId));
    const pairs: { gate: number; system: number }[] = [];
    const seen = new Set<number>();
    for (const s of allSystems) {
      let gates: number[] = [];
      try { gates = JSON.parse(s.stargates || '[]'); } catch { /* ignore */ }
      for (const g of gates) {
        if (!known.has(g) && !seen.has(g)) { pairs.push({ gate: g, system: s.systemId }); seen.add(g); }
      }
    }
    this.logger.log(`星门全量 ${seen.size + known.size}，已存 ${known.size}，待拉 ${pairs.length}`);
    const rows: any[] = [];
    for (let i = 0; i < pairs.length; i += 15) {
      const chunk = pairs.slice(i, i + 15);
      const details = await Promise.all(chunk.map((p) => this.esi.getUniverseStargate(p.gate).catch(() => null)));
      for (const d of details) {
        if (!d?.destination?.system_id) continue;
        rows.push({
          stargateId: d.stargate_id,
          systemId: d.system_id,
          destinationSystemId: d.destination.system_id,
          destinationStargateId: d.destination.stargate_id ?? null,
          name: d.name ?? null,
        });
      }
      if (i % 600 === 0) this.logger.log(`星门同步进度 ${i}/${pairs.length}`);
    }
    for (let i = 0; i < rows.length; i += 500) {
      await this.stargates.createQueryBuilder().insert().into(UniverseStargate)
        .values(rows.slice(i, i + 500))
        .orIgnore()
        .execute();
    }
    return rows.length;
  }

  /** 同步全部物品类型/分组/类别字典（ESI 公开数据，无需授权）；force=true 时清空重建 */
  async syncItemTypes(force = false): Promise<{ types: number; groups: number; categories: number }> {
    if (this.syncing) return { types: 0, groups: 0, categories: 0 };
    this.syncing = true;
    try {
      const [categoryIds, groupIds, typeIds] = await Promise.all([
        this.esi.getAll<number>('/universe/categories/').catch((e) => {
          this.logger.warn(`物品类别列表不可用，跳过类别同步: ${(e as Error).message}`);
          return [] as number[];
        }),
        this.esi.getAll<number>('/universe/groups/').catch((e) => {
          this.logger.warn(`物品分组列表不可用，跳过分组同步: ${(e as Error).message}`);
          return [] as number[];
        }),
        this.esi.getAll<number>('/universe/types/'),
      ]);
      if (force) {
        if (categoryIds.length) await this.categories.clear();
        if (groupIds.length) await this.groups.clear();
        if (typeIds.length) await this.types.clear();
      }
      const [knownCategories, knownGroups, knownTypes] = await Promise.all([
        this.categories.find({ select: ['categoryId'] }),
        this.groups.find({ select: ['groupId'] }),
        this.types.find({ select: ['typeId'] }),
      ]);
      const categorySet = new Set(knownCategories.map((r) => r.categoryId));
      const groupSet = new Set(knownGroups.map((r) => r.groupId));
      const typeSet = new Set(knownTypes.map((r) => r.typeId));
      // 首次全量同步（或 force 清空重建）不推送新增，避免刷屏；后续增量才推送发现的新物品
      const isFirstFullSync = typeSet.size === 0;
      const newTypeIds = typeIds.filter((id) => !typeSet.has(id));
      const syncedAt = new Date();
      const categoryDetails = await this.fetchAll((id) => this.esi.getUniverseCategory(id), categoryIds.filter((id) => !categorySet.has(id)));
      const groupDetails = await this.fetchAll((id) => this.esi.getUniverseGroup(id), groupIds.filter((id) => !groupSet.has(id)));
      const typeDetails = await this.fetchTypeDetails(newTypeIds);

      const categoryRows = categoryDetails.map((c: any) => ({
        categoryId: c.category_id, name: c.name || `#${c.category_id}`, published: c.published !== false, syncedAt,
      }));
      const groupRows = groupDetails.map((g: any) => ({
        groupId: g.group_id, name: g.name || `#${g.group_id}`, categoryId: g.category_id ?? null, published: g.published !== false, syncedAt,
      }));
      const typeRows = typeDetails.map((t: any) => ({
        typeId: t.type_id, name: t.name || `#${t.type_id}`, groupId: t.group_id ?? null,
        description: t.description ?? null, volume: t.volume ?? null, mass: t.mass ?? null, radius: t.radius ?? null,
        published: t.published !== false, marketGroupId: t.market_group_id ?? null, syncedAt,
      }));

      await this.saveBatch(this.categories, UniverseCategory, categoryRows);
      await this.saveBatch(this.groups, UniverseGroup, groupRows);
      await this.saveBatch(this.types, UniverseType, typeRows);
      this.logger.log(`物品字典同步完成：types=${typeRows.length} groups=${groupRows.length} categories=${categoryRows.length}`);
      if (!isFirstFullSync && typeDetails.length) {
        await this.pushNewTypes(typeDetails);
      }
      return { types: typeRows.length, groups: groupRows.length, categories: categoryRows.length };
    } catch (e) {
      this.logger.error(`同步物品字典失败: ${(e as Error).message}`);
      throw e;
    } finally {
      this.syncing = false;
    }
  }

  private async saveBatch<T>(repo: Repository<T>, entity: new () => T, rows: any[]): Promise<void> {
    for (let i = 0; i < rows.length; i += 500) {
      await repo.createQueryBuilder().insert().into(entity).values(rows.slice(i, i + 500)).orIgnore().execute();
    }
  }

  /**
   * 新物品发现推送：每 5 个一组，超过则分组。
   * 走 NotifyService 的 new-item 事件，webhook 配置订阅该事件即可收到。
   * 推送失败不影响字典同步主线。
   */
  private async pushNewTypes(details: any[]): Promise<void> {
    if (!this.notify) return;
    const visible = details.filter((t) => t?.type_id && t.published !== false);
    const total = Math.ceil(visible.length / 5);
    for (let i = 0; i < visible.length; i += 5) {
      const group = visible.slice(i, i + 5);
      const body = group.map((t) => `· ${t.name || `#${t.type_id}`}（ID ${t.type_id}）`).join('\n');
      try {
        await this.notify.push({
          title: `新物品发现 ${i / 5 + 1}/${total}`,
          body,
          channel: 'webhook',
          event: 'new-item',
          meta: { typeIds: group.map((t) => t.type_id), count: group.length },
        });
      } catch (e) {
        this.logger.warn(`新物品推送失败: ${(e as Error).message}`);
      }
    }
  }

  /** 物品类型分页查询（名称/分组/类别筛选） */
  async listTypes(query: { q?: string; groupId?: number; categoryId?: number; published?: boolean; page?: number; pageSize?: number }) {
    const qb = this.types.createQueryBuilder('t')
      .leftJoin(UniverseGroup, 'g', 'g.groupId = t.groupId')
      .leftJoin(UniverseCategory, 'c', 'c.categoryId = g.categoryId')
      .select('t.typeId', 'typeId')
      .addSelect('t.name', 'name')
      .addSelect('t.groupId', 'groupId')
      .addSelect('g.name', 'groupName')
      .addSelect('c.categoryId', 'categoryId')
      .addSelect('c.name', 'categoryName')
      .addSelect('t.volume', 'volume')
      .addSelect('t.published', 'published')
      .orderBy('t.typeId', 'ASC');
    if (query.q) qb.andWhere('lower(t.name) LIKE lower(:kw)', { kw: `%${query.q}%` });
    if (query.groupId) qb.andWhere('t.groupId = :gid', { gid: query.groupId });
    if (query.categoryId) qb.andWhere('g.categoryId = :cid', { cid: query.categoryId });
    if (query.published !== undefined) qb.andWhere('t.published = :pub', { pub: query.published });
    const total = await qb.clone().getCount();
    const page = Math.max(1, Number(query.page) || 1);
    const pageSize = Math.min(200, Math.max(1, Number(query.pageSize) || 20));
    const rows = await qb.offset((page - 1) * pageSize).limit(pageSize).getRawMany();
    return {
      total, page, pageSize,
      items: rows.map((r) => ({
        typeId: Number(r.typeId), name: r.name,
        groupId: r.groupId == null ? null : Number(r.groupId), groupName: r.groupName ?? null,
        categoryId: r.categoryId == null ? null : Number(r.categoryId), categoryName: r.categoryName ?? null,
        volume: r.volume == null ? null : Number(r.volume), published: Boolean(r.published),
      })),
    };
  }

  /** 物品名称联想（轻量，供前端远程搜索） */
  async suggestTypes(q: string, limit = 10) {
    if (!q) return [];
    const rows = await this.types.createQueryBuilder('t')
      .select('t.typeId', 'typeId')
      .addSelect('t.name', 'name')
      .addSelect('t.groupId', 'groupId')
      .where('lower(t.name) LIKE lower(:kw)', { kw: `%${q}%` })
      .orderBy('LENGTH(t.name)', 'ASC')
      .addOrderBy('t.typeId', 'ASC')
      .limit(Math.min(Math.max(limit, 1), 20))
      .getRawMany();
    return rows.map((r) => ({ typeId: Number(r.typeId), name: r.name, groupId: r.groupId == null ? null : Number(r.groupId) }));
  }

  /**
   * 判定装备槽位：优先按 dogma effect（高/中/低/改装/子系统），
   * 无槽位 effect 的消耗品按 category/group 名称归入弹药/无人机/货舱等。
   */
  private async resolveSlot(typeId: number, categoryName: string | null, groupName: string | null): Promise<string> {
    const effectIds = SLOT_EFFECTS.map((s) => s.effectId);
    const typeEffects = await this.typeEffects.find({
      where: { typeId, effectId: In(effectIds) },
      select: ['effectId'],
    });
    const hit = new Set(typeEffects.map((r) => r.effectId));
    for (const s of SLOT_EFFECTS) if (hit.has(s.effectId)) return s.slot;

    const cat = categoryName || '';
    const grp = groupName || '';
    if (cat.includes('弹药') || grp.includes('弹药')) return '弹药';
    if (cat.includes('无人机') || grp.includes('无人机') || cat.includes('舰载机') || grp.includes('舰载机')) return '无人机';
    if (cat.includes('商品') || cat.includes('资源') || cat.includes('蓝图') || cat.includes('行星')) return '货舱';
    return '其他';
  }

  async getType(typeId: number) {
    const t = await this.types.findOne({ where: { typeId } });
    if (!t) return null;
    const group = t.groupId ? await this.groups.findOne({ where: { groupId: t.groupId } }) : null;
    const category = group?.categoryId ? await this.categories.findOne({ where: { categoryId: group.categoryId } }) : null;
    const categoryName = category?.name ?? null;
    const groupName = group?.name ?? null;
    const slot = await this.resolveSlot(typeId, categoryName, groupName);
    return { ...t, groupName, categoryId: category?.categoryId ?? null, categoryName, slot };
  }

  listGroups() {
    return this.groups.find({ order: { name: 'ASC' } });
  }

  listCategories() {
    return this.categories.find({ order: { name: 'ASC' } });
  }

  async stats() {
    const [nameCount, systemCount, stargateCount, typeCount, groupCount, categoryCount] = await Promise.all([
      this.names.count(), this.systems.count(), this.stargates.count(),
      this.types.count(), this.groups.count(), this.categories.count(),
    ]);
    return { names: nameCount, systems: systemCount, stargates: stargateCount, types: typeCount, groups: groupCount, categories: categoryCount };
  }

  /** 高并发拉取物品类型详情（走 ESI 专用直连通道，不受全局 3 并发闸门限制） */
  private async fetchTypeDetails(ids: number[]): Promise<any[]> {
    const out: any[] = [];
    const queue = [...ids];
    const concurrency = 20;
    let done = 0;
    const worker = async () => {
      while (queue.length) {
        const id = queue.shift()!;
        try {
          const t = await this.esi.getUniverseTypeDirect(id);
          if (t?.type_id) out.push(t);
        } catch {
          // 失效或未发布 ID 返回 404，跳过即可；后续增量同步会重试
        }
        if (++done % 5000 === 0) this.logger.log(`物品类型详情进度 ${done}/${ids.length}`);
      }
    };
    await Promise.all(Array.from({ length: concurrency }, worker));
    return out;
  }

  /** 限并发批量拉取详情，出错的 ID 跳过 */
  private async fetchAll<T>(fn: (id: number) => Promise<T>, ids: number[]): Promise<T[]> {
    const out: T[] = [];
    const concurrency = 15;
    for (let i = 0; i < ids.length; i += concurrency) {
      const chunk = ids.slice(i, i + concurrency);
      const results = await Promise.all(chunk.map((id) => fn(id).catch(() => null)));
      for (const r of results) if (r) out.push(r);
      if (i % 300 === 0) this.logger.log(`Universe 同步进度 ${i}/${ids.length}`);
    }
    return out;
  }
}
