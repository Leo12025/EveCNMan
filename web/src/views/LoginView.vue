<template>
  <div class="login-wrap">
    <div class="login-bg"></div>
    <div class="login-card">
      <div class="brand">
        <div class="brand-mark"><BrandLogo :size="64" glow /></div>
        <h1><span class="brand-wordmark">eveMan</span></h1>
        <p>EVE 国服 · 多联盟多军团 ESI 管理平台</p>
      </div>

      <div class="mode-tabs">
        <button v-if="esiLoginEnabled" class="mode-tab" :class="{ active: mode === 'sso' }" type="button" @click="mode = 'sso'">
          EVE 角色登录（ESI）
        </button>
        <button v-if="passwordLoginEnabled" class="mode-tab" :class="{ active: mode === 'password' }" type="button" @click="mode = 'password'">
          平台账号登录
        </button>
        <button v-if="registrationEnabled" class="mode-tab" :class="{ active: mode === 'register' }" type="button" @click="mode = 'register'">
          注册平台账号
        </button>
      </div>
      <div v-if="!esiLoginEnabled && !passwordLoginEnabled && !registrationEnabled && !allowMock" class="login-note">
        当前未开放任何登录方式，请联系管理员在「系统设置 → 平台设置」开启。
      </div>

      <!-- EVE 角色授权登录（ESI）：会话为该角色自身，仅拥有该角色权限 -->
      <template v-if="mode === 'sso'">
        <div class="login-note">
          通过 EVE 授权登录后，你将以<b style="color:#e8a23d">该角色自身身份</b>登录：只拥有这个角色的数据权限；若该角色被平台账号绑定，仍可独立登录。
          首次使用前请先访问 <code>login.evepc.163.com/account/logoff</code> 清理登录缓存，授权窗口才会要求重新登录。
        </div>
        <el-button class="sso-btn" type="primary" size="large" @click="openSsoWindow">
          <span class="btn-icon">◎</span> 使用 EVE 账号登录（ESI · 个人授权）
        </el-button>

        <div v-if="ssoOpened" class="sso-backfill">
          <div class="sso-step">
            <span class="step-num">1</span> 已在新窗口打开 EVE 授权页面（仅申请角色级个人 scope），用网易账号登录并确认授权
          </div>
          <div class="sso-step">
            <span class="step-num">2</span> 授权完成后浏览器停在 <code>oauth2-redirect.html?code=...</code>，<b style="color:#e8a23d">立即</b>复制地址栏完整 URL（授权码有效期很短，请尽快提交）
          </div>
          <div class="sso-step">
            <span class="step-num">3</span> 粘贴到下方输入框，点击「完成 EVE 角色授权」
          </div>
          <el-input
            v-model="ssoUrl"
            type="textarea"
            :rows="2"
            placeholder="粘贴授权完成后浏览器地址栏的完整 URL..."
            class="sso-input"
          />
          <el-button class="sso-done-btn" type="primary" size="large" :loading="loading" @click="completeSsoLogin">
            完成 EVE 角色授权
          </el-button>
          <div v-if="!ssoWindowClosed" class="sso-hint">※ 授权窗口未关闭时，可切回该窗口复制 URL</div>
        </div>

        <div v-if="ssoOpened" class="link-existing">
          <div class="link-title">已有平台账号？填写用户名密码后可直接进入平台账号（未绑定则自动绑定）</div>
          <el-input v-model="ssoAccount.username" placeholder="平台账号用户名（可选）" size="large" class="field" />
          <el-input
            v-model="ssoAccount.password"
            type="password"
            placeholder="平台账号密码（可选）"
            size="large"
            class="field"
            show-password
          />
        </div>
      </template>

      <!-- 平台账号登录：拥有名下所有 EVE 角色权限的并集 -->
      <template v-else-if="mode === 'password'">
        <div class="login-note">
          平台账号由管理员创建（用户名 + 密码）。登录后你将以<b style="color:#7ee2a8">平台账号</b>身份操作，拥有<b style="color:#e8a23d">名下所有 EVE 角色</b>的权限并集。
        </div>
        <el-input
          v-model="account.username"
          placeholder="平台账号用户名"
          size="large"
          class="field"
          autocomplete="username"
          @keyup.enter="platformLogin"
        />
        <el-input
          v-model="account.password"
          type="password"
          placeholder="密码"
          size="large"
          show-password
          class="field"
          autocomplete="current-password"
          @keyup.enter="platformLogin"
        />
        <el-button class="sso-btn" type="primary" size="large" :loading="loading" @click="platformLogin">
          登录平台账号
        </el-button>
      </template>

      <!-- 注册平台账号 -->
      <template v-else>
        <div class="login-note">
          注册后即为平台账号，可绑定多个 EVE 角色；默认角色为普通成员，管理权限由超管授予。
        </div>
        <el-input
          v-model="registration.username"
          placeholder="用户名（3-64 字符）"
          size="large"
          class="field"
          autocomplete="username"
          @keyup.enter="registerPlatform"
        />
        <el-input
          v-model="registration.password"
          type="password"
          placeholder="密码（至少 8 位）"
          size="large"
          class="field"
          show-password
          autocomplete="new-password"
          @keyup.enter="registerPlatform"
        />
        <el-input
          v-model="registration.confirm"
          type="password"
          placeholder="确认密码"
          size="large"
          class="field"
          show-password
          autocomplete="new-password"
          @keyup.enter="registerPlatform"
        />
        <el-button class="sso-btn" type="primary" size="large" :loading="loading" @click="registerPlatform">
          注册并登录
        </el-button>
      </template>

      <template v-if="allowMock">
        <el-divider>
          <span class="divider-text">或使用演示模式</span>
        </el-divider>

        <el-input v-model="mockName" placeholder="输入昵称（如：演示管理员）" size="large" class="mock-input" />
        <el-button class="mock-btn" size="large" :loading="loading" @click="mockLogin">演示登录</el-button>
      </template>

      <div class="tip">
        <p>
          可用方式：<template v-if="registrationEnabled">平台账号注册、</template><template v-if="passwordLoginEnabled">平台账号登录、</template><template v-if="esiLoginEnabled">EVE 授权登录（ESI）、</template>演示登录（仅本地）。
        </p>
        <p v-if="allowMock">演示模式：无需真实 EVE 角色授权（ESI）即可体验完整功能，数据为虚构示例。</p>
        <p>军团数据：登录后在「系统设置」对角色发起「军团授权」二次授权（需角色具备相应军团职位）。</p>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { onMounted, onUnmounted, reactive, ref } from 'vue';
