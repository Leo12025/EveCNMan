import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { EsiService } from '../esi/esi.service';
import { UniverseService } from '../universe/universe.service';
import { NotifyService } from '../notify/notify.service';
import { Diplomacy, Membership, VisitorAlert } from '../common/entities';
import { VisitorVerdict } from './visitor-alert.entity';
import { AuthUser } from '../common/decorators/current-user.decorator';
import { SubmitVisitorDto, UpdateVisitorStatusDto } from './dto/visitor-alert.dto';

@Injectable()
export class VisitorAlertService {
  constructor(
    @InjectRepository(VisitorAlert) private readonly alerts: Repository<VisitorAlert>,
    @InjectRepository(Diplomacy) private readonly diplomacy: Repository<Diplomacy>,
    @InjectRepository(Membership) private readonly memberships: Repository<Membership>,
    private readonly esi: EsiService,
    private readonly universe: UniverseService,
    private readonly notify: NotifyService,
  ) {}

  list(limit = 50) {
    return this.alerts.find({ order: { createdAt: 'DESC' }, take: Math.min(Math.max(limit, 1), 200) });
  }

  async updateStatus(id: number, dto: UpdateVisitorStatusDto) {
    await this.alerts.update(id, { status: dto.status });
    return this.alerts.findOne({ where: { id } });
  }

  /** 提交本地来人：识别身份 → 外交许可判定 → 推送预警 */
  async submit(user: AuthUser, dto: SubmitVisitorDto) {
    const name = dto.name.trim();
    const base: Partial<VisitorAlert> = {
      submittedName: name,
      submittedBy: user?.sub ?? null,
      submittedByUsername: user?.username ?? null,
      note: dto.note ?? null,
      status: 'pending',
      verdict: 'unknown',
    };

    // 1) 名称 → 角色 ID
    let characterId: number | null = null;
    try {
      const matches: any = await this.esi.postUniverseIds([name]);
      characterId = matches?.characters?.[0]?.id ?? null;
    } catch { /* 名称解析失败按未知处理 */ }

    let corporationId: number | null = null;
    let allianceId: number | null = null;
    let corporationName: string | null = null;
    let allianceName: string | null = null;
    let characterName: string | null = null;

    if (characterId) {
      base.characterId = characterId;
      // 2) 角色详情 → 军团/联盟
      try {
        const info: any = await this.esi.getCharacter(characterId);
        characterName = info?.name ?? name;
        corporationId = info?.corporation_id ?? null;
        allianceId = info?.alliance_id ?? null;
      } catch { /* 角色详情失败 */ }
      const ids = [characterId, corporationId, allianceId].filter((n): n is number => Number.isFinite(n) && n > 0);
      const names = ids.length ? await this.universe.resolve(ids) : {};
      characterName = names[characterId] || characterName || name;
      corporationName = corporationId ? names[corporationId] || null : null;
      allianceName = allianceId ? names[allianceId] || null : null;
    }

    Object.assign(base, { characterName, corporationId, corporationName, allianceId, allianceName });

    // 3) 许可判定：本组织成员优先放行；否则查外交蓝/红名单
    const verdictInfo = await this.judge(corporationId, allianceId);
    Object.assign(base, verdictInfo);

    const alert = await this.alerts.save(this.alerts.create(base));

    // 4) 推送站内信 + webhook（event=visitor）
    const shouldPush = verdictInfo.verdict !== 'allow';
    if (shouldPush) {
      const label: Record<VisitorVerdict, string> = {
        allow: '放行', warn: '中立来人', red: '红名警告', unknown: '身份未知',
      };
      const lines = [
        `提交人：${user?.username || '未知'}`,
        `角色：${characterName || name}${characterId ? ` (#${characterId})` : ''}`,
        `军团：${corporationName || (corporationId ? `#${corporationId}` : '未知')}`,
        `联盟：${allianceName || (allianceId ? `#${allianceId}` : '无/未知')}`,
        `判定：${label[verdictInfo.verdict]}`,
      ];
      if (dto.note) lines.push(`备注：${dto.note}`);
      await this.notify.push({
        title: `来人预警 · ${label[verdictInfo.verdict]} · ${characterName || name}`,
        body: lines.join('\n'),
        channel: 'inapp',
        event: 'visitor',
        meta: {
          alertId: alert.id,
          verdict: verdictInfo.verdict,
          relation: verdictInfo.relation,
          characterId,
          corporationId,
          allianceId,
        },
      });
    }

    return alert;
  }

  private async judge(corporationId: number | null, allianceId: number | null): Promise<{ verdict: VisitorVerdict; relation: 'blue' | 'neutral' | 'red' | null }> {
    // 本系统管理的组织成员：放行
    if (corporationId) {
      const member = await this.memberships.findOne({ where: { orgId: corporationId } }).catch(() => null);
      if (member) return { verdict: 'allow', relation: 'blue' };
    }
    const ids = [corporationId, allianceId].filter((n): n is number => Number.isFinite(n) && n > 0);
    if (!ids.length) return { verdict: 'unknown', relation: null };
    const rows = await this.diplomacy.find({ where: ids.map((id) => ({ targetId: id })) });
    const rank: Record<string, number> = { red: 3, neutral: 2, blue: 1 };
    const hit = rows.sort((a, b) => (rank[b.relation] || 0) - (rank[a.relation] || 0))[0];
    if (!hit) return { verdict: 'warn', relation: null };
    if (hit.relation === 'blue') return { verdict: 'allow', relation: 'blue' };
    if (hit.relation === 'red') return { verdict: 'red', relation: 'red' };
    return { verdict: 'warn', relation: 'neutral' };
  }
}
