# 更新日志维护

> 适用范围：所有会改变用户可见行为的改动（功能、界面、数据、性能、修复、构建/发布）。
> 唯一事实来源是仓库根目录的 [`CHANGELOG.md`](CHANGELOG.md)；应用内
> **设置 → 版本信息 → 软件更新 Changelog** 直接读取这份文件。

## 1. 为什么只有一份

早期更新说明散落在 README、Release 描述和聊天记录里，发版时要重新回忆一遍，
应用内又看不到。现在统一为：

```
CHANGELOG.md（根目录，唯一内容源）
   ├── 设置 → 版本信息 → 软件更新 Changelog（Vite ?raw 导入 + 轻量解析）
   │      └── 简明视图：changelogDigest.mjs 在解析结果上归纳「新增与改进 / 问题修复」
   ├── GitHub Release 说明（发版时摘录对应版本小节）
   └── scripts/check-changelog.mjs（结构 / 日期 / 版本号门禁）
```

不要在应用里另建一份 `softwareChangelog.js` 数据，也不要在 README 里维护第二份
完整版本历史；README 只保留「当前版本 + 去哪看」。

应用内的**简明视图**由 `src/utils/changelogDigest.mjs` 从本文件实时归纳，
不需要另写一份摘要、也不用改查看器；维护时仍只在这里按用户视角写详细的一条。

## 2. 文件格式

