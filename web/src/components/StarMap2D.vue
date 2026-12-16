<template>
  <div ref="el" class="starmap-2d"></div>
</template>

<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, watch } from 'vue';
import * as echarts from 'echarts';
import { MAP_THEME, secColorHex } from '../starmap/theme';
import { toEchartsGraphData } from '../starmap/graph-data';

const props = defineProps<{
  nodes: any[];
  links: any[];
  layout: 'force' | 'plane';
  highlightId?: number | null;
  routePath?: number[];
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

function nodeItem(n: any, isHi: boolean, onRoute: boolean) {
  const color = onRoute ? MAP_THEME.accent : secColorHex(n.security);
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
    const color = onRoute ? MAP_THEME.accent : secColorHex(n.security);
    const extra = n.boundary ? ' · <span style="color:#fbbf24">跨星域边界</span>' : '';
    const routeTag = onRoute ? ' · <span style="color:#5eead4">航线节点</span>' : '';
    return {
      id: n.id,
      name: n.name,
      value: n.security,
      symbolSize: isHi ? 20 : onRoute ? 15 : Math.max(6, 7 + n.security * 5),
      itemStyle: nodeItem(n, isHi, onRoute),
      label: {
        show: isHi || onRoute || props.nodes.length <= 120,
        color: isHi ? MAP_THEME.highlight : (onRoute ? MAP_THEME.accent : MAP_THEME.text),
        fontSize: isHi || onRoute ? 12 : 10,
        fontWeight: (isHi || onRoute ? 700 : 400) as any,
        textBorderColor: MAP_THEME.bg,
        textBorderWidth: 3,
      },
      tooltip: {
        formatter: () => `<div style="min-width:160px"><b style="color:${color}">${n.name}</b> #${n.id}<br/>安全等级 <b style="color:${color}">${n.security.toFixed(1)}</b> · ${n.security >= 0.5 ? '高安' : n.security >= 0.1 ? '低安' : '00区'}${extra}${routeTag}<br/><span style="color:#7d89a8">点击查看详情 / 星门跳转</span></div>`,
      },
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
      lineStyle: {
        color: onRoute ? MAP_THEME.accent : (hi ? MAP_THEME.linkHighlight : (l.boundary ? '#fbbf24' : MAP_THEME.link)),
        width: onRoute ? 3.4 : hi ? 2.6 : (l.boundary ? 1.4 : 0.9),
        type: l.boundary && !onRoute ? ('dashed' as any) : ('solid' as any),
        opacity: onRoute || hi ? 1 : (l.boundary ? 0.6 : 0.4),
        curveness: 0.08,
        shadowBlur: onRoute || hi ? 12 : 0,
        shadowColor: MAP_THEME.accent,
      },
      tooltip: {
        formatter: () => `<div style="min-width:150px">星门 <b>#${l.stargateId}</b><br/>${l.source} → <b>${l.targetName}</b> (#${l.target})<br/>${l.boundary ? '<span style="color:#fbbf24">跨星域星门，点击跳转</span>' : '<span style="color:#7d89a8">点击跳转目标星系</span>'}</div>`,
      },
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
    const color = onRoute ? MAP_THEME.accent : secColorHex(n.security);
    return {
      name: n.name,
      value: [n.x, n.y, n.id, n.security],
      symbolSize: isHi ? 18 : onRoute ? 14 : Math.max(6, 7 + n.security * 5),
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
      tooltip: {
        formatter: () => `<b style="color:${color}">${n.name}</b> #${n.id}<br/>安全等级 <b style="color:${color}">${n.security.toFixed(1)}</b>${n.boundary ? ' · 跨星域边界' : ''}`,
      },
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
        lineStyle: {
          color: onRoute ? MAP_THEME.accent : (hi ? MAP_THEME.linkHighlight : (l.boundary ? '#fbbf24' : MAP_THEME.link)),
          width: onRoute ? 3.2 : hi ? 2.2 : (l.boundary ? 1.3 : 0.7),
          type: l.boundary && !onRoute ? ('dashed' as any) : ('solid' as any),
          opacity: onRoute || hi ? 1 : (l.boundary ? 0.6 : 0.35),
          curveness: 0.06,
          shadowBlur: onRoute || hi ? 12 : 0,
          shadowColor: MAP_THEME.accent,
        },
        tooltip: {
          formatter: () => `<div style="min-width:150px">星门 <b>#${l.stargateId}</b><br/>→ <b>${l.targetName}</b> (#${l.target})${l.boundary ? '<br/><span style="color:#fbbf24">跨星域星门，点击跳转</span>' : ''}</div>`,
        },
      };
    });
  return {
    backgroundColor: 'transparent',
    animationDuration: 400,
    grid: { left: 10, right: 10, top: 10, bottom: 10 },
    xAxis: { type: 'value', min: -1150, max: 1150, show: false },
    yAxis: { type: 'value', min: -1150, max: 1150, show: false },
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

function render() {
  if (!el.value) return;
  if (!chart) chart = echarts.init(el.value, undefined, { renderer: 'canvas' });
  chart.setOption((props.layout === 'force' ? forceOption() : planeOption()) as any, true);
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
watch(() => [props.nodes, props.links, props.layout, props.highlightId, props.routePath], render, { deep: true });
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
