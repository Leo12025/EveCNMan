import { BadRequestException, ForbiddenException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, IsNull, Not, Repository, SelectQueryBuilder } from 'typeorm';
import { AuthUser } from '../common/decorators/current-user.decorator';
import { AuthService } from '../auth/auth.service';
import { EsiService } from '../esi/esi.service';
import { Killmail, KillmailParticipant } from '../common/entities/killmail.entity';
import {
  EveAccount,
  Organization,
  OrgType,
  UniverseType,
  UniverseSystem,
} from '../common/entities';
import { CorpAccessService } from '../access/corp-access.service';
import { MarketPrice } from '../market/market-price.entity';

const CHARACTER_KILLMAIL_SCOPE = 'esi-killmails.read_killmails.v1';
const CORPORATION_KILLMAIL_SCOPE = 'esi-killmails.read_corporation_killmails.v1';

interface VisibilityScope {
  /** 管理员/军官：不做参与者过滤 */
  unrestricted: boolean;
  characterIds: number[];
  orgIds: number[];
}

@Injectable()
export class KillmailService {
  private readonly logger = new Logger(KillmailService.name);
  private priceCache: { map: Map<number, number>; at: number } | null = null;
  /** 定时/快速批量同步防重入（与手动单条同步互不冲突） */
  private bulkSyncing = false;

  constructor(
    @InjectRepository(Killmail) private readonly killmails: Repository<Killmail>,
    @InjectRepository(KillmailParticipant) private readonly participants: Repository<KillmailParticipant>,
    @InjectRepository(EveAccount) private readonly accounts: Repository<EveAccount>,
    @InjectRepository(Organization) private readonly orgs: Repository<Organization>,
    @InjectRepository(UniverseType) private readonly types: Repository<UniverseType>,
    @InjectRepository(UniverseSystem) private readonly systems: Repository<UniverseSystem>,
    @InjectRepository(MarketPrice) private readonly marketPrices: Repository<MarketPrice>,
    private readonly esi: EsiService,
    private readonly auth: AuthService,
    private readonly access: CorpAccessService,
  ) {}

  // ---------- 权限与 scope ----------

  private isPrivileged(actor: AuthUser): boolean {
    return this.access.isPlatformPrivileged(actor.role);
  }

  private ownsAccount(account: EveAccount, actor: AuthUser): boolean {
    return account.user?.id === actor.sub || account.platformUser?.id === actor.sub;
  }

  private hasScope(account: EveAccount, scope: string): boolean {
    const granted = new Set((account.scopes || '').split(/[\s,]+/).filter(Boolean));
    return granted.has(scope);
  }

  /** 当前身份可见的击杀范围：管理员全量；普通用户=名下角色 + 有军团击杀授权的组织 */
  private async scopeFor(actor: AuthUser): Promise<VisibilityScope> {
    if (this.isPrivileged(actor)) {
      return { unrestricted: true, characterIds: [], orgIds: [] };
    }
    const characterIds = await this.auth.visibleCharacterIds(actor.sub);
    const accounts = await this.accounts.find({
      where: [{ user: { id: actor.sub } }, { platformUser: { id: actor.sub } }],
    });
    const orgIds = new Set<number>();
    for (const account of accounts) {
      if (!this.hasScope(account, CORPORATION_KILLMAIL_SCOPE)) continue;
      if (account.corporationId) orgIds.add(account.corporationId);
      if (account.allianceId) {
        const corps = await this.orgs.find({
          where: { type: OrgType.CORPORATION, allianceId: account.allianceId },
        });
        corps.forEach((c) => orgIds.add(c.id));
      }
    }
    // 即使具备军团击杀 scope，也必须同时持有有效军团授权；授权撤销/过期后立即失效
    const grantedOrgIds = new Set(await this.access.visibleOrgIds(actor.sub));
    return {
      unrestricted: false,
      characterIds,
      orgIds: [...orgIds].filter((id) => grantedOrgIds.has(id)),
    };
  }

