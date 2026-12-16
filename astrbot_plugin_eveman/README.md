# eveMan 军团助手（AstrBot 插件）

把 eveMan 管理后台搬进聊天窗口：查数据、看报告、收预警，并在权限允许时完成舰队、SRP、财务、招募、外交和 ESI 操作。

## 安装

1. 将本目录放到 AstrBot 的 `data/plugins/astrbot_plugin_eveman/`。
2. 启用插件，依赖 `aiohttp`、`tzdata`、`Pillow`、`cryptography` 会自动安装。
3. 在插件齿轮填写 `base_url`（如 `http://127.0.0.1:3000`）和服务账号，或直接填 `service_token`。
4. 发送 `/eve 帮助` 验证；也可在插件详情页打开「eveMan 设置」WebUI 页面。

要求：AstrBot >= 4.9.2，Python >= 3.9，eveMan 后端可访问。

## 功能

### 查询

| 指令 | 说明 |
| --- | --- |
| `/eve 角色 <名称\|ID>` | 角色资料、军团/联盟、技能点 |
| `/eve 技能 <名称\|ID>` / `/eve 资产 <名称\|ID>` | 技能队列 / 资产估值 |
| `/eve 击杀 [角色\|军团] <名称\|ID>` | Killboard 统计与近期记录 |
| `/eve 税 [YYYY-MM]` / `/eve 市场 <物品>` | 军税 / 市场比价 |
| `/eve 建筑` / `/eve 外交` / `/eve 星图 <名称> [-> 终点]` | 结构、外交、航线 |
| `/eve 配装 <角色> [配装ID]` | 角色配装列表与详情 |
| `/eve 模拟 <舰船ID> <物品ID:数量,...> [技能JSON]` | Dogma 配装模拟 |
| `/eve 洞察 <member\|finance\|asset\|background\|coalition>` | 情报洞察 |
| `/eve 查 <关键词>` | 全站聚合搜索 |
| `/eve 分层` / `/eve 授权健康` | 成员分层与入团门槛 / Token 与授权状态 |
| `/eve 总览` / `/eve 状态` / `/eve 舰队` / `/eve SRP` / `/eve 预警` | 常用仪表盘 |

### 报告与推送

`/eve 报告 <类型...>` 可一次生成多份；快捷：`/eve KB`、`/eve KM`、`/eve 燃料报告`、`/eve 受伤报告`。`/eve 图 <kb|tax|fuel>` 生成 PNG 图表。

订阅指令：`/eve 订阅 [类型...]`、`/eve 退订 [类型...]`、`/eve 订阅列表`。

类型：`structure`、`visitor`、`daily`、`weekly`、`esi`、`skills`、`killboard`，以及 `kb`、`km`、`fuel`、`damage`、`wallet`、`industry`、`market`、`fleet`、`tax`、`auth`（授权健康）、`audit`（ESI 写审计）、`backup`（备份状态）、`insight`（情报洞察）。

- 日报/周报按 `daily_report_times`、`weekly_report_time`（北京时间 HH:MM）触发，并附带 KB、燃料、受伤摘要。
- KM/KB 按 killmail ID 增量推送，其他报告按文本签名去重。
- `send_charts=true` 时，KB/军税/燃料报告会附带 PNG 图表。
- `command_prefix` 可自定义指令前缀；长消息按 `max_chars` 自动分段。

### 绑定

- `/eve 绑定 <JWT Token>`（推荐，仅私聊）；`/eve 绑定 <用户名> <密码>`（兼容方式，建议尽快改密）。
- Token 使用 Fernet 加密后保存在 `data/plugin_data/astrbot_plugin_eveman/state.json`，密钥为同目录 `secret.key`。
- `/eve 解绑`、`/eve 身份`。

### 写操作

预演后可用文本令牌`/eve 确认 <令牌>`；AstrBot 新版且平台支持按钮时可直接点「确认/取消」，旧版本自动回退文本令牌。`/eve 取消` 撤销。

- 舰队：新建、报名、点名
- SRP：提交、审核、发放
- 财务：报销提交与审核
- 招募/外交：审核、添加关系、移交审批
- ESI：功能列表/开关、邮件、窗口、路径点、联系人、舰队
- 向导：`/eve 向导 舰队`、`/eve 向导 SRP`

权限：`admin_senders` 始终允许；`write_groups` 限定群；否则默认允许私聊和 AstrBot 管理员。写操作有冷却与本地审计记录（WebUI 可查看）。

### WebUI 与事件回调

- 插件详情页「eveMan 设置」可改常用配置、预览报告、查看订阅和写操作审计。
- `webhook_enabled=true` 时插件监听 `webhook_host:webhook_port` 的 `POST /eveman/event`，校验 `X-EveMan-Secret` 后广播给所有订阅会话，便于 eveMan 侧事件驱动推送。

### 自然语言

启用函数工具后可用 `eveman_overview`、`eveman_skills`、`eveman_assets`、`eveman_killboard`、`eveman_taxes`、`eveman_market`、`eveman_alerts`、`eveman_report`。工具按发送者绑定身份执行，均为只读。

## 安全说明

- 插件只通过 eveMan HTTP API 访问数据，不直连数据库。
- Token 加密落盘；请在群聊避免发送密码，优先使用 Token 绑定。
- ESI 写功能需 eveMan `super_admin` 开启并授予角色 scope。
- 所有写操作需二次确认；建议服务账号最小权限，并将写操作限制在管理员私聊。
- Webhook 务必设置 `webhook_secret`，且只监听可信地址。

## 测试

```bash
python -m pytest astrbot_plugin_eveman/tests -q
npx --yes pyright --project astrbot_plugin_eveman/pyrightconfig.json
```

CI 配置见 `.github/workflows/astrbot-plugin.yml`。

## 目录

```
astrbot_plugin_eveman/
├── main.py / api.py / store.py / render.py
├── scheduler.py / reports.py / charts.py / crypto.py / webhook.py
├── views/settings/       # WebUI 页面
├── tests/                # 单元测试
├── metadata.yaml / _conf_schema.json / requirements.txt
└── pyrightconfig.json
```
