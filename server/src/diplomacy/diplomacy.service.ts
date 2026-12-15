import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { Diplomacy, DiploRelation } from './diplomacy.entity';
import { Transfer, TransferStatus } from './transfer.entity';
import { AccessActor, CorpAccessService } from '../access/corp-access.service';

@Injectable()
export class DiplomacyService {
  constructor(
    @InjectRepository(Diplomacy) private readonly diplo: Repository<Diplomacy>,
    @InjectRepository(Transfer) private readonly transfers: Repository<Transfer>,
    private readonly access: CorpAccessService,
  ) {}

  // ---------- 外交关系 ----------
  async list(orgId: number, actor: AccessActor) {
    const qb = this.diplo.createQueryBuilder('d');
    this.access.applyOrgColumnScope(qb, await this.access.scopeFor(actor), 'd.orgId');
    if (orgId) qb.andWhere('d.orgId = :o', { o: orgId });
    return qb.getMany();
  }

  async upsert(dto: { orgId: number; orgType?: string; targetId: number; targetName?: string; relation?: DiploRelation; standing?: number; note?: string }, actor: AccessActor) {
    await this.access.assertCan(actor, Number(dto.orgId), 'diplomacy:manage');
    return this.diplo.save(this.diplo.create({ ...dto, orgType: dto.orgType || 'corporation', relation: dto.relation || 'neutral', standing: dto.standing ?? 0 }));
  }

  async remove(id: number, actor: AccessActor) {
    const row = await this.diplo.findOne({ where: { id } });
    if (!row) throw new NotFoundException('外交关系不存在');
    await this.access.assertCan(actor, row.orgId, 'diplomacy:manage');
    return this.diplo.delete(id);
  }

  /** 按名单关系获取（蓝/红名单） */
  async relationList(orgId: number, relation: DiploRelation, actor: AccessActor) {
    const qb = this.diplo.createQueryBuilder('d');
    this.access.applyOrgColumnScope(qb, await this.access.scopeFor(actor), 'd.orgId');
    if (orgId) qb.andWhere('d.orgId = :o', { o: orgId });
    qb.andWhere('d.relation = :r', { r: relation });
    return qb.getMany();
  }

  // ---------- 转会 ----------
  async createTransfer(dto: Partial<Transfer>, actor: AccessActor) {
    await this.access.assertCan(actor, Number(dto.fromOrgId), 'diplomacy:manage');
    return this.transfers.save(this.transfers.create({ ...dto, status: dto.status || 'requested' }));
  }

  async listTransfers(status: string | undefined, actor: AccessActor) {
    const qb = this.transfers.createQueryBuilder('t').orderBy('t.createdAt', 'DESC');
    // 转会记录没有单一 orgId 列，按申请角色收口到统一可见角色范围
    this.access.applyCharacterScope(qb, await this.access.scopeFor(actor), 't.characterId');
    if (status) qb.andWhere('t.status = :s', { s: status });
    return qb.getMany();
  }

  async reviewTransfer(id: number, approve: boolean, note: string | undefined, actor: AccessActor) {
    const t = await this.transfers.findOne({ where: { id } });
    if (!t) throw new NotFoundException('转会申请不存在');
    await this.access.assertCan(actor, t.fromOrgId, 'diplomacy:manage');
    if (t.status !== 'requested') throw new Error('该申请已处理');
    t.status = approve ? ('approved' as TransferStatus) : ('rejected' as TransferStatus);
    if (note) t.note = note;
    return this.transfers.save(t);
  }

  async completeTransfer(id: number, actor: AccessActor) {
    const t = await this.transfers.findOne({ where: { id } });
    if (!t) throw new NotFoundException('转会申请不存在');
    await this.access.assertCan(actor, t.fromOrgId, 'diplomacy:manage');
    t.status = 'done';
    return this.transfers.save(t);
  }
}
