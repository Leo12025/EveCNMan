# eveMan · EVE 国服多联盟多军团 ESI 管理后台

面向 EVE Online 国服（网易代理）的联盟/军团管理平台，支持 **多联盟、多军团混合管理**，对接国服 ESI（数据接口已迁移至 `ali-esi.evepc.163.com`）。

## 技术栈

| 端 | 技术 |
| --- | --- |
| 前端 | Vue 3 + Vite + Pinia + Vue Router + Element Plus + ECharts |
| 后端 | NestJS 10 + TypeORM + Passport(JWT) + Axios |
| 数据库 | SQLite（`better-sqlite3`，开箱即用；可切换 PostgreSQL） |

## 目录结构

```
eveMan/
├── server/                     # NestJS 后端
│   ├── src/
│   │   ├── common/             # 实体、守卫、装饰器
│   │   ├── database/migrations/# TypeORM 数据库迁移
│   │   ├── auth/               # EVE SSO + JWT 认证
│   │   ├── esi/                # ESI 同步引擎、scope 注册表
│   │   ├── esi-extra/          # ESI 扩展洞察接口
│   │   ├── orgs/               # 多联盟/军团组织架构
│   │   ├── members/            # 成员管理
│   │   ├── skills/             # 技能中心（技能/队列/矩阵/目录）
│   │   ├── killmail/           # Killboard（killmail 同步、查询与统计）
│   │   ├── assets/             # 资产管理与物品字典
│   │   ├── taxes/              # 军税财务
│   │   ├── finance/            # 财务审批与发放
│   │   ├── market/             # 市场挂单与价格监控
│   │   ├── industry/           # 制造工业与采矿
│   │   ├── structures/         # 建筑管理与结构预警
│   │   ├── srp/                # SRP 报销
│   │   ├── fleet/              # 舰队与集结
│   │   ├── diplomacy/          # 外交关系
│   │   ├── notify/             # 通知中心
│   │   ├── visitor-alerts/     # 来人预警
│   │   ├── universe/           # 星图与宇宙字典
│   │   └── dashboard/          # 总览/图表/排行
│   └── .env.example            # 环境变量模板
└── web/                        # Vue3 前端
    └── src/
        ├── views/              # 页面（总览/组织/成员/技能中心/Killboard/资产/财务/SRP/舰队/外交/星图/设置等）
        ├── layouts/            # 主布局
        ├── api/                # 接口封装
        └── stores/             # Pinia 状态
```

## 快速启动

### 1. 后端（默认端口 3000，可在 `server/.env` 的 `PORT` 修改）

```bash
cd server
npm install
cp .env.example .env      # Windows: copy .env.example .env
# 本地体验演示登录需先把 ALLOW_MOCK_LOGIN 改为 true
npm run start:dev
```

### 2. 前端（默认端口 5173）

```bash
cd web
npm install
npm run dev
```

打开 <http://localhost:5173>

端口与接口地址均可通过 env 配置（模板见 `web/.env.example`，复制为 `web/.env` 后重启 dev）：

| 变量 | 作用 | 默认 |
| --- | --- | --- |
| `VITE_DEV_PORT` | 前端 dev server 端口 | `5173` |
| `VITE_API_PROXY_TARGET` | `/api` 开发代理转发到的后端地址；后端 `PORT` 改动时须同步修改 | `http://localhost:3000` |
| `VITE_API_BASE_URL` | 前端请求的基础地址（构建期固化）；填完整地址时不走上述代理 | `/api` |

改前端端口后，同步修改 `server/.env` 的 `FRONTEND_URL` 与 `CORS_ORIGINS`，否则 SSO 回调与跨域会被拦截。

## 开发验证

提交前建议依次执行：

```bash
cd server && npm run build
cd server && npm test -- --silent
cd web && npx vue-tsc --noEmit
```

后端测试覆盖认证会话、数据完整性、角色守卫、环境工具、军团授权，以及 Killmail 的可见范围、统计 SQL、列表过滤和详情权限；前端使用 `vue-tsc` 做全量类型检查。

## 用户体系

