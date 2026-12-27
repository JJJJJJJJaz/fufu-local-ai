# 芙芙（Fufu）· 项目总档

> 本文档用于长期保存项目的产品定位、关键决策、技术架构、许可边界与开发状态。安装与使用步骤见 [README.md](README.md)。

## 1. 项目身份

| 项目 | 内容 |
|---|---|
| 产品名称 | **芙芙**（Fufu） |
| 桌面入口 / 安装包名称 | **芙芙启动器** |
| 版本 | `v0.11.0` 全新实例首次创建管理员（桌面/网关/前端 0.10.0；Android壳仍0.3.4/versionCode8；Android 壳 0.2.0/versionCode 3；Windows 未做 Authenticode，APK 用项目自有密钥签名） |
| 作者 / 版权人 | GitHub 账号 **JJJJJJJJaz** |
| 官方仓库 | https://github.com/JJJJJJJJaz/fufu-local-ai |
| 许可 | GNU AGPL-3.0-or-later + 商业双许可；见 [LICENSE](LICENSE)、[COMMERCIAL-LICENSE.md](COMMERCIAL-LICENSE.md)、[CLA.md](CLA.md) 与 [CONTRIBUTING.md](CONTRIBUTING.md)。v0.1.2 及更早版本保留其原许可 |
| 技术栈 | Node.js ≥22.5、内置 `node:sqlite`、原生 ESM、原生前端、Windows DPAPI、可选 Tailscale Funnel；桌面版 Electron 34.5.8 托盘壳 + 随包 Node.js 26.13.0 + .NET Framework WinForms 安装/卸载器；本地模型自动启动监督器（`src/model-launcher.mjs`，HTTP 健康判定/子进程树管理）；Android 原生 Java WebView + aapt2/javac/d8/apksigner |
| 内部兼容标识 | `jinshan` / `JINSHAN_*` / `jinshan.db` 等前缀仅作历史数据与配置兼容，不代表对外品牌 |

## 2. 定位与原则

**芙芙是一套自托管的本地 AI 网页聊天网关：电脑端负责模型、账户、密钥与完整记录；手机端用浏览器登录即可聊天，不强制安装 App。**

- **本地优先**：模型调用、账户、对话原文、日志留在用户自己的电脑。
- **账户私有**：用户名 + 密码登录；新账户必须本机邀请码；设备归属账户。
- **记忆可续**：较早对话压缩成结构化摘要，最近原文保留；原始消息永不因此删除。
- **明示许可（v0.2.0）**：GNU AGPL-3.0-or-later + 商业双许可。允许遵守 AGPL 的使用、修改、分发与商业用途；无法履行 AGPL 的闭源/专有用途需商业授权。首次声明简洁列明版权、官方仓库、网络源代码义务、商业许可和无担保。
- **可自托管**：不绑定特定模型供应商、个人域名、云数据库或第三方业务网关。
- **水元素视觉主题（芙宁娜风格配色）**：手机网页明暗双主题、电脑控制台与 Android 原生壳统一采用珍珠白、湖水青、皇家蓝、深海军蓝；香槟金与玫瑰红仅作少量语义点缀。网页、PWA、Windows、安装器与 Android 的图标统一来自项目版权人提供的插画母图 `public/branding/fufu-mascot.jpg`，由 `scripts/make_icons.py` 生成；不声明任何第三方官方授权或合作，对外分发前应确认插画/角色素材权利。

## 3. 当前版本功能

### 手机端（浏览器网页，PWA 可选）

- 首次打开先显示版权/AGPL/商业双许可声明：GNU AGPL v3.0+、对应源代码与网络第13条义务、版权与唯一官方仓库、不提供担保；不再包含退款/侵权追责长段。点击确认后本浏览器按 `fufu.firstRunNotice.v2` 记住新版声明。
- 未登录只显示登录/注册页；旧扫码直绑已停用。
- 用户名 + 密码登录；注册需填写本机邀请码、确认密码、设备名。
- 登录即绑定当前设备到账户，并同步该账户全部历史对话与完整消息正文。
- 同账户多设备共享历史；退出只撤销当前设备会话。
- 管理员账户（通用默认 `admin` / `admin123456`，首次初始化前可由环境变量覆盖）可在手机抽屉生成/复制/撤销本机邀请码，并打开「账户管理」。
- 手机端账户管理：管理员只能删除**普通账户**（连续点击两次“删除 / 再点一次永久删除”）；管理员账户（含当前自己）只显示“仅电脑端可删”，没有任何删除按钮或 API 权限，管理员不能互删。普通账户看不到账户管理入口且接口返回 403。
- 设置：账户/设备信息、修改登录密码、清空本地缓存、退出、主题。
- SSE 流式回答、停止并保存部分回答、重新生成、思考折叠、安全 Markdown、代码块复制、模型切换。
- 用量面板：上下文占比、累计与单轮 tokens、缓存命中率、首字延迟、速度、压缩摘要与整理消耗。
- PWA 可选：Service Worker 缓存界面外壳，离线显示“电脑还在休息”；首次在线仍需访问电脑。

### 电脑端控制台

- 本机 Host 限制 + 独立管理密钥（DPAPI 密文落盘，启动器自动解锁）。
- 总览：账户数、在线设备数、对话/消息、用量、模型状态、动态。
- 账户与设备：本机绑定邀请码生成/复制/撤销；账户列表与角色、在线设备数、对话数、tokens；编辑账户可改用户名、重置密码（撤销该账户全部手机旧会话）、设为/取消管理员，至少保留一名管理员；**电脑端可永久删除普通账户或管理员账户**，删除前弹出红色危险确认框，列出设备/对话/消息/tokens 影响并要求完整输入目标用户名；最后一名可用管理员删除按钮禁用且 API 返回 `last_admin`。设备按账户展示，可撤销或删除。**删除设备只移除登录记录，不删除账户历史。**
- 模型：添加/编辑/删除/启停/测试；地址、模型 ID、上下文、最大输出、采样、自动压缩；密钥不回显。
- 对话记录：按账户、设备、标题、正文搜索；查看消息、思考、错误/中止、用量、压缩归档摘要。
- 数据管理：清理单条/全部对话、删除单条/清空日志、导出 JSON。
- 导出包含账户归属、对话、消息、摘要/压缩用量、设备与日志；不包含密码哈希、模型密钥、登录令牌/哈希、邀请码；文件名 `fufu-export-<时间戳>.json`。
- 设置：主机名、手机地址、Tailscale 检测、一键开启/关闭 Funnel、手动命令、数据路径、DPAPI 信息。
- 关于页与首次使用声明弹窗。

## 4. 账户、邀请码与权限

```text
accounts 1 ─── N devices（登录会话 / 设备绑定）
accounts 1 ─── N conversations ─── N messages
accounts（管理员）1 ─── N invitations（used_by_account_id）
desktop 管理员（独立管理密钥）可管理所有账户、设备、对话、日志
```

