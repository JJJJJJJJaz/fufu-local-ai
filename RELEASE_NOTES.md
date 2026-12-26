# 芙芙 Fufu v0.7.0 · 安全边界加固：公网实际状态强制管理员 TOTP、持久化限速、恢复码 v2 与外部审阅指南

本版不新增聊天功能，针对上一轮审阅继续收紧可绕过边界并补充外部审阅材料。Windows 桌面/网关/前端升级到 **0.7.0**；Android 原生壳保持 **0.2.0（versionCode 3）**，手机在线刷新一次即可使用新前端/服务端规则。

## 1. Funnel 实际状态强制管理员 MFA

- 不再只检查“点击开启 Funnel”的 API。网关在手机/网页 `authSession` 与登录时读取实际 Tailscale Funnel 状态（最多约1秒缓存，`JINSHAN_DISABLE_TAILSCALE=1` 测试禁用）。
- 只要有 Funnel 实际激活，管理员账户未启用 TOTP 时：现有 Bearer 的后续 API 拒绝；正确密码的新登录也返回 `403 public_funnel_totp_required`。即使管理员用外部 `tailscale funnel` CLI 绕过应用按钮也生效。
- 应用内 `POST /api/admin/funnel enable` 在明确风险确认之外，要求所有可用管理员已启用 TOTP；控制台禁用开启按钮并显示未绑定管理员数量。
- **本机电脑控制台**使用独立管理密钥且仅本机 Host/对端，保持可用：管理员可关闭 Funnel、重置密码（清除 TOTP、撤销旧会话）后重新绑定恢复。不要把本机控制台也算作手机 MFA 保护路径。
- 普通用户仍可选 TOTP；本版没有声称公网对所有普通账户强制 MFA。TOTP 启用不会撤销已存在的管理员会话，但一旦 Funnel 激活，无 TOTP 管理员的现有会话会被实际状态检查拒绝。

## 2. 登录限速持久化 + 可信本地反代来源

- SQLite 新表 `rate_limits(key,count,reset_at)` 保存限速，键是带实例域/scope/值的 SHA-256，不含原始 IP/用户名；网关重启不会清零。
- 登录先检查但不消耗额度；仅失败计数（错误密码、禁用账户、缺/错 TOTP、恢复码错误）；成功后清账号失败桶、不消耗失败额度，避免正常登录或恶意失败轻易锁死。
- 账号失败桶：12次/5分钟；来源失败桶：60次/5分钟。注册每次消耗来源桶20/10分钟；TOTP setup/enable/disable/rotate 每次消耗账户桶10/5分钟并持久化。
- 来源：非回环直连只信真实 socket 对端并忽略 XFF。只有 socket peer 是本机回环（预期本机 Tailscale daemon 反代）才解析 `X-Forwarded-For`：取最右侧合法非回环 IP（代理追加的真实客户端），不采信客户端伪造的左侧项；LAN/其他直连不能借 XFF 换桶。此假设需真实 Tailscale 版本的 XFF 追加语义；已在审阅指南列为需实网复核。
- 错误响应 `auth_rate_limited` 提供剩余秒数提示；进程内桶已替换，无双重计数。

## 3. 恢复码 v2

- 新生成/轮换的恢复码：CSPRNG，20字符（5组4位）的32字符字母表，约 **100位熵**（旧版60位）。
- 存储只保留带域 HMAC-SHA256（`hmac-sha256:v1:…`）；随机256位 pepper 使用 DPAPI(CurrentUser) 存于 `data/recovery-pepper.dpapi`，不在数据库、备份归档或日志。数据库泄漏但未取得 DPAPI 上下文时不能离线验证猜测。
- 旧版 12 字符/60位快速 SHA-256 哈希仍可兼容一次性验证，便于 v0.5/v0.6 已绑定用户过渡；`GET /api/account/totp` 返回 `recoveryFormat: v2|legacy|mixed|none`，建议旧用户立即重新生成恢复码。新生成绝不回退旧格式。
- pepper 与机器备份工作密钥一样是机器本地秘密：跨电脑口令恢复时不要预期旧恢复码仍可验证；旧 TOTP/恢复码都应在重置后重新绑定生成。

