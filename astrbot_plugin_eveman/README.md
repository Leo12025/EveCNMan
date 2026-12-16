# eveMan 军团助手（AstrBot 插件）

把 `eveMan` 管理后台搬进聊天窗口：查数据、收预警、看战报，并在权限允许时完成舰队、SRP、财务、招募、外交和 ESI 操作。

## 安装

1. 将本目录放到 AstrBot 的 `data/plugins/astrbot_plugin_eveman/`。
2. 在 AstrBot WebUI → 插件 → 已安装 中启用插件；依赖 `aiohttp` 会自动安装。
3. 点击插件齿轮填写配置：
   - `base_url`：eveMan 后端地址，如 `http://127.0.0.1:3000`（插件自动拼接 `/api`）。
   - `username` / `password`：服务账号；也可直接填 `service_token`。
   - 其余按需要调整推送、权限和展示条目数。
4. 重载插件，发送 `/eve 帮助` 验证。

要求：AstrBot >= 4.9.2，Python >= 3.9，eveMan 后端可访问。依赖 `aiohttp`、`tzdata` 由 AstrBot 自动安装。

## 功能

### 查询（任何用户）
| 指令 | 说明 |
| --- | --- |
| `/eve 角色 <名称\|ID>` | 角色资料、军团/联盟、技能点 |
| `/eve 技能 <名称\|ID>` | 技能统计、训练队列、已学技能 |
| `/eve 资产 <名称\|ID>` | 资产估值与物品清单 |
| `/eve 击杀 [角色\|军团] <名称\|ID>` | Killboard 统计与近期记录 |
| `/eve 税 [YYYY-MM]` | 军税汇总、排行、明细 |
| `/eve 市场 <物品>` | 市场比价与价格监控 |
| `/eve 建筑` | 结构列表、统计与预警 |
| `/eve 外交` | 外交关系与待处理移交 |
| `/eve 星图 <名称> [-> 终点]` | 宇宙检索与航线 |
| `/eve 总览` / `/eve 状态` / `/eve 舰队` / `/eve SRP` / `/eve 预警` | 仪表盘、ESI 健康、舰队、SRP、预警 |

### 报告（手动触发）
`/eve 报告 <类型...>` 可一次生成多份报告；快捷指令：`/eve KB`、`/eve KM`、`/eve 燃料报告`、`/eve 受伤报告`。类型与推送订阅一致，见下表。

### 推送
`/eve 订阅 [类型...]`、`/eve 退订 [类型...]`、`/eve 订阅列表`。

类型：`structure`（建筑预警）、`visitor`（访客预警）、`daily`（每日战报）、`weekly`（每周战报）、`esi`（ESI 状态变化）、`skills`（技能队列变化）、`killboard`（新击杀摘要）。

EVE 常见报告订阅：`kb`（KB 战报：击杀/损失统计与 TOP）、`km`（KM 播报：新击杀明细 + zKillboard 链接）、`fuel`（建筑燃料报告）、`damage`（建筑受伤/加固状态报告）、`wallet`（军团钱包报告）、`industry`（工业采矿报告）、`market`（市场挂单/价格监控报告）、`fleet`（舰队日程报告）、`tax`（军税报告）。

推送周期由 `poll_interval` 控制（默认 5 分钟），日报/周报按 `daily_report_hour`、`weekly_report_weekday` 在北京时间触发，并附带 KB、燃料和受伤摘要。订阅按会话保存；KM/KB 按 killmail ID 增量，其他报告按文本签名去重，内容未变化时不会刷屏。燃料阈值由 `fuel_warning_hours` 控制（默认 72 小时）。

### 绑定
- `/eve 绑定 <JWT Token>`：仅私聊，推荐方式（避免密码出现在聊天记录）。
- `/eve 绑定 <eveMan用户名> <密码>`：仅私聊，兼容方式；该消息会阻断后续 LLM 处理，但仍建议尽快改密。
- Token 保存在 `data/plugin_data/astrbot_plugin_eveman/state.json`，作为后续查询/写操作身份。
- `/eve 解绑`、`/eve 身份`。

未绑定时使用插件配置里的服务账号。

### 写操作（需权限 + 确认）
预演指令会返回一个 6 位令牌，3 分钟内发送 `/eve 确认 <令牌>` 才会真正执行；`/eve 取消` 撤销。

- 舰队：`/eve 舰队新建 <组织> <标题> [| 时间 | 地点]`、`/eve 舰队报名 <舰队ID> [角色] [定位]`、`/eve 舰队点名 <舰队ID> [组织] [渠道]`
- SRP：`/eve SRP提交 <组织> <killmailID> <hash> [角色ID] [角色名]`、`/eve SRP审核 <ID> <通过|拒绝> [理由]`、`/eve SRP发放 <ID> [参考号]`
- 财务：`/eve 报销 <组织> <金额> <标题> [| 类别 | 收款人]`、`/eve 报销审核 <ID> <通过|拒绝> [备注]`
- 招募/外交：`/eve 招募审核 <申请ID> <通过|拒绝> [组织] [备注]`、`/eve 外交添加 <组织> <目标ID> <blue|neutral|red> [名称]`、`/eve 移交审批 <移交ID> <通过|拒绝> [组织]`
- ESI：`/eve ESI功能`、`/eve ESI开关 <key> <on|off>`（需 eveMan `super_admin`）、`ESI邮件`、`ESI窗口`、`ESI路径`、`ESI联系人`、`ESI舰队`

向导：`/eve 向导 舰队`、`/eve 向导 SRP`，逐步填写后同样进入确认流程。

**权限规则**：`admin_senders` 中的发送者始终允许；配置了 `write_groups` 时只允许这些群；否则默认允许私聊（`allow_private_write`）和 AstrBot 管理员。写操作还有 `write_cooldown` 秒冷却。

### 自然语言
在 AstrBot 当前人格中启用函数工具后，可直接提问，例如“帮我看下 A 角色的技能队列”“今天 ESI 状态怎么样”。工具包括 `eveman_overview`、`eveman_skills`、`eveman_assets`、`eveman_killboard`、`eveman_taxes`、`eveman_market`、`eveman_alerts`、`eveman_report`，均为只读。

## 安全说明

- 插件只通过 eveMan HTTP API 访问数据，不直连数据库。
- Token 明文保存在 AstrBot 数据目录，请限制该文件权限；不要在群聊发送 `/eve 绑定`。
- ESI 写功能默认由 eveMan 后台关闭，必须先由 `super_admin` 在「ESI 写功能」中开启，并为角色授予对应 scope。
- 所有写操作都需要二次确认；建议服务账号使用最小权限，并把写操作限制在管理员私聊。

## 目录

```
astrbot_plugin_eveman/
├── main.py              # 指令、写操作、向导、LLM 工具
├── api.py               # HTTP/JWT 客户端
├── store.py             # JSON 持久化
├── scheduler.py         # 定时推送
├── reports.py           # KB/KM/燃料/受伤/钱包/工业/市场/舰队/军税报告
├── render.py            # 消息格式化
├── metadata.yaml
├── _conf_schema.json    # WebUI 配置表单
└── requirements.txt
```
