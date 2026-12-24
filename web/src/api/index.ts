import client from './client';

export const authApi = {
  me: () => client.get('/auth/me'),
  /** 公开注册平台账号 */
  register: (username: string, password: string) => client.post('/auth/register', { username, password }),
  /** 平台账号登录（用户名 + 密码） */
  login: (username: string, password: string) => client.post('/auth/login', { username, password }),
  /** scope: personal 个人授权（默认）/ corp 军团授权；scopes 为自定义勾选清单 */
  authorizeUrl: (opts?: {
    scope?: 'personal' | 'corp';
    state?: string;
    scopes?: string[];
    mode?: 'personal' | 'corp' | 'both';
  }) =>
    client.get('/auth/authorize-url', {
      params: {
        scope: opts?.scope || 'personal',
        ...(opts?.mode ? { mode: opts.mode } : {}),
        ...(opts?.scopes?.length ? { scopes: opts.scopes.join(',') } : {}),
      },
    }),
  /** 已登录用户重新授权：state 记录当前身份，回调不会替换平台会话 */
  bindAuthorizeUrl: (opts?: {
    scope?: 'personal' | 'corp';
    state?: string;
    scopes?: string[];
    mode?: 'personal' | 'corp' | 'both';
  }) =>
    client.get('/auth/bind-authorize-url', {
      params: {
        scope: opts?.scope || 'personal',
        ...(opts?.mode ? { mode: opts.mode } : {}),
        ...(opts?.scopes?.length ? { scopes: opts.scopes.join(',') } : {}),
      },
    }),
  /** scope 注册表 / 默认模板 / 分类说明 */
  scopes: () => client.get('/auth/scopes'),
  mockLogin: (username: string) => client.post('/auth/mock-login', { username }),
  /** EVE 角色授权登录（ESI）；传用户名密码时把角色关联到已有平台账号 */
  ssoLogin: (url: string, username?: string, password?: string) =>
    client.post('/auth/sso-login', { url, username, password }),
  bindCode: (url: string) => client.post('/auth/bind-code', { url }),
  unbind: (id: number) => client.delete(`/auth/accounts/${id}`),
  refresh: (id: number, kind?: 'personal' | 'corp') => client.post(`/auth/accounts/${id}/refresh`, kind ? { kind } : {}),
  accounts: () => client.get('/auth/accounts'),
  /** 平台账号自助设置/修改密码 */
  setPassword: (currentPassword: string | undefined, newPassword: string) =>
    client.post('/auth/set-password', { currentPassword, newPassword }),
  /** EVE 角色身份验证平台密码后切换到平台账号 */
  switchToPlatform: (username: string, password: string) =>
    client.post('/auth/switch-to-platform', { username, password }),
};

/** 军团级授权：需经 ESI scope + 游戏内角色 + 实测接口验证 */
export const accessApi = {
  grants: () => client.get('/access/grants'),
  verify: (data: { accountId: number; orgId?: number; includeAlliance?: boolean; requestedLevel?: 'officer' | 'director' }) =>
    client.post('/access/grants/verify', data),
  revoke: (orgId: number) => client.delete(`/access/grants/${orgId}`),
};

export const userApi = {
  list: () => client.get('/users'),
  create: (data: { username: string; password: string; role?: string }) => client.post('/users', data),
  resetPassword: (id: number, password: string) => client.put(`/users/${id}/password`, { password }),
  setRole: (id: number, role: string) => client.put(`/users/${id}/role`, { role }),
  loginAs: (id: number) => client.post(`/users/${id}/login-as`),
  remove: (id: number) => client.delete(`/users/${id}`),
};

export const structureApi = {
  list: (params?: any) => client.get('/structures', { params }),
  stats: (corporationId?: number, allianceId?: number) =>
    client.get('/structures/stats', {
      params: corporationId ? { corporationId } : allianceId ? { allianceId } : undefined,
    }),
  updateNote: (id: string, corporationId: number, note: string) => client.post(`/structures/${id}/note`, { corporationId, note }),
};

