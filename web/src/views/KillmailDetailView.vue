<template>
  <div class="km-page" v-loading="loading">
    <div class="km-header">
      <div class="km-title">
        <span>{{ detail?.victimShipName || '未知舰船' }}</span>
        <span class="km-title-sep">·</span>
        <span class="km-title-sub">击杀详情</span>
        <el-tag v-if="isNpc" size="small" type="info" effect="plain">NPC</el-tag>
      </div>
      <div class="km-actions">
        <el-dropdown trigger="click" @command="onShareCommand">
          <el-button size="small" text class="km-action-btn">
            <el-icon><Link /></el-icon><span>在游戏里打开</span>
          </el-button>
          <template #dropdown>
            <el-dropdown-menu>
              <el-dropdown-item command="copyLink">复制击杀分享链接</el-dropdown-item>
              <el-dropdown-item command="copyId">复制 Killmail ID</el-dropdown-item>
              <el-dropdown-item command="killboard">前往国服击杀榜</el-dropdown-item>
              <el-dropdown-item divided disabled>游戏客户端不支持直接跳转指定击杀邮件</el-dropdown-item>
            </el-dropdown-menu>
          </template>
        </el-dropdown>
        <el-button size="small" text class="km-action-btn" @click="copyShareLink" title="复制分享链接">
          <el-icon><Share /></el-icon>
        </el-button>
        <el-button size="small" text class="km-action-btn" @click="goBack" title="返回">
          <el-icon><Close /></el-icon>
        </el-button>
      </div>
    </div>

    <div v-if="detail" class="km-body">
      <div class="km-left">
        <div class="victim-card">
          <div class="victim-top">
            <div class="ship-thumb">
              <EveImage v-if="detail.victimShipTypeId" category="types" :id="detail.victimShipTypeId" variation="render" :size="96" />
            </div>
            <div class="victim-identity">
              <div class="victim-name-row">
                <EveImage category="characters" :id="detail.victimCharacterId" variation="portrait" :size="48" round />
                <div>
                  <div class="victim-name">{{ detail.victimCharacterName || detail.victimCorporationName || '未知角色' }}</div>
                  <div class="victim-corp">
                    <EveImage v-if="detail.victimCorporationId" category="corporations" :id="detail.victimCorporationId" variation="logo" :size="16" round />
                    <span>{{ detail.victimCorporationName || '—' }}</span>
                    <template v-if="detail.victimAllianceId">
                      <span class="dot">·</span>
                      <EveImage category="alliances" :id="detail.victimAllianceId" variation="logo" :size="16" round />
                      <span>{{ detail.victimAllianceName || '' }}</span>
                    </template>
                  </div>
                </div>
              </div>
              <div class="victim-meta">
                <div><span class="meta-label">舰船</span><span class="meta-value">{{ detail.victimShipName || '—' }}</span></div>
                <div><span class="meta-label">类型</span><span class="meta-value">#{{ detail.victimShipTypeId || '—' }}</span></div>
              </div>
            </div>
          </div>

          <a class="external-link" :href="detail.externalLinks?.killboard" target="_blank" rel="noopener">
            在国服击杀榜查看 <span>↗</span>
          </a>

          <div class="time-block">
            <div class="time-label">时间</div>
            <div class="time-row">
              <span class="time-value">{{ fmtZoned(detail.killTime, 'Asia/Shanghai') }}</span>
              <span class="tz-tag">UTC+8</span>
            </div>
            <div class="time-row">
              <span class="time-value muted">{{ fmtZoned(detail.killTime, 'UTC') }}</span>
              <span class="tz-tag">UTC</span>
            </div>
          </div>
        </div>

        <div class="ship-showcase">
          <div class="ship-ring">
            <div class="ship-ring-inner">
              <EveImage v-if="detail.victimShipTypeId" category="types" :id="detail.victimShipTypeId" variation="render" :size="420" :alt="detail.victimShipName" />
              <div v-else class="ship-placeholder">无舰船渲染</div>
            </div>
          </div>
        </div>
      </div>

      <div class="km-right">
        <div class="value-block">
          <div class="total-label">总价值</div>
          <div class="total-value">{{ fmtIsk(detail.totalValue) }} <span class="isk-unit">ISK</span></div>
          <div class="value-split">
            <span class="drop">掉落 {{ fmtNumber(detail.droppedValue) }}</span>
            <span class="destroy">摧毁 {{ fmtNumber(detail.destroyedValue) }}</span>
          </div>
          <div v-if="detail.valuationSource === 'fallback'" class="valuation-note">
            实时挂单暂不可用，已回退到全市场均价估值
          </div>
        </div>

        <div class="location-row">
          <div class="location-main">
            <div class="location-title">
              地点
              <span class="sys-name">{{ detail.solarSystemName || `星系 #${detail.solarSystemId}` }}</span>
              <span :class="['sec', secClass(detail.securityStatus)]">{{ formatSec(detail.securityStatus) }}</span>
            </div>
            <div v-if="detail.nearestCelestial" class="location-sub">
              距 {{ detail.nearestCelestial.name }}: {{ fmtNumber(detail.nearestCelestial.distanceKm) }} km
            </div>
            <div class="location-sub">
              伤害 {{ fmtNumber(detail.damageTaken || detail.victimDamageTaken) }} · {{ detail.attackerCount }} 名攻击者
            </div>
          </div>
          <div class="market-box">
            <el-select v-model="marketId" size="small" class="market-select" @change="loadDetail">
              <el-option v-for="m in detail.marketOptions || []" :key="m.id" :label="m.label" :value="m.id" />
            </el-select>
            <div class="market-prices">
              <div><span class="p-label">最低卖价</span><span class="p-val sell">{{ fmtNumber(shipQuote.minSell) }}</span></div>
              <div><span class="p-label">最高收价</span><span class="p-val buy">{{ fmtNumber(shipQuote.maxBuy) }}</span></div>
            </div>
            <div class="market-caption">{{ (detail.market?.label || '').split(' · ')[0] }} 卖价估值</div>
          </div>
        </div>

        <div class="fitting-cta">
          <el-button size="small" type="primary" @click="goFitting">去装配页查看</el-button>
        </div>

        <el-tabs v-model="activeTab" class="km-tabs">
          <el-tab-pane name="items">
            <template #label>装配与物品 <span class="tab-count">({{ detail.items?.length || 0 }})</span></template>
            <div class="items-toolbar">
              <div class="group-chips">
                <el-button
                  v-for="g in detail.itemGroups || []"
                  :key="g.group"
                  size="small"
                  :type="activeGroup === g.group ? 'primary' : 'default'"
                  plain
                  @click="activeGroup = activeGroup === g.group ? '' : g.group"
                >
                  {{ g.group }} {{ g.count }}
                </el-button>
              </div>
              <el-input v-model="itemQuery" size="small" clearable placeholder="搜索物品" style="width: 180px" />
            </div>
            <div v-for="g in visibleGroups" :key="g.group" class="item-section">
              <div class="section-head">
                <span>{{ g.group }}</span>
                <span class="section-sub">{{ fmtNumber(g.quantity) }} 件 · {{ fmtIsk(g.sellValue) }}</span>
              </div>
              <el-table :data="itemsOfGroup(g.group)" size="small" class="km-table">
                <el-table-column label="物品" min-width="200">
                  <template #default="{ row }">
                    <div class="item-name-cell">
                      <EveImage category="types" :id="row.itemTypeId" variation="icon" :size="28" />
                      <span>{{ row.name }}</span>
                    </div>
                  </template>
                </el-table-column>
                <el-table-column label="掉落" width="78" align="right">
                  <template #default="{ row }"><span :class="{ green: row.quantityDropped > 0 }">{{ row.quantityDropped || 0 }}</span></template>
                </el-table-column>
                <el-table-column label="摧毁" width="78" align="right">
                  <template #default="{ row }"><span :class="{ red: row.quantityDestroyed > 0 }">{{ row.quantityDestroyed || 0 }}</span></template>
                </el-table-column>
                <el-table-column label="最低卖价" width="120" align="right">
                  <template #default="{ row }">{{ fmtNumber(row.minSell) }}</template>
                </el-table-column>
                <el-table-column label="最高收价" width="120" align="right">
                  <template #default="{ row }">{{ fmtNumber(row.maxBuy) }}</template>
                </el-table-column>
                <el-table-column label="卖价估值" width="130" align="right">
                  <template #default="{ row }">{{ fmtNumber(row.sellValue) }}</template>
                </el-table-column>
                <template #empty><div class="empty">无物品明细</div></template>
              </el-table>
            </div>
            <div v-if="!visibleGroups.length" class="empty">暂无符合条件的物品</div>
          </el-tab-pane>

          <el-tab-pane name="attackers">
            <template #label>攻击者 <span class="tab-count">({{ detail.rawAttackers?.length || 0 }})</span></template>
            <el-table :data="detail.rawAttackers || []" size="small" class="km-table">
              <el-table-column label="角色" min-width="180">
                <template #default="{ row }">
                  <div class="item-name-cell">
                    <EveImage category="characters" :id="row.character_id" variation="portrait" :size="28" round />
                    <span>{{ row.character_name || `#${row.character_id}` }}</span>
                  </div>
                </template>
              </el-table-column>
              <el-table-column label="军团" min-width="140">
                <template #default="{ row }">{{ row.corporation_name || (row.corporation_id ? `#${row.corporation_id}` : '—') }}</template>
              </el-table-column>
              <el-table-column label="攻击舰船" min-width="140">
                <template #default="{ row }">{{ row.shipTypeName || (row.ship_type_id ? `#${row.ship_type_id}` : '—') }}</template>
              </el-table-column>
              <el-table-column label="武器" min-width="140">
                <template #default="{ row }">{{ row.weaponTypeName || (row.weapon_type_id ? `#${row.weapon_type_id}` : '—') }}</template>
              </el-table-column>
              <el-table-column label="伤害" width="90" align="right">
                <template #default="{ row }">{{ fmtNumber(row.damage_done) }}</template>
              </el-table-column>
              <el-table-column label="终结" width="70" align="center">
                <template #default="{ row }">
                  <el-tag v-if="row.final_blow" size="small" type="danger" effect="dark">是</el-tag>
                  <span v-else>—</span>
                </template>
              </el-table-column>
              <template #empty><div class="empty">无攻击者记录</div></template>
            </el-table>
          </el-tab-pane>

          <el-tab-pane name="related">
            <template #label>相关击杀 <span class="tab-count">({{ detail.related?.length || 0 }})</span></template>
            <el-table :data="detail.related || []" size="small" class="km-table" @row-click="openRelated">
              <el-table-column label="时间" width="150">
                <template #default="{ row }">{{ fmtZoned(row.killTime, 'Asia/Shanghai').slice(5) }}</template>
              </el-table-column>
              <el-table-column label="星系" min-width="110">
                <template #default="{ row }">{{ row.solarSystemName || `#${row.solarSystemId}` }}</template>
              </el-table-column>
              <el-table-column label="被害方" min-width="140">
                <template #default="{ row }">{{ row.victimCharacterName || '—' }}</template>
              </el-table-column>
              <el-table-column label="舰船" min-width="120">
                <template #default="{ row }">{{ row.victimShipName || '—' }}</template>
              </el-table-column>
              <el-table-column label="估值" width="110" align="right">
                <template #default="{ row }">{{ fmtNumber(row.victimValue) }}</template>
              </el-table-column>
              <el-table-column label="最终击杀" min-width="140">
                <template #default="{ row }">{{ row.finalAttackerCharacterName || '—' }}</template>
              </el-table-column>
              <template #empty><div class="empty">暂无相关击杀</div></template>
            </el-table>
          </el-tab-pane>
        </el-tabs>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { ElMessage } from 'element-plus';
