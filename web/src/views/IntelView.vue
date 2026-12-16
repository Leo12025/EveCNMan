<template>
  <div>
    <div class="toolbar">
      <div>
        <div class="page-title">情报中心</div>
        <div class="page-sub">基于最新 ESI 扩展同步的数据浏览器与组合洞察；数据随角色/组织同步自动更新。</div>
      </div>
      <div style="display: flex; gap: 8px">
        <el-button size="small" :loading="syncing" @click="syncPublic">同步公开情报</el-button>
        <el-button size="small" :loading="backfilling" @click="backfill">回填历史数据</el-button>
        <el-button size="small" :loading="loading" @click="loadAll">
          <el-icon><refresh /></el-icon>刷新
        </el-button>
      </div>
    </div>

    <el-row :gutter="16" class="overview-row">
      <el-col v-for="d in domains" :key="d.id" :span="6">
        <div class="domain-card" :class="{ active: activeDomain === d.id }" @click="selectDomain(d.id)">
          <div class="domain-icon">{{ d.icon }}</div>
          <div>
            <div class="domain-name">{{ d.name }}</div>
            <div class="domain-count">{{ stats[d.id] || 0 }} 条</div>
          </div>
        </div>
      </el-col>
    </el-row>

    <el-tabs v-model="activeTab">
      <el-tab-pane label="数据浏览" name="records">
        <div class="panel">
          <div class="panel-header">
            <div>
              <div class="panel-title">{{ currentDomain?.name || '全部领域' }}</div>
              <div class="hint">{{ currentDomain?.desc || '跨领域 ESI 数据，按角色可见范围展示' }}</div>
            </div>
            <el-input v-model="search" size="small" placeholder="搜索标题/角色" clearable style="width: 220px" @keyup.enter="loadRecords" />
          </div>
          <el-table :data="rows" size="small" class="dark-table" style="width: 100%" v-loading="loading">
            <el-table-column label="时间" width="150">
              <template #default="{ row }">{{ (row.occurredAt || row.displayAt) ? fmtDate(row.occurredAt || row.displayAt) : '—' }}</template>
            </el-table-column>
            <el-table-column label="归属" width="130" prop="ownerName" />
            <el-table-column label="标题/内容" min-width="180" prop="title" show-overflow-tooltip />
            <el-table-column label="关联对象" width="140">
              <template #default="{ row }">{{ row.relatedName || (row.relatedId != null ? '#' + row.relatedId : '—') }}</template>
            </el-table-column>
            <template v-if="activeDomain === 'incursion'">
              <el-table-column label="阶段" width="96" align="center">
                <template #default="{ row }">
                  <el-tag v-if="row.incursionDetail?.stateLabel" size="small" :type="stateTagType(row.incursionDetail.state)" effect="plain">
                    {{ row.incursionDetail.stateLabel }}
                  </el-tag>
                  <span v-else>—</span>
                </template>
              </el-table-column>
              <el-table-column label="Boss" width="64" align="center">
                <template #default="{ row }">
                  <el-tag v-if="row.incursionDetail" size="small" :type="row.incursionDetail.hasBoss ? 'danger' : 'info'" effect="plain">
                    {{ row.incursionDetail.hasBoss ? '有' : '无' }}
                  </el-tag>
                  <span v-else>—</span>
                </template>
              </el-table-column>
              <el-table-column label="侵占率" width="92" align="right">
                <template #default="{ row }">
                  {{ row.incursionDetail ? (row.incursionDetail.influence * 100).toFixed(1) + '%' : '—' }}
                </template>
              </el-table-column>
              <el-table-column label="入侵势力" min-width="130">
                <template #default="{ row }">
                  {{ row.incursionDetail?.factionName || (row.incursionDetail?.factionId != null ? '#' + row.incursionDetail.factionId : '—') }}
                </template>
              </el-table-column>
            </template>
            <el-table-column label="数值" width="120" align="right">
              <template #default="{ row }">{{ row.value ? fmtNumber(row.value) : '—' }}</template>
            </el-table-column>
            <el-table-column label="详情" width="80" align="center">
              <template #default="{ row }">
                <el-button size="small" text type="primary" @click="openRecord(row)">查看</el-button>
              </template>
            </el-table-column>
          </el-table>
          <el-empty v-if="!rows.length && !loading" :description="currentDomain ? '该领域暂无数据，请先在角色详情或组织页同步' : '暂无数据，请先同步角色'" :image-size="60" />
          <div class="pager">
            <el-pagination
              v-model:current-page="page" v-model:page-size="pageSize" :total="total"
              layout="total, prev, pager, next" small background
              @current-change="loadRecords"
            />
          </div>
        </div>
      </el-tab-pane>

      <el-tab-pane label="成员画像" name="profiles">
        <div class="panel">
          <div class="panel-title">成员流失风险（基于最后登录 + 活跃分级）</div>
          <el-table :data="profiles" size="small" class="dark-table" style="width: 100%">
            <el-table-column prop="characterName" label="角色" min-width="160" />
            <el-table-column prop="sp" label="SP" width="120" align="right">
              <template #default="{ row }">{{ fmtNumber(row.sp) }}</template>
            </el-table-column>
            <el-table-column prop="monthlyTax" label="月税" width="120" align="right">
              <template #default="{ row }">{{ fmtNumber(row.monthlyTax) }}</template>
            </el-table-column>
            <el-table-column prop="idleDays" label="空闲天数" width="110" align="center" />
            <el-table-column label="风险" width="90" align="center">
              <template #default="{ row }">
                <el-tag :type="row.risk === 'high' ? 'danger' : row.risk === 'medium' ? 'warning' : 'success'" size="small" effect="plain">
                  {{ row.risk === 'high' ? '高' : row.risk === 'medium' ? '中' : row.risk === 'low' ? '低' : '未知' }}
                </el-tag>
              </template>
            </el-table-column>
          </el-table>
        </div>
      </el-tab-pane>

      <el-tab-pane label="财务审计" name="finance">
        <div class="panel">
          <div class="panel-title">钱包流水收支结构（按 refType 聚合）</div>
          <el-table :data="finance" size="small" class="dark-table" style="width: 100%">
            <el-table-column prop="refType" label="类型" min-width="200" />
            <el-table-column prop="income" label="收入" width="150" align="right">
              <template #default="{ row }">{{ fmtNumber(row.income) }}</template>
            </el-table-column>
            <el-table-column prop="expense" label="支出" width="150" align="right">
              <template #default="{ row }">{{ fmtNumber(row.expense) }}</template>
            </el-table-column>
            <el-table-column prop="count" label="笔数" width="100" align="center" />
          </el-table>
        </div>
        <div class="panel">
          <div class="panel-title">资产估值（按归属类型）</div>
          <el-table :data="valuation" size="small" class="dark-table" style="width: 100%">
            <el-table-column prop="ownerType" label="归属类型" min-width="160" />
            <el-table-column prop="value" label="估值(ISK)" width="180" align="right">
              <template #default="{ row }">{{ fmtNumber(row.value) }}</template>
            </el-table-column>
            <el-table-column prop="count" label="条目" width="100" align="center" />
          </el-table>
        </div>
      </el-tab-pane>

      <el-tab-pane label=" Killboard " name="killboard">
        <div class="panel">
          <div class="panel-title">真实击毁记录（随 SRP/角色同步落地）</div>
          <el-table :data="killboard" size="small" class="dark-table" style="width: 100%">
            <el-table-column prop="ownerName" label="角色" min-width="160" />
            <el-table-column prop="title" label="舰船/内容" min-width="180" />
            <el-table-column prop="occurredAt" label="时间" width="150">
              <template #default="{ row }">{{ row.occurredAt ? fmtDate(row.occurredAt) : '—' }}</template>
            </el-table-column>
            <el-table-column prop="value" label="价值" width="140" align="right">
              <template #default="{ row }">{{ fmtNumber(row.value) }}</template>
            </el-table-column>
          </el-table>
          <el-empty v-if="!killboard.length" description="暂无击毁记录" :image-size="60" />
        </div>
      </el-tab-pane>

      <el-tab-pane label="跨组织协同" name="coalition">
        <el-row :gutter="16">
          <el-col :span="12">
            <div class="panel">
              <div class="panel-title">EVE 战争状态</div>
              <el-table :data="coalition.wars" size="small" class="dark-table" style="width: 100%">
                <el-table-column label="战争" min-width="220">
                  <template #default="{ row }">
                    <span :title="row.title">{{ row.title }}</span>
                  </template>
                </el-table-column>
                <el-table-column label="击杀" width="70" align="center">
                  <template #default="{ row }">{{ row.shipsKilled != null ? row.shipsKilled : '—' }}</template>
                </el-table-column>
                <el-table-column label="摧毁 ISK" width="110" align="right">
                  <template #default="{ row }">{{ row.iskDestroyed ? fmtNumber(row.iskDestroyed) : '—' }}</template>
                </el-table-column>
                <el-table-column prop="occurredAt" label="开始" width="140">
                  <template #default="{ row }">{{ row.occurredAt ? fmtDate(row.occurredAt) : '—' }}</template>
                </el-table-column>
              </el-table>
            </div>
          </el-col>
          <el-col :span="12">
            <div class="panel">
              <div class="panel-title">主权战事</div>
              <el-table :data="coalition.sovereignty" size="small" class="dark-table" style="width: 100%">
                <el-table-column label="星系/内容" min-width="200">
                  <template #default="{ row }">
                    <div class="cell-main" :title="row.title">{{ row.title }}</div>
                    <div v-if="row.defenderName || row.defenderId" class="cell-sub">
                      防守方：{{ row.defenderName || `#${row.defenderId}` }}
                    </div>
                  </template>
                </el-table-column>
                <el-table-column prop="value" label="数值" width="100" />
                <el-table-column prop="occurredAt" label="时间" width="140">
                  <template #default="{ row }">{{ row.occurredAt ? fmtDate(row.occurredAt) : '—' }}</template>
                </el-table-column>
              </el-table>
            </div>
          </el-col>
        </el-row>
      </el-tab-pane>

      <el-tab-pane label="入团背调" name="background">
        <div class="panel">
          <div class="panel-title">按角色查询履历 / 击毁 / 通知</div>
          <div class="bg-search">
            <el-input v-model="bgCharId" placeholder="输入角色 ID" style="width: 240px" />
            <el-button type="primary" size="small" @click="loadBackground">查询</el-button>
          </div>
          <el-table :data="background" size="small" class="dark-table" style="width: 100%">
            <el-table-column prop="domain" label="类型" width="140" />
            <el-table-column prop="title" label="内容" min-width="200" />
            <el-table-column prop="occurredAt" label="时间" width="150">
              <template #default="{ row }">{{ row.occurredAt ? fmtDate(row.occurredAt) : '—' }}</template>
            </el-table-column>
          </el-table>
        </div>
      </el-tab-pane>

      <el-tab-pane label="操作中心" name="operations">
        <EsiOperationCenter />
      </el-tab-pane>
    </el-tabs>

    <el-drawer v-model="rawVisible" :title="String(showRaw?.title || '原始数据')" size="46%">
      <div v-if="rawFields.length" class="incursion-meta">
        <div v-for="f in rawFields" :key="f.key">
          <span>{{ f.label }}</span><strong>{{ f.value }}</strong>
        </div>
      </div>
      <div v-if="idLists.length" class="id-lists">
        <div v-for="g in idLists" :key="g.label">
          <div class="mail-section-title">{{ g.label }}（{{ g.items.length }}）</div>
          <div class="mail-recipients">
            <el-tag v-for="(it, i) in g.items" :key="i" size="small" effect="plain">{{ it }}</el-tag>
          </div>
        </div>
      </div>
      <div class="mail-section-title">原始数据</div>
      <pre class="raw-json">{{ showRaw?.raw ? JSON.stringify(showRaw.raw, null, 2) : '—' }}</pre>
    </el-drawer>

    <el-drawer v-model="mailVisible" title="邮件详情" size="52%" v-loading="mailLoading">
      <template v-if="mailDetail">
        <div class="mail-meta">
          <div><span>角色</span><strong>{{ mailDetail.characterName }}</strong></div>
          <div><span>主题</span><strong>{{ mailDetail.subject || '（无主题）' }}</strong></div>
          <div><span>发件人</span><strong>{{ mailDetail.fromName || (mailDetail.from ? `#${mailDetail.from}` : '—') }}</strong></div>
          <div><span>时间</span><strong>{{ mailDetail.timestamp ? fmtDate(mailDetail.timestamp) : '—' }}</strong></div>
          <div><span>状态</span><strong>{{ mailDetail.isRead ? '已读' : '未读' }}</strong></div>
        </div>
        <div class="mail-section-title">收件人</div>
        <div v-if="mailDetail.recipients?.length" class="mail-recipients">
          <el-tag v-for="r in mailDetail.recipients" :key="`${r.recipientType}-${r.recipientId}`" size="small" effect="plain">
            {{ r.name || (r.recipientId ? `#${r.recipientId}` : '未知') }}
          </el-tag>
        </div>
        <div v-else class="muted">—</div>
        <div class="mail-section-title">正文</div>
        <pre class="mail-body">{{ mailDetail.bodyText || '（无正文）' }}</pre>
      </template>
      <el-empty v-else-if="!mailLoading" description="暂无邮件详情" :image-size="60" />
    </el-drawer>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { Refresh } from '@element-plus/icons-vue';