export const configApi = {
  get: () => client.get('/config'),
  update: (patch: { esiLoginEnabled?: boolean; passwordLoginEnabled?: boolean; registrationEnabled?: boolean }) =>
    client.put('/config', patch),
};

export const orgApi = {
  list: (params: any = {}) => client.get('/orgs', { params }),
  tree: (managedOnly = true) => client.get('/orgs/tree', { params: { managedOnly } }),
  detail: (id: number) => client.get(`/orgs/${id}`),
  create: (data: any) => client.post('/orgs', data),
  update: (id: number, patch: any) => client.patch(`/orgs/${id}`, patch),
  remove: (id: number) => client.delete(`/orgs/${id}`),
  my: () => client.get('/orgs/my'),
};

export const memberApi = {
  list: (params: any = {}) => client.get('/members', { params }),
  stats: () => client.get('/members/stats'),
  detail: (characterId: number) => client.get(`/members/${characterId}`),
  update: (characterId: number, patch: any) => client.patch(`/members/${characterId}`, patch),
  tiers: (orgId?: number) => client.get('/members/tiers', { params: orgId ? { orgId } : undefined }),
  recomputeTiers: (orgId?: number) => client.post('/members/recompute-tiers', undefined, { params: orgId ? { orgId } : undefined }),
};

export const recruitApi = {
  list: (params: any = {}) => client.get('/recruits', { params }),
  submit: (data: any) => client.post('/recruits', data),
  gate: (orgId: number, orgType = 'corporation') => client.get('/recruits/gate', { params: { orgId, orgType } }),
  upsertGate: (data: any) => client.post('/recruits/gate', data),
  review: (id: number, orgId: number, approve: boolean, note?: string) => client.post(`/recruits/${id}/review`, { orgId, approve, note }),
  join: (id: number, orgId: number, characterId: number) => client.post(`/recruits/${id}/join`, { orgId, characterId }),
  leave: (characterId: number, orgId: number, reason?: string) => client.post('/recruits/leave', { characterId, orgId, reason }),
};

export const structureAlertApi = {
  list: (params: any = {}) => client.get('/structure-alerts', { params }),
  generate: (corporationId: number) => client.post('/structure-alerts/generate', { corporationId }),
  resolve: (id: number, orgId: number) => client.post(`/structure-alerts/${id}/resolve`, { orgId }),
};

export const skillApi = {
  groups: () => client.get('/skills/groups'),
  my: (params: any = {}) => client.get('/skills/my', { params }),
  stats: (params: any = {}) => client.get('/skills/stats', { params }),
  queue: (params: any = {}) => client.get('/skills/queue', { params }),
  matrix: (params: any = {}) => client.get('/skills/matrix', { params }),
  catalog: (params: any = {}) => client.get('/skills/catalog', { params }),
};

export const killmailApi = {
  list: (params: any = {}) => client.get('/killmails', { params }),
  stats: () => client.get('/killmails/stats'),
  detail: (killmailId: number, market?: string) => client.get(`/killmails/${killmailId}`, { params: market ? { market } : undefined }),
  syncCharacter: (accountId: number) => client.post(`/killmails/sync/character/${accountId}`),
  syncCorporation: (orgId: number) => client.post(`/killmails/sync/corporation/${orgId}`),
};

export const assetApi = {
  list: (params: any = {}) => client.get('/assets', { params }),
  my: (params: any = {}) => client.get('/assets/my', { params }),
  holders: (params: any = {}) => client.get('/assets/holders', { params }),
  summary: (params: any = {}) => client.get('/assets/summary', { params }),
  blueprints: (params: any = {}) => client.get('/assets/blueprints', { params }),
  logs: (params: any = {}) => client.get('/assets/logs', { params }),
  logTake: (data: any) => client.post('/assets/logs', data),
  needs: (orgId: number) => client.get('/assets/needs', { params: { orgId } }),
  upsertNeed: (data: any) => client.post('/assets/needs', data),
  removeNeed: (id: number, orgId: number) => client.delete(`/assets/needs/${id}`, { params: { orgId } }),
  gaps: (orgId: number) => client.get('/assets/gaps', { params: { orgId } }),
};

