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
   * 技能等级通过 skillLevels 参与 LocationRequiredSkillModifier 的缩放；同类 mods 应用堆叠惩罚。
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

    // 结果属性：以舰船属性为基底
    const result = new Map<number, number>(attrsByType.get(shipTypeId) || new Map());
    const defaultSkill = 5;
    const valueOf = (typeId: number, attrId: number | null): number => {
      if (attrId == null) return 0;
      // LocationRequiredSkillModifier：modifying_attribute 通常是技能 ID，用技能等级
      if (defMap.get(attrId)?.name?.includes('skill') || skillLevels[attrId] != null) {
        return skillLevels[attrId] ?? defaultSkill;
      }
      return attrsByType.get(typeId)?.get(attrId) ?? 0;
    };

    // 收集每个目标属性的修正项，按 operator 分组
    type Mod = { value: number; op: number; func: string };
    const modsByAttr = new Map<number, Mod[]>();
    const pushMod = (attrId: number, m: Mod) => {
      if (!modsByAttr.has(attrId)) modsByAttr.set(attrId, []);
      modsByAttr.get(attrId)!.push(m);
    };

    for (const item of items) {
      const tid = Number(item.typeId);
      if (!tid || tid === shipTypeId) continue;
      const qty = Math.max(1, Number(item.quantity) || 1);
      // 装备自身属性上的被动 effect：直接把 modifying 属性加到目标
      const itemEffects = typeEffectsByType.get(tid) || [];
      for (const te of itemEffects) {
        const emods = modsByEffect.get(te.effectId) || [];
        for (const m of emods) {
          // 仅应用 ship/location 域，跳过 target/module 域的复杂交互（简化但覆盖主流配装）
          if (!['shipID', 'locationID', 'targetID'].includes(m.domain)) continue;
          const srcValue = valueOf(tid, m.modifyingAttributeId);
          if (srcValue === 0) continue;
          for (let n = 0; n < qty; n++) {
            pushMod(m.modifiedAttributeId, { value: srcValue, op: m.operator, func: m.func });
          }
        }
      }
      // 装备资源占用（国服 ESI：cpu=50 / power=30）按数量直接累加到舰船负载。
      // 这是 EVE fitting 的标准算法；effect modifier 处理的是比例/加成类修正，二者互补。
      const itemAttrs = attrsByType.get(tid);
      if (itemAttrs) {
        const cpu = itemAttrs.get(50) || 0;
        const power = itemAttrs.get(30) || 0;
        if (cpu || power) {
          pushMod(50, { value: cpu * qty, op: 1, func: 'FittingResource' });
          pushMod(30, { value: power * qty, op: 1, func: 'FittingResource' });
        }
      }
    }

    // 应用修正：每类属性按 operator 顺序聚合，含堆叠惩罚
    for (const [attrId, modList] of modsByAttr) {
      const base = result.get(attrId) ?? 0;
      // 堆叠惩罚：同类 postPercent 按 0.5^((i-1)/2) 递减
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
            const penalty = k <= 1 ? 1 : Math.pow(0.5, (k - 1) / 2);
            prePercent *= 1 + (m.value / 100) * penalty;
            break;
          }
          case 6: {
            const k = (percentIdx.post = (percentIdx.post || 0) + 1);
            const penalty = k <= 1 ? 1 : Math.pow(0.5, (k - 1) / 2);
            postPercent *= 1 + (m.value / 100) * penalty;
            break;
          }
          case 7: preMul *= m.value; break;
          case 8: postMul *= m.value; break;
          case 9: preMul /= (m.value || 1); break;
          case 10: postMul /= (m.value || 1); break;
        }
      }
      result.set(attrId, ((assign * preMul + add) * prePercent) * postPercent * postMul);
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
