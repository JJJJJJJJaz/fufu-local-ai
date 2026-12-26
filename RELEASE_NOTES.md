# 芙芙 Fufu v0.11.2 · 前端快照恢复、异常收尾与终态清理闭环

Windows/网关/前端 **0.11.2**；Android 保持 0.3.4/code8。修复 v0.11.0/0.11.1 新生成任务代码暴露的问题。

## 前端接入部分快照

`public/app.js` 新增 `reconcileGenerationSnapshot()`，在启动完成、回到前台、online、pageshow、后台断线恢复时读取 `GET /api/conversations/:id/generation`：

- running 且本机无实时流：显示/更新服务端已保存的部分 content/reasoning，页面可见时约1.2秒轮询；本机仍有自己的实时 SSE 时不让旧快照覆盖。
- completed：同步最终 messages 表回答。
- interrupted 有 messageId：同步已保存部分回答并提示主机重启中断、可重新生成。
- interrupted 无 messageId/内容：前端显示明确系统中断占位，不产生正常空助手气泡。
- aborted/failed：同步最终部分状态；generation null（元数据已清理）时正常同步会话不误报。
- 页面隐藏停止轮询；网络失败约3秒退避，认证失效走 authLost。

## 生成流程统一异常清理

- `handleChat` 注册任务后进入外层 try/finally。
- 不论完成/停止/上游异常/最终事务失败，都清除 heartbeat、close listener、仅删除当前 job 的 activeGenerations 条目并结束响应。
- 最终消息落库失败回滚后，finally 尽力把 running 任务标 failed（`generation_finalize_failed`），避免会话永久409和定时器残留。
- 最终消息、任务终态、清空增量块仍同事务。

## 终态清理修正

- `pruneGenerationJobs` 按 status<>running、completed_at 过期清理，不再要求 message_id 非空。
- 覆盖首次快照前中断的 interrupted NULL message_id、失败且无消息的 failed、completed/aborted；running 永不裁剪。
- 保留期与清理频率仍可配置。

## 验证

- `tests/generation-durability.test.mjs` 3项通过：增量块、心跳、单飞409、快照接口、有限停机、终态正文/chunks清除与 schema2；空 interrupted 不产生空助手消息、NULL messageId interrupted/failed 可清理、running不裁剪；`FUFU_SHUTDOWN_GRACE_MS=0` 实测约0.6秒内取消并保存部分aborted，不会回退25秒。
- 真实 Chrome 主回归44项通过，无脚本/CSP错误。
- 未新增专门模拟“运行中→断线→回前台”的浏览器端到端故障脚本；前端函数接入已由语法/主回归覆盖，这一点不冒充专项E2E。独立owner lease看门狗、后台压缩预整理、显式HTTP超时、类型检查/SBOM/长稳压测仍未做。

## 附件

- `Fufu-Setup-0.11.2.exe`、`Fufu-Host-0.11.2-source.tar.gz`（源码/Docker构建包）、`Fufu-Mobile-0.3.4.apk`（未改）、`SHA256SUMS.txt`。
