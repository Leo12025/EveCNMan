<template>
  <div>
    <div class="toolbar">
      <div class="toolbar-left">
        <span class="section-title">配装模拟器</span>
        <el-tag v-if="calc" size="small" type="success" effect="plain">dogma 已计算</el-tag>
      </div>
      <div class="toolbar-right">
        <el-dropdown trigger="click" @command="onSyncCommand">
          <el-button size="small" :loading="syncing">
            从角色同步<el-icon class="el-icon--right"><ArrowDown /></el-icon>
          </el-button>
          <template #dropdown>
            <el-dropdown-menu>
              <el-dropdown-item v-for="a in accountOptions" :key="a.id" :command="a.id">
                {{ a.characterName || ('角色' + a.characterId) }}
              </el-dropdown-item>
              <el-dropdown-item v-if="!accountOptions.length" disabled>暂无可用角色</el-dropdown-item>
            </el-dropdown-menu>
          </template>
        </el-dropdown>
        <el-button size="small" type="primary" plain :loading="calculating" @click="runCalc">
          计算配装<span v-if="dirty && items.length" class="dirty-dot" />
        </el-button>
        <el-button size="small" :disabled="!items.length" @click="clearItems">清空配装</el-button>
      </div>
    </div>

    <el-row :gutter="16">
      <el-col :xs="24" :sm="24" :md="24" :lg="7">
        <div class="panel">
          <div class="panel-title-row">
            <span class="panel-title">我的配装</span>
            <span class="muted">点击载入 · 共 {{ fittings.length }} 个</span>
          </div>
          <el-input v-model="fittingFilter" size="small" clearable placeholder="搜索配装名 / 舰船 / 角色" style="margin-bottom:8px" />
          <div class="fitting-list">
            <div v-for="f in filteredFittings" :key="f.id" class="fitting-item" @click="loadFitting(f)">
              <div class="fitting-main">
                <span class="fitting-name">{{ f.name }}</span>
                <span class="fitting-ship">{{ f.shipTypeName || '未知舰船' }}</span>
              </div>
              <div class="fitting-sub">{{ f.characterName || '角色' }} · {{ (f.items || []).length }} 件装备</div>
            </div>
            <div v-if="!filteredFittings.length" class="empty small">暂无已同步配装</div>
          </div>
        </div>

        <div class="panel" style="margin-top:16px">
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

        <div class="panel overview-panel" style="margin-top:16px">
          <div class="panel-title">当前配装概览</div>
          <div class="overview-row"><span>舰船</span><b>{{ ship?.name || '未选择' }}</b></div>
          <div class="overview-row"><span>装备</span><b>{{ items.length }} 种 / {{ totalQuantity }} 件</b></div>
          <div class="overview-row"><span>总估值</span><b class="isk">{{ fmtNumber(totalValue) }} ISK</b></div>
          <div v-if="calc" class="overview-res">
            <span :class="{ bad: !calc.resources.cpu.ok }">CPU {{ fmtNumber(calc.resources.cpu.used) }}/{{ fmtNumber(calc.resources.cpu.total) }}</span>
            <span :class="{ bad: !calc.resources.powergrid.ok }">PG {{ fmtNumber(calc.resources.powergrid.used) }}/{{ fmtNumber(calc.resources.powergrid.total) }}</span>
          </div>
        </div>
      </el-col>

      <el-col :xs="24" :sm="24" :md="24" :lg="17">
        <div class="panel">
          <div class="summary-bar">
            <div class="summary-item" :class="{ bad: calc && !calc.resources.cpu.ok }">
              <span class="summary-label">CPU</span>
              <span class="summary-value">{{ calc ? `${fmtNumber(calc.resources.cpu.used)} / ${fmtNumber(calc.resources.cpu.total)}` : '—' }}</span>
              <el-progress v-if="calc" :percentage="pct(calc.resources.cpu)" :color="calc.resources.cpu.ok ? '#46a758' : '#e5484d'" :show-text="false" />
            </div>
            <div class="summary-item" :class="{ bad: calc && !calc.resources.powergrid.ok }">
              <span class="summary-label">能量栅格</span>
              <span class="summary-value">{{ calc ? `${fmtNumber(calc.resources.powergrid.used)} / ${fmtNumber(calc.resources.powergrid.total)}` : '—' }}</span>
              <el-progress v-if="calc" :percentage="pct(calc.resources.powergrid)" :color="calc.resources.powergrid.ok ? '#46a758' : '#e5484d'" :show-text="false" />
            </div>
            <div class="summary-item">
              <span class="summary-label">总估值</span>
              <span class="summary-value isk">{{ fmtNumber(totalValue) }} ISK</span>
            </div>
            <div class="summary-item">
              <span class="summary-label">装备</span>
              <span class="summary-value">{{ items.length }} 种 / {{ totalQuantity }} 件</span>
            </div>
          </div>
          <div v-if="dirty && calc" class="stale-inline">结果已过期 · 数据为上次计算值</div>
          <div v-else-if="dirty && items.length" class="stale-inline">尚未计算资源与属性</div>

          <div class="panel-title-row" style="margin-top:10px">
            <span class="panel-title">配装清单</span>
            <el-checkbox v-model="showAdvanced" size="small">显示槽位 flag（高级）</el-checkbox>
          </div>
          <div class="fitting-table-wrap">
            <el-table :data="sortedItems" size="small" class="dark-table" style="width:100%" row-class-name="fitting-row" :span-method="spanMethod">
              <el-table-column label="槽位" width="96">
                <template #default="{ row }"><span class="item-slot">{{ row.slot || '其他' }}</span></template>
              </el-table-column>
              <el-table-column label="装备" min-width="170">
                <template #default="{ row }">
                  <span>{{ row.name }}</span>
                  <small class="item-cat">{{ row.categoryName || '未分类' }}</small>
                </template>
              </el-table-column>
              <el-table-column label="数量" width="82" align="right">
                <template #default="{ row }"><el-input-number v-model="row.quantity" :min="1" :max="50" size="small" controls-position="right" @change="markDirty" /></template>
              </el-table-column>
              <el-table-column v-if="showAdvanced" label="槽位 flag" width="90" align="right">
                <template #default="{ row }"><el-input v-model="row.flag" size="small" style="width:60px" /></template>
              </el-table-column>
              <el-table-column label="单价" width="100" align="right">
                <template #default="{ row }">{{ fmtNumber(priceOf(row.typeId)) }}</template>
              </el-table-column>
              <el-table-column label="小计" width="110" align="right">
                <template #default="{ row }"><span class="isk">{{ fmtNumber(priceOf(row.typeId) * (row.quantity||1)) }}</span></template>
              </el-table-column>
              <el-table-column label="" width="54" align="center">
                <template #default="{ row }"><el-button class="row-remove" size="small" link type="danger" @click="removeItem(row)">移除</el-button></template>
              </el-table-column>
              <template #empty><div class="empty">选择舰船并添加装备开始配装</div></template>
            </el-table>
          </div>

          <div v-if="calc" class="calc-area">
            <el-collapse v-model="openAttrGroups">
              <el-collapse-item v-for="g in groupedAttributes" :key="g.label" :name="g.label">
                <template #title><span class="attr-group-title">{{ g.label }}（{{ g.attrs.length }}）</span></template>
                <div class="attr-grid">
                  <div v-for="a in g.attrs" :key="a.attributeId" class="attr-item">
                    <span class="attr-name">{{ a.displayName || a.name }}</span>
                    <span class="attr-value">{{ fmtNumber(a.value) }}</span>
                  </div>
                </div>
              </el-collapse-item>
            </el-collapse>
          </div>
        </div>
      </el-col>
    </el-row>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { ElMessage } from 'element-plus';
