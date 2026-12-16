<template>
  <div class="killboard">
    <div class="toolbar">
      <div class="toolbar-left">
        <el-select v-model="filters.characterId" placeholder="全部角色" clearable filterable size="small" style="width: 180px" @change="resetAndLoad">
          <el-option v-for="a in accounts" :key="a.id" :label="a.characterName" :value="a.characterId" />
        </el-select>
        <el-select v-model="filters.orgId" placeholder="全部军团" clearable filterable size="small" style="width: 180px" @change="resetAndLoad">
          <el-option v-for="o in orgs" :key="o.id" :label="o.name" :value="o.id" />
        </el-select>
        <el-select v-model="filters.side" placeholder="参与方" clearable size="small" style="width: 120px" @change="resetAndLoad">
          <el-option label="击杀方" value="attacker" />
          <el-option label="损失方" value="victim" />
        </el-select>
        <el-input v-model="filters.q" placeholder="角色 / 舰船 / 星系" clearable size="small" style="width: 200px" @input="resetAndLoad" />
        <el-date-picker
          v-model="filters.dateRange"
          type="daterange"
          value-format="YYYY-MM-DD"
          start-placeholder="开始日期"
          end-placeholder="结束日期"
          size="small"
          style="width: 240px"
          @change="resetAndLoad"
        />
      </div>
      <div class="toolbar-right">
        <el-button size="small" type="primary" plain :disabled="!selectedAccount" :loading="syncingChar" @click="syncCharacter">同步角色</el-button>
        <el-button size="small" type="primary" plain :disabled="!filters.orgId" :loading="syncingOrg" @click="syncCorporation">同步军团</el-button>
        <el-button size="small" :loading="loading" @click="loadAll">刷新</el-button>
      </div>
    </div>

    <div class="summary-grid">
      <div class="summary-card"><div class="label">击杀记录</div><div class="value">{{ fmtNumber(stats.total) }}</div></div>
      <div class="summary-card"><div class="label">击杀数</div><div class="value hl">{{ fmtNumber(stats.kills) }}</div></div>
      <div class="summary-card"><div class="label">损失数</div><div class="value danger">{{ fmtNumber(stats.losses) }}</div></div>
      <div class="summary-card"><div class="label">击杀价值</div><div class="value small">{{ fmtIsk(stats.killValue) }}</div></div>
      <div class="summary-card"><div class="label">损失价值</div><div class="value small">{{ fmtIsk(stats.lossValue) }}</div></div>
    </div>

    <div v-if="stats.topShips?.length" class="top-ships">
      <span class="top-ships-title">高频损失舰船</span>
      <el-tag v-for="s in stats.topShips" :key="s.shipTypeId" size="small" effect="plain" class="top-ship-tag">
        {{ s.name }} · {{ fmtNumber(s.count) }}
      </el-tag>
    </div>

    <div class="panel">
      <el-table :data="items" class="dark-table" v-loading="loading" style="width: 100%" size="small">
        <el-table-column label="时间" width="160">
          <template #default="{ row }">{{ fmtDateTime(row.killTime) }}</template>
        </el-table-column>
        <el-table-column prop="solarSystemName" label="星系" min-width="120">
          <template #default="{ row }">{{ row.solarSystemName || `#${row.solarSystemId}` }}</template>
        </el-table-column>
        <el-table-column label="被害方" min-width="170">
          <template #default="{ row }">
            <div class="cell-main">{{ row.victimCharacterName || row.victimCorporationName || `#${row.victimCharacterId || 0}` }}</div>
            <div v-if="row.victimCorporationName" class="cell-sub">{{ row.victimCorporationName }}</div>
          </template>
        </el-table-column>
        <el-table-column label="损失舰船" min-width="150">
          <template #default="{ row }">{{ row.victimShipName || '—' }}</template>
        </el-table-column>
        <el-table-column label="损失估值" min-width="130" align="right">
          <template #default="{ row }"><span class="danger">{{ fmtIsk(row.victimValue) }}</span></template>
        </el-table-column>
        <el-table-column label="最终击杀" min-width="170">
          <template #default="{ row }">
            <div class="cell-main">{{ row.finalAttackerCharacterName || row.finalAttackerCorporationName || '—' }}</div>
            <div v-if="row.finalAttackerCorporationName" class="cell-sub">{{ row.finalAttackerCorporationName }}</div>
          </template>
        </el-table-column>
        <el-table-column prop="attackerCount" label="参与人数" width="90" align="center" />
        <el-table-column label="操作" width="80" align="center" fixed="right">
          <template #default="{ row }">
            <el-button size="small" type="primary" link @click="openDetail(row)">详情</el-button>
          </template>
        </el-table-column>
        <template #empty><div class="empty">暂无 Killmail 记录</div></template>
      </el-table>
      <div class="pager">
        <el-pagination
          v-model:current-page="page"
          :page-size="pageSize"
          :total="total"
          layout="total, prev, pager, next, jumper"
          background
          small
          @current-change="loadList"
        />
      </div>
    </div>

    <el-drawer v-model="detailVisible" title="Killmail 详情" size="760px" destroy-on-close>
      <div v-if="detailLoading" class="drawer-loading">加载中…</div>
      <template v-else-if="detail">
        <el-descriptions :column="2" border size="small" class="detail-desc">
          <el-descriptions-item label="Killmail ID">{{ detail.killmailId }}</el-descriptions-item>
          <el-descriptions-item label="发生时间">{{ fmtDateTime(detail.killTime) }}</el-descriptions-item>
          <el-descriptions-item label="星系">{{ detail.solarSystemName || `#${detail.solarSystemId}` }}</el-descriptions-item>
          <el-descriptions-item label="损失估值">{{ fmtIsk(detail.victimValue) }}</el-descriptions-item>
          <el-descriptions-item label="被害方">{{ detail.victimCharacterName || detail.victimCorporationName || '—' }}</el-descriptions-item>
          <el-descriptions-item label="被害舰船">{{ detail.victimShipName || '—' }}</el-descriptions-item>
          <el-descriptions-item label="最终击杀">{{ detail.finalAttackerCharacterName || detail.finalAttackerCorporationName || '—' }}</el-descriptions-item>
          <el-descriptions-item label="参与人数">{{ detail.attackerCount }}</el-descriptions-item>
        </el-descriptions>

        <div class="detail-section-title">参与者</div>
        <el-table :data="detail.participants || []" size="small" class="dark-table" style="width: 100%">
          <el-table-column label="阵营" width="80">
            <template #default="{ row }">
              <el-tag size="small" :type="sideTagType(row.side)" effect="dark">{{ sideLabel(row.side) }}</el-tag>
            </template>
          </el-table-column>
          <el-table-column label="角色" min-width="150">
            <template #default="{ row }">{{ row.characterName || `#${row.characterId}` }}</template>
          </el-table-column>
          <el-table-column label="军团" min-width="140">
            <template #default="{ row }">{{ row.corporationName || (row.corporationId ? `#${row.corporationId}` : '—') }}</template>
          </el-table-column>
          <el-table-column label="伤害" width="100" align="right">
            <template #default="{ row }">{{ fmtNumber(row.damageDone) }}</template>
          </el-table-column>
          <el-table-column label="终结" width="70" align="center">
            <template #default="{ row }">
              <el-tag v-if="row.finalAttacker" size="small" type="danger" effect="dark">是</el-tag>
              <span v-else>—</span>
            </template>
          </el-table-column>
        </el-table>

        <div class="detail-section-title">损失物品</div>
        <div v-if="detail.items?.length" class="value-summary">
          当前估值合计：<strong>{{ fmtIsk(detail.itemCurrentValue) }}</strong>
          <span class="divider">｜</span>
          损失时估值合计：{{ fmtIsk(detail.itemHistoricalValue) }}
        </div>
        <el-table :data="detail.items || []" size="small" class="dark-table" style="width: 100%">
          <el-table-column label="物品" min-width="150">
            <template #default="{ row }">{{ row.name || `#${row.itemTypeId}` }}</template>
          </el-table-column>
          <el-table-column label="摧毁" width="75" align="right">
            <template #default="{ row }">{{ fmtNumber(row.quantityDestroyed) }}</template>
          </el-table-column>
          <el-table-column label="掉落" width="75" align="right">
            <template #default="{ row }">{{ fmtNumber(row.quantityDropped) }}</template>
          </el-table-column>
          <el-table-column label="损失时估值" width="115" align="right">
            <template #default="{ row }">{{ fmtIsk(row.value) }}</template>
          </el-table-column>
          <el-table-column label="当前均价" width="115" align="right">
            <template #default="{ row }">{{ fmtIsk(row.currentPrice) }}</template>
          </el-table-column>
          <el-table-column label="当前估值" width="115" align="right">
            <template #default="{ row }">{{ fmtIsk(row.currentValue) }}</template>
          </el-table-column>
          <template #empty><div class="empty">无物品明细</div></template>
        </el-table>
      </template>
    </el-drawer>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue';
