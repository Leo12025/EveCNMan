<template>
  <div>
    <div class="panel">
      <div class="panel-title">数据同步中心</div>
      <div class="sec-item">
        <div class="sec-desc">
          系统字典（星图 / 物品 / 市场价）每周自动同步，KB 击杀每小时自动同步，角色/组织每小时自动同步。
          下方按需选择维度立即触发一次同步；已同步的数据会增量跳过。
        </div>
        <el-checkbox-group v-model="syncParts" style="margin: 6px 0">
          <el-checkbox value="system">系统字典</el-checkbox>
          <el-checkbox value="killmails">KB 击杀</el-checkbox>
          <el-checkbox value="players">角色 / 组织</el-checkbox>
          <el-checkbox value="public">公开情报</el-checkbox>
        </el-checkbox-group>
        <div>
          <el-button type="primary" size="small" :loading="syncRunning" @click="doQuickSync">
            {{ syncParts.length ? '同步所选' : '一键全部同步' }}
          </el-button>
          <el-button size="small" @click="loadSyncStatus">刷新状态</el-button>
        </div>
        <div v-if="syncSummary" class="sec-result">{{ syncSummary }}</div>
      </div>

      <div class="sec-item" style="margin-top: 14px">
        <div class="panel-title" style="padding: 0; margin-bottom: 8px">同步时间与规模</div>
        <el-table :data="syncStatus?.tasks || []" size="small" class="dark-table" style="width: 100%" v-loading="syncStatusLoading">
          <el-table-column label="同步任务" min-width="200">
            <template #default="{ row }">
              <div>{{ row.label }}</div>
              <div class="muted">{{ row.category === 'maintenance' ? '维护任务' : '数据同步' }}</div>
            </template>
          </el-table-column>
          <el-table-column label="调度频率" min-width="140">
            <template #default="{ row }">
              <div>{{ row.cronText }}</div>
              <div class="muted">{{ row.cron }}</div>
            </template>
          </el-table-column>
          <el-table-column label="最后同步时间" width="160">
            <template #default="{ row }">{{ row.lastRun ? fmtDateTime(row.lastRun.at) : '—' }}</template>
          </el-table-column>
          <el-table-column label="最后同步规模" min-width="220">
            <template #default="{ row }">
              <span v-if="row.lastRun">{{ row.lastRun.scaleText || '—' }}</span>
              <span v-else class="muted">—</span>
            </template>
          </el-table-column>
          <el-table-column label="耗时" width="90" align="center">
            <template #default="{ row }">{{ row.lastRun ? `${(row.lastRun.durationMs / 1000).toFixed(1)}s` : '—' }}</template>
          </el-table-column>
          <el-table-column label="状态" width="80" align="center">
            <template #default="{ row }">
              <el-tag v-if="row.lastRun" :type="statusTag(row.lastRun.status)" size="small" effect="plain" :title="row.lastRun.message">
                {{ statusLabel(row.lastRun.status) }}
              </el-tag>
              <span v-else class="muted">—</span>
            </template>
          </el-table-column>
          <el-table-column label="来源" width="80" align="center">
            <template #default="{ row }">{{ row.lastRun ? sourceLabel(row.lastRun.source) : '—' }}</template>
          </el-table-column>
        </el-table>
        <div class="hint" style="margin-top: 6px">
          运行记录保存在内存中，重启后清空；完整历史可在下方「同步日志」查看。鼠标悬停状态标签可查看错误摘要。
        </div>
      </div>
    </div>

    <el-row :gutter="16" style="margin-top: 16px">
      <el-col :span="12">
        <div class="panel">
          <div class="panel-title">Token 安全加密</div>
          <div class="sec-item">
            <div class="sec-desc">
              ESI OAuth token 以 AES-256-GCM 加密存储。历史明文 token 可执行一次迁移加密（需配置 TOKEN_ENC_KEY / APP_SECRET 后生效）。
            </div>
            <el-button type="primary" plain size="small" @click="encryptLegacy">迁移加密历史 Token</el-button>
            <div v-if="migrateResult" class="sec-result">迁移完成：{{ migrateResult.migrated }} 条</div>
          </div>
        </div>
      </el-col>
      <el-col :span="12">
        <div class="panel">
          <div class="panel-title">数据库备份</div>
          <div class="sec-item">
            <div class="sec-desc">将数据库文件 gzip 压缩到 backups 目录，可随时恢复。</div>
            <el-button type="primary" size="small" @click="doBackup" :loading="backing">立即备份</el-button>
            <div v-if="backupResult" class="sec-result">备份完成：{{ backupResult.file }}（{{ (backupResult.size / 1024).toFixed(1) }} KB）</div>
          </div>
          <div class="backup-list">
            <div v-for="b in backups" :key="b.name" class="backup-item">
              <span>{{ b.name }}</span>
              <span class="muted">{{ (b.size / 1024).toFixed(1) }} KB · {{ new Date(b.createdAt).toLocaleString() }}</span>
              <span class="backup-actions">
                <el-button size="small" @click="downloadBackup(b.name)">下载</el-button>
                <el-button type="danger" size="small" @click="restoreBackup(b.name)">恢复</el-button>
              </span>
            </div>
          </div>
        </div>
      </el-col>
    </el-row>

    <div class="panel" style="margin-top: 16px">
      <div class="panel-title">ESI 端点可用性体检</div>
      <div class="panel-actions">
        <span class="hint">
          国服 ESI 公开端真实探测（无需用户 token）：正常 / 404（国服未开放或端点不存在）/ 异常。
        </span>
        <el-button size="small" type="primary" plain :loading="healthLoading" @click="loadHealth">重新检测</el-button>
      </div>
      <div v-if="health" class="health-summary">
        检测时间 {{ fmtDateTime(health.checkedAt) }} · 地址 {{ health.baseUrl }} ·
        正常 <b class="ok">{{ health.results.filter((r: any) => r.status === 'ok').length }}</b> /
        {{ health.results.length }} 项
      </div>
      <el-table v-if="health?.results?.length" :data="health.results" size="small" class="dark-table" style="width: 100%">
        <el-table-column prop="name" label="接口" min-width="130" />
        <el-table-column prop="path" label="路径" min-width="210" />
        <el-table-column label="状态" width="96" align="center">
          <template #default="{ row }">
            <el-tag :type="row.status === 'ok' ? 'success' : row.status === 'not_found' ? 'warning' : 'danger'" size="small" effect="plain">
              {{ row.status === 'ok' ? '正常' : row.status === 'not_found' ? '404' : '异常' }}
            </el-tag>
          </template>
        </el-table-column>
        <el-table-column prop="latencyMs" label="耗时(ms)" width="90" align="center" />
        <el-table-column label="说明" min-width="180">
          <template #default="{ row }">
            <span class="muted">{{ row.error || '—' }}</span>
          </template>
        </el-table-column>
      </el-table>
      <el-empty v-else-if="!healthLoading" description="尚未检测，点击「重新检测」开始" :image-size="50" />
    </div>

    <div class="panel" style="margin-top: 16px">
      <div class="panel-title">ESI 写操作功能开关（默认全部关闭）</div>
      <div class="hint" style="margin-bottom: 8px">
        所有写能力默认关闭。开启后仍需角色完成授权并具备对应 scope 才可调用；每一次调用均记入审计日志。
      </div>
      <el-table :data="writeFeatures" size="small" class="dark-table" v-loading="featureLoading" style="width: 100%">
        <el-table-column prop="label" label="功能" min-width="120" />
        <el-table-column prop="group" label="分组" width="110" />
        <el-table-column label="风险" width="80" align="center">
          <template #default="{ row }">
            <el-tag :type="row.risk === 'high' ? 'danger' : row.risk === 'medium' ? 'warning' : 'success'" size="small" effect="plain">
              {{ row.risk === 'high' ? '高' : row.risk === 'medium' ? '中' : '低' }}
            </el-tag>
          </template>
        </el-table-column>
        <el-table-column label="所需 scope" min-width="240">
          <template #default="{ row }">
            <span class="muted" style="font-size: 11px">{{ row.scopes.join(' ') }}</span>
          </template>
        </el-table-column>
        <el-table-column label="状态" width="90" align="center">
          <template #default="{ row }">
            <el-switch :model-value="row.enabled" @change="(v: boolean) => toggleFeature(row, v)" />
          </template>
        </el-table-column>
      </el-table>
    </div>

    <div class="panel" style="margin-top: 16px">
      <div class="panel-title">ESI 写操作审计日志</div>
      <el-table :data="writeAudits" size="small" class="dark-table" style="width: 100%">
        <el-table-column label="时间" width="150">
          <template #default="{ row }">{{ fmtDateTime(row.createdAt) }}</template>
        </el-table-column>
        <el-table-column prop="actorUsername" label="操作人" width="110" />
        <el-table-column label="执行角色" width="140">
          <template #default="{ row }">{{ row.characterName || (row.characterId != null ? '#' + row.characterId : '—') }}</template>
        </el-table-column>
        <el-table-column prop="feature" label="功能" min-width="130" />
        <el-table-column prop="action" label="动作" width="100" />
        <el-table-column label="结果" width="80" align="center">
          <template #default="{ row }">
            <el-tag :type="row.success ? 'success' : 'danger'" size="small" effect="plain">{{ row.success ? '成功' : '失败' }}</el-tag>
          </template>
        </el-table-column>
        <el-table-column label="详情/错误" min-width="220">
          <template #default="{ row }">
            <span class="muted">{{ row.error || row.detail || '—' }}</span>
          </template>
        </el-table-column>
      </el-table>
      <el-empty v-if="!writeAudits.length" description="暂无写操作记录" :image-size="50" />
    </div>

    <el-row :gutter="16" style="margin-top: 16px">
      <el-col :span="14">
        <div class="panel">
          <div class="panel-title">演示数据管理</div>
          <div class="hint" style="margin-bottom: 8px">
            绑定真实角色后，各页面数据来自真实 ESI；未绑定时可先导入演示数据体验完整功能。
          </div>
          <el-button type="primary" plain :loading="seeding" @click="seedDemo">
            {{ demoSeeded ? '重新导入演示数据' : '导入演示数据' }}
          </el-button>
          <el-button type="danger" plain :loading="clearing" @click="clearDemo">清空示例数据</el-button>
          <div class="hint" style="margin-top: 8px">
            导入可生成 2 个联盟、4 个军团的完整演示数据（成员 / 资产 / 税收）。
          </div>
        </div>
      </el-col>
      <el-col :span="10">
        <div class="panel">
          <div class="panel-title">同步日志</div>
          <el-timeline>
            <el-timeline-item
              v-for="log in logs"
              :key="log.id"
              :type="log.status === 'success' ? 'success' : 'danger'"
              :timestamp="fmtDateTime(log.createdAt)"
            >
              {{ log.source }} #{{ log.entityId }} — {{ log.message }}
            </el-timeline-item>
          </el-timeline>
          <el-empty v-if="!logs.length" description="暂无同步记录" :image-size="60" />
        </div>
      </el-col>
    </el-row>

    <div class="panel" style="margin-top: 16px">
      <div class="panel-title">安全说明</div>
      <div class="sec-desc">
        1. 生产环境务必在 <code>.env</code> 中配置 <code>TOKEN_ENC_KEY</code>（32 字节 base64），否则重启后旧密文无法解密。<br />
        2. 敏感操作（打款、SRP 发放）均需管理员二次确认。<br />
        3. 本页仅平台超级管理员可见；个人授权与 scope 勾选请前往「个人设置」。<br />
        4. 日志保留策略与备份周期建议按组织规章配置。
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { onMounted, ref } from 'vue';
import { ElMessage, ElMessageBox } from 'element-plus';
import { systemApi, esiApi, esiWriteApi, syncApi } from '../api';
import { fmtDateTime } from '../utils/format';