平台账号与 EVE 角色身份是两种会话，权限边界不同：

1. **注册平台账号**：登录页「注册平台账号」，用户名 + 密码，默认角色 `member`；`eve:` / `eve_` 为系统保留前缀。
2. **EVE 角色授权登录（ESI）**：默认签发 **EVE 角色身份会话**，固定 `member`，只能看到当前角色的数据。首次授权且角色尚未绑定平台账号时，会自动创建 `eve_<角色ID>` 平台账号并完成绑定，但不自动切换过去。
3. **切换到平台账号**：在角色身份会话下输入平台账号密码，验证通过后才切换为平台账号会话，获得名下所有角色的数据并集以及平台角色权限。登录页 EVE 角色授权流程中直接填写平台账号密码，也可一步完成关联/切换。
4. **关联已有平台账号**：两种方式都支持——平台账号登录后到「系统设置」绑定角色；或 EVE 角色授权登录时填写平台账号密码完成关联。
5. **平台账号登录**：用户名 + 密码登录后自动聚合名下所有 EVE 角色的数据权限；管理权限仍由平台角色（`viewer/member/officer/admin/super_admin`）决定，不继承 EVE 身份角色。
6. **自助改密**：EVE 角色授权自动创建的账号默认无密码，可在角色身份会话下「系统设置 → 平台账号密码」设置；已有账号凭当前密码修改。

历史角色归属与平台绑定关系保留；停用账号的旧 token 立即失效。

### Killboard 权限边界

- **管理员/军官**（`super_admin` / `admin` / `officer`）：查看全量 Killmail。
- **普通用户**：仅可查看名下角色参与的 Killmail，以及已授予军团击杀 scope 的军团/联盟成员记录。
- **角色同步**：角色自身会话或平台账号名下角色可同步，且该角色需授予 `esi-killmails.read_killmails.v1`。
- **军团同步**：用户需拥有属于目标军团且授予 `esi-killmails.read_corporation_killmails.v1` 的角色；管理员也必须使用实际具备授权和可用 token 的角色执行同步。

## 演示模式（无需 EVE 角色授权/ESI）

演示登录仅在本地开发可用：`NODE_ENV != production` 且 `ALLOW_MOCK_LOGIN=true`。生产环境无论配置如何都会强制关闭，登录页也不再显示该入口。

1. 本地 `server/.env` 设置 `ALLOW_MOCK_LOGIN=true` 后重启后端；
2. 登录页点击 **演示登录** 进入后台（演示账号固定为普通成员，不再按用户名提权）；
3. 进入 **系统设置 → 导入演示数据**，生成 2 个联盟 + 4 个军团 + 随机数量成员的演示数据（含资产、税收）。

## 接入真实国服 SSO / ESI

国服 ESI 已迁移到 `ali-esi.evepc.163.com`，SSO 授权走 `login.evepc.163.com/v2/oauth/authorize`（需 `realm=ESI` + `device_id`），SSO 实测支持一次性携带大量 scope，token 交换仅需 `client_id`。

> 网易官方**未开放** client_id 申请渠道，第三方工具/KB网均直接复用官方 ESI 网页自带的 client_id（`bc90aa496a404724a93f41b4f4e97761`），本项目默认内置该 ID，**开箱即用，无需任何申请**。`realm`、`device_id` 官方不校验，任意值即可。

1. 默认无需配置；若后续获得专属客户端，编辑 `server/.env`：

```env
EVE_SSO_CLIENT_ID=你的ClientID
EVE_SSO_CLIENT_SECRET=你的Secret（国服通常可留空）
EVE_DEVICE_ID=对应device_id
EVE_ESI_BASE_URL=https://ali-esi.evepc.163.com
EVE_SSO_REDIRECT_URI=https://ali-esi.evepc.163.com/ui/oauth2-redirect.html
EVE_SCOPES=esi-wallet.read_character_wallet.v1 esi-characters.read_contacts.v1 esi-skills.read_skills.v1 esi-killmails.read_killmails.v1
ALLOW_MOCK_LOGIN=false
JWT_SECRET=换成随机长字符串
```

