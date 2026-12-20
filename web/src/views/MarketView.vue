<template>
  <div>
    <el-tabs v-model="tab">
      <el-tab-pane label="军团挂单" name="orders">
        <div class="toolbar">
          <div class="toolbar-left">
            <el-select v-model="query.orgId" placeholder="全部军团" clearable size="small" style="width: 200px" @change="loadOrders">
              <el-option v-for="o in orgOptions" :key="o.id" :label="o.name" :value="o.id" />
            </el-select>
            <el-select v-model="query.side" placeholder="方向" clearable size="small" style="width: 110px" @change="loadOrders">
              <el-option label="收购" value="buy" />
              <el-option label="出售" value="sell" />
            </el-select>
          </div>
          <div class="toolbar-right">
            <el-button v-if="store.isOfficer" size="small" plain @click="importVisible = true">导入 ESI 订单</el-button>
            <el-button v-if="store.isOfficer" size="small" type="primary" plain @click="orderVisible = true">新建挂单</el-button>
          </div>
        </div>
        <div class="stats-bar">
          <span>共 <b>{{ orderStats.total }}</b> 条</span>
          <span>挂单中 <b class="stat-open">{{ orderStats.open }}</b></span>
          <span>已成交 <b>{{ orderStats.closed }}</b></span>
          <span>已撤销 <b>{{ orderStats.cancelled }}</b></span>
          <span>收购/出售 <b>{{ orderStats.buy }}/{{ orderStats.sell }}</b></span>
          <span>ESI 导入 <b>{{ orderStats.imported }}</b></span>
          <span>在途货值 <b class="profit">{{ fmtNumber(orderStats.openValue) }} ISK</b></span>
        </div>
        <div class="panel">
          <el-table :data="orders" size="small" style="width: 100%" :class="'dark-table'" v-loading="loadingOrders">
            <el-table-column label="物品" min-width="160">
              <template #default="{ row }">
                <el-button link type="primary" size="small" @click="openDetail(row.typeId, row.regionId, row.typeName)">{{ row.typeName || `#${row.typeId}` }}</el-button>
              </template>
            </el-table-column>
            <el-table-column label="方向" width="80">
              <template #default="{ row }">
                <el-tag size="small" :type="row.side === 'buy' ? 'warning' : 'success'">{{ row.side === 'buy' ? '收购' : '出售' }}</el-tag>
              </template>
            </el-table-column>
            <el-table-column prop="regionName" label="区域" min-width="110" />
            <el-table-column label="价格" width="110" align="right">
              <template #default="{ row }">{{ fmtNumber(row.price) }}</template>
            </el-table-column>
            <el-table-column label="剩余" width="90" align="right">
              <template #default="{ row }">{{ row.volumeRemain.toLocaleString() }}</template>
            </el-table-column>
            <el-table-column label="监控价" width="110" align="right">
              <template #default="{ row }">{{ row.watchPrice ? fmtNumber(row.watchPrice) : '-' }}</template>
            </el-table-column>
            <el-table-column label="状态" width="90">
              <template #default="{ row }">
                <el-tag size="small" :type="orderStatusType(row.state)">{{ orderStatusLabel(row.state) }}</el-tag>
              </template>
            </el-table-column>
            <el-table-column label="操作" width="90" fixed="right">
              <template #default="{ row }">
                <el-button v-if="row.state === 'open' && store.isOfficer" size="small" type="danger" plain @click="cancelOrder(row)">撤单</el-button>
              </template>
            </el-table-column>
          </el-table>
          <div v-if="!orders.length" class="empty">暂无挂单</div>
        </div>
      </el-tab-pane>

      <el-tab-pane label="建筑订单" name="structures">
        <div class="toolbar">
          <div class="toolbar-left">
            <el-input-number v-model="structureId" :min="1" :controls="false" size="small" placeholder="建筑 ID" style="width: 180px" />
            <el-input-number v-model="structureAccountId" :min="1" :controls="false" size="small" placeholder="账号 ID（可选）" style="width: 160px" />
            <el-button size="small" type="primary" plain :loading="loadingStructureOrders" @click="loadStructureOrders">查询建筑挂单</el-button>
          </div>
          <div class="toolbar-right"><span class="hint">需绑定具备建筑市场权限的角色</span></div>
        </div>
        <div class="panel">
          <el-table :data="structureOrders" size="small" style="width: 100%" :class="'dark-table'" v-loading="loadingStructureOrders">
            <el-table-column prop="esiOrderId" label="订单号" width="120" />
            <el-table-column label="TypeID" width="120">
              <template #default="{ row }">
                <el-button link type="primary" size="small" @click="openDetail(row.typeId, row.regionId)">{{ row.typeId }}</el-button>
              </template>
            </el-table-column>
            <el-table-column label="方向" width="90">
              <template #default="{ row }">
                <el-tag size="small" :type="row.side === 'buy' ? 'warning' : 'success'">{{ row.side === 'buy' ? '收购' : '出售' }}</el-tag>
              </template>
            </el-table-column>
            <el-table-column prop="regionId" label="区域 ID" width="120" />
            <el-table-column label="价格" width="130" align="right">
              <template #default="{ row }">{{ fmtNumber(row.price) }}</template>
            </el-table-column>
            <el-table-column prop="volumeRemain" label="剩余" width="100" align="right" />
            <el-table-column label="状态" width="100">
              <template #default="{ row }">{{ orderStatusLabel(row.state) }}</template>
            </el-table-column>
          </el-table>
          <div v-if="!structureOrders.length && !loadingStructureOrders" class="empty">输入建筑 ID 后查询，或该建筑暂无挂单</div>
        </div>
      </el-tab-pane>

      <el-tab-pane label="多区域比价" name="compare">
        <div class="toolbar">
          <div class="toolbar-left">
            <el-autocomplete v-model="compareTypeId" :fetch-suggestions="(q: string, cb: any) => queryTypes(q).then(() => cb(typeSuggestions.map((t) => ({ value: String(t.typeId), ...t }))))" placeholder="物品名/TypeID" size="small" style="width: 150px" @select="pickCompareType">
              <template #default="{ item }"><span>{{ item.name }} <small style="color:#7d89a8">#{{ item.typeId }}</small></span></template>
            </el-autocomplete>
            <el-select v-model="regionTypeId" filterable clearable size="small" style="width: 170px" placeholder="区域在售类型" @change="pickRegionType">
              <el-option v-for="id in regionTypeOptions" :key="id" :label="`#${id}`" :value="id" />
            </el-select>
            <el-button size="small" plain @click="loadRegionTypes">载入在售类型</el-button>
            <el-select v-model="compareRegions" multiple filterable size="small" style="width: 320px" placeholder="选择对比区域（可搜索）">
              <el-option v-for="r in regions" :key="r.id" :label="r.name" :value="r.id" />
            </el-select>
            <el-button size="small" type="primary" plain @click="doCompare">查询比价</el-button>
            <el-button size="small" plain :disabled="!compareTypeId" @click="openDetail(Number(compareTypeId), compareRegions[0] || regions[0]?.id || 0)">市场详情</el-button>
          </div>
          <div class="toolbar-right">
            <el-button v-if="store.isAdmin" size="small" plain :loading="syncing" @click="doSyncPrices">同步价格</el-button>
          </div>
        </div>
        <div class="panel">
          <el-table v-if="compareResult.length" :data="compareResult" size="small" style="width: 100%" :class="'dark-table'">
            <el-table-column label="区域" min-width="140">
              <template #default="{ row }">{{ regionName(row.regionId) }}</template>
            </el-table-column>
            <el-table-column label="最高收购价" align="right">
              <template #default="{ row }">{{ fmtNumber(row.buy) }}</template>
            </el-table-column>
            <el-table-column label="最低出售价" align="right">
              <template #default="{ row }">{{ fmtNumber(row.sell) }}</template>
            </el-table-column>
            <el-table-column label="可套利价差" align="right">
              <template #default="{ row }"><span :class="{ profit: row.buy > row.sell }">{{ fmtNumber(row.buy - row.sell) }}</span></template>
            </el-table-column>
            <el-table-column label="挂单量" align="right">
              <template #default="{ row }">{{ row.volume.toLocaleString() }}</template>
            </el-table-column>
          </el-table>
          <div v-if="!compareResult.length" class="empty">输入 TypeID 并选择区域后点击查询</div>
        </div>
      </el-tab-pane>

      <el-tab-pane label="价格走势" name="trend">
        <div class="toolbar">
          <div class="toolbar-left">
            <el-autocomplete v-model="trendTypeId" :fetch-suggestions="(q: string, cb: any) => queryTypes(q).then(() => cb(typeSuggestions.map((t) => ({ value: String(t.typeId), ...t }))))" placeholder="物品名/TypeID" size="small" style="width: 150px" @select="pickTrendType">
              <template #default="{ item }"><span>{{ item.name }} <small style="color:#7d89a8">#{{ item.typeId }}</small></span></template>
            </el-autocomplete>
            <el-select v-model="trendRegion" filterable size="small" style="width: 180px" placeholder="区域（可搜索）">
              <el-option v-for="r in regions" :key="r.id" :label="r.name" :value="r.id" />
            </el-select>
            <el-select v-model="trendDays" size="small" style="width: 130px">
              <el-option label="近 7 天" :value="7" />
              <el-option label="近 30 天" :value="30" />
              <el-option label="近 90 天" :value="90" />
            </el-select>
            <el-button size="small" type="primary" plain @click="loadTrend">查询走势</el-button>
          </div>
        </div>
        <div class="panel">
          <div ref="trendChartRef" style="width: 100%; height: 360px"></div>
          <div v-if="!trendLoaded" class="empty">输入 TypeID 并选择区域后查询价格走势</div>
        </div>
      </el-tab-pane>

      <el-tab-pane label="价格监控" name="watches">
        <div class="toolbar">
          <div class="toolbar-right">
            <el-button v-if="store.isOfficer" size="small" type="primary" plain @click="watchVisible = true">添加监控</el-button>
          </div>
        </div>
        <div class="panel">
          <el-table :data="watches" size="small" style="width: 100%" :class="'dark-table'">
            <el-table-column label="物品" min-width="160">
              <template #default="{ row }">
                <el-button link type="primary" size="small" @click="openDetail(row.typeId, row.regionId, row.typeName)">{{ row.typeName || `#${row.typeId}` }}</el-button>
              </template>
            </el-table-column>
            <el-table-column label="区域" min-width="120">
              <template #default="{ row }">
                <el-button link size="small" @click="openDetail(row.typeId, row.regionId, row.typeName, row.regionName)">{{ row.regionName || `#${row.regionId}` }}</el-button>
              </template>
            </el-table-column>
            <el-table-column label="收购价" align="right" width="110">
              <template #default="{ row }">{{ fmtNumber(row.buy) }}</template>
            </el-table-column>
            <el-table-column label="出售价" align="right" width="110">
              <template #default="{ row }">{{ fmtNumber(row.sell) }}</template>
            </el-table-column>
            <el-table-column label="挂单量" align="right" width="100">
              <template #default="{ row }">{{ (row.volume || 0).toLocaleString() }}</template>
            </el-table-column>
            <el-table-column label="断货" width="80">
              <template #default="{ row }">
                <el-tag size="small" :type="row.outOfStock ? 'danger' : 'success'">{{ row.outOfStock ? '断货' : '正常' }}</el-tag>
              </template>
            </el-table-column>
            <el-table-column label="监控价" align="right" width="110">
              <template #default="{ row }">{{ row.watchPrice ? fmtNumber(row.watchPrice) : '-' }}</template>
            </el-table-column>
            <el-table-column label="告警" min-width="220">
              <template #default="{ row }">
                <span v-if="row.alertMessage" class="alert-text">{{ row.alertMessage }}</span>
                <span v-else class="muted">-</span>
              </template>
            </el-table-column>
            <el-table-column label="告警时间" width="160">
              <template #default="{ row }">{{ row.lastAlertAt ? new Date(row.lastAlertAt).toLocaleString() : '-' }}</template>
            </el-table-column>
            <el-table-column label="更新时间" width="160">
              <template #default="{ row }">{{ new Date(row.updatedAt).toLocaleString() }}</template>
            </el-table-column>
          </el-table>
          <div v-if="!watches.length" class="empty">暂无监控项</div>
        </div>
      </el-tab-pane>
    </el-tabs>

    <!-- 新建挂单 -->
    <el-dialog v-model="orderVisible" title="新建挂单" width="480px">
      <el-form :model="orderForm" label-width="90px">
        <el-form-item label="军团">
          <el-select v-model="orderForm.orgId" style="width: 100%">
            <el-option v-for="o in orgOptions" :key="o.id" :label="o.name" :value="o.id" />
          </el-select>
        </el-form-item>
        <el-form-item label="物品名" required>
          <el-autocomplete v-model="orderForm.typeName" :fetch-suggestions="(q: string, cb: any) => queryTypes(q).then(() => cb(typeSuggestions.map((t) => ({ value: t.name, ...t }))))" placeholder="输入物品名模糊搜索" style="width: 100%" @select="(item: any) => pickType(item, orderForm)">
            <template #default="{ item }"><span>{{ item.name }} <small style="color:#7d89a8">#{{ item.typeId }}</small></span></template>
          </el-autocomplete>
        </el-form-item>
        <el-form-item label="TypeID"><el-input-number v-model="orderForm.typeId" :min="0" style="width: 100%" /></el-form-item>
        <el-form-item label="区域">
          <el-select v-model="orderForm.regionId" filterable style="width: 100%" placeholder="区域（可搜索）">
            <el-option v-for="r in regions" :key="r.id" :label="r.name" :value="r.id" />
          </el-select>
        </el-form-item>
        <el-form-item label="方向">
          <el-radio-group v-model="orderForm.side">
            <el-radio-button label="buy">收购</el-radio-button>
            <el-radio-button label="sell">出售</el-radio-button>
          </el-radio-group>
        </el-form-item>
        <el-form-item label="价格 ISK" required><el-input-number v-model="orderForm.price" :min="0" :step="1000" style="width: 100%" /></el-form-item>
        <el-form-item label="数量"><el-input-number v-model="orderForm.volumeRemain" :min="1" style="width: 100%" /></el-form-item>
        <el-form-item label="监控价"><el-input-number v-model="orderForm.watchPrice" :min="0" :step="1000" style="width: 100%" placeholder="可选" /></el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="orderVisible = false">取消</el-button>
        <el-button type="primary" @click="doCreateOrder">保存</el-button>
      </template>
    </el-dialog>

    <!-- 添加监控 -->
    <el-dialog v-model="watchVisible" title="添加价格监控" width="460px">
      <el-form :model="watchForm" label-width="90px">
        <el-form-item label="军团" required>
          <el-select v-model="watchForm.orgId" style="width: 100%">
            <el-option v-for="o in orgOptions" :key="o.id" :label="o.name" :value="o.id" />
          </el-select>
        </el-form-item>
        <el-form-item label="物品名" required>
          <el-autocomplete v-model="watchForm.typeName" :fetch-suggestions="(q: string, cb: any) => queryTypes(q).then(() => cb(typeSuggestions.map((t) => ({ value: t.name, ...t }))))" placeholder="输入物品名模糊搜索" style="width: 100%" @select="(item: any) => pickType(item, watchForm)">
            <template #default="{ item }"><span>{{ item.name }} <small style="color:#7d89a8">#{{ item.typeId }}</small></span></template>
          </el-autocomplete>
        </el-form-item>
        <el-form-item label="TypeID"><el-input-number v-model="watchForm.typeId" :min="0" style="width: 100%" /></el-form-item>
        <el-form-item label="区域">
          <el-select v-model="watchForm.regionId" filterable style="width: 100%" placeholder="区域（可搜索）">
            <el-option v-for="r in regions" :key="r.id" :label="r.name" :value="r.id" />
          </el-select>
        </el-form-item>
        <el-form-item label="监控价">
          <el-input-number v-model="watchForm.watchPrice" :min="0" :step="1000" style="width: 100%" placeholder="可选：最优卖价低于该值时告警" />
        </el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="watchVisible = false">取消</el-button>
        <el-button type="primary" @click="doWatch">保存</el-button>
      </template>
    </el-dialog>

    <!-- 导入 ESI 角色/军团订单 -->
    <el-dialog v-model="importVisible" title="导入 ESI 订单" width="460px">
      <el-alert type="info" :closable="false" show-icon style="margin-bottom: 16px"
        text="仅同步已绑定角色且授予市场订单只读权限的数据；按 esiOrderId 去重，不会修改本地已登记的监控价。" />
      <el-form :model="importForm" label-width="90px">
        <el-form-item label="数据来源">
          <el-radio-group v-model="importForm.source">
            <el-radio-button label="character">角色订单</el-radio-button>
            <el-radio-button label="corporation">军团订单</el-radio-button>
            <el-radio-button label="all">全部</el-radio-button>
          </el-radio-group>
        </el-form-item>
        <el-form-item label="指定军团">
          <el-select v-model="importForm.orgId" clearable placeholder="全部可见军团" style="width: 100%">
            <el-option v-for="o in orgOptions" :key="o.id" :label="o.name" :value="o.id" />
          </el-select>
        </el-form-item>
        <el-form-item label="指定角色">
          <el-input-number v-model="importForm.accountId" :min="1" controls-position="right" placeholder="可选：账号 ID" style="width: 100%" />
        </el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="importVisible = false">取消</el-button>
        <el-button type="primary" :loading="importing" @click="doImport">开始导入</el-button>
      </template>
    </el-dialog>

    <!-- 市场详情抽屉：点击物品名/价格监控项打开 -->
    <MarketDetailDrawer
      v-model="detailVisible" :type-id="detailTypeId" :region-id="detailRegionId"
      :regions="regions" :orgs="orgOptions" @update:region-id="detailRegionId = $event"
    />
  </div>
