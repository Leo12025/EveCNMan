<template>
  <div>
    <el-tabs v-model="activeTab" class="skills-tabs">
      <!-- 我的技能 -->
      <el-tab-pane label="我的技能" name="mine">
        <div class="toolbar">
          <div class="toolbar-left">
            <el-select v-model="mine.characterId" placeholder="全部角色" clearable filterable size="small" style="width: 180px" @change="loadMine">
              <el-option v-for="a in accounts" :key="a.id" :label="a.characterName" :value="a.characterId" />
            </el-select>
            <el-input v-model="mine.q" placeholder="搜索技能名" clearable size="small" style="width: 180px" @input="resetAndLoadMine" />
            <el-select v-model="mine.groupId" placeholder="全部分类" clearable filterable size="small" style="width: 180px" @change="resetAndLoadMine">
              <el-option v-for="g in skillGroups" :key="g.groupId" :label="g.name" :value="g.groupId" />
            </el-select>
            <el-select v-model="mine.level" placeholder="全部等级" clearable size="small" style="width: 120px" @change="resetAndLoadMine">
              <el-option v-for="n in 5" :key="n" :label="`Lv ${n}`" :value="n" />
            </el-select>
          </div>
          <div class="toolbar-right">
            <el-button size="small" type="primary" plain :loading="syncing" @click="syncSelected">同步角色</el-button>
          </div>
        </div>
        <div class="summary-grid">
          <div class="summary-card"><div class="label">技能数</div><div class="value">{{ fmtNumber(mineStats.skillCount) }}</div></div>
          <div class="summary-card"><div class="label">技能点</div><div class="value">{{ fmtNumber(mineStats.totalSp) }}</div></div>
          <div class="summary-card"><div class="label">平均等级</div><div class="value">{{ mineStats.avgLevel?.toFixed?.(2) ?? 0 }}</div></div>
        </div>
        <div v-if="mineStats.byGroup?.length" class="category-panel">
          <span class="category-title">分类分布</span>
          <el-tag v-for="g in mineStats.byGroup" :key="g.groupId" size="small" class="category-tag" effect="plain">
            {{ g.name }} · {{ g.count }}
          </el-tag>
        </div>
        <div class="panel">
          <el-table :data="mineItems" class="dark-table" v-loading="mineLoading" style="width: 100%">
            <el-table-column prop="name" label="技能" min-width="220" />
            <el-table-column prop="groupName" label="分类" min-width="160" />
            <el-table-column prop="categoryName" label="类别" width="100" />
            <el-table-column label="等级" width="90" align="center">
              <template #default="{ row }"><el-tag size="small" effect="dark">{{ row.trainedLevel }}</el-tag></template>
            </el-table-column>
            <el-table-column label="技能点" width="120" align="right">
              <template #default="{ row }">{{ fmtNumber(row.skillpoints) }}</template>
            </el-table-column>
            <el-table-column label="角色" width="160">
              <template #default="{ row }">{{ accountName(row.characterId) }}</template>
            </el-table-column>
          </el-table>
          <div class="pager">
            <el-pagination v-model:current-page="mine.page" :page-size="mine.pageSize" :total="mineTotal" layout="prev, pager, next, jumper" background small @current-change="loadMine" />
          </div>
        </div>
      </el-tab-pane>

      <!-- 技能队列 -->
      <el-tab-pane label="技能队列" name="queue">
        <div class="toolbar">
          <div class="toolbar-left">
            <el-select v-model="queue.characterId" placeholder="全部角色" clearable filterable size="small" style="width: 200px" @change="loadQueue">
              <el-option v-for="a in accounts" :key="a.id" :label="a.characterName" :value="a.characterId" />
            </el-select>
            <el-button size="small" @click="loadQueue">刷新</el-button>
          </div>
        </div>
        <div class="panel">
          <el-table :data="queueItems" class="dark-table" v-loading="queueLoading" style="width: 100%">
            <el-table-column label="角色" width="180"><template #default="{ row }">{{ accountName(row.characterId) }}</template></el-table-column>
            <el-table-column prop="queuePosition" label="队列位置" width="100" align="center" />
            <el-table-column prop="name" label="技能" min-width="220" />
            <el-table-column label="等级" width="110" align="center">
              <template #default="{ row }">{{ row.levelStart }} → {{ row.levelEnd }}</template>
            </el-table-column>
            <el-table-column label="预计完成" width="180">
              <template #default="{ row }">{{ row.finishDate ? fmtDate(row.finishDate) : '—' }}</template>
            </el-table-column>
            <el-table-column label="操作" width="100" align="right">
              <template #default="{ row }">
                <el-button v-if="isOwned(row.characterId)" link type="danger" size="small" @click="removeQueue(row)">移除</el-button>
              </template>
            </el-table-column>
          </el-table>
        </div>
      </el-tab-pane>

      <!-- 组织技能矩阵 -->
      <el-tab-pane label="组织技能矩阵" name="matrix">
        <div class="toolbar">
          <div class="toolbar-left">
            <el-select v-model="matrix.orgId" placeholder="全部组织" clearable size="small" style="width: 180px" @change="resetAndLoadMatrix">
              <el-option v-for="o in orgs" :key="o.id" :label="o.name" :value="o.id" />
            </el-select>
            <el-input v-model="matrix.skillIdsText" placeholder="技能 ID（逗号分隔）" clearable size="small" style="width: 200px" @keyup.enter="resetAndLoadMatrix" />
            <el-input v-model="matrix.q" placeholder="搜索角色" clearable size="small" style="width: 160px" @input="resetAndLoadMatrix" />
            <el-button size="small" type="primary" @click="resetAndLoadMatrix">查询</el-button>
          </div>
        </div>
        <div class="panel">
          <el-table :data="matrixItems" class="dark-table" v-loading="matrixLoading" style="width: 100%">
            <el-table-column prop="characterName" label="角色" min-width="180" />
            <el-table-column prop="corporationName" label="军团" width="160" />
            <el-table-column label="总 SP" width="130" align="right"><template #default="{ row }">{{ fmtNumber(row.totalSp) }}</template></el-table-column>
            <el-table-column label="技能数" width="100" align="right"><template #default="{ row }">{{ fmtNumber(row.skillCount) }}</template></el-table-column>
            <el-table-column v-for="sid in matrixSkillIds" :key="sid" :label="`技能 #${sid}`" width="110" align="center">
              <template #default="{ row }">{{ row.levels?.[sid] || 0 }}</template>
            </el-table-column>
          </el-table>
          <div class="pager">
            <el-pagination v-model:current-page="matrix.page" :page-size="matrix.pageSize" :total="matrixTotal" layout="prev, pager, next" background small @current-change="loadMatrix" />
          </div>
        </div>
      </el-tab-pane>

      <!-- 技能目录 -->
      <el-tab-pane label="技能目录" name="catalog">
        <div class="toolbar">
          <div class="toolbar-left">
            <el-input v-model="catalog.q" placeholder="搜索技能名" clearable size="small" style="width: 200px" @input="resetAndLoadCatalog" />
            <el-select v-model="catalog.groupId" placeholder="全部分类" clearable filterable size="small" style="width: 180px" @change="resetAndLoadCatalog">
              <el-option v-for="g in skillGroups" :key="g.groupId" :label="g.name" :value="g.groupId" />
            </el-select>
          </div>
        </div>
        <div class="panel">
          <el-table :data="catalogItems" class="dark-table" v-loading="catalogLoading" style="width: 100%">
            <el-table-column prop="typeId" label="Type ID" width="110" />
            <el-table-column prop="name" label="技能名称" min-width="240" />
            <el-table-column prop="groupName" label="分组" width="200" />
            <el-table-column label="状态" width="100" align="center">
              <template #default="{ row }"><el-tag size="small" :type="row.published ? 'success' : 'info'" effect="dark">{{ row.published ? '已发布' : '未发布' }}</el-tag></template>
            </el-table-column>
          </el-table>
          <div class="pager">
            <el-pagination v-model:current-page="catalog.page" :page-size="catalog.pageSize" :total="catalogTotal" layout="prev, pager, next, jumper" background small @current-change="loadCatalog" />
          </div>
        </div>
      </el-tab-pane>
    </el-tabs>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue';
