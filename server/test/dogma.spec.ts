import 'reflect-metadata';
import { DataSource, Repository } from 'typeorm';
import { DogmaService } from '../src/dogma/dogma.service';
import {
  UniverseType,
  UniverseGroup,
  UniverseCategory,
  UniverseDogmaAttribute,
  UniverseTypeAttribute,
  UniverseDogmaEffect,
  UniverseEffectModifier,
  UniverseTypeEffect,
} from '../src/common/entities/universe.entity';

const entities = [
  UniverseType,
  UniverseGroup,
  UniverseCategory,
  UniverseDogmaAttribute,
  UniverseTypeAttribute,
  UniverseDogmaEffect,
  UniverseEffectModifier,
  UniverseTypeEffect,
];

type ModifierSeed = {
  domain: string;
  func: string;
  modified: number;
  modifying?: number | null;
  op?: number;
  skillTypeId?: number | null;
  groupId?: number | null;
};

describe('DogmaService effect 域计算', () => {
  let ds: DataSource;
  let service: DogmaService;
  let types: Repository<any>;
  let groups: Repository<any>;
  let categories: Repository<any>;
  let attrs: Repository<any>;
  let typeAttrs: Repository<any>;
  let effects: Repository<any>;
  let modifiers: Repository<any>;
  let typeEffects: Repository<any>;

  beforeAll(async () => {
    ds = new DataSource({
      type: 'better-sqlite3',
      database: ':memory:',
      entities,
      synchronize: true,
      dropSchema: true,
    });
    await ds.initialize();
    types = ds.getRepository(UniverseType);
    groups = ds.getRepository(UniverseGroup);
    categories = ds.getRepository(UniverseCategory);
    attrs = ds.getRepository(UniverseDogmaAttribute);
    typeAttrs = ds.getRepository(UniverseTypeAttribute);
    effects = ds.getRepository(UniverseDogmaEffect);
    modifiers = ds.getRepository(UniverseEffectModifier);
    typeEffects = ds.getRepository(UniverseTypeEffect);
    service = new DogmaService(
      {} as any,
      types as any,
      groups as any,
      categories as any,
      attrs as any,
      typeAttrs as any,
      effects as any,
      modifiers as any,
      typeEffects as any,
    );
  });

  beforeEach(async () => {
    for (const repo of [typeEffects, modifiers, effects, typeAttrs, attrs, groups, types, categories]) {
      await repo.clear();
    }
  });

  afterAll(async () => {
    await ds.destroy();
  });

  async function seedType(typeId: number, name: string, groupId: number | null = null) {
    await types.save(types.create({ typeId, name, groupId } as any));
  }

  async function seedAttrs(typeId: number, values: Record<number, number>) {
    const rows = Object.entries(values).map(([attributeId, value]) =>
      typeAttrs.create({ typeId, attributeId: Number(attributeId), value } as any),
    );
    if (rows.length) await typeAttrs.save(rows);
  }

  async function seedEffect(effectId: number, name: string, list: ModifierSeed[]) {
    await effects.save(effects.create({ effectId, name } as any));
    const rows = list.map((m, seq) => modifiers.create({
      effectId,
      seq,
      domain: m.domain,
      func: m.func,
      modifiedAttributeId: m.modified,
      modifyingAttributeId: m.modifying ?? null,
      operator: m.op ?? 0,
      skillTypeId: m.skillTypeId ?? null,
      groupId: m.groupId ?? null,
    } as any));
    if (rows.length) await modifiers.save(rows);
  }

  async function link(typeId: number, effectId: number) {
    await typeEffects.save(typeEffects.create({ typeId, effectId } as any));
  }

  const valueOf = (result: any, attributeId: number) =>
    result.attributes.find((a: any) => a.attributeId === attributeId)?.value;

  it('itemID 域先修正装备自身属性，再参与舰船加成', async () => {
    await seedType(100, 'Test Ship');
    await seedType(200, 'Test Module');
    await seedAttrs(100, { 48: 100, 11: 100, 64: 0 });
    await seedAttrs(200, { 300: 10, 301: 5 });
    await seedEffect(900, 'itemChain', [
      { domain: 'itemID', func: 'ItemModifier', modified: 300, modifying: 301, op: 1 },
    ]);
    await seedEffect(901, 'applyDamage', [
      { domain: 'shipID', func: 'ItemModifier', modified: 64, modifying: 300, op: 1 },
    ]);
    await link(200, 900);
    await link(200, 901);

    const result = await service.calculate(100, [{ typeId: 200 }]);
    expect(valueOf(result, 64)).toBe(15);
  });

  it('charID 的 OwnerRequiredSkillModifier 按技能等级缩放', async () => {
    await seedType(100, 'Test Ship');
    await seedAttrs(100, { 48: 100, 11: 100, 77: 100, 658: 10 });
    await seedEffect(2250, 'shipBonusDroneMiningAmountGC2', [
      { domain: 'charID', func: 'OwnerRequiredSkillModifier', modified: 77, modifying: 658, op: 6, skillTypeId: 333 },
    ]);
    await link(100, 2250);

    const level3 = await service.calculate(100, [], { 333: 3 });
    expect(valueOf(level3, 77)).toBe(130);
    const defaultLevel = await service.calculate(100, []);
    expect(valueOf(defaultLevel, 77)).toBe(150);
  });

  it('LocationGroupModifier 只作用于匹配分组的装备', async () => {
    await seedType(100, 'Test Ship');
    await groups.save(groups.create({ groupId: 10, name: 'Projectile Weapons' } as any));
    await groups.save(groups.create({ groupId: 11, name: 'Energy Weapons' } as any));
    await seedType(200, 'Projectile Gun', 10);
    await seedType(201, 'Laser', 11);
    await seedAttrs(100, { 48: 100, 11: 100, 51: 100, 204: 20 });
    await seedEffect(89, 'projectileWeaponSpeedMultiply', [
      { domain: 'shipID', func: 'LocationGroupModifier', modified: 51, modifying: 204, op: 6, groupId: 10 },
    ]);
    await link(100, 89);

    const withProjectile = await service.calculate(100, [{ typeId: 200 }]);
    expect(valueOf(withProjectile, 51)).toBe(120);
    const withLaser = await service.calculate(100, [{ typeId: 201 }]);
    expect(valueOf(withLaser, 51)).toBe(100);
  });

  it('LocationRequiredSkillModifier 只作用于具备对应技能的装备', async () => {
    await seedType(100, 'Test Ship');
    await seedType(333, 'Large Hybrid Turret');
    await seedType(200, 'Railgun');
    await seedType(201, 'Laser');
    await seedAttrs(100, { 48: 100, 11: 100, 64: 100, 292: 10 });
    await seedAttrs(200, { 182: 333 });
    await seedEffect(157, 'largeHybridTurretDamageMultiplierBonusPostPercent', [
      { domain: 'shipID', func: 'LocationRequiredSkillModifier', modified: 64, modifying: 292, op: 6, skillTypeId: 333 },
    ]);
    await link(100, 157);

    const withSkill = await service.calculate(100, [{ typeId: 200 }]);
    expect(valueOf(withSkill, 64)).toBeCloseTo(110, 6);
    const withoutSkill = await service.calculate(100, [{ typeId: 201 }]);
    expect(valueOf(withoutSkill, 64)).toBe(100);
  });

  it('structureID/otherID 只修正舰船已有属性', async () => {
    await seedType(100, 'Test Ship');
    await seedType(200, 'Structure Module');
    await seedAttrs(100, { 48: 100, 11: 100, 64: 100 });
    await seedAttrs(200, { 700: 10 });
    await seedEffect(910, 'structureBoost', [
      { domain: 'structureID', func: 'ItemModifier', modified: 64, modifying: 700, op: 1 },
    ]);
    await seedEffect(911, 'otherNoise', [
      { domain: 'otherID', func: 'ItemModifier', modified: 999, modifying: 700, op: 1 },
    ]);
    await link(200, 910);
    await link(200, 911);

    const result = await service.calculate(100, [{ typeId: 200 }]);
    expect(valueOf(result, 64)).toBe(110);
    expect(valueOf(result, 999)).toBeUndefined();
  });
});