  /** 通过参与者表把查询收口到可见范围；side 可同时限定被害/攻击方 */
  private applyParticipantScope<T>(
    qb: SelectQueryBuilder<T>,
    scope: VisibilityScope,
    params: Record<string, any>,
    side?: 'victim' | 'attacker',
    alias = 'p',
  ): void {
    const parts: string[] = [];
    if (side) {
      parts.push(`${alias}."side" = :scopeSide`);
      params.scopeSide = side;
    }
    if (!scope.unrestricted) {
      const visible: string[] = [];
      if (scope.characterIds.length) {
        visible.push(`${alias}."characterId" IN (:...scopeChars)`);
        params.scopeChars = scope.characterIds;
      }
      if (scope.orgIds.length) {
        visible.push(`${alias}."corporationId" IN (:...scopeOrgs)`);
        params.scopeOrgs = scope.orgIds;
      }
      parts.push(visible.length ? `(${visible.join(' OR ')})` : '1 = 0');
    }
    if (!parts.length) return;
    qb.andWhere(
      `EXISTS (SELECT 1 FROM killmail_participants ${alias} WHERE ${alias}."killmailId" = k."killmailId" AND ${parts.join(' AND ')})`,
      params,
    );
  }

  // ---------- 同步 ----------

  /** token 失效自动刷新并重试一次 */
  private async withToken<T>(account: EveAccount, fn: (token: string) => Promise<T>): Promise<T> {
    if (!account.accessToken) throw new BadRequestException('无 access_token，请重新授权');
    try {
      return await fn(account.accessToken);
    } catch (e: any) {
      if (!account.refreshToken || ![401, 403, 404].includes(e?.response?.status)) throw e;
      const pair = await this.esi.refreshAccessToken(account.refreshToken);
      account.accessToken = pair.accessToken;
      account.tokenExpiresAt = new Date(Date.now() + pair.expiresIn * 1000);
      if (pair.refreshToken) account.refreshToken = pair.refreshToken;
      await this.accounts.save(account);
      return fn(account.accessToken);
    }
  }

  /** 同步角色最近击杀（需角色授权含 esi-killmails.read_killmails.v1） */
  async syncCharacter(accountId: number, actor: AuthUser) {
    const account = await this.accounts.findOne({ where: { id: accountId }, relations: ['user', 'platformUser'] });
    if (!account) throw new NotFoundException('角色不存在');
    if (!this.isPrivileged(actor) && !this.ownsAccount(account, actor)) {
      throw new ForbiddenException('无权同步该角色的击杀记录');
    }
    return this.syncCharacterCore(account);
  }

  /** 角色击杀同步核心（不含用户权限校验，供定时/快速同步复用） */
  private async syncCharacterCore(account: EveAccount) {
    if (!this.hasScope(account, CHARACTER_KILLMAIL_SCOPE)) {
      throw new BadRequestException('该角色未授权「角色击毁记录」，请重新授权后重试');
    }
    const list = await this.withToken(account, (t) =>
      this.esi.getCharacterKillmailsList(account.characterId, t),
    );
    const pairs = this.toKillmailPairs(list);
    const result = await this.saveKillmails(pairs);
    return { accountId: account.id, characterId: account.characterId, found: pairs.length, ...result };
  }

  /** 同步军团最近击杀（需角色具备军团击杀授权且属于该军团） */
  async syncCorporation(orgId: number, actor: AuthUser) {
    const org = await this.orgs.findOne({ where: { id: orgId } });
    if (!org) throw new NotFoundException('组织不存在');
    if (org.type !== OrgType.CORPORATION) throw new BadRequestException('仅军团支持同步击杀记录');
    const account = await this.findCorpKillmailAccount(orgId, actor);
    if (!account) {
      throw new ForbiddenException('需具备该军团击毁授权的角色才能同步');
    }
    return this.syncCorporationCore(orgId, account);
  }

