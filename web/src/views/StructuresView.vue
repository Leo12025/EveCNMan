<template>
  <div>
    <div class="toolbar">
      <div class="toolbar-left">
        <el-select v-model="query.ownerType" placeholder="维度" size="small" style="width: 130px" @change="onOwnerChange">
          <el-option label="军团建筑" value="corporation" />
          <el-option label="联盟建筑" value="alliance" />
        </el-select>
        <el-select v-if="query.ownerType === 'corporation'" v-model="query.corporationId" placeholder="全部军团" clearable size="small" style="width: 200px" @change="onFilterChange">
          <el-option v-for="o in corpOptions" :key="o.id" :label="o.name" :value="o.id" />
        </el-select>
        <el-select v-else v-model="query.allianceId" placeholder="全部联盟" clearable size="small" style="width: 200px" @change="onFilterChange">
          <el-option v-for="o in allianceOptions" :key="o.id" :label="o.name" :value="o.id" />
        </el-select>
        <el-select v-model="query.state" placeholder="全部状态" clearable size="small" style="width: 180px" @change="onFilterChange">
          <el-option v-for="s in stateOptions" :key="s.value" :label="s.label" :value="s.value" />
        </el-select>
        <el-input v-model="query.search" placeholder="搜索名称/类型/星系/星域/备注/ID" clearable size="small" style="width: 260px" @input="onFilterChange" />
      </div>
      <div class="toolbar-right">
        <el-tag size="small" type="info">共 {{ total }} 个建筑</el-tag>
        <el-button size="small" @click="refreshAll" :loading="loading">刷新列表</el-button>
        <el-button size="small" @click="loadStats" :loading="statsLoading">刷新统计</el-button>
        <el-button size="small" type="primary" plain @click="syncStructures" :loading="syncing">同步建筑</el-button>
      </div>
    </div>

    <el-alert v-if="loadError" class="load-error" type="warning" show-icon closable :title="loadError" @close="loadError = ''" />

    <el-row :gutter="16" class="stat-row" v-if="stats">
      <el-col :span="6"><div class="stat-card"><div class="stat-label">建筑总数</div><div class="stat-value">{{ stats.total }}</div></div></el-col>
      <el-col :span="6"><div class="stat-card"><div class="stat-label">正常运行</div><div class="stat-value">{{ onlineCount }}</div></div></el-col>
      <el-col :span="6"><div class="stat-card"><div class="stat-label">处于易损</div><div class="stat-value warn">{{ vulnerableCount }}</div></div></el-col>
      <el-col :span="6"><div class="stat-card"><div class="stat-label">加固/锚定/解锚</div><div class="stat-value warn">{{ transitionCount }}</div></div></el-col>
    </el-row>

    <el-table :data="items" style="width: 100%" :class="'dark-table'" v-loading="loading" height="calc(100vh - 320px)" empty-text="暂无建筑数据，请先同步建筑或检查 ESI 授权">
      <el-table-column label="建筑" min-width="220" fixed>
        <template #default="{ row }">
          <div class="cell-main">{{ row.name || row.typeName || ('建筑 ' + row.id) }}</div>
          <div class="cell-sub">{{ row.id }}</div>
        </template>
      </el-table-column>
      <el-table-column label="类型" min-width="160">
        <template #default="{ row }">{{ row.typeName || ('type ' + row.typeId) }}</template>
      </el-table-column>
      <el-table-column label="位置" min-width="220">
        <template #default="{ row }">
          <div class="cell-main">{{ row.systemName || ('sys ' + row.systemId) }}</div>
          <div class="cell-sub">{{ row.regionName || '星域未知' }}</div>
        </template>
      </el-table-column>
      <el-table-column label="状态" width="150">
        <template #default="{ row }">
          <el-tag size="small" :type="stateType(row.state)">{{ stateLabel(row.state) }}</el-tag>
        </template>
      </el-table-column>
      <el-table-column label="剩余燃料" width="160">
        <template #default="{ row }">
          <span :class="fuelClass(row)">{{ fuelText(row) }}</span>
        </template>
      </el-table-column>
      <el-table-column label="状态计时" min-width="180">
        <template #default="{ row }">
          <div class="cell-main">{{ timerText(row) }}</div>
          <div class="cell-sub">{{ timerHint(row) }}</div>
        </template>
      </el-table-column>
      <el-table-column label="加固窗口" min-width="150">
        <template #default="{ row }">{{ reinforceText(row) }}</template>
      </el-table-column>
      <el-table-column label="解锚时间" min-width="170">
        <template #default="{ row }">{{ row.unanchorsAt ? fmtDateTime(row.unanchorsAt) : '-' }}</template>
      </el-table-column>
      <el-table-column label="服务" min-width="180" show-overflow-tooltip>
        <template #default="{ row }">{{ serviceText(row) }}</template>
      </el-table-column>
      <el-table-column label="备注" min-width="140" show-overflow-tooltip>
        <template #default="{ row }">{{ row.note || '-' }}</template>
      </el-table-column>
      <el-table-column label="操作" width="130" align="center" fixed="right">
        <template #default="{ row }">
          <el-button size="small" link type="primary" @click="openDetail(row)">详情</el-button>
          <el-button size="small" link type="primary" @click="openNote(row)">备注</el-button>
        </template>
      </el-table-column>
    </el-table>

    <div class="pager">
      <el-pagination
        v-model:current-page="query.page"
        :page-size="query.pageSize"
        :total="total"
        layout="prev, pager, next"
        background
        @current-change="load"
      />
    </div>

    <el-drawer v-model="detailVisible" title="建筑详情" size="480px">
      <el-descriptions v-if="current" :column="1" border class="detail-desc">
        <el-descriptions-item label="建筑名称">{{ current.name || '-' }}</el-descriptions-item>
        <el-descriptions-item label="建筑 ID">{{ current.id }}</el-descriptions-item>
        <el-descriptions-item label="类型">{{ current.typeName || ('type ' + current.typeId) }}</el-descriptions-item>
        <el-descriptions-item label="位置">{{ current.systemName || ('sys ' + current.systemId) }} / {{ current.regionName || '星域未知' }}</el-descriptions-item>
        <el-descriptions-item label="所属">{{ ownerText(current) }}</el-descriptions-item>
        <el-descriptions-item label="状态">{{ stateLabel(current.state) }} <span class="raw-state">{{ current.state }}</span></el-descriptions-item>
        <el-descriptions-item label="状态计时">
          {{ current.stateTimerStart ? fmtDateTime(current.stateTimerStart) : '-' }} → {{ current.stateTimerEnd ? fmtDateTime(current.stateTimerEnd) : '-' }}
        </el-descriptions-item>
        <el-descriptions-item label="剩余燃料">{{ fuelText(current) }}</el-descriptions-item>
        <el-descriptions-item label="燃料耗尽">{{ current.fuelExpiresAt ? fmtDateTime(current.fuelExpiresAt) : '-' }}</el-descriptions-item>
        <el-descriptions-item label="加固窗口">{{ reinforceText(current) }}</el-descriptions-item>
        <el-descriptions-item label="加固变更">
          {{ current.nextReinforceHour != null ? padHour(current.nextReinforceHour) + ':00' : '-' }}
          <span v-if="current.nextReinforceApply">（{{ fmtDateTime(current.nextReinforceApply) }} 生效）</span>
        </el-descriptions-item>
        <el-descriptions-item label="解锚时间">{{ current.unanchorsAt ? fmtDateTime(current.unanchorsAt) : '-' }}</el-descriptions-item>
        <el-descriptions-item label="服务模块">{{ serviceText(current) }}</el-descriptions-item>
        <el-descriptions-item label="ACL 摘要">{{ current.aclHash || '-' }}</el-descriptions-item>
        <el-descriptions-item label="备注">{{ current.note || '-' }}</el-descriptions-item>
      </el-descriptions>
    </el-drawer>

    <el-dialog v-model="noteVisible" title="建筑备注" width="440px">
      <el-input v-model="noteForm.note" type="textarea" :rows="3" placeholder="用途、归属、注意事项等" />
      <template #footer>
        <el-button @click="noteVisible = false">取消</el-button>
        <el-button type="primary" :loading="saving" @click="saveNote">保存</el-button>
      </template>
    </el-dialog>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue';
