import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Cron, CronExpression } from '@nestjs/schedule';
import { In, Repository, SelectQueryBuilder } from 'typeorm';
import { Contract } from './contract.entity';
import { ContractItem } from './contract-item.entity';
import { ContractBid } from './contract-bid.entity';
import { ContractQuery, ContractSyncCounts } from './contract.dto';
import { EsiService } from '../esi/esi.service';
import { refreshFailureException } from '../esi/esi-auth-error';
import { AccessActor, CorpAccessService } from '../access/corp-access.service';
import { EveAccount } from '../common/entities/eve-account.entity';
import { Organization, OrgType } from '../common/entities/organization.entity';
import { UniverseService } from '../universe/universe.service';

const CHAR_CONTRACTS_SCOPE = 'esi-contracts.read_character_contracts.v1';
const CORP_CONTRACTS_SCOPE = 'esi-contracts.read_corporation_contracts.v1';

type OwnerType = 'character' | 'corporation';

interface ContractFetchers {
  headers: () => Promise<any[]>;
  items: (contractId: number) => Promise<any[]>;
  bids: (contractId: number) => Promise<any[]>;
}

/** 合同模块：同步（角色/军团）、幂等落库、筛选查询与统计 */
@Injectable()
export class ContractsService {
  private readonly logger = new Logger(ContractsService.name);
  private contractSyncRunning = false;

  constructor(
    @InjectRepository(Contract) private readonly contracts: Repository<Contract>,
    @InjectRepository(ContractItem) private readonly items: Repository<ContractItem>,
    @InjectRepository(ContractBid) private readonly bids: Repository<ContractBid>,
    @InjectRepository(EveAccount) private readonly accounts: Repository<EveAccount>,
    @InjectRepository(Organization) private readonly orgs: Repository<Organization>,
    private readonly esi: EsiService,
    @Optional() private readonly access?: CorpAccessService,
    @Optional() private readonly universe?: UniverseService,
  ) {}

  // ------------------------------------------------------------ 定时同步 ======

  /** 每 6 小时同步全部已授权角色与军团的合同；无 actor，不触发任何用户级权限判定 */
  @Cron(CronExpression.EVERY_6_HOURS)
  async syncAllContracts(): Promise<void> {
    if (this.contractSyncRunning) {
      this.logger.warn('上次合同定时同步尚未结束，跳过本轮');
      return;
    }
    this.contractSyncRunning = true;
    try {
      const accounts = await this.accounts.find();
      for (const account of accounts) {
        const label = `角色 ${account.characterId}`;
        if (!this.hasAnyToken(account)) {
          this.logger.warn(`${label} 无可用 token，跳过定时合同同步`);
          continue;
        }
        if (!this.hasScope(account.scopes, CHAR_CONTRACTS_SCOPE)) {
          this.logger.warn(`${label} 缺少 ${CHAR_CONTRACTS_SCOPE} scope，跳过定时合同同步`);
          continue;
        }
        try {
          const token = await this.freshToken(account);
          await this.syncCharacterContracts(account, token);
        } catch (e: any) {
          this.logger.warn(`${label} 定时合同同步失败: ${e?.message || e}`);
        }
      }

      const orgs = await this.orgs.find({ where: { type: OrgType.CORPORATION } });
      for (const org of orgs) {
        try {
          const members = await this.accounts.find({ where: { corporationId: org.id } });
          const director = members.find((a) => this.hasAnyToken(a) && this.hasScope(a.scopes, CORP_CONTRACTS_SCOPE));
          if (!director) {
            this.logger.warn(`军团 ${org.id} 无具备 ${CORP_CONTRACTS_SCOPE} scope 的授权角色，跳过定时合同同步`);
            continue;
          }
          const token = await this.freshToken(director);
          await this.syncCorporationContracts(org, token);
        } catch (e: any) {
          this.logger.warn(`军团 ${org.id} 定时合同同步失败: ${e?.message || e}`);
        }
      }
    } catch (e: any) {
      this.logger.error(`合同定时同步失败: ${e?.message || e}`);
    } finally {
      this.contractSyncRunning = false;
    }
  }

  // ------------------------------------------------------------ 同步 ======

