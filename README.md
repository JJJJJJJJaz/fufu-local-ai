# 芙芙 · Fufu v0.9.0

> 一套可自托管的本地 AI 网页聊天网关：电脑端负责模型、账户、密钥与记录；手机端用浏览器登录即可聊天。

芙芙由 **Node.js 单机网关 + 手机网页应用 + 电脑端控制台** 组成。它不绑定任何特定模型、账号或公网域名：你可以接入本机 OpenAI 兼容服务，也可以添加第三方 API；需要远程访问时可通过 Tailscale Funnel 发布 HTTPS 入口，手机无需安装 VPN。

定位、架构、数据模型、许可与路线图见 [PROJECT.md](PROJECT.md)；本文件侧重安装、使用与测试。

> 这个目录是公开源代码的通用发行版，不包含任何真实用户数据、API Key、私钥、域名或维护者的本机配置。运行时数据全部生成在本地 `data/`（默认被 `.gitignore` 忽略）。版权归 GitHub 账号 **JJJJJJJJaz** 所有。自 v0.2.0 起按 **GNU AGPL-3.0-or-later + 商业双许可**发布，详见 [LICENSE](LICENSE)、[COMMERCIAL-LICENSE.md](COMMERCIAL-LICENSE.md) 与 [CONTRIBUTING.md](CONTRIBUTING.md)。

## 界面预览（自动测试的模拟数据）

以下截图全部来自 `tests/browser-check.mjs` / `tests/onboarding-browser.mjs` 的无头 Chrome 临时实例，使用模拟上游和演示账户，不含真实聊天或凭据。

| 首次使用声明 | 新实例首次配置向导 |
|---|---|
| ![首次声明](docs/screenshots/phone-first-run-notice.png) | ![首次向导](docs/screenshots/onboarding-welcome.png) |
| **真实测试连接后的模型步骤** | **手机聊天（模拟回答）** |
| ![模型配置测试](docs/screenshots/onboarding-model-verified.png) | ![手机聊天](docs/screenshots/phone-chat.png) |

## 前端体验升级与问题修复

- **欢迎页助手预设**：自由聊天 + 通用助理、写作润色、翻译搭子、代码助手、讲解老师、倾听伙伴；点击即切换专属开场、建议句与输入框提示。预设 System Prompt 由电脑端内置校验注入，客户端无法传入任意系统提示词；普通自由聊天不附加额外提示。内置预设不执行工具、不改变模型权限。
- **会话管理**：手机历史抽屉支持按标题搜索、置顶、重命名、归档与从“已归档”恢复；置顶优先排序；归档仅隐藏不删除数据；操作持久同步电脑端，离线/本地临时会话行为安全降级。归档/切换新对话不会继续向旧助手会话发消息。
- **隐私透明**：底栏随当前模型实时显示“仅在本机处理”或“消息将发送至第三方”，第三方使用金色提示，不把本地隐私标签滥用到云端模型。
- **v0.3.1 回复气泡修复**：欢迎助手卡片改用独立 `preset-card` 样式，不再与聊天 `assistant-card` 冲突；手机端助手正文占满除头像外可用宽度，token/耗时/复制/重试收进气泡底部的分隔信息栏。新增真实移动端几何断言防止回归。
- **滚动与输入体验**：长回复离开底部后显示“回到最新”悬浮按钮，继续遵循用户上翻阅读不被强制拉回；保留输入框自动增高（38–132px）、Enter 发送/Shift+Enter 换行、流式节流更新与深色/浅色/跟随系统。
- 新增真实移动端 Chrome 专项 `tests/frontend-upgrade-browser.mjs` 5 项与后端 API 测试1项。截图为模拟上游/演示数据，已加入 `docs/screenshots/phone-welcome-assistants.png`、`phone-assistant-writer.png`、`phone-history-manage.png`、`phone-thirdparty-privacy.png`。
## v0.5.0 · TOTP 两步验证（安全加固第二批）

- **账户级 TOTP**：手机「设置 → 账户安全」可启用。先确认当前登录密码，随后显示离线生成的二维码与手动 Base32 密钥（RFC 6238，SHA1 / 6 位 / 30 秒，支持 ±1 时间步）。密钥由服务端 DPAPI(CurrentUser) 加密存库，不通过明文接口再次下发；旧数据库无损补列。
- **防重放与限速**：同一时间码重复登录会被拒绝；错误/缺失验证码计入已有账号+来源限速。仅有正确密码但缺第二因素时只返回 `totp_required` 挑战，不签发设备令牌。
- **一次性恢复码**：启用时生成 10 个高熵恢复码，仅在绑定时显示一次；服务端只存 SHA-256，输入不区分大小写与分隔符，每次使用立即消耗；可凭当前密码+有效验证码/恢复码一次性重新生成，旧恢复码立即全部失效。恢复码/密钥不进入 localStorage、日志或正常导出。
- **关闭与恢复**：关闭必须同时验证当前密码与 TOTP/恢复码。电脑端管理员重置登录密码会撤销旧会话并清除该账户 TOTP，避免旧验证器丢失后永久锁死；电脑控制台本机管理密钥登录路径不变。已登录设备的现有 Bearer 会话在启用后继续有效，可手动退出。
- **测试**：新增 RFC 4226/6238 测试向量、DPAPI 落盘/无明文、登录挑战、重放拒绝、恢复码一次性消费/轮换/关闭/管理员重置后端用例 2 项，以及真实手机 Chrome 绑定二维码、验证码挑战、恢复码轮换与关闭 4 项。新增演示截图 `docs/screenshots/phone-totp-enroll.png`、`phone-totp-enabled.png`、`phone-totp-login.png`。

## v0.6.0 · 图形化安全恢复（桌面启动器托管）

- 电脑控制台「设置与连接 → 本机数据与备份」每条本地备份新增 **恢复** 按钮，列表标明加密模式（本机 DPAPI 密钥 / 口令加密 / 旧明文兼容）。
- **先验证再停机**：恢复请求需已解锁的电脑控制台管理密钥 + 明确确认；服务端先对归档做 GCM 完整性/口令/格式/白名单校验。缺失确认、错口令、篡改归档或非托管实例均在关闭网关前拒绝，当前服务与数据保持原样。口令加密备份点击恢复时临时询问口令，不保存、不回显、不进报告。
- **仅桌面启动器直接拉起的网关启用**：网关以受控退出码 42 通知 Electron 主进程重新拉起并刷新控制台；普通脚本/外部网关返回 501，仍需退出后离线 CLI。普通崩溃/用户主动停止不会静默重启。模型进程不因恢复被结束。
- **托管恢复顺序**：关闭 HTTP 接单 → 正常关闭 SQLite 并释放锁 → 创建 AES-256-GCM 加密的 `pre-restore-*` 安全快照（保留当前数据，含备份之后新增的聊天）→ 同离线 CLI 的原子替换/失败回滚 → 写脱敏恢复报告 → 重启网关。恢复只替换 SQLite、模型配置与 model-services.json；当前管理员密钥文件保留。恢复后控制台显示上次成功/失败报告；恢复前的手机设备令牌/密码/TOTP 状态随数据库回到备份时点。
- **验证**：新增 `tests/gui-restore.test.mjs` 2 项，覆盖机器/口令备份、确认与认证失败不改数据、托管关闭、恢复前加密快照保留新增数据、恢复报告、重启后可读与非托管实例 501。Electron 真实进程的退出码 42 自动重启由桌面冒烟/发布前人工验证单独覆盖，不把回调测试当作 Electron 进程验收。

## v0.6.1 · 手机启动速度优化（缓存优先外壳 + gzip + 合并启动请求）