import { ArrowDown } from '@element-plus/icons-vue';
import { universeApi, dogmaApi, fittingsApi, marketApi, authApi } from '../api';
import { fmtNumber } from '../utils/format';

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
const syncing = ref(false);
const fittingFilter = ref('');
const showAdvanced = ref(false);
const openAttrGroups = ref<string[]>(['资源', '防御']);
// 槽位固定分组顺序（其余归入最后一组）
const SLOT_ORDER = ['高槽', '中槽', '低槽', '改装件', '子系统', '无人机', '弹药', '货舱', '其他'];
// typeId -> { categoryName, slot } 缓存，避免重复请求物品详情
const metaCache = new Map<number, { categoryName: string; slot: string }>();

const ATTR_GROUPS = [
  { label: '资源', names: ['cpuOutput', 'powergridOutput'] },
  { label: '防御', names: ['shieldCapacity', 'armorHP', 'hp', 'shieldRechargeRate'] },
  { label: '机动', names: ['maxVelocity'] },
  { label: '电容', names: ['capacitorCapacity'] },
  { label: '感应', names: ['scanRadarStrength'] },
];

const filteredFittings = computed(() => {
  const kw = fittingFilter.value.trim().toLowerCase();
  if (!kw) return fittings.value;
  return fittings.value.filter((f) =>
    [f.name, f.shipTypeName, f.characterName].some((v: any) => String(v || '').toLowerCase().includes(kw)),
  );
});
const groupedAttributes = computed(() => {
  if (!calc.value) return [];
  const attrs = calc.value.attributes || [];
  const used = new Set<string>();
  const groups = ATTR_GROUPS.map((g) => {
    const list = g.names.map((n) => attrs.find((a: any) => a.name === n)).filter(Boolean);
    list.forEach((a: any) => used.add(a.name));
    return { label: g.label, attrs: list };
  }).filter((g) => g.attrs.length);
  const rest = attrs.filter((a: any) => a.displayName && !used.has(a.name)).slice(0, 10);
  if (rest.length) groups.push({ label: '其他', attrs: rest });
  return groups;
});
const totalValue = computed(() => items.value.reduce((s, i) => s + priceOf(i.typeId) * (i.quantity || 1), 0));
const totalQuantity = computed(() => items.value.reduce((s, i) => s + (Number(i.quantity) || 1), 0));
// 按槽位固定顺序排序，同类槽位相邻，配合 spanMethod 合并槽位单元格
const sortedItems = computed(() =>
  [...items.value].sort((a, b) => {
    const sa = SLOT_ORDER.indexOf(a.slot || '其他');
    const sb = SLOT_ORDER.indexOf(b.slot || '其他');
    const diff = (sa < 0 ? SLOT_ORDER.length : sa) - (sb < 0 ? SLOT_ORDER.length : sb);
    return diff || String(a.categoryName || '').localeCompare(String(b.categoryName || ''), 'zh-CN');
  }),
);

