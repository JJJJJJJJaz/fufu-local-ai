# 芙芙 Fufu v0.12.0

个人／家庭自托管本地 AI 主机。请先阅读 [适用边界](docs/POSITIONING.md)：推荐 Windows 本机、家庭 LAN、私有 Tailscale；不支持公开多租户、团队 RBAC 或高并发 SLA。

## v0.12.0 要点

- 摘要输入 JSON 不可信历史隔离、真实本地 Qwen 两案例评估通过（单模型一次评估，不是安全认证）。
- 普通成员统一环境策略：`FUFU_MEMBER_MODELS`、`FUFU_MEMBER_DAILY_TOKEN_LIMIT`、`FUFU_MEMBER_CONCURRENCY`；管理员豁免，未配置保持原行为。
- `scripts/eval-compression.mjs` 可选真实模型评估；`scripts/bench-gateway.mjs` 可复现回环mock短基准。
- 自动压缩已有开关与失败回退；尚无管理员逐成员额度/白名单 UI 或摘要清除新 UI。
- v0.11.2：增量任务块、终态去重清理、原子输入、快照恢复前端、外层finally异常收尾、有限停机。

## 下载附件（v0.12.0）

| 文件 | 平台 |
|---|---|
| `Fufu-Setup-0.12.0.exe` | Windows 桌面安装包 |
| `Fufu-Host-0.12.0-source.tar.gz` | Linux／Docker 主机源码构建包，含 scripts/docs |
| `Fufu-Mobile-0.3.4.apk` | Android 壳未改，无需重装 |
| `SHA256SUMS.txt` | 发布校验 |

发布：https://github.com/JJJJJJJJaz/fufu-local-ai/releases/tag/v0.12.0

详细改动与验证边界见 RELEASE_NOTES.md；个人实例健康与版本以实际启动验证为准。