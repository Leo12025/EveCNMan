import { BadRequestException, ForbiddenException, Injectable, NotFoundException, Optional } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, Repository, SelectQueryBuilder } from 'typeorm';
import { EsiRecord } from '../common/entities/esi-record.entity';
import { EveAccount } from '../common/entities/eve-account.entity';
import { EveAccountToken } from '../common/entities/eve-account-token.entity';
import { Membership } from '../common/entities/membership.entity';
import { WalletJournal } from '../common/entities/wallet-journal.entity';
import { Asset } from '../common/entities/asset.entity';
import { Structure } from '../common/entities/structure.entity';
import { EsiService } from '../esi/esi.service';
import { missingScopeException, refreshFailureException } from '../esi/esi-auth-error';
import { UniverseService } from '../universe/universe.service';
import { CorpAccessService } from '../access/corp-access.service';

export interface ExtraActor {
  sub: number;
  role: string;
}

interface Scope {
  unrestricted: boolean;
  characterIds: number[];
  orgIds: number[];
}

/** 已接入的领域元数据（供前端渲染 Tab / 说明） */
export const EXTRA_DOMAINS = [
  { id: 'mail', name: '邮件', desc: '角色邮件头、标签与订阅，按授权 scope 同步', icon: '✉' },
  { id: 'mining', name: '采矿记录', desc: '角色真实采矿 ledger（自动同步，替代手工录入）', icon: '⛏' },
  { id: 'mining-extraction', name: '月球开采', desc: '军团月球开采倒计时与观察者', icon: '◐' },
  { id: 'contract', name: '合同', desc: '角色/军团合同、物品与出价', icon: '▤' },
  { id: 'order', name: '市场订单', desc: '角色/军团当前与历史挂单', icon: '₡' },
  { id: 'fleet', name: '游戏内舰队', desc: '角色所在舰队、成员与编队', icon: '⚓' },
  { id: 'calendar', name: '日历', desc: '角色日历事件与参与者', icon: '▦' },
  { id: 'war', name: '战争', desc: 'EVE 全面战争状态', icon: '⚔' },
  { id: 'sovereignty', name: '主权', desc: '主权战事与主权建筑', icon: '⌾' },
  { id: 'fw', name: '势力战争', desc: 'FW 排行榜与统计', icon: '⚑' },
  { id: 'incursion', name: '入侵事件', desc: '当前入侵活动', icon: '◎' },
  { id: 'planet', name: '行星工业', desc: '角色行星殖民地与布局', icon: '◍' },
  { id: 'notification', name: '通知', desc: '角色 ESI 通知', icon: '◉' },
  { id: 'attribute', name: '角色属性', desc: '角色属性与神经重映射', icon: '✧' },
  { id: 'corp-history', name: '军团履历', desc: '角色历史所属军团（背调用）', icon: '↺' },
  { id: 'loyalty-offer', name: '忠诚点商店', desc: '军团忠诚点兑换商品', icon: '₪' },
  { id: 'wallet-transaction', name: '钱包交易', desc: '角色/军团钱包交易明细', icon: '⇄' },
  { id: 'standing', name: '声望', desc: '角色/军团对 NPC、势力与其他组织的声望', icon: '☆' },
  { id: 'contact', name: '联系人', desc: '军团/联盟联系人列表与声望', icon: '☏' },
  { id: 'medal', name: '勋章', desc: '角色/军团勋章与颁发记录', icon: '◈' },
  { id: 'bookmark', name: '书签', desc: '角色空间书签与文件夹', icon: '➤' },
  { id: 'agents-research', name: '代理人研究', desc: '角色代理人科研进度', icon: '⚙' },
  { id: 'starbase', name: '星港', desc: '军团 POS 星港与增强状态', icon: '✦' },
  { id: 'customs-office', name: '行星海关', desc: '军团行星海关与税收配置', icon: '⬢' },
  { id: 'facility', name: '军团设施', desc: '军团所属设施数据', icon: '⌂' },
] as const;

const MAIL_READ_SCOPE = 'esi-mail.read_mail.v1';

