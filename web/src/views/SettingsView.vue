<template>
  <div class="settings-page">
    <!-- 身份概览：我是谁、拥有什么 -->
    <div class="identity-banner">
      <div class="identity-main">
        <el-avatar :size="48" class="identity-avatar">{{ initial }}</el-avatar>
        <div>
          <div class="identity-name">{{ displayName }}</div>
          <div class="identity-meta">
            <el-tag size="small" :type="isPlatform ? 'warning' : 'info'" effect="plain">
              {{ isPlatform ? '平台账号' : 'EVE 角色身份' }}
            </el-tag>
            <el-tag size="small" type="info" effect="plain">{{ roleLabel }}</el-tag>
          </div>
        </div>
      </div>
      <div class="identity-stats">
        <div class="stat">
          <div class="stat-value">{{ accounts.length }}</div>
          <div class="stat-label">EVE 角色</div>
        </div>
        <div class="stat">
          <div class="stat-value">{{ corpAuthedCount }}</div>
          <div class="stat-label">军团授权</div>
        </div>
        <div class="stat">
          <div class="stat-value" :class="{ danger: expiredCount > 0 }">{{ expiredCount }}</div>
          <div class="stat-label">Token 过期</div>
        </div>
      </div>
    </div>

    <el-tabs v-model="activeTab" class="settings-tabs">
      <!-- ============ 我的角色 ============ -->
      <el-tab-pane name="roles">
        <template #label><span class="tab-label">我的角色</span></template>
        <div class="panel">
          <div class="panel-header">
            <div>
              <div class="panel-title">{{ isPlatform ? '名下 EVE 角色' : '我的 EVE 角色' }}</div>
              <div class="hint">
                {{ isPlatform
                  ? '平台账号聚合名下所有角色的权限（并集）；每个角色仍可独立 SSO 登录。'
                  : '当前为 EVE 角色身份，仅拥有该角色自身权限。' }}
              </div>
            </div>
            <el-button type="primary" size="small" @click="activeTab = 'bind'">绑定新角色</el-button>
          </div>

          <el-table v-if="accounts.length" :data="accounts" style="width: 100%" class="dark-table">
            <el-table-column label="角色" min-width="180">
              <template #default="{ row }">
                <div class="char-cell">
                  <img v-if="row.avatarUrl" :src="row.avatarUrl" class="avatar" alt="" />
                  <div>
                    <div>{{ row.characterName }} <el-tag v-if="row.isMain" size="small" type="success" effect="plain">主</el-tag></div>
                    <div class="muted">{{ row.corporationName }}{{ row.allianceName ? ' / ' + row.allianceName : '' }}</div>
                  </div>
                </div>
              </template>
            </el-table-column>
            <el-table-column label="Token 状态" width="230" align="center">
              <template #default="{ row }">
                <div class="auth-cell">
                  <el-tag size="small" effect="plain" :type="tokenState(row, 'personal') === '正常' ? 'success' : tokenState(row, 'personal') === '未授权' ? 'info' : 'danger'">
                    个人：{{ tokenState(row, 'personal') }}
                  </el-tag>
                  <el-button
                    v-if="row.tokens?.personal?.authorized"
                    size="small" text
                    @click="refreshToken(row, 'personal')"
                  >刷新个人</el-button>
                  <el-tag size="small" effect="plain" :type="tokenState(row, 'corp') === '正常' ? 'warning' : tokenState(row, 'corp') === '未授权' ? 'info' : 'danger'">
                    军团：{{ tokenState(row, 'corp') }}
                  </el-tag>
                  <el-button
                    v-if="row.tokens?.corp?.authorized"
                    size="small" text
                    @click="refreshToken(row, 'corp')"
                  >刷新军团</el-button>
                </div>
              </template>
            </el-table-column>
            <el-table-column label="操作" width="270" align="center">
              <template #default="{ row }">
                <el-button size="small" text type="primary" @click="syncAccount(row)">同步</el-button>
                <el-button size="small" text type="warning" @click="reauth(row, 'personal')">重授个人</el-button>
                <el-button size="small" text type="warning" @click="reauth(row, 'corp')">
                  {{ row.tokens?.corp?.authorized ? '重授军团' : '升级军团' }}
                </el-button>
                <el-button size="small" text type="danger" @click="unbind(row)">解绑</el-button>
              </template>
            </el-table-column>
          </el-table>
          <el-empty v-else description="暂无 EVE 角色" :image-size="70">
            <el-button type="primary" size="small" @click="activeTab = 'bind'">去绑定角色</el-button>
          </el-empty>
        </div>

        <div v-if="isPlatform" class="panel">
          <div class="panel-title">平台账号密码</div>
          <div class="hint" style="margin-bottom: 10px">
            SSO 自动创建的账号默认没有密码，设置后即可用用户名密码登录；已有密码则填写当前密码后修改。
          </div>
          <el-form label-width="100px" style="max-width: 460px">
            <el-form-item label="当前密码">
              <el-input v-model="pwdForm.currentPassword" type="password" show-password placeholder="首次设置可留空" />
            </el-form-item>
            <el-form-item label="新密码">
              <el-input v-model="pwdForm.newPassword" type="password" show-password placeholder="至少 8 位" />
            </el-form-item>
            <el-form-item label="确认密码">
              <el-input v-model="pwdForm.confirm" type="password" show-password />
            </el-form-item>
            <el-form-item>
              <el-button type="primary" :loading="savingPwd" @click="savePassword">保存密码</el-button>
            </el-form-item>
          </el-form>
        </div>
      </el-tab-pane>

      <!-- ============ 绑定与授权 ============ -->
      <el-tab-pane name="bind">
        <template #label><span class="tab-label">绑定与授权</span></template>
        <div class="panel">
          <div class="step-head">
            <span class="step"><i>1</i> 选择权限范围</span>
            <span class="step-arrow">→</span>
            <span class="step"><i>2</i> 打开授权页</span>
            <span class="step-arrow">→</span>
            <span class="step"><i>3</i> 粘贴回调完成绑定</span>
          </div>

          <!-- 步骤 1：权限模板 + scope 勾选 -->
          <div class="step-block">
            <div class="step-title">1 · 选择权限范围</div>
            <div class="hint">
              参考云平台 RAM 的「系统策略 + 自定义策略」：先选模板，再按需勾选。高风险权限已标注，建议遵循最小权限原则。
            </div>
            <div class="tpl-row">
              <span class="tpl-label">权限模板</span>
              <el-select v-model="selectedTemplate" size="small" style="width: 170px" @change="applyTemplate">
                <el-option v-for="t in scopeTemplates" :key="t.id" :label="t.name" :value="t.id" />
              </el-select>
              <span class="hint">{{ currentTemplateDesc }}</span>
            </div>
            <div class="scope-summary">
              已选 <b>{{ selectedScopes.length }}</b> 项权限
              <el-tag size="small" :type="writeMode === 'personal' ? 'success' : writeMode === 'corp' ? 'warning' : 'danger'" effect="plain" class="risk-tag">
                写入{{ writeMode === 'both' ? '军团 + 个人 Token' : writeMode === 'corp' ? '军团 Token' : '个人 Token' }}
              </el-tag>
              <span v-if="highRiskCount" class="high-risk">其中高风险 {{ highRiskCount }} 项，请确认必要</span>
            </div>
            <div class="scope-groups">
              <div v-for="(items, category) in groupedScopes" :key="category" class="scope-group">
                <div class="scope-group-title">
                  {{ categoryLabel(category) }}（{{ items.length }}）
                  <span v-if="items.filter((s: any) => isAuthorized(s.id)).length" class="authorized-count">
                    已授权 {{ items.filter((s: any) => isAuthorized(s.id)).length }}
                  </span>
                </div>
                <el-checkbox
                  v-for="s in items"
                  :key="s.id"
                  v-model="selectedScopes"
                  :value="s.id"
                  class="scope-check"
                >
                  <span class="scope-name">{{ s.label }}</span>
                  <el-tag :type="riskType(s.risk)" size="small" effect="plain" class="risk-tag">
                    {{ riskLabel(s.risk) }}风险
                  </el-tag>
                  <el-tag v-if="isAuthorized(s.id)" type="success" size="small" effect="dark" class="authorized-tag">
                    已授权
                  </el-tag>
                  <span class="scope-desc">{{ s.description }}</span>
                </el-checkbox>
              </div>
            </div>
          </div>

          <!-- 步骤 2 + 3：授权与绑定 -->
          <div class="step-block">
            <div class="step-title">2 · 打开授权页面</div>
            <div class="bind-row">
              <el-button type="primary" :loading="scopeLinkLoading" @click="openCustomAuthorize">
                生成授权链接并打开
              </el-button>
              <span class="hint">授权完成后浏览器会停在 oauth2-redirect 页面，复制地址栏完整 URL 填入下方。</span>
            </div>

            <div class="step-title step-title-gap">3 · 粘贴回调 URL 完成绑定</div>
            <div class="bind-row">
              <el-input v-model="bindUrl" placeholder="粘贴授权完成后地址栏的完整 URL（含 code=...）" clearable />
              <el-button type="primary" :loading="binding" @click="doBind">绑定角色</el-button>
            </div>
          </div>

          <el-collapse class="sso-help">
            <el-collapse-item title="国服 SSO 授权说明（首次使用必读）" name="sso">
              <div class="hint">
                1. 首次授权前先访问 <a href="https://login.evepc.163.com/account/logoff" target="_blank" rel="noopener noreferrer"><code>login.evepc.163.com/account/logoff</code></a> 清理网易账号登录缓存；<br />
                2. 在弹窗中用网易账号登录并确认授权；<br />
                3. 授权后浏览器停在 <code>ali-esi.evepc.163.com/ui/oauth2-redirect.html</code>；<br />
                4. 复制地址栏完整 URL 粘贴到步骤 3，授权码有效期很短，请尽快提交。
              </div>
            </el-collapse-item>
          </el-collapse>

          <div v-if="!ssoConfigured" class="hint hint-box">
            当前为演示模式：网易官方未开放 client_id 申请，系统默认复用官方 ESI 网页自带 client_id
            (<code>bc90aa496a404724a93f41b4f4e97761</code>)，可直接绑定角色。
          </div>
        </div>
      </el-tab-pane>

      <!-- ============ 军团授权管理 ============ -->
      <el-tab-pane name="corpGrants">
        <template #label><span class="tab-label">军团授权</span></template>
        <div class="panel">
          <div class="panel-header">
            <div>
              <div class="panel-title">我的军团授权</div>
              <div class="hint">军团授权用于按组织维度访问成员、资产、财务等军团级数据；总监级授权由系统实测 ESI 权限后授予。</div>
            </div>
          </div>
          <el-table v-if="store.corpGrants.length" :data="store.corpGrants" size="small" style="width: 100%" class="dark-table">
            <el-table-column prop="orgName" label="组织" min-width="160" />
            <el-table-column label="级别" width="100">
              <template #default="{ row }">
                <el-tag size="small" :type="row.level === 'director' ? 'warning' : 'info'" effect="plain">
                  {{ levelLabel(row.level) }}
                </el-tag>
              </template>
            </el-table-column>
            <el-table-column label="验证时间" width="170">
              <template #default="{ row }">{{ fmtTime(row.verifiedAt) }}</template>
            </el-table-column>
            <el-table-column label="到期时间" width="170">
              <template #default="{ row }">{{ fmtTime(row.expiresAt) }}</template>
            </el-table-column>
            <el-table-column label="操作" width="100" fixed="right">
              <template #default="{ row }">
                <el-button size="small" text type="danger" :loading="revoking === row.orgId" @click="revokeGrant(row)">撤销</el-button>
              </template>
            </el-table-column>
          </el-table>
          <div v-else class="hint hint-box">
            暂无可见军团授权：需先在「绑定与授权」中完成 ESI 军团授权，且角色需具备 Director/CEO 职位才能成为总监。
          </div>
        </div>

        <div class="panel">
          <div class="panel-title">可验证的军团授权角色</div>
          <div class="hint" style="margin-bottom: 10px">对已完成 ESI 军团授权的角色进行验证，通过后获得对应军团的访问级别。</div>
          <el-table v-if="corpAuthAccounts.length" :data="corpAuthAccounts" size="small" style="width: 100%" class="dark-table">
            <el-table-column prop="characterName" label="角色" min-width="150" />
            <el-table-column label="军团" min-width="150">
              <template #default="{ row }">{{ row.corporationName || row.corporationId || '-' }}</template>
            </el-table-column>
            <el-table-column label="操作" width="160" fixed="right">
              <template #default="{ row }">
                <el-button size="small" type="primary" plain :loading="verifying === row.id" @click="verifyGrant(row)">验证军团授权</el-button>
              </template>
            </el-table-column>
          </el-table>
          <div v-else class="hint">名下没有已完成 ESI 军团授权的角色，请先在「我的角色」中升级军团授权。</div>
        </div>
      </el-tab-pane>

      <!-- ============ 登录设置（管理员） ============ -->
      <el-tab-pane v-if="store.isAdmin" name="login">
        <template #label><span class="tab-label">登录设置</span></template>
        <div class="panel">
          <div class="panel-header">
            <div>
              <div class="panel-title">前台登录方式</div>
              <div class="hint">关闭后前端不再显示对应入口，服务端也会直接拒绝该方式的登录请求；已登录用户绑定/重新授权角色不受影响。</div>
            </div>
          </div>
          <div class="login-settings">
            <div class="login-setting-row">
              <div>
                <div class="setting-name">EVE 角色登录（ESI 授权）</div>
                <div class="setting-desc">允许前台通过 EVE 账号授权登录后自动创建平台身份</div>
              </div>
              <el-switch v-model="loginSettings.esiLoginEnabled" />
            </div>
            <div class="login-setting-row">
              <div>
                <div class="setting-name">平台账号登录</div>
                <div class="setting-desc">允许使用用户名 + 密码登录平台账号</div>
              </div>
              <el-switch v-model="loginSettings.passwordLoginEnabled" />
            </div>
            <div class="login-setting-row">
              <div>
                <div class="setting-name">平台账号注册</div>
                <div class="setting-desc">允许访客在前台自助注册平台账号</div>
              </div>
              <el-switch v-model="loginSettings.registrationEnabled" />
            </div>
          </div>
          <div class="login-settings-actions">
            <el-button type="primary" size="small" :loading="savingLoginSettings" @click="saveLoginSettings">保存设置</el-button>
          </div>
        </div>
      </el-tab-pane>

      <!-- ============ 说明 ============ -->
      <el-tab-pane name="help">
        <template #label><span class="tab-label">说明</span></template>
        <el-row :gutter="16">
          <el-col :span="12">
            <div class="panel">
              <div class="panel-title">平台角色权限</div>
              <el-table :data="roleDesc" size="small" style="width: 100%" class="dark-table">
                <el-table-column prop="role" label="角色" width="120" />
                <el-table-column prop="desc" label="权限范围" />
              </el-table>
            </div>
            <div class="panel">
              <div class="panel-title">连接状态</div>
              <div class="hint">
                SSO：<b :class="ssoConfigured ? 'ok' : 'muted'">{{ ssoConfigured ? '已连接国服 ESI' : '演示模式' }}</b>
                <span v-if="ssoConfigured && cfg.clientId" class="muted">（client_id: {{ cfg.clientId }}）</span><br />
                回调地址：{{ cfg.callbackUrl || '—' }}
              </div>
            </div>
          </el-col>
          <el-col :span="12">
            <div class="panel">
              <div class="panel-title">授权类型</div>
              <div class="hint">
                <b>个人授权</b>：角色级数据（钱包、技能、资产、市场等），登录/绑定默认请求。<br />
                <b>军团授权</b>：在个人授权基础上追加军团管理数据（成员、资产、钱包、建筑等），需角色具备军团总监/CEO 等职位。
              </div>
            </div>
            <div class="panel">
              <div class="panel-title">国服服务器状态</div>
              <div v-if="serverStatus" class="status-row">
                <div class="status-item">
                  <div class="status-value">{{ serverStatus.players }}</div>
                  <div class="status-label">在线玩家</div>
                </div>
                <div class="status-item">
                  <div class="status-value">{{ serverStatus.server_version }}</div>
                  <div class="status-label">服务器版本</div>
                </div>
                <div class="status-item">
                  <div class="status-value">{{ serverStatus.vip }}</div>
                  <div class="status-label">VIP 在线</div>
                </div>
              </div>
              <div v-else class="hint">加载中...</div>
            </div>
          </el-col>
        </el-row>
      </el-tab-pane>
    </el-tabs>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { useRoute } from 'vue-router';
