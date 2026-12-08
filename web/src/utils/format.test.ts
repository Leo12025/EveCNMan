import { describe, expect, it } from 'vitest';
import { fmtDate, fmtDateTime, parseJson } from './format';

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