import EsiOperationCenter from '../components/EsiOperationCenter.vue';
import { esiExtraApi, esiApi } from '../api';
import { ElMessage } from 'element-plus';
import { fmtNumber } from '../utils/format';

const loading = ref(false);
const syncing = ref(false);
const domains = ref<any[]>([]);
const stats = ref<Record<string, number>>({});
const activeDomain = ref('');
const activeTab = ref('records');
const search = ref('');
const rows = ref<any[]>([]);
const total = ref(0);
const page = ref(1);
const pageSize = ref(50);
const showRaw = ref<any>(null);
const rawVisible = ref(false);
const mailDetail = ref<any>(null);
const mailVisible = ref(false);
const mailLoading = ref(false);
const profiles = ref<any[]>([]);
const finance = ref<any[]>([]);
const valuation = ref<any[]>([]);
const killboard = ref<any[]>([]);
const coalition = ref<{ wars: any[]; sovereignty: any[] }>({ wars: [], sovereignty: [] });
const bgCharId = ref('');
const background = ref<any[]>([]);

const currentDomain = computed(() => domains.value.find((d) => d.id === activeDomain.value));
const fmtDate = (v: any) => new Date(v).toLocaleString();

// raw 字段中文标签；ID 字段自动用 refNames 补名，时间字段格式化展示
const RAW_LABELS: Record<string, string> = {
  structure_id: '建筑', moon_id: '月球', planet_id: '行星', solar_system_id: '星系',
  staging_solar_system_id: '集结星系', constellation_id: '星座', type_id: '类型',
  faction_id: '势力', sender_id: '发送者', defender_id: '防御方', character_id: '角色',
  corporation_id: '军团', alliance_id: '联盟', from: '发件人', to: '收件人',
  mail_id: '邮件ID', contract_id: '合同ID', event_id: '事件ID', notification_id: '通知ID',
  war_id: '战争ID', observer_id: '观察者ID', fleet_id: '舰队ID',
  extraction_start_time: '开采开始', chunk_arrival_time: '石块到时', natural_decay_time: '自然衰减',
  extraction_end_time: '开采结束', event_date: '事件时间', timestamp: '时间',
  start_time: '开始时间', date: '日期', issued: '签发时间', expires_date: '过期时间',
  title: '标题', subject: '主题', description: '描述', type: '类型', state: '阶段',
  name: '名称', text: '内容', sender_type: '发送者类型', event_response: '事件响应',
  importance: '重要性', influence: '侵占率', has_boss: 'Boss', quantity: '数量',
  amount: '数量', price: '价格', reward: '报酬', volume_remain: '剩余量',
  unit_price: '单价', natural_decay: '自然衰减', record_id: '记录ID',
};
const TIME_KEYS = new Set(['extraction_start_time', 'chunk_arrival_time', 'natural_decay_time', 'extraction_end_time', 'event_date', 'timestamp', 'start_time', 'date', 'issued', 'expires_date', 'time', 'last_seen']);
const ID_KEYS = new Set(['structure_id', 'moon_id', 'planet_id', 'solar_system_id', 'staging_solar_system_id', 'constellation_id', 'type_id', 'faction_id', 'sender_id', 'defender_id', 'character_id', 'corporation_id', 'alliance_id']);
const ARRAY_ID_KEYS: Record<string, string> = {
  infested_solar_systems: '受影响星系', recipients: '收件人', items: '物品',
};

