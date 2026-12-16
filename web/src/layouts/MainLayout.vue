<template>
  <div class="layout" :class="{ collapsed }">
    <aside class="sidebar">
      <div class="logo">
        <BrandLogo :size="36" />
        <div v-if="!collapsed" class="logo-text">
          <div class="logo-title"><span class="brand-wordmark">eveMan</span></div>
          <div class="logo-sub">多联盟 · 多军团 ESI 管理平台</div>
        </div>
        <el-button class="collapse-btn" text :aria-label="collapsed ? '展开菜单' : '收起菜单'" @click="toggleCollapsed">
          <el-icon><component :is="collapsed ? Expand : Fold" /></el-icon>
        </el-button>
      </div>

      <nav class="nav">
        <div v-for="group in menuGroups" :key="group.title" class="menu-group">
          <button v-if="!collapsed" class="group-title" type="button" @click="toggleGroup(group.title)">
            <span>{{ group.title }}</span>
            <el-icon class="group-arrow" :class="{ open: !isGroupCollapsed(group.title) }"><arrow-down /></el-icon>
          </button>
          <template v-if="!collapsed && !isGroupCollapsed(group.title)">
            <router-link v-for="item in group.items" :key="item.path" :to="item.path" class="nav-item">
              <el-icon class="nav-icon"><component :is="item.icon" /></el-icon>
              <span class="nav-text">{{ item.title }}</span>
            </router-link>
          </template>
          <template v-if="collapsed">
            <router-link v-for="item in group.items" :key="item.path" :to="item.path" class="nav-item nav-item-collapsed" :title="item.title">
              <el-icon class="nav-icon"><component :is="item.icon" /></el-icon>
            </router-link>
          </template>
        </div>
      </nav>

      <div class="sidebar-footer">
        <span class="status-dot" :class="esiOk === null ? 'loading' : esiOk ? 'ok' : 'bad'" />
        <span v-if="!collapsed">{{ esiText }}</span>
      </div>
    </aside>

    <div class="main">
      <header class="header">
        <div class="header-title">{{ route.meta.title || 'eveMan' }}</div>
        <div class="header-right">
          <button class="gs-trigger" type="button" @click="searchVisible = true">
            <el-icon><Search /></el-icon>
            <span>搜索</span>
            <kbd>Ctrl K</kbd>
          </button>
          <el-tag v-if="store.user?.kind === 'eve'" size="small" type="warning" effect="plain">角色身份</el-tag>
          <el-tag v-else-if="!store.isOfficer" size="small" type="info">只读</el-tag>
          <el-tag v-else size="small" type="success">{{ roleLabel }}</el-tag>
          <el-tag v-if="store.user?.kind === 'platform'" size="small" type="warning" effect="plain">平台账号</el-tag>
          <el-dropdown @command="onCommand">
            <span class="user-chip">
              <el-avatar :size="28" class="avatar">{{ initial }}</el-avatar>
              <span>{{ displayName }}</span>
              <el-icon><arrow-down /></el-icon>
            </span>
            <template #dropdown>
              <el-dropdown-menu>
                <el-dropdown-item v-if="isEveSession" command="switch-platform">切换到平台账号</el-dropdown-item>
                <el-dropdown-item command="logout">退出登录</el-dropdown-item>
              </el-dropdown-menu>
            </template>
          </el-dropdown>
        </div>
      </header>
      <main class="content">
        <div class="content-inner">
          <router-view />
        </div>
      </main>
    </div>

    <GlobalSearch v-model="searchVisible" />

    <el-dialog v-model="switchVisible" title="升级为平台账号" width="520px">
      <p class="switch-tip">
        当前为 EVE 角色「{{ displayName }}」，仅拥有该角色的数据权限。<br />
        输入平台账号的用户名和密码：账号已存在则视为登录并绑定该角色，不存在则自动注册并绑定。绑定后即获得名下所有角色的权限并集。
      </p>
      <el-form label-width="84px">
        <el-form-item label="用户名">
          <el-input
            v-model="platformUsername"
            placeholder="已有账号直接登录，新用户名将自动注册"
            autocomplete="username"
            @keyup.enter="confirmSwitch"
          />
        </el-form-item>
        <el-form-item label="密码">
          <el-input
            v-model="platformPassword"
            type="password"
            show-password
            placeholder="至少 8 位"
            autocomplete="current-password"
            @keyup.enter="confirmSwitch"
          />
        </el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="switchVisible = false">取消</el-button>
        <el-button type="primary" :loading="switching" @click="confirmSwitch">确认升级</el-button>
      </template>
    </el-dialog>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import GlobalSearch from '../components/GlobalSearch.vue';