  /** 角色合同同步：合同头 + 每个合同的物品/出价，按所有者隔离幂等 */
  async syncCharacterContracts(account: EveAccount, token?: string): Promise<ContractSyncCounts> {
    const accessToken = token || account.accessToken;
    const characterId = account.characterId;
    return this.syncContracts('character', characterId, accessToken, {
      headers: () => this.esi.getCharacterContracts(characterId, accessToken),
      items: (contractId) => this.esi.getCharacterContractItems(characterId, contractId, accessToken),
      bids: (contractId) => this.esi.getCharacterContractBids(characterId, contractId, accessToken),
    });
  }

  /** 军团合同同步：合同头 + 每个合同的物品/出价 */
  async syncCorporationContracts(org: Organization, token: string): Promise<ContractSyncCounts> {
    const corporationId = org.id;
    return this.syncContracts('corporation', corporationId, token, {
      headers: () => this.esi.getCorpContracts(corporationId, token),
      items: (contractId) => this.esi.getCorpContractItems(corporationId, contractId, token),
      bids: (contractId) => this.esi.getCorpContractBids(corporationId, contractId, token),
    });
  }

  /** 通用同步流程：任何单个合同的明细失败只记 warn，不影响其余合同 */
  private async syncContracts(
    ownerType: OwnerType,
    ownerId: number,
    token: string,
    fetchers: ContractFetchers,
  ): Promise<ContractSyncCounts> {
    const counts: ContractSyncCounts = { contracts: 0, items: 0, bids: 0, failed: 0 };
    if (!token) return counts;

    let headers: any[] = [];
    try {
      headers = (await fetchers.headers()) || [];
    } catch (e: any) {
      this.logger.warn(`${ownerType} ${ownerId} 合同头同步失败: ${e?.message || e}`);
      return counts;
    }
    if (!headers.length) return counts;

    // 先拉取每个合同的 items/bids，再连同合同头涉及的角色 ID 一次性批量解析名称。
    const allNameIds: number[] = [];
    for (const h of headers) allNameIds.push(h?.issuer_id, h?.assignee_id, h?.acceptor_id);
    const prepared: Array<{ header: any; items: any[]; bids: any[] }> = [];
    for (const header of headers) {
      const contractId = Number(header?.contract_id);
      let itemRows: any[] = [];
      let bidRows: any[] = [];
      try {
        itemRows = (await fetchers.items(contractId)) || [];
      } catch (e: any) {
        counts.failed++;
        this.logger.warn(`${ownerType} ${ownerId} 合同 ${contractId} 物品同步失败: ${e?.message || e}`);
      }
      try {
        bidRows = (await fetchers.bids(contractId)) || [];
        for (const b of bidRows) allNameIds.push(b?.bidder_id);
      } catch (e: any) {
        counts.failed++;
        this.logger.warn(`${ownerType} ${ownerId} 合同 ${contractId} 出价同步失败: ${e?.message || e}`);
      }
      prepared.push({ header, items: itemRows, bids: bidRows });
    }

    const names = await this.resolveNames(allNameIds);
    for (const { header, items, bids } of prepared) {
      let contract: Contract;
      try {
        contract = await this.upsertContract(ownerType, ownerId, header, names);
        counts.contracts++;
      } catch (e: any) {
        counts.failed++;
        this.logger.warn(`${ownerType} ${ownerId} 合同 ${header?.contract_id} 落库失败: ${e?.message || e}`);
        continue;
      }
      try {
        counts.items += await this.upsertItems(contract.id, items);
      } catch (e: any) {
        counts.failed++;
        this.logger.warn(`合同 ${contract.id} 物品落库失败: ${e?.message || e}`);
      }
      try {
        counts.bids += await this.upsertBids(contract.id, bids, names);
      } catch (e: any) {
        counts.failed++;
        this.logger.warn(`合同 ${contract.id} 出价落库失败: ${e?.message || e}`);
      }
    }
    return counts;
  }

  /** 名称批量解析；失败时降级为空映射，不阻断同步 */
  private async resolveNames(ids: number[]): Promise<Record<number, { name?: string; category?: string }>> {
    const unique = [...new Set(ids.map((id) => Number(id)).filter((id) => Number.isFinite(id) && id > 0))];
    if (!unique.length) return {};
    try {
      return (await this.esi.resolveNames(unique)) || {};
    } catch (e: any) {
      this.logger.warn(`合同相关名称解析失败: ${e?.message || e}`);
      return {};
    }
  }