</template>

<script setup lang="ts">
import { onMounted, reactive, ref, nextTick, onUnmounted, computed } from 'vue';
import { ElMessage, ElMessageBox } from 'element-plus';
import * as echarts from 'echarts';
import { marketApi, orgApi, universeApi } from '../api';
import { fmtNumber } from '../utils/format';
import { useUserStore } from '../stores/user';
import MarketDetailDrawer from '../components/MarketDetailDrawer.vue';

const store = useUserStore();
const tab = ref('orders');
const orders = ref<any[]>([]);
const loadingOrders = ref(false);
const orgOptions = ref<any[]>([]);
const orderVisible = ref(false);
const watchVisible = ref(false);
const importVisible = ref(false);
const importing = ref(false);
const syncing = ref(false);
const watches = ref<any[]>([]);
const compareResult = ref<any[]>([]);
const compareTypeId = ref('');
const compareRegions = ref<number[]>([]);
const trendTypeId = ref('');
const trendRegion = ref<number | undefined>(undefined);
const trendDays = ref(30);
const trendLoaded = ref(false);
const trendChartRef = ref<HTMLElement | null>(null);
let trendChart: echarts.ECharts | null = null;
// 区域字典来自本地 universe 字典（非硬编码数组），下拉支持模糊搜索
const regions = ref<{ id: number; name: string }[]>([]);
const serverOrderStats = ref<any>(null);
const structureId = ref<number | undefined>(undefined);
const structureAccountId = ref<number | undefined>(undefined);
const structureOrders = ref<any[]>([]);
const loadingStructureOrders = ref(false);
const regionTypeOptions = ref<number[]>([]);
const regionTypeId = ref<number | undefined>(undefined);
const detailVisible = ref(false);
const detailTypeId = ref(0);
const detailRegionId = ref(0);

