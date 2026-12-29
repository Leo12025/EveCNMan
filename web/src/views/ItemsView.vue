<template>
  <div>
    <div class="toolbar">
      <div class="toolbar-left">
        <el-autocomplete
          v-model="keyword"
          :fetch-suggestions="fetchSuggest"
          placeholder="输入物品名搜索（支持联想）"
          clearable
          size="small"
          style="width: 260px"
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
        <el-select v-model="query.categoryId" placeholder="全部类别" clearable size="small" style="width: 150px" @change="resetAndLoad">
          <el-option v-for="c in categories" :key="c.categoryId" :label="c.name" :value="c.categoryId" />
        </el-select>
        <el-select v-model="query.groupId" placeholder="全部分组" clearable filterable size="small" style="width: 170px" @change="resetAndLoad">
          <el-option v-for="g in filteredGroups" :key="g.groupId" :label="g.name" :value="g.groupId" />
        </el-select>
        <el-select v-model="published" placeholder="全部状态" clearable size="small" style="width: 120px" @change="resetAndLoad">
          <el-option label="已发布" value="true" />
          <el-option label="未发布" value="false" />
        </el-select>
        <el-button size="small" type="primary" @click="applySearch">搜索</el-button>
        <el-button size="small" @click="resetFilters">重置</el-button>
      </div>
      <div class="toolbar-right">
        <span class="dict-count">字典共 {{ fmtNumber(stats.types || 0) }} 项</span>
        <el-button v-if="store.isAdmin" size="small" type="primary" plain :loading="syncing" @click="syncDict">同步字典</el-button>
      </div>
    </div>

    <div class="panel">
      <div class="panel-title">物品类型</div>
      <el-table :data="items" style="width: 100%" class="dark-table" v-loading="loading">
        <el-table-column prop="typeId" label="Type ID" width="100" />
        <el-table-column prop="name" label="物品名称" min-width="220" />
        <el-table-column prop="groupName" label="分组" width="160" />
        <el-table-column prop="categoryName" label="类别" width="130" />
        <el-table-column label="体积" width="110" align="right">
          <template #default="{ row }">{{ row.volume == null ? '—' : fmtNumber(row.volume) }}</template>
        </el-table-column>
        <el-table-column label="状态" width="90" align="center">
          <template #default="{ row }">
            <el-tag size="small" :type="row.published ? 'success' : 'info'" effect="dark">{{ row.published ? '已发布' : '未发布' }}</el-tag>
          </template>
        </el-table-column>
        <el-table-column label="操作" width="160" fixed="right">
          <template #default="{ row }">
            <el-button link type="primary" size="small" @click="openType(row)">详情/持有者</el-button>
          </template>
        </el-table-column>
      </el-table>
      <div class="pager">
        <el-pagination
          v-model:current-page="query.page"
          :page-size="query.pageSize"
          :total="total"
          layout="prev, pager, next, jumper"
          background
          small
          @current-change="load"
        />
      </div>
    </div>

    <el-drawer v-model="detailVisible" :title="drawerTitle" size="560px">
      <div v-if="detail" class="detail-hero">
        <EveImage category="types" :id="detail.typeId" variation="icon" :size="64" :alt="detail.name" round />
        <div class="hero-render">
          <EveImage category="types" :id="detail.typeId" variation="render" :size="256" :alt="detail.name" />
        </div>
      </div>
      <div v-if="detail" class="detail-grid">
        <div class="detail-row"><span class="k">Type ID</span><span class="v">{{ detail.typeId }}</span></div>
        <div class="detail-row"><span class="k">物品名称</span><span class="v">{{ detail.name }}</span></div>
        <div class="detail-row"><span class="k">分组</span><span class="v">{{ detail.groupName || '—' }}</span></div>
        <div class="detail-row"><span class="k">类别</span><span class="v">{{ detail.categoryName || '—' }}</span></div>
        <div class="detail-row"><span class="k">体积 / 质量</span><span class="v">{{ detail.volume ?? '—' }} / {{ detail.mass ?? '—' }}</span></div>
        <div class="detail-row"><span class="k">半径</span><span class="v">{{ detail.radius ?? '—' }}</span></div>
        <div class="detail-row"><span class="k">市场组 ID</span><span class="v">{{ detail.marketGroupId ?? '—' }}</span></div>
        <div class="detail-row desc"><span class="k">描述</span><span class="v">{{ cleanDescription(detail.description) }}</span></div>
      </div>

      <div class="drawer-section">
        <div class="panel-title">持有者明细</div>
        <el-table :data="holders" size="small" class="dark-table" v-loading="holderLoading">
          <el-table-column label="持有者" min-width="160">
            <template #default="{ row }">
              <el-tag size="small" :type="row.ownerType === 'character' ? 'primary' : 'warning'" effect="dark">{{ row.ownerType === 'character' ? '角色' : '军团' }}</el-tag>
              <span class="holder-name">{{ row.ownerName }}</span>
            </template>
          </el-table-column>
          <el-table-column label="数量" width="100" align="right">
            <template #default="{ row }">{{ fmtNumber(row.quantity) }}</template>
          </el-table-column>
          <el-table-column label="价值" width="120" align="right">
            <template #default="{ row }">{{ fmtNumber(row.value) }}</template>
          </el-table-column>
          <el-table-column label="操作" width="90" align="right">
            <template #default="{ row }">
              <el-button link type="primary" size="small" @click="goAssets(row)">查看资产</el-button>
            </template>
          </el-table-column>
        </el-table>
        <div class="pager">
          <el-pagination
            v-model:current-page="holderQuery.page"
            :page-size="holderQuery.pageSize"
            :total="holderTotal"
            layout="prev, pager, next"
            background
            small
            @current-change="loadHolders(currentType?.typeId)"
          />
        </div>
      </div>
    </el-drawer>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { ElMessage } from 'element-plus';
