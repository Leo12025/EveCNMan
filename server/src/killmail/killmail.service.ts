import { BadRequestException, ForbiddenException, Injectable, Logger, NotFoundException, Optional } from '@nestjs/common';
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
import { EsiTokenService } from '../esi/esi-token.service';
import {
  isInsufficientScopeError,
  missingScopeException,
  missingScopes,
  postRefreshFailureException,
  refreshFailureException,
} from '../esi/esi-auth-error';
import { KillmailMarketService } from './killmail-market.service';
import { KillmailCelestialService } from './killmail-celestial.service';
import { describeFlag, FLAG_GROUP_ORDER } from './killmail-flags';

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
    private readonly markets: KillmailMarketService,
    private readonly celestials: KillmailCelestialService,
    @Optional() private readonly tokenService?: EsiTokenService,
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

  /**
   * 短期 access_token 失效时自动用长期 refresh_token 续期并重试一次。
   * 明确区分三种情况：
   * - 短期 token 过期：自动续期成功，不报错
   * - refresh_token 失效：提示必须重新完成 ESI 授权
   * - 缺少 scope：提示勾选对应权限，而不是误报授权过期
   */
  private async withToken<T>(account: EveAccount, requiredScope: string, fn: (token: string) => Promise<T>): Promise<T> {
    if (!account.accessToken) {
      throw refreshFailureException(new BadRequestException('无 access_token'), account.characterName);
    }
    try {
      return await fn(account.accessToken);
    } catch (e: any) {
      // 国服 access_token 过期可能返回 401/403/404；但 403 也可能是 scope 不足，先排除
      if (![401, 403, 404].includes(e?.response?.status)) throw e;
      if (isInsufficientScopeError(e) || missingScopes([requiredScope], account.scopes).length) {
        throw missingScopeException([requiredScope], account.scopes, e);
      }
      if (!account.refreshToken) {
        throw refreshFailureException(new BadRequestException('无 refresh_token'), account.characterName);
      }
      let token: string;
      try {
        token = this.tokenService
          ? await this.tokenService.refresh(account)
          : (await this.esi.refreshAccessToken(account.refreshToken)).accessToken;
      } catch (refreshError: any) {
        throw refreshFailureException(refreshError, account.characterName);
      }
      try {
        return await fn(token);
      } catch (retryError: any) {
        throw postRefreshFailureException(retryError, [requiredScope], account.scopes, account.characterName);
      }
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
      throw missingScopeException([CHARACTER_KILLMAIL_SCOPE], account.scopes);
    }
    const list = await this.withToken(account, CHARACTER_KILLMAIL_SCOPE, (t) =>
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
    const list = await this.withToken(account, CORPORATION_KILLMAIL_SCOPE, (t) =>
      this.esi.getCorporationKillmails(orgId, t),
    );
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

    const [entityNames, typeNames, systemRow, prices] = await Promise.all([
      this.resolveEntityNames(entityIds),
      this.resolveTypeNames(typeIds),
      systemId
        ? this.systems.findOne({ where: { systemId }, select: ['name', 'security'] })
        : Promise.resolve(null),
      this.getPriceMap(),
    ]);
    const systemName = systemRow?.name ?? null;

    const items = (victim.items || []).map((i: any) => ({
      itemTypeId: i.item_type_id,
      name: typeNames.get(i.item_type_id) || `#${i.item_type_id}`,
      quantityDestroyed: i.quantity_destroyed ?? 0,
      quantityDropped: i.quantity_dropped ?? 0,
      flag: i.flag,
      singleton: i.singleton ?? 0,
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
      victimDamageTaken: victim.damage_taken ?? null,
      securityStatus: systemRow?.security ?? null,
      victimPositionJson: victim.position ? JSON.stringify(victim.position) : null,
      finalAttackerCharacterId: finalAttacker.character_id ?? null,
      finalAttackerCharacterName: nameOf(finalAttacker.character_id) ?? finalAttacker.character_name ?? null,
      finalAttackerCorporationId: finalAttacker.corporation_id ?? null,
      finalAttackerCorporationName: nameOf(finalAttacker.corporation_id) ?? null,
      finalAttackerShipTypeId: finalAttacker.ship_type_id ?? null,
      finalAttackerShipName: typeNames.get(finalAttacker.ship_type_id) || null,
      attackerCount: attackers.length,
      participantsJson: JSON.stringify(attackers.map((a: any) => ({
        ...a,
        character_name: a.character_name || nameOf(a.character_id),
        corporation_name: nameOf(a.corporation_id),
        alliance_name: nameOf(a.alliance_id),
      }))),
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

  /** 详情：击杀主体 + 市场估值 + 物品分组 + 参与者 + 最近天体 + 相关击杀 */
  async detail(killmailId: number, actor: AuthUser, marketId?: string) {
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
    const rawAttackers: any[] = km.participantsJson ? JSON.parse(km.participantsJson) : [];
    const [systemRow, priceRows] = await Promise.all([
      km.solarSystemId
        ? this.systems.findOne({ where: { systemId: km.solarSystemId }, select: ['regionId', 'security'] })
        : Promise.resolve(null),
      (() => {
        const typeIds = [...new Set(items.map((i) => Number(i.itemTypeId)).filter((id) => id > 0))];
        return typeIds.length
          ? this.marketPrices.find({
              where: { typeId: In(typeIds) },
              select: ['typeId', 'averagePrice', 'adjustedPrice'],
            })
          : Promise.resolve([]);
      })(),
    ]);
    const regionId = systemRow?.regionId ?? null;
    const priceMap = new Map(priceRows.map((p) => [Number(p.typeId), Number(p.averagePrice) || Number(p.adjustedPrice) || 0]));

    const option = this.markets.resolveOption(marketId, regionId);
    const valuation = await this.markets.valuation(km.victimShipTypeId, items, option, regionId);
    const pricedItems = items.map((item) => {
      const destroyed = Number(item.quantityDestroyed || 0);
      const dropped = Number(item.quantityDropped || 0);
      const qty = destroyed + dropped;
      const quote = valuation.quotes[Number(item.itemTypeId)] || { minSell: 0, maxBuy: 0 };
      const flag = describeFlag(item.flag);
      const currentPrice = quote.minSell || priceMap.get(Number(item.itemTypeId)) || 0;
      return {
        ...item,
        ...flag,
        minSell: quote.minSell,
        maxBuy: quote.maxBuy,
        droppedValue: quote.minSell * dropped,
        destroyedValue: quote.minSell * destroyed,
        sellValue: quote.minSell * qty,
        buyValue: quote.maxBuy * qty,
        currentPrice,
        currentValue: currentPrice * qty,
      };
    });

    const itemGroups = FLAG_GROUP_ORDER
      .map((group) => {
        const list = pricedItems.filter((i) => i.group === group);
        return {
          group,
          count: list.length,
          quantity: list.reduce((s, i) => s + Number(i.quantityDestroyed || 0) + Number(i.quantityDropped || 0), 0),
          sellValue: list.reduce((s, i) => s + Number(i.sellValue || 0), 0),
        };
      })
      .filter((g) => g.count > 0);

    let position: { x: number; y: number; z: number } | null = null;
    try { position = km.victimPositionJson ? JSON.parse(km.victimPositionJson) : null; } catch { position = null; }
    const nearestCelestial = await this.celestials.nearest(km.solarSystemId, position);

    const attackerTypeIds = [
      ...new Set(rawAttackers.flatMap((a: any) => [Number(a.weapon_type_id), Number(a.ship_type_id)]).filter((id) => id > 0)),
    ];
    const attackerTypeNames = attackerTypeIds.length ? await this.resolveTypeNames(attackerTypeIds) : new Map<number, string>();
    const enrichedAttackers = rawAttackers.map((a: any) => ({
      ...a,
      weaponTypeName: a.weapon_type_id ? (attackerTypeNames.get(Number(a.weapon_type_id)) || null) : null,
      shipTypeName: a.ship_type_id ? (attackerTypeNames.get(Number(a.ship_type_id)) || null) : null,
    }));

    const related = await this.relatedKillmails(km, scope);

    return {
      ...km,
      damageTaken: km.victimDamageTaken ?? (
        rawAttackers.length
          ? rawAttackers.reduce((s: number, a: any) => s + Number(a.damage_done || 0), 0)
          : null
      ),
      securityStatus: km.securityStatus ?? systemRow?.security ?? null,
      regionId,
      position,
      nearestCelestial,
      market: valuation.market,
      quotes: valuation.quotes,
      marketOptions: this.markets.options(regionId),
      valuationSource: valuation.source,
      shipValue: valuation.shipValue,
      droppedValue: valuation.droppedValue,
      destroyedValue: valuation.destroyedValue,
      totalValue: valuation.totalValue,
      itemGroups,
      fittedItems: pricedItems.filter((i) => i.fitted),
      participants,
      items: pricedItems,
      itemCurrentValue: pricedItems.reduce((sum: number, i: any) => sum + Number(i.currentValue || 0), 0),
      itemHistoricalValue: pricedItems.reduce((sum: number, i: any) => sum + Number(i.value || 0), 0),
      rawAttackers: enrichedAttackers,
      related,
      externalLinks: {
        killboard: `https://kb.ceve-market.org/kill/${km.killmailId}/`,
        fitting: `/#/fitting-lab?killmail=${km.killmailId}`,
      },
    };
  }

  /** 相关击杀：同星系 ±24h 或同一被害/终结者的近期记录，遵循当前用户可见范围 */
  private async relatedKillmails(km: Killmail, scope: VisibilityScope) {
    const from = new Date(new Date(km.killTime).getTime() - 24 * 3600_000);
    const to = new Date(new Date(km.killTime).getTime() + 24 * 3600_000);
    const qb = this.killmails.createQueryBuilder('k')
      .where('k."killmailId" <> :id', { id: km.killmailId })
      .andWhere(
        '(k."solarSystemId" = :sys AND k."killTime" BETWEEN :from AND :to) OR k."victimCharacterId" = :victim OR k."finalAttackerCharacterId" = :attacker',
        { sys: km.solarSystemId, from, to, victim: km.victimCharacterId, attacker: km.finalAttackerCharacterId },
      )
      .orderBy('k."killTime"', 'DESC')
      .take(20);
    this.applyParticipantScope(qb, scope, {});
    const rows = await qb.getMany();
    return rows.map((r) => ({
      killmailId: r.killmailId,
      killTime: r.killTime,
      solarSystemName: r.solarSystemName,
      victimCharacterName: r.victimCharacterName,
      victimShipName: r.victimShipName,
      victimValue: r.victimValue,
      finalAttackerCharacterName: r.finalAttackerCharacterName,
    }));
  }
}