/** 物品模糊搜索：从物品字典 suggest，选中后回填 typeId/typeName */
const typeSuggestions = ref<any[]>([]);
async function queryTypes(q: string) {
  if (!q) { typeSuggestions.value = []; return; }
  typeSuggestions.value = (await universeApi.suggest(q, 10)) as any[];
}
function pickType(item: any, target: { typeName: string; typeId: number }) {
  target.typeName = item.name;
  target.typeId = item.typeId;
}
function pickCompareType(item: any) { compareTypeId.value = String(item.typeId); }
function pickTrendType(item: any) { trendTypeId.value = String(item.typeId); }
const query = reactive({ orgId: undefined as number | undefined, side: undefined as string | undefined });
const orderForm = reactive({ orgId: undefined as number | undefined, typeName: '', typeId: 0, regionId: undefined as number | undefined, side: 'buy', price: 0, volumeRemain: 1, watchPrice: undefined as number | undefined });
const watchForm = reactive({ orgId: undefined as number | undefined, typeName: '', typeId: 0, regionId: undefined as number | undefined, watchPrice: undefined as number | undefined });
const importForm = reactive<{ source: 'character' | 'corporation' | 'all'; orgId?: number; accountId?: number }>({
  source: 'character',
  orgId: undefined,
  accountId: undefined,
});