import { Close, Link, Share } from '@element-plus/icons-vue';
import { killmailApi } from '../api';
import { fmtIsk, fmtNumber } from '../utils/format';
import EveImage from '../components/EveImage.vue';

const route = useRoute();
const router = useRouter();
const loading = ref(false);
const detail = ref<any>(null);
const marketId = ref('jita');
const activeTab = ref('items');
const activeGroup = ref('');
const itemQuery = ref('');

const killmailId = computed(() => Number(route.params.id) || 0);
const isNpc = computed(() => !detail.value?.victimCharacterId);
const shipQuote = computed(() => detail.value?.quotes?.[detail.value?.victimShipTypeId]
  || detail.value?.items?.find((i: any) => i.itemTypeId === detail.value?.victimShipTypeId)
  || { minSell: 0, maxBuy: 0 });

const visibleGroups = computed(() => {
  const groups = detail.value?.itemGroups || [];
  const q = itemQuery.value.trim().toLowerCase();
  if (!q) return groups;
  return groups.map((g: any) => ({
    ...g,
    items: (detail.value?.items || []).filter((i: any) => i.group === g.group && String(i.name || '').toLowerCase().includes(q)),
  })).filter((g: any) => g.items.length);
});

function itemsOfGroup(group: string) {
  const q = itemQuery.value.trim().toLowerCase();
  return (detail.value?.items || []).filter((i: any) =>
    i.group === group && (!q || String(i.name || '').toLowerCase().includes(q)));
}

