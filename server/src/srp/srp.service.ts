import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { SrpClaim, SrpStatus } from './srp.entity';
import { SrpRule } from './srp-rule.entity';
import { EsiService } from '../esi/esi.service';
import { User } from '../common/entities/user.entity';
import { NotifyService } from '../notify/notify.service';
import { AccessActor, CorpAccessService } from '../access/corp-access.service';

@Injectable()
export class SrpService {
  constructor(
    @InjectRepository(SrpClaim) private readonly claims: Repository<SrpClaim>,
    @InjectRepository(SrpRule) private readonly rules: Repository<SrpRule>,
    private readonly esi: EsiService,
    private readonly notify: NotifyService,
    private readonly access: CorpAccessService,
  ) {}

  // ---------- 报销规则 ----------
  async listRules(orgId: number, actor: AccessActor) {
    const qb = this.rules.createQueryBuilder('r');
    this.access.applyOrgColumnScope(qb, await this.access.scopeFor(actor), 'r.orgId');
    if (orgId) qb.andWhere('r.orgId = :o', { o: orgId });
    return qb.getMany();
  }

  async upsertRule(dto: Partial<SrpRule>, actor: AccessActor) {
    await this.access.assertCan(actor, Number(dto.orgId), 'srp:approve');
    return this.rules.save(this.rules.create(dto));
  }

  async removeRule(id: number, actor: AccessActor) {
    const rule = await this.rules.findOne({ where: { id } });
    if (!rule) throw new NotFoundException('报销规则不存在');
    await this.access.assertCan(actor, rule.orgId, 'srp:approve');
    return this.rules.delete(id);
  }

  private priceCache: Map<number, number> | null = null;
  private priceCacheAt = 0;

  private async marketPrice(typeId: number): Promise<number> {
    if (!this.priceCache || Date.now() - this.priceCacheAt > 3600_000) {
      try {
        const prices = await this.esi.getMarketPrices();
        this.priceCache = new Map();
        for (const p of prices || []) {
          if (p.type_id != null && p.average_price != null) this.priceCache.set(p.type_id, p.average_price);
        }
        this.priceCacheAt = Date.now();
      } catch {
        this.priceCache = this.priceCache || new Map();
      }
    }
    return this.priceCache.get(typeId) || 0;
  }

  // ---------- killmail 导入核验 ----------
  /** 从 zKillboard 导入 killmail 并生成报销申请（自动匹配规则计算 payout） */
  async importKillmail(dto: { orgId: number; orgType: string; killmailId: number; hash?: string; characterId?: number; characterName?: string }, actor: AccessActor) {
    await this.access.assertCan(actor, Number(dto.orgId), 'srp:approve');
    const hash = dto.hash?.trim();
    if (!hash || !/^[0-9a-fA-F]{40}$/.test(hash)) {
      throw new BadRequestException('killmail hash 无效，请从 zKillboard 链接复制完整 HASH');
    }
    const km = await this.esi.getKillmail(dto.killmailId, hash).catch(() => null);
    if (!km) throw new NotFoundException('killmail 不存在或无法获取');
    const victim = km.victim || {};
    const shipTypeId = victim.ship_type_id;
    const shipName = await this.esi.resolveName(shipTypeId).catch(() => null);
    const lossValue = await this.estimateLossValue(km).catch(() => 0);
    const rule = await this.matchRule(dto.orgId, shipTypeId);
    const ratio = rule?.ratio ?? 0;
    const cap = rule?.cap ?? 0;
    const rawPayout = lossValue * ratio;
    const payout = cap > 0 ? Math.min(rawPayout, cap) : rawPayout;
    return this.claims.save(
      this.claims.create({
        orgId: dto.orgId,
        orgType: dto.orgType || 'corporation',
        characterId: dto.characterId || victim.character_id || 0,
        characterName: dto.characterName || victim.character_name || null,
        killmailId: dto.killmailId,
        killmailHash: hash,
        shipTypeId,
        shipName,
        lossValue: Math.round(lossValue),
        payoutRatio: ratio,
        payout: Math.round(payout),
        killmailJson: JSON.stringify(km),
        status: 'pending',
      }),
    );
  }

  /** killmail 损失估值：船体 + 合计击杀条目价值 */
  private async estimateLossValue(km: any): Promise<number> {
    const victim = km.victim || {};
    const items = victim.items || [];
    let total = victim.ship_type_id ? await this.marketPrice(victim.ship_type_id) : 0;
    for (const it of items) {
      if (it.flag === 5) continue; // 货柜/无人机舱略
      const unit = await this.marketPrice(it.item_type_id);
      total += (unit || 0) * (it.quantity_destroyed || 0);
    }
    return total;
  }

