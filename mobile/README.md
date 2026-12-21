# SilverMoon Mobile · 查询版

<p align="center">
  <img src="docs/home.webp" width="24%" alt="首页" />
  <img src="docs/terminal.webp" width="24%" alt="终端" />
  <img src="docs/birthday.webp" width="24%" alt="生日日历" />
  <img src="docs/simulanka.webp" width="24%" alt="希穆兰卡" />
</p>

这是 SilverMoon Terminal 的 **iOS / 移动端查询版**。它和桌面版共用同一套提瓦特资料库，但只保留信息查询能力：

- 角色 / 武器 / 圣遗物 / 素材 / 食物 / 书籍
- 旅记任务、祈愿档案、挑战、敌情
- 游戏机制（数据）、站点、版本速览
- 终端：生日日历、智慧宫（北陆图书馆 + 日月全事 + 认知层）、祈愿捕捉站、希穆兰卡、全局搜索

桌面端计算器、备忘录、银行、阅览等工具不包含在移动版中。

## 技术结构

```
mobile/
  src/                  React + Vite 查询界面
  public/data/          构建生成的 core.db、gacha.json、任务分卷、images.json
  public/images/        构建生成的选择性 WebP 图包
  ios/App/              原生 Swift WKWebView 壳（无 Capacitor / SPM 依赖）
  ios/Assets.xcassets/  App 图标与启动背景
  build/                IPA 输出目录（gitignore）
scripts/mobile/
  build-mobile-data.py  从本地数据目录生成移动端数据
  build-ios.sh          构建 Web 产物并封装、签名、压缩 IPA
```

Swift 壳通过自定义 URL scheme `silvermoon://app/index.html` 加载 `web/` 下的静态资源；这样 `fetch`、`WebAssembly`、`DecompressionStream` 和相对路径图片都能正常工作，并且完全离线。

## 构建

前置：Node 18+、Xcode 15+（本项目在 Xcode 27.2 / iOS 27.2 SDK 上构建通过）。数据目录默认 `/Users/stargomia/Files/GenshinWikiData`，可用环境变量覆盖：

```bash
# 1. 生成移动端数据库、任务分卷和 WebP 图包（可选；下面的 iOS 构建会自动按需重建）
SILVERMOON_DATA_DIR=/path/to/GenshinWikiData npm run mobile:data

# 2. 开发预览（http://127.0.0.1:5178）
npm run mobile:dev

# 3. 只构建 Web 产物到 mobile/dist
npm run mobile:build

# 4. 构建 iOS App + IPA（自动按需重建数据，并重新构建 Web 产物）
npm run mobile:ios
```

输出：

- App：`mobile/build/Payload/SilverMoonTerminal.app`
- IPA：`mobile/build/SilverMoonTerminal-unsigned.ipa`

`npm run mobile:ios` 默认使用 ad-hoc 签名（`codesign --sign -`），生成的是**未签名 IPA**。在没有 Apple 开发者证书的机器上不能直接安装到真机；可用 Xcode / Sideloadly / AltStore 用自己的 Apple ID 重签，或提供证书后：

```bash
CODESIGN_IDENTITY="Apple Development: Your Name (TEAMID)" npm run mobile:ios
```

如需嵌入描述文件，把 `embedded.mobileprovision` 放到 `mobile/ios/`，构建脚本会自动拷贝。

也可以直接用 Xcode 打开 `mobile/ios/SilverMoon.xcodeproj`，在 target 的 Signing & Capabilities 里选择自己的 Team / Bundle Identifier，然后 Run 或 Archive；工程里的 `Copy Web Bundle` 阶段会先调用 `scripts/mobile/prepare-ios-web.sh`：源库 / `user.db` / `quest.db` 比打包数据新时自动重建数据，然后始终重建 Web 产物，因此直接构建也会带上最新数据。

## 数据说明

- 版本速览与首页 Changelog 会合并 `version_meta` 和 `version_additions`：7.3 只有测试服新增条目，因此显示为「测试服」，不伪造上线日期或卡池。

- 数据库是构建时的只读快照：`core.db` 约 16.8 MB，来自桌面版本地资料库。
- 祈愿捕捉站读取导出的 `gacha.json`（本机 6,167 抽、UID 188296354）；这是个人本地数据，分享 IPA 前请注意是否要去掉。
- 任务正文按章节拆成 `quests/<id>.json.gz`，仅在打开章节时加载。
- 图片只收集查询页面实际引用到的资源，按引用文件名忽略扩展名优先匹配 `images-Medium` / `mobile/image-cache`，缺失时回退 `images-Lite`，统一转成 WebP 并保留透明通道；立绘 / 卡池图约 1000px、常规图标 256px，最终约 4,963 张、109.2 MB。未引用的壁纸、网页横幅不会打包。

## 已知限制

- 未签名 IPA 需要自行签名后安装；仓库不包含开发者证书。
- 当前机器没有 iOS Simulator runtime，UI 验证通过桌面 Chrome（移动视口）与 macOS WKWebView 自定义 scheme 进行。
- 希穆兰卡复用桌面端祈愿模拟规则，支持五池、初始资源 / 补充商城、保底与大小保底、四星 UP、神铸定轨、1/10 抽、抽卡演出、记录与统计，并自动保存当前进度；不包含桌面端的多存档、自定义卡池编排和从桌面存档导入。
- 祈愿捕捉站是只读查看，不支持登录或抓取新记录。
- 任务详情、图片较多的板块首次进入会有短暂加载。

## 版本

移动端与主项目共用 `package.json` 的版本号；`npm run mobile:ios` 会把 `CFBundleShortVersionString` 同步为当前版本。

- iOS 主屏快捷操作：长按应用图标可快速进入角色、武器、食物、敌情。
- 交互：支持边缘侧滑返回，列表/详情切换带有方向性转场。

- 搜索页支持正文全文检索（介绍、故事、书籍卷文、敌人攻略、智慧宫章节等），结果显示命中上下文。

- 底部弹层：高度随内容自适应，长内容内部滚动；任意区域可向下拖动关闭。
