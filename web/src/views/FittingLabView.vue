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
          <div v-if="shipTypeId" class="ship-showcase">
            <div class="ship-ring">
              <div class="ship-ring-inner">
                <EveImage category="types" :id="shipTypeId" variation="render" :size="360" :alt="ship?.name" />
              </div>
            </div>
            <div class="ship-name">{{ ship?.name || `#${shipTypeId}` }}</div>
            <div class="ship-sub">#{{ shipTypeId }} · {{ ship?.groupName || '舰船' }}</div>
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

          <div class="rack-overview">
            <div class="rack-title">槽位总览</div>
            <div class="rack-chips">
              <button
                v-for="s in rackSlots"
                :key="s.group"
                type="button"
                :class="['rack-chip', { active: activeGroup === s.group, empty: !s.filled }]"
                @click="activeGroup = activeGroup === s.group ? '' : s.group"
              >
                <span class="rack-name">{{ s.group }}</span>
                <span class="rack-count">{{ s.filled }}<template v-if="s.total != null"> / {{ s.total }}</template></span>
              </button>
            </div>
          </div>

          <div class="panel-title-row" style="margin-top:14px">
            <span class="panel-title">配装清单</span>
            <div class="panel-tools">
              <el-checkbox v-model="showAdvanced" size="small">显示槽位 flag（高级）</el-checkbox>
              <el-button v-if="activeGroup" size="small" link type="primary" @click="activeGroup = ''">显示全部槽位</el-button>
            </div>
          </div>
          <div v-for="sec in sections" :key="sec.group" class="fitting-section">
            <div class="section-head">
              <span>{{ sec.group }}</span>
              <span class="section-sub">
                {{ sec.items.length }} 种<template v-if="sec.total != null"> · 槽位 {{ sec.filled }} / {{ sec.total }}</template>
                · {{ fmtNumber(sec.value) }} ISK
              </span>
            </div>
            <el-table :data="sec.items" size="small" class="dark-table fitting-table" style="width:100%">
              <el-table-column label="装备" min-width="190">
                <template #default="{ row }">
                  <div class="fit-item-cell">
                    <EveImage category="types" :id="row.typeId" variation="icon" :size="28" />
                    <div>
                      <div>{{ row.name }}</div>
                      <small class="item-cat">{{ row.categoryName || '未分类' }}</small>
                    </div>
                  </div>
                </template>
              </el-table-column>
              <el-table-column label="槽位" width="96">
                <template #default="{ row }"><span class="item-slot">{{ slotLabel(row) }}</span></template>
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
            </el-table>
          </div>
          <div v-if="!sections.length" class="empty">选择舰船并添加装备开始配装</div>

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
import { useRoute } from 'vue-router';
import { ElMessage } from 'element-plus';
import { ArrowDown } from '@element-plus/icons-vue';
import { universeApi, dogmaApi, fittingsApi, marketApi, authApi, killmailApi } from '../api';
import { fmtNumber } from '../utils/format';
import EveImage from '../components/EveImage.vue';

const route = useRoute();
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
const activeGroup = ref('');
const openAttrGroups = ref<string[]>(['资源', '防御']);
// 槽位固定分组顺序（其余归入最后一组）
const SLOT_ORDER = ['高槽', '中槽', '低槽', '改装件', '子系统', '服务槽', '无人机', '舰载机', '弹药', '货舱', '其他'];
const RACK_GROUPS = ['高槽', '中槽', '低槽', '改装件', '子系统'];
const SLOT_FLAG_RACKS: Array<[number, number, string]> = [
  [27, 34, '高槽'],
  [19, 26, '中槽'],
  [11, 18, '低槽'],
  [92, 99, '改装件'],
  [125, 132, '子系统'],
  [164, 171, '服务槽'],
];
const SLOT_ATTRS: Record<string, string> = {
  hiSlots: '高槽', medSlots: '中槽', loSlots: '低槽',
  rigSlots: '改装件', subSystemSlots: '子系统', serviceSlots: '服务槽',
};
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
// 按槽位固定顺序排序
const sortedItems = computed(() =>
  [...items.value].sort((a, b) => {
    const sa = SLOT_ORDER.indexOf(a.slot || '其他');
    const sb = SLOT_ORDER.indexOf(b.slot || '其他');
    const diff = (sa < 0 ? SLOT_ORDER.length : sa) - (sb < 0 ? SLOT_ORDER.length : sb);
    return diff || String(a.categoryName || '').localeCompare(String(b.categoryName || ''), 'zh-CN');
  }),
);
/** 舰船 dogma 槽位上限（同步了属性时可显示 X/Y） */
const slotTotals = computed<Record<string, number>>(() => {
  const out: Record<string, number> = {};
  for (const a of calc.value?.attributes || []) {
    const group = SLOT_ATTRS[a.name];
    if (group && Number(a.value) > 0) out[group] = Number(a.value);
  }
  return out;
});
const rackSlots = computed(() => SLOT_ORDER.map((group) => ({
  group,
  filled: items.value.filter((i) => (i.slot || '其他') === group).length,
  total: slotTotals.value[group] ?? null,
})).filter((s) => RACK_GROUPS.includes(s.group) || s.filled > 0));
const sections = computed(() => SLOT_ORDER.map((group) => {
  const list = sortedItems.value.filter((i) => (i.slot || '其他') === group);
  return {
    group,
    items: list,
    filled: list.length,
    total: slotTotals.value[group] ?? null,
    value: list.reduce((s: number, i: any) => s + priceOf(i.typeId) * (i.quantity || 1), 0),
  };
}).filter((s) => (activeGroup.value ? s.group === activeGroup.value : s.items.length > 0 || (s.total != null && RACK_GROUPS.includes(s.group)))));