  /** 合同头 upsert：ownerType + ownerId + externalContractId */
  private async upsertContract(
    ownerType: OwnerType,
    ownerId: number,
    raw: any,
    names: Record<number, { name?: string; category?: string }>,
  ): Promise<Contract> {
    const externalContractId = Number(raw?.contract_id);
    if (!Number.isFinite(externalContractId)) throw new Error('合同缺少 contract_id');
    const issuerId = this.asId(raw?.issuer_id);
    const assigneeId = this.asId(raw?.assignee_id);
    const acceptorId = this.asId(raw?.acceptor_id);
    const existing = await this.contracts.findOne({ where: { ownerType, ownerId, externalContractId } });
    const patch: Partial<Contract> = {
      ownerType,
      ownerId,
      externalContractId,
      type: raw?.type ?? null,
      status: raw?.status ?? null,
      title: raw?.title || raw?.description || `合同 #${externalContractId}`,
      issuerId,
      issuerName: names[issuerId]?.name ?? null,
      assigneeId,
      assigneeName: names[assigneeId]?.name ?? null,
      acceptorId,
      acceptorName: names[acceptorId]?.name ?? null,
      price: this.asNum(raw?.price),
      reward: this.asNum(raw?.reward),
      collateral: this.asNum(raw?.collateral),
      issuedAt: this.toDate(raw?.issued),
      expiresAt: this.toDate(raw?.expires_date),
      acceptedAt: this.toDate(raw?.accepted),
      completedAt: this.toDate(raw?.completed),
      raw: JSON.stringify(raw ?? {}),
    };
    return this.contracts.save(this.contracts.merge(existing ?? this.contracts.create(), patch));
  }

  /** 物品 upsert：contract + recordId；同时清理本次未再出现的旧记录 */
  private async upsertItems(contractId: number, rows: any[]): Promise<number> {
    const existing = await this.items.find({ where: { contractId } });
    const map = new Map(existing.map((e) => [Number(e.recordId), e]));
    const keep = new Set<number>();
    const batch: ContractItem[] = [];
    rows.forEach((raw, index) => {
      const recordId = Number(raw?.record_id ?? index + 1);
      if (!Number.isFinite(recordId)) return;
      keep.add(recordId);
      const patch = {
        contractId,
        recordId,
        typeId: this.asId(raw?.type_id),
        itemId: this.asId(raw?.item_id),
        quantity: this.asNum(raw?.quantity),
        isIncluded: raw?.is_included !== false,
        raw: JSON.stringify(raw ?? {}),
      };
      batch.push(this.items.merge(map.get(recordId) ?? this.items.create(), patch));
    });
    for (let i = 0; i < batch.length; i += 500) await this.items.save(batch.slice(i, i + 500));
    const stale = existing.filter((e) => !keep.has(Number(e.recordId))).map((e) => e.id);
    if (stale.length) await this.items.delete(stale);
    return batch.length;
  }

  /** 出价 upsert：bidId；同时清理本次未再出现的旧记录 */
  private async upsertBids(contractId: number, rows: any[], names: Record<number, { name?: string; category?: string }>): Promise<number> {
    const existing = await this.bids.find({ where: { contractId } });
    const map = new Map(existing.map((e) => [Number(e.bidId), e]));
    const keep = new Set<number>();
    const batch: ContractBid[] = [];
    for (const raw of rows) {
      const bidId = Number(raw?.bid_id);
      if (!Number.isFinite(bidId)) continue;
      keep.add(bidId);
      const bidderId = this.asId(raw?.bidder_id);
      const patch = {
        contractId,
        bidId,
        bidderId,
        bidderName: names[bidderId]?.name ?? null,
        price: this.asNum(raw?.price),
        date: this.toDate(raw?.date),
        raw: JSON.stringify(raw ?? {}),
      };
      batch.push(this.bids.merge(map.get(bidId) ?? this.bids.create(), patch));
    }
    for (let i = 0; i < batch.length; i += 500) await this.bids.save(batch.slice(i, i + 500));
    const stale = existing.filter((e) => !keep.has(Number(e.bidId))).map((e) => e.id);
    if (stale.length) await this.bids.delete(stale);
    return batch.length;
  }

  // ------------------------------------------------------------ 查询 ======