- `accounts.role`：`admin` 或 `user`。
- 注册 `POST /api/auth/register`：用户名 + 密码（≥8 位）+ 邀请码 + 设备名；成功即签发会话并绑定设备。
- 登录 `POST /api/auth/login`：每次登录新建设备会话并归属该账户。
- 会话令牌：随机 256-bit Bearer；`devices.token_hash` 只存 SHA-256。
- 密码：Node scrypt（N=16384,r=8,p=1，16-byte 随机盐，64-byte hash），只存哈希。
- 数据隔离：对话、消息、压缩记忆通过 `conversations.account_id` 归属账户；手机接口按 `account_id` 校验所有权。
- 邀请码：12 位随机码（去除易混淆字符）显示 `XXXX-XXXX-XXXX`；默认 24 小时有效（API 5–43200 分钟，环境变量可改默认）；一次性使用、管理员可撤销；`machine_id` 由 MachineGuid 派生并严格匹配当前电脑，跨电脑实例不可用；仅电脑端与 `role=admin` 手机账户可生成/撤销/列出。
- 电脑端 `PUT /api/admin/accounts/:id`：改用户名、角色、可选重置密码；重置密码同事务撤销该账户全部活跃设备；不能降级最后一名管理员。
- 删除策略：`DELETE /api/admin/accounts/:id`（仅电脑管理密钥）可删除普通或管理员账户，但最后一名可用管理员返回 400 `last_admin`。手机 `GET /api/account/accounts` 需 `role=admin`，`DELETE /api/account/accounts/:id` 仅允许删除 `role=user`；目标是管理员（包括自己/其他管理员）一律 403 `admin_delete_desktop_only`，不暴露任何手机删除管理员的旁路。未知或已删账户 404 `account_not_found`。
- 永久删除事务（`Store.deleteAccount`）：先统计并清理目标私有数据，再在同一 SQLite 事务内删除账户。实际删除：所有设备会话及令牌、该账户全部对话、级联删除所有消息（思考/部分回答/摘要/标题/用量）、由该账户设备/对话/`accountId` 关联的私有事件日志、该账户创建的未使用邀请码、与目标设备相关的旧 pair codes。邀请归属处理：已使用且由目标创建的邀请保留历史并将创建者显示为“已删除账户”；由目标使用过的历史邀请保留但 `used_by_account_id=NULL`。拒绝越权/最后管理员发生在事务前，失败不改变数据。删除后调用方写入一条不含目标账户 ID 的脱敏审计事件（仅操作者类型、目标角色、删除数量与提示词中的目标用户名）。其他账户及其设备/对话/模型不受影响。
- 旧库迁移：历史设备/对话归属默认管理员；旧设备端令牌没有 `account_id` 不能通过账户认证；旧 `/api/pair` 返回 404。

## 5. SQLite 数据表（`data/jinshan.db`）

- `accounts(id, username, username_norm UNIQUE, password_hash, role, created_at, updated_at, last_login_at, password_changed_at, disabled_at)`
- `invitations(code PK, created_at, expires_at, created_by_type, created_by_account_id, created_by_name, machine_id, used_at, used_by_account_id, revoked_at)`
- `devices(id PK, name, token_hash UNIQUE, created_at, last_seen_at, revoked_at, account_id REFERENCES accounts)`
- `conversations(id PK, account_id NOT NULL REFERENCES accounts ON DELETE CASCADE, device_id NULL REFERENCES devices ON DELETE SET NULL, title, model_id, created_at, updated_at, summary, summary_until_id, summary_updated_at, summary_tokens, compressed_count, compression_calls, compression_prompt_tokens, compression_completion_tokens, compression_total_tokens, compression_cached_tokens)`
- `messages(id AUTOINCREMENT, conversation_id REFERENCES conversations ON DELETE CASCADE, role, content, reasoning, model_id, created_at, elapsed_ms, ttft_ms, finish_reason, aborted, error_code, error_message, prompt_tokens, completion_tokens, total_tokens, cached_tokens, reasoning_tokens, usage_json)`
- `events(id AUTOINCREMENT, ts, device_id, conversation_id, type, level, message, data_json)`
- 迁移：`PRAGMA table_info` 检查补列；旧 `conversations` 缺 `account_id` 时临时关闭外键，新建含账户列与可空设备列的表，复制全部数据归属默认管理员，替换旧表后恢复外键，不丢消息。

## 6. 自动上下文压缩

- 配置：`autoCompress`（true）、`compressThreshold`（0.65）、`compressRecentTokens`（12288）、`summaryMaxTokens`（2048）。
- 触发：发送新请求前取「历史估算占用」与「最近真实 usage + 新提问估算」较大值；达到 `contextWindow × min(threshold, 1 - maxTokens/contextWindow - 0.03)` 且存在可归档前缀时触发。
- 切分：从尾部保留至少 4 条且约 `recentTokens` 原文，并向左扩展到完整用户轮次起点；前缀归档。
- 摘要：同模型较低温度；system 要求保留身份/偏好/事实/决定/待办/命名等且不编造；输入旧摘要 + 新归档消息，支持滚动合并；忽略 reasoning，只取正文。
- 成功：更新 `summary`、边界、估算 tokens、归档消息数、整理 usage 累计；主请求发送 `system 摘要 + 边界后原文 + 当前提问`。
- 失败回退：超时/错误/空摘要不阻断主回答；本次只发最近原文，不改摘要/边界、不删除原始记录。
- 动态输出：`max_tokens=min(配置上限, cw - prompt估算 - reserve)`；reserve=窗口 4% 限 64–8192。
- 超时：摘要默认 360000ms，主模型默认 300000ms。
- 原始消息永远保留；手机与电脑端展示摘要与压缩消耗。

## 7. 密钥、安全与网络

- Windows DPAPI CurrentUser：模型 API Key 存 `config.json` 的 `apiKeyEnc`；管理密钥存 `data/admin-token.txt` 的 `dpapi:v1:` 密文；旧明文首次加载自动迁移。明文仅经 PowerShell stdin，不放命令行参数。
- 仅同电脑同 Windows 用户可解密密文；复制数据到其他机器/账户后需重新填写模型 Key与管理密钥。启动器解密管理密钥并用 URL fragment 自动解锁控制台，随后清理 fragment。
- 手机不接收模型 Key；密码不回显；邀请码不入导出；日志不记明文密码或密钥。
- 已知边界：SQLite 原文/日志、浏览器缓存为明文；环境变量 Key 不加密；未做 SQLCipher；Windows-only DPAPI。
- 网关仅监听 `127.0.0.1:8787`（可改 `APP_PORT`），不暴露模型端口。
- 手机公网通过 Tailscale Funnel（第三方独立服务），手机无需装 Tailscale/VPN，但必须账户登录。
- 控制台一键开启/关闭：`tailscale funnel --bg http://127.0.0.1:<port>` / `tailscale funnel reset`，随后失效缓存并重新探测；首次未开通则返回授权提示 URL。

## 8. 主要接口

手机/公开：`GET /api/ping`；`POST /api/auth/register`、`/api/auth/login`、`/api/auth/logout`；`GET /api/me`；`POST /api/account/password`；`GET|POST /api/account/invitations`、`DELETE /api/account/invitations/:code`（admin）；`GET /api/account/accounts`（admin，账户摘要/计数）、`DELETE /api/account/accounts/:id`（admin，且只能删普通账户）；`GET|POST /api/conversations`；`GET|PATCH|DELETE /api/conversations/:id`；`POST /api/chat`（SSE：`meta/compression/reasoning/content/usage/done|error`）。

电脑控制台（仅本机 Host + `X-Admin-Token`）：

