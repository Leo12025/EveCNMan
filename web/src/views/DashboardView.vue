<template>
  <div>
    <div class="toolbar">
      <div class="toolbar-left">
        <span class="update-time">数据更新于 {{ updatedAt || '—' }}</span>
        <el-button size="small" :loading="loading" @click="loadAll">
          <el-icon><refresh /></el-icon>刷新
        </el-button>
      </div>
      <div class="toolbar-right">
        <el-dropdown @command="doExport" split-button size="small" type="primary" plain>
          导出 CSV
          <template #dropdown>
            <el-dropdown-menu>
              <el-dropdown-item command="members">成员列表</el-dropdown-item>
              <el-dropdown-item command="assets">资产清单</el-dropdown-item>
              <el-dropdown-item command="taxes">税单明细</el-dropdown-item>
              <el-dropdown-item command="rankings">排行榜</el-dropdown-item>
            </el-dropdown-menu>
          </template>
        </el-dropdown>
      </div>
    </div>

    <!-- 我的视角：身份 + 待办 -->
    <div class="welcome">
      <div class="welcome-main">
        <div class="welcome-title">{{ greeting }}，{{ displayName }}</div>
        <div class="welcome-sub">{{ identityDesc }} · 当前视角：<b>{{ scopeLabel }}</b></div>
      </div>
      <div class="welcome-todos">
        <div class="todo-chip" :class="{ warn: todos.expired > 0 }">
          <span class="todo-num">{{ todos.expired }}</span><span>Token 过期</span>
        </div>
        <div class="todo-chip" :class="{ warn: todos.noCorp > 0 }">
          <span class="todo-num">{{ todos.noCorp }}</span><span>未军团授权</span>
        </div>
        <div class="todo-chip" :class="{ warn: todos.noRole }">
          <span class="todo-num">{{ todos.noRole ? 1 : 0 }}</span><span>未绑定角色</span>
        </div>
        <el-button size="small" text type="primary" @click="$router.push('/settings')">去处理</el-button>
      </div>
    </div>

    <!-- 核心指标卡 -->
    <div class="stat-grid">
      <div v-for="s in stats" :key="s.key" class="stat-card" @click="$router.push(s.path)">
        <div class="stat-icon" :style="{ background: s.bg }">
          <el-icon><component :is="s.icon" /></el-icon>
        </div>
        <div class="stat-body">
          <div class="stat-label">{{ s.label }}</div>
          <div class="stat-value">{{ s.value }}</div>
          <div v-if="s.delta" class="stat-delta" :class="s.deltaClass">{{ s.delta }}</div>
        </div>
      </div>
    </div>

    <!-- 图表 -->
    <el-row :gutter="16" class="chart-row">
      <el-col :span="10">
        <div class="panel">
          <div class="panel-title">军税收入趋势（近 6 个月）</div>
          <div ref="taxChartRef" class="chart"></div>
        </div>
      </el-col>
      <el-col :span="7">
        <div class="panel">
          <div class="panel-title">成员 SP 分布</div>
          <div ref="spChartRef" class="chart"></div>
        </div>
      </el-col>
      <el-col :span="7">
        <div class="panel">
          <div class="panel-title">活跃度趋势（近 6 个月）</div>
          <div ref="activeChartRef" class="chart"></div>
        </div>
      </el-col>
    </el-row>

    <!-- 排行榜：Tab 化 -->
    <div class="panel">
      <div class="panel-title">排行榜</div>
      <el-tabs v-model="rankTab">
        <el-tab-pane label="SP 排行" name="sp">
          <RankTable :rows="rankings.spRanking" :empty-tip="rankEmptyTip" value-label="SP" value-key="sp" />
        </el-tab-pane>
        <el-tab-pane label="税收贡献" name="tax">
          <RankTable :rows="rankings.taxRanking" :empty-tip="rankEmptyTip" value-label="缴纳 (ISK)" value-key="total" />
        </el-tab-pane>
        <el-tab-pane label="挖矿产量" name="mining">
          <RankTable :rows="rankings.miningRanking" :empty-tip="rankEmptyTip" value-label="矿石量" value-key="quantity" />
        </el-tab-pane>
        <el-tab-pane label="战斗参与" name="kb">
          <RankTable :rows="rankings.kbRanking" :empty-tip="rankEmptyTip" value-label="参战次数" value-key="losses" />
        </el-tab-pane>
      </el-tabs>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, defineComponent, h, onMounted, onUnmounted, reactive, ref } from 'vue';
