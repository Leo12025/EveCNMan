import { createRouter, createWebHashHistory } from 'vue-router';
import type { RouteRecordRaw } from 'vue-router';
import { useUserStore } from '../stores/user';

const routes: RouteRecordRaw[] = [
  { path: '/login', name: 'login', component: () => import('../views/LoginView.vue') },
  { path: '/callback', name: 'callback', component: () => import('../views/CallbackView.vue') },
  {
    path: '/',
    component: () => import('../layouts/MainLayout.vue'),
    redirect: '/dashboard',
    children: [
      { path: 'dashboard', name: 'dashboard', component: () => import('../views/DashboardView.vue'), meta: { title: '总览' } },
      { path: 'orgs', name: 'orgs', component: () => import('../views/OrgsView.vue'), meta: { title: '组织架构' } },
      { path: 'members', name: 'members', component: () => import('../views/MembersView.vue'), meta: { title: '成员管理' } },
      { path: 'recruits', name: 'recruits', component: () => import('../views/RecruitsView.vue'), meta: { title: '入团审核' } },
      { path: 'assets', name: 'assets', component: () => import('../views/AssetsView.vue'), meta: { title: '资产管理' } },
      { path: 'items', name: 'items', component: () => import('../views/ItemsView.vue'), meta: { title: '物品查询' } },
      { path: 'skills', name: 'skills', component: () => import('../views/SkillsView.vue'), meta: { title: '技能中心' } },
      { path: 'killboard', name: 'killboard', component: () => import('../views/KillboardView.vue'), meta: { title: 'Killboard' } },
      { path: 'fitting-lab', name: 'fitting-lab', component: () => import('../views/FittingLabView.vue'), meta: { title: '配装模拟器' } },
      { path: 'blueprints', name: 'blueprints', component: () => import('../views/BlueprintsView.vue'), meta: { title: '蓝图库' } },
      { path: 'asset-logs', name: 'asset-logs', component: () => import('../views/AssetLogsView.vue'), meta: { title: '资产流水' } },
      { path: 'structures', name: 'structures', component: () => import('../views/StructuresView.vue'), meta: { title: '建筑管理' } },
      { path: 'structure-alerts', name: 'structure-alerts', component: () => import('../views/StructureAlertsView.vue'), meta: { title: '结构预警' } },
      { path: 'wallets', name: 'wallets', component: () => import('../views/WalletJournalView.vue'), meta: { title: '钱包流水' } },
      { path: 'taxes', name: 'taxes', component: () => import('../views/TaxesView.vue'), meta: { title: '军税财务' } },
      { path: 'finance', name: 'finance', component: () => import('../views/FinanceView.vue'), meta: { title: '财务审批' } },
      { path: 'market', name: 'market', component: () => import('../views/MarketView.vue'), meta: { title: '市场挂单' } },
      { path: 'contracts', name: 'contracts', component: () => import('../views/ContractsView.vue'), meta: { title: '合同管理' } },
      { path: 'industry', name: 'industry', component: () => import('../views/IndustryView.vue'), meta: { title: '制造工业' } },
      { path: 'srp', name: 'srp', component: () => import('../views/SrpView.vue'), meta: { title: 'SRP 报销' } },
      { path: 'fleets', name: 'fleets', component: () => import('../views/FleetsView.vue'), meta: { title: '舰队作战' } },
      { path: 'diplomacy', name: 'diplomacy', component: () => import('../views/DiplomacyView.vue'), meta: { title: '外交关系' } },
      { path: 'notify', name: 'notify', component: () => import('../views/NotifyView.vue'), meta: { title: '通知中心' } },
      { path: 'intel', name: 'intel', component: () => import('../views/IntelView.vue'), meta: { title: '情报中心' } },
      { path: 'map', name: 'map', component: () => import('../views/MapView.vue'), meta: { title: 'EVE 星图' } },
      { path: 'visitors', name: 'visitors', component: () => import('../views/VisitorAlertView.vue'), meta: { title: '来人预警' } },
      { path: 'characters/:id', name: 'character-detail', component: () => import('../views/CharacterDetailView.vue'), meta: { title: '角色详情' } },
      { path: 'users', name: 'users', component: () => import('../views/UsersView.vue'), meta: { title: '用户管理', roles: ['super_admin'] } },
      { path: 'system', name: 'system', component: () => import('../views/SystemView.vue'), meta: { title: '系统设置', roles: ['super_admin'] } },
      { path: 'settings', name: 'settings', component: () => import('../views/SettingsView.vue'), meta: { title: '个人设置' } },
    ],
  },
];

const router = createRouter({
  history: createWebHashHistory(),
  routes,
});

router.beforeEach(async (to) => {
  const store = useUserStore();
  const token = localStorage.getItem('eveman_token');
  const publicRoute = to.name === 'login' || to.name === 'callback';

  if (!token) return publicRoute ? true : { name: 'login' };
  if (publicRoute) return { name: 'dashboard' };

  // 进入受保护页面前先拉取当前用户，避免刷新后视图先渲染出「无权限/只读」的假状态
  if (!store.user) {
    try {
      await store.fetchMe();
    } catch {
      store.logout();
      return { name: 'login' };
    }
  }
  // 页面级角色校验：系统级页面（如 /system、/users）仅 super_admin 可访问
  const required = to.meta.roles as string[] | undefined;
  if (required?.length && !required.includes(store.user?.role || '')) {
    return { name: 'dashboard' };
  }
  return true;
});

export default router;
