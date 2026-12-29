import { BadRequestException, Injectable, Logger, ServiceUnavailableException } from '@nestjs/common';
import axios, { AxiosInstance } from 'axios';
import {
  SCOPE_REGISTRY,
  SCOPE_TEMPLATES,
  SCOPE_CATEGORY_LABELS,
  validateScopes,
  PERSONAL_SCOPES as REGISTRY_PERSONAL_SCOPES,
  CORP_SCOPES as REGISTRY_CORP_SCOPES,
} from './scope-registry';
import { invalidGrantException } from './esi-auth-error';
export { PERSONAL_SCOPES, CORP_SCOPES } from './scope-registry';

export interface TokenPair {
  accessToken: string;
  refreshToken: string;
  expiresIn: number; // 秒
  scopes: string;
}

export interface VerifyInfo {
  CharacterID: number;
  CharacterName: string;
  CorporationID: number;
  CorporationName: string;
  AllianceID?: number;
  AllianceName?: string;
  Scopes?: string;
}

/** 授权类型：personal=个人授权（登录/绑定默认），corp=军团授权（个人+军团管理） */
export type AuthScope = 'personal' | 'corp';

// scope 清单与元数据统一维护在 scope-registry.ts，保持旧导出名兼容
const PERSONAL_SCOPES = REGISTRY_PERSONAL_SCOPES;
const CORP_SCOPES = REGISTRY_CORP_SCOPES;

/**
 * 国服 ESI 客户端。
 * - 数据接口：https://ali-esi.evepc.163.com （原 esi.evepc.163.com 已迁移）
 * - SSO：https://login.evepc.163.com/v2/oauth/authorize（realm=ESI + device_id）
 * - 国服 SSO 支持一次性携带大量 scope，
 *   未发现"单次最多 4 个"的限制；token 交换仅需 client_id（可选 Basic 带 secret）
 * - 网易官方未开放 client_id 申请渠道，默认使用官方 ESI 网页自带的 client_id
 *   （bc90aa496a404724a93f41b4f4e97761，民间工具/KB网均直接复用），开箱即用；
 *   若官方后续开放申请，可通过 EVE_SSO_CLIENT_ID / EVE_DEVICE_ID 覆盖。
 */
/**
 * ESI 连通性探测用的公开实体样例 ID：仅用于 healthCheck 判定端点是否可用，不写入任何业务数据。
 * 可通过环境变量覆盖，避免把具体实体 ID 硬编码在探测逻辑里。
 */
const HEALTH_PROBE_IDS = {
  character: Number(process.env.ESI_PROBE_CHARACTER_ID ?? 2112638833),
  corporation: Number(process.env.ESI_PROBE_CORPORATION_ID ?? 98100554),
  alliance: Number(process.env.ESI_PROBE_ALLIANCE_ID ?? 99000001),
  type: Number(process.env.ESI_PROBE_TYPE_ID ?? 587),
  system: Number(process.env.ESI_PROBE_SYSTEM_ID ?? 30000142),
};

@Injectable()
export class EsiService {
  private readonly logger = new Logger(EsiService.name);
  readonly enabled: boolean;
  readonly esiBase: string;
  readonly ssoBase: string;
  readonly clientId: string;
  readonly clientSecret?: string;
  /** 回调地址：默认国服官方固定页面；若应用允许可配置自有回调 */
  readonly redirectUri: string;
  /** 个人授权 scope（登录/绑定默认请求的角色级 scope） */
  readonly personalScopes: string[];
  /** 军团授权 scope（个人授权基础上追加的军团管理级 scope） */
  readonly corpScopes: string[];
  /** 兼容字段：登录/绑定默认请求的 scope（= personalScopes） */
  readonly scopes: string[];
  readonly gameId: string;
  private deviceId: string | null = null;
  /** 服务器状态短时缓存：状态接口会被布局与设置页重复调用，避免打满 ESI 错误额度 */
  private statusCache: { value: any; exp: number } | null = null;

  /** 名称缓存（universe/names 批量反查） */
  private nameCache = new Map<number, { name: string; category: string }>();

  private http: AxiosInstance;
  private active = 0;
  private waiters: (() => void)[] = [];
  /** 并发上限，可用 ESI_MAX_CONCURRENCY 调小以降低触发国服错误额度的概率 */
  private readonly maxConcurrent = this.readPositiveInt('ESI_MAX_CONCURRENCY', 2);
  /** 相邻请求最小间隔（ESI_MIN_INTERVAL_MS），削平突发请求 */
  private readonly minIntervalMs = this.readNonNegativeInt('ESI_MIN_INTERVAL_MS', 150);
  /** 限流退避基数 / 上限 / 最大尝试次数 */
  private readonly limitBackoffBaseMs = this.readPositiveInt('ESI_LIMIT_BACKOFF_BASE_MS', 5000);
  private readonly limitBackoffCapMs = this.readPositiveInt('ESI_LIMIT_BACKOFF_CAP_MS', 60000);
  private readonly limitMaxAttempts = this.readPositiveInt('ESI_LIMIT_MAX_ATTEMPTS', 3);
  /** 全局限流冷却截止：任一请求触发 420/429 后，后续请求统一等待，避免继续撞错误额度 */
  private cooldownUntil = 0;
  private lastRequestAt = 0;

  /**
   * refresh_token 轮换追踪（国服每次刷新都会轮换，旧值立即失效）。
   * 多个同步任务并发刷新同一账号时，后到者可能仍持有已被轮换的旧 token；
   * 这里把「旧→新」串成链，让后到者自动换到当前有效值，避免 invalid_grant「假失效」。
   * 仅进程内有效：重启后各业务从 DB 重读最新 token，链条自然失效。
   */
  private readonly rtRotation = new Map<string, string>();
  /** 按 refresh_token 串行的刷新链：同一枚 token 不会被并发 exchange */
  private readonly rtChains = new Map<string, Promise<unknown>>();