- `GET /api/admin/overview`、`GET /api/admin/models`、`POST|PUT|DELETE` 模型、`POST /api/admin/models/:id/test`。
- `POST /api/admin/settings`、`POST /api/admin/funnel`。
- `GET|POST /api/admin/invitations`、`DELETE /api/admin/invitations/:code`。
- `GET /api/admin/accounts`、`PUT /api/admin/accounts/:id`、`DELETE /api/admin/accounts/:id`（永久删除；最后管理员禁止）。
- `GET /api/admin/devices`、`DELETE /api/admin/devices/:id`（撤销）、`DELETE /api/admin/devices/:id/permanent`（删除设备，保留账户历史）。
- `GET|DELETE /api/admin/conversations`、`GET|DELETE /api/admin/conversations/:id`。
- `GET|DELETE /api/admin/events`、`DELETE /api/admin/events/:id`。
- `GET /api/admin/export`。

## 9. 项目结构与首次声明

- `server.mjs`：HTTP/SSE、账户/管理 API、Funnel。
- `start.ps1`（UTF-8 BOM）：DPAPI 解密管理密钥、启动网关、打开控制台、SmokeTest。`启动芙芙.cmd` 是双击入口。
- `src/`：`account.mjs`（scrypt/用户名/邀请码）、`config.mjs`、`dpapi.mjs`、`memory.mjs`、`store.mjs`、`upstream.mjs`。
- `public/`：手机网页、`admin/` 控制台、`notice.js`、Service Worker/图标、vendor（qrcode-generator 历史随附 MIT）。
- `tests/`：mock 上游、账户/核心/压缩/DPAPI 测试、Chrome CDP E2E。
- `desktop/`：`main.cjs`（Electron 主进程：托盘、独立控制台窗口、网关子进程管理、自动启动本地模型与启动进度窗、自启/睡眠、可选便携数据检测）、`splash.html`（唤醒本地模型时的水蓝进度窗）、`model-services.example.json`（本地模型自动启动配置样例）、`installer/FufuSetup.cs`（WinForms 安装向导 + 单文件内嵌压缩负载）、`installer/FufuUninstall.cs`、`scripts/build-windows.mjs`、`assets/fufu.ico`、`package.json`。
- `src/model-launcher.mjs` + `scripts/model-launch-cli.mjs`：仅本机使用的模型监督器/CLI。读取 `<dataDir>/model-services.json`，先 GET `healthUrl` 并按可选 `healthJson`/`healthContains` 判断目标模型确实已加载；未运行则直接 `spawn(command,args)`（`shell:false`），追加日志到 `data/logs/model-<id>.out.log`，轮询就绪；已运行的模型直接复用且不纳入自有进程；退出时只 `taskkill /T /F` 自己拉起且 `stopWithApp` 的进程树。`start.ps1` 在启动网关前调用 CLI（可通过 `FUFU_SKIP_MODEL_AUTOSTART=1` 跳过，`-SmokeTest` 默认跳过）。
- `android/`：`app/src/main/AndroidManifest.xml`、`MainActivity.java`（原生设置/工具栏/WebView/错误重试/返回键/自动更新检查、下载、SHA-256 校验、安装授权与系统安装器）、`UpdateFileProvider.java`（不依赖 AndroidX 的私有只读 APK content provider，限制 cache/updates 并拒绝穿越）、`res/values|drawable|mipmap-*`（水蓝原生 UI 与自母图生成的启动图标/标识）、`scripts/build-android.mjs`（无 Gradle 构建、默认地址仅注入临时构建目录、签名与校验）。签名私钥与口令存于项目外本地私有目录，不进入仓库。
- `src/mobile-update.mjs` + `scripts/publish-mobile-update.mjs`：电脑端 OTA 发布仓库。固定文件 `<dataDir>/mobile-updates/fufu-mobile.apk + latest.json`；校验 APK 真实字节数/SHA-256、禁止未签名/降级/同 versionCode 不同包、幂等原子替换。`syncBundledMobileUpdate` 在网关创建时检查桌面安装包 `resources/app/mobile/release.json`，随包版本更高则自动发布；桌面构建 `--mobile-apk/--mobile-info` 可内置配套 APK。
- `public/admin/onboarding.js` + `admin.css` + `admin.js`：v0.1.1 控制台五步图形化首次配置向导（欢迎与隐私边界 → 管理员安全 → 模型 → 手机访问 → 清单）。只在版权首次声明确认且用本机管理密钥解锁后自动弹出；支持稍后配置与总览重新打开。改密调用已有本机账户 API 并即时撤销旧会话；模型步骤可替换全新实例占位模型或保留已配置实例，不清除未改动的密钥，保存后清除向导内密钥并自动测试；手机步骤只在 Funnel 已开启或已有固定公网地址时生成 HTTPS 二维码，不宣称仅监听回环的网关可直接通过局域网 IP 访问。
- `src/config.mjs` `onboarding` 状态 + `server.mjs` `/api/admin/overview`、`POST /api/admin/onboarding/complete`、`GET /api/admin/onboarding/discover-local-models`：首次状态持久化并幂等；缺少该字段的旧 config 升级时自动视为已完成，避免打扰已有安装；`defaultAdminPending` 只在默认管理员仍能通过公开初始密码校验时为真。探测只请求固定回环地址 Ollama 11434、LM Studio 1234、llama.cpp 8080、PolyStrata/其他本地 OpenAI 兼容服务 18451 的 `/models`，不接受任意 URL、不产生模型 tokens，0.9 秒超时并隐藏内部错误。此能力是 v0.1.1 新增的辅助发现，仍不等于自动启动任意本地模型或图形化 `model-services.json` 编辑器。

首次使用声明由 `public/notice.js` 固定：

- 作者/版权人 GitHub `JJJJJJJJaz`；唯一官方仓库 `https://github.com/JJJJJJJJaz/fufu-local-ai`。
- 芙芙按 GNU AGPL-3.0-or-later 开源并提供商业双许可；个人使用免费，符合 AGPL 的商业使用也允许。
- 无法履行 AGPL 的闭源集成/专有商业发行须事先取得书面商业许可；第三方收费安装/托管不代表作者官方授权。
- 分发修改版须保留声明并提供对应源代码；网络交互服务按 AGPL 第13条提供源代码获取方式；不得冒充官方或删除声明。
- 手机网页和电脑控制台首次加载都显示；`localStorage['fufu.firstRunNotice.v1']='1'` 记住已读；换浏览器/清站点数据再次显示。

## 10. 配置与环境变量

| 变量 | 默认 | 说明 |
|---|---|---|
| `APP_HOST` | `127.0.0.1` | 监听地址 |
| `APP_PORT` | `8787` | 端口 |
| `JINSHAN_DEFAULT_ADMIN_USERNAME` | `admin` | 仅首次初始化前生效 |
| `JINSHAN_DEFAULT_ADMIN_PASSWORD` | `admin123456` | 仅首次初始化前生效；尽快改密 |
| `INVITE_TTL_MINUTES` | `1440` | 邀请码默认有效期 |
| `QWEN_API_KEY` | 空 | 默认模型环境变量 Key（兼容名） |
| `ADMIN_TOKEN` | 空 | 指定管理密钥；否则随机并 DPAPI 写 `data/admin-token.txt` |
| `QWEN_TIMEOUT_MS` | `300000` | 主模型超时 |
| `JINSHAN_COMPRESS_TIMEOUT_MS` | `360000` | 摘要调用超时 |
| `PUBLIC_URL` | 空 | 对外访问地址覆盖 |
| `JINSHAN_DATA_DIR` | `版本目录/data` | 数据目录 |
| `JINSHAN_MACHINE_ID` | MachineGuid | 邀请码实例绑定种子（测试覆盖） |
| `JINSHAN_DISABLE_TAILSCALE` | 未设置 | `1` 关闭 Tailscale 集成（测试用） |

