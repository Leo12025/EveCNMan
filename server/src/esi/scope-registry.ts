/**
 * ESI Scope 注册表（参考云平台 RAM「系统策略 + 自定义策略」模型）。
 *
 * - 每个 scope 含分类、中文简介、风险等级、适用授权类型与默认勾选；
 * - 提供只读 / 个人标准 / 军团管理三套默认模板，另支持自定义勾选；
 * - buildAuthorizeUrl 仅接受注册表内的 scope，避免传入无效 scope 导致 SSO 返回 invalid_scope；
 * - 清单严格对齐国服官方 swagger.json（当前 v1.19）的 securityDefinitions.evesso.scopes。
 */

export type ScopeCategory =
  | 'character'
  | 'asset'
  | 'wallet'
  | 'skill'
  | 'location'
  | 'social'
  | 'market'
  | 'industry'
  | 'fleet'
  | 'corporation'
  | 'universe'
  | 'other';

export type ScopeRisk = 'low' | 'medium' | 'high';
export type ScopeGroup = 'personal' | 'corp';

export interface ScopeMeta {
  id: string;
  label: string;
  category: ScopeCategory;
  risk: ScopeRisk;
  group: ScopeGroup;
  description: string;
  /** 是否在「只读基础」模板中默认勾选 */
  readOnly: boolean;
}

export interface ScopeTemplate {
  id: string;
  name: string;
  description: string;
  scopes: string[];
  /** 模板对应的 token 写入目标；自定义模板由前端按勾选内容决定 */
  tokenTarget?: 'personal' | 'corp' | 'both';
}

type ScopeDef = [
  id: string,
  label: string,
  category: ScopeCategory,
  risk: ScopeRisk,
  group: ScopeGroup,
  description: string,
  readOnly: boolean,
];

