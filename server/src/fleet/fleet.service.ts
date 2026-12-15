import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { Fleet } from './fleet.entity';
import { FleetSignup } from './fleet-signup.entity';
import { NotifyService } from '../notify/notify.service';
import { AccessActor, CorpAccessService } from '../access/corp-access.service';

@Injectable()
export class FleetService {
  constructor(
    @InjectRepository(Fleet) private readonly fleets: Repository<Fleet>,
    @InjectRepository(FleetSignup) private readonly signups: Repository<FleetSignup>,
    private readonly notify: NotifyService,
    private readonly access: CorpAccessService,
  ) {}

  async create(dto: Partial<Fleet>, actor: AccessActor) {
    await this.access.assertCan(actor, Number(dto.orgId), 'fleet:manage');
    return this.fleets.save(this.fleets.create({ ...dto, status: dto.status || 'draft' }));
  }

  async list(query: { orgId?: number; status?: string }, actor: AccessActor) {
    const qb = this.fleets.createQueryBuilder('f').orderBy('f.scheduledAt', 'DESC');
    this.access.applyOrgColumnScope(qb, await this.access.scopeFor(actor), 'f.orgId');
    if (query.orgId) qb.andWhere('f.orgId = :o', { o: query.orgId });
    if (query.status) qb.andWhere('f.status = :s', { s: query.status });
    return qb.getMany();
  }

  async detail(id: number, actor: AccessActor) {
    const qb = this.fleets.createQueryBuilder('f').where('f.id = :id', { id });
    this.access.applyOrgColumnScope(qb, await this.access.scopeFor(actor), 'f.orgId');
    const f = await qb.getOne();
    if (!f) throw new NotFoundException('舰队不存在');
    const members = await this.signups.find({ where: { fleetId: id } });
    return { ...f, members };
  }

  async update(id: number, patch: Partial<Fleet>, actor: AccessActor) {
    const f = await this.fleets.findOne({ where: { id } });
    if (!f) throw new NotFoundException('舰队不存在');
    await this.access.assertCan(actor, f.orgId, 'fleet:manage');
    Object.assign(f, patch);
    return this.fleets.save(f);
  }

  /** 集结 Ping：标记已发送并触发外部渠道推送 */
  async sendPing(id: number, channels: string, actor: AccessActor) {
    const f = await this.fleets.findOne({ where: { id } });
    if (!f) throw new NotFoundException('舰队不存在');
    await this.access.assertCan(actor, f.orgId, 'fleet:manage');
    f.pingSent = true;
    f.pingChannels = channels;
    f.status = 'active';
    const saved = await this.fleets.save(f);
    const when = f.scheduledAt ? new Date(f.scheduledAt).toLocaleString('zh-CN') : '尽快';
    const body = `【${f.title}】集结令已发布！时间：${when}\n地点：${f.location || '待定'}\n备注：${f.description || '无'}`;
    try {
      await this.notify.push({
        title: `集结 Ping：${f.title}`,
        body,
        channel: 'inapp',
        event: 'ping',
        meta: { fleetId: id, channels },
      });
      // 按用户选择的外部渠道推送到 webhook
      for (const ch of (channels || '').split(',').filter(Boolean)) {
        await this.notify.push({ title: `集结 Ping：${f.title}`, body, channel: ch as any, event: 'ping', meta: { fleetId: id } });
      }
    } catch (e) {
      // 通知失败不影响主线
    }
    return saved;
  }

  async signup(dto: { fleetId: number; characterId: number; characterName?: string; role?: string }, actor: AccessActor) {
    const fleet = await this.fleets.findOne({ where: { id: dto.fleetId } });
    if (!fleet) throw new NotFoundException('舰队不存在');
    // 报名是成员自服务：只要能看见该舰队即可报名，不要求军团管理权限
    const scope = await this.access.scopeFor(actor);
    if (!scope.unrestricted && !scope.orgIds.includes(fleet.orgId)) {
      throw new ForbiddenException('无权报名该组织的舰队');
    }
    return this.signups.save(this.signups.create(dto));
  }

  async setAttendance(id: number, attended: boolean, actor: AccessActor) {
    const signup = await this.signups.findOne({ where: { id } });
    if (!signup) throw new NotFoundException('舰队登记不存在');
    const fleet = await this.fleets.findOne({ where: { id: signup.fleetId } });
    if (!fleet) throw new NotFoundException('舰队不存在');
    await this.access.assertCan(actor, fleet.orgId, 'fleet:manage');
    return this.signups.update(id, { attended });
  }

  /** 参与度与奖金统计 */
  async participationStats(orgId: number, actor: AccessActor) {
    const qb = this.signups
      .createQueryBuilder('s')
      .select('s.characterId', 'characterId')
      .addSelect('s.characterName', 'characterName')
      .addSelect('COUNT(*)', 'fleets')
      .addSelect('SUM(CASE WHEN s.attended = 1 THEN 1 ELSE 0 END)', 'attended')
      .innerJoin(Fleet, 'f', 'f.id = s.fleetId')
      .where('f.orgId = :o', { o: orgId });
    this.access.applyOrgColumnScope(qb, await this.access.scopeFor(actor), 'f.orgId');
    return qb
      .groupBy('s.characterId, s.characterName')
      .orderBy('attended', 'DESC')
      .getRawMany();
  }
}