import { ElMessage, ElMessageBox } from 'element-plus';
import { authApi, esiApi, configApi, accessApi } from '../api';
import { useUserStore } from '../stores/user';

const store = useUserStore();
const route = useRoute();
const activeTab = ref('roles');
const binding = ref(false);
const ssoConfigured = ref(false);
const bindUrl = ref('');
const accounts = ref<any[]>([]);
const serverStatus = ref<any>(null);
const cfg = ref<any>({});
const loginSettings = ref({ esiLoginEnabled: true, passwordLoginEnabled: true, registrationEnabled: true });
const savingLoginSettings = ref(false);
const savingPwd = ref(false);
const pwdForm = ref({ currentPassword: '', newPassword: '', confirm: '' });

/** 身份主体：平台账号=true（密码登录，名下多角色并集）；EVE 角色身份=false */
const isPlatform = computed(() => store.user?.kind === 'platform');
const displayName = computed(() => (store.user?.username || '').replace(/^eve:/, '') || '未登录');
const initial = computed(() => displayName.value.slice(0, 1).toUpperCase());
const roleLabel = computed(() => {
  const labels: Record<string, string> = {
    super_admin: '超级管理员', admin: '管理员', officer: '管理协作', member: '普通成员', viewer: '只读访客',
  };
  return labels[store.user?.role || ''] || store.user?.role || '—';
});
const corpAuthedCount = computed(() => accounts.value.filter((a) => a.tokens?.corp?.authorized || a.auth?.corp).length);
const expiredCount = computed(() => accounts.value.filter((a) =>
  a.tokens?.personal?.expired || a.tokens?.corp?.expired || a.tokenExpired).length);

