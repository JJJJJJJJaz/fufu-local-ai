# 芙芙 Fufu v0.2.0 · GNU AGPL 开源与商业双许可

从本版起，芙芙代码正式改为 **GNU AGPL v3.0 或更高版本（AGPL-3.0-or-later）+ 商业双许可**。桌面/网关/前端与 Android 原生壳统一为 **0.2.0**。

> v0.1.2 及更早版本仍按其当时附带的许可提供。本版不会撤销旧版已授予的权利；旧版中与当前不同的首次声明也不会追溯改写。

## 下载

| 文件 | 平台 | 说明 |
|---|---|---|
| `Fufu-Setup-0.2.0.exe` | Windows 10/11 x64 | 内置 Electron、独立 Node.js 运行时、备份恢复、受控 LAN、新版首次声明与通用 Android APK |
| `Fufu-Mobile-0.2.0.apk` | Android 8.0+ | versionCode 3，新的 AGPL/商业许可原生提示；通用版首次打开请填写自己的电脑地址 |
| `SHA256SUMS.txt` | 全部 | 本 Release 全部下载资产的 SHA-256 |

Windows 安装包未做 Authenticode 代码签名。Android APK 使用项目正式密钥 v2+v3 签名。

## 许可变更

- **AGPL-3.0-or-later**：每个人都可以使用、研究、修改和分发；公司也可商业使用，无需向作者支付许可费。分发修改版时必须提供对应源代码并保留声明；修改版通过网络向用户提供交互服务时，必须按 AGPL 第 13 条提供获取对应源代码的方式。
- **商业双许可**：无法或不愿履行 AGPL 的闭源集成、专有商业发行、专有 SaaS 等用途，须另行取得版权人 JJJJJJJJaz 的书面商业许可。说明见 `COMMERCIAL-LICENSE.md`，具体交易另议。
- **[LICENSE](LICENSE)** 现包含 GNU AGPL v3 官方全文与芙芙版权/双许可声明，不再有“禁止商业使用”或“未经批准不得修改核心源码”的限制。
- **[CONTRIBUTING.md](CONTRIBUTING.md) 与 [CLA.md](CLA.md)**：欢迎 PR；commit 使用 DCO `Signed-off-by`，代码贡献还需同意 CLA，使贡献可同时用于 AGPL 与商业双许可。Bug 报告与建议不要求签署 CLA。
- **首次使用声明 v2**：手机网页、电脑控制台和 Android 原生“关于”均改为开源许可、商业双许可、版权、源代码义务与无担保说明。移除退款/侵权追责长段。客户端需重新确认新版声明。
- 插画、角色、名称、商标及 Tailscale 等第三方组件不因 AGPL 自动授权；商业使用或再分发前请确认素材权利。

## 同时包含的 v0.1.2 交付内容

- 图形化首次配置向导：改默认管理员密码、发现/配置/测试模型、手机入口二维码；五步进度与弱密码警告。
- 本地备份：控制台创建/下载 SQLite 一致性 tar.gz、逐文件 SHA-256；离线恢复前自动 `pre-restore` 快照、升级前 `pre-migration` 快照；自动快照默认保留10份，手动不自动删。**备份不加密，SHA-256 只防损坏不防有写权限者恶意篡改；图形化一键恢复/HMAC尚未实现。**
- 受控 LAN：必须指定一个私有 IPv4，拒绝通配/公网地址与默认管理员初始密码；仅绑定该地址；LAN 为明文 HTTP 仅可信 Wi-Fi。向导提供同 Wi-Fi 地址与二维码。
- GitHub Actions 三组 Windows job：后端/向导/备份/OTA、DPAPI/模型监督、真实 Chrome 主流程与向导专项；无密钥、最小只读权限。
- README 六张由自动测试模拟数据生成的截图。

## 验证

- 本地后端/监督/OTA/向导/备份/LAN：46 项通过；主浏览器 E2E：41 项通过（声明断言更新为 AGPL/商业双许可 v2）。
- 新版本发布资产再次进行个人数据/私有路径扫描及哈希核对。
- 托管 CI 将在本次提交后重新运行三组 job；详细最终结果见 GitHub Actions。
- 仍未在真实 Android 设备上验证安装/更新；备份加密、HMAC、GUI 恢复、Node 多版本矩阵、Ubuntu CI、actions SHA 钉住及 tag 自动出包不属于本版范围。
