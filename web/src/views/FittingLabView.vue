<template>
  <div>
    <div class="toolbar">
      <div class="toolbar-left">
        <span class="section-title">配装模拟器</span>
        <el-tag v-if="calc" size="small" type="success" effect="plain">dogma 已计算</el-tag>
      </div>
      <div class="toolbar-right">
        <el-select v-model="syncAccountId" placeholder="选择角色同步配装" size="small" clearable style="width:180px">
          <el-option v-for="a in accountOptions" :key="a.id" :label="a.characterName || ('角色'+a.characterId)" :value="a.id" />
        </el-select>
        <el-button size="small" :loading="syncing" @click="syncFittings">同步配装</el-button>
        <el-button size="small" @click="loadMyFittings">我的配装</el-button>
        <el-button size="small" type="primary" plain :loading="calculating" @click="runCalc">计算配装</el-button>
      </div>
    </div>

    <el-row :gutter="16">
      <el-col :span="9">
        <div class="panel">
          <div class="panel-title">1. 选择舰船</div>
          <el-select v-model="shipTypeId" filterable remote reserve-keyword clearable
            :remote-method="searchShips" :loading="searching" placeholder="搜索舰船名称" style="width: 100%"
            @change="onShipChange">
            <el-option v-for="s in shipOptions" :key="s.typeId" :label="s.name" :value="s.typeId">
              <span>{{ s.name }}</span><span style="float:right;color:#5b6780">#{{ s.typeId }}</span>
            </el-option>
          </el-select>
          <div v-if="ship" class="ship-card">
            <div class="ship-name">{{ ship.name }}</div>
            <div class="ship-sub">#{{ ship.typeId }} · {{ ship.groupName || '舰船' }}</div>
          </div>

          <div class="panel-title" style="margin-top:16px">2. 添加装备</div>
          <el-select v-model="pendingType" filterable remote reserve-keyword clearable
            :remote-method="searchModules" :loading="searching" placeholder="搜索装备/弹药/无人机" style="width: 100%">
            <el-option v-for="m in moduleOptions" :key="m.typeId" :label="m.name" :value="m.typeId">
              <span>{{ m.name }}</span><span style="float:right;color:#5b6780">#{{ m.typeId }}</span>
            </el-option>
          </el-select>
          <div class="add-row">
            <el-input-number v-model="pendingQty" :min="1" :max="50" size="small" style="width:100px" />
            <el-button size="small" type="primary" plain @click="addItem">加入配装</el-button>
          </div>
        </div>
      </el-col>

      <el-col :span="15">
        <div class="panel">
          <div class="panel-title">配装清单</div>
          <el-table :data="items" size="small" class="dark-table" style="width:100%">
            <el-table-column label="装备" min-width="180">
              <template #default="{ row }">{{ row.name }} <small style="color:#5b6780">#{{ row.typeId }}</small></template>
            </el-table-column>
            <el-table-column label="数量" width="80" align="right">
              <template #default="{ row }"><el-input-number v-model="row.quantity" :min="1" :max="50" size="small" controls-position="right" @change="markDirty" /></template>
            </el-table-column>
            <el-table-column label="槽位 flag" width="100" align="right">
              <template #default="{ row }"><el-input v-model="row.flag" size="small" style="width:70px" /></template>
            </el-table-column>
            <el-table-column label="单价" width="130" align="right">
              <template #default="{ row }">{{ fmtIsk(priceOf(row.typeId)) }}</template>
            </el-table-column>
            <el-table-column label="小计" width="140" align="right">
              <template #default="{ row }">{{ fmtIsk(priceOf(row.typeId) * (row.quantity||1)) }}</template>
            </el-table-column>
            <el-table-column label="" width="60" align="center">
              <template #default="{ row }"><el-button size="small" link type="danger" @click="removeItem(row)">移除</el-button></template>
            </el-table-column>
            <template #empty><div class="empty">选择舰船并添加装备开始配装</div></template>
          </el-table>

          <div v-if="dirty" class="dirty-hint">配置已修改，点击「计算配装」更新结果</div>

          <div v-if="calc" class="calc-area">
            <div class="panel-title" style="margin-top:14px">资源校验</div>
            <el-row :gutter="12">
              <el-col :span="12">
                <div class="resource-card" :class="{ bad: !calc.resources.cpu.ok }">
                  <div class="res-label">CPU</div>
                  <div class="res-value">{{ fmtNumber(calc.resources.cpu.used) }} / {{ fmtNumber(calc.resources.cpu.total) }}</div>
                  <el-progress :percentage="pct(calc.resources.cpu)" :color="calc.resources.cpu.ok ? '#46a758' : '#e5484d'" :show-text="false" />
                </div>
              </el-col>
              <el-col :span="12">
                <div class="resource-card" :class="{ bad: !calc.resources.powergrid.ok }">
                  <div class="res-label">能量栅格</div>
                  <div class="res-value">{{ fmtNumber(calc.resources.powergrid.used) }} / {{ fmtNumber(calc.resources.powergrid.total) }}</div>
                  <el-progress :percentage="pct(calc.resources.powergrid)" :color="calc.resources.powergrid.ok ? '#46a758' : '#e5484d'" :show-text="false" />
                </div>
              </el-col>
            </el-row>

            <div class="panel-title" style="margin-top:14px">关键属性</div>
            <div class="attr-grid">
              <div v-for="a in keyAttributes" :key="a.attributeId" class="attr-item">
                <span class="attr-name">{{ a.displayName || a.name }}</span>
                <span class="attr-value">{{ fmtNumber(a.value) }}</span>
              </div>
            </div>
            <div class="total-value">配装总估值：<b>{{ fmtIsk(totalValue) }}</b></div>
          </div>
        </div>

        <!-- 我的配装 -->
        <div v-if="fittings.length" class="panel" style="margin-top:16px">
          <div class="panel-title">已保存的角色配装</div>
          <el-table :data="fittings" size="small" class="dark-table" style="width:100%">
            <el-table-column label="角色" prop="characterName" width="130" />
            <el-table-column label="配装名" prop="name" min-width="150" />
            <el-table-column label="舰船" prop="shipTypeName" min-width="140" />
            <el-table-column label="装备数" width="90" align="right">
              <template #default="{ row }">{{ (row.items||[]).length }}</template>
            </el-table-column>
            <el-table-column label="" width="100" align="center">
              <template #default="{ row }"><el-button size="small" link type="primary" @click="loadFitting(row)">载入</el-button></template>
            </el-table-column>
          </el-table>
        </div>
      </el-col>
    </el-row>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { ElMessage } from 'element-plus';
