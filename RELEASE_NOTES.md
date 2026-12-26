# 芙芙 Fufu v0.11.0 · 生成任务持久化、单飞互斥、心跳与有限宽限停机

本版针对稳定性与响应，不改 Android 壳（保持 0.3.4/code8），Windows/网关/前端升级到 **0.11.0**。保留 v0.10.1 首次创建管理员与全部既有功能。

## 生成不再只活在进程内

- SQLite 新增 `generation_jobs`：任务 id、会话/账户/模型、状态、部分正文/思考、错误/完成原因、最终助手消息 id、时间戳。
- 生成中约每 1 秒节流保存一次部分内容（`FUFU_PARTIAL_FLUSH_MS` 可调），不是每 token 写库；完成/停止强制保存最终结果。
- 新进程启动扫描残留 running 任务，转为 `interrupted` 并把最后保存的部分正文/思考落为助手消息，标记 `host_restarted`，不丢全部已生成内容；最多回退最近约1秒快照。
- 说明：这是有界快照恢复，不是从上游 token 断点继续生成；需要用户重新生成可获得完整新回答。
- `schema_migrations` + `PRAGMA user_version=1` 建立数据库演进基座，后续迁移在此之上扩展；不改坏已有旧数据库。

## 同会话单飞互斥

- 同一会话正生成时，第二台设备/第二个请求返回 `409 generation_in_progress`，不会插入第二条用户或助手消息，也不会覆盖任务取消控制。
- 内存 activeGenerations 检查 + SQLite 唯一 running 索引双重约束；单实例写入假设不变，未宣称多实例水平扩展。

## SSE 心跳与慢订阅者保护

- 流式生成期间每约15秒发送注释心跳 `: ping`（`FUFU_SSE_HEARTBEAT_MS` 可调），不进入事件/token/数据库，减小 Tailscale/反代空闲断开风险。
- 每订阅者发送缓冲默认上限约1MB（`FUFU_MAX_SSE_BUFFER_BYTES` 可调），超限断开慢连接但后台生成继续落库；避免慢手机无限积压。
- 节点超时配置仍不声称万能；反代实际空闲策略需部署时核对。

## 有限宽限停机与 WAL 收尾

- `gw.close()`/SIGTERM/SIGINT：shuttingDown/ draining，`/api/ping` 报告 draining，新 API 请求返回 `503 host_draining`；停止接新连接。
- 给正在生成任务有限宽限（默认25秒，`FUFU_SHUTDOWN_GRACE_MS` 可调）；到期主动取消剩余上游，保存部分回答和 aborted 状态。
- 主动 closeAllConnections，删除本进程锁；关闭数据库前执行受控 `wal_checkpoint(TRUNCATE)` 与 `PRAGMA optimize`。不无限等待挂起 SSE。
- 后台标记连接断开仍继续生成；旧无标记客户端沿用原断连取消语义（仅关闭期间保护宽限）。

## 验证

- 新增 `tests/generation-durability.test.mjs`，真实网关+慢上游集成测试通过：
  - 模拟崩溃遗留 running 任务与部分快照，重启后成为可显示 interrupted 助手消息，正文/思考保留；
  - 实际 SSE 收到 `: ping` 与正文，生成中任务已有节流正文；
  - 同会话第二请求409且不新增任何消息；
  - 停机宽限220ms下 close 有限时间返回，任务主动取消保存 aborted 与部分消息，无运行中残留，schema user_version=1。
- 既有 background-generation、accounts12项通过；完整回归/构建结果见发布日志。
- 尚未完成的路线项：完整事件重放/Last-Event-ID/多订阅者、专门慢客户端长时间内存压测、后台预整理压缩滞回、配额/模型白名单、诊断关联id、类型检查/SBOM等，不冒充已做。

## 附件

- `Fufu-Setup-0.11.0.exe`：Windows/桌面共享核心修复。
- `Fufu-Host-0.11.0-source.tar.gz`：Linux/Docker 主机构建包（Dockerfile/Compose/systemd/CLI，经此前真实Ubuntu流程；本版新任务逻辑由跨平台集成测试验证，实际Linux容器新CI结果另见Actions）。
- `Fufu-Mobile-0.3.4.apk`：手机壳未改，无需重装。
- `SHA256SUMS.txt`。
