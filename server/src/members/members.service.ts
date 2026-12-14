import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository, SelectQueryBuilder } from 'typeorm';
import { Membership } from '../common/entities/membership.entity';
import { EveAccount } from '../common/entities/eve-account.entity';
import { Organization } from '../common/entities/organization.entity';
import { EsiService } from '../esi/esi.service';

export interface MemberActor {
  sub: number;
  role: string;
}

interface MemberScope {
  unrestricted: boolean;
  characterIds: number[];
  orgIds: number[];
}

export interface MemberQuery {
  orgId?: number;
  search?: string;
  active?: string;
  sortBy?: 'sp' | 'name' | 'lastLogin' | 'monthlyTax';
  order?: 'ASC' | 'DESC';
  page?: number;
  pageSize?: number;
}

@Injectable()
export class MembersService {
  constructor(
    @InjectRepository(Membership) private readonly memberships: Repository<Membership>,
    @InjectRepository(EveAccount) private readonly accounts: Repository<EveAccount>,
    @InjectRepository(Organization) private readonly orgs: Repository<Organization>,
    private readonly esi: EsiService,
  ) {}

  /**
   * 成员数据可见范围：
   * - 管理员（super_admin/admin/officer）看全量；
   * - 普通用户先看自己账号聚合下的所有角色；
   * - 其中完成军团授权的账号，额外放开其所在军团/联盟的全部成员。
   */
  private async scopeFor(actor: MemberActor): Promise<MemberScope> {
    if (['super_admin', 'admin', 'officer'].includes(actor.role)) {
      return { unrestricted: true, characterIds: [], orgIds: [] };
    }
    const accounts = await this.accounts.find({
      where: [{ user: { id: actor.sub } }, { platformUser: { id: actor.sub } }],
    });
    const characterIds = accounts.map((a) => a.characterId);
    const orgIds = new Set<number>();
    for (const account of accounts) {
      if (!this.esi.hasCorpAuth(account.scopes)) continue;
      if (account.corporationId) orgIds.add(account.corporationId);
      if (account.allianceId) orgIds.add(account.allianceId);
    }
    return { unrestricted: false, characterIds, orgIds: [...orgIds] };
  }

  /** 把可见范围叠加到 memberships 查询；无可见对象时强制 1=0，绝不退化为全量 */
  private applyScope(qb: SelectQueryBuilder<Membership>, scope: MemberScope, alias = 'm') {
    if (scope.unrestricted) return;
    const parts: string[] = [];
    const params: Record<string, unknown> = {};
    if (scope.characterIds.length) {
      parts.push(`${alias}.characterId IN (:...selfIds)`);
      params.selfIds = scope.characterIds;
    }
    if (scope.orgIds.length) {
      parts.push(`${alias}.orgId IN (:...allowedOrgIds)`);
      params.allowedOrgIds = scope.orgIds;
    }
    qb.andWhere(parts.length ? `(${parts.join(' OR ')})` : '1 = 0', params);
  }

  async list(query: MemberQuery, actor: MemberActor) {
    const qb = this.memberships.createQueryBuilder('m');
    this.applyScope(qb, await this.scopeFor(actor));
    if (query.orgId) qb.andWhere('m.orgId = :orgId', { orgId: query.orgId });
    if (query.active === 'true') qb.andWhere('m.isActive = :active', { active: true });
    if (query.search) {
      qb.andWhere('m.characterName LIKE :s', { s: `%${query.search}%` });
    }

    const sortMap: Record<string, string> = {
      sp: 'm.sp',
      name: 'm.characterName',
      lastLogin: 'm.lastLogin',
      monthlyTax: 'm.monthlyTax',
    };
    const sortBy = sortMap[query.sortBy] || 'm.sp';
    const order = query.order === 'ASC' ? 'ASC' : 'DESC';
    qb.orderBy(sortBy, order);

    const page = Math.max(1, query.page || 1);
    const pageSize = Math.min(200, Math.max(1, query.pageSize || 50));
    qb.skip((page - 1) * pageSize).take(pageSize);

    const [items, total] = await qb.getManyAndCount();
    // 标记成员是否已绑定 ESI（存在对应 SSO 账号）
    const charIds = items.map((m) => m.characterId);
    const boundIds = new Set<number>();
    if (charIds.length) {
      const bound = await this.accounts
        .createQueryBuilder('a')
        .select('a.characterId', 'characterId')
        .where('a.characterId IN (:...ids)', { ids: charIds })
        .getRawMany();
      bound.forEach((b) => boundIds.add(Number(b.characterId)));
    }
    return {
      items: items.map((m) => ({ ...this.toView(m), bound: boundIds.has(m.characterId) })),
      total,
      page,
      pageSize,
    };
  }

