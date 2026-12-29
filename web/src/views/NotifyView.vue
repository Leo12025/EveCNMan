<template>
  <div>
    <el-tabs v-model="tab">
      <el-tab-pane label="通知列表" name="list">
        <div class="panel">
          <el-table :data="items" size="small" style="width: 100%" :class="'dark-table'" v-loading="loading">
            <el-table-column prop="title" label="标题" min-width="180">
              <template #default="{ row }">
                <el-link type="primary" :underline="false" class="title-link" @click="openDetail(row)">
                  <span :class="{ unread: !row.read }">{{ row.title }}</span>
                </el-link>
              </template>
            </el-table-column>
            <el-table-column label="内容" min-width="280">
              <template #default="{ row }">
                <span class="cell-body">
                  <template v-for="(seg, i) in parseSegments(row.body)" :key="i">
                    <TypeTerm v-if="seg.id != null" :type-id="seg.id" :label="seg.text" />
                    <span v-else>{{ seg.text }}</span>
                  </template>
                </span>
              </template>
            </el-table-column>
            <el-table-column label="渠道" width="100">
              <template #default="{ row }">
                <el-tag size="small" :type="channelType(row.channel)">{{ channelLabel(row.channel) }}</el-tag>
              </template>
            </el-table-column>
            <el-table-column label="状态" width="90">
              <template #default="{ row }">
                <el-tag size="small" :type="row.status === 'sent' ? 'success' : row.status === 'failed' ? 'danger' : 'info'">{{ statusLabel(row.status) }}</el-tag>
              </template>
            </el-table-column>
            <el-table-column label="时间" width="160">
              <template #default="{ row }">{{ new Date(row.createdAt).toLocaleString() }}</template>
            </el-table-column>
            <el-table-column label="操作" width="90" fixed="right">
              <template #default="{ row }">
                <el-button v-if="!row.read" size="small" @click="markRead(row)">标已读</el-button>
              </template>
            </el-table-column>
          </el-table>
          <el-pagination v-if="total > pageSize" :total="total" :page-size="pageSize" layout="total, prev, pager, next" class="pager" @current-change="onPage" />
        </div>
      </el-tab-pane>

      <el-tab-pane v-if="store.isAdmin || store.canAny('notify:config')" label="Webhook 配置" name="configs">
        <div class="toolbar">
          <div class="toolbar-right">
            <el-button v-if="store.isAdmin || store.canAny('notify:config')" size="small" type="primary" plain @click="configVisible = true">新增 Webhook</el-button>
          </div>
        </div>
        <div class="panel">
          <el-table :data="configs" size="small" style="width: 100%" :class="'dark-table'">
            <el-table-column prop="name" label="名称" min-width="130" />
            <el-table-column label="类型" width="100">
              <template #default="{ row }">
                <el-tag size="small">{{ row.type.toUpperCase() }}</el-tag>
              </template>
            </el-table-column>
            <el-table-column prop="url" label="地址" min-width="260" show-overflow-tooltip />
            <el-table-column prop="events" label="事件" width="140">
              <template #default="{ row }">{{ row.events === '*' ? '全部' : row.events }}</template>
            </el-table-column>
            <el-table-column label="启用" width="80">
              <template #default="{ row }">
                <el-tag size="small" :type="row.enabled ? 'success' : 'danger'">{{ row.enabled ? '启用' : '停用' }}</el-tag>
              </template>
            </el-table-column>
            <el-table-column label="操作" width="90" fixed="right">
              <template #default="{ row }">
                <el-button v-if="store.isAdmin || store.canAny('notify:config')" size="small" type="danger" plain @click="removeConfig(row)">删除</el-button>
              </template>
            </el-table-column>
          </el-table>
          <div v-if="!configs.length" class="empty">暂无 Webhook 配置</div>
        </div>
      </el-tab-pane>
    </el-tabs>

    <!-- 新增 webhook -->
    <el-dialog v-model="configVisible" title="新增 Webhook" width="480px">
      <el-form :model="configForm" label-width="90px">
        <el-form-item label="名称" required><el-input v-model="configForm.name" /></el-form-item>
        <el-form-item label="类型">
          <el-select v-model="configForm.type" style="width: 100%">
            <el-option label="Discord" value="discord" />
            <el-option label="QQ 机器人" value="qq" />
            <el-option label="企业微信" value="wechat" />
            <el-option label="Slack" value="slack" />
            <el-option label="机器人队列（插件轮询）" value="bot" />
          </el-select>
        </el-form-item>
        <el-form-item :label="configForm.type === 'bot' ? '标识（可留空）' : 'Webhook 地址'" :required="configForm.type !== 'bot'">
          <el-input v-model="configForm.url" :placeholder="configForm.type === 'bot' ? '仅用于备注，无需填写地址' : ''" />
        </el-form-item>
        <el-form-item label="触发事件">
          <el-input v-model="configForm.events" placeholder="tax,srp,ping,structure,new-item 或 *" />
        </el-form-item>
        <el-form-item label="启用"><el-switch v-model="configForm.enabled" /></el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="configVisible = false">取消</el-button>
        <el-button type="primary" @click="doConfig">保存</el-button>
      </template>
    </el-dialog>

    <!-- 通知详情：完整内容 + 内联物品悬浮信息 -->
    <el-dialog v-model="detailVisible" :title="detailRow?.title || '通知详情'" width="560px">
      <div v-if="detailRow" class="detail-meta">
        <el-tag size="small" :type="channelType(detailRow.channel)">{{ channelLabel(detailRow.channel) }}</el-tag>
        <el-tag size="small" :type="detailRow.status === 'sent' ? 'success' : detailRow.status === 'failed' ? 'danger' : 'info'">{{ statusLabel(detailRow.status) }}</el-tag>
        <span class="detail-time">{{ new Date(detailRow.createdAt).toLocaleString() }}</span>
      </div>
      <div v-if="detailRow" class="detail-body">
        <template v-for="(seg, i) in parseSegments(detailRow.body)" :key="i">
          <TypeTerm v-if="seg.id != null" :type-id="seg.id" :label="seg.text" />
          <span v-else>{{ seg.text }}</span>
        </template>
      </div>
      <template #footer>
        <el-button v-if="detailRow && !detailRow.read" size="small" @click="markRead(detailRow)">标已读</el-button>
        <el-button @click="detailVisible = false">关闭</el-button>
      </template>
    </el-dialog>
  </div>