- **先显示、再联网更新**：Service Worker 对主页面导航也先返回已缓存的 `index.html`，同时在后台获取新版 HTML 更新缓存；首次安装或版本更新仍需要一次正常联网。聊天 API 从不缓存，仍需电脑在线并通过认证；不会把被撤销设备的聊天缓存直接显示为已登录。
- **预缓存启动必需资源**：`/vendor/qrcode.mjs` 加入预缓存，避免离线/高延迟时已有外壳却因缺少动态导入的二维码模块而等待网络。
- **静态文本 gzip**：网关对 HTML、JS、CSS、JSON、SVG 等可压缩文本按 `Accept-Encoding: gzip` 压缩并设置 `Vary`，内存缓存按 mtime/size 区分；PNG 不重复压缩。本机实测 `/app.js` 93,604 → 24,721 字节（省 73.6%），`/styles.css` 79,486 → 15,955 字节（省 79.9%）。
- **减少启动往返**：`/api/me` 一次返回账号、模型、TOTP 状态与内置助手列表，手机启动不再串行等待 `/api/assistants`；API 响应仍 `no-store`。
- **验证**：新增 `tests/performance.test.mjs` 1 项（合并响应、gzip 内容逐字节一致、压缩率、Vary、图片不误压缩）；真实 Chrome `tests/performance-browser.mjs` 在模拟 **6000ms 网络延迟**下，已缓存 PWA 外壳 **59ms** 内显示为可交互登录页。该测试证明缓存外壳显示速度，不代表公网 API、真实手机或 Tailscale Funnel 链路的完整端到端延迟；首次安装仍需下载资源。

## v0.7.1 · 便捷模式修复：停止强制 TOTP，保留可选安全增强

v0.7.0 曾强制公网 Funnel 激活时管理员必须绑定 TOTP；实际试用发现安装验证器、扫码、保存恢复码的门槛对个人/家庭单用户过重，v0.7.1 取消强制，不要求再修改已升级用户的数据库。

- **Funnel 恢复便捷**：管理员未启用 TOTP 也可通过手机/网页正常登录与继续使用已有会话；不再出现 `public_funnel_totp_required` 拦截。应用内关闭/开启按钮、提示与文档同步回到便捷模式。
- **保留的门槛**：默认管理员仍必须修改公开初始密码才能开启 Funnel；一键开启保留高风险二次确认与明显警告；邀请码注册、真实来源+账号持久化失败限速继续生效。尚未启用 TOTP 的账户登录只需要密码。
- **TOTP 完全可选**：手机「账户安全」仍可主动启用；主动启用后，后续登录才需要密码+验证码/恢复码，手动关闭仍需当前密码与有效第二因素。恢复码 v2（约100位随机码、HMAC+DPAPI pepper）仅适用于选择开启的用户。
- **安全取舍说明**：便捷模式下公网 Funnel 登录页仍对互联网可见。强密码、邀请码和限速降低风险，但如果管理员密码泄露/被钓鱼，没有第二因素时攻击者可能登录。更私密的替代是关闭 Funnel、仅用可信私有网络；高安全用户可以自行开启 TOTP。产品不再把高级保护当成所有人的强制门槛。
- **保留无感改进**：SQLite 持久化失败限速（跨重启、成功不耗额度、仅可信回环反代解析 XFF 右侧真实客户端）；恢复码 v2 与旧码一次性兼容；跨电脑恢复对不可解旧 DPAPI TOTP 只报告并提示管理员重置、不静默关 MFA；审阅指南与自动更新威胁模型仍附带。

- **测试更新**：`tests/boundary-v07.test.mjs` 改为验证便捷模式——Funnel 实际激活时已有管理员会话仍可用、仅密码新登录成功；主动启用 TOTP 后缺码仍挑战、密码+有效码通过；持久化限速与跨机兼容检查继续通过。后端 **61项**、浏览器/性能 **55项**。

## v0.8.0 · 唯一管理员与可信手机登录

- 管理员手机在 AndroidKeyStore 生成不可导出 EC P-256 私钥（Android9+优先 StrongBox，普通 Keystore 回退）；配对公钥、随机挑战、SHA256withECDSA 登录；电脑本机生成一次性高熵配对码/`fufu://admin-pair` 深链，可查看/撤销。
- 首次成功配对**自动启用并持久化**严格模式；升级未配对前保持原密码登录，不会立即锁死。启用后管理员密码/TOTP网页登录停用，旧管理员密码会话失效；普通成员继续密码且不可提权。
- 手机原生壳 `0.3.0/versionCode4` 已实际编译签名并嵌入原生桥、Keystore、StrongBox、配对端点与深链。**尚无 Android 真机/模拟器实测**：硬件不可导出性、ROM 扫码与 JS 桥互操作仍待验收；浏览器测试用 WebCrypto 软件模拟桥，不当作真机或硬件认证。
- 电脑本机独立管理密钥是配对/撤销恢复点；撤销即踢管理员会话，旧挑战失败；启用后撤销全部设备也不退回密码。迁移与恢复边界详见 RELEASE_NOTES。
## v0.8.1 · 手机检查更新与后台继续生成

- 手机原生壳 `0.3.1/versionCode5`：设置新增「手机应用更新」显示当前壳版本，点击「检查更新」绕过自动冷却/忽略版本调用原生检查；有新版仍下载校验SHA-256后由系统确认安装，已是最新或离线明确提示。普通浏览器/PWA只查询电脑端版本。
- 聊天请求带 `X-Fufu-Background:1`；电脑端 `activeGenerations` 将任务与手机SSE解耦，断线/后台/锁屏/网络切换甚至App被回收仍继续生成并完整落库，回来/重开自动同步。显式停止使用 `/api/chat/stop` 中止上游并保留部分。电脑关机/休眠/网关重启仍会中断，不是电脑重启后自动续跑。
- 新增后台生成自动化测试1项；真实Chrome主回归41项、可信设备模拟3项通过。APK已构建但Android真机Keystore、系统安装器、真实后台回收验收仍待完成；详见 RELEASE_NOTES。
## v0.8.2 · 移除原生重复顶栏，手机设置统一入口

- Android 壳 `0.3.2/versionCode6` 移除红圈所示原生横条（大号头像/芙芙品牌、刷新、绑定、服务器）；保留 Android 时间电量系统状态栏与下方网页头部/抽屉，不启用沉浸隐藏。
- 原功能不丢失：设置→连接与服务器可刷新连接/打开原生服务器配置；设置→管理员可信手机（仅原生管理员可见）可绑定；关于芙芙移入设置，不再单独占抽屉入口；检查更新仍在设置。
- Android 实际编译签名成功；真实 Chrome 主回归41项、可信设备模拟3项通过（含原抽屉/设置迁移断言）。未连接真机，最终像素外观需安装0.3.2目视确认；非硬件认证/审计。详见 RELEASE_NOTES。
## v0.8.3 · 补上左侧抽屉的明显设置入口

- 修复 v0.8.2 遗漏：左侧抽屉链接区顶部新增齿轮「设置」行，点击关闭抽屉并打开设置；其中包含账户安全、管理员可信手机绑定、检查更新、关于芙芙、连接与服务器。原状态标签路径兼容保留。Android壳仍为0.3.2/code6。真实Chrome主回归42项通过。

## v0.8.4 · 左边缘右滑打开抽屉

- 手机主界面新增从屏幕左边缘向右滑打开左侧抽屉，抽屉内向左滑关闭；纵向滚动不误触。Android 10+ 原生壳0.3.3/code7为WebView左侧34dp申请系统手势排除区，减少系统返回抢占；ROM可能忽略排除，三横线按钮仍可用。真实Chrome触摸序列回归44项通过；未做真机触摸验收。详见 RELEASE_NOTES。

## v0.8.5 · 扩大抽屉手势起手区

- 左侧起手区34→96px，慢滑打开阈值64→48px、轻扫最低28px；抽屉内左滑关闭阈值同步降低。Android壳0.3.4/code8将系统手势排除区34→96dp；纵向滚动仍不误触。真实Chrome触摸回归44项通过（从旧区外x=90慢滑62px验证）；无真机，手感需手机确认。详见 RELEASE_NOTES。

## v0.9.1 · Linux／NAS／服务器／Docker 无头主机端（真实 Ubuntu Docker 验收）

- 主机端功能平移到 Linux：Dockerfile、docker-compose.yml、systemd、无头 CLI `bin/fufu-host.mjs`（doctor/admin-url/口令备份/恢复）、跨平台数据目录。Linux/Docker 使用主密钥文件 AES-256-GCM 保护 API Key/管理密钥/TOTP/机器备份密钥；Windows 保持 DPAPI。带口令加密备份可迁移到另一主机。
- 模型连接外部 OpenAI 兼容服务（Ollama/另一台 GPU 电脑/云 API），不含 Windows 本地模型启动器/GPU驱动；建议宿主机 Tailscale 提供 HTTPS/Funnel，管理后台只走私网/SSH。
- **已实测**：GitHub Actions Ubuntu runner 中真实 `docker build`、非root健康检查、AES-GCM主密钥、远程管理鉴权、口令备份、停服离线恢复/重启回滚全部通过（运行51979100226）；首次真实启动暴露的0.0.0.0绑定问题已由显式容器开关修复。仍仅x86_64 Docker实测，NAS/ARM/GPU/systemd实机待验证；附件源码构建包非预构建镜像。
## v0.11.2 · 首次创建主机管理员，移除固定默认凭据

