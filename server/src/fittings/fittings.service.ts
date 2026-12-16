import { BadRequestException, ForbiddenException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, Repository } from 'typeorm';
import { AuthUser } from '../common/decorators/current-user.decorator';
import { AuthService } from '../auth/auth.service';
import { EsiService } from '../esi/esi.service';
import { CorpAccessService } from '../access/corp-access.service';
import { EveAccount, Fitting, UniverseType } from '../common/entities';

const FITTINGS_SCOPE = 'esi-fittings.read_fittings.v1';

export interface FittingView {
  id: number;
  characterId: number;
  characterName: string | null;
  fittingId: number;
  name: string;
  shipTypeId: number;
  shipTypeName: string | null;
  items: Array<{ flag: number; quantity: number; typeId: number; name: string }>;
  syncedAt: Date;
}

@Injectable()
export class FittingsService {
  private readonly logger = new Logger(FittingsService.name);

  constructor(
    @InjectRepository(Fitting) private readonly repo: Repository<Fitting>,
    @InjectRepository(EveAccount) private readonly accounts: Repository<EveAccount>,
    @InjectRepository(UniverseType) private readonly types: Repository<UniverseType>,
    private readonly esi: EsiService,
    private readonly auth: AuthService,
    private readonly access: CorpAccessService,
  ) {}

  private isPrivileged(actor: AuthUser) { return this.access.isPlatformPrivileged(actor.role); }
  private ownsAccount(a: EveAccount, actor: AuthUser) {
    return a.user?.id === actor.sub || a.platformUser?.id === actor.sub;
  }
  private hasScope(a: EveAccount, scope: string) {
    return new Set((a.scopes || '').split(/[\s,]+/).filter(Boolean)).has(scope);
  }

  /** token 失效刷新并重试一次 */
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

  /** 同步某角色的配装（需 esi-fittings.read_fittings.v1） */
  async syncCharacter(accountId: number, actor: AuthUser) {
    const account = await this.accounts.findOne({ where: { id: accountId }, relations: ['user', 'platformUser'] });
    if (!account) throw new NotFoundException('角色不存在');
    if (!this.isPrivileged(actor) && !this.ownsAccount(account, actor)) {
      throw new ForbiddenException('无权同步该角色的配装');
    }
    if (!this.hasScope(account, FITTINGS_SCOPE)) {
      throw new BadRequestException('该角色未授权「角色配装」只读权限，请重新授权后重试');
    }
    const raw = await this.withToken(account, (t) => this.esi.getCharacterFittings(account.characterId, t));
    // 解析所有 typeId 用于补名
    const typeIds = new Set<number>();
    for (const f of raw || []) {
      if (f.ship_type_id) typeIds.add(Number(f.ship_type_id));
      for (const it of f.items || []) if (it.type_id) typeIds.add(Number(it.type_id));
    }
    const nameMap = await this.resolveNames([...typeIds]);

    let saved = 0;
    for (const f of raw || []) {
      const fittingId = Number(f.fitting_id);
      if (!fittingId) continue;
      const items = (f.items || []).map((it: any) => ({
        flag: Number(it.flag) || 0,
        quantity: Number(it.quantity) || 1,
        typeId: Number(it.type_id),
        name: nameMap.get(Number(it.type_id)) || `#${it.type_id}`,
      }));
      const shipTypeId = Number(f.ship_type_id) || 0;
      let row = await this.repo.findOne({ where: { characterId: account.characterId, fittingId } });
      if (!row) row = this.repo.create({ characterId: account.characterId, fittingId });
      row.name = f.name || `配装 ${fittingId}`;
      row.shipTypeId = shipTypeId;
      row.shipTypeName = nameMap.get(shipTypeId) || null;
      row.characterName = account.characterName || null;
      row.itemsJson = JSON.stringify(items);
      await this.repo.save(row);
      saved++;
    }
    return { characterId: account.characterId, found: (raw || []).length, saved };
  }

  private async resolveNames(typeIds: number[]): Promise<Map<number, string>> {
    if (!typeIds.length) return new Map();
    const rows = await this.types.find({ where: { typeId: In(typeIds) }, select: ['typeId', 'name'] });
    return new Map(rows.map((r) => [r.typeId, r.name]));
  }

  /** 列出当前用户可见的配装 */
  async list(actor: AuthUser, characterId?: number): Promise<FittingView[]> {
    let where: any = {};
    if (!this.isPrivileged(actor)) {
      const visible = await this.auth.visibleCharacterIds(actor.sub);
      if (!visible.length) return [];
      where.characterId = In(characterId && visible.includes(characterId) ? [characterId] : visible);
    } else if (characterId) {
      where.characterId = characterId;
    }
    const rows = await this.repo.find({ where, order: { characterName: 'ASC', name: 'ASC' } });
    return rows.map((r) => this.toView(r));
  }

  /** 配装详情（含权限校验） */
  async detail(id: number, actor: AuthUser): Promise<FittingView> {
    const row = await this.repo.findOne({ where: { id } });
    if (!row) throw new NotFoundException('配装不存在');
    if (!this.isPrivileged(actor)) {
      const visible = await this.auth.visibleCharacterIds(actor.sub);
      if (!visible.includes(row.characterId)) throw new ForbiddenException('无权查看该配装');
    }
    return this.toView(row);
  }

  private toView(r: Fitting): FittingView {
    let items: any[] = [];
    try { items = r.itemsJson ? JSON.parse(r.itemsJson) : []; } catch { items = []; }
    return {
      id: r.id, characterId: r.characterId, characterName: r.characterName,
      fittingId: r.fittingId, name: r.name, shipTypeId: r.shipTypeId,
      shipTypeName: r.shipTypeName, items, syncedAt: r.syncedAt,
    };
  }
}