  /** 合同列表：多维筛选 + 分页 + 可见范围收口 */
  async list(query: ContractQuery = {}, actor?: AccessActor) {
    const qb = this.contracts.createQueryBuilder('c');
    await this.applyScope(qb, actor);
    if (query.status) qb.andWhere('c.status = :status', { status: query.status });
    if (query.type) qb.andWhere('c.type = :type', { type: query.type });
    if (query.ownerType) qb.andWhere('c.ownerType = :ownerType', { ownerType: query.ownerType });
    if (query.ownerId) qb.andWhere('c.ownerId = :ownerId', { ownerId: Number(query.ownerId) });
    if (query.keyword) {
      qb.andWhere(
        '(c.title LIKE :kw OR c.issuerName LIKE :kw OR c.assigneeName LIKE :kw OR c.acceptorName LIKE :kw OR CAST(c.externalContractId AS TEXT) LIKE :kw)',
        { kw: `%${query.keyword}%` },
      );
    }
    if (query.dateFrom) qb.andWhere('c.issuedAt >= :dateFrom', { dateFrom: query.dateFrom });
    if (query.dateTo) qb.andWhere('c.issuedAt <= :dateTo', { dateTo: this.endOfDay(query.dateTo) });
    if (query.minValue != null && Number.isFinite(Number(query.minValue))) {
      qb.andWhere('max(c.price, c.reward) >= :minValue', { minValue: Number(query.minValue) });
    }
    if (query.maxValue != null && Number.isFinite(Number(query.maxValue))) {
      qb.andWhere('max(c.price, c.reward) <= :maxValue', { maxValue: Number(query.maxValue) });
    }
    const page = Math.max(1, Math.floor(Number(query.page) || 1));
    const pageSize = Math.min(200, Math.max(1, Math.floor(Number(query.pageSize) || 50)));
    qb.orderBy('c.issuedAt', 'DESC').addOrderBy('c.id', 'DESC')
      .skip((page - 1) * pageSize).take(pageSize);
    const [items, total] = await qb.getManyAndCount();
    const ids: number[] = [];
    for (const row of items) ids.push(row.ownerId, row.issuerId, row.assigneeId, row.acceptorId);
    const names = await this.resolveDisplayNames(ids);
    return {
      items: items.map((row) => ({
        ...row,
        ownerName: names[row.ownerId] || null,
        issuerName: this.preferredName(row.issuerName, names[row.issuerId]),
        assigneeName: this.preferredName(row.assigneeName, names[row.assigneeId]),
        acceptorName: this.preferredName(row.acceptorName, names[row.acceptorId]),
      })),
      total,
      page,
      pageSize,
    };
  }

  /** 合同详情：含物品与出价；查询时批量补齐展示名称，不改表结构 */
  async detail(id: number, actor?: AccessActor) {
    const qb = this.contracts.createQueryBuilder('c').where('c.id = :id', { id: Number(id) });
    await this.applyScope(qb, actor);
    const contract = await qb.getOne();
    if (!contract) return null;
    const [items, bids] = await Promise.all([
      this.items.find({ where: { contractId: contract.id }, order: { isIncluded: 'DESC', typeId: 'ASC' } }),
      this.bids.find({ where: { contractId: contract.id }, order: { price: 'DESC' } }),
    ]);
    const ids: number[] = [contract.ownerId, contract.issuerId, contract.assigneeId, contract.acceptorId];
    for (const item of items) ids.push(item.typeId);
    for (const bid of bids) ids.push(bid.bidderId);
    const names = await this.resolveDisplayNames(ids);
    return {
      ...contract,
      ownerName: names[contract.ownerId] || null,
      issuerName: this.preferredName(contract.issuerName, names[contract.issuerId]),
      assigneeName: this.preferredName(contract.assigneeName, names[contract.assigneeId]),
      acceptorName: this.preferredName(contract.acceptorName, names[contract.acceptorId]),
      items: items.map((item) => ({ ...item, typeName: names[item.typeId] || null })),
      bids: bids.map((bid) => ({ ...bid, bidderName: this.preferredName(bid.bidderName, names[bid.bidderId]) })),
    };
  }