import { useRouter } from 'vue-router';
import { ElMessage } from 'element-plus';
import { authApi, configApi } from '../api';
import { useUserStore } from '../stores/user';
import BrandLogo from '../components/BrandLogo.vue';

const router = useRouter();
const store = useUserStore();
const loading = ref(false);
const mode = ref<'sso' | 'password' | 'register'>('sso');
const account = reactive({ username: '', password: '' });
const ssoAccount = reactive({ username: '', password: '' });
const registration = reactive({ username: '', password: '', confirm: '' });
const mockName = ref('演示管理员');
const allowMock = ref(false);
const esiLoginEnabled = ref(true);
const passwordLoginEnabled = ref(true);
const registrationEnabled = ref(true);
const ssoUrl = ref('');
const ssoOpened = ref(false);
let ssoWindow: Window | null = null;
let ssoWindowClosed = ref(false);
let winCheckTimer: number | null = null;

onMounted(async () => {
  try {
    const cfg: any = await configApi.get();
    allowMock.value = Boolean(cfg.allowMock);
    esiLoginEnabled.value = cfg.esiLoginEnabled !== false;
    passwordLoginEnabled.value = cfg.passwordLoginEnabled !== false;
    registrationEnabled.value = cfg.registrationEnabled !== false;
    // 默认模式被后台关闭时，切到首个仍可用的登录方式
    const enabled = ([
      ['sso', esiLoginEnabled.value],
      ['password', passwordLoginEnabled.value],
      ['register', registrationEnabled.value],
    ] as const).filter(([, ok]) => ok).map(([key]) => key);
    if (enabled.length && !enabled.includes(mode.value)) mode.value = enabled[0];
  } catch {
    allowMock.value = false;
  }
});

