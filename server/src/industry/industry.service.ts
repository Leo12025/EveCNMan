import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, Repository } from 'typeorm';
import { IndustryJob, JobStatus } from './job.entity';
import { MiningLedger } from './mining-ledger.entity';
import { MarketPrice } from '../market/market-price.entity';
import { AccessActor, CorpAccessService } from '../access/corp-access.service';

@Injectable()
export class IndustryService {
  constructor(
    @InjectRepository(IndustryJob) private readonly jobs: Repository<IndustryJob>,
    @InjectRepository(MiningLedger) private readonly ledgers: Repository<MiningLedger>,
    @InjectRepository(MarketPrice) private readonly marketPrices: Repository<MarketPrice>,
    private readonly access?: CorpAccessService,
  ) {}

  // ---------- 工作单 ----------
  async createJob(dto: Partial<IndustryJob>, actor?: AccessActor) {
    if (actor) await this.access.assertCan(actor, Number(dto.orgId), 'industry:manage');
    return this.jobs.save(this.jobs.create({ ...dto, status: dto.status || 'planned', materials: dto.materials || '[]' }));
  }

  async listJobs(query: { orgId?: number; status?: string }, actor?: AccessActor) {
    const qb = this.jobs.createQueryBuilder('j').orderBy('j.createdAt', 'DESC');
    if (actor) this.access.applyOrgColumnScope(qb, await this.access.scopeFor(actor), 'j.orgId');
    if (query.orgId) qb.andWhere('j.orgId = :o', { o: query.orgId });
    if (query.status) qb.andWhere('j.status = :s', { s: query.status });
    return qb.getMany();
  }

  async updateJob(id: number, patch: Partial<IndustryJob>, actor?: AccessActor) {
    const j = await this.jobs.findOne({ where: { id } });
    if (!j) throw new Error('工作单不存在');
    if (actor) await this.access.assertCan(actor, j.orgId, 'industry:manage');
    Object.assign(j, patch);
    if (patch.status === 'in_progress' && !j.startedAt) j.startedAt = new Date();
    if (patch.status === 'done' || patch.status === 'delivered') j.finishedAt = new Date();
    return this.jobs.save(j);
  }

  /** 工业链成本核算汇总 */
  async costSummary(orgId: number, actor?: AccessActor) {
    const qb = this.jobs
      .createQueryBuilder('j')
      .select('j.status', 'status')
      .addSelect('COUNT(*)', 'count')
      .addSelect('SUM(j.cost)', 'cost')
      .where('j.orgId = :o', { o: orgId })
      .groupBy('j.status');
    if (actor) this.access.applyOrgColumnScope(qb, await this.access.scopeFor(actor), 'j.orgId');
    return qb.getRawMany();
  }