import { useRoute } from 'vue-router';
import { ElMessage } from 'element-plus';
import { structureApi, orgApi, esiApi } from '../api';
import { fmtDateTime, fmtDurationHours, parseJson } from '../utils/format';

/** 国服 ESI v4 状态枚举中文展示 */
const STATE_LABELS: Record<string, string> = {
  online: '在线',
  online_deprecated: '在线（旧版）',
  fitting_invulnerable: '装配保护',
  shield_vulnerable: '护盾易损',
  armor_vulnerable: '装甲易损',
  hull_vulnerable: '结构易损',
  armor_reinforce: '装甲加固',
  hull_reinforce: '结构加固',
  anchoring: '锚定中',
  unanchoring: '解锚中',
  anchor_vulnerable: '锚定易损',
  deploy_vulnerable: '部署易损',
  onlining_vulnerable: '上线易损',
  unanchored: '已解锚',
  unknown: '未知',
};

const SERVICE_LABELS: Record<string, string> = {
  market: '市场',
  clone_bay: '克隆舱',
  manufacturing: '制造',
  research: '科研',
  repair: '维修',
  office: '办公室',
  insurance: '保险',
  reprocessing: '提炼',
  jump_portal: '跳跃门户',
  system_effects: '星系效应',
};

const stateOptions = Object.entries(STATE_LABELS).map(([value, label]) => ({ value, label }));

