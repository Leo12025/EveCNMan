import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { EsiService } from '../esi/esi.service';
import { UniverseName, UniverseSystem, UniverseStargate } from '../common/entities';

@Injectable()
export class MapService {
  /** 主权地图短时缓存：graph 每次渲染都要用，避免重复打 ESI */
  private sovCache: { at: number; rows: any[]; names: Record<number, string> } | null = null;

  constructor(
    private readonly esi: EsiService,
    @InjectRepository(UniverseSystem) private readonly systems: Repository<UniverseSystem>,
    @InjectRepository(UniverseName) private readonly names: Repository<UniverseName>,
    @InjectRepository(UniverseStargate) private readonly stargates: Repository<UniverseStargate>,
  ) {}

  /** 完整星系拓扑（含名称、安全等级、星门、行星、所属星座/区域） */
  async topology() {
    const rows = await this.systems.find();
    return rows.map((r) => ({
      id: r.systemId,
      name: r.name,
      security: r.security,
      constellationId: r.constellationId,
      regionId: r.regionId,
      stargates: this.parse(r.stargates),
      planets: this.parse(r.planets),
    }));
  }

  /** 区域/星座层级字典 */
  async hierarchy() {
    const rows = await this.names.find({ where: [{ category: 'region' }, { category: 'constellation' }] });
    return {
      regions: rows.filter((r) => r.category === 'region').map((r) => ({ id: r.entityId, name: r.name, meta: this.parseObject(r.meta) })),
      constellations: rows.filter((r) => r.category === 'constellation').map((r) => ({ id: r.entityId, name: r.name, meta: this.parseObject(r.meta) })),
    };
  }

  /** 主权快照（5 分钟缓存）：星系 → 势力归属及拥有者名称 */
  private async sovereigntySnapshot() {
    const now = Date.now();
    if (this.sovCache && now - this.sovCache.at < 5 * 60_000) return this.sovCache;
    const rows: any[] = await this.esi.getSovereigntyMap().catch(() => []);
    const ownerIds = [...new Set(rows.flatMap((s: any) => [s.alliance_id, s.corporation_id].filter(Boolean)))] as number[];
    const names = ownerIds.length ? await this.esi.resolveNames(ownerIds).catch(() => ({})) : {};
    this.sovCache = { at: now, rows, names: names as Record<number, string> };
    return this.sovCache;
  }

