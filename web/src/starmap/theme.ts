/** EVE 星图统一配色（深空主题） */
export const MAP_THEME = {
  bg: '#050914',
  panel: '#0a1226',
  grid: '#16203a',
  gridStrong: '#243352',
  high: '#4ade80',
  low: '#fbbf24',
  null: '#f87171',
  accent: '#5eead4',
  accent2: '#818cf8',
  link: '#3b82f6',
  linkHighlight: '#5eead4',
  highlight: '#ffffff',
  text: '#c6cfe8',
  textDim: '#7d89a8',
};

export function secColorHex(sec: number): string {
  return sec >= 0.5 ? MAP_THEME.high : sec >= 0.1 ? MAP_THEME.low : MAP_THEME.null;
}

export function secColorNum(sec: number): number {
  return parseInt(secColorHex(sec).slice(1), 16);
}

/** 安全等级分区名 */
export function secClass(sec: number): 'high' | 'low' | 'null' {
  return sec >= 0.5 ? 'high' : sec >= 0.1 ? 'low' : 'null';
}

/** 势力配色池：按 ownerId 稳定哈希取色，避免联盟过多时颜色不够用 */
const FACTION_PALETTE = [
  '#60a5fa', '#f472b6', '#a78bfa', '#34d399', '#fb923c', '#22d3ee',
  '#e879f9', '#facc15', '#4ade80', '#f87171', '#818cf8', '#2dd4bf',
];

/** 无主权（高安等）中性色 */
export const NO_SOV_COLOR = '#64748b';

export function ownerColorHex(ownerId: number | null | undefined): string {
  if (!ownerId) return NO_SOV_COLOR;
  return FACTION_PALETTE[Math.abs(Math.floor(ownerId)) % FACTION_PALETTE.length];
}

export function ownerColorNum(ownerId: number | null | undefined): number {
  return parseInt(ownerColorHex(ownerId).slice(1), 16);
}
