/**
 * 星座级聚合图：把「区域 → 星座 → 星系」层级树与层级字典转换为
 * 星图可直接渲染的星座节点 + 跨星座星门连线，用于全星系/星域范围下钻。
 *
 * 数据来源均为现有接口（tree / hierarchy），不依赖后端新增端点：
 * - hierarchy 的星座 meta.position 提供星座真实坐标
 * - tree 的星系 stargates 提供星门目的地，用于统计星座间连接
 */

export interface StarmapNode {
  id: number;
  name: string;
  security: number;
  x: number;
  y: number;
  z: number;
  regionId: number | null;
  constellationId: number | null;
  boundary?: boolean;
  kind?: 'system' | 'constellation';
  systemCount?: number;
  [k: string]: any;
}

export interface StarmapLink {
  source: number;
  target: number;
  stargateId?: number;
  targetName?: string;
  boundary?: boolean;
  count?: number;
  [k: string]: any;
}

interface SystemInfo {
  constellationId: number | null;
  regionId: number | null;
  security: number;
  name: string;
}

interface ConstellationMeta {
  name: string;
  regionId: number | null;
  position?: { x: number; y: number; z: number };
  systems: number[];
}

function parseMeta(meta: any): any {
  if (!meta) return {};
  if (typeof meta === 'object') return meta;
  try { return JSON.parse(meta) || {}; } catch { return {}; }
}

function toPosition(v: any): { x: number; y: number; z: number } | undefined {
  if (!v) return undefined;
  const x = Number(v.x);
  const y = Number(v.y);
  const z = Number(v.z);
  return Number.isFinite(x) && Number.isFinite(y) && Number.isFinite(z) ? { x, y, z } : undefined;
}

/** 收集层级树中的星系索引（安全等级/所属星座/区域） */
function collectSystems(tree: any[]): Map<number, SystemInfo> {
  const result = new Map<number, SystemInfo>();
  for (const region of tree || []) {
    for (const constellation of region?.children || []) {
      for (const system of constellation?.children || []) {
        const id = Number(system?.id);
        if (!Number.isFinite(id)) continue;
        result.set(id, {
          constellationId: constellation?.id ?? null,
          regionId: region?.id ?? null,
          security: Number(system?.security) || 0,
          name: system?.name || `#${id}`,
        });
      }
    }
  }
  return result;
}

/** 合并层级字典与层级树中的星座信息 */
function collectConstellations(tree: any[], hierarchy: any): Map<number, ConstellationMeta> {
  const result = new Map<number, ConstellationMeta>();
  for (const entry of hierarchy?.constellations || []) {
    const id = Number(entry?.id);
    if (!Number.isFinite(id)) continue;
    const meta = parseMeta(entry.meta);
    result.set(id, {
      name: entry.name || meta.name || `#${id}`,
      regionId: meta.region_id ?? entry.regionId ?? null,
      position: toPosition(meta.position),
      systems: Array.isArray(meta.systems) ? meta.systems.map(Number).filter((n: number) => Number.isFinite(n)) : [],
    });
  }
  for (const region of tree || []) {
    for (const constellation of region?.children || []) {
      const id = Number(constellation?.id);
      if (!Number.isFinite(id)) continue;
      const existing = result.get(id);
      const systemIds = (constellation?.children || []).map((s: any) => Number(s?.id)).filter((n: number) => Number.isFinite(n));
      if (existing) {
        if (!existing.systems.length) existing.systems = systemIds;
        if (!existing.regionId) existing.regionId = region?.id ?? null;
      } else {
        result.set(id, { name: constellation?.name || `#${id}`, regionId: region?.id ?? null, systems: systemIds });
      }
    }
  }
  return result;
}

/**
 * 构建星座级聚合图。
 * 坐标按全部星座的包围盒归一化到 [-1000, 1000]，与其他视图的坐标约定一致。
 */
