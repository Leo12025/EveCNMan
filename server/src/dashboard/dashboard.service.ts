import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository, SelectQueryBuilder } from 'typeorm';
import { Organization, OrgType } from '../common/entities/organization.entity';
import { Membership } from '../common/entities/membership.entity';
import { Asset } from '../common/entities/asset.entity';
import { TaxRecord } from '../common/entities/tax-record.entity';
import { EveAccount } from '../common/entities/eve-account.entity';
import { TaxesService } from '../taxes/taxes.service';
import { EsiService } from '../esi/esi.service';
import { MiningLedger } from '../industry/mining-ledger.entity';
import { SrpClaim } from '../srp/srp.entity';

export interface DashboardActor {
  sub: number;
  role: string;
}

interface VisibilityScope {
  unrestricted: boolean;
  characterIds: number[];
  orgIds: number[];
}

@Injectable()
export class DashboardService {
  constructor(
    @InjectRepository(Organization) private readonly orgs: Repository<Organization>,
    @InjectRepository(Membership) private readonly memberships: Repository<Membership>,
    @InjectRepository(Asset) private readonly assets: Repository<Asset>,
    @InjectRepository(TaxRecord) private readonly taxes: Repository<TaxRecord>,
    @InjectRepository(EveAccount) private readonly accounts: Repository<EveAccount>,
    @InjectRepository(MiningLedger) private readonly mining: Repository<MiningLedger>,
    @InjectRepository(SrpClaim) private readonly claims: Repository<SrpClaim>,
    private readonly taxesService: TaxesService,
    private readonly esi: EsiService,
  ) {}

  /**
   * 数据可见范围：管理员全量；普通用户=自身角色 + 已完成军团授权的组织。
   * 与成员/组织模块保持同一口径。
   */
  private async scopeFor(actor: DashboardActor): Promise<VisibilityScope> {
    if (['super_admin', 'admin', 'officer'].includes(actor.role)) {
      return { unrestricted: true, characterIds: [], orgIds: [] };
    }
    const accounts = await this.accounts.find({
      where: [{ user: { id: actor.sub } }, { platformUser: { id: actor.sub } }],
    });
    const characterIds = accounts.map((a) => a.characterId);
    const orgIds = new Set<number>();
    for (const acc of accounts) {
      if (!this.esi.hasCorpAuth(acc.scopes)) continue;
      if (acc.corporationId) orgIds.add(acc.corporationId);
      if (acc.allianceId) orgIds.add(acc.allianceId);
    }
    return { unrestricted: false, characterIds, orgIds: [...orgIds] };
  }

  /** 给「角色ID + 组织ID」双字段的查询加范围过滤 */
  private applyCharOrgScope<T>(
    qb: SelectQueryBuilder<T>,
    scope: VisibilityScope,
    charField: string,
    orgField: string,
  ) {
    if (scope.unrestricted) return;
    const parts: string[] = [];
    const params: Record<string, unknown> = {};
    if (scope.characterIds.length) {
      parts.push(`${charField} IN (:...visCharIds)`);
      params.visCharIds = scope.characterIds;
    }
    if (scope.orgIds.length) {
      parts.push(`${orgField} IN (:...visOrgIds)`);
      params.visOrgIds = scope.orgIds;
    }
    qb.andWhere(parts.length ? `(${parts.join(' OR ')})` : '1 = 0', params);
  }

  /** 资产按 ownerType 区分：角色资产看角色，军团资产看可见组织 */
  private applyAssetScope(qb: SelectQueryBuilder<Asset>, scope: VisibilityScope, alias = 'a') {
    if (scope.unrestricted) return;
    const parts: string[] = [];
    const params: Record<string, unknown> = {};
    if (scope.characterIds.length) {
      parts.push(`(${alias}.ownerType = 'character' AND ${alias}.ownerId IN (:...visCharIds))`);
      params.visCharIds = scope.characterIds;
    }
    if (scope.orgIds.length) {
      parts.push(`(${alias}.ownerType = 'corporation' AND ${alias}.ownerId IN (:...visOrgIds))`);
      params.visOrgIds = scope.orgIds;
    }
    qb.andWhere(parts.length ? `(${parts.join(' OR ')})` : '1 = 0', params);
  }

