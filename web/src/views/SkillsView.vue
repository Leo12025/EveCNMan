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
          <div class="toolbar-right">
            <el-button v-if="queueAccount" size="small" type="primary" @click="openAddQueue">加入训练队列</el-button>
            <el-button v-else size="small" disabled title="请先选择自己的角色">加入训练队列</el-button>
          </div>
        </div>
        <div class="summary-grid">
          <div class="summary-card"><div class="label">队列项数</div><div class="value">{{ fmtNumber(queueItems.length) }}</div></div>
          <div class="summary-card">
            <div class="label">当前训练</div>
            <div class="value value-text">{{ currentTraining?.name || '—' }}</div>
          </div>
          <div class="summary-card">
            <div class="label">预计完成</div>
            <div class="value value-text">{{ queueFinish ? fmtDate(queueFinish) : '—' }}</div>
          </div>
        </div>
        <div class="panel">
          <el-table :data="queueItems" class="dark-table" v-loading="queueLoading" style="width: 100%" :row-class-name="queueRowClass">
            <el-table-column label="角色" width="180"><template #default="{ row }">{{ accountName(row.characterId) }}</template></el-table-column>
            <el-table-column prop="queuePosition" label="队列位置" width="100" align="center" />
            <el-table-column prop="name" label="技能" min-width="200" />
            <el-table-column prop="groupName" label="分类" min-width="140" />
            <el-table-column label="等级" width="110" align="center">
              <template #default="{ row }">{{ row.levelStart }} → {{ row.levelEnd }}</template>
            </el-table-column>
            <el-table-column label="预计完成" width="180">
              <template #default="{ row }">{{ row.finishDate ? fmtDate(row.finishDate) : '—' }}</template>
            </el-table-column>
            <el-table-column label="状态" width="90" align="center">
              <template #default="{ row }">
                <el-tag v-if="row.queuePosition === 0" size="small" type="success" effect="dark">训练中</el-tag>
                <el-tag v-else size="small" effect="plain">排队中</el-tag>
              </template>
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
            <el-select
              v-model="matrix.skillIds" multiple filterable remote reserve-keyword collapse-tags collapse-tags-tooltip
              :remote-method="remoteSkillSearch" :loading="skillSearchLoading"
              placeholder="选择技能（可多选）" size="small" style="width: 300px" @change="resetAndLoadMatrix"
            >
              <el-option v-for="s in skillOptions" :key="s.typeId" :label="s.name" :value="s.typeId">
                <span>{{ s.name }}</span><span class="option-id">#{{ s.typeId }}</span>
              </el-option>
            </el-select>
            <el-input v-model="matrix.q" placeholder="搜索角色" clearable size="small" style="width: 160px" @input="resetAndLoadMatrix" />
            <el-button size="small" type="primary" @click="resetAndLoadMatrix">查询</el-button>
          </div>
          <div class="toolbar-right">
            <span class="hint-text">按可见角色及军团授权统计</span>
          </div>
        </div>
        <div v-if="matrixSkillIds.length" class="coverage-panel">
          <span class="category-title">技能覆盖</span>
          <div v-for="sid in matrixSkillIds" :key="sid" class="coverage-item">
            <span class="coverage-name">{{ matrixSkillNames[sid] || `技能 #${sid}` }}</span>
            <el-progress :percentage="coveragePercent(sid)" :stroke-width="8" style="width: 120px" />
            <span class="coverage-meta">{{ matrixCoverage[sid]?.trained || 0 }}/{{ matrixTotal }} · 均 Lv{{ (matrixCoverage[sid]?.avgLevel || 0).toFixed(1) }}</span>
          </div>
        </div>
        <div class="panel">
          <el-table :data="matrixItems" class="dark-table" v-loading="matrixLoading" style="width: 100%" :row-class-name="matrixRowClass">
            <el-table-column prop="characterName" label="角色" min-width="180" fixed />
            <el-table-column prop="corporationName" label="军团" width="160" />
            <el-table-column label="总 SP" width="130" align="right"><template #default="{ row }">{{ fmtNumber(row.totalSp) }}</template></el-table-column>
            <el-table-column label="技能数" width="100" align="right"><template #default="{ row }">{{ fmtNumber(row.skillCount) }}</template></el-table-column>
            <el-table-column v-for="sid in matrixSkillIds" :key="sid" :label="matrixSkillNames[sid] || `技能 #${sid}`" width="150" align="center">
              <template #default="{ row }">
                <el-tag v-if="(row.levels?.[sid] || 0) > 0" size="small" :type="(row.levels?.[sid] || 0) >= 4 ? 'success' : 'primary'" effect="dark">
                  Lv{{ row.levels[sid] }}
                </el-tag>
                <span v-else class="missing-mark">—</span>
              </template>
            </el-table-column>
          </el-table>
          <div class="pager">
            <el-pagination v-model:current-page="matrix.page" :page-size="matrix.pageSize" :total="matrixTotal" layout="prev, pager, next" background small @current-change="loadMatrix" />
          </div>
        </div>
      </el-tab-pane>

      <!-- 技能目录 -->
      <el-tab-pane label="技能目录" name="catalog">
        <div class="catalog-layout">
          <div class="catalog-side">
            <div class="side-title">技能分类 ({{ skillGroups.length }})</div>
            <div
              class="side-item" :class="{ active: !catalog.groupId }"
              @click="selectGroup(undefined)"
            >
              <span>全部技能</span><span class="side-count">{{ catalogTotalAll || '—' }}</span>
            </div>
            <div
              v-for="g in skillGroups" :key="g.groupId"
              class="side-item" :class="{ active: catalog.groupId === g.groupId }"
              @click="selectGroup(g.groupId)"
            >
              <span>{{ g.name }}</span><span class="side-count">{{ g.skillCount }}</span>
            </div>
          </div>
          <div class="catalog-main">
            <div class="toolbar">
              <div class="toolbar-left">
                <el-input v-model="catalog.q" placeholder="搜索技能名" clearable size="small" style="width: 220px" @input="resetAndLoadCatalog" />
                <span class="hint-text">{{ catalog.groupId ? groupName(catalog.groupId) : '全部分类' }} · {{ catalogTotal }} 项</span>
              </div>
            </div>
            <div class="panel">
              <el-table :data="catalogItems" class="dark-table" v-loading="catalogLoading" style="width: 100%" @row-click="openSkillDetail">
                <el-table-column prop="typeId" label="Type ID" width="110" />
                <el-table-column prop="name" label="技能名称" min-width="240" />
                <el-table-column prop="groupName" label="分类" width="180" />
                <el-table-column label="状态" width="100" align="center">
                  <template #default="{ row }"><el-tag size="small" :type="row.published ? 'success' : 'info'" effect="dark">{{ row.published ? '已发布' : '未发布' }}</el-tag></template>
                </el-table-column>
                <el-table-column label="操作" width="180" align="right">
                  <template #default="{ row }">
                    <el-button link type="primary" size="small" @click.stop="addToMatrix(row)">加入矩阵</el-button>
                    <el-button link type="primary" size="small" @click.stop="addToQueueFromCatalog(row)">加入队列</el-button>
                  </template>
                </el-table-column>
              </el-table>
              <div class="pager">
                <el-pagination v-model:current-page="catalog.page" :page-size="catalog.pageSize" :total="catalogTotal" layout="prev, pager, next, jumper" background small @current-change="loadCatalog" />
              </div>
            </div>
          </div>
        </div>
      </el-tab-pane>
    </el-tabs>

    <!-- 加入队列对话框 -->
    <el-dialog v-model="addQueueVisible" title="加入训练队列" width="520px">
      <div class="dialog-row"><span class="dialog-label">角色</span><span>{{ queueAccount?.characterName }}</span></div>
      <div class="dialog-row">
        <span class="dialog-label">技能</span>
        <el-select
          v-model="addQueue.skillId" filterable remote reserve-keyword
          :remote-method="remoteSkillSearch" :loading="skillSearchLoading"
          placeholder="搜索技能" style="width: 360px"
        >
          <el-option v-for="s in skillOptions" :key="s.typeId" :label="s.name" :value="s.typeId">
            <span>{{ s.name }}</span><span class="option-id">#{{ s.typeId }}</span>
          </el-option>
        </el-select>
      </div>
      <div class="dialog-row">
        <span class="dialog-label">目标等级</span>
        <el-rate v-model="addQueue.level" :max="5" show-text :texts="['1','2','3','4','5']" />
      </div>
      <div class="dialog-row">
        <span class="dialog-label">队列位置</span>
        <el-input-number v-model="addQueue.queuePosition" :min="0" :max="queueItems.length" size="small" />
        <span class="hint-text">0 表示立即开始；留空则追加到末尾</span>
      </div>
      <template #footer>
        <el-button size="small" @click="addQueueVisible = false">取消</el-button>
        <el-button size="small" type="primary" :loading="addQueueSaving" @click="confirmAddQueue">确定</el-button>
      </template>
    </el-dialog>

    <!-- 技能详情抽屉 -->
    <el-drawer v-model="detailVisible" :title="detailSkill?.name || '技能详情'" size="480px">
      <div v-if="detailSkill" class="detail-grid">
        <div class="detail-row"><span class="k">Type ID</span><span class="v">{{ detailSkill.typeId }}</span></div>
        <div class="detail-row"><span class="k">技能名称</span><span class="v">{{ detailSkill.name }}</span></div>
        <div class="detail-row"><span class="k">分类</span><span class="v">{{ detailSkill.groupName || '—' }}</span></div>
        <div class="detail-row"><span class="k">类别</span><span class="v">{{ detailSkill.categoryName || '—' }}</span></div>
        <div class="detail-row"><span class="k">体积 / 质量</span><span class="v">{{ detailSkill.volume ?? '—' }} / {{ detailSkill.mass ?? '—' }}</span></div>
        <div class="detail-row"><span class="k">半径</span><span class="v">{{ detailSkill.radius ?? '—' }}</span></div>
        <div class="detail-row"><span class="k">市场组 ID</span><span class="v">{{ detailSkill.marketGroupId ?? '—' }}</span></div>
        <div class="detail-row desc"><span class="k">描述</span><span class="v">{{ cleanDescription(detailSkill.description) }}</span></div>
      </div>
    </el-drawer>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue';
