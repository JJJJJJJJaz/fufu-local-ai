# 芙芙 Fufu v0.12.2 · 安全与稳定性补丁

Windows／网关／前端 **0.12.2**；Android 保持 **0.3.4 / code8**。本补丁不新增多租户定位，重点是修复 v0.12.1 引入的单实例锁时序风险，并补强摘要治理、任务租约、并发测试与供应链。

## 重要：请尽快升级 v0.12.2

v0.12.1 的 `gateway.lock` 仅在 `listen()` 获取，且是在 Store 已打开／恢复任务／清零预留之后，误启第二实例可能先改动活实例数据库。v0.12.2：

- 引入 `proper-lockfile@4.1.2`：使用经验证的跨平台原子目录锁和心跳陈旧回收，不再用手写 PID 文件声称权威锁；
- `createGateway()` 在任何密钥初始化、自动升级备份、配置写入或 SQLite 打开／迁移／恢复之前先获取权威实例租约；
- 抢不到立即 `gateway_already_running`，不触碰数据库；
- 外层 owner-attempt 守卫：构造中途任何同步异常立即释放本次已获取租约与信息性状态文件，不等待 stale TTL；
- `gateway.lock` 仅作信息性状态，关闭只删自己的状态并释放自己的权威锁；
- 正常关闭释放锁；旧测试的同进程不同 machineId 只作兼容夹具，独立真实进程一律互斥。
- 真实双进程 E2E：A持有 running job、部分 chunks、reserved=4321、已有消息；B被拒后所有这些值逐项不变，A完成后释放，下一进程可获取。
- 构造损坏 config 实测：获得锁后抛错立即释放，修复后重启成功。

## 摘要竞态与治理

- schema6 增加 `conversations.memory_revision`，自动摘要、手动编辑、清除都推进版本。
- 摘要编辑先完整读取/校验请求体，再检 active generation，立即同步写；等待期间生成启动则409 `memory_busy`，草稿、摘要、untilId、revision与审计均不变。
- 前端提交 `expectedRevision`；SQL条件更新，旧版本编辑返回409 `memory_conflict`，保留成功的新摘要；旧客户端未带修订号仍兼容。
- 真实慢HTTP请求体并发生成＋旧revision冲突专项 `memory-concurrency.test.mjs` 通过。
- **`window.prompt` 已替换为多行 textarea 弹层**：32000字符计数、未保存标记、撤销本次修改、未保存取消确认、保存时禁用防双击、服务端409保留草稿并提示。只撤销当前草稿，不伪造“恢复上次自动摘要”；清除摘要仍恢复原始消息。
- 真实 Chrome 摘要治理4项与主回归44项通过。

## 流错误可观测

SSE headers 已发送后的异常之前会被静默结束；现记录完整堆栈到错误日志，再由外层清理收尾。该日志路径帮助捕获一次摘要修订实现错误并全部回归修正。

## Job 所有权租约与失主看门狗（schema5）

- `generation_jobs` 增加 owner_instance_id、lease_until；创建任务记录 owner；独立定时器约每5秒续租，与正文输出无关，长时间思考无chunk不被误杀。
- 启动恢复仍回收上一进程全部running；运行时看门狗只回收其他owner且租约已过期的任务，标 interrupted / `owner_lease_expired`，恢复已保存部分正文并清chunks。
- 可配置 `FUFU_JOB_LEASE_MS`、`FUFU_JOB_LEASE_RENEW_MS`。这是任务租约，与主机实例锁分层。
- `generation-durability.test.mjs` 7项通过；新增续租、外owner过期回收、活owner静默不误伤、重启恢复覆盖。

## SBOM、类型检查、soak 基线

- 根运行时直接依赖：`proper-lockfile@4.1.2`（含 graceful-fs / retry / signal-exit 锁闭包）；根 devDependencies：typescript@^7.1.2、@types/node@^24.19.5；新增根 package-lock.json。
- Docker 在复制源码前 `npm ci --omit=dev --ignore-scripts --no-audit --no-fund`；CI四作业安装锁定依赖；Backend/Linux运行 `npm run typecheck`。
- Windows 打包现在强制把 proper-lockfile 及三个传递运行时依赖复制入 resources/app/node_modules；缺失则构建失败。安装后实际启动验证版本与数据库。
- `npm run typecheck`：启用了 allowJs/checkJs/noEmit 基线，目前只纳入已标 `@ts-check` 的 `src/memory.mjs`，通过；未声称全仓严格类型安全。
- `npm run sbom`：CycloneDX 1.5直接依赖清单，明确未枚举全部传递树或二进制哈希。
- `npm run soak`：可配置时长/并发的同进程回环mock持续SSE采样器；8秒smoke 48/48完成、零错误超时、rss/DB/WAL样本写入报告。只是短基线，不是长时稳定性、独立网关RSS或真实模型容量证明。
- 候选 `01ac0bf` GitHub Actions四作业全绿（Windows DPAPI、Backend含typecheck、Real Chrome、真实Ubuntu Docker含npm ci/typecheck构建烟测）。最终 v0.12.2 提交的CI以发布结果为准。

## 升级与边界

- 个人实例 v0.12.1/schema4 → v0.12.2/schema6：新增任务租约列、会话memory_revision及修订记录，迁移前沿用自动加密备份流程；原账户、对话、消息、可信设备、用量账本保留。
- 已发布旧二进制没有schema_too_new检查；降级仍应使用匹配程序或恢复升级前备份。完整逐版本可回滚迁移器仍未完成。
- 摘要仍同步压缩，后台空闲预整理/让滞回未做；管理员逐成员额度UI未做，仍为环境策略软护栏；任务租约真实多进程故障矩阵、全仓checkJs、独立负载器长时soak、CodeQL/漏洞扫描/Authenticode签名仍未做。
- Android壳未重打；真实手机验收按用户反馈未发现问题记录，不宣称自动化真机证明。

## 附件

`Fufu-Setup-0.12.2.exe`、`Fufu-Host-0.12.2-source.tar.gz`（含package-lock/scripts/docs）、`Fufu-Mobile-0.3.4.apk`、`SHA256SUMS.txt`。