  constructor() {
    // 官方无申请渠道：默认复用官方 ESI 网页自带 client_id（第三方工具/KB网均用此 ID）
    const DEFAULT_CLIENT_ID = 'bc90aa496a404724a93f41b4f4e97761';
    const DEFAULT_DEVICE_ID = 'eveman';
    const envClientId = process.env.EVE_SSO_CLIENT_ID;
    this.clientId = envClientId || DEFAULT_CLIENT_ID;
    this.enabled = true;
    this.clientSecret = process.env.EVE_SSO_CLIENT_SECRET;
    this.esiBase = (process.env.EVE_ESI_BASE_URL || 'https://ali-esi.evepc.163.com').replace(/\/+$/, '');
    this.ssoBase = (process.env.EVE_SSO_BASE_URL || 'https://login.evepc.163.com').replace(/\/+$/, '');
    // 回调地址必须与官方 ESI 应用注册值一致（实测官方客户端注册回调为 ali-esi 域名，
    // esi.evepc.163.com 旧值已不被接受——授权后浏览器落在 ali-esi/ui/oauth2-redirect.html）
    this.redirectUri =
      process.env.EVE_SSO_REDIRECT_URI || 'https://ali-esi.evepc.163.com/ui/oauth2-redirect.html';
    this.gameId = process.env.EVE_GAME_ID || 'aecfu6bgiuaaaal2-g-ma79';
    // 内置客户端直接复用device_id；自配客户端时留空，启动时动态初始化
    this.deviceId = process.env.EVE_DEVICE_ID || (envClientId ? null : DEFAULT_DEVICE_ID);
    // 授权 scope 分「个人授权」与「军团授权」两套：
    // - 个人授权（登录/绑定角色默认）：角色级数据 scope（钱包/技能/资产/蓝图/位置/邮件/市场/工业等）
    // - 军团授权（个人中心二次授权）：个人授权 scope + 军团管理 scope，需角色具备对应军团职位
    // EVE_SCOPES 若显式配置则作为个人授权基础清单；EVE_CORP_SCOPES 可覆盖追加的军团 scope。
    const envPersonal = (process.env.EVE_SCOPES || '').split(/\s+/).filter(Boolean);
    this.personalScopes = envPersonal.length ? envPersonal : [...PERSONAL_SCOPES];
    const envCorp = (process.env.EVE_CORP_SCOPES || '').split(/\s+/).filter(Boolean);
    this.corpScopes = envCorp.length ? envCorp : [...CORP_SCOPES];
    this.scopes = this.personalScopes;
    this.logger.log(`EVE ESI scopes：个人 ${this.personalScopes.length} 个 / 军团额外 ${this.corpScopes.length} 个`);

    this.http = axios.create({ timeout: 30000 });
  }

  async onModuleInit() {
    if (this.enabled) {
      try {
        await this.initDeviceId();
      } catch (e) {
        this.logger.warn('初始化 device_id 失败（授权时仍会重试）：' + e.message);
      }
    }
  }

  // ---------------------------------------------------------------- SSO ----

  /** 初始化网易设备 ID（国服 SSO 必需参数） */
  async initDeviceId(): Promise<string> {
    if (this.deviceId) return this.deviceId;
    const url =
      `https://mpay-web.g.mkey.163.com/device/init?game_id=${this.gameId}` +
      `&device_type=PC&system_name=Windows&system_version=10&resolution=1920*1080&device_model=64`;
    const resp = await axios.get(url, {
      headers: { Origin: 'https://esi.evepc.163.com' },
      timeout: 15000,
    });
    this.deviceId = resp.data?.device?.id || null;
    if (!this.deviceId) throw new Error('device/init 未返回 device.id');
    return this.deviceId;
  }

  /**
   * 构建 SSO 授权 URL（response_type=code）。
   * @param kind personal=个人授权（默认，登录/绑定）；corp=军团授权（个人 scope + 军团管理 scope）
   */
  async buildAuthorizeUrl(state: string, kind: AuthScope = 'personal'): Promise<string> {
    return this.buildAuthorizeUrlWithScopes(state, this.scopesFor(kind));
  }

  /**
   * 用自定义 scope 清单生成授权 URL（云平台 RAM 风格的「勾选后生成链接」）。
   * 仅接受注册表内的 scope，非法 scope 会被拒绝，避免 SSO 返回 invalid_scope。
   */
  async buildAuthorizeUrlWithScopes(state: string, scopes: string[]): Promise<string> {
    const { valid, invalid } = validateScopes(scopes || []);
    if (invalid.length) {
      throw new BadRequestException(
        `存在无效的 scope：${invalid.join(', ')}。请使用 GET /auth/scopes 返回的注册清单。`,
      );
    }
    if (!valid.length) throw new BadRequestException('请至少勾选一个 scope');
    const deviceId = await this.initDeviceId();
    const params = new URLSearchParams({
      response_type: 'code',
      client_id: this.clientId,
      redirect_uri: this.redirectUri,
      scope: valid.join(' '),
      state,
      realm: 'ESI',
      device_id: deviceId,
    });
    return `${this.ssoBase}/v2/oauth/authorize?${params.toString()}`;
  }

  /** scope 注册表、模板与分类（供前端渲染「系统策略 + 自定义策略」勾选界面） */
  scopeCatalog() {
    return {
      scopes: SCOPE_REGISTRY,
      templates: SCOPE_TEMPLATES,
      categoryLabels: SCOPE_CATEGORY_LABELS,
      personalScopes: this.personalScopes,
      corpScopes: this.corpScopes,
    };
  }

