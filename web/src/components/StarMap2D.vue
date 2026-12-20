<template>
  <div ref="el" class="starmap-2d"></div>
</template>

<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, watch } from 'vue';
import * as echarts from 'echarts';
import { MAP_THEME, ownerColorHex, secColorHex } from '../starmap/theme';
import { toEchartsGraphData } from '../starmap/graph-data';

const props = defineProps<{
  nodes: any[];
  links: any[];
  layout: 'force' | 'plane';
  highlightId?: number | null;
  routePath?: number[];
  colorMode?: 'security' | 'owner';
}>();
const emit = defineEmits<{
  (e: 'node-click', id: number): void;
  (e: 'link-click', targetId: number): void;
}>();

const el = ref<HTMLDivElement | null>(null);
let chart: echarts.ECharts | null = null;

const tooltipStyle = {
  backgroundColor: MAP_THEME.panel,
  borderColor: MAP_THEME.gridStrong,
  textStyle: { color: MAP_THEME.text, fontSize: 12 },
  extraCssText: 'border-radius:8px;box-shadow:0 8px 24px rgba(0,0,0,.5);',
};

function routeSet() { return new Set(props.routePath || []); }
function routeEdgeSet() {
  const s = new Set<string>();
  const p = props.routePath || [];
  for (let i = 0; i < p.length - 1; i++) s.add(`${p[i]}-${p[i + 1]}`);
  return s;
}
function isEdgeInRoute(a: number, b: number, edges: Set<string>) {
  return edges.has(`${a}-${b}`) || edges.has(`${b}-${a}`);
}

function baseSymbolSize(n: any) {
  if (n.kind === 'constellation') return Math.min(30, 9 + Math.sqrt(Number(n.systemCount) || 1) * 3.2);
  return Math.max(6, 7 + Number(n.security || 0) * 5);
}

/** 势力模式下无主权节点用中性色；聚合星座节点没有 sovereignty 字段，继续按安全等级着色 */
function nodeColor(n: any): string {
  if (props.colorMode === 'owner' && n.sovereignty) return ownerColorHex(n.sovereignty.ownerId);
  return secColorHex(n.security);
}

function nodeTooltipHtml(n: any, onRoute: boolean) {
  const color = onRoute ? MAP_THEME.accent : nodeColor(n);
  const routeTag = onRoute ? ' · <span style="color:#5eead4">航线节点</span>' : '';
  if (n.kind === 'constellation') {
    return `<div style="min-width:180px"><b style="color:${color}">${n.name}</b> 星座 #${n.id}<br/>区域 #${n.regionId ?? '—'} · ${n.systemCount ?? 0} 星系 · 安全均值 <b style="color:${color}">${Number(n.security || 0).toFixed(2)}</b>${routeTag}<br/><span style="color:#7d89a8">点击下钻到该星座星系</span></div>`;
  }
  const sec = Number(n.security || 0);
  const extra = n.boundary ? ' · <span style="color:#fbbf24">跨星域边界</span>' : '';
  const sov = n.sovereignty?.ownerName
    ? `<br/>所属势力 <b style="color:${ownerColorHex(n.sovereignty.ownerId)}">${n.sovereignty.ownerName}</b>` : '';
  return `<div style="min-width:160px"><b style="color:${color}">${n.name}</b> #${n.id}<br/>安全等级 <b>${sec.toFixed(1)}</b> · ${sec >= 0.5 ? '高安' : sec >= 0.1 ? '低安' : '00区'}${extra}${routeTag}${sov}<br/><span style="color:#7d89a8">点击查看详情 / 星门跳转</span></div>`;
}

function linkTooltipHtml(l: any) {
  if (l.count) {
    return `<div style="min-width:160px">星座连接 · <b>${l.count}</b> 条星门<br/>→ <b>${l.targetName || '#' + l.target}</b>（星座 #${l.target}）<br/><span style="color:#7d89a8">点击下钻到目标星座</span></div>`;
  }
  return `<div style="min-width:150px">星门 <b>#${l.stargateId}</b><br/>${l.source} → <b>${l.targetName}</b> (#${l.target})<br/>${l.boundary ? '<span style="color:#fbbf24">跨星域星门，点击跳转</span>' : '<span style="color:#7d89a8">点击跳转目标星系</span>'}</div>`;
}

