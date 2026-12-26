# 芙芙 Linux / NAS / Docker 主机版

> 这是替代 Windows 电脑的**芙芙主机端**（网关、账户、对话、后台生成、备份、管理界面），不是手机 App 替代品。Android 客户端保持原样，只需把服务器地址改为新主机。Windows 桌面端继续独立维护。

## 一、支持范围

- **Docker Compose**：推荐用于 Linux、群晖/威联通/Unraid/TrueNAS 等支持 Docker 的设备。镜像基于 `node:22-bookworm-slim`，需要 Linux `amd64` 或 `arm64` 架构；不包含 Windows 桌面窗口、托盘、自动更新安装器或 Windows 本地模型启动器。
- **Linux systemd**：适合自己维护的 Ubuntu/Debian 小主机；需要 Node.js >= 22.5（建议 Node 22 LTS 或更新），示例见 `deploy/systemd/`。
- **模型**：主机端通过 OpenAI 兼容接口连接模型。模型可以在同一 Docker 主机（例如 Ollama 容器）、另一台局域网/GPU 电脑，或经过你同意的第三方 API。NAS 没有足够 GPU 时不要强行把大模型塞进 NAS；芙芙主机端仍然可以 24 小时在线保存和调度回答。
- **外网访问**：建议 Tailscale 运行在 Linux 宿主机而不是容器里。手机仍连接你的 Funnel HTTPS 地址；不要把裸 HTTP 的 8787 直接发布到公网。
- **未承诺**：不支持 Windows 容器；没有逐台验证所有 NAS 品牌、休眠策略、GPU 驱动、ARM 真机。官方发布镜像须以实际构建/冒烟测试记录为准；未测试的平台不要视为已验证。

## 二、Docker Compose 快速开始

在项目目录（Linux 主机）：

```bash
cp .env.example .env
# 默认只发布 127.0.0.1:8787，先让主机本机/宿主机 Tailscale 可访问
docker compose up -d --build
docker compose ps
docker compose logs -f fufu
```

健康检查地址在容器内部是 `http://127.0.0.1:8787/api/ping`，宿主机是 `http://127.0.0.1:8787/api/ping`。停止用 `docker compose down`（不要加 `-v`，除非你确定要删除数据卷），发送 SIGTERM 后会关闭网关并退出。

### 首次启动：先创建主机管理员

全新实例没有默认管理员。容器启动后执行：

```bash
docker exec -it fufu-host node bin/fufu-host.mjs bootstrap-url --base http://127.0.0.1:8787
```

打开输出的 `/#bootstrap=...` 一次性链接（可经 SSH 隧道），填写管理员用户名和至少12字符独立强密码。无本机令牌的远程/手机提交被403拒绝；创建成功立即删除初始化令牌，接口永久不可再次创建。旧实例升级不会要求重新初始化。管理员创建后再运行 `admin-url` 登录管理后台。不要将初始化链接或管理链接发到聊天/日志。
### 获取主机管理后台

管理员控制台不能只用“本机 Windows DPAPI”解释，也不建议暴露给公网。首次启动后：

```bash
docker exec -it fufu-host node bin/fufu-host.mjs admin-url --base http://127.0.0.1:8787
```

输出包含管理密钥的 `/admin#token=...` 链接。请只在本机终端查看，不粘贴到聊天或日志。没有 SSH 图形转发时，可让你自己的电脑建立隧道：

```bash
ssh -L 8787:127.0.0.1:8787 user@nas
```

然后在自己电脑浏览器打开终端给出的管理链接（主机地址改成 `http://127.0.0.1:8787`）。容器是显式 `FUFU_ADMIN_ALLOW_REMOTE=1` 才能从宿主机/Docker 网桥访问控制台，但独立高熵管理密钥仍必须正确；不要把管理端口暴露公网。

也可以通过宿主机私有 Tailscale Serve（只限你 tailnet 内）访问管理页；公网 Funnel 只用于手机聊天入口，建议不要使用管理页地址。

## 三、模型怎么连

Windows 版的“本地模型”启动器依赖 Windows 进程/托盘，不是 Linux 主机端的核心。推荐先在主机控制台填写已有 OpenAI 兼容模型：

| 模型所在位置 | 在芙芙主机配置的 Base URL 示例 |
|---|---|
| 同一 Linux 主机运行的 Ollama | Docker Compose 里建议用服务名，如 `http://ollama:11434/v1`；芙芙也可单独 publish 到 `127.0.0.1:11434` |
| Linux 宿主机上的 Ollama / llama.cpp / vLLM | Docker 用 `http://host.docker.internal:11434/v1` 或宿主局域网 IP；systemd 用 `http://127.0.0.1:11434/v1` |
| 始终在线的旧 Windows GPU 电脑 | `http://192.168.1.50:11434/v1` 或你实际的兼容端点；保证该电脑防火墙只放给可信局域网/Tailnet |
| 云模型 | 供应商 HTTPS base URL，API Key 只在主机控制台填写 |