## 11. 验证状态（通用开源版）

- 后端、启动监督、OTA 与首次向导 41 项全通过：账户/邀请码/跨设备同步/导出/账户删除权限与级联清理 12 + 流式/错误/中止/模型/删除/导出基础 12 + 自动压缩 7 + DPAPI 3 + 模型自动启动监督 3 + 手机更新发布/下载接口 2 + 首次向导状态/API 2。
- v0.1.2 `main` 加固（已进入公开发行）：新增 `src/backup.mjs`、`scripts/fufu-backup.mjs`、`scripts/fufu-restore.mjs`、控制台备份面板：SQLite `VACUUM INTO` 一致性快照、config/model-services 归档、逐文件 SHA-256、下载；离线恢复运行中/未确认/坏归档拒绝，pre-restore 自动快照与 Windows 替换回滚；`.fufu-version.json` 驱动 pre-migration 快照，失败阻止加载；自动快照默认保留最近 10 份（`FUFU_AUTO_BACKUP_KEEP` 可调），手动永不自动删除。备份仍不加密/不防有写权限攻击者篡改，HMAC/加密与 GUI 恢复尚未实现。新增显式 opt-in LAN：桌面 `FUFU_LAN_ADDRESS=<选定私有IPv4>` 或 `start.ps1 -LanAddress <地址>` 仅绑定该单个私网地址；拒绝 `0.0.0.0`、公网地址与默认管理员密码；管理 API 同时校验真实 peer 与 Host。后端合计 **46 项通过**；主浏览器 E2E 仍 **41 项通过**。`.github/workflows/ci.yml` 三组 Windows 无密钥 job 已在托管 runner 全部通过，`CONTRIBUTING.md` 明确 DCO/贡献授权；许可证未单方面更改，推荐版权人评估 AGPL-3.0-or-later + 商业双许可。README 新增模拟测试截图 `docs/screenshots/`。Node 三版本矩阵、Ubuntu 后端、动作 SHA 钉住与 tag 自动出包 job 尚未实现。
- 真实无头 Chrome 主流程 41 项全通过：手机和电脑首用声明、未登录门槛、新实例解锁后自动显示五步向导、弱默认密码警示与跳过保留、既有模型不被覆盖、手机回环边界/Tailscale 指引、清单收尾、管理员手机邀请码、邀请码注册、手机管理员删除普通账户与管理员的不可删锁、电脑端输入用户名确认后删除管理员与最后管理员锁定、流式/停止/刷新恢复、模型、账户编辑、删除设备/对话/日志、导出、压缩 UI、离线与无 JS/CSP 错误。
- 向导专项真实浏览器 4 项全通过（`tests/onboarding-browser.mjs`，全新临时实例 + 模拟兼容上游）：自动弹出与版权声明先后顺序；密码确认不一致在客户端拦截且已输入内容保留；真实改密后公开初始密码失效、新密码可登录、旧会话撤销；占位模型被更新为真实第三方配置并自动测试 `/models` 成功、模型密钥不以明文进入磁盘 config（DPAPI 密文保存）、新管理员密码仅由账户 scrypt 哈希保存、向导不残留 API Key；总结安全与模型通过、手机可选、完成状态持久化、弱密码警告消失并可重新打开向导。
- 全部使用临时目录与 mock 上游，不读取真实 data。
- 桌面版 v0.1.0 历史验证：Electron 桌面壳和 C# 安装器已编译；确认构建、静默安装、卸载、已安装程序启动、真实 DPAPI 个人数据加载、自带 Node 运行时启动本地网关以及退出后网关子进程清理。v0.1.1 保留上述架构并新增图形化首次向导；v0.1.1 通用包需重新构建与审计（记录见下方公开发行审计）。
- 模型自动启动监督器：`tests/model-launcher.test.mjs` 3 项通过，使用真实子进程与临时 HTTP 健康端点验证冷启动/复用/提前退出/超时清理；另在本机个人实例的私有数据目录配置真实 Qwen4 PolyStrata 服务（具体路径/启动参数不进入通用上游），实测已运行实例被识别复用、桌面冷启动自动拉起并等待健康、退出后模型进程树与端口完全回收。
- Android 版 v0.1.1：原生 Java WebView 壳用 JDK25 + Android SDK Build-Tools 36.0.0 / Platform 36 编译为 `ai.fufu.mobile` v0.1.1（versionCode 2，minSdk 26，targetSdk 34），`aapt2` 资源/manifest 检查与 `apksigner verify`（v2+v3，RSA-3072，证书主体 `CN=JJJJJJJJaz`）通过；确认 APK 含新插画启动图标/标识、`REQUEST_INSTALL_PACKAGES`、`UpdateFileProvider`、`api/mobile/update` 和更新下载校验代码。个人构建默认指向既有 HTTPS Funnel，通用源码默认留空。电脑端 OTA 仓库已发布该个人签名包并验证清单/大小/SHA/下载字节。另用同一正式发布证书构建了**通用公开发行 APK**：`android-build-info.json` 明确 `defaultServerConfigured=false`，`aapt2 dump resources` 的 `default_server_url` 为 `""`，解压扫描所有条目无个人域名、模型目录、用户名或密钥路径；通用 APK SHA-256 为 `13ee3c1f72fbbee55d7ca10764a74e30277d2368cb5d2f828c697e33f82f3869`。**未在安卓真机或模拟器上安装运行**：本机无连接设备且虚拟化未启用，自动更新从提示到系统安装器确认再到登录态保留的完整流程、触控/WebView/厂商 ROM/蜂窝网络实测仍缺。
- 自动更新边界：Android 不允许普通应用静默覆盖安装。App 每次启动/恢复使用（连接服务器后）以 30 秒节流检查电脑端 `/api/mobile/update`；仅当 `versionCode` 更大、包名一致且大小/SHA 格式正确才提示“立即更新/稍后/忽略此版本”。下载限制 100MB，严格校对长度与 SHA-256，通过只读私有 FileProvider 交给系统安装器；需用户在 Android 设置中允许安装未知应用并再次在系统界面确认。网络失败/校验失败/取消安装不影响旧版本。v0.1.0 壳不含更新器，需最后手动安装一次 v0.1.1；之后配套版本可通过此机制升级。必须保留同一签名密钥，否则 Android 拒绝升级。
- 浏览器主流程 E2E 已由 v0.1.0 的 36 项扩展为 v0.1.1 的 41 项，另有向导专项 4 项；验证手机浅/深色、电脑控制台水蓝配色、品牌头像、向导响应式布局与无 CSP/脚本错误。
- 通用公开发行包审计：Windows 安装包在当前通用源码上重建，并内置上述**去个人化通用 APK**（不是维护者个人 APK）；扫描暂存应用全部文本文件无个人 Funnel、模型路径、QQ 邮箱或本机数据目录残留，应用资源中不存在真实数据库、密钥、管理员令牌或 `model-services.json`；内置 APK 与通用构建信息 SHA-256 一致，`mobile/release.json` 标明 `desktopVersion=0.1.0`、`versionName=0.1.1`、`versionCode=2`，可供其他自托管电脑自动发布给其配套通用手机端。Windows 安装包未做 Authenticode 代码签名。
- v0.1.1 通用公开发行审计：Windows 安装包 `Fufu-Setup-0.1.1.exe` 为 **157,571,796 字节**，SHA-256 `84ef06cf4e02fc6372c8986e877484c20c93d08f609840a9e06488e0b007860d`，安装器文件/产品版本 `0.1.1.0`；暂存桌面 package、网关门禁版本、手机/电脑前端版本均为 `0.1.1`。再次全量重建并扫描暂存文本 37 个文件，无个人域名、路径、QQ 邮箱残留；无真实数据库、密钥、管理令牌或模型服务配置。内置通用 APK 仍为同一签名通用包（628,256 字节，SHA-256 `13ee3c1f72fbbee55d7ca10764a74e30277d2368cb5d2f828c697e33f82f3869`），`mobile/release.json` 的 `desktopVersion=0.1.1`；打包的 server/config/onboarding/admin/app/sw 文件哈希与提交源逐一一致。Windows 安装包仍未做 Authenticode 签名。
- v0.1.2 通用公开发行审计：Windows 安装包 `Fufu-Setup-0.1.2.exe` 为 **157,585,555 字节**，SHA-256 `e8f857575dabb01be30118545c40b551c35742a92e78c0d91f74033fbf2d4369`，安装器版本0.1.2.0；暂存 package/gateway/Electron main与桌面/手机前端均0.1.2（Android 原生壳独立保持0.1.1/versionCode2）。扫描暂存文本38文件私有标记0命中，打包代码哈希与源一致；内置 APK SHA仍 `13ee3c…f3869`，mobile release `desktopVersion=0.1.2`。本地后端46项通过、主浏览器41项通过；远端托管CI三job绿色记录见 `actions/runs/51949681988`，后续提交由CI重新验证。Windows安装包未做Authenticode签名。
- v0.2.0 开源双许可改版：`LICENSE` 为 GNU AGPL v3.0 官方全文（SPDX `AGPL-3.0-or-later` 文本）加版权/商业双许可头；新增 `COMMERCIAL-LICENSE.md`、`CLA.md`，更新 `CONTRIBUTING.md`。桌面/网关/前端/安装器与 Android 原生壳统一 `0.2.0`，Android versionCode 3；通用 APK 使用正式签名 v2+v3，`default_server_url=""`，内嵌资源含 AGPL/商业双许可文案且无退款旧段；Windows 安装器随包附带 LICENSE/商业许可/CLA/贡献规则，隐私扫描仅文档中“已移除退款段”的历史说明命中，不含真实私钥、数据或域名。最终资产哈希与CI状态以 GitHub Release `v0.2.0`、SHA256SUMS.txt 与 Actions 记录为准。v0.1.2 及更早发行继续按其原许可保留，新贡献流程为 DCO + CLA。
- v0.3.0 前端体验更新（本地优先轻量原生 ESM，无新框架）：新增 `src/assistants.mjs` 六个内置助手（仅服务端内置提示词、客户端任意 `systemPrompt` 不采信、普通聊天不注入）；`GET /api/assistants` 不下发内部 prompt；会话表无损迁移 `pinned_at/archived_at/assistant_id`，PATCH 支持 rename/pin/archive，聊天创建绑定 assistantId 并跨设备同步。手机欢迎页助手卡片+动态开场/建议、历史抽屉标题搜索/置顶/重命名/归档恢复、当前助手 chip、第三方模型金色隐私提示、回到底部按钮。新增后端测试1项与移动端 Chrome 专项5项；后端合计47、浏览器共50项（41主流程+4向导+5前端升级）。仍待后续：自定义助手编辑器、多候选分支、附件/RAG、语音、Artifacts。Windows安装包0.3.0内置Android仍0.2.0/versionCode3；未新构建个人APK，发布资产与CI结果见GitHub Release v0.3.0。
- v0.3.1 手机回复排版修复：根因是 v0.3.0 欢迎预设卡片复用了聊天 `.assistant-card` 类，导致回复被 `display:flex;max-width:190px` 压窄；已将欢迎卡片改为独立 `.preset-card`，聊天气泡保持 `.assistant-card`，并追加 `.msg.assistant .assistant-card` 全宽块级规则；正文独占整行，token/耗时/复制/重试放入底部有分隔线的 `.msg-meta`。真实移动端 Chrome 专项增加几何断言并保留5项并增强第2项几何断言；后端47、浏览器共50（41+4+5）。截图与发布资产更新到0.3.1，Android壳仍0.2.0/3。
- 未验证/未包含：Android 真机运行与兼容性、真实手机蜂窝网络实际体验、真实模型特定表现、iOS IPA、离线端侧推理、备份恢复导入、数据库整体加密、账户停用/恢复 UI（已实现的是永久删除）、并发配额。