import { ElMessage, ElMessageBox } from 'element-plus';
import { skillApi, authApi, orgApi, esiApi, esiWriteApi } from '../api';
import { fmtNumber } from '../utils/format';
import { useUserStore } from '../stores/user';

const store = useUserStore();
const activeTab = ref('mine');
const accounts = ref<any[]>([]);
const skillGroups = ref<any[]>([]);
const orgs = ref<any[]>([]);
const syncing = ref(false);

const mine = reactive({ characterId: undefined as number | undefined, q: '', groupId: undefined as number | undefined, categoryId: 16 as number | undefined, level: undefined as number | undefined, page: 1, pageSize: 50 });
const mineItems = ref<any[]>([]);
const mineTotal = ref(0);
const mineLoading = ref(false);
const mineStats = ref<any>({ skillCount: 0, totalSp: 0, avgLevel: 0, byGroup: [], byCategory: [] });

const queue = reactive({ characterId: undefined as number | undefined });
const queueItems = ref<any[]>([]);
const queueLoading = ref(false);

const matrix = reactive({ orgId: undefined as number | undefined, skillIdsText: '', q: '', page: 1, pageSize: 50 });
const matrixItems = ref<any[]>([]);
const matrixTotal = ref(0);
const matrixLoading = ref(false);
const matrixSkillIds = computed(() =>
  matrix.skillIdsText.split(/[,\s]+/).map(Number).filter((n) => Number.isFinite(n) && n > 0).slice(0, 12),
);

const catalog = reactive({ q: '', groupId: undefined as number | undefined, page: 1, pageSize: 50 });
const catalogItems = ref<any[]>([]);
const catalogTotal = ref(0);
const catalogLoading = ref(false);

