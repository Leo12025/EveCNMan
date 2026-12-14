import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { EsiService } from '../esi/esi.service';
import { UniverseService } from '../universe/universe.service';
import { NotifyService } from '../notify/notify.service';
import { Diplomacy, Membership, VisitorAlert } from '../common/entities';
import { VisitorRule } from './visitor-rule.entity';
import { VisitorVerdict } from './visitor-alert.entity';
import { AuthUser } from '../common/decorators/current-user.decorator';
import { SubmitVisitorDto, UpdateVisitorStatusDto } from './dto/visitor-alert.dto';
import { CreateVisitorRuleDto, UpdateVisitorRuleDto } from './dto/visitor-rule.dto';

interface Judgment {
  verdict: VisitorVerdict;
  relation: 'blue' | 'neutral' | 'red' | null;
  matchSource: string;
  reason: string;
  shouldAlert: boolean;
}

@Injectable()
export class VisitorAlertService {
  constructor(
    @InjectRepository(VisitorAlert) private readonly alerts: Repository<VisitorAlert>,
    @InjectRepository(VisitorRule) private readonly rules: Repository<VisitorRule>,
    @InjectRepository(Diplomacy) private readonly diplomacy: Repository<Diplomacy>,
    @InjectRepository(Membership) private readonly memberships: Repository<Membership>,
    private readonly esi: EsiService,
    private readonly universe: UniverseService,
    private readonly notify: NotifyService,
  ) {}

  // ---- 许可规则 CRUD ----
  listRules() {
    return this.rules.find({ order: { priority: 'DESC', id: 'DESC' } });
  }

  async createRule(dto: CreateVisitorRuleDto) {
    const rule = this.rules.create({
      ...dto,
      targetName: dto.targetName ?? null,
      priority: dto.priority ?? 0,
      enabled: dto.enabled ?? true,
      note: dto.note ?? null,
    });
    return this.rules.save(rule);
  }

  async updateRule(id: number, dto: UpdateVisitorRuleDto) {
    const rule = await this.rules.findOne({ where: { id } });
    if (!rule) throw new NotFoundException('规则不存在');
    Object.assign(rule, dto);
    return this.rules.save(rule);
  }

  async deleteRule(id: number) {
    await this.rules.delete(id);
    return { deleted: id };
  }

  // ---- 预警记录 ----
  list(limit = 50) {
    return this.alerts.find({ order: { createdAt: 'DESC' }, take: Math.min(Math.max(limit, 1), 200) });
  }

  async updateStatus(id: number, dto: UpdateVisitorStatusDto) {
    await this.alerts.update(id, { status: dto.status });
    return this.alerts.findOne({ where: { id } });
  }

