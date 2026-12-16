<template>
  <div>
    <div class="stat-row">
      <div class="stat-card">
        <div class="stat-label">合同总数</div>
        <div class="stat-value">{{ stats.total || 0 }}</div>
      </div>
      <div class="stat-card">
        <div class="stat-label">进行中</div>
        <div class="stat-value">{{ stats.active || 0 }}</div>
      </div>
      <div class="stat-card">
        <div class="stat-label">合同总额 (ISK)</div>
        <div class="stat-value">{{ fmtNumber(stats.totalValue || 0) }}</div>
      </div>
      <div class="stat-card">
        <div class="stat-label">合同类型</div>
        <div class="stat-value">{{ Object.keys(stats.byType || {}).length }}</div>
      </div>
    </div>

    <div class="panel">
      <div class="filter-grid">
        <el-input v-model="query.keyword" placeholder="标题 / 交易方 / 合同号" size="small" clearable @keyup.enter="reload" />
        <el-select v-model="query.status" placeholder="状态" size="small" clearable>
          <el-option v-for="s in statusOptions" :key="s.value" :label="s.label" :value="s.value" />
        </el-select>
        <el-select v-model="query.type" placeholder="类型" size="small" clearable>
          <el-option v-for="t in typeOptions" :key="t.value" :label="t.label" :value="t.value" />
        </el-select>
        <el-select v-model="query.ownerType" placeholder="归属类型" size="small" clearable>
          <el-option label="角色" value="character" />
          <el-option label="军团" value="corporation" />
          <el-option label="联盟" value="alliance" />
        </el-select>
        <el-input-number v-model="query.ownerId" :min="0" :controls="false" placeholder="归属 ID" size="small" style="width: 130px" />
        <el-date-picker
          v-model="dateRange"
          type="daterange"
          value-format="YYYY-MM-DD"
          range-separator="至"
          start-placeholder="起始日期"
          end-placeholder="结束日期"
          size="small"
          style="width: 240px"
        />
        <el-input-number v-model="query.minValue" :min="0" :controls="false" placeholder="最小金额" size="small" style="width: 120px" />
        <el-input-number v-model="query.maxValue" :min="0" :controls="false" placeholder="最大金额" size="small" style="width: 120px" />
        <el-button size="small" type="primary" @click="reload">筛选</el-button>
        <el-button size="small" @click="resetFilters">重置</el-button>
      </div>

      <div class="toolbar">
        <div class="toolbar-left">
          <el-select v-model="syncAccountId" placeholder="选择角色" size="small" filterable clearable style="width: 180px">
            <el-option v-for="a in accounts" :key="a.id" :label="a.characterName" :value="a.id" />
          </el-select>
          <el-button size="small" :disabled="!syncAccountId || syncing" @click="syncCharacter">同步角色合同</el-button>
          <el-select v-model="syncOrgId" placeholder="选择军团" size="small" filterable clearable style="width: 180px">
            <el-option v-for="o in corps" :key="o.id" :label="o.name" :value="o.id" />
          </el-select>
          <el-button size="small" :disabled="!syncOrgId || syncing" @click="syncCorporation">同步军团合同</el-button>
        </div>
        <div class="toolbar-right">
          <span class="hint">合同明细随常规 ESI 同步自动更新</span>
          <el-button size="small" @click="reload">刷新</el-button>
        </div>
      </div>

      <el-table :data="rows" v-loading="loading" size="small" style="width: 100%" class="dark-table" @row-click="openDetail">
        <el-table-column label="合同号" width="110">
          <template #default="{ row }">#{{ row.externalContractId }}</template>
        </el-table-column>
        <el-table-column prop="title" label="标题" min-width="180" show-overflow-tooltip />
        <el-table-column label="归属" width="150">
          <template #default="{ row }">
            <el-tag size="small" effect="plain">{{ ownerLabel(row.ownerType) }}</el-tag>
            <span class="muted"> {{ ownerDisplay(row) }}</span>
          </template>
        </el-table-column>
        <el-table-column label="类型" width="100">
          <template #default="{ row }">{{ typeLabel(row.type) }}</template>
        </el-table-column>
        <el-table-column label="状态" width="100">
          <template #default="{ row }">
            <el-tag size="small" :type="statusTag(row.status)">{{ statusLabel(row.status) }}</el-tag>
          </template>
        </el-table-column>
        <el-table-column label="价格 / 报酬" min-width="170" align="right">
          <template #default="{ row }">
            <span>{{ fmtNumber(row.price) }}</span>
            <span class="muted"> / </span>
            <span class="accent">{{ fmtNumber(row.reward) }}</span>
          </template>
        </el-table-column>
        <el-table-column label="发布者" min-width="120">
          <template #default="{ row }">{{ row.issuerName || `#${row.issuerId || '-'}` }}</template>
        </el-table-column>
        <el-table-column label="发布日期" width="160">
          <template #default="{ row }">{{ formatDate(row.issuedAt) }}</template>
        </el-table-column>
      </el-table>

      <div v-if="!rows.length && !loading" class="empty">暂无合同数据，可先同步角色或军团合同</div>

      <div class="pagination">
        <el-pagination
          background
          layout="total, sizes, prev, pager, next"
          :total="total"
          :page-size="query.pageSize"
          :current-page="query.page"
          :page-sizes="[20, 50, 100, 200]"
          @current-change="onPage"
          @size-change="onSize"
        />
      </div>
    </div>

    <el-drawer v-model="detailVisible" :title="`合同详情 #${detail?.externalContractId || ''}`" size="60%">
      <template v-if="detail">
        <el-descriptions :column="2" border size="small">
          <el-descriptions-item label="标题">{{ detail.title }}</el-descriptions-item>
          <el-descriptions-item label="状态">{{ statusLabel(detail.status) }}</el-descriptions-item>
          <el-descriptions-item label="类型">{{ typeLabel(detail.type) }}</el-descriptions-item>
          <el-descriptions-item label="归属">{{ ownerLabel(detail.ownerType) }} {{ ownerDisplay(detail) }}</el-descriptions-item>
          <el-descriptions-item label="发布者">{{ detail.issuerName || `#${detail.issuerId || '-'}` }}</el-descriptions-item>
          <el-descriptions-item label="承接方">{{ detail.assigneeName || `#${detail.assigneeId || '-'}` }}</el-descriptions-item>
          <el-descriptions-item label="接受方">{{ detail.acceptorName || `#${detail.acceptorId || '-'}` }}</el-descriptions-item>
          <el-descriptions-item label="价格">{{ fmtNumber(detail.price) }} ISK</el-descriptions-item>
          <el-descriptions-item label="报酬">{{ fmtNumber(detail.reward) }} ISK</el-descriptions-item>
          <el-descriptions-item label="押金">{{ fmtNumber(detail.collateral) }} ISK</el-descriptions-item>
          <el-descriptions-item label="发布 / 到期">{{ formatDate(detail.issuedAt) }} ~ {{ formatDate(detail.expiresAt) }}</el-descriptions-item>
          <el-descriptions-item label="接受 / 完成">{{ formatDate(detail.acceptedAt) }} ~ {{ formatDate(detail.completedAt) }}</el-descriptions-item>
        </el-descriptions>

        <h4 class="section-title">物品明细（{{ detail.items?.length || 0 }}）</h4>
        <el-table :data="detail.items || []" size="small" border style="width: 100%">
          <el-table-column label="记录" width="80">
            <template #default="{ row }">#{{ row.recordId }}</template>
          </el-table-column>
          <el-table-column label="物品" min-width="160">
            <template #default="{ row }">
              <span>{{ row.typeName || (row.typeId ? `#${row.typeId}` : '-') }}</span>
              <span v-if="row.typeName && row.typeId" class="muted"> #{{ row.typeId }}</span>
            </template>
          </el-table-column>
          <el-table-column label="物品实例 ID" width="130">
            <template #default="{ row }">{{ row.itemId || '-' }}</template>
          </el-table-column>
          <el-table-column label="数量" width="90" prop="quantity" />
          <el-table-column label="方向">
            <template #default="{ row }">
              <el-tag size="small" :type="row.isIncluded ? 'success' : 'warning'">
                {{ row.isIncluded ? '提供' : '索取' }}
              </el-tag>
            </template>
          </el-table-column>
        </el-table>
        <div v-if="!detail.items?.length" class="empty small">无物品</div>

        <h4 class="section-title">出价记录（{{ detail.bids?.length || 0 }}）</h4>
        <el-table :data="detail.bids || []" size="small" border style="width: 100%">
          <el-table-column label="出价 ID" width="110" prop="bidId" />
          <el-table-column label="出价者" min-width="130">
            <template #default="{ row }">{{ row.bidderName || (row.bidderId ? `#${row.bidderId}` : '-') }}</template>
          </el-table-column>
          <el-table-column label="价格" width="150" align="right">
            <template #default="{ row }">{{ fmtNumber(row.price) }}</template>
          </el-table-column>
          <el-table-column label="时间" width="170">
            <template #default="{ row }">{{ formatDate(row.date) }}</template>
          </el-table-column>
        </el-table>
        <div v-if="!detail.bids?.length" class="empty small">无出价</div>
      </template>
    </el-drawer>
  </div>