  /**
   * ESI 端点健康探测：对一组无需授权的公开接口发起真实请求，
   * 标记 ok（可用）/ not_found（国服未开放或端点不存在）/ error（其他异常）。
   * 不消耗用户 token，也不写入任何数据。
   */
  async healthCheck() {
    const checks = [
      { name: '服务器状态', path: '/status/' },
      { name: '角色公开信息', path: `/characters/${HEALTH_PROBE_IDS.character}/` },
      { name: '军团公开信息', path: `/corporations/${HEALTH_PROBE_IDS.corporation}/` },
      { name: '联盟公开信息', path: `/alliances/${HEALTH_PROBE_IDS.alliance}/` },
      { name: '物品类型', path: `/universe/types/${HEALTH_PROBE_IDS.type}/` },
      { name: '星系信息', path: `/universe/systems/${HEALTH_PROBE_IDS.system}/` },
      { name: '市场报价', path: '/markets/prices/' },
      { name: '保险报价', path: '/insurance/prices/' },
    ];
    const results: Array<{ name: string; path: string; status: 'ok' | 'not_found' | 'error'; httpStatus?: number; latencyMs: number; error?: string }> = [];
    for (const c of checks) {
      const start = Date.now();
      try {
        await this.get(c.path);
        results.push({ name: c.name, path: c.path, status: 'ok', httpStatus: 200, latencyMs: Date.now() - start });
      } catch (e: any) {
        const httpStatus = e?.response?.status;
        results.push({
          name: c.name,
          path: c.path,
          status: httpStatus === 404 ? 'not_found' : 'error',
          httpStatus,
          latencyMs: Date.now() - start,
          error: httpStatus === 404 ? '国服未开放或端点不存在' : (e?.message || '请求失败'),
        });
      }
    }
    return { checkedAt: new Date().toISOString(), baseUrl: this.esiBase, results };
  }

  /** 指定授权类型对应的完整 scope 清单（军团授权 = 个人授权 + 军团管理 scope） */
  scopesFor(kind: AuthScope): string[] {
    if (kind === 'corp') return [...new Set([...this.personalScopes, ...this.corpScopes])];
    return this.personalScopes;
  }

  /** 是否已具备军团管理级授权（含任意军团 scope，即完成军团二次授权） */
  hasCorpAuth(granted?: string | null): boolean {
    return this.classifyScopes(granted).corp;
  }

  /** 依据账号已授予的 scopes 判定个人/军团授权状态（个人中心展示用） */
  classifyScopes(granted?: string | null): { personal: boolean; corp: boolean } {
    const set = new Set((granted || '').split(/\s+/).filter(Boolean));
    const personal = this.personalScopes.some((s) => set.has(s));
    const corp = this.corpScopes.some((s) => set.has(s));
    return { personal, corp };
  }

  /** authorization_code 交换 token（国服仅需 client_id，可选 Basic 带 secret） */
  async exchangeCode(code: string): Promise<TokenPair> {
    const body = new URLSearchParams({
      grant_type: 'authorization_code',
      client_id: this.clientId,
      redirect_uri: this.redirectUri,
      code,
    });
    return this.tokenRequest(body);
  }

  /**
   * refresh_token 刷新 access token。
   * 国服 refresh_token 每次刷新后轮换，旧值立即失效；多个并发同步任务可能持有同一账号的旧 token。
   * 这里做两件事保证「短 token 过期能衔接上」：
   * 1. 跟随轮换链把入参换成当前有效 token；
   * 2. 按当前 token 串行 exchange，避免同一枚 token 被并发使用。
   */
  async refreshAccessToken(refreshToken: string): Promise<TokenPair> {
    const key = this.followRotation(refreshToken);
    const prev = this.rtChains.get(key) ?? Promise.resolve();
    const task = prev.catch(() => undefined).then(() => {
      // 排队期间前序项可能刚完成轮换，再跟随一次
      return this.doRefreshToken(this.followRotation(key));
    });
    const tail = task.catch(() => undefined);
    this.rtChains.set(key, tail);
    tail.then(() => {
      if (this.rtChains.get(key) === tail) this.rtChains.delete(key);
    });
    return task;
  }

  /** 沿轮换链走到仍未被替换的最新 refresh_token */
  private followRotation(token: string): string {
    let current = token;
    const seen = new Set<string>();
    while (this.rtRotation.has(current) && !seen.has(current)) {
      seen.add(current);
      current = this.rtRotation.get(current)!;
    }
    return current;
  }

  /** 真正执行一次 token exchange，并记录轮换映射 */
  private async doRefreshToken(refreshToken: string): Promise<TokenPair> {
    const body = new URLSearchParams({
      grant_type: 'refresh_token',
      client_id: this.clientId,
      refresh_token: refreshToken,
    });
    const pair = await this.tokenRequest(body);
    if (pair.refreshToken && pair.refreshToken !== refreshToken) {
      this.rtRotation.set(refreshToken, pair.refreshToken);
      // 控制内存占用：超过上限时丢掉最早的轮换记录
      if (this.rtRotation.size > 1000) {
        for (const old of this.rtRotation.keys()) {
          if (this.rtRotation.size <= 500) break;
          this.rtRotation.delete(old);
        }
      }
    }
    return pair;
  }

  private async tokenRequest(body: URLSearchParams): Promise<TokenPair> {
    const headers: Record<string, string> = { 'Content-Type': 'application/x-www-form-urlencoded' };
    if (this.clientSecret) {
      headers.Authorization = 'Basic ' + Buffer.from(`${this.clientId}:${this.clientSecret}`).toString('base64');
    }
    let resp;
    try {
      resp = await axios.post(`${this.ssoBase}/v2/oauth/token`, body.toString(), { headers, timeout: 30000 });
    } catch (e: any) {
      const d = e?.response?.data || {};
      const desc = d.error_description || d.error || e?.message || '未知错误';
      // invalid_grant：区分授权码过期与 refresh_token 真正失效（短期 access_token 过期会自动续期）
      if (d.error === 'invalid_grant') {
        throw invalidGrantException(String(body.get('grant_type') || ''), desc);
      }
      throw new BadRequestException(`ESI token 交换失败：${desc}`);
    }
    const d = resp.data;
    return {
      accessToken: d.access_token,
      refreshToken: d.refresh_token || '',
      expiresIn: Number(d.expires_in) || 1200,
      scopes: d.scope || '',
    };
  }

  /** 用 Bearer token 获取角色身份信息 */
  async verify(accessToken: string): Promise<VerifyInfo> {
    const resp = await this.get<any>(`/verify/`, accessToken, undefined, true);
    return (resp?.data || resp) as VerifyInfo;
  }

  // ------------------------------------------------------------ 基础请求 ----

  /** 数据接口统一走 /latest 前缀；verify 属认证接口不带前缀 */
  private urlFor(path: string): string {
    if (path.startsWith('/verify')) return `${this.esiBase}${path}`;
    return `${this.esiBase}/latest${path}`;
  }

