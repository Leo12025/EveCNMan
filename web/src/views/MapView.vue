<template>
  <div ref="root" class="map-view">
    <div class="toolbar">
      <div>
        <div class="page-title">EVE 星图</div>
        <div class="page-sub">区域 → 星座 → 星系，安全等级着色、主权归属、星门连接与最短航线。</div>
      </div>
      <div class="toolbar-actions">
        <el-radio-group v-model="view" size="small">
          <el-radio-button value="tree">层级树</el-radio-button>
          <el-radio-button value="force">2D 力导向</el-radio-button>
          <el-radio-button value="plane">2D 平面</el-radio-button>
          <el-radio-button value="3d">3D 星图</el-radio-button>
        </el-radio-group>
        <el-button v-if="view !== 'tree'" size="small" :type="isFullscreen ? 'warning' : 'primary'" plain @click="toggleFullscreen">
          <el-icon><FullScreen /></el-icon>{{ isFullscreen ? '退出全屏' : '全屏' }}
        </el-button>
        <el-button size="small" type="primary" plain :loading="syncing" @click="sync">同步星图数据</el-button>
        <el-button size="small" :loading="loading" @click="loadAll"><el-icon><Refresh /></el-icon>刷新</el-button>
      </div>
    </div>

    <el-row :gutter="16" class="stat-row">
      <el-col :span="6"><div class="stat-card"><div class="stat-num">{{ stats.names || 0 }}</div><div class="stat-label">名称字典</div></div></el-col>
      <el-col :span="6"><div class="stat-card"><div class="stat-num">{{ stats.systems || 0 }}</div><div class="stat-label">星系</div></div></el-col>
      <el-col :span="6"><div class="stat-card"><div class="stat-num">{{ stats.stargates || 0 }}</div><div class="stat-label">星门连接</div></div></el-col>
      <el-col :span="6"><div class="stat-card"><div class="stat-num">{{ treeData.length }}</div><div class="stat-label">区域</div></div></el-col>
    </el-row>

    <!-- 层级树视图 -->
    <div v-if="view === 'tree'" class="panel tree-layout">
      <div class="tree-col">
        <div class="panel-header">
          <div class="panel-title">星系层级</div>
          <div class="hint">区域 / 星座 / 星系，共 {{ matchedCount }} 个星系</div>
        </div>
        <el-input v-model="filterText" size="small" clearable placeholder="搜索星系 / 星座 / 区域名称或 ID" style="margin-bottom:10px" />
        <el-tree
          ref="treeRef" :data="treeData" :props="treeProps" node-key="key"
          :filter-node-method="filterNode" :default-expanded-keys="defaultExpanded"
          :expand-on-click-node="false" highlight-current class="dark-tree" @node-click="onNodeClick"
        >
          <template #default="{ data }">
            <span class="tree-node">
              <span v-if="data.kind === 'system'" class="sec-dot" :style="{ background: secColor(data.security) }"></span>
              <span :class="['node-label', data.kind]">{{ data.name }}</span>
              <span v-if="data.kind === 'system'" class="node-sec" :style="{ color: secColor(data.security) }">{{ data.security.toFixed(1) }}</span>
              <span v-if="data.kind === 'system' && data.sovereignty?.ownerName" class="node-sov">{{ data.sovereignty.ownerName }}</span>
              <span v-if="data.kind === 'system' && data.stargates?.length" class="node-gates">✦{{ data.stargates.length }}</span>
            </span>
          </template>
        </el-tree>
      </div>
      <div class="detail-col">
        <DetailPanel
          :selected="selected" :detail="detail"
          :region-name="regionName(selected?.regionId)" :constellation-name="constellationName(selected?.constellationId)"
          :route-from="routeFrom" v-model:route-to="routeTo" :routing="routing"
          :route-result="routeResult" :route-searched="routeSearched" :route-names="routeNames"
          @jump="jumpTo" @plan="planRoute"
        />
      </div>
    </div>

    <!-- 可视化视图：地图为主，详情浮层 -->
    <div v-else class="map-stage" :class="{ 'is-fullscreen': isFullscreen }">
      <div class="stage-canvas">
        <StarMap2D
          v-if="view === 'force' || view === 'plane'"
          :nodes="graphNodes" :links="graphLinks"
          :layout="view === 'force' ? 'force' : 'plane'"
          :highlight-id="selected?.id || null"
          @node-click="onGraphNodeClick"
        />
        <StarMap3D
          v-else
          :nodes="graphNodes" :links="graphLinks"
          :highlight-id="selected?.id || null"
          @node-click="onGraphNodeClick"
        />
      </div>

      <div class="stage-toolbar glass">
        <el-select v-model="graphRegionId" size="small" clearable placeholder="全部区域" style="width:150px" @change="onGraphFilter">
          <el-option v-for="r in treeData" :key="r.id" :label="r.name" :value="r.id" />
        </el-select>
        <el-select v-model="graphConstellationId" size="small" clearable placeholder="全部星座" style="width:150px" @change="onGraphFilter">
          <el-option v-for="c in graphConstellations" :key="c.id" :label="c.name" :value="c.id" />
        </el-select>
        <span class="stage-count">{{ graphNodes.length }} 星系 · {{ graphLinks.length }} 星门</span>
        <span class="sec-legend">
          <span><i class="legend-dot" :style="{ background: secColor(0.7) }"></i>高安</span>
          <span><i class="legend-dot" :style="{ background: secColor(0.3) }"></i>低安</span>
          <span><i class="legend-dot" :style="{ background: secColor(0.0) }"></i>00区</span>
        </span>
      </div>

      <button v-if="selected" class="detail-toggle glass" @click="detailCollapsed = !detailCollapsed">
        {{ detailCollapsed ? '显示详情' : '收起详情' }}
      </button>
      <div v-if="selected" class="stage-detail glass" :class="{ collapsed: detailCollapsed }">
        <DetailPanel
          :selected="selected" :detail="detail"
          :region-name="regionName(selected?.regionId)" :constellation-name="constellationName(selected?.constellationId)"
          :route-from="routeFrom" v-model:route-to="routeTo" :routing="routing"
          :route-result="routeResult" :route-searched="routeSearched" :route-names="routeNames"
          @jump="jumpTo" @plan="planRoute"
        />
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { FullScreen, Refresh } from '@element-plus/icons-vue';
import { ElMessage } from 'element-plus';
import { universeApi } from '../api';
import { MAP_THEME, secColorHex } from '../starmap/theme';
import StarMap2D from '../components/StarMap2D.vue';
import StarMap3D from '../components/StarMap3D.vue';
import DetailPanel from '../components/MapDetailPanel.vue';