import { ElButton, ElEmpty } from 'element-plus';
import {
  Aim, Box, Coin, Refresh, User, Wallet,
} from '@element-plus/icons-vue';
import { useRouter } from 'vue-router';
import * as echarts from 'echarts';
import { dashboardApi, authApi } from '../api';
import { fmtNumber } from '../utils/format';
import { useUserStore } from '../stores/user';

const router = useRouter();
const store = useUserStore();

const loading = ref(false);
const updatedAt = ref('');
const rankTab = ref('sp');
const stats = reactive([
  { key: 'members', icon: User, label: '成员总数', value: '0', bg: 'linear-gradient(135deg,#06d6a0,#00b894)', path: '/members', delta: '', deltaClass: '' },
  { key: 'tax', icon: Coin, label: '本月军税', value: '0 ISK', bg: 'linear-gradient(135deg,#ffb703,#fb8500)', path: '/taxes', delta: '', deltaClass: '' },
  { key: 'asset', icon: Box, label: '资产总值', value: '0 ISK', bg: 'linear-gradient(135deg,#ff6b6b,#ee5a24)', path: '/assets', delta: '', deltaClass: '' },
  { key: 'bound', icon: Wallet, label: '绑定角色', value: '0', bg: 'linear-gradient(135deg,#8ecae6,#219ebc)', path: '/settings', delta: '', deltaClass: '' },
]);
const rankings = reactive({ taxRanking: [] as any[], spRanking: [] as any[], miningRanking: [] as any[], kbRanking: [] as any[] });
const todos = reactive({ expired: 0, noCorp: 0, noRole: false });

const isAdmin = computed(() => store.isPlatformPrivileged);
const scopeLabel = computed(() => (isAdmin.value ? '全平台' : '我的组织'));
const displayName = computed(() => (store.user?.username || '').replace(/^eve:/, '') || '用户');
const identityDesc = computed(() =>
  store.user?.kind === 'eve' ? 'EVE 角色身份' : store.user?.kind === 'platform' ? '平台账号' : '当前身份',
);
const greeting = computed(() => {
  const h = new Date().getHours();
  if (h < 6) return '夜深了';
  if (h < 12) return '早上好';
  if (h < 18) return '下午好';
  return '晚上好';
});
const rankEmptyTip = computed(() =>
  isAdmin.value ? '暂无数据，请先同步组织数据' : '暂无数据，请在个人设置绑定角色并完成军团授权后同步',
);

// 排行表组件（含空数据引导 + 角色下钻）
const RankTable = defineComponent({
  props: { rows: { type: Array, default: () => [] }, emptyTip: { type: String, default: '' }, valueLabel: { type: String, default: '数值' }, valueKey: { type: String, required: true } },
  setup(props) {
    return () =>
      props.rows.length
        ? h('el-table', { data: props.rows, size: 'small', class: 'dark-table' }, {
            default: () => [
              h('el-table-column', { label: '#', width: 56, prop: 'rank' }),
              h('el-table-column', { label: '角色', minWidth: 160 }, {
                default: (scope: any) => {
                  const row = scope?.row;
                  return row
                    ? h('a', {
                      class: 'char-link',
                      onClick: () => router.push(`/characters/${row.characterId}`),
                    }, row.characterName)
                    : null;
                },
              }),
              h('el-table-column', { label: props.valueLabel, align: 'right' }, {
                default: (scope: any) => {
                  const row = scope?.row;
                  return row ? h('span', fmtNumber(row[props.valueKey])) : null;
                },
              }),
            ],
          })
        : h(ElEmpty, { description: props.emptyTip, imageSize: 60 }, {
            footer: () => h(ElButton, { size: 'small', type: 'primary', onClick: () => router.push('/settings') }, () => '去个人设置'),
          });
  },
});