const items = ref<any[]>([]);
const total = ref(0);
const loading = ref(false);
const corpOptions = ref<any[]>([]);
const allianceOptions = ref<any[]>([]);
const stats = ref<any>(null);
const statsLoading = ref(false);
const syncing = ref(false);
const loadError = ref('');
const detailVisible = ref(false);
const current = ref<any>(null);

const route = useRoute();
const query = reactive({
  ownerType: 'corporation' as 'corporation' | 'alliance',
  corporationId: undefined as number | undefined,
  allianceId: undefined as number | undefined,
  state: undefined as string | undefined,
  search: '',
  page: 1,
  pageSize: 50,
});

const noteVisible = ref(false);
const noteForm = reactive({ id: '', corporationId: 0, note: '' });
const saving = ref(false);

const onlineCount = computed(() => {
  const byState = stats.value?.byState || {};
  return (byState.online || 0) + (byState.online_deprecated || 0) + (byState.fitting_invulnerable || 0);
});
const vulnerableCount = computed(() => {
  const byState = stats.value?.byState || {};
  return ['shield_vulnerable', 'armor_vulnerable', 'hull_vulnerable', 'anchor_vulnerable', 'deploy_vulnerable', 'onlining_vulnerable']
    .reduce((sum, key) => sum + (byState[key] || 0), 0);
});
const transitionCount = computed(() => {
  const byState = stats.value?.byState || {};
  return ['armor_reinforce', 'hull_reinforce', 'anchoring', 'unanchoring', 'unanchored']
    .reduce((sum, key) => sum + (byState[key] || 0), 0);
});

onMounted(async () => {
  const q = route.query.q;
  if (typeof q === 'string' && q) query.search = q;
  const [corps, alliances] = await Promise.allSettled([
    orgApi.list({ managedOnly: true, type: 'corporation' }),
    orgApi.list({ managedOnly: true, type: 'alliance' }),
  ]);
  if (corps.status === 'fulfilled') corpOptions.value = (corps.value || []).filter((o: any) => o.type === 'corporation');
  if (alliances.status === 'fulfilled') allianceOptions.value = (alliances.value || []).filter((o: any) => o.type === 'alliance');
  await refreshAll();
});

async function refreshAll() {
  await Promise.all([load(), loadStats()]);
}

async function load() {
  loading.value = true;
  try {
    const res = await structureApi.list({
      corporationId: query.ownerType === 'corporation' ? query.corporationId : undefined,
      allianceId: query.ownerType === 'alliance' ? query.allianceId : undefined,
      state: query.state,
      search: query.search || undefined,
      page: query.page,
      pageSize: query.pageSize,
    });
    items.value = res.items || [];
    total.value = res.total || 0;
    loadError.value = '';
  } catch {
    items.value = [];
    total.value = 0;
    loadError.value = '建筑列表读取失败，请检查网络、登录状态或重新同步建筑数据';
  } finally {
    loading.value = false;
  }
}

async function loadStats() {
  statsLoading.value = true;
  try {
    stats.value = await structureApi.stats(
      query.ownerType === 'corporation' ? query.corporationId : undefined,
      query.ownerType === 'alliance' ? query.allianceId : undefined,
    );
  } catch {
    stats.value = null;
  } finally {
    statsLoading.value = false;
  }
}

async function syncStructures() {
  const orgId = query.ownerType === 'corporation' ? query.corporationId : query.allianceId;
  if (!orgId) {
    ElMessage.warning('请先选择具体的军团或联盟');
    return;
  }
  syncing.value = true;
  try {
    const res: any = query.ownerType === 'corporation' ? await esiApi.syncOrg(orgId) : await esiApi.syncAlliance(orgId);
    if (res?.warnings?.length) {
      const message = res.message || '部分数据未同步，请检查角色授权';
      loadError.value = message;
      ElMessage.warning(message);
    } else {
      loadError.value = '';
      ElMessage.success('同步完成');
    }
    await refreshAll();
  } catch {
    loadError.value = '同步失败，请检查角色授权是否有效（授权过期需重新完成 ESI 授权）';
  } finally {
    syncing.value = false;
  }
}

function onOwnerChange() {
  query.corporationId = undefined;
  query.allianceId = undefined;
  query.state = undefined;
  query.page = 1;
  load();
  loadStats();
}

function onFilterChange() {
  query.page = 1;
  load();
  loadStats();
}

function stateLabel(state?: string | null) {
  if (!state) return '未知';
  return STATE_LABELS[state] || state;
}

function stateType(state?: string | null) {
  if (!state) return 'info';
  if (state.includes('vulnerable')) return 'danger';
  if (state === 'online' || state === 'online_deprecated' || state === 'fitting_invulnerable') return 'success';
  if (state.includes('reinforce') || state === 'anchoring' || state === 'unanchoring' || state === 'unanchored') return 'warning';
  return 'info';
}