const rawFields = computed(() => {
  const raw = showRaw.value?.raw;
  if (!raw || typeof raw !== 'object') return [];
  const names = showRaw.value?.refNames || {};
  const out: Array<{ key: string; label: string; value: string }> = [];
  for (const [key, val] of Object.entries(raw)) {
    if (val == null || typeof val === 'object') continue;
    if (key in ARRAY_ID_KEYS) continue;
    let value = String(val);
    if (ID_KEYS.has(key) && names[val as any]) value = `${names[val as any]}（${val}）`;
    else if (key === 'has_boss') value = val ? '有' : '无';
    else if (key === 'influence') value = `${(Number(val) * 100).toFixed(1)}%`;
    else if (TIME_KEYS.has(key) && !isNaN(Date.parse(String(val)))) value = fmtDate(val);
    out.push({ key, label: RAW_LABELS[key] || key, value });
  }
  return out;
});
const idLists = computed(() => {
  const raw = showRaw.value?.raw;
  if (!raw || typeof raw !== 'object') return [];
  const names = showRaw.value?.refNames || {};
  const out: Array<{ label: string; items: string[] }> = [];
  const infested = (raw as any).infested_solar_systems;
  if (Array.isArray(infested)) {
    out.push({ label: ARRAY_ID_KEYS.infested_solar_systems, items: infested.map((id: number) => names[id] ? `${names[id]}（${id}）` : `#${id}`) });
  }
  return out;
});
function stateTagType(state: string) {
  if (state === 'established') return 'danger';
  if (state === 'mobilizing') return 'warning';
  if (state === 'withdrawing') return 'success';
  return 'info';
}