const taxChartRef = ref<HTMLElement>();
const spChartRef = ref<HTMLElement>();
const activeChartRef = ref<HTMLElement>();
let taxChart: echarts.ECharts | null = null;
let spChart: echarts.ECharts | null = null;
let activeChart: echarts.ECharts | null = null;

onMounted(async () => {
  await loadAll();
  window.addEventListener('resize', onResize);
});
onUnmounted(() => {
  window.removeEventListener('resize', onResize);
  taxChart?.dispose();
  spChart?.dispose();
  activeChart?.dispose();
});

async function loadAll() {
  loading.value = true;
  try {
    const [overview, charts, rank] = await Promise.all([
      dashboardApi.overview(),
      dashboardApi.charts(),
      dashboardApi.rankings(),
    ]);
    stats[0].value = String(overview.members);
    stats[1].value = fmtNumber(overview.monthTax) + ' ISK';
    stats[2].value = fmtNumber(overview.totalAssetValue) + ' ISK';
    stats[3].value = String(overview.boundAccounts);

    // 军税环比
    const prev = Number(overview.prevMonthTax || 0);
    const cur = Number(overview.monthTax || 0);
    if (prev > 0) {
      const pct = ((cur - prev) / prev) * 100;
      stats[1].delta = `${pct >= 0 ? '↑' : '↓'} ${Math.abs(pct).toFixed(1)}% 较上月`;
      stats[1].deltaClass = pct >= 0 ? 'up' : 'down';
    } else {
      stats[1].delta = cur > 0 ? '上月无数据' : '';
      stats[1].deltaClass = '';
    }

    Object.assign(rankings, rank);
    updatedAt.value = new Date().toLocaleTimeString();

    renderTaxChart(charts.taxTrend);
    renderSpChart(charts.spDistribution);
    renderActiveChart(charts.activeTrend);
    await loadTodos();
  } finally {
    loading.value = false;
  }
}

async function loadTodos() {
  try {
    const accounts: any[] = await authApi.accounts();
    todos.expired = accounts.filter((a) => a.tokenExpired).length;
    todos.noCorp = accounts.filter((a) => !a.auth?.corp).length;
    todos.noRole = accounts.length === 0;
  } catch {
    todos.noRole = true;
  }
}

function renderTaxChart(trend: any) {
  if (!taxChartRef.value) return;
  taxChart ??= echarts.init(taxChartRef.value);
  taxChart.setOption({
    backgroundColor: 'transparent',
    tooltip: { trigger: 'axis', valueFormatter: (v: number) => fmtNumber(v) + ' ISK' },
    legend: { textStyle: { color: '#9aa5c1' }, top: 0 },
    grid: { left: 48, right: 16, top: 32, bottom: 24 },
    xAxis: { type: 'category', data: trend.months, axisLine: { lineStyle: { color: '#2a3550' } }, axisLabel: { color: '#7d89a8' } },
    yAxis: {
      type: 'value',
      axisLabel: { color: '#7d89a8', formatter: (v: number) => fmtNumber(v) },
      splitLine: { lineStyle: { color: '#1a2340' } },
    },
    series: (trend.series || []).map((s: any) => ({
      name: s.name,
      type: 'line',
      smooth: true,
      data: s.data,
      areaStyle: { opacity: 0.12 },
      lineStyle: { width: 2 },
    })),
  }, true);
}

function renderSpChart(dist: any[]) {
  if (!spChartRef.value) return;
  spChart ??= echarts.init(spChartRef.value);
  spChart.setOption({
    backgroundColor: 'transparent',
    tooltip: { trigger: 'item' },
    series: [
      {
        type: 'pie',
        radius: ['42%', '68%'],
        center: ['50%', '52%'],
        itemStyle: { borderRadius: 6, borderColor: '#0d1226', borderWidth: 2 },
        label: { color: '#c6cfe8', fontSize: 11 },
        data: (dist || []).map((d) => ({ name: d.bucket, value: d.count })),
      },
    ],
  }, true);
}