2. 重启后端；
3. **绑定角色**（国服回调为官方固定页面，需手动回填）：
   - 「系统设置 → 打开 EVE 角色授权页面（ESI）」→ 网易账号登录并授权；
   - 浏览器停在 `ali-esi.evepc.163.com/ui/oauth2-redirect.html?code=...&state=...`；
   - 复制地址栏完整 URL 粘贴回「绑定角色」输入框，即可完成绑定。

> 复用的是官方 ESI 网页自身的 client_id（网易官方未开放申请渠道），与各第三方工具站同源共用，token 只在本系统内使用、不会泄露给第三方。

> 军团级数据（成员/资产/钱包/军税/击杀记录）需要该军团具备 CEO/Director 角色的成员完成 EVE 角色授权（ESI）。UI 可选 scope 清单以 `server/src/esi/scope-registry.ts` 为准；同步引擎使用的常量见 `server/src/esi/esi.sync.service.ts` 的 `ESI_SCOPES`。

> Killboard：角色击杀使用 `esi-killmails.read_killmails.v1`；军团击杀需额外勾选 `esi-killmails.read_corporation_killmails.v1`（corp 组，非默认只读模板），并由该军团具备 Director/CEO 权限的角色完成授权。

## 公网部署清单

生产环境 `server/.env` 至少配置：

```env
NODE_ENV=production
JWT_SECRET=<openssl rand -base64 48>
TOKEN_ENC_KEY=<openssl rand -base64 32>
ALLOW_MOCK_LOGIN=false
FRONTEND_URL=https://你的域名
CORS_ORIGINS=https://你的域名
DB_SYNCHRONIZE=false
DB_MIGRATIONS_RUN=true
```

- 后端在密钥缺失或仍为占位值时会拒绝启动；演示登录无论配置如何均关闭。
- 生产默认执行未应用的 TypeORM migration；`DB_SYNCHRONIZE` 保持 `false`，无需临时自动建表。
- 数据库变更流程：在 `server/` 下执行 `npm run migration:generate -- src/database/migrations/<变更名>`，检查生成文件后部署，启动时自动执行；也可用 `npm run migration:show` / `npm run migration:run` 人工管理。
- 初始 migration 对已存在的 `synchronize` 库是幂等的，并会把 `structure_alerts.structureId` 从 integer 转为文本。
- Killboard 数据表（`killmails` / `killmail_participants`）由 `AddKillmails1797292800002` 创建，生产无需手工建表。
- JWT 仅通过 `Authorization` 头传递；SSO 回调 token 放在前端 hash 中，不进入服务端日志。

## 带数据迁移到服务器（接续原有数据/登录态）

要“接着原来的数据继续跑”，必须同时迁移 **同一版本代码 + 数据库 + 原密钥配置 + 前端 `/api` 反代**。只搬其中一部分会断档：库丢了业务数据全丢；密钥变了所有人要重新登录，已绑定的 EVE 角色还要逐个重新完成 EVE 角色授权（ESI）。

### 必迁内容

| 内容 | 说明 |
| --- | --- |
| 同一版本代码 | `server/src/`、`server/package.json`、`server/package-lock.json`、`server/tsconfig.json`、`server/nest-cli.json`，以及 `web/src/`（或直接部署构建好的 `web/dist/`）。代码版本必须与数据库里的 migration 记录匹配。 |
| 数据库 | `server/eveman.db`（默认路径，含全部业务数据、`migrations` 记录与加密后的 ESI token）。先停本地后端再复制；或用 `POST /api/system/backup` 生成 `server/backups/eveman-*.db.gz` 后迁移。 |
| `server/.env` | `JWT_SECRET`、`TOKEN_ENC_KEY` 或 `APP_SECRET` 的值必须 **原样保留**；自定义过的 SSO 配置也要一起迁移。生产环境再按上文调整 `NODE_ENV`、`FRONTEND_URL`、`CORS_ORIGINS` 等。 |
| 前端部署 | `web/dist/`，默认将 `/api` 反代到后端；前后端分离部署时可在 `web/.env.production` 配置 `VITE_API_BASE_URL` 为完整 API 地址（模板见 `web/.env.example`）。 |