## 12. 路线图与部署边界

1. **GitHub 发布（已完成并持续更新）**：公开仓库 `JJJJJJJJaz/fufu-local-ai` 已创建并推送；v0.1.0 通用 Windows/Android 安装包作为首个公开发行发布于 GitHub Releases `v0.1.0`，含 `SHA256SUMS.txt`。v0.1.1 在同一仓库发布桌面/网关/前端新版本及通用配套 APK，旧 v0.1.0 保留。个人化安装包、签名私钥与真实数据不放进公共仓库或 Releases。
2. **Windows 桌面软件与控制台（v0.1.1 已实现图形化首次配置）**：Electron 34.5.8 托盘壳 + 随包 Node.js 26.13.0 网关 + C# WinForms 单文件安装器/卸载器 + 本地模型自动启动监督器。已含托盘打开控制台、外部/自启网关识别、启动时自动检查/拉起配置的本地模型并等待健康、模型已运行复用、失败提示与托盘重试、退出仅回收自己拉起的模型、可选开机自启与阻止睡眠、重启由壳管理的网关、数据目录选择（环境变量/launcher.json/便携同级 data/默认用户数据目录）。v0.1.1 新增控制台向导：强改默认管理员密码、固定端口发现本机常见模型服务（Ollama/LM Studio/llama.cpp/PolyStrata）与真实模型 ID、替换占位模型并测试连接/DPAPI 保存密钥、Tailscale 缺失/离线/可从已有能力一键开启的状态引导、已开启时的 HTTPS 地址+二维码与清单复查。**仍未实现**：图形化编辑 `model-services.json` 的自动启动托管命令、内置模型/权重下载安装、局域网直连模式、桌面静默自动更新、备份恢复向导、商业代码签名和多语言安装界面。后续：这些增强、可访问性细化与持续安全审计。桌面壳不得绕过账户、许可、首用声明与非商业限制。
3. **Android APK（v0.1.1 已构建签名并内置应用更新，待真机验证）**：原生 Java WebView，首次配置服务器地址并持久化；支持预置默认地址的定制构建、同一主机导航、外部链接交系统、连接/TLS错误原生重试、后台保留登录态。电脑端可由发布脚本或随桌面安装包内置 APK 自动发布配套版本，App 启动/恢复时检查、下载校验并经系统安装器用户确认升级。后续：真机端到端验证更新与各 ROM 授权差异、必要时原生文件选择/通知、签名密钥长期备份、商店上架前政策与素材授权评估。
4. 后续安全路线：Windows 代码签名与可信自动更新、TOTP 两步验证、SQLite 字段级加密、GUI 图形化恢复、模块拆分/迁移表/增量同步、覆盖率与多平台 CI；本地备份/离线恢复自 v0.1.2 已交付，v0.4.0 起默认 AES-256-GCM 加密认证。完整模型下载器/自动安装任意本地引擎不在本版。