  /** 组织数按可见组织过滤（联盟/军团分别计数） */
  private applyOrgScope(qb: SelectQueryBuilder<Organization>, scope: VisibilityScope, alias = 'o') {
    if (scope.unrestricted) return;
    qb.andWhere(scope.orgIds.length ? `${alias}.id IN (:...visOrgIds)` : '1 = 0', {
      visOrgIds: scope.orgIds,
    });
  }

  /** 总览指标（按角色可见范围） */
  async overview(actor: DashboardActor) {
    const scope = await this.scopeFor(actor);
    const now = new Date();
    const year = now.getFullYear();
    const month = now.getMonth() + 1;
    const prev = new Date(year, now.getMonth() - 1, 1);
    const prevYear = prev.getFullYear();
    const prevMonth = prev.getMonth() + 1;

    const orgAllianceQb = this.orgs.createQueryBuilder('o');
    this.applyOrgScope(orgAllianceQb, scope);
    const orgCorpQb = this.orgs.createQueryBuilder('o');
    this.applyOrgScope(orgCorpQb, scope);

    const memberQb = this.memberships
      .createQueryBuilder('m')
      .select('COUNT(DISTINCT m.characterId)', 'members')
      .addSelect('COALESCE(SUM(m.sp), 0)', 'totalSp')
      .where('m.isActive = :active', { active: true });
    this.applyCharOrgScope(memberQb, scope, 'm.characterId', 'm.orgId');

    const assetQb = this.assets
      .createQueryBuilder('a')
      .select('COALESCE(SUM(a.estimatedValue), 0)', 'totalValue')
      .addSelect('COUNT(*)', 'count');
    this.applyAssetScope(assetQb, scope);

    const accountQb = this.accounts.createQueryBuilder('acc');
    if (!scope.unrestricted) {
      accountQb.where('acc.userId = :uid OR acc.platformUserId = :uid', { uid: actor.sub });
    }

    const monthTaxQb = this.taxes
      .createQueryBuilder('t')
      .select('COALESCE(SUM(t.amount), 0)', 'total')
      .where('t.year = :y AND t.month = :m', { y: year, m: month });
    this.taxesService.applyVisibility(monthTaxQb, scope);

    const prevTaxQb = this.taxes
      .createQueryBuilder('t')
      .select('COALESCE(SUM(t.amount), 0)', 'total')
      .where('t.year = :y AND t.month = :m', { y: prevYear, m: prevMonth });
    this.taxesService.applyVisibility(prevTaxQb, scope);

    const [allianceCount, corpCount, memberAgg, assetAgg, boundAccounts, monthTax, prevTax] = await Promise.all([
      orgAllianceQb.andWhere('o.type = :t', { t: OrgType.ALLIANCE }).andWhere('o.isManaged = :m', { m: true }).getCount(),
      orgCorpQb.andWhere('o.type = :t', { t: OrgType.CORPORATION }).andWhere('o.isManaged = :m', { m: true }).getCount(),
      memberQb.getRawOne(),
      assetQb.getRawOne(),
      accountQb.getCount(),
      monthTaxQb.getRawOne(),
      prevTaxQb.getRawOne(),
    ]);

    return {
      alliances: allianceCount,
      corporations: corpCount,
      members: Number(memberAgg?.members || 0),
      totalSp: Number(memberAgg?.totalSp || 0),
      totalAssetValue: Number(assetAgg?.totalValue || 0),
      assetCount: Number(assetAgg?.count || 0),
      boundAccounts: boundAccounts,
      monthTax: Number(monthTax?.total || 0),
      prevMonthTax: Number(prevTax?.total || 0),
    };
  }

