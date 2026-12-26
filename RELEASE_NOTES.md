# 芙芙 Fufu v0.9.0 · Linux／NAS／服务器／Docker 无头主机端（预览）

本版把 Windows 电脑承担的主机端职责移植到 Linux 主机：网关、账户、可信设备、对话/消息、后台生成、模型连接、备份恢复与管理控制台。**不是手机端替代品**；Android 壳保持 `0.3.4 / versionCode 8`。Windows 桌面端继续保留，并因共享核心修复升级到 `0.9.0`。

> **验收边界先说清楚：本开发机没有 Docker/Podman/WSL 发行版且当前非管理员，未能实际执行 docker build/run、Linux systemd 或 NAS/ARM/GPU 验收。** Dockerfile/Compose/systemd 通过静态审计；跨平台保险库用显式文件 provider 在 Node 层实际测试。发布的是可供真实 Linux 主机构建的源码/部署包，不宣称已有验证过的容器镜像。

## Linux/Docker 主机功能

- **跨平台数据目录**：`FUFU_DATA_DIR` / `JINSHAN_DATA_DIR` / `--data-dir`，容器挂 `/data`。
- **主密钥保险库**：Linux/Docker 默认 `FUFU_SECRET_PROVIDER=file`，首次启动自动生成 `<dataDir>/secrets/master.key`（32字节随机、0600），也可 `FUFU_MASTER_KEY_FILE` 挂载 Docker Secret/外部文件。AES-256-GCM 随机 IV、AAD 认证，API Key/TOTP/管理令牌/机器备份密钥不再明文落盘。显式外部密钥缺失/长度错误拒绝启动，不回退明文。
- **Windows 保持 DPAPI**：默认不改已有 DPAPI 密文，本版 DPAPI 测试3项、备份加密2项通过。
- **备份**：移除旧的非 Windows 明文工作密钥分支；机器密钥用同一受保护保险库，跨机迁移用独立口令的加密备份，错误口令/篡改拒绝。恢复仍先安全快照；旧配置中的 Windows DPAPI API Key/TOTP 在 Linux 不会被冒充解密，需重新填写/绑定。
- **无头 CLI `bin/fufu-host.mjs` / `fufu-host`**：`version`、`doctor`、`admin-url`、`backup-create/list/inspect/restore --yes`。管理密文由主密钥解出仅供可信终端显示；备份口令只读环境变量 `FUFU_BACKUP_PASSPHRASE`，不放命令行参数。
- **无头管理后台**：`FUFU_ADMIN_ALLOW_REMOTE=1`（options.allowRemoteAdmin）显式允许非回环 Host/Browser 访问 `/api/admin/*`，仍强制独立高熵管理密钥；短于32字符的显式 ADMIN_TOKEN 即使请求远程也不放行。默认仍回环限定。推荐只发布到主机回环并用 SSH 隧道/私有 Tailscale Serve，管理后台不暴露公网。
- **Dockerfile / docker-compose.yml**：Node 22 bookworm-slim，非root `node`，`/data`卷，健康检查 `/api/ping`，SIGTERM，`init:true`、restart unless-stopped、cap_drop ALL、no-new-privileges、日志轮转、默认发布 `127.0.0.1:8787`，带 host.docker.internal:host-gateway 方便连接宿主机模型。镜像不包含 Windows Electron/模型启动器/凭据。
- **systemd**：deploy/systemd/fufu-host.service 非root、StateDirectory、ProtectSystem=strict、只数据目录可写、UMask0077、SIGTERM、NoNewPrivileges；fufu.env.example。
- **模型**：Linux/Docker 主机使用外部 OpenAI 兼容端点（同网 Ollama/llama.cpp、另一台 GPU 电脑、或用户选择的云 API）。容器里的127.0.0.1不是宿主机，文档给出 host.docker.internal/网络服务名/局域网地址；不捆绑 Windows 模型启动器、CUDA/驱动或模型权重。
- **文档**：docs/LINUX_DOCKER.md 覆盖 Compose、NAS 权限、管理访问、模型、主密钥、Windows→Linux口令迁移、CLI备份恢复、systemd、宿主机Tailscale、未验证边界。

## 验证记录

- 新增 `tests/linux-host.test.mjs` **3项通过**：
  1. 模拟Linux文件provider：主密钥自动生成/重载、AES-GCM不同IV、篡改/错主密钥拒绝、外部Secret缺失拒绝；API Key与管理令牌密文落盘并重启解密；带口令备份跨目录恢复/安全快照/错误口令拒绝。
  2. CLI实例：version/doctor/admin-url、带口令环境变量生成与检查备份、不带--yes恢复拒绝、错误口令失败。
  3. 远程管理：默认非回环Host 403；显式允许后仍无/错token 401、有效高熵token 200；短ADMIN_TOKEN不放行。
- 新增 `tests/linux-deploy-config.test.mjs` **1项通过**：静态检查Dockerfile COPY源存在、非root/卷/健康检查/SIGTERM；Compose默认回环、持久卷、降权；systemd硬化、管理密钥不进环境文件；Dockerignore排除.env；文档边界。
- Windows兼容回归：`tests/dpapi.test.mjs`3项、`tests/backup-encryption.test.mjs`2项通过。
- 这是Node层在Windows上用 `FUFU_SECRET_PROVIDER=file` 模拟Linux保险库的实测，**不是Linux内核/容器实测**。未执行 Docker build/run/Compose health、systemd启动、NAS挂载权限、ARM64、GPU直通或Tailscale容器网络。当前无管理员权限且无Docker/Podman/WSL发行版；不把静态审计当运行验收。

## 附件说明

- `Fufu-Host-0.9.0-source.tar.gz`：Linux/Docker主机源码与部署资产（含Dockerfile、compose、systemd、文档、网页、无头CLI）。在真实Linux主机解压后可 `docker compose up -d --build`；这是**源码包，不是预构建镜像**。
- `Fufu-Setup-0.9.0.exe`：Windows桌面版，共享核心；内置 Android 0.3.4 APK。
- `Fufu-Mobile-0.3.4.apk`：与v0.8.5相同，无需因本版重装。
- `SHA256SUMS.txt`：全部附件校验值。