  private async acquire() {
    if (this.active < this.maxConcurrent) {
      this.active++;
      return;
    }
    await new Promise<void>((resolve) => this.waiters.push(resolve));
    this.active++;
  }

  private release() {
    this.active--;
    const next = this.waiters.shift();
    if (next) next();
  }

  /** ESI 错误频率限制（420/429）重试耗尽后统一转成 503，而不是冒泡成 500 */
  private rateLimitError(status?: number): ServiceUnavailableException | null {
    if (status === 420) return new ServiceUnavailableException('国服 ESI 触发错误频率限制，请稍后再试');
    if (status === 429) return new ServiceUnavailableException('国服 ESI 请求过于频繁，请稍后再试');
    return null;
  }

  /** 读取正整数环境变量，非法或缺失时用默认值 */
  private readPositiveInt(name: string, fallback: number): number {
    const raw = Number(process.env[name]);
    return Number.isFinite(raw) && raw > 0 ? Math.floor(raw) : fallback;
  }

  /** 读取非负整数环境变量（0 表示关闭该节流），非法或缺失时用默认值 */
  private readNonNegativeInt(name: string, fallback: number): number {
    const raw = Number(process.env[name]);
    return Number.isFinite(raw) && raw >= 0 ? Math.floor(raw) : fallback;
  }

  /** 等待全局限流冷却，避免封禁窗口内继续打 ESI 扩大错误额度 */
  private async waitCooldown() {
    const delay = this.cooldownUntil - Date.now();
    if (delay > 0) await new Promise((r) => setTimeout(r, delay));
  }

  /** 请求间隔节流：把相邻请求摊到时间轴上，削平突发 */
  private async pace() {
    const now = Date.now();
    const target = this.lastRequestAt + this.minIntervalMs;
    this.lastRequestAt = Math.max(now, target);
    const wait = target - now;
    if (wait > 0) await new Promise((r) => setTimeout(r, wait));
  }

  /** 限流退避时长：优先用 Retry-After（秒或 HTTP 日期），否则指数退避并封顶 */
  private retryDelayMs(e: any, attempt: number): number {
    const raw = e?.response?.headers?.['retry-after'];
    if (raw != null) {
      const seconds = Number(raw);
      if (Number.isFinite(seconds) && seconds > 0) {
        return Math.min(seconds * 1000, this.limitBackoffCapMs);
      }
      const at = Date.parse(String(raw));
      if (!Number.isNaN(at)) return Math.min(Math.max(0, at - Date.now()), this.limitBackoffCapMs);
    }
    return Math.min(this.limitBackoffBaseMs * 2 ** attempt, this.limitBackoffCapMs);
  }

  /**
   * 统一请求包装：并发控制 + 间隔节流 + 全局冷却 + 420/429 退避重试 + 5xx 重试。
   * retryOnLimit=false 用于状态探测等需要快速失败的场景（保持只请求一次）。
   */
  private async request<T>(executor: () => Promise<any>, retryOnLimit = true): Promise<T> {
    let lastError: any;
    for (let attempt = 0; attempt < this.limitMaxAttempts; attempt++) {
      await this.waitCooldown();
      await this.acquire();
      try {
        await this.pace();
        return await executor();
      } catch (e: any) {
        lastError = e;
        const status = e?.response?.status;
        const limited = this.rateLimitError(status);
        if (limited) {
          // 触发限流即设置全局冷却：并发中的其它请求会一并退避，不再继续消耗错误额度
          const delay = this.retryDelayMs(e, attempt);
          this.cooldownUntil = Math.max(this.cooldownUntil, Date.now() + delay);
          if (retryOnLimit && attempt < this.limitMaxAttempts - 1) {
            this.logger.warn(`ESI ${status} 限流，${Math.round(delay / 1000)}s 后重试（${attempt + 1}/${this.limitMaxAttempts - 1}）`);
            continue;
          }
          throw limited;
        }
        if (status >= 500 || !status) {
          if (attempt < this.limitMaxAttempts - 1) {
            await new Promise((r) => setTimeout(r, 800 * (attempt + 1)));
            continue;
          }
          throw e;
        }
        throw e;
      } finally {
        this.release();
      }
    }
    const limited = this.rateLimitError(lastError?.response?.status);
    if (limited) throw limited;
    throw lastError;
  }

  /**
   * GET 请求（Bearer + 并发/间隔节流 + 420/429 退避重试 + 5xx 重试）。
   * raw=true 时返回 axios response（用于 /verify/ 这种无分页接口）。
   * retryOnLimit=false 时遇限流立即抛 503（状态探测用，保持单次请求）。
   */
  async get<T = any>(path: string, token?: string, params?: Record<string, any>, raw = false, retryOnLimit = true): Promise<T> {
    const resp = await this.request<any>(
      () => this.http.get(this.urlFor(path), { params, headers: this.langHeaders(token) }),
      retryOnLimit,
    );
    return raw ? resp : resp.data;
  }

  /** 分页拉取全部数据（ESI 使用 X-Pages 约定） */
  async getAll<T = any>(path: string, token?: string, params: Record<string, any> = {}, maxPages = 100): Promise<T[]> {
    const first = await this.getWithHeaders<T[]>(path, token, { ...params, page: 1 });
    const out: T[] = [...(first.data || [])];
    const pages = Number(first.headers?.['x-pages']) || 1;
    const total = Math.min(pages, maxPages);
    for (let p = 2; p <= total; p++) {
      const next = await this.getWithHeaders<T[]>(path, token, { ...params, page: p });
      out.push(...(next.data || []));
    }
    return out;
  }

  private async getWithHeaders<T>(path: string, token?: string, params?: Record<string, any>): Promise<{ data: T; headers: Record<string, any> }> {
    const resp = await this.request<any>(
      () => this.http.get(this.urlFor(path), { params, headers: this.langHeaders(token) }),
    );
    return { data: resp.data, headers: resp.headers };
  }

  /** 请求头：国服统一请求中文语言（universe 类型/分组/星系/血统等返回汉化名称） */
  private langHeaders(token?: string): Record<string, string> | undefined {
    return token ? { Authorization: `Bearer ${token}`, 'Accept-Language': 'zh' } : { 'Accept-Language': 'zh' };
  }