import { universeApi, assetApi } from '../api';
import { fmtNumber } from '../utils/format';
import { useUserStore } from '../stores/user';
import EveImage from '../components/EveImage.vue';

const store = useUserStore();
const route = useRoute();
const router = useRouter();

const keyword = ref('');
const published = ref('');
const items = ref<any[]>([]);
const total = ref(0);
const loading = ref(false);
const groups = ref<any[]>([]);
const categories = ref<any[]>([]);
const stats = ref<any>({});
const syncing = ref(false);
const query = reactive({ q: '', groupId: undefined as number | undefined, categoryId: undefined as number | undefined, page: 1, pageSize: 20 });

const detailVisible = ref(false);
const currentType = ref<any>(null);
const detail = ref<any>(null);
const holders = ref<any[]>([]);
const holderTotal = ref(0);
const holderLoading = ref(false);
const holderQuery = reactive({ page: 1, pageSize: 10 });

const filteredGroups = computed(() =>
  query.categoryId ? groups.value.filter((g) => g.categoryId === query.categoryId) : groups.value,
);
const drawerTitle = computed(() => (currentType.value ? `${currentType.value.name} (#${currentType.value.typeId})` : '物品详情'));

onMounted(async () => {
  const [g, c, s] = await Promise.all([universeApi.groups(), universeApi.categories(), universeApi.stats()]);
  groups.value = g;
  categories.value = c;
  stats.value = s;
  const typeId = Number(route.query.typeId);
  if (typeId) {
    const t = await universeApi.typeDetail(typeId).catch(() => null);
    if (t) await openType({ typeId: t.typeId, name: t.name });
    else load();
  } else {
    load();
  }
});

async function load() {
  loading.value = true;
  try {
    const res = await universeApi.types({
      q: query.q || undefined,
      groupId: query.groupId,
      categoryId: query.categoryId,
      published: published.value ? published.value === 'true' : undefined,
      page: query.page,
      pageSize: query.pageSize,
    });
    items.value = res.items;
    total.value = res.total;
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
  keyword.value = item.value;
  applySearch();
}

function applySearch() {
  query.q = keyword.value || '';
  query.page = 1;
  load();
}

function resetAndLoad() {
  query.page = 1;
  load();
}

function resetFilters() {
  keyword.value = '';
  published.value = '';
  query.q = '';
  query.groupId = undefined;
  query.categoryId = undefined;
  query.page = 1;
  load();
}

async function syncDict() {
  syncing.value = true;
  try {
    const res = await universeApi.syncTypes(false);
    ElMessage.success(`同步完成：物品 ${res.types ?? 0} / 分组 ${res.groups ?? 0} / 类别 ${res.categories ?? 0}`);
    stats.value = await universeApi.stats();
    const [g, c] = await Promise.all([universeApi.groups(), universeApi.categories()]);
    groups.value = g;
    categories.value = c;
    load();
  } finally {
    syncing.value = false;
  }
}

async function openType(row: any) {
  currentType.value = row;
  detail.value = null;
  holders.value = [];
  holderTotal.value = 0;
  holderQuery.page = 1;
  detailVisible.value = true;
  await Promise.all([loadDetail(row.typeId), loadHolders(row.typeId)]);
}

async function loadDetail(typeId: number) {
  detail.value = await universeApi.typeDetail(typeId);
}

async function loadHolders(typeId?: number) {
  if (!typeId) return;
  holderLoading.value = true;
  try {
    const res = await assetApi.holders({ typeId, page: holderQuery.page, pageSize: holderQuery.pageSize });
    holders.value = res.items;
    holderTotal.value = res.total;
  } finally {
    holderLoading.value = false;
  }
}

function cleanDescription(text?: string | null) {
  if (!text) return '暂无描述';
  return text
    .replace(/<a\s+[^>]*>([\s\S]*?)<\/a>/gi, '$1')
    .replace(/<br\s*\/?\s*>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function goAssets(holder: any) {
  const typeId = String(currentType.value?.typeId || '');
  router.push({
    path: '/assets',
    query: holder.ownerType === 'character'
      ? { view: 'personal', characterId: String(holder.ownerId), typeId }
      : { view: 'org', orgId: String(holder.ownerId), typeId },
  });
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
.toolbar-right {
  display: flex;
  align-items: center;
  gap: 12px;
}
.dict-count {
  font-size: 12px;
  color: #7d89a8;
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
.detail-grid {
  display: grid;
  gap: 10px;
}
.detail-hero {
  display: flex;
  gap: 16px;
  align-items: center;
  background: linear-gradient(135deg, #131c38, #0c1428);
  border: 1px solid #1e2942;
  border-radius: 12px;
  padding: 16px;
  margin-bottom: 16px;
}
.hero-render {
  flex: 1;
  display: flex;
  align-items: center;
  justify-content: center;
  min-height: 180px;
}
.detail-row {
  display: flex;
  gap: 12px;
  font-size: 13px;
}
.detail-row .k {
  color: #7d89a8;
  min-width: 96px;
}
.detail-row .v {
  color: #eef2ff;
  flex: 1;
}
.detail-row.desc {
  align-items: flex-start;
}
.detail-row.desc .v {
  white-space: pre-wrap;
  line-height: 1.6;
  max-height: 180px;
  overflow-y: auto;
}
.drawer-section {
  margin-top: 24px;
  padding-top: 16px;
  border-top: 1px solid #1e2942;
}
.holder-name {
  margin-left: 8px;
}
</style>
