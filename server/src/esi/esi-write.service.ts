import { ForbiddenException, Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { EsiService } from './esi.service';
import { EsiSyncService } from './esi.sync.service';
import { WRITE_FEATURES, isWriteFeature } from './write-features';
import { AuthUser } from '../common/decorators/current-user.decorator';
import { EsiWriteAudit, EsiWriteFlag, EveAccount, Membership } from '../common/entities';
import {
  BookmarkActionDto,
  CalendarActionDto,
  CancelOrderDto,
  CloneActionDto,
  ContactActionDto,
  ContractActionDto,
  FittingActionDto,
  FleetActionDto,
  MailActionDto,
  MoveAssetDto,
  SkillQueueActionDto,
  UiActionDto,
} from './dto/esi-write.dto';

@Injectable()
export class EsiWriteService {
  constructor(
    private readonly esi: EsiService,
    @InjectRepository(EsiWriteFlag) private readonly flags: Repository<EsiWriteFlag>,
    @InjectRepository(EsiWriteAudit) private readonly audits: Repository<EsiWriteAudit>,
    @InjectRepository(EveAccount) private readonly accounts: Repository<EveAccount>,
    @InjectRepository(Membership) private readonly memberships: Repository<Membership>,
    private readonly sync: EsiSyncService,
  ) {}

  /** 管理员：列出全部功能及开关状态 */
  async listFlags() {
    const rows = await this.flags.find();
    const map = new Map(rows.map((r) => [r.feature, r]));
    return WRITE_FEATURES.map((f) => ({
      ...f,
      enabled: map.get(f.key)?.enabled ?? false,
      updatedAt: map.get(f.key)?.updatedAt ?? null,
    }));
  }

  /** 管理员：切换功能开关（默认关闭，仅显式开启才生效） */
  async toggleFlag(feature: string, enabled: boolean, user: AuthUser) {
    if (!isWriteFeature(feature)) throw new ForbiddenException(`未知的 ESI 写功能：${feature}`);
    let row = await this.flags.findOne({ where: { feature } });
    if (!row) row = this.flags.create({ feature, enabled: false, updatedBy: user.sub });
    row.enabled = enabled;
    row.updatedBy = user.sub;
    await this.flags.save(row);
    return { feature, enabled, updatedBy: user.sub, updatedAt: row.updatedAt };
  }

  /** 管理员：查询写操作审计日志 */
  async listAudits(characterId?: number, limit = 50) {
    const qb = this.audits.createQueryBuilder('a');
    if (characterId) qb.andWhere('a.characterId = :characterId', { characterId });
    return qb.orderBy('a.createdAt', 'DESC').take(Math.min(Math.max(limit, 1), 200)).getMany();
  }

  private async writeAudit(
    user: AuthUser,
    account: EveAccount,
    feature: string,
    action: string,
    success: boolean,
    detail: unknown,
    error: string | null,
    durationMs: number,
  ) {
    await this.audits.save(
      this.audits.create({
        actorId: user?.sub ?? null,
        actorUsername: user?.username ?? null,
        actorRole: user?.role ?? null,
        characterId: account.characterId,
        feature,
        action,
        success,
        detail: detail ? JSON.stringify(detail).slice(0, 4000) : null,
        error,
        durationMs,
      }),
    );
  }

  /** token 失效自动刷新并重试一次 */
  private async withToken(account: EveAccount, fn: (token: string) => Promise<any>) {
    if (!account.accessToken) throw new Error('无 access_token，请重新授权');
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

  /** 统一执行入口：刷新 token + 写审计（成功与失败均记录） */
  private async execute<T>(
    user: AuthUser,
    account: EveAccount,
    feature: string,
    action: string,
    detail: unknown,
    fn: (token: string) => Promise<T>,
  ): Promise<T> {
    const start = Date.now();
    let error: string | null = null;
    try {
      const result = await this.withToken(account, fn);
      await this.writeAudit(user, account, feature, action, true, detail, null, Date.now() - start);
      return result;
    } catch (e: any) {
      error = e?.response?.data?.error || e?.message || String(e);
      await this.writeAudit(user, account, feature, action, false, detail, error, Date.now() - start);
      throw e;
    }
  }

  private async corporationId(account: EveAccount): Promise<number> {
    const m = await this.memberships.findOne({ where: { characterId: account.characterId } });
    if (!m?.orgId) throw new ForbiddenException('角色未加入任何组织，无法确定军团');
    return m.orgId;
  }

  // ---- 社交邮件 ----
  sendMail(user: AuthUser, account: EveAccount, dto: MailActionDto) {
    return this.execute(user, account, 'mail.send', 'send', dto, (token) =>
      this.esi.sendMail(account.characterId, token, {
        recipients: dto.recipients,
        subject: dto.subject,
        body: dto.body,
      }),
    );
  }

  organizeMail(user: AuthUser, account: EveAccount, dto: MailActionDto) {
    if (!dto.mailId) throw new ForbiddenException('缺少邮件 ID');
    const id = account.characterId;
    const feature = 'mail.organize';
    if (dto.action === 'delete') {
      return this.execute(user, account, feature, 'delete', dto, (token) => this.esi.delete(`/characters/${id}/mail/${dto.mailId}/`, token));
    }
    if (dto.action === 'read') {
      return this.execute(user, account, feature, 'read', dto, (token) => this.esi.getMailDetail(id, dto.mailId!, token));
    }
    return this.execute(user, account, feature, 'label', dto, (token) =>
      this.esi.put(`/characters/${id}/mail/${dto.mailId}/`, { labels: dto.labelIds ?? [] }, token),
    );
  }

  // ---- 日历 ----
  calendar(user: AuthUser, account: EveAccount, dto: CalendarActionDto) {
    const id = account.characterId;
    const feature = dto.action === 'respond' ? 'calendar.respond' : 'calendar.manage';
    if (dto.action === 'respond') {
      if (!dto.eventId || !dto.response) throw new ForbiddenException('缺少事件 ID 或响应结果');
      return this.execute(user, account, feature, dto.action, dto, (token) =>
        this.esi.respondCalendar(id, dto.eventId!, token, dto.response as any),
      );
    }
    if (dto.action === 'delete') {
      if (!dto.eventId) throw new ForbiddenException('缺少事件 ID');
      return this.execute(user, account, feature, dto.action, dto, (token) =>
        this.esi.delete(`/characters/${id}/calendar/${dto.eventId}/`, token),
      );
    }
    const body = {
      date: dto.date,
      duration: dto.duration,
      event_name: dto.title,
      description: dto.description,
    };
    if (dto.action === 'update') {
      if (!dto.eventId) throw new ForbiddenException('缺少事件 ID');
      return this.execute(user, account, feature, dto.action, dto, (token) =>
        this.esi.put(`/characters/${id}/calendar/${dto.eventId}/`, body, token),
      );
    }
    return this.execute(user, account, feature, dto.action, dto, (token) =>
      this.esi.post(`/characters/${id}/calendar/`, body, token),
    );
  }

  // ---- 客户端交互 ----
  ui(user: AuthUser, account: EveAccount, dto: UiActionDto) {
    if (dto.action === 'waypoint') {
      if (!dto.destinationId) throw new ForbiddenException('缺少目标星系 ID');
      return this.execute(user, account, 'ui.waypoint', dto.action, dto, (t) =>
        this.esi.setAutopilotWaypoint(t, {
          destination_id: dto.destinationId,
          clear_other_waypoints: dto.clearOtherWaypoints ?? true,
          add_to_beginning: dto.addToBeginning ?? false,
        }),
      );
    }
    const window = dto.window || 'information';
    const body: Record<string, number> = {};
    if (window === 'contract') body.contract_id = dto.targetId ?? 0;
    else body.type_id = dto.targetId ?? 0;
    return this.execute(user, account, 'ui.openWindow', dto.action, dto, (t) => this.esi.openWindow(t, window as any, body));
  }

  // ---- 联系人 ----
  contacts(user: AuthUser, account: EveAccount, dto: ContactActionDto) {
    const path = `/characters/${account.characterId}/contacts/`;
    const feature = 'contacts.write';
    if (dto.action === 'announcement') {
      return this.execute(user, account, feature, dto.action, dto, (token) =>
        this.esi.put(path, { message: dto.message ?? '' }, token),
      );
    }
    const body = { standing: dto.standing ?? 0, contact_ids: dto.contactIds ?? [] };
    if (dto.action === 'delete') {
      return this.execute(user, account, feature, dto.action, dto, (token) =>
        this.esi.deleteWithBody(path, { contact_ids: dto.contactIds ?? [] }, token),
      );
    }
    const method = dto.action === 'add' ? 'post' : 'put';
    return this.execute(user, account, feature, dto.action, dto, (token) => this.esi[method](path, body, token));
  }

  // ---- 书签 ----
  bookmarks(user: AuthUser, account: EveAccount, dto: BookmarkActionDto) {
    const id = account.characterId;
    if (dto.action === 'delete') {
      if (!dto.bookmarkId) throw new ForbiddenException('缺少书签 ID');
      return this.execute(user, account, 'bookmarks.write', dto.action, dto, (token) =>
        this.esi.delete(`/characters/${id}/bookmarks/${dto.bookmarkId}/`, token),
      );
    }
    if (!dto.folderId || !dto.locationId || !dto.name) throw new ForbiddenException('缺少文件夹、位置或名称');
    return this.execute(user, account, 'bookmarks.write', dto.action, dto, (token) =>
      this.esi.post(`/characters/${id}/bookmarks/${dto.folderId}/`, {
        name: dto.name,
        location_id: dto.locationId,
        note: dto.note ?? '',
      }, token),
    );
  }

  // ---- 配装 ----
  fittings(user: AuthUser, account: EveAccount, dto: FittingActionDto) {
    const id = account.characterId;
    if (dto.action === 'delete') {
      if (!dto.fittingId) throw new ForbiddenException('缺少配装 ID');
      return this.execute(user, account, 'fittings.write', dto.action, dto, (token) =>
        this.esi.delete(`/characters/${id}/fittings/${dto.fittingId}/`, token),
      );
    }
    if (!dto.shipTypeId || !dto.name) throw new ForbiddenException('缺少舰船类型或配装名称');
    return this.execute(user, account, 'fittings.write', dto.action, dto, (token) =>
      this.esi.post(`/characters/${id}/fittings/`, {
        name: dto.name,
        ship_type_id: dto.shipTypeId,
        items: (dto.items ?? []).map((i) => ({ flag: i.flag, quantity: i.quantity, type_id: i.type_id })),
      }, token),
    );
  }

  // ---- 市场挂单 ----
  async cancelOrder(user: AuthUser, account: EveAccount, dto: CancelOrderDto) {
    const ownerId = dto.ownerType === 'corporation' ? await this.corporationId(account) : account.characterId;
    const path = dto.ownerType === 'corporation'
      ? `/corporations/${ownerId}/orders/${dto.orderId}/`
      : `/characters/${ownerId}/orders/${dto.orderId}/`;
    return this.execute(user, account, 'orders.cancel', dto.ownerType, dto, (token) => this.esi.delete(path, token));
  }

  // ---- 合同 ----
  contracts(user: AuthUser, account: EveAccount, dto: ContractActionDto) {
    const path = `/characters/${account.characterId}/contracts/${dto.contractId}/${dto.action}/`;
    return this.execute(user, account, 'contracts.respond', dto.action, dto, (token) => this.esi.post(path, {}, token));
  }

  // ---- 技能队列 ----
  async skills(user: AuthUser, account: EveAccount, dto: SkillQueueActionDto) {
    const id = account.characterId;
    let result: any;
    if (dto.action === 'remove') {
      if (dto.queuePosition === undefined) throw new ForbiddenException('缺少队列位置');
      result = await this.execute(user, account, 'skills.queue', dto.action, dto, (token) =>
        this.esi.delete(`/characters/${id}/skillqueue/${dto.queuePosition}/`, token),
      );
    } else {
      if (!dto.skillId || !dto.level) throw new ForbiddenException('缺少技能 ID 或等级');
      const body: Record<string, number> = { skill_id: dto.skillId, level: dto.level };
      if (dto.queuePosition !== undefined) body.queue_position = dto.queuePosition;
      result = await this.execute(user, account, 'skills.queue', dto.action, dto, (token) =>
        this.esi.post(`/characters/${id}/skillqueue/`, body, token),
      );
    }
    await this.sync.refreshCharacterQueue(id).catch(() => undefined);
    return result;
  }

  // ---- 克隆 ----
  clones(user: AuthUser, account: EveAccount, dto: CloneActionDto) {
    const id = account.characterId;
    if (dto.action === 'activate') {
      if (!dto.cloneId) throw new ForbiddenException('缺少克隆 ID');
      return this.execute(user, account, 'clones.manage', dto.action, dto, (token) =>
        this.esi.post(`/characters/${id}/clone/`, { clone_id: dto.cloneId }, token),
      );
    }
    if (!dto.typeId) throw new ForbiddenException('缺少克隆类型 ID');
    return this.execute(user, account, 'clones.manage', dto.action, dto, (token) =>
      this.esi.post(`/characters/${id}/clones/`, { type_id: dto.typeId, name: dto.name ?? '' }, token),
    );
  }

  // ---- 舰队 ----
  fleet(user: AuthUser, account: EveAccount, dto: FleetActionDto) {
    const id = account.characterId;
    const feature = 'fleet.manage';
    const fleetId = dto.fleetId;
    switch (dto.action) {
      case 'create':
        return this.execute(user, account, feature, dto.action, dto, (token) =>
          this.esi.post(`/characters/${id}/fleet/`, {
            is_free_move: dto.isFreeMove ?? false,
            motd: dto.motd ?? '',
          }, token),
        );
      case 'disband':
        return this.execute(user, account, feature, dto.action, dto, (token) =>
          this.esi.delete(`/fleets/${fleetId}/`, token),
        );
      case 'invite':
        return this.execute(user, account, feature, dto.action, dto, (token) =>
          this.esi.post(`/fleets/${fleetId}/members/`, {
            character_id: dto.memberId,
            role: dto.role ?? 'squad_member',
            wing_id: dto.wingId,
            squad_id: dto.squadId,
          }, token),
        );
      case 'kick':
        return this.execute(user, account, feature, dto.action, dto, (token) =>
          this.esi.delete(`/fleets/${fleetId}/members/${dto.memberId}/`, token),
        );
      case 'setRole':
        return this.execute(user, account, feature, dto.action, dto, (token) =>
          this.esi.put(`/fleets/${fleetId}/members/${dto.memberId}/`, {
            role: dto.role ?? 'squad_member',
            wing_id: dto.wingId,
            squad_id: dto.squadId,
          }, token),
        );
      case 'update':
        return this.execute(user, account, feature, dto.action, dto, (token) =>
          this.esi.put(`/fleets/${fleetId}/`, { is_free_move: dto.isFreeMove ?? false, motd: dto.motd ?? '' }, token),
        );
      case 'addWing':
        return this.execute(user, account, feature, dto.action, dto, (token) =>
          this.esi.post(`/fleets/${fleetId}/wings/`, {}, token),
        );
      case 'deleteWing':
        return this.execute(user, account, feature, dto.action, dto, (token) =>
          this.esi.delete(`/fleets/${fleetId}/wings/${dto.wingId}/`, token),
        );
      case 'renameWing':
        return this.execute(user, account, feature, dto.action, dto, (token) =>
          this.esi.put(`/fleets/${fleetId}/wings/${dto.wingId}/`, { name: dto.name }, token),
        );
      case 'addSquad':
        return this.execute(user, account, feature, dto.action, dto, (token) =>
          this.esi.post(`/fleets/${fleetId}/wings/${dto.wingId}/squads/`, {}, token),
        );
      case 'deleteSquad':
        return this.execute(user, account, feature, dto.action, dto, (token) =>
          this.esi.delete(`/fleets/${fleetId}/squads/${dto.squadId}/`, token),
        );
      case 'renameSquad':
        return this.execute(user, account, feature, dto.action, dto, (token) =>
          this.esi.put(`/fleets/${fleetId}/squads/${dto.squadId}/`, { name: dto.name }, token),
        );
      default:
        throw new ForbiddenException(`不支持的舰队操作：${dto.action}`);
    }
  }

  // ---- 资产移动 ----
  async moveAsset(user: AuthUser, account: EveAccount, dto: MoveAssetDto) {
    const ownerId = dto.ownerType === 'corporation' ? await this.corporationId(account) : account.characterId;
    const path = dto.ownerType === 'corporation'
      ? `/corporations/${ownerId}/assets/move/`
      : `/characters/${ownerId}/assets/move/`;
    return this.execute(user, account, 'assets.move', dto.ownerType, dto, (token) =>
      this.esi.post(path, {
        item_id: dto.itemId,
        destination_flag: dto.destinationFlag,
        quantity: dto.quantity ?? 1,
      }, token),
    );
  }
}