const root = ref<HTMLElement | null>(null);
const view = ref<'tree' | 'force' | 'plane' | '3d'>('tree');
const detailCollapsed = ref(false);
const isFullscreen = ref(false);
const graphNodes = ref<any[]>([]);
const graphLinks = ref<any[]>([]);
const graphRegionId = ref<number | null>(null);
const graphConstellationId = ref<number | null>(null);
const loadingGraph = ref(false);
const loading = ref(false);
const syncing = ref(false);
const routing = ref(false);
const stats = ref<any>({ names: 0, systems: 0, stargates: 0 });
const treeData = ref<any[]>([]);
const filterText = ref('');
const treeRef = ref<any>(null);
const defaultExpanded = ref<string[]>([]);
const selected = ref<any>(null);
const detail = ref<any>(null);
const routeFrom = ref('');
const routeTo = ref('');
const routeResult = ref<number[]>([]);
const routeNames = ref<Record<number, string>>({});
const routeSearched = ref(false);
const treeProps = { children: 'children', label: 'name' };

watch(filterText, (v) => treeRef.value?.filter(v));
watch(view, (v) => {
  detailCollapsed.value = false;
  if (v !== 'tree') loadGraph();
  if (isFullscreen.value && v === 'tree') document.exitFullscreen?.();
});

const matchedCount = computed(() => {
  if (!filterText.value) return treeData.value.reduce((n, r) => n + r.children.reduce((m: number, c: any) => m + (c.children?.length || 0), 0), 0);
  let n = 0;
  const kw = filterText.value.toLowerCase();
  for (const r of treeData.value) for (const c of r.children) for (const s of (c.children || [])) {
    if (s.name.toLowerCase().includes(kw) || String(s.id).includes(kw) || c.name.toLowerCase().includes(kw) || r.name.toLowerCase().includes(kw)) n++;
  }
  return n;
});

const graphConstellations = computed(() => {
  const regions = graphRegionId.value ? treeData.value.filter((r) => r.id === graphRegionId.value) : treeData.value;
  return regions.flatMap((r) => r.children.map((c: any) => ({ id: c.id, name: c.name })));
});

onMounted(() => {
  loadAll();
  document.addEventListener('fullscreenchange', onFullscreenChange);
});
onBeforeUnmount(() => document.removeEventListener('fullscreenchange', onFullscreenChange));
function onFullscreenChange() { isFullscreen.value = !!document.fullscreenElement; }
async function toggleFullscreen() {
  if (document.fullscreenElement) await document.exitFullscreen?.();
  else await root.value?.requestFullscreen?.();
}