function planeBounds() {
  const xs: number[] = [];
  const ys: number[] = [];
  for (const n of props.nodes) {
    const x = Number(n.x);
    const y = Number(n.y);
    if (Number.isFinite(x)) xs.push(x);
    if (Number.isFinite(y)) ys.push(y);
  }
  if (!xs.length || !ys.length) return { minX: -1150, maxX: 1150, minY: -1150, maxY: 1150 };
  return {
    minX: Math.min(...xs) - 80, maxX: Math.max(...xs) + 80,
    minY: Math.min(...ys) - 80, maxY: Math.max(...ys) + 80,
  };
}

function nodeItem(n: any, isHi: boolean, onRoute: boolean) {
  const color = onRoute ? MAP_THEME.accent : nodeColor(n);
  return {
    color: isHi ? MAP_THEME.highlight : color,
    borderColor: onRoute ? MAP_THEME.accent : (isHi ? MAP_THEME.accent : color),
    borderWidth: onRoute || isHi ? 3 : 1,
    opacity: n.boundary ? 0.55 : 1,
    shadowBlur: isHi || onRoute ? 24 : (n.boundary ? 0 : 8),
    shadowColor: isHi || onRoute ? MAP_THEME.accent : color,
  };
}

function forceOption() {
  const highlight = props.highlightId;
  const rs = routeSet();
  const nodes = props.nodes.map((n) => {
    const isHi = n.id === highlight;
    const onRoute = rs.has(n.id);
    return {
      id: n.id,
      name: n.name,
      value: n.security,
      symbolSize: isHi ? baseSymbolSize(n) + 6 : onRoute ? baseSymbolSize(n) + 3 : baseSymbolSize(n),
      itemStyle: nodeItem(n, isHi, onRoute),
      label: {
        show: isHi || onRoute || props.nodes.length <= 120,
        color: isHi ? MAP_THEME.highlight : (onRoute ? MAP_THEME.accent : MAP_THEME.text),
        fontSize: isHi || onRoute ? 12 : 10,
        fontWeight: (isHi || onRoute ? 700 : 400) as any,
        textBorderColor: MAP_THEME.bg,
        textBorderWidth: 3,
      },
      tooltip: { formatter: () => nodeTooltipHtml(n, onRoute) },
    };
  });
  const edges = routeEdgeSet();
  const links = props.links.map((l) => {
    const hi = highlight && (l.source === highlight || l.target === highlight);
    const onRoute = isEdgeInRoute(l.source, l.target, edges);
    return {
      source: l.source,
      target: l.target,
      stargateId: l.stargateId,
      targetName: l.targetName,
      boundary: l.boundary,
      count: l.count,
      lineStyle: {
        color: onRoute ? MAP_THEME.accent : (hi ? MAP_THEME.linkHighlight : (l.boundary ? '#fbbf24' : MAP_THEME.link)),
        width: onRoute ? 3.4 : hi ? 2.6 : (l.boundary ? 1.4 : 0.9),
        type: l.boundary && !onRoute ? ('dashed' as any) : ('solid' as any),
        opacity: onRoute || hi ? 1 : (l.boundary ? 0.6 : 0.4),
        curveness: 0.08,
        shadowBlur: onRoute || hi ? 12 : 0,
        shadowColor: MAP_THEME.accent,
      },
      tooltip: { formatter: () => linkTooltipHtml(l) },
    };
  });
  // 关键：转成字符串 id，ECharts 才能按节点 id 正确关联星门连线（数字会被当成数组下标）
  const graph = toEchartsGraphData(nodes, links);
  return {
    backgroundColor: 'transparent',
    tooltip: { trigger: 'item', ...tooltipStyle },
    animationDuration: 500,
    series: [{
      type: 'graph',
      layout: 'force',
      roam: true,
      scaleLimit: { min: 0.2, max: 8 },
      data: graph.nodes,
      links: graph.links,
      force: { repulsion: 140, edgeLength: [45, 170], gravity: 0.08, friction: 0.7 },
      emphasis: { focus: 'adjacency', scale: 1.4 },
      edgeLabel: { show: false },
    }],
  };
}

