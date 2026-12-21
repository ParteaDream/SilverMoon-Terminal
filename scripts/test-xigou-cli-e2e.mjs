#!/usr/bin/env node
/**
 * 析构万理 · 侧车端到端集成测试
 *
 * 验证「主进程 → spawn → NDJSON 流 → 事件回调 → 取消」这条完整链路，
 * 用的是真实的 xigou 引擎与真实的原神资源包。
 *
 * 与 scripts/test-*.cjs（Electron 主进程）不同，这里不需要 Electron：
 * xigou-manager.js 只依赖 fs/path/child_process，可以直接在 Node 里驱动。
 *
 * 跑法：
 *   node scripts/test-xigou-cli-e2e.mjs
 *   XIGOU_DOTNET_PATH=/path/to/dotnet node scripts/test-xigou-cli-e2e.mjs
 *   XIGOU_TEST_INPUT=/path/to/file.blk node scripts/test-xigou-cli-e2e.mjs
 */

import { createRequire } from 'module'
import path from 'path'
import fs from 'fs'
import os from 'os'
import { fileURLToPath } from 'url'

const require = createRequire(import.meta.url)
const __dirname = path.dirname(fileURLToPath(import.meta.url))
const PROJECT_ROOT = path.join(__dirname, '..')

const { XigouManager } = require('../electron/xigou-manager.js')

let failures = 0
const ok = (name, cond, extra) => {
  if (cond) console.log(`  ✓ ${name}`)
  else { failures++; console.log(`  ✗ ${name}`, extra ?? '') }
}

const cleanupDirs = []
function makeCleanup() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'silvermoon-xigou-'))
  cleanupDirs.push(root)
  return root
}
process.on('exit', () => {
  for (const d of cleanupDirs) {
    try { fs.rmSync(d, { recursive: true, force: true }) } catch { /* 忽略 */ }
  }
})

const mgr = new XigouManager({ projectRoot: PROJECT_ROOT, isPackaged: false })

// ── 1. 前置条件 ─────────────────────────────────────────────────────────────
console.log('\n== 前置检查 ==')

const sidecar = mgr.resolveSidecar()
if (!sidecar.found) {
  console.log('  ⚠ 未找到 xigou.dll，跳过端到端测试')
  console.log('    请先运行: native/xigou/build-macos.sh')
  console.log('\n跳过（非失败）')
  process.exit(0)
}
ok('找到侧车引擎', true)

const runtime = await mgr.detectRuntime()
if (!runtime.ready) {
  console.log(`  ⚠ 运行环境未就绪（${runtime.reason}）：${runtime.message}`)
  console.log('    设置 XIGOU_DOTNET_PATH 或安装 .NET 10 后重跑')
  console.log('\n跳过（非失败）')
  process.exit(0)
}
ok('运行环境就绪', true, runtime.dotnetPath)

// ── 2. 找一个真实输入 ───────────────────────────────────────────────────────
console.log('\n== 输入数据 ==')

function findDefaultInput() {
  const gameRoot = path.join(os.homedir(), 'Games', 'miHoYo Launcher', 'games',
    'Genshin Impact Game', 'YuanShen_Data', 'StreamingAssets', 'AssetBundles', 'blocks')
  if (!fs.existsSync(gameRoot)) return null

  // 挑一个体积适中的包：太小的没有贴图，太大的跑得慢
  const dirs = fs.readdirSync(gameRoot).filter((d) => /^\d+$/.test(d)).sort()
  for (const d of dirs) {
    const full = path.join(gameRoot, d)
    if (!fs.statSync(full).isDirectory()) continue
    const files = fs.readdirSync(full).filter((f) => f.endsWith('.blk'))
      .map((f) => ({ f: path.join(full, f), size: fs.statSync(path.join(full, f)).size }))
      .filter((x) => x.size > 5 * 1024 * 1024 && x.size < 60 * 1024 * 1024)
      .sort((a, b) => a.size - b.size)
    if (files.length) return files[0].f
  }
  return null
}

