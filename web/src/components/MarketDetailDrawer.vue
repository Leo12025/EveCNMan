<template>
  <el-drawer v-model="visible" direction="rtl" size="560px" :with-header="false" class="market-detail-drawer">
    <div v-loading="loading" class="detail-body">
      <template v-if="detail && detail.visible !== false">
        <div class="detail-head">
          <div>
            <div class="crumb">市场中心 · {{ detail.regionName }}</div>
            <div class="item-name">{{ detail.typeName }}</div>
            <div class="item-meta">
              <span class="tag">Type {{ detail.typeId }}</span>
              <span class="tag">更新于 {{ updatedTime }}</span>
              <span class="tag tax-tag" :title="taxNote">税率 {{ taxPercent }}%</span>
            </div>
          </div>
          <div class="head-actions">
            <el-button :type="favorited ? 'warning' : 'default'" plain circle :title="favorited ? '取消收藏' : '收藏物品'" @click="toggleFavorite">
              <el-icon><Star /></el-icon>
            </el-button>
            <el-button v-if="orgs.length" type="primary" plain circle title="价格提醒" @click="watchDialog = true">
              <el-icon><Bell /></el-icon>
            </el-button>
          </div>
        </div>

        <div class="region-line">
          <el-select :model-value="props.regionId" size="small" filterable style="width: 240px" placeholder="选择区域" @change="onRegionChange">
            <el-option v-for="r in regions" :key="r.id" :label="r.name" :value="r.id" />
          </el-select>
          <el-button size="small" type="primary" plain :loading="loading" @click="load">刷新</el-button>
        </div>

        <div class="metric-grid">
          <div class="metric-card sell">
            <div class="metric-label">最低卖价</div>
            <div class="metric-value">{{ fmt(detail.bestSell) }} <small>ISK</small></div>
            <div class="metric-sub">{{ detail.sellOrders }} 单 · 共 {{ compact(detail.sellVolume) }} 件</div>
          </div>
          <div class="metric-card buy">
            <div class="metric-label">最高买价</div>
            <div class="metric-value">{{ fmt(detail.bestBuy) }} <small>ISK</small></div>
            <div class="metric-sub">{{ detail.buyOrders }} 单 · 共 {{ compact(detail.buyVolume) }} 件</div>
          </div>
          <div class="metric-card mid">
            <div class="metric-label">买卖中间价</div>
            <div class="metric-value">{{ fmt(detail.midPrice) }} <small>ISK</small></div>
            <div class="metric-sub">价差 {{ fmt(detail.spreadPct, 2) }}%</div>
          </div>
          <div class="metric-card profit">
            <div class="metric-label">倒卖利润（税后）</div>
            <div class="metric-value" :class="{ negative: detail.profit < 0 }">{{ detail.profit >= 0 ? '+' : '' }}{{ fmt(detail.profit) }} <small>ISK</small></div>
            <div class="metric-sub">利润率 {{ fmt(detail.profitRatePct, 1) }}% · 价差 {{ fmt(detail.spread) }}</div>
          </div>
          <div class="metric-card volume">
            <div class="metric-label">日均成交（{{ detail.days }} 天）</div>
            <div class="metric-value">{{ compact(detail.dailyVolume) }} <small>件</small></div>
            <div class="metric-sub">近 {{ detail.days }} 天 · 均价 {{ fmt(detail.avgPriceChangePct, 1) }}%</div>
          </div>
          <div class="metric-card global">
            <div class="metric-label">全服均价</div>
            <div class="metric-value">{{ fmt(detail.globalAvg) }} <small>ISK</small></div>
            <div class="metric-sub">{{ fmt(detail.globalAvg) }} ISK</div>
          </div>
        </div>

        <div class="chip-row">
          <span class="chip rating">评级 <b>{{ detail.rating }}</b></span>
          <span class="chip">成交天数 <b>{{ detail.tradeDays }}</b></span>
          <span class="chip">价格波动 <b>{{ fmt(detail.volatilityPct, 1) }}%</b></span>
          <span class="chip">日内振幅 <b>{{ fmt(detail.intradayPct, 1) }}%</b></span>
          <span class="chip">买卖量比 <b>{{ fmt(detail.buySellRatio, 2) }}</b></span>
          <span class="chip">卖单前 5% 均价 <b>{{ fmt(detail.top5SellPrice) }}</b></span>
          <span class="chip">收单前 5% 均价 <b>{{ fmt(detail.top5BuyPrice) }}</b></span>
          <span class="chip">{{ detail.days }} 天中位价 <b>{{ fmt(detail.median30) }}</b></span>
          <span class="chip" :class="{ negative: detail.deviationPct < 0 }">现价偏离 <b>{{ pct(detail.deviationPct) }}</b></span>
        </div>

        <div class="tax-note">{{ taxNote }}</div>
      </template>
      <div v-else-if="!loading" class="empty">暂无可见的市场数据，请检查角色绑定或区域选择。</div>
    </div>

    <el-dialog v-model="watchDialog" title="添加价格提醒" width="420px" append-to-body destroy-on-close>
      <el-form label-width="90px">
        <el-form-item label="军团">
          <el-select v-model="watchOrg" filterable style="width: 100%" placeholder="选择军团">
            <el-option v-for="o in orgs" :key="o.id" :label="o.name" :value="o.id" />
          </el-select>
        </el-form-item>
        <el-form-item label="提醒价">
          <el-input-number v-model="watchPrice" :min="0" :step="1000" style="width: 100%" placeholder="卖价低于该值时提醒" />
        </el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="watchDialog = false">取消</el-button>
        <el-button type="primary" :loading="savingWatch" @click="saveWatch">保存提醒</el-button>
      </template>
    </el-dialog>
  </el-drawer>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { Bell, Star } from '@element-plus/icons-vue';