/** 已完成 ESI 军团授权、可尝试验证为军团总监/管理官的角色 */
const verifying = ref<number | null>(null);
const revoking = ref<number | null>(null);
const corpAuthAccounts = computed(() =>
  accounts.value.filter((a) => a.tokens?.corp?.authorized === true || a.auth?.corp === true),
);
function levelLabel(level: string) {
  return level === 'director' ? '总监' : level === 'officer' ? '管理官' : level;
}
function fmtTime(value: string | null) {
  return value ? new Date(value).toLocaleString() : '—';
}

/** 验证军团授权：由后端实测 ESI 角色与职位，通过后刷新当前用户授权信息 */
async function verifyGrant(row: any) {
  verifying.value = row.id;
  try {
    await accessApi.verify({ accountId: row.id, orgId: row.corporationId, requestedLevel: 'director' });
    await store.fetchMe();
    ElMessage.success(`已验证「${row.characterName}」的军团授权`);
  } catch (e: any) {
    ElMessage.error(e?.response?.data?.message || e?.message || '验证失败，请确认角色已完成 ESI 军团授权且具备 Director/CEO 职位');
  } finally {
    verifying.value = null;
  }
}

/** 撤销军团授权后刷新当前用户，同步菜单/按钮权限 */
async function revokeGrant(grant: any) {
  try {
    await ElMessageBox.confirm(`确认撤销「${grant.orgName}」的军团授权？`, '撤销授权', { type: 'warning' });
  } catch {
    return;
  }
  revoking.value = grant.orgId;
  try {
    await accessApi.revoke(grant.orgId);
    await store.fetchMe();
    ElMessage.success('军团授权已撤销');
  } catch (e: any) {
    ElMessage.error(e?.response?.data?.message || e?.message || '撤销失败');
  } finally {
    revoking.value = null;
  }
}