onMounted(async () => {
  const [accs, skillGrps, orgList] = await Promise.all([
    authApi.accounts().catch(() => []),
    skillApi.groups().catch(() => []),
    orgApi.list({ managedOnly: true }).catch(() => []),
  ]);
  accounts.value = accs;
  skillGroups.value = skillGrps;
  orgs.value = orgList;
  loadMine();
});

function accountName(characterId: number) {
  return accounts.value.find((a) => a.characterId === characterId)?.characterName || `#${characterId}`;
}

function isOwned(characterId: number) {
  return accounts.value.some((a) => a.characterId === characterId);
}

async function loadMine() {
  mineLoading.value = true;
  try {
    const res = await skillApi.my({
      characterId: mine.characterId,
      q: mine.q || undefined,
      groupId: mine.groupId,
      categoryId: mine.categoryId,
      level: mine.level,
      page: mine.page,
      pageSize: mine.pageSize,
    });
    mineItems.value = res.items;
    mineTotal.value = res.total;
    mineStats.value = res.stats;
  } finally {
    mineLoading.value = false;
  }
}

function resetAndLoadMine() {
  mine.page = 1;
  loadMine();
}

async function loadQueue() {
  queueLoading.value = true;
  try {
    queueItems.value = await skillApi.queue({ characterId: queue.characterId });
  } finally {
    queueLoading.value = false;
  }
}

async function resetAndLoadMatrix() {
  matrix.page = 1;
  await loadMatrix();
}

async function loadMatrix() {
  matrixLoading.value = true;
  try {
    const res = await skillApi.matrix({
      orgId: matrix.orgId,
      skillIds: matrixSkillIds.value,
      q: matrix.q || undefined,
      page: matrix.page,
      pageSize: matrix.pageSize,
    });
    matrixItems.value = res.items;
    matrixTotal.value = res.total;
  } finally {
    matrixLoading.value = false;
  }
}

async function resetAndLoadCatalog() {
  catalog.page = 1;
  await loadCatalog();
}

async function loadCatalog() {
  catalogLoading.value = true;
  try {
    const res = await skillApi.catalog({ q: catalog.q || undefined, groupId: catalog.groupId, page: catalog.page, pageSize: catalog.pageSize });
    catalogItems.value = res.items;
    catalogTotal.value = res.total;
  } finally {
    catalogLoading.value = false;
  }
}

async function syncSelected() {
  const acc = accounts.value.find((a) => a.characterId === mine.characterId);
  if (!acc) {
    ElMessage.warning('请选择角色');
    return;
  }
  syncing.value = true;
  try {
    const res: any = await esiApi.syncCharacter(acc.id);
    ElMessage.success(res?.message || `同步完成，技能 ${res?.counts?.skills ?? 0} 条`);
    await loadMine();
    await loadQueue();
  } finally {
    syncing.value = false;
  }
}

async function removeQueue(row: any) {
  const acc = accounts.value.find((a) => a.characterId === row.characterId);
  if (!acc) return;
  await ElMessageBox.confirm(`移除 ${row.name} 的队列项？`, '确认', { type: 'warning' });
  await esiWriteApi.skills(acc.id, { action: 'remove', queuePosition: row.queuePosition });
  ElMessage.success('已移除');
  await loadQueue();
}

function fmtDate(value: string) {
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? value : d.toLocaleString();
}
</script>

<style scoped>
.skills-tabs :deep(.el-tabs__item) { color: #c6cfe8; }
.skills-tabs :deep(.el-tabs__item.is-active) { color: #409eff; }
.toolbar {
  display: flex; justify-content: space-between; align-items: center;
  margin: 12px 0 16px; gap: 12px; flex-wrap: wrap;
}
.toolbar-left { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
.summary-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(180px, 1fr)); gap: 16px; margin-bottom: 16px; }
.summary-card { padding: 16px; background: #111834; border: 1px solid #1e2942; border-radius: 12px; }
.summary-card .label { font-size: 12px; color: #7d89a8; }
.summary-card .value { font-size: 18px; font-weight: 700; color: #eef2ff; margin-top: 6px; }
.category-panel {
  display: flex; align-items: center; flex-wrap: wrap; gap: 8px;
  padding: 12px 16px; margin-bottom: 16px;
  background: #111834; border: 1px solid #1e2942; border-radius: 12px;
}
.category-title { font-size: 12px; color: #7d89a8; margin-right: 4px; }
.category-tag {
  --el-tag-bg-color: #1b2545; --el-tag-border-color: #2a3860; --el-tag-text-color: #c6cfe8;
}
.panel { background: #111834; border: 1px solid #1e2942; border-radius: 12px; padding: 16px; }
.pager { display: flex; justify-content: flex-end; margin-top: 12px; }
.dark-table {
  --el-table-bg-color: transparent; --el-table-tr-bg-color: transparent;
  --el-table-header-bg-color: #151d3a; --el-table-border-color: #1e2942;
  --el-table-text-color: #c6cfe8; --el-table-header-text-color: #7d89a8;
  --el-table-row-hover-bg-color: #16203c;
}
</style>
