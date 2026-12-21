#!/usr/bin/env node
// ═══════════════════════════════════════════════════════════════════════════
// check-manager-surface.mjs — 钉住 XigouManager 的对外方法
//
// 为什么需要这个：我（AI）在改 `electron/xigou-manager.js` 时，用「从 A 到 B 的
// 区块替换」重写过几次代码，**每次都把夹在 A 和 B 之间的无关方法一起删掉了**：
//
//   * 重写资源库索引时吞掉了整个「资源定位」后端（buildPackageIndex 等 5 个方法）
//   * 重写流式读取时吞掉了 `_streamLibraryIndex` 与 `_libraryStats`
//
// 每一次 `vite build` 都是成功的、大部分测试也是过的 —— 因为被删的方法
// 只在特定功能路径上才会被调用，直到用户点到那个功能才报
// 「xxx is not a function」。
//
// 这个检查把「必须存在的方法」写成清单，任何一次误删都会在 `npm run lint:components`
// 阶段立刻失败，而不是等到用户手上。
// ═══════════════════════════════════════════════════════════════════════════

import path from 'path'
import fsSync from 'fs'
import { createRequire } from 'module'
import { fileURLToPath } from 'url'

const require = createRequire(import.meta.url)
const __dirname = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(__dirname, '..')

// 分组只是为了失败信息好读；任何一组缺失都会失败。
const REQUIRED = {
  '批量解包': [
    'startBatch', '_runBatchLoop', '_spawnBatch', '_startWatchdog',
    '_buildBatches', '_buildArgs', '_finish', '_spawnEnv', '_buildCommand',
  ],
  '暂停 / 续跑': [
    'pause', 'resumeJob', 'cancel', 'previewResume', 'scanGameDir',
    '_diffPackages', '_snapshotPackages', '_loadState', '_saveState',
    '_loadStateWithMigration', '_isDone', '_markDone',
  ],
  '空间估算': ['estimateOutputSpace'],
  '资源定位（包体索引）': [
    '_indexPath', 'loadPackageIndex', 'buildPackageIndex', '_runDryRun', 'searchPackageIndex',
  ],
  '资源库（磁盘索引）': [
    'scanLibrary', 'buildLibraryIndex', 'libraryIndexInfo', 'libraryStats',
    '_libraryStats', 'queryLibraryIndex', 'libraryPageFromHits',
    '_librarySortKeys', '_streamLibraryIndex', 'libraryIndexPath',
  ],
  '运行时与环境': [
    'detectRuntime', 'listGames', 'allowMediaRoot', '_runDotnet',
    'resolveSidecar', '_trackWebContents', '_push', '_pushNow',
  ],
  '任务查询': ['getActiveSummaries', 'getJob', '_gcFinished', '_summary'],
}

// IPC 入口：管理器方法名 → preload 暴露给渲染进程的名字。
// 两边不是简单驼峰对应（xigouBuildIndex 而非 xigouBuildPackageIndex），
// 所以显式写出来，而不是靠猜。
const IPC_ENTRYPOINTS = {
  detectRuntime: 'xigouDetectRuntime',
  listGames: 'xigouListGames',
  startBatch: 'xigouStartBatch',
  cancel: 'xigouCancel',
  pause: 'xigouPause',
  resumeJob: 'xigouResumeJob',
  previewResume: 'xigouPreviewResume',
  scanGameDir: 'xigouScanGame',
  buildPackageIndex: 'xigouBuildIndex',
  loadPackageIndex: 'xigouLoadIndex',
  searchPackageIndex: 'xigouSearchIndex',
  scanLibrary: 'xigouScanLibrary',
  buildLibraryIndex: 'xigouBuildLibraryIndex',
  libraryIndexInfo: 'xigouLibraryIndexInfo',
  libraryStats: 'xigouLibraryStats',
  queryLibraryIndex: 'xigouQueryLibrary',
}

let failures = 0

let mgr
try {
  const { XigouManager } = require(path.join(ROOT, 'electron', 'xigou-manager.js'))
  mgr = new XigouManager({ projectRoot: ROOT })
} catch (e) {
  console.error(`\n  ✗ 无法加载 electron/xigou-manager.js：${e.message}\n`)
  process.exit(1)
}

for (const [group, names] of Object.entries(REQUIRED)) {
  const missing = names.filter((n) => typeof mgr[n] !== 'function')
  if (missing.length) {
    failures += missing.length
    console.error(`  ✗ ${group}：缺少 ${missing.join(', ')}`)
  }
}

// 额外守一道：这些名字出现在 IPC 注册里，界面就是靠它们工作的。
// 逐个从源码里核对，防止「方法还在但名字改了」这种更隐蔽的破坏。
const fs = fsSync
const mainSrc = fs.readFileSync(path.join(ROOT, 'electron', 'main.js'), 'utf8')
const preloadSrc = fs.readFileSync(path.join(ROOT, 'electron', 'preload.js'), 'utf8')
for (const [name, exposed] of Object.entries(IPC_ENTRYPOINTS)) {
  if (typeof mgr[name] !== 'function') {
    failures++
    console.error(`  ✗ IPC 入口 ${name} 在管理器里不存在`)
  }
  if (!preloadSrc.includes(exposed + ':')) {
    failures++
    console.error(`  ✗ preload 未暴露 ${exposed}（界面会拿不到这个能力）`)
  }
}

if (failures) {
  console.error(`\n结果: ${failures} 处缺失 —— 很可能是区块替换误删了方法，请检查。\n`)
  process.exit(1)
}

const total = Object.values(REQUIRED).reduce((a, b) => a + b.length, 0)
console.log(`  ✓ XigouManager 的 ${total} 个方法全部就位（含 ${Object.keys(IPC_ENTRYPOINTS).length} 个 IPC 入口）`)
console.log('  ✓ 未发现区块替换造成的误删')
