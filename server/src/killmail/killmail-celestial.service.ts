import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { EsiService } from '../esi/esi.service';
import { KillmailCelestial } from '../common/entities/killmail.entity';

export interface NearestCelestial {
  entityId: number;
  name: string;
  category: string;
  /** 距离（km，EVE 坐标为米） */
  distanceKm: number;
}

interface Vec3 {
  x: number;
  y: number;
  z: number;
}

/** 根据 killmail 的 victim.position 与星系内天体坐标，反推最近天体与距离 */
@Injectable()
export class KillmailCelestialService {
  private readonly logger = new Logger(KillmailCelestialService.name);
  private readonly loading = new Set<number>();

  constructor(
    private readonly esi: EsiService,
    @InjectRepository(KillmailCelestial) private readonly celestials: Repository<KillmailCelestial>,
  ) {}

  async nearest(systemId: number, position: Vec3 | null | undefined): Promise<NearestCelestial | null> {
    if (!systemId || !position) return null;
    const { x, y, z } = position;
    if (![x, y, z].every((v) => Number.isFinite(Number(v)))) return null;
    await this.ensureSystemLoaded(systemId);
    const rows = await this.celestials.find({ where: { systemId } });
    if (!rows.length) return null;
    let best: KillmailCelestial | null = null;
    let bestDist = Infinity;
    for (const row of rows) {
      const dx = Number(row.x) - Number(x);
      const dy = Number(row.y) - Number(y);
      const dz = Number(row.z) - Number(z);
      const dist = Math.sqrt(dx * dx + dy * dy + dz * dz);
      if (dist < bestDist) {
        bestDist = dist;
        best = row;
      }
    }
    if (!best) return null;
    return {
      entityId: best.entityId,
      name: best.name || `天体 #${best.entityId}`,
      category: best.category,
      distanceKm: Math.round(bestDist / 1000),
    };
  }

  /** 首次访问时按星系拉取天体坐标并永久缓存；并发请求去重 */
  private async ensureSystemLoaded(systemId: number): Promise<void> {
    const count = await this.celestials.count({ where: { systemId } });
    if (count > 0 || this.loading.has(systemId)) return;
    this.loading.add(systemId);
    try {
      const sys = await this.esi.getUniverseSystem(systemId);
      if (!sys) return;
      const targets: Array<{ id: number; category: string }> = [];
      if (sys.star_id && sys.position) {
        await this.saveOne(systemId, Number(sys.star_id), 'star', `${sys.name || `星系 #${systemId}`} · 恒星`, sys.position);
      }
      for (const p of sys.planets || []) {
        if (p.planet_id) targets.push({ id: Number(p.planet_id), category: 'planet' });
        for (const m of p.moons || []) targets.push({ id: Number(m), category: 'moon' });
      }
      for (const s of sys.stations || []) targets.push({ id: Number(s), category: 'station' });
      // 冷启动限制请求量：空间站/行星全取，月球最多取前 60 个（已覆盖绝大多数交战点）
      const picked = [
        ...targets.filter((t) => t.category !== 'moon'),
        ...targets.filter((t) => t.category === 'moon').slice(0, 60),
      ];
      for (let i = 0; i < picked.length; i += 6) {
        await Promise.all(picked.slice(i, i + 6).map((t) => this.loadOne(systemId, t.id, t.category)));
      }
    } catch (e: any) {
      this.logger.warn(`星系 ${systemId} 天体坐标初始化失败：${e?.message || e}`);
    } finally {
      this.loading.delete(systemId);
    }
  }

  private async loadOne(systemId: number, entityId: number, category: string): Promise<void> {
    try {
      const data = category === 'moon'
        ? await this.esi.getUniverseMoon(entityId)
        : category === 'station'
          ? await this.esi.getUniverseStation(entityId)
          : category === 'planet'
            ? await this.esi.getUniversePlanet(entityId)
            : null;
      if (data?.position) {
        await this.saveOne(systemId, entityId, category, data.name || null, data.position);
      }
    } catch {
      // 单个天体拉取失败不影响其余天体与距离计算
    }
  }

  private async saveOne(systemId: number, entityId: number, category: string, name: string | null, pos: Vec3): Promise<void> {
    if (!Number.isFinite(Number(pos?.x)) || !Number.isFinite(Number(pos?.y)) || !Number.isFinite(Number(pos?.z))) return;
    await this.celestials.createQueryBuilder()
      .insert()
      .into(KillmailCelestial)
      .values({
        entityId,
        systemId,
        name,
        category,
        x: Number(pos.x),
        y: Number(pos.y),
        z: Number(pos.z),
      })
      .orIgnore()
      .execute();
  }
}