function openRecord(row: any) {
  if (row.domain === 'mail') {
    void openMailDetail(row);
    return;
  }
  showRaw.value = row;
  rawVisible.value = true;
}

async function openMailDetail(row: any) {
  const characterId = row.ownerType === 'character'
    ? Number(row.ownerId)
    : Number(row.raw?.character_id);
  const mailId = Number(row.externalId ?? row.raw?.mail_id);
  if (!Number.isFinite(characterId) || characterId <= 0 || !Number.isFinite(mailId) || mailId <= 0) {
    ElMessage.warning('邮件标识缺失，改为查看原始数据');
    showRaw.value = row;
    rawVisible.value = true;
    return;
  }
  mailDetail.value = null;
  mailVisible.value = true;
  mailLoading.value = true;
  try {
    mailDetail.value = await esiExtraApi.mailDetail(characterId, mailId) as any;
  } catch {
    mailVisible.value = false;
  } finally {
    mailLoading.value = false;
  }
}

onMounted(async () => {
  await loadAll();
});

async function loadAll() {
  loading.value = true;
  try {
    const [d, s] = await Promise.all([esiExtraApi.domains(), esiExtraApi.stats()]);
    domains.value = d as any[];
    stats.value = s as any;
    if (!activeDomain.value && domains.value.length) activeDomain.value = domains.value[0].id;
    await Promise.all([loadRecords(), loadInsights()]);
  } finally {
    loading.value = false;
  }
}