export function buildConstellationGraph(tree: any[], hierarchy: any): { nodes: StarmapNode[]; links: StarmapLink[] } {
  const systems = collectSystems(tree);
  const constellations = collectConstellations(tree, hierarchy);
  if (!constellations.size) return { nodes: [], links: [] };

  const systemToConstellation = new Map<number, number>();
  for (const [constellationId, meta] of constellations) {
    for (const systemId of meta.systems) systemToConstellation.set(systemId, constellationId);
  }
  for (const [systemId, info] of systems) {
    if (info.constellationId != null) systemToConstellation.set(systemId, info.constellationId);
  }

  const positions = [...constellations.values()].map((c) => c.position).filter(Boolean) as Array<{ x: number; y: number; z: number }>;
  const min = positions.length ? {
    x: Math.min(...positions.map((p) => p.x)),
    y: Math.min(...positions.map((p) => p.y)),
    z: Math.min(...positions.map((p) => p.z)),
  } : { x: 0, y: 0, z: 0 };
  const max = positions.length ? {
    x: Math.max(...positions.map((p) => p.x)),
    y: Math.max(...positions.map((p) => p.y)),
    z: Math.max(...positions.map((p) => p.z)),
  } : { x: 1, y: 1, z: 1 };
  const span = (axis: 'x' | 'y' | 'z') => max[axis] - min[axis] || 1;
  const norm = (v: number, axis: 'x' | 'y' | 'z') => Number((((v - min[axis]) / span(axis)) * 2000 - 1000).toFixed(2));

  const nodes: StarmapNode[] = [];
  for (const [id, meta] of constellations) {
    const securities = meta.systems.map((sid) => systems.get(sid)?.security).filter((v): v is number => typeof v === 'number');
    const security = securities.length ? securities.reduce((a, b) => a + b, 0) / securities.length : 0;
    const p = meta.position;
    nodes.push({
      id,
      name: meta.name,
      kind: 'constellation',
      regionId: meta.regionId,
      constellationId: null,
      security: Number(security.toFixed(3)),
      systemCount: meta.systems.length,
      x: p ? norm(p.x, 'x') : 0,
      y: p ? norm(p.y, 'y') : 0,
      z: p ? norm(p.z, 'z') : 0,
      boundary: false,
    });
  }

  // 跨星座星门：按星座对聚合，避免上千条重复连线
  const pairs = new Map<string, { source: number; target: number; count: number; stargateId?: number }>();
  for (const region of tree || []) {
    for (const constellation of region?.children || []) {
      for (const system of constellation?.children || []) {
        const sourceId = Number(system?.id);
        const sourceConstellation = systemToConstellation.get(sourceId);
        if (sourceConstellation == null) continue;
        for (const gate of system?.stargates || []) {
          const destinationId = Number(gate?.destinationSystemId ?? gate?.destinationSystem);
          if (!Number.isFinite(destinationId)) continue;
          const targetConstellation = systemToConstellation.get(destinationId);
          if (targetConstellation == null || targetConstellation === sourceConstellation) continue;
          const key = Math.min(sourceConstellation, targetConstellation) + '-' + Math.max(sourceConstellation, targetConstellation);
          const existing = pairs.get(key);
          if (existing) existing.count += 1;
          else pairs.set(key, { source: sourceConstellation, target: targetConstellation, count: 1, stargateId: gate?.stargateId });
        }
      }
    }
  }
  const nameById = new Map(nodes.map((n) => [n.id, n.name]));
  const links: StarmapLink[] = [...pairs.values()].map((p) => ({
    source: p.source,
    target: p.target,
    count: p.count,
    stargateId: p.stargateId,
    targetName: nameById.get(p.target) || `#${p.target}`,
    boundary: false,
  }));

  return { nodes, links };
}

/** 按区域过滤聚合图；仅保留两端都在该区域内的连线 */
export function filterConstellationGraph(
  graph: { nodes: StarmapNode[]; links: StarmapLink[] },
  regionId: number | null | undefined,
): { nodes: StarmapNode[]; links: StarmapLink[] } {
  if (!regionId) return graph;
  const allowed = new Set(graph.nodes.filter((n) => n.regionId === regionId).map((n) => n.id));
  return {
    nodes: graph.nodes.filter((n) => allowed.has(n.id)),
    links: graph.links.filter((l) => allowed.has(l.source) && allowed.has(l.target)),
  };
}