  /**
   * 写操作包装：遵守全局冷却与间隔节流；限流映射 503 并延长冷却，
   * 但不自动重试（写请求重试可能产生重复副作用）。
   */
  private async writeRequest<T>(executor: () => Promise<any>): Promise<T> {
    await this.waitCooldown();
    await this.acquire();
    try {
      await this.pace();
      const resp = await executor();
      return resp.data;
    } catch (e: any) {
      const limited = this.rateLimitError(e?.response?.status);
      if (limited) {
        this.cooldownUntil = Math.max(this.cooldownUntil, Date.now() + this.retryDelayMs(e, 0));
        throw limited;
      }
      throw e;
    } finally {
      this.release();
    }
  }

  /** POST 请求（universe/names 等） */
  async post<T = any>(path: string, body: any, token?: string): Promise<T> {
    return this.writeRequest<T>(() =>
      this.http.post(this.urlFor(path), body, { headers: this.langHeaders(token) }),
    );
  }

  /** PUT 请求（日历响应、舰队调整、联系人编辑等写操作） */
  async put<T = any>(path: string, body: any, token?: string): Promise<T> {
    return this.writeRequest<T>(() =>
      this.http.put(this.urlFor(path), body, { headers: this.langHeaders(token) }),
    );
  }

  /** DELETE 请求（删除邮件标签、配装、舰队成员等写操作） */
  async delete<T = any>(path: string, token?: string): Promise<T> {
    return this.writeRequest<T>(() =>
      this.http.delete(this.urlFor(path), { headers: this.langHeaders(token) }),
    );
  }

  /** 带请求体的 DELETE（ESI 删除联系人等端点需要 body） */
  async deleteWithBody<T = any>(path: string, body: any, token?: string): Promise<T> {
    return this.writeRequest<T>(() =>
      this.http.delete(this.urlFor(path), { data: body, headers: this.langHeaders(token) }),
    );
  }

  // ------------------------------------------------------------ 名称解析 ----

  /**
   * 批量解析 ID -> 名称。
   * 国服 universe/names 仅接受 int32，建筑/容器等大整数 ID 会导致整批 400，
   * 因此这里只把 int32 ID 发给该接口；大 ID 在有 token 时改走 universe/structures。
   */
  async resolveNames(ids: number[], token?: string): Promise<Record<number, { name: string; category: string }>> {
    const unique = [...new Set(ids.filter((id) => Number.isFinite(id) && id > 0))] as number[];
    const result: Record<number, { name: string; category: string }> = {};
    const missing: number[] = [];
    const largeIds: number[] = [];
    for (const id of unique) {
      if (this.nameCache.has(id)) {
        result[id] = this.nameCache.get(id)!;
      } else if (id <= 2147483647) {
        missing.push(id);
      } else {
        largeIds.push(id);
      }
    }
    for (let i = 0; i < missing.length; i += 1000) {
      const chunk = missing.slice(i, i + 1000);
      try {
        const list = await this.post<any[]>('/universe/names/', chunk);
        for (const item of list || []) {
          const v = { name: item.name, category: item.category };
          result[item.id] = v;
          this.nameCache.set(item.id, v);
        }
      } catch (e) {
        this.logger.warn('universe/names 解析失败: ' + (e as Error).message);
      }
    }
    for (const id of largeIds) {
      if (!token) continue;
      try {
        const structure = await this.getUniverseStructure(id, token);
        if (structure?.name) {
          const v = { name: structure.name, category: 'structure' };
          result[id] = v;
          this.nameCache.set(id, v);
        }
      } catch {
        // 无权限或建筑已不存在时忽略，保留上游已有的位置名
      }
    }
    return result;
  }

  async resolveName(id: number): Promise<string> {
    const r = await this.resolveNames([id]);
    return r[id]?.name || `#${id}`;
  }

  // ------------------------------------------------------------ 角色 ESI ----

  getCharacter(characterId: number) {
    return this.get<any>(`/characters/${characterId}/`);
  }
  getCharacterPortrait(characterId: number) {
    return this.get<any>(`/characters/${characterId}/portrait/`);
  }
  getCharacterSkills(characterId: number, token: string) {
    return this.get<any>(`/characters/${characterId}/skills/`, token);
  }
  getCharacterSkillQueue(characterId: number, token: string) {
    return this.get<any[]>(`/characters/${characterId}/skillqueue/`, token);
  }
  getCharacterWallet(characterId: number, token: string) {
    return this.get<number>(`/characters/${characterId}/wallet/`, token);
  }
  getCharacterWalletJournal(characterId: number, token: string) {
    return this.getAll<any>(`/characters/${characterId}/wallet/journal/`, token);
  }
  getCharacterAssets(characterId: number, token: string) {
    return this.getAll<any>(`/characters/${characterId}/assets/`, token);
  }
  getCharacterLocation(characterId: number, token: string) {
    return this.get<any>(`/characters/${characterId}/location/`, token);
  }
  getCharacterShip(characterId: number, token: string) {
    return this.get<any>(`/characters/${characterId}/ship/`, token);
  }
  getCharacterOnline(characterId: number, token: string) {
    return this.get<any>(`/characters/${characterId}/online/`, token);
  }
  getCharacterClones(characterId: number, token: string) {
    return this.get<any>(`/characters/${characterId}/clones/`, token);
  }
  getCharacterLoyalty(characterId: number, token: string) {
    return this.getAll<any>(`/characters/${characterId}/loyalty/points/`, token);
  }
  getCharacterBlueprints(characterId: number, token: string) {
    return this.getAll<any>(`/characters/${characterId}/blueprints/`, token);
  }
  getCharacterIndustryJobs(characterId: number, token: string) {
    return this.getAll<any>(`/characters/${characterId}/industry/jobs/`, token);
  }
  /** 角色军团职位：标准 ESI 路由为 /roles/，返回 roles / roles_at_* 结构 */
  getCharacterCorporationRoles(characterId: number, token: string) {
    return this.get<any>(`/characters/${characterId}/roles/`, token);
  }
  getCharacterTitles(characterId: number, token: string) {
    return this.getAll<any>(`/characters/${characterId}/titles/`, token);
  }
  getCharacterFatigue(characterId: number, token: string) {
    return this.get<any>(`/characters/${characterId}/fatigue/`, token);
  }
  getCharacterImplants(characterId: number, token: string) {
    return this.get<any[]>(`/characters/${characterId}/implants/`, token);
  }
  getCharacterChatChannels(characterId: number, token: string) {
    return this.getAll<any>(`/characters/${characterId}/chat_channels/`, token);
  }
  getCharacterFittings(characterId: number, token: string) {
    return this.getAll<any>(`/characters/${characterId}/fittings/`, token);
  }
  getCharacterKillmails(characterId: number, token: string) {
    return this.getAll<any>(`/characters/${characterId}/killmails/recent/`, token);
  }
  getCharacterStandings(characterId: number, token: string) {
    return this.getAll<any>(`/characters/${characterId}/standings/`, token);
  }
  getCharacterAgentsResearch(characterId: number, token: string) {
    return this.getAll<any>(`/characters/${characterId}/agents_research/`, token);
  }
  getCharacterContacts(characterId: number, token: string) {
    return this.getAll<any>(`/characters/${characterId}/contacts/`, token);
  }
  getCharacterMedals(characterId: number, token: string) {
    return this.getAll<any>(`/characters/${characterId}/medals/`, token);
  }
  getCharacterBookmarks(characterId: number, token: string) {
    return this.getAll<any>(`/characters/${characterId}/bookmarks/`, token);
  }
  getCharacterSearch(characterId: number, categories: string, search: string, token: string) {
    return this.get<any>(`/characters/${characterId}/search/`, token, { categories, search, strict: true });
  }