采用 [Keep a Changelog](https://keepachangelog.com/zh-CN/1.1.0/) 的骨架，
版本号与 `package.json` 对齐：

```markdown
# 更新日志

## [Unreleased]
> 下一次发版前的新改动写在这里。
### 新增
- 世界树：新增「材料」模块，按 ID 排序并支持图标网格。

## [3.0.0-beta] - 2026-10-23
> 开发中版本，尚未发布到 GitHub Releases。
### 新增
- ...
### 修复
- ...
```

约定：

- **版本标题**：`## [版本号] - YYYY-MM-DD`；未发布用 `## [Unreleased]`，不带日期。
- **顺序**：最新的在最上面；`[Unreleased]` 永远第一。
- **版本号**：`package.json` 的 `version` + `versionTag` 用 `-` 连接
  （`3.0.0` + `beta` → `3.0.0-beta`）。发版时两处必须一致。
- **日期**：按 Asia/Shanghai 的发布日期写；同一天多个构建也只保留一个日期。
- **分类**（只写有内容的）：
  | 分类 | 用于 |
  |---|---|
  | `新增` | 新功能、新页面、新应用、新数据模块 |
  | `变更` | 已有行为/文案/交互/默认值变化 |
  | `修复` | 用户可感知的 bug 修复 |
  | `性能` | 加载、滚动、内存、包体等可度量改善 |
  | `数据` | 种子数据、图包、词条、版本数据更新 |
  | `移除` | 删除的功能或入口 |
  | `安全` | 权限、校验、敏感信息处理 |
  | `文档` / `构建` | 只影响文档或打包/发布流程的改动 |

## 3. 一条好的记录

**从用户视角写「哪里变了、现在能做什么」**，一条只写一件事。

✅ 推荐：

- 世界树：新增 GOOD 快照导入，可在扫码账号之外单独导入武器/圣遗物/成就数据。
- 养成计算器：新增武器与组合模式，组合存档可把任意数量角色/武器合计材料。
- 设置 → 版本信息：新增「软件更新 Changelog」，可查看 initial commit 以来的全部记录。
- 摹忆中枢：分层地图支持 G/B/F 切换，低缩放时回退整图，减少空白瓦片。

❌ 避免：

- `update files` / `fix bug` / `优化代码` —— 没有信息量。
- `重构 useSplitDetail` / `调整 z-index` —— 纯内部实现，用户看不懂。
- 把三件事塞进一条 200 字长句 —— 发版说明无法摘录。
- 写 commit hash、分支名、调试过程、未经验证的猜测。

涉及模块时优先带模块名（角色 / 书籍 / 世界树 / 希穆兰卡 / 设置 → 版本信息），
需要引用界面路径时用 `→`。

## 4. 日常开发流程

每完成一个用户可见的改动，在同一个提交 / PR 里：

1. 打开根目录 `CHANGELOG.md`。
2. 在 `## [Unreleased]` 下找到或新建对应分类（`### 新增` 等）。
3. 加一条 bullet；如果已有同类条目，合并成一条更完整的描述，不要重复。
4. 运行：
   ```bash
   npm run changelog:check
   ```
5. 在 PR 描述 / 提交说明里勾选「已更新 CHANGELOG.md」。

> 纯内部重构、注释、测试脚手架、依赖升级（不影响用户）可以不写；
> 但只要用户能感知到行为、性能、兼容性或数据变化，就必须写。

## 5. 发版流程

1. **确定版本号**：按 SemVer 修改 `package.json` 的 `version`；
   测试版保留 `versionTag: "beta"`，正式版置空。
2. **提升 Unreleased**：把 `## [Unreleased]` 改成
   `## [x.y.z-tag] - YYYY-MM-DD`，并在文件最上方补一个新的空 `## [Unreleased]`。
3. **校验**：
   ```bash
   npm run changelog:check
   ```
   要求最新版本小节与 `package.json` 完全一致，且每个已发布版本有日期和至少一条记录。
4. **构建 / 发布**：`npm run electron:publish`（或 `:mac` / `:win`）。
   发布脚本已内置 `changelog:check`，校验不过会直接中断。
5. **GitHub Release**：标题用 `x.y.z`，说明直接摘录对应版本小节
   （可把 `### 新增` 等改成 Release 的 Markdown 列表），不要另写一份。
6. **应用内确认**：启动应用 → 设置 → 版本信息 → 软件更新 Changelog，
   确认当前版本被标记为「当前版本」，内容与 Release 一致。

## 6. 版本号与 tag 约定

| 场景 | package.json | 应用内显示 | CHANGELOG 标题 |
|---|---|---|---|
| 正式版 | `"version": "3.0.0"`，无 `versionTag` | `v3.0.0` | `## [3.0.0] - 2026-10-23` |
| 测试版 | `"version": "3.0.0"`，`"versionTag": "beta"` | `v3.0.0-beta` | `## [3.0.0-beta] - 2026-10-23` |
| 开发中 | 同上 | 同上 | 标题带 `> 开发中，尚未发布` 说明 |

历史 tag 里出现过 `v1.0.1` / `v1.0.2` 指向同一提交、`v1.0.8` 与 `v1.0.7`
指向同一提交的情况；CHANGELOG 用合并标题（`## [1.0.1 / 1.0.2]`）保留痕迹，
不重复编造改动。

## 7. 校验与门禁

`scripts/check-changelog.mjs` 会检查：

- 根目录存在 `CHANGELOG.md`，一级标题存在；
- 第一段是 `## [Unreleased]`；
- 每个已发布版本有 `YYYY-MM-DD` 日期、至少一个分类和一条记录；
- 最新版本号与 `package.json` 的 `version` + `versionTag` 一致；
- 版本号不重复，已发布版本按日期从新到旧；
- 分类名称在约定范围内（未知分类告警，`--strict` 时失败）。

GitHub Actions 在 push / PR 时运行同一脚本；发布脚本也会在构建前运行。
失败时按提示补齐 CHANGELOG 或同步 `package.json`，不要跳过门禁。

## 8. Definition of Done

一个改动可以合并 / 发版，至少满足：

- [ ] 功能与回归测试通过（按改动范围运行对应 `npm run test:*`）。
- [ ] `CHANGELOG.md` 的 `[Unreleased]` 已写清用户可见变化（或确认无需写）。
- [ ] `npm run changelog:check` 通过。
- [ ] 若改了版本号：CHANGELOG 最新小节、`package.json`、应用内显示三处一致。
- [ ] 若改了应用内查看器：确认 `CHANGELOG.md` 能被解析、当前版本有「当前版本」标记。

## 9. 相关文件

| 文件 | 作用 |
|---|---|
| [`CHANGELOG.md`](CHANGELOG.md) | 唯一内容源（全部版本历史） |
| [`src/utils/softwareChangelog.mjs`](src/utils/softwareChangelog.mjs) | 解析器（应用与校验脚本共用） |
| [`src/utils/changelogDigest.mjs`](src/utils/changelogDigest.mjs) | 简明视图的归纳规则（从解析结果派生，不新增数据源） |
| [`src/components/SoftwareChangelogModal.jsx`](src/components/SoftwareChangelogModal.jsx) | 设置 → 版本信息里的查看器（简明 / 完整切换） |
| [`scripts/test-changelog-digest.mjs`](scripts/test-changelog-digest.mjs) | 简明摘要的纯逻辑单测（`npm run test:changelog`） |
| [`scripts/check-changelog.mjs`](scripts/check-changelog.mjs) | 结构 / 日期 / 版本号门禁 |
| [`AGENTS.md`](AGENTS.md) | AI / 自动化代理的强制流程（更新日志、测试、禁止项） |
