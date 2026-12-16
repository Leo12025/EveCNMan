import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, Repository } from 'typeorm';
import { EsiService } from '../esi/esi.service';
import {
  UniverseType, UniverseGroup, UniverseCategory, UniverseDogmaAttribute,
  UniverseTypeAttribute, UniverseDogmaEffect, UniverseEffectModifier, UniverseTypeEffect,
} from '../common/entities';

/** 参与配装模拟的类别（中文字典名），避免同步全部 5.6 万类型 */
const SIM_CATEGORIES = ['舰船', '装备', '弹药', '无人机', '子系统', '建筑装备', '植入体'];

export interface FittingItemInput { typeId: number; quantity?: number; flag?: number; }
export interface CalcAttribute { attributeId: number; name: string; displayName: string | null; value: number; unitId: number | null; }

/**
 * Dogma 属性与效果服务：字典同步 + 完整属性计算引擎。
 * 计算基于 effect.modifiers，支持 ship/module 域属性叠加、技能等级缩放与堆叠惩罚。
 */
@Injectable()
export class DogmaService {
  private readonly logger = new Logger(DogmaService.name);
  private syncing = false;

  constructor(
    private readonly esi: EsiService,
    @InjectRepository(UniverseType) private readonly types: Repository<UniverseType>,
    @InjectRepository(UniverseGroup) private readonly groups: Repository<UniverseGroup>,
    @InjectRepository(UniverseCategory) private readonly categories: Repository<UniverseCategory>,
    @InjectRepository(UniverseDogmaAttribute) private readonly attrs: Repository<UniverseDogmaAttribute>,
    @InjectRepository(UniverseTypeAttribute) private readonly typeAttrs: Repository<UniverseTypeAttribute>,
    @InjectRepository(UniverseDogmaEffect) private readonly effects: Repository<UniverseDogmaEffect>,
    @InjectRepository(UniverseEffectModifier) private readonly modifiers: Repository<UniverseEffectModifier>,
    @InjectRepository(UniverseTypeEffect) private readonly typeEffects: Repository<UniverseTypeEffect>,
  ) {}

  /** 同步属性定义 + effect 定义 + modifier 明细（数量少，全量刷新） */
  async syncDefinitions() {
    const [attrIds, effectIds] = await Promise.all([
      this.esi.getDogmaAttributes(),
      this.esi.getDogmaEffects(),
    ]);
    this.logger.log(` dogma 定义：attributes=${attrIds.length} effects=${effectIds.length}`);

    // 属性详情：并发 20 拉取
    const attrRows: any[] = [];
    await this.pool(attrIds as number[], 20, async (id) => {
      try {
        const d = await this.esi.getDogmaAttribute(id);
        attrRows.push({
          attributeId: d.attribute_id, name: d.name || `#${d.attribute_id}`,
          displayName: d.display_name || null, description: d.description || null,
          unitId: d.unit_id ?? null, defaultValue: d.default_value ?? null,
          stackable: d.stackable !== false, published: d.published !== false,
        });
      } catch { /* 跳过无效定义 */ }
    });
    await this.saveBatches(this.attrs, attrRows);

    // effect 详情 + modifiers
    const effectRows: any[] = [];
    const modifierRows: any[] = [];
    await this.pool(effectIds as number[], 20, async (id) => {
      try {
        const d = await this.esi.getDogmaEffect(id);
        effectRows.push({
          effectId: d.effect_id, name: d.name || `#${d.effect_id}`,
          displayName: d.display_name || null, effectCategory: d.effect_category ?? null,
          isDefault: !!d.is_default, published: d.published !== false,
        });
        (d.modifiers || []).forEach((m: any, seq: number) => {
          // 跳过缺少目标属性的畸形 modifier（国服数据偶发缺失）
          if (!m.modified_attribute_id) return;
          modifierRows.push({
            effectId: d.effect_id, seq,
            domain: String(m.domain || ''), func: String(m.func || ''),
            modifiedAttributeId: Number(m.modified_attribute_id),
            modifyingAttributeId: m.modifying_attribute_id != null ? Number(m.modifying_attribute_id) : null,
            operator: Number(m.operator ?? 0),
            // 国服 ESI 通常不返回这两个字段；有则保存，无则留空由名称匹配兜底
            skillTypeId: m.skill_type_id != null ? Number(m.skill_type_id) : null,
            groupId: m.group_id != null ? Number(m.group_id) : null,
          });
        });
      } catch { /* 跳过无效定义 */ }
    });
    await this.saveBatches(this.effects, effectRows);
    // modifiers 先清后写（主键 effectId+seq）
    await this.modifiers.clear();
    await this.saveBatches(this.modifiers, modifierRows);
    return { attributes: attrRows.length, effects: effectRows.length, modifiers: modifierRows.length };
  }