export const financeApi = {
  apply: (data: any) => client.post('/finance/expenses', data),
  listExpenses: (params: any = {}) => client.get('/finance/expenses', { params }),
  reviewExpense: (id: number, approve: boolean, note?: string) => client.post(`/finance/expenses/${id}/review`, { approve, note }),
  payoutExpense: (id: number, ref?: string) => client.post(`/finance/expenses/${id}/payout`, { ref }),
  computePayout: (data: any) => client.post('/finance/payouts/compute', data),
  listPayouts: (orgId: number) => client.get('/finance/payouts', { params: { orgId } }),
  finalizePayout: (id: number, orgId: number, status: string, note?: string) => client.post(`/finance/payouts/${id}/finalize`, { orgId, status, note }),
};

export const marketApi = {
  listOrders: (params: any = {}) => client.get('/market/orders', { params }),
  createOrder: (data: any) => client.post('/market/orders', data),
  cancelOrder: (id: number, orgId: number) => client.post(`/market/orders/${id}/cancel`, { orgId }),
  watches: (typeId?: number) => client.get('/market/watches', { params: typeId ? { typeId } : undefined }),
  watch: (data: any) => client.post('/market/watches', data),
  compare: (typeId: number, regions: number[]) => client.get('/market/compare', { params: { typeId, regions: regions.join(',') } }),
  history: (params: { regionId: number; typeId: number; typeName?: string; days?: number }) =>
    client.get('/market/history', { params }),
  detail: (typeId: number, regionId: number, days = 30) =>
    client.get('/market/detail', { params: { typeId, regionId, days } }),
  prices: () => client.get('/market/prices'),
  syncPrices: () => client.post('/market/sync-prices'),
  regionTypes: (regionId: number) => client.get(`/market/region-types/${regionId}`),
  structureOrders: (structureId: number, accountId?: number) =>
    client.get(`/market/structure-orders/${structureId}`, { params: accountId ? { accountId } : undefined }),
  importOrders: (data: { source: 'character' | 'corporation' | 'all'; orgId?: number; accountId?: number }) =>
    client.post('/market/orders/import', data, { timeout: 120000 }),
  orderStats: (params: any = {}) => client.get('/market/orders/stats', { params }),
};

export const contractsApi = {
  list: (params: any = {}) => client.get('/contracts', { params }),
  detail: (id: number) => client.get(`/contracts/${id}`),
  stats: () => client.get('/contracts/stats'),
  syncCharacter: (accountId: number) => client.post(`/contracts/sync/character/${accountId}`),
  syncCorporation: (orgId: number) => client.post(`/contracts/sync/corporation/${orgId}`),
};

export const dogmaApi = {
  syncDefinitions: () => client.post('/dogma/sync-definitions'),
  syncTypes: (force = false) => client.post('/dogma/sync-types', undefined, { params: { force }, timeout: 600000 }),
  typeDogma: (typeId: number) => client.get(`/dogma/types/${typeId}`),
  calculate: (data: { shipTypeId: number; items: any[]; skills?: Record<number, number> }, timeout = 30000) =>
    client.post('/dogma/calculate', data, { timeout }),
};

export const fittingsApi = {
  list: (characterId?: number) => client.get('/fittings', { params: characterId ? { characterId } : undefined }),
  detail: (id: number) => client.get(`/fittings/${id}`),
  sync: (accountId: number) => client.post(`/fittings/sync/${accountId}`, undefined, { timeout: 120000 }),
};