import { ElMessage, ElMessageBox } from 'element-plus';
import { skillApi, authApi, orgApi, universeApi, esiApi, esiWriteApi } from '../api';
import { fmtNumber } from '../utils/format';
import { useUserStore } from '../stores/user';

const store = useUserStore();
const activeTab = ref('mine');
const accounts = ref<any[]>([]);
const skillGroups = ref<any[]>([]);
const orgs = ref<any[]>([]);
const syncing = ref(false);

// 技能搜索（队列/矩阵共用）
const skillOptions = ref<any[]>([]);
const skillSearchLoading = ref(false);
let skillSearchSeq = 0;

// 我的技能
const mine = reactive({ characterId: undefined as number | undefined, q: '', groupId: undefined as number | undefined, level: undefined as number | undefined, page: 1, pageSize: 50 });
const mineItems = ref<any[]>([]);
const mineTotal = ref(0);
const mineLoading = ref(false);
const mineStats = ref<any>({ skillCount: 0, totalSp: 0, avgLevel: 0, byGroup: [], byCategory: [] });

// 技能队列
const queue = reactive({ characterId: undefined as number | undefined });
const queueItems = ref<any[]>([]);
const queueLoading = ref(false);
const queueAccount = computed(() => accounts.value.find((a) => a.characterId === queue.characterId));
const currentTraining = computed(() => queueItems.value.find((r) => r.queuePosition === 0));
const queueFinish = computed(() => {
  const dates = queueItems.value.map((r) => r.finishDate).filter(Boolean);
  return dates.length ? dates.sort()[dates.length - 1] : null;
});