/** 挂单台账本地兜底统计（服务端 /market/orders/stats 不可用时回退） */
const localOrderStats = computed(() => {
  const rows = orders.value;
  const stats = { total: rows.length, open: 0, closed: 0, cancelled: 0, buy: 0, sell: 0, imported: 0, openValue: 0 };
  for (const o of rows) {
    if (o.state in stats) (stats as any)[o.state] += 1;
    if (o.side === 'buy') stats.buy += 1; else stats.sell += 1;
    if (o.esiOrderId) stats.imported += 1;
    if (o.state === 'open') stats.openValue += Number(o.price || 0) * Number(o.volumeRemain || 0);
  }
  return stats;
});
const orderStats = computed(() => serverOrderStats.value || localOrderStats.value);

onMounted(async () => {
  const [orgs, hierarchy] = await Promise.all([
    orgApi.list({ managedOnly: true, type: 'corporation' }),
    universeApi.hierarchy() as Promise<{ regions: { id: number; name: string }[] }>,
  ]);
  orgOptions.value = orgs.filter((o: any) => o.type === 'corporation');
  regions.value = hierarchy.regions || [];
  // 默认选中字典中的第一个区域（不再写死 10000001）
  const first = regions.value[0]?.id;
  if (first != null) {
    orderForm.regionId = first;
    watchForm.regionId = first;
    trendRegion.value = first;
    if (!compareRegions.value.length) compareRegions.value = [first];
  }
  loadOrders();
  loadWatches();
});

