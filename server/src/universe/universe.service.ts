import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { EsiService } from '../esi/esi.service';
import { UniverseName, UniverseSystem } from '../common/entities';

@Injectable()
export class UniverseService {
  private readonly logger = new Logger(UniverseService.name);
  private syncing = false;

  constructor(
    private readonly esi: EsiService,
    @InjectRepository(UniverseName) private readonly names: Repository<UniverseName>,
    @InjectRepository(UniverseSystem) private readonly systems: Repository<UniverseSystem>,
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
      const batch: UniverseName[] = [];
      for (const id of missing) {
        const item = live[id];
        if (!item?.name) continue;
        result[id] = item.name;
        batch.push(this.names.create({
          entityId: id, category: item.category, name: item.name,
        }));
      }
      if (batch.length) await this.names.save(batch, { chunk: 500 });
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
  async syncUniverse(): Promise<{ systems: number; constellations: number; regions: number; names: number }> {
    if (this.syncing) return { systems: 0, constellations: 0, regions: 0, names: 0 };
    this.syncing = true;
    try {
      const [systems, constellations, regions] = await Promise.all([
        this.esi.getAll<any>('/universe/systems/'),
        this.esi.getAll<any>('/universe/constellations/'),
        this.esi.getAll<any>('/universe/regions/'),
      ]);
      const ids = [...systems.map((s) => s.system_id), ...constellations.map((c) => c.constellation_id), ...regions.map((r) => r.region_id)];
      const live = await this.esi.resolveNames(ids);

      const constMap = new Map(constellations.map((c) => [c.constellation_id, c]));
      const sysBatch: UniverseSystem[] = systems.map((s) => {
        const c = constMap.get(s.constellation_id);
        return this.systems.create({
          systemId: s.system_id,
          name: live[s.system_id]?.name || `System ${s.system_id}`,
          constellationId: s.constellation_id ?? null,
          regionId: c?.region_id ?? null,
          security: Number(s.security ?? 0),
          stargates: JSON.stringify(s.stargates ?? []),
          planets: JSON.stringify(s.planets ?? []),
          syncedAt: new Date(),
        });
      });
      await this.systems.save(sysBatch, { chunk: 500 });

      const nameBatch: UniverseName[] = [];
      for (const [category, list, idKey] of [
        ['system', systems, 'system_id'],
        ['constellation', constellations, 'constellation_id'],
        ['region', regions, 'region_id'],
      ] as const) {
        for (const item of list as any[]) {
          const id = item[idKey];
          nameBatch.push(this.names.create({
            entityId: id, category,
            name: live[id]?.name || `#${id}`,
            meta: JSON.stringify(item),
            syncedAt: new Date(),
          }));
        }
      }
      await this.names.delete({ category: 'system' });
      await this.names.delete({ category: 'constellation' });
      await this.names.delete({ category: 'region' });
      await this.names.save(nameBatch, { chunk: 500 });
      return { systems: sysBatch.length, constellations: constellations.length, regions: regions.length, names: nameBatch.length };
    } catch (e) {
      this.logger.error(`同步 Universe 失败: ${(e as Error).message}`);
      throw e;
    } finally {
      this.syncing = false;
    }
  }

  async stats() {
    const [nameCount, systemCount] = await Promise.all([this.names.count(), this.systems.count()]);
    return { names: nameCount, systems: systemCount };
  }
}