function ensureEnabled(feature: 'sso' | 'password' | 'register'): boolean {
  const ok = feature === 'sso' ? esiLoginEnabled.value
    : feature === 'password' ? passwordLoginEnabled.value
    : registrationEnabled.value;
  if (!ok) ElMessage.warning('该登录方式已在后台关闭');
  return ok;
}

onUnmounted(() => {
  if (winCheckTimer) window.clearInterval(winCheckTimer);
});

/** 弹窗打开授权页（先同步开窗避免被浏览器拦截） */
async function openSsoWindow() {
  if (!ensureEnabled('sso')) return;
  const win = window.open('about:blank', '_blank', 'noopener=no');
  if (!win) {
    ElMessage.warning('弹窗被浏览器拦截，请允许本站弹出新窗口后重试');
    return;
  }
  ssoOpened.value = true;
  ssoWindow = win;
  ssoWindowClosed.value = false;
  try {
    const { url } = await authApi.authorizeUrl({ scope: 'personal' });
    win.location.href = url;
  } catch {
    win.close();
    ElMessage.error('无法生成授权链接');
    return;
  }
  if (winCheckTimer) window.clearInterval(winCheckTimer);
  winCheckTimer = window.setInterval(() => {
    if (ssoWindow?.closed) {
      ssoWindowClosed.value = true;
      if (winCheckTimer) window.clearInterval(winCheckTimer);
    }
  }, 1000);
}

/** 粘贴回调 URL 完成 EVE 角色授权 */
async function completeSsoLogin() {
  if (!ensureEnabled('sso')) return;
  const raw = ssoUrl.value.trim();
  if (!raw) {
    ElMessage.warning('请先粘贴授权完成后浏览器地址栏的完整 URL');
    return;
  }
  if (Boolean(ssoAccount.username.trim()) !== Boolean(ssoAccount.password)) {
    ElMessage.warning('关联已有平台账号需同时填写用户名和密码');
    return;
  }
  loading.value = true;
  try {
    const { token } = await authApi.ssoLogin(
      raw,
      ssoAccount.username.trim() || undefined,
      ssoAccount.password || undefined,
    );
    store.setToken(token);
    await store.fetchMe();
    ElMessage.success('EVE 角色授权登录成功（ESI）');
    router.push('/dashboard');
  } catch (e: any) {
    ElMessage.error(e?.message || 'EVE 角色授权登录失败，请确认粘贴的是完整授权回调 URL');
  } finally {
    loading.value = false;
  }
}

/** 平台账号登录 */
async function platformLogin() {
  if (!ensureEnabled('password')) return;
  if (!account.username.trim()) {
    ElMessage.warning('请输入平台账号用户名');
    return;
  }
  if (!account.password) {
    ElMessage.warning('请输入密码');
    return;
  }
  loading.value = true;
  try {
    const { token } = await authApi.login(account.username.trim(), account.password);
    store.setToken(token);
    await store.fetchMe();
    ElMessage.success('登录成功');
    router.push('/dashboard');
  } catch (e: any) {
    ElMessage.error(e?.message || '登录失败，请检查用户名与密码');
  } finally {
    loading.value = false;
  }
}

/** 注册平台账号并直接登录 */
async function registerPlatform() {
  if (!ensureEnabled('register')) return;
  const name = registration.username.trim();
  if (name.length < 3) {
    ElMessage.warning('用户名至少 3 个字符');
    return;
  }
  if (registration.password.length < 8) {
    ElMessage.warning('密码至少 8 位');
    return;
  }
  if (registration.password !== registration.confirm) {
    ElMessage.warning('两次输入的密码不一致');
    return;
  }
  loading.value = true;
  try {
    const { token } = await authApi.register(name, registration.password);
    store.setToken(token);
    await store.fetchMe();
    ElMessage.success('注册成功，已自动登录');
    router.push('/dashboard');
  } catch (e: any) {
    ElMessage.error(e?.message || '注册失败');
  } finally {
    loading.value = false;
  }
}

async function mockLogin() {
  loading.value = true;
  try {
    const { token } = await authApi.mockLogin(mockName.value);
    store.setToken(token);
    await store.fetchMe();
    ElMessage.success('演示登录成功');
    router.push('/dashboard');
  } finally {
    loading.value = false;
  }
}
</script>