可选：`server/backups/` 下的历史备份，便于在服务器上继续查看备份列表和一键恢复。无需迁移 `node_modules/`、`server/dist/` 和日志文件：在服务器上用 `npm ci && npm run build` 重装重建即可，尤其 `better-sqlite3` 是原生模块，不能跨机器复制。

### 迁移步骤

1. 停掉本地后端后复制 `server/eveman.db` 到服务器；若走备份文件，则把 `.db.gz` 放到服务器 `BACKUP_DIR`，用超级管理员调用 `POST /api/system/backups/<文件名>/restore`，恢复后重启后端。
2. 部署同一版本代码，在服务器 `server/` 和 `web/` 下分别执行 `npm ci && npm run build`。
3. 将数据库放到 `DB_PATH` 指向的路径（默认 `server/eveman.db`，相对后端启动目录）。
4. 复制原 `server/.env` 后按生产配置修改（密钥值保持不变）：

```env
NODE_ENV=production
JWT_SECRET=<原来的值，不要改>
TOKEN_ENC_KEY=<原来的值，不要改>
ALLOW_MOCK_LOGIN=false
FRONTEND_URL=https://你的域名
CORS_ORIGINS=https://你的域名
DB_PATH=eveman.db
DB_SYNCHRONIZE=false
DB_MIGRATIONS_RUN=true
BACKUP_ENABLED=true
```

5. 前端静态部署时反代 `/api`（若已用 `VITE_API_BASE_URL` 指向完整 API 地址，可跳过反代）：

```nginx
location /api/ {
    proxy_pass http://127.0.0.1:3000/api/;
    proxy_set_header Host $host;
    proxy_set_header Authorization $http_authorization;
}
```

6. 启动后确认 migration 自动执行无报错，用原有平台账号登录，并验证 EVE 角色数据可正常同步，以确认 token 加密密钥未变。生产环境不要开启 `DB_SYNCHRONIZE=true`。

## 安全合规

### Token AES 加密存储

ESI OAuth token（`access_token` / `refresh_token`）**不落明文**：

- 写入时由 `CryptoService` 以 **AES-256-GCM** 加密（随机 12 字节 IV + GCM 认证 tag，防篡改）；
- `EveAccount` 实体通过 `BeforeInsert / BeforeUpdate` 钩子自动加密、`AfterLoad` 自动解密，业务代码无感知；
- 历史明文 token 提供一键迁移：**系统设置 → 数据备份 → 迁移加密历史 Token**（接口 `POST /system/encrypt-legacy-tokens`），迁移后 `tokenEncrypted` 标记置位。

生产环境必须配置加密密钥，否则后端拒绝启动（`server/.env`）：

```env
# 32 字节 base64，可用 openssl rand -base64 32 生成
TOKEN_ENC_KEY=
# 未配置 TOKEN_ENC_KEY 时回退到 APP_SECRET 派生密钥
APP_SECRET=
```

> 密钥一旦变更，历史密文将无法解密（需重新绑定角色），请妥善保管、勿写入代码仓库。

### 敏感操作二次确认

删除用户/组织、解绑角色、踢出成员、打款（SRP/支出/分红发放）、撤销市场挂单、集结 Ping、删除报销规则/外交关系/Webhook、清空演示数据、Token 迁移等敏感操作均需弹窗二次确认，防止误触。

### 数据备份

- 手动备份：**系统设置 → 数据备份 → 立即备份**，生成 gzip 压缩备份文件（接口 `POST /system/backup`）；
- 备份列表：`GET /system/backups` 可查看历史备份文件；
- 下载：`GET /system/backups/<文件名>/download`（前端按钮已接入）；
- 恢复：`POST /system/backups/<文件名>/restore`，仅管理员可用；恢复前会自动备份当前库，并校验文件名、gzip 格式与 SQLite 文件头。**恢复后必须重启后端**，让所有数据库连接指向新文件；
- 备份文件默认存放于 `server/backups/`，可通过 `BACKUP_DIR` 修改；下载/恢复接口只允许访问备份目录内由本系统生成的 `.db.gz` 文件名。