const backing = ref(false);
const backupResult = ref<any>(null);
const backups = ref<any[]>([]);
const migrateResult = ref<any>(null);
const health = ref<any>(null);
const healthLoading = ref(false);
const logs = ref<any[]>([]);
const demoSeeded = ref(false);
const seeding = ref(false);
const clearing = ref(false);
const writeFeatures = ref<any[]>([]);
const writeAudits = ref<any[]>([]);
const featureLoading = ref(false);
const syncParts = ref<string[]>([]);
const syncRunning = ref(false);
const syncSummary = ref('');
const syncStatus = ref<any>(null);
const syncStatusLoading = ref(false);

function statusTag(status: string) {
  return status === 'success' ? 'success' : status === 'partial' ? 'warning' : 'danger';
}
function statusLabel(status: string) {
  return status === 'success' ? '成功' : status === 'partial' ? '部分' : '失败';
}
function sourceLabel(source: string) {
  return source === 'schedule' ? '定时' : source === 'quick' ? '快速' : '手动';
}

onMounted(async () => {
  const [bk, lg] = await Promise.all([systemApi.backups(), esiApi.logs()]);
  backups.value = bk;
  logs.value = lg;
  demoSeeded.value = lg.some((l: any) => l.source === 'corporation');
  loadHealth();
  loadWriteData();
  loadSyncStatus();
});