  async detail(characterId: number, actor: MemberActor) {
    const qb = this.memberships.createQueryBuilder('m').where('m.characterId = :characterId', { characterId });
    this.applyScope(qb, await this.scopeFor(actor));
    const rows = await qb.getMany();
    if (rows.length === 0) throw new NotFoundException('成员不存在');
    const account = await this.accounts.findOne({ where: { characterId } });
    // 补上各成员关系所属组织的名称 / ticker / 归属联盟，便于详情页直接展示
    const orgIds = [...new Set(rows.map((m) => m.orgId))];
    let orgMap: Record<number, Organization> = {};
    if (orgIds.length) {
      const orgs = await this.orgs.find({ where: orgIds.map((id) => ({ id })) });
      orgMap = Object.fromEntries(orgs.map((o) => [o.id, o]));
    }
    return {
      characterId,
      characterName: rows[0].characterName,
      memberships: rows.map((m) => {
        const org = orgMap[m.orgId];
        return {
          ...this.toView(m),
          note: m.note ?? null,
          tags: m.tags ? JSON.parse(m.tags) : [],
          orgName: org?.name ?? null,
          orgTicker: org?.ticker ?? null,
          orgAllianceId: org?.allianceId ?? null,
          orgManaged: org?.isManaged ?? false,
        };
      }),
      boundAccount: account
        ? {
            id: account.id,
            characterId: account.characterId,
            characterName: account.characterName,
            corporationId: account.corporationId,
            corporationName: account.corporationName,
            allianceId: account.allianceId,
            allianceName: account.allianceName,
            avatarUrl: account.avatarUrl,
            lastSyncedAt: account.lastSyncedAt,
            scopes: account.scopes,
            isMain: account.isMain,
          }
        : null,
    };
  }

  async update(characterId: number, patch: { isActive?: boolean; monthlyTax?: number; roles?: string[] }, actor: MemberActor) {
    const qb = this.memberships.createQueryBuilder('m').where('m.characterId = :characterId', { characterId });
    this.applyScope(qb, await this.scopeFor(actor));
    const rows = await qb.getMany();
    if (rows.length === 0) throw new NotFoundException('成员不存在');
    for (const row of rows) {
      if (patch.isActive !== undefined) row.isActive = patch.isActive;
      if (patch.monthlyTax !== undefined) row.monthlyTax = patch.monthlyTax;
      if (patch.roles !== undefined) row.roles = JSON.stringify(patch.roles);
      await this.memberships.save(row);
    }
    return { ok: true };
  }

  async stats(actor: MemberActor) {
    const scope = await this.scopeFor(actor);
    const spQb = this.memberships
      .createQueryBuilder('m')
      .select('SUM(m.sp)', 'total')
      .addSelect('COUNT(DISTINCT m.characterId)', 'characters')
      .where('m.isActive = :active', { active: true });
    this.applyScope(spQb, scope);
    const spAgg = await spQb.getRawOne();

    const lastMonth = new Date();
    lastMonth.setMonth(lastMonth.getMonth() - 1);
    const recentQb = this.memberships
      .createQueryBuilder('m')
      .select('COUNT(DISTINCT m.characterId)', 'c')
      .where('m.isActive = :active AND m.lastLogin >= :since', { active: true, since: lastMonth });
    this.applyScope(recentQb, scope);
    const activeRecent = await recentQb.getRawOne();

    return {
      totalMembers: Number(spAgg?.characters || 0),
      totalSp: Number(spAgg?.total || 0),
      activeLastMonth: Number(activeRecent?.c || 0),
    };
  }

  private toView(m: Membership) {
    return {
      id: m.id,
      characterId: m.characterId,
      characterName: m.characterName,
      orgType: m.orgType,
      orgId: m.orgId,
      sp: m.sp ?? 0,
      securityStatus: m.securityStatus,
      lastLogin: m.lastLogin,
      monthlyTax: m.monthlyTax,
      isActive: m.isActive,
      activityTier: m.activityTier || 'active',
      roles: m.roles ? JSON.parse(m.roles) : [],
      joinedAt: m.joinedAt,
      leftAt: m.leftAt,
    };
  }

  /** 按最近活跃时间自动计算活跃度分级 */
  static tierFromActivity(lastActivityAt: Date | null, isActive: boolean): string {
    if (!isActive) return 'left';
    if (!lastActivityAt) return 'idle';
    const days = (Date.now() - new Date(lastActivityAt).getTime()) / 86400000;
    if (days <= 7) return 'core';
    if (days <= 30) return 'active';
    if (days <= 90) return 'casual';
    return 'idle';
  }

  /** 批量重算活跃度分级（定时/手动触发） */
  async recomputeTiers(orgId?: number) {
    const qb = this.memberships.createQueryBuilder('m');
    if (orgId) qb.andWhere('m.orgId = :orgId', { orgId });
    const rows = await qb.getMany();
    let changed = 0;
    for (const m of rows) {
      const tier = MembersService.tierFromActivity(m.lastActivityAt, m.isActive);
      if (tier !== m.activityTier) {
        m.activityTier = tier;
        await this.memberships.save(m);
        changed++;
      }
    }
    return { ok: true, scanned: rows.length, changed };
  }

  async tierStats(actor: MemberActor, orgId?: number) {
    const qb = this.memberships.createQueryBuilder('m').select('m.activityTier', 'tier').addSelect('COUNT(*)', 'c');
    if (orgId) qb.where('m.orgId = :orgId', { orgId });
    else qb.where('m.isActive = :a', { a: true });
    this.applyScope(qb, await this.scopeFor(actor));
    qb.groupBy('m.activityTier');
    const raw = await qb.getRawMany();
    const map: Record<string, number> = { core: 0, active: 0, casual: 0, idle: 0, left: 0 };
    raw.forEach((r) => (map[r.tier] = Number(r.c)));
    return map;
  }
}