async function loadOrders() {
  loadingOrders.value = true;
  try {
    const params = { ...query, state: undefined };
    const [rows, summary] = await Promise.all([
      marketApi.listOrders(params),
      marketApi.orderStats(params).catch(() => null),
    ]);
    orders.value = rows as any[];
    serverOrderStats.value = summary || null;
  } finally {
    loadingOrders.value = false;
  }
}

async function loadWatches() {
  watches.value = await marketApi.watches();
}

async function doCreateOrder() {
  if (!orderForm.orgId || !orderForm.typeName || !orderForm.price) return ElMessage.warning('请填写必填项');
  const region = regions.value.find((r) => r.id === orderForm.regionId);
  await marketApi.createOrder({ ...orderForm, orgType: 'corporation', regionName: region?.name, volumeTotal: orderForm.volumeRemain, state: 'open' });
  ElMessage.success('挂单已创建');
  orderVisible.value = false;
  loadOrders();
}

async function cancelOrder(row: any) {
  await ElMessageBox.confirm(`确认撤销 ${row.typeName} 的挂单？`, '撤销挂单');
  await marketApi.cancelOrder(row.id, row.orgId);
  ElMessage.success('已撤单');
  loadOrders();
}

async function doSyncPrices() {
  syncing.value = true;
  try {
    const result = await marketApi.syncPrices();
    ElMessage.success(`参考价已同步：${result?.synced ?? 0} 条`);
  } finally {
    syncing.value = false;
  }
}

