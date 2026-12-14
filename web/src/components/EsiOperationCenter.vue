<template>
  <div>
    <div class="op-toolbar">
      <div>
        <div class="panel-title">ESI 写操作</div>
        <div class="hint">仅显示超级管理员已开启的功能；执行仍需角色具备对应 scope。所有操作均记入审计日志。</div>
      </div>
      <div class="op-account">
        <span class="hint">操作角色</span>
        <el-select v-model="selectedCharId" placeholder="选择已授权角色" size="small" style="width: 220px" @change="resetForm">
          <el-option v-for="a in accounts" :key="a.characterId" :label="`${a.characterName || a.characterId}`" :value="a.characterId" />
        </el-select>
        <el-button size="small" text type="primary" :loading="loading" @click="loadAll">刷新</el-button>
      </div>
    </div>

    <div v-if="!enabledFeatures.length" class="op-empty">
      <el-empty description="暂无已开启的写操作功能，请联系超级管理员在系统设置中开启" :image-size="70" />
    </div>

    <div v-else class="op-grid">
      <div v-for="f in enabledFeatures" :key="f.key" class="op-card" @click="openOp(f)">
        <div class="op-card-head">
          <span class="op-label">{{ f.label }}</span>
          <el-tag :type="f.risk === 'high' ? 'danger' : f.risk === 'medium' ? 'warning' : 'success'" size="small" effect="plain">
            {{ f.risk === 'high' ? '高风险' : f.risk === 'medium' ? '中风险' : '低风险' }}
          </el-tag>
        </div>
        <div class="op-desc">{{ f.description }}</div>
        <div class="op-group">{{ f.group }}</div>
      </div>
    </div>

    <el-dialog v-model="dialogVisible" :title="`${currentOp?.label || '操作'} — ${selectedCharName}`" width="560px" destroy-on-close>
      <template v-if="currentOp">
        <div class="op-dialog-hint">
          所需权限：<code>{{ currentOp.scopes.join(' ') }}</code>
        </div>
        <el-form label-position="top" size="small">
          <el-form-item v-for="field in visibleFields" :key="field.key" :label="field.label">
            <el-input
              v-if="field.type === 'text'"
              v-model="form[field.key]"
              :placeholder="field.placeholder"
              clearable
            />
            <el-input
              v-else-if="field.type === 'textarea'"
              v-model="form[field.key]"
              type="textarea"
              :rows="4"
              :placeholder="field.placeholder"
            />
            <el-input-number
              v-else-if="field.type === 'number'"
              v-model="form[field.key]"
              controls-position="right"
              style="width: 100%"
            />
            <el-select v-else-if="field.type === 'select'" v-model="form[field.key]" style="width: 100%">
              <el-option v-for="o in field.options || []" :key="String(o.value)" :label="o.label" :value="o.value" />
            </el-select>
            <el-switch v-else-if="field.type === 'switch'" v-model="form[field.key]" />
            <div v-if="field.help" class="hint" style="margin-top: 4px">{{ field.help }}</div>
          </el-form-item>
        </el-form>
      </template>
      <template #footer>
        <el-button size="small" @click="dialogVisible = false">取消</el-button>
        <el-button size="small" type="primary" :loading="submitting" :disabled="!selectedCharId" @click="submitOp">
          {{ currentOp?.risk === 'high' ? '确认执行（高风险）' : '执行' }}
        </el-button>
      </template>
    </el-dialog>

    <div class="panel" style="margin-top: 8px">
      <div class="panel-title">最近操作结果</div>
      <div v-for="r in results.slice(0, 8)" :key="r.id" class="result-item">
        <el-tag :type="r.ok ? 'success' : 'danger'" size="small" effect="plain">{{ r.ok ? '成功' : '失败' }}</el-tag>
        <span class="result-time">{{ r.time }}</span>
        <span>{{ r.feature }} · {{ r.action }}</span>
        <span class="hint">{{ r.message }}</span>
      </div>
      <el-empty v-if="!results.length" description="尚未执行任何写操作" :image-size="50" />
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue';
import { ElMessage, ElMessageBox } from 'element-plus';
import { authApi, esiWriteApi } from '../api';

type FieldType = 'text' | 'textarea' | 'number' | 'select' | 'switch';
interface OpField {
  key: string;
  label: string;
  type: FieldType;
  placeholder?: string;
  options?: { label: string; value: string | number | boolean }[];
  default?: any;
  help?: string;
  visible?: (f: Record<string, any>) => boolean;
}
interface OpDef {
  feature: string;
  fields: OpField[];
  build: (f: Record<string, any>) => Record<string, any>;
  call: (id: number, body: any) => Promise<any>;
}

