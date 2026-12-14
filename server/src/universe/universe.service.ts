import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { EsiService } from '../esi/esi.service';
import { UniverseName, UniverseSystem, UniverseStargate } from '../common/entities';

@Injectable()
export class UniverseService {
  private readonly logger = new Logger(UniverseService.name);
  private syncing = false;

  constructor(
    private readonly esi: EsiService,
    @InjectRepository(UniverseName) private readonly names: Repository<UniverseName>,
    @InjectRepository(UniverseSystem) private readonly systems: Repository<UniverseSystem>,
    @InjectRepository(UniverseStargate) private readonly stargates: Repository<UniverseStargate>,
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

  async search(keyword: string, category?: string, limit = 30) {
    if (!keyword) return [];
    const qb = this.names.createQueryBuilder('n')
      .where('lower(n.name) LIKE lower(:kw)', { kw: `%${keyword}%` })
      .take(Math.min(Math.max(limit, 1), 100));
    if (category) qb.andWhere('n.category = :category', { category });
    return qb.getMany();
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

  async stats() {
    const [nameCount, systemCount, stargateCount] = await Promise.all([
      this.names.count(), this.systems.count(), this.stargates.count(),
    ]);
    return { names: nameCount, systems: systemCount, stargates: stargateCount };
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