function fmtZoned(d: string | Date | null | undefined, timeZone: string): string {
  if (!d) return '-';
  const date = new Date(d);
  if (isNaN(date.getTime())) return '-';
  const parts = new Intl.DateTimeFormat('zh-CN', {
    timeZone, year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
  }).formatToParts(date);
  const get = (t: string) => parts.find((p) => p.type === t)?.value || '00';
  return `${get('year')}-${get('month')}-${get('day')} ${get('hour')}:${get('minute')}:${get('second')}`;
}

function formatSec(v: number | null | undefined): string {
  if (v == null || !Number.isFinite(Number(v))) return '';
  return Number(v).toFixed(3);
}

function secClass(v: number | null | undefined): string {
  if (v == null) return '';
  return Number(v) > 0 ? 'sec-high' : Number(v) < 0 ? 'sec-low' : 'sec-mid';
}

async function loadDetail() {
  if (!killmailId.value) return;
  loading.value = true;
  try {
    detail.value = await killmailApi.detail(killmailId.value, marketId.value);
    const available = (detail.value.marketOptions || []).map((o: any) => o.id);
    if (!available.includes(marketId.value) && available.length) {
      marketId.value = available[0];
      detail.value = await killmailApi.detail(killmailId.value, marketId.value);
    }
  } finally {
    loading.value = false;
  }
}