function onGraphFilter() { graphConstellationId.value = null; loadGraph(); }
async function loadGraph() {
  if (view.value === 'tree') return;
  loadingGraph.value = true;
  try {
    const res: any = await universeApi.graph({
      regionId: graphRegionId.value || undefined,
      constellationId: graphConstellationId.value || undefined,
    });
    graphNodes.value = res.nodes || [];
    graphLinks.value = res.links || [];
  } catch {
    graphNodes.value = [];
    graphLinks.value = [];
  } finally { loadingGraph.value = false; }
}
async function onGraphNodeClick(id: number) { await jumpTo(id); }

async function loadAll() {
  loading.value = true;
  try {
    const [st, tree] = await Promise.all([universeApi.stats(), universeApi.tree()]);
    stats.value = st as any;
    const rawTree = tree as any[];
    treeData.value = rawTree.map((r) => ({
      key: `r-${r.id}`, id: r.id, name: r.name, kind: 'region',
      children: r.constellations.map((c: any) => ({
        key: `c-${c.id}`, id: c.id, name: c.name, kind: 'constellation',
        children: c.systems.map((s: any) => ({ key: `s-${s.id}`, ...s, kind: 'system' })),
      })),
    }));
    if (!defaultExpanded.value.length && treeData.value.length) defaultExpanded.value = [treeData.value[0].key];
    if (!graphRegionId.value && treeData.value.length) graphRegionId.value = treeData.value[0].id;
  } catch {
    // 拦截器已提示
  } finally { loading.value = false; }
}

async function sync() {
  syncing.value = true;
  try {
    const res: any = await universeApi.sync();
    ElMessage.success(`同步完成：${res.systems} 星系 / ${res.stargates} 星门 / ${res.regions} 区域`);
    await loadAll();
    if (view.value !== 'tree') await loadGraph();
  } catch {
    // 拦截器已提示
  } finally { syncing.value = false; }
}

function filterNode(value: string, data: any) {
  if (!value) return true;
  const kw = value.toLowerCase();
  if (data.name?.toLowerCase().includes(kw) || String(data.id || '').includes(kw)) return true;
  return (data.children || []).some((c: any) => filterNode(value, c));
}
function onNodeClick(data: any) {
  if (data.kind !== 'system') return;
  selected.value = data;
  routeFrom.value = String(data.id);
  routeTo.value = '';
  routeResult.value = [];
  routeSearched.value = false;
  loadDetail(data.id);
}
async function loadDetail(id: number) {
  detail.value = null;
  try {
    detail.value = await universeApi.detail(id);
    if (!selected.value || selected.value.id !== id) selected.value = {
      ...selected.value,
      id,
      name: detail.value.name || selected.value?.name,
      security: detail.value.security ?? selected.value?.security ?? 0,
      regionId: detail.value.regionId,
      constellationId: detail.value.constellationId,
      sovereignty: detail.value.sovereignty || selected.value?.sovereignty,
    };
  } catch { detail.value = null; }
}
async function jumpTo(id: number) {
  filterText.value = '';
  await nextTick();
  treeRef.value?.filter('');
  let targetKey = '';
  let parentKeys: string[] = [];
  outer: for (const r of treeData.value) for (const c of r.children) for (const s of (c.children || [])) {
    if (s.id === id) { targetKey = s.key; parentKeys = [r.key, c.key]; break outer; }
  }
  if (targetKey) {
    defaultExpanded.value = [...new Set([...defaultExpanded.value, ...parentKeys])] as string[];
    await nextTick();
    treeRef.value?.setCurrentKey(targetKey);
    const node = treeRef.value?.getNode(targetKey);
    if (node) {
      node.expanded = true;
      if (node.parent) node.parent.expanded = true;
      if (node.parent?.parent) node.parent.parent.expanded = true;
    }
  }
  selected.value = { id, name: routeNames.value[id] || systemName(id), security: 0, regionId: null, constellationId: null };
  detailCollapsed.value = false;
  await loadDetail(id);
}

function secColor(sec: number) { return secColorHex(sec); }
function secTagType(sec: number) { return sec >= 0.5 ? 'success' : sec >= 0.1 ? 'warning' : 'danger'; }
function regionName(id: number) { return treeData.value.find((x) => x.id === id)?.name || String(id || '—'); }
function constellationName(id: number) {
  for (const r of treeData.value) { const c = r.children.find((x: any) => x.id === id); if (c) return c.name; }
  return String(id || '—');
}
function systemName(id: number) {
  if (routeNames.value[id]) return routeNames.value[id];
  for (const r of treeData.value) for (const c of r.children) { const s = (c.children || []).find((x: any) => x.id === id); if (s) return s.name; }
  return String(id);
}
async function planRoute() {
  const from = Number(routeFrom.value);
  const to = Number(routeTo.value);
  if (!from || !to) return;
  routing.value = true;
  routeSearched.value = true;
  try {
    const ids: number[] = await universeApi.route(from, to) as any;
    routeResult.value = ids || [];
    if (ids?.length) routeNames.value = await universeApi.resolve(ids) as any;
  } catch { routeResult.value = []; }
  finally { routing.value = false; }
}
</script>

