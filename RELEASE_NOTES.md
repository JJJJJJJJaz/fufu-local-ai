# 芙芙 Fufu v0.10.1 · 首次创建管理员 + 保持缓存外壳即时启动

v0.10.0 已移除全新实例的固定默认管理员，改为首次进入创建唯一管理员。v0.10.1 修复真实 CI 与本地回归发现的问题并重新发布。

## 修复

- **PWA首屏不被初始化探测阻塞**：`/api/setup/status` 改为异步探测，缓存外壳立即显示登录/缓存应用，若主机未初始化随后切到创建管理员。真实 Chrome 在 CDP 模拟6000ms网络延迟下，缓存外壳45ms内可交互（本地实测）；新实例创建管理员流程仍通过。
- **旧库直接 Store 迁移测试**：Store 直构默认保留旧测试夹具种子；生产 `createGateway` 始终显式禁止 legacy seeding，新装无任何默认凭据。`memory.test.mjs` 7项通过。
- GitHub Ubuntu Docker CI 改为实际走新实例：容器健康→`bootstrap-url`→通过发布端口提交一次性高熵令牌→创建唯一管理员→确认令牌删除→备份/恢复/回滚→用新建管理员登录。真实 Docker 作业51982500212成功（修复后）。

## 已有能力

- 全新生产实例无默认管理员；首次页面创建管理员：用户名、至少12字符独立强密码、确认；拒绝弱/包含用户名/纯重复密码。
- 本地回环可创建；Docker/Linux 用一次性 bootstrap-url，远程无/错令牌403，完成后410且令牌删除。
- 未初始化登录/注册503、LAN绑定拒绝；旧实例升级无损保留原管理员、可信设备、数据。
- Windows DPAPI/备份、可信设备、唯一管理员、后台生成、Linux/Docker主机功能保持。

## 验证与边界

- `tests/bootstrap-owner.test.mjs`2项、`tests/bootstrap-browser.mjs`真实Chrome、`tests/performance-browser.mjs`1项（45ms本地）通过；memory7项通过；此前真实Ubuntu Docker包含首次创建管理员流程通过。
- Chrome/Colab独立复验：桌面工具请求Chrome授权超时，未读取Google账号且未重试；待用户明确重新授权。真实手机由用户测试，未报告问题按用户约定记为用户验收无异常，不冒充自动化真机证据。
- 未在NAS/ARM/GPU实机或生产长期运行验收；无第三方审计/硬件认证。Windows/Android包按既有签名方式构建，Android壳未变。