const RISK_CONFIRM = '此操作将直接作用于游戏内角色，请确认无误。';

function numList(v: any): number[] {
  return String(v || '')
    .split(/[,\s]+/)
    .map((s) => Number(s))
    .filter((n) => Number.isFinite(n) && n > 0);
}

const OPS: Record<string, OpDef> = {
  'mail.send': {
    feature: 'mail.send',
    fields: [
      { key: 'recipients', label: '收件人角色ID（多个用逗号分隔）', type: 'text', placeholder: '例如 12345678, 87654321' },
      { key: 'subject', label: '标题', type: 'text' },
      { key: 'body', label: '正文', type: 'textarea' },
    ],
    build: (f) => ({ recipients: numList(f.recipients).map((id) => ({ recipient_id: id, recipient_type: 'character' })), subject: f.subject, body: f.body }),
    call: (id, b) => esiWriteApi.sendMail(id, b),
  },
  'mail.organize': {
    feature: 'mail.organize',
    fields: [
      { key: 'action', label: '操作', type: 'select', default: 'read', options: [{ label: '标记已读', value: 'read' }, { label: '删除', value: 'delete' }, { label: '修改标签', value: 'label' }] },
      { key: 'mailId', label: '邮件ID', type: 'number' },
      { key: 'labelIds', label: '标签ID（逗号分隔）', type: 'text', visible: (f) => f.action === 'label' },
    ],
    build: (f) => ({ action: f.action, mailId: f.mailId, labelIds: numList(f.labelIds) }),
    call: (id, b) => esiWriteApi.organizeMail(id, b),
  },
  'calendar.respond': {
    feature: 'calendar.respond',
    fields: [
      { key: 'eventId', label: '事件ID', type: 'number' },
      { key: 'response', label: '响应', type: 'select', default: 'accepted', options: [{ label: '接受', value: 'accepted' }, { label: '暂定', value: 'tentative' }, { label: '拒绝', value: 'declined' }] },
    ],
    build: (f) => ({ eventId: f.eventId, response: f.response }),
    call: (id, b) => esiWriteApi.respondCalendar(id, b),
  },
  'calendar.manage': {
    feature: 'calendar.manage',
    fields: [
      { key: 'action', label: '操作', type: 'select', default: 'create', options: [{ label: '创建', value: 'create' }, { label: '修改', value: 'update' }, { label: '删除', value: 'delete' }] },
      { key: 'eventId', label: '事件ID', type: 'number', visible: (f) => f.action !== 'create' },
      { key: 'title', label: '标题', type: 'text', visible: (f) => f.action !== 'delete' },
      { key: 'date', label: '开始时间（ISO 8601）', type: 'text', placeholder: '2026-12-20T19:00:00', visible: (f) => f.action !== 'delete' },
      { key: 'duration', label: '时长（分钟）', type: 'number', default: 60, visible: (f) => f.action !== 'delete' },
      { key: 'description', label: '说明', type: 'textarea', visible: (f) => f.action !== 'delete' },
    ],
    build: (f) => ({ action: f.action, eventId: f.eventId, title: f.title, date: f.date, duration: f.duration, description: f.description }),
    call: (id, b) => esiWriteApi.manageCalendar(id, b),
  },
  'ui.openWindow': {
    feature: 'ui.openWindow',
    fields: [
      { key: 'window', label: '窗口类型', type: 'select', default: 'information', options: [{ label: '物品信息', value: 'information' }, { label: '合同', value: 'contract' }, { label: '市场详情', value: 'marketdetails' }, { label: '新邮件', value: 'newmail' }] },
      { key: 'targetId', label: '类型ID / 合同ID', type: 'number', help: 'newmail 窗口可留 0' },
    ],
    build: (f) => ({ window: f.window, targetId: f.targetId }),
    call: (id, b) => esiWriteApi.openWindow(id, b),
  },
  'ui.waypoint': {
    feature: 'ui.waypoint',
    fields: [
      { key: 'destinationId', label: '目标星系ID', type: 'number' },
      { key: 'clearOtherWaypoints', label: '清除其他航点', type: 'switch', default: true },
      { key: 'addToBeginning', label: '插到队列开头', type: 'switch', default: false },
    ],
    build: (f) => ({ destinationId: f.destinationId, clearOtherWaypoints: f.clearOtherWaypoints, addToBeginning: f.addToBeginning }),
    call: (id, b) => esiWriteApi.setWaypoint(id, b),
  },
  'contacts.write': {
    feature: 'contacts.write',
    fields: [
      { key: 'action', label: '操作', type: 'select', default: 'add', options: [{ label: '添加', value: 'add' }, { label: '修改', value: 'update' }, { label: '删除', value: 'delete' }, { label: '公告', value: 'announcement' }] },
      { key: 'contactIds', label: '联系人ID（逗号分隔）', type: 'text', visible: (f) => f.action !== 'announcement' },
      { key: 'standing', label: '声望（-10 ~ 10）', type: 'number', default: 10, visible: (f) => f.action === 'add' || f.action === 'update' },
      { key: 'message', label: '公告内容', type: 'textarea', visible: (f) => f.action === 'announcement' },
    ],
    build: (f) => ({ action: f.action, contactIds: numList(f.contactIds), standing: f.standing, message: f.message }),
    call: (id, b) => esiWriteApi.contacts(id, b),
  },
  'bookmarks.write': {
    feature: 'bookmarks.write',
    fields: [
      { key: 'action', label: '操作', type: 'select', default: 'create', options: [{ label: '创建', value: 'create' }, { label: '删除', value: 'delete' }] },
      { key: 'bookmarkId', label: '书签ID', type: 'number', visible: (f) => f.action === 'delete' },
      { key: 'folderId', label: '书签文件夹ID', type: 'number', visible: (f) => f.action === 'create' },
      { key: 'locationId', label: '位置ID', type: 'number', visible: (f) => f.action === 'create' },
      { key: 'name', label: '名称', type: 'text', visible: (f) => f.action === 'create' },
      { key: 'note', label: '备注', type: 'textarea', visible: (f) => f.action === 'create' },
    ],
    build: (f) => ({ action: f.action, bookmarkId: f.bookmarkId, folderId: f.folderId, locationId: f.locationId, name: f.name, note: f.note }),
    call: (id, b) => esiWriteApi.bookmarks(id, b),
  },
  'fittings.write': {
    feature: 'fittings.write',
    fields: [
      { key: 'action', label: '操作', type: 'select', default: 'create', options: [{ label: '创建', value: 'create' }, { label: '删除', value: 'delete' }] },
      { key: 'fittingId', label: '配装ID', type: 'number', visible: (f) => f.action === 'delete' },
      { key: 'name', label: '配装名称', type: 'text', visible: (f) => f.action === 'create' },
      { key: 'shipTypeId', label: '舰船类型ID', type: 'number', visible: (f) => f.action === 'create' },
      { key: 'items', label: '装备（JSON 数组）', type: 'textarea', placeholder: '[{"flag":1,"quantity":1,"type_id":1234}]', visible: (f) => f.action === 'create' },
    ],
    build: (f) => {
      let items: any[] = [];
      try { items = JSON.parse(f.items || '[]'); } catch { items = []; }
      return { action: f.action, fittingId: f.fittingId, name: f.name, shipTypeId: f.shipTypeId, items };
    },
    call: (id, b) => esiWriteApi.fittings(id, b),
  },
  'orders.cancel': {
    feature: 'orders.cancel',
    fields: [
      { key: 'orderId', label: '挂单ID', type: 'number' },
      { key: 'ownerType', label: '归属', type: 'select', default: 'character', options: [{ label: '角色', value: 'character' }, { label: '军团', value: 'corporation' }] },
    ],
    build: (f) => ({ orderId: f.orderId, ownerType: f.ownerType }),
    call: (id, b) => esiWriteApi.cancelOrder(id, b),
  },
  'contracts.respond': {
    feature: 'contracts.respond',
    fields: [
      { key: 'contractId', label: '合同ID', type: 'number' },
      { key: 'action', label: '操作', type: 'select', default: 'accept', options: [{ label: '接受', value: 'accept' }, { label: '拒绝', value: 'decline' }] },
    ],
    build: (f) => ({ contractId: f.contractId, action: f.action }),
    call: (id, b) => esiWriteApi.contracts(id, b),
  },
  'skills.queue': {
    feature: 'skills.queue',
    fields: [
      { key: 'action', label: '操作', type: 'select', default: 'add', options: [{ label: '添加技能', value: 'add' }, { label: '移除队列项', value: 'remove' }] },
      { key: 'skillId', label: '技能ID', type: 'number', visible: (f) => f.action === 'add' },
      { key: 'level', label: '目标等级（1-5）', type: 'number', default: 5, visible: (f) => f.action === 'add' },
      { key: 'queuePosition', label: '队列位置（从 0 开始）', type: 'number', visible: (f) => f.action === 'remove' },
    ],
    build: (f) => ({ action: f.action, skillId: f.skillId, level: f.level, queuePosition: f.queuePosition }),
    call: (id, b) => esiWriteApi.skills(id, b),
  },
  'clones.manage': {
    feature: 'clones.manage',
    fields: [
      { key: 'action', label: '操作', type: 'select', default: 'activate', options: [{ label: '激活克隆', value: 'activate' }, { label: '购买克隆', value: 'buy' }] },
      { key: 'cloneId', label: '克隆ID', type: 'number', visible: (f) => f.action === 'activate' },
      { key: 'typeId', label: '克隆类型ID', type: 'number', visible: (f) => f.action === 'buy' },
      { key: 'name', label: '克隆名称', type: 'text', visible: (f) => f.action === 'buy' },
    ],
    build: (f) => ({ action: f.action, cloneId: f.cloneId, typeId: f.typeId, name: f.name }),
    call: (id, b) => esiWriteApi.clones(id, b),
  },
  'fleet.manage': {
    feature: 'fleet.manage',
    fields: [
      { key: 'action', label: '操作', type: 'select', default: 'create', options: [
        { label: '创建舰队', value: 'create' }, { label: '解散舰队', value: 'disband' }, { label: '邀请成员', value: 'invite' },
        { label: '踢出成员', value: 'kick' }, { label: '设置成员职位', value: 'setRole' }, { label: '更新舰队', value: 'update' },
        { label: '添加联队', value: 'addWing' }, { label: '删除联队', value: 'deleteWing' }, { label: '重命名联队', value: 'renameWing' },
        { label: '添加小队', value: 'addSquad' }, { label: '删除小队', value: 'deleteSquad' }, { label: '重命名小队', value: 'renameSquad' },
      ] },
      { key: 'fleetId', label: '舰队ID', type: 'number', visible: (f) => f.action !== 'create' },
      { key: 'memberId', label: '成员角色ID', type: 'number', visible: (f) => ['invite', 'kick', 'setRole'].includes(f.action) },
      { key: 'role', label: '职位', type: 'select', default: 'squad_member', visible: (f) => ['invite', 'setRole'].includes(f.action), options: [
        { label: '舰队指挥', value: 'fleet_commander' }, { label: '联队指挥', value: 'wing_commander' },
        { label: '小队指挥', value: 'squad_commander' }, { label: '小队成员', value: 'squad_member' },
      ] },
      { key: 'wingId', label: '联队ID', type: 'number', visible: (f) => ['invite', 'setRole', 'deleteWing', 'renameWing', 'addSquad'].includes(f.action) },
      { key: 'squadId', label: '小队ID', type: 'number', visible: (f) => ['deleteSquad', 'renameSquad'].includes(f.action) },
      { key: 'name', label: '名称', type: 'text', visible: (f) => ['renameWing', 'renameSquad'].includes(f.action) },
      { key: 'motd', label: '舰队公告', type: 'textarea', visible: (f) => f.action === 'update' || f.action === 'create' },
    ],
    build: (f) => ({ ...f }),
    call: (id, b) => esiWriteApi.fleet(id, b),
  },
  'assets.move': {
    feature: 'assets.move',
    fields: [
      { key: 'itemId', label: '物品ID', type: 'number' },
      { key: 'destinationFlag', label: '目标位置标志位', type: 'number', help: '例如 2 = 货舱，常见值可参考 ESI 文档' },
      { key: 'quantity', label: '数量', type: 'number', default: 1 },
      { key: 'ownerType', label: '归属', type: 'select', default: 'character', options: [{ label: '角色', value: 'character' }, { label: '军团', value: 'corporation' }] },
    ],
    build: (f) => ({ itemId: f.itemId, destinationFlag: f.destinationFlag, quantity: f.quantity, ownerType: f.ownerType }),
    call: (id, b) => esiWriteApi.moveAsset(id, b),
  },
};