function planeOption() {
  const highlight = props.highlightId;
  const rs = routeSet();
  const points = props.nodes.map((n) => {
    const isHi = n.id === highlight;
    const onRoute = rs.has(n.id);
    return {
      name: n.name,
      value: [n.x, n.y, n.id, n.security],
      symbolSize: isHi ? baseSymbolSize(n) + 6 : onRoute ? baseSymbolSize(n) + 3 : baseSymbolSize(n),
      itemStyle: nodeItem(n, isHi, onRoute),
      label: {
        show: isHi || onRoute || props.nodes.length <= 120,
        position: 'top',
        color: isHi ? MAP_THEME.highlight : (onRoute ? MAP_THEME.accent : MAP_THEME.text),
        fontSize: isHi || onRoute ? 12 : 10,
        fontWeight: (isHi || onRoute ? 700 : 400) as any,
        formatter: (p: any) => p.name,
        textBorderColor: MAP_THEME.bg,
        textBorderWidth: 3,
      },
      tooltip: { formatter: () => nodeTooltipHtml(n, onRoute) },
    };
  });
  const nodeById = new Map(props.nodes.map((n) => [n.id, n]));
  const edges = routeEdgeSet();
  const lines = props.links
    .filter((l) => nodeById.has(l.source) && nodeById.has(l.target))
    .map((l) => {
      const a = nodeById.get(l.source)!;
      const b = nodeById.get(l.target)!;
      const hi = highlight && (l.source === highlight || l.target === highlight);
      const onRoute = isEdgeInRoute(l.source, l.target, edges);
      return {
        coords: [[a.x, a.y], [b.x, b.y]],
        stargateId: l.stargateId,
        targetId: l.target,
        targetName: l.targetName,
        count: l.count,
        lineStyle: {
          color: onRoute ? MAP_THEME.accent : (hi ? MAP_THEME.linkHighlight : (l.boundary ? '#fbbf24' : MAP_THEME.link)),
          width: onRoute ? 3.2 : hi ? 2.2 : (l.boundary ? 1.3 : 0.7),
          type: l.boundary && !onRoute ? ('dashed' as any) : ('solid' as any),
          opacity: onRoute || hi ? 1 : (l.boundary ? 0.6 : 0.35),
          curveness: 0.06,
          shadowBlur: onRoute || hi ? 12 : 0,
          shadowColor: MAP_THEME.accent,
        },
        tooltip: { formatter: () => linkTooltipHtml(l) },
      };
    });
  const bounds = planeBounds();
  return {
    backgroundColor: 'transparent',
    animationDuration: 400,
    grid: { left: 10, right: 10, top: 10, bottom: 10 },
    xAxis: { type: 'value', min: bounds.minX, max: bounds.maxX, show: false },
    yAxis: { type: 'value', min: bounds.minY, max: bounds.maxY, show: false },
    // 滚轮缩放 + 拖拽平移
    dataZoom: [
      { type: 'inside', xAxisIndex: 0, filterMode: 'none', zoomOnMouseWheel: true, moveOnMouseMove: true, moveOnMouseWheel: false },
      { type: 'inside', yAxisIndex: 0, filterMode: 'none', zoomOnMouseWheel: true, moveOnMouseMove: true, moveOnMouseWheel: false },
    ],
    tooltip: { trigger: 'item', ...tooltipStyle },
    series: [
      { type: 'lines', coordinateSystem: 'cartesian2d', data: lines, z: 1, silent: false },
      { type: 'scatter', coordinateSystem: 'cartesian2d', data: points, z: 2, emphasis: { scale: 1.4 } },
    ],
  };
}