import BrandLogo from '../components/BrandLogo.vue';
import {
  ArrowDown,
  Aim,
  Avatar,
  Bell,
  Box,
  Briefcase,
  Collection,
  Compass,
  Connection,
  Document,
  Expand,
  Files,
  Fold,
  Grid,
  House,
  Location,
  Money,
  Odometer,
  OfficeBuilding,
  Operation,
  Refresh,
  Search,
  Setting,
  Sort,
  Ticket,
  Tickets,
  Tools,
  TrendCharts,
  User,
  UserFilled,
  Wallet,
  Warning,
} from '@element-plus/icons-vue';
import { ElMessage } from 'element-plus';
import { useUserStore } from '../stores/user';
import { authApi, esiApi } from '../api';

const route = useRoute();
const router = useRouter();
const store = useUserStore();

interface MenuItem {
  path: string;
  title: string;
  icon: any;
  roles: string[];
}
interface MenuGroup {
  title: string;
  items: MenuItem[];
}

const allGroups: MenuGroup[] = [
  {
    title: '工作台',
    items: [
      { path: '/dashboard', title: '总览', icon: Odometer, roles: ['super_admin', 'admin', 'officer', 'member', 'viewer'] },
    ],
  },
  {
    title: '组织与人员',
    items: [
      { path: '/orgs', title: '组织架构', icon: OfficeBuilding, roles: ['super_admin', 'admin', 'officer', 'member', 'viewer'] },
      { path: '/members', title: '成员管理', icon: User, roles: ['super_admin', 'admin', 'officer', 'member', 'viewer'] },
      { path: '/recruits', title: '入团审核', icon: UserFilled, roles: ['super_admin', 'admin', 'officer'] },
    ],
  },
  {
    title: '资产与财务',
    items: [
      { path: '/assets', title: '资产管理', icon: Box, roles: ['super_admin', 'admin', 'officer', 'member', 'viewer'] },
      { path: '/items', title: '物品查询', icon: Search, roles: ['super_admin', 'admin', 'officer', 'member', 'viewer'] },
      { path: '/skills', title: '技能中心', icon: Collection, roles: ['super_admin', 'admin', 'officer', 'member', 'viewer'] },
      { path: '/blueprints', title: '蓝图库', icon: Files, roles: ['super_admin', 'admin', 'officer', 'member', 'viewer'] },
      { path: '/asset-logs', title: '资产流水', icon: Sort, roles: ['super_admin', 'admin', 'officer'] },
      { path: '/structures', title: '建筑管理', icon: House, roles: ['super_admin', 'admin', 'officer', 'member', 'viewer'] },
      { path: '/structure-alerts', title: '结构预警', icon: Warning, roles: ['super_admin', 'admin', 'officer'] },
      { path: '/wallets', title: '钱包流水', icon: Wallet, roles: ['super_admin', 'admin', 'officer', 'member', 'viewer'] },
      { path: '/taxes', title: '军税财务', icon: Money, roles: ['super_admin', 'admin', 'officer', 'member', 'viewer'] },
      { path: '/finance', title: '支出审批', icon: Tickets, roles: ['super_admin', 'admin', 'officer', 'member'] },
      { path: '/market', title: '市场挂单', icon: TrendCharts, roles: ['super_admin', 'admin', 'officer', 'member', 'viewer'] },
      { path: '/contracts', title: '合同管理', icon: Tickets, roles: ['super_admin', 'admin', 'officer', 'member', 'viewer'] },
      { path: '/industry', title: '制造工业', icon: Tools, roles: ['super_admin', 'admin', 'officer', 'member', 'viewer'] },
    ],
  },
  {
    title: '舰队与外交',
    items: [
      { path: '/killboard', title: 'Killboard', icon: Aim, roles: ['super_admin', 'admin', 'officer', 'member', 'viewer'] },
      { path: '/fitting-lab', title: '配装模拟器', icon: Tools, roles: ['super_admin', 'admin', 'officer', 'member', 'viewer'] },
      { path: '/srp', title: 'SRP 报销', icon: Ticket, roles: ['super_admin', 'admin', 'officer', 'member', 'viewer'] },
      { path: '/fleets', title: '舰队作战', icon: Aim, roles: ['super_admin', 'admin', 'officer', 'member', 'viewer'] },
      { path: '/diplomacy', title: '外交关系', icon: Connection, roles: ['super_admin', 'admin', 'officer', 'member', 'viewer'] },
      { path: '/notify', title: '通知中心', icon: Bell, roles: ['super_admin', 'admin', 'officer', 'member', 'viewer'] },
      { path: '/intel', title: '情报中心', icon: Compass, roles: ['super_admin', 'admin', 'officer', 'member', 'viewer'] },
      { path: '/map', title: 'EVE 星图', icon: Location, roles: ['super_admin', 'admin', 'officer', 'member', 'viewer'] },
      { path: '/visitors', title: '来人预警', icon: Bell, roles: ['super_admin', 'admin', 'officer', 'member', 'viewer'] },
    ],
  },
  {
    title: '管理',
    items: [
      { path: '/users', title: '用户管理', icon: Avatar, roles: ['super_admin'] },
      { path: '/system', title: '系统设置', icon: Operation, roles: ['super_admin'] },
      { path: '/settings', title: '个人设置', icon: Setting, roles: ['super_admin', 'admin', 'officer', 'member', 'viewer'] },
    ],
  },
];