import { universeApi, dogmaApi, fittingsApi, marketApi, authApi } from '../api';
import { fmtIsk, fmtNumber } from '../utils/format';

const shipTypeId = ref<number | undefined>(undefined);
const ship = ref<any>(null);
const shipOptions = ref<any[]>([]);
const moduleOptions = ref<any[]>([]);
const pendingType = ref<number | undefined>(undefined);
const pendingQty = ref(1);
const items = ref<any[]>([]);
const searching = ref(false);
const calculating = ref(false);
const dirty = ref(true);
const calc = ref<any>(null);
const fittings = ref<any[]>([]);
const prices = ref<Record<number, number>>({});
const accountOptions = ref<any[]>([]);
const syncAccountId = ref<number | undefined>(undefined);
const syncing = ref(false);

const KEY_ATTRS = ['cpuOutput', 'powergridOutput', 'shieldCapacity', 'armorHP', 'hp', 'maxVelocity', 'scanRadarStrength', 'capacitorCapacity', 'shieldRechargeRate'];

const keyAttributes = computed(() => {
  if (!calc.value) return [];
  const attrs = calc.value.attributes || [];
  const key = KEY_ATTRS.map((n) => attrs.find((a: any) => a.name === n)).filter(Boolean);
  const rest = attrs.filter((a: any) => a.displayName && !KEY_ATTRS.includes(a.name)).slice(0, 10);
  return [...key, ...rest];
});
const totalValue = computed(() => items.value.reduce((s, i) => s + priceOf(i.typeId) * (i.quantity || 1), 0));

function priceOf(typeId: number) { return prices.value[typeId] || 0; }
function pct(r: { used: number; total: number }) { return r.total > 0 ? Math.min(100, Math.round((r.used / r.total) * 100)) : 0; }
function markDirty() { dirty.value = true; }

async function searchShips(q: string) {
  if (!q) return;
  searching.value = true;
  try {
    const res = await universeApi.types({ q, categoryId: 6, pageSize: 30 }) as any;
    shipOptions.value = res.items || [];
  } finally { searching.value = false; }
}
async function searchModules(q: string) {
  if (!q) return;
  searching.value = true;
  try {
    moduleOptions.value = await universeApi.suggest(q, 20) as any[];
  } finally { searching.value = false; }
}
async function onShipChange(id: number | undefined) {
  ship.value = id ? await universeApi.typeDetail(id) : null;
  markDirty();
}
function addItem() {
  if (!pendingType.value) return ElMessage.warning('请选择装备');
  items.value.push({ typeId: pendingType.value, name: moduleOptions.value.find((m) => m.typeId === pendingType.value)?.name || `#${pendingType.value}`, quantity: pendingQty.value, flag: 0 });
  pendingType.value = undefined;
  markDirty();
}
function removeItem(row: any) { items.value = items.value.filter((i) => i !== row); markDirty(); }

