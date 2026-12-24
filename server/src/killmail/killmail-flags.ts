/** EVE SDE invFlags：killmail 物品位置 → 中文分组与槽位名 */
export interface FlagInfo {
  group: string;
  slot: string;
  /** 是否为舰船装配（用于「去装配页查看」） */
  fitted: boolean;
}

const RACKS: Array<{ first: number; count: number; group: string; prefix: string; fitted: boolean }> = [
  { first: 11, count: 8, group: '低槽', prefix: '低槽', fitted: true },
  { first: 19, count: 8, group: '中槽', prefix: '中槽', fitted: true },
  { first: 27, count: 8, group: '高槽', prefix: '高槽', fitted: true },
  { first: 92, count: 8, group: '改装件', prefix: '改装件', fitted: true },
  { first: 125, count: 8, group: '子系统', prefix: '子系统', fitted: true },
  { first: 164, count: 8, group: '服务槽', prefix: '服务槽', fitted: true },
  { first: 159, count: 5, group: '舰载机', prefix: '舰载机挂架', fitted: true },
];

const SINGLE: Record<number, FlagInfo> = {
  5: { group: '货舱', slot: '货舱', fitted: false },
  87: { group: '无人机', slot: '无人机挂舱', fitted: true },
  88: { group: '其他', slot: '增效剂', fitted: false },
  89: { group: '其他', slot: '植入体', fitted: false },
  158: { group: '舰载机', slot: '舰载机挂舱', fitted: true },
};

const BAYS: Array<[number, number, string]> = [
  [133, 158, '专用货舱'],
];

export function describeFlag(flag: unknown): FlagInfo {
  const n = Number(flag);
  if (!Number.isFinite(n) || n < 0) return { group: '其他', slot: '其他', fitted: false };
  if (SINGLE[n]) return SINGLE[n];
  for (const rack of RACKS) {
    if (n >= rack.first && n < rack.first + rack.count) {
      return {
        group: rack.group,
        slot: `${rack.prefix}${n - rack.first + 1}`,
        fitted: true,
      };
    }
  }
  for (const [from, to, label] of BAYS) {
    if (n >= from && n < to) return { group: label, slot: label, fitted: false };
  }
  // 1..4 / 35..63 等装载弹药与特殊槽位
  if ((n >= 1 && n <= 4) || (n >= 35 && n <= 63)) {
    return { group: '弹药', slot: '弹药', fitted: false };
  }
  return { group: '其他', slot: '其他', fitted: false };
}

export const FLAG_GROUP_ORDER = [
  '高槽', '中槽', '低槽', '改装件', '子系统', '服务槽',
  '无人机', '舰载机', '弹药', '货舱', '专用货舱', '其他',
];