/** scope 权限管理：系统策略模板 + 自定义勾选（参考云平台 RAM） */
const scopeCatalog = ref<any>({ scopes: [], templates: [], categoryLabels: {} });
const selectedTemplate = ref('personal');
const selectedScopes = ref<string[]>([]);
const scopeLinkLoading = ref(false);
const scopeTemplates = computed(() => scopeCatalog.value.templates || []);
const currentTemplateDesc = computed(
  () => scopeTemplates.value.find((t: any) => t.id === selectedTemplate.value)?.description || '',
);
const groupedScopes = computed(() => {
  const groups: Record<string, any[]> = {};
  for (const s of scopeCatalog.value.scopes || []) {
    (groups[s.category] ||= []).push(s);
  }
  return groups;
});
const highRiskCount = computed(() =>
  selectedScopes.value.filter((id) => scopeCatalog.value.scopes?.find((s: any) => s.id === id)?.risk === 'high').length,
);
/** 按勾选的权限点判定 scope 类型（用于生成正确的 SSO scope 列表） */
const selectedTokenKind = computed<'personal' | 'corp'>(() => {
  const corpIds = new Set<string>(scopeCatalog.value.corpScopes || []);
  return selectedScopes.value.some((id) => corpIds.has(id)) ? 'corp' : 'personal';
});
/** 按模板决定 token 写入目标：全量写两类，军团管理只写军团 */
const writeMode = computed<'personal' | 'corp' | 'both'>(() => {
  const tpl = scopeTemplates.value.find((t: any) => t.id === selectedTemplate.value);
  if (tpl?.tokenTarget) return tpl.tokenTarget;
  return selectedTokenKind.value === 'corp' ? 'corp' : 'personal';
});
/** 表格中展示的 token 状态：未授权 / 正常 / 已过期 */
function tokenState(row: any, kind: 'personal' | 'corp') {
  const info = row.tokens?.[kind];
  if (!info?.authorized) return '未授权';
  return info.expired ? '已过期' : '正常';
}
/** 当前账号名下所有角色已授予的 scope 并集（用于标注「已授权」） */
const authorizedScopes = computed(() => {
  const set = new Set<string>();
  for (const a of accounts.value || []) {
    const sources = a.tokens
      ? Object.values(a.tokens).map((t: any) => t?.scopes || '')
      : [a.scopes || ''];
    for (const raw of sources) {
      for (const s of (typeof raw === 'string' ? raw.split(/\s+/) : [])) {
        if (s) set.add(s);
      }
    }
  }
  return set;
});
function isAuthorized(id: string) {
  return authorizedScopes.value.has(id);
}
function categoryLabel(c: string) {
  return scopeCatalog.value.categoryLabels?.[c] || c;
}
function riskType(risk: string) {
  return risk === 'high' ? 'danger' : risk === 'medium' ? 'warning' : 'success';
}
function riskLabel(risk: string) {
  return risk === 'high' ? '高' : risk === 'medium' ? '中' : '低';
}
function applyTemplate(id: string) {
  const t = scopeTemplates.value.find((x: any) => x.id === id);
  selectedScopes.value = t ? [...t.scopes] : [];
}
async function loadScopeCatalog() {
  try {
    scopeCatalog.value = await authApi.scopes();
    selectedTemplate.value = scopeTemplates.value.some((t: any) => t.id === 'personal') ? 'personal' : 'readonly';
    applyTemplate(selectedTemplate.value);
  } catch {
    scopeCatalog.value = { scopes: [], templates: [], categoryLabels: {} };
  }
}
/** 用勾选的 scope 生成授权链接（先同步开窗避免被浏览器拦截） */
async function openCustomAuthorize() {
  if (!selectedScopes.value.length) {
    ElMessage.warning('请至少勾选一个权限');
    return;
  }
  const win = window.open('about:blank', '_blank', 'noopener=no');
  if (!win) {
    ElMessage.warning('弹窗被浏览器拦截，请允许本站弹出新窗口后重试');
    return;
  }
  scopeLinkLoading.value = true;
  try {
    const { url, mode } = await authApi.bindAuthorizeUrl({
      scope: selectedTokenKind.value,
      scopes: selectedScopes.value,
      state: 'custom',
      mode: writeMode.value,
    });
    win.location.href = url;
    const label = mode === 'both' ? '军团 + 个人' : mode === 'corp' ? '军团' : '个人';
    ElMessage.info(`已打开授权页面，本次权限将写入${label} Token；完成后复制 URL 粘贴到步骤 3`);
  } catch (e: any) {
    win.close();
    ElMessage.error(e?.response?.data?.message || e?.message || '生成授权链接失败');
  } finally {
    scopeLinkLoading.value = false;
  }
}

