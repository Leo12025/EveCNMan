import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { WalletBalance } from '../common/entities/wallet-balance.entity';
import { WalletJournal } from '../common/entities/wallet-journal.entity';
import { Organization } from '../common/entities/organization.entity';
import { AccessActor, CorpAccessService } from '../access/corp-access.service';

@Injectable()
export class WalletsService {
  constructor(
    @InjectRepository(WalletBalance) private readonly balances: Repository<WalletBalance>,
    @InjectRepository(WalletJournal) private readonly journalRepo: Repository<WalletJournal>,
    @InjectRepository(Organization) private readonly orgs: Repository<Organization>,
    private readonly access: CorpAccessService,
  ) {}

  /** 军团钱包结算：各分部余额 + 汇总 + 近 6 个月军税流入 */
  async corporationSettle(orgId: number, actor: AccessActor) {
    const scope = await this.access.scopeFor(actor);
    const orgQb = this.orgs.createQueryBuilder('o').where('o.id = :orgId', { orgId });
    this.access.applyOrgColumnScope(orgQb, scope, 'o.id');
    const org = await orgQb.getOne();
    if (!org) return null;

    const balancesQb = this.balances.createQueryBuilder('b')
      .where('b.ownerType = :t AND b.ownerId = :orgId', { t: 'corporation', orgId })
      .orderBy('b.division', 'ASC');
    this.access.applyOrgColumnScope(balancesQb, scope, 'b.ownerId');
    const balances = await balancesQb.getMany();
    const total = balances.reduce((s, b) => s + (b.balance || 0), 0);

    const journalQb = this.journalRepo
      .createQueryBuilder('j')
      .select(`strftime('%Y-%m', j.date)`, 'ym')
      .addSelect('SUM(j.amount)', 'total')
      .where('j.ownerType = :t AND j.ownerId = :orgId AND j.refType IN (:...types) AND j.amount > 0', {
        t: 'corporation',
        orgId,
        types: ['player_tax', 'player_donation'],
      })
      .groupBy(`strftime('%Y-%m', j.date)`)
      .orderBy('ym', 'DESC')
      .limit(6);
    this.access.applyOrgColumnScope(journalQb, scope, 'j.ownerId');
    const taxInflow: Array<{ ym: string; total: number }> = await journalQb.getRawMany();

    return {
      orgId,
      orgName: org.name,
      balances,
      total,
      taxInflow,
    };
  }

  /** 钱包日志分页查询 */
  async journals(opts: { orgId?: number; ownerType?: 'corporation' | 'character'; refType?: string; page?: number; pageSize?: number; search?: string }, actor: AccessActor) {
    const page = opts.page || 1;
    const pageSize = Math.min(opts.pageSize || 20, 100);
    const qb = this.journalRepo.createQueryBuilder('j').orderBy('j.date', 'DESC');
    const scope = await this.access.scopeFor(actor);
    // ownerId 随 ownerType 变化：军团钱包是组织 ID，角色钱包是角色 ID
    if (opts.ownerType === 'character') this.access.applyCharacterScope(qb, scope, 'j.ownerId');
    else this.access.applyOrgColumnScope(qb, scope, 'j.ownerId');
    if (opts.ownerType) qb.andWhere('j.ownerType = :t', { t: opts.ownerType });
    if (opts.orgId) qb.andWhere('j.ownerId = :orgId', { orgId: opts.orgId });
    if (opts.refType) qb.andWhere('j.refType = :refType', { refType: opts.refType });
    if (opts.search) qb.andWhere('j.characterName LIKE :s', { s: `%${opts.search}%` });

    const [items, total] = await qb.skip((page - 1) * pageSize).take(pageSize).getManyAndCount();
    return { items, total };
  }

  /** 常见交易类型（用于筛选下拉） */
  async refTypes(actor: AccessActor) {
    const qb = this.journalRepo
      .createQueryBuilder('j')
      .select('j.refType', 'refType')
      .addSelect('COUNT(*)', 'count')
      .groupBy('j.refType')
      .orderBy('count', 'DESC');
    this.access.applyOrgColumnScope(qb, await this.access.scopeFor(actor), 'j.ownerId');
    return qb.getRawMany();
  }
}
