import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { EsiService } from '../esi/esi.service';
import { UniverseName, UniverseSystem } from '../common/entities';

@Injectable()
export class MapService {
  constructor(
    private readonly esi: EsiService,
    @InjectRepository(UniverseSystem) private readonly systems: Repository<UniverseSystem>,
    @InjectRepository(UniverseName) private readonly names: Repository<UniverseName>,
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
      regions: rows.filter((r) => r.category === 'region').map((r) => ({ id: r.entityId, name: r.name })),
      constellations: rows.filter((r) => r.category === 'constellation').map((r) => ({ id: r.entityId, name: r.name, meta: this.parse(r.meta) })),
    };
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
    const [sovereignty, kills, jumps] = await Promise.all([
      this.esi.getSovereigntyMap(),
      this.esi.getUniverseSystemKills(),
      this.esi.getUniverseSystemJumps(),
    ]);
    const sov = sovereignty.find((s: any) => s.solar_system_id === systemId);
    const kill = kills.find((k: any) => k.system_id === systemId);
    const jump = jumps.find((j: any) => j.system_id === systemId);
    return {
      id: sys.systemId,
      name: sys.name,
      security: sys.security,
      constellationId: sys.constellationId,
      regionId: sys.regionId,
      stargates: this.parse(sys.stargates),
      planets: this.parse(sys.planets),
      sovereignty: sov ? {
        allianceId: sov.alliance_id ?? null,
        corporationId: sov.corporation_id ?? null,
        factionId: sov.faction_id ?? null,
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
}