function selectDomain(id: string) {
  activeDomain.value = id;
  page.value = 1;
  activeTab.value = 'records';
  loadRecords();
}

async function loadRecords() {
  const res: any = await esiExtraApi.records({
    domain: activeDomain.value || undefined,
    search: search.value || undefined,
    page: page.value,
    pageSize: pageSize.value,
  });
  rows.value = res.items;
  total.value = res.total;
}

async function loadInsights() {
  const [p, f, v, k, c] = await Promise.all([
    esiExtraApi.memberProfiles(), esiExtraApi.financeAudit(),
    esiExtraApi.assetValuation(), esiExtraApi.killboard(), esiExtraApi.coalition(),
  ]);
  profiles.value = p as any;
  finance.value = f as any;
  valuation.value = v as any;
  killboard.value = (k as any).items || [];
  coalition.value = c as any;
}

async function loadBackground() {
  if (!bgCharId.value) return;
  background.value = await esiExtraApi.backgroundCheck(Number(bgCharId.value)) as any;
}

const backfilling = ref(false);
async function backfill() {
  backfilling.value = true;
  try {
    const res: any = await esiApi.backfillExtras();
    ElMessage.success(`回填完成：扫描 ${res.scanned} · 修复 ${res.filled} · 去重 ${res.removedDuplicates}`);
    await loadAll();
  } catch {
    // 拦截器已提示
  } finally {
    backfilling.value = false;
  }
}