// 加入队列
const addQueueVisible = ref(false);
const addQueueSaving = ref(false);
const addQueue = reactive({ skillId: undefined as number | undefined, level: 1, queuePosition: undefined as number | undefined });

// 组织技能矩阵
const matrix = reactive({ orgId: undefined as number | undefined, skillIds: [] as number[], q: '', page: 1, pageSize: 50 });
const matrixItems = ref<any[]>([]);
const matrixTotal = ref(0);
const matrixLoading = ref(false);
const matrixSkillNames = ref<Record<number, string>>({});
const matrixCoverage = ref<Record<number, { trained: number; avgLevel: number }>>({});
const matrixSkillIds = computed(() => matrix.skillIds);
function coveragePercent(sid: number) {
  return matrixTotal.value ? Math.round(((matrixCoverage.value[sid]?.trained || 0) / matrixTotal.value) * 100) : 0;
}

// 技能目录
const catalog = reactive({ q: '', groupId: undefined as number | undefined, page: 1, pageSize: 50 });
const catalogItems = ref<any[]>([]);
const catalogTotal = ref(0);
const catalogTotalAll = ref(0);
const catalogLoading = ref(false);
const detailVisible = ref(false);
const detailSkill = ref<any>(null);

onMounted(async () => {
  const [accs, skillGrps, orgList, catAll] = await Promise.all([
    authApi.accounts().catch(() => []),
    skillApi.groups().catch(() => []),
    orgApi.list({ managedOnly: true }).catch(() => []),
    skillApi.catalog({ pageSize: 1 }).catch(() => null),
  ]);
  accounts.value = accs;
  skillGroups.value = skillGrps;
  orgs.value = orgList;
  catalogTotalAll.value = catAll?.total ?? 0;
  loadMine();
  remoteSkillSearch('');
});

