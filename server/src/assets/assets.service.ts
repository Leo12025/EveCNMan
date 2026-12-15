import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, Repository, SelectQueryBuilder } from 'typeorm';
import { AssetLog } from './asset-log.entity';
import { MaterialNeed } from './material-need.entity';
import { Asset } from '../common/entities/asset.entity';
import { EveAccount, Organization } from '../common/entities';
import { AuthService } from '../auth/auth.service';
import { AccessActor, ActorScope, CorpAccessService } from '../access/corp-access.service';

@Injectable()
export class AssetsService {
  constructor(
    @InjectRepository(Asset) private readonly assets: Repository<Asset>,
    @InjectRepository(AssetLog) private readonly logs: Repository<AssetLog>,
    @InjectRepository(MaterialNeed) private readonly needs: Repository<MaterialNeed>,
    @InjectRepository(EveAccount) private readonly accounts: Repository<EveAccount>,
    @InjectRepository(Organization) private readonly orgs: Repository<Organization>,
    private readonly auth: AuthService,
    private readonly access?: CorpAccessService,
  ) {}

  private async scopeOf(actor?: AccessActor): Promise<ActorScope | undefined> {
    return actor ? this.access.scopeFor(actor) : undefined;
  }

  /** 资产表 ownerType 区分角色/军团归属，按统一可见范围分别收口 ownerId */
  private applyAssetOwnerScope<T>(qb: SelectQueryBuilder<T>, scope: ActorScope, alias = 'a'): void {
    if (scope.unrestricted) return;
    const parts: string[] = [];
    const params: Record<string, unknown> = {};
    if (scope.characterIds.length) {
      parts.push(`(${alias}.ownerType = 'character' AND ${alias}.ownerId IN (:...visibleCharacterIds))`);
      params.visibleCharacterIds = scope.characterIds;
    }
    if (scope.orgIds.length) {
      parts.push(`(${alias}.ownerType = 'corporation' AND ${alias}.ownerId IN (:...visibleOrgIds))`);
      params.visibleOrgIds = scope.orgIds;
    }
    qb.andWhere(parts.length ? `(${parts.join(' OR ')})` : '1 = 0', params);
  }

  // ---------- 资产盘点 ----------
  /** 资产列表（按 owner/typeId 过滤 + 搜索 + 分页） */
  async list(query: { ownerType?: string; ownerId?: number; typeId?: number; search?: string; page?: number; pageSize?: number }, actor?: AccessActor) {
    const qb = this.assets.createQueryBuilder('a').orderBy('a.estimatedValue', 'DESC');
    const scope = await this.scopeOf(actor);
    if (scope) this.applyAssetOwnerScope(qb, scope);
    if (query.ownerType) qb.andWhere('a.ownerType = :t', { t: query.ownerType });
    if (query.ownerId) qb.andWhere('a.ownerId = :o', { o: query.ownerId });
    if (query.typeId) qb.andWhere('a.typeId = :tid', { tid: query.typeId });
    if (query.search) qb.andWhere('a.typeName LIKE :s', { s: `%${query.search}%` });
    const page = Math.max(1, query.page || 1);
    const pageSize = Math.min(200, Math.max(1, query.pageSize || 20));
    qb.skip((page - 1) * pageSize).take(pageSize);
    const [items, total] = await qb.getManyAndCount();
    return { items, total, page, pageSize };
  }

