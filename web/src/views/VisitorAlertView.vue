<template>
  <div>
    <div class="toolbar">
      <div>
        <div class="page-title">来人预警</div>
        <div class="page-sub">提交本地来人 → 识别角色/军团/联盟 → 按许可规则判定 → 站内信/Webhook 提示。</div>
      </div>
      <el-button size="small" :loading="loading" @click="refreshAll"><el-icon><Refresh /></el-icon>刷新</el-button>
    </div>

    <el-tabs v-model="tab" class="visitor-tabs">
      <!-- 提交判定 -->
      <el-tab-pane label="提交判定" name="submit">
        <el-row :gutter="16">
          <el-col :span="9">
            <div class="panel">
              <div class="panel-title">模拟客户端提交</div>
              <div class="hint">输入游戏内角色名（需与 ESI 角色名完全一致）。</div>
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

            <div v-if="lastResult" class="panel result-panel">
              <div class="panel-title">最近一次判定</div>
              <div class="verdict-line">
                <el-tag :type="verdictType(lastResult.verdict)" effect="dark" size="small">{{ verdictLabel(lastResult.verdict) }}</el-tag>
                <el-tag size="small" effect="plain" type="info">{{ sourceLabel(lastResult.matchSource) }}</el-tag>
              </div>
              <div class="reason-box">{{ lastResult.reason }}</div>
              <div class="kv"><span>角色</span><b>{{ lastResult.characterName || '—' }}<template v-if="lastResult.characterId"> #{{ lastResult.characterId }}</template></b></div>
              <div class="kv"><span>军团</span><b>{{ lastResult.corporationName || (lastResult.corporationId ? '#'+lastResult.corporationId : '—') }}</b></div>
              <div class="kv"><span>联盟</span><b>{{ lastResult.allianceName || (lastResult.allianceId ? '#'+lastResult.allianceId : '—') }}</b></div>
              <div class="kv"><span>外交</span><b>{{ lastResult.relation || '无记录' }}</b></div>
              <div class="kv"><span>提示</span><b>{{ lastResult.shouldAlert ? '已推送' : '不推送' }}</b></div>
            </div>
          </el-col>

          <el-col :span="15">
            <div class="panel">
              <div class="panel-title">预警记录</div>
              <div class="hint">判定来源与理由完整留痕，非放行判定推送站内信与 webhook（event=visitor）。</div>
              <el-table :data="list" size="small" class="dark-table" style="width:100%;margin-top:10px" v-loading="loading">
                <el-table-column label="判定" width="90">
                  <template #default="{ row }"><el-tag :type="verdictType(row.verdict)" size="small" effect="plain">{{ verdictLabel(row.verdict) }}</el-tag></template>
                </el-table-column>
                <el-table-column label="角色" min-width="120">
                  <template #default="{ row }">{{ row.characterName || row.submittedName }}</template>
                </el-table-column>
                <el-table-column label="军团 / 联盟" min-width="160">
                  <template #default="{ row }">{{ row.corporationName || '—' }} / {{ row.allianceName || '—' }}</template>
                </el-table-column>
                <el-table-column label="判定来源" width="110">
                  <template #default="{ row }"><el-tag size="small" effect="plain" type="info">{{ sourceLabel(row.matchSource) }}</el-tag></template>
                </el-table-column>
                <el-table-column prop="reason" label="理由" min-width="200" show-overflow-tooltip />
                <el-table-column label="时间" width="140">
                  <template #default="{ row }">{{ fmt(row.createdAt) }}</template>
                </el-table-column>
                <el-table-column label="状态" width="120">
                  <template #default="{ row }">
                    <el-select :model-value="row.status" size="small" style="width:100px" @change="(v: string) => updateStatus(row, v)">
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
      </el-tab-pane>

      <!-- 许可规则 -->
      <el-tab-pane label="许可规则" name="rules">
        <div class="panel">
          <div class="rule-header">
            <div>
              <div class="panel-title">许可规则</div>
              <div class="hint">判定优先级：角色专属 → 联盟 → 军团 → 本组织成员 → 外交蓝/红名单 → 默认。同级按优先级数值降序。</div>
            </div>
            <el-button v-if="isAdmin" size="small" type="primary" @click="openRuleDialog()">新增规则</el-button>
          </div>
          <el-table :data="rules" size="small" class="dark-table" style="width:100%;margin-top:12px" v-loading="rulesLoading">
            <el-table-column label="范围" width="90">
              <template #default="{ row }"><el-tag size="small" :type="scopeTag(row.scope)" effect="plain">{{ scopeLabel(row.scope) }}</el-tag></template>
            </el-table-column>
            <el-table-column label="目标" min-width="160">
              <template #default="{ row }">{{ row.targetName || '#' + row.targetId }} <span class="muted">#{{ row.targetId }}</span></template>
            </el-table-column>
            <el-table-column label="动作" width="90">
              <template #default="{ row }"><el-tag :type="verdictType(row.action)" size="small" effect="dark">{{ verdictLabel(row.action) }}</el-tag></template>
            </el-table-column>
            <el-table-column prop="priority" label="优先级" width="80" align="center" />
            <el-table-column label="启用" width="70" align="center">
              <template #default="{ row }"><el-tag :type="row.enabled ? 'success' : 'info'" size="small" effect="plain">{{ row.enabled ? '是' : '否' }}</el-tag></template>
            </el-table-column>
            <el-table-column prop="note" label="备注" min-width="160" show-overflow-tooltip />
            <el-table-column v-if="isAdmin" label="操作" width="130">
              <template #default="{ row }">
                <el-button size="small" text type="primary" @click="openRuleDialog(row)">编辑</el-button>
                <el-button size="small" text type="danger" @click="deleteRule(row)">删除</el-button>
              </template>
            </el-table-column>
          </el-table>
          <el-empty v-if="!rules.length" description="暂无规则，将按外交名单与默认策略判定" :image-size="50" />
        </div>
      </el-tab-pane>
    </el-tabs>

    <el-dialog v-model="ruleDialog" :title="editingRule ? '编辑许可规则' : '新增许可规则'" width="500px" destroy-on-close>
      <el-form label-position="top" size="small">
        <el-form-item label="范围">
          <el-select v-model="ruleForm.scope" style="width:100%">
            <el-option label="角色专属" value="character" />
            <el-option label="联盟" value="alliance" />
            <el-option label="军团" value="corporation" />
          </el-select>
        </el-form-item>
        <el-form-item label="目标 ID">
          <el-input v-model.number="ruleForm.targetId" type="number" placeholder="角色/军团/联盟 ID" />
        </el-form-item>
        <el-form-item label="目标名称（可选）">
          <el-input v-model="ruleForm.targetName" placeholder="便于识别的名称" />
        </el-form-item>
        <el-form-item label="动作">
          <el-select v-model="ruleForm.action" style="width:100%">
            <el-option label="放行（不提示）" value="allow" />
            <el-option label="中立提醒" value="warn" />
            <el-option label="红名警告" value="red" />
          </el-select>
        </el-form-item>
        <el-form-item label="优先级">
          <el-input v-model.number="ruleForm.priority" type="number" placeholder="数值越大越优先，默认 0" />
        </el-form-item>
        <el-form-item label="备注">
          <el-input v-model="ruleForm.note" placeholder="规则说明" />
        </el-form-item>
      </el-form>
      <template #footer>
        <el-button size="small" @click="ruleDialog = false">取消</el-button>
        <el-button size="small" type="primary" :loading="savingRule" @click="saveRule">保存</el-button>
      </template>
    </el-dialog>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue';
