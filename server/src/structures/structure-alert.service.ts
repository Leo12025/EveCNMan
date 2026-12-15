import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository, LessThan } from 'typeorm';
import { StructureAlert, StructureAlertType } from './structure-alert.entity';
import { Structure } from '../common/entities/structure.entity';
import { AccessActor, CorpAccessService } from '../access/corp-access.service';

@Injectable()
export class StructureAlertService {
  constructor(
    @InjectRepository(StructureAlert) private readonly alerts: Repository<StructureAlert>,
    @InjectRepository(Structure) private readonly structures: Repository<Structure>,
    private readonly access: CorpAccessService,
  ) {}

  /** 生成燃料/易损窗口提醒（幂等：同类结构同类型当天只生成一次） */
  async generateAlerts(filter: { corporationId?: number; allianceId?: number }, actor?: AccessActor) {
    const orgId = filter.corporationId ?? filter.allianceId ?? 0;
    // 定时任务无 actor（遍历所有托管军团）；来自控制器的调用按目标组织校验军团权限
    if (actor) await this.access.assertCan(actor, orgId, 'structure:alert');
    const list = await this.structures.find({ where: filter });
    const created: StructureAlert[] = [];
    const today = new Date().toDateString();
    for (const s of list) {
      // 燃料不足（<24 小时提醒，<6 小时严重）
      if (s.fuelExpiresHours != null && s.fuelExpiresHours <= 24) {
        const exists = await this.alerts
          .createQueryBuilder('a')
          .where(`a.structureId = :sid AND a.type = 'fuel-low' AND date(a.createdAt) = date('now')`, { sid: s.id })
          .getOne();
        if (!exists) {
          const severity = s.fuelExpiresHours <= 6 ? 'critical' : 'warning';
          const a = await this.alerts.save(
            this.alerts.create({
              structureId: String(s.id),
              orgId,
              type: 'fuel-low',
              message: `结构 ${s.typeName || s.id}（${s.systemName || ''}）燃料仅剩 ${s.fuelExpiresHours} 小时，请及时补给`,
              severity,
              channels: 'discord,wechat,inapp',
            }),
          );
          created.push(a);
        }
      }
      // 易损窗口临近（30 分钟内开启）
      if (s.nextVulnerableStart) {
        const start = new Date(s.nextVulnerableStart);
        const minutes = (start.getTime() - Date.now()) / 60000;
        if (minutes > 0 && minutes <= 30) {
          const exists = await this.alerts
            .createQueryBuilder('a')
            .where(`a.structureId = :sid AND a.type = 'vulnerable' AND date(a.createdAt) = date('now')`, { sid: s.id })
            .getOne();
          if (!exists) {
            const a = await this.alerts.save(
              this.alerts.create({
                structureId: String(s.id),
                orgId,
                type: 'vulnerable',
                message: `结构 ${s.typeName || s.id}（${s.systemName || ''}）将于 ${start.toLocaleString()} 进入易损窗口`,
                severity: 'warning',
                channels: 'inapp',
              }),
            );
            created.push(a);
          }
        }
      }
    }
    return { generated: created.length, alerts: created };
  }

  /** 手动创建一条结构告警（如权限变更通知） */
  async create(
    structureId: string,
    type: string,
    title: string,
    message: string,
    orgId?: number,
    severity: 'info' | 'warning' | 'critical' = 'warning',
  ) {
    const a = await this.alerts.save(
      this.alerts.create({
        structureId: String(structureId),
        orgId: orgId ?? 0,
        type: type as StructureAlertType,
        title,
        message,
        severity,
        channels: 'inapp',
      }),
    );
    return a;
  }

  async list(corporationId?: number, limit = 50, actor?: AccessActor) {
    const qb = this.alerts.createQueryBuilder('a').orderBy('a.createdAt', 'DESC').take(limit);
    if (corporationId) qb.andWhere('a.orgId = :o', { o: corporationId });
    if (actor) this.access.applyOrgColumnScope(qb, await this.access.scopeFor(actor), 'a.orgId');
    return qb.getMany();
  }

  async resolve(id: number, actor: AccessActor) {
    const alert = await this.alerts.findOne({ where: { id } });
    if (!alert) throw new NotFoundException('结构告警不存在');
    // 按告警真实归属校验，避免跨组织处理告警
    await this.access.assertCan(actor, alert.orgId, 'structure:alert');
    return this.alerts.update(id, { resolved: true });
  }
}
