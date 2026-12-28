# 芙芙 Fufu v0.12.9 · 通用App扫码绑定电脑与Funnel修复

Windows／网关／前端 0.12.9；Android 0.3.5（versionCode9，原签名可覆盖）。电脑顶栏新增“连接手机”：显示HTTPS入口与二维码，可复制入口、复制 `fufu://connect?server=...` 绑定链接、下载通用安卓App。新版App服务器配置页新增“扫码绑定电脑”，只保存这台电脑的HTTPS地址，不保存账号密码，仍自行登录。修复首次向导Funnel漏传风险确认导致必然400。详见 RELEASE_NOTES.md。