import { useRoute } from 'vue-router';
import { ElMessage } from 'element-plus';
import { authApi, killmailApi, orgApi } from '../api';
import { fmtDateTime, fmtIsk, fmtNumber } from '../utils/format';

const route = useRoute();
const accounts = ref<any[]>([]);
const orgs = ref<any[]>([]);
const filters = reactive({
  characterId: undefined as number | undefined,
  orgId: undefined as number | undefined,
  side: undefined as string | undefined,
  q: '',
  dateRange: null as any,
});

const items = ref<any[]>([]);
const total = ref(0);
const page = ref(1);
const pageSize = 50;
const loading = ref(false);
const stats = ref<any>({ total: 0, kills: 0, losses: 0, killValue: 0, lossValue: 0, topShips: [] });

const detailVisible = ref(false);
const detailLoading = ref(false);
const detail = ref<any>(null);
const syncingChar = ref(false);
const syncingOrg = ref(false);

const selectedAccount = computed(() =>
  accounts.value.find((a) => a.characterId === filters.characterId && a.id),
);

onMounted(async () => {
  const q = route.query.q;
  if (typeof q === 'string' && q) filters.q = q;
  const [accRes, orgRes] = await Promise.all([
    authApi.accounts().catch(() => []),
    orgApi.list({ managedOnly: true }).catch(() => []),
  ]);
  accounts.value = Array.isArray(accRes) ? accRes : (accRes as any)?.eveAccounts || [];
  orgs.value = Array.isArray(orgRes) ? orgRes : (orgRes as any)?.items || [];
  await loadAll();
});

