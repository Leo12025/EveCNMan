<template>
  <div>
    <div class="toolbar">
      <div>
        <div class="page-title">EVE 星图</div>
        <div class="page-sub">完整宇宙星系拓扑、安全等级、主权归属与最短航线；数据来自 EVE ESI 公开接口。</div>
      </div>
      <div style="display:flex;gap:8px">
        <el-button size="small" type="primary" plain :loading="syncing" @click="sync">同步星图数据</el-button>
        <el-button size="small" :loading="loading" @click="loadAll"><el-icon><refresh /></el-icon>刷新</el-button>
      </div>
    </div>

    <el-row :gutter="16" class="stat-row">
      <el-col :span="6"><div class="stat-card"><div class="stat-num">{{ stats.names || 0 }}</div><div class="stat-label">名称字典</div></div></el-col>
      <el-col :span="6"><div class="stat-card"><div class="stat-num">{{ stats.systems || 0 }}</div><div class="stat-label">星系</div></div></el-col>
      <el-col :span="6"><div class="stat-card"><div class="stat-num">{{ regions.length }}</div><div class="stat-label">区域</div></div></el-col>
      <el-col :span="6"><div class="stat-card"><div class="stat-num">{{ sovereignty.size }}</div><div class="stat-label">有主权星系</div></div></el-col>
    </el-row>

    <div class="panel">
      <div class="panel-header">
        <div>
          <div class="panel-title">星系浏览</div>
          <div class="hint">共 {{ filteredSystems.length }} 个星系；点击星系查看详情与航线。</div>
        </div>
        <div style="display:flex;gap:8px">
          <el-select v-model="regionFilter" size="small" clearable placeholder="全部区域" style="width:180px" @change="applyFilter">
            <el-option v-for="r in regions" :key="r.id" :label="r.name" :value="r.id" />
          </el-select>
          <el-select v-model="secFilter" size="small" clearable placeholder="安全等级" style="width:150px" @change="applyFilter">
            <el-option label="高安 (≥0.5)" value="high" />
            <el-option label="低安 (0.1-0.5)" value="low" />
            <el-option label="00区 (<0.1)" value="null" />
          </el-select>
          <el-input v-model="keyword" size="small" clearable placeholder="搜索星系名称/ID" style="width:200px" @keyup.enter="applyFilter" />
        </div>
      </div>

      <el-table :data="pagedSystems" size="small" class="dark-table" style="width:100%" v-loading="loading" @row-click="openDetail">
        <el-table-column label="星系" min-width="180">
          <template #default="{ row }">
            <span class="sys-link">{{ row.name }}</span>
            <span class="muted"> #{{ row.id }}</span>
          </template>
        </el-table-column>
        <el-table-column label="安全等级" width="100" align="center">
          <template #default="{ row }">
            <span :style="{ color: secColor(row.security) }">{{ row.security.toFixed(1) }}</span>
          </template>
        </el-table-column>
        <el-table-column label="区域" min-width="150">
          <template #default="{ row }">{{ regionName(row.regionId) }}</template>
        </el-table-column>
        <el-table-column label="主权" min-width="160">
          <template #default="{ row }">
            <span v-if="sovereignty.get(row.id)?.allianceId" class="muted">联盟 {{ sovereignty.get(row.id).allianceId }}</span>
            <span v-else-if="sovereignty.get(row.id)?.factionId" class="muted">势力 {{ sovereignty.get(row.id).factionId }}</span>
            <span v-else class="muted">—</span>
          </template>
        </el-table-column>
        <el-table-column label="星门" width="80" align="center">
          <template #default="{ row }">{{ row.stargates.length }}</template>
        </el-table-column>
        <el-table-column label="击杀/跃迁" width="130" align="center">
          <template #default="{ row }">
            <span v-if="activityMap.get(row.id)">{{ (activityMap.get(row.id).shipKills||0)+(activityMap.get(row.id).podKills||0) }} / {{ activityMap.get(row.id).jumps||0 }}</span>
            <span v-else class="muted">—</span>
          </template>
        </el-table-column>
      </el-table>
      <div class="pager">
        <el-pagination v-model:current-page="page" v-model:page-size="pageSize" :total="filteredSystems.length"
          layout="total, prev, pager, next" small background />
      </div>
    </div>

    <el-drawer v-model="detailVisible" :title="detail?.name || '星系详情'" size="46%">
      <template v-if="detail">
        <el-descriptions :column="1" border size="small">
          <el-descriptions-item label="星系ID">{{ detail.id }}</el-descriptions-item>
          <el-descriptions-item label="安全等级"><span :style="{ color: secColor(detail.security) }">{{ detail.security.toFixed(1) }}</span></el-descriptions-item>
          <el-descriptions-item label="星座">{{ detail.constellationId }}</el-descriptions-item>
          <el-descriptions-item label="区域">{{ regionName(detail.regionId) }}</el-descriptions-item>
          <el-descriptions-item label="主权">
            <span v-if="detail.sovereignty">联盟 {{ detail.sovereignty.allianceId }} / 军团 {{ detail.sovereignty.corporationId }}</span>
            <span v-else>无主权</span>
          </el-descriptions-item>
          <el-descriptions-item label="活动">
            <span v-if="detail.activity">舰船击杀 {{ detail.activity.shipKills }} · 胶囊击杀 {{ detail.activity.podKills }} · 跃迁 {{ detail.activity.jumps }}</span>
            <span v-else>—</span>
          </el-descriptions-item>
        </el-descriptions>

        <div class="route-box">
          <div class="panel-title">航线规划</div>
          <div class="hint">从当前星系出发，计算到目标星系的最短星门航线。</div>
          <div class="route-form">
            <el-input v-model="routeFrom" size="small" placeholder="起点星系ID" style="width:140px" />
            <el-input v-model="routeTo" size="small" placeholder="终点星系ID" style="width:140px" />
            <el-button size="small" type="primary" :loading="routing" @click="planRoute">规划</el-button>
          </div>
          <div v-if="routeResult.length" class="route-result">
            <div v-for="(id, i) in routeResult" :key="id" class="route-node">
              <span class="muted">{{ i + 1 }}.</span> {{ systemName(id) }}
              <span class="muted">#{{ id }}</span>
            </div>
          </div>
          <el-empty v-else-if="routeSearched" description="未找到航线" :image-size="40" />
        </div>
      </template>
    </el-drawer>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { Refresh } from '@element-plus/icons-vue';