async function syncPublic() {
  syncing.value = true;
  try {
    const res: any = await esiApi.syncPublic();
    ElMessage.success(`公开情报已同步：${JSON.stringify(res)}`);
    await loadAll();
  } catch {
    // 拦截器已提示
  } finally {
    syncing.value = false;
  }
}
</script>

<style scoped>
.toolbar { display: flex; justify-content: space-between; align-items: flex-start; margin-bottom: 16px; }
.page-title { font-size: 18px; font-weight: 600; color: #eef2ff; }
.page-sub { font-size: 12px; color: #7d89a8; margin-top: 6px; }
.overview-row { margin-bottom: 16px; }
.domain-card {
  display: flex; align-items: center; gap: 10px; padding: 12px;
  background: #111834; border: 1px solid #1e2942; border-radius: 10px; cursor: pointer;
  transition: all 0.2s; margin-bottom: 12px;
}
.domain-card:hover, .domain-card.active { border-color: var(--brand-blue); background: #151d3a; }
.domain-icon {
  width: 36px; height: 36px; border-radius: 8px; display: flex; align-items: center; justify-content: center;
  background: var(--brand-gradient); color: #fff; font-size: 17px; flex-shrink: 0;
}
.domain-name { font-size: 13px; color: #c6cfe8; font-weight: 600; }
.domain-count { font-size: 11px; color: #7d89a8; margin-top: 3px; }
.panel { background: #111834; border: 1px solid #1e2942; border-radius: 12px; padding: 16px; margin-bottom: 16px; }
.panel-header { display: flex; justify-content: space-between; align-items: flex-start; gap: 16px; margin-bottom: 12px; }
.panel-title { font-size: 14px; font-weight: 600; color: #c6cfe8; margin-bottom: 6px; }
.hint { font-size: 12px; color: #7d89a8; }
.pager { display: flex; justify-content: flex-end; margin-top: 12px; }
.bg-search { display: flex; gap: 10px; margin-bottom: 12px; }
.raw-json { background: #0b1024; color: #8fa8ff; font-size: 12px; padding: 12px; border-radius: 8px; overflow: auto; max-height: 70vh; }
.incursion-meta { display: grid; gap: 10px; padding: 14px; background: #0b1024; border-radius: 8px; }
.incursion-meta div { display: flex; gap: 12px; font-size: 13px; }
.incursion-meta span { color: #7d89a8; min-width: 68px; }
.incursion-meta strong { color: #c6cfe8; font-weight: 500; word-break: break-word; }
.mail-meta { display: grid; gap: 8px; padding: 12px; background: #0b1024; border-radius: 8px; }
.mail-meta div { display: flex; gap: 12px; font-size: 13px; }
.mail-meta span { color: #7d89a8; min-width: 52px; }
.mail-meta strong { color: #c6cfe8; font-weight: 500; word-break: break-word; }
.mail-section-title { color: #7d89a8; font-size: 12px; margin: 16px 0 8px; }
.mail-recipients { display: flex; flex-wrap: wrap; gap: 6px; }
.mail-body { background: #0b1024; color: #c6cfe8; font-size: 13px; line-height: 1.7; padding: 14px; border-radius: 8px; overflow: auto; max-height: 62vh; white-space: pre-wrap; word-break: break-word; margin: 0; }
.dark-table { --el-table-bg-color: transparent; --el-table-tr-bg-color: transparent; --el-table-header-bg-color: #151d3a; --el-table-border-color: #1e2942; --el-table-text-color: #c6cfe8; --el-table-header-text-color: #7d89a8; --el-table-row-hover-bg-color: #16203c; }
.cell-main { color: #c6cfe8; }
.cell-sub { color: #7d89a8; font-size: 12px; margin-top: 2px; }
.muted { color: #7d89a8; }
</style>
