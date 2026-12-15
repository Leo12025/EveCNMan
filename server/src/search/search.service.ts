import { Injectable, Logger } from '@nestjs/common';
import { MembersService } from '../members/members.service';
import { OrgsService } from '../orgs/orgs.service';
import { StructuresService } from '../structures/structures.service';
import { EsiExtraService } from '../esi-extra/esi-extra.service';
import { TaxesService } from '../taxes/taxes.service';
import { WalletsService } from '../wallets/wallets.service';
import { KillmailService } from '../killmail/killmail.service';
import { SkillsService } from '../skills/skills.service';
import { AuthUser } from '../common/decorators/current-user.decorator';

export interface AppSearchHit {
  type: string;
  id: number | string;
  name: string;
  meta?: Record<string, any>;
}

/**
 * 应用数据全局搜索：复用各域「带权限收敛」的 list 方法，不直接访问仓储。
 * 每个域把 {sub, role} 作为 actor 传入，由 CorpAccessService.scopeFor 统一收口；
 * 单域失败不影响其他域结果。
 */
@Injectable()
export class SearchService {
  private readonly logger = new Logger(SearchService.name);

  constructor(
    private readonly members: MembersService,
    private readonly orgs: OrgsService,
    private readonly structures: StructuresService,
    private readonly extra: EsiExtraService,
    private readonly taxes: TaxesService,
    private readonly wallets: WalletsService,
    private readonly killmails: KillmailService,
    private readonly skills: SkillsService,
  ) {}

  async searchApp(keyword: string, actor: AuthUser, limit = 5): Promise<AppSearchHit[]> {
    const kw = (keyword || '').trim();
    if (!kw) return [];
    const cap = Math.min(Math.max(limit, 1), 10);
    const a = { sub: actor.sub, role: actor.role };
    const out: AppSearchHit[] = [];

    const collect = async (label: string, fn: () => Promise<AppSearchHit[]>) => {
      try {
        const hits = await fn();
        out.push(...hits.slice(0, cap));
      } catch (e) {
        this.logger.warn(`应用搜索[${label}]失败: ${(e as Error).message}`);
      }
    };

    await Promise.all([
      collect('member', async () => {
        const res: any = await this.members.list({ search: kw, page: 1, pageSize: cap } as any, a as any);
        return (res.items || []).map((m: any) => ({
          type: 'member', id: m.characterId, name: m.characterName || `角色 #${m.characterId}`,
          meta: { orgId: m.orgId, corpName: m.corporationName || m.orgName },
        }));
      }),
      collect('org', async () => {
        const rows: any[] = await this.orgs.list({ search: kw }, a as any);
        return rows.map((o) => ({
          type: 'org', id: o.id, name: o.name,
          meta: { orgType: o.type, ticker: o.ticker },
        }));
      }),
      collect('structure', async () => {
        const res: any = await this.structures.list({ search: kw, page: 1, pageSize: cap }, a as any);
        return (res.items || []).map((s: any) => ({
          type: 'structure', id: s.id, name: s.name || s.typeName || `建筑 ${s.id}`,
          meta: { systemName: s.systemName, typeName: s.typeName, state: s.state },
        }));
      }),
      collect('intel', async () => {
        const res: any = await this.extra.list(a as any, { search: kw, page: 1, pageSize: cap });
        return (res.items || []).map((r: any) => ({
          type: 'intel', id: r.id, name: r.title || `${r.domain} #${r.id}`,
          meta: { domain: r.domain, ownerName: r.ownerName },
        }));
      }),
      collect('tax', async () => {
        const res: any = await this.taxes.list({ search: kw, page: 1, pageSize: cap }, a as any);
        return (res.items || []).map((t: any) => ({
          type: 'tax', id: t.id, name: `${t.characterName} · ${t.year}-${t.month}`,
          meta: { amount: t.amount, orgName: t.orgName, characterId: t.characterId },
        }));
      }),
      collect('wallet', async () => {
        const res: any = await this.wallets.journals({ search: kw, page: 1, pageSize: cap }, a as any);
        return (res.items || []).map((j: any) => ({
          type: 'wallet', id: j.journalId, name: j.characterName || `${j.refType || '交易'} #${j.journalId}`,
          meta: { refType: j.refType, amount: j.amount, characterId: j.characterId },
        }));
      }),
      collect('killmail', async () => {
        const res: any = await this.killmails.list(a as any, { q: kw, page: 1, pageSize: cap } as any);
        return (res.items || []).map((k: any) => ({
          type: 'killmail', id: k.killmailId, name: k.victimCharacterName || `击杀 #${k.killmailId}`,
          meta: { shipName: k.victimShipName, systemName: k.solarSystemName, killTime: k.killTime },
        }));
      }),
      collect('skill', async () => {
        const res: any = await this.skills.mySkills(a as any, { q: kw, page: 1, pageSize: cap });
        return (res.items || []).map((s: any) => ({
          type: 'skill', id: s.skillId || s.id, name: s.name,
          meta: { characterId: s.characterId, trainedLevel: s.trainedLevel },
        }));
      }),
    ]);

    return out;
  }
}