const roleDesc = [
  { role: 'super_admin', desc: '全部权限；系统设置、用户管理仅此角色可见' },
  { role: 'admin', desc: '组织/成员/税务管理，数据同步' },
  { role: 'officer', desc: '资产流水、结构预警、支出审批等协作管理' },
  { role: 'member', desc: '查看仪表盘、成员、资产、税收' },
  { role: 'viewer', desc: '只读浏览' },
];

onMounted(async () => {
  cfg.value = await configApi.get();
  ssoConfigured.value = cfg.value.ssoConfigured;
  loginSettings.value = {
    esiLoginEnabled: cfg.value.esiLoginEnabled !== false,
    passwordLoginEnabled: cfg.value.passwordLoginEnabled !== false,
    registrationEnabled: cfg.value.registrationEnabled !== false,
  };
  if (route.query.auth === 'done') {
    await store.fetchMe();
    ElMessage.success('授权已完成，当前平台身份保持不变');
  }
  loadAccounts();
  loadStatus();
  loadScopeCatalog();
});

async function saveLoginSettings() {
  savingLoginSettings.value = true;
  try {
    const result: any = await configApi.update(loginSettings.value);
    loginSettings.value = {
      esiLoginEnabled: result.esiLoginEnabled,
      passwordLoginEnabled: result.passwordLoginEnabled,
      registrationEnabled: result.registrationEnabled,
    };
    cfg.value = { ...cfg.value, ...result };
    ElMessage.success('登录设置已保存');
  } finally {
    savingLoginSettings.value = false;
  }
}

