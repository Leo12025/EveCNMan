import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, Repository, SelectQueryBuilder } from 'typeorm';
import { AuthUser } from '../common/decorators/current-user.decorator';
import { CharacterSkill, CharacterSkillQueue } from '../common/entities/skill.entity';
import { EveAccount, Membership, UniverseGroup, UniverseCategory, UniverseType } from '../common/entities';
import { AuthService } from '../auth/auth.service';
import { EsiService } from '../esi/esi.service';
import { UniverseService } from '../universe/universe.service';

const SKILL_CATEGORY_ID = 16;

interface ActorScope {
  unrestricted: boolean;
  characterIds: number[];
  orgIds: number[];
}

@Injectable()
export class SkillsService {
  constructor(
    @InjectRepository(CharacterSkill) private readonly skills: Repository<CharacterSkill>,
    @InjectRepository(CharacterSkillQueue) private readonly queues: Repository<CharacterSkillQueue>,
    @InjectRepository(EveAccount) private readonly accounts: Repository<EveAccount>,
    @InjectRepository(Membership) private readonly memberships: Repository<Membership>,
    @InjectRepository(UniverseGroup) private readonly groups: Repository<UniverseGroup>,
    @InjectRepository(UniverseCategory) private readonly categories: Repository<UniverseCategory>,
    @InjectRepository(UniverseType) private readonly universeTypes: Repository<UniverseType>,
    private readonly auth: AuthService,
    private readonly esi: EsiService,
    private readonly universe: UniverseService,
  ) {}

