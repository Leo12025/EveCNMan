import { ForbiddenException, Injectable, Logger, Optional } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, In, IsNull, Like, Not, Repository } from 'typeorm';
import { EveAccount } from '../common/entities/eve-account.entity';
import { EveAccountToken } from '../common/entities/eve-account-token.entity';
import { Organization, OrgType } from '../common/entities/organization.entity';
import { Membership } from '../common/entities/membership.entity';
import { Asset } from '../common/entities/asset.entity';
import { TaxRecord } from '../common/entities/tax-record.entity';
import { SyncLog } from '../common/entities/sync-log.entity';
import { WalletJournal } from '../common/entities/wallet-journal.entity';
import { WalletBalance } from '../common/entities/wallet-balance.entity';
import { CharacterSnapshot } from '../common/entities/character-snapshot.entity';
import { Structure } from '../common/entities/structure.entity';
import { StructureAlert } from '../structures/structure-alert.entity';
import { AssetLog } from '../assets/asset-log.entity';
import { MaterialNeed } from '../assets/material-need.entity';
import { SrpClaim } from '../srp/srp.entity';
import { SrpRule } from '../srp/srp-rule.entity';
import { Fleet } from '../fleet/fleet.entity';
import { FleetSignup } from '../fleet/fleet-signup.entity';
import { Expense } from '../finance/expense.entity';
import { Payout } from '../finance/payout.entity';
import { Diplomacy } from '../diplomacy/diplomacy.entity';
import { Transfer } from '../diplomacy/transfer.entity';
import { IndustryJob } from '../industry/job.entity';
import { MiningLedger } from '../industry/mining-ledger.entity';
import { MarketOrder } from '../market/order.entity';
import { EsiRecord } from '../common/entities/esi-record.entity';
import { CharacterSkill, CharacterSkillQueue } from '../common/entities/skill.entity';
import { UniverseType, UniverseGroup } from '../common/entities/universe.entity';
import { Recruit } from '../members/recruit.entity';
import { RecruitGate } from '../members/recruit-gate.entity';
import { MembersService } from '../members/members.service';
import { EsiService } from './esi.service';
import { EsiTokenService } from './esi-token.service';
import {
  isInsufficientScopeError,
  missingScopeException,
  missingScopes,
  postRefreshFailureException,
  refreshFailureException,
  describeRefreshFailure,
} from './esi-auth-error';
import { StructuresService } from '../structures/structures.service';
import { NotifyService } from '../notify/notify.service';
import { ContractsService } from '../contracts/contracts.service';
import { mockCorporationMembers, mockCorporationAssets, mockTaxRecords, mockCorporationStructures, mockStructureNames, mockSystemCosmic, mockAllianceStructures, CORPS, ALLIANCES } from './mock-data';

const TAX_REF_TYPES = ['player_tax', 'player_donation'];

/** 是否已存在真实 ESI 授权绑定的账号（决定是否可走真实 ESI；无则回退演示数据） */
/** 国服官方 scope；CHAR_ASSETS/CORP_ASSETS 仅作旧 token 兼容标记，官方 v1.19 已无对应 scope 与路由 */
export const ESI_SCOPES = {
  CHAR_WALLET: 'esi-wallet.read_character_wallet.v1',
  CHAR_SKILLS: 'esi-skills.read_skills.v1',
  CHAR_SKILLQUEUE: 'esi-skills.read_skillqueue.v1',
  CHAR_LOCATION: 'esi-location.read_location.v1',
  CHAR_ONLINE: 'esi-location.read_online.v1',
  CHAR_SHIP: 'esi-location.read_ship_type.v1',
  CHAR_ASSETS: 'esi-assets.read_assets.v1',
  CHAR_CLONES: 'esi-clones.read_clones.v1',
  CHAR_LOYALTY: 'esi-characters.read_loyalty.v1',
  CHAR_BLUEPRINTS: 'esi-characters.read_blueprints.v1',
  CHAR_INDUSTRY: 'esi-industry.read_character_jobs.v1',
  CHAR_CORP_ROLES: 'esi-characters.read_corporation_roles.v1',
  CHAR_CONTACTS: 'esi-characters.read_contacts.v1',
  CORP_MEMBERS: 'esi-corporations.read_corporation_membership.v1',
  CORP_TRACKING: 'esi-corporations.track_members.v1',
  CORP_ROLES: 'esi-corporations.read_corporation_membership.v1',
  CORP_WALLETS: 'esi-wallet.read_corporation_wallets.v1',
  CORP_ASSETS: 'esi-assets.read_corporation_assets.v1',
  CORP_BLUEPRINTS: 'esi-corporations.read_blueprints.v1',
  CORP_STRUCTURES: 'esi-corporations.read_structures.v1',
  CORP_DIVISIONS: 'esi-corporations.read_divisions.v1',
  CORP_INDUSTRY: 'esi-industry.read_corporation_jobs.v1',
  CORP_CONTACTS: 'esi-corporations.read_contacts.v1',
  ALLIANCE_CONTACTS: 'esi-alliances.read_contacts.v1',
  // A/B/C 新增领域
  CHAR_MAIL: 'esi-mail.read_mail.v1',
  CHAR_MINING: 'esi-industry.read_character_mining.v1',
  CHAR_CONTRACTS: 'esi-contracts.read_character_contracts.v1',
  CHAR_ORDERS: 'esi-markets.read_character_orders.v1',
  CHAR_CALENDAR: 'esi-calendar.read_calendar_events.v1',
  CHAR_NOTIFICATIONS: 'esi-characters.read_notifications.v1',
  CHAR_FW_STATS: 'esi-characters.read_fw_stats.v1',
  CHAR_STANDINGS: 'esi-characters.read_standings.v1',
  CHAR_MEDALS: 'esi-characters.read_medals.v1',
  CHAR_BOOKMARKS: 'esi-bookmarks.read_character_bookmarks.v1',
  CHAR_AGENTS_RESEARCH: 'esi-characters.read_agents_research.v1',
  CORP_STARBASES: 'esi-corporations.read_starbases.v1',
  CORP_CUSTOMS_OFFICES: 'esi-planets.read_customs_offices.v1',
  CORP_FACILITIES: 'esi-corporations.read_facilities.v1',
  CORP_MEDALS: 'esi-corporations.read_medals.v1',
  CORP_STANDINGS: 'esi-corporations.read_standings.v1',
  CORP_MINING: 'esi-industry.read_corporation_mining.v1',
  CORP_CONTRACTS: 'esi-contracts.read_corporation_contracts.v1',
};