const DEFS: ScopeDef[] = [
  // ---- 个人授权（角色级，登录/绑定默认）----
  // 以国服官方 swagger.json v1.19 的 securityDefinitions.evesso.scopes 为准。
  ['esi-wallet.read_character_wallet.v1', '角色钱包余额', 'wallet', 'medium', 'personal', '查看角色 ISK 余额（只读）。', true],
  ['esi-bookmarks.read_character_bookmarks.v1', '角色书签', 'social', 'low', 'personal', '查看角色的空间书签与文件夹（只读）。', false],
  ['esi-calendar.read_calendar_events.v1', '日历事件', 'social', 'low', 'personal', '查看角色日历事件（只读）。', false],
  ['esi-calendar.respond_calendar_events.v1', '日历事件响应', 'social', 'medium', 'personal', '接受或拒绝角色日历邀请（写操作）。', false],
  ['esi-characters.read_agents_research.v1', '代理人研究', 'character', 'low', 'personal', '查看角色的代理人研究进度（只读）。', false],
  ['esi-characters.read_blueprints.v1', '角色蓝图', 'industry', 'medium', 'personal', '查看角色拥有的蓝图与科研数据（只读）。', true],
  ['esi-characters.read_contacts.v1', '角色联系人', 'social', 'medium', 'personal', '查看角色联系人列表与声望（只读）。', false],
  ['esi-characters.read_corporation_roles.v1', '角色军团职位', 'character', 'low', 'personal', '查看角色在当前军团的职位与角色授予情况（只读）。', true],
  ['esi-characters.read_fatigue.v1', '跃迁疲劳', 'character', 'low', 'personal', '查看角色跃迁疲劳状态（只读）。', true],
  ['esi-characters.read_fw_stats.v1', '势力战争战绩', 'character', 'low', 'personal', '查看角色势力战争统计（只读）。', true],
  ['esi-characters.read_loyalty.v1', '忠诚点', 'wallet', 'low', 'personal', '查看角色各军团忠诚点余额（只读）。', true],
  ['esi-characters.read_medals.v1', '角色勋章', 'character', 'low', 'personal', '查看角色获得的勋章（只读）。', true],
  ['esi-characters.read_notifications.v1', '角色通知', 'social', 'medium', 'personal', '查看角色通知与提醒（只读）。', false],
  ['esi-characters.read_opportunities.v1', '角色机会', 'character', 'low', 'personal', '查看角色已完成的机会任务（只读）。', true],
  ['esi-characters.read_standings.v1', '角色声望', 'social', 'low', 'personal', '查看角色对 NPC/军团/联盟的声望（只读）。', true],
  ['esi-characters.read_titles.v1', '角色头衔', 'character', 'low', 'personal', '查看角色获得的军团头衔（只读）。', true],
  ['esi-characters.write_contacts.v1', '管理联系人', 'social', 'medium', 'personal', '添加/修改/删除角色联系人与收藏（写操作）。', false],
  ['esi-clones.read_clones.v1', '克隆体', 'character', 'low', 'personal', '查看角色的克隆体配置（只读）。', true],
  ['esi-clones.read_implants.v1', '植入体', 'character', 'low', 'personal', '查看角色已安装的植入体（只读）。', true],
  ['esi-contracts.read_character_contracts.v1', '角色合同', 'market', 'medium', 'personal', '查看角色的合同记录（只读）。', false],
  ['esi-fittings.read_fittings.v1', '角色配装', 'fleet', 'low', 'personal', '查看角色保存的舰船配装（只读）。', false],
  ['esi-fittings.write_fittings.v1', '修改配装', 'fleet', 'high', 'personal', '新增或删除角色舰船配装（写操作）。', false],
  ['esi-fleets.read_fleet.v1', '舰队信息', 'fleet', 'medium', 'personal', '查看角色所在舰队信息（只读）。', false],
  ['esi-fleets.write_fleet.v1', '管理舰队', 'fleet', 'high', 'personal', '修改/解散舰队并邀请成员（写操作）。', false],
  ['esi-industry.read_character_jobs.v1', '角色制造任务', 'industry', 'low', 'personal', '查看角色的制造与科研任务（只读）。', true],
  ['esi-industry.read_character_mining.v1', '角色采矿记录', 'industry', 'low', 'personal', '查看角色的采矿日志（只读）。', true],
  ['esi-industry.read_corporation_mining.v1', '军团采矿记录', 'industry', 'medium', 'personal', '查看角色所在军团的采矿日志（只读）。', false],
  ['esi-killmails.read_killmails.v1', '角色击毁记录', 'universe', 'low', 'personal', '查看角色近期击毁报告（只读）。', true],
  ['esi-location.read_location.v1', '角色位置', 'location', 'low', 'personal', '查看角色当前所在星系/空间站（只读）。', true],
  ['esi-location.read_online.v1', '在线状态', 'location', 'low', 'personal', '查看角色在线时长与登录状态（只读）。', true],
  ['esi-location.read_ship_type.v1', '当前舰船', 'location', 'low', 'personal', '查看角色当前驾驶的舰船类型（只读）。', true],
  ['esi-mail.organize_mail.v1', '整理邮件', 'social', 'medium', 'personal', '标记已读、删除邮件或修改邮件标签（写操作）。', false],
  ['esi-mail.read_mail.v1', '阅读邮件', 'social', 'medium', 'personal', '读取角色邮件正文与列表（只读）。', false],
  ['esi-mail.send_mail.v1', '发送邮件', 'social', 'high', 'personal', '以角色身份发送邮件（写操作，需谨慎授予）。', false],
  ['esi-markets.read_character_orders.v1', '角色挂单', 'market', 'medium', 'personal', '查看角色的市场买卖挂单（只读）。', true],
  ['esi-markets.structure_markets.v1', '建筑市场', 'market', 'medium', 'personal', '查看角色可访问的建筑市场挂单（只读）。', false],
  ['esi-planets.manage_planets.v1', '管理行星', 'industry', 'medium', 'personal', '管理角色行星建筑与安装设置（写操作）。', false],
  ['esi-search.search_structures.v1', '建筑搜索', 'universe', 'low', 'personal', '按角色权限搜索空间建筑（只读）。', false],
  ['esi-skills.read_skillqueue.v1', '技能队列', 'skill', 'low', 'personal', '查看角色的技能训练队列（只读）。', true],
  ['esi-skills.read_skills.v1', '角色技能', 'skill', 'low', 'personal', '查看角色已学习的技能与等级（只读）。', true],
  ['esi-ui.open_window.v1', '打开游戏窗口', 'other', 'medium', 'personal', '通过 ESI 在客户端打开信息/市场窗口。', false],
  ['esi-ui.write_waypoint.v1', '设置导航点', 'other', 'medium', 'personal', '向角色客户端下达导航航点（写操作）。', false],
  ['esi-universe.read_structures.v1', '建筑信息', 'universe', 'low', 'personal', '查看角色可访问的空间建筑详细信息（只读）。', false],

  // ---- 军团授权（军团管理级，需角色具备军团职位）----
  ['esi-alliances.read_contacts.v1', '联盟联系人', 'corporation', 'medium', 'corp', '查看角色所属联盟的联系人列表（只读）。', false],
  ['esi-bookmarks.read_corporation_bookmarks.v1', '军团书签', 'corporation', 'medium', 'corp', '查看军团书签（只读）。', false],
  ['esi-corporations.read_blueprints.v1', '军团蓝图', 'corporation', 'medium', 'corp', '查看军团蓝图与科研数据（只读）。', false],
  ['esi-corporations.read_contacts.v1', '军团联系人', 'corporation', 'medium', 'corp', '查看军团联系人列表（只读）。', false],
  ['esi-corporations.read_container_logs.v1', '集装箱日志', 'corporation', 'medium', 'corp', '查看军团集装箱访问日志（只读）。', false],
  ['esi-corporations.read_corporation_membership.v1', '军团成员', 'corporation', 'medium', 'corp', '查看军团成员列表（只读）。', false],
  ['esi-corporations.read_divisions.v1', '军团部门', 'corporation', 'low', 'corp', '查看军团钱包/资产部门划分（只读）。', false],
  ['esi-corporations.read_facilities.v1', '军团设施', 'corporation', 'low', 'corp', '查看军团所属设施列表（只读）。', false],
  ['esi-corporations.read_fw_stats.v1', '军团势力战争战绩', 'corporation', 'low', 'corp', '查看军团势力战争统计（只读）。', false],
  ['esi-corporations.read_medals.v1', '军团勋章', 'corporation', 'low', 'corp', '查看军团勋章与颁发记录（只读）。', false],
  ['esi-corporations.read_standings.v1', '军团声望', 'corporation', 'medium', 'corp', '查看军团声望（只读）。', false],
  ['esi-corporations.read_starbases.v1', '军团星港', 'corporation', 'medium', 'corp', '查看军团所属星港与增强状态（只读）。', false],
  ['esi-corporations.read_structures.v1', '军团建筑', 'corporation', 'high', 'corp', '查看军团建筑（含强化时间与管理员，敏感）。', false],
  ['esi-corporations.read_titles.v1', '军团头衔定义', 'corporation', 'low', 'corp', '查看军团头衔定义（只读）。', false],
  ['esi-corporations.track_members.v1', '成员追踪', 'corporation', 'medium', 'corp', '查看军团成员追踪信息（含加入时间等）。', false],
  ['esi-contracts.read_corporation_contracts.v1', '军团合同', 'corporation', 'medium', 'corp', '查看军团合同（只读）。', false],
  ['esi-industry.read_corporation_jobs.v1', '军团制造', 'corporation', 'medium', 'corp', '查看军团制造任务（只读）。', false],
  ['esi-killmails.read_corporation_killmails.v1', '军团击毁', 'corporation', 'low', 'corp', '查看军团击毁报告（只读）。', false],
  ['esi-markets.read_corporation_orders.v1', '军团挂单', 'corporation', 'medium', 'corp', '查看军团市场买卖挂单（只读）。', false],
  ['esi-planets.read_customs_offices.v1', '行星海关', 'corporation', 'medium', 'corp', '查看军团行星海关与税收配置（只读）。', false],
  ['esi-wallet.read_corporation_wallets.v1', '军团钱包', 'corporation', 'high', 'corp', '查看军团钱包余额与流水（敏感）。', false],
];

