# 芙芙安全实现审阅指南（v0.7.0）

这是一份给外部安全研究者的**阅读地图与验证入口**，不是第三方审计报告。维护者欢迎针对下列边界提交私密漏洞报告；请勿用真实用户数据、生产密钥或未授权系统做测试。

## 范围与不在范围

优先审阅：

- TOTP / 恢复码：[src/totp.mjs](src/totp.mjs)、`server.mjs` 中 `verifySecondFactor`、`/api/auth/login`、`/api/account/totp/*`、[tests/totp.test.mjs](tests/totp.test.mjs)、[tests/totp-browser.mjs](tests/totp-browser.mjs)。
- 加密备份与跨机恢复：[src/backup.mjs](src/backup.mjs)、[scripts/fufu-restore.mjs](scripts/fufu-restore.mjs)、[tests/backup.test.mjs](tests/backup.test.mjs)、[tests/backup-encryption.test.mjs](tests/backup-encryption.test.mjs)、[tests/gui-restore.test.mjs](tests/gui-restore.test.mjs)。
- 桌面托管恢复与重启：[server.mjs](server.mjs) 的 `performManagedRestore` 调用点、[desktop/main.cjs](desktop/main.cjs) 的 `FUFU_MANAGED_RESTORE`、退出码 42 与 `recoverGatewayAfterRestore`。
- 公网/限速/认证边界：`server.mjs` 的 `probeTailscale`、`publicFunnelActive`、`authSession`、`rateSource`、`recordFailure`、`consumeBucket`；[src/store.mjs](src/store.mjs) `rate_limits`、[tests/security.test.mjs](tests/security.test.mjs)、[tests/boundary-v07.test.mjs](tests/boundary-v07.test.mjs)。
- 浏览器输出与 CSP：[public/markdown.js](public/markdown.js)、`server.mjs` 的 CSP/`sendFile`、浏览器 E2E。
- 更新供应链设计（尚无实现）：[AUTO_UPDATE_THREAT_MODEL.md](docs/AUTO_UPDATE_THREAT_MODEL.md)。

不在本版范围：Windows Authenticode 签名/可信自动更新、SQLite 字段级加密、HttpOnly refresh token、Linux 服务端正式支持、Android 原生代码全量审计、角色插画/商标授权法律意见。

## 高价值不变量（审阅时请尝试打破）

### TOTP 与恢复码

1. TOTP 为 RFC 6238 HMAC-SHA1、6 位、30 秒、±1 时间窗；`last_counter` 仅允许严格更大的 counter，防同码重放。
2. 验证器密钥仅以 DPAPI(CurrentUser) 密文存账户列，API 只在 setup 时返回一次明文；任意客户端 systemPrompt/秘密不应泄露它。
3. 恢复码 v2：CSPRNG 20 字符、字母表 32 → 约 100 位熵，5 组显示。存储为带域分隔 HMAC-SHA256，pepper 随机 256 位、由 DPAPI 保护存 `data/recovery-pepper.dpapi`，不进 DB/备份/日志。旧版 12 字符/60 位快速 SHA-256 哈希仅兼容一次消费，账户状态会返回 `legacy`，用户应旋转。
4. 只有密码正确且（若已启用）第二因素通过后才创建设备与令牌；缺验证码是挑战，不签发 token。失败计入持久化桶；成功不消耗失败额度。
5. 轮换/关闭同时要求当前密码和有效 TOTP 或未用恢复码；轮换后旧恢复码立即失效。管理员密码重置清 TOTP、恢复码并撤销旧会话，是设计内恢复通道。
6. 已登录 Bearer 在启用后不自动撤销；不要在威胁模型中假设启用 TOTP 会踢掉已窃取会话。

### Funnel 实际状态强制

