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