const menuGroups = computed(() => {
  const role = store.user?.role || '';
  return allGroups
    .map((g) => ({ ...g, items: g.items.filter((m) => m.roles.includes(role)) }))
    .filter((g) => g.items.length > 0);
});

const collapsed = ref(localStorage.getItem('eveman_sidebar_collapsed') === '1');
const collapsedGroups = ref<Set<string>>(loadCollapsedGroups());
const esiOk = ref<boolean | null>(null);
const esiText = computed(() =>
  esiOk.value === null ? 'ESI 检测中…' : esiOk.value ? '国服 ESI 正常' : '国服 ESI 异常',
);

function loadCollapsedGroups(): Set<string> {
  try {
    const raw = localStorage.getItem('eveman_menu_groups_collapsed');
    return new Set(raw ? (JSON.parse(raw) as string[]) : []);
  } catch {
    return new Set();
  }
}
function persistCollapsedGroups() {
  localStorage.setItem('eveman_menu_groups_collapsed', JSON.stringify([...collapsedGroups.value]));
}
function isGroupCollapsed(title: string) {
  return collapsedGroups.value.has(title);
}
function toggleGroup(title: string) {
  if (collapsedGroups.value.has(title)) collapsedGroups.value.delete(title);
  else collapsedGroups.value.add(title);
  persistCollapsedGroups();
}
function toggleCollapsed() {
  collapsed.value = !collapsed.value;
  localStorage.setItem('eveman_sidebar_collapsed', collapsed.value ? '1' : '0');
}

const displayName = computed(() => {
  const name = store.user?.username || '';
  return name.replace(/^eve:/, '');
});
const initial = computed(() => displayName.value.slice(0, 1).toUpperCase() || 'U');
const roleLabel = computed(() => {
  const role = store.user?.role;
  if (role === 'super_admin') return '超管';
  if (role === 'admin') return '管理员';
  if (role === 'officer') return '安全员';
  return '成员';
});
const isEveSession = computed(() => store.user?.kind === 'eve');
const switchVisible = ref(false);
const searchVisible = ref(false);
const platformUsername = ref('');
const platformPassword = ref('');
const switching = ref(false);

async function confirmSwitch() {
  if (!platformUsername.value.trim()) {
    ElMessage.warning('请输入平台账号用户名');
    return;
  }
  if (!platformPassword.value) {
    ElMessage.warning('请输入密码（至少 8 位）');
    return;
  }
  switching.value = true;
  try {
    const res = await authApi.switchToPlatform(platformUsername.value.trim(), platformPassword.value);
    store.setToken(res.token);
    await store.fetchMe();
    switchVisible.value = false;
    platformUsername.value = '';
    platformPassword.value = '';
    ElMessage.success(res.created ? '平台账号已创建，角色已绑定并切换' : '已登录平台账号并绑定角色');
  } catch (e: any) {
    ElMessage.error(e?.response?.data?.message || e?.message || '升级失败');
  } finally {
    switching.value = false;
  }
}

onMounted(async () => {
  if (store.isLoggedIn && !store.user) {
    try {
      await store.fetchMe();
    } catch {
      store.logout();
    }
  }
  try {
    const status = await esiApi.status();
    esiOk.value = Boolean(status?.players >= 0);
  } catch {
    esiOk.value = false;
  }
});

function onCommand(cmd: string) {
  if (cmd === 'switch-platform') {
    platformUsername.value = '';
    platformPassword.value = '';
    switchVisible.value = true;
  } else if (cmd === 'logout') {
    store.logout();
    router.push('/login');
  }
}
</script>