  /** 提交本地来人：识别身份 → 分层许可判定 → 推送预警 */
  async submit(user: AuthUser, dto: SubmitVisitorDto) {
    const name = dto.name.trim();
    const base: Partial<VisitorAlert> = {
      submittedName: name,
      submittedBy: user?.sub ?? null,
      submittedByUsername: user?.username ?? null,
      note: dto.note ?? null,
      status: 'pending',
      verdict: 'unknown',
      shouldAlert: true,
    };

    // 1) 名称 → 角色 ID
    let characterId: number | null = null;
    try {
      const matches: any = await this.esi.postUniverseIds([name]);
      characterId = matches?.characters?.[0]?.id ?? null;
    } catch { /* 名称解析失败按未知处理 */ }

    let corporationId: number | null = null;
    let allianceId: number | null = null;
    let characterName: string | null = null;
    let corporationName: string | null = null;
    let allianceName: string | null = null;

    if (characterId) {
      base.characterId = characterId;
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

    // 2) 分层许可判定
    const judgment = await this.judge(characterId, corporationId, allianceId);
    Object.assign(base, judgment);

    const alert = await this.alerts.save(this.alerts.create(base));

    // 3) 推送（放行不推送）
    if (judgment.shouldAlert) {
      const label: Record<VisitorVerdict, string> = {
        allow: '放行', warn: '中立来人', red: '红名警告', unknown: '身份未知',
      };
      const lines = [
        `提交人：${user?.username || '未知'}`,
        `角色：${characterName || name}${characterId ? ` (#${characterId})` : ''}`,
        `军团：${corporationName || (corporationId ? `#${corporationId}` : '未知')}`,
        `联盟：${allianceName || (allianceId ? `#${allianceId}` : '无/未知')}`,
        `判定：${label[judgment.verdict]}（${judgment.matchSource}）`,
        `理由：${judgment.reason}`,
      ];
      if (dto.note) lines.push(`备注：${dto.note}`);
      await this.notify.push({
        title: `来人预警 · ${label[judgment.verdict]} · ${characterName || name}`,
        body: lines.join('\n'),
        channel: 'inapp',
        event: 'visitor',
        meta: {
          alertId: alert.id,
          verdict: judgment.verdict,
          matchSource: judgment.matchSource,
          relation: judgment.relation,
          characterId,
          corporationId,
          allianceId,
        },
      });
    }

    return alert;
  }

  /**
   * 分层判定（优先级从高到低）：
   * 1. 角色专属规则  2. 联盟规则  3. 军团规则
   * 4. 本组织成员    5. 外交蓝/红名单  6. 默认中立/未知
   */
  private async judge(characterId: number | null, corporationId: number | null, allianceId: number | null): Promise<{
    verdict: VisitorVerdict;
    relation: 'blue' | 'neutral' | 'red' | null;
    matchSource: string;
    reason: string;
    shouldAlert: boolean;
  }> {
    const toVerdict = (action: string): VisitorVerdict =>
      action === 'allow' ? 'allow' : action === 'red' ? 'red' : 'warn';

    // 1~3) 自定义许可规则：角色 > 联盟 > 军团，同级按 priority 降序
    const targets: Array<{ scope: string; id: number | null; label: string }> = [
      { scope: 'character', id: characterId, label: '角色专属规则' },
      { scope: 'alliance', id: allianceId, label: '联盟规则' },
      { scope: 'corporation', id: corporationId, label: '军团规则' },
    ];
    for (const t of targets) {
      if (!t.id) continue;
      const rules = await this.rules.find({
        where: { scope: t.scope as any, targetId: t.id, enabled: true },
        order: { priority: 'DESC' },
      });
      if (rules.length) {
        const rule = rules[0];
        return {
          verdict: toVerdict(rule.action),
          relation: rule.action === 'allow' ? 'blue' : rule.action === 'red' ? 'red' : 'neutral',
          matchSource: `rule-${t.scope}`,
          reason: `${t.label}命中：${rule.targetName || '#' + rule.targetId} → ${rule.action}`,
          shouldAlert: rule.action !== 'allow',
        };
      }
    }

    // 4) 本系统管理的组织成员：放行
    if (corporationId) {
      const member = await this.memberships.findOne({ where: { orgId: corporationId } }).catch(() => null);
      if (member) {
        return {
          verdict: 'allow', relation: 'blue', matchSource: 'member',
          reason: '属于本系统管理的组织成员，放行', shouldAlert: false,
        };
      }
    }

    // 5) 外交名单：联盟优先于军团，红名优先于蓝名
    const ids = [allianceId, corporationId].filter((n): n is number => Number.isFinite(n) && n > 0);
    if (ids.length) {
      const rows = await this.diplomacy.find({ where: ids.map((id) => ({ targetId: id })) });
      const rank: Record<string, number> = { red: 3, neutral: 2, blue: 1 };
      const hit = rows.sort((a, b) => (rank[b.relation] || 0) - (rank[a.relation] || 0))[0];
      if (hit) {
        return {
          verdict: toVerdict(hit.relation),
          relation: hit.relation,
          matchSource: 'diplomacy',
          reason: `外交名单命中：${hit.targetName || '#' + hit.targetId} → ${hit.relation}`,
          shouldAlert: hit.relation !== 'blue',
        };
      }
    }

    // 6) 默认
    const known = !!(characterId || corporationId || allianceId);
    return {
      verdict: known ? 'warn' : 'unknown',
      relation: null,
      matchSource: 'default',
      reason: known ? '未命中任何许可规则，按中立处理' : '无法识别角色身份',
      shouldAlert: true,
    };
  }
}