async function loadMeta() {
  const [accRes, orgRes] = await Promise.all([
    authApi.accounts().catch(() => []),
    orgApi.list({ managedOnly: true }).catch(() => []),
  ]);
  accounts.value = Array.isArray(accRes) ? accRes : (accRes as any)?.eveAccounts || [];
  orgs.value = Array.isArray(orgRes) ? orgRes : (orgRes as any)?.items || [];
}

async function loadStats() {
  const res: any = await killmailApi.stats().catch(() => null);
  stats.value = res || { total: 0, kills: 0, losses: 0, killValue: 0, lossValue: 0, topShips: [] };
}

async function loadList() {
  loading.value = true;
  try {
    const params: any = {
      page: page.value,
      pageSize,
      characterId: filters.characterId,
      orgId: filters.orgId,
      side: filters.side,
      q: filters.q || undefined,
    };
    if (filters.dateRange?.length === 2) {
      params.from = `${filters.dateRange[0]}T00:00:00Z`;
      params.to = `${filters.dateRange[1]}T23:59:59Z`;
    }
    const res: any = await killmailApi.list(params);
    items.value = res?.items || [];
    total.value = res?.total || 0;
  } finally {
    loading.value = false;
  }
}

async function loadAll() {
  await Promise.all([loadStats(), loadList()]);
}