  /** 统计：总数、状态/类型分布、金额汇总（均按可见范围收口） */
  async stats(actor?: AccessActor) {
    const qb = this.contracts.createQueryBuilder('c');
    await this.applyScope(qb, actor);
    qb.select('c.status', 'status').addSelect('c.type', 'type')
      .addSelect('c.price', 'price').addSelect('c.reward', 'reward').addSelect('c.collateral', 'collateral');
    const rows = await qb.getRawMany();
    const byStatus: Record<string, number> = {};
    const byType: Record<string, number> = {};
    let totalValue = 0;
    let active = 0;
    for (const r of rows) {
      const status = r.status || 'unknown';
      const type = r.type || 'unknown';
      byStatus[status] = (byStatus[status] || 0) + 1;
      byType[type] = (byType[type] || 0) + 1;
      totalValue += this.asNum(r.price) + this.asNum(r.reward);
      if (status === 'outstanding' || status === 'in_progress') active++;
    }
    return { total: rows.length, active, totalValue, byStatus, byType };
  }

  /** 合同流分析：对手方资金流向、月度趋势、高频物品与异常告警 */
  async flows(actor?: AccessActor) {
    const qb = this.contracts.createQueryBuilder('c');
    await this.applyScope(qb, actor);
    const rows = await qb.orderBy('c.issuedAt', 'DESC').getMany();
    if (!rows.length) {
      return { total: 0, active: 0, income: 0, expense: 0, net: 0, counterparties: [], monthly: [], topItems: [], anomalies: [], note: '暂无合同数据' };
    }
    const itemRows = await this.findItemsChunked(rows.slice(0, 1000).map((r) => r.id));

    const flowMap = new Map<number, { id: number; name: string; income: number; expense: number; net: number; count: number; lastAt: Date | null }>();
    const monthly = new Map<string, { ym: string; income: number; expense: number; count: number }>();
    const anomalies: Array<{ kind: string; level: 'info' | 'warn'; contractId: number; title: string; detail: string; issuedAt: Date | null }> = [];
    let totalIncome = 0;
    let totalExpense = 0;
    let largeFlagged = 0;
    let selfTransferFlagged = 0;
    for (const c of rows) {
      const issued = c.issuedAt ? new Date(c.issuedAt) : null;
      const selfIssued = c.ownerId != null && c.issuerId === c.ownerId;
      const selfBuyer = c.ownerId != null && (c.assigneeId === c.ownerId || c.acceptorId === c.ownerId);
      let income = 0;
      let expense = 0;
      if (c.type === 'courier') {
        if (selfIssued) expense = this.asNum(c.reward);
        else if (selfBuyer) income = this.asNum(c.reward);
      } else {
        if (selfIssued) income = this.asNum(c.price);
        else if (selfBuyer) expense = this.asNum(c.price);
      }
      const cpId = selfIssued
        ? (c.assigneeId || c.acceptorId)
        : selfBuyer ? c.issuerId : (c.issuerId || c.assigneeId || c.acceptorId);
      if (cpId && cpId !== c.ownerId) {
        const f = flowMap.get(cpId) || { id: cpId, name: '', income: 0, expense: 0, net: 0, count: 0, lastAt: null };
        f.income += income;
        f.expense += expense;
        f.net += income - expense;
        f.count += 1;
        if (issued && (!f.lastAt || issued > f.lastAt)) f.lastAt = issued;
        flowMap.set(cpId, f);
      }
      const ym = issued ? issued.toISOString().slice(0, 7) : 'unknown';
      const m = monthly.get(ym) || { ym, income: 0, expense: 0, count: 0 };
      m.income += income;
      m.expense += expense;
      m.count += 1;
      monthly.set(ym, m);
      totalIncome += income;
      totalExpense += expense;

      // 异常：大额合同（≥ 10 亿 ISK）
      const amount = Math.max(this.asNum(c.price), this.asNum(c.reward));
      if (amount >= 1_000_000_000 && largeFlagged < 20) {
        largeFlagged += 1;
        anomalies.push({
          kind: 'large-amount', level: 'warn', contractId: c.id,
          title: `大额${c.type === 'courier' ? '运送' : '交易'}合同 #${c.externalContractId}`,
          detail: `${c.title || ''} 金额 ${amount.toLocaleString()} ISK · ${c.issuerName || c.issuerId || '?'} → ${c.assigneeName || c.acceptorName || c.assigneeId || c.acceptorId || '?'}`,
          issuedAt: issued,
        });
      }
      // 异常：疑似资产转移（发行人与接受人为同一角色且即本号）
      if (c.ownerType === 'character' && selfTransferFlagged < 10 && c.issuerId != null && c.issuerId === c.acceptorId && c.issuerId === c.ownerId) {
        selfTransferFlagged += 1;
        anomalies.push({
          kind: 'self-transfer', level: 'info', contractId: c.id,
          title: `疑似资产转移合同 #${c.externalContractId}`,
          detail: `${c.title || ''} 发行人与接受人为同一角色，金额 ${this.asNum(c.price).toLocaleString()} ISK`,
          issuedAt: issued,
        });
      }
    }
    // 异常：对手方高频往来（≥ 30 次）
    for (const f of [...flowMap.values()].sort((a, b) => b.count - a.count)) {
      if (f.count < 30 || anomalies.length >= 40) break;
      anomalies.push({
        kind: 'high-frequency', level: 'info', contractId: 0,
        title: `对手方高频往来：${f.count} 次`,
        detail: `净流量 ${Math.round(f.net).toLocaleString()} ISK（收入 ${Math.round(f.income).toLocaleString()} / 支出 ${Math.round(f.expense).toLocaleString()}）`,
        issuedAt: f.lastAt,
      });
    }

    const cpNames = flowMap.size ? await this.resolveDisplayNames([...flowMap.keys()]) : {};
    const counterparties = [...flowMap.values()]
      .sort((a, b) => Math.abs(b.net) - Math.abs(a.net))
      .slice(0, 30)
      .map((f) => ({ ...f, name: cpNames[f.id] || `#${f.id}`, income: Math.round(f.income), expense: Math.round(f.expense), net: Math.round(f.net) }));

    const itemStats = new Map<number, { typeId: number; count: number; quantity: number }>();
    for (const it of itemRows) {
      if (it.typeId == null || it.isIncluded === false) continue;
      const s = itemStats.get(it.typeId) || { typeId: it.typeId, count: 0, quantity: 0 };
      s.count += 1;
      s.quantity += Number(it.quantity) || 0;
      itemStats.set(it.typeId, s);
    }
    const topItems = [...itemStats.values()].sort((a, b) => b.quantity - a.quantity).slice(0, 30);
    const itemNames = topItems.length ? await this.resolveDisplayNames(topItems.map((t) => t.typeId)) : {};

    return {
      total: rows.length,
      active: rows.filter((r) => r.status === 'outstanding' || r.status === 'in_progress').length,
      income: Math.round(totalIncome),
      expense: Math.round(totalExpense),
      net: Math.round(totalIncome - totalExpense),
      counterparties,
      monthly: [...monthly.values()].sort((a, b) => a.ym.localeCompare(b.ym)),
      topItems: topItems.map((t) => ({ ...t, name: itemNames[t.typeId] || `#${t.typeId}` })),
      anomalies: anomalies.slice(0, 40),
      note: '资金流以合同所有者视角区分收/支：交易/拍卖/借贷按 price，运送按 reward；军团视角下成员签发的合同不计入收支、仅统计往来；异常检测含大额合同（≥10亿 ISK）、高频对手方（≥30 次）与疑似资产转移',
    };
  }