function priceOf(typeId: number) { return prices.value[typeId] || 0; }
function pct(r: { used: number; total: number }) { return r.total > 0 ? Math.min(100, Math.round((r.used / r.total) * 100)) : 0; }
function markDirty() { dirty.value = true; }
// 槽位列按相邻同槽位项纵向合并，形成分组视觉效果
function spanMethod({ rowIndex, columnIndex }: { rowIndex: number; columnIndex: number }) {
  if (columnIndex !== 0) return { rowspan: 1, colspan: 1 };
  const rows = sortedItems.value;
  const slot = rows[rowIndex]?.slot || '其他';
  let start = rowIndex;
  while (start > 0 && (rows[start - 1]?.slot || '其他') === slot) start--;
  if (rowIndex !== start) return { rowspan: 0, colspan: 0 };
  let end = rowIndex;
  while (end < rows.length - 1 && (rows[end + 1]?.slot || '其他') === slot) end++;
  return { rowspan: end - start + 1, colspan: 1 };
}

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
async function metaOf(typeId: number): Promise<{ categoryName: string; slot: string }> {
  const cached = metaCache.get(typeId);
  if (cached) return cached;
  let meta = { categoryName: '未分类', slot: '其他' };
  try {
    const detail: any = await universeApi.typeDetail(typeId);
    meta = {
      categoryName: detail?.categoryName || detail?.groupName || '未分类',
      slot: detail?.slot || '其他',
    };
  } catch { /* 详情不可用时保留默认值 */ }
  metaCache.set(typeId, meta);
  return meta;
}
async function addItem() {
  if (!pendingType.value) return ElMessage.warning('请选择装备');
  const typeId = pendingType.value;
  const meta = await metaOf(typeId);
  items.value.push({
    typeId,
    name: moduleOptions.value.find((m) => m.typeId === typeId)?.name || `#${typeId}`,
    categoryName: meta.categoryName,
    slot: meta.slot,
    quantity: pendingQty.value,
    flag: 0,
  });
  pendingType.value = undefined;
  markDirty();
}
function removeItem(row: any) { items.value = items.value.filter((i) => i !== row); markDirty(); }
function clearItems() {
  items.value = [];
  calc.value = null;
  markDirty();
}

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

function onSyncCommand(accountId: number) { void syncFittings(accountId); }

async function syncFittings(accountId: number) {
  syncing.value = true;
  try {
    const res: any = await fittingsApi.sync(accountId);
    ElMessage.success(`已同步 ${res.saved} 个配装`);
    await loadMyFittings();
  } finally { syncing.value = false; }
}