公开上游只包含通用源代码、占位默认值与测试数据；真实密钥、个人数据、真实配置和私有部署文件独立保存在使用者本地，不进入上游。使用与分发依 [LICENSE](LICENSE) 的 AGPL-3.0-or-later 或另行商业许可；贡献流程见 CONTRIBUTING/CLA。

---

最后更新：2026-12-26 · 芙芙 `v0.7.1`（撤回强制 TOTP、恢复便捷 Funnel 登录；保留 SQLite 持久化失败限速、SQLite持久化失败限速/可信回环反代XFF、恢复码v2 HMAC pepper、跨机DPAPI兼容报告、审阅指南/更新威胁模型；前序 0.6.0 桌面托管图形化安全恢复；v0.5.0 TOTP、v0.4.0 公网门槛/限速/加密认证备份） · Copyright © 2026 JJJJJJJJaz.

- v0.4.0 安全可信补丁（普通功能冻结）：Funnel enable 服务端增加默认管理员公开初始密码硬门槛（403 default_admin_password_required）与显式高风险确认；控制台禁用/确认。登录限速拆为账号桶（规范化用户名）与真实 TCP 来源桶，不读取 XFF。新增 tests/security.test.mjs 4项（Markdown XSS/CSP与管理API鉴权/Funnel门槛/限速）；src/backup.mjs 升级 schema2，默认 AES-256-GCM 全归档加密认证，本机随机256位密钥 DPAPI CurrentUser 保护（data/backup-key.dpapi，不进归档），口令模式 scrypt(N=32768,r=8,p=1,SHA-256)+随机salt，跨机恢复；GCM 对头/模式AAD与密文/tag认证；控制台一次性口令输入不保存；新增 tests/backup-encryption.test.mjs 2项覆盖篡改、截断、错口令、跨目录、pre-restore与失败不改目标数据。旧明文v1读取兼容，新备份绝不回退明文。后端合计53项、三套真实浏览器共50项。新增 SECURITY.md、docs/THREAT_MODEL.md、docs/SUPPORT_MATRIX.md，清理 README/PROJECT 过时版本与“不包含备份”旧说法。仍未在本版：TOTP、SQLite 字段级加密、GUI 在线恢复（仍需退出后离线CLI）、Windows代码签名/可信自动更新；不宣称已有第三方审计或法律认证。
- v0.5.0 TOTP 两步验证（安全冻结继续）：新增 `src/totp.mjs`（RFC4226/6238 HMAC-SHA1 6位/30s，±1窗，counter防重放；随机160位密钥；10个12字符恢复码只存域分隔SHA-256）；账户表无损补 `totp_secret_enc/totp_recovery_json/totp_enabled_at/totp_last_counter`；密钥只存DPAPI(CurrentUser)密文。新增 `/api/account/totp` GET 与 `setup/enable/disable/recovery-codes` POST，全部要求当前有效登录会话；setup/enable/disable/rotate要求当前密码或已认证绑定码。登录在正确密码后检查TOTP，缺失返回401 totp_required（不签发令牌），错误/重放返回totp_invalid并继续消耗账号+真实来源限速桶。恢复码一次性消耗、不区分大小写/分隔；维护轮换后旧码全部失效。电脑端管理员重置密码撤销旧会话并清除TOTP作为恢复通道；原有手机/管理员测试兼容。前端 app.js 增加离线二维码（vendor qrcode-generator）、手动密钥复制、一次性恢复码只留内存、退出清空、登录两步挑战、启用/关闭/轮换UI；新增 `tests/totp.test.mjs` 2项、`tests/totp-browser.mjs` 4项并接入CI。后端合计55项、浏览器54项全通过；SECURITY/THREAT_MODEL/SUPPORT_MATRIX/README已同步为v0.5.0。重要剩余边界：旧版二进制降级不会执行TOTP验证，启用后请留v0.5.0或先在电脑控制台重置密码清除；Funnel不强制要求TOTP；尚无GUI在线恢复、SQLite字段加密、Windows签名/可信自动更新、第三方审计。
- v0.6.0 图形化安全恢复（安全冻结继续）：`server.mjs` 仅对 Electron 直接拉起且 `FUFU_MANAGED_RESTORE=1` 的网关注册 `onRestoreRequested`，新增 `POST /api/admin/backups/:name/restore`（已解锁管理密钥+本机边界+`confirm:true`）；先 `inspectBackup` GCM/口令验证，错口令/篡改/缺确认不关网关不改数据。`src/backup.mjs` 新增 `performManagedRestore`：正常 `gateway.close()` 释放HTTP/SQLite/lock，复用离线恢复的加密 pre-restore→原子替换/回滚，写脱敏 `restore-result.json`。CLI入口执行后 `process.exit(42)`；`desktop/main.cjs` 仅对启动器自有子进程退出码42延迟重新拉起网关并刷新控制台，普通退出不重启；模型进程不终止。备份列表新增 `encryptionMode`、`guiRestoreAvailable`、`lastRestore`；控制台备份面板增加模式标签、逐项“恢复”按钮（口令模式临时询问不保存）、恢复结果报告，修正创建/下载提示旧“未加密/本地备份”文案。新增 `tests/gui-restore.test.mjs` 2项（机器/口令、失败不改运行中状态、恢复后移除新增数据、加密pre-restore保留新增数据、报告、重启可读、非托管501）。后端合计57项；浏览器保持54项。真实打包 Electron 托管恢复已实测通过：临时数据/独立端口、个人实例已更新后临时停开；隔离实例 `guiRestoreAvailable=true`，恢复后网关子进程 PID 22716→33348、报告ok、邀请码数1→0、自动生成 pre-restore 加密快照，临时目录/实例已清理，个人实例已重新启动并确认数据与模型正常。仍待：SQLite字段加密、Windows代码签名与可信自动更新、浏览器上传归档与内容差分预览、第三方审计。旧明文自动快照仍保留，不自动删除。
- v0.6.1 手机启动性能（无新业务功能）：`public/sw.js` 缓存升级 `jinshan-shell-v0.6.1-r1`，预缓存加入 `/vendor/qrcode.mjs`；导航由网络优先改为已缓存 index 立即返回、后台 fetch 新版更新（首次/升级仍需联网一次），API 始终不缓存且仍须账号认证。`server.mjs` 新增 zlib gzip 压缩 HTML/JS/CSS/JSON/SVG 等文本（按路径+mtime+size 内存缓存，Vary、Content-Length、identity无编码，PNG不重复压缩）；`/api/me` 合并返回只含公开字段的 assistants（不下发内部prompt），启动 app.js 不再显式串行请求 `/api/assistants`。实测 `/app.js` 93,604→24,721 bytes（-73.6%），`/styles.css` 79,486→15,955 bytes（-79.9%）。新增 `tests/performance.test.mjs` 1项；`tests/performance-browser.mjs` 真实Chrome模拟6000ms延迟，缓存PWA外壳59ms内可交互（仅外壳显示，非完整API/真机/Funnel端到端保证，首次下载仍需网络）。后端合计58项、浏览器55项全通过；v0.6.0安全恢复功能保持。个人电脑与GitHub同步0.6.1；Android壳仍0.2.0/3无需重装，手机需在线刷新一次让新SW安装，之后重开受益。
- v0.7.0 安全边界加固（无普通功能新增）：`probeTailscale({fresh})` 1秒新鲜缓存；可注入 `tailscaleProbe` 仅测试。`publicFunnelActive` 在实际 Funnel 激活时强制所有管理员已启用 TOTP：`authSession` 与登录均403 `public_funnel_totp_required`（包括外部CLI激活与已有Bearer）；普通用户可选；本机管理API独立密钥仍可用。应用内 `funnel enable` 除默认密码/风险确认外要求 `adminsWithoutTotp===0`；控制台按钮/说明同步。限速从内存Map迁移到SQLite `rate_limits`，键为机器域哈希，登录仅失败计数（成功后清账号失败桶），账号12/来源60每5分钟；注册及TOTP敏感操作每次消耗。`rateSource` 仅回环可信本地反代解析XFF从右取真实客户端，其他忽略。恢复码v2：20字符约100位熵，仅存HMAC-SHA256+随机256位DPAPI pepper `data/recovery-pepper.dpapi`；旧12字符快速SHA-256哈希仅兼容消费。`inspectRestoredCompatibility` 只读报告跨机不可解TOTP账户，不清MFA，CLI/GUI报告提示管理员重置。新增 `tests/boundary-v07.test.mjs` 3项并更新totp/security测试；后端61项、浏览器/性能55项全通过。新增 `SECURITY_REVIEW_GUIDE.md`、`docs/AUTO_UPDATE_THREAT_MODEL.md`（仅设计未实现签名/自动更新），并随Windows包附带。未做真实第二电脑/第二Windows用户手工演练、Tailscale真实XFF抓包验证、外部审计、SQLCipher、refresh token迁移；不虚称已完成。
- v0.7.1 便捷模式修复（易用性优先，替代 v0.7.0 的强制 MFA 策略）：实际试用反馈个人/家庭单用户装验证器+扫码+保存恢复码门槛过重。移除 `authSession`/登录的 `public_funnel_totp_required` 拦截及 Funnel enable 的 adminsWithoutTotp===0 门槛；控制台 Funnel 提示回到便捷模式，不再因未绑定 TOTP 禁用。保留默认公开初始密码禁止开启、风险确认、邀请码、持久化失败限速（SQLite 跨重启、成功不耗额度、可信回环 XFF 右取真实来源）、可选 TOTP（主动启用后仍要求第二因素/恢复码v2/管理员重置恢复）、备份加密/图形化恢复/跨机兼容提示、审阅指南与更新威胁模型。风险显式：便捷模式公网登录页可见，强密码+邀请码+限速不能等同 MFA，密码泄露/钓鱼可能致管理员接管；偏好更强保护可关闭 Funnel 用可信私有网络或主动开启可选 TOTP。测试 `boundary-v07.test.mjs` 更新为验证 Funnel 实际激活时不强制 TOTP 且可选 TOTP 仍生效；其余安全/限速/恢复回归通过，后端61、浏览器/性能55。个人实例与GitHub同步0.7.1，Funnel重新启用；Android仍0.2.0无需重装。仍未完成：真实第二电脑/第二用户手工口令备份演练、真实Tailscale XFF抓包验证、外部审计、SQLite字段加密、Windows签名/可信自动更新实现、HttpOnly令牌迁移。
- v0.8.0 唯一管理员与管理员可信设备登录（安全预览，未做真机验收）：新增 `src/trusted-device.mjs` P-256 SPKI规范校验/域绑定挑战/SHA256withECDSA验证；Store新增 admin_trusted_credentials（只公钥元数据）、admin_device_challenges（一次性TTL）、admin_device_pairings（哈希码TTL）、settings；devices新增 admin_credential_id/expires_at。桌面本机管理API生成256位一次性配对码/查看撤销设备；公开pair/challenge/verify端点；设备登录签发30天管理员会话，撤销即时撤会话/拒绝挑战；普通用户不改。显式FUFU_ADMIN_TRUSTED_ONLY或首次成功配对自动持久化 settings.admin_trusted_only=1 并建唯一管理员角色索引；未配对升级保持兼容防锁死；多管理员旧库严格启动拒绝不静默降权；唯一管理员不可提升/降级/删除。电脑控制台新增可信设备卡片/二维码（fufu深链）/设备列表/撤销，CSP已修复。Android MainActivity新增AndroidKeyStore P-256（StrongBox优先回退）、SHA256withECDSA、FufuNative桥、原生绑定对话框/深链解析；App启动/失效使用本机凭证静默签名恢复，撤销后清令牌提示一次不循环。实际编译签名 `Fufu-Mobile-0.3.0.apk` code4 SHA256 d09f12fdf6544396b9e37d0313ebf68707362979c3c8bebf5b36a5640ffb7fdb，dex/manifest审计。测试 trusted-device2/API3/browser2通过。未连接adb设备：真机Keystore不可导出性/StrongBox/扫码/JS桥互操作未验收；迁移全自动配对后启用，个人实例在用户完成新版APK配对前仍兼容；Windows签名/自动更新、字段加密、HttpOnly迁移、第三方审计未完成。
- v0.8.1：手机设置「手机应用更新」显示原生壳版本，`FufuNative.checkForUpdatesNow/getAppVersion`调用原生手动检查（绕过冷却/忽略版本；新版下载校验SHA256由系统安装器确认，最新/离线明确反馈；浏览器/PWA只查清单）。聊天后台继续生成：新前端带 `X-Fufu-Background:1`，server `activeGenerations` Map 管理任务；带标记的SSE断开不中止上游，完整持久化，显式 `/api/chat/stop` 先中止上游保留部分；GET会话详情带 `activeGeneration`，前端 stream_background 提示/前台轮询恢复同步；新对话停止用真实服务器id。测试 background-generation1项、browser主41、trusted模拟3通过；Android0.3.1 code5实际编译签名632351字节 SHA256 56e315580b5e23bacb02a8c7781393f1fc4bffdc0de0c120e8929da04ba70db0；仍未连接真机，系统安装器/后台回收恢复/Keystore真机互操作待用户手机验收。限制：电脑休眠/关机/网关重启会中断，不自动续跑。
- v0.8.2：按用户截图确认移除 Android MainActivity 原生 toolbar（品牌Logo/标题/副标/刷新/绑定/服务器），保留系统状态栏与 root.fitsSystemWindows、保留下方网页头部/抽屉、不启用沉浸隐藏。FufuNativeBridge新增 openServerSettings/reloadFromServer 按需调用原生；手机设置新增「连接与服务器」原生组（当前电脑、网关、连接状态、刷新/切换服务器）与仅原生管理员可见「管理员可信手机」绑定/重新配对按钮；关于芙芙从抽屉迁入设置「更新与关于」并保留检查更新/版本。Android壳0.3.2/code6实际编译签名632350字节 SHA256 56a4155b524505ce8c0b91103a70a3394f69a5f5f593e27f5ace243d53a66108；Chrome主回归41项及可信设备模拟3项通过；无真机像素验收，不虚称硬件认证/审计。
- v0.8.3：修复v0.8.2遗漏抽屉设置按钮。public/index.html #drawerSettingsBtn 位于.drawer-links顶部，齿轮行「设置」；app.js点击openSheet('settings')关闭抽屉打开设置。Chrome主回归42项通过（新增实际点击抽屉设置断言），关于仍在设置内。Android壳沿用0.3.2/code6；只需桌面更新0.8.3。
- v0.8.4：app.js新增installDrawerGestures可信单指触摸：左边缘34CSSpx内向右滑打开、抽屉内向左滑关闭、纵向意图取消不误触；保留三横线按钮。Android MainActivity updateDrawerGestureExclusion在API29+为WebView左侧34dp设置系统手势排除矩形，解决左边缘被系统返回抢占；仍保留系统状态栏、无原生旧顶栏。Chrome主回归44项通过含CDP Input.dispatchTouchEvent真实打开/关闭/纵向不误触。Android0.3.3/code7实际编译签名632351字节 SHA256 7dff82f5903f680f22e5dc2e29dc5e04813884e0d028cc9bd189479ce0294c0d；无真机，ROM手势排除实际效果待验收。
- v0.8.5：按手感反馈扩大抽屉手势：app.js EDGE_ZONE34→96px；打开阈值dx>=48或dx>=28且v>=.35；关闭dx<=-42或dx<=-24且v>=.4；水平需>=40且横纵比1.05。Android updateDrawerGestureExclusion宽34→96dp仍低于200dp限制。Chrome真实触摸回归44项通过：起点x=90慢滑dx62、~360ms成功打开，纵向误触/关闭/设置正常。Android0.3.4/code8实际编译签名632350字节 SHA256 98915c87f8b6fc92f76e5cbd4fb4f7e7df917b6b16ad0025d78e6034c5f06163；未真机验证手感/ROM排除。
- v0.9.0 Linux/Docker主机端预览：dpapi.mjs新增configureSecretStore/file provider AES-256-GCM主密钥文件（自动生成0600或FUFU_MASTER_KEY_FILE外部Secret，缺失/错不降级明文）；ConfigStore/server初始化；backup.mjs机器密钥统一受保护（移除non-win明文JSON旧分支），口令备份跨目录恢复测试。bin/fufu-host.mjs CLI version/doctor/admin-url/backup-create/list/inspect/restore --yes，口令仅env；server allowRemoteAdmin/FUFU_ADMIN_ALLOW_REMOTE仍强制高熵管理token（短于32字符拒绝远程）；FUFU_DATA_DIR优先。新增Dockerfile(node22-bookworm-slim非root/卷/healthcheck/SIGTERM)、docker-compose.yml(默认127.0.0.1发布、data卷、降权、extra_hosts)、.dockerignore/.env.example、deploy/systemd/fufu-host.service+env示例、docs/LINUX_DOCKER.md。新增linux-host.test3项、linux-deploy-config1项；总后端+Linux71项通过（修正mobile-update测试硬编码旧版本），Windows dpapi/备份回归通过。真实Chrome主回归44项通过。**本机无Docker/Podman/WSL且非管理员，未实际构建/运行容器、systemd、NAS/ARM/GPU；仅Node在Windows上file provider实测+静态审计，发布主机源码tar非镜像，不称硬件认证/审计。**
- v0.9.1：真实GitHub Actions Ubuntu运行51979100226 job160711249211通过Docker build→非root健康check→主密钥0600/AES密文→CLI doctor/admin-url/远程管理401/200→口令备份→停新容器恢复→重启回滚验证。修复0.9.0初版实际运行暴露的APP_HOST=0.0.0.0被LAN规则拒绝：仅FUFU_ALLOW_WILDCARD_BIND=1容器显式允许，普通网关/LAN默认仍拒绝。Linux host tests4项+deploy静态1项通过。仍仅Ubuntu x86_64 Docker实测，不含systemd实机/NAS/ARM/GPU。桌面0.9.1重新构建。
- v0.11.0：新生产实例 Store不种子默认管理员；首次 /api/setup/status needsSetup，boot直接显示创建主机管理员表单。POST /api/setup/owner仅回环或正确高熵bootstrap令牌；用户名/密码验证、至少12位、拒绝常见弱/含用户名/纯重复；BEGIN IMMEDIATE事务仅0账户创建唯一管理员；成功删密文bootstrap-token.txt并永久410。未初始化登录/注册503 setup_required，LAN绑定拒绝。CLI bootstrap-url输出一次性链接。旧tests自动化入口显式legacy夹具，生产不启用。bootstrap-owner.test2项、bootstrap-browser真实Chrome通过、accounts12回归。
- v0.11.2：前端reconcileGenerationSnapshot接入boot/visibilitychange/online/pageshow/断线，running partial轮询、interrupted空内容系统提示、completed同步最终消息；服务端handleChat外层try/finally清heartbeat/activeGenerations并failed收尾；prune按completed_at清所有非running终态含null messageId；generation-durability 2项、Chrome主回归44项通过。尚未专项浏览器断注入E2E与独立owner watchdog；不放为已做。发布并同步个人。
- v0.12.0：定位文档；摘要JSON不可信历史隔离，真实Qwen定向2案例PASS；普通成员统一环境每日token/并发/模型白名单，新增member-limits集成测试通过；回环mock基准脚本短测。未做逐成员管理UI/摘要管理新UI；无双平台新验证不夸大。

