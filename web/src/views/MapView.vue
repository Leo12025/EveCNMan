<template>
  <div>
    <div class="toolbar">
      <div>
        <div class="page-title">EVE 星图</div>
        <div class="page-sub">区域 → 星座 → 星系 完整层级，含安全等级、主权归属与星门目的地；点击星门目的地可跳转到对应星系。</div>
      </div>
      <div style="display:flex;gap:8px;align-items:center">
        <el-radio-group v-model="view" size="small" style="flex-wrap:nowrap">
          <el-radio-button value="tree">层级树</el-radio-button>
          <el-radio-button value="force">2D 力导向</el-radio-button>
          <el-radio-button value="plane">2D 平面</el-radio-button>
          <el-radio-button value="3d">3D 星图</el-radio-button>
        </el-radio-group>
        <el-button size="small" type="primary" plain :loading="syncing" @click="sync">同步星图数据</el-button>
        <el-button size="small" :loading="loading" @click="loadAll"><el-icon><refresh /></el-icon>刷新</el-button>
      </div>
    </div>

    <el-row :gutter="16" class="stat-row">
      <el-col :span="6"><div class="stat-card"><div class="stat-num">{{ stats.names || 0 }}</div><div class="stat-label">名称字典</div></div></el-col>
      <el-col :span="6"><div class="stat-card"><div class="stat-num">{{ stats.systems || 0 }}</div><div class="stat-label">星系</div></div></el-col>
      <el-col :span="6"><div class="stat-card"><div class="stat-num">{{ stats.stargates || 0 }}</div><div class="stat-label">星门连接</div></div></el-col>
      <el-col :span="6"><div class="stat-card"><div class="stat-num">{{ treeData.length }}</div><div class="stat-label">区域</div></div></el-col>
    </el-row>

    <div class="panel map-panel">
      <div class="tree-col">
        <template v-if="view === 'tree'">
        <div class="panel-header">
          <div>
            <div class="panel-title">星系层级</div>
            <div class="hint">区域 / 星座 / 星系，共 {{ matchedCount }} 个匹配星系</div>
          </div>
        </div>
        <el-input v-model="filterText" size="small" clearable placeholder="搜索星系 / 星座 / 区域名称或 ID" style="margin-bottom:10px" />
        <el-tree
          ref="treeRef"
          :data="treeData"
          :props="treeProps"
          node-key="key"
          :filter-node-method="filterNode"
          :default-expanded-keys="defaultExpanded"
          :expand-on-click-node="false"
          highlight-current
          class="dark-tree"
          style="max-height:66vh;overflow:auto"
          @node-click="onNodeClick"
        >
          <template #default="{ node, data }">
            <span class="tree-node">
              <span v-if="data.kind === 'system'" class="sec-dot" :style="{ background: secColor(data.security) }"></span>
              <span :class="['node-label', data.kind]">{{ data.name }}</span>
              <span v-if="data.kind === 'system'" class="node-sec" :style="{ color: secColor(data.security) }">{{ data.security.toFixed(1) }}</span>
              <span v-if="data.kind === 'system' && data.sovereignty?.ownerName" class="node-sov">{{ data.sovereignty.ownerName }}</span>
              <span v-if="data.kind === 'system' && data.stargates?.length" class="node-gates">✦{{ data.stargates.length }}</span>
            </span>
          </template>
        </el-tree>
        </template>
        <template v-else>
          <div class="panel-header">
            <div>
              <div class="panel-title">可视化星图</div>
              <div class="hint">{{ graphNodes.length }} 星系 / {{ graphLinks.length }} 星门连接；点击节点查看详情，拖拽缩放浏览。</div>
            </div>
          </div>
          <div class="graph-filters">
            <el-select v-model="graphRegionId" size="small" clearable placeholder="全部区域" style="width:150px" @change="onGraphFilter">
              <el-option v-for="r in treeData" :key="r.id" :label="r.name" :value="r.id" />
            </el-select>
            <el-select v-model="graphConstellationId" size="small" clearable placeholder="全部星座" style="width:150px" @change="onGraphFilter">
              <el-option v-for="c in graphConstellations" :key="c.id" :label="c.name" :value="c.id" />
            </el-select>
            <el-tag v-if="view === 'force'" size="small" type="info" effect="plain">力导向</el-tag>
            <el-tag v-if="view === 'plane'" size="small" type="info" effect="plain">真实坐标</el-tag>
            <el-tag v-if="view === '3d'" size="small" type="info" effect="plain">WebGL 3D</el-tag>
          </div>
          <div class="graph-canvas">
            <StarMap2D
              v-if="view === 'force' || view === 'plane'"
              :nodes="graphNodes" :links="graphLinks"
              :layout="view === 'force' ? 'force' : 'plane'"
              :highlight-id="selected?.id || null"
              @node-click="onGraphNodeClick"
            />
            <StarMap3D
              v-else-if="view === '3d'"
              :nodes="graphNodes" :links="graphLinks"
              :highlight-id="selected?.id || null"
              @node-click="onGraphNodeClick"
            />
          </div>
        </template>
      </div>

      <div class="detail-col">
        <div v-if="!selected" class="detail-empty">
          <el-empty description="点击左侧星系查看详情、星门目的地与航线" :image-size="80" />
        </div>
        <template v-else>
          <div class="detail-head">
            <div>
              <div class="detail-title">{{ selected.name }} <span class="muted">#{{ selected.id }}</span></div>
              <div class="hint">{{ regionName(selected.regionId) }} / {{ constellationName(selected.constellationId) }}</div>
            </div>
            <el-tag :type="secTagType(selected.security)" size="small" effect="plain">安全 {{ selected.security.toFixed(1) }}</el-tag>
          </div>

          <el-descriptions :column="1" border size="small" class="detail-desc">
            <el-descriptions-item label="主权">
              <span v-if="detail?.sovereignty">{{ detail.sovereignty.ownerName || '—' }}</span>
              <span v-else-if="selected.sovereignty">{{ selected.sovereignty.ownerName || '—' }}</span>
              <span v-else class="muted">无主权 / 未占领</span>
            </el-descriptions-item>
            <el-descriptions-item label="活动">
              <span v-if="detail?.activity">舰船击杀 {{ detail.activity.shipKills }} · 胶囊击杀 {{ detail.activity.podKills }} · 跃迁 {{ detail.activity.jumps }}</span>
              <span v-else class="muted">—</span>
            </el-descriptions-item>
          </el-descriptions>

          <div class="gate-box">
            <div class="panel-title">星门目的地 <span class="muted">({{ detail?.stargates?.length || 0 }})</span></div>
            <div class="hint">点击目的地名称跳转到对应星系详情。</div>
            <div v-if="detail?.stargates?.length" class="gate-list">
              <div v-for="g in detail.stargates" :key="g.stargateId" class="gate-row">
                <span class="muted">星门 {{ g.stargateId }}</span>
                <span class="gate-arrow">→</span>
                <span class="gate-link" @click="jumpTo(g.destinationSystemId)">{{ g.destinationName }}</span>
                <span class="muted">#{{ g.destinationSystemId }}</span>
              </div>
            </div>
            <el-empty v-else description="该星系无星门" :image-size="40" />
          </div>

          <div class="route-box">
            <div class="panel-title">航线规划</div>
            <div class="hint">计算从当前星系到目标星系的最短星门航线。</div>
            <div class="route-form">
              <el-input v-model="routeFrom" size="small" placeholder="起点星系ID" style="width:130px" />
              <el-input v-model="routeTo" size="small" placeholder="终点星系ID" style="width:130px" />
              <el-button size="small" type="primary" :loading="routing" @click="planRoute">规划</el-button>
            </div>
            <div v-if="routeResult.length" class="route-result">
              <div v-for="(id, i) in routeResult" :key="id" class="route-node">
                <span class="muted">{{ i + 1 }}.</span>
                <span class="gate-link" @click="jumpTo(id)">{{ systemName(id) }}</span>
                <span class="muted">#{{ id }}</span>
              </div>
            </div>
            <el-empty v-else-if="routeSearched" description="未找到航线" :image-size="40" />
          </div>
        </template>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, onMounted, ref, watch } from 'vue';