<style scoped>
.map-view { --accent: #5eead4; --panel: #0a1226; --border: #1b2740; }
.toolbar { display:flex; justify-content:space-between; align-items:flex-start; gap:16px; margin-bottom:16px; }
.toolbar-actions { display:flex; align-items:center; gap:8px; flex-wrap:wrap; justify-content:flex-end; }
.page-title { font-size:19px; font-weight:600; color:#eef2ff; letter-spacing:.3px; }
.page-sub { font-size:12px; color:#7d89a8; margin-top:6px; }
.stat-row { margin-bottom:16px; }
.stat-card { background:linear-gradient(135deg,#0c1530,#091125); border:1px solid var(--border); border-radius:12px; padding:14px 16px; position:relative; overflow:hidden; }
.stat-card::after { content:''; position:absolute; right:-20px; top:-20px; width:80px; height:80px; background:radial-gradient(circle,rgba(94,234,212,.16),transparent 70%); }
.stat-num { font-size:23px; font-weight:700; color:var(--accent); }
.stat-label { font-size:12px; color:#7d89a8; margin-top:4px; }
.panel { background:var(--panel); border:1px solid var(--border); border-radius:14px; padding:16px; }
.tree-layout { display:flex; gap:16px; min-height:70vh; }
.tree-col { width:44%; min-width:340px; border-right:1px solid var(--border); padding-right:16px; }
.detail-col { flex:1; min-width:0; }
.panel-header { margin-bottom:12px; }
.panel-title { font-size:14px; font-weight:600; color:#c6cfe8; margin-bottom:6px; }
.hint { font-size:12px; color:#7d89a8; }
.muted { color:#7d89a8; font-size:11px; }
.dark-tree { --el-tree-node-hover-bg-color:#162746; --el-tree-text-color:#c6cfe8; background:transparent; }
.tree-node { display:flex; align-items:center; gap:6px; width:100%; font-size:12px; }
.sec-dot { width:8px; height:8px; border-radius:50%; flex-shrink:0; box-shadow:0 0 6px currentColor; }
.node-label.region { color:#eef2ff; font-weight:600; }
.node-label.constellation { color:#b9c6e8; font-weight:500; }
.node-label.system { color:#c6cfe8; }
.node-sec { font-size:11px; }
.node-sov { font-size:10px; color:#9aa8cc; background:#16203c; border-radius:4px; padding:1px 5px; }
.node-gates { font-size:10px; color:#fbbf24; }

/* 可视化舞台：地图为主 */
.map-stage { position:relative; width:100%; height:calc(100vh - 250px); min-height:560px; border:1px solid var(--border); border-radius:14px; overflow:hidden; background:#050914; }
.map-stage.is-fullscreen { height:100vh; border-radius:0; border:none; }
.stage-canvas { position:absolute; inset:0; }
.stage-toolbar { position:absolute; top:14px; left:14px; z-index:10; display:flex; align-items:center; gap:10px; padding:8px 12px; border-radius:10px; }
.stage-count { font-size:12px; color:#c6cfe8; white-space:nowrap; }
.sec-legend { display:flex; gap:12px; font-size:11px; color:#7d89a8; border-left:1px solid var(--border); padding-left:12px; }
.sec-legend span { display:flex; align-items:center; gap:4px; }
.legend-dot { width:8px; height:8px; border-radius:50%; display:inline-block; }
.glass { background:rgba(10,18,38,.82); border:1px solid var(--border); backdrop-filter:blur(10px); }
.detail-toggle { position:absolute; top:14px; right:14px; z-index:11; padding:6px 12px; font-size:12px; color:#c6cfe8; cursor:pointer; border-radius:8px; }
.stage-detail { position:absolute; top:56px; right:14px; bottom:14px; width:360px; z-index:10; border-radius:12px; padding:14px; overflow:auto; transition:transform .25s, opacity .25s; }
.stage-detail.collapsed { transform:translateX(380px); opacity:0; pointer-events:none; }
@media (max-width:1100px) { .tree-layout { flex-direction:column; } .tree-col { width:100%; border-right:none; padding-right:0; } .stage-detail { width:300px; } }
</style>