  /** 个人资产：限定当前身份可见角色，支持角色/关键词/typeId 筛选，同时返回汇总 */
  async myAssets(userId: number, query: { characterId?: number; search?: string; typeId?: number; page?: number; pageSize?: number }) {
    const visible = await this.auth.visibleCharacterIds(userId);
    const ids = query.characterId ? (visible.includes(query.characterId) ? [query.characterId] : []) : visible;
    const page = Math.max(1, Number(query.page) || 1);
    const pageSize = Math.min(200, Math.max(1, Number(query.pageSize) || 20));
    if (!ids.length) return { items: [], total: 0, page, pageSize, summary: this.emptySummary() };

    const qb = this.assets.createQueryBuilder('a')
      .where('a.ownerType = :ot', { ot: 'character' })
      .andWhere('a.ownerId IN (:...ids)', { ids })
      .orderBy('a.estimatedValue', 'DESC');
    if (query.search) qb.andWhere('a.typeName LIKE :s', { s: `%${query.search}%` });
    if (query.typeId) qb.andWhere('a.typeId = :tid', { tid: query.typeId });
    const [items, total] = await qb.clone().skip((page - 1) * pageSize).take(pageSize).getManyAndCount();

    const sum = this.assets.createQueryBuilder('a')
      .where('a.ownerType = :ot', { ot: 'character' })
      .andWhere('a.ownerId IN (:...ids)', { ids });
    if (query.search) sum.andWhere('a.typeName LIKE :s', { s: `%${query.search}%` });
    if (query.typeId) sum.andWhere('a.typeId = :tid', { tid: query.typeId });
    const [count, valueRow, typeRow, byLocation, byType] = await Promise.all([
      sum.clone().getCount(),
      sum.clone().select('COALESCE(SUM(a.estimatedValue),0)', 'v').getRawOne(),
      sum.clone().select('COUNT(DISTINCT a.typeId)', 'c').getRawOne(),
      sum.clone().select("COALESCE(a.locationName, '未知')", 'location')
        .addSelect('COUNT(*)', 'count').addSelect('SUM(a.estimatedValue)', 'value')
        .groupBy('a.locationName').orderBy('value', 'DESC').limit(10).getRawMany(),
      sum.clone().select('a.typeName', 'type')
        .addSelect('SUM(a.quantity)', 'quantity').addSelect('SUM(a.estimatedValue)', 'value')
        .groupBy('a.typeName').orderBy('value', 'DESC').limit(10).getRawMany(),
    ]);
    return {
      items, total, page, pageSize,
      summary: {
        totalValue: Number(valueRow?.v || 0), count, typeCount: Number(typeRow?.c || 0),
        byLocation: byLocation.map((r: any) => ({ location: r.location, count: Number(r.count), value: Number(r.value || 0) })),
        byType: byType.map((r: any) => ({ type: r.type, quantity: Number(r.quantity || 0), value: Number(r.value || 0) })),
      },
    };
  }

  private emptySummary() {
    return { totalValue: 0, count: 0, typeCount: 0, byLocation: [], byType: [] };
  }

  /** 物品持有者：个人资产收口到可见角色，军团资产沿用现有口径；按 owner 聚合 */
  async holders(userId: number, query: { typeId: number; ownerType?: string; page?: number; pageSize?: number }) {
    const visible = await this.auth.visibleCharacterIds(userId);
    const ids = visible.length ? visible : [0];
    const qb = this.assets.createQueryBuilder('a')
      .select('a.ownerType', 'ownerType')
      .addSelect('a.ownerId', 'ownerId')
      .addSelect('SUM(a.quantity)', 'quantity')
      .addSelect('SUM(a.estimatedValue)', 'value')
      .addSelect('COUNT(*)', 'itemCount')
      .where('a.typeId = :tid', { tid: query.typeId });
    if (query.ownerType === 'character') {
      qb.andWhere('a.ownerType = :ot', { ot: 'character' }).andWhere('a.ownerId IN (:...ids)', { ids });
    } else if (query.ownerType === 'corporation') {
      qb.andWhere('a.ownerType = :ot', { ot: 'corporation' });
    } else {
      qb.andWhere('((a.ownerType = :ct AND a.ownerId IN (:...ids)) OR a.ownerType = :co)', { ct: 'character', ids, co: 'corporation' });
    }
    qb.groupBy('a.ownerType').addGroupBy('a.ownerId').orderBy('value', 'DESC');
    const rows = await qb.getRawMany();
    const charIds = rows.filter((r) => r.ownerType === 'character').map((r) => Number(r.ownerId));
    const orgIds = rows.filter((r) => r.ownerType === 'corporation').map((r) => Number(r.ownerId));
    const [chars, orgs] = await Promise.all([
      charIds.length ? this.accounts.find({ where: { characterId: In(charIds) }, select: ['characterId', 'characterName'] }) : Promise.resolve([]),
      orgIds.length ? this.orgs.find({ where: { id: In(orgIds) }, select: ['id', 'name'] }) : Promise.resolve([]),
    ]);
    const charMap = new Map(chars.map((c) => [c.characterId, c.characterName]));
    const orgMap = new Map(orgs.map((o) => [o.id, o.name]));
    const all = rows.map((r) => ({
      ownerType: r.ownerType,
      ownerId: Number(r.ownerId),
      ownerName: r.ownerType === 'character'
        ? (charMap.get(Number(r.ownerId)) || `#${r.ownerId}`)
        : (orgMap.get(Number(r.ownerId)) || `#${r.ownerId}`),
      quantity: Number(r.quantity || 0), value: Number(r.value || 0), itemCount: Number(r.itemCount || 0),
    }));
    const page = Math.max(1, Number(query.page) || 1);
    const pageSize = Math.min(200, Math.max(1, Number(query.pageSize) || 20));
    return { items: all.slice((page - 1) * pageSize, page * pageSize), total: all.length, page, pageSize };
  }