  // ------------------------------------------------------------ 军团 ESI ----

  getCorporation(corporationId: number) {
    return this.get<any>(`/corporations/${corporationId}/`);
  }
  getCorporationAllianceHistory(corporationId: number) {
    return this.getAll<any>(`/corporations/${corporationId}/alliance_history/`);
  }
  getCorporationMembers(corporationId: number, token: string) {
    return this.getAll<number>(`/corporations/${corporationId}/members/`, token);
  }
  getCorporationMemberTracking(corporationId: number, token: string) {
    return this.getAll<any>(`/corporations/${corporationId}/membertracking/`, token);
  }
  getCorporationRoles(corporationId: number, token: string) {
    return this.getAll<any>(`/corporations/${corporationId}/roles/`, token);
  }
  getCorporationTitles(corporationId: number, token: string) {
    return this.getAll<any>(`/corporations/${corporationId}/titles/`, token);
  }
  getCorporationWallets(corporationId: number, token: string) {
    return this.getAll<any>(`/corporations/${corporationId}/wallets/`, token);
  }
  getCorporationWalletJournal(corporationId: number, token: string, division = 1) {
    return this.getAll<any>(`/corporations/${corporationId}/wallets/${division}/journal/`, token);
  }
  getCorporationWalletTransactions(corporationId: number, token: string, division = 1) {
    return this.getAll<any>(`/corporations/${corporationId}/wallets/${division}/transactions/`, token);
  }
  getCorporationAssets(corporationId: number, token: string) {
    return this.getAll<any>(`/corporations/${corporationId}/assets/`, token);
  }
  getCorporationBlueprints(corporationId: number, token: string) {
    return this.getAll<any>(`/corporations/${corporationId}/blueprints/`, token);
  }
  getCorporationDivisions(corporationId: number, token: string) {
    return this.get<any>(`/corporations/${corporationId}/divisions/`, token);
  }
  getCorporationStructures(corporationId: number, token: string) {
    return this.getAll<any>(`/corporations/${corporationId}/structures/`, token);
  }
  getCorporationStarbases(corporationId: number, token: string) {
    return this.getAll<any>(`/corporations/${corporationId}/starbases/`, token);
  }
  getCorporationIndustryJobs(corporationId: number, token: string) {
    return this.getAll<any>(`/corporations/${corporationId}/industry/jobs/`, token);
  }
  getCorporationContacts(corporationId: number, token: string) {
    return this.getAll<any>(`/corporations/${corporationId}/contacts/`, token);
  }
  getCorporationStandings(corporationId: number, token: string) {
    return this.getAll<any>(`/corporations/${corporationId}/standings/`, token);
  }
  getCorporationShareholders(corporationId: number, token: string) {
    return this.getAll<any>(`/corporations/${corporationId}/shareholders/`, token);
  }
  getCorporationMedals(corporationId: number, token: string) {
    return this.getAll<any>(`/corporations/${corporationId}/medals/`, token);
  }
  getCorporationCustomOffices(corporationId: number, token: string) {
    return this.getAll<any>(`/corporations/${corporationId}/custom_offices/`, token);
  }
  getCorporationBookmarks(corporationId: number, token: string) {
    return this.getAll<any>(`/corporations/${corporationId}/bookmarks/`, token);
  }
  getCorporationFacilities(corporationId: number, token: string) {
    return this.getAll<any>(`/corporations/${corporationId}/facilities/`, token);
  }
  getCorporationContainersLogs(corporationId: number, token: string) {
    return this.getAll<any>(`/corporations/${corporationId}/containers/logs/`, token);
  }
  getCorporationKillmails(corporationId: number, token: string) {
    return this.getAll<any>(`/corporations/${corporationId}/killmails/recent/`, token);
  }

  // ------------------------------------------------------------ 联盟 ESI ----

  getAlliance(allianceId: number) {
    return this.get<any>(`/alliances/${allianceId}/`);
  }
  getAllianceCorporations(allianceId: number) {
    return this.getAll<number>(`/alliances/${allianceId}/corporations/`);
  }
  getAllianceContacts(allianceId: number, token: string) {
    return this.getAll<any>(`/alliances/${allianceId}/contacts/`, token);
  }
  getAllianceIcons(allianceId: number) {
    return this.get<any>(`/alliances/${allianceId}/icons/`);
  }

  // ------------------------------------------------------------ 宇宙 ESI ----