  /**
   * 可视化图数据：节点（含三维真实坐标）+ 星门连线，支持按区域/星座下钻。
   * 坐标归一化到 [-1000,1000]，供 2D 平面布局与 3D 视图共用。
   */
  async graph(regionId?: number, constellationId?: number, systemIds?: number[]) {
    const [allSystems, gates, nameRows, sov] = await Promise.all([
      this.systems.find(),
      this.stargates.find(),
      this.names.find({ where: { category: 'system' } }),
      this.sovereigntySnapshot(),
    ]);
    const sovMap = new Map(sov.rows.map((s: any) => [s.solar_system_id, s]));
    const sysMap = new Map(allSystems.map((s) => [s.systemId, s]));
    const nameMap = new Map(nameRows.map((n) => [n.entityId, n.name]));
    const posMap = new Map<number, { x: number; y: number; z: number }>();
    for (const n of nameRows) {
      try {
        const o = JSON.parse(n.meta || 'null');
        if (o?.position) posMap.set(n.entityId, o.position);
      } catch { /* ignore */ }
    }

    // 选择节点集：显式星系集合（路线/搜索）优先，否则按区域/星座筛选
    let scoped = allSystems.filter((s) =>
      (regionId ? s.regionId === regionId : true) &&
      (constellationId ? s.constellationId === constellationId : true),
    );
    if (systemIds?.length) {
      scoped = systemIds.map((id) => sysMap.get(id)).filter(Boolean) as typeof allSystems;
    }
    // 防止「全部区域」一次性渲染 8590 节点卡死：无筛选时限制为高安核心区样本
    const unlimited = !!systemIds?.length || !!regionId || !!constellationId;
    const truncated = !unlimited && scoped.length > 1200;
    if (truncated) scoped = scoped.slice(0, 1200);

    const scopedIds = new Set(scoped.map((s) => s.systemId));
    // 边界星门：一端在当前视图内，另一端在外部（跨星域连接指引）
    const boundaryIds = new Set<number>();
    for (const g of gates) {
      if (scopedIds.has(g.systemId) && !scopedIds.has(g.destinationSystemId)) boundaryIds.add(g.destinationSystemId);
    }
    const viewIds = [...scopedIds, ...boundaryIds];
    const rawPos = viewIds.map((id) => posMap.get(id)).filter(Boolean) as { x: number; y: number; z: number }[];
    const min = { x: Math.min(...rawPos.map((p) => p.x)), y: Math.min(...rawPos.map((p) => p.y)), z: Math.min(...rawPos.map((p) => p.z)) };
    const max = { x: Math.max(...rawPos.map((p) => p.x)), y: Math.max(...rawPos.map((p) => p.y)), z: Math.max(...rawPos.map((p) => p.z)) };
    const span = (k: 'x' | 'y' | 'z') => (max[k] - min[k]) || 1;
    const norm = (v: number, k: 'x' | 'y' | 'z') => Number((((v - min[k]) / span(k)) * 2000 - 1000).toFixed(2));

    const makeNode = (id: number, boundary: boolean) => {
      const s = sysMap.get(id);
      const p = posMap.get(id);
      const rawSov: any = sovMap.get(id);
      const ownerId = rawSov ? (rawSov.alliance_id ?? rawSov.corporation_id) : null;
      return {
        id,
        name: nameMap.get(id) || s?.name || `#${id}`,
        security: s?.security ?? 0,
        regionId: s?.regionId ?? null,
        constellationId: s?.constellationId ?? null,
        sovereignty: rawSov ? {
          allianceId: rawSov.alliance_id ?? null,
          corporationId: rawSov.corporation_id ?? null,
          factionId: rawSov.faction_id ?? null,
          ownerId,
          ownerName: ownerId ? (sov.names[ownerId] || `#${ownerId}`) : null,
        } : null,
        boundary,
        x: p ? norm(p.x, 'x') : 0,
        y: p ? norm(p.y, 'y') : 0,
        z: p ? norm(p.z, 'z') : 0,
      };
    };
    const nodes = [
      ...scoped.map((s) => makeNode(s.systemId, false)),
      ...[...boundaryIds].map((id) => makeNode(id, true)),
    ];
    // 连线含星门 ID 与目的地名称：支持悬停指引和点击跳转
    const links = gates
      .filter((g) => scopedIds.has(g.systemId))
      .map((g) => ({
        source: g.systemId,
        target: g.destinationSystemId,
        stargateId: g.stargateId,
        targetName: nameMap.get(g.destinationSystemId) || `#${g.destinationSystemId}`,
        boundary: !scopedIds.has(g.destinationSystemId),
      }));
    return { nodes, links, truncated, total: allSystems.length };
  }

  /**
   * 交通规划：起点 → 途径点... → 终点，规避指定星系。
   * 分段调用 ESI route（每段支持 avoid），拼接成完整路径；跨星域由 ESI 自动计算。
   */
  async planRoute(origin: number, destination: number, via: number[] = [], avoid: number[] = []) {
    if (!origin || !destination) return { path: [], segments: [], error: '缺少起点或终点' };
    const points = [origin, ...via.filter((n) => Number.isFinite(n) && n > 0), destination];
    const away = new Set(avoid.filter((n) => Number.isFinite(n) && n > 0));
    away.delete(origin); away.delete(destination);
    const segments: Array<{ from: number; to: number; path: number[] }> = [];
    const full: number[] = [];
    for (let i = 0; i < points.length - 1; i++) {
      const from = points[i];
      const to = points[i + 1];
      if (from === to) continue;
      let path: number[] = [];
      try { path = await this.esi.getRoute(from, to, 'shortest', [...away]); }
      catch { path = []; }
      segments.push({ from, to, path });
      if (!path.length) return { path: [], segments, error: `第 ${i + 1} 段（${from} → ${to}）无可用航线` };
      for (const id of path) if (full[full.length - 1] !== id) full.push(id);
    }
    // 途经点与规避点名称
    const nameIds = [...new Set([...full, ...away])];
    const names = nameIds.length ? await this.universeResolve(nameIds) : {};
    return {
      path: full,
      segments,
      avoid: [...away],
      names,
      length: full.length,
    };
  }