async function loadAccounts() {
  try {
    accounts.value = await authApi.accounts();
  } catch {
    accounts.value = [];
  }
}

async function loadStatus() {
  try {
    serverStatus.value = await esiApi.status();
  } catch {
    serverStatus.value = null;
  }
}

async function doBind() {
  if (!bindUrl.value.trim()) {
    ElMessage.warning('请先粘贴授权回调 URL');
    return;
  }
  binding.value = true;
  try {
    const me = await authApi.bindCode(bindUrl.value.trim());
    store.user = me;
    bindUrl.value = '';
    ElMessage.success('角色绑定成功');
    loadAccounts();
    activeTab.value = 'roles';
  } finally {
    binding.value = false;
  }
}

async function savePassword() {
  if (pwdForm.value.newPassword.length < 8) {
    ElMessage.warning('新密码至少 8 位');
    return;
  }
  if (pwdForm.value.newPassword !== pwdForm.value.confirm) {
    ElMessage.warning('两次输入的密码不一致');
    return;
  }
  savingPwd.value = true;
  try {
    await authApi.setPassword(pwdForm.value.currentPassword || undefined, pwdForm.value.newPassword);
    pwdForm.value = { currentPassword: '', newPassword: '', confirm: '' };
    ElMessage.success('密码已保存');
  } finally {
    savingPwd.value = false;
  }
}

