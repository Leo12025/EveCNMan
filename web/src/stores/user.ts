import { defineStore } from 'pinia';
import { authApi } from '../api';

export type UserKind = 'platform' | 'eve';

export interface CorpGrant {
  id: number;
  orgId: number;
  orgName: string;
  characterId: number;
  level: 'officer' | 'director';
  includeAlliance: boolean;
  verifiedAt: string | null;
  expiresAt: string | null;
}

interface UserInfo {
  id: number;
  username: string;
  /** 身份主体类型：platform=平台账号（密码登录，名下多角色并集）；eve=EVE 角色身份 */
  kind?: UserKind;
  role: string;
  isActive?: boolean;
  eveAccounts?: any[];
  corpGrants?: CorpGrant[];
}

/** 与后端 corp-access.service.ts 保持一致：这些权限点需要总监级授权 */
const DIRECTOR_PERMISSIONS = new Set([
  'wallet:view',
  'tax:view',
  'finance:view',
  'payout:finalize',
  'tax:import',
  'notify:config',
  'org:update',
  'member:update',
]);

const RANK: Record<string, number> = { officer: 1, director: 2 };

export const useUserStore = defineStore('user', {
  state: () => ({
    token: localStorage.getItem('eveman_token') || '',
    user: null as UserInfo | null,
  }),
  getters: {
    isLoggedIn: (s) => Boolean(s.token),
    /** 平台管理员（含历史 officer），与军团授权无关 */
    isAdmin: (s) => ['admin', 'super_admin'].includes(s.user?.role || ''),
    isSuperAdmin: (s) => s.user?.role === 'super_admin',
    isPlatformPrivileged: (s) => ['super_admin', 'admin', 'officer'].includes(s.user?.role || ''),
    /** 平台管理协作 或 持有任一有效军团授权 */
    isOfficer: (s) =>
      ['admin', 'super_admin', 'officer'].includes(s.user?.role || '') ||
      Boolean(s.user?.corpGrants?.length),
    isCorpDirector: (s) => Boolean(s.user?.corpGrants?.some((g) => g.level === 'director')),
    corpGrants: (s) => s.user?.corpGrants || [],
    /** 指定组织是否拥有某权限点 */
    can: (s) => (orgId: number, permission: string) => {
      if (['super_admin', 'admin', 'officer'].includes(s.user?.role || '')) return true;
      const grant = s.user?.corpGrants?.find((g) => g.orgId === Number(orgId));
      if (!grant) return false;
      const required = DIRECTOR_PERMISSIONS.has(permission) ? 'director' : 'officer';
      return (RANK[grant.level] || 0) >= (RANK[required] || 0);
    },
    /** 是否对任意组织拥有某权限点（用于页面级按钮展示） */
    canAny: (s) => (permission: string) => {
      if (['super_admin', 'admin', 'officer'].includes(s.user?.role || '')) return true;
      const required = DIRECTOR_PERMISSIONS.has(permission) ? 'director' : 'officer';
      return Boolean(s.user?.corpGrants?.some((g) => (RANK[g.level] || 0) >= (RANK[required] || 0)));
    },
  },
  actions: {
    setToken(token: string) {
      this.token = token;
      localStorage.setItem('eveman_token', token);
    },
    logout() {
      this.token = '';
      this.user = null;
      localStorage.removeItem('eveman_token');
    },
    async fetchMe() {
      this.user = await authApi.me();
      return this.user;
    },
  },
});