function resetAndLoad() {
  page.value = 1;
  void loadList();
}

async function openDetail(row: any) {
  detail.value = null;
  detailVisible.value = true;
  detailLoading.value = true;
  try {
    detail.value = await killmailApi.detail(row.killmailId);
  } finally {
    detailLoading.value = false;
  }
}

async function syncCharacter() {
  const account = selectedAccount.value;
  if (!account) {
    ElMessage.warning('请选择自己的角色');
    return;
  }
  syncingChar.value = true;
  try {
    const res: any = await killmailApi.syncCharacter(account.id);
    ElMessage.success(`同步完成：发现 ${res?.found ?? 0} 条，新增 ${res?.saved ?? 0} 条`);
    await loadMeta();
    await loadAll();
  } finally {
    syncingChar.value = false;
  }
}

async function syncCorporation() {
  if (!filters.orgId) {
    ElMessage.warning('请选择军团');
    return;
  }
  syncingOrg.value = true;
  try {
    const res: any = await killmailApi.syncCorporation(filters.orgId);
    ElMessage.success(`同步完成：发现 ${res?.found ?? 0} 条，新增 ${res?.saved ?? 0} 条`);
    await loadAll();
  } finally {
    syncingOrg.value = false;
  }
}

function sideLabel(side: string) {
  return side === 'victim' ? '损失' : '击杀';
}

function sideTagType(side: string) {
  return side === 'victim' ? 'danger' : 'success';
}
</script>

<style scoped>
.killboard {
  display: flex;
  flex-direction: column;
  gap: 14px;
}

.toolbar {
  display: flex;
  flex-wrap: wrap;
  gap: 10px;
  align-items: center;
  justify-content: space-between;
}

.toolbar-left,
.toolbar-right {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  align-items: center;
}

.summary-grid {
  display: grid;
  grid-template-columns: repeat(5, minmax(120px, 1fr));
  gap: 12px;
}

.summary-card {
  padding: 14px 16px;
  border: 1px solid rgba(255, 255, 255, 0.06);
  border-radius: 12px;
  background: linear-gradient(145deg, rgba(30, 41, 72, 0.92), rgba(19, 27, 50, 0.92));
}

.summary-card .label {
  color: #8e9ab8;
  font-size: 12px;
  margin-bottom: 8px;
}

.summary-card .value {
  font-size: 24px;
  font-weight: 700;
  color: #e6ecff;
}

.summary-card .value.small {
  font-size: 18px;
}

.hl {
  color: #6ee7a8 !important;
}

.danger {
  color: #ff7b7b !important;
}

.top-ships {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  align-items: center;
  padding: 10px 14px;
  border: 1px solid rgba(255, 255, 255, 0.06);
  border-radius: 12px;
  background: rgba(21, 30, 54, 0.7);
}

.top-ships-title {
  color: #8e9ab8;
  font-size: 12px;
  margin-right: 4px;
}

.panel {
  padding: 12px;
  border: 1px solid rgba(255, 255, 255, 0.06);
  border-radius: 12px;
  background: rgba(18, 26, 48, 0.75);
}

.cell-main {
  color: #e6ecff;
  font-weight: 600;
}

.cell-sub {
  color: #7f8bad;
  font-size: 12px;
}

.pager {
  display: flex;
  justify-content: flex-end;
  margin-top: 12px;
}

.value-summary {
  margin-bottom: 8px;
  color: #9fb0d9;
  font-size: 12px;
}
.value-summary strong { color: #67c23a; }
.value-summary .divider { margin: 0 8px; color: #4c5878; }

.detail-section-title {
  margin: 20px 0 8px;
  color: #c9d4f5;
  font-size: 13px;
  font-weight: 600;
}

.empty {
  padding: 18px;
  text-align: center;
  color: #7f8bad;
  font-size: 13px;
}

@media (max-width: 1100px) {
  .summary-grid {
    grid-template-columns: repeat(2, minmax(140px, 1fr));
  }
}
</style>
