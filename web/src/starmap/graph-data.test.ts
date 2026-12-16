import { describe, expect, it } from 'vitest';
import createGraphFromNodeEdge from 'echarts/lib/chart/helper/createGraphFromNodeEdge.js';
import { toEchartsGraphData } from './graph-data';

function buildEchartsEdges(nodes: any[], links: any[]) {
  const model = { get: () => null, getEncode: () => null } as any;
  return createGraphFromNodeEdge(nodes, links, model, true).edges.length;
}

describe('星图力导向连线（ECharts graph 端点匹配）', () => {
  const nodes = [
    { id: 30000777, name: 'A' },
    { id: 30000778, name: 'B' },
    { id: 30000779, name: 'C' },
  ];
  // 真实星门成对存在（A→B、B→A）
  const links = [
    { source: 30000777, target: 30000778, stargateId: 50000001 },
    { source: 30000778, target: 30000777, stargateId: 50000002 },
  ];

  it('数字 ID 的星系连线会被 ECharts 当成数组下标而丢失', () => {
    expect(buildEchartsEdges(nodes, links)).toBe(0);
  });

  it('转换后按字符串 id 关联，全部星门连线都保留', () => {
    const graph = toEchartsGraphData(nodes, links);
    expect(graph.nodes[0].id).toBe('30000777');
    expect(graph.links[0].source).toBe('30000777');
    expect(buildEchartsEdges(graph.nodes, graph.links)).toBe(links.length);
  });

  it('保留数字字段供高亮/航线比对/点击跳转使用', () => {
    const graph = toEchartsGraphData(nodes, links);
    expect(graph.nodes[0].nodeId).toBe(30000777);
    expect(graph.links[0]).toMatchObject({ sourceId: 30000777, targetId: 30000778, stargateId: 50000001 });
  });

  it('不修改原始 props 数据', () => {
    const n = [{ id: 1, name: 'X' }];
    const l = [{ source: 1, target: 2 }];
    toEchartsGraphData(n, l);
    expect(n[0].id).toBe(1);
    expect(l[0].source).toBe(1);
  });
});