/** 主权战事事件类型中文标签；未收录类型回退为原始 event_type。 */
const SOVEREIGNTY_EVENT_LABELS: Record<string, string> = {
  ihub_defense: 'IHub 防御战',
  ihub_launch: 'IHub 启动',
  command_node_defense: '指挥节点防御战',
  command_node_attacker: '指挥节点进攻',
  station_under_attack: '空间站受击',
  sovereignty_dispute: '主权争夺',
};

/** 入侵阶段中文标签；未收录值回退为原始 state。 */
const INCURSION_STATE_LABELS: Record<string, string> = {
  mobilizing: '动员中',
  established: '已建立',
  withdrawing: '撤退中',
  ended: '已结束',
};

/** 把 EVE 邮件标记语言安全转换为纯文本，避免前端直接渲染 HTML。 */
export function mailBodyToText(body: unknown): string {
  let text = String(body ?? '');
  text = text
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|tr|li|h[1-6])>/gi, '\n')
    .replace(/<[^>]*>/g, '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#0*39;/g, "'");
  return text.replace(/\r\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
}

@Injectable()
export class EsiExtraService {
  constructor(
    @InjectRepository(EsiRecord) private readonly records: Repository<EsiRecord>,
    @InjectRepository(EveAccount) private readonly accounts: Repository<EveAccount>,
    @InjectRepository(Membership) private readonly memberships: Repository<Membership>,
    @InjectRepository(WalletJournal) private readonly journals: Repository<WalletJournal>,
    @InjectRepository(Asset) private readonly assets: Repository<Asset>,
    @InjectRepository(EveAccountToken) private readonly tokens: Repository<EveAccountToken>,
    private readonly esi: EsiService,
    private readonly universe: UniverseService,
    private readonly access: CorpAccessService,
    @Optional() @InjectRepository(Structure) private readonly structuresRepo?: Repository<Structure>,
  ) {}

  domains() {
    return EXTRA_DOMAINS;
  }

  private async scopeFor(actor: ExtraActor): Promise<Scope> {
    return this.access.scopeFor(actor);
  }

  private applyScope(qb: SelectQueryBuilder<EsiRecord>, scope: Scope, alias = 'r') {
    if (scope.unrestricted) return;
    const parts: string[] = [];
    const params: Record<string, unknown> = {};
    if (scope.characterIds.length) {
      parts.push(`(${alias}.ownerType = 'character' AND ${alias}.ownerId IN (:...cids))`);
      params.cids = scope.characterIds;
    }
    if (scope.orgIds.length) {
      parts.push(`(${alias}.ownerType IN ('corporation','alliance') AND ${alias}.ownerId IN (:...oids))`);
      params.oids = scope.orgIds;
    }
    qb.andWhere(parts.length ? `(${parts.join(' OR ')})` : '1 = 0', params);
  }

  /** 通用分页查询：按 domain、归属、关键字筛选 */
  async list(
    actor: ExtraActor,
    query: { domain?: string; ownerId?: number; search?: string; page?: number; pageSize?: number },
  ) {
    const qb = this.records.createQueryBuilder('r');
    this.applyScope(qb, await this.scopeFor(actor));
    if (query.domain) qb.andWhere('r.domain = :domain', { domain: query.domain });
    if (query.ownerId) qb.andWhere('r.ownerId = :ownerId', { ownerId: query.ownerId });
    if (query.search) {
      qb.andWhere('(r.title LIKE :s OR r.relatedName LIKE :s OR r.ownerName LIKE :s)', { s: `%${query.search}%` });
    }
    const page = Math.max(1, query.page || 1);
    const pageSize = Math.min(200, Math.max(1, query.pageSize || 50));
    qb.orderBy('r.occurredAt', 'DESC').addOrderBy('r.id', 'DESC')
      .skip((page - 1) * pageSize).take(pageSize);
    const [items, total] = await qb.getManyAndCount();
    const parsed = items.map((r) => {
      let raw: any = null;
      try { raw = r.raw ? JSON.parse(r.raw) : null; } catch { raw = null; }
      return { r, raw };
    });
    const refIds = [...new Set(parsed.flatMap(({ raw }) => [
      raw?.solar_system_id, raw?.staging_solar_system_id, raw?.constellation_id,
      raw?.planet_id, raw?.type_id, raw?.faction_id, raw?.sender_id, raw?.defender_id,
      raw?.aggressor?.corporation_id, raw?.aggressor?.alliance_id,
      raw?.defender?.corporation_id, raw?.defender?.alliance_id,
      raw?.from_id, raw?.contact_id, raw?.agent_id, raw?.system_id, raw?.location_id,
      ...(Array.isArray(raw?.infested_solar_systems) ? raw.infested_solar_systems : []),
    ]).filter((id) => Number.isFinite(id) && Number(id) > 0).map(Number))] as number[];
    // moon 不在 /universe/names 支持范围内，单独走 resolveMoons（含本地缓存），合并进名称映射
    const moonIds = [...new Set(parsed.flatMap(({ raw }) =>
      raw?.moon_id != null && Number.isFinite(Number(raw.moon_id)) && Number(raw.moon_id) > 0 ? [Number(raw.moon_id)] : [],
    ))] as number[];
    // 建筑/观察站 ID（structure_id/observer_id/location_id）同样不在名称字典内，查本地建筑表补名
    const structureIds = [...new Set(parsed.flatMap(({ raw }) => [
      raw?.structure_id, raw?.observer_id, raw?.location_id,
    ]).filter((id) => Number.isFinite(Number(id)) && Number(id) > 0).map(Number))] as number[];
    const [baseNames, moonNames, structureNames] = await Promise.all([
      refIds.length ? this.universe.resolve(refIds) : Promise.resolve({} as Record<number, string>),
      moonIds.length ? this.universe.resolveMoons(moonIds) : Promise.resolve({} as Record<number, string>),
      this.resolveStructureNames(structureIds),
    ]);
    const systemNames = { ...baseNames, ...moonNames, ...structureNames };
    return {
      items: parsed.map(({ r, raw }) => {
        let title = r.title;
        if (!title && raw) {
          title = raw.subject ?? raw.title ?? raw.description ??
            (raw.id != null ? `${r.domain} #${raw.id}` : null) ??
            (raw.structure_id != null ? `建筑 ${raw.structure_id}` : null) ??
            (raw.moon_id != null ? `月球 ${raw.moon_id}` : null) ??
            (raw.observer_id != null ? `观察站 ${raw.observer_id}` : null) ??
            (raw.faction_id != null ? `势力 ${raw.faction_id}` : null) ??
            (raw.solar_system_id != null ? `星系 ${raw.solar_system_id}` : null) ??
            (raw.type_id != null ? `类型 ${raw.type_id}` : null);
        }
        const systemId = raw?.solar_system_id ?? raw?.staging_solar_system_id ?? null;
        if (systemId && systemNames[systemId]) title = `${systemNames[systemId]}（${systemId}）`;
        else if (raw?.structure_id && systemNames[raw.structure_id]) title = systemNames[raw.structure_id];
        else if (raw?.moon_id && systemNames[raw.moon_id]) title = systemNames[raw.moon_id];
        else if (raw?.observer_id && systemNames[raw.observer_id]) title = systemNames[raw.observer_id];
        else if (raw?.constellation_id && systemNames[raw.constellation_id]) title = `${systemNames[raw.constellation_id]} 星座`;
        const warDetail = raw?.aggressor || raw?.defender ? {
          aggressor: raw.aggressor?.corporation_id ?? raw.aggressor?.alliance_id,
          aggressorName: systemNames[raw.aggressor?.corporation_id ?? raw.aggressor?.alliance_id] || null,
          defender: raw.defender?.corporation_id ?? raw.defender?.alliance_id,
          defenderName: systemNames[raw.defender?.corporation_id ?? raw.defender?.alliance_id] || null,
          shipsKilled: (raw.aggressor?.ships_killed ?? 0) + (raw.defender?.ships_killed ?? 0),
          iskDestroyed: (raw.aggressor?.isk_destroyed ?? 0) + (raw.defender?.isk_destroyed ?? 0),
          startedAt: raw.started ?? raw.start_time ?? raw.declared ?? null,
        } : null;
        const incursionDetail = r.domain === 'incursion' && raw ? {
          type: raw.type ?? null,
          state: raw.state ?? null,
          stateLabel: raw.state ? (INCURSION_STATE_LABELS[raw.state] || raw.state) : null,
          hasBoss: Boolean(raw.has_boss),
          influence: Number(raw.influence ?? 0),
          factionId: raw.faction_id ?? null,
          factionName: raw.faction_id != null ? systemNames[raw.faction_id] || null : null,
          stagingSystemId: raw.staging_solar_system_id ?? null,
          stagingSystemName: raw.staging_solar_system_id != null ? systemNames[raw.staging_solar_system_id] || null : null,
          constellationId: raw.constellation_id ?? null,
          constellationName: raw.constellation_id != null ? systemNames[raw.constellation_id] || null : null,
          infestedSystems: Array.isArray(raw.infested_solar_systems)
            ? raw.infested_solar_systems.map((id: number) => ({ id, name: systemNames[id] || null }))
            : [],
        } : null;
        const displayAt = r.occurredAt
          ?? raw?.extraction_start_time ?? raw?.chunk_arrival_time ?? raw?.extraction_end_time
          ?? raw?.event_date ?? raw?.timestamp ?? raw?.start_time ?? raw?.date ?? null;
        return { ...r, title, raw, refNames: systemNames, displayAt, systemName: systemId ? systemNames[systemId] || null : null, warDetail, incursionDetail };
      }),
      total, page, pageSize,
    };
  }

  /** 各领域数量概览 */
  async stats(actor: ExtraActor) {
    const qb = this.records.createQueryBuilder('r')
      .select('r.domain', 'domain').addSelect('COUNT(*)', 'count')
      .groupBy('r.domain');
    this.applyScope(qb, await this.scopeFor(actor));
    const rows = await qb.getRawMany();
    const out: Record<string, number> = {};
    for (const r of rows) out[r.domain] = Number(r.count || 0);
    return out;
  }

  /** 建筑/观察站名称：此类大整数 ID 不在 universe 名称字典内，按 ID 直查本地 structures 表补名 */
  private async resolveStructureNames(ids: number[]): Promise<Record<number, string>> {
    const result: Record<number, string> = {};
    if (!ids.length || !this.structuresRepo) return result;
    try {
      const rows = await this.structuresRepo.find({
        where: { id: In([...new Set(ids.map(String))]) },
      });
      for (const row of rows) {
        const label = row.name || row.typeName || null;
        if (label) result[Number(row.id)] = label;
      }
    } catch {
      // 补名失败不影响列表主流程，编号保持原样展示
    }
    return result;
  }

  // ==================== 邮件正文（实时读取，不落库） ====================

  private hasMailScope(scopes: string | null | undefined): boolean {
    return (scopes || '').split(/[\s,]+/).filter(Boolean).includes(MAIL_READ_SCOPE);
  }

  private async refreshMailToken(account: EveAccount, row: EveAccountToken | null): Promise<string> {
    const source: EveAccount | EveAccountToken = row || account;
    if (!source.refreshToken) {
      throw refreshFailureException(new BadRequestException('无 refresh_token'), account.characterName);
    }
    let refreshed;
    try {
      refreshed = await this.esi.refreshAccessToken(source.refreshToken);
    } catch (e: any) {
      throw refreshFailureException(e, account.characterName);
    }
    source.accessToken = refreshed.accessToken;
    if (refreshed.refreshToken) source.refreshToken = refreshed.refreshToken;
    source.tokenExpiresAt = new Date(Date.now() + refreshed.expiresIn * 1000);
    if (refreshed.scopes) source.scopes = refreshed.scopes;
    await (row ? this.tokens.save(row) : this.accounts.save(account));
    return refreshed.accessToken;
  }

  private async mailToken(account: EveAccount, row: EveAccountToken | null, force = false): Promise<string> {
    const source: EveAccount | EveAccountToken = row || account;
    const expiresAt = source.tokenExpiresAt ? new Date(source.tokenExpiresAt).getTime() : 0;
    if (!force && source.accessToken && (!expiresAt || expiresAt > Date.now() + 60_000)) {
      return source.accessToken;
    }
    return this.refreshMailToken(account, row);
  }

  private async withMailToken<T>(
    account: EveAccount,
    row: EveAccountToken | null,
    fn: (token: string) => Promise<T>,
  ): Promise<T> {
    const token = await this.mailToken(account, row);
    try {
      return await fn(token);
    } catch (e: any) {
      if (![401, 403, 404].includes(e?.response?.status)) throw e;
      const refreshed = await this.mailToken(account, row, true);
      return fn(refreshed);
    }
  }

  /** 读取角色邮件正文：仅角色本人可读，必须使用含 read_mail scope 的个人 token */
  async mailDetail(actor: ExtraActor, characterId: number, mailId: number) {
    const cid = Number(characterId);
    const mid = Number(mailId);
    if (!Number.isInteger(cid) || cid <= 0 || !Number.isInteger(mid) || mid <= 0) {
      throw new BadRequestException('角色或邮件 ID 无效');
    }
    const account = await this.accounts.findOne({
      where: { characterId: cid },
      relations: ['user', 'platformUser'],
    });
    if (!account) throw new NotFoundException('角色不存在');
    if (account.user?.id !== actor.sub && account.platformUser?.id !== actor.sub) {
      throw new ForbiddenException('无权读取该角色的邮件');
    }

    // 独立个人 token 优先；旧数据无独立 token 时回退到 EveAccount 镜像。
    const tokenRow = await this.tokens.findOne({
      where: { accountId: account.id, kind: 'personal', status: 'active' },
    });
    if (!this.hasMailScope(tokenRow?.scopes ?? account.scopes)) {
      throw missingScopeException([MAIL_READ_SCOPE], tokenRow?.scopes ?? account.scopes);
    }

    const detail = await this.withMailToken(account, tokenRow, (token) =>
      this.esi.getMailDetail(cid, mid, token),
    );
    if (!detail) throw new NotFoundException('邮件不存在');

    const rawRecipients: any[] = Array.isArray(detail.recipients) ? detail.recipients : [];
    const nameIds = [detail.from, ...rawRecipients.map((r) => r.recipient_id)]
      .filter((id: any) => Number.isFinite(Number(id)) && Number(id) > 0)
      .map(Number);
    const names = nameIds.length ? await this.universe.resolve(nameIds).catch(() => ({})) : {};
    return {
      mailId: detail.mail_id ?? mid,
      characterId: cid,
      characterName: account.characterName,
      subject: detail.subject ?? null,
      from: detail.from ?? null,
      fromName: detail.from ? names[detail.from] || null : null,
      timestamp: detail.timestamp ?? null,
      isRead: detail.read ?? null,
      labels: Array.isArray(detail.labels) ? detail.labels : [],
      recipients: rawRecipients.map((r) => ({
        ...r,
        recipientId: r.recipient_id ?? null,
        recipientType: r.recipient_type ?? null,
        name: r.recipient_id ? names[r.recipient_id] || null : null,
      })),
      bodyText: mailBodyToText(detail.body),
    };
  }

  /** 批量 upsert（同步引擎调用） */
  async saveMany(domain: string, ownerType: string, ownerId: number, ownerName: string | null, rows: any[]) {
    let saved = 0;
    for (const raw of rows) {
      const externalId = String(raw.mail_id ?? raw.contract_id ?? raw.order_id ?? raw.observer_id ?? raw.event_id ?? raw.war_id ?? raw.planet_id ?? raw.fleet_id ?? raw.date ?? raw.time ?? raw.id ?? '');
      const occurredRaw = raw.timestamp ?? raw.date ?? raw.issued ?? raw.start_date ?? raw.expires_date ?? raw.time ?? raw.last_seen ?? null;
      const occurredAt = occurredRaw ? new Date(occurredRaw) : null;
      let title: string | null = null;
      let relatedId: number | null = null;
      let relatedName: string | null = null;
      let value = 0;
      if (domain === 'mail') {
        title = raw.subject ?? null;
        relatedId = raw.from ?? null;
        value = raw.labels?.length ?? 0;
      } else if (domain === 'mining' || domain === 'mining-observation') {
        relatedId = raw.type_id ?? null;
        value = Number(raw.quantity ?? raw.amount ?? 0);
      } else if (domain === 'mining-extraction') {
        title = raw.solar_system_id ? `星系 ${raw.solar_system_id}` : null;
        value = Number(raw.natural_decay ?? 0);
      } else if (domain === 'contract') {
        title = raw.title ?? raw.description ?? null;
        relatedId = raw.issuer_id ?? raw.assignee_id ?? null;
        value = Number(raw.price ?? raw.reward ?? 0);
      } else if (domain === 'order') {
        relatedId = raw.type_id ?? null;
        value = Number(raw.price ?? 0) * Number(raw.volume_remain ?? 0);
      } else if (domain === 'fleet') {
        title = raw.fleet_name ?? raw.role ?? null;
        relatedId = raw.character_id ?? null;
      } else if (domain === 'calendar') {
        title = raw.title ?? null;
        value = Number(raw.event_id ?? 0);
      } else if (domain === 'planet') {
        title = raw.planet_id ? `行星 ${raw.planet_id}` : null;
        relatedId = raw.planet_id ?? null;
      } else if (domain === 'wallet-transaction') {
        relatedId = raw.client_id ?? null;
        value = Number(raw.unit_price ?? 0) * Number(raw.quantity ?? 0);
      } else if (domain === 'corp-history') {
        relatedId = raw.corporation_id ?? null;
      } else if (domain === 'notification') {
        title = raw.type ?? null;
      }

      const existing = externalId
        ? await this.records.findOne({ where: { domain, ownerId, externalId } })
        : null;
      const patch: Partial<EsiRecord> = {
        domain,
        externalId: externalId || null,
        ownerType,
        ownerId,
        ownerName: ownerName ?? null,
        title,
        relatedId,
        relatedName,
        value,
        occurredAt: occurredAt && !isNaN(occurredAt.getTime()) ? occurredAt : null,
        raw: JSON.stringify(raw),
      };
      if (existing) await this.records.update(existing.id, patch);
      else await this.records.save(this.records.create(patch));
      saved++;
    }
    return saved;
  }

  // ==================== C 类：组合洞察 ====================

  /** 成员画像：活跃度 / 税负 / 资产 / 技能 etc，基于本地已同步数据聚合 */
  async memberProfiles(actor: ExtraActor, orgId?: number) {
    const scope = await this.scopeFor(actor);
    const qb = this.memberships.createQueryBuilder('m')
      .select('m.characterId', 'characterId')
      .addSelect('MAX(m.characterName)', 'characterName')
      .addSelect('MAX(m.sp)', 'sp')
      .addSelect('MAX(m.lastLogin)', 'lastLogin')
      .addSelect('MAX(m.monthlyTax)', 'monthlyTax')
      .addSelect('MAX(m.activityTier)', 'activityTier')
      .where('m.isActive = :active', { active: true });
    if (!scope.unrestricted) {
      const parts: string[] = [];
      const params: Record<string, unknown> = {};
      if (scope.characterIds.length) { parts.push('m.characterId IN (:...cids)'); params.cids = scope.characterIds; }
      if (scope.orgIds.length) { parts.push('m.orgId IN (:...oids)'); params.oids = scope.orgIds; }
      qb.andWhere(parts.length ? `(${parts.join(' OR ')})` : '1 = 0', params);
    }
    if (orgId) qb.andWhere('m.orgId = :orgId', { orgId });
    const rows = await qb.groupBy('m.characterId').getRawMany();

    const now = Date.now();
    return rows.map((r) => {
      const last = r.lastLogin ? new Date(r.lastLogin).getTime() : 0;
      const idleDays = last ? Math.floor((now - last) / 86400000) : null;
      return {
        characterId: Number(r.characterId),
        characterName: r.characterName,
        sp: Number(r.sp || 0),
        monthlyTax: Number(r.monthlyTax || 0),
        activityTier: r.activityTier,
        lastLogin: r.lastLogin,
        idleDays,
        risk: idleDays === null ? 'unknown' : idleDays > 90 ? 'high' : idleDays > 30 ? 'medium' : 'low',
      };
    }).sort((a, b) => (b.idleDays ?? -1) - (a.idleDays ?? -1));
  }

  /** 财务审计：按 refType 聚合钱包日志的收支结构 */
  async financeAudit(actor: ExtraActor, orgId?: number) {
    const scope = await this.scopeFor(actor);
    const qb = this.journals.createQueryBuilder('j')
      .select('j.refType', 'refType')
      .addSelect('SUM(CASE WHEN j.amount > 0 THEN j.amount ELSE 0 END)', 'income')
      .addSelect('SUM(CASE WHEN j.amount < 0 THEN -j.amount ELSE 0 END)', 'expense')
      .addSelect('COUNT(*)', 'count')
      .groupBy('j.refType')
      .orderBy('expense', 'DESC');
    if (!scope.unrestricted) {
      const parts: string[] = [];
      const params: Record<string, unknown> = {};
      if (scope.characterIds.length) { parts.push('j.ownerId IN (:...cids)'); params.cids = scope.characterIds; }
      if (scope.orgIds.length) { parts.push('j.ownerId IN (:...oids)'); params.oids = scope.orgIds; }
      qb.andWhere(parts.length ? `(${parts.join(' OR ')})` : '1 = 0', params);
    }
    if (orgId) qb.andWhere('j.ownerId = :orgId', { orgId });
    const rows = await qb.getRawMany();
    return rows.map((r) => ({
      refType: r.refType,
      income: Number(r.income || 0),
      expense: Number(r.expense || 0),
      count: Number(r.count || 0),
    }));
  }

  /** 资产估值：按分类/归属聚合，配合市场价格形成净值曲线基础 */
  async assetValuation(actor: ExtraActor) {
    const scope = await this.scopeFor(actor);
    const qb = this.assets.createQueryBuilder('a')
      .select('a.ownerType', 'ownerType')
      .addSelect('SUM(a.estimatedValue)', 'value')
      .addSelect('COUNT(*)', 'count')
      .groupBy('a.ownerType');
    if (!scope.unrestricted) {
      const parts: string[] = [];
      const params: Record<string, unknown> = {};
      if (scope.characterIds.length) { parts.push("(a.ownerType = 'character' AND a.ownerId IN (:...cids))"); params.cids = scope.characterIds; }
      if (scope.orgIds.length) { parts.push("(a.ownerType = 'corporation' AND a.ownerId IN (:...oids))"); params.oids = scope.orgIds; }
      qb.andWhere(parts.length ? `(${parts.join(' OR ')})` : '1 = 0', params);
    }
    const rows = await qb.getRawMany();
    return rows.map((r) => ({ ownerType: r.ownerType, value: Number(r.value || 0), count: Number(r.count || 0) }));
  }

  /**  Killboard：从本地 SRP/killmail 聚合的战斗画像（真实 killmail 同步后由 sync 写入 srp_claims） */
  async killboard(actor: ExtraActor) {
    return this.list(actor, { domain: 'killmail', pageSize: 50 });
  }

  /** 入团背调：角色军团履历 + killmail + 通知 */
  async backgroundCheck(actor: ExtraActor, characterId: number) {
    const scope = await this.scopeFor(actor);
    if (!scope.unrestricted && !scope.characterIds.includes(Number(characterId))) return [];
    const qb = this.records.createQueryBuilder('r')
      .where('r.ownerId = :cid', { cid: characterId })
      .andWhere('r.domain IN (:...domains)', { domains: ['corp-history', 'killmail', 'notification'] })
      .orderBy('r.occurredAt', 'DESC').take(100);
    return (await qb.getMany()).map((r) => ({ ...r, raw: r.raw ? JSON.parse(r.raw) : null }));
  }

  /** 跨组织协同：战争 / 主权 / 外交联合体 */
  async coalition(actor: ExtraActor) {
    const scope = await this.scopeFor(actor);
    const [wars, sov] = await Promise.all([
      this.records.find({ where: { domain: 'war' }, order: { occurredAt: 'DESC' }, take: 30 }),
      this.records.find({ where: { domain: 'sovereignty' }, order: { occurredAt: 'DESC' }, take: 30 }),
    ]);
    const orgIdSet = new Set(scope.orgIds);
    const idsIn = (ids: any[]) => ids.some((id) => Number.isFinite(Number(id)) && orgIdSet.has(Number(id)));
    const parsed = wars.map((w) => {
      let raw: any = null;
      try { raw = w.raw ? JSON.parse(w.raw) : null; } catch { raw = null; }
      return { w, raw };
    }).filter(({ raw }) => scope.unrestricted || idsIn([
      raw?.aggressor?.corporation_id, raw?.aggressor?.alliance_id,
      raw?.defender?.corporation_id, raw?.defender?.alliance_id,
    ]));
    const sovParsed = sov
      .map((s) => ({ s, raw: s.raw ? JSON.parse(s.raw) : null }))
      .filter(({ raw }) => scope.unrestricted || idsIn([
        raw?.corporation_id, raw?.alliance_id, raw?.location_id, raw?.solar_system_id,
      ]));
    const orgIds = [...new Set(parsed.flatMap(({ raw }) => [
      raw?.aggressor?.corporation_id, raw?.aggressor?.alliance_id,
      raw?.defender?.corporation_id, raw?.defender?.alliance_id,
    ]).filter((id) => Number.isFinite(id) && id > 0))] as number[];
    const sovIds = [...new Set(sovParsed.flatMap(({ raw }) => [
      raw?.solar_system_id, raw?.constellation_id, raw?.defender_id,
      raw?.corporation_id, raw?.alliance_id, raw?.location_id,
    ]).filter((id) => Number.isFinite(id) && id > 0))] as number[];
    const allIds = [...new Set([...orgIds, ...sovIds])];
    const names = allIds.length ? await this.universe.resolve(allIds) : {};
    return {
      wars: parsed.map(({ w, raw }) => {
        const aggr = raw?.aggressor?.corporation_id ?? raw?.aggressor?.alliance_id;
        const def = raw?.defender?.corporation_id ?? raw?.defender?.alliance_id;
        const aggrName = aggr ? names[aggr] || `军团 #${aggr}` : null;
        const defName = def ? names[def] || `军团 #${def}` : null;
        return {
          ...w,
          raw,
          title: aggrName && defName ? `${aggrName} vs ${defName}` : w.title,
          aggressorName: aggr ? names[aggr] || null : null,
          defenderName: def ? names[def] || null : null,
          shipsKilled: (raw?.aggressor?.ships_killed ?? 0) + (raw?.defender?.ships_killed ?? 0),
          iskDestroyed: (raw?.aggressor?.isk_destroyed ?? 0) + (raw?.defender?.isk_destroyed ?? 0),
          startedAt: raw?.started ?? null,
        };
      }),
      sovereignty: sovParsed.map(({ s, raw }) => {
        const systemId = raw?.solar_system_id;
        const systemName = systemId ? names[systemId] || null : null;
        const defenderId = raw?.defender_id ?? raw?.corporation_id ?? raw?.alliance_id;
        const defenderName = defenderId ? names[defenderId] || null : null;
        const eventType = raw?.event_type || null;
        const eventLabel = eventType ? SOVEREIGNTY_EVENT_LABELS[eventType] || eventType : null;
        const constellationName = raw?.constellation_id ? names[raw.constellation_id] || null : null;
        const place = systemName
          || (systemId ? `星系 #${systemId}` : null)
          || (constellationName ? `${constellationName} 星座` : null);
        return {
          ...s,
          raw,
          title: [place, eventLabel].filter(Boolean).join(' · ') || s.title || '主权事件',
          systemId,
          systemName,
          constellationId: raw?.constellation_id ?? null,
          constellationName,
          defenderId,
          defenderName,
          eventType,
          eventLabel,
        };
      }),
    };
  }
}