async function copyText(text: string, message: string) {
  try {
    await navigator.clipboard.writeText(text);
    ElMessage.success(message);
  } catch {
    ElMessage.warning('浏览器不允许自动复制，请手动复制地址栏链接');
  }
}

function shareLink(): string {
  return `${location.origin}${location.pathname}#/killmails/${killmailId.value}`;
}

function copyShareLink() {
  void copyText(shareLink(), '已复制击杀详情链接');
}

function openKillboard() {
  const url = detail.value?.externalLinks?.killboard || `https://kb.ceve-market.org/kill/${killmailId.value}/`;
  window.open(url, '_blank', 'noopener');
}

function onShareCommand(cmd: string) {
  if (cmd === 'copyLink') copyShareLink();
  else if (cmd === 'copyId') void copyText(String(killmailId.value), '已复制 Killmail ID');
  else if (cmd === 'killboard') openKillboard();
}

function goFitting() {
  void router.push({ path: '/fitting-lab', query: { killmail: String(killmailId.value) } });
}

function openRelated(row: any) {
  if (row?.killmailId) void router.push(`/killmails/${row.killmailId}`);
}

function goBack() {
  if (window.history.length > 1) router.back();
  else void router.push('/killboard');
}

onMounted(loadDetail);
watch(killmailId, () => {
  activeTab.value = 'items';
  activeGroup.value = '';
  itemQuery.value = '';
  void loadDetail();
});
</script>