const input = process.env.XIGOU_TEST_INPUT || findDefaultInput()
if (!input || !fs.existsSync(input)) {
  console.log('  ⚠ 未找到测试用资源包（可用 XIGOU_TEST_INPUT 指定），跳过')
  console.log('\n跳过（非失败）')
  process.exit(0)
}
ok(`使用真实资源包 ${path.basename(input)} (${(fs.statSync(input).size / 1048576).toFixed(1)} MB)`, true)

// ── 3. 完整导出流程 ─────────────────────────────────────────────────────────
console.log('\n== 完整导出流程 ==')

const outDir = path.join(makeCleanup(), 'out')
const events = []
const jobIds = new Set()

const unsubscribe = (() => {
  // manager 的推送目标是 webContents；测试里用 EventEmitter 直接订阅
  const handler = (payload) => { events.push(payload); if (payload.jobId) jobIds.add(payload.jobId) }
  mgr.on('event', handler)
  return () => mgr.off('event', handler)
})()

const started = await mgr.start(
  { inputs: [input], outputDir: outDir, options: { types: ['Texture2D', 'TextAsset'], silent: true } },
  null
)
ok('任务启动成功', started.success, started.error)
if (!started.success) { console.log('\n无法启动，终止'); process.exit(1) }
jobIds.add(started.jobId)

// 等待结束事件
const finished = await new Promise((resolve) => {
  const check = () => {
    const f = events.find((e) => e.type === 'finished' && e.jobId === started.jobId)
    if (f) return resolve(f)
    setTimeout(check, 100)
  }
  check()
  setTimeout(() => resolve(null), 10 * 60 * 1000)
})

ok('收到 finished 事件', finished !== null)
if (!finished) { unsubscribe(); process.exit(1) }

ok(`任务状态为 succeeded（实际 ${finished.state}，exitCode=${finished.exitCode}）`, finished.state === 'succeeded')
ok('收到 hello 事件', events.some((e) => e.type === 'hello'))
ok('收到 phase 事件', events.some((e) => e.type === 'phase'))
ok('收到 progress 事件', events.some((e) => e.type === 'progress'))
ok('收到 asset 事件', events.some((e) => e.type === 'asset'))
ok('收到 summary 事件', events.some((e) => e.type === 'summary'))

const summaryEv = events.find((e) => e.type === 'summary')
console.log(`  summary: 导出 ${summaryEv?.exported} / 跳过 ${summaryEv?.skipped} / 共 ${summaryEv?.total}，用时 ${summaryEv?.elapsedMs} ms`)

// ── 4. 产物验证 ─────────────────────────────────────────────────────────────
console.log('\n== 产物验证 ==')

const exported = events.filter((e) => e.type === 'exported')
ok('exported 事件带真实文件路径（非目录）',
  exported.length > 0 && exported.every((e) => e.path && path.extname(e.path).length > 1),
  exported[0]?.path)

const onDisk = exported.filter((e) => fs.existsSync(e.path))
ok(`导出的文件确实落盘（${onDisk.length}/${exported.length}）`,
  exported.length > 0 && onDisk.length === exported.length)

if (onDisk.length) {
  const png = onDisk.find((e) => e.path.endsWith('.png'))
  if (png) {
    const head = fs.readFileSync(png.path).subarray(0, 8)
    const isPng = head[0] === 0x89 && head[1] === 0x50 && head[2] === 0x4E && head[3] === 0x47
    ok(`PNG 文件头合法（${path.basename(png.path)}）`, isPng)
  }
}

const skipped = events.filter((e) => e.type === 'skipped')
ok('skipped 事件带可读原因',
  skipped.length === 0 || skipped.every((e) => typeof e.reason === 'string' && e.reason.length > 0),
  skipped[0]?.reason)

const job = mgr.getJob(started.jobId)
ok('任务注册表可查询', job !== null)
ok('注册表计数与事件一致', job.counters.exported === exported.length,
  `job=${job.counters.exported} events=${exported.length}`)