export const industryApi = {
  listJobs: (params: any = {}) => client.get('/industry/jobs', { params }),
  createJob: (data: any) => client.post('/industry/jobs', data),
  updateJob: (id: number, data: any) => client.post(`/industry/jobs/${id}`, data),
  costs: (orgId: number) => client.get('/industry/costs', { params: { orgId } }),
  ledgers: (params: any = {}) => client.get('/industry/ledgers', { params }),
  upsertLedger: (data: any) => client.post('/industry/ledgers', data),
  miningReport: (orgId: number, period: string) => client.get('/industry/mining-report', { params: { orgId, period } }),
};

export const srpApi = {
  rules: (orgId: number) => client.get('/srp/rules', { params: { orgId } }),
  upsertRule: (data: any) => client.post('/srp/rules', data),
  removeRule: (id: number, orgId: number) => client.delete(`/srp/rules/${id}`, { params: { orgId } }),
  import: (data: any) => client.post('/srp/import', data),
  claims: (params: any = {}) => client.get('/srp/claims', { params }),
  review: (id: number, orgId: number, approve: boolean, reason?: string) => client.post(`/srp/claims/${id}/review`, { orgId, approve, reason }),
  paid: (id: number, orgId: number, ref?: string) => client.post(`/srp/claims/${id}/paid`, { orgId, ref }),
  monthly: (orgId: number) => client.get('/srp/monthly', { params: { orgId } }),
};

export const fleetApi = {
  list: (params: any = {}) => client.get('/fleets', { params }),
  create: (data: any) => client.post('/fleets', data),
  detail: (id: number) => client.get(`/fleets/${id}`),
  update: (id: number, data: any) => client.post(`/fleets/${id}`, data),
  ping: (id: number, orgId: number, channels: string) => client.post(`/fleets/${id}/ping`, { orgId, channels }),
  signup: (data: any) => client.post('/fleets/signups', data),
  attendance: (id: number, orgId: number, attended: boolean) => client.post(`/fleets/signups/${id}/attendance`, { orgId, attended }),
  participation: (orgId: number) => client.get('/fleets/stats/participation', { params: { orgId } }),
};

export const diplomacyApi = {
  list: (orgId: number) => client.get('/diplomacy', { params: { orgId } }),
  relation: (orgId: number, relation: string) => client.get(`/diplomacy/relation/${relation}`, { params: { orgId } }),
  upsert: (data: any) => client.post('/diplomacy', data),
  remove: (id: number, orgId: number) => client.delete(`/diplomacy/${id}`, { params: { orgId } }),
  transfers: (status?: string) => client.get('/diplomacy/transfers', { params: status ? { status } : undefined }),
  createTransfer: (data: any) => client.post('/diplomacy/transfers', data),
  reviewTransfer: (id: number, orgId: number, approve: boolean, note?: string) => client.post(`/diplomacy/transfers/${id}/review`, { orgId, approve, note }),
  completeTransfer: (id: number, orgId: number) => client.post(`/diplomacy/transfers/${id}/complete`, { orgId }),
};

export const notifyApi = {
  list: (page = 1) => client.get('/notify', { params: { page } }),
  markRead: (id: number) => client.post(`/notify/${id}/read`),
  configs: () => client.get('/notify/configs'),
  upsertConfig: (data: any) => client.post('/notify/configs', data),
  removeConfig: (id: number) => client.delete(`/notify/configs/${id}`),
};

export const newsApi = {
  list: (page = 1, pageSize = 20) => client.get('/news', { params: { page, pageSize } }),
  sync: () => client.post('/news/sync'),
};

export const systemApi = {
  backup: () => client.post('/system/backup'),
  backups: () => client.get('/system/backups'),
  downloadBackup: (name: string) =>
    client.get(`/system/backups/${encodeURIComponent(name)}/download`, { responseType: 'blob' }),
  restoreBackup: (name: string) => client.post(`/system/backups/${encodeURIComponent(name)}/restore`),
  encryptLegacyTokens: () => client.post('/system/encrypt-legacy-tokens'),
};