import { ElMessage } from 'element-plus';
import { marketApi } from '../api';

const props = defineProps<{
  modelValue: boolean;
  typeId: number;
  regionId: number;
  regions: { id: number; name: string }[];
  orgs: { id: number; name: string }[];
}>();
const emit = defineEmits<{
  (e: 'update:modelValue', value: boolean): void;
  (e: 'update:regionId', value: number): void;
}>();

const visible = computed({
  get: () => props.modelValue,
  set: (v: boolean) => emit('update:modelValue', v),
});
const detail = ref<any>(null);
const loading = ref(false);
const favorited = ref(false);
const watchDialog = ref(false);
const watchOrg = ref<number | undefined>(undefined);
const watchPrice = ref<number | undefined>(undefined);
const savingWatch = ref(false);
const FAV_KEY = 'eveman.market.favorites';

const updatedTime = computed(() => detail.value?.updatedAt ? new Date(detail.value.updatedAt).toLocaleTimeString('zh-CN', { hour12: false }) : '—');
const taxPercent = computed(() => fmt((detail.value?.taxRate || 0) * 100, 2));
const taxNote = computed(() => {
  const t = detail.value?.taxEstimate;
  if (!t) return '';
  return `${t.note}（会计学 ${t.accountingLevel ?? 0} 级 / 经纪人关系 ${t.brokerLevel ?? 0} 级 / 声望 ${fmt(t.standing, 1)}，交易税 ${fmt((t.transactionTax || 0) * 100, 2)}% + 经纪人费 ${fmt((t.brokerFee || 0) * 100, 2)}%）`;
});

function fmt(v: any, digits = 2): string {
  const n = Number(v);
  if (!Number.isFinite(n)) return '—';
  return n.toLocaleString('zh-CN', { maximumFractionDigits: digits });
}
function compact(v: any): string {
  const n = Number(v) || 0;
  if (n >= 1e9) return (n / 1e9).toFixed(2) + 'B';
  if (n >= 1e6) return (n / 1e6).toFixed(2) + 'M';
  if (n >= 1e3) return (n / 1e3).toFixed(2) + 'K';
  return fmt(n, 0);
}
function pct(v: any): string {
  const n = Number(v) || 0;
  return (n >= 0 ? '+' : '') + n.toFixed(1) + '%';
}

function readFavorites(): number[] {
  try { return JSON.parse(localStorage.getItem(FAV_KEY) || '[]'); } catch { return []; }
}
function syncFavorite() {
  favorited.value = readFavorites().includes(Number(props.typeId));
}
function toggleFavorite() {
  const list = readFavorites();
  const id = Number(props.typeId);
  const next = list.includes(id) ? list.filter((x) => x !== id) : [...list, id];
  localStorage.setItem(FAV_KEY, JSON.stringify(next));
  syncFavorite();
  ElMessage.success(favorited.value ? '已收藏' : '已取消收藏');
}