  /** 分批查询合同物品（SQLite 参数上限保护） */
  private async findItemsChunked(contractIds: number[]): Promise<ContractItem[]> {
    const out: ContractItem[] = [];
    for (let i = 0; i < contractIds.length; i += 500) {
      const chunk = await this.items.find({ where: { contractId: In(contractIds.slice(i, i + 500)) } });
      out.push(...chunk);
    }
    return out;
  }

  // ------------------------------------------------------------ 手动同步入口 ======

  /** 手动同步某角色合同：仅本人角色或平台管理员可触发 */
  async syncCharacterByAccountId(accountId: number, actor?: AccessActor) {
    const account = await this.accounts.findOne({
      where: { id: Number(accountId) },
      relations: ['user', 'platformUser'],
    });
    if (!account) throw new NotFoundException('角色账号不存在');
    if (actor && !this.isPrivileged(actor)) {
      if (account.user?.id !== actor.sub && account.platformUser?.id !== actor.sub) {
        throw new ForbiddenException('只能同步自己名下角色的合同');
      }
    }
    const token = await this.freshToken(account);
    const counts = await this.syncCharacterContracts(account, token);
    return { ok: true, accountId: account.id, characterId: account.characterId, ...counts };
  }

  /** 手动同步某军团合同：需该组织的 esi:sync 权限（守卫也已校验，这里纵深防御） */
  async syncCorporationByOrgId(orgId: number, actor?: AccessActor) {
    const org = await this.orgs.findOne({ where: { id: Number(orgId) } });
    if (!org) throw new NotFoundException('组织不存在');
    if (org.type !== 'corporation') throw new BadRequestException('仅军团支持合同同步');
    if (actor && this.access) await this.access.assertCan(actor, org.id, 'esi:sync');
    const accounts = await this.accounts.find({ where: { corporationId: org.id } });
    const director = accounts.find((a) => a.accessToken && (a.scopes || '').split(/[\s,]+/).includes(CORP_CONTRACTS_SCOPE))
      || accounts.find((a) => a.accessToken);
    if (!director) throw new BadRequestException('未找到可用的军团授权角色，请先完成 ESI 授权');
    const token = await this.freshToken(director);
    const counts = await this.syncCorporationContracts(org, token);
    return { ok: true, orgId: org.id, ...counts };
  }