## 已实现的完整 ESI 能力

**EVE 角色授权（SSO / ESI）**：授权码模式、refresh_token 自动刷新（定时任务）、scope 自适应同步、角色绑定/解绑

**角色数据**（按 scope 授权自动同步）：技能、技能队列、钱包余额/流水、资产、蓝图、位置、在线状态、舰船、克隆、忠诚点、军团职位、工业任务

**军团数据**：成员列表、成员追踪（登录时间/位置）、钱包（1~7 分部）与钱包日志、资产、蓝图、结构、分部、工业任务；钱包日志中 `player_tax` 自动聚合为军税报表

**联盟数据**：联盟军团列表自动注册、公开信息

**击杀记录（Killboard）**：角色/军团近期 killmail 列表、killmail 详情公共接口、结构化参与者与物品落库；舰船/物品名复用 `universe_types`，星系名复用 `universe_systems`，损失估值复用市场均价缓存

**宇宙/市场**：名称批量解析、物品/星系/建筑、市场均价缓存（资产估值）、服务器状态

### 定期同步与快速同步

| 任务 | 频率 | 说明 |
| --- | --- | --- |
| 系统字典（星图 / 物品类型 / 市场参考价） | 每周日 05:00 | 公开数据、增量更新；也可在各页面手动触发 |
| KB 击杀记录 | 每小时第 20 分钟 | 遍历全部具备击杀 scope 的角色/军团，增量落库、幂等跳过已有记录 |
| 角色 / 军团 / 联盟数据 | 每小时 | 已绑定实体；token 每 10 分钟自动刷新 |
| 公开情报（战争/主权/FW/入侵） | 每天 04:00 | 无需授权 |
| 数据库备份 | 每 24 小时 | `BACKUP_ENABLED` 可关闭 |

管理员可在 **系统设置 → 数据同步中心** 勾选维度点击「一键全部同步」，或调用 `POST /api/sync/quick`（可选 body `{"parts":["system","killmails","players","public"]}`），
`GET /api/sync/status` 可查询**全部同步任务**（含 token 刷新与数据库备份）的调度频率、最后同步时间、最后同步规模、耗时、状态与触发来源，系统设置页「数据同步中心 → 同步时间与规模」以表格展示。快速同步整体防重入，单项失败不影响其他维度，结果写入同步日志。运行记录保存在进程内存中，重启后清空；完整历史见同步日志。

## 已实现功能

- ✅ 平台账号自助注册/改密 + EVE 国服角色授权登录（ESI） + JWT + 分级权限（super_admin/admin/officer/member/viewer）
- ✅ 多联盟、多军团混编：联盟下辖军团、独立军团、跨组织成员
- ✅ ESI 同步引擎：角色/军团数据管线，真实 ESI 与 Mock 演示双通道
- ✅ 组织架构树（联盟 → 军团 → 成员）与组织 CRUD
- ✅ 成员管理：SP/安全等级/军团职位/最近登录/军税贡献，搜索排序分页
- ✅ 技能中心：角色技能与训练队列、组织技能矩阵、技能分类目录与覆盖率统计
- ✅ Killboard：独立 killmail 落表、角色/军团击杀同步、统计/筛选/列表/详情、参与者与物品明细
- ✅ 资产管理：总值/位置分布/物品 Top/蓝图标记/明细分页
- ✅ 军税财务：月度汇总、税单明细、成员排行、税收趋势、手动录入
- ✅ 仪表盘：核心指标、税收趋势图、SP 分布饼图、贡献/SP 排行榜
- ✅ 同步日志、演示数据一键导入
- ✅ 安全合规：ESI token AES-256-GCM 加密落库、敏感操作二次确认、数据库备份/下载/恢复、TypeORM migration
- ✅ 自动化测试：后端 Jest 覆盖认证、数据完整性、角色守卫、军团授权与 Killmail 权限/统计；前端 `vue-tsc` 类型检查

## 后续可扩展

PostgreSQL 迁移、统一 DTO 契约与更完整的端到端自动化测试等。