export const SCOPE_REGISTRY: ScopeMeta[] = DEFS.map(
  ([id, label, category, risk, group, description, readOnly]) => ({ id, label, category, risk, group, description, readOnly }),
);

export const SCOPE_IDS = SCOPE_REGISTRY.map((s) => s.id);

export const SCOPE_CATEGORY_LABELS: Record<ScopeCategory, string> = {
  character: '角色信息',
  asset: '资产',
  wallet: '钱包财务',
  skill: '技能',
  location: '位置',
  social: '社交邮件',
  market: '市场合同',
  industry: '制造工业',
  fleet: '舰队配装',
  corporation: '军团管理',
  universe: '宇宙信息',
  other: '客户端交互',
};

/** 个人授权默认 scope 清单（与 esi.service.ts 原 PERSONAL_SCOPES 一致） */
export const PERSONAL_SCOPES = SCOPE_REGISTRY.filter((s) => s.group === 'personal').map((s) => s.id);
/** 军团授权追加 scope 清单（与原 CORP_SCOPES 一致） */
export const CORP_SCOPES = SCOPE_REGISTRY.filter((s) => s.group === 'corp').map((s) => s.id);

export const SCOPE_TEMPLATES: ScopeTemplate[] = [
  {
    id: 'readonly',
    name: '只读基础',
    description: '仅授予角色级只读权限，不含写操作与军团管理数据；写入个人 Token。',
    scopes: SCOPE_REGISTRY.filter((s) => s.readOnly).map((s) => s.id),
    tokenTarget: 'personal',
  },
  {
    id: 'personal',
    name: '个人标准',
    description: '个人授权默认全套权限（含邮件、市场、舰队、工业等），不含军团管理数据；写入个人 Token。',
    scopes: PERSONAL_SCOPES,
    tokenTarget: 'personal',
  },
  {
    id: 'corp',
    name: '军团管理',
    description: '军团管理权限（含验证所需的角色 scope），仅写入军团 Token；不会生成个人 Token。',
    scopes: [...PERSONAL_SCOPES, ...CORP_SCOPES],
    tokenTarget: 'corp',
  },
  {
    id: 'full',
    name: '全量',
    description: '个人标准 + 军团管理全部权限；同时写入军团 Token 与个人 Token，个人侧也可直接使用。',
    scopes: [...PERSONAL_SCOPES, ...CORP_SCOPES],
    tokenTarget: 'both',
  },
  { id: 'custom', name: '自定义', description: '按需求逐项勾选 scope，适合最小权限原则。', scopes: [] },
];

/** 校验 scope 列表，返回 { valid, invalid }；仅注册表内的 scope 视为合法 */
export function validateScopes(input: string[]): { valid: string[]; invalid: string[] } {
  const known = new Set(SCOPE_IDS);
  const valid: string[] = [];
  const invalid: string[] = [];
  for (const s of input || []) {
    if (known.has(s)) valid.push(s);
    else invalid.push(s);
  }
  return { valid: [...new Set(valid)], invalid: [...new Set(invalid)] };
}