// 一键快速同步可能拉取星图/物品字典等大量公开数据，放宽超时到 10 分钟
export const syncApi = {
  quick: (parts?: string[]) => client.post('/sync/quick', parts?.length ? { parts } : {}, { timeout: 600000 }),
  status: () => client.get('/sync/status'),
};

export const taxApi = {
  list: (params: any = {}) => client.get('/taxes', { params }),
  monthlySummary: (params: any = {}) => client.get('/taxes/monthly-summary', { params }),
  ranking: (limit = 20) => client.get('/taxes/ranking', { params: { limit } }),
  trend: (months = 6) => client.get('/taxes/trend', { params: { months } }),
  import: (data: any) => client.post('/taxes/import', data),
};

export const dashboardApi = {
  overview: () => client.get('/dashboard/overview'),
  charts: () => client.get('/dashboard/charts'),
  rankings: () => client.get('/dashboard/rankings'),
  export: (type: string, orgId?: number) => client.get('/dashboard/export', { params: { type, orgId }, responseType: 'blob' }),
};

/** ESI 写操作：所有接口受管理员后台开关 + scope 双重控制 */
export const esiWriteApi = {
  features: () => client.get('/esi/write/features'),
  toggleFeature: (feature: string, enabled: boolean) =>
    client.put(`/esi/write/features/${encodeURIComponent(feature)}`, { enabled }),
  audits: (params: any = {}) => client.get('/esi/write/audits', { params }),
  sendMail: (id: number, data: any) => client.post(`/esi/write/mail/${id}/send`, data),
  organizeMail: (id: number, data: any) => client.post(`/esi/write/mail/${id}/organize`, data),
  respondCalendar: (id: number, data: any) => client.post(`/esi/write/calendar/${id}/respond`, data),
  openWindow: (id: number, data: any) => client.post(`/esi/write/ui/${id}/window`, data),
  setWaypoint: (id: number, data: any) => client.post(`/esi/write/ui/${id}/waypoint`, data),
  contacts: (id: number, data: any) => client.post(`/esi/write/contacts/${id}`, data),
  fittings: (id: number, data: any) => client.post(`/esi/write/fittings/${id}`, data),
  fleet: (id: number, data: any) => client.post(`/esi/write/fleet/${id}`, data),
};

/** EVE Universe 字典与星图 */
/** 来人预警（本地客户端提交 → 识别身份 → 外交许可判定 → 推送） */
export const visitorApi = {
  submit: (data: { name: string; note?: string }) => client.post('/visitor-alerts/submit', data),
  list: (limit = 50) => client.get('/visitor-alerts', { params: { limit } }),
  updateStatus: (id: number, status: string) => client.put(`/visitor-alerts/${id}/status`, { status }),
  rules: () => client.get('/visitor-alerts/rules'),
  createRule: (data: any) => client.post('/visitor-alerts/rules', data),
  updateRule: (id: number, data: any) => client.put(`/visitor-alerts/rules/${id}`, data),
  deleteRule: (id: number) => client.delete(`/visitor-alerts/rules/${id}`),
};

