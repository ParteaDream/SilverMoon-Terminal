# AGENTS.md

本文件面向在本仓库里工作的 AI / 自动化代理，补充 `README.md` 与
[`CHANGELOG_GUIDE.md`](CHANGELOG_GUIDE.md) 之外的**强制流程**。

## 每次改动前后

1. 先读 `README.md` 的相关板块与开发约定；
   涉及外观 / 布局 / 键盘操作时，按对应铁律执行。
2. 改动尽量小步、可验证；优先复用现有组件与工具（`useOverlay`、
   `useSplitDetail`、`useGallerySize`、`src/utils/*` 里的纯逻辑）。
3. 跑与改动范围匹配的测试；至少保证 `npm run build` 通过。
4. 按下面的规则更新 `CHANGELOG.md`，并运行 `npm run changelog:check`。

## 更新日志是硬性要求

`CHANGELOG.md` 是软件更新日志的唯一事实来源，应用内
**设置 → 版本信息 → 软件更新 Changelog** 直接读取它。

- 任何**用户可见**的新增 / 变更 / 修复 / 性能 / 数据更新，
  都要在 `## [Unreleased]` 下补一条；纯内部重构可不写。
- 从用户视角写「哪里变了、现在能做什么」，带模块名，一条只写一件事。
- 不要新建第二份 changelog 数据文件，也不要把完整历史复制进 README。
- 发版时把 `[Unreleased]` 提升为 `## [x.y.z-tag] - YYYY-MM-DD`，
  并让 `package.json` 的 `version` + `versionTag` 与最新版本小节一致。
- 详细格式、分类、发版步骤与反例见
  [`CHANGELOG_GUIDE.md`](CHANGELOG_GUIDE.md)。

## 常用校验命令

```bash
npm run changelog:check     # CHANGELOG 结构 / 日期 / 版本号门禁
npm run build               # Vite 构建（含 CHANGELOG.md?raw 导入）
npm run audit:keyboard      # 键盘 / 浮层 / 透明度静态审计
npm run test:keyboard       # 键盘基建单测
npm run test:hidden -- <测试命令> # 测试窗口不显示 / 不抢焦点（SILVERMOON_TEST_BACKGROUND=1）
```

按改动范围另跑 `test:*`（见 `package.json` 与 README 的「测试与性能基准」）。
发布脚本 `electron:publish*` 已内置 `changelog:check`。

## 不要做的事

- 不要跳过 `changelog:check` 或手动改校验脚本放行。
- 不要用 `fs.linkSync` / `fs.copyFileSync` 搬图包（原因见 `scripts/lib/sandbox.cjs` 顶部）。
- 不要新增裸 `keydown` 监听或不接 `useOverlay` 的全屏浮层。
- 不要提交只改版本号、不改 CHANGELOG 的「空发版」。