async function loadSyncStatus() {
  syncStatusLoading.value = true;
  try {
    syncStatus.value = await syncApi.status();
  } catch {
    syncStatus.value = null;
  } finally {
    syncStatusLoading.value = false;
  }
}

async function doQuickSync() {
  syncRunning.value = true;
  syncSummary.value = '';
  try {
    const res: any = await syncApi.quick(syncParts.value.length ? syncParts.value : undefined);
    if (res.running) {
      ElMessage.warning('已有同步任务在进行中，请稍后重试');
      return;
    }
    ElMessage.success('快速同步已执行，详情见下方同步状态与日志');
    await Promise.all([loadSyncStatus(), esiApi.logs().then((l: any) => (logs.value = l))]);
    const done = (syncStatus.value?.tasks || []).filter((t: any) => res.parts.includes(t.key) && t.lastRun?.source === 'quick');
    const lines = done.map((t: any) => `${t.label}：${t.lastRun.scaleText || statusLabel(t.lastRun.status)}`);
    syncSummary.value = `${res.ok ? '同步完成' : '部分维度失败'}（${((res.durationMs || 0) / 1000).toFixed(1)}s）—— ${lines.join('；')}`;
  } catch (e: any) {
    ElMessage.error(e?.response?.data?.message || '快速同步失败');
  } finally {
    syncRunning.value = false;
  }
}

