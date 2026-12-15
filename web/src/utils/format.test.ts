import { describe, expect, it } from 'vitest';
import { fmtDate, fmtDateTime, fmtDurationHours, parseJson } from './format';

describe('时长自动适配', () => {
  it('按 月/天/小时 换算并省略零值单位', () => {
    expect(fmtDurationHours(2370)).toBe('3月8天18小时');
    expect(fmtDurationHours(2922)).toBe('4月1天18小时');
    expect(fmtDurationHours(26)).toBe('1天2小时');
    expect(fmtDurationHours(12)).toBe('12小时');
    expect(fmtDurationHours(720)).toBe('1月');
    expect(fmtDurationHours(0)).toBe('0小时');
  });

  it('非法或空值返回占位符', () => {
    expect(fmtDurationHours(null)).toBe('-');
    expect(fmtDurationHours(undefined)).toBe('-');
    expect(fmtDurationHours(NaN)).toBe('-');
  });
});

describe('parseJson', () => {
  it('解析合法 JSON 字符串', () => {
    expect(parseJson('{"passed":true}', { passed: false })).toEqual({ passed: true });
  });

  it('脏数据返回兜底值', () => {
    expect(parseJson('{broken', { passed: false })).toEqual({ passed: false });
    expect(parseJson(null, [])).toEqual([]);
  });
});

describe('日期格式化', () => {
  it('无效日期返回占位符', () => {
    expect(fmtDate('not-a-date')).toBe('-');
    expect(fmtDateTime('not-a-date')).toBe('-');
  });
});