  /**
   * 完整层级树：区域 → 星座 → 星系。
   * 每个星系带安全等级、主权（中文名）、星门连接（目的地星系 ID + 名称，供点击跳转）。
   */
  async hierarchyTree() {
    const [systems, allGates, sovRows] = await Promise.all([
      this.systems.find(),
      this.stargates.find(),
      this.esi.getSovereigntyMap().catch(() => []),
    ]);
    const [regionNames, constellationNames, systemNames, orgNames] = await Promise.all([
      this.names.find({ where: { category: 'region' } }),
      this.names.find({ where: { category: 'constellation' } }),
      this.names.find({ where: { category: 'system' } }),
      this.esi.resolveNames([...new Set(sovRows.flatMap((s: any) => [s.alliance_id, s.corporation_id].filter(Boolean)))]).catch(() => ({})),
    ]);
    const regMap = new Map(regionNames.map((n) => [n.entityId, n.name]));
    const conMap = new Map(constellationNames.map((n) => [n.entityId, n.name]));
    const sysNameMap = new Map(systemNames.map((n) => [n.entityId, n.name]));
    const sovMap = new Map(sovRows.map((s: any) => [s.solar_system_id, s]));
    const gatesBySystem = new Map<number, any[]>();
    for (const g of allGates) {
      if (!gatesBySystem.has(g.systemId)) gatesBySystem.set(g.systemId, []);
      gatesBySystem.get(g.systemId)!.push({
        stargateId: g.stargateId,
        destinationSystemId: g.destinationSystemId,
        destinationName: sysNameMap.get(g.destinationSystemId) || `#${g.destinationSystemId}`,
      });
    }
    const tree = new Map<number, { id: number; name: string; regions: Map<number, any> }>();
    for (const s of systems) {
      const regionId = s.regionId ?? 0;
      const constellationId = s.constellationId ?? 0;
      if (!tree.has(regionId)) tree.set(regionId, { id: regionId, name: regMap.get(regionId) || `区域 ${regionId}`, regions: new Map() });
      const region = tree.get(regionId)!;
      if (!region.regions.has(constellationId)) {
        region.regions.set(constellationId, { id: constellationId, name: conMap.get(constellationId) || `星座 ${constellationId}`, systems: [] });
      }
      const sov: any = sovMap.get(s.systemId);
      const ownerId = sov?.alliance_id ?? sov?.corporation_id;
      region.regions.get(constellationId).systems.push({
        id: s.systemId,
        name: s.name,
        security: s.security,
        stargates: gatesBySystem.get(s.systemId) || [],
        sovereignty: sov ? {
          allianceId: sov.alliance_id ?? null,
          corporationId: sov.corporation_id ?? null,
          factionId: sov.faction_id ?? null,
          ownerName: ownerId ? (orgNames[ownerId]?.name || `#${ownerId}`) : null,
        } : null,
      });
    }
    return [...tree.values()].map((r) => ({
      id: r.id,
      name: r.name,
      constellations: [...r.regions.values()].map((c) => ({ id: c.id, name: c.name, systems: c.systems })),
    })).sort((a, b) => a.name.localeCompare(b.name, 'zh'));
  }

  /** 主权地图：星系 → 占领联盟/军团 */
  async sovereignty() {
    const rows = await this.esi.getSovereigntyMap();
    return rows.map((r: any) => ({
      systemId: r.solar_system_id,
      allianceId: r.alliance_id ?? null,
      corporationId: r.corporation_id ?? null,
      factionId: r.faction_id ?? null,
    }));
  }