import { Refresh } from '@element-plus/icons-vue';
import { ElMessage } from 'element-plus';
import { universeApi } from '../api';
import StarMap2D from '../components/StarMap2D.vue';
import StarMap3D from '../components/StarMap3D.vue';

const view = ref<'tree' | 'force' | 'plane' | '3d'>('tree');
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

const matchedCount = computed(() => {
  if (!filterText.value) return treeData.value.reduce((n, r) => n + r.children.reduce((m: number, c: any) => m + (c.children?.length || 0), 0), 0);
  let n = 0;
  const kw = filterText.value.toLowerCase();
  for (const r of treeData.value) for (const c of r.children) for (const s of (c.children || [])) {
    if (s.name.toLowerCase().includes(kw) || String(s.id).includes(kw) || c.name.toLowerCase().includes(kw) || r.name.toLowerCase().includes(kw)) n++;
  }
  return n;
});

onMounted(loadAll);

watch(view, (v) => { if (v !== 'tree') loadGraph(); });

const graphConstellations = computed(() => {
  const regions = graphRegionId.value ? treeData.value.filter((r) => r.id === graphRegionId.value) : treeData.value;
  return regions.flatMap((r) => r.children.map((c: any) => ({ id: c.id, name: c.name })));
});

function onGraphFilter() {
  graphConstellationId.value = null;
  loadGraph();
}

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
  } finally {
    loadingGraph.value = false;
  }
}

