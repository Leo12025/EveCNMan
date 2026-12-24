import { createRouter, createWebHashHistory } from 'vue-router';
import type { RouteRecordRaw } from 'vue-router';
import { useUserStore } from '../stores/user';
import { allPages } from './menu';

/** 菜单与路由共用 menu.ts 的 title / roles / component，避免两处漂移 */
const pageRoutes = allPages.map((p) => ({
  path: p.path,
  name: p.name,
  component: p.component,
  meta: { title: p.title, roles: p.roles },
})) as RouteRecordRaw[];

const routes: RouteRecordRaw[] = [
  { path: '/login', name: 'login', component: () => import('../views/LoginView.vue') },
  { path: '/callback', name: 'callback', component: () => import('../views/CallbackView.vue') },
  {
    path: '/',
    component: () => import('../layouts/MainLayout.vue'),
    redirect: '/dashboard',
    children: [
      ...pageRoutes,
      // 详情页不进菜单，但仍需登录
      { path: 'characters/:id', name: 'character-detail', component: () => import('../views/CharacterDetailView.vue'), meta: { title: '角色详情' } },
      { path: 'killmails/:id', name: 'killmail-detail', component: () => import('../views/KillmailDetailView.vue'), meta: { title: '击杀详情' } },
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
  // 页面角色校验：roles 与菜单可见性同源（menu.ts），隐藏的页面同样不能直接访问
  const required = to.meta.roles as string[] | undefined;
  if (required?.length && !required.includes(store.user?.role || '')) {
    return { name: 'dashboard' };
  }
  return true;
});

export default router;