**容器里的 `127.0.0.1` 是容器自己，不是 NAS 或你的显卡电脑。** 所以容器中默认 `http://127.0.0.1:8080/v1` 需要你改成正确的服务地址。模型 API Key 会以 Linux 主机主密钥 AES-256-GCM 加密保存在容器 `/data` 卷，密钥文件不进入备份归档。

如果模型用第三方 API，请自行确认告知/隐私条款；手机显示“仅在本机处理”是指模型在芙芙主机侧，不表示第三方云不会收到内容。

## 四、数据持久化与主密钥

Compose 默认使用命名卷 `fufu-data` 挂载到 `/data`。所有重要状态都在这里：

- `jinshan.db`：账户、对话、消息、可信设备公钥/策略、失败限速、设置；
- `config.json`：主机名、模型配置；API Key 为 AES-256-GCM 密文；
- `admin-token.txt`：独立管理密钥密文；
- `secrets/master.key`：Linux 首次启动生成的 32 字节主密钥（权限 0600）；
- `backups/`：加密备份；
- `logs/`、`.fufu-version.json` 等。

主密钥也可外置：Docker Secret 挂载为文件后设置 `FUFU_MASTER_KEY_FILE=/run/secrets/fufu_master_key`（内容为 32 字节随机密钥的 Base64 或 64 位十六进制）。明确指定外部文件但不存在或长度不对时网关拒绝启动，不回退明文。**主密钥丢失则加密的 API Key、TOTP 种子、管理密钥、机器备份密钥无法恢复；请把数据卷和主密钥一起备份到安全位置。** 不要把密钥写进镜像或提交到 Git。

NAS 如果改用bind mount，请让挂载目录对容器内 `node` 用户（UID/GID 1000）可读写；不同 NAS 的权限界面不同，优先命名卷。重建容器用 `docker compose up -d --build`，不要删除卷即可保留数据。

## 五、Linux 主机主密钥与 Windows 迁移

- Windows 默认继续使用 DPAPI CurrentUser；旧 DPAPI 密文不会被 Linux 主密钥替代解密。
- 跨平台迁移必须在 Windows **创建带独立口令的加密备份**（备份口令至少 8 位，建议 12 位以上），把备份文件复制到 Linux；然后在新主机执行恢复。备份口令通过环境变量 `FUFU_BACKUP_PASSPHRASE` 提供，不放命令行参数。普通账户密码哈希、对话、消息、设备关系、可信设备公钥、策略字段随 SQLite 恢复；重新启动后若旧 TOTP/API Key 是 DPAPI 密文，Linux 不会假装已解密：控制台重新填写 API Key；已启用的 TOTP 需要重新绑定，管理员可信手机的私钥仍在原手机，必要时在电脑/主机管理后台撤销并重新配对。
- 带口令备份的路径选择/管理可在主机端 `bin/fufu-host.mjs` 命令行完成；Windows 桌面控制台也能生成口令备份。**迁移不是把 DPAPI 文件直接拷到 Linux。**
- 恢复后若启用了唯一管理员/可信设备策略，请立刻检查可信设备列表并撤销不认识或已丢失的手机；旧备份可能带回旧设备公钥。

## 六、无头主机 CLI

在项目目录以容器内 `node` 执行；systemd 裸机版本可直接 `node /opt/fufu/bin/fufu-host.mjs ...`，并通过 `FUFU_DATA_DIR` 指向数据目录：

```bash
# 版本/环境自检
docker exec fufu-host node bin/fufu-host.mjs version
docker exec fufu-host node bin/fufu-host.mjs doctor

# 管理链接（含敏感管理密钥，只在可信终端执行）
docker exec fufu-host node bin/fufu-host.mjs admin-url --base http://127.0.0.1:8787

# 手动机器加密备份（/data 的机器密钥仍可解密）
docker exec fufu-host node bin/fufu-host.mjs backup-create --label before-upgrade

# 跨平台可携带备份：口令只走环境变量，不写命令行
docker exec -e FUFU_BACKUP_PASSPHRASE='你的独立长口令' fufu-host \
  node bin/fufu-host.mjs backup-create --label portable
docker exec fufu-host node bin/fufu-host.mjs backup-list
docker exec -e FUFU_BACKUP_PASSPHRASE='你的独立长口令' fufu-host \
  node bin/fufu-host.mjs backup-inspect /data/backups/<文件名>.tar.gz
```

