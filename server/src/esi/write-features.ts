/** ESI 写操作功能注册表：所有能力默认关闭，须由超级管理员在后台开启 */
export type WriteRisk = 'low' | 'medium' | 'high';

export interface WriteFeatureDef {
  key: string;
  label: string;
  description: string;
  risk: WriteRisk;
  group: string;
  scopes: string[];
}

export const WRITE_FEATURES: WriteFeatureDef[] = [
  { key: 'ui.openWindow', label: '打开客户端窗口', description: '在角色客户端打开信息/市场/合同/新邮件窗口，需客户端在线。', risk: 'low', group: '客户端交互', scopes: ['esi-ui.open_window.v1'] },
  { key: 'ui.waypoint', label: '设置导航航点', description: '向角色客户端下达自动导航航点，需客户端在线。', risk: 'low', group: '客户端交互', scopes: ['esi-ui.write_waypoint.v1'] },
  { key: 'calendar.respond', label: '日历邀请响应', description: '接受、暂定或拒绝角色收到的日历事件邀请。', risk: 'low', group: '社交日历', scopes: ['esi-calendar.respond_calendar_events.v1'] },
  { key: 'mail.organize', label: '邮件整理', description: '将邮件标记为已读、删除邮件或修改邮件标签。', risk: 'low', group: '社交邮件', scopes: ['esi-mail.organize_mail.v1'] },
  { key: 'contacts.write', label: '联系人管理', description: '添加、修改、删除角色联系人及收藏，或发布联系人公告。', risk: 'low', group: '社交邮件', scopes: ['esi-contacts.write_contacts.v1'] },
  { key: 'bookmarks.write', label: '书签管理', description: '创建或删除角色空间书签与书签文件夹。', risk: 'low', group: '客户端交互', scopes: ['esi-bookmarks.write_bookmarks.v1'] },
  { key: 'mail.send', label: '发送邮件', description: '以角色身份向指定收件人发送邮件（支持批量收件人）。', risk: 'medium', group: '社交邮件', scopes: ['esi-mail.send_mail.v1'] },
  { key: 'fittings.write', label: '舰船配装管理', description: '新增或删除角色保存的舰船配装。', risk: 'medium', group: '舰队配装', scopes: ['esi-fittings.write_fittings.v1'] },
  { key: 'orders.cancel', label: '撤销市场挂单', description: '撤销角色或军团的市场买卖挂单。', risk: 'medium', group: '市场合同', scopes: ['esi-markets.write_character_orders.v1'] },
  { key: 'contracts.respond', label: '合同处理', description: '接受或拒绝角色收到的合同。', risk: 'medium', group: '市场合同', scopes: ['esi-contracts.write_character_contracts.v1'] },
  { key: 'skills.queue', label: '技能队列管理', description: '向角色技能训练队列添加技能或移除队列中的技能。', risk: 'medium', group: '技能', scopes: ['esi-skills.write_skillqueue.v1'] },
  { key: 'calendar.manage', label: '日历事件管理', description: '创建、修改或删除角色日历事件。', risk: 'high', group: '社交日历', scopes: ['esi-calendar.write_calendar_events.v1'] },
  { key: 'clones.manage', label: '克隆体管理', description: '购买克隆体或切换当前激活的克隆。', risk: 'high', group: '角色信息', scopes: ['esi-clones.write_clones.v1'] },
  { key: 'fleet.manage', label: '舰队管理', description: '创建/解散舰队，邀请或踢出成员，调整舰队编组。', risk: 'high', group: '舰队配装', scopes: ['esi-fleets.write_fleet.v1'] },
  { key: 'assets.move', label: '资产移动', description: '移动角色或军团资产（需客户端在线，高风险）。', risk: 'high', group: '资产', scopes: ['esi-assets.write_assets.v1'] },
];

export const WRITE_FEATURE_MAP = new Map(WRITE_FEATURES.map((f) => [f.key, f]));
export const WRITE_FEATURE_KEYS = WRITE_FEATURES.map((f) => f.key);

export const WRITE_RISK_LABEL: Record<WriteRisk, string> = {
  low: '低风险',
  medium: '中风险',
  high: '高风险',
};

export function isWriteFeature(key: string): boolean {
  return WRITE_FEATURE_MAP.has(key);
}