## 4. 跨电脑恢复兼容性与审阅材料

- `restoreBackup` 新增只读 `compatibility.totpAccountsNeedingReset`：恢复后的启用 TOTP 账户若其旧 DPAPI 密文无法在当前 Windows 用户解密，**不会静默关闭 MFA**；离线 CLI、GUI 恢复报告与控制台会提示这些账户需由新电脑本机管理员重置密码（撤旧会话并清 TOTP）后重新绑定，模型 API Key 仍需重填。无 TOTP 或同用户可解时报告为空。
- 新增 [SECURITY_REVIEW_GUIDE.md](SECURITY_REVIEW_GUIDE.md)：高价值安全不变量、攻击面、关键文件、复现命令和未决风险，面向外部研究者。
- 新增 [docs/AUTO_UPDATE_THREAT_MODEL.md](docs/AUTO_UPDATE_THREAT_MODEL.md)：Windows Authenticode 与可信自动更新的设计前威胁模型、密钥分离、重放/降级/回滚与上线门槛。**仅是设计文档，签名与自动更新尚未实现。**

## 验证结果

- 后端/集成/性能/安全合计 **61 项通过**。新增 `tests/boundary-v07.test.mjs` 3项：
  - 实际 Funnel 状态：私有网络中取得的旧会话在模拟外部 CLI 激活后 `/api/me` 403；新密码登录403；本机管理 API 仍可读取概览并看到待绑定管理员；关闭公网后绑定 TOTP，再激活 Funnel 时旧会话与密码+TOTP 登录正常。
  - 限速：12次失败后锁定，关闭并重建同数据目录网关后仍429；15次成功登录不消耗失败额度；数据库键均为哈希。
  - 模拟不可解旧 DPAPI TOTP 密文只报告账户，不清除/关闭 MFA；旧数据库无 TOTP 列返回空。
- `tests/totp.test.mjs` 更新为验证 v2 格式/100位随机码/HMAC pepper/不同 pepper 不通过/旧 v1 兼容一次；真实网关确认新恢复码只存 `hmac-sha256:v1:`、pepper 文件由 DPAPI 保护，轮换/恢复码登录/关闭/管理员重置继续通过。
- `tests/security.test.mjs` 更新：账号变体桶；重启前12失败、直连来源到第61次拒绝；回环可信反代右侧真实 IP 独立计桶，左侧伪造不换桶，另一真实客户端不共享来源桶；数据库无原始 IP/用户名。
- 四套真实浏览器/性能套件 **55 项通过**（41主流程+4向导+5前端升级+4TOTP+1性能）。
- 托管 CI 使用 Node24 Windows；真实第二台电脑/第二 Windows 用户手工恢复演练、外部安全审计、证书采集/签名与自动更新仍未完成，不把本版测试称为第三方审计。

## 下载

| 文件 | 说明 |
|---|---|
| `Fufu-Setup-0.7.0.exe` | Windows 10/11 x64 通用安装包；含 v0.7 安全边界、审阅指南与自动更新威胁模型，内置 Android 0.2.0 APK |
| `Fufu-Mobile-0.2.0.apk` | 与 v0.3.x–v0.6.1 相同通用手机壳，无需重装 |
| `SHA256SUMS.txt` | 全部附件 SHA-256 |

前序功能保持：TOTP、DPAPI 保护的随机工作密钥备份 AES-256-GCM 加密认证、桌面托管图形化恢复、手机缓存优先启动/gzip。Windows 安装包仍未 Authenticode 签名；SQLite 字段级静态加密、HttpOnly 令牌迁移、增量同步仍未完成。许可 GNU AGPL-3.0-or-later + 商业双许可。