</template>

<script setup lang="ts">
import { onMounted, reactive, ref } from 'vue';
import { ElMessage, ElMessageBox } from 'element-plus';
import { notifyApi } from '../api';
import { useUserStore } from '../stores/user';
import TypeTerm from '../components/TypeTerm.vue';

const store = useUserStore();
const tab = ref('list');
const items = ref<any[]>([]);
const total = ref(0);
const page = ref(1);
const pageSize = 50;
const loading = ref(false);
const configs = ref<any[]>([]);
const configVisible = ref(false);
const configForm = reactive({ name: '', type: 'discord', url: '', events: '*', enabled: true });
const detailVisible = ref(false);
const detailRow = ref<any>(null);

onMounted(() => {
  load();
  if (store.isAdmin || store.canAny('notify:config')) loadConfigs();
});

async function load() {
  loading.value = true;
  try {
    const res = await notifyApi.list(page.value);
    items.value = res.items;
    total.value = res.total;
  } finally {
    loading.value = false;
  }
}

async function loadConfigs() {
  configs.value = await notifyApi.configs();
}

function onPage(p: number) {
  page.value = p;
  load();
}

async function markRead(row: any) {
  await notifyApi.markRead(row.id);
  row.read = true;
}

/** 把「名称（ID 123）」拆为文本段与物品段，物品段悬浮弹出详情浮窗 */
function parseSegments(body: string): Array<{ text: string; id?: number }> {
  const text = String(body || '');
  const segs: Array<{ text: string; id?: number }> = [];
  let last = 0;
  for (const m of text.matchAll(/[(（]ID\s*(\d+)[)）]/g)) {
    const idx = m.index ?? 0;
    if (idx > last) {
      const prev = text.slice(last, idx);
      const cut = Math.max(prev.lastIndexOf('\n'), prev.lastIndexOf('·')) + 1;
      segs.push({ text: prev.slice(0, cut) });
      const name = prev.slice(cut).trim();
      segs.push({ text: name ? `${name}${m[0]}` : m[0], id: Number(m[1]) });
    } else {
      segs.push({ text: m[0], id: Number(m[1]) });
    }
    last = idx + m[0].length;
  }
  if (last < text.length) segs.push({ text: text.slice(last) });
  return segs;
}

function openDetail(row: any) {
  detailRow.value = row;
  detailVisible.value = true;
}

async function doConfig() {
  if (!configForm.name || !configForm.url) return ElMessage.warning('请填写必填项');
  await notifyApi.upsertConfig(configForm);
  ElMessage.success('Webhook 已保存');
  configVisible.value = false;
  loadConfigs();
}

async function removeConfig(row: any) {
  await ElMessageBox.confirm('确认删除该 Webhook？', '删除配置');
  await notifyApi.removeConfig(row.id);
  ElMessage.success('已删除');
  loadConfigs();
}

function channelLabel(c: string) {
  return { inapp: '站内信', webhook: 'Webhook', discord: 'Discord', qq: 'QQ', wechat: '微信' }[c] || c;
}
function channelType(c: string) {
  return { inapp: 'info', webhook: 'warning', discord: 'primary', qq: 'success', wechat: 'success' }[c] || 'info';
}
function statusLabel(s: string) {
  return { pending: '待发送', sent: '已发送', failed: '失败' }[s] || s;
}
</script>

<style scoped>
.toolbar { display: flex; justify-content: space-between; align-items: center; margin-bottom: 16px; gap: 12px; flex-wrap: wrap; }
.toolbar-right { display: flex; gap: 8px; }
.panel { background: #111834; border: 1px solid #1e2942; border-radius: 12px; padding: 16px; }
.dark-table { --el-table-bg-color: transparent; --el-table-tr-bg-color: transparent; --el-table-header-bg-color: #151d3a; --el-table-border-color: #1e2942; --el-table-text-color: #c6cfe8; --el-table-header-text-color: #7d89a8; --el-table-row-hover-bg-color: #16203c; }
.unread { color: #eef2ff; font-weight: 600; }
.title-link { color: inherit; }
.cell-body { display: block; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.detail-meta { display: flex; align-items: center; gap: 8px; margin-bottom: 12px; }
.detail-time { color: #7d89a8; font-size: 12px; margin-left: auto; }
.detail-body { white-space: pre-wrap; word-break: break-word; color: #c6cfe8; line-height: 1.9; font-size: 13px; }
.empty { color: #5b6780; text-align: center; padding: 24px 0; font-size: 13px; }
.pager { margin-top: 12px; justify-content: flex-end; }
</style>