  /** 图表数据：税收趋势 + SP 分布 + 活跃度（按可见范围） */
  async charts(actor: DashboardActor) {
    const scope = await this.scopeFor(actor);
    // 税收趋势：用同样范围过滤原始行后聚合
    const taxQb = this.taxes.createQueryBuilder('t');
    this.taxesService.applyVisibility(taxQb, scope);
    const taxRows = await taxQb
      .select('t.orgName', 'orgName')
      .addSelect('t.year', 'year')
      .addSelect('t.month', 'month')
      .addSelect('SUM(t.amount)', 'total')
      .groupBy('t.orgName').addGroupBy('t.year').addGroupBy('t.month')
      .orderBy('t.year', 'ASC').addOrderBy('t.month', 'ASC')
      .getRawMany();
    const taxTrend = this.taxesService.buildTrendFromRows(taxRows, 6);

    const spQb = this.memberships
      .createQueryBuilder('m')
      .select(
        `CASE
          WHEN m.sp < 10000000 THEN '0-1000万'
          WHEN m.sp < 30000000 THEN '1000万-3000万'
          WHEN m.sp < 60000000 THEN '3000万-6000万'
          ELSE '6000万+' END`,
        'bucket',
      )
      .addSelect('COUNT(DISTINCT m.characterId)', 'count')
      .where('m.isActive = :active', { active: true })
      .groupBy('bucket');
    this.applyCharOrgScope(spQb, scope, 'm.characterId', 'm.orgId');
    const spDist = await spQb.getRawMany();

    const activeQb = this.memberships
      .createQueryBuilder('m')
      .select("strftime('%Y-%m', m.lastLogin)", 'month')
      .addSelect('COUNT(DISTINCT m.characterId)', 'count')
      .where('m.isActive = :active AND m.lastLogin IS NOT NULL', { active: true })
      .groupBy('month')
      .orderBy('month', 'DESC')
      .limit(6);
    this.applyCharOrgScope(activeQb, scope, 'm.characterId', 'm.orgId');
    const activeTrend = await activeQb.getRawMany();

    return {
      taxTrend,
      spDistribution: spDist.map((r) => ({ bucket: r.bucket, count: Number(r.count || 0) })),
      activeTrend: activeTrend.map((r) => ({ month: r.month, count: Number(r.count || 0) })).reverse(),
    };
  }

  /** 矿队产量排行（按角色聚合历史挖掘量） */
  private async miningRanking(scope: VisibilityScope) {
    const qb = this.mining
      .createQueryBuilder('ml')
      .select('ml.characterId', 'characterId')
      .addSelect('ml.characterName', 'characterName')
      .addSelect('COALESCE(SUM(ml.quantity), 0)', 'quantity')
      .addSelect('COALESCE(SUM(ml.value), 0)', 'value')
      .groupBy('ml.characterId')
      .addGroupBy('ml.characterName')
      .orderBy('quantity', 'DESC')
      .limit(10);
    this.applyCharOrgScope(qb, scope, 'ml.characterId', 'ml.characterId');
    return qb.getRawMany();
  }

  /** KB / 战斗参与排行：以 SRP 战场损失记录数作为战斗参与代理指标 */
  private async kbRanking(scope: VisibilityScope) {
    const qb = this.claims
      .createQueryBuilder('c')
      .select('c.characterId', 'characterId')
      .addSelect('c.characterName', 'characterName')
      .addSelect('COUNT(*)', 'losses')
      .addSelect('COALESCE(SUM(c.lossValue), 0)', 'lossValue')
      .groupBy('c.characterId')
      .addGroupBy('c.characterName')
      .orderBy('losses', 'DESC')
      .limit(10);
    this.applyCharOrgScope(qb, scope, 'c.characterId', 'c.characterId');
    return qb.getRawMany();
  }

  /** 排行榜（按可见范围） */
  async rankings(actor: DashboardActor) {
    const scope = await this.scopeFor(actor);
    const spQb = this.memberships
      .createQueryBuilder('m')
      .select('m.characterId', 'characterId')
      .addSelect('m.characterName', 'characterName')
      .addSelect('MAX(m.sp)', 'sp')
      .where('m.isActive = :active', { active: true })
      .groupBy('m.characterId')
      .addGroupBy('m.characterName')
      .orderBy('sp', 'DESC')
      .limit(10);
    this.applyCharOrgScope(spQb, scope, 'm.characterId', 'm.orgId');

    const activeQb = this.memberships
      .createQueryBuilder('m')
      .select('m.characterId', 'characterId')
      .addSelect('m.characterName', 'characterName')
      .addSelect('MAX(m.lastLogin)', 'lastLogin')
      .where('m.isActive = :active AND m.lastLogin IS NOT NULL', { active: true })
      .groupBy('m.characterId')
      .addGroupBy('m.characterName')
      .orderBy('lastLogin', 'DESC')
      .limit(10);
    this.applyCharOrgScope(activeQb, scope, 'm.characterId', 'm.orgId');

    const [taxRanking, spRows, activeRows, miningRows, kbRows] = await Promise.all([
      this.taxesService.memberRanking(10, scope),
      spQb.getRawMany(),
      activeQb.getRawMany(),
      this.miningRanking(scope),
      this.kbRanking(scope),
    ]);

    return {
      taxRanking: taxRanking.map((r) => ({ rank: r.rank ?? 0, ...r })),
      spRanking: spRows.map((r, i) => ({ rank: i + 1, characterId: Number(r.characterId), characterName: r.characterName, sp: Number(r.sp || 0) })),
      activeRanking: activeRows.map((r, i) => ({ rank: i + 1, characterId: Number(r.characterId), characterName: r.characterName, lastLogin: r.lastLogin })),
      miningRanking: miningRows.map((r, i) => ({ rank: i + 1, characterId: Number(r.characterId), characterName: r.characterName, quantity: Number(r.quantity || 0), value: Number(r.value || 0) })),
      kbRanking: kbRows.map((r, i) => ({ rank: i + 1, characterId: Number(r.characterId), characterName: r.characterName, losses: Number(r.losses || 0), lossValue: Number(r.lossValue || 0) })),
    };
  }