<style scoped>
.layout {
  display: flex;
  height: 100vh;
}
.sidebar {
  width: 250px;
  background: #0d1226;
  border-right: 1px solid #1e2942;
  display: flex;
  flex-direction: column;
  flex-shrink: 0;
  transition: width 0.2s;
}
.layout.collapsed .sidebar {
  width: 64px;
}
.logo {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 14px 12px;
  border-bottom: 1px solid #1e2942;
  position: relative;
}
.logo-text {
  min-width: 0;
}
.logo-title {
  font-size: 17px;
  font-weight: 700;
  letter-spacing: 0.02em;
  white-space: nowrap;
  line-height: 1.2;
}
.logo-sub {
  font-size: 11px;
  color: #5b6780;
  white-space: nowrap;
}
.collapse-btn {
  position: absolute;
  right: 6px;
  top: 50%;
  transform: translateY(-50%);
  color: #7d89a8;
  padding: 4px;
  height: auto;
}
.layout.collapsed .collapse-btn {
  right: 50%;
  transform: translate(50%, -50%);
}
.nav {
  flex: 1;
  padding: 8px;
  overflow-y: auto;
  overflow-x: hidden;
}
.menu-group {
  margin-bottom: 10px;
}
.group-title {
  width: 100%;
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 8px 10px 4px;
  background: none;
  border: none;
  color: #4a5670;
  font-size: 11px;
  font-weight: 600;
  letter-spacing: 0.08em;
  cursor: pointer;
}
.group-title:hover {
  color: #7d89a8;
}
.group-arrow {
  font-size: 12px;
  transform: rotate(-90deg);
  transition: transform 0.2s;
}
.group-arrow.open {
  transform: rotate(0);
}
.nav-item {
  position: relative;
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 9px 12px;
  border-radius: 8px;
  color: #9aa5c1;
  text-decoration: none;
  font-size: 14px;
  white-space: nowrap;
  transition: all 0.2s;
}
.nav-item:hover {
  background: #16203c;
  color: #dbe3ff;
}
.nav-item.router-link-active {
  background: linear-gradient(90deg, rgba(91, 140, 255, 0.25), rgba(139, 92, 246, 0.15));
  color: #fff;
  font-weight: 600;
}
.nav-item.router-link-active::before {
  content: '';
  position: absolute;
  left: 0;
  top: 8px;
  bottom: 8px;
  width: 3px;
  border-radius: 0 3px 3px 0;
  background: var(--brand-blue);
}
.nav-icon {
  width: 20px;
  font-size: 16px;
  flex-shrink: 0;
  display: flex;
  align-items: center;
  justify-content: center;
}
.nav-item-collapsed {
  justify-content: center;
  padding: 10px 0;
}
.layout.collapsed .nav-item-collapsed.router-link-active::before {
  top: 4px;
  bottom: 4px;
}
.sidebar-footer {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 12px 14px;
  font-size: 11px;
  color: #5b6780;
  border-top: 1px solid #1e2942;
  white-space: nowrap;
  overflow: hidden;
}
.status-dot {
  width: 7px;
  height: 7px;
  border-radius: 50%;
  flex-shrink: 0;
  background: #e8a23d;
}
.status-dot.ok {
  background: #46a758;
  box-shadow: 0 0 6px #46a758;
}
.status-dot.bad {
  background: #f56c6c;
}
.main {
  flex: 1;
  display: flex;
  flex-direction: column;
  min-width: 0;
}
.header {
  height: 56px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 0 24px;
  border-bottom: 1px solid #1e2942;
  background: rgba(13, 18, 38, 0.8);
  backdrop-filter: blur(8px);
  flex-shrink: 0;
}
.header-title {
  font-size: 16px;
  font-weight: 600;
  color: #e8ecf8;
}
.header-right {
  display: flex;
  align-items: center;
  gap: 12px;
}
.gs-trigger {
  display: flex;
  align-items: center;
  gap: 7px;
  height: 30px;
  padding: 0 10px;
  border: 1px solid #243352;
  border-radius: 8px;
  background: #0f1730;
  color: #9aa8c8;
  font-size: 12px;
  cursor: pointer;
  transition: all .15s;
}
.gs-trigger:hover { border-color: #5eead4; color: #5eead4; }
.gs-trigger kbd { font-size: 10px; color: #5b6780; border: 1px solid #243352; border-radius: 4px; padding: 1px 4px; font-family: inherit; }
.user-chip {
  display: flex;
  align-items: center;
  gap: 8px;
  cursor: pointer;
  color: #c6cfe8;
  font-size: 13px;
}
.avatar {
  background: var(--brand-blue);
  color: #fff;
  font-weight: 600;
}
.content {
  flex: 1;
  overflow: auto;
  padding: 24px;
}
.content-inner {
  max-width: 1280px;
  margin: 0 auto;
}
.switch-tip {
  margin: 0 0 14px;
  font-size: 13px;
  color: #9aa5c1;
  line-height: 1.6;
}
</style>
