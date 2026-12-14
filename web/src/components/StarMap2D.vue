<template>
  <div ref="el" class="starmap-2d"></div>
</template>

<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, watch } from 'vue';
import * as echarts from 'echarts';
import { MAP_THEME, secColorHex } from '../starmap/theme';

const props = defineProps<{
  nodes: any[];
  links: any[];
  layout: 'force' | 'plane';
  highlightId?: number | null;
}>();
const emit = defineEmits<{ (e: 'node-click', id: number): void }>();

const el = ref<HTMLDivElement | null>(null);
let chart: echarts.ECharts | null = null;

const tooltipStyle = {
  backgroundColor: MAP_THEME.panel,
  borderColor: MAP_THEME.gridStrong,
  textStyle: { color: MAP_THEME.text },
};

function nodeItem(n: any, isHi: boolean) {
  const color = secColorHex(n.security);
  return {
    color: isHi ? MAP_THEME.highlight : color,
    borderColor: isHi ? MAP_THEME.accent : color,
    borderWidth: isHi ? 3 : 1,
    shadowBlur: isHi ? 24 : 8,
    shadowColor: isHi ? MAP_THEME.accent : color,
  };
}

function nodeLabel(isHi: boolean) {
  return {
    show: isHi || props.nodes.length <= 120,
    color: isHi ? MAP_THEME.highlight : MAP_THEME.text,
    fontSize: isHi ? 12 : 10,
    fontWeight: (isHi ? 700 : 400) as any,
    textBorderColor: MAP_THEME.bg,
    textBorderWidth: 3,
  };
}

function forceOption() {
  const highlight = props.highlightId;
  const nodes = props.nodes.map((n) => {
    const isHi = n.id === highlight;
    const color = secColorHex(n.security);
    return {
      id: n.id,
      name: n.name,
      value: n.security,
      symbolSize: isHi ? 18 : Math.max(6, 7 + n.security * 5),
      itemStyle: nodeItem(n, isHi),
      label: nodeLabel(isHi),
      tooltip: {
        formatter: () => `<b style="color:${color}">${n.name}</b> #${n.id}<br/>安全等级 <b style="color:${color}">${n.security.toFixed(1)}</b> · ${n.security >= 0.5 ? '高安' : n.security >= 0.1 ? '低安' : '00区'}`,
      },
    };
  });
  const links = props.links.map((l) => {
    const hi = highlight && (l.source === highlight || l.target === highlight);
    return {
      source: l.source,
      target: l.target,
      lineStyle: {
        color: hi ? MAP_THEME.linkHighlight : MAP_THEME.link,
        width: hi ? 2.6 : 0.8,
        opacity: hi ? 1 : 0.35,
        curveness: 0.08,
        shadowBlur: hi ? 8 : 0,
        shadowColor: hi ? MAP_THEME.accent : undefined,
      },
    };
  });
  return {
    backgroundColor: 'transparent',
    tooltip: { trigger: 'item', ...tooltipStyle },
    animationDuration: 600,
    series: [{
      type: 'graph',
      layout: 'force',
      roam: true,
      data: nodes,
      links,
      force: { repulsion: 120, edgeLength: [40, 160], gravity: 0.08, friction: 0.7 },
      emphasis: { focus: 'adjacency', scale: 1.4 },
      lineStyle: { color: MAP_THEME.link, width: 0.8, opacity: 0.35 },
    }],
  };
}

function planeOption() {
  const highlight = props.highlightId;
  const points = props.nodes.map((n) => {
    const isHi = n.id === highlight;
    const color = secColorHex(n.security);
    return {
      name: n.name,
      value: [n.x, n.y, n.id, n.security],
      symbolSize: isHi ? 16 : Math.max(6, 7 + n.security * 5),
      itemStyle: nodeItem(n, isHi),
      label: { ...nodeLabel(isHi), position: 'top', formatter: (p: any) => p.name },
      tooltip: {
        formatter: () => `<b style="color:${color}">${n.name}</b> #${n.id}<br/>安全等级 <b style="color:${color}">${n.security.toFixed(1)}</b>`,
      },
    };
  });
  const idSet = new Set(props.nodes.map((n) => n.id));
  const lines = props.links
    .filter((l) => idSet.has(l.source) && idSet.has(l.target))
    .map((l) => {
      const a = props.nodes.find((n) => n.id === l.source)!;
      const b = props.nodes.find((n) => n.id === l.target)!;
      const hi = highlight && (l.source === highlight || l.target === highlight);
      return {
        coords: [[a.x, a.y], [b.x, b.y]],
        lineStyle: {
          color: hi ? MAP_THEME.linkHighlight : MAP_THEME.link,
          width: hi ? 2.2 : 0.7,
          opacity: hi ? 1 : 0.3,
          curveness: 0.06,
          shadowBlur: hi ? 10 : 0,
          shadowColor: MAP_THEME.linkHighlight,
        },
      };
    });
  return {
    backgroundColor: 'transparent',
    animationDuration: 400,
    grid: { left: 20, right: 20, top: 20, bottom: 20 },
    xAxis: { type: 'value', min: -1100, max: 1100, show: false },
    yAxis: { type: 'value', min: -1100, max: 1100, show: false },
    tooltip: { trigger: 'item', ...tooltipStyle },
    series: [
      { type: 'lines', coordinateSystem: 'cartesian2d', data: lines, silent: true, z: 1 },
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
