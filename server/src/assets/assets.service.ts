import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, Repository } from 'typeorm';
import { AssetLog } from './asset-log.entity';
import { MaterialNeed } from './material-need.entity';
import { Asset } from '../common/entities/asset.entity';
import { EveAccount, Organization } from '../common/entities';
import { AuthService } from '../auth/auth.service';

@Injectable()
export class AssetsService {
  constructor(
    @InjectRepository(Asset) private readonly assets: Repository<Asset>,
    @InjectRepository(AssetLog) private readonly logs: Repository<AssetLog>,
    @InjectRepository(MaterialNeed) private readonly needs: Repository<MaterialNeed>,
    @InjectRepository(EveAccount) private readonly accounts: Repository<EveAccount>,
    @InjectRepository(Organization) private readonly orgs: Repository<Organization>,
    private readonly auth: AuthService,
  ) {}

  // ---------- 资产盘点 ----------
  /** 资产列表（按 owner/typeId 过滤 + 搜索 + 分页） */
  async list(query: { ownerType?: string; ownerId?: number; typeId?: number; search?: string; page?: number; pageSize?: number }) {
    const qb = this.assets.createQueryBuilder('a').orderBy('a.estimatedValue', 'DESC');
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

  /** 汇总：总价值/条目数/种类/位置分布/物品 Top */
  async summary(query: { ownerType?: string; ownerId?: number }) {
    const qb = this.assets.createQueryBuilder('a');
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
      byLocation: byLocation.map((r) => ({ location: r.location, count: Number(r.count), value: Number(r.value || 0) })),
      byType: byType.map((r) => ({ type: r.type, quantity: Number(r.quantity || 0), value: Number(r.value || 0) })),
    };
  }

  /** 蓝图库：BPO/BPC 清单（服务端分页） */
  blueprints(query: { ownerType?: string; ownerId?: number; search?: string; page?: number; pageSize?: number }) {
    const qb = this.assets.createQueryBuilder('a').where('a.isBlueprint = :b', { b: true }).orderBy('a.typeName', 'ASC');
    if (query.ownerType) qb.andWhere('a.ownerType = :t', { t: query.ownerType });
    if (query.ownerId) qb.andWhere('a.ownerId = :o', { o: query.ownerId });
    if (query.search) qb.andWhere('a.typeName LIKE :s', { s: `%${query.search}%` });
    const page = Math.max(1, query.page || 1);
    const pageSize = Math.min(200, Math.max(1, query.pageSize || 20));
    qb.skip((page - 1) * pageSize).take(pageSize);
    return qb.getManyAndCount().then(([items, total]) => ({ items, total, page, pageSize }));
  }

  // ---------- 资产变动流水 ----------
  logTake(dto: { orgType: string; orgId: number; itemId: number; typeId: number; typeName?: string; quantity?: number; actorCharacterId?: number; actorName?: string; toLocation?: string; note?: string }) {
    return this.logs.save(this.logs.create({ ...dto, quantity: dto.quantity ?? 1, action: 'take', source: 'manual' }));
  }

  listLogs(query: { orgId?: number; action?: string; page?: number; pageSize?: number }) {
    const qb = this.logs.createQueryBuilder('l').orderBy('l.createdAt', 'DESC');
    if (query.orgId) qb.andWhere('l.orgId = :o', { o: query.orgId });
    if (query.action) qb.andWhere('l.action = :a', { a: query.action });
    const page = query.page || 1;
    const pageSize = query.pageSize || 50;
    qb.skip((page - 1) * pageSize).take(pageSize);
    return qb.getManyAndCount().then(([items, total]) => ({ items, total, page, pageSize }));
  }

  // ---------- 材料缺口 ----------
  upsertNeed(dto: { orgId: number; orgType: string; typeId: number; typeName?: string; target?: number; threshold?: number; source?: string }) {
    return this.needs.save(this.needs.create(dto));
  }

  listNeeds(orgId: number) {
    return this.needs.find({ where: { orgId } });
  }

  /** 计算缺口：对比当前库存与阈值，返回预警列表 */
  async gapReport(orgId: number) {
    const needs = await this.needs.find({ where: { orgId } });
    const ids = needs.map((n) => n.typeId);
    if (!ids.length) return [];
    const rows = await this.assets
      .createQueryBuilder('a')
      .select('a.typeId', 'typeId')
      .addSelect('SUM(a.quantity)', 'qty')
      .where('a.ownerType = :t AND a.ownerId = :o AND a.typeId IN (:...ids)', { t: 'corporation', o: orgId, ids })
      .groupBy('a.typeId')
      .getRawMany();
    const stock: Record<number, number> = {};
    rows.forEach((r) => (stock[r.typeId] = Number(r.qty)));
    return needs.map((n) => {
      const have = stock[n.typeId] || 0;
      return { typeId: n.typeId, typeName: n.typeName, target: n.target, threshold: n.threshold, have, gap: Math.max(0, n.target - have), shortage: have < n.threshold };
    });
  }

  removeNeed(id: number) {
    return this.needs.delete(id);
  }
}
