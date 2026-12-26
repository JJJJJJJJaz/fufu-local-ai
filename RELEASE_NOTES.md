# 芙芙 Fufu v0.1.2 · 备份恢复、可验证 CI 与受控 LAN

Windows 桌面/网关/前端升级到 **0.1.2**；Android 原生壳仍为 **0.1.1（versionCode 2）**，无需重装或升级 APK。这是把 `main` 上的自托管加固正式带入公开二进制的版本。

## 下载

| 文件 | 平台 | 说明 |
|---|---|---|
| `Fufu-Setup-0.1.2.exe` | Windows 10/11 x64 | 内置 Electron、独立 Node.js 运行时、首次配置向导、备份恢复界面与通用 Android APK |
| `Fufu-Mobile-0.1.1.apk` | Android 8.0+ | 与上一版相同的通用签名 APK；首次打开填写自己的电脑地址 |
| `SHA256SUMS.txt` | 全部 | 本 Release 下载资产的 SHA-256 校验值 |

请只从官方仓库 Releases 下载并核对校验值。Windows 安装包未做 Authenticode 签名。

## 新增

- **本地备份/恢复**：控制台“设置与连接 → 本机数据与备份”创建/下载一致快照（SQLite `VACUUM INTO` + DPAPI 密文 config + 可选 model-services）；tar.gz 含逐文件 SHA-256；离线恢复脚本先校验、拒绝未确认/坏归档/运行中的网关，自动保存 `pre-restore-*` 后替换并清理旧 WAL/SHM；升级前自动保存 `pre-migration-*`，失败则停止加载。自动快照默认保留最近 10 份（`FUFU_AUTO_BACKUP_KEEP` 1–100），手动备份手动管理。**备份不加密、不上传、只防损坏不防拥有本地写权限的攻击者篡改；请本地保护。**
- **受控 LAN 模式**：默认依旧只监听回环。显式 `start.ps1 -LanAddress 192.168.1.50` 或桌面 `FUFU_LAN_ADDRESS=<选定私有IPv4>` 才仅绑定该单个私网地址；拒绝 `0.0.0.0`、公网地址以及默认管理员仍用公开初始密码时开启。管理员控制台校验真实 TCP 对端与 Host，防伪造回环 Host。LAN 是明文 HTTP，仅可信私有 Wi-Fi；首次向导展示同 Wi-Fi 地址与二维码。
- **GitHub Actions 托管 CI**：三组 Windows job（后端/导向/备份/OTA、DPAPI/本地模型监督、真实 Chrome 主流程与向导专项）无密钥、最小只读权限，实际在 GitHub runner 通过；其中发现并修复了 10.x 私有地址测试断言。
- **贡献规则**：`CONTRIBUTING.md` 增加 DCO 签署、贡献授权、CLA/再许可说明；许可证本身未擅自更换，仍待版权人决定。
- **README**：加入 6 张自动测试模拟数据截图与备份/LAN/CI 使用说明。

## 验证

- 本地后端/监督/OTA/向导/备份/LAN：**46 项通过**；主浏览器 E2E **41 项通过**；全新实例向导专项 **4 项通过**。
- 托管 CI 首轮失败定位为测试正则未涵盖 `10.x.x.x` 第四段，修复提交后三组 job 全部成功；最终发行构建另记录于仓库 PROJECT.md。
- 本轮未在真实 Android 设备上验收，也未实现备份加密/HMAC 签名、图形化恢复按钮、三版本 Node 矩阵、纯 Ubuntu 后端 CI 或 tag 自动出包 job；这些是后续工作，不声称已完成。

## 许可

仍是自定义非商业许可，详见仓库 LICENSE。版权人正在评估 AGPL-3.0-or-later + 商业双许可等标准许可；角色插画/名称权利不随代码许可自动授权。