  /** token 过期时刷新一次并持久化（不重试第二次） */
  private async freshToken(account: EveAccount): Promise<string> {
    const expires = account.tokenExpiresAt ? new Date(account.tokenExpiresAt).getTime() : 0;
    if (account.accessToken && expires > Date.now() + 60_000) return account.accessToken;
    if (!account.refreshToken) {
      throw refreshFailureException(new BadRequestException('无 refresh_token'), account.characterName);
    }
    let pair;
    try {
      pair = await this.esi.refreshAccessToken(account.refreshToken);
    } catch (e: any) {
      throw refreshFailureException(e, account.characterName);
    }
    account.accessToken = pair.accessToken;
    account.tokenExpiresAt = new Date(Date.now() + (pair.expiresIn || 3600) * 1000);
    if (pair.refreshToken) account.refreshToken = pair.refreshToken;
    await this.accounts.save(account);
    return account.accessToken;
  }

  // ------------------------------------------------------------ 工具 ======

  private hasAnyToken(account: EveAccount): boolean {
    return Boolean(account.accessToken || account.refreshToken);
  }

  private hasScope(scopes: string | null | undefined, scope: string): boolean {
    return new Set((scopes || '').split(/[\s,]+/).filter(Boolean)).has(scope);
  }

  /** 批量解析展示名称；Universe 不可用时降级为空映射，不阻断查询 */
  private async resolveDisplayNames(ids: number[]): Promise<Record<number, string>> {
    const unique = [...new Set(ids.map((id) => Number(id)).filter((id) => Number.isFinite(id) && id > 0))];
    if (!this.universe || !unique.length) return {};
    try {
      return (await this.universe.resolve(unique)) || {};
    } catch (e: any) {
      this.logger.warn(`合同展示名称解析失败: ${e?.message || e}`);
      return {};
    }
  }

  /** 已落库的非空名称优先，仅在缺失时采用查询时解析结果 */
  private preferredName(stored: string | null | undefined, resolved?: string): string | null {
    if (stored && stored.trim()) return stored;
    return resolved || null;
  }

  private isPrivileged(actor: AccessActor): boolean {
    if (this.access?.isPlatformPrivileged(actor.role)) return true;
    return ['super_admin', 'admin', 'officer'].includes(actor.role || '');
  }

  private async applyScope(qb: SelectQueryBuilder<Contract>, actor?: AccessActor): Promise<void> {
    if (!actor || !this.access) return;
    const scope = await this.access.scopeFor(actor);
    if (scope.unrestricted) return;
    const parts: string[] = [];
    const params: Record<string, unknown> = {};
    if (scope.characterIds.length) {
      parts.push("(c.ownerType = 'character' AND c.ownerId IN (:...cids))");
      params.cids = scope.characterIds;
    }
    if (scope.orgIds.length) {
      parts.push("(c.ownerType IN ('corporation','alliance') AND c.ownerId IN (:...oids))");
      params.oids = scope.orgIds;
    }
    qb.andWhere(parts.length ? `(${parts.join(' OR ')})` : '1 = 0', params);
  }

  private asId(value: any): number {
    const id = Number(value);
    return Number.isFinite(id) && id > 0 ? id : null;
  }

  private asNum(value: any): number {
    const n = Number(value);
    return Number.isFinite(n) ? n : 0;
  }

  private toDate(value: any): Date | null {
    if (!value) return null;
    const d = new Date(value);
    return isNaN(d.getTime()) ? null : d;
  }

  private endOfDay(value: string): string {
    return /^\d{4}-\d{2}-\d{2}$/.test(value) ? `${value}T23:59:59.999Z` : value;
  }
}
