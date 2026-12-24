import { BadRequestException, ForbiddenException, Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { InjectRepository } from '@nestjs/typeorm';
import { In, Repository, SelectQueryBuilder } from 'typeorm';
import { EveAccount } from '../common/entities/eve-account.entity';
import { EveAccountToken } from '../common/entities/eve-account-token.entity';
import { Membership } from '../common/entities/membership.entity';
import { Organization, OrgType } from '../common/entities/organization.entity';
import { CorpGrant, CorpGrantLevel } from '../common/entities/corp-grant.entity';
import { CorpGrantAudit } from '../common/entities/corp-grant-audit.entity';
import { EsiService } from '../esi/esi.service';
import { refreshFailureException } from '../esi/esi-auth-error';

/** 军团级权限点。officer 为军团管理员，director 为总监（敏感数据/审批）。 */
export type CorpPermission =
  | 'org:view'
  | 'member:view'
  | 'asset:view'
  | 'killmail:view'
  | 'industry:view'
  | 'market:view'
  | 'fleet:view'
  | 'diplomacy:view'
  | 'recruit:view'
  | 'esi:sync'
  | 'member:update'
  | 'finance:approve'
  | 'srp:approve'
  | 'fleet:manage'
  | 'market:manage'
  | 'industry:manage'
  | 'diplomacy:manage'
  | 'recruit:review'
  | 'structure:alert'
  | 'wallet:view'
  | 'tax:view'
  | 'finance:view'
  | 'payout:finalize'
  | 'tax:import'
  | 'notify:config'
  | 'org:update';

const DIRECTOR_PERMISSIONS = new Set<CorpPermission>([
  'wallet:view',
  'tax:view',
  'finance:view',
  'payout:finalize',
  'tax:import',
  'notify:config',
  'org:update',
  'member:update',
]);

export interface AccessActor {
  sub: number;
  role?: string;
  username?: string;
  kind?: string;
}

export interface ActorScope {
  unrestricted: boolean;
  orgIds: number[];
  characterIds: number[];
}

const LEVEL_RANK: Record<CorpGrantLevel, number> = { officer: 1, director: 2 };

/**
 * 军团授权中心：平台角色之外的第二条权限线。
 * - 平台 super_admin/admin（及历史 officer）保持平台级全量，不走 ESI；
 * - 普通用户必须由经过 ESI 验证的 corp_grants 获得军团级 officer/director 权限。
 */
@Injectable()
export class CorpAccessService {
  private readonly logger = new Logger(CorpAccessService.name);

  constructor(
    private readonly esi: EsiService,
    @InjectRepository(CorpGrant) private readonly grants: Repository<CorpGrant>,
    @InjectRepository(CorpGrantAudit) private readonly audits: Repository<CorpGrantAudit>,
    @InjectRepository(EveAccount) private readonly accounts: Repository<EveAccount>,
    @InjectRepository(Membership) private readonly memberships: Repository<Membership>,
    @InjectRepository(Organization) private readonly orgs: Repository<Organization>,
    @InjectRepository(EveAccountToken) private readonly tokens: Repository<EveAccountToken>,
  ) {}

  /** 平台级特权角色：与 ESI 授权无关，保持原有全平台行为 */
  isPlatformPrivileged(role?: string): boolean {
    return ['super_admin', 'admin', 'officer'].includes(role || '');
  }

  private async activeGrants(userId: number): Promise<CorpGrant[]> {
    const rows = await this.grants.find({ where: { userId, status: 'active' } });
    const now = Date.now();
    return rows.filter((g) => !g.expiresAt || new Date(g.expiresAt).getTime() > now);
  }

  /** 已验证且有效的军团授权（供 /auth/me 与前端权限模型使用） */
  async grantsOf(userId: number) {
    const grants = await this.activeGrants(userId);
    const orgs = grants.length ? await this.orgs.find({ where: { id: In(grants.map((g) => g.orgId)) } }) : [];
    const byId = new Map(orgs.map((o) => [o.id, o]));
    return grants.map((g) => ({
      id: g.id,
      orgId: g.orgId,
      orgName: byId.get(g.orgId)?.name || String(g.orgId),
      characterId: g.characterId,
      level: g.level,
      includeAlliance: g.includeAlliance,
      verifiedAt: g.verifiedAt,
      expiresAt: g.expiresAt,
    }));
  }

  /** 用户可见组织集合：自身角色所属组织 + 已验证授权组织（联盟扩展默认关闭） */
  async visibleOrgIds(userId: number): Promise<number[]> {
    const ids = new Set<number>();
    const accounts = await this.accounts.find({
      where: [{ user: { id: userId } }, { platformUser: { id: userId } }],
    });
    for (const acc of accounts) {
      if (acc.corporationId) ids.add(acc.corporationId);
      if (acc.allianceId) ids.add(acc.allianceId);
    }
    const grants = await this.activeGrants(userId);
    for (const grant of grants) {
      ids.add(grant.orgId);
      if (grant.includeAlliance) {
        const org = await this.orgs.findOne({ where: { id: grant.orgId } });
        if (org?.allianceId) {
          ids.add(org.allianceId);
          const children = await this.orgs.find({
            where: { type: OrgType.CORPORATION, allianceId: org.allianceId },
          });
          children.forEach((c) => ids.add(c.id));
        }
      }
    }
    return [...ids];
  }

  /** 统一可见范围：平台特权全量；其他身份按自身角色 + 军团授权收口 */
  async scopeFor(actor: AccessActor): Promise<ActorScope> {
    if (this.isPlatformPrivileged(actor.role)) {
      return { unrestricted: true, orgIds: [], characterIds: [] };
    }
    const orgIds = await this.visibleOrgIds(actor.sub);
    let characterIds: number[] = [];
    const accounts = await this.accounts.find({
      where: [{ user: { id: actor.sub } }, { platformUser: { id: actor.sub } }],
    });
    characterIds = accounts.map((a) => a.characterId);
    if (orgIds.length) {
      const members = await this.memberships.find({ where: { orgId: In(orgIds) } });
      characterIds.push(...members.map((m) => m.characterId));
    }
    return { unrestricted: false, orgIds, characterIds: [...new Set(characterIds)] };
  }

  applyOrgScope<T>(qb: SelectQueryBuilder<T>, scope: ActorScope, alias = 'o'): void {
    if (scope.unrestricted) return;
    qb.andWhere(scope.orgIds.length ? `${alias}.id IN (:...visibleOrgIds)` : '1 = 0', {
      visibleOrgIds: scope.orgIds,
    });
  }

  applyOrgColumnScope<T>(qb: SelectQueryBuilder<T>, scope: ActorScope, column: string): void {
    if (scope.unrestricted) return;
    qb.andWhere(scope.orgIds.length ? `${column} IN (:...visibleOrgIds)` : '1 = 0', {
      visibleOrgIds: scope.orgIds,
    });
  }

  applyCharacterScope<T>(qb: SelectQueryBuilder<T>, scope: ActorScope, column: string): void {
    if (scope.unrestricted) return;
    qb.andWhere(scope.characterIds.length ? `${column} IN (:...visibleCharacterIds)` : '1 = 0', {
      visibleCharacterIds: scope.characterIds,
    });
  }

  /** 检查用户对某组织是否拥有指定权限点 */
  async can(actor: AccessActor, orgId: number, permission: CorpPermission): Promise<boolean> {
    if (this.isPlatformPrivileged(actor.role)) return true;
    let grant: CorpGrant | undefined;
    for (const g of await this.activeGrants(actor.sub)) {
      if (g.orgId === orgId || (g.includeAlliance && await this.isChildOf(g.orgId, orgId))) {
        grant = g;
        break;
      }
    }
    if (!grant) return false;
    const required = DIRECTOR_PERMISSIONS.has(permission) ? 'director' : 'officer';
    return LEVEL_RANK[grant.level] >= LEVEL_RANK[required];
  }

  async assertCan(actor: AccessActor, orgId: number, permission: CorpPermission): Promise<void> {
    if (!(await this.can(actor, orgId, permission))) {
      throw new ForbiddenException(`无权对组织 ${orgId} 执行 ${permission}`);
    }
  }

  private async isChildOf(parentOrgId: number, childOrgId: number): Promise<boolean> {
    const parent = await this.orgs.findOne({ where: { id: parentOrgId } });
    if (!parent?.allianceId) return false;
    const child = await this.orgs.findOne({ where: { id: childOrgId } });
    return child?.type === OrgType.CORPORATION && child.allianceId === parent.allianceId;
  }

  private async ensureFreshToken(account: EveAccount, row?: EveAccountToken | null): Promise<string> {
    const source: EveAccount | EveAccountToken = row || account;
    const expires = source.tokenExpiresAt ? new Date(source.tokenExpiresAt).getTime() : 0;
    if (source.accessToken && expires > Date.now() + 60_000) return source.accessToken;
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
    return source.accessToken;
  }

  private async audit(entry: Partial<CorpGrantAudit>): Promise<void> {
    await this.audits.save(this.audits.create({
      userId: entry.userId || 0,
      orgId: entry.orgId || 0,
      characterId: entry.characterId ?? null,
      action: entry.action || 'deny',
      level: entry.level ?? null,
      success: entry.success ?? false,
      detail: entry.detail ?? null,
    }));
  }

  /** 兼容 /characters/{id}/roles/ 的 roles_at_* 结构与旧数组快照，展开为职位名集合 */
  private characterRoleNames(payload: any): string[] {
    const names = new Set<string>();
    const collect = (value: any): void => {
      if (Array.isArray(value)) {
        value.forEach(collect);
        return;
      }
      if (typeof value === 'string') {
        names.add(value);
        return;
      }
      if (!value || typeof value !== 'object') return;
      for (const key of ['roles', 'roles_at_base', 'roles_at_hq', 'roles_at_other']) {
        if (Array.isArray(value[key])) collect(value[key]);
      }
    };
    collect(payload);
    return [...names];
  }

  /**
   * 校验 ESI 授权并写入/刷新军团授权：
   * 1) token 含军团 scope；2) /roles/ 确认游戏内职位且角色仍属于目标军团；
   * 3) 实测调用军团接口返回 200（避免「拿到 scope 但游戏内无职位」）；
   * 4) Director/CEO 才能升级为 director。
   */
  async verifyAndGrant(
    userId: number,
    account: EveAccount,
    options: { orgId?: number; includeAlliance?: boolean; requestedLevel?: CorpGrantLevel } = {},
  ): Promise<CorpGrant> {
    const orgId = options.orgId || account.corporationId;
    if (!orgId) throw new BadRequestException('无法确定授权对应的军团，请重新绑定角色');
    // 只认独立的 corp token；旧数据无 corp token 时回退到 EveAccount 镜像
    const corpToken = await this.tokens.findOne({
      where: { accountId: account.id, kind: 'corp', status: 'active' },
    });
    const scopeSource = corpToken?.scopes ?? account.scopes;
    if (!this.esi.hasCorpAuth(scopeSource)) {
      await this.audit({ userId, orgId, characterId: account.characterId, action: 'deny', detail: '缺少军团 ESI scope' });
      throw new BadRequestException('未完成军团 ESI 授权，不能授予军团权限');
    }
    try {
      const token = await this.ensureFreshToken(account, corpToken);
      // 公开接口补验「当前仍属于目标军团」；失败时回退到 ESI 授权写入的军团 ID，不新增失败点
      const [characterInfo, corporationInfo, roleInfo] = await Promise.all([
        this.esi.getCharacter(account.characterId).catch(() => null),
        this.esi.getCorporation(orgId).catch(() => null),
        this.esi.getCharacterCorporationRoles(account.characterId, token),
      ]);
      const currentCorpId = characterInfo?.corporation_id ?? account.corporationId;
      if (Number(currentCorpId) !== Number(orgId)) {
        await this.audit({ userId, orgId, characterId: account.characterId, action: 'deny', detail: '角色当前不属于目标军团' });
        throw new BadRequestException('ESI 验证失败：该角色当前不属于目标军团');
      }
      // 实测探测：拿到 scope 但没有军团职位时 ESI 会返回 403，这里直接拒绝
      await this.esi.getCorporationDivisions(orgId, token);
      const roles = this.characterRoleNames(roleInfo);
      const isCeo = Number(corporationInfo?.ceo_id) === Number(account.characterId);
      const verifiedRoles = isCeo ? [...new Set([...roles, 'CEO'])] : roles;
      const hasDirector = verifiedRoles.includes('Director') || verifiedRoles.includes('CEO');
      const level: CorpGrantLevel = options.requestedLevel === 'director'
        ? (hasDirector ? 'director' : (() => { throw new BadRequestException('ESI 验证失败：角色不具备 Director/CEO 职位，不能授予总监权限'); })())
        : (hasDirector ? 'director' : 'officer');
      const ttlHours = Number(process.env.CORP_GRANT_TTL_HOURS || 24);
      const expiresAt = new Date(Date.now() + (Number.isFinite(ttlHours) ? ttlHours : 24) * 3600_000);
      let grant = await this.grants.findOne({ where: { userId, orgId } });
      if (grant) {
        grant = this.grants.merge(grant, {
          characterId: account.characterId,
          level,
          includeAlliance: options.includeAlliance ?? grant.includeAlliance,
          scopesSnapshot: scopeSource,
          verifiedRoles: JSON.stringify(verifiedRoles),
          status: 'active',
          verifiedAt: new Date(),
          expiresAt,
          revokedAt: null,
        });
      } else {
        grant = this.grants.create({
          userId,
          orgId,
          characterId: account.characterId,
          level,
          includeAlliance: options.includeAlliance ?? false,
          scopesSnapshot: scopeSource,
          verifiedRoles: JSON.stringify(verifiedRoles),
          status: 'active',
          verifiedAt: new Date(),
          expiresAt,
        });
      }
      grant = await this.grants.save(grant);
      await this.audit({
        userId, orgId, characterId: account.characterId, action: 'grant', level, success: true,
        detail: `ESI 验证通过；角色=${verifiedRoles.join(',') || '无'}；有效期至 ${expiresAt.toISOString()}`,
      });
      return grant;
    } catch (e: any) {
      // 已在分支内写过审计的错误不要重复记录
      if (e instanceof BadRequestException && e.message?.includes('ESI 验证失败')) throw e;
      await this.audit({
        userId, orgId, characterId: account.characterId, action: 'deny',
        detail: `ESI 验证异常：${e?.message || e}`,
      });
      if (e instanceof BadRequestException) throw e;
      throw new BadRequestException(`ESI 验证失败：${e?.message || '未知错误'}`);
    }
  }

  /** 校验账号归属后触发军团授权验证（供用户主动升级授权使用） */
  async verifyOwnedAccount(
    userId: number,
    accountId: number,
    options: { orgId?: number; includeAlliance?: boolean; requestedLevel?: CorpGrantLevel } = {},
  ): Promise<CorpGrant> {
    const account = await this.accounts.findOne({
      where: { id: accountId },
      relations: ['user', 'platformUser'],
    });
    const ownerId = account?.platformUser?.id
      ?? (account?.user?.kind === 'platform' ? account.user.id : undefined);
    if (!account || (account.user?.id !== userId && ownerId !== userId)) {
      throw new ForbiddenException('账号不存在或无权操作');
    }
    return this.verifyAndGrant(userId, account, options);
  }

  /** 撤销授权（平台角色不能直接撤销，只能撤销军团级 grant） */
  async revoke(userId: number, orgId: number): Promise<void> {
    const grant = await this.grants.findOne({ where: { userId, orgId } });
    if (!grant) return;
    grant.status = 'revoked';
    grant.revokedAt = new Date();
    await this.grants.save(grant);
    await this.audit({ userId, orgId, characterId: grant.characterId, action: 'revoke', level: grant.level, success: true, detail: '手动撤销' });
  }

  /** 定时重验：失败或过期自动降级为普通成员 */
  @Cron(CronExpression.EVERY_6_HOURS)
  async revalidateAll(): Promise<void> {
    const active = await this.grants.find({ where: { status: 'active' } });
    for (const grant of active) {
      try {
        const account = await this.accounts.findOne({
          where: { characterId: grant.characterId },
          relations: ['user', 'platformUser'],
        });
        if (!account) throw new Error('授权角色已解绑');
        await this.verifyAndGrant(grant.userId, account, {
          orgId: grant.orgId,
          includeAlliance: grant.includeAlliance,
          requestedLevel: grant.level,
        });
        await this.audit({
          userId: grant.userId, orgId: grant.orgId, characterId: grant.characterId,
          action: 'revalidate', level: grant.level, success: true, detail: '定时重验通过',
        });
      } catch (e: any) {
        grant.status = 'expired';
        await this.grants.save(grant);
        await this.audit({
          userId: grant.userId, orgId: grant.orgId, characterId: grant.characterId,
          action: 'expire', level: grant.level, success: true,
          detail: `定时重验失败，已降级：${e?.message || e}`,
        });
        this.logger.warn(`军团授权 ${grant.userId}/${grant.orgId} 重验失败：${e?.message || e}`);
      }
    }
  }
}