  /** 星系击杀/跃迁统计（近 24h，公开数据） */
  async activity() {
    const [kills, jumps] = await Promise.all([
      this.esi.getUniverseSystemKills(),
      this.esi.getUniverseSystemJumps(),
    ]);
    const jumpMap = new Map(jumps.map((j: any) => [j.system_id, j.jump_count]));
    return kills.map((k: any) => ({
      systemId: k.system_id,
      kills: k.npc_kills ?? 0,
      podKills: k.pod_kills ?? 0,
      shipKills: k.ship_kills ?? 0,
      jumps: jumpMap.get(k.system_id) ?? 0,
    }));
  }

  /** 最短航线（经星门）；返回路径上的星系 ID 序列 */
  async route(origin: number, destination: number, flag = 'shortest') {
    return this.esi.getRoute(origin, destination, flag);
  }

  /** 星系详情：本地拓扑 + 实时主权 + 活动 + 名称 */
  async detail(systemId: number) {
    const sys = await this.systems.findOne({ where: { systemId } });
    if (!sys) return null;
    const [sovereignty, kills, jumps, gates] = await Promise.all([
      this.esi.getSovereigntyMap().catch(() => []),
      this.esi.getUniverseSystemKills().catch(() => []),
      this.esi.getUniverseSystemJumps().catch(() => []),
      this.stargates.find({ where: { systemId } }),
    ]);
    const sov = sovereignty.find((s: any) => s.solar_system_id === systemId);
    const kill = kills.find((k: any) => k.system_id === systemId);
    const jump = jumps.find((j: any) => j.system_id === systemId);
    const destIds = gates.map((g) => g.destinationSystemId);
    const destNames = destIds.length ? await this.universeResolve(destIds) : {};
    const ownerId = sov?.alliance_id ?? sov?.corporation_id;
    const ownerName = ownerId ? (await this.universeResolve([ownerId]))[ownerId] || null : null;
    return {
      id: sys.systemId,
      name: sys.name,
      security: sys.security,
      constellationId: sys.constellationId,
      regionId: sys.regionId,
      stargates: gates.map((g) => ({
        stargateId: g.stargateId,
        destinationSystemId: g.destinationSystemId,
        destinationName: destNames[g.destinationSystemId] || `#${g.destinationSystemId}`,
      })),
      planets: this.parse(sys.planets),
      sovereignty: sov ? {
        allianceId: sov.alliance_id ?? null,
        corporationId: sov.corporation_id ?? null,
        factionId: sov.faction_id ?? null,
        ownerName,
      } : null,
      activity: kill ? {
        kills: kill.npc_kills ?? 0, podKills: kill.pod_kills ?? 0,
        shipKills: kill.ship_kills ?? 0, jumps: jump?.jump_count ?? 0,
      } : null,
    };
  }

  private parse(v: string | null): any[] {
    if (!v) return [];
    try { const r = JSON.parse(v); return Array.isArray(r) ? r : []; } catch { return []; }
  }

  /** 解析字典中的对象型 meta（星座/区域含 position、systems 等字段） */
  private parseObject(v: string | null): Record<string, any> {
    if (!v) return {};
    try { const r = JSON.parse(v); return r && typeof r === 'object' && !Array.isArray(r) ? r : {}; } catch { return {}; }
  }

  /** 本地字典优先的名称解析（缺失回源 ESI） */
  private async universeResolve(ids: number[]): Promise<Record<number, string>> {
    const unique = [...new Set(ids.filter((n) => Number.isFinite(n) && n > 0))];
    if (!unique.length) return {};
    const result: Record<number, string> = {};
    const stored = await this.names.find({ where: unique.map((id) => ({ entityId: id })) });
    const known = new Map(stored.map((n) => [n.entityId, n.name]));
    const missing: number[] = [];
    for (const id of unique) {
      if (known.has(id)) result[id] = known.get(id)!;
      else missing.push(id);
    }
    if (missing.length) {
      const live = await this.esi.resolveNames(missing).catch(() => ({}));
      for (const id of missing) if (live[id]?.name) result[id] = live[id].name;
    }
    return result;
  }
}
