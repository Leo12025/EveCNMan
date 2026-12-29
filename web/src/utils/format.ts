/** 数字格式化：1.23M / 456K / 1.2B */
export function fmtNumber(n: number | null | undefined): string {
  if (n == null || isNaN(n)) return '0';
  const abs = Math.abs(n);
  if (abs >= 1e12) return (n / 1e12).toFixed(2) + 'T';
  if (abs >= 1e9) return (n / 1e9).toFixed(2) + 'B';
  if (abs >= 1e6) return (n / 1e6).toFixed(2) + 'M';
  if (abs >= 1e3) return (n / 1e3).toFixed(1) + 'K';
  return n.toFixed(0);
}

/**
 * 小时数自动适配为「月 / 天 / 小时」可读文本（月按 30 天、天按 24 小时换算）。
 * 仅展示非零单位：2370 -> 3月8天18小时；26 -> 1天2小时；12 -> 12小时。
 */
export function fmtDurationHours(value: number | null | undefined): string {
  if (value == null || !Number.isFinite(Number(value))) return '-';
  const total = Math.max(0, Math.floor(Number(value)));
  if (total === 0) return '0小时';
  const months = Math.floor(total / 720);
  const days = Math.floor((total % 720) / 24);
  const hours = total % 24;
  const parts: string[] = [];
  if (months) parts.push(`${months}月`);
  if (days) parts.push(`${days}天`);
  if (hours) parts.push(`${hours}小时`);
  return parts.join('');
}

/** ISK 完整显示（千分位） */
export function fmtIsk(n: number | null | undefined): string {
  if (n == null || isNaN(n)) return '0 ISK';
  return n.toLocaleString('zh-CN', { maximumFractionDigits: 0 }) + ' ISK';
}

export function fmtDate(d: string | Date | null | undefined): string {
  if (!d) return '-';
  const date = new Date(d);
  if (isNaN(date.getTime())) return '-';
  return date.toLocaleDateString('zh-CN');
}

export function fmtDateTime(d: string | Date | null | undefined): string {
  if (!d) return '-';
  const date = new Date(d);
  if (isNaN(date.getTime())) return '-';
  return date.toLocaleString('zh-CN', { hour12: false });
}

/** 安全解析后端 JSON 字符串字段，脏数据返回兜底值而不中断渲染 */
export function parseJson<T>(value: unknown, fallback: T): T {
  if (typeof value !== 'string' || !value.trim()) return fallback;
  try {
    return JSON.parse(value) as T;
  } catch {
    return fallback;
  }
}

/**
 * 外部图片地址协议自适应：https 页面把 http 图源升级为 https（避免混合内容被拦截），
 * 其余原样返回；配合 <meta name="referrer" content="no-referrer"> 不向图床发送来源页。
 */
export function extImg(url: string | null | undefined): string {
  const u = String(url || '').trim();
  if (!u) return '';
  if (/^http:\/\//i.test(u) && typeof window !== 'undefined' && window.location.protocol === 'https:') {
    return u.replace(/^http:/i, 'https:');
  }
  return u;
}