export const universeApi = {
  resolve: (ids: number[]) => client.get('/universe/resolve', { params: { ids: ids.join(',') } }),
  search: (q: string, category?: string) => client.get('/universe/search', { params: { q, category } }),
  globalSearch: (q: string, limit = 8) => client.get('/universe/global-search', { params: { q, limit } }),
  types: (params: any = {}) => client.get('/universe/types', { params }),
  typeDetail: (id: number) => client.get(`/universe/types/${id}`),
  suggest: (q: string, limit = 10) => client.get('/universe/types/suggest', { params: { q, limit } }),
  groups: () => client.get('/universe/groups'),
  categories: () => client.get('/universe/categories'),
  syncTypes: (force = false) => client.post('/universe/types/sync', undefined, { params: { force }, timeout: 600000 }),
  stats: () => client.get('/universe/stats'),
  sync: () => client.post('/universe/sync', undefined, { timeout: 600000 }),
  topology: () => client.get('/universe/map/topology'),
  tree: () => client.get('/universe/map/tree'),
  graph: (params: { regionId?: number; constellationId?: number; systemIds?: number[] } = {}) =>
    client.get('/universe/map/graph', {
      params: { ...params, ...(params.systemIds?.length ? { systemIds: params.systemIds.join(',') } : { systemIds: undefined }) },
    }),
  planRoute: (params: { origin: number; destination: number; via?: number[]; avoid?: number[] }) =>
    client.get('/universe/map/plan-route', {
      params: {
        origin: params.origin,
        destination: params.destination,
        via: params.via?.length ? params.via.join(',') : undefined,
        avoid: params.avoid?.length ? params.avoid.join(',') : undefined,
      },
    }),
  hierarchy: () => client.get('/universe/map/hierarchy'),
  sovereignty: () => client.get('/universe/map/sovereignty'),
  activity: () => client.get('/universe/map/activity'),
  route: (origin: number, destination: number, flag = 'shortest') =>
    client.get('/universe/map/route', { params: { origin, destination, flag } }),
  detail: (id: number) => client.get(`/universe/map/${id}`),
};

export const searchApi = {
  app: (q: string, limit = 5) => client.get('/search/app', { params: { q, limit } }),
};

// 组织同步会串行拉取军团成员/钱包/建筑等数据，可能超过默认 30s 请求超时
const SYNC_TIMEOUT = 180_000;

export const esiApi = {
  syncOrg: (id: number) => client.post(`/esi/orgs/${id}/sync`, undefined, { timeout: SYNC_TIMEOUT }),
  syncAlliance: (id: number) => client.post(`/esi/orgs/${id}/sync-alliance`, undefined, { timeout: SYNC_TIMEOUT }),
  syncCharacter: (id: number) => client.post(`/esi/characters/${id}/sync`),
  characterData: (id: number) => client.get(`/esi/characters/${id}/data`),
  characterProfile: (id: number) => client.get(`/esi/characters/${id}/profile`),
  seedDemo: () => client.post('/esi/seed-demo'),
  clearDemo: () => client.post('/esi/clear-demo'),
  status: () => client.get('/esi/status'),
  /** 公开情报同步涉及上千条记录批量写入，放宽超时 */
  syncPublic: () => client.post('/esi/sync-public', undefined, { timeout: 120000 }),
  backfillExtras: () => client.post('/esi/backfill-extras', undefined, { timeout: 120000 }),
  health: () => client.get('/esi/health'),
  logs: (params?: { limit?: number; status?: string; source?: string; q?: string }) =>
    client.get('/esi/logs', { params }),
};

export const esiExtraApi = {
  domains: () => client.get('/esi-extra/domains'),
  records: (params: any = {}) => client.get('/esi-extra/records', { params }),
  stats: () => client.get('/esi-extra/stats'),
  mailDetail: (characterId: number, mailId: number) =>
    client.get(`/esi-extra/mail/${mailId}/detail`, { params: { characterId } }),
  memberProfiles: (orgId?: number) => client.get('/esi-extra/insights/member-profiles', { params: orgId ? { orgId } : undefined }),
  financeAudit: (orgId?: number) => client.get('/esi-extra/insights/finance-audit', { params: orgId ? { orgId } : undefined }),
  assetValuation: () => client.get('/esi-extra/insights/asset-valuation'),
  killboard: () => client.get('/esi-extra/insights/killboard'),
  backgroundCheck: (characterId: number) => client.get('/esi-extra/insights/background-check', { params: { characterId } }),
  coalition: () => client.get('/esi-extra/insights/coalition'),
};

export const walletApi = {
  settle: (orgId?: number) => client.get('/wallets/settle', { params: { orgId } }),
  journals: (params: any = {}) => client.get('/wallets/journals', { params }),
  refTypes: () => client.get('/wallets/ref-types'),
};