async function onGraphNodeClick(id: number) {
  await jumpTo(id);
}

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
  } finally {
    loading.value = false;
  }
}

async function sync() {
  syncing.value = true;
  try {
    const res: any = await universeApi.sync();
    ElMessage.success(`同步完成：${res.systems} 星系 / ${res.stargates} 星门 / ${res.regions} 区域`);
    await loadAll();
  } catch {
    // 拦截器已提示
  } finally {
    syncing.value = false;
  }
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
  } catch {
    detail.value = null;
  }
}

/** 跳转到目标星系：清空过滤、展开其区域/星座、选中并加载详情 */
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
  await loadDetail(id);
}

function secColor(sec: number) { return sec >= 0.5 ? '#4ade80' : sec >= 0.1 ? '#fbbf24' : '#f87171'; }
function secTagType(sec: number) { return sec >= 0.5 ? 'success' : sec >= 0.1 ? 'warning' : 'danger'; }
function regionName(id: number) {
  const r = treeData.value.find((x) => x.id === id);
  return r?.name || String(id || '—');
}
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
  } catch {
    routeResult.value = [];
  } finally {
    routing.value = false;
  }
}
</script>

<style scoped>
.toolbar { display:flex; justify-content:space-between; align-items:flex-start; margin-bottom:16px; }
.page-title { font-size:18px; font-weight:600; color:#eef2ff; }
.page-sub { font-size:12px; color:#7d89a8; margin-top:6px; }
.stat-row { margin-bottom:16px; }
.stat-card { background:#111834; border:1px solid #1e2942; border-radius:10px; padding:14px 16px; }
.stat-num { font-size:22px; font-weight:700; color:#8fa8ff; }
.stat-label { font-size:12px; color:#7d89a8; margin-top:4px; }
.panel { background:#111834; border:1px solid #1e2942; border-radius:12px; padding:16px; }
.map-panel { display:flex; gap:16px; min-height:70vh; }
.tree-col { width:44%; min-width:340px; border-right:1px solid #1e2942; padding-right:16px; }
.detail-col { flex:1; min-width:0; }
.detail-empty { display:flex; align-items:center; justify-content:center; height:100%; }
.graph-filters { display:flex; align-items:center; gap:8px; margin-bottom:10px; }
.graph-canvas { width:100%; height:66vh; border:1px solid #1e2942; border-radius:10px; background:#0b1024; overflow:hidden; }
.panel-title { font-size:14px; font-weight:600; color:#c6cfe8; margin-bottom:6px; }
.panel-header { margin-bottom:12px; }
.hint { font-size:12px; color:#7d89a8; }
.muted { color:#7d89a8; font-size:11px; }
.dark-tree { --el-tree-node-hover-bg-color:#16203c; --el-tree-text-color:#c6cfe8; --el-tree-node-content-height:30px; background:transparent; }
.tree-node { display:flex; align-items:center; gap:6px; width:100%; font-size:12px; }
.sec-dot { width:8px; height:8px; border-radius:50%; flex-shrink:0; }
.node-label.region { color:#eef2ff; font-weight:600; }
.node-label.constellation { color:#b9c6e8; font-weight:500; }
.node-label.system { color:#c6cfe8; }
.node-sec { font-size:11px; }
.node-sov { font-size:10px; color:#9aa8cc; background:#1a2440; border-radius:4px; padding:1px 5px; }
.node-gates { font-size:10px; color:#fbbf24; }
.detail-head { display:flex; justify-content:space-between; align-items:flex-start; margin-bottom:14px; }
.detail-title { font-size:17px; font-weight:600; color:#eef2ff; }
.detail-desc { margin-bottom:18px; }
.gate-box, .route-box { margin-top:16px; padding-top:14px; border-top:1px solid #1e2942; }
.gate-list { margin-top:10px; max-height:260px; overflow:auto; background:#0b1024; border-radius:8px; padding:6px 12px; }
.gate-row { display:flex; align-items:center; gap:10px; padding:6px 0; font-size:12px; color:#c6cfe8; border-bottom:1px solid #1e2942; }
.gate-arrow { color:#4f7cff; }
.gate-link { color:#8fa8ff; cursor:pointer; font-weight:600; }
.gate-link:hover { text-decoration:underline; }
.route-form { display:flex; gap:8px; margin:12px 0; }
.route-result { max-height:300px; overflow:auto; background:#0b1024; border-radius:8px; padding:8px 12px; }
.route-node { display:flex; gap:8px; align-items:center; padding:4px 0; font-size:12px; color:#c6cfe8; border-bottom:1px solid #1e2942; }
@media (max-width: 1100px) { .map-panel { flex-direction:column; } .tree-col { width:100%; border-right:none; padding-right:0; } }
</style>