async function doCompare() {
  if (!compareTypeId.value || !compareRegions.value.length) return ElMessage.warning('请输入 TypeID 并选择区域');
  compareResult.value = await marketApi.compare(Number(compareTypeId.value), compareRegions.value);
}

/** 读取所选区域的 ESI 在售类型，供比价时直接选 TypeID */
async function loadRegionTypes() {
  const regionId = compareRegions.value[0] ?? regions.value[0]?.id;
  if (!regionId) return ElMessage.warning('请先选择对比区域');
  const ids = await marketApi.regionTypes(regionId) as number[];
  regionTypeOptions.value = (ids || []).map(Number).filter((id) => Number.isFinite(id) && id > 0);
  regionTypeId.value = undefined;
  ElMessage.success(`已载入 ${regionTypeOptions.value.length} 个在售类型`);
}
function pickRegionType(id: number | undefined) {
  if (id != null) compareTypeId.value = String(id);
}

/** 建筑市场挂单：只读展示，不写回本地挂单台账 */
async function loadStructureOrders() {
  if (!structureId.value) return ElMessage.warning('请输入建筑 ID');
  loadingStructureOrders.value = true;
  try {
    structureOrders.value = await marketApi.structureOrders(
      structureId.value,
      structureAccountId.value,
    ) as any[];
  } finally {
    loadingStructureOrders.value = false;
  }
}

async function doImport() {
  importing.value = true;
  try {
    const result = await marketApi.importOrders({
      source: importForm.source,
      orgId: importForm.orgId,
      accountId: importForm.accountId,
    }) as any;
    if (result?.skipped) return ElMessage.warning('已有导入任务正在执行，请稍后再试');
    ElMessage.success(`导入完成：扫描 ${result?.scanned ?? 0} 条，新增 ${result?.imported ?? 0} 条，更新 ${result?.updated ?? 0} 条`);
    importVisible.value = false;
    loadOrders();
  } finally {
    importing.value = false;
  }
}

