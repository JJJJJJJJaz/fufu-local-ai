# 芙芙 Fufu v0.12.1

个人／家庭自托管本地 AI 主机。请先读 [适用边界](docs/POSITIONING.md)：推荐 Windows 本机、家庭 LAN、私有 Tailscale；不支持公开多租户、团队 RBAC 或高并发 SLA。升级前请保留加密备份。

## v0.12.1 要点

- 成员只增用量账本、输出+上下文预留、失败估算与估算部分标记；普通成员模型白名单自动切换、每日用量/并发软护栏（环境配置，管理员豁免；不是硬计费）。
- 摘要 JSON 不可信历史隔离、真实 Qwen 五类红队初测4/5发现复述载荷后强化提示词复测5/5；单模型定向评估不是安全认证。仍同步压缩。
- 摘要查看、编辑、清除（原消息保留，清除后阈值到达再重建）；审计不存摘要正文。
- 增量快照游标、自适应轮询、修复手动登录后快照恢复不触发及重复完成提示。
- 删除会话/成员先取消活跃生成再事务零残留；终态去重存储；未来schema拒开且不覆盖；单实例排他锁与崩溃陈旧锁回收。
- 可选 `scripts/eval-compression.mjs`、`scripts/bench-gateway.mjs`；真实Colab Linux、GitHub Actions结果与未做项详见 RELEASE_NOTES。

## 下载附件（v0.12.1）

| 文件 | 平台 |
|---|---|
| `Fufu-Setup-0.12.1.exe` | Windows 桌面安装包 |
| `Fufu-Host-0.12.1-source.tar.gz` | Linux／Docker 主机源码包（含 scripts/docs） |
| `Fufu-Mobile-0.3.4.apk` | Android壳未改，无需重装 |
| `SHA256SUMS.txt` | SHA-256 校验 |

发布：https://github.com/JJJJJJJJaz/fufu-local-ai/releases/tag/v0.12.1

文档漂移由发布检查纠正；验证边界见 RELEASE_NOTES。个人实例健康与版本以实际启动验证为准。