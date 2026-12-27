# 芙芙 Fufu v0.12.3 · 一致性补丁与可选后台摘要预整理

个人／家庭自托管本地 AI 主机。请先读 [适用边界](docs/POSITIONING.md)，升级前保留加密备份。

- 最终化 owner fencing、失租取消、DELETE摘要expectedRevision、心跳参数联动、定时器延后等一致性修复。
- 可选后台空闲预整理默认关闭：`FUFU_BACKGROUND_COMPRESS=1`、`FUFU_IDLE_SUMMARY_DELAY_MS`。新主请求让路/时钟revision CAS/失败静默有集成测试；仍非复杂滞回、不持久续跑，真实Qwen GPU竞争未测。
- 上游首token前默认重试一次与退避，永久错误不重试；成员额度边缘动态收紧maxTokens；HTTP显式超时。
- 仍未做：逐成员额度UI、全仓严格类型检查、完整传递依赖与二进制SBOM/漏洞扫描/CodeQL、长时间独立负载器、密钥轮换、签名、可信自动更新等。详见 RELEASE_NOTES。

## 下载附件（v0.12.3）

| 文件 | 平台 |
|---|---|
| `Fufu-Setup-0.12.3.exe` | Windows 桌面安装包（含锁依赖） |
| `Fufu-Host-0.12.3-source.tar.gz` | Linux／Docker 主机源码包（含 package-lock/scripts/docs） |
| `Fufu-Mobile-0.3.4.apk` | Android 壳未改，无需重装 |
| `SHA256SUMS.txt` | SHA-256 校验 |

发布：https://github.com/JJJJJJJJaz/fufu-local-ai/releases/tag/v0.12.3