  /** 选取可拉取军团击杀的角色：管理员取任意合格角色，普通用户限自己名下 */
  private async findCorpKillmailAccount(orgId: number, actor?: AuthUser): Promise<EveAccount | null> {
    const accounts = await this.accounts.find({
      where: { corporationId: orgId },
      relations: ['user', 'platformUser'],
    });
    const eligible = accounts.filter((a) => a.accessToken && this.hasScope(a, CORPORATION_KILLMAIL_SCOPE));
    if (!actor) return eligible[0] ?? null;
    return (this.isPrivileged(actor) ? eligible : eligible.filter((a) => this.ownsAccount(a, actor)))[0] ?? null;
  }

  /** 军团击杀同步核心（不含用户权限校验，供定时/快速同步复用） */
  private async syncCorporationCore(orgId: number, account: EveAccount) {
    const list = await this.withToken(account, (t) => this.esi.getCorporationKillmails(orgId, t));
    const pairs = this.toKillmailPairs(list);
    const result = await this.saveKillmails(pairs);
    return { orgId, found: pairs.length, ...result };
  }

  /**
   * 定时/快速批量同步：遍历所有具备击杀 scope 的角色与军团。
   * 单条失败不影响其余目标；已有 killmail 由 saveKillmails 幂等跳过。
   * 返回各维度计数，便于同步日志与快速同步接口汇总。
   */
  async syncAllEligible(): Promise<{
    characters: number; corporations: number; found: number; saved: number; failed: number; errors: string[];
  }> {
    if (this.bulkSyncing) {
      return { characters: 0, corporations: 0, found: 0, saved: 0, failed: 0, errors: ['批量同步进行中，已跳过本次'] };
    }
    this.bulkSyncing = true;
    const summary = { characters: 0, corporations: 0, found: 0, saved: 0, failed: 0, errors: [] as string[] };
    try {
      // 角色击杀：具备个人击杀 scope 且有 token 的角色
      const charAccounts = await this.accounts.find({
        where: { accessToken: Not(IsNull()) },
      });
      for (const account of charAccounts) {
        if (!account.accessToken || !this.hasScope(account, CHARACTER_KILLMAIL_SCOPE)) continue;
        try {
          const r = await this.syncCharacterCore(account);
          summary.characters++;
          summary.found += r.found;
          summary.saved += r.saved;
        } catch (e: any) {
          summary.failed++;
          const msg = `角色 ${account.characterName || account.characterId} 击杀同步失败：${e?.message || e}`;
          summary.errors.push(msg);
          this.logger.warn(msg);
        }
      }

      // 军团击杀：仅遍历存在合格授权角色的军团
      const corpIds = [...new Set(charAccounts
        .filter((a) => a.corporationId && this.hasScope(a, CORPORATION_KILLMAIL_SCOPE))
        .map((a) => a.corporationId as number))];
      const corps = corpIds.length
        ? await this.orgs.find({ where: { id: In(corpIds), type: OrgType.CORPORATION } })
        : [];
      for (const org of corps) {
        const account = await this.findCorpKillmailAccount(org.id);
        if (!account) continue;
        try {
          const r = await this.syncCorporationCore(org.id, account);
          summary.corporations++;
          summary.found += r.found;
          summary.saved += r.saved;
        } catch (e: any) {
          summary.failed++;
          const msg = `军团 ${org.name || org.id} 击杀同步失败：${e?.message || e}`;
          summary.errors.push(msg);
          this.logger.warn(msg);
        }
      }
    } finally {
      this.bulkSyncing = false;
    }
    return summary;
  }

  private toKillmailPairs(list: any[]): { killmailId: number; hash: string }[] {
    const map = new Map<string, { killmailId: number; hash: string }>();
    for (const k of list || []) {
      const killmailId = Number(k?.killmail_id);
      const hash = String(k?.killmail_hash || '');
      if (Number.isFinite(killmailId) && killmailId > 0 && hash) {
        map.set(String(killmailId), { killmailId, hash });
      }
    }
    return [...map.values()];
  }