  /** 可见范围：管理员全量；普通用户=自己角色 + 有军团授权组织的成员 */
  private async scopeFor(actor: AuthUser): Promise<ActorScope> {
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

  /** 可见角色 ID 列表；orgId 限定到指定组织成员 */
  private async visibleCharacters(actor: AuthUser, orgId?: number): Promise<number[]> {
    const scope = await this.scopeFor(actor);
    if (scope.unrestricted) {
      if (orgId) return (await this.memberships.find({ where: { orgId }, select: ['characterId'] })).map((m) => m.characterId);
      const [members, accounts] = await Promise.all([
        this.memberships.find({ select: ['characterId'] }),
        this.accounts.find({ select: ['characterId'] }),
      ]);
      return [...new Set([...members.map((m) => m.characterId), ...accounts.map((a) => a.characterId)])];
    }
    const ids = new Set<number>(scope.characterIds);
    if (scope.orgIds.length) {
      const rows = await this.memberships.find({ where: scope.orgIds.map((id) => ({ orgId: id })), select: ['characterId'] });
      rows.forEach((m) => ids.add(m.characterId));
    }
    if (orgId) {
      const rows = await this.memberships.find({ where: { orgId }, select: ['characterId'] });
      const allowed = new Set(rows.map((m) => m.characterId));
      return [...ids].filter((id) => allowed.has(id));
    }
    return [...ids];
  }

  private applySkillFilter(
    qb: SelectQueryBuilder<CharacterSkill>,
    query: { q?: string; groupId?: number; categoryId?: number; level?: number; skillId?: number },
  ) {
    if (query.q) qb.andWhere('lower(s.name) LIKE lower(:kw)', { kw: `%${query.q}%` });
    if (query.groupId) qb.andWhere('s.groupId = :gid', { gid: query.groupId });
    if (query.categoryId) qb.andWhere('s.categoryId = :cid', { cid: query.categoryId });
    if (query.level) qb.andWhere('s.trainedLevel = :lv', { lv: query.level });
    if (query.skillId) qb.andWhere('s.skillId = :sid', { sid: query.skillId });
  }

  /** 个人技能：可见角色范围内按角色/关键词/分组/类别/等级筛选 */
  async mySkills(
    actor: AuthUser,
    query: { characterId?: number; q?: string; groupId?: number; categoryId?: number; level?: number; page?: number; pageSize?: number },
  ) {
    const visible = await this.visibleCharacters(actor);
    const ids = query.characterId ? (visible.includes(query.characterId) ? [query.characterId] : []) : visible;
    const page = Math.max(1, Number(query.page) || 1);
    const pageSize = Math.min(200, Math.max(1, Number(query.pageSize) || 50));
    if (!ids.length) return { items: [], total: 0, page, pageSize, stats: this.emptyStats() };

    const qb = this.skills.createQueryBuilder('s').where('s.characterId IN (:...ids)', { ids });
    this.applySkillFilter(qb, query);
    qb.orderBy('s.trainedLevel', 'DESC').addOrderBy('s.skillpoints', 'DESC');
    const [rawItems, total] = await qb.clone().skip((page - 1) * pageSize).take(pageSize).getManyAndCount();
    const items = await this.attachNames(rawItems);

    const sum = this.skills.createQueryBuilder('s').where('s.characterId IN (:...ids)', { ids });
    this.applySkillFilter(sum, query);
    const [count, spRow, avgRow, byGroup, byCategory] = await Promise.all([
      sum.clone().getCount(),
      sum.clone().select('COALESCE(SUM(s.skillpoints),0)', 'v').getRawOne(),
      sum.clone().select('COALESCE(AVG(s.trainedLevel),0)', 'a').getRawOne(),
      sum.clone().select('s.groupId', 'groupId').addSelect('s.name', 'name')
        .addSelect('COUNT(*)', 'count').groupBy('s.groupId').addGroupBy('s.name')
        .orderBy('count', 'DESC').limit(10).getRawMany(),
      sum.clone().select('s.categoryId', 'categoryId').addSelect('COUNT(*)', 'count')
        .groupBy('s.categoryId').orderBy('count', 'DESC').getRawMany(),
    ]);
    return {
      items, total, page, pageSize,
      stats: {
        skillCount: count,
        totalSp: Number(spRow?.v || 0),
        avgLevel: Number(avgRow?.a || 0),
        byGroup: await this.nameGroups(byGroup.map((r: any) => ({ groupId: r.groupId, count: Number(r.count) }))),
        byCategory: byCategory.map((r: any) => ({ categoryId: r.categoryId, count: Number(r.count) })),
      },
    };
  }

  private emptyStats() {
    return { skillCount: 0, totalSp: 0, avgLevel: 0, byGroup: [], byCategory: [] };
  }

  /** 技能所属分类：category 16 下的 group，按中文名排序，附技能数量 */
  async listSkillGroups() {
    const groups = await this.groups.find({ where: { categoryId: SKILL_CATEGORY_ID }, order: { name: 'ASC' } });
    const groupIds = groups.map((g) => g.groupId);
    const counts = groupIds.length
      ? await this.universeTypes.createQueryBuilder('t')
          .select('t.groupId', 'groupId')
          .addSelect('COUNT(*)', 'count')
          .where('t.groupId IN (:...ids)', { ids: groupIds })
          .groupBy('t.groupId')
          .getRawMany()
      : [];
    const countMap = new Map(counts.map((r: any) => [Number(r.groupId), Number(r.count)]));
    return groups.map((g) => ({
      groupId: g.groupId,
      name: g.name,
      categoryId: g.categoryId,
      published: g.published,
      skillCount: countMap.get(g.groupId) ?? 0,
    }));
  }

  /** 把 groupId/categoryId 映射为名称，附加到技能行上 */
  private async attachNames(items: any[]): Promise<any[]> {
    if (!items.length) return items;
    const groupIds = [...new Set(items.map((i) => i.groupId).filter((id) => id != null))];
    const categoryIds = [...new Set(items.map((i) => i.categoryId).filter((id) => id != null))];
    const [groups, categories] = await Promise.all([
      groupIds.length ? this.groups.find({ where: { groupId: In(groupIds) } }) : Promise.resolve([]),
      categoryIds.length ? this.categories.find({ where: { categoryId: In(categoryIds) } }) : Promise.resolve([]),
    ]);
    const groupMap = new Map(groups.map((g) => [g.groupId, g.name]));
    const categoryMap = new Map(categories.map((c) => [c.categoryId, c.name]));
    return items.map((i) => ({
      ...i,
      groupName: i.groupId != null ? (groupMap.get(i.groupId) ?? `#${i.groupId}`) : null,
      categoryName: i.categoryId != null ? (categoryMap.get(i.categoryId) ?? `#${i.categoryId}`) : null,
    }));
  }

  /** 为分类分布补名称 */
  private async nameGroups(rows: any[]): Promise<any[]> {
    if (!rows.length) return rows;
    const ids = [...new Set(rows.map((r) => Number(r.groupId)).filter(Number.isFinite))];
    const groups = ids.length ? await this.groups.find({ where: { groupId: In(ids) } }) : [];
    const map = new Map(groups.map((g) => [g.groupId, g.name]));
    return rows.map((r) => ({ ...r, name: map.get(Number(r.groupId)) ?? `#${r.groupId}` }));
  }

  /** 单角色技能统计（总 SP / 技能数 / 分组与类别分布） */
  async stats(actor: AuthUser, characterId?: number) {
    const visible = await this.visibleCharacters(actor);
    const ids = characterId ? (visible.includes(characterId) ? [characterId] : []) : visible;
    if (!ids.length) return this.emptyStats();
    const qb = this.skills.createQueryBuilder('s').where('s.characterId IN (:...ids)', { ids });
    const [count, spRow, avgRow, byGroup, byCategory, top] = await Promise.all([
      qb.clone().getCount(),
      qb.clone().select('COALESCE(SUM(s.skillpoints),0)', 'v').getRawOne(),
      qb.clone().select('COALESCE(AVG(s.trainedLevel),0)', 'a').getRawOne(),
      qb.clone().select('s.groupId', 'groupId').addSelect('COUNT(*)', 'count')
        .groupBy('s.groupId').orderBy('count', 'DESC').limit(20).getRawMany(),
      qb.clone().select('s.categoryId', 'categoryId').addSelect('COUNT(*)', 'count')
        .groupBy('s.categoryId').orderBy('count', 'DESC').getRawMany(),
      qb.clone().select('s.skillId', 'skillId').addSelect('s.name', 'name')
        .addSelect('s.trainedLevel', 'level').addSelect('s.skillpoints', 'skillpoints')
        .orderBy('s.skillpoints', 'DESC').limit(10).getRawMany(),
    ]);
    return {
      skillCount: count,
      totalSp: Number(spRow?.v || 0),
      avgLevel: Number(avgRow?.a || 0),
      byGroup: await this.nameGroups(byGroup.map((r: any) => ({ groupId: r.groupId, count: Number(r.count) }))),
      byCategory: byCategory.map((r: any) => ({ categoryId: r.categoryId, count: Number(r.count) })),
      top: top.map((r: any) => ({ skillId: Number(r.skillId), name: r.name, level: Number(r.level), skillpoints: Number(r.skillpoints) })),
    };
  }

  /** 技能队列：可见角色范围内按角色查询，附技能分类名称 */
  async queue(actor: AuthUser, characterId?: number) {
    const visible = await this.visibleCharacters(actor);
    const ids = characterId ? (visible.includes(characterId) ? [characterId] : []) : visible;
    if (!ids.length) return [];
    const rows = await this.queues.find({ where: { characterId: In(ids) }, order: { characterId: 'ASC', queuePosition: 'ASC' } });
    const skillIds = [...new Set(rows.map((r) => r.skillId))];
    if (!skillIds.length) return rows;
    const types = await this.universeTypes.find({ where: { typeId: In(skillIds) } });
    const groupIds = [...new Set(types.map((t) => t.groupId).filter((id) => id != null))];
    const groups = groupIds.length ? await this.groups.find({ where: { groupId: In(groupIds) } }) : [];
    const groupMap = new Map(groups.map((g) => [g.groupId, g.name]));
    const typeGroup = new Map(types.map((t) => [t.typeId, t.groupId]));
    return rows.map((r) => ({
      ...r,
      groupId: typeGroup.get(r.skillId) ?? null,
      groupName: typeGroup.has(r.skillId) ? (groupMap.get(typeGroup.get(r.skillId)!) ?? null) : null,
    }));
  }

  /** 组织技能矩阵：可见角色（含军团授权成员）按角色汇总，可叠加指定技能等级 */
  async matrix(
    actor: AuthUser,
    query: { orgId?: number; skillIds?: number[]; q?: string; page?: number; pageSize?: number },
  ) {
    const visible = await this.visibleCharacters(actor, query.orgId);
    const page = Math.max(1, Number(query.page) || 1);
    const pageSize = Math.min(200, Number(query.pageSize) || 50);
    if (!visible.length) return { items: [], total: 0, page, pageSize };

    const [accounts, memberships, aggRows] = await Promise.all([
      this.accounts.find({ where: { characterId: In(visible) }, select: ['characterId', 'characterName', 'corporationId', 'corporationName'] }),
      this.memberships.find({ where: { characterId: In(visible) }, select: ['characterId', 'orgId', 'orgType', 'characterName'] }),
      this.skills.createQueryBuilder('s')
        .select('s.characterId', 'characterId')
        .addSelect('SUM(s.skillpoints)', 'totalSp')
        .addSelect('COUNT(*)', 'skillCount')
        .where('s.characterId IN (:...ids)', { ids: visible })
        .groupBy('s.characterId')
        .getRawMany(),
    ]);
    const nameMap = new Map<number, string>();
    accounts.forEach((a) => nameMap.set(a.characterId, a.characterName));
    memberships.forEach((m) => { if (!nameMap.has(m.characterId) && m.characterName) nameMap.set(m.characterId, m.characterName); });
    const aggMap = new Map<number, any>();
    aggRows.forEach((r: any) => aggMap.set(Number(r.characterId), { totalSp: Number(r.totalSp || 0), skillCount: Number(r.skillCount || 0) }));

    let levels = new Map<string, number>();
    let skillNames: Record<number, string> = {};
    if (query.skillIds?.length) {
      const [rows, types] = await Promise.all([
        this.skills.createQueryBuilder('s')
          .select('s.characterId', 'characterId').addSelect('s.skillId', 'skillId').addSelect('s.trainedLevel', 'level')
          .where('s.characterId IN (:...ids)', { ids: visible })
          .andWhere('s.skillId IN (:...sids)', { sids: query.skillIds })
          .getRawMany(),
        this.universeTypes.find({ where: { typeId: In(query.skillIds) } }),
      ]);
      rows.forEach((r: any) => levels.set(`${r.characterId}:${r.skillId}`, Number(r.level)));
      skillNames = Object.fromEntries(types.map((t) => [t.typeId, t.name]));
    }

    let items = visible.map((id) => {
      const org = memberships.find((m) => m.characterId === id);
      const acc = accounts.find((a) => a.characterId === id);
      const agg = aggMap.get(id) || { totalSp: 0, skillCount: 0 };
      const item: any = {
        characterId: id,
        characterName: nameMap.get(id) || `#${id}`,
        corporationName: acc?.corporationName || null,
        orgId: org?.orgId ?? null,
        totalSp: agg.totalSp,
        skillCount: agg.skillCount,
        levels: {},
      };
      if (query.skillIds?.length) {
        for (const sid of query.skillIds) item.levels[sid] = levels.get(`${id}:${sid}`) ?? 0;
      }
      return item;
    });
    if (query.q) {
      const kw = query.q.toLowerCase();
      items = items.filter((i) => i.characterName.toLowerCase().includes(kw));
    }
    items.sort((a, b) => b.totalSp - a.totalSp);
    const total = items.length;
    const pagedItems = items.slice((page - 1) * pageSize, page * pageSize);

    // 每列技能的覆盖统计：掌握人数（等级>0）与平均等级
    const coverage: Record<number, { trained: number; avgLevel: number }> = {};
    if (query.skillIds?.length) {
      for (const sid of query.skillIds) {
        const levelsForSkill = items.map((i) => i.levels[sid] || 0).filter((lv) => lv > 0);
        coverage[sid] = {
          trained: levelsForSkill.length,
          avgLevel: levelsForSkill.length ? levelsForSkill.reduce((a, b) => a + b, 0) / levelsForSkill.length : 0,
        };
      }
    }
    return {
      items: pagedItems,
      total,
      page,
      pageSize,
      skillNames,
      coverage,
    };
  }

  /** 技能目录：复用物品字典中 category 16（Skill）的类型 */
  catalog(query: { q?: string; groupId?: number; page?: number; pageSize?: number }) {
    return this.universe.listTypes({ ...query, categoryId: SKILL_CATEGORY_ID });
  }
}
