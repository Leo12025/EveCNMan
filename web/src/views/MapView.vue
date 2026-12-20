<template>
  <div ref="root" class="map-view">
    <div class="toolbar">
      <div>
        <div class="page-title">EVE 星图</div>
        <div class="page-sub">区域 → 星座 → 星系，安全等级 / 所属势力着色、主权、星门连接与多段交通规划。</div>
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
        <el-autocomplete
          v-model="searchText" :fetch-suggestions="searchSystems" size="small" clearable
          placeholder="搜索星系名称 / ID 并定位" style="width:100%;margin-bottom:10px"
          :trigger-on-focus="false" @select="onSearchSelect"
        >
          <template #default="{ item }">
            <div class="search-item"><span>{{ item.name }}</span><span class="muted">#{{ item.entityId }} · {{ item.category }}</span></div>
          </template>
        </el-autocomplete>
        <el-input v-model="filterText" size="small" clearable placeholder="树内过滤" style="margin-bottom:10px" />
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
          :route-from="String(selected?.id || '')" v-model:route-to="routeTo" :routing="routing"
          :route-result="routeResult" :route-searched="routeSearched" :route-names="routeNames"
          @jump="jumpTo" @plan="planFromDetail"
        />
      </div>
    </div>

    <!-- 可视化视图：地图为主 -->
    <div v-else class="map-stage" :class="{ 'is-fullscreen': isFullscreen }">
      <div class="stage-canvas">
        <StarMap2D
          v-if="view === 'force' || view === 'plane'"
          ref="map2dRef"
          :nodes="displayNodes" :links="displayLinks" :layout="view === 'force' ? 'force' : 'plane'"
          :highlight-id="mapHighlightId" :route-path="routePath" :color-mode="colorMode"
          @node-click="onGraphNodeClick" @link-click="onGraphLinkClick"
        />
        <StarMap3D
          v-else
          ref="map3dRef"
          :nodes="displayNodes" :links="displayLinks"
          :highlight-id="mapHighlightId" :route-path="routePath" :color-mode="colorMode"
          @node-click="onGraphNodeClick"
        />
      </div>

      <div class="stage-toolbar glass">
        <el-select v-model="graphScope" size="small" placeholder="显示范围" style="width:158px" @change="onScopeChange">
          <el-option label="全星系范围（显示星座）" value="all" />
          <el-option label="星域范围（显示星座）" value="region" />
          <el-option label="星座范围（显示星系）" value="constellation" />
          <el-option v-if="graphScope === 'route'" label="航线范围" value="route" />
        </el-select>
        <el-select v-model="graphRegionId" size="small" clearable placeholder="全部星域" style="width:140px" @change="onRegionChange">
          <el-option v-for="r in treeData" :key="r.id" :label="r.name" :value="r.id" />
        </el-select>
        <el-select v-model="graphConstellationId" size="small" clearable placeholder="全部星座" style="width:140px" @change="onConstellationChange">
          <el-option v-for="c in graphConstellations" :key="c.id" :label="c.name" :value="c.id" />
        </el-select>
        <span class="stage-scope">{{ scopePath }}</span>
        <el-radio-group v-model="colorMode" size="small">
          <el-radio-button value="security">安全等级</el-radio-button>
          <el-radio-button value="owner">所属势力</el-radio-button>
        </el-radio-group>
        <el-button v-if="graphScope !== 'all'" size="small" text type="primary" @click="resetScope">全星系</el-button>
        <el-autocomplete v-model="searchText" :fetch-suggestions="searchSystems" size="small" clearable
          placeholder="搜索星系定位" style="width:180px" :trigger-on-focus="false" @select="onSearchSelect">
          <template #default="{ item }"><div class="search-item"><span>{{ item.name }}</span><span class="muted">#{{ item.entityId }}</span></div></template>
        </el-autocomplete>
        <el-button size="small" type="primary" plain @click="routeDialog = true">交通规划</el-button>
        <span class="stage-count">{{ displayNodes.length }} {{ isAggregateScope ? '星座' : '星系' }} · {{ displayLinks.length }} {{ isAggregateScope ? '星座连接' : '星门' }}</span>
        <span class="sec-legend">
          <template v-if="colorMode === 'owner'">
            <span v-for="o in topOwners" :key="o.id"><i class="legend-dot" :style="{ background: ownerColorHex(o.id) }"></i>{{ o.name }}</span>
            <span><i class="legend-dot" :style="{ background: NO_SOV_COLOR }"></i>无主权</span>
          </template>
          <template v-else>
            <span><i class="legend-dot" :style="{ background: secColor(0.7) }"></i>高安</span>
            <span><i class="legend-dot" :style="{ background: secColor(0.3) }"></i>低安</span>
            <span><i class="legend-dot" :style="{ background: secColor(0) }"></i>00区</span>
          </template>
          <span v-if="routePath.length"><i class="legend-dot" :style="{ background: '#5eead4' }"></i>航线</span>
        </span>
      </div>

      <div v-if="routePath.length" class="route-banner glass">
        <span>航线：{{ routePath.length }} 星系 · {{ routePath.length - 1 }} 次跃迁</span>
        <el-button size="small" text type="danger" @click="clearRoute">清除</el-button>
      </div>

      <button v-if="selected" class="detail-toggle glass" @click="detailCollapsed = !detailCollapsed">
        {{ detailCollapsed ? '显示详情' : '收起详情' }}
      </button>
      <div v-if="selected" class="stage-detail glass" :class="{ collapsed: detailCollapsed }">
        <DetailPanel
          :selected="selected" :detail="detail"
          :region-name="regionName(selected?.regionId)" :constellation-name="constellationName(selected?.constellationId)"
          :route-from="String(selected?.id || '')" v-model:route-to="routeTo" :routing="routing"
          :route-result="routeResult" :route-searched="routeSearched" :route-names="routeNames"
          @jump="jumpTo" @plan="planFromDetail"
        />
      </div>
    </div>

    <!-- 交通规划弹窗 -->
    <el-dialog v-model="routeDialog" title="交通规划（跨星域）" width="620px" destroy-on-close>
      <div class="hint" style="margin-bottom:12px">设置起点、终点，可添加多个途径点与规避星系；系统将分段计算最短星门航线并在图上高亮。</div>
      <el-form label-position="top" size="small">
        <el-row :gutter="10">
          <el-col :span="12">
            <el-form-item label="起点">
              <el-autocomplete v-model="plan.origin" :fetch-suggestions="searchSystems" placeholder="星系名或ID" style="width:100%" @select="(i:any)=>plan.origin=String(i.entityId)">
                <template #default="{ item }"><div class="search-item"><span>{{ item.name }}</span><span class="muted">#{{ item.entityId }}</span></div></template>
              </el-autocomplete>
            </el-form-item>
          </el-col>
          <el-col :span="12">
            <el-form-item label="终点">
              <el-autocomplete v-model="plan.destination" :fetch-suggestions="searchSystems" placeholder="星系名或ID" style="width:100%" @select="(i:any)=>plan.destination=String(i.entityId)">
                <template #default="{ item }"><div class="search-item"><span>{{ item.name }}</span><span class="muted">#{{ item.entityId }}</span></div></template>
              </el-autocomplete>
            </el-form-item>
          </el-col>
        </el-row>
        <el-form-item label="途径点（按顺序，可选）">
          <div v-for="(v, i) in plan.via" :key="i" class="dynamic-row">
            <el-autocomplete v-model="plan.via[i]" :fetch-suggestions="searchSystems" placeholder="星系名或ID" style="flex:1" @select="(item:any)=>plan.via[i]=String(item.entityId)">
              <template #default="{ item }"><div class="search-item"><span>{{ item.name }}</span><span class="muted">#{{ item.entityId }}</span></div></template>
            </el-autocomplete>
            <el-button size="small" text type="danger" @click="plan.via.splice(i,1)">移除</el-button>
          </div>
          <el-button size="small" text type="primary" @click="plan.via.push('')">+ 添加途径点</el-button>
        </el-form-item>
        <el-form-item label="规避星系（可选）">
          <div v-for="(a, i) in plan.avoid" :key="i" class="dynamic-row">
            <el-autocomplete v-model="plan.avoid[i]" :fetch-suggestions="searchSystems" placeholder="星系名或ID" style="flex:1" @select="(item:any)=>plan.avoid[i]=String(item.entityId)">
              <template #default="{ item }"><div class="search-item"><span>{{ item.name }}</span><span class="muted">#{{ item.entityId }}</span></div></template>
            </el-autocomplete>
            <el-button size="small" text type="danger" @click="plan.avoid.splice(i,1)">移除</el-button>
          </div>
          <el-button size="small" text type="primary" @click="plan.avoid.push('')">+ 添加规避点</el-button>
        </el-form-item>
      </el-form>
      <template #footer>
        <el-button size="small" @click="routeDialog = false">取消</el-button>
        <el-button size="small" type="primary" :loading="planning" @click="submitPlan">规划并高亮</el-button>
      </template>
    </el-dialog>
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { FullScreen, Refresh } from '@element-plus/icons-vue';
import { ElMessage } from 'element-plus';
import { universeApi } from '../api';
import { NO_SOV_COLOR, ownerColorHex, secColorHex } from '../starmap/theme';
import { buildConstellationGraph, filterConstellationGraph } from '../starmap/aggregate';
import StarMap2D from '../components/StarMap2D.vue';
import StarMap3D from '../components/StarMap3D.vue';
import DetailPanel from '../components/MapDetailPanel.vue';