function renderActiveChart(trend: any[]) {
  if (!activeChartRef.value) return;
  activeChart ??= echarts.init(activeChartRef.value);
  activeChart.setOption({
    backgroundColor: 'transparent',
    tooltip: { trigger: 'axis' },
    grid: { left: 36, right: 12, top: 16, bottom: 24 },
    xAxis: { type: 'category', data: (trend || []).map((d) => d.month), axisLabel: { color: '#7d89a8' }, axisLine: { lineStyle: { color: '#2a3550' } } },
    yAxis: { type: 'value', axisLabel: { color: '#7d89a8' }, splitLine: { lineStyle: { color: '#1a2340' } } },
    series: [{
      type: 'bar',
      data: (trend || []).map((d) => d.count),
      itemStyle: { color: '#5b8cff', borderRadius: [4, 4, 0, 0] },
      barWidth: '50%',
    }],
  }, true);
}

async function doExport(type: string) {
  try {
    const res = await dashboardApi.export(type);
    const blob = new Blob([res as any], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${type}-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  } catch {
    // 错误由 api 拦截器提示
  }
}

function onResize() {
  taxChart?.resize();
  spChart?.resize();
  activeChart?.resize();
}
</script>

<style scoped>
.toolbar { display: flex; justify-content: space-between; align-items: center; margin-bottom: 16px; }
.toolbar-left, .toolbar-right { display: flex; align-items: center; gap: 10px; }
.update-time { font-size: 12px; color: #5b6780; }
.welcome {
  display: flex; align-items: center; justify-content: space-between; gap: 20px;
  background: linear-gradient(100deg, #131c3c, #0f1630);
  border: 1px solid #26345a; border-radius: 12px; padding: 16px 20px; margin-bottom: 16px;
}
.welcome-title { font-size: 17px; font-weight: 600; color: #eef2ff; }
.welcome-sub { font-size: 12px; color: #7d89a8; margin-top: 6px; }
.welcome-sub b { color: #8fa8ff; }
.welcome-todos { display: flex; align-items: center; gap: 10px; }
.todo-chip {
  display: flex; flex-direction: column; align-items: center; min-width: 70px;
  padding: 8px 10px; background: #0f1630; border: 1px solid #1e2942; border-radius: 8px;
  font-size: 11px; color: #7d89a8;
}
.todo-chip.warn { border-color: #7a4a1e; color: #e8a23d; }
.todo-num { font-size: 18px; font-weight: 700; color: #c6cfe8; }
.todo-chip.warn .todo-num { color: #e8a23d; }
.stat-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(200px, 1fr)); gap: 16px; margin-bottom: 16px; }
.stat-card {
  display: flex; align-items: center; gap: 14px; padding: 18px;
  background: #111834; border: 1px solid #1e2942; border-radius: 12px; cursor: pointer; transition: all 0.2s;
}
.stat-card:hover { border-color: var(--brand-blue); transform: translateY(-2px); }
.stat-icon { width: 46px; height: 46px; border-radius: 10px; display: flex; align-items: center; justify-content: center; font-size: 20px; color: #fff; flex-shrink: 0; }
.stat-body { min-width: 0; }
.stat-label { font-size: 12px; color: #7d89a8; }
.stat-value { font-size: 20px; font-weight: 700; color: #eef2ff; white-space: nowrap; }
.stat-delta { font-size: 11px; margin-top: 2px; }
.stat-delta.up { color: #67c23a; }
.stat-delta.down { color: #f56c6c; }
.chart-row { margin-bottom: 16px; }
.panel { background: #111834; border: 1px solid #1e2942; border-radius: 12px; padding: 16px; margin-bottom: 16px; }
.panel-title { font-size: 14px; font-weight: 600; color: #c6cfe8; margin-bottom: 12px; }
.chart { height: 260px; }
.char-link { color: #8fa8ff; cursor: pointer; text-decoration: none; }
.char-link:hover { text-decoration: underline; }
.dark-table { --el-table-bg-color: transparent; --el-table-tr-bg-color: transparent; --el-table-header-bg-color: #151d3a; --el-table-border-color: #1e2942; --el-table-text-color: #c6cfe8; --el-table-header-text-color: #7d89a8; --el-table-row-hover-bg-color: #16203c; }
</style>
