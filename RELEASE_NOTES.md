# 芙芙 Fufu v0.12.9 / Android 0.3.5 · 通用App扫码绑定电脑与Funnel修复

Windows／网关／前端 **0.12.9**；Android **0.3.5 / versionCode 9**（同发布签名密钥，可直接覆盖0.3.4）。

## 方案C：一个通用App，扫码后记住默认电脑
- 安卓壳服务器配置页新增“扫码绑定电脑”（位于连接按钮下方）。点击后调用系统相机界面拍照，本地用内嵌ZXing core 3.5.3解码，不上传照片、不请求相机权限。
- 电脑端固定新增“连接手机”入口（所有页面顶栏）。Funnel HTTPS已生效时显示：
  - 当前电脑 HTTPS 入口与二维码；
  - 通用 App 一次绑定二维码，内容为 `fufu://connect?server=<这台电脑HTTPS地址>`；
  - “复制电脑入口”“复制App绑定链接”“下载通用安卓 App”。
- 二维码/绑定链接只包含主机HTTPS地址，不含账号、密码、邀请码、管理员密钥或登录令牌；仍自行登录或另用一次性邀请码注册。
- 新增 `fufu://connect` 原生Intent处理（也支持外部相机扫码唤起）：只接受该电脑生成的 HTTPS 地址；校验后保存手机SharedPreferences并直接打开该电脑登录页；以后默认使用。已有保存地址时可主动重新扫码改绑；设置仍可打开原生服务器配置/更换服务器。拒绝http/非HTTPS管理员配对码伪造绑定。
- “管理员可信手机” `fufu://admin-pair` 保持独立，普通绑定不会调用管理配对、也不会授予管理员身份。
- 同一applicationId `ai.fufu.mobile`、versionCode 9，用原发布密钥 v2/v3签名；新APK实打并通过apksigner/aapt2，包内确有 `fufu://connect`及 `fufu://admin-pair`，dex包含内嵌解码库。未声称真机点击测试：本机无真机自动化，拍照缩略图在极低分辨率/反光下可能需重试，可手动填地址。
- 第三方库：`android/vendor/zxing-core-3.5.3.jar`（Apache-2.0，许可证随存 `ZXING-APACHE-2.0.txt`）；仅本地图片解码，无联网。

## Funnel首次向导修复
- 根因：首次向导 `enableFunnel()` 仅发送action=enable，后端要求 `acknowledgePublicRisk=true`，因此必然400。
- 修复：显式高风险确认对话框后发送 `acknowledgePublicRisk: true`，与设置页语义一致。仍不能绕过Tailscale tailnet/管理后台授权；未获授权/离线时显示真实错误，不会假成功。
- 专用真实Chrome测试 `phone-connect-browser.mjs` 验证连接手机面板、HTTPS入口、绑定URI、二维码data、复制/下载按钮、无管理员配对字串；并静态锁定首次向导确认参数与调用。旧向导4项与新零账户向导继续通过。

## 使用
1. 更新Windows/主机到0.12.9（或Docker源码rebuild）；手机安装 `Fufu-Mobile-0.3.5.apk`（无需卸载旧版，同签名）。
2. 电脑先配置Tailscale并按向导确认开启Funnel；点顶栏“连接手机”。
3. 新手机装App→打开→点“扫码绑定电脑”→拍电脑面板二维码；App记住这台电脑并打开其登录页。之后可直接从主屏幕默认进入。浏览器用户可复制HTTPS入口/扫入口二维码。
4. 未启用Funnel时“连接手机”只说明尚未就绪，不生成失效的HTTP默认绑定。

## 附件
`Fufu-Setup-0.12.9.exe`（Windows，内置新版Android APK用于更新入口）、`Fufu-Host-0.12.9-source.tar.gz`、`Fufu-Mobile-0.3.5.apk`、`SHA256SUMS.txt`。