  /** 批量拉取详情并落库（已存在的 killmail 跳过） */
  private async saveKillmails(pairs: { killmailId: number; hash: string }[]) {
    if (!pairs.length) return { saved: 0, skipped: 0, failed: 0 };
    const ids = pairs.map((p) => p.killmailId);
    const existingRows = await this.killmails.find({ select: ['killmailId'], where: { killmailId: In(ids) } });
    const existing = new Set(existingRows.map((k) => Number(k.killmailId)));
    const pending = pairs.filter((p) => !existing.has(p.killmailId));
    let saved = 0;
    let failed = 0;
    const queue = [...pending];
    const worker = async () => {
      while (queue.length) {
        const p = queue.shift()!;
        try {
          const km = await this.esi.getKillmail(p.killmailId, p.hash);
          if (km?.killmail_id) {
            await this.saveOne(km, p.hash);
            saved++;
          } else {
            failed++;
          }
        } catch (e: any) {
          failed++;
          this.logger.warn(`killmail ${p.killmailId} 拉取失败: ${e?.message || e}`);
        }
      }
    };
    await Promise.all(Array.from({ length: 8 }, worker));
    return { saved, skipped: existing.size, failed };
  }

  /** 解析单条 killmail 详情并落库 */
  private async saveOne(km: any, hash: string): Promise<void> {
    const victim = km.victim || {};
    const attackers = Array.isArray(km.attackers) ? km.attackers : [];
    const finalAttacker = attackers.find((a: any) => a.final_blow) || attackers[0] || {};
    const systemId = Number(km.solar_system_id || 0);
    const entityIds = [
      victim.character_id,
      victim.corporation_id,
      victim.alliance_id,
      finalAttacker.character_id,
      finalAttacker.corporation_id,
      finalAttacker.alliance_id,
      ...attackers.flatMap((a: any) => [a.character_id, a.corporation_id, a.alliance_id]),
    ];
    const typeIds = [
      victim.ship_type_id,
      finalAttacker.ship_type_id,
      ...attackers.map((a: any) => a.ship_type_id),
      ...(victim.items || []).map((i: any) => i.item_type_id),
    ];

    const [entityNames, typeNames, systemName, prices] = await Promise.all([
      this.resolveEntityNames(entityIds),
      this.resolveTypeNames(typeIds),
      this.resolveSystemName(systemId),
      this.getPriceMap(),
    ]);

    const items = (victim.items || []).map((i: any) => ({
      itemTypeId: i.item_type_id,
      name: typeNames.get(i.item_type_id) || `#${i.item_type_id}`,
      quantityDestroyed: i.quantity_destroyed ?? 0,
      quantityDropped: i.quantity_dropped ?? 0,
      flag: i.flag,
      value: (prices.get(i.item_type_id) || 0) * ((i.quantity_destroyed ?? 0) + (i.quantity_dropped ?? 0)),
    }));
    const victimValue = (prices.get(victim.ship_type_id) || 0) + items.reduce((s: number, i: any) => s + i.value, 0);
    const nameOf = (id: any) => (id ? entityNames.get(Number(id)) ?? null : null);

    const row = this.killmails.create({
      killmailId: Number(km.killmail_id),
      hash,
      killTime: new Date(km.kill_time || km.killmail_time || Date.now()),
      solarSystemId: systemId,
      solarSystemName: systemName,
      victimCharacterId: victim.character_id ?? null,
      victimCharacterName: nameOf(victim.character_id) ?? victim.character_name ?? null,
      victimCorporationId: victim.corporation_id ?? null,
      victimCorporationName: nameOf(victim.corporation_id) ?? null,
      victimAllianceId: victim.alliance_id ?? null,
      victimAllianceName: nameOf(victim.alliance_id) ?? null,
      victimShipTypeId: victim.ship_type_id ?? null,
      victimShipName: typeNames.get(victim.ship_type_id) || null,
      victimValue,
      finalAttackerCharacterId: finalAttacker.character_id ?? null,
      finalAttackerCharacterName: nameOf(finalAttacker.character_id) ?? finalAttacker.character_name ?? null,
      finalAttackerCorporationId: finalAttacker.corporation_id ?? null,
      finalAttackerCorporationName: nameOf(finalAttacker.corporation_id) ?? null,
      finalAttackerShipTypeId: finalAttacker.ship_type_id ?? null,
      finalAttackerShipName: typeNames.get(finalAttacker.ship_type_id) || null,
      attackerCount: attackers.length,
      participantsJson: JSON.stringify(attackers),
      itemsJson: JSON.stringify(items),
    });
    await this.killmails.save(row);

    const participants: KillmailParticipant[] = [];
    if (victim.character_id) {
      participants.push(this.participants.create({
        killmailId: Number(km.killmail_id),
        characterId: Number(victim.character_id),
        characterName: nameOf(victim.character_id),
        corporationId: victim.corporation_id ?? null,
        corporationName: nameOf(victim.corporation_id),
        allianceId: victim.alliance_id ?? null,
        shipTypeId: victim.ship_type_id ?? null,
        side: 'victim',
        finalAttacker: false,
        damageDone: 0,
      }));
    }
    for (const a of attackers) {
      if (!a.character_id) continue;
      participants.push(this.participants.create({
        killmailId: Number(km.killmail_id),
        characterId: Number(a.character_id),
        characterName: nameOf(a.character_id),
        corporationId: a.corporation_id ?? null,
        corporationName: nameOf(a.corporation_id),
        allianceId: a.alliance_id ?? null,
        shipTypeId: a.ship_type_id ?? null,
        side: 'attacker',
        finalAttacker: Boolean(a.final_blow),
        damageDone: a.damage_done ?? 0,
      }));
    }
    if (participants.length) {
      await this.participants.createQueryBuilder()
        .insert()
        .into(KillmailParticipant)
        .values(participants)
        .orIgnore()
        .execute();
    }
  }