<style scoped>
.km-page {
  display: flex;
  flex-direction: column;
  gap: 12px;
  min-height: 100%;
}
.km-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 12px 18px;
  background: rgba(18, 26, 48, 0.85);
  border: 1px solid rgba(255, 255, 255, 0.06);
  border-radius: 12px;
}
.km-title { display: flex; align-items: center; gap: 8px; font-size: 16px; font-weight: 700; color: #e6ecff; }
.km-title-sep, .km-title-sub { color: #8e9ab8; font-weight: 500; }
.km-actions { display: flex; align-items: center; gap: 6px; }
.km-action-btn { color: #a9b6d6; }

.km-body {
  display: grid;
  grid-template-columns: minmax(320px, 40%) minmax(480px, 60%);
  gap: 16px;
  align-items: start;
}
.km-left, .km-right {
  display: flex;
  flex-direction: column;
  gap: 14px;
  min-width: 0;
}
.victim-card, .location-row, .fitting-cta, .km-tabs {
  background: rgba(18, 26, 48, 0.75);
  border: 1px solid rgba(255, 255, 255, 0.06);
  border-radius: 12px;
  padding: 16px;
}
.victim-top { display: flex; gap: 14px; align-items: flex-start; }
.ship-thumb {
  width: 96px; height: 96px; flex-shrink: 0;
  display: flex; align-items: center; justify-content: center;
  background: radial-gradient(circle at 50% 45%, rgba(160, 90, 110, 0.35), rgba(25, 20, 36, 0.9));
  border-radius: 8px;
}
.victim-identity { flex: 1; min-width: 0; }
.victim-name-row { display: flex; gap: 10px; align-items: center; }
.victim-name { font-size: 16px; font-weight: 700; color: #e6ecff; }
.victim-corp { display: flex; align-items: center; gap: 5px; color: #9fb0d9; font-size: 12px; margin-top: 3px; }
.victim-corp .dot { color: #4c5878; }
.victim-meta { margin-top: 12px; display: flex; flex-direction: column; gap: 4px; font-size: 12px; }
.meta-label { color: #7f8bad; margin-right: 10px; }
.meta-value { color: #d6e0fb; }
.external-link { display: inline-block; margin-top: 12px; color: #6cb8ff; font-size: 12px; text-decoration: none; }
.external-link:hover { text-decoration: underline; }
.time-block { margin-top: 14px; padding-top: 12px; border-top: 1px solid rgba(255, 255, 255, 0.06); }
.time-label { color: #7f8bad; font-size: 12px; margin-bottom: 6px; }
.time-row { display: flex; align-items: center; gap: 8px; font-size: 12px; margin-bottom: 4px; }
.time-value { color: #e6ecff; }
.time-value.muted { color: #8e9ab8; }
.tz-tag { padding: 1px 5px; background: rgba(255,255,255,0.08); border-radius: 4px; color: #a9b6d6; font-size: 10px; }

.ship-showcase { display: flex; justify-content: center; padding: 20px 0; }
.ship-ring {
  width: min(100%, 420px); aspect-ratio: 1; border-radius: 50%;
  padding: 10px; background: #0c1020;
  border: 3px solid #f0f3ff; box-shadow: 0 0 0 6px #141a2e, 0 16px 50px rgba(0,0,0,.45);
}
.ship-ring-inner {
  width: 100%; height: 100%; border-radius: 50%;
  display: flex; align-items: center; justify-content: center; overflow: hidden;
  background: radial-gradient(circle at 50% 60%, #b06a76 0%, #6d3b49 45%, #241824 100%);
}
.ship-placeholder { color: #8e9ab8; font-size: 13px; }

.value-block { padding: 6px 2px 0; }
.total-label { color: #8e9ab8; font-size: 12px; }
.total-value { font-size: 30px; font-weight: 800; color: #eef2ff; margin-top: 2px; }
.isk-unit { font-size: 14px; font-weight: 600; color: #8e9ab8; }
.value-split { display: flex; gap: 18px; margin-top: 4px; font-size: 13px; font-weight: 600; }
.value-split .drop { color: #59d98f; }
.value-split .destroy { color: #ff7b7b; }
.valuation-note { margin-top: 6px; font-size: 11px; color: #d9a45b; }

.location-row { display: flex; gap: 20px; justify-content: space-between; align-items: flex-start; }
.location-main { flex: 1; min-width: 0; }
.location-title { display: flex; align-items: center; gap: 8px; font-size: 12px; color: #8e9ab8; }
.sys-name { color: #e6ecff; font-size: 14px; font-weight: 600; }
.sec { font-size: 12px; font-weight: 700; }
.sec-high { color: #6a9cff; }
.sec-low { color: #ff6b6b; }
.sec-mid { color: #e3c566; }
.location-sub { color: #a9b6d6; font-size: 12px; margin-top: 6px; }
.market-box { width: 240px; flex-shrink: 0; text-align: right; }
.market-select { width: 100%; margin-bottom: 8px; }
.market-prices { display: flex; flex-direction: column; gap: 3px; font-size: 12px; }
.p-label { color: #7f8bad; margin-right: 10px; }
.p-val.sell { color: #59d98f; font-weight: 600; }
.p-val.buy { color: #e6ecff; font-weight: 600; }
.market-caption { color: #7f8bad; font-size: 11px; margin-top: 6px; }
.fitting-cta { display: flex; justify-content: flex-end; padding: 10px 16px; }

.km-tabs :deep(.el-tabs__header) { margin-bottom: 12px; }
.tab-count { color: #7f8bad; font-size: 12px; font-weight: 400; }
.items-toolbar { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; justify-content: space-between; margin-bottom: 12px; }
.group-chips { display: flex; flex-wrap: wrap; gap: 6px; }
.item-section { margin-bottom: 16px; }
.section-head {
  display: flex; justify-content: space-between; align-items: center;
  padding: 8px 12px; background: rgba(255,255,255,0.04); border-radius: 8px 8px 0 0;
  color: #e6ecff; font-size: 13px; font-weight: 600;
}
.section-sub { color: #8e9ab8; font-size: 11px; font-weight: 400; }
.km-table :deep(.el-table__body-wrapper) { overflow-x: auto; }
.item-name-cell { display: flex; align-items: center; gap: 8px; }
.green { color: #59d98f; }
.red { color: #ff7b7b; }
.empty { padding: 24px; text-align: center; color: #7f8bad; font-size: 13px; }

@media (max-width: 1100px) {
  .km-body { grid-template-columns: 1fr; }
  .location-row { flex-direction: column; }
  .market-box { width: 100%; text-align: left; }
}
</style>