  /** 制造成本核算：按工作单材料清单 × 市场参考价估算成本，产值按成品参考价 × runs 估算 */
  async costCalc(orgId: number, actor?: AccessActor) {
    const qb = this.jobs.createQueryBuilder('j').where('j.orgId = :o', { o: orgId });
    if (actor) this.access.applyOrgColumnScope(qb, await this.access.scopeFor(actor), 'j.orgId');
    const rows = await qb.orderBy('j.createdAt', 'DESC').getMany();
    const typeIds = new Set<number>();
    for (const j of rows) {
      if (Number(j.productTypeId) > 0) typeIds.add(Number(j.productTypeId));
      try {
        for (const m of JSON.parse(j.materials || '[]') || []) {
          if (Number(m?.typeId) > 0) typeIds.add(Number(m.typeId));
        }
      } catch { /* 材料清单格式异常时跳过 */ }
    }
    const priceMap = new Map<number, number>();
    if (typeIds.size) {
      const priceRows = await this.marketPrices.find({ where: { typeId: In([...typeIds]) } });
      for (const p of priceRows) priceMap.set(p.typeId, Number(p.averagePrice) || 0);
    }
    const items = rows.map((j) => {
      let materials: Array<{ typeId: number; name?: string; required?: number; used?: number }> = [];
      try { materials = JSON.parse(j.materials || '[]') || []; } catch { /* ignore */ }
      let materialCost = 0;
      const lines = materials.map((m) => {
        const price = priceMap.get(Number(m.typeId)) || 0;
        const qty = Number(m.required ?? m.used ?? 0);
        materialCost += price * qty;
        return { typeId: m.typeId, name: m.name || `#${m.typeId}`, required: qty, price, cost: Math.round(price * qty) };
      });
      const revenue = (priceMap.get(Number(j.productTypeId)) || 0) * Math.max(1, Number(j.runs) || 1);
      return {
        id: j.id,
        blueprintName: j.blueprintName || `#${j.blueprintTypeId}`,
        productName: j.productName || `#${j.productTypeId}`,
        runs: j.runs,
        status: j.status,
        recordedCost: Number(j.cost) || 0,
        estimatedMaterialCost: Math.round(materialCost),
        estimatedRevenue: Math.round(revenue),
        estimatedProfit: Math.round(revenue - materialCost - (Number(j.cost) || 0)),
        lines,
      };
    });
    return {
      total: items.length,
      totalRecordedCost: Math.round(items.reduce((s, r) => s + r.recordedCost, 0)),
      totalEstimatedMaterialCost: Math.round(items.reduce((s, r) => s + r.estimatedMaterialCost, 0)),
      totalEstimatedRevenue: Math.round(items.reduce((s, r) => s + r.estimatedRevenue, 0)),
      totalEstimatedProfit: Math.round(items.reduce((s, r) => s + r.estimatedProfit, 0)),
      items,
      note: '单价取市场参考价缓存（每小时同步）；产值按成品参考价 × runs 估算，未含材料损耗、设施费用与税；recordedCost 为工作单登记成本',
    };
  }

  // ---------- 矿队产量 ----------
  async upsertLedger(
    dto: { orgId: number; characterId: number; characterName?: string; period: string; typeId: number; typeName?: string; quantity: number; value?: number },
    actor?: AccessActor,
  ) {
    if (actor) await this.access.assertCan(actor, Number(dto.orgId), 'industry:manage');
    return this.ledgers.save(this.ledgers.create(dto));
  }

  async listLedgers(query: { orgId?: number; period?: string; characterId?: number }, actor?: AccessActor) {
    const qb = this.ledgers.createQueryBuilder('l').orderBy('l.quantity', 'DESC');
    if (actor) {
      const scope = await this.access.scopeFor(actor);
      this.access.applyOrgColumnScope(qb, scope, 'l.orgId');
      this.access.applyCharacterScope(qb, scope, 'l.characterId');
    }
    if (query.orgId) qb.andWhere('l.orgId = :o', { o: query.orgId });
    if (query.period) qb.andWhere('l.period = :p', { p: query.period });
    if (query.characterId) qb.andWhere('l.characterId = :c', { c: query.characterId });
    return qb.getMany();
  }

  /** 产量报表：按角色/矿石聚合 */
  async miningReport(orgId: number, period: string, actor?: AccessActor) {
    const scope = actor ? await this.access.scopeFor(actor) : undefined;
    const byCharQb = this.ledgers
      .createQueryBuilder('l')
      .select('l.characterId', 'characterId')
      .addSelect('l.characterName', 'characterName')
      .addSelect('SUM(l.quantity)', 'quantity')
      .addSelect('SUM(l.value)', 'value')
      .where('l.orgId = :o AND l.period = :p', { o: orgId, p: period })
      .groupBy('l.characterId, l.characterName');
    const byOreQb = this.ledgers
      .createQueryBuilder('l')
      .select('l.typeId', 'typeId')
      .addSelect('l.typeName', 'typeName')
      .addSelect('SUM(l.quantity)', 'quantity')
      .addSelect('SUM(l.value)', 'value')
      .where('l.orgId = :o AND l.period = :p', { o: orgId, p: period })
      .groupBy('l.typeId, l.typeName');
    if (scope) {
      this.access.applyOrgColumnScope(byCharQb, scope, 'l.orgId');
      this.access.applyOrgColumnScope(byOreQb, scope, 'l.orgId');
    }
    const [rows, totals] = await Promise.all([byCharQb.getRawMany(), byOreQb.getRawMany()]);
    return { byCharacter: rows, byOre: totals, totalValue: rows.reduce((s, r) => s + Number(r.value || 0), 0) };
  }
}
