import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { EsiService, TokenPair } from './esi.service';
import { refreshFailureException } from './esi-auth-error';
import { EveAccount } from '../common/entities/eve-account.entity';
import { EveAccountToken } from '../common/entities/eve-account-token.entity';

/**
 * 统一 token 服务：ESI access_token 的刷新唯一入口。
 *
 * 国服 personal/corp 共用一枚 refresh_token 且刷新后会轮换，
 * 历史上 13 处各自刷新、只回写其中一张表，导致：
 * - 并发刷新同一枚 refresh_token → invalid_grant「假失效」
 * - 镜像表(eve_accounts)与独立行(eve_account_tokens)状态不一致
 *
 * 本服务保证：
 * - 按 accountId 串行化刷新（in-flight 合并），避免同一 refresh_token 被并发使用
 * - 刷新成功后同时回写全部 active 独立行 + accounts 镜像（scope 取并集、corp 优先）
 * - 刷新前从 DB 重读最新 refresh_token，永远用轮换后的新值
 */
@Injectable()
export class EsiTokenService {
  private readonly logger = new Logger(EsiTokenService.name);
  /** 同一账号的刷新串行队列：key=accountId，value=排队尾 Promise */
  private readonly chains = new Map<number, Promise<unknown>>();

  constructor(
    private readonly esi: EsiService,
    @InjectRepository(EveAccount) private readonly accounts: Repository<EveAccount>,
    @InjectRepository(EveAccountToken) private readonly tokens: Repository<EveAccountToken>,
  ) {}

  /** 把同一账号的操作串成链，返回该操作结果；异常不影响后续排队项 */
  private serialize<T>(accountId: number, task: () => Promise<T>): Promise<T> {
    const prev = this.chains.get(accountId) ?? Promise.resolve();
    const next = prev.catch(() => undefined).then(task);
    const tail = next.catch(() => undefined);
    this.chains.set(accountId, tail);
    tail.then(() => {
      if (this.chains.get(accountId) === tail) this.chains.delete(accountId);
    });
    return next;
  }

  /**
   * 取可用 access token。优先使用仍在有效期（留 60s 余量）的独立行或镜像 token，
   * 过期则串行刷新并把结果同步到两张表。
   */
  async getFreshToken(accountId: number, kind?: 'personal' | 'corp'): Promise<string> {
    return this.serialize(accountId, async () => {
      // 每次都从 DB 重读，拿到的是上一轮轮换后的最新 token
      const account = await this.accounts.findOne({ where: { id: accountId } });
      if (!account) throw new BadRequestException('角色不存在');
      const rows = await this.tokens.find({ where: { accountId, status: 'active' } });

      const now = Date.now();
      const fresh = (exp: Date | null | undefined, token: string | null | undefined) =>
        Boolean(token) && Boolean(exp) && new Date(exp as Date).getTime() - now > 60_000;

      // 有独立行：按 kind 选对应行，否则任选一行未过期的
      if (rows.length) {
        const target = (kind && rows.find((r) => r.kind === kind)) || rows[0];
        if (fresh(target.tokenExpiresAt, target.accessToken)) return target.accessToken!;
        return this.doRefresh(account, rows);
      }
      // 旧数据无独立行：用镜像
      if (fresh(account.tokenExpiresAt, account.accessToken)) return account.accessToken!;
      return this.doRefresh(account, []);
    });
  }

  /**
   * 刷新（供定时任务与各业务的 401/403 重试调用）。
   * 默认串行化后从 DB 重读最新 token 再 exchange，避免轮换竞争。
   * 若调用方传入的账号 token 已过期，但 DB 中已被并发刷新为有效值，直接复用，避免二次刷新浪费轮换额度。
   * 返回新 access token；刷新失败抛 BadRequestException/invalid_grant 由调用方处理。
   */
  async refresh(
    accountIdOrAccount: number | EveAccount,
    opts: { force?: boolean } = {},
  ): Promise<string> {
    const load = async () =>
      typeof accountIdOrAccount === 'number'
        ? await this.accounts.findOne({ where: { id: accountIdOrAccount } })
        : accountIdOrAccount;
    const account = await load();
    if (!account) throw new BadRequestException('角色不存在');
    return this.serialize(account.id, async () => {
      const freshAccount = await this.accounts.findOne({ where: { id: account.id } });
      if (!freshAccount) throw new BadRequestException('角色不存在');
      const rows = await this.tokens.find({ where: { accountId: account.id, status: 'active' } });
      const now = Date.now();
      const isFresh = (exp: Date | null | undefined, token: string | null | undefined) =>
        Boolean(token) && Boolean(exp) && new Date(exp as Date).getTime() - now > 60_000;

      if (!opts.force) {
        // 非强制场景：DB 已被并发请求刷新过则直接复用，避免同一枚轮换 token 被连续 exchange
        if (rows.length) {
          const target = rows.find((r) => r.kind === 'corp') ?? rows[0];
          if (isFresh(target.tokenExpiresAt, target.accessToken)) return target.accessToken!;
        } else if (isFresh(freshAccount.tokenExpiresAt, freshAccount.accessToken)) {
          return freshAccount.accessToken!;
        }
      }
      return this.doRefresh(freshAccount, rows);
    });
  }

  /** 真正的刷新：一次 exchange，双表回写 */
  private async doRefresh(account: EveAccount, rows: EveAccountToken[]): Promise<string> {
    const source = rows.find((r) => r.refreshToken)?.refreshToken || account.refreshToken;
    if (!source) throw refreshFailureException(new BadRequestException('无 refresh_token'), account.characterName);

    const pair: TokenPair = await this.esi.refreshAccessToken(source);
    const expiresAt = new Date(Date.now() + pair.expiresIn * 1000);

    if (rows.length) {
      const scopes = new Set<string>();
      for (const row of rows) {
        row.accessToken = pair.accessToken;
        if (pair.refreshToken) row.refreshToken = pair.refreshToken;
        row.tokenExpiresAt = expiresAt;
        if (pair.scopes) row.scopes = pair.scopes;
        for (const s of (row.scopes || '').split(/\s+/).filter(Boolean)) scopes.add(s);
        await this.tokens.save(row);
      }
      const preferred = rows.find((r) => r.kind === 'corp' && r.accessToken) ?? rows.find((r) => r.accessToken);
      account = this.accounts.merge(account, {
        scopes: scopes.size ? [...scopes].join(' ') : account.scopes,
        ...(preferred
          ? { accessToken: preferred.accessToken, refreshToken: preferred.refreshToken, tokenExpiresAt: preferred.tokenExpiresAt }
          : {}),
      });
    } else {
      account.accessToken = pair.accessToken;
      if (pair.refreshToken) account.refreshToken = pair.refreshToken;
      account.tokenExpiresAt = expiresAt;
      if (pair.scopes) account.scopes = pair.scopes;
    }
    await this.accounts.save(account);
    this.logger.log(`刷新 token 成功: ${account.characterName}`);
    return pair.accessToken;
  }
}
