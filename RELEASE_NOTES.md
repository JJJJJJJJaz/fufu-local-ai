# 芙芙 Fufu v0.9.1 · Linux／Docker 主机端（真实 Ubuntu 容器验收通过）

本版交付可替代 Windows 电脑主机职责的 Linux/Docker 无头版；Android 保持 `0.3.4 / code8`，Windows 同步升级 `0.9.1`。v0.9.0 初版真实容器启动时暴露出容器内 `APP_HOST=0.0.0.0` 被 LAN 安全规则拒绝；v0.9.1 增加仅显式 `FUFU_ALLOW_WILDCARD_BIND=1` 的容器绑定，再通过 GitHub Actions 真实 Ubuntu 作业完整验证。

## 真实 Linux/Docker 验收证据（不是模拟）

GitHub Actions 运行 `51979100226`，作业 `Linux / Docker headless host (real Ubuntu container)`（job `160711249211`）结论 **success**，全部步骤通过：

1. 在真实 Ubuntu runner 上运行 `tests/linux-host.test.mjs`（4项）与 `tests/linux-deploy-config.test.mjs`（1项）通过。
2. `docker build --tag fufu-host:ci --file Dockerfile .` 成功构建真实镜像。
3. Docker 以非 root 启动：`id -u` 为1000；容器内真实 `HEALTHCHECK` 从 starting 变为 **healthy**；访问 `/api/ping` 成功。
4. 主密钥 `/data/secrets/master.key` 实际权限 `600`；`admin-token.txt` 实际以 `fufu:aesgcm:v1:` 密文落盘；`doctor` 报告 `linux/x64`、`secretProvider=file`、数据库存在。
5. 容器内 `admin-url` CLI 可解密管理链接；真实宿主→发布端口 `/api/admin/overview` 无令牌和错误令牌均401、有效高熵令牌200；管理员密码登录及普通成员邀请码注册成功，创建备份前标记账户。
6. 带口令 `backup-create` 在容器内生成了真实的加密便携备份；随后新增备份后标记账户。
7. `docker stop --time 15` 正常停止并移除原容器；用原镜像新容器挂载同一脏数据卷离线 `restore --yes`，输出 `ok` 且有 `pre-restore` 安全快照；重启新容器再次健康。
8. 重启后验证：管理员仍可登录；备份前的 `ci_keep_before_backup` 存在；备份后的 `ci_drop_after_backup` 消失，数据库确实回滚到备份点；日志输出 `restore verified: accounts=2 ...`、`真实容器回归通过`。

因此：**Linux x64 主机版核心、Dockerfile 实际构建、非root容器、健康检查、加密密钥、管理入口、备份与停服恢复闭环已真实运行通过。** 不是 Windows 上的进程模拟。

仍有明确未验证：本机没有 Docker/WSL，未在 Synology/QNAP/Unraid/TrueNAS 实机、ARM64、GPU直通、真实 Tailscale 容器网络或长时间运行/自动更新场景验收。未执行第三方安全审计或硬件认证。Windows 原生模型启动器和 Electron 桌面 GUI 不包含在 Docker 主机中。

## 功能

- `Dockerfile`（Node 22 slim，非root、`/data`卷、HEALTHCHECK、SIGTERM、日志、cap_drop/no-new-privileges）；`docker-compose.yml` 默认只发布宿主机 `127.0.0.1:8787`，命名卷，restart unless-stopped，init；`.env.example`。
- Linux/Docker 使用主密钥保险库 AES-256-GCM：自动生成 `secrets/master.key` 0600，或挂载外部 `FUFU_MASTER_KEY_FILE`，缺失/长度错拒绝不降级明文。模型 API Key、TOTP、管理密钥、机器备份密钥受保护。Windows 默认继续 DPAPI。
- 机器备份密钥不再在非Windows明文保存；带独立口令的备份可跨机/跨平台迁移恢复。Windows DPAPI 的旧 API Key/TOTP 到 Linux 需要重新填写/绑定，不能冒充解密。
- `bin/fufu-host.mjs` / `fufu-host`：version/doctor/admin-url/backup-create/backup-list/backup-inspect/restore --yes；口令仅从环境变量 `FUFU_BACKUP_PASSPHRASE` 读取。
- 显式 `FUFU_ADMIN_ALLOW_REMOTE=1` 才允许非回环管理入口，仍强制高熵独立管理密钥（短于32字符的显式 ADMIN_TOKEN 不放行）；默认回环规则与普通LAN默认限制不变。容器绑定仅允许显式 `FUFU_ALLOW_WILDCARD_BIND=1`，Compose默认宿主机发布仍限127.0.0.1。建议主机Tailscale/SSH私网做管理，不直接暴露公网。
- `deploy/systemd/fufu-host.service` 与 env 示例：非root、StateDirectory、只读系统、只数据目录可写、SIGTERM、NoNewPrivileges。未在真实 systemd 实机运行，静态审计通过。
- 模型经外部OpenAI兼容端点连接 Ollama/vLLM/另一台GPU电脑或云API；Docker `host.docker.internal:host-gateway` 示例。不捆绑 Windows 启动器/GPU驱动/模型权重。
- `docs/LINUX_DOCKER.md`：Compose、NAS挂载权限、管理、模型、主密钥、Windows口令迁移、CLI备份恢复、systemd、Tailscale与限制。

## 其他回归

本地 Windows Node 测试共72项通过（含 linux-host4、linux-deploy-config1、Windows DPAPI3、备份加密等）；真实 Chrome 主回归44项通过。GitHub Actions 同次运行还包含 Windows DPAPI/模型、后端、Chrome E2E；可在 Actions 运行页查阅。没有把 Windows 测试当成 Linux；上述容器验收来自 GitHub Ubuntu 日志。

## 附件

- `Fufu-Host-0.9.1-source.tar.gz`：含已验证 Dockerfile/Compose/systemd/CLI/源码的 Linux 主机构建包（非预构建镜像）。在真实 Linux 执行 `docker compose up -d --build`。
- `Fufu-Setup-0.9.1.exe`：Windows 桌面版共享核心修复，继续可用。
- `Fufu-Mobile-0.3.4.apk`：与上版相同，不必因本版重装。
- `SHA256SUMS.txt`：全部 SHA-256。