  /** 估值预览：不落库，返回损失估值与按规则匹配的建议报销金额（供提交页带出） */
  async estimate(killmailId: number, hash: string, orgId?: number) {
    if (!Number.isFinite(killmailId) || killmailId <= 0) throw new BadRequestException('killmailId 无效');
    if (!hash || !/^[0-9a-fA-F]{40}$/.test(hash)) {
      throw new BadRequestException('killmail hash 无效，请从 zKillboard 链接复制完整 HASH');
    }
    const km = await this.esi.getKillmail(killmailId, hash).catch(() => null);
    if (!km) throw new NotFoundException('killmail 不存在或无法获取');
    const victim = km.victim || {};
    const lossValue = await this.estimateLossValue(km).catch(() => 0);
    const rule = orgId ? await this.matchRule(Number(orgId), victim.ship_type_id) : null;
    const ratio = rule?.ratio ?? 0;
    const cap = rule?.cap ?? 0;
    const rawPayout = lossValue * ratio;
    const payout = cap > 0 ? Math.min(rawPayout, cap) : rawPayout;
    return {
      killmailId,
      shipTypeId: victim.ship_type_id ?? null,
      shipName: victim.ship_type_id ? await this.esi.resolveName(victim.ship_type_id).catch(() => null) : null,
      lossValue: Math.round(lossValue),
      ratio,
      cap: cap > 0 ? cap : null,
      suggestedPayout: Math.round(payout),
    };
  }

  private async matchRule(orgId: number, shipTypeId: number) {
    const all = await this.rules.find({ where: { orgId, enabled: true } });
    return all.find((r) => r.shipType === String(shipTypeId)) || all.find((r) => r.shipType === 'all');
  }

  async listClaims(query: { orgId?: number; status?: string; page?: number; pageSize?: number }, actor: AccessActor) {
    const qb = this.claims.createQueryBuilder('c').orderBy('c.createdAt', 'DESC');
    this.access.applyOrgColumnScope(qb, await this.access.scopeFor(actor), 'c.orgId');
    if (query.orgId) qb.andWhere('c.orgId = :o', { o: query.orgId });
    if (query.status) qb.andWhere('c.status = :s', { s: query.status });
    const page = query.page || 1;
    const pageSize = query.pageSize || 50;
    qb.skip((page - 1) * pageSize).take(pageSize);
    return qb.getManyAndCount().then(([items, total]) => ({ items, total, page, pageSize }));
  }

  async review(id: number, reviewer: User, approve: boolean, reason: string | undefined, actor: AccessActor) {
    const c = await this.claims.findOne({ where: { id } });
    if (!c) throw new NotFoundException('报销单不存在');
    await this.access.assertCan(actor, c.orgId, 'srp:approve');
    if (c.status !== 'pending') throw new Error('该单已处理');
    c.status = approve ? 'approved' : 'rejected';
    c.reviewer = reviewer;
    if (!approve) c.rejectReason = reason || '';
    const saved = await this.claims.save(c);
    if (approve) {
      try {
        await this.notify.push({
          title: 'SRP 报销已通过审核',
          body: `您的 ${c.shipName || '舰船'} 损失报销已通过，金额 ${c.payout.toLocaleString()} ISK，等待打款。`,
          channel: 'inapp',
          userId: c.characterId || undefined,
          event: 'srp',
          meta: { claimId: id },
        });
      } catch {}
    }
    return saved;
  }

  async markPaid(id: number, ref: string | undefined, actor: AccessActor) {
    const c = await this.claims.findOne({ where: { id } });
    if (!c) throw new NotFoundException('报销单不存在');
    await this.access.assertCan(actor, c.orgId, 'srp:approve');
    c.status = 'paid';
    c.payoutRef = ref || '';
    const saved = await this.claims.save(c);
    try {
      await this.notify.push({
        title: 'SRP 报销已打款',
        body: `您的 ${c.shipName || '舰船'} 损失报销 ${c.payout.toLocaleString()} ISK 已打款${ref ? `，流水号 ${ref}` : ''}。`,
        channel: 'inapp',
        event: 'srp',
        meta: { claimId: id },
      });
    } catch {}
    return saved;
  }

  /** 月度 SRP 支出统计 */
  async monthlyStats(orgId: number, actor: AccessActor) {
    const qb = this.claims
      .createQueryBuilder('c')
      .select(`strftime('%Y-%m', c.createdAt)`, 'ym')
      .addSelect('SUM(CASE WHEN c.status = "paid" OR c.status = "approved" THEN c.payout ELSE 0 END)', 'spent')
      .addSelect('COUNT(CASE WHEN c.status = "paid" THEN 1 END)', 'paidCount')
      .where('c.orgId = :o', { o: orgId })
      .groupBy(`strftime('%Y-%m', c.createdAt)`)
      .orderBy('ym', 'DESC');
    this.access.applyOrgColumnScope(qb, await this.access.scopeFor(actor), 'c.orgId');
    return qb.getRawMany();
  }
}