async function loadWriteData() {
  featureLoading.value = true;
  try {
    const [features, audits] = await Promise.all([esiWriteApi.features(), esiWriteApi.audits({ limit: 20 })]);
    writeFeatures.value = features;
    writeAudits.value = audits;
  } finally {
    featureLoading.value = false;
  }
}

async function toggleFeature(row: any, enabled: boolean) {
  try {
    await ElMessageBox.confirm(
      `确认${enabled ? '开启' : '关闭'}「${row.label}」？${enabled ? '\n开启后所有具备对应 scope 的用户均可调用该能力。' : ''}`,
      enabled ? '开启写操作' : '关闭写操作',
      { type: enabled ? 'warning' : 'info' },
    );
    await esiWriteApi.toggleFeature(row.key, enabled);
    row.enabled = enabled;
    ElMessage.success(`已${enabled ? '开启' : '关闭'}「${row.label}」`);
  } catch (e: any) {
    if (e !== 'cancel' && e !== 'close') ElMessage.error(e?.response?.data?.message || '操作失败');
  }
}

async function loadHealth() {
  healthLoading.value = true;
  try {
    health.value = await esiApi.health();
  } catch {
    health.value = null;
  } finally {
    healthLoading.value = false;
  }
}

async function doBackup() {
  backing.value = true;
  try {
    backupResult.value = await systemApi.backup();
    backups.value = await systemApi.backups();
    ElMessage.success('备份完成');
  } finally {
    backing.value = false;
  }
}