const loading = ref(false);
const submitting = ref(false);
const features = ref<any[]>([]);
const accounts = ref<any[]>([]);
const selectedCharId = ref<number | null>(null);
const dialogVisible = ref(false);
const currentFeature = ref('');
const form = reactive<Record<string, any>>({});
const results = ref<{ id: number; ok: boolean; time: string; feature: string; action: string; message: string }[]>([]);
let resultSeq = 0;

const enabledFeatures = computed(() => features.value.filter((f) => f.enabled && OPS[f.key]));
const selectedCharName = computed(() => {
  const a = accounts.value.find((x) => x.characterId === selectedCharId.value);
  return a?.characterName || String(selectedCharId.value || '');
});
const currentMeta = computed(() => features.value.find((f) => f.key === currentFeature.value));
const currentOp = computed(() => {
  const def = OPS[currentFeature.value];
  const meta = currentMeta.value;
  return def && meta ? { ...def, ...meta } : null;
});
const visibleFields = computed(() => (currentOp.value?.fields || []).filter((f) => !f.visible || f.visible(form)));

onMounted(loadAll);

async function loadAll() {
  loading.value = true;
  try {
    const [f, a] = await Promise.all([esiWriteApi.features(), authApi.accounts()]);
    features.value = f as any;
    accounts.value = a as any;
    if (!selectedCharId.value && accounts.value.length) selectedCharId.value = accounts.value[0].characterId;
  } catch {
    // 拦截器已提示
  } finally {
    loading.value = false;
  }
}