async function syncAccount(row: any) {
  const res = await esiApi.syncCharacter(row.id);
  ElMessage.success(res.message);
}

/** 行内发起个人/军团授权：打开授权页 → 粘贴回调 URL → 提交授权（覆盖该角色的授权 scope） */
async function rowAuth(row: any, kind: 'personal' | 'corp', title: string) {
  const win = window.open('about:blank', '_blank', 'noopener=no');
  if (!win) {
    ElMessage.warning('弹窗被浏览器拦截，请允许本站弹出新窗口后重试');
    return;
  }
  try {
    const { url } = await authApi.bindAuthorizeUrl({ scope: kind, mode: kind, state: `reauth:${row.id}` });
    win.location.href = url;
    ElMessage.info(
      kind === 'corp'
        ? `已打开「${row.characterName}」的军团授权页面，完成后请立即复制地址栏 URL`
        : `已打开「${row.characterName}」的个人授权页面，完成后请立即复制地址栏 URL`,
    );
    await ElMessageBox.prompt(
      '请粘贴授权完成后地址栏的完整 URL（授权码有效期很短，请尽快提交）',
      title,
      { inputType: 'textarea', confirmButtonText: '提交授权' },
    ).then(async ({ value }) => {
      const me = await authApi.bindCode(value.trim());
      store.user = me;
      ElMessage.success(kind === 'corp' ? '军团授权完成，该角色可按军团级数据同步' : '授权已更新');
      loadAccounts();
    }).catch(() => {});
  } catch (e: any) {
    win.close();
    ElMessage.error(e?.message || '无法生成授权链接');
  }
}

/** 按 token 类型重新授权：个人权限写个人 token，军团权限写军团 token */
async function reauth(row: any, kind: 'personal' | 'corp') {
  await rowAuth(row, kind, kind === 'corp' ? '重新军团授权' : '重新个人授权');
}

/** 军团授权（二次授权）：在个人授权基础上追加军团管理 scope */
async function corpAuth(row: any) {
  await rowAuth(row, 'corp', '军团授权');
}

async function refreshToken(row: any, kind?: 'personal' | 'corp') {
  await authApi.refresh(row.id, kind);
  ElMessage.success(kind ? `${kind === 'corp' ? '军团' : '个人'} Token 已刷新` : 'Token 已刷新');
  loadAccounts();
}

async function unbind(row: any) {
  await ElMessageBox.confirm(`确认解绑「${row.characterName}」？`, '提示', { type: 'warning' });
  await authApi.unbind(row.id);
  ElMessage.success('已解绑');
  loadAccounts();
}
</script>

