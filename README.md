# 芙芙 Fufu v0.12.2 · 安全与稳定性补丁

个人／家庭自托管本地 AI 主机。先读 [适用边界](docs/POSITIONING.md)，升级前保留加密备份。

**v0.12.1 用户建议尽快升级**：修正单实例锁获取过晚的数据一致性风险；加入经验证的 proper-lockfile 原子目录租约，在任何配置／备份／SQLite操作前抢锁，构造异常立即释放。

本版还包括：job owner 租约续租与失主 watchdog（schema5）；摘要 memory_revision CAS、慢请求并发生成专项测试（schema6）；多行 textarea 摘要编辑弹层与字符计数、撤销草稿、未保存确认；更安全摘要规约、SBOM生成器、短时soak采样器、TypeScript摘要模块checkJs基线与CI typecheck；Windows/Docker生产依赖安装。

仍未完成：后台异步预压缩、逐成员额度UI、全仓严格类型检查、独立负载器长期soak、签名／漏洞扫描等，详见 RELEASE_NOTES，不夸大证据。

## 下载附件（v0.12.2）

| 文件 | 平台 |
|---|---|
| `Fufu-Setup-0.12.2.exe` | Windows 桌面安装包（含运行时锁依赖） |
| `Fufu-Host-0.12.2-source.tar.gz` | Linux／Docker 主机源码包（含 package-lock/scripts/docs） |
| `Fufu-Mobile-0.3.4.apk` | Android 壳未改，无需重装 |
| `SHA256SUMS.txt` | SHA-256 校验 |

发布：https://github.com/JJJJJJJJaz/fufu-local-ai/releases/tag/v0.12.2