<style scoped>
.login-wrap {
  height: 100vh;
  display: flex;
  align-items: center;
  justify-content: center;
  position: relative;
  overflow: hidden;
}
.login-bg {
  position: absolute;
  inset: 0;
  background:
    radial-gradient(ellipse at 20% 20%, rgba(91, 140, 255, 0.2), transparent 50%),
    radial-gradient(ellipse at 80% 70%, rgba(139, 92, 246, 0.18), transparent 50%),
    radial-gradient(ellipse at 55% 105%, rgba(94, 234, 212, 0.07), transparent 45%),
    radial-gradient(ellipse at 50% 100%, rgba(20, 40, 90, 0.4), transparent 60%),
    #0b1020;
}
.login-card {
  position: relative;
  width: 440px;
  padding: 36px 36px 28px;
  background: rgba(16, 22, 46, 0.85);
  border: 1px solid #243052;
  border-radius: 16px;
  box-shadow: 0 24px 70px rgba(0, 0, 0, 0.55), 0 0 40px rgba(91, 140, 255, 0.08);
  max-height: 94vh;
  overflow: auto;
}
.brand {
  text-align: center;
  margin-bottom: 22px;
}
.brand-mark {
  width: 64px;
  height: 64px;
  margin: 0 auto 14px;
}
.brand h1 {
  margin: 0;
  font-size: 26px;
  font-weight: 700;
  letter-spacing: 0.02em;
  line-height: 1.2;
}
.brand p {
  margin: 8px 0 0;
  font-size: 13px;
  color: #7d89a8;
}
.mode-tabs {
  display: flex;
  gap: 8px;
  margin-bottom: 14px;
}
.mode-tab {
  flex: 1;
  height: 36px;
  border: 1px solid #2a3a66;
  border-radius: 8px;
  background: transparent;
  color: #9aa7c6;
  font-size: 13px;
  cursor: pointer;
  transition: all 0.2s;
}
.mode-tab:hover {
  background: #16203c;
}
.mode-tab.active {
  background: var(--brand-gradient);
  border-color: transparent;
  color: #fff;
  font-weight: 600;
}
.sso-btn {
  width: 100%;
  height: 44px;
  font-size: 15px;
  background: var(--brand-gradient);
  border: none;
}
.field {
  margin-bottom: 14px;
}
.login-note {
  font-size: 11px;
  color: #8fa2c8;
  margin-bottom: 10px;
  line-height: 1.7;
  text-align: center;
}
.login-note code {
  background: #16203c;
  padding: 1px 5px;
  border-radius: 4px;
  color: #8fa8ff;
  word-break: break-all;
}
.btn-icon {
  margin-right: 6px;
}
.sso-backfill {
  margin-top: 16px;
  padding: 14px;
  background: #131b33;
  border: 1px solid #2a3a66;
  border-radius: 10px;
}
.sso-step {
  font-size: 12px;
  color: #9aa7c6;
  line-height: 1.7;
  display: flex;
  align-items: flex-start;
  gap: 8px;
}
.step-num {
  flex: none;
  width: 18px;
  height: 18px;
  margin-top: 2px;
  border-radius: 50%;
  background: var(--brand-gradient);
  color: #fff;
  font-size: 11px;
  display: flex;
  align-items: center;
  justify-content: center;
}
.sso-step code {
  background: #16203c;
  padding: 1px 5px;
  border-radius: 4px;
  color: #8fa8ff;
  word-break: break-all;
}
.sso-input {
  margin-top: 12px;
}
.sso-done-btn {
  width: 100%;
  margin-top: 10px;
}
.sso-hint {
  margin-top: 8px;
  font-size: 11px;
  color: #5b6780;
}
.divider-text {
  font-size: 12px;
  color: #5b6780;
}
.mock-input {
  margin-bottom: 12px;
}
.mock-btn {
  width: 100%;
  border-color: #3a4a73;
  color: #c6cfe8;
  background: transparent;
}
.mock-btn:hover {
  background: #16203c;
}
.tip {
  margin-top: 20px;
  font-size: 12px;
  color: #5b6780;
  line-height: 1.8;
}
.tip code {
  background: #16203c;
  padding: 2px 6px;
  border-radius: 4px;
  color: #8fa8ff;
}
</style>