function focusIndex(dataIndex: number, id: number, force: boolean) {
  if (!chart) return;
  if (force) {
    chart.dispatchAction({ type: 'focusNodeAdjacency', seriesIndex: 0, dataIndex });
    try {
      const series: any = (chart as any).getModel().getSeriesByIndex(0);
      const layout = series?.getData()?.getItemLayout(dataIndex);
      const pixel = Array.isArray(layout) ? (chart as any).convertToPixel({ seriesIndex: 0 }, layout) : null;
      if (Array.isArray(pixel)) {
        chart.dispatchAction({
          type: 'graphRoam',
          seriesIndex: 0,
          dx: (chart as any).getWidth() / 2 - pixel[0],
          dy: (chart as any).getHeight() / 2 - pixel[1],
        });
      }
    } catch { /* 力导向尚未收敛时忽略居中失败，高亮仍然生效 */ }
    return;
  }
  const node = props.nodes.find((n: any) => n.id === id);
  if (!node) return;
  const bounds = planeBounds();
  const half = Math.max(bounds.maxX - bounds.minX, bounds.maxY - bounds.minY, 400) / 4;
  // dataZoom 只接受落在当前坐标轴范围内的 startValue/endValue，越界会被整体忽略
  const windowFor = (center: number, min: number, max: number): [number, number] => {
    let lo = center - half;
    let hi = center + half;
    if (lo < min) { hi += min - lo; lo = min; }
    if (hi > max) { lo -= hi - max; hi = max; }
    return [Math.max(min, lo), Math.min(max, hi)];
  };
  const [x0, x1] = windowFor(Number(node.x), bounds.minX, bounds.maxX);
  const [y0, y1] = windowFor(Number(node.y), bounds.minY, bounds.maxY);
  // 用 dataZoomIndex 精确控制 x/y 两个 inside 组件，避免一次 dispatch 同时改写两者
  chart.dispatchAction({ type: 'dataZoom', dataZoomIndex: 0, startValue: x0, endValue: x1 });
  chart.dispatchAction({ type: 'dataZoom', dataZoomIndex: 1, startValue: y0, endValue: y1 });
}

/** 高亮并把指定节点移到视野中心；供父组件通过 ref 调用 */
function focusNode(id: number | null, focus = true) {
  if (!chart || id == null) return;
  const force = props.layout === 'force';
  const seriesIndex = force ? 0 : 1;
  const optionData: any[] = ((chart.getOption() as any)?.series?.[seriesIndex]?.data) || [];
  const dataIndex = optionData.findIndex(
    (d: any) => String(d?.nodeId ?? d?.id) === String(id)
      || (Array.isArray(d?.value) && Number(d.value[2]) === id),
  );
  if (dataIndex < 0) return;
  chart.dispatchAction({ type: 'downplay', seriesIndex });
  chart.dispatchAction({ type: 'highlight', seriesIndex, dataIndex });
  if (focus) focusIndex(dataIndex, id, force);
}

defineExpose({ focusNode });

function render() {
  if (!el.value) return;
  if (!chart) chart = echarts.init(el.value, undefined, { renderer: 'canvas' });
  chart.setOption((props.layout === 'force' ? forceOption() : planeOption()) as any, true);
  focusNode(props.highlightId);
  if (props.layout === 'force' && props.highlightId != null) {
    // force 布局异步收敛，收敛完成后再居中一次
    const onFinished = () => {
      chart?.off('finished', onFinished);
      focusNode(props.highlightId);
    };
    chart.on('finished', onFinished);
  }
}

function onClick(p: any) {
  if (p?.dataType === 'edge') {
    const target = Number(p?.data?.targetId ?? p?.data?.target);
    if (Number.isFinite(target) && target > 0) { emit('link-click', target); return; }
  }
  let id: number | null = null;
  if (p?.dataType === 'node') id = Number(p?.data?.nodeId ?? p?.data?.id);
  else if (p?.seriesType === 'scatter' && Array.isArray(p?.value)) id = Number(p.value[2]);
  if (id != null && Number.isFinite(id)) emit('node-click', id);
}

onMounted(() => {
  render();
  chart?.on('click', onClick);
  window.addEventListener('resize', resize);
});
function resize() { chart?.resize(); }
onBeforeUnmount(() => {
  window.removeEventListener('resize', resize);
  chart?.dispose();
  chart = null;
});
watch(() => [props.nodes, props.links, props.layout, props.routePath, props.colorMode], render, { deep: true });
watch(() => props.highlightId, () => focusNode(props.highlightId));
</script>

<style scoped>
.starmap-2d {
  width: 100%;
  height: 100%;
  min-height: 60vh;
  background:
    radial-gradient(ellipse at 20% 30%, rgba(30, 58, 138, 0.28), transparent 55%),
    radial-gradient(ellipse at 80% 70%, rgba(13, 148, 136, 0.18), transparent 50%),
    #050914;
}
</style>