  /** 角色/军团/联盟名称：优先用 EsiService 的批量反查缓存 */
  private async resolveEntityNames(ids: number[]): Promise<Map<number, string>> {
    const unique = [...new Set(ids.filter((id) => Number.isFinite(id) && id > 0))];
    if (!unique.length) return new Map();
    try {
      const resolved = await this.esi.resolveNames(unique);
      return new Map(unique.map((id) => [id, resolved[id]?.name || `#${id}`]));
    } catch {
      return new Map();
    }
  }

  /** type_id -> 名称，复用已同步的 universe_types */
  private async resolveTypeNames(ids: number[]): Promise<Map<number, string>> {
    const unique = [...new Set(ids.filter((id) => Number.isFinite(id) && id > 0))];
    if (!unique.length) return new Map();
    const rows = await this.types.find({ where: { typeId: In(unique) }, select: ['typeId', 'name'] });
    return new Map(rows.map((r) => [r.typeId, r.name]));
  }

  private async resolveSystemName(systemId: number): Promise<string | null> {
    if (!systemId) return null;
    const row = await this.systems.findOne({ where: { systemId }, select: ['name'] });
    return row?.name ?? null;
  }

  /** 市场价缓存（1 小时） */
  private async getPriceMap(): Promise<Map<number, number>> {
    if (this.priceCache && Date.now() - this.priceCache.at < 3600_000) return this.priceCache.map;
    try {
      const prices = await this.esi.getMarketPrices();
      const map = new Map<number, number>();
      (prices || []).forEach((p: any) => map.set(p.type_id, p.average_price || p.adjusted_price || 0));
      this.priceCache = { map, at: Date.now() };
      return map;
    } catch {
      return this.priceCache?.map ?? new Map();
    }
  }

  // ---------- 查询 ----------