  /** 同步配装相关 type 的属性值（复用 universe/types/{id} 详情，已存在的跳过，force 则全量） */
  async syncTypeAttributes(force = false) {
    if (this.syncing) return { skipped: true };
    this.syncing = true;
    try {
      const wanted = await this.wantedTypes();
      let ids = wanted.map((t) => t.typeId);
      if (!force) {
        const existing = await this.typeAttrs.createQueryBuilder('a')
          .select('DISTINCT a.typeId', 'typeId').getRawMany();
        const known = new Set(existing.map((r) => Number(r.typeId)));
        ids = ids.filter((id) => !known.has(id));
      }
      this.logger.log(`同步 type 属性：待处理 ${ids.length} / 目标 ${wanted.length}`);

      const attrRows: any[] = [];
      const effectRows: any[] = [];
      await this.pool(ids, 20, async (id) => {
        try {
          const t = await this.esi.getUniverseTypeDirect(id);
          for (const a of t.dogma_attributes || []) {
            attrRows.push({ typeId: id, attributeId: a.attribute_id, value: Number(a.value) });
          }
          for (const e of t.dogma_effects || []) {
            effectRows.push({ typeId: id, effectId: e.effect_id, isDefault: !!e.is_default });
          }
        } catch { /* 404 跳过 */ }
      });
      if (attrRows.length) {
        // 该 type 的属性先清后写，避免旧值残留
        const touched = [...new Set(attrRows.map((r) => r.typeId))];
        await this.typeAttrs.delete({ typeId: In(touched) });
        await this.saveBatches(this.typeAttrs, attrRows);
      }
      if (effectRows.length) {
        const touched = [...new Set(effectRows.map((r) => r.typeId))];
        await this.typeEffects.delete({ typeId: In(touched) });
        await this.saveBatches(this.typeEffects, effectRows);
      }
      return { types: ids.length, attributes: attrRows.length, effects: effectRows.length };
    } finally {
      this.syncing = false;
    }
  }

  private async wantedTypes() {
    const groups = await this.groups.find({ select: ['groupId', 'categoryId'] });
    const cats = await this.categories.find({ select: ['categoryId', 'name'] });
    const catIds = cats.filter((c) => SIM_CATEGORIES.includes(c.name)).map((c) => c.categoryId);
    const groupIds = groups.filter((g) => g.categoryId != null && catIds.includes(g.categoryId)).map((g) => g.groupId);
    if (!groupIds.length) return [];
    return this.types.find({ where: { groupId: In(groupIds) }, select: ['typeId'] });
  }

  /** 查询某 type 的全部属性值（含显示名），供前端展示 */
  async getTypeDogma(typeId: number): Promise<CalcAttribute[]> {
    const [rows, defs] = await Promise.all([
      this.typeAttrs.find({ where: { typeId }, select: ['attributeId', 'value'] }),
      this.attrs.find({ select: ['attributeId', 'name', 'displayName', 'unitId'] }),
    ]);
    const defMap = new Map(defs.map((d) => [d.attributeId, d]));
    return rows.map((r) => {
      const d = defMap.get(r.attributeId);
      return {
        attributeId: r.attributeId, name: d?.name || `#${r.attributeId}`,
        displayName: d?.displayName || null, value: Number(r.value), unitId: d?.unitId ?? null,
      };
    });
  }

