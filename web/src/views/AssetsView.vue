<template>
  <div>
    <div class="toolbar">
      <div class="toolbar-left">
        <el-select v-model="view" size="small" style="width: 118px" @change="onViewChange">
          <el-option label="军团资产" value="org" />
          <el-option label="个人资产" value="personal" />
        </el-select>
        <el-select v-if="view === 'org'" v-model="query.orgId" placeholder="全部军团" clearable size="small" style="width: 180px" @change="load">
          <el-option v-for="o in orgOptions" :key="o.id" :label="o.name" :value="o.id" />
        </el-select>
        <el-select v-else v-model="query.characterId" placeholder="全部角色" clearable size="small" style="width: 180px" @change="load">
          <el-option v-for="a in accounts" :key="a.id" :label="a.characterName" :value="a.characterId" />
        </el-select>
        <el-autocomplete
          v-model="searchText"
          :fetch-suggestions="fetchSuggest"
          placeholder="搜索物品名（支持联想）"
          clearable
          size="small"
          style="width: 220px"
          @select="onSelect"
          @keyup.enter="applySearch"
        >
          <template #default="{ item }">
            <div class="suggest-item">
              <span>{{ item.value }}</span>
              <span class="suggest-id">#{{ item.typeId }}</span>
            </div>
          </template>
        </el-autocomplete>
        <el-tag v-if="typeFilter" size="small" closable @close="clearTypeFilter">物品类型 #{{ typeFilter }}</el-tag>
        <el-button size="small" type="primary" @click="applySearch">搜索</el-button>
      </div>
      <div class="toolbar-right">
        <el-button v-if="store.isAdmin || view === 'personal'" size="small" type="primary" plain :loading="syncing" @click="syncAssets">
          {{ view === 'org' ? '同步资产' : '同步角色' }}
        </el-button>
      </div>
    </div>

    <div class="summary-grid">
      <div class="summary-card">
        <div class="label">资产总价值</div>
        <div class="value">{{ fmtIsk(summary.totalValue) }}</div>
      </div>
      <div class="summary-card">
        <div class="label">资产条目</div>
        <div class="value">{{ fmtNumber(summary.count) }}</div>
      </div>
      <div class="summary-card">
        <div class="label">物品种类</div>
        <div class="value">{{ fmtNumber(summary.typeCount) }}</div>
      </div>
    </div>

    <el-row :gutter="16">
      <el-col :span="12">
        <div class="panel">
          <div class="panel-title">位置分布</div>
          <el-table :data="summary.byLocation" size="small" style="width: 100%" class="dark-table">
            <el-table-column prop="location" label="位置" />
            <el-table-column prop="count" label="条目" width="80" align="right" />
            <el-table-column label="价值" width="120" align="right">
              <template #default="{ row }">{{ fmtNumber(row.value) }}</template>
            </el-table-column>
          </el-table>
        </div>
      </el-col>
      <el-col :span="12">
        <div class="panel">
          <div class="panel-title">物品 Top</div>
          <el-table :data="summary.byType" size="small" style="width: 100%" class="dark-table">
            <el-table-column prop="type" label="物品" />
            <el-table-column prop="quantity" label="数量" width="90" align="right" />
            <el-table-column label="价值" width="120" align="right">
              <template #default="{ row }">{{ fmtNumber(row.value) }}</template>
            </el-table-column>
          </el-table>
        </div>
      </el-col>
    </el-row>

    <div class="panel" style="margin-top: 16px">
      <div class="panel-title">资产明细</div>
      <el-table :data="items" style="width: 100%" class="dark-table" v-loading="loading">
        <el-table-column label="物品" min-width="200">
          <template #default="{ row }">
            <el-button link type="primary" size="small" @click="goItem(row.typeId)">{{ row.typeName }}</el-button>
          </template>
        </el-table-column>
        <el-table-column v-if="view === 'personal'" label="所属角色" width="140">
          <template #default="{ row }">{{ accountName(row.ownerId) }}</template>
        </el-table-column>
        <el-table-column prop="locationName" label="位置" min-width="180" />
        <el-table-column prop="quantity" label="数量" width="100" align="right" />
        <el-table-column label="蓝图" width="80" align="center">
          <template #default="{ row }">
            <el-tag v-if="row.isBlueprint" size="small" type="warning" effect="dark">BP</el-tag>
          </template>
        </el-table-column>
        <el-table-column label="估算价值" width="130" align="right">
          <template #default="{ row }">{{ fmtNumber(row.estimatedValue) }}</template>
        </el-table-column>
      </el-table>
      <div class="pager">
        <el-pagination
          v-model:current-page="query.page"
          :page-size="query.pageSize"
          :total="total"
          layout="prev, pager, next"
          background
          small
          @current-change="load"
        />
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { onMounted, reactive, ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { ElMessage } from 'element-plus';
import { assetApi, orgApi, esiApi, authApi, universeApi } from '../api';
import { fmtNumber, fmtIsk } from '../utils/format';
import { useUserStore } from '../stores/user';

const store = useUserStore();
const route = useRoute();
const router = useRouter();

const view = ref<'org' | 'personal'>('org');
const items = ref<any[]>([]);
const total = ref(0);
const loading = ref(false);
const syncing = ref(false);
const orgOptions = ref<any[]>([]);
const accounts = ref<any[]>([]);
const searchText = ref('');
const selectedByName = ref('');
const typeFilter = ref<number | undefined>(undefined);
const summary = ref<any>({ totalValue: 0, count: 0, typeCount: 0, byLocation: [], byType: [] });
const query = reactive({
  orgId: undefined as number | undefined,
  characterId: undefined as number | undefined,
  page: 1,
  pageSize: 20,
});

onMounted(async () => {
  const qv = route.query.view as string | undefined;
  if (qv === 'personal' || qv === 'org') view.value = qv;
  if (route.query.characterId) query.characterId = Number(route.query.characterId);
  if (route.query.orgId) query.orgId = Number(route.query.orgId);
  if (route.query.typeId) typeFilter.value = Number(route.query.typeId);

  const [orgs, accs] = await Promise.all([
    orgApi.list({ managedOnly: true, type: 'corporation' }),
    authApi.accounts().catch(() => []),
  ]);
  orgOptions.value = orgs.filter((o: any) => o.type === 'corporation');
  accounts.value = accs;
  load();
});

async function load() {
  loading.value = true;
  try {
    const search = typeFilter.value ? undefined : searchText.value || undefined;
    if (view.value === 'personal') {
      const res = await assetApi.my({
        characterId: query.characterId,
        typeId: typeFilter.value,
        search,
        page: query.page,
        pageSize: query.pageSize,
      });
      items.value = res.items;
      total.value = res.total;
      summary.value = res.summary;
    } else {
      const [listRes, sumRes] = await Promise.all([
        assetApi.list({
          ownerType: 'corporation',
          ownerId: query.orgId,
          typeId: typeFilter.value,
          search,
          page: query.page,
          pageSize: query.pageSize,
        }),
        assetApi.summary({ ownerType: 'corporation', ownerId: query.orgId }),
      ]);
      items.value = listRes.items;
      total.value = listRes.total;
      summary.value = sumRes;
    }
  } finally {
    loading.value = false;
  }
}

async function fetchSuggest(q: string, cb: (items: any[]) => void) {
  if (!q) {
    cb([]);
    return;
  }
  try {
    const res = await universeApi.suggest(q, 10);
    cb(res.map((r: any) => ({ value: r.name, typeId: r.typeId, groupId: r.groupId })));
  } catch {
    cb([]);
  }
}

function onSelect(item: any) {
  searchText.value = item.value;
  selectedByName.value = item.value;
  typeFilter.value = item.typeId;
  query.page = 1;
  load();
}

function applySearch() {
  if (searchText.value !== selectedByName.value) typeFilter.value = undefined;
  query.page = 1;
  load();
}

function clearTypeFilter() {
  typeFilter.value = undefined;
  selectedByName.value = '';
  searchText.value = '';
  query.page = 1;
  load();
}

function onViewChange() {
  query.orgId = undefined;
  query.characterId = undefined;
  searchText.value = '';
  selectedByName.value = '';
  typeFilter.value = undefined;
  query.page = 1;
  load();
}

function accountName(characterId: number) {
  return accounts.value.find((a) => a.characterId === characterId)?.characterName || `#${characterId}`;
}

function goItem(typeId: number) {
  router.push({ path: '/items', query: { typeId: String(typeId) } });
}

async function syncAssets() {
  syncing.value = true;
  try {
    if (view.value === 'org') {
      if (!query.orgId) {
        ElMessage.warning('请先选择军团');
        return;
      }
      const res = await esiApi.syncOrg(query.orgId);
      ElMessage.success(`同步完成，资产 ${res.counts?.assets ?? 0} 条`);
    } else {
      const account = accounts.value.find((a) => a.characterId === query.characterId);
      if (!account) {
        ElMessage.warning('请选择要同步的角色');
        return;
      }
      const res = await esiApi.syncCharacter(account.id);
      ElMessage.success(`同步完成，资产 ${res.counts?.assets ?? 0} 条`);
    }
    load();
  } finally {
    syncing.value = false;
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
.summary-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(180px, 1fr));
  gap: 16px;
  margin-bottom: 16px;
}
.summary-card {
  padding: 16px;
  background: #111834;
  border: 1px solid #1e2942;
  border-radius: 12px;
}
.summary-card .label {
  font-size: 12px;
  color: #7d89a8;
}
.summary-card .value {
  font-size: 18px;
  font-weight: 700;
  color: #eef2ff;
  margin-top: 6px;
}
.panel {
  background: #111834;
  border: 1px solid #1e2942;
  border-radius: 12px;
  padding: 16px;
}
.panel-title {
  font-size: 14px;
  font-weight: 600;
  color: #c6cfe8;
  margin-bottom: 12px;
}
.pager {
  display: flex;
  justify-content: flex-end;
  margin-top: 12px;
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
.suggest-item {
  display: flex;
  justify-content: space-between;
  gap: 12px;
}
.suggest-id {
  color: #7d89a8;
  font-size: 12px;
}
</style>