async function downloadBackup(name: string) {
  try {
    const blob: any = await systemApi.downloadBackup(name);
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = name;
    a.click();
    URL.revokeObjectURL(url);
  } catch {
    ElMessage.error('下载失败');
  }
}

async function restoreBackup(name: string) {
  try {
    await ElMessageBox.confirm(
      `确认从 ${name} 恢复数据库？当前库会先自动备份，恢复后需重启后端服务。`,
      '恢复备份',
      { type: 'warning' },
    );
    const res = await systemApi.restoreBackup(name);
    ElMessage.success(`恢复完成（${(res.size / 1024).toFixed(1)} KB），请立即重启后端服务`);
  } catch (e: any) {
    if (e !== 'cancel' && e !== 'close') ElMessage.error(e?.response?.data?.message || '恢复失败');
  }
}

async function encryptLegacy() {
  try {
    const r = await systemApi.encryptLegacyTokens();
    migrateResult.value = r;
    ElMessage.success(`迁移完成：${r.migrated} 条`);
  } catch (e: any) {
    ElMessage.error(e?.response?.data?.message || '迁移失败');
  }
}

async function seedDemo() {
  seeding.value = true;
  try {
    const res = await esiApi.seedDemo();
    ElMessage.success(`演示数据已导入：${res.orgs} 个组织，${res.members} 名成员`);
    demoSeeded.value = true;
    logs.value = await esiApi.logs();
  } finally {
    seeding.value = false;
  }
}

async function clearDemo() {
  await ElMessageBox.confirm('确认清空所有示例数据（演示组织、成员、税单、资产、钱包）？真实数据不受影响。', '提示', {
    type: 'warning',
  });
  clearing.value = true;
  try {
    const res = await esiApi.clearDemo();
    ElMessage.success(
      `已清空：组织 ${res.deletedOrgs}、成员 ${res.deletedMembers}、税单 ${res.deletedTaxes}、钱包 ${res.deletedBalances}、资产 ${res.deletedAssets}`,
    );
    demoSeeded.value = false;
    logs.value = await esiApi.logs();
  } finally {
    clearing.value = false;
  }
}
</script>

<style scoped>
.panel {
  background: #111834;
  border: 1px solid #1e2942;
  border-radius: 12px;
  padding: 16px;
}
.panel-title {
  font-size: 14px;
  font-weight: 600;
  color: #c6cfe8;
  margin-bottom: 12px;
}
.panel-actions {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  margin-bottom: 8px;
}
.health-summary {
  font-size: 12px;
  color: #7d89a8;
  margin-bottom: 10px;
}
.health-summary .ok {
  color: #67c23a;
}
.sec-item {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 8px;
}
.sec-desc {
  font-size: 12px;
  color: #7d89a8;
  line-height: 1.8;
}
.sec-desc code {
  background: #16203c;
  padding: 2px 6px;
  border-radius: 4px;
  color: #8fa8ff;
}
.sec-result {
  font-size: 12px;
  color: #67c23a;
  margin-top: 8px;
}
.hint {
  font-size: 12px;
  color: #5b6780;
  line-height: 1.6;
}
.muted {
  font-size: 12px;
  color: #5b6780;
}
.backup-list {
  margin-top: 12px;
}
.backup-item {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  font-size: 12px;
  color: #9aa5c1;
  padding: 8px 0;
  border-bottom: 1px solid #1e2942;
}
.backup-actions {
  display: flex;
  gap: 6px;
}
.dark-table {
  --el-table-bg-color: transparent;
  --el-table-tr-bg-color: transparent;
  --el-table-header-bg-color: #151d3a;
  --el-table-border-color: #1e2942;
  --el-table-text-color: #c6cfe8;
  --el-table-header-text-color: #7d89a8;
  --el-table-row-hover-bg-color: #16203c;
}
</style>