</template>

<script setup lang="ts">
import { onMounted, reactive, ref } from 'vue';
import { ElMessage } from 'element-plus';
import { authApi, contractsApi, orgApi } from '../api';
import { fmtNumber } from '../utils/format';

const loading = ref(false);
const syncing = ref(false);
const rows = ref<any[]>([]);
const total = ref(0);
const stats = ref<any>({});
const accounts = ref<any[]>([]);
const corps = ref<any[]>([]);
const syncAccountId = ref<number | undefined>(undefined);
const syncOrgId = ref<number | undefined>(undefined);
const dateRange = ref<string[]>([]);
const detailVisible = ref(false);
const detail = ref<any>(null);

const query = reactive<any>({
  keyword: '',
  status: undefined,
  type: undefined,
  ownerType: undefined,
  ownerId: undefined,
  minValue: undefined,
  maxValue: undefined,
  page: 1,
  pageSize: 50,
});

const statusOptions = [
  { label: '未开始', value: 'outstanding' },
  { label: '进行中', value: 'in_progress' },
  { label: '已完成', value: 'finished' },
  { label: '已接受', value: 'completed' },
  { label: '已取消', value: 'cancelled' },
  { label: '已过期', value: 'expired' },
  { label: '被拒绝', value: 'rejected' },
  { label: '失败', value: 'failed' },
];
const typeOptions = [
  { label: '物品交换', value: 'item_exchange' },
  { label: '公开合同', value: 'public' },
  { label: '拍卖', value: 'auction' },
  { label: '运输', value: 'courier' },
  { label: '借贷', value: 'loan' },
];