import { ElMessage, ElMessageBox } from 'element-plus';
import { Refresh } from '@element-plus/icons-vue';
import { visitorApi } from '../api';
import { useUserStore } from '../stores/user';

const auth = useUserStore();
const isAdmin = computed(() => ['super_admin', 'admin'].includes(auth.user?.role || ''));

const tab = ref('submit');
const loading = ref(false);
const submitting = ref(false);
const list = ref<any[]>([]);
const lastResult = ref<any>(null);
const form = reactive({ name: '', note: '' });

const rules = ref<any[]>([]);
const rulesLoading = ref(false);
const ruleDialog = ref(false);
const editingRule = ref<any>(null);
const savingRule = ref(false);
const ruleForm = reactive<any>({ scope: 'corporation', targetId: undefined, targetName: '', action: 'warn', priority: 0, note: '' });

onMounted(refreshAll);

async function refreshAll() {
  await Promise.all([loadList(), loadRules()]);
}
async function loadList() {
  loading.value = true;
  try { list.value = await visitorApi.list(50) as any; }
  catch { /* 拦截器已提示 */ }
  finally { loading.value = false; }
}
async function loadRules() {
  rulesLoading.value = true;
  try { rules.value = await visitorApi.rules() as any; }
  catch { /* 拦截器已提示 */ }
  finally { rulesLoading.value = false; }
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
  } finally { submitting.value = false; }
}
async function updateStatus(row: any, status: string) {
  try { await visitorApi.updateStatus(row.id, status); row.status = status; }
  catch { /* 拦截器已提示 */ }
}

