/**
 * 菜单 / 路由唯一数据源：分组、标题、角色、图标与页面组件在此统一定义。
 * 路由 meta 与侧边栏均从此处派生，避免两处维护产生漂移。
 */
import {
  Aim,
  Avatar,
  Bell,
  Box,
  Briefcase,
  Collection,
  Compass,
  Connection,
  Document,
  Files,
  House,
  Location,
  Money,
  Odometer,
  OfficeBuilding,
  Operation,
  Promotion,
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
  WarningFilled,
} from '@element-plus/icons-vue';

const ALL = ['super_admin', 'admin', 'officer', 'member', 'viewer'];
const SUPER = ['super_admin'];
const MANAGER = ['super_admin', 'admin', 'officer'];
const FINANCE = ['super_admin', 'admin', 'officer', 'member'];

export interface MenuItem {
  /** 相对 MainLayout 的路径，如 'dashboard' */
  path: string;
  name: string;
  title: string;
  icon: any;
  roles: string[];
  component: () => Promise<any>;
}

export interface MenuGroup {
  title: string;
  items: MenuItem[];
}

export const allGroups: MenuGroup[] = [
  {
    title: '工作台',
    items: [
      { path: 'dashboard', name: 'dashboard', title: '总览', icon: Odometer, roles: ALL, component: () => import('../views/DashboardView.vue') },
      { path: 'notify', name: 'notify', title: '通知中心', icon: Bell, roles: ALL, component: () => import('../views/NotifyView.vue') },
      { path: 'news', name: 'news', title: '官网公告', icon: Document, roles: ALL, component: () => import('../views/NewsView.vue') },
    ],
  },
  {
    title: '组织与人员',
    items: [
      { path: 'orgs', name: 'orgs', title: '组织架构', icon: OfficeBuilding, roles: ALL, component: () => import('../views/OrgsView.vue') },
      { path: 'members', name: 'members', title: '成员管理', icon: User, roles: ALL, component: () => import('../views/MembersView.vue') },
      { path: 'recruits', name: 'recruits', title: '入团审核', icon: UserFilled, roles: MANAGER, component: () => import('../views/RecruitsView.vue') },
      { path: 'diplomacy', name: 'diplomacy', title: '外交关系', icon: Connection, roles: ALL, component: () => import('../views/DiplomacyView.vue') },
      { path: 'users', name: 'users', title: '用户管理', icon: Avatar, roles: SUPER, component: () => import('../views/UsersView.vue') },
    ],
  },
  {
    title: '角色与装备',
    items: [
      { path: 'skills', name: 'skills', title: '技能中心', icon: Collection, roles: ALL, component: () => import('../views/SkillsView.vue') },
      { path: 'fitting-lab', name: 'fitting-lab', title: '配装模拟器', icon: Briefcase, roles: ALL, component: () => import('../views/FittingLabView.vue') },
      { path: 'blueprints', name: 'blueprints', title: '蓝图库', icon: Files, roles: ALL, component: () => import('../views/BlueprintsView.vue') },
      { path: 'items', name: 'items', title: '物品查询', icon: Search, roles: ALL, component: () => import('../views/ItemsView.vue') },
    ],
  },
  {
    title: '资产与建筑',
    items: [
      { path: 'assets', name: 'assets', title: '资产管理', icon: Box, roles: ALL, component: () => import('../views/AssetsView.vue') },
      { path: 'asset-logs', name: 'asset-logs', title: '资产流水', icon: Sort, roles: MANAGER, component: () => import('../views/AssetLogsView.vue') },
      { path: 'structures', name: 'structures', title: '建筑管理', icon: House, roles: ALL, component: () => import('../views/StructuresView.vue') },
      { path: 'structure-alerts', name: 'structure-alerts', title: '结构预警', icon: Warning, roles: MANAGER, component: () => import('../views/StructureAlertsView.vue') },
    ],
  },
  {
    title: '财务与商业',
    items: [
      { path: 'wallets', name: 'wallets', title: '钱包流水', icon: Wallet, roles: ALL, component: () => import('../views/WalletJournalView.vue') },
      { path: 'taxes', name: 'taxes', title: '军税财务', icon: Money, roles: ALL, component: () => import('../views/TaxesView.vue') },
      { path: 'finance', name: 'finance', title: '支出审批', icon: Document, roles: FINANCE, component: () => import('../views/FinanceView.vue') },
      { path: 'market', name: 'market', title: '市场挂单', icon: TrendCharts, roles: ALL, component: () => import('../views/MarketView.vue') },
      { path: 'contracts', name: 'contracts', title: '合同管理', icon: Tickets, roles: ALL, component: () => import('../views/ContractsView.vue') },
      { path: 'industry', name: 'industry', title: '制造工业', icon: Tools, roles: ALL, component: () => import('../views/IndustryView.vue') },
    ],
  },
  {
    title: '作战与情报',
    items: [
      { path: 'killboard', name: 'killboard', title: '击杀记录', icon: Aim, roles: ALL, component: () => import('../views/KillboardView.vue') },
      { path: 'srp', name: 'srp', title: 'SRP 报销', icon: Ticket, roles: ALL, component: () => import('../views/SrpView.vue') },
      { path: 'fleets', name: 'fleets', title: '舰队作战', icon: Promotion, roles: ALL, component: () => import('../views/FleetsView.vue') },
      { path: 'intel', name: 'intel', title: '情报中心', icon: Compass, roles: ALL, component: () => import('../views/IntelView.vue') },
      { path: 'map', name: 'map', title: 'EVE 星图', icon: Location, roles: ALL, component: () => import('../views/MapView.vue') },
      { path: 'visitors', name: 'visitors', title: '来人预警', icon: WarningFilled, roles: ALL, component: () => import('../views/VisitorAlertView.vue') },
    ],
  },
  {
    title: '系统',
    items: [
      { path: 'system', name: 'system', title: '系统设置', icon: Operation, roles: SUPER, component: () => import('../views/SystemView.vue') },
      { path: 'settings', name: 'settings', title: '个人设置', icon: Setting, roles: ALL, component: () => import('../views/SettingsView.vue') },
    ],
  },
];

/** 全部菜单页面（扁平），供路由与折叠逻辑复用 */
export const allPages = allGroups.flatMap((g) => g.items);
