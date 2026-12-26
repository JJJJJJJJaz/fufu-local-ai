# 支持矩阵（v0.6.1）

| 范围 | 状态 | 验证/边界 |
|---|---|---|
| Windows 10/11 x64 桌面与安装器 | 正式支持目标 | 本地 Windows 构建与回归；v0.6.1 安装包未做 Authenticode；无桌面自动更新 |
| Node 网关，Windows | 已测试 | 本机 Node 26；CI Node 24；项目 engines >=22.5，其他版本未完整矩阵 |
| Node 网关，Linux | 未正式支持 | 备份 DPAPI 替换/远端模型能力等未做 Linux 发布验证；CI 尚未覆盖 |
| 手机网页/PWA 现代 Android Chrome/WebView | 支持目标 | 390×844 移动仿真 + 真实 Chrome CDP 回归；非全部机型矩阵 |
| 通用 Android APK 0.2.0（code 3） | 已签名静态验证 | 与桌面 0.6.1 兼容；无真机全流程验收；iOS 未支持 |
| 桌面控制台 | 支持 | 仅本机回环 + Host/真实对端限制 + 独立管理密钥 |
| 本地 Tailscale Funnel | 高风险可选 | 需强管理员密码、明确风险确认；可配合账户 TOTP（非强制）；非默认推荐长期暴露 |
| 受控 LAN | 可选、默认关闭 | 单一私有 IPv4，强管理员密码；明文 HTTP，仅可信网络 |
| 加密备份/离线恢复 | 已测试 | 机器 DPAPI 密钥同机恢复；口令 scrypt+GCM 跨机；兼容旧明文读取；桌面托管网关支持图形化恢复（先验证→关闭→自动加密 pre-restore→原子替换/回滚→重启），外部脚本网关仍需离线 CLI；无 GUI 上传归档 |
| SQLite 字段级加密 | 未实现 | 聊天仍明文位于本机数据库，建议 BitLocker/受控系统账户 |
| Windows 代码签名与可信自动更新 | 未实现 | 当前仅 SHA-256 与 GitHub HTTPS；不要视为可验证发布者身份的自动更新 |
| TOTP 两步验证 | 已实现、可选 | 手机设置中绑定验证器；DPAPI 密钥、10 个一次性恢复码、防重放、真实 Chrome 全流程。不是强制公网策略；管理员重置密码清除 TOTP |

发现安全问题请按 [SECURITY.md](../SECURITY.md) 私密报告。