  /** 资产汇总 */
  async summary(query: { ownerType?: string; ownerId?: number }, actor?: AccessActor) {
    const qb = this.assets.createQueryBuilder('a');
    const scope = await this.scopeOf(actor);
    if (scope) this.applyAssetOwnerScope(qb, scope);
    if (query.ownerType) qb.andWhere('a.ownerType = :t', { t: query.ownerType });
    if (query.ownerId) qb.andWhere('a.ownerId = :o', { o: query.ownerId });

    const total = await qb.clone().getCount();
    const valueRow = await qb
      .clone()
      .select('COALESCE(SUM(a.estimatedValue),0)', 'v')
      .getRawOne();
    const totalValue = Number(valueRow?.v || 0);
    const typeCount = await qb.clone().select('COUNT(DISTINCT a.typeId)', 'c').getRawOne();
    const byLocation = await qb
      .clone()
      .select("COALESCE(a.locationName, '未知')", 'location')
      .addSelect('COUNT(*)', 'count')
      .addSelect('SUM(a.estimatedValue)', 'value')
      .groupBy('a.locationName')
      .orderBy('value', 'DESC')
      .getRawMany();
    const byType = await qb
      .clone()
      .select('a.typeName', 'type')
      .addSelect('SUM(a.quantity)', 'quantity')
      .addSelect('SUM(a.estimatedValue)', 'value')
      .groupBy('a.typeName')
      .orderBy('value', 'DESC')
      .limit(10)
      .getRawMany();

    return {
      totalValue,
      count: total,
      typeCount: Number(typeCount?.c || 0),
      byLocation: byLocation.map((r: any) => ({ location: r.location, count: Number(r.count), value: Number(r.value || 0) })),
      byType: byType.map((r: any) => ({ type: r.type, quantity: Number(r.quantity || 0), value: Number(r.value || 0) })),
    };
  }

  /** 蓝图库：BPO/BPC 清单（服务端分页） */
  async blueprints(query: { ownerType?: string; ownerId?: number; search?: string; page?: number; pageSize?: number }, actor?: AccessActor) {
    const qb = this.assets.createQueryBuilder('a').where('a.isBlueprint = :b', { b: true }).orderBy('a.typeName', 'ASC');
    const scope = await this.scopeOf(actor);
    if (scope) this.applyAssetOwnerScope(qb, scope);
    if (query.ownerType) qb.andWhere('a.ownerType = :t', { t: query.ownerType });
    if (query.ownerId) qb.andWhere('a.ownerId = :o', { o: query.ownerId });
    if (query.search) qb.andWhere('a.typeName LIKE :s', { s: `%${query.search}%` });
    const page = Math.max(1, query.page || 1);
    const pageSize = Math.min(200, Math.max(1, query.pageSize || 20));
    qb.skip((page - 1) * pageSize).take(pageSize);
    return qb.getManyAndCount().then(([items, total]) => ({ items, total, page, pageSize }));
  }