恢复会替换当前数据库，必须先停服务，再明确 `--yes`；程序默认拒绝网关运行时的热恢复，并先保存恢复前安全快照：

```bash
docker compose stop fufu
docker compose run --rm --no-deps -e FUFU_BACKUP_PASSPHRASE='你的独立长口令' fufu \
  node bin/fufu-host.mjs restore /data/backups/<文件名>.tar.gz --yes
docker compose start fufu
```

把备份文件放回 `/data/backups/` 需 `docker cp <本地备份> fufu-host:/data/backups/`；恢复前数据卷和主密钥建议另外冷备份。

## 七、Linux systemd 裸机

适合有 GPU 且自己管理 Linux 驱动/模型的机器。安装 Node 22+ 后：

```bash
sudo useradd --system --home /var/lib/fufu --shell /usr/sbin/nologin fufu
sudo mkdir -p /opt/fufu /var/lib/fufu /etc/fufu
# 复制项目运行所需文件到 /opt/fufu：package.json server.mjs src public bin docs
sudo cp deploy/systemd/fufu-host.service /etc/systemd/system/
sudo cp deploy/systemd/fufu.env.example /etc/fufu/fufu.env
sudo chown -R fufu:fufu /var/lib/fufu; sudo chmod 0750 /etc/fufu
sudo systemctl daemon-reload && sudo systemctl enable --now fufu-host
sudo systemctl status fufu-host
sudo -u fufu FUFU_DATA_DIR=/var/lib/fufu FUFU_SECRET_PROVIDER=file node /opt/fufu/bin/fufu-host.mjs admin-url
```

systemd 单元默认只监听 `127.0.0.1:8787`，由宿主机 `tailscale serve`/Funnel 访问；需要 LAN 可直接修改 `/etc/fufu/fufu.env` 的 `APP_HOST`，务必配置防火墙和 HTTPS 反代。更换主机名/IP 后浏览器登录、手机管理员可信设备绑定均可能需要重新配对；普通成员密码登录规则不变。

## 八、外网 Tailscale（宿主机）

不要把 Tailscale 登录态和 Funnel 自动开启逻辑塞进通用镜像。Linux 主机安装 Tailscale 后，手机入口建议：

```bash
sudo tailscale serve --bg http://127.0.0.1:8787
# 只有确实需要公网时再显式启用 Funnel；管理页不应对公网开放
sudo tailscale funnel --bg http://127.0.0.1:8787
```

芙芙控制台「手机访问地址 / FUFU_PUBLIC_URL」填写实际 HTTPS 地址，用来生成管理员可信手机配对二维码。管理员可信手机由手机 AndroidKeyStore 私钥签随机挑战，服务器只存公钥；没有 Windows 桌面时，用上文的浏览器管理后台生成一次性配对码/查看撤销。公网 Funnel 便捷模式仍要独立强管理员密码、邀请码、失败限速；不要复用其他服务密码，愿意的话可自行开启 TOTP。

## 九、实际验收状态

### 已在真实 GitHub Actions Ubuntu 容器通过（运行51979100226 / job160711249211）

- `docker build` 实际构建成功；非 root UID 1000 启动；Docker 原生 HEALTHCHECK 从 starting 变 healthy。
- `tests/linux-host.test.mjs` 4项、`tests/linux-deploy-config.test.mjs` 1项在 Ubuntu 通过。
- `/data/secrets/master.key` 权限600；管理密钥实际密文前缀 `fufu:aesgcm:v1:`；`doctor` 报告 `linux/x64`、`file` provider、数据库存在。
- 管理员管理链接、远程管理无/错 token 401、有效 token 200；普通成员注册；带口令备份实际生成。
- 停容器→新容器挂载同卷离线恢复（输出 ok 且有恢复前快照）→重启变 healthy；备份前成员保留，备份后成员消失，管理员仍可登录。真实运行日志显示 `restore verified: accounts=2 ...` 与 `真实容器回归通过`。

### 已实现但仍有验收边界

- 这个开发机没有 Docker/Podman/WSL，因此上述验收由 GitHub 托管 Ubuntu runner 完成，证据是公开 Actions 日志，而不是本机容器。
- systemd 单元只做静态审计，没有真实 systemd 实机启动记录。
- 没有在 Synology/QNAP/Unraid/TrueNAS、ARM64、GPU 直通、真实 Tailscale 容器网络实机验收；容器内不运行模型推理，只连接兼容端点。x86_64 Docker 已实测不等于所有 NAS/ARM 已验证。
- Docker/Linux 无头主机不含 Windows Electron GUI、托盘、安装器/自动更新、Windows 本地模型启动器；不声称第三方安全审计/硬件认证。详见 RELEASE_NOTES.md。