function resetForm() {
  Object.keys(form).forEach((k) => delete form[k]);
}

function openOp(f: any) {
  currentFeature.value = f.key;
  resetForm();
  for (const field of (OPS[f.key]?.fields || [])) {
    form[field.key] = field.default !== undefined ? field.default : (field.type === 'number' ? undefined : '');
  }
  dialogVisible.value = true;
}

async function submitOp() {
  const op = currentOp.value;
  const meta = currentMeta.value;
  if (!op || !selectedCharId.value) return;
  try {
    if (meta?.risk === 'high') {
      await ElMessageBox.confirm(`${RISK_CONFIRM}\n功能：${meta.label} · 角色：${selectedCharName.value}`, '高风险操作确认', { type: 'warning' });
    }
    submitting.value = true;
    const body = op.build(form);
    const res = await op.call(selectedCharId.value, body);
    const ok = true;
    const message = res ? JSON.stringify(res).slice(0, 160) : '执行成功';
    results.value.unshift({ id: ++resultSeq, ok, time: new Date().toLocaleString(), feature: op.feature, action: String(form.action || 'execute'), message });
    ElMessage.success('操作成功');
    dialogVisible.value = false;
  } catch (e: any) {
    if (e === 'cancel' || e === 'close') return;
    const message = e?.response?.data?.message || e?.message || '操作失败';
    results.value.unshift({ id: ++resultSeq, ok: false, time: new Date().toLocaleString(), feature: op.feature, action: String(form.action || 'execute'), message });
  } finally {
    submitting.value = false;
  }
}
</script>