  postUniverseNames(ids: number[]) {
    return this.post<any[]>(`/universe/names/`, ids);
  }
  postUniverseIds(names: string[]) {
    return this.post<any[]>(`/universe/ids/`, names);
  }
  getUniverseType(typeId: number) {
    return this.get<any>(`/universe/types/${typeId}/`);
  }
  /** 字典同步专用：绕过全局并发闸门，由调用方自行限制并发 */
  getUniverseTypeDirect(typeId: number) {
    return this.http
      .get<any>(this.urlFor(`/universe/types/${typeId}/`), {
        headers: this.langHeaders(),
        timeout: 20000,
      })
      .then((r) => r.data);
  }
  getUniverseGroup(groupId: number) {
    return this.get<any>(`/universe/groups/${groupId}/`);
  }
  getUniverseCategory(categoryId: number) {
    return this.get<any>(`/universe/categories/${categoryId}/`);
  }
  getUniverseSystem(systemId: number) {
    return this.get<any>(`/universe/systems/${systemId}/`);
  }
  getUniverseStargate(stargateId: number) {
    return this.get<any>(`/universe/stargates/${stargateId}/`);
  }
  getUniverseConstellation(constellationId: number) {
    return this.get<any>(`/universe/constellations/${constellationId}/`);
  }
  getUniverseRegion(regionId: number) {
    return this.get<any>(`/universe/regions/${regionId}/`);
  }
  getUniverseStation(stationId: number) {
    return this.get<any>(`/universe/stations/${stationId}/`);
  }
  getUniversePlanet(planetId: number) {
    return this.get<any>(`/universe/planets/${planetId}/`);
  }
  getUniverseMoon(moonId: number) {
    return this.get<any>(`/universe/moons/${moonId}/`);
  }
  getUniverseStructure(structureId: number, token: string) {
    return this.get<any>(`/universe/structures/${structureId}/`, token);
  }
  getUniverseRaces() {
    return this.getAll<any>(`/universe/races/`);
  }
  getUniverseBloodlines() {
    return this.getAll<any>(`/universe/bloodlines/`);
  }
  getUniverseAncestries() {
    return this.getAll<any>(`/universe/ancestries/`);
  }
  getUniverseFactions() {
    return this.getAll<any>(`/universe/factions/`);
  }
  getUniverseMarketGroups() {
    return this.getAll<any>(`/universe/market_groups/`);
  }
  getUniverseSystemKills() {
    return this.getAll<any>(`/universe/system_kills/`);
  }
  getUniverseSystemJumps() {
    return this.getAll<any>(`/universe/system_jumps/`);
  }

  // ------------------------------------------------------------ 市场 ESI ----

  getMarketPrices() {
    return this.getAll<any>(`/markets/prices/`);
  }
  getMarketOrders(regionId: number, typeId?: number) {
    const params: Record<string, any> = { order_type: 'all' };
    if (typeId) params.type_id = typeId;
    return this.getAll<any>(`/markets/${regionId}/orders/`, undefined, params);
  }
  getMarketHistory(regionId: number, typeId: number) {
    return this.getAll<any>(`/markets/${regionId}/history/`, undefined, { type_id: typeId });
  }
  getMarketRegionTypes(regionId: number) {
    return this.getAll<number>(`/markets/${regionId}/types/`);
  }
  getMarketStructureOrders(structureId: number, token: string) {
    return this.getAll<any>(`/markets/structures/${structureId}/`, token);
  }

  /** 获取 killmail（需 hash；公共接口无需 token） */
  getKillmail(killmailId: number, hash?: string) {
    return this.get<any>(`/killmails/${killmailId}/${hash || '1'}/`);
  }

  /** 获取角色最近的 killmail 列表（需 token） */
  getCharacterKillmailsList(characterId: number, token: string) {
    return this.getAll<any>(`/characters/${characterId}/killmails/recent/`, token);
  }

  // ------------------------------------------------------------ 其他 ESI ----

  /** 服务器状态：60 秒缓存，布局与设置页重复调用只打一次上游 */
  async getStatus(): Promise<any> {
    const now = Date.now();
    if (this.statusCache && this.statusCache.exp > now) return this.statusCache.value;
    // 状态探测是高频轻量请求：遇限流快速失败，由 60s 缓存兜底，避免退避重试占满额度
    const value = await this.get<any>(`/status/`, undefined, undefined, false, false);
    this.statusCache = { value, exp: now + 60_000 };
    return value;
  }
  getInsurancePrices() {
    return this.getAll<any>(`/insurance/prices/`);
  }
  getIndustryFacilities() {
    return this.getAll<any>(`/industry/facilities/`);
  }
  getIndustrySystems() {
    return this.getAll<any>(`/industry/systems/`);
  }
  getIndustryRates() {
    return this.getAll<any>(`/industry/rates/`);
  }
  getRoute(origin: number, destination: number, flag = 'shortest', avoid?: number[]) {
    return this.get<any[]>(`/route/${origin}/${destination}/`, undefined, {
      flag,
      ...(avoid?.length ? { avoid: avoid.join(',') } : {}),
    });
  }
  getSovereigntyMap() {
    return this.getAll<any>(`/sovereignty/map/`);
  }

  // ------------------------------------------------ A/B/C 类新增 ESI 端点 ----

  // 邮件 Mail
  getCharacterMail(characterId: number, token: string) {
    return this.getAll<any>(`/characters/${characterId}/mail/`, token);
  }
  getMailDetail(characterId: number, mailId: number, token: string) {
    return this.get<any>(`/characters/${characterId}/mail/${mailId}/`, token);
  }
  getMailLabels(characterId: number, token: string) {
    return this.get<any>(`/characters/${characterId}/mail/labels/`, token);
  }
  getMailLists(characterId: number, token: string) {
    return this.getAll<any>(`/characters/${characterId}/mail/lists/`, token);
  }
  sendMail(characterId: number, token: string, body: any) {
    return this.post<any>(`/characters/${characterId}/mail/`, body, token);
  }