ok('注册表保留最近导出（供 UI 渲染）', Array.isArray(job.recentExported))

// ── 5. 取消流程 ─────────────────────────────────────────────────────────────
console.log('\n== 取消流程 ==')

// 构造一个「足够慢但不会被规模闸门拦下」的输入。
//
// 早先这里直接传资源包所在目录，但那正是闸门要拦的输入（整个 blocks/00 有 55 GB），
// 于是任务在 1.5 秒的等待期内就以失败收场，取消无从发生。
// 改为用软链指向约 20 个资源包（约 0.9 GB，估算约 3 GB，远低于阈值），
// 既能跑上数秒，又不触发闸门。
const cancelOut = path.join(makeCleanup(), 'cancel-out')
const cancelDir = path.join(makeCleanup(), 'cancel-input')
fs.mkdirSync(cancelDir, { recursive: true })
{
  const srcDir = path.dirname(input)
  const sibs = fs.readdirSync(srcDir).filter((f) => f.endsWith('.blk')).slice(0, 20)
  ok(`构造取消用输入（${sibs.length} 个资源包软链）`, sibs.length >= 3, `找到 ${sibs.length} 个`)
  sibs.forEach((f, i) => fs.symlinkSync(path.join(srcDir, f), path.join(cancelDir, `c${String(i).padStart(3, '0')}.blk`)))
}

const cancelRes = await mgr.start(
  { inputs: [cancelDir], outputDir: cancelOut, options: { types: ['Texture2D'], silent: true } },
  null
)
ok('启动可用于取消的任务', cancelRes.success, cancelRes.error)

if (cancelRes.success) {
  // 等引擎真正跑起来再取消，避免取消发生在 spawn 之前
  await new Promise((r) => setTimeout(r, 1500))
  const res = mgr.cancel(cancelRes.jobId)
  ok('取消调用被接受', res.success, res.error)

  const cancelFinished = await new Promise((resolve) => {
    const check = () => {
      const f = events.find((e) => e.type === 'finished' && e.jobId === cancelRes.jobId)
      if (f) return resolve(f)
      setTimeout(check, 100)
    }
    check()
    setTimeout(() => resolve(null), 20000)
  })

  ok('取消后任务结束', cancelFinished !== null)
  ok(`取消后状态为 cancelled（实际 ${cancelFinished?.state}）`, cancelFinished?.state === 'cancelled')
}

// ── 6. 规模闸门 ─────────────────────────────────────────────────────────────
//
// 引擎会把解析结果常驻内存（实测每个 45 MB 资源包约 140 MB 峰值），
// 而原神的 blocks/ 目录有 55 GB —— 照单全收需要约 200 GB 内存。
// 因此加载前必须拦截。这里用**稀疏文件**构造超大输入：
// 逻辑体积够大能触发闸门，但不占实际磁盘，测试因此不依赖真实游戏数据。
console.log('\n== 规模闸门 ==')

{
  const bigDir = path.join(makeCleanup(), 'big-input')
  fs.mkdirSync(bigDir, { recursive: true })

  // 60 个 1 GB 稀疏文件 = 逻辑 60 GB
  const { execFileSync } = await import('child_process')
  for (let i = 0; i < 60; i++) {
    const f = path.join(bigDir, `b${String(i).padStart(4, '0')}.blk`)
    execFileSync('truncate', ['-s', '1G', f])
  }

  // 注意：稀疏文件用 du 看到的是「实际占用」（0B），必须按逻辑大小统计，
  // 否则日志会显示成「构造了 0B 的输入」，看起来像测试没生效。
  const logicalBytes = fs.readdirSync(bigDir)
    .reduce((sum, f) => sum + fs.statSync(path.join(bigDir, f)).size, 0)
  ok(`构造超大输入（逻辑 ${(logicalBytes / 1073741824).toFixed(0)} GB，稀疏不占盘）`, logicalBytes > 50 * 1024 ** 3)

  const outDir = path.join(makeCleanup(), 'big-out')
  const r = await mgr.start({ inputs: [bigDir], outputDir: outDir, options: { silent: true } }, null)
  ok('启动被接受（判定在引擎侧）', r.success, r.error)

  if (r.success) {
    const f = await new Promise((resolve) => {
      const check = () => {
        const hit = events.find((e) => e.type === 'finished' && e.jobId === r.jobId)
        if (hit) return resolve(hit)
        setTimeout(check, 100)
      }
      check()
      setTimeout(() => resolve(null), 120000)
    })
    ok('任务以失败收场（未开始加载）', f && f.state === 'failed', f ? `state=${f.state}` : 'TIMEOUT')

    const errEv = events.find((e) => e.type === 'error' && e.jobId === r.jobId)
    ok('给出规模过大的明确原因', Boolean(errEv) && /规模过大/.test(errEv.message), errEv?.message?.slice(0, 70))

    // 关键：不能留下空目录（说明确实在创建输出目录之前就拦下了）
    ok('未创建输出目录', !fs.existsSync(outDir), outDir)
  }
}