function openRuleDialog(rule?: any) {
  editingRule.value = rule || null;
  Object.assign(ruleForm, rule ? {
    scope: rule.scope, targetId: rule.targetId, targetName: rule.targetName || '',
    action: rule.action, priority: rule.priority, note: rule.note || '',
  } : { scope: 'corporation', targetId: undefined, targetName: '', action: 'warn', priority: 0, note: '' });
  ruleDialog.value = true;
}
async function saveRule() {
  savingRule.value = true;
  try {
    const payload = { ...ruleForm };
    if (editingRule.value) await visitorApi.updateRule(editingRule.value.id, payload);
    else await visitorApi.createRule(payload);
    ElMessage.success('规则已保存');
    ruleDialog.value = false;
    await loadRules();
  } catch { /* 拦截器已提示 */ }
  finally { savingRule.value = false; }
}
async function deleteRule(row: any) {
  try {
    await ElMessageBox.confirm(`确认删除规则「${row.targetName || '#' + row.targetId}」？`, '提示', { type: 'warning' });
    await visitorApi.deleteRule(row.id);
    ElMessage.success('已删除');
    await loadRules();
  } catch { /* 取消 */ }
}

function verdictType(v: string) { return v === 'red' ? 'danger' : v === 'warn' ? 'warning' : v === 'allow' ? 'success' : 'info'; }
function verdictLabel(v: string) { return ({ allow: '放行', warn: '中立提醒', red: '红名警告', unknown: '身份未知' } as any)[v] || v; }
function sourceLabel(s: string) {
  return ({ 'rule-character': '角色规则', 'rule-alliance': '联盟规则', 'rule-corporation': '军团规则', member: '本组织成员', diplomacy: '外交名单', default: '默认策略' } as any)[s] || s || '—';
}
function scopeLabel(s: string) { return ({ character: '角色', alliance: '联盟', corporation: '军团' } as any)[s] || s; }
function scopeTag(s: string) { return s === 'character' ? 'danger' : s === 'alliance' ? 'warning' : 'primary'; }
function fmt(d: string) { return d ? new Date(d).toLocaleString() : '—'; }
</script>

<style scoped>
.toolbar { display:flex; justify-content:space-between; align-items:flex-start; margin-bottom:12px; }
.page-title { font-size:18px; font-weight:600; color:#eef2ff; }
.page-sub { font-size:12px; color:#7d89a8; margin-top:6px; }
.panel { background:#0a1226; border:1px solid #1b2740; border-radius:12px; padding:16px; }
.panel-title { font-size:14px; font-weight:600; color:#c6cfe8; margin-bottom:6px; }
.hint { font-size:12px; color:#7d89a8; line-height:1.6; }
.verdict-line { display:flex; align-items:center; gap:8px; margin:10px 0; }
.reason-box { font-size:12px; color:#5eead4; background:#07152a; border-left:2px solid #5eead4; padding:8px 10px; border-radius:4px; margin-bottom:8px; }
.kv { display:flex; justify-content:space-between; gap:12px; padding:6px 0; font-size:12px; border-bottom:1px solid #1b2740; }
.kv span { color:#7d89a8; }
.kv b { color:#c6cfe8; font-weight:500; text-align:right; word-break:break-all; }
.muted { color:#7d89a8; font-size:11px; }
.result-panel { margin-top:16px; border-color:#2a4a55; }
.rule-header { display:flex; justify-content:space-between; align-items:flex-start; gap:16px; }
.dark-table { --el-table-bg-color:transparent; --el-table-tr-bg-color:transparent; --el-table-header-bg-color:#111c36; --el-table-border-color:#1b2740; --el-table-text-color:#c6cfe8; --el-table-header-text-color:#7d89a8; --el-table-row-hover-bg-color:#162746; }
</style>