import { ElMessage } from 'element-plus';
import { universeApi } from '../api';

const loading = ref(false);
const syncing = ref(false);
const routing = ref(false);
const stats = ref<any>({ names: 0, systems: 0 });
const topology = ref<any[]>([]);
const regions = ref<{ id: number; name: string }[]>([]);
const sovereignty = ref<Map<number, any>>(new Map());
const activityMap = ref<Map<number, any>>(new Map());
const regionFilter = ref<number | null>(null);
const secFilter = ref('');
const keyword = ref('');
const page = ref(1);
const pageSize = ref(50);
const detailVisible = ref(false);
const detail = ref<any>(null);
const routeFrom = ref('');
const routeTo = ref('');
const routeResult = ref<number[]>([]);
const routeNames = ref<Record<number, string>>({});
const routeSearched = ref(false);

const filteredSystems = computed(() => topology.value.filter((s) => {
  if (regionFilter.value && s.regionId !== regionFilter.value) return false;
  if (secFilter.value === 'high' && s.security < 0.5) return false;
  if (secFilter.value === 'low' && (s.security < 0.1 || s.security >= 0.5)) return false;
  if (secFilter.value === 'null' && s.security >= 0.1) return false;
  if (keyword.value) {
    const k = keyword.value.toLowerCase();
    if (!s.name.toLowerCase().includes(k) && !String(s.id).includes(k)) return false;
  }
  return true;
}));
const pagedSystems = computed(() => filteredSystems.value.slice((page.value - 1) * pageSize.value, page.value * pageSize.value));

onMounted(loadAll);

async function loadAll() {
  loading.value = true;
  try {
    const [st, topo, hier, sov, act] = await Promise.all([
      universeApi.stats(), universeApi.topology(), universeApi.hierarchy(),
      universeApi.sovereignty(), universeApi.activity(),
    ]);
    stats.value = st as any;
    topology.value = (topo as any[]).map((s) => ({ ...s, name: s.name || `星系 ${s.id}` }));
    regions.value = (hier as any).regions || [];
    sovereignty.value = new Map((sov as any[]).map((s) => [s.systemId, s]));
    activityMap.value = new Map((act as any[]).map((a) => [a.systemId, a]));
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
    ElMessage.success(`星图同步完成：${res.systems} 星系 / ${res.constellations} 星座 / ${res.regions} 区域`);
    await loadAll();
  } catch {
    // 拦截器已提示
  } finally {
    syncing.value = false;
  }
}

function applyFilter() { page.value = 1; }

function secColor(sec: number) {
  if (sec >= 0.5) return '#4ade80';
  if (sec >= 0.1) return '#fbbf24';
  return '#f87171';
}
function regionName(id: number) { return regions.value.find((r) => r.id === id)?.name || String(id || '—'); }
function systemName(id: number) { return routeNames.value[id] || topology.value.find((s) => s.id === id)?.name || String(id); }

async function openDetail(row: any) {
  routeResult.value = [];
  routeSearched.value = false;
  routeFrom.value = String(row.id);
  routeTo.value = '';
  detailVisible.value = true;
  try {
    detail.value = await universeApi.detail(row.id);
  } catch {
    detail.value = { id: row.id, name: row.name, security: row.security, regionId: row.regionId, constellationId: row.constellationId };
  }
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
    if (ids?.length) {
      const names = await universeApi.resolve(ids);
      routeNames.value = names as any;
    }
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
.panel-header { display:flex; justify-content:space-between; align-items:flex-start; gap:16px; margin-bottom:12px; }
.panel-title { font-size:14px; font-weight:600; color:#c6cfe8; margin-bottom:6px; }
.hint { font-size:12px; color:#7d89a8; }
.sys-link { color:#8fa8ff; cursor:pointer; font-weight:600; }
.muted { color:#7d89a8; font-size:11px; }
.pager { display:flex; justify-content:flex-end; margin-top:12px; }
.dark-table { --el-table-bg-color:transparent; --el-table-tr-bg-color:transparent; --el-table-header-bg-color:#151d3a; --el-table-border-color:#1e2942; --el-table-text-color:#c6cfe8; --el-table-header-text-color:#7d89a8; --el-table-row-hover-bg-color:#16203c; }
.route-box { margin-top:24px; padding-top:16px; border-top:1px solid #1e2942; }
.route-form { display:flex; gap:8px; margin:12px 0; }
.route-result { max-height:300px; overflow:auto; background:#0b1024; border-radius:8px; padding:8px 12px; }
.route-node { padding:4px 0; font-size:12px; color:#c6cfe8; border-bottom:1px solid #1e2942; }
</style>