function statusLabel(v?: string) {
  return statusOptions.find((s) => s.value === v)?.label || v || '-';
}
function typeLabel(v?: string) {
  return typeOptions.find((t) => t.value === v)?.label || v || '-';
}
function ownerLabel(v?: string) {
  return v === 'character' ? '角色' : v === 'corporation' ? '军团' : v === 'alliance' ? '联盟' : v || '-';
}
function ownerDisplay(row: any) {
  return row?.ownerName || (row?.ownerId ? `#${row.ownerId}` : '-');
}
function statusTag(v?: string): 'success' | 'warning' | 'info' | 'danger' | undefined {
  if (v === 'finished' || v === 'completed') return 'success';
  if (v === 'outstanding' || v === 'in_progress') return 'warning';
  if (v === 'cancelled' || v === 'expired' || v === 'rejected' || v === 'failed') return 'danger';
  return 'info';
}
function formatDate(v?: string | Date) {
  if (!v) return '-';
  const d = new Date(v);
  return isNaN(d.getTime()) ? String(v) : d.toLocaleString('zh-CN', { hour12: false });
}

function buildParams() {
  const params: any = {
    status: query.status || undefined,
    type: query.type || undefined,
    ownerType: query.ownerType || undefined,
    ownerId: query.ownerId || undefined,
    keyword: query.keyword || undefined,
    minValue: query.minValue === undefined || query.minValue === '' ? undefined : query.minValue,
    maxValue: query.maxValue === undefined || query.maxValue === '' ? undefined : query.maxValue,
    dateFrom: dateRange.value?.[0] || undefined,
    dateTo: dateRange.value?.[1] || undefined,
    page: query.page,
    pageSize: query.pageSize,
  };
  Object.keys(params).forEach((k) => params[k] === undefined && delete params[k]);
  return params;
}