  // ---------- 资产变动流水 ----------
  async logTake(dto: { orgType: string; orgId: number; itemId: number; typeId: number; typeName?: string; quantity?: number; actorCharacterId?: number; actorName?: string; toLocation?: string; note?: string }, actor?: AccessActor) {
    if (actor) await this.access.assertCan(actor, Number(dto.orgId), 'asset:view');
    return this.logs.save(this.logs.create({ ...dto, quantity: dto.quantity ?? 1, action: 'take', source: 'manual' }));
  }

  async listLogs(query: { orgId?: number; action?: string; page?: number; pageSize?: number }, actor?: AccessActor) {
    const qb = this.logs.createQueryBuilder('l').orderBy('l.createdAt', 'DESC');
    const scope = await this.scopeOf(actor);
    if (scope) this.access.applyOrgColumnScope(qb, scope, 'l.orgId');
    if (query.orgId) qb.andWhere('l.orgId = :o', { o: query.orgId });
    if (query.action) qb.andWhere('l.action = :a', { a: query.action });
    const page = query.page || 1;
    const pageSize = query.pageSize || 50;
    qb.skip((page - 1) * pageSize).take(pageSize);
    return qb.getManyAndCount().then(([items, total]) => ({ items, total, page, pageSize }));
  }

  // ---------- 材料缺口 ----------
  async upsertNeed(dto: { orgId: number; orgType: string; typeId: number; typeName?: string; target?: number; threshold?: number; source?: string }, actor?: AccessActor) {
    if (actor) await this.access.assertCan(actor, Number(dto.orgId), 'asset:view');
    return this.needs.save(this.needs.create(dto));
  }

  async listNeeds(orgId: number, actor?: AccessActor) {
    const qb = this.needs.createQueryBuilder('n').where('n.orgId = :o', { o: orgId });
    const scope = await this.scopeOf(actor);
    if (scope) this.access.applyOrgColumnScope(qb, scope, 'n.orgId');
    return qb.getMany();
  }

  /** 计算缺口：对比当前库存与阈值，返回预警列表 */
  async gapReport(orgId: number, actor?: AccessActor) {
    const scope = await this.scopeOf(actor);
    const needsQb = this.needs.createQueryBuilder('n').where('n.orgId = :o', { o: orgId });
    if (scope) this.access.applyOrgColumnScope(needsQb, scope, 'n.orgId');
    const needs = await needsQb.getMany();
    const ids = needs.map((n) => n.typeId);
    if (!ids.length) return [];
    const stockQb = this.assets
      .createQueryBuilder('a')
      .select('a.typeId', 'typeId')
      .addSelect('SUM(a.quantity)', 'qty')
      .where('a.ownerType = :t AND a.ownerId = :o AND a.typeId IN (:...ids)', { t: 'corporation', o: orgId, ids })
      .groupBy('a.typeId');
    if (scope) this.access.applyOrgColumnScope(stockQb, scope, 'a.ownerId');
    const rows = await stockQb.getRawMany();
    const stock: Record<number, number> = {};
    rows.forEach((r) => (stock[r.typeId] = Number(r.qty)));
    return needs.map((n) => {
      const have = stock[n.typeId] || 0;
      return { typeId: n.typeId, typeName: n.typeName, target: n.target, threshold: n.threshold, have, gap: Math.max(0, n.target - have), shortage: have < n.threshold };
    });
  }

  async removeNeed(id: number, actor?: AccessActor) {
    const need = await this.needs.findOne({ where: { id } });
    if (need && actor) await this.access.assertCan(actor, need.orgId, 'asset:view');
    return this.needs.delete(id);
  }
}