- 网关每次手机 API 鉴权检查 Tailscale 实际 `funnelActive`（最多约1秒缓存）；管理员账户未启用 TOTP 时，公有 Funnel 激活会拒绝现有 Bearer 与新密码登录，即使管理员绕过应用用 `tailscale funnel` CLI 开启。
- `/api/admin/funnel enable` 需非默认管理员密码、全部可用管理员 TOTP、显式风险确认；本机桌面控制台使用独立管理密钥与本机 Host/真实对端限制，保持可用来关闭 Funnel 或重置密码。
- 本版策略强制的是**管理员** TOTP；普通用户默认不强制，公网不应被视为对所有账户都有多因素。不得将手机 App 原生外壳或其他管理员 API 视为已做 TOTP。
- Funnel 流量经本机 Tailscale daemon 时 socket peer 可能是回环；`rateSource` 仅对回环 peer 解析 `X-Forwarded-For`，从右向左取第一个非回环合法 IP，忽略左侧客户端可伪造项。LAN/直连 peer 忽略该头。需要在真实 Funnel/Tailscale 版本上验证其 XFF 追加语义；若代理不追加真实来源，该假设需重新评审。

### 限速

- SQLite `rate_limits(key,count,reset_at)` 跨重启累计；键为实例域+scope+值的 SHA-256，DB 不存原始用户名/IP。
- 登录前先 peek 账号桶12与来源桶60；只有失败（含 TOTP 缺失/错误）记录。成功登录清账号桶，不清来源桶。返回带剩余秒数的429。
- 注册每次调用消耗来源桶20/10分钟；TOTP setup/enable/disable/rotate 每次消耗账户桶10/5分钟。若发现并发绕过、桶填充拒绝服务或未覆盖的认证路径请报告。

### 备份容器、认证与恢复

1. 新备份 schema 2 必须加密且认证。容器 `FUFUBAK1` + mode + salt + IV + AES-256-GCM 密文/tag；header 为 AAD。机器模式密钥随机 256 位、DPAPI 工作密钥文件 `backup-key.dpapi`；口令模式 scrypt(N=32768,r=8,p=1,SHA-256)+16字节随机 salt。口令至少8字符，建议独立强口令。
2. `inspectBackup` 解密/认证后检查白名单、manifest、大小、哈希；旧明文 v1 只读兼容。新备份不得回退明文。
3. `restoreBackup` 要求 confirm，确认锁/活跃 DB、创建加密 pre-restore，再原子替换/失败回滚。GUI 仅托管网关可用：先认证再停机，经 `performManagedRestore` 关闭 HTTP/SQLite/lock 后恢复；失败保留/回滚原数据并写脱敏报告，退出码42只触发启动器自有子进程重启。
4. 跨电脑关键限制：模型 API Key 与 TOTP 密钥是旧 Windows 用户 DPAPI 密文；机器模式密钥不随归档走。口令备份可携带密文但新用户不能解密 TOTP/模型密钥。`inspectRestoredCompatibility` 只读报告 `totpAccountsNeedingReset`，**不会静默关闭 MFA**；需新电脑本机管理员重置账户密码后重绑 TOTP、重填模型 Key。已有自动化覆盖了跨目录/模拟不可解密密文，但尚未在真实第二台 Windows 机器/第二 Windows 用户完成全流程演练，这是下一步独立验收项。

## 复现与证据

在 Windows x64、Node 26 本地（CI 用 Node24）运行；测试使用临时数据与模拟上游，不接触个人实例：

```powershell
node tests/totp.test.mjs
node tests/security.test.mjs
node tests/boundary-v07.test.mjs
node tests/backup.test.mjs
node tests/backup-encryption.test.mjs
node tests/gui-restore.test.mjs
node tests/performance.test.mjs
# 真实浏览器（需本机 Chrome/Edge）：
node tests/totp-browser.mjs
node tests/gui-restore.test.mjs
```

证据入口：GitHub Actions（push 可见运行历史）、各 Release 的 `SHA256SUMS.txt`、[SECURITY.md](SECURITY.md)、[docs/THREAT_MODEL.md](docs/THREAT_MODEL.md)、[docs/SUPPORT_MATRIX.md](docs/SUPPORT_MATRIX.md)。v0.7.0 记录后端测试数与浏览器数见 RELEASE_NOTES；托管 CI 通过只表示这些自动化检查通过，不等于独立渗透测试。

## 报告方式

按 [SECURITY.md](SECURITY.md) 私密报告，提供最小复现、影响版本、攻击者前提与建议修复。不要包含真实密钥、聊天内容、恢复码、会话令牌或备份口令。维护者不会把本指南或自动化测试描述为第三方认证。