  /** CSV 导出：成员 / 资产 / 税单 / 排行榜（均按可见范围） */
  async exportCsv(type: 'members' | 'assets' | 'taxes' | 'rankings', query: { orgId?: number }, actor: DashboardActor) {
    const scope = await this.scopeFor(actor);
    const esc = (v: any) => {
      if (v == null) return '';
      const raw = String(v);
      // 防止 Excel/Sheets 将单元格内容当作公式执行
      const s = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
      return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
    };
    const toCsv = (headers: string[], rows: any[][]) =>
      [headers.join(','), ...rows.map((r) => r.map(esc).join(','))].join('\n');

    if (type === 'members') {
      const qb = this.memberships.createQueryBuilder('m').orderBy('m.characterName', 'ASC');
      this.applyCharOrgScope(qb, scope, 'm.characterId', 'm.orgId');
      if (query.orgId) qb.andWhere('m.orgId = :o', { o: query.orgId });
      const rows = await qb.getMany();
      return toCsv(
        ['角色ID', '角色名', '军团', 'SP', '月税', '活跃度', '最后登录', '加入时间', '状态'],
        rows.map((m) => [m.characterId, m.characterName, m.orgId, m.sp ?? 0, m.monthlyTax ?? 0, m.activityTier || 'active', m.lastLogin ? new Date(m.lastLogin).toISOString() : '', m.joinedAt ? new Date(m.joinedAt).toISOString() : '', m.isActive ? '在册' : '已离']),
      );
    }
    if (type === 'assets') {
      const qb = this.assets.createQueryBuilder('a').orderBy('a.estimatedValue', 'DESC');
      this.applyAssetScope(qb, scope);
      if (query.orgId) qb.andWhere('a.ownerId = :o', { o: query.orgId });
      const rows = await qb.take(5000).getMany();
      return toCsv(
        ['类型', '所有者ID', '物品', '数量', '位置', '蓝图', '估值'],
        rows.map((a) => [a.ownerType, a.ownerId, a.typeName, a.quantity, a.locationName || '', a.isBlueprint ? '是' : '', a.estimatedValue]),
      );
    }
    if (type === 'taxes') {
      const qb = this.taxes.createQueryBuilder('t').orderBy('t.year', 'DESC').addOrderBy('t.month', 'DESC').addOrderBy('t.amount', 'DESC').take(5000);
      this.taxesService.applyVisibility(qb, scope);
      const rows = await qb.getMany();
      return toCsv(
        ['组织', '年份', '月份', '角色ID', '角色名', '税额'],
        rows.map((t) => [t.orgName, t.year, t.month, t.characterId, t.characterName, t.amount]),
      );
    }
    const rankings = await this.rankings(actor);
    return toCsv(
      ['类型', '排名', '角色ID', '角色名', '数值'],
      [
        ...rankings.spRanking.map((r) => ['SP', r.rank, r.characterId, r.characterName, r.sp]),
        ...rankings.taxRanking.map((r) => ['军税', r.rank, r.characterId, r.characterName, r.total]),
        ...rankings.activeRanking.map((r) => ['活跃', r.rank, r.characterId, r.characterName, r.lastLogin]),
        ...rankings.miningRanking.map((r) => ['挖矿量', r.rank, r.characterId, r.characterName, r.quantity]),
        ...rankings.kbRanking.map((r) => ['战斗', r.rank, r.characterId, r.characterName, r.losses]),
      ],
    );
  }
}