  /** 击杀列表：默认只返回当前可见角色/军团参与的击杀 */
  async list(
    actor: AuthUser,
    query: {
      characterId?: number; orgId?: number; side?: 'victim' | 'attacker';
      shipTypeId?: number; systemId?: number; q?: string; from?: string; to?: string;
      page?: number; pageSize?: number;
    },
  ) {
    const scope = await this.scopeFor(actor);
    const page = Math.max(1, Number(query.page) || 1);
    const pageSize = Math.min(200, Math.max(1, Number(query.pageSize) || 50));
    const empty = { items: [], total: 0, page, pageSize };
    if (!scope.unrestricted && !scope.characterIds.length && !scope.orgIds.length) return empty;
    if (!scope.unrestricted && query.characterId && !scope.characterIds.includes(query.characterId)) return empty;
    if (!scope.unrestricted && query.orgId && !scope.orgIds.includes(query.orgId)) return empty;

    const qb = this.killmails.createQueryBuilder('k').orderBy('k.killTime', 'DESC');
    const params: Record<string, any> = {};
    const parts: string[] = [];
    if (query.characterId) {
      parts.push('p."characterId" = :filterChar');
      params.filterChar = query.characterId;
    }
    if (query.orgId) {
      parts.push('p."corporationId" = :filterOrg');
      params.filterOrg = query.orgId;
    }
    if (query.side === 'victim' || query.side === 'attacker') {
      parts.push('p."side" = :filterSide');
      params.filterSide = query.side;
    }
    if (!scope.unrestricted) {
      const visible: string[] = [];
      if (scope.characterIds.length) {
        visible.push('p."characterId" IN (:...scopeChars)');
        params.scopeChars = scope.characterIds;
      }
      if (scope.orgIds.length) {
        visible.push('p."corporationId" IN (:...scopeOrgs)');
        params.scopeOrgs = scope.orgIds;
      }
      parts.push(visible.length ? `(${visible.join(' OR ')})` : '1 = 0');
    }
    if (parts.length) {
      qb.andWhere(
        `EXISTS (SELECT 1 FROM killmail_participants p WHERE p."killmailId" = k."killmailId" AND ${parts.join(' AND ')})`,
        params,
      );
    }
    if (query.shipTypeId) qb.andWhere('k.victimShipTypeId = :ship', { ship: query.shipTypeId });
    if (query.systemId) qb.andWhere('k.solarSystemId = :sys', { sys: query.systemId });
    if (query.from) qb.andWhere('k.killTime >= :from', { from: new Date(query.from) });
    if (query.to) qb.andWhere('k.killTime <= :to', { to: new Date(query.to) });
    if (query.q) {
      qb.andWhere(
        '(lower(k.victimCharacterName) LIKE lower(:kw) OR lower(k.victimShipName) LIKE lower(:kw) OR lower(k.finalAttackerCharacterName) LIKE lower(:kw) OR lower(k.solarSystemName) LIKE lower(:kw))',
        { kw: `%${query.q}%` },
      );
    }
    const total = await qb.clone().getCount();
    const items = await qb.offset((page - 1) * pageSize).limit(pageSize).getMany();
    return { items, total, page, pageSize };
  }

  private statsQuery(scope: VisibilityScope, side?: 'victim' | 'attacker') {
    const qb = this.killmails.createQueryBuilder('k');
    if (scope.unrestricted) {
      if (side === 'attacker') qb.andWhere('k."finalAttackerCharacterId" IS NOT NULL');
      if (side === 'victim') qb.andWhere('(k."victimCharacterId" IS NOT NULL OR k."victimShipTypeId" IS NOT NULL)');
      return qb;
    }
    this.applyParticipantScope(qb, scope, {}, side);
    return qb;
  }