async function reload() {
  loading.value = true;
  try {
    const [list, s] = await Promise.all([
      contractsApi.list(buildParams()),
      contractsApi.stats(),
    ]) as any[];
    rows.value = list?.items || [];
    total.value = list?.total || 0;
    stats.value = s || {};
  } finally {
    loading.value = false;
  }
}

function reloadPage() {
  query.page = 1;
  reload();
}

function resetFilters() {
  query.keyword = '';
  query.status = undefined;
  query.type = undefined;
  query.ownerType = undefined;
  query.ownerId = undefined;
  query.minValue = undefined;
  query.maxValue = undefined;
  dateRange.value = [];
  reloadPage();
}

function onPage(p: number) {
  query.page = p;
  reload();
}

function onSize(size: number) {
  query.page = 1;
  query.pageSize = size;
  reload();
}

async function openDetail(row: any) {
  try {
    detail.value = await contractsApi.detail(row.id) as any;
    detailVisible.value = true;
  } catch {
    // 拦截器已提示错误
  }
}

async function syncCharacter() {
  if (!syncAccountId.value) return;
  syncing.value = true;
  try {
    const r = await contractsApi.syncCharacter(syncAccountId.value) as any;
    ElMessage.success(`角色合同同步完成：${r?.contracts || 0} 份合同 / ${r?.items || 0} 件物品`);
    await reload();
  } finally {
    syncing.value = false;
  }
}

async function syncCorporation() {
  if (!syncOrgId.value) return;
  syncing.value = true;
  try {
    const r = await contractsApi.syncCorporation(syncOrgId.value) as any;
    ElMessage.success(`军团合同同步完成：${r?.contracts || 0} 份合同 / ${r?.items || 0} 件物品`);
    await reload();
  } finally {
    syncing.value = false;
  }
}

onMounted(async () => {
  await reload();
  try {
    const [acc, orgs] = await Promise.all([
      authApi.accounts() as Promise<any>,
      orgApi.list({ managedOnly: true, type: 'corporation' }) as Promise<any>,
    ]);
    accounts.value = acc || [];
    corps.value = Array.isArray(orgs) ? orgs : (orgs?.items || []);
  } catch {
    // 下拉数据失败不影响列表
  }
});
</script>

<style scoped>
.stat-row {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 12px;
  margin-bottom: 12px;
}
.stat-card {
  background: #121a2b;
  border: 1px solid #24304a;
  border-radius: 6px;
  padding: 12px 16px;
}
.stat-label {
  color: #8a97b4;
  font-size: 12px;
}
.stat-value {
  color: #e6edff;
  font-size: 22px;
  font-weight: 600;
  margin-top: 4px;
}
.panel {
  background: #121a2b;
  border: 1px solid #24304a;
  border-radius: 6px;
  padding: 12px;
}
.filter-grid {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  margin-bottom: 12px;
}
.toolbar {
  display: flex;
  justify-content: space-between;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
  margin-bottom: 12px;
}
.toolbar-left {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}
.toolbar-right {
  display: flex;
  align-items: center;
  gap: 8px;
}
.hint,
.muted {
  color: #8a97b4;
  font-size: 12px;
}
.accent {
  color: #64d6a0;
}
.empty {
  text-align: center;
  color: #8a97b4;
  padding: 24px;
  font-size: 13px;
}
.empty.small {
  padding: 10px;
}
.pagination {
  display: flex;
  justify-content: flex-end;
  padding-top: 12px;
}
.section-title {
  color: #cbd6f0;
  font-size: 14px;
  margin: 20px 0 8px;
}
</style>
