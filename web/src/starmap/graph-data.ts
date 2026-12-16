/**
 * 把星图节点/星门连线转换为 ECharts graph series 可直接消费的数据结构。
 *
 * 关键：ECharts 5 的 Graph.addEdge 会把「数字类型」的 source/target 当作节点在 data 数组中的下标，
 * 而 EVE 星系 ID 是 3000xxxx 这类大整数，远超出数组长度，导致边被丢弃或错连。
 * 因此 id / source / target 统一转成字符串，让 ECharts 按节点 id 精确匹配；
 * 同时保留数值字段供高亮、航线比较与点击跳转使用。
 */
export function toEchartsGraphData(
  nodes: Array<{ id: number; [k: string]: any }>,
  links: Array<{ source: number; target: number; [k: string]: any }>,
) {
  return {
    nodes: nodes.map((n) => ({ ...n, id: String(n.id), nodeId: n.id })),
    links: links.map((l) => ({
      ...l,
      source: String(l.source),
      target: String(l.target),
      sourceId: l.source,
      targetId: l.target,
    })),
  };
}
