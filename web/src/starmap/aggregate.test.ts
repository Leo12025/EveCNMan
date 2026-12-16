import { describe, expect, it } from 'vitest';
import { buildConstellationGraph, filterConstellationGraph } from './aggregate';

function gate(destinationSystemId: number, stargateId = 50000000 + destinationSystemId) {
  return { stargateId, destinationSystemId, destinationName: `#${destinationSystemId}` };
}

function treeFixture() {
  return [
    {
      id: 10000001, name: '区域 A', kind: 'region', children: [
        {
          id: 20000001, name: '星座 A1', kind: 'constellation', children: [
            { id: 30000001, name: '系统 1', security: 0.9, stargates: [gate(30000002), gate(30000011)] },
            { id: 30000002, name: '系统 2', security: 0.7, stargates: [gate(30000001)] },
          ],
        },
        {
          id: 20000002, name: '星座 A2', kind: 'constellation', children: [
            { id: 30000011, name: '系统 3', security: 0.1, stargates: [gate(30000001), gate(30000021)] },
          ],
        },
      ],
    },
    {
      id: 10000002, name: '区域 B', kind: 'region', children: [
        {
          id: 20000003, name: '星座 B1', kind: 'constellation', children: [
            { id: 30000021, name: '系统 4', security: 0.0, stargates: [gate(30000011)] },
          ],
        },
      ],
    },
  ];
}

function hierarchyFixture() {
  return {
    regions: [{ id: 10000001, name: '区域 A' }, { id: 10000002, name: '区域 B' }],
    constellations: [
      { id: 20000001, name: '星座 A1', meta: { position: { x: 0, y: 0, z: 0 }, region_id: 10000001, systems: [30000001, 30000002] } },
      { id: 20000002, name: '星座 A2', meta: { position: { x: 100, y: 0, z: 0 }, region_id: 10000001, systems: [30000011] } },
      { id: 20000003, name: '星座 B1', meta: { position: { x: 200, y: 0, z: 0 }, region_id: 10000002, systems: [30000021] } },
    ],
  };
}

describe('星座级聚合图', () => {
  it('按星座生成节点，归一化坐标并计算平均安全等级', () => {
    const graph = buildConstellationGraph(treeFixture(), hierarchyFixture());
    expect(graph.nodes).toHaveLength(3);
    const a1 = graph.nodes.find((n) => n.id === 20000001)!;
    expect(a1).toMatchObject({ kind: 'constellation', name: '星座 A1', regionId: 10000001, systemCount: 2, security: 0.8, x: -1000 });
    expect(graph.nodes.find((n) => n.id === 20000002)!.x).toBe(0);
    expect(graph.nodes.find((n) => n.id === 20000003)!.x).toBe(1000);
  });

  it('把跨星座星门聚合为一条连线并忽略星座内连接', () => {
    const graph = buildConstellationGraph(treeFixture(), hierarchyFixture());
    expect(graph.links).toHaveLength(2);
    const a1a2 = graph.links.find((l) => (l.source === 20000001 && l.target === 20000002) || (l.source === 20000002 && l.target === 20000001))!;
    expect(a1a2.count).toBe(2);
    expect(a1a2.targetName).toBeTruthy();
    expect(graph.links.some((l) => l.source === l.target)).toBe(false);
  });

  it('按区域过滤后只保留区域内星座与两端均在内的连线', () => {
    const graph = buildConstellationGraph(treeFixture(), hierarchyFixture());
    const regionA = filterConstellationGraph(graph, 10000001);
    expect(regionA.nodes.map((n) => n.id)).toEqual([20000001, 20000002]);
    expect(regionA.links).toHaveLength(1);
    expect(regionA.links[0]).toMatchObject({ source: 20000001, target: 20000002 });
  });

  it('无区域过滤时返回原图，空数据不会抛错', () => {
    const graph = buildConstellationGraph(treeFixture(), hierarchyFixture());
    expect(filterConstellationGraph(graph, null)).toBe(graph);
    expect(buildConstellationGraph([], {})).toEqual({ nodes: [], links: [] });
  });

  it('层级字典缺少星座时仍可从层级树补全名称与所属区域', () => {
    const graph = buildConstellationGraph(treeFixture(), { regions: [], constellations: [] });
    expect(graph.nodes).toHaveLength(3);
    expect(graph.nodes.find((n) => n.id === 20000003)).toMatchObject({ name: '星座 B1', regionId: 10000002, x: 0 });
    expect(graph.links).toHaveLength(2);
  });
});