- v0.12.1：成员账本schema4（预留/估算/失败/回收）、摘要治理与真实Qwen红队5项、增量游标与前端恢复、删除生命周期、未来schema拒绝、网关单实例锁。Windows本地22文件与Chrome专项、Colab Linux六组通过；候选1e9f9e9 Docker CI全绿。发布仍保留同步压缩/逐成员UI/job lease/长稳/签名等未做说明。

- v0.12.2：紧急安全补丁，proper-lockfile提前原子实例锁与异常释放、真实双进程验证；schema5 job租约、schema6摘要revision CAS与慢请求生成并发测试、textarea治理弹层；Docker/CI npm ci与typecheck、SBOM/soak、Windows打包锁依赖。仍在发布时CI全绿后同步个人。

- v0.12.3：job最终化fencing/DELETE CAS/timer/心跳校验；默认关闭后台空闲预整理+CAS+让路+静默失败及3专项；上游首token前重试、成员额度边缘动态收紧、HTTP显式超时。未完成项保留。

- v0.12.4：深度思考显式协议选择与管理端表单、手机chip、真实上游参数测试；Strata本机reasoning_effort high/none；联网搜索未做。

- v0.12.5：极简主页、输入上下两行分区、Enter换行仅圆键发送；智能搜索未接入提示；深度思考单一实时展开气泡修复及真实Chrome回归。