function accountName(characterId: number) {
  return accounts.value.find((a) => a.characterId === characterId)?.characterName || `#${characterId}`;
}

function isOwned(characterId: number) {
  return accounts.value.some((a) => a.characterId === characterId);
}

function groupName(groupId: number) {
  return skillGroups.value.find((g) => g.groupId === groupId)?.name || `#${groupId}`;
}

async function loadMine() {
  mineLoading.value = true;
  try {
    const res = await skillApi.my({
      characterId: mine.characterId,
      q: mine.q || undefined,
      groupId: mine.groupId,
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

function queueRowClass({ row }: any) {
  return row.queuePosition === 0 ? 'current-training-row' : '';
}

async function openAddQueue() {
  addQueue.skillId = undefined;
  addQueue.level = 1;
  addQueue.queuePosition = undefined;
  addQueueVisible.value = true;
  await remoteSkillSearch('');
}

async function confirmAddQueue() {
  if (!queueAccount.value) return;
  if (!addQueue.skillId) {
    ElMessage.warning('请选择技能');
    return;
  }
  addQueueSaving.value = true;
  try {
    await esiWriteApi.skills(queueAccount.value.id, {
      action: 'add',
      skillId: addQueue.skillId,
      level: addQueue.level,
      ...(addQueue.queuePosition !== undefined ? { queuePosition: addQueue.queuePosition } : {}),
    });
    ElMessage.success('已加入训练队列');
    addQueueVisible.value = false;
    await loadQueue();
  } finally {
    addQueueSaving.value = false;
  }
}

async function addToQueueFromCatalog(row: any) {
  if (!queueAccount.value) {
    ElMessage.warning('请先在「技能队列」选择一个自己的角色');
    activeTab.value = 'queue';
    return;
  }
  addQueue.skillId = row.typeId;
  addQueue.level = 1;
  addQueue.queuePosition = undefined;
  addQueueVisible.value = true;
  await remoteSkillSearch(row.name);
}

async function removeQueue(row: any) {
  const acc = accounts.value.find((a) => a.characterId === row.characterId);
  if (!acc) return;
  await ElMessageBox.confirm(`移除 ${row.name} 的队列项？`, '确认', { type: 'warning' });
  await esiWriteApi.skills(acc.id, { action: 'remove', queuePosition: row.queuePosition });
  ElMessage.success('已移除');
  await loadQueue();
}

async function remoteSkillSearch(query: string) {
  const seq = ++skillSearchSeq;
  skillSearchLoading.value = true;
  try {
    const res = await skillApi.catalog({ q: query || undefined, pageSize: 20 });
    if (seq === skillSearchSeq) skillOptions.value = res.items || [];
  } catch {
    if (seq === skillSearchSeq) skillOptions.value = [];
  } finally {
    if (seq === skillSearchSeq) skillSearchLoading.value = false;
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
      skillIds: matrix.skillIds,
      q: matrix.q || undefined,
      page: matrix.page,
      pageSize: matrix.pageSize,
    });
    matrixItems.value = res.items;
    matrixTotal.value = res.total;
    matrixSkillNames.value = res.skillNames || {};
    matrixCoverage.value = res.coverage || {};
  } finally {
    matrixLoading.value = false;
  }
}

function matrixRowClass({ row }: any) {
  if (!matrix.skillIds.length) return '';
  const missing = matrix.skillIds.filter((sid) => !(row.levels?.[sid])).length;
  return missing === matrix.skillIds.length ? 'all-missing-row' : '';
}

function addToMatrix(row: any) {
  if (!matrix.skillIds.includes(row.typeId)) {
    if (matrix.skillIds.length >= 12) {
      ElMessage.warning('矩阵最多同时显示 12 个技能');
      return;
    }
    matrix.skillIds.push(row.typeId);
  }
  activeTab.value = 'matrix';
  resetAndLoadMatrix();
}

function selectGroup(groupId: number | undefined) {
  catalog.groupId = groupId;
  resetAndLoadCatalog();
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

async function openSkillDetail(row: any) {
  detailSkill.value = { ...row };
  detailVisible.value = true;
  const full = await universeApi.typeDetail(row.typeId).catch(() => null);
  if (full) detailSkill.value = { ...detailSkill.value, ...full };
}

function cleanDescription(text?: string | null) {
  if (!text) return '暂无描述';
  return text
    .replace(/<a\s+[^>]*>([\s\S]*?)<\/a>/gi, '$1')
    .replace(/<br\s*\/?\s*>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"').replace(/&#39;/g, "'")
    .replace(/\n{3,}/g, '\n\n')
    .trim();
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
.summary-card .value-text { font-size: 14px; line-height: 1.5; }
.category-panel, .coverage-panel {
  display: flex; align-items: center; flex-wrap: wrap; gap: 8px;
  padding: 12px 16px; margin-bottom: 16px;
  background: #111834; border: 1px solid #1e2942; border-radius: 12px;
}
.category-title { font-size: 12px; color: #7d89a8; margin-right: 4px; }
.category-tag { --el-tag-bg-color: #1b2545; --el-tag-border-color: #2a3860; --el-tag-text-color: #c6cfe8; }
.coverage-item { display: flex; align-items: center; gap: 8px; padding: 4px 10px; background: #16203c; border-radius: 8px; }
.coverage-name { font-size: 12px; color: #c6cfe8; }
.coverage-meta { font-size: 11px; color: #7d89a8; }
.hint-text { font-size: 12px; color: #7d89a8; }
.option-id { float: right; color: #7d89a8; font-size: 12px; }
.missing-mark { color: #5a6482; }
.panel { background: #111834; border: 1px solid #1e2942; border-radius: 12px; padding: 16px; }
.pager { display: flex; justify-content: flex-end; margin-top: 12px; }
.dark-table {
  --el-table-bg-color: transparent; --el-table-tr-bg-color: transparent;
  --el-table-header-bg-color: #151d3a; --el-table-border-color: #1e2942;
  --el-table-text-color: #c6cfe8; --el-table-header-text-color: #7d89a8;
  --el-table-row-hover-bg-color: #16203c;
}
.catalog-layout { display: flex; gap: 16px; align-items: flex-start; }
.catalog-side {
  width: 200px; flex-shrink: 0; background: #111834; border: 1px solid #1e2942;
  border-radius: 12px; padding: 12px; max-height: 640px; overflow-y: auto;
}
.side-title { font-size: 12px; color: #7d89a8; padding: 4px 8px 10px; }
.side-item {
  display: flex; justify-content: space-between; align-items: center;
  padding: 8px 10px; margin-bottom: 2px; border-radius: 6px; cursor: pointer;
  font-size: 13px; color: #c6cfe8;
}
.side-item:hover { background: #16203c; }
.side-item.active { background: #1b2a55; color: #79bbff; }
.side-count { font-size: 11px; color: #7d89a8; }
.catalog-main { flex: 1; min-width: 0; }
.dialog-row { display: flex; align-items: center; gap: 12px; margin-bottom: 16px; }
.dialog-label { width: 80px; color: #7d89a8; font-size: 13px; flex-shrink: 0; }
.detail-grid { display: grid; gap: 10px; }
.detail-row { display: flex; gap: 12px; font-size: 13px; }
.detail-row .k { color: #7d89a8; min-width: 96px; }
.detail-row .v { color: #eef2ff; flex: 1; }
.detail-row.desc { align-items: flex-start; }
.detail-row.desc .v { white-space: pre-wrap; line-height: 1.6; max-height: 180px; overflow-y: auto; }
:deep(.current-training-row) { --el-table-tr-bg-color: #16283c; }
:deep(.all-missing-row) { opacity: 0.75; }
</style>