async function loadTrend() {
  if (!trendTypeId.value) return ElMessage.warning('请输入物品 TypeID');
  const series = await marketApi.history({
    regionId: trendRegion.value,
    typeId: Number(trendTypeId.value),
    days: trendDays.value,
  });
  trendLoaded.value = true;
  await nextTick();
  renderTrend(series);
}

function renderTrend(series: any[]) {
  if (!trendChartRef.value) return;
  if (!trendChart) trendChart = echarts.init(trendChartRef.value);
  trendChart.setOption({
    backgroundColor: 'transparent',
    tooltip: { trigger: 'axis', valueFormatter: (v: number) => fmtNumber(v) + ' ISK' },
    legend: { data: ['均价', '最高', '最低'], textStyle: { color: '#7d89a8' } },
    grid: { left: 60, right: 20, top: 40, bottom: 40 },
    xAxis: { type: 'category', data: series.map((s) => s.date), axisLabel: { color: '#7d89a8' } },
    yAxis: { type: 'value', axisLabel: { color: '#7d89a8', formatter: (v: number) => fmtNumber(v) } },
    series: [
      { name: '均价', type: 'line', smooth: true, data: series.map((s) => s.avgPrice), itemStyle: { color: '#409eff' } },
      { name: '最高', type: 'line', smooth: true, data: series.map((s) => s.highest), itemStyle: { color: '#46a758' } },
      { name: '最低', type: 'line', smooth: true, data: series.map((s) => s.lowest), itemStyle: { color: '#e5484d' } },
    ],
  });
}

onUnmounted(() => { trendChart?.dispose(); });

async function doWatch() {
  if (!watchForm.orgId || !watchForm.typeName) return ElMessage.warning('请选择军团并输入物品名');
  const region = regions.value.find((r) => r.id === watchForm.regionId);
  await marketApi.watch({
    orgId: watchForm.orgId,
    typeId: watchForm.typeId,
    typeName: watchForm.typeName,
    regionId: watchForm.regionId,
    regionName: region?.name,
    watchPrice: watchForm.watchPrice,
  });
  ElMessage.success('监控已添加');
  watchVisible.value = false;
  loadWatches();
}

function openDetail(typeId: number, regionId: number, _typeName?: string, _regionName?: string) {
  if (!typeId) return ElMessage.warning('请先选择物品');
  if (!regionId) return ElMessage.warning('请先选择区域');
  detailTypeId.value = Number(typeId);
  detailRegionId.value = Number(regionId);
  detailVisible.value = true;
}
function regionName(id: number) {
  return regions.value.find((r) => r.id === id)?.name || String(id);
}
function orderStatusLabel(s: string) {
  return { open: '挂单中', closed: '已成交', cancelled: '已撤销' }[s] || s;
}
function orderStatusType(s: string) {
  return { open: 'success', closed: 'info', cancelled: 'danger' }[s] || 'info';
}
</script>

<style scoped>
.toolbar { display: flex; justify-content: space-between; align-items: center; margin-bottom: 16px; gap: 12px; flex-wrap: wrap; }
.toolbar-left { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
.toolbar-right { display: flex; gap: 8px; }
.panel { background: #111834; border: 1px solid #1e2942; border-radius: 12px; padding: 16px; }
.dark-table { --el-table-bg-color: transparent; --el-table-tr-bg-color: transparent; --el-table-header-bg-color: #151d3a; --el-table-border-color: #1e2942; --el-table-text-color: #c6cfe8; --el-table-header-text-color: #7d89a8; --el-table-row-hover-bg-color: #16203c; }
.stats-bar { display: flex; flex-wrap: wrap; gap: 16px; margin-bottom: 12px; padding: 8px 12px; background: #111834; border: 1px solid #1e2942; border-radius: 8px; color: #7d89a8; font-size: 12px; }
.stats-bar b { color: #c6cfe8; font-weight: 600; }
.stats-bar .stat-open { color: #409eff; }
.profit { color: #46a758; font-weight: 600; }
.alert-text { color: #e6a23c; }
.muted { color: #5b6780; }
.empty { color: #5b6780; text-align: center; padding: 24px 0; font-size: 13px; }
</style>