  /** 统计：可见范围内击杀/损失/价值/舰船 Top */
  async stats(actor: AuthUser) {
    const scope = await this.scopeFor(actor);
    const empty = { kills: 0, losses: 0, killValue: 0, lossValue: 0, total: 0, topShips: [] as any[] };
    if (!scope.unrestricted && !scope.characterIds.length && !scope.orgIds.length) return empty;

    const [totalRow, killsRow, lossesRow, killValueRow, lossValueRow, topShips] = await Promise.all([
      this.statsQuery(scope).select('COUNT(*)', 'c').getRawOne(),
      this.statsQuery(scope, 'attacker').select('COUNT(*)', 'c').getRawOne(),
      this.statsQuery(scope, 'victim').select('COUNT(*)', 'c').getRawOne(),
      this.statsQuery(scope, 'attacker').select('COALESCE(SUM(k."victimValue"),0)', 'v').getRawOne(),
      this.statsQuery(scope, 'victim').select('COALESCE(SUM(k."victimValue"),0)', 'v').getRawOne(),
      this.statsQuery(scope, 'victim')
        .select('k."victimShipTypeId"', 'shipTypeId')
        .addSelect('k."victimShipName"', 'shipName')
        .addSelect('COUNT(*)', 'count')
        .andWhere('k."victimShipTypeId" IS NOT NULL')
        .groupBy('k."victimShipTypeId"')
        .addGroupBy('k."victimShipName"')
        .orderBy('count', 'DESC')
        .limit(10)
        .getRawMany(),
    ]);
    return {
      total: Number(totalRow?.c || 0),
      kills: Number(killsRow?.c || 0),
      losses: Number(lossesRow?.c || 0),
      killValue: Number(killValueRow?.v || 0),
      lossValue: Number(lossValueRow?.v || 0),
      topShips: topShips.map((r: any) => ({
        shipTypeId: Number(r.shipTypeId),
        name: r.shipName || `#${r.shipTypeId}`,
        count: Number(r.count),
      })),
    };
  }

  /** 详情：击杀主体 + 参与者 + 物品 */
  async detail(killmailId: number, actor: AuthUser) {
    const km = await this.killmails.findOne({ where: { killmailId } });
    if (!km) throw new NotFoundException('击杀记录不存在');
    const participants = await this.participants.find({ where: { killmailId }, order: { damageDone: 'DESC' } });
    const scope = await this.scopeFor(actor);
    if (!scope.unrestricted) {
      const visible = participants.some((p) =>
        scope.characterIds.includes(Number(p.characterId)) ||
        (p.corporationId != null && scope.orgIds.includes(Number(p.corporationId))),
      );
      if (!visible) throw new ForbiddenException('无权查看该击杀记录');
    }
    const items: any[] = km.itemsJson ? JSON.parse(km.itemsJson) : [];
    const typeIds = [...new Set(items.map((i) => Number(i.itemTypeId)).filter((id) => id > 0))];
    const priceRows = typeIds.length
      ? await this.marketPrices.find({
          where: { typeId: In(typeIds) },
          select: ['typeId', 'averagePrice', 'adjustedPrice'],
        })
      : [];
    // 当前市场参考价优先用均价，均价为 0 时回退到调整价；与落库时的损失估值并列展示
    const priceMap = new Map(priceRows.map((p) => [Number(p.typeId), Number(p.averagePrice) || Number(p.adjustedPrice) || 0]));
    const pricedItems = items.map((item) => {
      const qty = Number(item.quantityDestroyed || 0) + Number(item.quantityDropped || 0);
      const currentPrice = priceMap.get(Number(item.itemTypeId)) ?? 0;
      return { ...item, currentPrice, currentValue: currentPrice * qty };
    });

    return {
      ...km,
      participants,
      items: pricedItems,
      itemCurrentValue: pricedItems.reduce((sum: number, i: any) => sum + Number(i.currentValue || 0), 0),
      itemHistoricalValue: pricedItems.reduce((sum: number, i: any) => sum + Number(i.value || 0), 0),
      rawAttackers: km.participantsJson ? JSON.parse(km.participantsJson) : [],
    };
  }
}