async function loadMyFittings() {
  fittings.value = await fittingsApi.list() as any[];
}
async function loadFitting(row: any) {
  const d = await fittingsApi.detail(row.id) as any;
  shipTypeId.value = d.shipTypeId;
  await onShipChange(d.shipTypeId);
  const raw = (d.items || []) as any[];
  const metas = await Promise.all(raw.map((i) => metaOf(Number(i.typeId))));
  items.value = raw.map((i, idx) => ({ ...i, flag: String(i.flag), categoryName: metas[idx].categoryName, slot: metas[idx].slot }));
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
.dirty-dot { display:inline-block; width:6px; height:6px; margin-left:5px; border-radius:50%; background:#ffb454; vertical-align:middle; }
.panel { background:#111834; border:1px solid #1e2942; border-radius:12px; padding:16px; }
.panel-title { font-size:13px; color:#7d89a8; margin-bottom:10px; }
.panel-title-row { display:flex; justify-content:space-between; align-items:center; gap:10px; }
.panel-title-row .panel-title { margin-bottom:10px; }
.muted { color:#5b6780; font-size:11px; white-space:nowrap; }
.fitting-list { max-height:238px; overflow:auto; }
.fitting-item { padding:8px 10px; margin-bottom:6px; background:#0f1730; border:1px solid #243352; border-radius:8px; cursor:pointer; transition:border-color .15s; }
.fitting-item:hover { border-color:#5eead4; }
.fitting-main { display:flex; justify-content:space-between; align-items:center; gap:8px; }
.fitting-name { color:#e8ecf8; font-size:12px; font-weight:600; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
.fitting-ship { color:#5eead4; font-size:11px; white-space:nowrap; }
.fitting-sub { color:#5b6780; font-size:11px; margin-top:3px; }
.overview-panel .panel-title { margin-bottom:8px; }
.overview-row { display:flex; justify-content:space-between; gap:10px; padding:5px 0; border-bottom:1px solid #1e2942; font-size:12px; }
.overview-row span { color:#7d89a8; }
.overview-row b { color:#e8ecf8; font-weight:500; text-align:right; }
.overview-row b.isk { color:#ffb454; }
.overview-res { display:flex; flex-wrap:wrap; gap:6px; margin-top:8px; font-size:11px; color:#7d89a8; }
.overview-res span { padding:2px 6px; background:#0f1730; border:1px solid #243352; border-radius:4px; }
.overview-res span.bad { color:#e5484d; border-color:#e5484d; }
.ship-card { margin-top:12px; padding:12px; background:#0f1730; border:1px solid #243352; border-radius:8px; }
.ship-name { color:#e8ecf8; font-weight:600; }
.ship-sub { color:#5b6780; font-size:11px; margin-top:4px; }
.add-row { display:flex; gap:8px; margin-top:10px; }
.dark-table { --el-table-bg-color:transparent; --el-table-tr-bg-color:transparent; --el-table-header-bg-color:#151d3a; --el-table-border-color:#1e2942; --el-table-text-color:#c6cfe8; --el-table-header-text-color:#7d89a8; --el-table-row-hover-bg-color:#16203c; }
.empty { color:#5b6780; text-align:center; padding:20px 0; font-size:13px; }
.empty.small { padding:14px 0; font-size:12px; }
.summary-bar { display:grid; grid-template-columns:repeat(4,1fr); gap:10px; padding:10px 12px; background:#0f1730; border:1px solid #243352; border-radius:8px; }
.summary-item { position:relative; display:flex; flex-direction:column; gap:3px; padding-right:10px; }
.summary-item + .summary-item { border-left:1px solid #1e2942; padding-left:10px; }
.summary-item.bad .summary-value { color:#e5484d; }
.summary-label { color:#7d89a8; font-size:11px; }
.summary-value { color:#c6cfe8; font-size:13px; font-weight:600; white-space:nowrap; }
.summary-value.isk, .isk { color:#ffb454; }
.summary-item :deep(.el-progress-bar__outer) { height:3px !important; }
.stale-inline { margin-top:8px; color:#ffb454; font-size:11px; }
.fitting-table-wrap { max-height:520px; overflow:auto; border:1px solid #1e2942; border-radius:8px; }
.item-slot { display:inline-block; padding:2px 6px; color:#5eead4; font-size:11px; font-weight:600; background:#14324a; border:1px solid #2a5566; border-radius:4px; }
.item-cat { display:block; color:#5b6780; font-size:10px; margin-top:2px; }
.row-remove { opacity:0; transition:opacity .15s; }
.fitting-row:hover .row-remove { opacity:1; }
.calc-area { margin-top:12px; }
.calc-area :deep(.el-collapse-item__header) { background:transparent; border-bottom-color:#1e2942; height:30px; color:#c6cfe8; font-size:12px; }
.calc-area :deep(.el-collapse-item__wrap) { background:transparent; border-bottom-color:#1e2942; }
.calc-area :deep(.el-collapse-item__content) { padding-bottom:8px; }
.attr-group-title { color:#7d89a8; font-size:11px; border-left:2px solid #5eead4; padding-left:6px; }
.attr-grid { display:grid; grid-template-columns:repeat(3,1fr); gap:8px; }
.attr-item { display:flex; justify-content:space-between; padding:6px 8px; background:#0f1730; border-radius:6px; font-size:12px; }
.attr-name { color:#7d89a8; }
.attr-value { color:#5eead4; font-weight:600; }
.total-value { margin-top:12px; color:#7d89a8; font-size:13px; }
.total-value b { color:#ffb454; }
</style>