<style scoped>
.settings-page {
  max-width: 1280px;
}
.identity-banner {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 20px;
  padding: 18px 22px;
  background: linear-gradient(100deg, #131c3c, #0f1630);
  border: 1px solid #26345a;
  border-radius: 12px;
  margin-bottom: 14px;
}
.identity-main {
  display: flex;
  align-items: center;
  gap: 14px;
}
.identity-avatar {
  background: var(--brand-gradient);
  color: #fff;
  font-weight: 700;
  font-size: 18px;
}
.identity-name {
  font-size: 18px;
  font-weight: 600;
  color: #eef2ff;
  margin-bottom: 7px;
}
.identity-meta {
  display: flex;
  gap: 8px;
}
.identity-stats {
  display: flex;
  gap: 28px;
}
.stat {
  text-align: center;
}
.stat-value {
  font-size: 22px;
  font-weight: 700;
  color: #eef2ff;
}
.stat-value.danger {
  color: #f56c6c;
}
.stat-label {
  font-size: 12px;
  color: #7d89a8;
  margin-top: 4px;
}
.settings-tabs :deep(.el-tabs__item) {
  color: #9aa5c1;
}
.settings-tabs :deep(.el-tabs__item.is-active) {
  color: #7a9cff;
}
.tab-label {
  font-size: 14px;
}
.panel {
  background: #111834;
  border: 1px solid #1e2942;
  border-radius: 12px;
  padding: 18px;
  margin-bottom: 16px;
}
.panel-header {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 16px;
  margin-bottom: 14px;
}
.panel-title {
  font-size: 14px;
  font-weight: 600;
  color: #c6cfe8;
  margin-bottom: 6px;
}
.hint {
  font-size: 12px;
  color: #7d89a8;
  line-height: 1.8;
}
.login-settings { display: grid; gap: 10px; }
.login-setting-row { display:flex; align-items:center; justify-content:space-between; gap:16px; padding:12px 14px; background:#0f1730; border:1px solid #1e2942; border-radius:8px; }
.setting-name { font-size:13px; color:#c6cfe8; font-weight:600; }
.setting-desc { font-size:11px; color:#7d89a8; margin-top:4px; }
.login-settings-actions { margin-top:14px; }
.hint code {
  background: #16203c;
  padding: 2px 6px;
  border-radius: 4px;
  color: #8fa8ff;
}
.hint a {
  color: inherit;
  text-decoration: none;
}
.hint a code {
  cursor: pointer;
}
.hint a:hover code {
  text-decoration: underline;
}
.hint .ok {
  color: #67c23a;
}
.hint .muted {
  color: #5b6780;
}
.muted {
  font-size: 12px;
  color: #5b6780;
}
.char-cell {
  display: flex;
  align-items: center;
  gap: 10px;
}
.avatar {
  width: 36px;
  height: 36px;
  border-radius: 50%;
  flex-shrink: 0;
}
.auth-cell {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 4px;
}
.step-head {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 12px 16px;
  background: #0f1630;
  border: 1px solid #1e2942;
  border-radius: 8px;
  margin-bottom: 16px;
}
.step {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 13px;
  color: #9aa5c1;
}
.step i {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 22px;
  height: 22px;
  border-radius: 50%;
  background: #2b3d73;
  color: #dbe4ff;
  font-size: 12px;
  font-style: normal;
  font-weight: 600;
}
.step-arrow {
  color: #4a5670;
}
.step-block {
  margin-bottom: 18px;
}
.step-title {
  font-size: 13px;
  font-weight: 600;
  color: #c6cfe8;
  margin-bottom: 8px;
}
.step-title-gap {
  margin-top: 18px;
}
.tpl-row {
  display: flex;
  align-items: center;
  gap: 10px;
  margin: 10px 0 8px;
}
.tpl-label {
  font-size: 13px;
  color: #c6cfe8;
  white-space: nowrap;
}
.scope-summary {
  font-size: 12px;
  color: #9aa5c1;
  margin-bottom: 8px;
}
.scope-summary b {
  color: #7a9cff;
  font-size: 14px;
}
.scope-summary .high-risk {
  color: #f56c6c;
  margin-left: 12px;
}
.scope-groups {
  max-height: 300px;
  overflow: auto;
  border: 1px solid #1e2942;
  border-radius: 8px;
  padding: 10px 12px;
  background: #0f1630;
}
.scope-group {
  margin-bottom: 12px;
}
.scope-group-title {
  color: #8fa8ff;
  font-size: 12px;
  font-weight: 600;
  margin-bottom: 6px;
}
.scope-check {
  display: flex !important;
  align-items: flex-start;
  width: 100%;
  margin-right: 0 !important;
  margin-bottom: 8px;
  height: auto !important;
}
.scope-check :deep(.el-checkbox__label) {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;
  white-space: normal;
  line-height: 1.5;
}
.scope-name {
  color: #c6cfe8;
  font-size: 13px;
}
.risk-tag {
  margin-left: 2px;
}
.authorized-tag {
  margin-left: 2px;
}
.authorized-count {
  color: #67c23a;
  font-size: 11px;
  font-weight: 400;
  margin-left: 6px;
}
.scope-desc {
  color: #5b6780;
  font-size: 11px;
  flex-basis: 100%;
}
.bind-row {
  display: flex;
  align-items: center;
  gap: 12px;
  margin-top: 8px;
}
.bind-row .el-input {
  flex: 1;
}
.sso-help {
  margin-top: 6px;
  border-top: 1px solid #1e2942;
  padding-top: 6px;
}
.hint-box {
  background: #0f1630;
  border: 1px dashed #2a3550;
  border-radius: 8px;
  padding: 10px 12px;
  margin-top: 12px;
}
.status-row {
  display: flex;
  gap: 12px;
}
.status-item {
  flex: 1;
  padding: 12px;
  background: #0f1630;
  border-radius: 8px;
  text-align: center;
}
.status-value {
  font-size: 18px;
  font-weight: 700;
  color: #eef2ff;
}
.status-label {
  font-size: 12px;
  color: #5b6780;
  margin-top: 4px;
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
