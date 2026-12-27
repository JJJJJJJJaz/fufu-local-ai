# 芙芙 Fufu v0.12.3 · 宿主一致性强补丁与可选后台摘要预整理

Windows／网关／前端 **0.12.3**；Android 保持 **0.3.4 / code8**。建议 v0.12.1 及更早版本升级；v0.12.2 用户也建议升级本补丁以取得最终化 fencing、DELETE修订校验与后台预整理。升级前保留加密备份。

## 任务一致性与实例保护

- **job最终化 fencing**：最终事务写入助手消息前确认 running job仍归当前 owner；finishGenerationJob带owner条件并检查changes。失租/被恢复旧owner返回0，事务回滚，不追加第二条完整回答。
- 续租返回0行／少于活跃任务时主动中止本地生成；启动恢复仍回收上一进程running，运行时看门狗只回收其他owner过期任务。
- **摘要DELETE也带 expectedRevision**：前端清除发送当前 memory.revision；旧版本409 memory_conflict保留新摘要。POST空文本清除同样校验；旧客户端无body仍兼容。
- 实例租约心跳参数联动校验：update>=1000ms、stale>=5000ms、stale至少为update两倍；非法配置在任何数据写入前拒绝。
- lease/maintenance定时器仅在 Store成功构造与恢复后创建；更早已有proper-lockfile在配置/备份/SQLite前抢锁与构造异常立即释放，继续保留。

## 可选后台空闲预整理与让路

默认关闭；启用：`FUFU_BACKGROUND_COMPRESS=1`，`FUFU_IDLE_SUMMARY_DELAY_MS` 默认8000可调。

- 主回答结束并空闲后，对达压缩阈值且仍有较早消息的会话运行独立摘要任务；
- 不占当前主回答SSE路径；尊重模型autoCompress；启用成员每日额度时不为普通成员后台自动预整理，避免绕过账本；
- 每会话独立AbortController：新 `/api/chat` 首先取消后台待执行/运行中摘要让路；正常让路不记失败、不提交旧结果；
- 写回在BEGIN IMMEDIATE内再次校验未停机、未让路、无active、memory_revision未变、untilId范围仍是原尾；不满足回滚丢弃，人工编辑不被覆盖；
- 成功推进memory_revision、untilId、保留原始messages并记context.compressed.background usage事件；
- 失败只记warn诊断context.compression_background_failed，不向聊天SSE弹错误、不改摘要/原文；下行仍可沿用同步压缩/回退；
- 停机清除待执行timer、abort运行中摘要并有限等待，不无限挂退出；
- 真实集成测试：基本后台空闲触发→下轮不同步等待摘要；让路取消不提交不记失败；后台等待中人工编辑→陈旧结果丢弃；上游500→静默诊断原文保留（共4项通过，后三项在background-summary-controls.test.mjs）。
- 边界：阈值采用高水位触发+保留区截断，不是独立复杂滞回状态机；后台仅内存不持久续跑；未测真实Qwen后台/主GPU竞争；后台摘要未加自动重试。因此默认关闭，不声称所有部署都已获延迟收益。

## 上游弹性与成员额度透明/收紧

- 默认 `FUFU_UPSTREAM_MAX_ATTEMPTS=2`：仅首token前、无任何正文/思考、且可重试瞬时错误（限流、不可用、超时、空响应、传输中断/不可达等）退避重试；基础500ms指数翻倍最高8秒，最多配置3次。
- 鉴权/400永久错误/用户取消/断连/已有输出不重试，避免重复文本；SSE发upstream_retry透明事件；失败尝试按估算计入成员账本估算部分。
- 真实HTTP测试：首次500→一次重试成功只保留一份正文；永久400不重试且上游只请求一次。
- 普通成员准入预留保守输入预算；剩余额度不足输入预留直接429；额度边缘把实际请求maxTokens收紧到剩余额度，不再按全局最大输出启动。
- usage_daily实际/估算分账、启动清崩溃预留、只增账本不因删除/regenerate返还均保留；仍是软预算，tokenizer估算误差和上游隐藏usage无法精确消除。
- HTTP显式超时：keepAlive65s、headers66.5s、request300s、server.timeout0避免总响应误杀活跃长SSE；环境可调并要求headers>keepAlive、request>=headers。仅配置与监听单测，未完成真实长时反代/慢攻击矩阵。

## 验证与仍未做

- 新增/更新专项：generation-durability、instance-process/instance-lease、construction-lock-release、memory-concurrency、memory-governance-browser、summary-failure-usage、background-compression、background-summary-controls、upstream-retry、http-timeouts等。
- 候选上一轮 `01ac0bf` CI四作业全绿；最终版本提交（含后续 fencing/后台预整理/重试/超时）以正式发布时Actions结果为准。
- 仍缺：独立高低水位滞回与持久摘要任务、全仓严格checkJs（仅memory基线）、完整传递依赖/二进制SBOM与漏洞扫描/CodeQL、真正长时间独立负载器soak、磁盘满/强杀/真实OS暂停租约失效矩阵、密钥轮换/doctor实际解密/诊断包、逐成员额度UI、模型多fallback、Authenticode与可信自动更新、Android自动化真机。没有伪造签名或宣称这些完成。

## 附件

`Fufu-Setup-0.12.3.exe`（Windows含proper-lockfile运行时闭包）、`Fufu-Host-0.12.3-source.tar.gz`（Linux/Docker含package-lock/scripts/docs）、`Fufu-Mobile-0.3.4.apk`（未改）、`SHA256SUMS.txt`。