const route = useRoute();
const router = useRouter();
const root = ref<HTMLElement | null>(null);
const map2dRef = ref<any>(null);
const map3dRef = ref<any>(null);
type GraphScope = 'all' | 'region' | 'constellation' | 'route';
const graphScope = ref<GraphScope>('region');
const scopeBeforeRoute = ref<GraphScope>('region');
const view = ref<'tree' | 'force' | 'plane' | '3d'>('tree');
const colorMode = ref<'security' | 'owner'>('security');
const detailCollapsed = ref(false);
const isFullscreen = ref(false);
const graphNodes = ref<any[]>([]);
const graphLinks = ref<any[]>([]);
const graphRegionId = ref<number | null>(null);
const graphConstellationId = ref<number | null>(null);
const hierarchy = ref<{ regions: any[]; constellations: any[] }>({ regions: [], constellations: [] });
const loadingGraph = ref(false);
const loading = ref(false);
const syncing = ref(false);
const routing = ref(false);
const planning = ref(false);
const stats = ref<any>({ names: 0, systems: 0, stargates: 0 });
const treeData = ref<any[]>([]);
const filterText = ref('');
const searchText = ref('');
const treeRef = ref<any>(null);
const defaultExpanded = ref<string[]>([]);
const selected = ref<any>(null);
const detail = ref<any>(null);
const routeFrom = ref('');
const routeTo = ref('');
const routeResult = ref<number[]>([]);
const routeNames = ref<Record<number, string>>({});
const routeSearched = ref(false);
const routePath = ref<number[]>([]);
const routeDialog = ref(false);
const plan = reactive<{ origin: string; destination: string; via: string[]; avoid: string[] }>({ origin: '', destination: '', via: [], avoid: [] });
const treeProps = { children: 'children', label: 'name' };