function priceOf(typeId: number) { return prices.value[typeId] || 0; }
function pct(r: { used: number; total: number }) { return r.total > 0 ? Math.min(100, Math.round((r.used / r.total) * 100)) : 0; }
function markDirty() { dirty.value = true; }
/** 根据 EVE invFlags 展示具体槽位序号（如 高槽3 / 改装件2） */
function slotLabel(row: any): string {
  const flag = Number(row.flag);
  for (const [from, to, name] of SLOT_FLAG_RACKS) {
    if (flag >= from && flag <= to) return `${name}${flag - from + 1}`;
  }
  if (flag === 87) return '无人机挂舱';
  if (flag === 5) return '货舱';
  return row.slot || '其他';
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

/** 从击杀详情跳转：按 killmail 的装配槽位预填配装 */
async function loadKillmailFitting(killmailId: number) {
  const d: any = await killmailApi.detail(killmailId);
  if (!d?.victimShipTypeId) {
    ElMessage.warning('该击杀无有效舰船信息');
    return;
  }
  shipTypeId.value = Number(d.victimShipTypeId);
  await onShipChange(shipTypeId.value);
  const raw = (d.items || []).filter((i: any) => i.fitted);
  items.value = raw.map((i: any) => ({
    typeId: Number(i.itemTypeId),
    name: i.name || `#${i.itemTypeId}`,
    categoryName: i.group || '未分类',
    slot: i.group || '其他',
    quantity: (Number(i.quantityDestroyed) || 0) + (Number(i.quantityDropped) || 0) || 1,
    flag: String(i.flag ?? 0),
  }));
  dirty.value = true;
  ElMessage.success(`已载入击杀 #${killmailId} 的装配`);
  try { await runCalc(); } catch { /* 部分特殊模块可能不支持 dogma 计算 */ }
}

onMounted(async () => {
  loadPrices();
  loadMyFittings();
  try {
    const accounts: any = await authApi.accounts();
    accountOptions.value = Array.isArray(accounts) ? accounts : [];
  } catch { /* 未登录时忽略 */ }
  const km = Number(route.query.killmail);
  if (km > 0) {
    try { await loadKillmailFitting(km); } catch { ElMessage.error('载入击杀装配失败'); }
  }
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
.ship-showcase { margin-top:14px; text-align:center; }
.ship-ring {
  width:min(100%, 300px); aspect-ratio:1; margin:0 auto 12px; border-radius:50%;
  padding:8px; background:#0c1020; border:3px solid #f0f3ff;
  box-shadow:0 0 0 5px #141a2e, 0 12px 36px rgba(0,0,0,.4);
}
.ship-ring-inner {
  width:100%; height:100%; border-radius:50%; overflow:hidden;
  display:flex; align-items:center; justify-content:center;
  background:radial-gradient(circle at 50% 60%, #b06a76 0%, #6d3b49 45%, #241824 100%);
}
.ship-name { color:#e8ecf8; font-weight:600; font-size:13px; }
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
.rack-overview { margin-top:14px; padding:12px; background:#0f1730; border:1px solid #243352; border-radius:8px; }
.rack-title { color:#7d89a8; font-size:11px; margin-bottom:8px; }
.rack-chips { display:flex; flex-wrap:wrap; gap:8px; }
.rack-chip {
  display:flex; align-items:center; gap:8px; padding:6px 10px; cursor:pointer;
  background:#141d38; border:1px solid #2a3a5e; border-radius:8px; color:#c6cfe8; font-size:12px;
}
.rack-chip:hover { border-color:#5eead4; }
.rack-chip.active { background:#14324a; border-color:#5eead4; color:#e8f8ff; }
.rack-chip.empty .rack-count { color:#5b6780; }
.rack-name { font-weight:600; }
.rack-count { color:#5eead4; font-size:11px; font-weight:600; }
.panel-tools { display:flex; align-items:center; gap:8px; }
.fitting-section { margin-top:12px; }
.section-head {
  display:flex; justify-content:space-between; align-items:center;
  padding:8px 12px; background:#151d3a; border:1px solid #1e2942; border-bottom:none;
  border-radius:8px 8px 0 0; color:#e8ecf8; font-size:13px; font-weight:600;
}
.section-sub { color:#7d89a8; font-size:11px; font-weight:400; }
.fitting-table :deep(.el-table__header-wrapper) { border-radius:0; }
.item-slot { display:inline-block; padding:2px 6px; color:#5eead4; font-size:11px; font-weight:600; background:#14324a; border:1px solid #2a5566; border-radius:4px; }
.fit-item-cell { display:flex; align-items:center; gap:8px; }
.item-cat { display:block; color:#5b6780; font-size:10px; margin-top:2px; }
.row-remove { opacity:0; transition:opacity .15s; }
.fitting-section:hover .row-remove { opacity:1; }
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
