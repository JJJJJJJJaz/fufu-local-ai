# 芙芙 Fufu v0.12.4 · 深度思考开关测试版

Windows／网关／前端 **0.12.4**；Android壳保持 **0.3.4 / code8**，手机刷新／PWA更新即可，无需重装APK。

## 深度思考
- 管理员电脑端模型表单新增“深度思考控制协议”，仅真实支持时配置：未声明不显示手机按钮且不发送新字段；`reasoning_effort` 开启 `high` 关闭 `none`；`enable_thinking` 经 `chat_template_kwargs` 布尔量。
- 手机／PWA输入框旁显示 ✦ 深度思考 chip，仅当前模型声明能力时出现；本轮请求携带 thinking 布尔；重新生成沿用当前选择；提示更慢更耗 tokens。
- 不支持模型请求 `thinking=true` 返回400，不假装支持。
- 本机 Strata／Qwen4 日志及网关源码确认接受请求级 `reasoning_effort`。仅明确配置后启用。
- 新增上游真实捕获请求体／配置保真／非法协议拒绝测试；管理端CSP修复后真实Chrome44项与typecheck通过。
- 限制：尚未做真实模型速度／质量对比和手机真机点击验收；选择不跨会话持久化；历史消息未保存thinking模式标记；联网搜索尚未实现。

## 继承自v0.12.3
实例锁／fencing／摘要CAS、默认关闭后台摘要、瞬时上游重试、成员输出收紧、HTTP超时等。未完成项仍未做：完整类型／供应链、长期soak、签名／可信更新、逐成员UI等。