watch(filterText, (v) => treeRef.value?.filter(v));
watch(view, (v) => {
  detailCollapsed.value = false;
  if (v !== 'tree' && graphScope.value === 'constellation') loadGraph();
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
const constellationGraph = computed(() => buildConstellationGraph(treeData.value, hierarchy.value));
const isAggregateScope = computed(() => graphScope.value === 'all' || graphScope.value === 'region');
const scopedConstellationGraph = computed(() =>
  filterConstellationGraph(constellationGraph.value, graphScope.value === 'all' ? null : graphRegionId.value),
);
const displayNodes = computed(() => (isAggregateScope.value ? scopedConstellationGraph.value.nodes : graphNodes.value));
const displayLinks = computed(() => (isAggregateScope.value ? scopedConstellationGraph.value.links : graphLinks.value));
/** 势力着色图例只展示当前视野内星系数最多的前 5 个势力 */
const topOwners = computed(() => {
  const counts = new Map<number, { id: number; name: string; count: number }>();
  for (const n of displayNodes.value) {
    const sov = n.sovereignty;
    if (!sov?.ownerId) continue;
    const entry = counts.get(sov.ownerId) || { id: sov.ownerId, name: sov.ownerName || `#${sov.ownerId}`, count: 0 };
    entry.count++;
    counts.set(sov.ownerId, entry);
  }
  return [...counts.values()].sort((a, b) => b.count - a.count).slice(0, 5);
});
// 聚合层级下高亮所选星系所属的星座，下钻到星座后才高亮具体星系
const mapHighlightId = computed(() => {
  if (!selected.value) return null;
  if (isAggregateScope.value) return selected.value.constellationId ?? detail.value?.constellationId ?? null;
  return selected.value.id;
});
const scopePath = computed(() => {
  if (graphScope.value === 'route') return '航线';
  if (graphScope.value === 'all' || !graphRegionId.value) return '全星系';
  const regionLabel = regionName(graphRegionId.value);
  if (graphScope.value === 'region' || !graphConstellationId.value) return regionLabel;
  return `${regionLabel} / ${constellationName(graphConstellationId.value)}`;
});

// URL 双向同步：切范围/定位星系后链接可分享、刷新不丢状态
watch([graphScope, graphRegionId, graphConstellationId, () => selected.value?.id], () => {
  const q: Record<string, any> = { ...route.query };
  delete q.systemId;
  delete q.regionId;
  delete q.constellationId;
  if (graphScope.value === 'constellation' && graphConstellationId.value) q.constellationId = String(graphConstellationId.value);
  else if (graphScope.value === 'region' && graphRegionId.value) q.regionId = String(graphRegionId.value);
  else if (selected.value?.id) q.systemId = String(selected.value.id);
  router.replace({ query: q });
});

onMounted(async () => {
  await loadAll();
  // 全局搜索跳转定位：?systemId / ?constellationId / ?regionId
  const q = route.query;
  const systemId = Number(q.systemId);
  const constellationId = Number(q.constellationId);
  const regionId = Number(q.regionId);
  if (systemId) {
    view.value = 'force';
    await nextTick();
    await onSearchSelect({ entityId: systemId, name: '' });
  } else if (constellationId || regionId) {
    view.value = 'force';
    if (constellationId) {
      graphScope.value = 'constellation';
      graphConstellationId.value = constellationId;
      const parent = findRegionByConstellation(constellationId);
      if (parent) graphRegionId.value = parent.id;
    } else {
      graphScope.value = 'region';
      graphRegionId.value = regionId;
      graphConstellationId.value = null;
    }
    await nextTick();
    if (graphScope.value === 'constellation') await loadGraph();
  }
  document.addEventListener('fullscreenchange', onFullscreenChange);
});
onBeforeUnmount(() => document.removeEventListener('fullscreenchange', onFullscreenChange));
function onFullscreenChange() { isFullscreen.value = !!document.fullscreenElement; }
async function toggleFullscreen() {
  if (document.fullscreenElement) await document.exitFullscreen?.();
  else await root.value?.requestFullscreen?.();
}

async function searchSystems(q: string, cb: (items: any[]) => void) {
  if (!q || q.length < 1) return cb([]);
  try {
    const res: any = await universeApi.search(q);
    cb((res || []).filter((n: any) => n.category === 'system').map((n: any) => ({ ...n, value: n.name })));
  } catch { cb([]); }
}
async function onSearchSelect(item: any) {
  const id = Number(item.entityId);
  if (!id) return;
  searchText.value = item.name;
  routePath.value = [];
  // 保持当前显示范围，只同步下拉框并在图上高亮居中该星系
  await jumpTo(id);
}

function findRegionByConstellation(id: number | null) {
  if (!id) return null;
  for (const region of treeData.value) {
    if (region.children.some((c: any) => c.id === id)) return region;
  }
  return null;
}

async function focusCurrentMap() {
  await nextTick();
  const id = mapHighlightId.value;
  if (id == null) return;
  if (view.value === 'force' || view.value === 'plane') map2dRef.value?.focusNode?.(id);
  else map3dRef.value?.focusNode?.(id);
}

async function onScopeChange() {
  routePath.value = [];
  if (graphScope.value === 'all') {
    graphRegionId.value = null;
    graphConstellationId.value = null;
  } else if (graphScope.value === 'region') {
    graphConstellationId.value = null;
    if (!graphRegionId.value) graphRegionId.value = treeData.value[0]?.id ?? null;
  } else if (graphScope.value === 'constellation') {
    if (!graphConstellationId.value) {
      const region = treeData.value.find((r) => r.id === graphRegionId.value) || treeData.value[0];
      graphConstellationId.value = region?.children?.[0]?.id ?? null;
      if (region) graphRegionId.value = region.id;
    }
    await loadGraph();
  }
  await focusCurrentMap();
}

async function onRegionChange() {
  routePath.value = [];
  if (graphScope.value === 'all' || graphScope.value === 'route') graphScope.value = 'region';
  if (graphScope.value === 'constellation') {
    const region = treeData.value.find((r) => r.id === graphRegionId.value);
    const stillValid = region?.children?.some((c: any) => c.id === graphConstellationId.value);
    if (!stillValid) graphConstellationId.value = region?.children?.[0]?.id ?? null;
    await loadGraph();
  }
  await focusCurrentMap();
}

async function onConstellationChange() {
  routePath.value = [];
  const parent = findRegionByConstellation(graphConstellationId.value);
  if (parent) graphRegionId.value = parent.id;
  graphScope.value = 'constellation';
  await loadGraph();
  await focusCurrentMap();
}

function resetScope() {
  graphScope.value = 'all';
  graphRegionId.value = null;
  graphConstellationId.value = null;
  routePath.value = [];
}

async function loadGraph(extra?: { systemIds?: number[] }) {
  if (view.value === 'tree') return;
  loadingGraph.value = true;
  try {
    const res: any = await universeApi.graph({
      regionId: extra?.systemIds?.length ? undefined : (graphRegionId.value || undefined),
      constellationId: extra?.systemIds?.length ? undefined : (graphConstellationId.value || undefined),
      systemIds: extra?.systemIds,
    });
    graphNodes.value = res.nodes || [];
    graphLinks.value = res.links || [];
    if (res.truncated) ElMessage.warning(`区域过多，已限制显示 ${res.nodes.length} 个星系，请使用交通规划查看跨星域航线`);
  } catch {
    graphNodes.value = [];
    graphLinks.value = [];
  } finally { loadingGraph.value = false; }
}

async function drillConstellation(node: any) {
  graphRegionId.value = node.regionId ?? graphRegionId.value;
  graphConstellationId.value = node.id;
  graphScope.value = 'constellation';
  routePath.value = [];
  selected.value = null;
  detail.value = null;
  await loadGraph();
  await focusCurrentMap();
}

async function onGraphNodeClick(id: number) {
  const node = displayNodes.value.find((n: any) => n.id === id);
  if (node?.kind === 'constellation') { await drillConstellation(node); return; }
  await jumpTo(id);
}
async function onGraphLinkClick(targetId: number) {
  const node = displayNodes.value.find((n: any) => n.id === targetId);
  if (node?.kind === 'constellation') { await drillConstellation(node); return; }
  await jumpTo(targetId);
}

async function loadAll() {
  loading.value = true;
  try {
    const [st, tree, hier] = await Promise.all([universeApi.stats(), universeApi.tree(), universeApi.hierarchy()]);
    stats.value = st as any;
    hierarchy.value = (hier as any) || { regions: [], constellations: [] };
    const rawTree = tree as any[];
    treeData.value = rawTree.map((r) => ({
      key: `r-${r.id}`, id: r.id, name: r.name, kind: 'region',
      children: r.constellations.map((c: any) => ({
        key: `c-${c.id}`, id: c.id, name: c.name, kind: 'constellation',
        children: c.systems.map((s: any) => ({ key: `s-${s.id}`, ...s, kind: 'system' })),
      })),
    }));
    if (!defaultExpanded.value.length && treeData.value.length) defaultExpanded.value = [treeData.value[0].key];
    if (!graphRegionId.value && treeData.value.length && graphScope.value === 'region') graphRegionId.value = treeData.value[0].id;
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
    if (view.value !== 'tree' && graphScope.value === 'constellation') await loadGraph();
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
    if (detail.value) selected.value = {
      ...(selected.value || {}), id,
      name: detail.value.name || selected.value?.name,
      security: detail.value.security ?? selected.value?.security ?? 0,
      regionId: detail.value.regionId ?? selected.value?.regionId ?? null,
      constellationId: detail.value.constellationId ?? selected.value?.constellationId ?? null,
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
  selected.value = { id, name: routeNames.value[id] || systemName(id), security: graphNodes.value.find((n: any) => n.id === id)?.security ?? 0, regionId: null, constellationId: null };
  detailCollapsed.value = false;
  await loadDetail(id);

  // 定位星系后同步区域/星座下拉框，并按当前范围粒度重载以保持地图联动
  const previousRegion = graphRegionId.value;
  const previousConstellation = graphConstellationId.value;
  if (detail.value?.regionId) graphRegionId.value = detail.value.regionId;
  if (detail.value?.constellationId) graphConstellationId.value = detail.value.constellationId;
  if (view.value !== 'tree' && graphScope.value === 'constellation'
    && (graphRegionId.value !== previousRegion || graphConstellationId.value !== previousConstellation)) {
    await loadGraph();
  } else if (view.value !== 'tree' && graphScope.value === 'route'
    && !graphNodes.value.some((n: any) => n.id === id)) {
    await loadGraph({ systemIds: [id] });
  }
  await focusCurrentMap();
}

async function planFromDetail() {
  const from = selected.value?.id;
  const to = Number(routeTo.value);
  if (!from || !to) { ElMessage.warning('请先选择起点星系并填写终点 ID'); return; }
  plan.origin = String(from);
  plan.destination = routeTo.value;
  routeDialog.value = true;
}
async function submitPlan() {
  const origin = Number(/^\d+$/.test(plan.origin) ? plan.origin : (searchText.value || 0));
  const destination = Number(/^\d+$/.test(plan.destination) ? plan.destination : 0);
  const via = plan.via.map((v) => Number(v)).filter((n) => Number.isFinite(n) && n > 0);
  const avoid = plan.avoid.map((v) => Number(v)).filter((n) => Number.isFinite(n) && n > 0);
  if (!origin || !destination) { ElMessage.warning('请填写有效的起点与终点星系 ID'); return; }
  planning.value = true;
  try {
    const res: any = await universeApi.planRoute({ origin, destination, via, avoid });
    if (res.error || !res.path?.length) { ElMessage.error(res.error || '未找到航线'); return; }
    routeResult.value = res.path;
    routeNames.value = res.names || {};
    routePath.value = res.path;
    routeSearched.value = true;
    routeDialog.value = false;
    scopeBeforeRoute.value = graphScope.value === 'route' ? 'region' : graphScope.value;
    graphScope.value = 'route';
    await loadGraph({ systemIds: res.path });
    if (res.path.length) {
      selected.value = { id: res.path[0], name: routeNames.value[res.path[0]] || `#${res.path[0]}`, security: 0 };
      await loadDetail(res.path[0]);
    }
    ElMessage.success(`航线计算完成：${res.path.length} 星系 / ${res.path.length - 1} 次跃迁`);
  } catch {
    // 拦截器已提示
  } finally { planning.value = false; }
}
async function clearRoute() {
  routePath.value = [];
  routeResult.value = [];
  routeSearched.value = false;
  graphScope.value = scopeBeforeRoute.value === 'route' ? 'region' : scopeBeforeRoute.value;
  if (graphScope.value === 'constellation') await loadGraph();
  await focusCurrentMap();
}

function secColor(sec: number) { return secColorHex(sec); }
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
.page-title { font-size:19px; font-weight:600; color:#eef2ff; }
.page-sub { font-size:12px; color:#7d89a8; margin-top:6px; }
.stat-row { margin-bottom:16px; }
.stat-card { background:linear-gradient(135deg,#0c1530,#091125); border:1px solid var(--border); border-radius:12px; padding:14px 16px; }
.stat-num { font-size:23px; font-weight:700; color:var(--accent); }
.stat-label { font-size:12px; color:#7d89a8; margin-top:4px; }
.panel { background:var(--panel); border:1px solid var(--border); border-radius:14px; padding:16px; }
.tree-layout { display:flex; gap:16px; min-height:70vh; }
.tree-col { width:44%; min-width:340px; border-right:1px solid var(--border); padding-right:16px; }
.detail-col { flex:1; min-width:0; }
.panel-header { margin-bottom:12px; }
.panel-title { font-size:14px; font-weight:600; color:#c6cfe8; margin-bottom:6px; }
.hint { font-size:12px; color:#7d89a8; line-height:1.6; }
.muted { color:#7d89a8; font-size:11px; }
.search-item { display:flex; justify-content:space-between; gap:12px; }
.dark-tree { --el-tree-node-hover-bg-color:#162746; --el-tree-text-color:#c6cfe8; background:transparent; }
.tree-node { display:flex; align-items:center; gap:6px; width:100%; font-size:12px; }
.sec-dot { width:8px; height:8px; border-radius:50%; flex-shrink:0; box-shadow:0 0 6px currentColor; }
.node-label.region { color:#eef2ff; font-weight:600; }
.node-label.constellation { color:#b9c6e8; font-weight:500; }
.node-label.system { color:#c6cfe8; }
.node-sec { font-size:11px; }
.node-sov { font-size:10px; color:#9aa8cc; background:#16203c; border-radius:4px; padding:1px 5px; }
.node-gates { font-size:10px; color:#fbbf24; }
.map-stage { position:relative; width:100%; height:calc(100vh - 250px); min-height:560px; border:1px solid var(--border); border-radius:14px; overflow:hidden; background:#050914; }
.map-stage.is-fullscreen { height:100vh; border-radius:0; border:none; }
.stage-canvas { position:absolute; inset:0; }
.stage-toolbar { position:absolute; top:14px; left:14px; z-index:10; display:flex; align-items:center; gap:8px; padding:8px 12px; border-radius:10px; flex-wrap:wrap; max-width:calc(100% - 28px); }
.stage-count { font-size:12px; color:#c6cfe8; white-space:nowrap; }
.stage-scope { font-size:12px; color:#5eead4; white-space:nowrap; border-left:1px solid var(--border); padding-left:10px; }
.sec-legend { display:flex; gap:10px; font-size:11px; color:#7d89a8; border-left:1px solid var(--border); padding-left:10px; }
.sec-legend span { display:flex; align-items:center; gap:4px; }
.legend-dot { width:8px; height:8px; border-radius:50%; display:inline-block; }
.glass { background:rgba(10,18,38,.86); border:1px solid var(--border); backdrop-filter:blur(10px); }
.route-banner { position:absolute; top:64px; left:14px; z-index:10; display:flex; align-items:center; gap:12px; padding:6px 12px; border-radius:8px; font-size:12px; color:#5eead4; }
.detail-toggle { position:absolute; top:14px; right:14px; z-index:11; padding:6px 12px; font-size:12px; color:#c6cfe8; cursor:pointer; border-radius:8px; }
.stage-detail { position:absolute; top:56px; right:14px; bottom:14px; width:360px; z-index:10; border-radius:12px; padding:14px; overflow:auto; transition:transform .25s, opacity .25s; }
.stage-detail.collapsed { transform:translateX(380px); opacity:0; pointer-events:none; }
.dynamic-row { display:flex; align-items:center; gap:6px; margin-bottom:6px; }
@media (max-width:1100px) { .tree-layout { flex-direction:column; } .tree-col { width:100%; border-right:none; padding-right:0; } .stage-detail { width:300px; } }
</style>