{
  // 符号链接必须被正确计入体积。
  // .NET 的 FileInfo.Length 对软链返回的是**链接本身**的大小（22 字节），
  // 直接求和会让把游戏目录做成软链的用户拿到「0 MB」的估算，闸门形同虚设。
  const linkDir = path.join(makeCleanup(), 'link-input')
  fs.mkdirSync(linkDir, { recursive: true })

  const { execFileSync } = await import('child_process')
  const target = path.join(linkDir, 'real.blk')
  execFileSync('truncate', ['-s', '1G', target])
  for (let i = 0; i < 40; i++) fs.symlinkSync(target, path.join(linkDir, `l${i}.blk`))

  const outDir = path.join(makeCleanup(), 'link-out')
  const r = await mgr.start({ inputs: [linkDir], outputDir: outDir, options: { silent: true } }, null)
  ok('软链输入启动被接受', r.success, r.error)

  if (r.success) {
    const f = await new Promise((resolve) => {
      const check = () => {
        const hit = events.find((e) => e.type === 'finished' && e.jobId === r.jobId)
        if (hit) return resolve(hit)
        setTimeout(check, 100)
      }
      check()
      setTimeout(() => resolve(null), 120000)
    })
    // 41 个 1 GB（1 个真文件 + 40 个软链）→ 应被拦下
    ok('软链体积被正确计入（闸门生效）', f && f.state === 'failed', f ? `state=${f.state}` : 'TIMEOUT')
    ok('软链输入也未创建输出目录', !fs.existsSync(outDir))
  }
}

// ── 7. 错误处理 ─────────────────────────────────────────────────────────────
console.log('\n== 错误处理 ==')

{
  const r = await mgr.start({ inputs: [], outputDir: '/tmp/x' }, null)
  ok('空输入被拒绝', r.success === false && /输入/.test(r.error))
}
{
  const r = await mgr.start({ inputs: ['/tmp'], outputDir: '' }, null)
  ok('空输出目录被拒绝', r.success === false && /目录/.test(r.error))
}
{
  const r = await mgr.start({ inputs: ['/definitely/not/here.blk'], outputDir: path.join(makeCleanup(), 'x'), options: { silent: true } }, null)
  // 引擎对不存在的路径会记日志并以非 0 退出，manager 应如实报告失败而不是崩溃
  ok('不存在的输入不导致崩溃', typeof r.success === 'boolean', JSON.stringify(r))
  if (r.success) {
    const f = await new Promise((resolve) => {
      const check = () => {
        const hit = events.find((e) => e.type === 'finished' && e.jobId === r.jobId)
        if (hit) return resolve(hit)
        setTimeout(check, 100)
      }
      check()
      setTimeout(() => resolve(null), 60000)
    })
    ok('不存在的输入以失败收场', f && f.state === 'failed', f?.state)
  }
}

unsubscribe()

console.log(failures === 0 ? '\n全部通过' : `\n${failures} 项失败`)
process.exit(failures === 0 ? 0 : 1)