function fuelHours(row: any): number | null {
  const value = row?.fuelHoursLeft ?? row?.fuelExpiresHours;
  if (value == null || Number.isNaN(Number(value))) return null;
  return Number(value);
}

function fuelText(row: any) {
  const hours = fuelHours(row);
  if (hours == null) return '-';
  if (hours <= 0) return '已耗尽';
  return fmtDurationHours(hours);
}

function fuelClass(row: any) {
  const hours = fuelHours(row);
  if (hours == null) return '';
  if (hours <= 24) return 'fuel-danger';
  if (hours <= 72) return 'fuel-warning';
  return 'fuel-ok';
}

function timerText(row: any) {
  const value = row.stateTimerEnd || row.nextVulnerableStart || row.reinforcingTime;
  return value ? fmtDateTime(value) : '-';
}

function timerHint(row: any) {
  if (row.stateTimerEnd) return row.state?.includes('reinforce') ? '加固结束' : '状态切换';
  if (row.nextVulnerableStart || row.reinforcingTime) return '旧版易损数据';
  return '暂无计时数据';
}

function padHour(hour: number) {
  return String(((hour % 24) + 24) % 24).padStart(2, '0');
}

/** reinforce_hour 为 4 小时易损窗口中心点，前后各 2 小时 */
function reinforceText(row: any) {
  if (row.reinforceHour == null) return row.reinforcingTime ? fmtDateTime(row.reinforcingTime) : '-';
  return `${padHour(row.reinforceHour - 2)}:00–${padHour(row.reinforceHour + 2)}:00`;
}

function serviceText(row: any) {
  const services = parseJson<any[]>(row.services, []);
  if (!services.length) return '-';
  return services.map((s) => {
    const key = String(s.name || '').toLowerCase().replace(/\s+/g, '_');
    const label = SERVICE_LABELS[key] || s.name || '未知服务';
    const state = s.state === 'online' ? '在线' : s.state === 'offline' ? '离线' : '清理中';
    return `${label}(${state})`;
  }).join('、');
}

function ownerText(row: any) {
  if (row.corporationId) return `军团 ${row.corporationId}`;
  if (row.allianceId) return `联盟 ${row.allianceId}`;
  return '-';
}

function openDetail(row: any) {
  current.value = row;
  detailVisible.value = true;
}

function openNote(row: any) {
  noteForm.id = row.id;
  noteForm.corporationId = row.corporationId || row.allianceId || 0;
  noteForm.note = row.note || '';
  noteVisible.value = true;
}

async function saveNote() {
  saving.value = true;
  try {
    await structureApi.updateNote(noteForm.id, noteForm.corporationId, noteForm.note);
    const row = items.value.find((i) => i.id === noteForm.id);
    if (row) row.note = noteForm.note;
    if (current.value?.id === noteForm.id) current.value.note = noteForm.note;
    noteVisible.value = false;
    ElMessage.success('已保存');
  } finally {
    saving.value = false;
  }
}
</script>

<style scoped>
.toolbar {
  display: flex;
  justify-content: space-between;
  align-items: center;
  margin-bottom: 16px;
  gap: 12px;
  flex-wrap: wrap;
}
.toolbar-left {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
}
.load-error {
  margin-bottom: 16px;
}
.stat-row {
  margin-bottom: 16px;
}
.stat-card {
  background: #121a33;
  border: 1px solid #1e2942;
  border-radius: 10px;
  padding: 14px 16px;
}
.stat-label {
  font-size: 12px;
  color: #7d89a8;
  margin-bottom: 6px;
}
.stat-value {
  font-size: 22px;
  font-weight: 700;
  color: var(--brand-blue);
}
.stat-value.warn {
  color: #ffb454;
}
.cell-main {
  color: #dce4f7;
  line-height: 1.4;
}
.cell-sub {
  margin-top: 2px;
  color: #7d89a8;
  font-size: 12px;
  line-height: 1.3;
}
.fuel-ok {
  color: #67c987;
}
.fuel-warning {
  color: #ffb454;
}
.fuel-danger {
  color: #ff6b6b;
}
.detail-desc {
  margin-top: 8px;
}
.raw-state {
  margin-left: 8px;
  color: #7d89a8;
  font-size: 12px;
}
.dark-table {
  --el-table-bg-color: transparent;
  --el-table-tr-bg-color: transparent;
  --el-table-header-bg-color: #151d3a;
  --el-table-border-color: #1e2942;
  --el-table-text-color: #c6cfe8;
  --el-table-header-text-color: #7d89a8;
  --el-table-row-hover-bg-color: #16203c;
}
.pager {
  display: flex;
  justify-content: flex-end;
  margin-top: 16px;
}
</style>
