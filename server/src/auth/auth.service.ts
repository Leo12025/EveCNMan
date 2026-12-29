import { BadRequestException, Injectable, Logger, UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { InjectRepository } from '@nestjs/typeorm';
import { In, Repository } from 'typeorm';
import { User } from '../common/entities/user.entity';
import { EveAccount } from '../common/entities/eve-account.entity';
import { EveAccountToken, type EveTokenKind } from '../common/entities/eve-account-token.entity';
import { EsiService, type TokenPair, type VerifyInfo, type AuthScope } from '../esi/esi.service';
import { EsiSyncService } from '../esi/esi.sync.service';
import { CorpAccessService } from '../access/corp-access.service';
import { hashPassword, verifyPassword } from './password.util';
import { isCorruptedUsername, isReservedUsername, normalizeUsername, platformUsernameForCharacter, roleForSession } from './account.util';
import { randomBytes } from 'crypto';

/** 授权模板对应的 token 写入目标：全量会同时写 corp 与 personal */
export type EveTokenWriteMode = 'personal' | 'corp' | 'both';

@Injectable()
export class AuthService {
  private readonly logger = new Logger(AuthService.name);
  /** SSO state 短时存储：10 分钟有效，进程重启即失效；同时记录本次授权归属的 token 类型 */
  private readonly ssoStates = new Map<string, {
    exp: number;
    kind: EveTokenKind;
    mode: EveTokenWriteMode;
    scopes: string[];
    /** 已登录用户发起的重新授权：回调应绑定回该平台身份，不签发新的 SSO 会话 */
    actorUserId?: number;
  }>();
  constructor(
    private readonly esi: EsiService,
    private readonly jwt: JwtService,
    @InjectRepository(User) private readonly users: Repository<User>,
    @InjectRepository(EveAccount) private readonly accounts: Repository<EveAccount>,
    @InjectRepository(EveAccountToken) private readonly tokens: Repository<EveAccountToken>,
    private readonly sync: EsiSyncService,
    private readonly access: CorpAccessService,
  ) {}

  get clientId(): string {
    return this.esi.clientId;
  }

  get allowMock(): boolean {
    if (process.env.NODE_ENV === 'production') return false;
    return process.env.ALLOW_MOCK_LOGIN !== 'false';
  }

  get scopes(): string[] {
    return this.esi.scopes;
  }

  /** 个人授权 scope（登录/绑定默认） */
  get personalScopes(): string[] {
    return this.esi.personalScopes;
  }

  /** 军团授权 scope（军团管理额外授权） */
  get corpScopes(): string[] {
    return this.esi.corpScopes;
  }

  get ssoConfigured(): boolean {
    return this.esi.enabled;
  }

  /** 是否使用内置的官方 ESI 网页自带 client_id（网易未开放申请渠道，第三方工具均复用） */
  get defaultClient(): boolean {
    return !process.env.EVE_SSO_CLIENT_ID;
  }

  /** 未显式指定模板时，按 scope 推断写入目标（兼容旧调用） */
  private resolveWriteMode(kind: AuthScope = 'personal', scopes?: string[]): EveTokenWriteMode {
    if (!scopes?.length) return kind === 'corp' ? 'corp' : 'personal';
    const corpIds = new Set(this.esi.scopeCatalog().corpScopes);
    return scopes.some((s) => corpIds.has(s)) ? 'both' : 'personal';
  }

  /** 生成带一次性 state 的 SSO 授权地址（state 中绑定模板指定的 token 写入目标） */
  async buildAuthorizeUrl(
    kind: AuthScope = 'personal',
    scopes?: string[],
    mode?: EveTokenWriteMode,
    actorUserId?: number,
  ) {
    const state = randomBytes(16).toString('hex');
    const now = Date.now();
    for (const [key, meta] of this.ssoStates) if (meta.exp < now) this.ssoStates.delete(key);
    const writeMode = mode || this.resolveWriteMode(kind, scopes);
    const tokenKind: EveTokenKind = writeMode === 'personal' ? 'personal' : 'corp';
    this.ssoStates.set(state, {
      exp: now + 10 * 60_000,
      kind: tokenKind,
      mode: writeMode,
      scopes: scopes || [],
      actorUserId,
    });
    const url = scopes?.length
      ? await this.esi.buildAuthorizeUrlWithScopes(state, scopes)
      : await this.esi.buildAuthorizeUrl(state, kind);
    return { url, state, kind: tokenKind, mode: writeMode };
  }

  /** 校验 SSO 回调 state，防止登录 CSRF；返回该 state 对应的 token 写入目标 */
  verifySsoState(state?: string): {
    kind: EveTokenKind;
    mode: EveTokenWriteMode;
    scopes: string[];
    actorUserId?: number;
  } {
    if (!state) throw new BadRequestException('授权回调缺少 state，请重新打开授权页面');
    const meta = this.ssoStates.get(state);
    if (!meta || meta.exp < Date.now()) throw new BadRequestException('授权 state 已失效，请重新打开授权页面');
    return { kind: meta.kind, mode: meta.mode, scopes: meta.scopes, actorUserId: meta.actorUserId };
  }

  /** scope 注册表 / 模板 / 分类（前端权限勾选界面） */
  scopeCatalog() {
    return this.esi.scopeCatalog();
  }

  /** 用授权码换取 token */
  exchangeCode(code: string) {
    return this.esi.exchangeCode(code);
  }

  /** 校验 access token 获取角色信息 */
  verifyCharacter(accessToken: string): Promise<VerifyInfo> {
    return this.esi.verify(accessToken);
  }

  /** 拉取角色头像：国服角色 ID 在世服不存在，官方 image server 仅返回默认占位图，
   *  且网易官方 images.evepc.163.com 域名已失效，只能走第三方国服图床 ceve-market.org。 */
  async fetchAvatar(characterId: number): Promise<string> {
    return `https://images.ceve-market.org/characters/${characterId}/portrait?size=128`;
  }

  /** 解析 oauth2-redirect 回调 URL 中的 code，并校验 state；同时取回授权归属的 token 类型 */
  async extractCodeFromUrl(rawUrl: string): Promise<{
    code: string;
    kind: EveTokenKind;
    mode: EveTokenWriteMode;
    scopes: string[];
    actorUserId?: number;
  }> {
    let u: URL;
    try {
      u = new URL(rawUrl.trim());
    } catch {
      throw new BadRequestException('请粘贴完整的授权回调 URL');
    }
    const code = u.searchParams.get('code');
    if (!code) throw new BadRequestException('未能在地址中找到 code 参数，请确认粘贴的是授权完成后浏览器地址栏的完整 URL');
    const { kind, mode, scopes, actorUserId } = this.verifySsoState(u.searchParams.get('state') || undefined);
    return { code, kind, mode, scopes, actorUserId };
  }

  /** scope 字段兼容空格/逗号分隔及数组，避免 SSO 返回格式差异导致漏写 token */
  private normalizeScopes(scopes: string | string[] | null | undefined): string[] {
    const parts = Array.isArray(scopes)
      ? scopes.flatMap((s) => String(s || '').split(/[\s,]+/))
      : String(scopes || '').split(/[\s,]+/);
    return [...new Set(parts.map((s) => s.trim()).filter(Boolean))];
  }

  /**
   * 某身份主体的「名下 EVE 账号集合」：
   * - 平台账号：名下聚合(platformUser=自己) + 旧数据直接归属(user=自己且自己是平台)的账号并集；
   * - EVE 角色身份：自己身份的账号(user=自己)。
   * 两种身份都取并集即可天然满足「平台账号=旗下角色权限并集 / 角色=自身权限」。
   */
  private async scopeAccounts(userId: number): Promise<EveAccount[]> {
    return this.accounts.find({
      where: [{ user: { id: userId } }, { platformUser: { id: userId } }],
      relations: ['platformUser'],
      order: { id: 'ASC' },
    });
  }

  /** SSO 验密关联：校验用户名密码并确认是启用的平台账号 */
  private async findPlatformForCredentials(username: string, password: string): Promise<User> {
    const user = await this.users
      .createQueryBuilder('u')
      .addSelect('u.passwordHash')
      .where('u.username = :username', { username: normalizeUsername(username) })
      .getOne();
    if (!user || user.kind !== 'platform' || !verifyPassword(password || '', user.passwordHash)) {
      throw new UnauthorizedException('平台账号或密码错误');
    }
    if (!user.isActive) throw new UnauthorizedException('账号已停用，请联系管理员');
    return user;
  }

  /** 把 EveAccount 序列化为前端视图（含 personal/corp 独立 token 状态） */
  private toAccountView(a: EveAccount, tokenRows: EveAccountToken[] = []) {
    const now = Date.now();
    const fallback = tokenRows.length ? null : this.esi.classifyScopes(a.scopes);
    const view = (kind: EveTokenKind) => {
      const row = tokenRows.find((t) => t.kind === kind && t.status === 'active');
      if (!row && fallback) {
        return {
          authorized: fallback[kind],
          scopes: a.scopes || '',
          expiresAt: a.tokenExpiresAt ?? null,
          expired: !a.tokenExpiresAt || a.tokenExpiresAt.getTime() < now,
        };
      }
      const expiresAt = row?.tokenExpiresAt ?? null;
      return {
        authorized: Boolean(row),
        scopes: row?.scopes || '',
        expiresAt,
        expired: Boolean(row && (!expiresAt || new Date(expiresAt).getTime() < now)),
      };
    };
    return {
      id: a.id,
      characterId: a.characterId,
      characterName: a.characterName,
      corporationId: a.corporationId,
      corporationName: a.corporationName,
      allianceId: a.allianceId,
      allianceName: a.allianceName,
      avatarUrl: a.avatarUrl,
      scopes: a.scopes || '',
      isMain: a.isMain,
      auth: fallback || { personal: view('personal').authorized, corp: view('corp').authorized },
      tokens: { personal: view('personal'), corp: view('corp') },
      tokenExpired: !a.tokenExpiresAt || a.tokenExpiresAt.getTime() < now,
      lastSyncedAt: a.lastSyncedAt,
      createdAt: a.createdAt,
      /** 是否归属某个平台账号（已被聚合并可切换到平台角色） */
      platformBound: !!a.platformUser,
      platformUsername: a.platformUser?.username ?? null,
    };
  }

  /** 确保某角色的独立身份用户存在（username = eve:<角色ID>，kind=eve） */
  private async ensureIdentityUser(characterId: number): Promise<User> {
    let identity = await this.users.findOne({ where: { username: `eve:${characterId}` } });
    if (!identity) {
      identity = await this.users.save(this.users.create({ username: `eve:${characterId}`, kind: 'eve', role: 'member' }));
    }
    return identity;
  }

  /** 写入一条指定类型的 token 记录 */
  private async upsertToken(account: EveAccount, tokens: TokenPair, kind: EveTokenKind): Promise<void> {
    const data = {
      scopes: tokens.scopes || null,
      accessToken: tokens.accessToken,
      refreshToken: tokens.refreshToken,
      tokenExpiresAt: new Date(Date.now() + tokens.expiresIn * 1000),
      status: 'active' as const,
    };
    let row = await this.tokens.findOne({ where: { accountId: account.id, kind } });
    row = row
      ? this.tokens.merge(row, data)
      : this.tokens.create({ accountId: account.id, kind, ...data });
    await this.tokens.save(row);
  }

  /**
   * 按模板指定的目标写入：personal 只写个人，corp 只写军团，both 同时写两条。
   * 以发起授权时保存的 scopes 为准：全量模板即使 SSO 返回的 scope 字段格式不同，也必须写入个人 token。
   */
  private async writeTokensByMode(
    account: EveAccount,
    tokens: TokenPair,
    mode: EveTokenWriteMode,
    requestedScopes: string[] = [],
  ): Promise<void> {
    const requested = this.normalizeScopes(requestedScopes);
    const granted = this.normalizeScopes(tokens.scopes);
    const effective = requested.length ? requested : granted;
    const scopedTokens: TokenPair = { ...tokens, scopes: effective.join(' ') };

    if (mode === 'personal') {
      await this.upsertToken(account, scopedTokens, 'personal');
      return;
    }
    await this.upsertToken(account, scopedTokens, 'corp');
    if (mode === 'both') {
      const personalSet = new Set(this.esi.scopeCatalog().personalScopes);
      const personalScopes = effective.filter((s) => personalSet.has(s));
      await this.upsertToken(account, { ...tokens, scopes: personalScopes.join(' ') }, 'personal');
    }
  }

  /**
   * EveAccount 旧字段保留为兼容镜像：scopes 取各类 token 并集，
   * 访问 token 优先选未过期的 corp token，保证现有 ESI 同步逻辑不受影响。
   */
  private async mirrorTokens(account: EveAccount): Promise<EveAccount> {
    const rows = await this.tokens.find({ where: { accountId: account.id } });
    const scopes = new Set<string>();
    for (const row of rows) {
      if (row.status !== 'active') continue;
      for (const s of (row.scopes || '').split(/\s+/).filter(Boolean)) scopes.add(s);
    }
    const now = Date.now();
    const valid = rows
      .filter((r) => r.status === 'active' && r.accessToken)
      .sort((a, b) => {
        const av = a.tokenExpiresAt ? new Date(a.tokenExpiresAt).getTime() : 0;
        const bv = b.tokenExpiresAt ? new Date(b.tokenExpiresAt).getTime() : 0;
        const aok = av > now ? 1 : 0;
        const bok = bv > now ? 1 : 0;
        if (aok !== bok) return bok - aok;
        if (a.kind !== b.kind) return a.kind === 'corp' ? -1 : 1;
        return bv - av;
      });
    const preferred = valid[0];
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

  /** 角色授权资料与 token 写入/合并（不改变 user / platformUser 归属） */
  private async fillAccountTokens(
    account: EveAccount,
    verify: VerifyInfo,
    tokens: TokenPair,
    mode: EveTokenWriteMode,
    requestedScopes: string[] = [],
  ): Promise<EveAccount> {
    const updated = await this.accounts.save(
      this.accounts.merge(account, {
        characterName: verify.CharacterName,
        corporationId: verify.CorporationID ?? null,
        corporationName: verify.CorporationName ?? null,
        allianceId: verify.AllianceID ?? null,
        allianceName: verify.AllianceName ?? null,
        avatarUrl: await this.fetchAvatar(verify.CharacterID),
        lastSyncedAt: null,
      }),
    );
    await this.writeTokensByMode(updated, tokens, mode, requestedScopes);
    return this.mirrorTokens(updated);
  }

  /** 新建角色的账号（user 恒为独立身份，platformUser 为其归属的平台账号，可为 null） */
  private async createAccount(
    verify: VerifyInfo,
    tokens: TokenPair,
    user: User,
    platformUser: User | null,
    mode: EveTokenWriteMode,
    requestedScopes: string[] = [],
  ): Promise<EveAccount> {
    const account = await this.accounts.save(
      this.accounts.create({
        user,
        platformUser,
        characterId: verify.CharacterID,
        characterName: verify.CharacterName,
        corporationId: verify.CorporationID ?? null,
        corporationName: verify.CorporationName ?? null,
        allianceId: verify.AllianceID ?? null,
        allianceName: verify.AllianceName ?? null,
        avatarUrl: await this.fetchAvatar(verify.CharacterID),
        lastSyncedAt: null,
        isMain: !platformUser,
      }),
    );
    await this.writeTokensByMode(account, tokens, mode, requestedScopes);
    return this.mirrorTokens(account);
  }

  /** 登录/绑定成功后自动带出角色所属军团/联盟组织（异步，不影响响应） */
  private fireEnsureAccountOrgs(account: EveAccount, userIds: number[] = []) {
    this.sync
      .ensureAccountOrgs(account)
      .then((r) => {
        if (r.created) this.logger.log(`角色 ${account.characterName} 自动创建 ${r.created} 个组织（军团/联盟）`);
      })
      .catch((e) => this.logger.warn(`角色 ${account.characterName} 自动带出军团失败: ${e?.message}`));
    if (this.esi.hasCorpAuth(account.scopes) && account.corporationId) {
      for (const uid of new Set(userIds)) {
        void this.verifyCorpGrantsQuietly(uid, account);
      }
    }
  }

  /** ESI 军团授权验证失败不应阻断登录，但必须留痕 */
  private async verifyCorpGrantsQuietly(userId: number, account: EveAccount): Promise<void> {
    try {
      const grant = await this.access.verifyAndGrant(userId, account, { orgId: account.corporationId ?? undefined });
      this.logger.log(`用户 ${userId} 军团 ${grant.orgId} 授权验证通过（${grant.level}）`);
    } catch (e: any) {
      this.logger.warn(`用户 ${userId} 军团授权验证失败：${e?.message || e}`);
    }
  }

  /**
   * EVE SSO 授权核心：平台账号是唯一登录主体。
   * - 角色已绑定平台账号：直接签发该平台账号 token；
   * - 提供平台账号密码：把角色关联到该账号后签发其 token；
   * - 均未命中：自动创建 eve_<角色ID> 平台账号并绑定。
   * eve:<角色ID> 身份仍保留为 eve_accounts.user 的内部身份，不再用于登录。
   */
  async loginWithCharacter(
    verify: VerifyInfo,
    tokens: TokenPair,
    credentials?: { username: string; password: string },
    mode: EveTokenWriteMode = 'personal',
    requestedScopes: string[] = [],
  ) {
    let account = await this.accounts.findOne({
      where: { characterId: verify.CharacterID },
      relations: ['user', 'platformUser'],
    });

    let platformOwner = account?.platformUser ?? null;
    let identity: User | null = null;

    if (account?.user && account.user.kind !== 'platform') {
      identity = account.user;
    } else if (account?.user?.kind === 'platform') {
      // 旧数据兼容：角色直接挂在平台账号下，平台归属改记 platformUser
      platformOwner = account.user;
    }
    if (!identity) identity = await this.ensureIdentityUser(verify.CharacterID);

    if (credentials?.username && credentials?.password) {
      const claimed = await this.findPlatformForCredentials(credentials.username, credentials.password);
      if (platformOwner && platformOwner.id !== claimed.id) {
        throw new BadRequestException(`角色「${verify.CharacterName}」已绑定到其他平台账号，请先解绑后再关联`);
      }
      platformOwner = claimed;
    }

    if (!platformOwner) {
      const generated = platformUsernameForCharacter(verify.CharacterID);
      let candidate = await this.users.findOne({ where: { username: generated } });
      if (candidate && candidate.kind !== 'platform') candidate = null;
      if (!candidate) {
        candidate = await this.users.save(
          this.users.create({ username: generated, kind: 'platform', role: 'member', isActive: true }),
        );
      }
      platformOwner = candidate;
    }
    if (platformOwner.kind !== 'platform') throw new BadRequestException('角色归属账号异常');
    if (!platformOwner.isActive) throw new UnauthorizedException('平台账号已停用，请联系管理员');

    if (account) {
      account = await this.fillAccountTokens(account, verify, tokens, mode, requestedScopes);
      if (account.user?.id !== identity.id || account.platformUser?.id !== platformOwner.id) {
        account = await this.accounts.save(this.accounts.merge(account, { user: identity, platformUser: platformOwner }));
      }
    } else {
      account = await this.createAccount(verify, tokens, identity, platformOwner, mode, requestedScopes);
    }

    this.fireEnsureAccountOrgs(account, [identity.id, platformOwner.id]);
    // 未提供平台密码时只签角色身份会话；验密通过才签平台账号会话
    return this.sign(credentials ? platformOwner : identity);
  }

  /**
   * 绑定 / 重新授权角色（当前登录用户视角）：
   * - 重新授权：操作的角色本就在自己名下（自己的身份 或 名下聚合），只刷新 token/scope，归属不变；
   * - 新绑定 / 纳入名下：仅平台账号可以把角色纳入名下（聚合并集）；EVE 角色身份只能管理自身角色。
   */
  /** 解析账号归属：owner=平台归属账号（null 表示未被平台聚合），identity=角色独立身份 */
  private async parseAccountOwnership(
    account: EveAccount,
  ): Promise<{ owner: User | null; identity: User | null }> {
    if (!account.user) return { owner: null, identity: null };
    if (account.user.kind === 'platform') {
      // 旧数据：角色账号直接挂在平台账号下（该平台即其归属，角色身份待归位）
      return { owner: account.platformUser ?? account.user, identity: null };
    }
    return { owner: account.platformUser ?? null, identity: account.user };
  }

  async bindCharacterToUser(userId: number, rawUrl: string) {
    if (!this.esi.enabled) throw new BadRequestException('未配置 EVE_SSO_CLIENT_ID，无法绑定角色');
    const { code, mode, scopes, actorUserId } = await this.extractCodeFromUrl(rawUrl);
    if (actorUserId && actorUserId !== userId) {
      throw new BadRequestException('该授权链接属于其他登录用户，请用原账号提交');
    }
    const tokens = await this.esi.exchangeCode(code);
    const verify = await this.esi.verify(tokens.accessToken);
    return this.bindVerifiedCharacter(userId, verify, tokens, mode, scopes);
  }

  /**
   * 用已兑换的 token 完成「当前登录用户视角」绑定/重新授权。
   * 直接 SSO 回调复用本方法，避免重复兑换一次性 code，也不会签发新的 SSO 身份会话。
   */
  async bindVerifiedCharacter(
    userId: number,
    verify: VerifyInfo,
    tokens: TokenPair,
    mode: EveTokenWriteMode,
    requestedScopes: string[] = [],
  ) {
    const actor = await this.users.findOne({ where: { id: userId } });
    if (!actor) throw new UnauthorizedException('用户不存在');

    let account = await this.accounts.findOne({
      where: { characterId: verify.CharacterID },
      relations: ['user', 'platformUser'],
    });

    if (account) {
      const { owner, identity } = await this.parseAccountOwnership(account);
      const isMyIdentity = identity?.id === actor.id;
      const boundToMe = owner?.id === actor.id;

      if (isMyIdentity || boundToMe) {
        // 重新授权 / 升级 scope（个人→军团）：更新 token，归属不变
        account = await this.fillAccountTokens(account, verify, tokens, mode, requestedScopes);
        if (account.user?.kind === 'platform') {
          // 旧模型直接归属的角色账号：归位独立身份，平台归属记回 platformUser
          const roleIdentity = await this.ensureIdentityUser(verify.CharacterID);
          account = await this.accounts.save(
            this.accounts.merge(account, { user: roleIdentity, platformUser: actor }),
          );
        }
      } else if (owner) {
        throw new BadRequestException(`角色「${verify.CharacterName}」已绑定到其他平台账号，请先由对应账号解绑`);
      } else if (actor.kind === 'platform') {
        // 平台账号把已存在的独立角色纳入名下（聚合并集）
        account = await this.fillAccountTokens(account, verify, tokens, mode, requestedScopes);
        account = await this.accounts.save(this.accounts.merge(account, { platformUser: actor }));
      } else {
        throw new BadRequestException('当前为 EVE 角色身份，只能管理自身角色；如需把多个角色聚合到一个账号，请使用平台账号登录');
      }
    } else {
      if (actor.kind !== 'platform') {
        throw new BadRequestException('当前为 EVE 角色身份，只能管理自身角色；如需把多个角色聚合到一个账号，请使用平台账号登录');
      }
      const identity = await this.ensureIdentityUser(verify.CharacterID);
      account = await this.createAccount(verify, tokens, identity, actor, mode, requestedScopes);
    }

    this.fireEnsureAccountOrgs(account, [actor.id]);
    return this.me(userId);
  }

  /**
   * 未登录 EVE 角色授权登录（ESI）：粘贴回调 URL 完成登录。
   * 可选 username/password 用于把角色关联到已有平台账号；不提供则自动建 eve_<角色ID> 账号。
   */
  async ssoLogin(
    rawUrl: string,
    credentials?: { username?: string; password?: string },
  ): Promise<{ token: string; user: any }> {
    if (!this.esi.enabled) throw new BadRequestException('未配置 EVE_SSO_CLIENT_ID，无法使用 EVE 角色授权登录');
    if (Boolean(credentials?.username) !== Boolean(credentials?.password)) {
      throw new BadRequestException('关联已有平台账号需同时提供用户名和密码');
    }
    const { code, mode, scopes, actorUserId } = await this.extractCodeFromUrl(rawUrl);
    if (actorUserId) {
      throw new BadRequestException('该授权用于已登录用户重新授权，请返回设置页完成');
    }
    const tokens = await this.esi.exchangeCode(code);
    const verify = await this.esi.verify(tokens.accessToken);
    const token = await this.loginWithCharacter(
      verify,
      tokens,
      credentials?.username && credentials?.password
        ? { username: credentials.username, password: credentials.password }
        : undefined,
      mode,
      scopes,
    );
    const payload = this.jwt.decode(token) as { sub: number };
    return { token, user: await this.me(payload.sub) };
  }

  /** 校验账号归属：账号是自己身份 或 是自己名下聚合的角色 */
  private canOperateAccount(account: EveAccount, userId: number): boolean {
    return account.user?.id === userId || account.platformUser?.id === userId;
  }

  /** 解绑角色 */
  async unbindAccount(userId: number, accountId: number) {
    const account = await this.accounts.findOne({ where: { id: accountId }, relations: ['user', 'platformUser'] });
    if (!account || !this.canOperateAccount(account, userId)) {
      throw new BadRequestException('账号不存在或无权操作');
    }
    if (account.user?.id !== userId && account.platformUser?.id === userId) {
      // 平台账号解绑：仅摘除名下聚合，保留该角色的独立身份与 token
      account.platformUser = null;
      await this.accounts.save(account);
    } else {
      // 角色自身的会话删除该角色（含 token）
      await this.accounts.delete(account.id);
    }
    return { ok: true };
  }

  private async refreshTokenRow(row: EveAccountToken): Promise<void> {
    if (!row.refreshToken) throw new BadRequestException('该角色缺少长期授权（refresh_token），无法续期短期 access_token，请在「系统设置 → 绑定与授权」重新完成 ESI 授权');
    const refreshed = await this.esi.refreshAccessToken(row.refreshToken);
    row.accessToken = refreshed.accessToken;
    if (refreshed.refreshToken) row.refreshToken = refreshed.refreshToken;
    row.tokenExpiresAt = new Date(Date.now() + refreshed.expiresIn * 1000);
    if (refreshed.scopes) row.scopes = refreshed.scopes;
    row.status = 'active';
    await this.tokens.save(row);
  }

  /** 手动刷新某角色的 token：可指定 personal/corp，未指定时刷新全部 */
  async refreshAccountTokenById(userId: number, accountId: number, kind?: EveTokenKind) {
    const account = await this.accounts.findOne({ where: { id: accountId }, relations: ['user', 'platformUser'] });
    if (!account || !this.canOperateAccount(account, userId)) throw new BadRequestException('账号不存在或无权操作');
    const rows = await this.tokens.find({ where: { accountId } });
    if (!rows.length) {
      // 旧数据兼容：尚无独立 token 记录时沿用 EveAccount 镜像
      if (!account.refreshToken) throw new BadRequestException('该角色缺少长期授权（refresh_token），无法续期短期 access_token，请在「系统设置 → 绑定与授权」重新完成 ESI 授权');
      const refreshed = await this.esi.refreshAccessToken(account.refreshToken);
      account.accessToken = refreshed.accessToken;
      if (refreshed.refreshToken) account.refreshToken = refreshed.refreshToken;
      account.tokenExpiresAt = new Date(Date.now() + refreshed.expiresIn * 1000);
      if (refreshed.scopes) account.scopes = refreshed.scopes;
      await this.accounts.save(account);
      return { ok: true, expiresAt: account.tokenExpiresAt };
    }
    const targets = kind ? rows.filter((r) => r.kind === kind) : rows;
    if (!targets.length) throw new BadRequestException(`该角色未持有 ${kind} 授权`);
    for (const row of targets) await this.refreshTokenRow(row);
    const mirrored = await this.mirrorTokens(account);
    return { ok: true, expiresAt: mirrored.tokenExpiresAt };
  }

  /** 当前用户角色列表（含 personal/corp 双 token 状态）：平台账号为名下聚合角色的并集 */
  async accountsOf(userId: number) {
    const accounts = await this.scopeAccounts(userId);
    if (!accounts.length) return [];
    const tokens = await this.tokens.find({ where: { accountId: In(accounts.map((a) => a.id)) } });
    return accounts.map((a) => this.toAccountView(
      a,
      tokens.filter((t) => t.accountId === a.id),
    ));
  }

  /** 当前身份可见的 EVE 角色 ID：平台账号=名下角色并集，EVE 角色身份=自身 */
  async visibleCharacterIds(userId: number): Promise<number[]> {
    const accounts = await this.scopeAccounts(userId);
    return accounts.map((a) => a.characterId);
  }

  /** 公开注册平台账号：默认 member，保留前缀不可占用 */
  async register(username: string, password: string): Promise<{ token: string; user: any }> {
    const name = normalizeUsername(username);
    if (name.length < 3 || name.length > 64) throw new BadRequestException('用户名长度需为 3-64 个字符');
    if (isCorruptedUsername(name)) throw new BadRequestException('用户名包含无效字符或编码错误，请重新输入');
    if (isReservedUsername(name)) throw new BadRequestException('用户名前缀 eve: / eve_ 为系统保留');
    if (String(password || '').length < 8) throw new BadRequestException('密码至少 8 位');
    if (await this.users.findOne({ where: { username: name } })) {
      throw new BadRequestException(`用户名「${name}」已存在`);
    }
    const user = await this.users.save(
      this.users.create({ username: name, kind: 'platform', role: 'member', passwordHash: hashPassword(password) }),
    );
    const token = this.sign(user);
    return { token, user: await this.me(user.id) };
  }

  /** 自助设置/修改密码：平台账号直接改；EVE 角色身份会话改其归属平台账号 */
  async setPassword(userId: number, currentPassword: string | undefined, newPassword: string) {
    if (String(newPassword || '').length < 8) throw new BadRequestException('新密码至少 8 位');
    const sessionUser = await this.users.findOne({ where: { id: userId } });
    if (!sessionUser) throw new UnauthorizedException('用户不存在');

    let targetId = userId;
    if (sessionUser.kind === 'eve') {
      const account = await this.accounts.findOne({
        where: { user: { id: userId } },
        relations: ['platformUser'],
      });
      if (!account?.platformUser || account.platformUser.kind !== 'platform') {
        throw new BadRequestException('当前角色未绑定平台账号，无法设置平台密码');
      }
      targetId = account.platformUser.id;
    } else if (sessionUser.kind !== 'platform') {
      throw new BadRequestException('当前身份无法设置密码');
    }

    const target = await this.users
      .createQueryBuilder('u')
      .addSelect('u.passwordHash')
      .where('u.id = :id', { id: targetId })
      .getOne();
    if (!target) throw new BadRequestException('平台账号不存在');
    if (target.passwordHash && !verifyPassword(currentPassword || '', target.passwordHash)) {
      throw new UnauthorizedException('当前密码错误');
    }
    target.passwordHash = hashPassword(newPassword);
    await this.users.save(target);
    return { ok: true, platformUsername: target.username };
  }

  /** 平台账号登录（用户名 + 密码） */
  async loginWithPassword(username: string, password: string): Promise<{ token: string; user: any }> {
    const name = (username || '').trim();
    if (!name || !password) throw new BadRequestException('请输入用户名与密码');
    const user = await this.users
      .createQueryBuilder('u')
      .addSelect('u.passwordHash')
      .where('u.username = :username', { username: name })
      .getOne();
    if (!user || !verifyPassword(password, user.passwordHash)) {
      throw new UnauthorizedException('用户名或密码错误');
    }
    if (!user.isActive) throw new UnauthorizedException('账号已停用，请联系管理员');
    const token = this.sign(user);
    return { token, user: await this.me(user.id) };
  }

  /**
   * EVE 角色身份切换到其归属的平台账号（需验证平台账号密码）。
   * 适用场景：EVE 角色授权（ESI）登录后仅拥有自身权限（role=member）；若该角色已绑定到某平台账号，
   * 角色持有者可在身份更新/授权后，通过验证平台账号密码「切换」到平台账号会话，获得平台权限
   * （名下所有聚合角色的并集）。当前若已是平台账号则无需切换。
   */
  async switchToPlatform(userId: number, username: string, password: string): Promise<{ token: string; user: any; created: boolean }> {
    const identity = await this.users.findOne({ where: { id: userId } });
    if (!identity) throw new UnauthorizedException('用户不存在');
    if (identity.kind === 'platform') {
      throw new BadRequestException('当前已是平台账号，无需切换');
    }

    const name = normalizeUsername(username);
    if (name.length < 3 || name.length > 64) throw new BadRequestException('用户名长度需为 3-64 个字符');
    if (isCorruptedUsername(name)) throw new BadRequestException('用户名包含无效字符或编码错误，请重新输入');
    if (isReservedUsername(name)) throw new BadRequestException('用户名前缀 eve: / eve_ 为系统保留');
    if (String(password || '').length < 8) throw new BadRequestException('密码至少 8 位');

    // 找到该 EVE 角色身份对应的账号（user=角色独立身份）
    const account = await this.accounts.findOne({
      where: { user: { id: userId } },
      relations: ['user', 'platformUser'],
    });
    if (!account) throw new BadRequestException('当前角色身份无对应账号，请重新授权绑定');

    // 用户名存在 → 视为登录（校验密码）；不存在 → 注册新平台账号
    const existing = await this.users.findOne({ where: { username: name } });
    let platform: User;
    let created = false;
    if (existing) {
      platform = await this.findPlatformForCredentials(name, password);
    } else {
      platform = await this.users.save(
        this.users.create({ username: name, kind: 'platform', role: 'member', passwordHash: hashPassword(password) }),
      );
      created = true;
    }

    // 若角色已归属其他平台账号，拒绝（避免静默改归属）；自动生成的 eve_ 空密码账号允许被覆盖
    if (account.platformUser && account.platformUser.id !== platform.id) {
      const bound = await this.users
        .createQueryBuilder('u')
        .addSelect('u.passwordHash')
        .where('u.id = :id', { id: account.platformUser.id })
        .getOne();
      if (bound?.passwordHash) {
        throw new BadRequestException(
          `角色「${account.characterName}」已绑定到平台账号「${account.platformUser.username}」，请先解绑后再升级`,
        );
      }
    }

    if (account.platformUser?.id !== platform.id) {
      account.platformUser = platform;
      await this.accounts.save(account);
    }

    const token = this.sign(platform);
    return { token, user: await this.me(platform.id), created };
  }

  /** 演示登录（未配置 SSO 时用于本地体验）；演示账号为平台账号，可聚合多个角色 */
  async mockLogin(username: string): Promise<{ token: string; user: any }> {
    if (!this.allowMock) throw new BadRequestException('演示登录已关闭');
    // 演示账号永远只是普通成员，禁止通过用户名（admin/管理员）提权
    const requested = String(username || '').trim().slice(0, 64);
    const name = !requested || isCorruptedUsername(requested) ? '演示管理员' : requested;
    let user = await this.users.findOne({ where: { username: name } });
    if (!user) {
      user = await this.users.save(
        this.users.create({
          username: name,
          kind: 'platform',
          role: 'member',
        }),
      );
    } else if (user.kind !== 'platform' && !user.username.startsWith('eve:')) {
      // 旧演示账号补标为平台账号（非 EVE 角色身份）
      user.kind = 'platform';
      user = await this.users.save(user);
    }
    const token = this.sign(user);
    return { token, user: await this.me(user.id) };
  }

  sign(user: User): string {
    return this.jwt.sign({
      sub: user.id,
      username: user.username,
      role: roleForSession(user.kind, user.role),
      kind: user.kind,
    });
  }

  /** 当前用户信息：平台账号返回名下聚合角色并集，EVE 角色身份返回自身角色 */
  async me(userId: number) {
    const user = await this.users.findOne({ where: { id: userId } });
    if (!user) throw new UnauthorizedException('用户不存在');
    const accounts = await this.scopeAccounts(userId);
    const tokenRows = accounts.length
      ? await this.tokens.find({ where: { accountId: In(accounts.map((a) => a.id)) } })
      : [];
    return {
      ...user,
      eveAccounts: accounts.map((a) => this.toAccountView(a, tokenRows.filter((t) => t.accountId === a.id))),
      corpGrants: await this.access.grantsOf(userId),
    };
  }
}