/** 网易 ESI 的军团描述偶以 Python repr 文本（如 u'...\u8fd9...'）存储，这里还原成可读文本 */
function decodeCorpDescription(raw?: string | null): string | null {
  if (raw == null) return null;
  let s = raw;
  if (s.startsWith("u'") && s.endsWith("'")) s = s.slice(2, -1);
  else if (s.startsWith("'") && s.endsWith("'")) s = s.slice(1, -1);
  s = s
    .replace(/\\u([0-9a-fA-F]{4})/g, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/\\n/g, '\n')
    .replace(/\\r/g, '')
    .replace(/\\t/g, '\t')
    .replace(/\\'/g, "'")
    .replace(/\\\\/g, '\\')
    .replace(/<br\s*\/?>/gi, ' ')
    .replace(/[ \t]{2,}/g, ' ');
  return s.trim() || null;
}

/** 官网占位值（http:// 等无意义地址）视为空 */
function cleanCorpUrl(raw?: string | null): string | null {
  if (raw == null) return null;
  const s = raw.trim();
  if (!s || /^https?:\/\/[\s.]*$/i.test(s)) return null;
  return s;
}

/**
 * 同步引擎：把 ESI 数据落到本地库。
 * - 401 时自动用 refresh_token 刷新后重试
 * - 未配置 SSO 时自动使用 Mock 演示数据
 * - 军税：从军团钱包日志中的 player_tax/player_donation 聚合生成
 */
@Injectable()
export class EsiSyncService {
  private readonly logger = new Logger(EsiSyncService.name);
  /** 全量绑定实体同步防重入（定时任务与快速同步共用） */
  private allBoundSyncing = false;
  private priceCache: Map<number, number> | null = null;
  private priceCacheAt = 0;
  /** 公开档案辅助缓存（种族/血统名称），懒加载一次 */
  private raceNames = new Map<number, string>();
  private bloodlineNames = new Map<number, { name: string; raceId?: number }>();
  private metaLoading: Promise<void> | null = null;
  /** 物品类型元数据缓存：type_id -> { name, groupId }（universe/types） */
  private typeMeta = new Map<number, { name?: string; groupId?: number }>();
  /** 物品分组名称缓存：group_id -> 分组名（universe/groups，作为“分类”展示） */
  private groupNames = new Map<number, string>();
  /** 空间站名称缓存：station_id -> 名称（universe/stations） */
  private stationNames = new Map<number, string>();
  /** 星系宇宙层级缓存：system_id -> { constellationId, regionId, regionName }（结构星域回填用） */
  private cosmicCache = new Map<number, { constellationId: number; regionId: number; regionName: string }>();
  /** 正在后台回填名称的角色（避免并发重复请求） */
  private nameRefreshing = new Set<number>();

  /**
   * 物品 ID 对照表解析：批量取 type_id -> { 名称, 分类 }。
   * 名称取自 universe/types，分类取该物品所属分组名（universe/groups），命中缓存不再请求。
   */
  private async itemLabels(typeIds: Array<number | null | undefined>): Promise<Record<number, { name?: string; category?: string }>> {
    const ids = [...new Set(typeIds.filter((v) => v != null && v > 0))];
    const out: Record<number, { name?: string; category?: string }> = {};
    const fresh: Array<{ id: number; meta: { name?: string; groupId?: number } }> = [];
    for (const id of ids) {
      const m = this.typeMeta.get(id);
      if (m) out[id] = { name: m.name, category: m.groupId != null ? this.groupNames.get(m.groupId) : undefined };
      else {
        try {
          const t = await this.esi.getUniverseType(id);
          if (t?.name) {
            const meta = { name: t.name, groupId: t.group_id ?? undefined };
            this.typeMeta.set(id, meta);
            fresh.push({ id, meta });
            out[id] = { name: meta.name };
          }
        } catch {
          // 类型不存在/无效，跳过
        }
      }
    }
    // 补齐新解析类型的分组名（一次解析，之后全部命中缓存）
    const groupIds = [...new Set(fresh.map((f) => f.meta.groupId).filter((v): v is number => v != null))];
    for (const gid of groupIds) {
      if (!this.groupNames.has(gid)) {
        try {
          const g = await this.esi.getUniverseGroup(gid);
          if (g?.name) this.groupNames.set(gid, g.name);
        } catch {}
      }
    }
    for (const { id, meta } of fresh) {
      if (meta.groupId != null) out[id].category = this.groupNames.get(meta.groupId);
    }
    return out;
  }

  /** 空间站名称（universe/stations，公开接口） */
  private async stationName(stationId: number): Promise<string | null> {
    if (this.stationNames.has(stationId)) return this.stationNames.get(stationId)!;
    let name: string | null = null;
    try {
      const s = await this.esi.getUniverseStation(stationId);
      name = s?.name || null;
    } catch {}
    this.stationNames.set(stationId, name);
    return name;
  }

  /**
   * 解析星系所属星座/星域：system → constellation → region 三级链路。
   * 结果进 cosmicCache，供结构星域回填；任一环节失败则该星系跳过。
   */
  private async resolveSystemCosmic(
    systemIds: number[],
  ): Promise<Record<number, { constellationId: number; regionId: number; regionName: string }>> {
    const out: Record<number, { constellationId: number; regionId: number; regionName: string }> = {};
    for (const sid of systemIds) {
      if (this.cosmicCache.has(sid)) {
        out[sid] = this.cosmicCache.get(sid)!;
        continue;
      }
      try {
        const sys = await this.esi.getUniverseSystem(sid);
        const constellationId = sys?.constellation_id;
        if (constellationId == null) continue;
        const con = await this.esi.getUniverseConstellation(constellationId);
        const regionId = con?.region_id;
        let regionName: string | null = null;
        if (regionId != null) {
          const region = await this.esi.getUniverseRegion(regionId);
          regionName = region?.name ?? null;
        }
        const info = { constellationId, regionId, regionName } as {
          constellationId: number;
          regionId: number;
          regionName: string;
        };
        this.cosmicCache.set(sid, info);
        out[sid] = info;
      } catch {
        // 星系无效/解析失败，跳过
      }
    }
    return out;
  }

  /** 克隆所在位置名称：空间站走公开接口；玩家建筑先查本地结构库，再尝试带角色 token 解析 */
  private async locationLabel(c: any, token?: string): Promise<string | null> {
    const id = c.location_id ?? c.locationId;
    const type = c.location_type ?? c.locationType;
    if (id == null) return null;
    if (type === 'station') return this.stationName(id);
    if (type === 'structure' || type === 'citadel' || type === 'player_station') {
      try {
        const local = await this.structures.displayName(String(id));
        if (local) return local;
      } catch {}
      if (token) {
        try {
          const s = await this.esi.getUniverseStructure(id, token);
          if (s?.name) return s.name;
        } catch {}
      }
      return null;
    }
    if (type === 'solar_system') {
      try {
        return await this.esi.resolveName(id);
      } catch {}
    }
    return null;
  }

  /**
   * 给“克隆体 / 忠诚点 / 工业任务”原始数组补名称字段（物品 ID、建筑 ID、军团 ID 对照）。
   * 只补缺失项；解析不到的保留原 ID，由前端展示兜底。
   */
  private async labelMiscArrays(
    arrays: { clones?: any[]; loyalty?: any[]; jobs?: any[] },
    token?: string,
  ): Promise<void> {
    // 军团 ID 对照表：忠诚点
    try {
      const rows = arrays.loyalty || [];
      const ids = [...new Set(rows.map((r) => r.corporation_id ?? r.corporationId).filter((v) => v != null))] as number[];
      if (ids.length) {
        const names = await this.esi.resolveNames(ids);
        for (const r of rows) {
          const id = r.corporation_id ?? r.corporationId;
          if (names[id] && r.corporationName == null) r.corporationName = names[id].name;
        }
      }
    } catch {}
    // 物品 ID 对照表：工业产物
    try {
      const rows = arrays.jobs || [];
      const ids = [...new Set(rows.map((r) => r.product_type_id ?? r.productTypeId).filter((v) => v != null))] as number[];
      if (ids.length) {
        const labels = await this.itemLabels(ids);
        for (const r of rows) {
          const id = r.product_type_id ?? r.productTypeId;
          const lb = labels[id];
          if (lb) {
            if (r.productName == null) r.productName = lb.name || null;
            if (r.productCategory == null) r.productCategory = lb.category || null;
          }
        }
      }
    } catch {}
    // 物品 ID + 建筑 ID 对照表：克隆位置与植入体
    try {
      const rows = arrays.clones || [];
      const implantIds = [...new Set(rows.flatMap((c) => c.implants || []))] as number[];
      const labels = implantIds.length ? await this.itemLabels(implantIds) : {};
      for (const c of rows) {
        if (c.implants?.length && c.implantNames == null) {
          c.implantNames = c.implants.map((i: number) => labels[i]?.name ?? i);
        }
        if (c.locationName == null) {
          c.locationName = await this.locationLabel(c, token).catch(() => null);
        }
      }
    } catch {}
  }

  /** 快照是否缺少需要回填的名称/分类字段 */
  private needsNamesRefresh(payload: any): boolean {
    const list = payload?.skills?.skills || [];
    if (list.some((r: any) => !r.name || !r.category)) return true;
    const clones = Array.isArray(payload?.clones) ? payload.clones : payload?.clones?.jump_clones || [];
    if ((payload?.loyalty || []).some((r: any) => !r.corporationName)) return true;
    if ((payload?.industryJobs || []).some((r: any) => !r.productName)) return true;
    if (clones.some((c: any) => !c.locationName || !c.implantNames)) return true;
    return false;
  }

  /**
   * 角色快照名称/分类回填（对照表解析后持久化）：
   * 技能与队列补名称+分类；克隆体补植入体名称与所在位置；忠诚点补军团名；工业补产物名。
   */
  async refreshSnapshotNames(characterId: number) {
    const snap = await this.snapshots.findOne({ where: { ownerType: 'character', ownerId: characterId } });
    if (!snap) return { found: false, counts: {} };
    const payload = JSON.parse(snap.payload);
    const counts: Record<string, number> = { skills: 0, queue: 0, implants: 0, locations: 0, loyalty: 0, jobs: 0 };
    const skillRows = payload.skills?.skills || [];
    const queueRows = payload.skillQueue || [];
    const skillIds = [...new Set([...skillRows, ...queueRows].map((r) => r.skill_id ?? r.typeId ?? r.type_id).filter((v) => v != null))] as number[];
    if (skillIds.length) {
      const labels = await this.itemLabels(skillIds);
      for (const r of skillRows) {
        const id = r.skill_id ?? r.typeId ?? r.type_id;
        const lb = labels[id];
        if (lb) {
          if (!r.name && lb.name) r.name = lb.name;
          if (!r.category && lb.category) r.category = lb.category;
          counts.skills++;
        }
      }
      for (const r of queueRows) {
        const id = r.skill_id ?? r.typeId ?? r.type_id;
        const lb = labels[id];
        if (lb) {
          if (!r.name && lb.name) r.name = lb.name;
          if (!r.category && lb.category) r.category = lb.category;
          counts.queue++;
        }
      }
    }
    const cloneRows = Array.isArray(payload.clones) ? payload.clones : payload.clones?.jump_clones || [];
    await this.labelMiscArrays({ clones: cloneRows, loyalty: payload.loyalty || [], jobs: payload.industryJobs || [] });
    counts.implants = cloneRows.filter((c: any) => c.implantNames).length;
    counts.locations = cloneRows.filter((c: any) => c.locationName).length;
    counts.loyalty = (payload.loyalty || []).filter((r: any) => r.corporationName).length;
    counts.jobs = (payload.industryJobs || []).filter((r: any) => r.productName).length;
    snap.payload = JSON.stringify(payload);
    await this.snapshots.save(snap);
    return { found: true, counts };
  }

  constructor(
    private readonly esi: EsiService,
    @InjectRepository(EveAccount) private readonly accounts: Repository<EveAccount>,
    @InjectRepository(EveAccountToken) private readonly tokens: Repository<EveAccountToken>,
    @InjectRepository(Organization) private readonly orgs: Repository<Organization>,
    @InjectRepository(Membership) private readonly memberships: Repository<Membership>,
    @InjectRepository(Asset) private readonly assets: Repository<Asset>,
    @InjectRepository(TaxRecord) private readonly taxes: Repository<TaxRecord>,
    @InjectRepository(SyncLog) private readonly logs: Repository<SyncLog>,
    @InjectRepository(WalletJournal) private readonly journals: Repository<WalletJournal>,
    @InjectRepository(WalletBalance) private readonly balances: Repository<WalletBalance>,
    @InjectRepository(CharacterSnapshot) private readonly snapshots: Repository<CharacterSnapshot>,
    @InjectRepository(EsiRecord) private readonly records: Repository<EsiRecord>,
    @InjectRepository(CharacterSkill) private readonly charSkills: Repository<CharacterSkill>,
    @InjectRepository(CharacterSkillQueue) private readonly skillQueues: Repository<CharacterSkillQueue>,
    @InjectRepository(UniverseType) private readonly universeTypes: Repository<UniverseType>,
    @InjectRepository(UniverseGroup) private readonly universeGroups: Repository<UniverseGroup>,
    private readonly structures: StructuresService,
    private readonly notify: NotifyService,
    private readonly dataSource: DataSource,
    @Optional() private readonly contracts?: ContractsService,
    @Optional() private readonly tokenService?: EsiTokenService,
  ) {}

  /** 从物品字典批量解析技能 type_id -> {name, groupId, categoryId}，字典缺失时回退空名称 */
  private async skillLabels(skillIds: number[]): Promise<Record<number, { name: string; groupId: number | null; categoryId: number | null }>> {
    const out: Record<number, { name: string; groupId: number | null; categoryId: number | null }> = {};
    const ids = [...new Set(skillIds.filter((id) => id > 0))];
    if (!ids.length) return out;
    for (let i = 0; i < ids.length; i += 500) {
      const chunk = ids.slice(i, i + 500);
      const rows = await this.universeTypes.createQueryBuilder('t')
        .select('t.typeId', 'typeId')
        .addSelect('t.name', 'name')
        .addSelect('t.groupId', 'groupId')
        .addSelect('g.categoryId', 'categoryId')
        .leftJoin(UniverseGroup, 'g', 'g.groupId = t.groupId')
        .where('t.typeId IN (:...ids)', { ids: chunk })
        .getRawMany();
      for (const r of rows) {
        out[Number(r.typeId)] = {
          name: r.name,
          groupId: r.groupId == null ? null : Number(r.groupId),
          categoryId: r.categoryId == null ? null : Number(r.categoryId),
        };
      }
    }
    return out;
  }

  /** 全量覆盖角色技能表 */
  private async saveCharacterSkills(characterId: number, skills: any[]): Promise<void> {
    await this.charSkills.delete({ characterId });
    if (!skills.length) return;
    const labels = await this.skillLabels(skills.map((s) => s.skill_id));
    const rows = skills.map((s) => ({
      characterId,
      skillId: s.skill_id,
      name: labels[s.skill_id]?.name || s.name || `技能 #${s.skill_id}`,
      groupId: labels[s.skill_id]?.groupId ?? null,
      categoryId: labels[s.skill_id]?.categoryId ?? null,
      trainedLevel: s.trained_skill_level ?? 0,
      skillpoints: s.skillpoints_in_skill ?? 0,
    }));
    for (let i = 0; i < rows.length; i += 500) {
      await this.charSkills.createQueryBuilder().insert().into(CharacterSkill).values(rows.slice(i, i + 500)).orIgnore().execute();
    }
  }

  /** 全量覆盖技能队列表 */
  private async saveSkillQueue(characterId: number, queue: any[]): Promise<void> {
    await this.skillQueues.delete({ characterId });
    if (!queue.length) return;
    const labels = await this.skillLabels(queue.map((q) => q.skill_id));
    const rows = queue.map((q: any, idx: number) => ({
      characterId,
      skillId: q.skill_id,
      name: labels[q.skill_id]?.name || q.name || `技能 #${q.skill_id}`,
      queuePosition: q.queue_position ?? idx,
      finishDate: q.finish_date ? new Date(q.finish_date) : null,
      levelStart: q.level_start ?? 0,
      levelEnd: q.level_end ?? 1,
    }));
    for (let i = 0; i < rows.length; i += 500) {
      await this.skillQueues.createQueryBuilder().insert().into(CharacterSkillQueue).values(rows.slice(i, i + 500)).orIgnore().execute();
    }
  }

  /** 队列写操作后刷新本地队列（含快照），供 ESI 写服务调用 */
  async refreshCharacterQueue(characterId: number): Promise<number> {
    const account = await this.accounts.findOne({ where: { characterId } });
    if (!account?.scopes?.includes(ESI_SCOPES.CHAR_SKILLQUEUE) || !account.accessToken) return 0;
    const queue = await this.withToken(account, (t) => this.esi.getCharacterSkillQueue(characterId, t));
    await this.saveSkillQueue(characterId, queue || []);
    await this.snapshot('character', characterId, { skillQueue: queue || [] });
    return queue?.length || 0;
  }

  /** 校验当前用户是否可按角色身份或平台归属访问该 EVE 账号 */
  async assertOwnedAccount(accountId: number, userId: number): Promise<void> {
    const account = await this.accounts.findOne({
      where: { id: accountId },
      relations: ['user', 'platformUser'],
    });
    if (!account || (account.user?.id !== userId && account.platformUser?.id !== userId)) {
      throw new ForbiddenException('账号不存在或无权访问');
    }
  }

  private async log(source: string, entityId: number, status: 'success' | 'failed' | 'partial', message: string, durationMs?: number) {
    await this.logs.save(this.logs.create({ source, entityId, status, message, durationMs }));
  }

  private hasScope(account: EveAccount, scope: string): boolean {
    return (account.scopes || '').split(/\s+/).filter(Boolean).includes(scope);
  }

  /**
   * 确保 token 可用：鉴权失效自动刷新后重试一次。
   * 国服 ESI 在 access_token 过期时可能返回 404 而非 401，
   * 因此建筑等需授权端点显式把 404 也视为刷新信号。
   */
  private async withToken<T>(
    account: EveAccount,
    fn: (token: string) => Promise<T>,
    opts: { refreshOnNotFound?: boolean; requiredScopes?: string[] } = {},
  ): Promise<T> {
    if (!account.accessToken) throw refreshFailureException(new Error('无 access_token'), account.characterName);
    const required = opts.requiredScopes || [];
    const needRefresh = (e: any) => {
      const status = e?.response?.status;
      return status === 401 || status === 403 || (opts.refreshOnNotFound && status === 404);
    };
    try {
      return await fn(account.accessToken);
    } catch (e: any) {
      if (!needRefresh(e)) throw e;
      // 403 且 ESI 明确指出 insufficient_scope / 本地缺少所需 scope → 不是授权过期
      if (isInsufficientScopeError(e) || (required.length && missingScopes(required, account.scopes).length)) {
        throw missingScopeException(required, account.scopes, e);
      }
      if (!account.refreshToken) {
        throw refreshFailureException(new Error('无 refresh_token'), account.characterName);
      }
      let token: string;
      try {
        // 统一入口：串行刷新 + 双表回写，避免与其他同步任务竞争同一枚 refresh_token
        token = this.tokenService
          ? await this.tokenService.refresh(account)
          : await this.refreshAccountTokenLegacy(account);
      } catch (refreshError: any) {
        throw refreshFailureException(refreshError, account.characterName);
      }
      // 刷新成功后的重试仍 403/401 时明确区分 scope 不足与职位不足
      try {
        return await fn(token);
      } catch (retryError: any) {
        throw postRefreshFailureException(retryError, required, account.scopes, account.characterName);
      }
    }
  }

  /** 无 tokenService 时的旧刷新逻辑（仅测试/兼容场景），只回写镜像 */
  private async refreshAccountTokenLegacy(account: EveAccount): Promise<string> {
    const pair = await this.esi.refreshAccessToken(account.refreshToken);
    account.accessToken = pair.accessToken;
    account.tokenExpiresAt = new Date(Date.now() + pair.expiresIn * 1000);
    if (pair.refreshToken) account.refreshToken = pair.refreshToken;
    await this.accounts.save(account);
    return pair.accessToken;
  }

  private async snapshot(ownerType: 'character' | 'corporation', ownerId: number, partial: Record<string, any>) {
    const existing = await this.snapshots.findOne({ where: { ownerType, ownerId } });
    const payload = { ...(existing ? JSON.parse(existing.payload) : {}), ...partial };
    if (existing) {
      existing.payload = JSON.stringify(payload);
      await this.snapshots.save(existing);
    } else {
      await this.snapshots.save(this.snapshots.create({ ownerType, ownerId, payload: JSON.stringify(payload) }));
    }
  }

  /** 市场均价缓存（1 小时） */
  private async marketPrice(typeId: number): Promise<number> {
    if (!this.priceCache || Date.now() - this.priceCacheAt > 3600_000) {
      try {
        const prices = await this.esi.getMarketPrices();
        this.priceCache = new Map();
        for (const p of prices || []) {
          if (p.type_id != null && p.average_price != null) this.priceCache.set(p.type_id, p.average_price);
        }
        this.priceCacheAt = Date.now();
      } catch {
        this.priceCache = this.priceCache || new Map();
      }
    }
    return this.priceCache.get(typeId) || 0;
  }

  // ========================================================== 角色同步 ======

  /** 是否存在真实 ESI 授权绑定的账号（无则回退演示数据） */
  private async hasRealAccounts(): Promise<boolean> {
    const n = await this.accounts
      .createQueryBuilder('a')
      .where("a.refreshToken IS NOT NULL AND a.refreshToken != ''")
      .getCount();
    return n > 0;
  }

  /**
   * 角色绑定后自动创建其所属军团/联盟组织（isManaged），并写入该角色的成员记录。
   * 用于"绑定了角色但军团页没有军团信息"的场景：登录/绑定时自动带出军团。
   *
   * 注意：国服 SSO /verify 只返回角色 ID，不含军团/联盟信息；因此新角色首次
   * 登录/绑定时，此处会先经公开接口 /characters/{id} 补齐军团与联盟归属，
   * 确保组织架构能立刻带出所在军团（而非依赖后续手动同步）。
   */
  async ensureAccountOrgs(account: EveAccount): Promise<{ orgIds: number[]; created: number; memberAdded: boolean }> {
    if (!account.characterId) return { orgIds: [], created: 0, memberAdded: false };

    // 补齐角色所属军团/联盟（新角色登录时 verify 不含该信息，走公开接口）
    await this.enrichAccountOrgInfo(account);

    const orgIds: number[] = [];
    let created = 0;
    let memberAdded = false;

    // 1. 联盟组织
    if (account.allianceId) {
      let org = await this.orgs.findOne({ where: { id: account.allianceId } });
      if (!org) {
        let name = account.allianceName;
        let ticker: string | null = null;
        try {
          const info = await this.esi.getAlliance(account.allianceId);
          name = name || info.name;
          ticker = info.ticker || null;
        } catch (e) {
          this.logger.warn(`联盟 ${account.allianceId} 公开信息失败: ${e.message}`);
        }
        if (name) {
          org = await this.orgs.save(
            this.orgs.create({ id: account.allianceId, type: OrgType.ALLIANCE, name, ticker, isManaged: true }),
          );
          created++;
        }
      } else if (!org.isManaged) {
        // 此前由联盟同步/只读注册的联盟，有人登录后纳入管理
        org.isManaged = true;
        org = await this.orgs.save(org);
      }
      if (org) orgIds.push(org.id);
    }

    // 2. 军团组织
    if (account.corporationId) {
      let org = await this.orgs.findOne({ where: { id: account.corporationId } });
      if (!org) {
        let name = account.corporationName;
        let ticker: string | null = null;
        try {
          const info = await this.esi.getCorporation(account.corporationId);
          name = name || info.name;
          ticker = info.ticker || null;
        } catch (e) {
          this.logger.warn(`军团 ${account.corporationId} 公开信息失败: ${e.message}`);
        }
        if (name) {
          org = await this.orgs.save(
            this.orgs.create({
              id: account.corporationId,
              type: OrgType.CORPORATION,
              name,
              ticker,
              allianceId: account.allianceId ?? null,
              isManaged: true,
            }),
          );
          created++;
        }
      } else {
        // 已存在（可能是联盟同步的只读军团 / 之前信息不全时创建的）：
        // 纳入管理并修正所属联盟，保证组织树归属正确
        const patch: Partial<Organization> = {};
        if (!org.isManaged) patch.isManaged = true;
        if (account.allianceId != null && org.allianceId !== account.allianceId) patch.allianceId = account.allianceId;
        if (Object.keys(patch).length) org = await this.orgs.save(this.orgs.merge(org, patch));
      }
      if (org) orgIds.push(org.id);

      // 3. 写入该角色的成员记录
      if (org) {
        const existing = await this.memberships.findOne({ where: { characterId: account.characterId, orgId: org.id } });
        if (!existing) {
          await this.memberships.save(
            this.memberships.create({
              characterId: account.characterId,
              orgType: org.type,
              orgId: org.id,
              characterName: account.characterName,
            }),
          );
          memberAdded = true;
        }
      }
    }

    return { orgIds, created, memberAdded };
  }

  /**
   * 用公开接口补齐角色所属军团/联盟。
   * 国服 SSO verify 只返回角色 ID，军团/联盟 ID 需经 GET /characters/{id} 获取，
   * 名称经 universe/names 反查。补齐结果写回账号记录，供组织注册使用。
   */
  private async enrichAccountOrgInfo(account: EveAccount): Promise<void> {
    if (account.corporationId && account.allianceId) return;
    try {
      const info = await this.esi.getCharacter(account.characterId);
      if (!info) return;

      const corpId = account.corporationId || info.corporation_id || null;
      const allianceId = account.allianceId || info.alliance_id || null;

      // 名称缺失时批量反查（军团与联盟名都缺失时可一次批量）
      const nameIds: number[] = [];
      if (corpId && !account.corporationName) nameIds.push(corpId);
      if (allianceId && !account.allianceName) nameIds.push(allianceId);
      const names = nameIds.length ? await this.esi.resolveNames(nameIds) : {};

      const changed: Partial<EveAccount> = {};
      if (corpId !== account.corporationId) changed.corporationId = corpId;
      if (allianceId !== account.allianceId) changed.allianceId = allianceId;
      if (corpId && !account.corporationName && names[corpId]?.name) changed.corporationName = names[corpId].name;
      if (allianceId && !account.allianceName && names[allianceId]?.name) changed.allianceName = names[allianceId].name;

      if (Object.keys(changed).length) {
        await this.accounts.save(this.accounts.merge(account, changed));
      }
    } catch (e) {
      this.logger.warn(`角色 ${account.characterId} 补齐军团/联盟信息失败: ${e.message}`);
    }
  }

  /**
   * 刷新账号 token（定时任务使用）。
   * 国服 personal/corp 共用同一枚 refresh token，只需刷新一次，
   * 然后同步到每条独立 token 行，最后回写 EveAccount 兼容镜像，
   * 使设置页读取的独立 token 状态与镜像一致。
   */
  async refreshAccountToken(account: EveAccount): Promise<EveAccount> {
    const rows = await this.tokens.find({ where: { accountId: account.id, status: 'active' } });
    if (!rows.length) {
      // 旧数据兼容：尚无独立 token 行时沿用镜像字段刷新
      const pair = await this.esi.refreshAccessToken(account.refreshToken);
      account.accessToken = pair.accessToken;
      if (pair.refreshToken) account.refreshToken = pair.refreshToken;
      account.tokenExpiresAt = new Date(Date.now() + pair.expiresIn * 1000);
      if (pair.scopes) account.scopes = pair.scopes;
      return this.accounts.save(account);
    }

    const source = rows.find((r) => r.refreshToken) ?? rows[0];
    const pair = await this.esi.refreshAccessToken(source.refreshToken);
    const expiresAt = new Date(Date.now() + pair.expiresIn * 1000);
    const scopes = new Set<string>();
    for (const row of rows) {
      row.accessToken = pair.accessToken;
      if (pair.refreshToken) row.refreshToken = pair.refreshToken;
      row.tokenExpiresAt = expiresAt;
      for (const s of (row.scopes || '').split(/\s+/).filter(Boolean)) scopes.add(s);
      await this.tokens.save(row);
    }

    // 镜像：scope 取并集，access token 优先 corp（与 AuthService.mirrorTokens 同策略）
    const preferred = rows.find((r) => r.kind === 'corp' && r.accessToken) ?? rows.find((r) => r.accessToken);
    return this.accounts.save(
      this.accounts.merge(account, {
        scopes: scopes.size ? [...scopes].join(' ') : account.scopes,
        ...(preferred
          ? {
              accessToken: preferred.accessToken,
              refreshToken: preferred.refreshToken,
              tokenExpiresAt: preferred.tokenExpiresAt,
            }
          : {}),
      }),
    );
  }

  /** 角色完整数据视图（前端设置页展示） */
  async characterData(accountId: number) {
    const account = await this.accounts.findOne({ where: { id: accountId } });
    if (!account) return null;
    const [snap, balance] = await Promise.all([
      this.snapshots.findOne({ where: { ownerType: 'character', ownerId: account.characterId } }),
      this.balances.find({ where: { ownerType: 'character', ownerId: account.characterId } }),
    ]);
    const payload = snap ? JSON.parse(snap.payload) : null;
    // 快照缺少名称/分类时后台回填一次（对照表解析），下次访问即完整
    if (payload && this.needsNamesRefresh(payload) && !this.nameRefreshing.has(account.characterId)) {
      this.nameRefreshing.add(account.characterId);
      this.refreshSnapshotNames(account.characterId)
        .catch((e) => this.logger.warn(`角色 ${account.characterId} 名称回填失败: ${e.message}`))
        .finally(() => this.nameRefreshing.delete(account.characterId));
    }
    return {
      id: account.id,
      characterId: account.characterId,
      characterName: account.characterName,
      corporationName: account.corporationName,
      allianceName: account.allianceName,
      avatarUrl: account.avatarUrl,
      scopes: account.scopes || '',
      auth: this.esi.classifyScopes(account.scopes),
      lastSyncedAt: account.lastSyncedAt,
      tokenExpired: !account.tokenExpiresAt || account.tokenExpiresAt.getTime() < Date.now(),
      balance: balance[0]?.balance ?? null,
      snapshot: payload,
    };
  }

  /** 角色公开档案：按需实时从 ESI 补全（无需授权，供成员详情等展示） */
  async characterPublicProfile(characterId: number) {
    const out: Record<string, any> = { characterId };
    try {
      const info = await this.esi.getCharacter(characterId);
      if (!info) return out;
      out.name = info.name;
      out.gender = info.gender;
      out.birthday = info.birthday ? String(info.birthday).slice(0, 10) : null;
      out.securityStatus = info.security_status;
      out.corporationId = info.corporation_id ?? null;
      out.allianceId = info.alliance_id ?? null;
      out.bloodlineId = info.bloodline_id ?? null;
      out.ancestryId = info.ancestry_id ?? null;
    } catch (e: any) {
      this.logger.warn(`角色 ${characterId} 公开档案失败: ${e.message}`);
    }

    // 当前军团/联盟名称（universe/names 缓存批量）
    try {
      const ids = [out.corporationId, out.allianceId].filter((v) => v != null) as number[];
      const names = await this.esi.resolveNames(ids);
      if (out.corporationId && names[out.corporationId]) out.corporationName = names[out.corporationId].name;
      if (out.allianceId && names[out.allianceId]) out.allianceName = names[out.allianceId].name;
    } catch {}

    // 管理组织（本地已有记录时补充 ticker）
    try {
      const ids = [out.corporationId, out.allianceId].filter((v) => v != null) as number[];
      if (ids.length) {
        const known = await this.orgs.find({ where: ids.map((id) => ({ id })) });
        for (const o of known || []) {
          if (o.id === out.corporationId) out.corporationTicker = o.ticker;
          if (o.id === out.allianceId) out.allianceTicker = o.ticker;
        }
      }
    } catch {}

    // 头像（无 token 的公开接口）
    try {
      const p = await this.esi.getCharacterPortrait(characterId);
      out.portraitUrl = p?.px256x256 || p?.px128x128 || p?.px64x64 || null;
    } catch {}

    // 种族 / 血统名（一次拉取后缓存）
    try {
      await this.ensureCharMetaNames();
      if (out.bloodlineId && this.bloodlineNames.has(out.bloodlineId)) {
        const bl = this.bloodlineNames.get(out.bloodlineId)!;
        out.bloodlineName = bl.name;
        if (bl.raceId != null) out.raceName = this.raceNames.get(bl.raceId) || null;
      }
    } catch {}

    return out;
  }

  /** 懒加载 universe/races + universe/bloodlines 名称映射 */
  private async ensureCharMetaNames(): Promise<void> {
    if (!this.metaLoading) {
      this.metaLoading = (async () => {
        try {
          const [races, bloodlines] = await Promise.all([
            this.esi.getAll<any>('/universe/races/'),
            this.esi.getAll<any>('/universe/bloodlines/'),
          ]);
          for (const r of races || []) if (r.race_id != null) this.raceNames.set(r.race_id, r.name);
          for (const b of bloodlines || []) {
            if (b.bloodline_id != null) this.bloodlineNames.set(b.bloodline_id, { name: b.name, raceId: b.race_id });
          }
        } catch (e) {
          this.logger.warn('universe races/bloodlines 元数据加载失败: ' + e.message);
        }
      })();
    }
    await this.metaLoading;
  }

  /** 同步单个已绑定角色（按授权 scope 自适应拉取） */
  async syncCharacter(accountId: number, userId?: number, force = false): Promise<{ ok: boolean; message: string; counts: Record<string, number> }> {
    const start = Date.now();
    const account = await this.accounts.findOne({
      where: { id: accountId },
      relations: userId ? ['user', 'platformUser'] : [],
    });
    if (!account) return { ok: false, message: '账号不存在', counts: {} };
    if (userId && account.user?.id !== userId && account.platformUser?.id !== userId) {
      return { ok: false, message: '无权同步该角色', counts: {} };
    }

    try {
      if (this.esi.enabled && account.accessToken) {
        const counts = await this.syncCharacterFromEsi(account, force);
        account.lastSyncedAt = new Date();
        await this.accounts.save(account);
        // 同步可能刚发现角色所属军团/联盟（新角色），成功后自动注册对应组织
        try {
          const r = await this.ensureAccountOrgs(account);
          if (r.created) this.logger.log(`角色 ${account.characterName} 自动注册 ${r.created} 个组织（同步后）`);
        } catch (e) {
          this.logger.warn(`角色 ${account.characterName} 同步后带出军团失败: ${e.message}`);
        }
        await this.log('character', account.characterId, 'success', `角色同步完成：${JSON.stringify(counts)}`, Date.now() - start);
        return { ok: true, message: '同步完成', counts };
      }
      account.lastSyncedAt = new Date();
      await this.accounts.save(account);
      await this.log('character', account.characterId, 'success', '角色信息同步完成（演示模式）', Date.now() - start);
      return { ok: true, message: '同步完成', counts: {} };
    } catch (e: any) {
      await this.log('character', account.characterId, 'failed', e?.message || '同步失败', Date.now() - start);
      return { ok: false, message: e?.message || '同步失败', counts: {} };
    }
  }

  /**
   * 扩展记录的幂等键。入侵事件必须按 staging 星系（或星座）识别：
   * 其 faction_id 恒为 500019，若落入通用兜底链会让所有入侵共用同一键。
   */
  private externalIdOf(domain: string, raw: any): string {
    if (domain === 'incursion') {
      return String(raw?.staging_solar_system_id ?? raw?.constellation_id ?? raw?.id ?? '');
    }
    return String(
      raw?.mail_id ?? raw?.contract_id ?? raw?.observer_id ?? raw?.event_id ?? raw?.war_id ??
      raw?.campaign_id ?? raw?.faction_id ?? raw?.facility_id ?? raw?.planet_id ?? raw?.fleet_id ??
      raw?.incursion_id ?? raw?.bookmark_id ?? raw?.contact_id ?? raw?.from_id ?? raw?.medal_id ??
      raw?.agent_id ?? raw?.starbase_id ?? raw?.office_id ?? raw?.type_id ?? raw?.date ?? raw?.time ?? raw?.id ?? '',
    );
  }

  /** 清理历史重复：入侵记录曾误用 faction_id 作键，按 staging 星系合并，保留最早一条 */
  private async dedupeIncursionRecords(): Promise<number> {
    const rows = await this.records.find({ where: { domain: 'incursion' }, order: { id: 'ASC' } });
    const byKey = new Map<string, number>();
    const toRemove: number[] = [];
    for (const rec of rows) {
      let raw: any = null;
      try { raw = typeof rec.raw === 'string' ? JSON.parse(rec.raw) : rec.raw; } catch { raw = null; }
      const key = this.externalIdOf('incursion', raw) || String(rec.externalId || rec.id);
      if (byKey.has(key)) toRemove.push(rec.id);
      else byKey.set(key, rec.id);
    }
    for (let i = 0; i < toRemove.length; i += 500) {
      await this.records.delete(toRemove.slice(i, i + 500));
    }
    return toRemove.length;
  }

  /** 通用扩展记录 upsert：按 domain+ownerId+externalId 幂等写入 */
  private async saveEsiRecords(domain: string, ownerType: string, ownerId: number, ownerName: string, rows: any[]): Promise<number> {
    if (!Array.isArray(rows) || !rows.length) return 0;
    // 一次性载入已有记录建索引，避免逐条 findOne + save（2000 条战争曾导致 4000 次往返而超时）
    const existingRows = await this.records.find({ where: { domain, ownerId } });
    const existingMap = new Map(existingRows.filter((e) => e.externalId).map((e) => [e.externalId as string, e]));
    const batch: EsiRecord[] = [];
    for (const item of rows) {
      // war 端点返回的是战争 ID 数字数组，先归一化为对象，便于统一映射
      const raw = domain === 'war' && (typeof item === 'number' || /^\d+$/.test(String(item)))
        ? { war_id: Number(item) }
        : item;
      const externalId = this.externalIdOf(domain, raw);
      const occurredRaw = raw.timestamp ?? raw.date ?? raw.created ?? raw.issued ?? raw.start_date ?? raw.start_time ?? raw.started ?? raw.declared ?? raw.finished ?? raw.expires_date ?? raw.time ?? raw.last_seen ?? null;
      const occurredAt = occurredRaw ? new Date(occurredRaw) : null;
      let title: string | null = null;
      let relatedId: number | null = null;
      let value = 0;
      if (domain === 'mail') { title = raw.subject ?? null; relatedId = raw.from ?? null; }
      else if (domain === 'mining' || domain === 'mining-observation' || domain === 'order') {
        relatedId = raw.type_id ?? null;
        value = Number(raw.price ?? 0) * Number(raw.volume_remain ?? 1) || Number(raw.quantity ?? raw.amount ?? 0);
      } else if (domain === 'contract') {
        title = raw.title ?? raw.description ?? `合同 #${raw.contract_id ?? ''}`;
        relatedId = raw.issuer_id ?? raw.assignee_id ?? null;
        value = Number(raw.price ?? raw.reward ?? 0);
      } else if (domain === 'fleet') { title = raw.fleet_name ?? raw.role ?? null; relatedId = raw.character_id ?? null; }
      else if (domain === 'calendar') { title = raw.title ?? raw.event_name ?? null; }
      else if (domain === 'planet') { title = raw.planet_id ? `行星 ${raw.planet_id}` : null; relatedId = raw.planet_id ?? null; }
      else if (domain === 'wallet-transaction') { relatedId = raw.client_id ?? null; value = Number(raw.unit_price ?? 0) * Number(raw.quantity ?? 0); }
      else if (domain === 'corp-history') { relatedId = raw.corporation_id ?? null; }
      else if (domain === 'notification') { title = raw.type ?? null; }
      else if (domain === 'war') {
        const aggr = raw.aggressor?.corporation_id ?? raw.aggressor?.alliance_id;
        const def = raw.defender?.corporation_id ?? raw.defender?.alliance_id;
        title = aggr && def ? `战争 #${raw.war_id ?? raw.id} · ${aggr} vs ${def}` : `战争 #${raw.war_id ?? raw.id ?? ''}`;
        relatedId = aggr ?? def ?? null;
        value = Number(raw.aggressor?.isk_destroyed ?? 0) + Number(raw.defender?.isk_destroyed ?? 0);
      } else if (domain === 'sovereignty') {
        title = raw.solar_system_id ? `${raw.event_type ?? '主权战事'} · 星系 ${raw.solar_system_id}` : null;
        relatedId = raw.solar_system_id ?? raw.structure_id ?? null;
        value = Number(raw.attackers_score ?? raw.defender_score ?? 0);
      } else if (domain === 'fw') {
        title = '势力战争排行榜';
        value = Number(raw.amount ?? 0);
      } else if (domain === 'incursion') {
        title = raw.staging_solar_system_id ? `入侵 · 星系 ${raw.staging_solar_system_id}` : (raw.constellation_id ? `入侵 · 星座 ${raw.constellation_id}` : null);
        relatedId = raw.faction_id ?? null;
        value = Number(raw.influence ?? 0);
      } else if (domain === 'standing') {
        title = raw.from_id != null ? `声望 ${raw.from_id}${raw.from_type ? `（${raw.from_type}）` : ''}` : null;
        relatedId = raw.from_id ?? null;
        value = Number(raw.standing ?? 0);
      } else if (domain === 'contact') {
        title = raw.contact_id != null ? `联系人 ${raw.contact_id}${raw.contact_type ? `（${raw.contact_type}）` : ''}` : null;
        relatedId = raw.contact_id ?? null;
        value = Number(raw.standing ?? 0);
      } else if (domain === 'medal') {
        title = raw.title ?? raw.description ?? (raw.medal_id != null ? `勋章 ${raw.medal_id}` : null);
      } else if (domain === 'bookmark') {
        title = raw.label ?? raw.note ?? (raw.bookmark_id != null ? `书签 ${raw.bookmark_id}` : null);
        relatedId = raw.location?.location_id ?? raw.location_id ?? null;
      } else if (domain === 'agents-research') {
        title = raw.agent_id != null ? `代理人 ${raw.agent_id} 科研` : null;
        relatedId = raw.agent_id ?? null;
        value = Number(raw.current_level ?? 0);
      } else if (domain === 'starbase') {
        title = raw.starbase_id != null ? `星港 ${raw.starbase_id}` : null;
        relatedId = raw.system_id ?? null;
      } else if (domain === 'customs-office') {
        title = raw.office_id != null ? `行星海关 ${raw.office_id}` : null;
        relatedId = raw.planet_id ?? null;
      } else if (domain === 'facility') {
        title = raw.facility_id != null ? `设施 ${raw.facility_id}` : null;
        relatedId = raw.system_id ?? null;
      }

      const patch: Partial<EsiRecord> = {
        domain, externalId: externalId || null, ownerType, ownerId, ownerName,
        title, relatedId, value: Number.isFinite(value) ? value : 0,
        occurredAt: occurredAt && !isNaN(occurredAt.getTime()) ? occurredAt : null,
        raw: JSON.stringify(raw),
      };
      const existing = externalId ? existingMap.get(externalId) : undefined;
      batch.push(this.records.merge(existing ?? this.records.create(), patch));
    }
    // 批量写入（chunk 避免单条 SQL 过大）
    await this.records.save(batch, { chunk: 500 });
    return batch.length;
  }

  /**
   * 回填历史扩展记录：旧版同步把 externalId/title/value/occurredAt 漏存为 null，
   * 导致幂等失效（战争被重复写入 7000+ 条）且界面显示「—」。此处按 raw 重新解析并去重。
   */
  async backfillEsiRecords(): Promise<{ scanned: number; filled: number; removedDuplicates: number }> {
    const all = await this.records.find({ order: { id: 'ASC' } });
    const seen = new Set<string>();
    const toRemove: number[] = [];
    const toSave: EsiRecord[] = [];
    let filled = 0;
    for (const rec of all) {
      let raw: any = null;
      try { raw = typeof rec.raw === 'string' ? JSON.parse(rec.raw) : rec.raw; } catch { raw = rec.raw; }
      // war 端点返回纯 ID；JSON.parse 后是 number 而非 object，需按 domain 归一化
      if (typeof raw === 'number' || (typeof raw === 'string' && /^\d+$/.test(raw))) {
        raw = rec.domain === 'war' ? { war_id: Number(raw) } : { id: Number(raw) };
      }
      if (!raw || typeof raw !== 'object') raw = {};
      const externalId = rec.domain === 'incursion'
        ? (this.externalIdOf('incursion', raw) || null)
        : String(
            raw.war_id ?? raw.mail_id ?? raw.contract_id ?? raw.observer_id ?? raw.event_id ??
            raw.campaign_id ?? raw.planet_id ?? raw.staging_solar_system_id ?? raw.constellation_id ??
            raw.type_id ?? raw.id ?? rec.externalId ?? '',
          ) || null;
      const occurredRaw = raw.timestamp ?? raw.date ?? raw.issued ?? raw.start_date ?? raw.start_time ?? raw.time ?? null;
      const occurredAt = occurredRaw ? new Date(occurredRaw) : null;
      let title: string | null = rec.title;
      let value: number = rec.value ?? 0;
      let relatedId: number | null = rec.relatedId ?? null;
      if (rec.domain === 'war' && (raw.war_id || raw.id)) {
        const wid = raw.war_id ?? raw.id;
        title = `战争 #${wid}`; value = Number(wid);
      } else if (rec.domain === 'sovereignty' && raw.solar_system_id) {
        title = `${raw.event_type ?? '主权战事'} · 星系 ${raw.solar_system_id}`;
        relatedId = raw.solar_system_id; value = Number(raw.attackers_score ?? raw.defender_score ?? 0);
      } else if (rec.domain === 'incursion' && (raw.staging_solar_system_id || raw.constellation_id)) {
        title = `入侵 · 星系 ${raw.staging_solar_system_id ?? raw.constellation_id}`;
        relatedId = raw.faction_id ?? null; value = Number(raw.influence ?? 0);
      } else if (rec.domain === 'fw') {
        title = title || '势力战争排行榜';
      } else if (rec.domain === 'mail' && raw.subject) {
        title = raw.subject;
      } else if (rec.domain === 'notification' && raw.type) {
        title = raw.type;
      } else if (rec.domain === 'contract' && !title) {
        title = `合同 #${raw.contract_id ?? ''}`;
      }

      const key = `${rec.domain}|${rec.ownerId}|${externalId ?? rec.id}`;
      if (seen.has(key)) { toRemove.push(rec.id); continue; }
      seen.add(key);

      const needFill = !rec.externalId || !rec.title || (!rec.value && value) || (!rec.occurredAt && occurredAt);
      if (needFill) {
        rec.externalId = externalId;
        rec.title = title;
        rec.value = Number.isFinite(value) ? value : 0;
        rec.relatedId = relatedId;
        rec.occurredAt = occurredAt && !isNaN(occurredAt.getTime()) ? occurredAt : null;
        toSave.push(rec);
        filled++;
      }
    }
    if (toSave.length) await this.records.save(toSave, { chunk: 500 });
    if (toRemove.length) {
      for (let i = 0; i < toRemove.length; i += 500) {
        await this.records.delete(toRemove.slice(i, i + 500));
      }
    }
    return { scanned: all.length, filled, removedDuplicates: toRemove.length };
  }

  /** 角色扩展领域同步（邮件/采矿/合同/订单/舰队/日历/通知/FW/军团履历/市场交易） */
  private async syncCharacterExtras(account: EveAccount, scopes: string[]): Promise<Record<string, number>> {
    const counts: Record<string, number> = {};
    const cid = account.characterId;
    const token = account.accessToken;
    const tryFetch = async (domain: string, s: string, fn: () => Promise<any[]>, mapFn?: (r: any) => any[]) => {
      if (!scopes.includes(s)) return;
      try {
        const rows = await this.withToken(account, () => fn());
        const list = mapFn ? mapFn(rows) : rows;
        counts[domain] = await this.saveEsiRecords(domain, 'character', cid, account.characterName, list || []);
      } catch (e: any) {
        if (e?.response?.status !== 404) this.logger.warn(`角色 ${cid} ${domain} 同步跳过: ${e?.message}`);
      }
    };
    await tryFetch('mail', ESI_SCOPES.CHAR_MAIL, () => this.esi.getCharacterMail(cid, token));
    await tryFetch('mining', ESI_SCOPES.CHAR_MINING, () => this.esi.getCharacterMining(cid, token));
    await tryFetch('contract', ESI_SCOPES.CHAR_CONTRACTS, () => this.esi.getCharacterContracts(cid, token));
    await tryFetch('order', ESI_SCOPES.CHAR_ORDERS, () => this.esi.getCharacterOrders(cid, token));
    await tryFetch('calendar', ESI_SCOPES.CHAR_CALENDAR, () => this.esi.getCalendar(cid, token));
    await tryFetch('notification', ESI_SCOPES.CHAR_NOTIFICATIONS, () => this.esi.getCharacterNotifications(cid, token));
    await tryFetch('fleet', 'esi-fleets.read_fleet.v1', () => this.esi.getCharacterFleet(cid, token), (r) => (r ? [r] : []));
    await tryFetch('corp-history', 'public', () => this.esi.getCharacterCorporationHistory(cid));
    await tryFetch('fw-stats', ESI_SCOPES.CHAR_FW_STATS, () => this.esi.getCharacterFwStats(cid, token), (r) => (r ? [r] : []));
    await tryFetch('wallet-transaction', ESI_SCOPES.CHAR_WALLET, () => this.esi.getCharacterWalletTransactions(cid, token));
    await tryFetch('standing', ESI_SCOPES.CHAR_STANDINGS, () => this.esi.getCharacterStandings(cid, token));
    await tryFetch('medal', ESI_SCOPES.CHAR_MEDALS, () => this.esi.getCharacterMedals(cid, token));
    await tryFetch('bookmark', ESI_SCOPES.CHAR_BOOKMARKS, () => this.esi.getCharacterBookmarks(cid, token));
    await tryFetch('agents-research', ESI_SCOPES.CHAR_AGENTS_RESEARCH, () => this.esi.getCharacterAgentsResearch(cid, token));
    return counts;
  }

  /** 组织扩展领域同步（军团合同/订单/月球开采/交易明细；联盟战争/主权为公开数据） */
  private async syncOrgExtras(orgId: number, orgType: string, token: string, scopes: string[]): Promise<Record<string, number>> {
    const counts: Record<string, number> = {};
    const tryFetch = async (domain: string, s: string | null, fn: () => Promise<any[]>, mapFn?: (r: any) => any[]) => {
      if (s && !scopes.includes(s) && !this.esi.hasCorpAuth(scopes.join(' '))) return;
      try {
        const rows = await fn();
        const list = mapFn ? mapFn(rows) : rows;
        counts[domain] = await this.saveEsiRecords(domain, orgType, orgId, '', list || []);
      } catch (e: any) {
        if (e?.response?.status !== 404) this.logger.warn(`组织 ${orgId} ${domain} 同步跳过: ${e?.message}`);
      }
    };
    if (orgType === 'corporation') {
      await tryFetch('contract', ESI_SCOPES.CORP_CONTRACTS, () => this.esi.getCorpContracts(orgId, token));
      await tryFetch('order', 'esi-markets.read_corporation_orders.v1', () => this.esi.getCorpOrders(orgId, token));
      await tryFetch('mining-extraction', ESI_SCOPES.CORP_MINING, () => this.esi.getCorpMiningExtractions(orgId, token));
      await tryFetch('mining-observation', ESI_SCOPES.CORP_MINING, () => this.esi.getCorpMiningObservers(orgId, token));
      await tryFetch('starbase', ESI_SCOPES.CORP_STARBASES, () => this.esi.getCorporationStarbases(orgId, token));
      await tryFetch('customs-office', ESI_SCOPES.CORP_CUSTOMS_OFFICES, () => this.esi.getCorporationCustomOffices(orgId, token));
      await tryFetch('facility', ESI_SCOPES.CORP_FACILITIES, () => this.esi.getCorporationFacilities(orgId, token));
      await tryFetch('contact', ESI_SCOPES.CORP_CONTACTS, () => this.esi.getCorporationContacts(orgId, token));
      await tryFetch('standing', ESI_SCOPES.CORP_STANDINGS, () => this.esi.getCorporationStandings(orgId, token));
      await tryFetch('medal', ESI_SCOPES.CORP_MEDALS, () => this.esi.getCorporationMedals(orgId, token));
    }
    return counts;
  }

  /** 战争详情同步：/wars/ 仅返回 ID，逐个拉详情；已有详情的不重复拉取，控制并发 */
  private async syncWarsDetailed(): Promise<any[]> {
    const ids: number[] = await this.esi.getWars();
    const existing = await this.records.find({ where: { domain: 'war' }, select: ['externalId', 'raw'] });
    const localRaw = new Map<string, any>();
    for (const e of existing) {
      try { const o = e.raw ? JSON.parse(e.raw) : null; if (o?.aggressor) localRaw.set(e.externalId, o); } catch { /* ignore */ }
    }
    const pending = ids.filter((id) => !localRaw.has(String(id))).slice(-500);
    const results = new Map<string, any>(localRaw);
    for (let i = 0; i < pending.length; i += 10) {
      const chunk = pending.slice(i, i + 10);
      await Promise.all(chunk.map(async (id) => {
        try { results.set(String(id), await this.esi.getWar(id)); } catch { /* 战争可能已关闭 */ }
      }));
    }
    return ids.map((id) => results.get(String(id)) || { war_id: id });
  }

  /** 公开领域同步（战争/主权/FW/入侵/忠诚店等，无需授权） */
  async syncPublicExtras(): Promise<Record<string, number>> {
    const counts: Record<string, number> = {};
    // 先合并历史遗留的入侵重复行（曾误用 faction_id 作键），再按正确键 upsert
    try {
      const removed = await this.dedupeIncursionRecords();
      if (removed) this.logger.log(`清理入侵重复记录 ${removed} 条`);
    } catch (e: any) {
      this.logger.warn(`入侵重复记录清理跳过: ${e?.message}`);
    }
    const tasks: Array<[string, () => Promise<any>, number]> = [
      ['war', () => this.syncWarsDetailed(), 0],
      ['sovereignty', () => this.esi.getSovereigntyCampaigns(), 0],
      // FW 排行榜是单一对象且无顶层 ID，注入固定 id 保证幂等（否则每次同步新增一条）
      ['fw', async () => {
        const r: any = await this.esi.getFwLeaderboards();
        return r ? [{ ...r, id: 'leaderboard' }] : [];
      }, 0],
      ['incursion', () => this.esi.getIncursions(), 0],
    ];
    for (const [domain, fn, ownerId] of tasks) {
      try {
        const r = await fn();
        const list = Array.isArray(r) ? r : (r ? [r] : []);
        counts[domain] = await this.saveEsiRecords(domain, 'alliance', ownerId, '', list);
      } catch (e: any) {
        this.logger.warn(`公开领域 ${domain} 同步跳过: ${e?.message}`);
      }
    }
    return counts;
  }

  private async syncCharacterFromEsi(account: EveAccount, force: boolean): Promise<Record<string, number>> {
    const counts: Record<string, number> = {};
    const cid = account.characterId;
    const scopes = (account.scopes || '').split(/\s+/).filter(Boolean);

    // 公开信息（角色/军团/联盟）。公开接口只返回 ID，名称用 resolveName 补齐。
    try {
      const info = await this.esi.getCharacter(cid);
      if (info) {
        account.corporationId = info.corporation_id ?? account.corporationId;
        account.allianceId = info.alliance_id ?? account.allianceId;
        if (info.corporation_id && !account.corporationName) {
          account.corporationName = (await this.esi.resolveName(info.corporation_id).catch(() => null)) ?? account.corporationName;
        }
        if (info.alliance_id && !account.allianceName) {
          account.allianceName = (await this.esi.resolveName(info.alliance_id).catch(() => null)) ?? account.allianceName;
        }
      }
    } catch (e) {
      this.logger.warn(`角色 ${cid} 公开信息失败: ${e.message}`);
    }

    // 钱包
    if (scopes.includes(ESI_SCOPES.CHAR_WALLET)) {
      try {
        const balance = await this.withToken(account, (t) => this.esi.getCharacterWallet(cid, t));
        await this.upsertBalance('character', cid, 1, balance);
        counts.wallet = 1;
      } catch (e) {
        this.logger.warn(`角色 ${cid} 钱包失败: ${e.message}`);
      }
      try {
        const journal = await this.withToken(account, (t) => this.esi.getCharacterWalletJournal(cid, t));
        counts.journal = await this.upsertJournals('character', cid, 1, journal);
      } catch (e) {
        this.logger.warn(`角色 ${cid} 钱包日志失败: ${e.message}`);
      }
    }

    // 技能（结构化落表 + 快照兼容，SP 同步回写 membership）
    if (scopes.includes(ESI_SCOPES.CHAR_SKILLS)) {
      try {
        const skills = await this.withToken(account, (t) => this.esi.getCharacterSkills(cid, t));
        if (skills) {
          const rawList = skills.skills || [];
          const labels = await this.skillLabels(rawList.map((s: any) => s.skill_id));
          const list = rawList.map((s: any) => ({
            ...s,
            name: labels[s.skill_id]?.name ?? null,
            category: labels[s.skill_id]?.groupId ?? null,
          }));
          await this.snapshot('character', cid, {
            skills: { totalSp: skills.total_sp, unallocatedSp: skills.unallocated_sp, count: list.length, skills: list },
          });
          await this.saveCharacterSkills(cid, rawList);
          await this.memberships.update({ characterId: cid }, { sp: skills.total_sp ?? 0 });
          counts.skills = list.length;
        }
      } catch (e) {
        this.logger.warn(`角色 ${cid} 技能失败: ${e.message}`);
      }
    }
    if (scopes.includes(ESI_SCOPES.CHAR_SKILLQUEUE)) {
      try {
        const queue = await this.withToken(account, (t) => this.esi.getCharacterSkillQueue(cid, t));
        if (queue?.length) {
          const labels = await this.skillLabels(queue.map((q: any) => q.skill_id));
          await this.snapshot('character', cid, {
            skillQueue: queue.map((q: any) => ({
              ...q,
              name: labels[q.skill_id]?.name ?? null,
              category: labels[q.skill_id]?.groupId ?? null,
            })),
          });
        } else {
          await this.snapshot('character', cid, { skillQueue: queue || [] });
        }
        await this.saveSkillQueue(cid, queue || []);
        counts.skillQueue = queue?.length || 0;
      } catch (e) {
        this.logger.warn(`角色 ${cid} 技能队列失败: ${e.message}`);
      }
    }

    // 位置/在线/舰船
    const locScopes = [ESI_SCOPES.CHAR_LOCATION, ESI_SCOPES.CHAR_ONLINE, ESI_SCOPES.CHAR_SHIP];
    const hasLoc = locScopes.some((s) => scopes.includes(s));
    if (hasLoc) {
      const loc: Record<string, any> = {};
      if (scopes.includes(ESI_SCOPES.CHAR_LOCATION)) {
        try {
          loc.location = await this.withToken(account, (t) => this.esi.getCharacterLocation(cid, t));
          loc.locationName = await this.esi.resolveName(loc.location?.solar_system_id).catch(() => null);
        } catch (e) {
          this.logger.warn(`角色 ${cid} 位置失败: ${e.message}`);
        }
      }
      if (scopes.includes(ESI_SCOPES.CHAR_ONLINE)) {
        try {
          loc.online = await this.withToken(account, (t) => this.esi.getCharacterOnline(cid, t));
        } catch (e) {
          this.logger.warn(`角色 ${cid} 在线状态失败: ${e.message}`);
        }
      }
      if (scopes.includes(ESI_SCOPES.CHAR_SHIP)) {
        try {
          loc.ship = await this.withToken(account, (t) => this.esi.getCharacterShip(cid, t));
        } catch (e) {
          this.logger.warn(`角色 ${cid} 舰船失败: ${e.message}`);
        }
      }
      await this.snapshot('character', cid, { location: loc });
      counts.location = 1;
    }

    // 资产
    if (scopes.includes(ESI_SCOPES.CHAR_ASSETS)) {
      try {
        const list = await this.withToken(account, (t) => this.esi.getCharacterAssets(cid, t));
        counts.assets = await this.saveAssets('character', cid, list, account.accessToken);
      } catch (e: any) {
        // 国服 ESI 当前未开放资产路由（HTTP 404），静默跳过，数据源恢复后自动继续
        if (e?.response?.status !== 404) this.logger.warn(`角色 ${cid} 资产失败: ${e.message}`);
      }
    }

    // 蓝图
    if (scopes.includes(ESI_SCOPES.CHAR_BLUEPRINTS)) {
      try {
        const bps = await this.withToken(account, (t) => this.esi.getCharacterBlueprints(cid, t));
        counts.blueprints = await this.saveAssets('character', cid, (bps || []).map((b) => ({ item_id: b.item_id, type_id: b.type_id, quantity: b.quantity, location_id: b.location_id, is_blueprint_copy: b.is_blueprint_copy })), account.accessToken);
      } catch (e) {
        this.logger.warn(`角色 ${cid} 蓝图失败: ${e.message}`);
      }
    }

    // 克隆/忠诚点/职位/工业
    const misc: Record<string, any> = {};
    if (scopes.includes(ESI_SCOPES.CHAR_CLONES)) {
      try {
        misc.clones = await this.withToken(account, (t) => this.esi.getCharacterClones(cid, t));
      } catch (e) {
        this.logger.warn(`角色 ${cid} 克隆失败: ${e.message}`);
      }
    }
    if (scopes.includes(ESI_SCOPES.CHAR_LOYALTY)) {
      try {
        misc.loyalty = await this.withToken(account, (t) => this.esi.getCharacterLoyalty(cid, t));
      } catch (e) {
        this.logger.warn(`角色 ${cid} 忠诚点失败: ${e.message}`);
      }
    }
    if (scopes.includes(ESI_SCOPES.CHAR_CORP_ROLES)) {
      try {
        misc.roles = await this.withToken(account, (t) => this.esi.getCharacterCorporationRoles(cid, t));
      } catch (e: any) {
        // 军团职位不是核心同步数据，失败时保留已有快照，不阻断角色同步
        this.logger.warn(`角色 ${cid} 军团职位失败: ${e.message}`);
      }
    }
    if (scopes.includes(ESI_SCOPES.CHAR_INDUSTRY)) {
      try {
        misc.industryJobs = await this.withToken(account, (t) => this.esi.getCharacterIndustryJobs(cid, t));
      } catch (e) {
        this.logger.warn(`角色 ${cid} 工业任务失败: ${e.message}`);
      }
    }
    if (Object.keys(misc).length) {
      // 克隆/忠诚/工业的 ID 对照表解析（军团名、建筑名、物品名/分类），随同步持久化
      const cloneRows = Array.isArray(misc.clones) ? misc.clones : misc.clones?.jump_clones || [];
      try {
        await this.labelMiscArrays({ clones: cloneRows, loyalty: misc.loyalty || [], jobs: misc.industryJobs || [] }, account.accessToken);
      } catch (e) {
        this.logger.warn(`角色 ${cid} 名称对照解析失败: ${e.message}`);
      }
      await this.snapshot('character', cid, misc);
    }

    // A/B/C 扩展领域：邮件/采矿/合同/订单/舰队/日历/通知/FW/军团履历/钱包交易
    try {
      const extra = await this.syncCharacterExtras(account, scopes);
      Object.assign(counts, extra);
    } catch (e: any) {
      this.logger.warn(`角色 ${cid} 扩展领域同步失败: ${e?.message}`);
    }

    // 合同专用模块：合同头 + items/bids 的幂等明细同步（可选依赖，失败只 warn）
    if (this.contracts && scopes.includes(ESI_SCOPES.CHAR_CONTRACTS)) {
      try {
        const contractCounts = await this.contracts.syncCharacterContracts(account, account.accessToken);
        Object.assign(counts, contractCounts);
      } catch (e: any) {
        this.logger.warn(`角色 ${cid} 合同明细同步失败: ${e?.message}`);
      }
    }

    return counts;
  }

  // ========================================================== 军团同步 ======

  /** 同步组织数据：联盟走公开信息+成员军团；军团走真实 ESI / Mock */
  async syncOrg(
    orgId: number,
    forceMock = false,
    actor?: { sub: number; role: string },
  ): Promise<{ ok: boolean; message: string; counts: Record<string, number>; warnings?: string[] }> {
    const start = Date.now();
    const org = await this.orgs.findOne({ where: { id: orgId } });
    if (!org) return { ok: false, message: '组织不存在', counts: {} };

    // 手动触发的同步需要校验：管理员可直接同步；普通成员仅可同步自己有军团授权角色在籍的军团/联盟
    if (actor && !(await this.canSyncOrg(actor, org))) {
      const hint =
        org.type === OrgType.ALLIANCE
          ? '权限不足：需有该联盟内完成军团授权（corp scope）的角色才能同步联盟信息'
          : '权限不足：需要绑定该军团且带军团授权的角色后才能同步（可在角色绑定中完成 corp 二次授权）';
      throw new ForbiddenException(hint);
    }

    const useMock = forceMock || !(await this.hasRealAccounts());
    try {
      const counts: Record<string, number> = {};
      const warnings: string[] = [];
      if (org.type === OrgType.ALLIANCE) {
        Object.assign(counts, await this.runAllianceSync(org, useMock, warnings));
      } else if (useMock) {
        await this.syncOrgFromMock(org, counts);
      } else {
        const director = await this.findDirector(org);
        const authorized = director?.accessToken
          ? await this.syncOrgFromEsi(org, director, counts, warnings)
          : false;
        if (!authorized) counts.members = await this.syncPublicCorporation(org);
      }
      const source = org.type === OrgType.ALLIANCE ? 'alliance' : 'corporation';
      const baseMessage = org.type === OrgType.ALLIANCE ? '联盟信息同步完成' : '组织数据同步完成';
      const message = warnings.length ? `${baseMessage}（部分数据未同步：${warnings.join('；')}）` : baseMessage;
      await this.log(source, orgId, warnings.length ? 'partial' : 'success', message, Date.now() - start);
      return { ok: true, message: warnings.length ? message : '同步完成', counts, warnings };
    } catch (e: any) {
      await this.log(org.type === OrgType.ALLIANCE ? 'alliance' : 'corporation', orgId, 'failed', e?.message || '同步失败', Date.now() - start);
      return { ok: false, message: e?.message || '同步失败', counts: {}, warnings: [] };
    }
  }

  /**
   * 校验当前用户是否可触发指定组织的同步：
   * - admin / officer / super_admin 始终放行（管理口径）；
   * - 普通 member/viewer：军团需自己账号在该军团且在籍拥有军团授权（corp scope）；
   *   联盟需自己账号在联盟内的某个军团完成军团授权。
   */
  private async canSyncOrg(actor: { sub: number; role: string }, org: Organization): Promise<boolean> {
    if (['admin', 'officer', 'super_admin'].includes(actor.role)) return true;
    // 平台账号=名下聚合角色并集；EVE 角色身份=自身账号。二者都可用该集合换算
    const mine = await this.accounts.find({
      where: [{ user: { id: actor.sub } }, { platformUser: { id: actor.sub } }],
    });
    const authed = mine.filter((a) => this.esi.hasCorpAuth(a.scopes));
    if (org.type === OrgType.CORPORATION) return authed.some((a) => a.corporationId === org.id);
    if (org.type === OrgType.ALLIANCE) return authed.some((a) => a.allianceId === org.id);
    return false;
  }

  /**
   * 选取可作为军团数据拉取代理的账号（需具备军团管理授权）。
   * 仅做「个人授权」的角色不能拉取军团级数据，其所在军团只会退化为公开/成员数同步。
   */
  private async findDirector(org: Organization): Promise<EveAccount | null> {
    const members = await this.memberships.find({ where: { orgId: org.id, isActive: true } });
    for (const m of members.slice(0, 100)) {
      const account = await this.accounts.findOne({ where: { characterId: m.characterId } });
      if (account?.accessToken && this.esi.hasCorpAuth(account.scopes)) return account;
    }
    return null;
  }

  /** 选取可作为军团建筑拉取代理的账号（需具备 esi-corporations.read_structures.v1） */
  private async findStructuresDirector(orgId: number): Promise<EveAccount | null> {
    const members = await this.memberships.find({ where: { orgId, isActive: true } });
    for (const m of members.slice(0, 100)) {
      const account = await this.accounts.findOne({ where: { characterId: m.characterId } });
      if (account?.accessToken && this.hasScope(account, ESI_SCOPES.CORP_STRUCTURES)) return account;
    }
    return null;
  }

  /**
   * 同步前一次性校验军团代理 token：成员接口用于拿真实成员数，钱包接口只作为其他军团域的权限探测。
   * 钱包/建筑等域 403 时只跳过对应数据，不再逐域重试，也不再用公开成员的 0 覆盖真实成员数。
   */
  private async prepareDirectorToken(
    org: Organization,
    director: EveAccount,
    scopes: string[],
  ): Promise<{ memberIds: number[] | null; wallets: any[] | null; unavailableMessage: string | null }> {
    let unavailableMessage: string | null = null;
    const expiresAt = director.tokenExpiresAt ? new Date(director.tokenExpiresAt).getTime() : 0;
    if (!expiresAt || expiresAt - Date.now() < 60_000) {
      if (!director.refreshToken) {
        unavailableMessage = describeRefreshFailure(new Error('无 refresh_token'), director.characterName);
      } else {
        try {
          if (this.tokenService) {
            const token = await this.tokenService.refresh(director);
            director.accessToken = token;
            // 统一服务已从 DB 重读并双表回写；同步 scopes 供本次同步使用
            const latest = await this.accounts.findOne({ where: { id: director.id } });
            if (latest?.scopes) {
              director.scopes = latest.scopes;
              const refreshed = latest.scopes.split(/\s+/).filter(Boolean);
              scopes.splice(0, scopes.length, ...refreshed);
            }
          } else {
            const pair = await this.esi.refreshAccessToken(director.refreshToken);
            director.accessToken = pair.accessToken;
            director.tokenExpiresAt = new Date(Date.now() + pair.expiresIn * 1000);
            if (pair.refreshToken) director.refreshToken = pair.refreshToken;
            if (pair.scopes) {
              director.scopes = pair.scopes;
              const refreshed = pair.scopes.split(/\s+/).filter(Boolean);
              scopes.splice(0, scopes.length, ...refreshed);
            }
            await this.accounts.save(director);
          }
        } catch (e: any) {
          unavailableMessage = describeRefreshFailure(e, director.characterName);
        }
      }
    }

    let memberIds: number[] | null = null;
    if (scopes.includes(ESI_SCOPES.CORP_MEMBERS)) {
      try {
        memberIds = await this.withToken(director, (t) => this.esi.getCorporationMembers(org.id, t), {
          requiredScopes: [ESI_SCOPES.CORP_MEMBERS],
        });
      } catch (e: any) {
        const detail = String(e?.message || e);
        if (detail.includes('这不是授权过期') || detail.includes('refresh_token') || detail.includes('缺少必要 ESI 权限')) {
          throw e;
        }
        if (e?.response?.status === 403 || detail.includes('403')) {
          throw new Error(`${director.characterName} 没有军团成员 ESI 权限或游戏内角色`);
        }
        throw new Error(`${director.characterName} 的 ESI 授权不可用：${detail}`);
      }
    }

    let wallets: any[] | null = null;
    if (scopes.includes(ESI_SCOPES.CORP_WALLETS) && !unavailableMessage) {
      try {
        wallets = await this.withToken(director, (t) => this.esi.getCorporationWallets(org.id, t), {
          requiredScopes: [ESI_SCOPES.CORP_WALLETS],
        });
      } catch (e: any) {
        const detail = String(e?.message || e);
        unavailableMessage = detail.includes('这不是授权过期') || detail.includes('refresh_token') || detail.includes('缺少必要 ESI 权限')
          ? detail
          : e?.response?.status === 403 || detail.includes('403')
            ? `${director.characterName} 没有军团数据 ESI 权限或游戏内管理角色，已跳过钱包/建筑等授权数据`
            : `${director.characterName} 的军团授权不可用，已跳过钱包/建筑等授权数据：${detail}`;
      }
    }
    return { memberIds, wallets, unavailableMessage };
  }

  private async syncOrgFromEsi(org: Organization, director: EveAccount, counts: Record<string, number>, warnings: string[]): Promise<boolean> {
    const scopes = (director.scopes || '').split(/\s+/).filter(Boolean);
    const id = org.id;

    // 成员接口失败才回退公开同步；其他军团域失败只跳过，不覆盖已拿到的成员数
    let memberIds: number[] | null = null;
    let wallets: any[] | null = null;
    let unavailableMessage: string | null = null;
    try {
      const probed = await this.prepareDirectorToken(org, director, scopes);
      memberIds = probed.memberIds;
      wallets = probed.wallets;
      unavailableMessage = probed.unavailableMessage;
      if (unavailableMessage) {
        this.logger.warn(`军团 ${id} 授权域不可用: ${unavailableMessage}`);
        warnings.push(unavailableMessage);
      }
    } catch (e: any) {
      const message = e?.message || '军团授权不可用';
      this.logger.warn(`军团 ${id} 授权预检失败: ${message}`);
      warnings.push(message);
      return false;
    }

    // 成员列表（复用预检结果，避免重复拉取）
    if (scopes.includes(ESI_SCOPES.CORP_MEMBERS)) {
      try {
        const ids = memberIds ?? await this.withToken(director, (t) => this.esi.getCorporationMembers(id, t));
        const names = await this.esi.resolveNames(ids);
        for (const cid of ids || []) {
          await this.upsertMembership(org, cid, names[cid]?.name || `角色#${cid}`, undefined, 0, [], undefined);
        }
        counts.members = (ids || []).length;
      } catch (e) {
        this.logger.warn(`军团 ${id} 成员失败: ${e.message}`);
      }
    }

    // 成员追踪（最近登录 / 所在星系 / 舰船）
    if (!unavailableMessage && scopes.includes(ESI_SCOPES.CORP_TRACKING)) {
      try {
        const tracking = await this.withToken(director, (t) => this.esi.getCorporationMemberTracking(id, t));
        const systemIds = (tracking || []).map((t: any) => t.location_id).filter(Boolean);
        const names = await this.withToken(director, (t) => this.esi.resolveNames(systemIds, t));
        for (const tr of tracking || []) {
          const m = await this.memberships.findOne({ where: { characterId: tr.character_id, orgId: id } });
          if (m) {
            m.lastLogin = tr.logon_date ? new Date(tr.logon_date) : m.lastLogin;
            m.locationName = names[tr.location_id]?.name || m.locationName;
            await this.memberships.save(m);
          }
        }
        counts.tracking = (tracking || []).length;
      } catch (e) {
        this.logger.warn(`军团 ${id} 成员追踪失败: ${e.message}`);
      }
    }

    // 钱包 + 钱包日志（军税来源）
    if (!unavailableMessage && scopes.includes(ESI_SCOPES.CORP_WALLETS)) {
      try {
        const rows = wallets ?? await this.withToken(director, (t) => this.esi.getCorporationWallets(id, t));
        for (const w of rows || []) {
          await this.upsertBalance('corporation', id, w.division, w.balance);
        }
        counts.wallets = (rows || []).length;
      } catch (e) {
        this.logger.warn(`军团 ${id} 钱包失败: ${e.message}`);
      }
      try {
        let totalJournal = 0;
        for (let division = 1; division <= 7; division++) {
          try {
            const journal = await this.withToken(director, (t) => this.esi.getCorporationWalletJournal(id, t, division));
            totalJournal += await this.upsertJournals('corporation', id, division, journal);
          } catch (e) {
            if (e?.response?.status !== 404) this.logger.warn(`军团 ${id} 钱包${division}日志失败: ${e.message}`);
          }
        }
        counts.journal = totalJournal;
        counts.taxRecords = await this.aggregateTaxes(org);
      } catch (e) {
        this.logger.warn(`军团 ${id} 钱包日志失败: ${e.message}`);
      }
    }

    // 资产
    if (!unavailableMessage && scopes.includes(ESI_SCOPES.CORP_ASSETS)) {
      try {
        const list = await this.withToken(director, (t) => this.esi.getCorporationAssets(id, t));
        counts.assets = await this.saveAssets('corporation', id, list, director.accessToken);
      } catch (e: any) {
        // 国服 ESI 当前未开放资产路由（HTTP 404），静默跳过，数据源恢复后自动继续
        if (e?.response?.status !== 404) this.logger.warn(`军团 ${id} 资产失败: ${e.message}`);
      }
    }

    // 蓝图
    if (!unavailableMessage && scopes.includes(ESI_SCOPES.CORP_BLUEPRINTS)) {
      try {
        const bps = await this.withToken(director, (t) => this.esi.getCorporationBlueprints(id, t));
        counts.blueprints = await this.saveAssets('corporation', id, (bps || []).map((b: any) => ({ item_id: b.item_id, type_id: b.type_id, quantity: b.quantity, location_id: b.location_id, is_blueprint_copy: b.is_blueprint_copy })), director.accessToken);
      } catch (e) {
        this.logger.warn(`军团 ${id} 蓝图失败: ${e.message}`);
      }
    }

    // 建筑（独立落库，便于列表/筛选），其余 corpExtra 存快照
    const corpExtra: Record<string, any> = {};
    if (!unavailableMessage && scopes.includes(ESI_SCOPES.CORP_STRUCTURES)) {
      try {
        const raw = await this.withToken(director, (t) => this.esi.getCorporationStructures(id, t), { refreshOnNotFound: true });
        counts.structures = await this.structures.saveStructures(id, raw || []);
        await this.structures.resolveNames({ corporationId: id }, (ids) => this.esi.resolveNames(ids));
        await this.structures.enrichLocations({ corporationId: id }, (sids) => this.resolveSystemCosmic(sids));
      } catch (e: any) {
        const status = e?.response?.status;
        const message = status === 403 || String(e?.message || '').includes('403')
          ? `建筑未同步：${director.characterName} 没有建筑 ESI 权限或游戏内建筑管理角色`
          : `建筑同步失败：${e?.message || e}`;
        this.logger.warn(`军团 ${id} ${message}`);
        warnings.push(message);
      }
    } else if (!unavailableMessage) {
      const message = `建筑未同步：角色缺少 ${ESI_SCOPES.CORP_STRUCTURES} 授权（游戏内建筑管理权不等于 ESI scope）`;
      this.logger.warn(`军团 ${id} ${message}`);
      warnings.push(message);
    }
    if (!unavailableMessage && scopes.includes(ESI_SCOPES.CORP_DIVISIONS)) {
      try {
        corpExtra.divisions = await this.withToken(director, (t) => this.esi.getCorporationDivisions(id, t));
      } catch (e) {
        this.logger.warn(`军团 ${id} 分部失败: ${e.message}`);
      }
    }
    if (!unavailableMessage && scopes.includes(ESI_SCOPES.CORP_INDUSTRY)) {
      try {
        corpExtra.industryJobs = await this.withToken(director, (t) => this.esi.getCorporationIndustryJobs(id, t));
      } catch (e) {
        this.logger.warn(`军团 ${id} 工业失败: ${e.message}`);
      }
    }
    if (!unavailableMessage && Object.keys(corpExtra).length) {
      await this.snapshot('corporation', id, corpExtra);
    }

    // 扩展领域：军团合同/订单/月球开采/采矿观察/钱包交易明细
    if (!unavailableMessage) {
      try {
        const extra = await this.syncOrgExtras(id, String(org.type), director.accessToken, scopes);
        Object.assign(counts, extra);
      } catch (e: any) {
        this.logger.warn(`军团 ${id} 扩展领域同步失败: ${e?.message}`);
      }
    }

    // 合同专用模块：军团合同头 + items/bids 的幂等明细同步（可选依赖，失败只 warn）
    // 不写入 warnings、不改变本方法返回值，保持现有组织同步语义不变。
    if (this.contracts && !unavailableMessage && scopes.includes(ESI_SCOPES.CORP_CONTRACTS)) {
      try {
        const contractCounts = await this.contracts.syncCorporationContracts(org, director.accessToken);
        Object.assign(counts, contractCounts);
      } catch (e: any) {
        this.logger.warn(`军团 ${id} 合同明细同步失败: ${e?.message}`);
      }
    }
    return true;
  }

  /** ESI 军团公开信息 → 增量更新字段（成员数/税率/CEO/创建人/成立日期/描述/官网） */
  private corpPublicPatch(info: any, org?: Organization): Partial<Organization> {
    const patch: Partial<Organization> = {};
    if (!info) return patch;
    if (info.member_count != null && info.member_count !== org?.esiMemberCount) patch.esiMemberCount = info.member_count;
    if (info.tax_rate != null && info.tax_rate !== org?.esiTaxRate) patch.esiTaxRate = info.tax_rate;
    if (info.ceo_id != null && info.ceo_id !== org?.ceoId) patch.ceoId = info.ceo_id;
    if (info.creator_id != null && info.creator_id !== org?.creatorId) patch.creatorId = info.creator_id;
    const founded = info.date_founded ? String(info.date_founded).slice(0, 10) : null;
    if (founded && founded !== org?.dateFounded) patch.dateFounded = founded;
    const desc = decodeCorpDescription(info.description);
    if (desc !== org?.description) patch.description = desc;
    const site = cleanCorpUrl(info.url);
    if (site !== org?.url) patch.url = site;
    return patch;
  }

  /** 真实 ESI：军团公开信息（成员数/税率/CEO/创建人/成立/描述/官网），回填快照供展示 */
  private async syncPublicCorporation(org: Organization): Promise<number> {
    const data = await this.esi.getCorporation(org.id);
    if (data) {
      const patch = this.corpPublicPatch(data, org);
      if (Object.keys(patch).length) await this.orgs.save(this.orgs.merge(org, patch));
      // CEO/创建人姓名解析写回（universe/names 一次批量）
      if (data.ceo_id || data.creator_id) await this.resolveLeaderNames([org]);
    }
    return data?.member_count ?? 0;
  }

  /** 批量把角色 ID（CEO/创建人/联盟创建者）解析成名字写回（无 ID 自动跳过） */
  private async resolveLeaderNames(rows: Organization[]) {
    const ids = [...new Set(rows.flatMap((r) => [r.ceoId, r.creatorId]).filter((v) => v != null))] as number[];
    if (!ids.length) return;
    let names: Record<number, { name: string; category: string }> = {};
    try {
      names = await this.esi.resolveNames(ids);
    } catch (e: any) {
      this.logger.warn(`CEO/创建人角色名解析失败: ${e.message}`);
      return;
    }
    for (const row of rows) {
      const patch: Partial<Organization> = {};
      if (row.ceoId != null && names[row.ceoId]?.name) patch.ceoName = names[row.ceoId].name;
      if (row.creatorId != null && names[row.creatorId]?.name) patch.creatorName = names[row.creatorId].name;
      if (Object.keys(patch).length) await this.orgs.save(this.orgs.merge(row, patch));
    }
  }

  /** 联盟同步：成员军团列表 + 公开信息（含执行军团标记） */
  async syncAlliance(orgId: number): Promise<{ ok: boolean; message: string; counts: Record<string, number>; warnings?: string[] }> {
    const start = Date.now();
    const org = await this.orgs.findOne({ where: { id: orgId } });
    if (!org || org.type !== OrgType.ALLIANCE) return { ok: false, message: '组织不存在或不是联盟', counts: {}, warnings: [] };
    try {
      const warnings: string[] = [];
      const counts = await this.runAllianceSync(org, false, warnings);
      const baseMessage = `联盟信息同步完成（${counts.corps ?? 0} 个军团）`;
      const message = warnings.length ? `${baseMessage}（部分数据未同步：${warnings.join('；')}）` : baseMessage;
      await this.log('alliance', orgId, warnings.length ? 'partial' : 'success', message, Date.now() - start);
      return { ok: true, message: warnings.length ? message : '同步完成', counts, warnings };
    } catch (e: any) {
      await this.log('alliance', orgId, 'failed', e?.message || '同步失败', Date.now() - start);
      return { ok: false, message: e?.message || '同步失败', counts: {}, warnings: [] };
    }
  }

  /**
   * 联盟同步主体：回填联盟公开元数据（名称/Ticker/执行军团/成立日期），
   * 并登记联盟下属军团。useMock=true 时走演示数据。
   */
  private async runAllianceSync(org: Organization, useMock: boolean, warnings: string[] = []): Promise<Record<string, number>> {
    const counts: Record<string, number> = {};
    if (useMock) {
      await this.syncAllianceFromMock(org, counts);
      return counts;
    }

    // 需要解析姓名的角色（CEO/创建人/联盟创建者），一轮结束后批量解析
    const leaderRows: Organization[] = [];

    // 1) 联盟公开信息：执行军团 / 成立日期 / 创建人(creator_id) 等
    try {
      const info = await this.esi.getAlliance(org.id);
      if (info) {
        const patch: Partial<Organization> = {};
        if (info.name && info.name !== org.name) patch.name = info.name;
        if (info.ticker && info.ticker !== org.ticker) patch.ticker = info.ticker;
        if (info.executor_corporation_id && info.executor_corporation_id !== org.executorCorporationId) {
          patch.executorCorporationId = info.executor_corporation_id;
        }
        if (info.date_founded && String(info.date_founded).slice(0, 10) !== org.dateFounded) {
          patch.dateFounded = String(info.date_founded).slice(0, 10);
        }
        if (info.creator_id && info.creator_id !== org.creatorId) patch.creatorId = info.creator_id;
        if (Object.keys(patch).length) await this.orgs.save(this.orgs.merge(org, patch));
        if (org.creatorId) leaderRows.push(org); // 联盟创建者姓名稍后批量解析
        counts.alliance = 1;
      }
    } catch (e: any) {
      this.logger.warn(`联盟 ${org.id} 公开信息失败: ${e.message}`);
    }

    // 2) 下属军团列表：未注册的自动加入（只读可见，isManaged=false）；
    //    所有下属军团都刷新 ESI 公开信息（成员数/税率/CEO/创建人/成立/描述/官网，均无需授权）
    const corps = await this.esi.getAllianceCorporations(org.id);
    let registered = 0;
    for (const cid of corps || []) {
      const exists = await this.orgs.findOne({ where: { id: cid } });
      if (!exists) {
        try {
          const info = await this.esi.getCorporation(cid);
          if (!info?.name) {
            this.logger.warn(`联盟 ${org.id} 军团 ${cid} 公开信息缺失`);
            continue;
          }
          const created = this.orgs.create({
            id: cid,
            type: OrgType.CORPORATION,
            name: info.name,
            ticker: info.ticker,
            allianceId: org.id,
            isManaged: false,
            taxRate: 0,
            ...this.corpPublicPatch(info),
          });
          await this.orgs.save(created);
          if (info.ceo_id || info.creator_id) leaderRows.push(created);
          registered++;
        } catch (e) {
          this.logger.warn(`联盟 ${org.id} 军团 ${cid} 登记失败: ${e.message}`);
        }
      } else if (exists.type === OrgType.CORPORATION) {
        // 已登记的军团：刷新归属联盟 + 公开快照（成员数/税率/CEO/创建人/成立/描述/官网）
        try {
          const info = await this.esi.getCorporation(cid);
          const patch = this.corpPublicPatch(info ?? {}, exists);
          if (exists.allianceId !== org.id) patch.allianceId = org.id; // 角色换盟等场景
          if (Object.keys(patch).length) await this.orgs.save(this.orgs.merge(exists, patch));
          if (info?.ceo_id || info?.creator_id) leaderRows.push(exists);
        } catch (e) {
          this.logger.warn(`联盟 ${org.id} 军团 ${cid} 公开信息刷新失败: ${e.message}`);
        }
      }
    }
    // 3) 联盟建筑：ESI 没有联盟建筑端点，按下辖军团逐个用军团建筑 scope 拉取，并同时标记联盟归属
    const allianceCorps = await this.orgs.find({ where: { allianceId: org.id, type: OrgType.CORPORATION } });
    let syncedCorps = 0;
    counts.structures = 0;
    for (const corp of allianceCorps) {
      const director = await this.findStructuresDirector(corp.id);
      if (!director?.accessToken) continue;
      try {
        const raw = await this.withToken(director, (t) => this.esi.getCorporationStructures(corp.id, t), { refreshOnNotFound: true });
        counts.structures += await this.structures.saveStructures(corp.id, raw || [], org.id);
        await this.structures.resolveNames({ corporationId: corp.id }, (ids) => this.esi.resolveNames(ids));
        await this.structures.enrichLocations({ corporationId: corp.id }, (sids) => this.resolveSystemCosmic(sids));
        syncedCorps++;
      } catch (e: any) {
        const message = `军团 ${corp.id} 建筑同步失败：${e?.message || e}`;
        this.logger.warn(`联盟 ${org.id} ${message}`);
        warnings.push(message);
      }
    }
    if (!syncedCorps) {
      const message = `建筑未同步：联盟下辖军团无具备 ${ESI_SCOPES.CORP_STRUCTURES} 授权的活跃角色`;
      this.logger.warn(`联盟 ${org.id} ${message}`);
      warnings.push(message);
    }
    // 3.5) 联盟联系人：任一下辖军团成员角色具备联盟联系人 scope 即可拉取
    try {
      let contactsFetched = false;
      for (const corp of allianceCorps) {
        const corpAccounts = await this.accounts.find({ where: { corporationId: corp.id } });
        const holder = corpAccounts.find(
          (a) => (a.accessToken || a.refreshToken) && (a.scopes || '').split(/\s+/).includes(ESI_SCOPES.ALLIANCE_CONTACTS),
        );
        if (!holder) continue;
        const rows = await this.withToken(holder, (t) => this.esi.getAllianceContacts(org.id, t));
        counts.contacts = await this.saveEsiRecords('contact', 'alliance', org.id, org.name, rows || []);
        contactsFetched = true;
        break;
      }
      if (!contactsFetched) {
        this.logger.warn(`联盟 ${org.id} 联系人未同步：下辖军团无角色具备 ${ESI_SCOPES.ALLIANCE_CONTACTS} 授权`);
      }
    } catch (e: any) {
      this.logger.warn(`联盟 ${org.id} 联系人同步失败: ${e?.message || e}`);
    }
    // 4) CEO/创建人/联盟创建者角色名（universe/names 一次批量解析后写回）
    await this.resolveLeaderNames(leaderRows);
    counts.corps = (corps || []).length;
    counts.registered = registered;
    return counts;
  }

  /** 演示数据下的联盟同步：回填执行军团/成立日期并统计下属军团 */
  private async syncAllianceFromMock(org: Organization, counts: Record<string, number>) {
    const a = ALLIANCES.find((x) => x.id === org.id);
    if (a) {
      const patch: Partial<Organization> = {};
      if (a.name && a.name !== org.name) patch.name = a.name;
      if (a.ticker && a.ticker !== org.ticker) patch.ticker = a.ticker;
      if (a.executorCorpId && a.executorCorpId !== org.executorCorporationId) patch.executorCorporationId = a.executorCorpId;
      if (a.dateFounded && a.dateFounded !== org.dateFounded) patch.dateFounded = a.dateFounded;
      if (Object.keys(patch).length) await this.orgs.save(this.orgs.merge(org, patch));
    }
    counts.alliance = 1;
    const corps = await this.orgs.find({ where: { type: OrgType.CORPORATION, allianceId: org.id } });
    counts.corps = corps.length;
    // 联盟建筑（演示数据）
    const structures = mockAllianceStructures(org.id);
    if (structures.length) {
      counts.structures = await this.structures.saveAllianceStructures(org.id, structures);
      await this.structures.resolveNames({ allianceId: org.id }, async () => mockStructureNames(structures));
      await this.structures.enrichLocations({ allianceId: org.id }, async (sids) => mockSystemCosmic(sids));
    }
  }

  // ======================================================== 落库工具 ========

  private async upsertBalance(ownerType: 'character' | 'corporation', ownerId: number, division: number, balance: number) {
    const existing = await this.balances.findOne({ where: { ownerType, ownerId, division } });
    if (existing) {
      existing.balance = balance;
      await this.balances.save(existing);
    } else {
      await this.balances.save(this.balances.create({ ownerType, ownerId, division, balance }));
    }
  }

  /** 增量写入钱包日志（journalId 去重），返回新增条数 */
  private async upsertJournals(ownerType: 'character' | 'corporation', ownerId: number, division: number, list: any[]): Promise<number> {
    if (!list || !list.length) return 0;
    let added = 0;
    for (const j of list) {
      if (j.id == null) continue;
      const exists = await this.journals.findOne({ where: { journalId: j.id } });
      if (exists) continue;
      const charName = j.first_party_id ? await this.esi.resolveName(j.first_party_id).catch(() => null) : null;
      await this.journals.save(
        this.journals.create({
          ownerType,
          ownerId,
          division,
          journalId: j.id,
          date: new Date(j.date),
          refType: j.ref_type,
          characterId: j.first_party_id ?? null,
          characterName: charName || null,
          amount: j.amount,
          balance: j.balance,
          reason: j.reason,
          contextId: j.context_id ?? null,
        }),
      );
      added++;
    }
    return added;
  }

  /** 资产/蓝图落库：全量覆盖（先清后插） */
  private async saveAssets(ownerType: 'character' | 'corporation', ownerId: number, list: any[], token?: string): Promise<number> {
    await this.assets.delete({ ownerType, ownerId });
    if (!list || !list.length) return 0;

    const typeIds = [...new Set(list.map((a) => a.type_id).filter(Boolean))];
    const names = await this.esi.resolveNames(typeIds, token);
    const locationIds = [...new Set(list.map((a) => a.location_id).filter(Boolean))];
    const locNames = await this.esi.resolveNames(locationIds, token);

    for (const a of list) {
      const typeName = names[a.type_id]?.name || `#${a.type_id}`;
      const isBlueprint = a.is_blueprint_copy != null || a.is_blueprint == true;
      const price = await this.marketPrice(a.type_id);
      await this.assets.save(
        this.assets.create({
          ownerType,
          ownerId,
          itemId: a.item_id,
          typeId: a.type_id,
          typeName,
          locationId: a.location_id ?? null,
          locationName: locNames[a.location_id]?.name || (a.location_flag ? `[${a.location_flag}]` : null),
          quantity: a.quantity || 1,
          isBlueprint,
          isSingleton: Boolean(a.is_singleton),
          estimatedValue: isBlueprint ? price : price * (a.quantity || 1),
        }),
      );
    }
    return list.length;
  }

  /** 从军团钱包日志聚合军税：player_tax/player_donation 按 角色×年月 汇总 */
  private async aggregateTaxes(org: Organization): Promise<number> {
    const rows: Array<{ ym: string; characterId: number | null; characterName: string | null; total: number }> = await this.journals
      .createQueryBuilder('j')
      .select(`strftime('%Y-%m', j.date)`, 'ym')
      .addSelect('j.characterId', 'characterId')
      .addSelect('j.characterName', 'characterName')
      .addSelect('SUM(j.amount)', 'total')
      .where('j.ownerType = :t AND j.ownerId = :orgId AND j.refType IN (:...types)', {
        t: 'corporation',
        orgId: org.id,
        types: TAX_REF_TYPES,
      })
      .groupBy(`strftime('%Y-%m', j.date), j.characterId`)
      .getRawMany();

    // 每月只推送 1 次：按「组织 + 当前自然月（北京时间）」去重，避免每小时同步重复刷屏
    const bj = new Date(Date.now() + 8 * 3600_000);
    const currentMonth = `${bj.getUTCFullYear()}-${String(bj.getUTCMonth() + 1).padStart(2, '0')}`;
    const pushKey = `${org.id}:${currentMonth}`;

    // 覆盖式写入：清空该组织的税单后重建（与是否推送无关，账目始终刷新）
    await this.taxes.delete({ orgId: org.id });
    let n = 0;
    for (const r of rows) {
      if (!r.characterId || !r.ym) continue;
      const [y, m] = r.ym.split('-');
      const existing = await this.taxes.findOne({
        where: { orgId: org.id, characterId: r.characterId, year: Number(y), month: Number(m) },
      });
      if (existing) {
        existing.amount = Math.round(r.total);
        await this.taxes.save(existing);
      } else {
        await this.taxes.save(
          this.taxes.create({
            orgId: org.id,
            orgName: org.name,
            characterId: r.characterId,
            characterName: r.characterName || `角色#${r.characterId}`,
            year: Number(y),
            month: Number(m),
            amount: Math.round(r.total),
          }),
        );
      }
      n++;
    }
    if (n > 0) {
      try {
        const pushedThisMonth = await this.notify.hasPushedMeta('月度军税账单已生成', 'pushKey', pushKey);
        if (!pushedThisMonth) {
          await this.notify.push({
            title: '月度军税账单已生成',
            body: `${org.name} 本期共聚合 ${n} 条成员税单，可在「财务与税务」查看与导出。`,
            channel: 'inapp',
            event: 'tax',
            meta: { orgId: org.id, orgName: org.name, count: n, pushKey },
          });
        }
      } catch {}
    }
    return n;
  }

  // ========================================================== Mock 数据 ======

  private async syncOrgFromMock(org: Organization, counts: Record<string, number>) {
    if (org.type === OrgType.CORPORATION) {
      // 钱包余额（1~7 分部，演示）
      for (let d = 1; d <= 7; d++) {
        const base = d * 2_000_000_000 + Math.random() * 8_000_000_000;
        await this.upsertBalance('corporation', org.id, d, Math.round(base));
      }
      counts.wallets = 7;

      const members = mockCorporationMembers(org.id);
      for (const m of members) {
        await this.upsertMembership(org, m.characterId, m.characterName, m.sp, m.monthlyTax, m.roles, m.lastLogin);
      }
      counts.members = members.length;

      const assets = mockCorporationAssets(org.id);
      await this.assets.delete({ ownerType: 'corporation', ownerId: org.id });
      for (const a of assets) {
        await this.assets.save(
          this.assets.create({
            ownerType: 'corporation',
            ownerId: org.id,
            itemId: a.itemId,
            typeId: a.typeId,
            typeName: a.typeName,
            locationId: a.locationId,
            locationName: a.locationName,
            quantity: a.quantity,
            isBlueprint: a.isBlueprint,
            isSingleton: a.isSingleton,
            estimatedValue: a.estimatedValue,
          }),
        );
      }
      counts.assets = assets.length;

      const taxRecords = mockTaxRecords(org.id, org.name);
      await this.taxes.delete({ orgId: org.id });
      for (const t of taxRecords) {
        await this.taxes.save(
          this.taxes.create({
            orgId: org.id,
            orgName: org.name,
            characterId: t.characterId,
            characterName: t.characterName,
            year: t.year,
            month: t.month,
            amount: Math.round(t.amount),
          }),
        );
      }
      counts.taxRecords = taxRecords.length;

      // 建筑（Upwell 结构等）：与真实同步口径一致，独立落库供列表/筛选
      const structures = mockCorporationStructures(org.id);
      if (structures.length) {
        counts.structures = await this.structures.saveStructures(org.id, structures);
        await this.structures.resolveNames({ corporationId: org.id }, async () => mockStructureNames(structures));
        await this.structures.enrichLocations({ corporationId: org.id }, async (sids) => mockSystemCosmic(sids));
      }
    }
  }

  private async upsertMembership(
    org: Organization,
    characterId: number,
    characterName: string,
    sp?: number,
    monthlyTax = 0,
    roles: string[] = [],
    lastLogin?: Date,
  ) {
    if (sp === undefined) {
      const snap = await this.snapshots.findOne({ where: { ownerType: 'character', ownerId: characterId } });
      if (snap) {
        const p = JSON.parse(snap.payload);
        sp = p?.skills?.totalSp ?? p?.totalSp ?? undefined;
      }
    }
    const existing = await this.memberships.findOne({ where: { characterId, orgId: org.id } });
    const now = new Date();
    if (existing) {
      existing.characterName = characterName;
      if (sp !== undefined) existing.sp = sp;
      existing.monthlyTax = monthlyTax;
      existing.roles = JSON.stringify(roles);
      if (lastLogin) existing.lastLogin = lastLogin;
      existing.isActive = true;
      existing.lastActivityAt = now;
      existing.activityTier = MembersService.tierFromActivity(now, true);
      await this.memberships.save(existing);
    } else {
      await this.memberships.save(
        this.memberships.create({
          characterId,
          characterName,
          orgType: org.type,
          orgId: org.id,
          sp: sp ?? 0,
          monthlyTax,
          roles: JSON.stringify(roles),
          lastLogin: lastLogin || new Date(),
          isActive: true,
          joinedAt: new Date(),
          lastActivityAt: now,
          activityTier: 'active',
        }),
      );
    }
  }

  /** 初始化演示组织（首次运行或点击"导入演示数据"） */
  async seedDemoData(): Promise<{ orgs: number; members: number }> {
    let orgCount = 0;
    let memberCount = 0;

    const existingAlliance = await this.orgs.find({ where: { type: OrgType.ALLIANCE } });
    if (existingAlliance.length === 0) {
      for (const a of ALLIANCES) {
        await this.orgs.save(
          this.orgs.create({
            id: a.id,
            type: OrgType.ALLIANCE,
            name: a.name,
            ticker: a.ticker,
            isManaged: true,
            taxRate: a.taxRate,
            executorCorporationId: a.executorCorpId,
            dateFounded: a.dateFounded,
          }),
        );
        orgCount++;
      }
      for (const c of CORPS) {
        await this.orgs.save(
          this.orgs.create({
            id: c.id,
            type: OrgType.CORPORATION,
            name: c.name,
            ticker: c.ticker,
            allianceId: c.allianceId,
            isManaged: true,
            taxRate: c.taxRate,
          }),
        );
        orgCount++;
      }
    } else {
      orgCount = await this.orgs.count();
    }
    // 已导入过的演示联盟也补齐执行军团/成立时间等元数据
    for (const a of ALLIANCES) {
      const org = await this.orgs.findOne({ where: { id: a.id, type: OrgType.ALLIANCE } });
      if (!org) continue;
      const tmp: Record<string, number> = {};
      await this.syncAllianceFromMock(org, tmp);
    }

    const corps = await this.orgs.find({ where: { type: OrgType.CORPORATION, isManaged: true } });
    for (const c of corps) {
      const res = await this.syncOrg(c.id, true);
      memberCount += res.counts.members || 0;
    }
    return { orgs: orgCount, members: memberCount };
  }

  /** 按实体元数据删除匹配记录，避免把表名/列名写死在清理逻辑中 */
  private async deleteWhere(target: Function, conditions: Record<string, unknown[]>): Promise<number> {
    const entries = Object.entries(conditions).filter(([, values]) => values.length > 0);
    if (!entries.length) return 0;
    const metadata = this.dataSource.getMetadata(target as any);
    const escape = (name: string) => this.dataSource.driver.escape(name);
    const clauses = entries.map(([property, values]) => {
      const column = metadata.findColumnWithPropertyName(property);
      if (!column) throw new Error(`${metadata.tableName}.${property} 列不存在`);
      return `${escape(column.databaseName)} IN (${values.map(() => '?').join(', ')})`;
    });
    const result = await this.dataSource.query(
      `DELETE FROM ${escape(metadata.tableName)} WHERE ${clauses.join(' AND ')}`,
      entries.flatMap(([, values]) => values),
    );
    const row = Array.isArray(result) ? result[0] : result;
    return Number(row?.changes ?? 0);
  }

  /**
   * 清空演示数据：删除演示组织及其派生的全部关联记录（结构、告警、SRP、舰队、财务、
   * 外交、工业、市场、资产、钱包、快照、日志等）。不影响真实组织与已绑定账号。
   */
  async clearDemoData(): Promise<{
    deletedOrgs: number;
    deletedMembers: number;
    deletedTaxes: number;
    deletedBalances: number;
    deletedAssets: number;
    deletedLogs: number;
    related: Record<string, number>;
  }> {
    const demoOrgIds = [...new Set([...ALLIANCES.map((a) => a.id), ...CORPS.map((c) => c.id)])];
    const existing = await this.orgs.find({ where: { id: In(demoOrgIds) } });
    const ids = existing.map((o) => o.id);
    if (ids.length === 0) {
      return {
        deletedOrgs: 0,
        deletedMembers: 0,
        deletedTaxes: 0,
        deletedBalances: 0,
        deletedAssets: 0,
        deletedLogs: 0,
        related: {},
      };
    }

    const demoMembers = await this.memberships.find({ where: { orgId: In(ids) } });
    const characterIds = [...new Set(demoMembers.map((m) => m.characterId).filter(Boolean))];
    const demoFleetIds = (await this.dataSource.getRepository(Fleet).find({ where: { orgId: In(ids) } })).map((f) => f.id);
    const related: Record<string, number> = {};
    const add = (key: string, count: number) => {
      if (count > 0) related[key] = (related[key] || 0) + count;
    };

    // 先清理依赖组织/角色的子表，最后删组织本体
    add('fleetSignups', await this.deleteWhere(FleetSignup, { fleetId: demoFleetIds }));
    add('fleetSignups', await this.deleteWhere(FleetSignup, { characterId: characterIds }));
    add('fleets', await this.deleteWhere(Fleet, { orgId: ids }));
    add('structures', await this.deleteWhere(Structure, { corporationId: ids }));
    add('structures', await this.deleteWhere(Structure, { allianceId: ids }));
    add('structureAlerts', await this.deleteWhere(StructureAlert, { orgId: ids }));
    add('srpClaims', await this.deleteWhere(SrpClaim, { orgId: ids }));
    add('srpClaims', await this.deleteWhere(SrpClaim, { characterId: characterIds }));
    add('srpRules', await this.deleteWhere(SrpRule, { orgId: ids }));
    add('expenses', await this.deleteWhere(Expense, { orgId: ids }));
    add('payouts', await this.deleteWhere(Payout, { orgId: ids }));
    add('diplomacy', await this.deleteWhere(Diplomacy, { orgId: ids }));
    add('diplomacy', await this.deleteWhere(Diplomacy, { targetId: ids }));
    add('transfers', await this.deleteWhere(Transfer, { fromOrgId: ids }));
    add('transfers', await this.deleteWhere(Transfer, { toOrgId: ids }));
    add('transfers', await this.deleteWhere(Transfer, { characterId: characterIds }));
    add('industryJobs', await this.deleteWhere(IndustryJob, { orgId: ids }));
    add('industryJobs', await this.deleteWhere(IndustryJob, { creatorId: characterIds }));
    add('miningLedgers', await this.deleteWhere(MiningLedger, { orgId: ids }));
    add('miningLedgers', await this.deleteWhere(MiningLedger, { characterId: characterIds }));
    add('marketOrders', await this.deleteWhere(MarketOrder, { orgId: ids }));
    add('recruits', await this.deleteWhere(Recruit, { orgId: ids }));
    add('recruitGates', await this.deleteWhere(RecruitGate, { orgId: ids }));
    add('assetLogs', await this.deleteWhere(AssetLog, { orgId: ids }));
    add('materialNeeds', await this.deleteWhere(MaterialNeed, { orgId: ids }));
    add(
      'walletJournals',
      (await this.deleteWhere(WalletJournal, { ownerType: ['corporation'], ownerId: ids })) +
        (await this.deleteWhere(WalletJournal, { ownerType: ['character'], ownerId: characterIds })),
    );
    add(
      'walletBalances',
      (await this.deleteWhere(WalletBalance, { ownerType: ['corporation'], ownerId: ids })) +
        (await this.deleteWhere(WalletBalance, { ownerType: ['character'], ownerId: characterIds })),
    );
    add(
      'assets',
      (await this.deleteWhere(Asset, { ownerType: ['corporation'], ownerId: ids })) +
        (await this.deleteWhere(Asset, { ownerType: ['character'], ownerId: characterIds })),
    );
    add(
      'snapshots',
      (await this.deleteWhere(CharacterSnapshot, { ownerType: ['corporation'], ownerId: ids })) +
        (await this.deleteWhere(CharacterSnapshot, { ownerType: ['character'], ownerId: characterIds })),
    );

    const delMembers = await this.memberships.delete({ orgId: In(ids) });
    const delTaxes = await this.taxes.delete({ orgId: In(ids) });
    const delLogs = await this.logs.delete({ entityId: In(ids) });
    const delOrgs = await this.orgs.delete(ids);
    return {
      deletedOrgs: delOrgs.affected ?? 0,
      deletedMembers: delMembers.affected ?? 0,
      deletedTaxes: delTaxes.affected ?? 0,
      deletedBalances: related.walletBalances || 0,
      deletedAssets: related.assets || 0,
      deletedLogs: delLogs.affected ?? 0,
      related,
    };
  }

  /**
   * 同步全部已绑定角色 + 已管理军团/联盟（定时任务与「快速同步」共用）。
   * 纯演示环境（无真实 ESI 授权账号）跳过，避免对不存在的实体反复请求真实 ESI。
   */
  async syncAllBound(): Promise<{
    characters: number; organizations: number; alliances: number; failed: number; skipped: boolean;
  }> {
    const result = { characters: 0, organizations: 0, alliances: 0, failed: 0, skipped: false };
    if (this.allBoundSyncing) return { ...result, skipped: true };
    const realCount = await this.accounts
      .createQueryBuilder('a')
      .where("a.refreshToken IS NOT NULL AND a.refreshToken != ''")
      .getCount();
    if (realCount === 0) return { ...result, skipped: true };
    this.allBoundSyncing = true;
    try {
      const accounts = await this.accounts.find({ where: { accessToken: Not(IsNull()) } });
      for (const a of accounts) {
        try {
          const r = await this.syncCharacter(a.id);
          if (r.ok) result.characters++; else result.failed++;
        } catch (e: any) {
          result.failed++;
          this.logger.warn(`同步角色失败 ${a.characterName}: ${e?.message || e}`);
        }
      }
      const corps = await this.orgs.find({ where: { type: OrgType.CORPORATION, isManaged: true } });
      for (const c of corps) {
        try {
          const r = await this.syncOrg(c.id);
          if (r.ok) result.organizations++; else result.failed++;
        } catch (e: any) {
          result.failed++;
          this.logger.warn(`同步军团失败 ${c.name}: ${e?.message || e}`);
        }
      }
      const alliances = await this.orgs.find({ where: { type: OrgType.ALLIANCE, isManaged: true } });
      for (const al of alliances) {
        try {
          const r = await this.syncAlliance(al.id);
          if (r.ok) result.alliances++; else result.failed++;
        } catch (e: any) {
          result.failed++;
          this.logger.warn(`同步联盟失败 ${al.name}: ${e?.message || e}`);
        }
      }
    } finally {
      this.allBoundSyncing = false;
    }
    return result;
  }

  /** 最近同步日志（可按状态、来源、消息筛选，最多返回 200 条） */
  async recentLogs(options: { limit?: number; status?: string; source?: string; q?: string } = {}) {
    const where: any = {};
    if (options.status && ['success', 'failed', 'partial'].includes(options.status)) {
      where.status = options.status;
    }
    if (options.source) where.source = options.source;
    if (options.q) where.message = Like(`%${options.q}%`);
    const take = Math.min(Math.max(options.limit || 20, 1), 200);
    return this.logs.find({ where, order: { createdAt: 'DESC' }, take });
  }
}
