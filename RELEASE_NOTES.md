# 芙芙 Fufu v0.4.0 · 安全与可信补丁：收紧公网门槛、限速与加密认证备份

本版冻结普通功能扩张，集中修补第一轮安全与可靠性问题。Windows 桌面/网关/前端升级到 **0.4.0**；Android 原生壳保持 **0.2.0（versionCode 3）**，电脑更新后在手机刷新即可加载新控制台与后端防护。

## 安全加固

- **Funnel 默认密码硬门槛**：默认管理员仍使用公开初始密码时，服务端拒绝开启公网 Funnel（HTTP 403 `default_admin_password_required`），即使请求带正确管理密钥与风险确认。控制台禁用开启按钮并说明原因；开启前还有高风险二次确认，界面标注“高风险”，推荐更私密的受控网络使用。
- **登录限速双维度**：规范化账号桶 12 次/5 分钟 + 真实 socket 来源桶 60 次/5 分钟，注册保持独立来源桶。忽略用户名大小写/空白/全角变体拆桶，阻止单 IP 遍历用户名；不读取客户端 `X-Forwarded-For`。这是单进程尽力防护，重启清零。
- **安全回归**：新增 17 类 Markdown 恶意载荷（原始 HTML、SVG onload、事件属性、`javascript:`/`data:`/`vbscript:`、属性逃逸、代码围栏闭合、表单等）、CSP 禁止 inline/eval、管理 API 无令牌/错误令牌/假 Cookie 拒绝、Funnel 初始密码拒绝与双维度限速测试。
- **备份默认加密并认证完整性**：新备份 schema 2 使用 **AES-256-GCM** 加密认证完整归档；文件名保留历史 `.tar.gz` 后缀但内容为 `FUFUBAK1` 加密容器，下载类型改为 `application/octet-stream`。
  - **本机模式（留空口令）**：随机 256 位工作密钥由 Windows DPAPI(CurrentUser) 保存到数据目录 `backup-key.dpapi`，密钥不进入归档；自动快照/恢复前快照同用此模式，只能原电脑同一 Windows 用户恢复。
  - **口令模式（可选）**：控制台“本机数据与备份”输入一次性口令，使用 scrypt(N=32768,r=8,p=1,SHA-256) + 随机 salt 派生密钥，不保存不回显，可跨电脑离线恢复；至少 8 字符，建议 12 位以上并独立保管。
  - GCM 认证头、密文与 tag，任何位篡改、截断、错误口令或跨电脑错配本机密钥均拒绝；认证失败不会写入/替换目标数据。恢复前先自动生成加密 `pre-restore-*`，已有失败回滚逻辑保留。
  - 旧版明文 v1 备份仍可兼容读取；**新备份不再生成明文**。旧明文备份本身仍含敏感内容，建议删除或重新备份。
- **安全文档**：新增 `SECURITY.md`、`docs/THREAT_MODEL.md`、`docs/SUPPORT_MATRIX.md`；修正 README/PROJECT 过时版本、“不包含备份”等矛盾，明确当前能力与剩余边界。

## 重要边界：本版尚未完成

- Windows Authenticode 代码签名与桌面可信自动更新尚未实现；仍需只从官方 Release 下载并核对 SHA-256。
- **TOTP 两步验证尚未实现**；公网 Funnel 只建议在强管理员密码下临时/可信自用，不应视为已有多因素保护。
- SQLite 聊天正文/摘要仍是明文，尚未字段级加密；建议使用 BitLocker/受控 Windows 账户。
- 图形化 GUI 恢复尚未实现；口令备份仍需退出芙芙后设置 `FUFU_BACKUP_PASSPHRASE` 并用 `scripts/fufu-restore.mjs` 离线恢复。
- 未进行第三方安全审计或正式法律审查；本版是工程加固，不宣称绝对安全或合规认证。

## 下载与验证

- `Fufu-Setup-0.4.0.exe`：Windows 10/11 x64 通用安装包，内置 Android 0.2.0 APK。
- `Fufu-Mobile-0.2.0.apk`：与 v0.3.x 相同通用壳。
- `SHA256SUMS.txt`：全部附件 SHA-256。
- 后端/监督/OTA/向导/备份/LAN/前端 API/安全/加密备份共 **53 项通过**；真实浏览器主流程 41 + 向导 4 + 前端升级 5，共 **50 项通过**。
- 许可继续为 GNU AGPL-3.0-or-later + 商业双许可；详见 LICENSE、COMMERCIAL-LICENSE.md、CLA.md、CONTRIBUTING.md。