async function runCalc() {
  if (!shipTypeId.value) return ElMessage.warning('请先选择舰船');
  calculating.value = true;
  try {
    calc.value = await dogmaApi.calculate({
      shipTypeId: shipTypeId.value,
      items: items.value.map((i) => ({ typeId: i.typeId, quantity: Number(i.quantity) || 1, flag: Number(i.flag) || 0 })),
    });
    dirty.value = false;
  } finally { calculating.value = false; }
}

async function syncFittings() {
  if (!syncAccountId.value) return ElMessage.warning('请先选择要同步的角色');
  syncing.value = true;
  try {
    const res: any = await fittingsApi.sync(syncAccountId.value);
    ElMessage.success(`已同步 ${res.saved} 个配装`);
    await loadMyFittings();
  } finally { syncing.value = false; }
}

async function loadMyFittings() {
  fittings.value = await fittingsApi.list() as any[];
  if (!fittings.value.length) ElMessage.info('暂无已同步的角色配装');
}
async function loadFitting(row: any) {
  const d = await fittingsApi.detail(row.id) as any;
  shipTypeId.value = d.shipTypeId;
  await onShipChange(d.shipTypeId);
  items.value = (d.items || []).map((i: any) => ({ ...i, flag: String(i.flag) }));
  dirty.value = true;
  ElMessage.success(`已载入配装「${d.name}」`);
}

async function loadPrices() {
  try {
    const res: any = await marketApi.prices();
    const list = Array.isArray(res) ? res : (res.items || []);
    prices.value = list.reduce((m: any, p: any) => { m[p.typeId] = p.averagePrice || p.adjustedPrice || 0; return m; }, {});
  } catch { /* 价格未同步时忽略 */ }
}

onMounted(async () => {
  loadPrices();
  loadMyFittings();
  try {
    const accounts: any = await authApi.accounts();
    accountOptions.value = Array.isArray(accounts) ? accounts : [];
  } catch { /* 未登录时忽略 */ }
});
</script>

<style scoped>
.toolbar { display:flex; justify-content:space-between; align-items:center; margin-bottom:16px; gap:12px; }
.toolbar-left, .toolbar-right { display:flex; align-items:center; gap:10px; }
.section-title { font-size:18px; font-weight:600; color:#e8ecf8; }
.panel { background:#111834; border:1px solid #1e2942; border-radius:12px; padding:16px; }
.panel-title { font-size:13px; color:#7d89a8; margin-bottom:10px; }
.ship-card { margin-top:12px; padding:12px; background:#0f1730; border:1px solid #243352; border-radius:8px; }
.ship-name { color:#e8ecf8; font-weight:600; }
.ship-sub { color:#5b6780; font-size:11px; margin-top:4px; }
.add-row { display:flex; gap:8px; margin-top:10px; }
.dark-table { --el-table-bg-color:transparent; --el-table-tr-bg-color:transparent; --el-table-header-bg-color:#151d3a; --el-table-border-color:#1e2942; --el-table-text-color:#c6cfe8; --el-table-header-text-color:#7d89a8; --el-table-row-hover-bg-color:#16203c; }
.empty { color:#5b6780; text-align:center; padding:20px 0; font-size:13px; }
.dirty-hint { color:#ffb454; font-size:12px; margin-top:8px; }
.resource-card { padding:10px; background:#0f1730; border:1px solid #243352; border-radius:8px; }
.resource-card.bad { border-color:#e5484d; }
.res-label { color:#7d89a8; font-size:11px; }
.res-value { color:#c6cfe8; font-size:13px; margin:4px 0 6px; }
.attr-grid { display:grid; grid-template-columns:repeat(3,1fr); gap:8px; }
.attr-item { display:flex; justify-content:space-between; padding:6px 8px; background:#0f1730; border-radius:6px; font-size:12px; }
.attr-name { color:#7d89a8; }
.attr-value { color:#5eead4; font-weight:600; }
.total-value { margin-top:12px; color:#7d89a8; font-size:13px; }
.total-value b { color:#ffb454; }
</style>
