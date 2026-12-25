# 芙芙品牌母图

`fufu-mascot.jpg` 是由项目版权人 JJJJJJJJaz 提供的品牌插画，用于生成芙芙的手机网页、PWA、Windows 桌面启动器、安装包和 Android 启动图标。它是芙芙自己的图标母图，不表示任何第三方官方授权、合作或隶属关系。

> 插画中的角色形象可能涉及第三方知识产权。本仓库仅记录该图片由项目版权人提供并用于芙芙图标，不构成对第三方角色、名称或商标的权利主张；公开分发或商业化前请自行确认素材授权。

重新生成全部平台图标：

```powershell
python scripts/make_icons.py
```

脚本会输出网页/PWA 图标、内嵌母图的 SVG favicon、`desktop/assets/fufu.ico` 与 Android 各密度的启动图标。母图已去除 EXIF 等元数据；请保留本说明与项目版权许可，不得将图标素材单独用于商业或误导性用途。