  // 采矿 Mining
  getCharacterMining(characterId: number, token: string) {
    return this.getAll<any>(`/characters/${characterId}/mining/`, token);
  }
  getCorpMiningExtractions(corporationId: number, token: string) {
    return this.getAll<any>(`/corporation/${corporationId}/mining/extractions/`, token);
  }
  getCorpMiningObservers(corporationId: number, token: string) {
    return this.getAll<any>(`/corporation/${corporationId}/mining/observers/`, token);
  }
  getCorpMiningObserver(observerId: number, corporationId: number, token: string) {
    return this.getAll<any>(`/corporation/${corporationId}/mining/observers/${observerId}/`, token);
  }

  // 合同 Contracts
  getCharacterContracts(characterId: number, token: string) {
    return this.getAll<any>(`/characters/${characterId}/contracts/`, token);
  }
  getCharacterContractItems(characterId: number, contractId: number, token: string) {
    return this.getAll<any>(`/characters/${characterId}/contracts/${contractId}/items/`, token);
  }
  getCharacterContractBids(characterId: number, contractId: number, token: string) {
    return this.getAll<any>(`/characters/${characterId}/contracts/${contractId}/bids/`, token);
  }
  getCorpContracts(corporationId: number, token: string) {
    return this.getAll<any>(`/corporations/${corporationId}/contracts/`, token);
  }
  getCorpContractItems(corporationId: number, contractId: number, token: string) {
    return this.getAll<any>(`/corporations/${corporationId}/contracts/${contractId}/items/`, token);
  }
  getCorpContractBids(corporationId: number, contractId: number, token: string) {
    return this.getAll<any>(`/corporations/${corporationId}/contracts/${contractId}/bids/`, token);
  }

  // 市场订单（角色/军团）
  getCharacterOrders(characterId: number, token: string, history = false) {
    return this.getAll<any>(`/characters/${characterId}/orders${history ? '/history' : ''}/`, token);
  }
  getCorpOrders(corporationId: number, token: string, history = false) {
    return this.getAll<any>(`/corporations/${corporationId}/orders${history ? '/history' : ''}/`, token);
  }

  // 舰队 Fleets（角色视角 + 舰队管理）
  getCharacterFleet(characterId: number, token: string) {
    return this.get<any>(`/characters/${characterId}/fleet/`, token);
  }
  getFleet(fleetId: number, token: string) {
    return this.get<any>(`/fleets/${fleetId}/`, token);
  }
  getFleetMembers(fleetId: number, token: string) {
    return this.getAll<any>(`/fleets/${fleetId}/members/`, token);
  }
  getFleetWings(fleetId: number, token: string) {
    return this.getAll<any>(`/fleets/${fleetId}/wings/`, token);
  }

  // 日历 Calendar
  getCalendar(characterId: number, token: string) {
    return this.getAll<any>(`/characters/${characterId}/calendar/`, token);
  }
  getCalendarEvent(characterId: number, eventId: number, token: string) {
    return this.get<any>(`/characters/${characterId}/calendar/${eventId}/`, token);
  }
  respondCalendar(characterId: number, eventId: number, token: string, response: 'accepted' | 'declined' | 'tentative') {
    return this.put<any>(`/characters/${characterId}/calendar/${eventId}/`, { response }, token);
  }

  // 战争 / 主权 / FW / 事件
  getWars() {
    return this.getAll<any>(`/wars/`);
  }
  getWar(warId: number) {
    return this.get<any>(`/wars/${warId}/`);
  }
  getSovereigntyCampaigns() {
    return this.getAll<any>(`/sovereignty/campaigns/`);
  }
  getSovereigntyStructures() {
    return this.getAll<any>(`/sovereignty/structures/`);
  }
  getFwStats() {
    return this.get<any>(`/fw/stats/`);
  }
  getFwLeaderboards() {
    return this.get<any>(`/fw/leaderboards/`);
  }
  getIncursions() {
    return this.getAll<any>(`/incursions/`);
  }

  // 行星工业
  getCharacterPlanets(characterId: number, token: string) {
    return this.getAll<any>(`/characters/${characterId}/planets/`, token);
  }
  getPlanetLayout(characterId: number, planetId: number, token: string) {
    return this.get<any>(`/characters/${characterId}/planets/${planetId}/`, token);
  }

  // 角色统计类
  getCharacterAttributes(characterId: number, token: string) {
    return this.get<any>(`/characters/${characterId}/attributes/`, token);
  }
  getCharacterCorporationHistory(characterId: number) {
    return this.getAll<any>(`/characters/${characterId}/corporationhistory/`);
  }
  getCharacterNotifications(characterId: number, token: string) {
    return this.getAll<any>(`/characters/${characterId}/notifications/`, token);
  }
  getCharacterFwStats(characterId: number, token: string) {
    return this.get<any>(`/characters/${characterId}/fw/stats/`, token);
  }
  getCharacterOpportunities(characterId: number, token: string) {
    return this.getAll<any>(`/characters/${characterId}/opportunities/`, token);
  }

  // 忠诚店 / Dogma
  getLoyaltyOffers(corporationId: number) {
    return this.getAll<any>(`/loyalty/stores/${corporationId}/offers/`);
  }
  getDogmaAttributes() {
    return this.getAll<any>(`/dogma/attributes/`);
  }
  getDogmaAttribute(id: number) {
    return this.get<any>(`/dogma/attributes/${id}/`);
  }
  getDogmaEffects() {
    return this.getAll<any>(`/dogma/effects/`);
  }
  getDogmaEffect(id: number) {
    return this.get<any>(`/dogma/effects/${id}/`);
  }

  // 钱包交易明细（角色 + 军团）
  getCharacterWalletTransactions(characterId: number, token: string) {
    return this.getAll<any>(`/characters/${characterId}/wallet/transactions/`, token);
  }
  getCorpWalletTransactions(corporationId: number, division: number, token: string) {
    return this.getAll<any>(`/corporations/${corporationId}/wallets/${division}/transactions/`, token);
  }

  // UI 交互（写操作，需谨慎授权）
  setAutopilotWaypoint(token: string, body: any) {
    return this.post<any>(`/ui/autopilot/waypoint/`, body, token);
  }
  openWindow(token: string, window: 'information' | 'contract' | 'marketdetails' | 'newmail', body: any) {
    return this.post<any>(`/ui/openwindow/${window}/`, body, token);
  }
}