async function load() {
  if (!props.typeId || !props.regionId) return;
  loading.value = true;
  try {
    detail.value = await marketApi.detail(props.typeId, props.regionId);
  } catch {
    detail.value = null;
  } finally {
    loading.value = false;
  }
}
function onRegionChange(id: number) {
  emit('update:regionId', id);
}

async function saveWatch() {
  if (!watchOrg.value || !(Number(watchPrice.value) > 0)) {
    ElMessage.warning('请选择军团并填写提醒价');
    return;
  }
  savingWatch.value = true;
  try {
    await marketApi.watch({
      orgId: watchOrg.value,
      typeId: props.typeId,
      typeName: detail.value?.typeName || `物品 #${props.typeId}`,
      regionId: props.regionId,
      regionName: detail.value?.regionName || `区域 #${props.regionId}`,
      watchPrice: watchPrice.value,
    });
    watchDialog.value = false;
    ElMessage.success('价格提醒已添加');
  } finally {
    savingWatch.value = false;
  }
}

watch(() => props.modelValue, (open) => {
  if (open) { syncFavorite(); load(); }
});
watch(() => [props.typeId, props.regionId], () => { if (visible.value) { syncFavorite(); load(); } });
</script>

<style scoped>
.detail-body { padding: 22px 24px 32px; min-height: 100%; background: linear-gradient(180deg, #0d1530, #080d1c 60%); color: #c6cfe8; }
.detail-head { display: flex; justify-content: space-between; align-items: flex-start; gap: 12px; }
.crumb { font-size: 12px; color: #7d89a8; margin-bottom: 6px; }
.item-name { font-size: 24px; font-weight: 700; color: #eef2ff; }
.item-meta { display: flex; gap: 8px; margin-top: 10px; flex-wrap: wrap; }
.tag { font-size: 11px; color: #9aa8cc; background: #16203c; border-radius: 4px; padding: 3px 7px; }
.tax-tag { color: #fbbf24; }
.head-actions { display: flex; gap: 8px; }
.region-line { display: flex; gap: 8px; margin: 20px 0 14px; }
.metric-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; }
.metric-card { background: #111834; border: 1px solid #1e2942; border-radius: 10px; padding: 14px 16px; min-height: 108px; }
.metric-label { font-size: 12px; color: #7d89a8; margin-bottom: 8px; }
.metric-label::before { content: ''; display: inline-block; width: 8px; height: 8px; border-radius: 2px; margin-right: 6px; background: currentColor; }
.metric-card.sell .metric-label::before { background: #f87171; }
.metric-card.buy .metric-label::before { background: #4ade80; }
.metric-card.mid .metric-label::before { background: #60a5fa; }
.metric-card.profit .metric-label::before { background: #fbbf24; }
.metric-card.volume .metric-label::before { background: #818cf8; }
.metric-card.global .metric-label::before { background: #22d3ee; }
.metric-value { font-size: 22px; font-weight: 700; color: #eef2ff; }
.metric-value small { font-size: 12px; font-weight: 400; color: #7d89a8; }
.metric-card.sell .metric-value { color: #f87171; }
.metric-card.buy .metric-value { color: #4ade80; }
.metric-card.mid .metric-value { color: #60a5fa; }
.metric-card.profit .metric-value { color: #fbbf24; }
.metric-card.volume .metric-value { color: #818cf8; }
.metric-card.global .metric-value { color: #22d3ee; }
.metric-value.negative { color: #f87171; }
.metric-sub { font-size: 11px; color: #7d89a8; margin-top: 10px; border-top: 1px solid #1e2942; padding-top: 8px; }
.chip-row { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 18px; }
.chip { font-size: 12px; color: #9aa8cc; background: #16203c; border: 1px solid #253354; border-radius: 999px; padding: 6px 11px; }
.chip b { color: #eef2ff; font-weight: 600; margin-left: 4px; }
.chip.rating b { color: #fbbf24; }
.chip.negative b { color: #f87171; }
.tax-note { margin-top: 18px; font-size: 11px; line-height: 1.6; color: #5b6780; }
.empty { color: #5b6780; text-align: center; padding: 80px 0; font-size: 13px; }
:deep(.el-drawer__body) { padding: 0; }
</style>