  /**
   * 完整 dogma 计算：舰船基础属性 + 装备 effect modifier 叠加。
   * 支持 operator：0=preAssign 1=add 2=subtract 3=multiply 4=divide
   *                5=prePercent 6=postPercent 7=preMult 8=postMult 9=preDiv 10=postDiv
   * 支持 ship/location/target、charID 技能链、itemID 自身属性链，以及按技能/分组过滤的
   * LocationRequiredSkillModifier / LocationGroupModifier；structureID/otherID 仅在目标属性已存在时生效。
   * 同类 mods 应用堆叠惩罚。
   */
  async calculate(shipTypeId: number, items: FittingItemInput[], skillLevels: Record<number, number> = {}) {
    const typeIds = [...new Set([shipTypeId, ...items.map((i) => Number(i.typeId))])];
    const [attrRows, typeEffectRows, defs, effects, mods] = await Promise.all([
      this.typeAttrs.find({ where: { typeId: In(typeIds) } }),
      this.typeEffects.find({ where: { typeId: In(typeIds) } }),
      this.attrs.find({ select: ['attributeId', 'name', 'displayName', 'unitId'] }),
      this.effects.find(),
      this.modifiers.find(),
    ]);

    // typeId -> 属性值 Map
    const attrsByType = new Map<number, Map<number, number>>();
    for (const r of attrRows) {
      if (!attrsByType.has(r.typeId)) attrsByType.set(r.typeId, new Map());
      attrsByType.get(r.typeId)!.set(r.attributeId, Number(r.value));
    }
    const defMap = new Map(defs.map((d) => [d.attributeId, d]));
    const effectMap = new Map(effects.map((e) => [e.effectId, e]));
    const modsByEffect = new Map<number, any[]>();
    for (const m of mods) {
      if (!modsByEffect.has(m.effectId)) modsByEffect.set(m.effectId, []);
      modsByEffect.get(m.effectId)!.push(m);
    }
    const typeEffectsByType = new Map<number, any[]>();
    for (const e of typeEffectRows) {
      if (!typeEffectsByType.has(e.typeId)) typeEffectsByType.set(e.typeId, []);
      typeEffectsByType.get(e.typeId)!.push(e);
    }

    // 装备的 requiredSkill1/2/3 指向技能 typeId；用于按 effect 名称匹配技能类加成
    const requiredSkillAttrs = [182, 184, 186];
    const skillTypeIds = new Set<number>();
    for (const attrs of attrsByType.values()) {
      for (const attrId of requiredSkillAttrs) {
        const id = Number(attrs.get(attrId) || 0);
        if (id > 0) skillTypeIds.add(id);
      }
    }
    const [typeRows, groupRows] = await Promise.all([
      this.types.find({
        where: { typeId: In([...new Set([...typeIds, ...skillTypeIds])]) },
        select: ['typeId', 'name', 'groupId'],
      }),
      this.groups.find({ select: ['groupId', 'name'] }),
    ]);
    const typeMap = new Map(typeRows.map((t) => [t.typeId, t]));
    const groupMap = new Map(groupRows.map((g) => [g.groupId, g.name]));

    type Ctx = {
      typeId: number; qty: number; attrs: Map<number, number>;
      groupId: number | null; name: string; requiredSkillIds: number[];
    };
    const makeCtx = (typeId: number, qty: number): Ctx => {
      const attrs = new Map(attrsByType.get(typeId) || []);
      const type = typeMap.get(typeId);
      return {
        typeId, qty, attrs,
        groupId: type?.groupId ?? null,
        name: type?.name || '',
        requiredSkillIds: requiredSkillAttrs
          .map((id) => Number(attrs.get(id) || 0))
          .filter((id) => id > 0),
      };
    };
    const shipCtx = makeCtx(shipTypeId, 1);
    const itemCtxs = items
      .map((i) => makeCtx(Number(i.typeId), Math.max(1, Number(i.quantity) || 1)))
      .filter((c) => c.typeId && c.typeId !== shipTypeId);

    const normalize = (name?: string | null) => String(name || '').toLowerCase().replace(/[^a-z0-9]/g, '');
    const clampSkill = (level: number) => Math.max(0, Math.min(5, Number(level) || 0));
    const valueOf = (ctx: Ctx, attrId: number | null): number => {
      if (attrId == null) return 0;
      const id = Number(attrId);
      // 调用方若显式给出技能等级，则该 ID 视为技能；否则取来源对象属性值
      if (skillLevels[id] != null) return clampSkill(skillLevels[id]);
      return ctx.attrs.get(id) ?? 0;
    };
    const skillLevelFor = (mod: any, ctx: Ctx): number => {
      for (const id of [mod.skillTypeId, ...ctx.requiredSkillIds]) {
        if (id != null && skillLevels[id] != null) return clampSkill(skillLevels[id]);
      }
      const anyGiven = Object.values(skillLevels).find((v) => typeof v === 'number');
      return anyGiven != null ? clampSkill(anyGiven) : 5;
    };

    // 结果属性：以舰船属性为基底
    const result = new Map<number, number>(attrsByType.get(shipTypeId) || new Map());
    type Mod = { value: number; op: number; func: string };
    const modsByAttr = new Map<number, Mod[]>();
    const pushMod = (attrId: number, m: Mod) => {
      if (!modsByAttr.has(attrId)) modsByAttr.set(attrId, []);
      modsByAttr.get(attrId)!.push(m);
    };
    // 按 operator 聚合，含 post/pre percent 堆叠惩罚；同时供 itemID 属性链复用
    const applyMods = (base: number, modList: Mod[]): number => {
      let add = 0, preMul = 1, postMul = 1, prePercent = 1, postPercent = 1, assign = base;
      const percentIdx: Record<string, number> = {};
      for (const m of modList) {
        switch (m.op) {
          case 0: assign = m.value; break;
          case 1: add += m.value; break;
          case 2: add -= m.value; break;
          case 3: preMul *= m.value; break;
          case 4: preMul /= (m.value || 1); break;
          case 5: {
            const k = (percentIdx.pre = (percentIdx.pre || 0) + 1);
            prePercent *= 1 + (m.value / 100) * (k <= 1 ? 1 : Math.pow(0.5, (k - 1) / 2));
            break;
          }
          case 6: {
            const k = (percentIdx.post = (percentIdx.post || 0) + 1);
            postPercent *= 1 + (m.value / 100) * (k <= 1 ? 1 : Math.pow(0.5, (k - 1) / 2));
            break;
          }
          case 7: preMul *= m.value; break;
          case 8: postMul *= m.value; break;
          case 9: preMul /= (m.value || 1); break;
          case 10: postMul /= (m.value || 1); break;
        }
      }
      return ((assign * preMul + add) * prePercent) * postPercent * postMul;
    };

    // 1) itemID 域：先修正装备自身属性，后续 effect 再读取修正后的值（技能/改装件链）
    for (const ctx of itemCtxs) {
      const local = new Map<number, Mod[]>();
      for (const te of typeEffectsByType.get(ctx.typeId) || []) {
        for (const m of modsByEffect.get(te.effectId) || []) {
          if (m.domain !== 'itemID') continue;
          const v = valueOf(ctx, m.modifyingAttributeId);
          if (!v) continue;
          const list = local.get(m.modifiedAttributeId) || [];
          list.push({ value: v, op: m.operator, func: m.func });
          local.set(m.modifiedAttributeId, list);
        }
      }
      for (const [attrId, list] of local) {
        ctx.attrs.set(attrId, applyMods(ctx.attrs.get(attrId) ?? 0, list));
      }
    }

    const matchesGroup = (ctx: Ctx, mod: any, effect: any): boolean => {
      if (mod.groupId != null) return ctx.groupId === mod.groupId;
      const groupName = ctx.groupId != null ? groupMap.get(ctx.groupId) : null;
      const groupNorm = normalize(groupName);
      return !!groupNorm && normalize(effect?.name).includes(groupNorm);
    };
    const matchesSkill = (ctx: Ctx, mod: any, effect: any): boolean => {
      if (mod.skillTypeId != null) return ctx.requiredSkillIds.includes(Number(mod.skillTypeId));
      const effectNorm = normalize(effect?.name);
      return ctx.requiredSkillIds.some((id) => {
        const nameNorm = normalize(typeMap.get(id)?.name);
        return !!nameNorm && effectNorm.includes(nameNorm);
      });
    };
    const domainAllowed = (mod: any): boolean => {
      switch (mod.domain) {
        case 'shipID':
        case 'locationID':
        case 'targetID':
          return true;
        case 'charID':
          // 大量 charID 修饰属于制造/声望等非配装逻辑，只放行技能加成链
          return mod.func === 'OwnerRequiredSkillModifier' || mod.func === 'LocationRequiredSkillModifier';
        case 'structureID':
        case 'otherID':
          // 仅当目标属性确实是当前舰船属性时才生效，避免引入无关域的噪声
          return result.has(mod.modifiedAttributeId);
        default:
          return false;
      }
    };

    // 2) 舰船与装备的 effect。舰船 effect 同样参与：船体/ subsystems 的技能加成都挂在这里
    for (const src of [shipCtx, ...itemCtxs]) {
      for (const te of typeEffectsByType.get(src.typeId) || []) {
        const effect = effectMap.get(te.effectId);
        for (const m of modsByEffect.get(te.effectId) || []) {
          if (m.domain === 'itemID' || !domainAllowed(m) || m.modifyingAttributeId == null) continue;
          let value = valueOf(src, m.modifyingAttributeId);
          if (m.func === 'OwnerRequiredSkillModifier') value *= skillLevelFor(m, src);
          if (!value || Number.isNaN(value)) continue;
          const targets = m.func === 'LocationGroupModifier'
            ? itemCtxs.filter((c) => matchesGroup(c, m, effect))
            : m.func === 'LocationRequiredSkillModifier'
              ? itemCtxs.filter((c) => matchesSkill(c, m, effect))
              : [src];
          for (const target of targets) {
            const times = target === shipCtx ? 1 : Math.max(1, target.qty);
            for (let n = 0; n < times; n++) {
              pushMod(m.modifiedAttributeId, { value, op: m.operator, func: m.func });
            }
          }
        }
      }
    }

    // 装备 CPU / 能量栅格占用（国服 ESI：cpu=50 / power=30）
    for (const ctx of itemCtxs) {
      const base = attrsByType.get(ctx.typeId);
      if (!base) continue;
      const cpu = base.get(50) || 0;
      const power = base.get(30) || 0;
      if (cpu) pushMod(50, { value: cpu * ctx.qty, op: 1, func: 'FittingResource' });
      if (power) pushMod(30, { value: power * ctx.qty, op: 1, func: 'FittingResource' });
    }

    for (const [attrId, modList] of modsByAttr) {
      result.set(attrId, applyMods(result.get(attrId) ?? 0, modList));
    }

    // 关键属性汇总
    const named: CalcAttribute[] = [...result.entries()].map(([attributeId, value]) => {
      const d = defMap.get(attributeId);
      return { attributeId, value, name: d?.name || `#${attributeId}`, displayName: d?.displayName || null, unitId: d?.unitId ?? null };
    });
    const byName = (name: string) => named.find((a) => a.name.toLowerCase() === name.toLowerCase())?.value ?? 0;

    // 国服 ESI 属性 ID：cpuOutput=48, cpu=50, powerOutput=11, power=30
    const cpuOutput = result.get(48) ?? byName('cpuOutput') ?? 0;
    const powerOutput = result.get(11) ?? byName('powerOutput') ?? 0;
    const cpuLoad = result.get(50) ?? byName('cpu') ?? 0;
    const powerLoad = result.get(30) ?? byName('power') ?? 0;

    return {
      shipTypeId,
      attributes: named.sort((a, b) => a.name.localeCompare(b.name)),
      resources: {
        cpu: { used: cpuLoad, total: cpuOutput, ok: cpuLoad <= cpuOutput },
        powergrid: { used: powerLoad, total: powerOutput, ok: powerLoad <= powerOutput },
      },
      itemCount: items.length,
    };
  }

  /** 小批量保存，规避 SQLite 变量上限 */
  private async saveBatches<T>(repo: Repository<T>, rows: any[], size = 400) {
    for (let i = 0; i < rows.length; i += size) {
      try {
        await repo.save(rows.slice(i, i + size) as any);
      } catch (e) {
        this.logger.error(`批量保存失败 [${i}-${Math.min(i + size, rows.length)}]: ${(e as Error).message}`);
        throw e;
      }
    }
  }

  /** 通用并发池 */
  private async pool<T>(items: T[], concurrency: number, fn: (item: T) => Promise<void>) {
    const queue = [...items];
    const worker = async () => {
      while (queue.length) {
        const item = queue.shift()!;
        try { await fn(item); } catch { /* 单项失败不影响整体 */ }
      }
    };
    await Promise.all(Array.from({ length: concurrency }, worker));
  }
}
