<template>
  <div>
    <div class="toolbar">
      <div>
        <div class="page-title">来人预警</div>
        <div class="page-sub">模拟客户端提交本地来人角色名，系统识别角色/军团/联盟并按外交许可判定是否提示。</div>
      </div>
      <el-button size="small" :loading="loading" @click="loadList"><el-icon><refresh /></el-icon>刷新</el-button>
    </div>

    <el-row :gutter="16">
      <el-col :span="9">
        <div class="panel">
          <div class="panel-title">模拟客户端提交</div>
          <div class="hint">输入游戏内角色名（需与 ESI 角色名完全一致）。提交后自动识别身份并判定许可。</div>
          <el-form label-position="top" size="small" style="margin-top:12px">
            <el-form-item label="角色名">
              <el-input v-model="form.name" placeholder="例如：Balana" clearable @keyup.enter="submit" />
            </el-form-item>
            <el-form-item label="备注（可选）">
              <el-input v-model="form.note" placeholder="本地场景说明，如：吉他跳进来的陌生人" />
            </el-form-item>
          </el-form>
          <el-button type="primary" size="small" :loading="submitting" :disabled="!form.name" @click="submit">提交并识别</el-button>
        </div>

        <div v-if="lastResult" class="panel result-panel" style="margin-top:16px">
          <div class="panel-title">最近一次判定</div>
          <div class="verdict-line">
            <el-tag :type="verdictType(lastResult.verdict)" effect="dark" size="small">{{ verdictLabel(lastResult.verdict) }}</el-tag>
            <span class="muted">{{ lastResult.submittedName }}</span>
          </div>
          <div class="kv"><span>角色</span><b>{{ lastResult.characterName || '—' }}<template v-if="lastResult.characterId"> #{{ lastResult.characterId }}</template></b></div>
          <div class="kv"><span>军团</span><b>{{ lastResult.corporationName || (lastResult.corporationId ? '#' + lastResult.corporationId : '—') }}</b></div>
          <div class="kv"><span>联盟</span><b>{{ lastResult.allianceName || (lastResult.allianceId ? '#' + lastResult.allianceId : '—') }}</b></div>
          <div class="kv"><span>外交</span><b>{{ lastResult.relation || '无记录' }}</b></div>
          <div class="kv"><span>提交人</span><b>{{ lastResult.submittedByUsername || '—' }}</b></div>
          <div v-if="lastResult.note" class="kv"><span>备注</span><b>{{ lastResult.note }}</b></div>
        </div>
      </el-col>

      <el-col :span="15">
        <div class="panel">
          <div class="panel-title">预警记录</div>
          <div class="hint">非放行判定会推送站内信与 webhook（event=visitor）。</div>
          <el-table :data="list" size="small" class="dark-table" style="width:100%;margin-top:10px" v-loading="loading">
            <el-table-column label="判定" width="90">
              <template #default="{ row }"><el-tag :type="verdictType(row.verdict)" size="small" effect="plain">{{ verdictLabel(row.verdict) }}</el-tag></template>
            </el-table-column>
            <el-table-column prop="characterName" label="角色" min-width="130">
              <template #default="{ row }">{{ row.characterName || row.submittedName }}</template>
            </el-table-column>
            <el-table-column label="军团 / 联盟" min-width="180">
              <template #default="{ row }">{{ row.corporationName || '—' }} / {{ row.allianceName || '—' }}</template>
            </el-table-column>
            <el-table-column prop="relation" label="外交" width="80">
              <template #default="{ row }">{{ row.relation || '—' }}</template>
            </el-table-column>
            <el-table-column prop="submittedByUsername" label="提交人" width="110" />
            <el-table-column label="时间" width="140">
              <template #default="{ row }">{{ fmt(row.createdAt) }}</template>
            </el-table-column>
            <el-table-column label="状态" width="130">
              <template #default="{ row }">
                <el-select :model-value="row.status" size="small" style="width:110px" @change="(v: string) => updateStatus(row, v)">
                  <el-option label="待处理" value="pending" />
                  <el-option label="已确认" value="confirmed" />
                  <el-option label="已忽略" value="dismissed" />
                </el-select>
              </template>
            </el-table-column>
          </el-table>
          <el-empty v-if="!list.length" description="暂无预警记录" :image-size="50" />
        </div>
      </el-col>
    </el-row>
  </div>
</template>

<script setup lang="ts">
import { onMounted, reactive, ref } from 'vue';
import { ElMessage } from 'element-plus';
import { visitorApi } from '../api';

const loading = ref(false);
const submitting = ref(false);
const list = ref<any[]>([]);
const lastResult = ref<any>(null);
const form = reactive({ name: '', note: '' });

onMounted(loadList);

async function loadList() {
  loading.value = true;
  try { list.value = await visitorApi.list(50) as any; }
  catch { /* 拦截器已提示 */ }
  finally { loading.value = false; }
}

async function submit() {
  submitting.value = true;
  try {
    lastResult.value = await visitorApi.submit({ name: form.name.trim(), note: form.note || undefined });
    ElMessage.success('提交完成');
    form.name = '';
    form.note = '';
    await loadList();
  } catch {
    // 拦截器已提示
  } finally {
    submitting.value = false;
  }
}

async function updateStatus(row: any, status: string) {
  try {
    await visitorApi.updateStatus(row.id, status);
    row.status = status;
  } catch { /* 拦截器已提示 */ }
}

function verdictType(v: string) { return v === 'red' ? 'danger' : v === 'warn' ? 'warning' : v === 'allow' ? 'success' : 'info'; }
function verdictLabel(v: string) {
  return ({ allow: '放行', warn: '中立提醒', red: '红名警告', unknown: '身份未知' } as any)[v] || v;
}
function fmt(d: string) { return d ? new Date(d).toLocaleString() : '—'; }
</script>

<style scoped>
.toolbar { display:flex; justify-content:space-between; align-items:flex-start; margin-bottom:16px; }
.page-title { font-size:18px; font-weight:600; color:#eef2ff; }
.page-sub { font-size:12px; color:#7d89a8; margin-top:6px; }
.panel { background:#111834; border:1px solid #1e2942; border-radius:12px; padding:16px; }
.panel-title { font-size:14px; font-weight:600; color:#c6cfe8; margin-bottom:6px; }
.hint { font-size:12px; color:#7d89a8; line-height:1.6; }
.verdict-line { display:flex; align-items:center; gap:10px; margin:10px 0; }
.kv { display:flex; justify-content:space-between; gap:12px; padding:6px 0; font-size:12px; border-bottom:1px solid #1e2942; }
.kv span { color:#7d89a8; }
.kv b { color:#c6cfe8; font-weight:500; text-align:right; word-break:break-all; }
.muted { color:#7d89a8; font-size:11px; }
.result-panel { border-color:#3a4a72; }
.dark-table { --el-table-bg-color:transparent; --el-table-tr-bg-color:transparent; --el-table-header-bg-color:#151d3a; --el-table-border-color:#1e2942; --el-table-text-color:#c6cfe8; --el-table-header-text-color:#7d89a8; --el-table-row-hover-bg-color:#16203c; }
</style>