<style scoped>
.op-toolbar { display: flex; justify-content: space-between; align-items: flex-start; gap: 16px; margin-bottom: 16px; }
.op-account { display: flex; align-items: center; gap: 8px; }
.panel-title { font-size: 14px; font-weight: 600; color: #c6cfe8; margin-bottom: 6px; }
.hint { font-size: 12px; color: #7d89a8; }
.op-grid { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 12px; }
.op-card { background: #111834; border: 1px solid #1e2942; border-radius: 10px; padding: 14px; cursor: pointer; transition: all 0.2s; }
.op-card:hover { border-color: #4f7cff; background: #151d3a; transform: translateY(-1px); }
.op-card-head { display: flex; justify-content: space-between; align-items: center; gap: 8px; }
.op-label { font-size: 13px; font-weight: 600; color: #eef2ff; }
.op-desc { font-size: 11px; color: #7d89a8; line-height: 1.6; margin-top: 8px; min-height: 34px; }
.op-group { font-size: 11px; color: #4f7cff; margin-top: 8px; }
.op-dialog-hint { font-size: 12px; color: #7d89a8; margin-bottom: 12px; }
.op-dialog-hint code { color: #8fa8ff; font-size: 11px; word-break: break-all; }
.result-item { display: flex; align-items: center; gap: 10px; padding: 6px 0; font-size: 12px; color: #c6cfe8; border-bottom: 1px solid #1e2942; }
.result-time { color: #7d89a8; font-size: 11px; }
.panel { background: #111834; border: 1px solid #1e2942; border-radius: 12px; padding: 16px; }
@media (max-width: 1200px) { .op-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
</style>
