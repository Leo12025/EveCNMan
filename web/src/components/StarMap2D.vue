<template>
  <div ref="el" class="starmap-2d"></div>
</template>

<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, watch } from 'vue';
import * as echarts from 'echarts';

const props = defineProps<{
  nodes: any[];
  links: any[];
  layout: 'force' | 'plane';
  highlightId?: number | null;
}>();
const emit = defineEmits<{ (e: 'node-click', id: number): void }>();

const el = ref<HTMLDivElement | null>(null);
let chart: echarts.ECharts | null = null;
const secColor = (sec: number) => (sec >= 0.5 ? '#4ade80' : sec >= 0.1 ? '#fbbf24' : '#f87171');

function forceOption() {
  const highlight = props.highlightId;
  const nodes = props.nodes.map((n) => {
    const isHi = n.id === highlight;
    return {
      id: n.id, name: n.name, value: n.security,
      symbolSize: isHi ? 16 : Math.max(5, 6 + n.security * 4),
      itemStyle: { color: isHi ? '#ffffff' : secColor(n.security), borderColor: isHi ? '#4f7cff' : 'transparent', borderWidth: isHi ? 3 : 0, shadowBlur: isHi ? 12 : 0, shadowColor: '#4f7cff' },
      label: { show: isHi || props.nodes.length <= 120, color: '#c6cfe8', fontSize: 10 },
      tooltip: { formatter: () => `<b>${n.name}</b> #${n.id}<br/>安全等级 ${n.security.toFixed(1)}` },
    };
  });
  const links = props.links.map((l) => {
    const hi = highlight && (l.source === highlight || l.target === highlight);
    return { source: l.source, target: l.target, lineStyle: { color: hi ? '#8fa8ff' : 'rgba(130,160,220,0.55)', width: hi ? 2.4 : 1, opacity: hi ? 1 : 0.75, curveness: 0.08 } };
  });
  return {
    backgroundColor: 'transparent', tooltip: { trigger: 'item' }, animationDuration: 600,
    series: [{
      type: 'graph', layout: 'force', roam: true, data: nodes, links,
      force: { repulsion: 120, edgeLength: [40, 160], gravity: 0.08, friction: 0.7 },
      emphasis: { focus: 'adjacency', scale: 1.4 },
      lineStyle: { color: 'rgba(130,160,220,0.55)', width: 1 },
      label: { show: false },
    }],
  };
}

function planeOption() {
  const highlight = props.highlightId;
  const idSet = new Set(props.nodes.map((n) => n.id));
  const nameMap = new Map(props.nodes.map((n) => [n.id, n.name]));
  const secMap = new Map(props.nodes.map((n) => [n.id, n.security]));
  const points = props.nodes.map((n) => {
    const isHi = n.id === highlight;
    return {
      name: n.name,
      value: [n.x, n.y, n.id, n.security],
      symbolSize: isHi ? 14 : Math.max(5, 6 + n.security * 4),
      itemStyle: { color: isHi ? '#ffffff' : secColor(n.security), borderColor: isHi ? '#4f7cff' : 'transparent', borderWidth: isHi ? 3 : 0, shadowBlur: isHi ? 12 : 0, shadowColor: '#4f7cff' },
      label: { show: isHi || props.nodes.length <= 120, position: 'top', color: '#c6cfe8', fontSize: 10, formatter: (p: any) => p.name },
    };
  });
  const lines = props.links
    .filter((l) => idSet.has(l.source) && idSet.has(l.target))
    .map((l) => {
      const a = props.nodes.find((n) => n.id === l.source)!;
      const b = props.nodes.find((n) => n.id === l.target)!;
      const hi = highlight && (l.source === highlight || l.target === highlight);
      return {
        coords: [[a.x, a.y], [b.x, b.y]],
        lineStyle: { color: hi ? '#8fa8ff' : 'rgba(130,160,220,0.5)', width: hi ? 2 : 0.8, opacity: hi ? 1 : 0.6, curveness: 0.06 },
      };
    });
  return {
    backgroundColor: 'transparent', animationDuration: 400,
    grid: { left: 20, right: 20, top: 20, bottom: 20 },
    xAxis: { type: 'value', min: -1100, max: 1100, show: false },
    yAxis: { type: 'value', min: -1100, max: 1100, show: false },
    tooltip: {
      trigger: 'item',
      formatter: (p: any) => p.seriesType === 'scatter'
        ? `<b>${p.name}</b> #${p.value[2]}<br/>安全等级 ${Number(p.value[3]).toFixed(1)}`
        : `${nameMap.get(p.data?.from) || ''} → ${nameMap.get(p.data?.to) || ''}`,
    },
    series: [
      { type: 'lines', coordinateSystem: 'cartesian2d', data: lines, silient: true, polyline: false, z: 1 },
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
  let id: number | null = null;
  if (p?.dataType === 'node') id = Number(p?.data?.id);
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
watch(() => [props.nodes, props.links, props.layout, props.highlightId], render, { deep: true });
</script>

<style scoped>
.starmap-2d { width: 100%; height: 100%; min-height: 60vh; }
</style>