- 全新生产实例不预置 admin/admin123456；首次打开直接创建唯一管理员：强用户名、至少12字符独立密码、确认，拒绝常见弱密码和含用户名密码。未初始化时登录/注册503、LAN绑定拒绝；Docker/Linux用 `bin/fufu-host.mjs bootstrap-url` 发一次性高熵初始化链接，远程无/错令牌403，成功创建后令牌立即删除。已有实例升级无损保留，兼容旧测试夹具仅限 tests 自动化入口。详见 RELEASE_NOTES。
## v0.11.2 · 前端快照恢复与异常收尾

- 前端在启动、回前台、online、pageshow、断线恢复时读取 generation 快照：running显示已保存部分并轮询，completed同步最终消息，interrupted显示已保存部分或明确无内容系统提示；页面隐藏停轮询。
- 生成外层 try/finally 无论何异常都清心跳、activeGenerations、close listener并尽力标failed；终态任务（包括NULL message_id interrupted/failed）按保留期清理；本次同时修正README/RELEASE_NOTES版本漂移。详见 RELEASE_NOTES。

## 下载安装（通用发行版）

官方二进制安装包发布在 [GitHub Releases · v0.9.0](https://github.com/JJJJJJJJaz/fufu-local-ai/releases/tag/v0.9.0)。它们是**去个人化的通用版**：不包含维护者的真实数据、模型密钥、DPAPI 密文、电脑用户名或个人 Funnel 地址。

| 安装包 | 适用平台 | 版本 | 首次启动需要做什么 |
|---|---|---|---|
| `Fufu-Setup-0.11.2.exe` | Windows 10/11 x64 | 桌面端 0.10.0（内置配套通用手机端 0.2.0） | 安装并启动芙芙，按控制台首次配置向导修改默认管理员密码、检测并连接自己的模型、生成手机入口二维码；内置 Node.js 运行时，不需要另装 Node |
| `Fufu-Mobile-0.2.0.apk` | Android 8.0+（minSdk 26） | 手机端 0.2.0（versionCode 3） | 打开后填写**你自己电脑**的芙芙地址（如 HTTPS Funnel 地址）；通用版不预置任何人的服务器 |

- Windows 安装包目前未做 Authenticode 代码签名，SmartScreen 可能提示“未知发布者”；请只从本仓库 Releases 下载并核对 `SHA256SUMS.txt`。
- Android APK 使用项目正式发布密钥 v2+v3 签名，支持与电脑端配套的 App 内更新；首次安装需允许“安装未知应用”，之后升级由 Android 系统安装器确认。通用版首次打开默认服务器为空，不会连接维护者的个人实例。
- 手机网页界面随电脑端更新即时生效；Windows 桌面壳目前不含静默自动更新，后续桌面版本需手动下载安装。当前网关的 DPAPI 与启动器为 Windows 专用，其他系统适配不在本版支持范围内。
- **v0.2.0 更新开源双许可与首次声明**：代码改为 GNU AGPL-3.0-or-later + 商业双许可，允许遵守 AGPL 的使用、修改、分发与商业用途；首次声明精简为版权、AGPL 网络源代码义务、商业许可和无担保说明，移除退款/侵权追责长段。**v0.1.1 起的控制台图形化首次配置向导**：首次解锁自动出现，分步保护管理员、探测/配置/测试模型、引导手机公网入口与二维码；不安装模型权重，API Key 仍需由部署者从自己的服务或第三方获取。自动启动真实本地模型仍按下文 `model-services.json` 配置；更早的 `v0.1.0` 仅含手动控制台配置。详见“桌面版”章节。

## 功能

### 账户、邀请码与同步

- 手机端直接用浏览器访问，不强制原生 App；PWA「添加到主屏幕」为可选增强。
- **登录门槛**：未登录只能看到登录/注册页与静态资源，不能聊天、查看历史或读取账户数据。
- **用户名 + 密码注册/登录**：密码使用 Node scrypt + 随机盐，只保存哈希；登录会话为随机 Bearer 令牌，服务端只保存 SHA-256 哈希。
- **邀请码注册**：新账户必须提供一次性本机邀请码；电脑控制台或手机端管理员账户可生成、复制、撤销邀请码。
  - 12 位随机码，默认 24 小时有效，可选 1 小时 / 24 小时 / 7 天；成功注册即失效。
  - 每个邀请码与生成它的电脑实例绑定（由当前系统 MachineGuid 派生标识），复制到另一台电脑实例不能使用。
- **默认管理员**：首次初始化创建用户名 `admin`、初始密码 `admin123456`，角色为管理员。部署者可在**首次启动前**通过 `JINSHAN_DEFAULT_ADMIN_USERNAME` / `JINSHAN_DEFAULT_ADMIN_PASSWORD` 修改初始值；请登录后立即修改密码。
- **设备归属账户**：注册或登录会把当前设备绑定到账户；同一账户支持多台设备，可在电脑端单独撤销或删除设备登录记录。
- **完整历史同步**：登录后按账户拉取所有对话并同步完整消息；同一账户在其他设备登录可看到此前全部聊天；不同账户严格隔离。
- **电脑端管理**：可查看账户/角色/设备/对话数；修改任意账户用户名、重置密码（撤销该账户全部旧会话）、设置/取消管理员；始终至少保留一名管理员。
- **管理员与电脑端删除账户**：电脑控制台可永久删除任意普通账户或管理员账户（至少保留一名可用管理员），必须二次确认并完整输入目标用户名。手机端管理员可在「账户管理」查看账户，但**只能删除普通账户**；不能删除自己或其他管理员，也不能互删。手机管理员的删除需连续点击两次确认。手机端管理员账户只显示“仅电脑端可删”。
- **永久删除范围**：同事务删除账户、全部设备会话/令牌、所有对话与消息（含思考、部分回答、摘要、标题和用量）、该账户的私有日志、其生成且未使用的邀请码；已使用的历史邀请码保留审计但抹去与该账户的关联。被删账户立即无法登录，其他账户数据不受影响。删除不可撤销，不能以普通“清理对话/删除设备”替代。

### 聊天与模型

- 本机或第三方 OpenAI 兼容 `/chat/completions` 流式适配，支持 reasoning/thinking 字段折叠显示。
- SSE 流式回答、停止生成并保存部分内容、重新生成、模型切换。
- 安全 Markdown 渲染（原文转义防 XSS）、代码高亮块一键复制。
- 逐轮 token / 缓存命中 / 首字延迟 / 生成速度统计；缺失 usage 时回退字符估算并明确标记。
- **上下文自动压缩**：达到阈值时由当前模型把较早对话整理为结构化记忆摘要，最近若干原文继续发送；再次触发时滚动合并旧摘要；失败自动回退为只保留最近原文；原始消息永不删除。
  - 默认开启，阈值 `0.65`，保留最近约 `12288` tokens（至少最近 4 条消息），摘要上限 `2048` tokens。
  - 每轮 `max_tokens` 按剩余上下文动态收紧，为输出与安全余量留空间。
  - 手机/电脑端均可查看记忆摘要与压缩用量；摘要默认超时 360 秒，适合较长本地推理。

### 电脑端控制台

- 仅本机 Host（`127.0.0.1` / `localhost` / `[::1]`）可访问，并需独立管理密钥；手机账户令牌不能解锁控制台。
- 总览、账户与设备、模型、对话记录、使用日志、设置与连接、关于。
- 账户与本机邀请码：生成/复制/撤销邀请码；编辑账户、重置密码、调整管理员角色；永久删除账户（红色危险弹窗 + 输入用户名匹配，最后一名管理员禁用删除）。
- 模型管理：添加/编辑/删除/启用/测试连接、上下文窗口与最大输出、采样参数、自动压缩参数、密钥状态（永不回显已保存明文）。
- 对话记录：按账户、设备名、标题或正文搜索；查看完整思考、回答、错误/中止标记、逐轮用量、记忆摘要归档与压缩消耗。
- 数据管理：清理单段/全部对话；删除单条/全部日志；撤销/删除设备。**删除设备只移除登录记录，不删除账户历史。**
- **导出 JSON**：导出对话记录、消息正文、账户归属、压缩摘要/用量、设备（不含令牌）、日志；不包含模型密钥、密码哈希、登录令牌/哈希或任何邀请码。
- 设置：主机名称、手机访问地址；Tailscale 检测；**一键开启/关闭 Funnel**（执行后即时探测与写日志），同时保留手动命令复制。
- **首次使用声明（v0.2.0）**：手机网页与电脑控制台首次打开都会弹窗说明这是作者的开源项目，按 GNU AGPL v3.0+ 与商业双许可发布，并给出唯一官方 GitHub 仓库。声明包含版权、修改/分发/网络服务时的对应源代码义务、商业许可联系方向和不提供担保提示；已移除退款/侵权追责长段。点击“我已阅读并了解”后按新声明版本记住已读；分发修改版不得移除、隐藏或绕过声明。

### 安全与本地保护

- Windows **DPAPI（CurrentUser）** 加密落盘：模型 API Key 存于 `config.json` 的 `apiKeyEnc`；控制台管理密钥存于 `admin-token.txt`。旧版明文在本机启动时自动迁移。
- 明文密钥只在服务进程内存及 PowerShell 子进程 stdin 中短暂使用，状态接口只返回「是否已配置」。
- 导出不包含任何密钥或凭证；手机端不接收模型密钥。
- 手机端历史缓存仅存浏览器 `localStorage`，按账户 ID 隔离；退出/登录失效会清除当前账户缓存。权威副本在电脑 SQLite。
- 登录、注册有限速；配对/邀请码不能跨电脑实例复用。
- **边界**：DPAPI 只能由同一台电脑、同一 Windows 用户解密；复制 data 到另一台电脑或换 Windows 账户后，需要重新填写模型 Key，控制台管理密钥需重新生成。SQLite 中聊天原文、日志与 scrypt 密码哈希未做数据库级整体加密；请为 Windows 账户设置登录密码并保护 `data/`。Windows-only（DPAPI 与启动器基于 PowerShell 5.1+）。

## 界面预览

公开仓库不附带任何带有维护者本机路径的截图。运行浏览器端到端测试可自动生成整套预览截图到 `tests/.tmp/screenshots`，或在前一步设置 `JINSHAN_SCREENSHOTS_DIR` 指定输出目录（测试仅使用模拟上游与演示数据）。

## 技术栈

- Node.js **≥ 22.5**（使用内置 `node:sqlite`，无第三方 npm 运行时依赖）
- 原生 ESM、`node:http`、`node:crypto`（scrypt）、`fetch` 流式适配
- Windows 10/11：PowerShell 5.1、Windows DPAPI；Chrome/Edge 可选（独立控制台窗口）
- Windows 桌面版「芙芙启动器」：Electron 34.5.8 桌面壳 + 随安装包提供的现代 Node.js 运行时（用于 `node:sqlite` 网关进程），安装程序使用 Windows 内置 .NET Framework 编译器构建，无需额外安装 Node.js
- Android 手机端 APK：原生 Java WebView 壳（无第三方 UI/网络库），minSdk 26、targetSdk 34，构建工具为 Android SDK Build-Tools 36.0.0；手机仍需连接用户自己的电脑网关
- 全平台图标统一由 `public/branding/fufu-mascot.jpg` 生成：网页/PWA、内嵌 SVG favicon、Windows 托盘/安装包/快捷方式 ICO、Android 启动图标
- 前端：原生 HTML/CSS/ES Modules、Service Worker 离线外壳、本地化 `qrcode-generator`（MIT，历史打包保留）
- Tailscale Funnel 可选：仅把本机 8787 端口发布为 HTTPS 入口

## 目录结构

```text
v0.11.2/
├─ 启动芙芙.cmd              Windows 双击入口（调用 start.ps1）
├─ start.ps1                 启动器：启动隐藏服务、DPAPI 解密管理密钥并打开控制台窗口
├─ server.mjs                单机网关入口（API、静态文件、SSE 通道）
├─ package.json
├─ src/
│  ├─ config.mjs             模型与主机配置、DPAPI 密文持久化
│  ├─ account.mjs            scrypt 密码哈希、用户名规则、邀请码工具
│  ├─ dpapi.mjs              Windows DPAPI 封装（stdin 传明文）
│  ├─ store.mjs              SQLite：账户、邀请码、会话设备、按账户对话、日志
│  ├─ memory.mjs             上下文自动压缩：触发、摘要、滚动合并、回退、动态输出预算
│  └─ upstream.mjs           OpenAI 兼容流式适配与 usage 归一化
├─ public/
│  ├─ index.html/styles.css/app.js/markdown.js   手机网页版（含登录/注册/同步）
│  ├─ sw.js/manifest.webmanifest/icons/           可选 PWA 与离线外壳
│  ├─ admin/                                     电脑控制台
│  └─ vendor/                                    本地化第三方库与许可证
├─ scripts/make_icons.py     生成图标（可选）
├─ desktop/                  Windows 桌面版芙芙启动器：Electron 托盘壳、C# 安装/卸载器与打包脚本
├─ android/                  Android 手机端：原生 Java WebView 壳、芙芙品牌启动图标、APK 构建脚本
├─ public/branding/          品牌插画母图与图标生成说明
├─ tests/                    模拟上游、账户/核心/压缩/DPAPI 测试、真实 Chrome E2E
├─ docs/                     （运行时可选生成）
├─ data/                     运行时生成，已 gitignore：配置、密钥密文、SQLite、日志
├─ LICENSE                   GNU AGPL-3.0-or-later 全文 + 商业双许可声明（版权归 JJJJJJJJaz）
├─ PROJECT.md                项目总档：定位/架构/数据模型/许可/路线图
└─ README.md
```

## 快速开始

### 1. 环境准备

- Node.js 22.5 或更新版本（`node --version`）
- Windows 10/11 与 PowerShell 5.1+（DPAPI 与启动器依赖；开发/测试使用 Windows PowerShell）
- 可选：Tailscale 已安装并登录（仅公网手机访问需要；手机不用安装）
- 可选：Chrome 或 Edge（用独立应用窗口显示控制台）

### 2. 首次启动

```powershell
# 在本项目 v0.4.0 目录内
.\start.ps1
```

启动器会：没有保存密钥且未设置环境变量时提示隐藏输入默认模型 API Key（可直接回车跳过）→ 后台启动只监听 `127.0.0.1:8787` 的网关 → 用 DPAPI 解密/生成管理密钥 → 用 Chrome/Edge 独立窗口打开控制台并自动解锁。

```powershell
.\start.ps1 -NoBrowser          # 只启动服务
.\start.ps1 -Port 8790          # 换一个本地端口
.\start.ps1 -SmokeTest -NoBrowser   # 启动自检后停止
```

> 初始管理员为 `admin` / `admin123456`。首次登录后在手机「设置 → 修改登录密码」或电脑「账户与设备 → 编辑账户」立即修改。也可以**首次启动前**设置 `JINSHAN_DEFAULT_ADMIN_USERNAME` / `JINSHAN_DEFAULT_ADMIN_PASSWORD` 定制初始管理员；初始化后以数据库中的账户为准。

### 3. 配置模型

控制台「模型」里默认有一个通用占位条目 `本地模型`：地址 `http://127.0.0.1:8080/v1`、模型 ID `local-model`（均为可编辑占位，不代表某个具体模型）。点「编辑」改成你的 OpenAI 兼容服务地址、上游模型 ID、API Key、真实上下文窗口与最大输出，再「测试连接」。

也可以启动前提供环境变量：`$env:QWEN_API_KEY = '...'`（这是默认模型的通用环境变量名，仅内存/启动环境，不写入 config.json）。

### 4. 手机访问与账户注册

1. **远程访问优先级：**默认只监听回环，最私密的是仅本机/受控 Tailnet 使用；同一 Wi‑Fi 临时可用显式 LAN（明文 HTTP）。**Tailscale Funnel 是高风险公网选项**：它会把登录入口开放给整个互联网，不是默认推荐。确实需要手机免 VPN 公网访问时，先在电脑控制台修改公开初始管理员密码，再在「设置与连接」确认高风险提示后点 **一键开启 Funnel（高风险）**，或手动：

   ```powershell
   tailscale funnel --bg http://127.0.0.1:8787
   tailscale funnel status
   ```

   首次在某个 tailnet 使用 Funnel 时，Tailscale 可能给出授权链接，按提示在浏览器同意即可。默认管理员仍使用公开初始密码时，服务端会以 `default_admin_password_required` 拒绝开启 Funnel；前端同时禁用按钮。开启请求必须带明确 `acknowledgePublicRisk: true`，仅表示用户已知晓公网风险。v0.7.1 便捷模式：所有账户（含管理员）都可只用强密码；TOTP 为自愿开启的额外保护。若在手机「设置 → 账户安全」主动启用，之后登录才需要密码 + 验证器动态码/恢复码。公网 Funnel 仅建议管理员使用独立强密码并自行评估是否开启 TOTP。
2. 电脑「账户与设备」生成一个本机邀请码并复制给对方。
3. 手机浏览器打开你的芙芙地址（或在设置中固定手机访问地址）。用已有账户登录；新用户切到「用邀请码注册」，填写用户名、密码、设备名与邀请码，即自动登录并绑定当前设备。
4. 登录后会自动同步该账户全部历史；同一账户可在更多设备登录。管理员手机端打开左侧抽屉里的「邀请码」可继续生成/复制/撤销邀请码。

关闭公网入口可在控制台点「一键关闭公网入口」或执行 `tailscale funnel reset`。电脑离线时手机显示离线提示；唤醒后若 Funnel 未恢复，在控制台重新点一键开启。

### 5. 可选：安装到主屏幕

Android Chrome 菜单「添加到主屏幕 / 安装应用」；iPhone Safari 分享 →「添加到主屏幕」。不安装不影响网页使用。首次在线打开后 Service Worker 缓存界面外壳，可在电脑离线时显示“电脑还在休息”的提示。

## 桌面版：芙芙启动器（Windows）

`desktop/` 把原本的命令行启动器升级为原生桌面体验，随包附带网关与 Node.js 运行时，不要求目标电脑已安装 Node.js：

- 独立Electron窗口打开电脑控制台，自动使用本机 DPAPI 管理密钥解锁；保留原有手机网页、账户、模型与数据。
- 系统托盘常驻：点击图标重新打开控制台；右键可打开手机网页、打开数据目录。
- 自动启动网关子进程（独立现代 Node.js，支持 `node:sqlite`）；退出启动器时同步结束由它拉起的网关。若检测到脚本实例已在 8787 端口运行，会直接复用而不会重复启动或强行结束它。
- 可选「开机自动启动」「阻止系统睡眠」；可重启由桌面壳管理的本地网关。
- **本地模型自动启动**：启动时先按 `<dataDir>/model-services.json` 健康检查；模型已在线直接复用，未运行则自动拉起对应服务，显示水蓝启动进度窗，等健康端点确认模型已加载后才启动网关并打开控制台。模型进程日志在 `data/logs/model-<id>.out.log`；若失败显示原因/日志位置并仍可打开控制台排查。托盘显示模型状态，失败时可右键“重试自动启动本地模型”。退出桌面应用时只停止由本次启动器拉起的模型进程树；外部手动启动/复用的模型不会被关闭。
- 单个安装包 `Fufu-Setup-0.11.2.exe`：WinForms 安装向导（可选择目录、进度条、完成后启动），释放运行时与网关源码到安装目录，创建桌面与开始菜单快捷方式，并注册当前用户的卸载项；`FufuUninstall.exe` 卸载程序并保留用户数据。
- 数据目录选择顺序：`FUFU_DATA_DIR` / `JINSHAN_DATA_DIR` 环境变量 → `%APPDATA%\FufuLauncher\launcher.json` 的 `dataDir` → 可执行文件同级 `data/`（便携部署）→ 默认 `%APPDATA%\FufuLauncher\data`。
- 安装包与程序当前未进行商业代码签名，Windows SmartScreen 可能显示“未知发布者”；请只使用版权人 `JJJJJJJJaz` 发布的文件。第三方 Electron/Chromium/Node 运行时保留各自许可文件。
- **图形化首次配置向导（v0.1.1）**：全新实例确认版权声明并解锁控制台后自动打开五步水蓝向导。① 修改公开默认管理员密码（至少 10 字符、需二次确认，不能沿用 `admin123456`；旧会话撤销）；② 检查固定回环端口上的 Ollama / LM Studio / llama.cpp / PolyStrata 等 OpenAI 兼容服务并列出真实模型 ID，也可选择第三方 API；保存后自动调用 `/models` 测试，成功后替换占位模型，API Key 输入后从向导清除、由 DPAPI 加密且不回显；③ 引导安装/登录 Tailscale Funnel，可一键开启并展示 HTTPS 地址与二维码；④ 汇总安全/模型/手机访问状态，警告不会因跳过而消失。已有配置的升级实例自动视为已完成，不会强制覆盖；之后可从总览横幅/“重新打开配置向导”再次打开。模型自动启动的图形化编辑器仍属后续。
- **本地备份/恢复、默认加密与完整性认证（v0.4.0）**：控制台“设置与连接 → 本机数据与备份”可创建/下载一致快照（SQLite `VACUUM INTO`、`config.json` DPAPI 密文、可选 `model-services.json`；逐文件 SHA-256）。新备份用 **AES-256-GCM 加密并认证完整归档**：默认机器模式使用随机 256 位密钥，由 `data/backup-key.dpapi` 的 Windows DPAPI(CurrentUser) 保护；可选口令模式用 scrypt(N=32768,r=8,p=1,SHA-256) 派生密钥，支持跨电脑恢复。机器模式归档与密钥分离，复制到其他电脑/丢失密钥无法解密；口令不会上传或保存，忘记无法恢复。离线恢复：退出芙芙后以环境变量 `FUFU_BACKUP_PASSPHRASE`（仅口令备份需要）提供口令并运行 `node scripts/fufu-restore.mjs --data-dir=<数据目录> --backup=<备份> --yes`。GCM 认证失败、未知格式或错误口令均拒绝；恢复前自动保存加密 `pre-restore-*.tar.gz`，失败回滚，成功替换 DB/config 并清除旧 WAL/SHM。新版本首次打开旧数据（版本标记不同）先自动创建 `pre-migration-*.tar.gz`，失败则停止加载；自动快照只清理超出保留数（默认最近 10 份，`FUFU_AUTO_BACKUP_KEEP`）的自动备份，手动备份永不自动删除。旧版明文 v1 归档仍可读取用于兼容，但不会用于新备份；v0.6.0 起桌面启动器托管网关提供图形化恢复；外部脚本实例仍使用离线 CLI。聊天 SQLite 字段级加密仍未实现。跨电脑恢复后原 DPAPI 模型 API Key 需重新填写。
- **可选局域网模式（默认关闭）**：默认仍只监听 `127.0.0.1`。只有显式设置环境变量 `FUFU_LAN_ADDRESS=<选定的私有 IPv4>`（桌面版）或运行 `start.ps1 -LanAddress <地址>`，网关才仅绑定该一个私网地址；禁止 `0.0.0.0`、公网地址以及仍使用公开初始密码的管理员开启 LAN。管理 API 同时校验真实 TCP 对端与 Host，防止其他局域网设备伪造 `Host:127.0.0.1` 绕过。向导/控制台收到 `lan` 地址后，当 Funnel 未开启时展示同 Wi-Fi 的 HTTP 地址与二维码；有公网地址时优先 HTTPS Funnel，仍列出 LAN 地址。**LAN 是明文 HTTP，只适合可信私有 Wi-Fi，不要用于公共网络；Windows 防火墙首次可能需允许专用网络访问。** 可用 `tests/lan.test.mjs` 验证 opt-in 与地址边界。

从源码重新构建（Windows 10/11、Node.js ≥22.5、.NET Framework 4.x）：

```powershell
cd desktop
npm install                               # 安装 Electron 开发运行时（仅桌面构建；网关无第三方依赖）
node scripts/build-windows.mjs --out=dist/win32-x64
# 产物：dist/win32-x64/Fufu-Setup-0.1.1.exe 与便携目录 Fufu-0.1.2-win32-x64/
```

打包脚本也支持复用本机 `%LOCALAPPDATA%\electron\Cache` 中已下载的 Electron zip：`--electron-zip=<路径>`。安装器静默参数（供自动化/测试）：`/S`、`/DIR=<ASCII 安装目录>`、`/NOLAUNCH`、`/NOSHORTCUTS`。若自动安装遇到路径编码问题，可先把安装包复制到纯英文路径再运行；安装后的程序可位于中文目录。

> v0.1.0 是首个桌面发行；v0.1.1 加入图形化首次配置向导；v0.1.2 加入备份恢复与受控 LAN；v0.2.0 改用 AGPL-3.0-or-later + 商业双许可；v0.3.x 优化助手/会话与回复排版；v0.4.0 加固 Funnel 门槛、双维度登录限速、安全回归与加密认证备份；v0.5.0 新增账户级 TOTP 两步验证、离线二维码绑定与一次性恢复码；v0.6.0 新增桌面启动器托管的图形化加密备份恢复；v0.6.1 优化手机 PWA 缓存优先启动、静态文本 gzip 与启动请求合并；v0.7.1 取消公网强制 TOTP、恢复便捷登录；保留持久化可信来源限速、恢复码 v2 与外部审阅指南。Windows 安装包仍未做代码签名、桌面可信自动更新；SQLite 字段级加密仍在后续安全路线中。

### 本地模型自动启动配置

默认不启动任何外部程序。需要自动拉起本地模型的电脑，把 [desktop/model-services.example.json](desktop/model-services.example.json) 复制到数据目录并命名为 `model-services.json`，按自己的模型修改 `name / command / args / cwd / healthUrl / healthJson`，将 `enabled` 改为 `true`。Windows 桌面版数据目录通常是安装目录同级 `data/` 或 `%APPDATA%\FufuLauncher\data`；也可用 `FUFU_DATA_DIR` 显式指定。

| 字段 | 说明 |
|---|---|
| `id` | `[A-Za-z0-9_.-]` 组成的服务标识，也用于日志文件名 |
| `enabled` | 仅显式为 `true`（省略也算启用）才参与；配置错误会明确报错 |
| `command`、`args` | 直接 `spawn` 的可执行文件与字符串参数数组；不经过 shell，不支持管道/通配符/重定向 |
| `cwd`、`env` | 可选工作目录与附加环境变量（自动合并当前环境） |
| `healthUrl` | 就绪判定 HTTP(S) 端点；必须 `2xx` |
| `healthJson`、`healthContains` | 可选。逐字段匹配 JSON 顶层值 / 要求响应包含指定文本，避免把别的服务误判成目标模型 |
| `healthHeaders` | 可选 GET 健康检查请求头（如某些 OpenAI 兼容服务需要本地 Bearer 令牌）；不写入日志 |
| `healthTimeoutMs`、`timeoutMs`、`startupPollMs` | 单次健康请求超时/总等待超时（最长 30 分钟）/轮询间隔；默认 1500 / 180000 / 750 ms |
| `stopWithApp` | 默认 `true`：仅停止本次启动器自己拉起且未复用外部实例的进程树；设为 `false` 可让模型在退出后继续运行 |

`start.ps1` 脚本启动时若发现同一配置，会先调用 `scripts/model-launch-cli.mjs ensure --data-dir <数据目录>`；脚本启动的模型不会由已退出的脚本自动回收。可用 `node scripts/model-launch-cli.mjs status --data-dir <目录>` 只读查看状态。主程序测试：`node tests/model-launcher.test.mjs` 使用真实子进程模拟冷启动、复用、异常退出、超时清理，不启动真实大模型；个人真机验证另行记录。

## 手机版：芙芙 Android APK（v0.2.0）

`android/` 是网页手机端的原生 Android WebView 封装，不复制或改写业务逻辑，不包含模型密钥或账户数据库；登录、邀请码、同步、版权与首次使用声明仍由电脑端芙芙提供。

- 启动图标、应用内标识与网页/PWA/Windows 图标全部来自同一张项目版权人提供的插画母图 `public/branding/fufu-mascot.jpg`。
- 首次启动进入深海军蓝连接页：输入 `https://…` 或局域网 `http://电脑IP:8787`，校验格式并保存；发布打包时可由 `--default-url=` 为该构建预置地址，通用源码不写死任何维护者域名。
- 顶部原生栏显示芙芙图标与品牌，提供“刷新”“服务器”设置；主区域承载网关手机网页，开启 JavaScript、DOM Storage、Cookie 持久化；禁用文件访问、混合内容与多窗口，仅允许同一主机在 WebView 内导航，外部链接交给系统浏览器。
- 主页面连接失败、TLS 证书错误时展示原生错误页与“重试 / 更换服务器”；不会忽略证书错误、不会绕过登录。返回键先回网页上一页；首页按返回只把 App 放入后台并保留登录态。
- 权限只有 `INTERNET` 与 `ACCESS_NETWORK_STATE`；允许 HTTP 仅用于用户同一局域网自托管地址；`allowBackup=false`。手机仍依赖电脑网关与网络，不是离线独立 AI。
- 包名 `ai.fufu.mobile`，应用名“芙芙”，版本 `0.2.0`（versionCode 3）；minSdk 26（Android 8.0+），targetSdk 34。发布 APK 使用项目自有的本地 PKCS12/RSA-3072 密钥做 v2+v3 签名；**私钥与口令不存入仓库**，请离线备份 `fufu-release.p12` 与口令，后续升级必须使用同一签名密钥。
- **配套自动更新（v0.1.1 起）**：见下节。曾手动安装 v0.1.0 的旧壳没有更新器，需要最后手动安装一次 v0.1.1；从此以后由电脑端发布的新版可直接在 App 内发现、下载并交由 Android 系统安装器升级。

从源码构建（Windows、JDK 17+、Android SDK Platform 36 与 Build-Tools 36.0.0；不需要 Gradle/Maven）：

```powershell
# 1) 首次生成个人签名密钥（示例；请自行保管 p12 与口令文件，不要提交）
keytool -genkeypair -keystore C:\keys\fufu-release.p12 -storetype PKCS12 -alias fufu -keyalg RSA -keysize 3072 -sigalg SHA256withRSA -validity 10000 -dname "CN=JJJJJJJJaz, OU=Fufu Mobile, O=Fufu, C=CN"

# 2) 从项目根目录构建（通用版不传 default-url；个人构建可预置自己的 HTTPS 入口）
node android\scripts\build-android.mjs --sdk=D:\APP\AndroidSdk --out=android\dist `
  --default-url=https://your-fufu.example.ts.net `
  --keystore=C:\keys\fufu-release.p12 --ks-pass-file=C:\keys\pass.txt
```

构建脚本直接调用 `aapt2`、`javac`、`d8`、`jar`、`zipalign`、`apksigner`，产物为 `Fufu-Mobile-0.2.0.apk` 与 `android-build-info.json`（含 SHA-256/大小/版本）。图标由 `python scripts/make_icons.py` 从母图重新生成。

### 手机 App 与电脑端配套自动更新

网页界面始终直接从电脑端加载，电脑端更新后手机刷新页面即同步。原生壳仅在 APK 本身变化时才需要升级：v0.1.1 起已内置检查/下载/校验/调起安装流程，但 **Android 允许用户确认安装，不允许普通 App 静默覆盖**。不会绕过系统签名校验，不申请 Root 或设备所有者。

1. **电脑端发布**：每次构建新版 APK 必须递增 `android/scripts/build-android.mjs` 的 `VERSION_CODE`（并建议提升 `VERSION`），用同一签名密钥构建。把 APK 发布到数据目录：

   ```powershell
   node scripts/publish-mobile-update.mjs --data-dir <芙芙数据目录> `
     --apk=<Fufu-Mobile-x.y.z.apk> --info=<android-build-info.json> --notes="本次更新说明"
   ```

   发布器校验真实 APK 大小与 SHA-256、拒绝降级、拒绝同 versionCode 不同哈希，原子写入 `<dataDir>/mobile-updates/fufu-mobile.apk` 与 `latest.json`；不需要重启电脑端。

2. **随 Windows 更新自动发布**：构建 Windows 安装包时可加 `--mobile-apk=<APK路径> --mobile-info=<android-build-info.json>`，把与这一版电脑端配套的 APK 内置到安装包的 `resources/app/mobile/`。新版桌面网关启动时若发现随包手机版本号高于数据目录现有版本，会自动复制并发布到 OTA 仓库；无需手动执行发布器。旧的 Windows 版本没有内置更新器时，用发布器或/和重新安装新版桌面端即可。

3. **电脑端接口**：`GET /api/mobile/update` 返回 `{ ok: true, serverVersion, update: { package, versionCode, versionName, apkSha256, apkSize, artifact, desktopVersion, notes, publishedAt, apkUrl: "/api/mobile/apk" } | null }`；`GET /api/mobile/apk` 返回 APK，带 `Content-Type: application/vnd.android.package-archive`、固定大小、`ETag` 与 `X-Fufu-Apk-Sha256`。两个接口不读取账户数据、无需登录，仅用于更新检查与下载。

4. **手机端检查**：v0.1.1 启动、恢复页面（包括首次连接服务器后）会静默 GET 客户端当前服务器的清单；旧电脑没有该接口或离线时忽略，不影响聊天。只有 `package=ai.fufu.mobile`、`versionCode > 当前安装版本`、大小与格式合法时才提示。可选择“立即更新 / 稍后（本次进程 30 分钟内不提醒）/ 忽略此版本（同一版本不再提示，更高版本仍提示）”。

5. **下载与完整性**：点“立即更新”后，App 从同一服务器的 `apkUrl` 以流式方式下载到私有缓存 `cache/updates/`，限制最大 100MB，核对精确字节数与 SHA-256；任何一项不符立即删除临时文件并提示，不安装。校验通过后由 App 私有、不可导出的 `UpdateFileProvider`（只读 `cache/updates`，拒绝目录穿越）通过临时 `content://` 授权交给系统安装器。安装前需要 `REQUEST_INSTALL_PACKAGES`，Android 会要求手动允许“安装未知应用”并再次确认安装。

6. **状态保留与失败回退**：使用同一签名密钥升级会保留 WebView 登录与数据；拒绝授权、取消安装、下载/校验失败或旧电脑无更新，都不影响当前版本继续使用。APK 更新是单向升级，不自动降级；若手机 App 版本高于旧电脑提供的版本，只保持现有版本不提示。

> 发布器与网关更新接口已通过自动测试；v0.1.1 APK 已编译、签名并通过清单/资源/嵌入代码检查。**真机上的“点更新 → 系统安装器确认 → 重启后版本号变化/登录保持”仍需安卓实机验证**；当前没有连接到电脑的安卓设备，测试记录只能是静态与电脑端端到端接口验证。

> **验证状态**：APK 已编译完成，`aapt2 dump badging/resources` 检查了包名、版本、标签、权限、默认地址与各密度启动图标，`apksigner verify` 通过 v2+v3 签名；**当前电脑没有连接安卓真机、也未启用可运行模拟器的硬件虚拟化，因此尚未完成真机安装/触控/WebView 实机运行验证**。首次安装需允许“安装未知来源应用”；部分厂商系统可能对自签应用显示风险提示。请在可信任网络/电脑上安装。

## 主要 API 概览

| 方法 | 路径 | 说明 |
|---|---|---|
| GET | `/api/ping` | 存活探测（仅 app/version/serverName/time） |
| POST | `/api/auth/register` | 用户名 + 密码 + 邀请码注册；自动登录并绑定设备 |
| POST | `/api/auth/login` | 用户名 + 密码登录；绑定当前设备并签发会话令牌 |
| POST | `/api/auth/logout` | 退出当前设备会话（需 Bearer） |
| GET | `/api/me` | 当前账户、设备、模型、能力（需 Bearer） |
| POST | `/api/account/password` | 修改自己的密码（当前密码 + 新密码） |
| GET/POST | `/api/account/invitations` | 管理员列出/生成本机邀请码 |
| DELETE | `/api/account/invitations/:code` | 管理员撤销未使用邀请码 |
| GET/POST | `/api/conversations` | 当前账户历史列表 / 新建对话 |
| GET/PATCH/DELETE | `/api/conversations/:id` | 按账户所有权读取/重命名切换模型/删除 |
| POST | `/api/chat` | SSE 流式聊天、重新生成、压缩进度与 usage |
| GET | `/api/admin/*` | 电脑控制台接口：仅本机 Host + `X-Admin-Token` |

管理接口包括 `overview`、`models`、`settings`、`invitations`、`accounts`、`devices`、`conversations`、`events`、`export`、`funnel`。

## 数据表（SQLite）

- `accounts`：`id, username, username_norm unique, password_hash(scrypt), role(admin/user), created_at, updated_at, last_login_at, password_changed_at, disabled_at`
- `invitations`：`code, created_at, expires_at, created_by_type, created_by_account_id, created_by_name, machine_id, used_at, used_by_account_id, revoked_at`
- `devices`：会话/设备记录 `id, name, token_hash(unique SHA-256), created_at, last_seen_at, revoked_at, account_id`
- `conversations`：`id, account_id, device_id(nullable, ON DELETE SET NULL), title, model_id, 时间戳 + summary/summary_until_id/summary_tokens/compressed_count/compression_* 用量`
- `messages`：对话消息全文、reasoning、用量、错误/中止状态；`conversation_id ON DELETE CASCADE`
- `events`：操作与用量审计日志

旧版无账户数据库启动时自动迁移：新增 `accounts/invitations` 与归属列；历史设备/对话不删除，归到默认管理员。旧版 `conversations.device_id NOT NULL` 重建为可空 `ON DELETE SET NULL`，以便删除设备不丢账户历史。

## 环境变量

| 变量 | 默认 | 说明 |
|---|---|---|
| `APP_HOST` | `127.0.0.1` | 网关监听地址；建议保持回环，用 Funnel 发布 |
| `APP_PORT` | `8787` | 网关端口 |
| `JINSHAN_DEFAULT_ADMIN_USERNAME` | `admin` | 通用发行版初始管理员用户名；**仅首次初始化前有效** |
| `JINSHAN_DEFAULT_ADMIN_PASSWORD` | `admin123456` | 初始管理员密码；请立即修改，或首次初始化前覆盖 |
| `INVITE_TTL_MINUTES` | `1440` | 邀请码默认有效期（分钟），API 可请求 5–43200 |
| `QWEN_API_KEY` | 空 | 默认模型 API Key 环境变量回退（名称保留兼容，可用于任意兼容服务） |
| `ADMIN_TOKEN` | 首次随机 | 可选指定控制台管理密钥；不设置则生成并 DPAPI 加密写入 `data/admin-token.txt` |
| `QWEN_TIMEOUT_MS` | `300000` | 单次主模型请求超时 ms |
| `JINSHAN_COMPRESS_TIMEOUT_MS` | `360000` | 摘要整理调用超时 ms（5000–1800000） |
| `PUBLIC_URL` | 空 | 固定对外手机访问地址（可选，也可在控制台设置） |
| `JINSHAN_DATA_DIR` | 版本目录/data | 数据目录（测试或自托管实例可自定义） |
| `JINSHAN_MACHINE_ID` | 系统 MachineGuid | 邀请码实例绑定种子（测试用覆盖；通常不设置） |
| `JINSHAN_DISABLE_TAILSCALE` | 未设置 | 设为 `1` 时禁用真实 Tailscale 探测/控制（测试用） |

## 测试与验证

所有自动化测试仅使用本地模拟上游与临时数据目录，不会读取/修改 `data/` 或真实模型凭据；浏览器测试需要本机 Chrome 或 Edge。

```powershell
Set-Location <解压后的 v0.9.0 目录>

# 后端、启动监督、手机 OTA、首次向导、备份、LAN、前端升级、安全加固、TOTP、图形化恢复、性能与 v0.7 边界 61 项：账户/邀请码/同步/权限/永久删除 12 + 基础 12 + 自动压缩 7 + DPAPI 3 + 模型自动启动监督 3 + 手机更新发布/下载接口 2 + 首次向导状态/API 2 + 备份恢复/保留策略 4 + LAN 1 + 前端升级 API 1 + 安全回归 4 + 备份加密/认证 2 + TOTP RFC/真实网关 2 + GUI 托管恢复 2 + 启动性能 1 + v0.7 公网实际状态/持久化限速/跨机兼容 3
node tests\accounts.test.mjs
node tests\relay.test.mjs
node tests\memory.test.mjs
node tests\dpapi.test.mjs
node tests\model-launcher.test.mjs
node tests\mobile-update.test.mjs
node tests\onboarding.test.mjs
node tests\backup.test.mjs
node tests\backup-encryption.test.mjs
node tests\lan.test.mjs
node tests\frontend-upgrade.test.mjs
node tests\security.test.mjs
node tests\totp.test.mjs
node tests\gui-restore.test.mjs
node tests\performance.test.mjs
node tests\boundary-v07.test.mjs

# 真实无头 Chrome 端到端 41 项（模拟上游，含首次引导跳过/既有模型保护/弱密码警告）
node tests\browser-check.mjs

# 全新临时实例真实改密 + 模型保存/测试 + DPAPI 不回显的向导专项 4 项
node tests\onboarding-browser.mjs

# v0.3 前端助手预设、会话搜索/置顶/重命名/归档、第三方隐私标签专项 5 项
node tests\frontend-upgrade-browser.mjs

# v0.5 TOTP 绑定二维码/恢复码/登录挑战/关闭综合专项 4 项
node tests\totp-browser.mjs

# v0.6.1 真实 Chrome 模拟6000ms延迟验证缓存外壳快速显示 1 项
node tests\performance-browser.mjs

# 可选：带演示数据的模拟环境体验（固定端口 18787，mock 上游）
node tests\demo-server.mjs
```

- 账户测试覆盖：默认管理员及哈希、用户名/邀请码注册校验、邀请码跨电脑实例拒绝/一次性/撤销/过期、普通账户无管理权限、同账户多设备完整历史同步、不同账户越权隔离、退出仅撤销当前设备、改密、电脑端改管理员用户名/重置密码/升降角色与最后管理员保护、删除设备保留历史、导出脱敏。
- 浏览器 E2E 覆盖：手机/电脑首次使用版权与 AGPL/商业双许可声明（含 GitHub 地址与已读记忆）、未登录门槛、手机端管理员邀请码、邀请码注册、手机管理员查看账户并二次确认删除普通账户（管理员行无删除入口）、聊天/流式/停止/刷新恢复、统计与压缩 UI、电脑端账户/设备/模型/对话/日志/设置/关于、修改管理员、电脑端校验用户名后永久删除第二管理员且最后管理员不可删、删除设备/日志/对话、导出、离线提示、无 JS/CSP 异常。
- 账户删除测试覆盖：未登录/普通用户越权拒绝；手机管理员不能删自己或其他管理员；电脑端可删管理员但禁止删除最后可用管理员；被删账户旧令牌立即 401、密码登录失败；设备、对话、消息、私有日志级联清理；未使用邀请码删除、历史邀请码去关联；其他账户不受影响；重复/不存在返回 404。
- 模型启动监督测试覆盖：无配置不启动/禁用忽略/非法配置明确报错；真实子进程冷启动等待健康端点；已运行复用；退出仅关闭自己拉起的进程；进程提前退出、可执行文件缺失、等待超时均返回原因并清理子进程。
- 手机更新发布/接口测试覆盖：真实大小与 SHA-256 校验；未签名/坏哈希/大小不符拒绝；降级与同版本不同包拒绝；幂等重发；更新替换；桌面随包自动发布只升不降；清单损坏/未发布时安全降级为暂无更新；下载字节/长度/类型/ETag/SHA 响应头正确。
- 首次向导测试覆盖：全新状态未完成、旧配置自动迁移视为已完成、完成状态跨重启持久化且幂等；默认管理员初始密码待办识别、真实改密后待办消失；四个固定回环模型服务探测不接收任意 URL；真实 Chrome 中确认声明后自动弹出、确认不一致被拦截且输入保留、旧密码失效/新密码可登录、占位模型替换、模型连接成功、API Key 不回显且磁盘无明文、总结清单与重开行为；向导按钮/表单/手机引导无 CSP/脚本错误。
- 备份恢复测试覆盖：在线一致性归档/下载/哈希/manifest、无管理令牌明文；损坏归档、未确认、运行中恢复均拒绝且不改数据；离线恢复成功并验证 pre-restore 可回滚旧损数据；升级前自动快照只在不同版本触发、同版本重启幂等、失败阻止迁移。CI：`.github/workflows/ci.yml` 在 push/PR/manual 时运行后端/向导/备份/OTA、Windows DPAPI/模型监督、真实 Chrome 两个 E2E 三组 job，只读权限且不需要任何密钥。
- DPAPI 相关测试仅能在 Windows 当前用户下运行；加解密只能在本机同一用户生效。
- Android APK v0.1.1 已完成编译、资源/签名/哈希与自动更新代码嵌入静态验证；电脑端发布/下载接口已验证。尚未做真机安装、应用内更新到系统安装器的完整流程、Android System WebView 版本兼容、触控/键盘/深色模式或 Funnel 蜂窝网络实测。
- 真实模型质量、速度与长上下文表现取决于你接入的服务和硬件，本项目不附带也不承诺特定模型/供应商结果。

## 已知边界与路线

- 已包含本地一致性备份/下载/离线恢复（v0.1.2 起）及默认加密认证备份（v0.4.0 起）；仍不支持从 JSON 导出文件重新导入，JSON 导出为单向只读副本。v0.6.0 起桌面启动器托管的网关提供图形化在线恢复；外部脚本实例仍须退出后用命令行恢复。恢复使用本地备份目录中的归档，下载到其他电脑的口令备份需先放入新数据目录的 backups/ 才会出现在列表（尚无浏览器文件上传恢复界面）。
- 不做并发排队/配额、账户自助删除界面、云端中转、复杂计费、多租户隔离。
- 手机优先使用网页/PWA；Android WebView APK v0.1.1 已构建并内置用户确认式应用更新（依赖电脑网关，非本地推理 App），尚无 iOS IPA、离线模型、推送通知/后台常驻服务；待真机验证后再扩大分发。
- Windows 桌面版 v0.9.0 已实现基础托盘/自启/阻止睡眠/本地模型自动启动/安装包与卸载器，以及控制台图形化首次配置向导（管理员安全、常见本机服务发现与模型配置测试、手机入口引导/二维码）；v0.4.0 已实现备份 AES-256-GCM 加密认证。后续可扩展：代码签名、桌面可信自动更新、SQLite 字段级加密、图形化模型自动启动编辑器、备份文件上传导入、内置模型下载器、更多模型适配等。

## 许可证

自 **v0.2.0** 起，代码采用 **GNU AGPL v3.0 或更高版本（AGPL-3.0-or-later）**，并同时提供独立的商业许可。版权归 GitHub 账号 **JJJJJJJJaz** 所有。v0.1.2 及更早版本仍按其当时附带的旧许可提供，不会被追溯更改；升级到 v0.2.0 不会撤销任何人都已取得的旧版权利。

- **开源使用**：个人、公司、SaaS 与商业项目都可按 AGPL 使用、研究、修改、分发，无需向作者付费。分发修改版须保留声明并提供对应源代码；通过网络向用户提供修改后的版本时，须按 AGPL 第 13 条向这些用户提供获取对应源代码的方式。
- **商业双许可**：无法履行 AGPL 的闭源集成、专有商业发行等用途，必须事先取得作者书面商业许可，详见 [COMMERCIAL-LICENSE.md](COMMERCIAL-LICENSE.md)。AGPL 本身并不禁止商业使用。
- **贡献**：推荐使用 `git commit -s` 的 DCO 署名并同意 [CLA.md](CLA.md)，以便贡献同时用于 AGPL 与商业双许可；流程见 [CONTRIBUTING.md](CONTRIBUTING.md)。
- 不得删除、隐藏或绕过版权/许可声明；第三方随附文件（如 `public/vendor/qrcode.mjs`）保留各自许可。
- 完整 AGPL 官方文本与项目声明以 [LICENSE](LICENSE) 为准；官方 GitHub：https://github.com/JJJJJJJJaz ，仓库：https://github.com/JJJJJJJJaz/fufu-local-ai 。
- AGPL 不授予作者名称、标识、第三方角色/插画、商标或官方背书权。Tailscale 为独立第三方服务，与本项目无隶属关系。本说明不构成法律意见，商业授权交易请自行取得专业法律意见。
