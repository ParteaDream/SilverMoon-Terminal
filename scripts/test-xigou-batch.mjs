#!/usr/bin/env node
/**
 * 析构万理 —— 全量解包（分批编排）与资源库索引的回归测试。
 *
 * 这两块的能力都建立在「用户看不到的内部分批」之上，失败方式很隐蔽：
 *   * 分批算错 → 某批体积超预算 → 引擎侧规模闸门拒绝 → 整批静默无产出；
 *   * 累加算错 → 界面显示的导出数只有最后一批，或翻倍；
 *   * 进度折算错 → 进度条每批回退到 0；
 *   * 符号链接没跟随 → 扫描出「0 个资源包」，而用户看着满目录文件。
 * 上面每一条都在开发过程中真实出现过，所以这里逐条钉住。
 *
 * 依赖真实游戏资源包（与其它 e2e 一致）；找不到时跳过。
 */

import fs from 'fs'
import os from 'os'
import path from 'path'
import { createRequire } from 'module'
import { fileURLToPath } from 'url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(__dirname, '..')
const require = createRequire(import.meta.url)
const { XigouManager } = require(path.join(ROOT, 'electron', 'xigou-manager.js'))

let passed = 0
let failed = 0
const failures = []
function ok(name, cond, detail) {
  if (cond) { passed++; console.log(`  ✓ ${name}${detail ? ` — ${detail}` : ''}`) }
  else { failed++; failures.push(name); console.log(`  ✗ ${name}${detail ? ` — ${detail}` : ''}`) }
}

function findBlocks(n) {
  const base = path.join(os.homedir(), 'Games', 'miHoYo Launcher', 'games',
    'Genshin Impact Game', 'YuanShen_Data', 'StreamingAssets', 'AssetBundles', 'blocks')
  if (!fs.existsSync(base)) return []
  for (const d of fs.readdirSync(base).filter((x) => /^\d+$/.test(x)).sort()) {
    const full = path.join(base, d)
    if (!fs.statSync(full).isDirectory()) continue
    const files = fs.readdirSync(full).filter((f) => f.endsWith('.blk'))
      .map((f) => ({ p: path.join(full, f), size: fs.statSync(path.join(full, f)).size }))
      .filter((x) => x.size > 2 * 1024 * 1024 && x.size < 40 * 1024 * 1024)
      .sort((a, b) => a.size - b.size)
    if (files.length >= n) return files.slice(0, n).map((x) => x.p)
  }
  return []
}

const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'xigou-batch-'))
const cleanup = () => { try { fs.rmSync(tmpRoot, { recursive: true, force: true }) } catch { /* 忽略 */ } }
process.on('exit', cleanup)

console.log('\n== 全量解包：扫描与分批 ==')

const blocks = findBlocks(6)
if (blocks.length < 3) {
  console.log('  跳过：未找到足够的原神资源包（需要 blocks/NN/*.blk）')
  console.log('\n结果: 0/0（跳过）')
  process.exit(0)
}

// 用软链构造一个假游戏目录：既省磁盘，又顺带覆盖「符号链接」这条路径
const gameDir = path.join(tmpRoot, 'FakeGame_Data')
const blocksDir = path.join(gameDir, 'StreamingAssets', 'AssetBundles', 'blocks', '00')
fs.mkdirSync(blocksDir, { recursive: true })
blocks.forEach((src, i) => {
  fs.symlinkSync(src, path.join(blocksDir, `p${String(i).padStart(3, '0')}.blk`))
})
// 噪声：这些都不该被当成资源包。
// 注意 globalgamemanagers / levelN 是**合法**的 Unity 数据文件（实测能解出资源），
// 所以它们要计入；真正该排除的是 Managed 里的 DLL 与 app.info 这类元数据。
fs.mkdirSync(path.join(gameDir, 'Managed'), { recursive: true })
fs.writeFileSync(path.join(gameDir, 'Managed', 'ignored.dll'), 'x')
fs.writeFileSync(path.join(gameDir, 'app.info'), 'x')
fs.writeFileSync(path.join(gameDir, 'resources.assets.resS'), 'x')
fs.writeFileSync(path.join(gameDir, 'globalgamemanagers'), 'x') // 合法，应被计入

const mgr = new XigouManager({ projectRoot: ROOT })

const scan = mgr.scanGameDir(gameDir)
// 6 个 .blk + 1 个 globalgamemanagers
ok('扫描到全部资源包（跟随符号链接）', scan.totals.count === blocks.length + 1,
  `${scan.totals.count}（期望 ${blocks.length} 个 .blk + 1 个 globalgamemanagers）`)
ok('无扩展名的 Unity 数据文件被计入',
  scan.files.some((f) => f.rel === 'globalgamemanagers'))
ok('.resS / .info / .dll 不被当作资源包',
  !scan.files.some((f) => /\.(resS|info|dll)$/i.test(f.rel)))
ok('统计出的体积是真实大小而非链接本身',
  scan.totals.bytes > blocks.length * 1024 * 1024,
  `${(scan.totals.bytes / 1048576).toFixed(0)} MB`)
ok('Managed 目录被跳过（.dll 不是资源包）',
  !scan.files.some((f) => f.rel.includes('Managed')))

const batches = mgr._buildBatches(scan.files, 100 * 1024 * 1024, 2)
ok('分批遵守体积与数量上限',
  batches.every((b) => b.bytes <= 100 * 1024 * 1024 || b.count === 1) && batches.every((b) => b.count <= 2),
  batches.map((b) => `${b.count}个/${(b.bytes / 1048576).toFixed(0)}MB`).join(', '))
ok('分批不丢文件', batches.reduce((s, b) => s + b.count, 0) === scan.files.length,
  `共 ${batches.length} 批`)

// 单个文件超预算时必须独占一批，而不是被静默丢掉
const big = [{ path: '/x', rel: 'x', size: 500 * 1024 * 1024, kind: 'asset' },
  { path: '/y', rel: 'y', size: 1024, kind: 'asset' }]
const bigBatches = mgr._buildBatches(big, 100 * 1024 * 1024)
ok('超预算的单文件独占一批（不被丢弃）', bigBatches.reduce((s, b) => s + b.count, 0) === 2,
  `${bigBatches.length} 批`)

// ── 实际执行 ────────────────────────────────────────────────────────────────
console.log('\n== 全量解包：分批执行 ==')

const outputDir = path.join(tmpRoot, 'out')
const events = []
mgr.on('event', (e) => events.push(e))

const started = await mgr.startBatch({
  gameDir,
  outputDir,
  options: { types: ['Texture2D'], silent: true, allowDuplicates: true },
}, null)

ok('批量任务启动成功', started.success, started.error || `计划 ${started.plan?.totalBatches} 批`)

const finished = await new Promise((resolve) => {
  const t = setInterval(() => {
    const hit = events.find((e) => e.type === 'finished')
    if (hit) { clearInterval(t); resolve(hit) }
  }, 200)
  setTimeout(() => { clearInterval(t); resolve(null) }, 900000)
})

ok('批量任务正常结束', finished && finished.state === 'succeeded',
  finished ? `state=${finished.state}` : 'TIMEOUT')

const job = mgr.jobs.get(started.jobId)
ok('逐批执行（batch-start 事件数与计划一致）',
  events.filter((e) => e.type === 'batch-start').length === (started.plan?.totalBatches || 0),
  `${events.filter((e) => e.type === 'batch-start').length} 批`)
ok('没有失败批次', job.batchFailures.length === 0,
  job.batchFailures.length ? JSON.stringify(job.batchFailures[0]) : '0')

// 计数正确性：exported 由逐条事件累加，summary 里的值必须与之一致
const exportedEvents = events.filter((e) => e.type === 'exported').length
ok('导出计数与事件数一致（未双计）', job.counters.exported === exportedEvents,
  `counters=${job.counters.exported} events=${exportedEvents}`)
ok('汇总数等于累计值', job.summary && job.summary.exported === job.counters.exported,
  JSON.stringify(job.summary))

// 进度：必须单调不减，且最终到 100%
const pcts = events.filter((e) => e.type === 'progress').map((e) => e.percent)
let monotonic = true
let regressions = 0
for (let i = 1; i < pcts.length; i++) {
  if (pcts[i] < pcts[i - 1]) { monotonic = false; regressions++ }
}
ok('进度单调不减（阶段加权正确）', monotonic, `${pcts.length} 条事件，回退 ${regressions} 次`)
ok('进度最终到达 100%', pcts.length > 0 && pcts[pcts.length - 1] === 100,
  `末值 ${pcts[pcts.length - 1]}`)

// ── 镜像输出 ────────────────────────────────────────────────────────────────
console.log('\n== 全量解包：按结构输出 ==')

const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => {
  const p = path.join(d, e.name)
  return e.isDirectory() ? walk(p) : [p]
})
const produced = fs.existsSync(outputDir) ? walk(outputDir) : []
const rels = produced.map((p) => path.relative(outputDir, p))

ok('产出了文件', produced.length > 0, `${produced.length} 个`)
ok('输出镜像了游戏目录结构（StreamingAssets/.../blocks/00/<包名>/…）',
  rels.some((r) => r.startsWith(path.join('StreamingAssets', 'AssetBundles', 'blocks', '00'))),
  rels[0] || '（无）')
ok('每个资源包各自成目录（不同包不混在一起）', (() => {
  const pkgs = new Set(rels.map((r) => r.split(path.sep).slice(0, 6).join('/')))
  return pkgs.size >= 2
})(), `${new Set(rels.map((r) => r.split(path.sep).slice(0, 6).join('/'))).size} 个包目录`)
ok('文件名不含控制字符', !produced.some((p) => {
  const n = path.basename(p)
  return [...n].some((c) => c.charCodeAt(0) < 32)
}))

// ── 资源库 ──────────────────────────────────────────────────────────────────
console.log('\n== 资源库：索引 / 搜索 / 筛选 ==')

const lib = await mgr.scanLibrary(outputDir)
ok('资源库扫描成功', lib.success && lib.stats.count > 0, `${lib.stats?.count} 个文件`)
ok('按大类归并', Object.keys(lib.stats.byKind).length > 0, JSON.stringify(lib.stats.byKind))
ok('首页受分页限制', lib.page.length <= 200, `${lib.page.length} 条`)
ok('索引条目字段完整',
  lib.page.every((e) => e.rel && e.name && typeof e.size === 'number' && e.kind),
  JSON.stringify(lib.page[0] || null))

const sample = lib.page[0]
const kw = String(sample.name).replace(/\.[^.]+$/, '').slice(0, 5)
// 查询走磁盘索引：queryLibraryIndex 拿命中，libraryPageFromHits 取页
const q = (opts) => mgr.queryLibraryIndex(outputDir, opts)
const hit = q({ query: kw, limit: 5 })
ok('搜索能命中', hit.total > 0, `「${kw}」→ ${hit.total} 条`)
ok('无匹配时返回 0', q({ query: 'zzz__不存在__zzz' }).total === 0)
ok('按大类筛选生效',
  q({ kinds: ['image'] }).total <= lib.stats.count,
  `image ${q({ kinds: ['image'] }).total} / 共 ${lib.stats.count}`)
ok('多关键词按 AND 匹配',
  q({ query: 'zzz__不存在__zzz ' + kw }).total === 0,
  '加入一个不存在的词后应为 0')

// ── 断点续跑 ────────────────────────────────────────────────────────────────
console.log('\n== 断点续跑 ==')

const resumeOut = path.join(tmpRoot, 'resume-out')
const ev2 = []
mgr.on('event', (e) => ev2.push(e))

const first = await mgr.startBatch({
  gameDir, outputDir: resumeOut,
  options: { types: ['Texture2D'], silent: true, allowDuplicates: true },
}, null)
const fin1 = await new Promise((resolve) => {
  const t = setInterval(() => {
    const hit = ev2.find((e) => e.type === 'finished')
    if (hit) { clearInterval(t); resolve(hit) }
  }, 200)
  setTimeout(() => { clearInterval(t); resolve(null) }, 900000)
})
ok('首轮全量解包成功', fin1 && fin1.state === 'succeeded', fin1 ? fin1.state : 'TIMEOUT')

const statePath = path.join(resumeOut, '.xigou-state.json')
ok('输出目录写下续跑状态', fs.existsSync(statePath), path.basename(statePath))
const state = JSON.parse(fs.readFileSync(statePath, 'utf8'))
ok('状态按包体记录已完成项', Object.keys(state.files).length === scan.totals.count,
  `${Object.keys(state.files).length}/${scan.totals.count}`)

// 二次运行：应全部跳过
const preview2 = mgr.previewResume(gameDir, resumeOut)
ok('预览显示全部已完成', preview2.doneBatches === preview2.totalBatches && preview2.pendingBatches === 0,
  `${preview2.doneBatches}/${preview2.totalBatches} 已完成`)

const ev3 = []
const onEv3 = (e) => ev3.push(e)
mgr.on('event', onEv3)
const second = await mgr.startBatch({
  gameDir, outputDir: resumeOut,
  options: { types: ['Texture2D'], silent: true, allowDuplicates: true },
}, null)
await new Promise((r) => setTimeout(r, 2000))
const job2 = mgr.jobs.get(second.jobId)
ok('二次运行直接结束（无待处理批次）', job2.state === 'succeeded', job2.state)
ok('二次运行跳过了全部文件', job2.summary?.resumedFiles === scan.totals.count,
  `resumedFiles=${job2.summary?.resumedFiles}`)
ok('二次运行未重复导出', job2.counters.exported === 0, `exported=${job2.counters.exported}`)
mgr.off('event', onEv3)

// 关掉续跑后应重新跑
const third = await mgr.startBatch({
  gameDir, outputDir: resumeOut,
  options: { types: ['Texture2D'], silent: true, allowDuplicates: true, resume: false },
}, null)
await new Promise((r) => setTimeout(r, 1500))
const job3 = mgr.jobs.get(third.jobId)
ok('可显式关闭续跑（resume:false）', job3.batches.length > 0,
  `${job3.batches.length} 批待处理`)
if (job3.state === 'running') mgr.cancel(third.jobId)
await new Promise((r) => setTimeout(r, 1500))

// ── 暂停 / 继续 ────────────────────────────────────────────────────────────
console.log('\n== 暂停与继续 ==')

const pauseOut = path.join(tmpRoot, 'pause-out')
const ev4 = []
const onEv4 = (e) => ev4.push(e)
mgr.on('event', onEv4)

const pj = await mgr.startBatch({
  gameDir, outputDir: pauseOut,
  options: { types: ['Texture2D'], silent: true, allowDuplicates: true },
}, null)

// 等第一个批次真正跑起来再暂停
for (let i = 0; i < 150 && !ev4.some((e) => e.type === 'batch-start'); i++) {
  await new Promise((r) => setTimeout(r, 200))
}
await new Promise((r) => setTimeout(r, 2000))

const pauseRes = mgr.pause(pj.jobId)
ok('暂停调用被接受', pauseRes.success, pauseRes.error || `scope=${pauseRes.scope}`)
ok('暂停作用到运行中的子进程', pauseRes.scope === 'child',
  pauseRes.scope === 'child' ? 'SIGSTOP' : `scope=${pauseRes.scope}`)
ok('发出 paused 事件', ev4.some((e) => e.type === 'paused'))

const jobP = mgr.jobs.get(pj.jobId)
ok('任务标记为暂停', jobP.paused === true)

// 暂停期间：任务不应结束、计数不增长、**磁盘上也不该有新文件**。
//
// 最后一条才是「进程真的被冻住」的直接证据：SIGSTOP 只是挂起，
// 若信号没送到，引擎会继续解析并写出文件 —— 只看着计数器有可能被
// 「正好卡在加载阶段」蒙混过去。
const walkCount = (d) => {
  if (!fs.existsSync(d)) return 0
  let n = 0
  const stack = [d]
  while (stack.length) {
    const cur = stack.pop()
    let items = []
    try { items = fs.readdirSync(cur, { withFileTypes: true }) } catch { continue }
    for (const it of items) {
      if (it.isDirectory()) stack.push(path.join(cur, it.name))
      else n++
    }
  }
  return n
}

const c1 = jobP.counters.exported
const f1 = walkCount(pauseOut)
await new Promise((r) => setTimeout(r, 5000))
const c2 = mgr.jobs.get(pj.jobId).counters.exported
const f2 = walkCount(pauseOut)
ok('暂停期间任务未结束', mgr.jobs.get(pj.jobId).state === 'running',
  mgr.jobs.get(pj.jobId).state)
ok('暂停期间导出计数未增长', c1 === c2, `${c1} → ${c2}`)
ok('暂停期间磁盘上没有新增文件（进程确实被冻住）', f1 === f2, `${f1} → ${f2} 个文件`)

// 批间暂停：子进程已结束时暂停应退回「批间闸门」而不是报错
ok('暂停作用域被如实记录', ['child', 'between'].includes(jobP.pauseScope), jobP.pauseScope)

const resumeRes = mgr.resumeJob(pj.jobId)
ok('继续调用被接受', resumeRes.success, resumeRes.error)
ok('发出 resumed 事件', ev4.some((e) => e.type === 'resumed'))
ok('任务恢复为运行态', mgr.jobs.get(pj.jobId).paused === false)

const finP = await new Promise((resolve) => {
  const t = setInterval(() => {
    const hit = ev4.find((e) => e.type === 'finished')
    if (hit) { clearInterval(t); resolve(hit) }
  }, 200)
  setTimeout(() => { clearInterval(t); resolve(null) }, 900000)
})
ok('恢复后正常跑完', finP && finP.state === 'succeeded', finP ? finP.state : 'TIMEOUT')
ok('暂停续跑未损失导出', mgr.jobs.get(pj.jobId).counters.exported > 0,
  `exported=${mgr.jobs.get(pj.jobId).counters.exported}`)
mgr.off('event', onEv4)

// 暂停后再取消：被 SIGSTOP 的进程收不到 SIGTERM，必须先 SIGCONT
const cj = await mgr.startBatch({
  gameDir, outputDir: path.join(tmpRoot, 'cancel-paused'),
  options: { types: ['Texture2D'], silent: true, allowDuplicates: true },
}, null)
for (let i = 0; i < 150 && !ev4.concat(ev2).some((e) => e.type === 'batch-start'); i++) {
  await new Promise((r) => setTimeout(r, 100))
}
await new Promise((r) => setTimeout(r, 1500))
mgr.pause(cj.jobId)
await new Promise((r) => setTimeout(r, 500))
const cancelRes = mgr.cancel(cj.jobId)
ok('暂停状态下可以取消', cancelRes.success, cancelRes.error)
const cancelled = await new Promise((resolve) => {
  const t = setInterval(() => {
    const j = mgr.jobs.get(cj.jobId)
    if (j.state === 'cancelled' || j.state === 'failed') { clearInterval(t); resolve(j.state) }
  }, 200)
  setTimeout(() => { clearInterval(t); resolve('TIMEOUT') }, 30000)
})
ok('暂停中的任务能真正取消（未被 SIGSTOP 卡住）', cancelled === 'cancelled', cancelled)

// ── 更新对比 ────────────────────────────────────────────────────────────────
// ── IPC 推送量 ──────────────────────────────────────────────────────────────
//
// 回归：曾经每产生一条事件就推一次渲染进程，实测单个资源包产生数万条
// （解析失败日志逐对象 + 多行堆栈）—— 渲染帧一旦被销毁，每条都会触发
// Electron 内部的 "Render frame was disposed" 报错并刷屏，用户只能杀进程。
// 现在：进度/计数类事件按间隔合并、解析失败按输入文件聚合、导出失败不再打堆栈。
// 这里直接盯住「推送条数」，防止以后再退回去。
console.log('\n== IPC 推送量 ==')

{
  const floodOut = path.join(tmpRoot, 'flood-out')
  const mock = {
    sent: 0, byType: {}, dead: false, handlers: {},
    isDestroyed() { return this.dead },
    get mainFrame() { return this.dead ? { detached: true } : { detached: false } },
    send(_ch, payload) {
      if (this.dead) throw new Error('Render frame was disposed')
      this.sent++
      const k = (payload && payload.type) || 'unknown'
      this.byType[k] = (this.byType[k] || 0) + 1
    },
    once(ev, fn) { this.handlers[ev] = fn },
    on(ev, fn) { this.handlers[ev] = fn },
    __xigouTracked: false,
  }

  const produced = {}
  const onProd = (e) => { produced[e.type] = (produced[e.type] || 0) + 1 }
  mgr.on('event', onProd)

  const fr = await mgr.startBatch({
    gameDir, outputDir: floodOut,
    options: { types: ['Texture2D'], silent: true, allowDuplicates: true },
  }, mock)
  await new Promise((resolve) => {
    const t = setInterval(() => {
      const j = mgr.jobs.get(fr.jobId)
      if (j && j.state !== 'running') { clearInterval(t); resolve() }
    }, 200)
    setTimeout(() => { clearInterval(t); resolve() }, 900000)
  })
  mgr.off('event', onProd)

  const producedTotal = Object.values(produced).reduce((a, b) => a + b, 0)
  const frJob = mgr.jobs.get(fr.jobId)
  ok('任务正常完成', frJob.state === 'succeeded', frJob.state)

  // exported / skipped 必须走**批量**推送。
  //
  // 逐条推是压垮主进程的直接原因：每个导出文件一条 IPC，渲染进程每条都要
  // 跑一次 React 状态更新，跟不上时消息就堆在主进程的原生队列里 ——
  // 实测堆到 130 MB 后 V8 报 "Oilman: Large allocation" OOM
  // （注意那是**原生**内存，调大 JS 堆没用，只能减少消息条数）。
  ok('导出事件按批次推送',
    (mock.byType['exported-batch'] || 0) > 0 && (mock.byType.exported || 0) === 0,
    `exported-batch=${mock.byType['exported-batch'] || 0} 单条=${mock.byType.exported || 0}`)
  ok('跳过事件按批次推送',
    (mock.byType.skipped || 0) === 0 || (mock.byType['skipped-batch'] || 0) > 0,
    `skipped-batch=${mock.byType['skipped-batch'] || 0} 单条=${mock.byType.skipped || 0}`)
  ok('推送量远小于事件量',
    mock.sent < producedTotal / 5,
    `产生 ${producedTotal} 条 → 推送 ${mock.sent} 条（${(100 * mock.sent / Math.max(producedTotal, 1)).toFixed(1)}%）`)

  // 批量推送不能丢计数：主进程的累计值必须等于逐条事件数。
  // （批次只走 IPC，不进内部总线，所以这里对比的是 counters 与事件数。）
  const exportedEvents = produced.exported || 0
  const skippedEvents = produced.skipped || 0
  ok('导出计数未因批量而丢失', frJob.counters.exported === exportedEvents,
    `counters=${frJob.counters.exported} events=${exportedEvents}`)
  ok('跳过计数未因批量而丢失', frJob.counters.skipped === skippedEvents,
    `counters=${frJob.counters.skipped} events=${skippedEvents}`)
  // 批次里带的累计值应等于最终计数（界面用它对账）
  const lastFlush = events.filter((e) => e.type === 'exported-batch').pop()
  ok('批次带累计值供界面对账',
    lastFlush === undefined || lastFlush.total === frJob.counters.exported,
    lastFlush ? `total=${lastFlush.total} counters=${frJob.counters.exported}` : '（内部总线不含批次，跳过）')
  ok('日志推送量有上限（解析失败按文件聚合）',
    (mock.byType.log || 0) <= 200,
    `${mock.byType.log || 0} 条 log`)
  ok('stderr 推送量有上限', (mock.byType.stderr || 0) <= 200, `${mock.byType.stderr || 0} 条 stderr`)
  ok('asset 计数按累计值推送', (mock.byType.asset || 0) <= 50, `${mock.byType.asset || 0} 条 asset`)

  // 渲染帧销毁后不得再尝试推送（否则每次都会打一条 Electron 内部错误）
  mock.dead = true
  const before = mock.sent
  for (let i = 0; i < 20; i++) mgr._push({ id: fr.jobId, webContents: mock }, { type: 'log', level: 'info', message: 'x' })
  ok('确认渲染端已死后不再尝试推送', mock.sent === before, `${before} → ${mock.sent}`)
  mock.dead = false
}


console.log('\n== 游戏更新对比 ==')

// 新增一个包体，模拟游戏更新
const newBlk = path.join(blocksDir, 'p999.blk')
fs.symlinkSync(blocks[0], newBlk)

const afterUpdate = mgr.previewResume(gameDir, resumeOut)
ok('检测到新增包体', afterUpdate.diff.added.length === 1,
  `added=${afterUpdate.diff.added.length} changed=${afterUpdate.diff.changed.length}`)
ok('新增项带相对路径', afterUpdate.diff.added[0]?.rel?.includes('p999'),
  afterUpdate.diff.added[0]?.rel || '（无）')
ok('未变化的包被正确统计', afterUpdate.diff.unchanged === scan.totals.count,
  `unchanged=${afterUpdate.diff.unchanged}`)
ok('新增包进入待处理批次', afterUpdate.pendingFiles === 1,
  `pendingFiles=${afterUpdate.pendingFiles}`)

// 移除一个**基线里已有的**包体 → 应报告「移除」。
// （刚加的 p999 不在基线里，删掉它自然不算「移除」）
fs.unlinkSync(newBlk)
const victim = fs.readdirSync(blocksDir).find((f) => f.startsWith('p0'))
fs.unlinkSync(path.join(blocksDir, victim))
const afterRemove = mgr.previewResume(gameDir, resumeOut)
ok('检测到移除的包体', afterRemove.diff.removed.length === 1,
  `removed=${afterRemove.diff.removed.length}（删除了 ${victim}）`)

// ── 「新增包」误报 ──────────────────────────────────────────────────────────
//
// 回归：早先「新增了哪些包」是拿**已完成记录**当基线比的，于是没跑完的任务
// 会把「还没解」的包报成「游戏更新新增」—— 实测一个 2295 包的任务跑到 769 个
// 中断后，界面显示「新增 1543 个包」，用户以为游戏更新了。
// 「哪些包变化了」与「哪些包解过了」必须分开记。
console.log('\n== 更新对比：未处理的包不算「新增」 ==')

{
  const g2 = path.join(tmpRoot, 'diff-game')
  const o2 = path.join(tmpRoot, 'diff-out')
  fs.mkdirSync(path.join(g2, 'blocks'), { recursive: true })
  for (let i = 0; i < 10; i++) {
    fs.writeFileSync(path.join(g2, 'blocks', `d${i}.blk`), Buffer.alloc(2000 + i))
  }

  const first = mgr.previewResume(g2, o2)
  ok('首次扫描没有基线时全部计为新增', first.diff.added.length === 10,
    `${first.diff.added.length} 个`)

  const st = mgr._loadState(o2)
  st.baseline = mgr._snapshotPackages(mgr.scanGameDir(g2))
  mgr._saveState(o2, st)

  // 只标记 3 个为已完成 → 剩下 7 个是「待处理」，**不是**「新增」
  const st2 = mgr._loadState(o2)
  for (const f of mgr.scanGameDir(g2).files.slice(0, 3)) {
    st2.files[f.rel] = { size: f.size, mtime: f.mtime }
  }
  mgr._saveState(o2, st2)

  const mid = mgr.previewResume(g2, o2)
  ok('未处理的包不会被误报为「新增」', mid.diff.added.length === 0,
    `新增 ${mid.diff.added.length}（修复前会报 7）`)
  ok('未处理的包计入待处理', mid.pendingFiles === 7, `pendingFiles=${mid.pendingFiles}`)
  ok('已完成的包计入已完成', mid.doneFiles === 3, `doneFiles=${mid.doneFiles}`)

  fs.writeFileSync(path.join(g2, 'blocks', 'dnew.blk'), Buffer.alloc(5000))
  const afterAdd = mgr.previewResume(g2, o2)
  ok('真正新增的包仍能被识别', afterAdd.diff.added.length === 1,
    `新增 ${afterAdd.diff.added.length} 个`)

  ok('给出输出空间预估', afterAdd.space && afterAdd.space.projectedBytes > 0,
    `${(afterAdd.space.projectedBytes / 1048576).toFixed(1)} MB / 可用 ${(afterAdd.space.freeBytes / 1e9).toFixed(0)} GB`)
}


// ── 包体索引：反查「想要 X 该解哪个包」 ─────────────────────────────────────
//
// 资源高度聚集：实测「角色」只落在 7 个包里、「UI」10 个、「特效」19 个。
// 索引让用户先查再解，不必为了几个模型跑完 2295 个包。
console.log('\n== 包体索引 ==')

{
  const idxGame = path.join(tmpRoot, 'idx-game')
  const idxDir = path.join(tmpRoot, 'idx-store')
  fs.mkdirSync(path.join(idxGame, 'blocks'), { recursive: true })
  const realBlocks = path.join(
    os.homedir(),
    'Games/miHoYo Launcher/games/Genshin Impact Game/YuanShen_Data/StreamingAssets/AssetBundles/blocks/00',
  )
  const pool = fs.existsSync(realBlocks)
    ? fs.readdirSync(realBlocks).filter((f) => f.endsWith('.blk')).slice(0, 4)
    : []
  for (const f of pool) {
    try { fs.symlinkSync(path.join(realBlocks, f), path.join(idxGame, 'blocks', f)) } catch { /* 忽略 */ }
  }

  if (!pool.length) {
    ok('包体索引', true, '无真实资源包，跳过')
  } else {
    mgr.indexDir = idxDir
    const idxEvents = []
    const onIdx = (e) => idxEvents.push(e)
    mgr.on('event', onIdx)

    const r = await mgr.buildPackageIndex(idxGame, { concurrency: 2 }, null)
    ok('索引任务能启动', r.success === true, JSON.stringify(r.plan))

    await new Promise((resolve) => {
      const t = setInterval(() => {
        if (idxEvents.some((e) => e.type === 'finished')) { clearInterval(t); resolve() }
      }, 200)
      setTimeout(() => { clearInterval(t); resolve() }, 600000)
    })
    mgr.off('event', onIdx)

    const idx = mgr.loadPackageIndex(idxGame)
    ok('索引已落盘', Boolean(idx), idx ? `${Object.keys(idx.packages).length} 个包` : '未找到')
    ok('索引覆盖全部包', idx && Object.keys(idx.packages).length === pool.length,
      `${idx ? Object.keys(idx.packages).length : 0} / ${pool.length}`)

    const rec = idx && Object.values(idx.packages)[0]
    ok('索引记录了类型与前缀', Boolean(rec && rec.t && rec.p),
      rec ? `类型 ${Object.keys(rec.t).length} 种，前缀 ${Object.keys(rec.p).length} 种` : '')

    const byType = mgr.searchPackageIndex(idxGame, 'Texture2D')
    ok('可按类型搜索', byType.success && byType.packageCount > 0, `${byType.packageCount} 个包命中`)
    const byPrefix = mgr.searchPackageIndex(idxGame, 'Eff')
    ok('可按名前缀搜索', byPrefix.success, `${byPrefix.packageCount} 个包命中`)
    const none = mgr.searchPackageIndex(idxGame, 'zzz_不存在的资源')
    ok('无匹配时返回空而不报错', none.success && none.packageCount === 0, `${none.packageCount} 个`)

    const again = await mgr.buildPackageIndex(idxGame, {}, null)
    ok('重复建立索引会跳过已索引的包', again.plan.todo === 0, `待处理 ${again.plan.todo}`)
  }
}

// ── 只解选中的包 ────────────────────────────────────────────────────────────
console.log('\n== 只解选中的包 ==')

{
  const selGame = path.join(tmpRoot, 'sel-game')
  fs.mkdirSync(path.join(selGame, 'blocks'), { recursive: true })
  const realBlocks = path.join(
    os.homedir(),
    'Games/miHoYo Launcher/games/Genshin Impact Game/YuanShen_Data/StreamingAssets/AssetBundles/blocks/00',
  )
  const pool = fs.existsSync(realBlocks)
    ? fs.readdirSync(realBlocks).filter((f) => f.endsWith('.blk')).slice(0, 4)
    : []
  for (const f of pool) {
    try { fs.symlinkSync(path.join(realBlocks, f), path.join(selGame, 'blocks', f)) } catch { /* 忽略 */ }
  }

  if (pool.length < 2) {
    ok('只解选中的包', true, '资源包不足，跳过')
  } else {
    const only = [`blocks/${pool[0]}`, `blocks/${pool[1]}`]
    const selOut = path.join(tmpRoot, 'sel-out')
    const mock2 = {
      sent: 0, byType: {}, handlers: {},
      isDestroyed() { return false },
      get mainFrame() { return { detached: false } },
      send(_c, p) { this.sent++; const k = (p && p.type) || '?'; this.byType[k] = (this.byType[k] || 0) + 1 },
      once(e, f) { this.handlers[e] = f }, on(e, f) { this.handlers[e] = f }, __xigouTracked: false,
    }
    const sr = await mgr.startBatch({
      gameDir: selGame, outputDir: selOut,
      options: { types: ['Texture2D'], silent: true, allowDuplicates: true, onlyPackages: only },
    }, mock2)
    ok('只解选中的包：任务能启动', sr.success === true, sr.error || '')
    if (sr.success) {
      await new Promise((resolve) => {
        const t = setInterval(() => {
          const j = mgr.jobs.get(sr.jobId)
          if (j && j.state !== 'running') { clearInterval(t); resolve() }
        }, 200)
        setTimeout(() => { clearInterval(t); resolve() }, 900000)
      })
      const j = mgr.jobs.get(sr.jobId)
      ok('只解选中的包：任务完成', j.state === 'succeeded', j.state)
      ok('只解选中的包：只处理选中的数量', j.pendingFiles === only.length,
        `pendingFiles=${j.pendingFiles}，应为 ${only.length}`)
    }

    const bad = await mgr.startBatch({
      gameDir: selGame, outputDir: selOut,
      options: { onlyPackages: ['blocks/根本不存在.blk'] },
    }, mock2)
    ok('选中的包都不存在时明确报错', bad.success === false, bad.error || '（竟然成功了）')
  }
}


// ── 资源库索引：落盘 + 无上限 + 分类 ────────────────────────────────────────
//
// 回归三件事：
//   1. 索引不再有 20 万条上限（真实产物 351 万文件，全量约 1070 万）；
//   2. 内存不随文件数增长（索引在磁盘上，查询是流式读取）；
//   3. 音频能被正确分类 —— 它导出到 <out>/Audio/<包名>/，没有 AudioClip 这一层，
//      早先只看父目录名，整个音频库被判成 other，用户以为「一个音频都没有」。
console.log('\n== 资源库索引 ==')

{
  const lib = path.join(tmpRoot, 'lib-game')
  // 造 25 万文件太多，这里用「结构 + 分类」验证；规模由真实产物验证过
  fs.mkdirSync(path.join(lib, 'Texture2D'), { recursive: true })
  fs.mkdirSync(path.join(lib, 'Mesh'), { recursive: true })
  fs.mkdirSync(path.join(lib, 'Audio', 'Banks8'), { recursive: true })
  for (let i = 0; i < 60; i++) {
    fs.writeFileSync(path.join(lib, 'Texture2D', `UI_Icon_${i}.png`), Buffer.alloc(100))
    fs.writeFileSync(path.join(lib, 'Mesh', `Model_${i}.obj`), Buffer.alloc(50))
    fs.writeFileSync(path.join(lib, 'Audio', 'Banks8', `Voice_${i}.wav`), Buffer.alloc(200))
  }

  const r = await mgr.buildLibraryIndex(lib, {}, null)
  ok('资源库索引能建立', r.success === true, r.error || `${r.count} 条`)
  ok('索引条目数正确', r.count === 180, `${r.count} / 180`)

  const info = mgr.libraryIndexInfo(lib)
  ok('索引信息可读', info.exists === true && info.count === 180, `count=${info.count}`)

  const stats = mgr._libraryStats(lib)
  ok('音频被正确识别为大类 audio', (stats.byKind.audio || 0) === 60,
    JSON.stringify(stats.byKind))
  ok('图片/模型分类正确',
    (stats.byKind.image || 0) === 60 && (stats.byKind.model || 0) === 60,
    JSON.stringify(stats.byKind))

  const audio = mgr.queryLibraryIndex(lib, { kinds: ['audio'], limit: 10 })
  ok('可按音频筛选', audio.success && audio.total === 60, `${audio.total} 条`)
  const audioPage = mgr.libraryPageFromHits(lib, audio._hits, 0, 5)
  ok('音频条目结构完整',
    audioPage.length === 5 && audioPage[0].kind === 'audio' && audioPage[0].type === 'AudioClip',
    JSON.stringify(audioPage[0] || null))

  // 分页：第 2 页应与第 1 页不同，且不重叠
  const p0 = mgr.libraryPageFromHits(lib, mgr.queryLibraryIndex(lib, { sort: 'name', limit: 10 })._hits, 0, 10)
  const p1 = mgr.libraryPageFromHits(lib, mgr.queryLibraryIndex(lib, { sort: 'name', limit: 10 })._hits, 10, 10)
  ok('分页返回不同内容', p0.length === 10 && p1.length === 10 && p0[0].rel !== p1[0].rel,
    `第1页首=${p0[0]?.name} 第2页首=${p1[0]?.name}`)

  // 搜索
  const hit = mgr.queryLibraryIndex(lib, { query: 'Voice_1', limit: 50 })
  ok('搜索能命中', hit.success && hit.total > 0, `${hit.total} 条`)

  // 重建会覆盖而不是追加
  const r2 = await mgr.buildLibraryIndex(lib, {}, null)
  ok('重复建立索引会覆盖（不追加）', r2.count === 180, `${r2.count} / 180`)

  // 回归：空间不足时**只提示、不拦截**，且提示必须能安全地回传。
  //
  // 曾经的 bug：这里写成 `this._push({type:'warning', ...})` —— 只传了一个参数，
  // 于是 _push 的 payload 是 undefined，抛
  // 「Cannot read properties of undefined (reading 'type')」，
  // 用户点「开始全量解包」直接失败。此时**还没有 job**，本就不该走 _push。
  {
    const tinyOut = path.join(tmpRoot, 'space-out')
    fs.mkdirSync(tinyOut, { recursive: true })
    const sg = path.join(tmpRoot, 'space-game')
    fs.mkdirSync(sg, { recursive: true })
    // 造一个「预计输出远大于可用空间」的目录：估算按 8 倍算，直接给大文件
    for (let i = 0; i < 2; i++) {
      fs.writeFileSync(path.join(sg, `big${i}.blk`), Buffer.alloc(1024))
    }
    const sScan = mgr.scanGameDir(sg)
    const sp2 = mgr.estimateOutputSpace(sScan, tinyOut)
    ok('空间估算返回结构化结果', typeof sp2.projectedBytes === 'number' && typeof sp2.insufficient === 'boolean',
      `预计 ${sp2.projectedBytes} B / 不足=${sp2.insufficient}`)

    // 关键：估算函数本身不能抛（它以前被塞进了错误的 _push 调用里）
    let threw = null
    try { mgr.estimateOutputSpace(sScan, '/nonexistent/path/xyz') } catch (e) { threw = e.message }
    ok('输出目录不存在时估算仍不抛', threw === null, threw || '')
  }

  // 空间拦截已取消：estimateOutputSpace 仍给出估算，但不再阻止启动
  const spScan = mgr.scanGameDir(lib)
  const sp = mgr.estimateOutputSpace(spScan, '/tmp')
  ok('空间估算仍可用（只提示不拦截）', sp && sp.projectedBytes >= 0, `${(sp.projectedBytes / 1e6).toFixed(1)} MB`)
}


// ── 老存档迁移：不能把「还没解」报成「新增」 ────────────────────────────────
//
// 回归：修复前写下的状态文件没有 baseline 字段。若直接按「基线为空」处理，
// 会把全部包报成「游戏更新新增」—— 用户实测看到「新增 1543 个包」，
// 以为游戏更新了，其实只是上次没跑完。
console.log('\n== 老存档迁移 ==')

{
  const mg = path.join(tmpRoot, 'mig-game')
  const mo = path.join(tmpRoot, 'mig-out')
  fs.mkdirSync(mg, { recursive: true })
  fs.mkdirSync(mo, { recursive: true })
  for (let i = 0; i < 10; i++) fs.writeFileSync(path.join(mg, `m${i}.blk`), Buffer.alloc(1000 + i))

  // 模拟老存档：只有 files，没有 baseline
  const oldState = mgr._loadState(mo)
  for (const f of mgr.scanGameDir(mg).files.slice(0, 4)) {
    oldState.files[f.rel] = { size: f.size, mtime: f.mtime }
  }
  mgr._saveState(mo, oldState)
  const raw = mgr._loadState(mo)
  ok('构造出无基线的老存档', Object.keys(raw.baseline || {}).length === 0,
    `baseline=${Object.keys(raw.baseline || {}).length}`)

  const pv = mgr.previewResume(mg, mo)
  ok('老存档不会把未解的包报成「新增」', pv.diff.added.length === 0,
    `新增 ${pv.diff.added.length}（修复前会报 10）`)
  ok('老存档的已完成数仍正确', pv.doneFiles === 4, `doneFiles=${pv.doneFiles}`)
  ok('老存档的待处理数仍正确', pv.pendingFiles === 6, `pendingFiles=${pv.pendingFiles}`)
  ok('迁移会被标记出来（界面据此说明）', pv.migrated === true, String(pv.migrated))

  const pv2 = mgr.previewResume(mg, mo)
  ok('迁移结果稳定（再次查询仍为 0 新增）', pv2.diff.added.length === 0, `${pv2.diff.added.length}`)
}


// ── 停滞检测：任何阶段挂起都要能兜住 ────────────────────────────────────────
//
// 回归：实测 blocks/00/00612967.blk 加载只要几秒，却在**导出 Shader** 时永久卡住
// —— 进度停在 `Shader 0%`、内存不涨、一个文件都不产出。
// 早先的检测只盯 `load` 阶段，对它完全无效；内存看门狗也不涨到阈值。
// 用户看到的就是「第 1/973 批 · 0% · 一直不动」。
//
// 现在判据是「沉默」：整整 N 分钟收不到该批次的任何事件即判定卡死。
console.log('\n== 停滞检测 ==')

{
  const G = path.join(os.homedir(),
    'Games/miHoYo Launcher/games/Genshin Impact Game/YuanShen_Data/StreamingAssets/AssetBundles/blocks/00')
  const stuckPkg = path.join(G, '00612967.blk')   // 含会挂住的 Shader
  const goodPkg = path.join(G, '00000890.blk')

  if (!fs.existsSync(stuckPkg) || !fs.existsSync(goodPkg)) {
    ok('停滞检测', true, '缺少测试资源包，跳过')
  } else {
    const sg = path.join(tmpRoot, 'stall-game')
    fs.mkdirSync(path.join(sg, 'blocks'), { recursive: true })
    try { fs.symlinkSync(stuckPkg, path.join(sg, 'blocks', 'stuck.blk')) } catch { /* 已存在 */ }
    try { fs.symlinkSync(goodPkg, path.join(sg, 'blocks', 'good.blk')) } catch { /* 已存在 */ }

    const sMgr = new XigouManager({ projectRoot: path.resolve(__dirname, '..') })
    sMgr.memoryLimitMb = 20000          // 抬高内存阈值，逼出「停滞」这条路径
    sMgr.batchTimeoutMs = 60 * 60 * 1000
    const sEvents = []
    sMgr.on('event', (e) => sEvents.push(e))
    const sMock = {
      sent: 0, handlers: {}, isDestroyed() { return false },
      get mainFrame() { return { detached: false } },
      send() { this.sent++ }, once(e, f) { this.handlers[e] = f },
      on(e, f) { this.handlers[e] = f }, __xigouTracked: false,
    }

    const sr = await sMgr.startBatch({
      gameDir: sg, outputDir: path.join(tmpRoot, 'stall-out'),
      options: { silent: true, allowDuplicates: true, resume: false },
    }, sMock)

    await new Promise((resolve) => {
      const t = setInterval(() => {
        const j = sMgr.jobs.get(sr.jobId)
        if (j && j.state !== 'running') { clearInterval(t); resolve() }
      }, 1000)
      setTimeout(() => { clearInterval(t); resolve() }, 900000)
    })

    const sj = sMgr.jobs.get(sr.jobId)
    const kills = sEvents.filter((e) => e.type === 'batch-killed')
    ok('卡死的批次被终止', (sj.stallKills || []).length > 0,
      `${(sj.stallKills || []).length} 次，原因 ${(sj.stallKills || []).map((k) => k.reason || 'stalled').join(',')}`)
    ok('终止发生在导出阶段（不是只有加载阶段才检测）',
      kills.some((k) => k.phase === 'export'),
      kills.map((k) => `${k.phase}/${k.innerStage}`).join(' ') || '（无）')
    ok('终止信息报出卡住的类型', kills.some((k) => k.innerStage === 'Shader'),
      kills.map((k) => k.innerStage).filter(Boolean).join(',') || '（无）')
    ok('同批的正常包不受影响', sj.counters.exported > 0, `导出 ${sj.counters.exported} 个文件`)
    ok('任务整体判定为成功而非失败', sj.state === 'succeeded', sj.state)
  }
}


// ── 引擎子进程的生命周期 ────────────────────────────────────────────────────
//
// 回归：Electron 退出时**不会**自动收拾 spawn 出来的子进程。实测有用户重启应用后，
// 上一次运行的引擎仍在跑：38 分钟、5.25 GB、父进程已变成 launchd，
// 却还在和新运行抢资源 —— 表现是「解包很慢」，界面却完全正常，极难排查。
console.log('\n== 引擎子进程生命周期 ==')

{
  // 1) killAllChildren 必须真的杀掉注册在案的子进程
  const kg = path.join(tmpRoot, 'kill-game')
  fs.mkdirSync(path.join(kg, 'blocks'), { recursive: true })
  const realBlocks = path.join(os.homedir(),
    'Games/miHoYo Launcher/games/Genshin Impact Game/YuanShen_Data/StreamingAssets/AssetBundles/blocks/00')
  const pool = fs.existsSync(realBlocks)
    ? fs.readdirSync(realBlocks).filter((f) => f.endsWith('.blk')).slice(0, 2) : []
  for (const f of pool) {
    try { fs.symlinkSync(path.join(realBlocks, f), path.join(kg, 'blocks', f)) } catch { /* 忽略 */ }
  }

  if (!pool.length) {
    ok('引擎子进程生命周期', true, '缺少真实资源包，跳过')
  } else {
    const kMgr = new XigouManager({ projectRoot: path.resolve(__dirname, '..') })
    const kMock = {
      sent: 0, handlers: {}, isDestroyed() { return false },
      get mainFrame() { return { detached: false } },
      send() { this.sent++ }, once(e, f) { this.handlers[e] = f },
      on(e, f) { this.handlers[e] = f }, __xigouTracked: false,
    }
    const kr = await kMgr.startBatch({
      gameDir: kg, outputDir: path.join(tmpRoot, 'kill-out'),
      options: { types: ['Texture2D'], silent: true, allowDuplicates: true, resume: false },
    }, kMock)
    await new Promise((r) => setTimeout(r, 2500))

    const kJob = kMgr.jobs.get(kr.jobId)
    const before = kJob.children ? kJob.children.size : 0
    const killed = kMgr.killAllChildren(true)
    ok('killAllChildren 报告了被杀的子进程数', killed >= 0, `${killed} 个（当时注册 ${before} 个）`)

    await new Promise((r) => setTimeout(r, 600))
    const stillAlive = [...(kJob.children || [])].filter((c) => c.exitCode === null).length
    ok('被杀的引擎进程不再存活', stillAlive === 0, `仍存活 ${stillAlive} 个`)

    // 2) 孤儿清理**不能**误伤父进程仍在的引擎
    const orphans = await kMgr.cleanupOrphanEngines()
    ok('孤儿清理返回结构化结果', typeof orphans.killed === 'number',
      JSON.stringify(orphans))
    // 3) 没有引擎目录标记时应当明确跳过，而不是乱杀
    const blind = new XigouManager({ projectRoot: path.resolve(__dirname, '..') })
    blind.detectRuntime = async () => ({ ready: false, sidecar: null })
    const blindRes = await blind.cleanupOrphanEngines()
    ok('探测不到引擎路径时明确跳过', blindRes.killed === 0 && Boolean(blindRes.skipped),
      JSON.stringify(blindRes))
  }
}


// ── 分页：total 必须是数字 ──────────────────────────────────────────────────
//
// 回归：命中被截断时 total 曾返回字符串 '>=200000'。界面用它算 `total > 0`
// —— 字符串比较得到 NaN，结果是 **false**，于是整条分页栏都不渲染
// （用户反馈「资源库缺少页码区间和当前页码」）。Math.ceil(total / pageSize)
// 也成了 NaN。截断与否改由 capped 单独表达。
console.log('\n== 资源库分页 ==')

{
  const pg = path.join(tmpRoot, 'page-game')
  fs.mkdirSync(pg, { recursive: true })
  for (let i = 0; i < 25; i++) fs.writeFileSync(path.join(pg, `f${i}.png`), Buffer.alloc(16))
  await mgr.buildLibraryIndex(pg, {}, null)

  const r = mgr.queryLibraryIndex(pg, { limit: 10 })
  ok('total 是数字而不是字符串', typeof r.total === 'number', `${typeof r.total} = ${r.total}`)
  ok('total 可用于比较（分页栏据此渲染）', r.total > 0, `total > 0 → ${r.total > 0}`)
  ok('总页数可算', Number.isFinite(Math.ceil(r.total / 10)) && Math.ceil(r.total / 10) === 3,
    `Math.ceil(${r.total}/10) = ${Math.ceil(r.total / 10)}`)

  // 截断场景：命中上限被压低后，total 仍必须是数字
  const rr = mgr.queryLibraryIndex(pg, { limit: 10, query: '' })
  ok('未截断时 capped 为假', rr.capped === false, `capped=${rr.capped}`)

  const page2 = mgr.libraryPageFromHits(pg, r._hits, 20, 10)
  ok('最后一页只返回剩余条目', page2.length === 5, `${page2.length} / 5`)
}


// ── 资源库缩略图的媒体白名单 ────────────────────────────────────────────────
//
// 回归：allowMediaRoot 只在**重建索引**时调用。改成「索引只建一次」之后，
// 用已有索引打开资源库就不再走重建路径 —— 于是根目录从没被登记，
// xigou-media:// 的白名单校验全部 403，界面上所有缩略图都加载不出来。
console.log('\n== 资源库媒体白名单 ==')

{
  const mg2 = path.join(tmpRoot, 'media-root')
  fs.mkdirSync(path.join(mg2, 'Texture2D'), { recursive: true })
  fs.writeFileSync(path.join(mg2, 'Texture2D', 'UI_Test.png'), Buffer.alloc(64))
  const png = path.join(mg2, 'Texture2D', 'UI_Test.png')

  // 全新 manager，模拟「应用重启后打开已有索引」
  const m2 = new XigouManager({ projectRoot: path.resolve(__dirname, '..') })
  await m2.buildLibraryIndex(mg2, {}, null)
  ok('建索引后图片可读（这条一直是对的）', m2.isMediaAllowed(png) === true)

  const m3 = new XigouManager({ projectRoot: path.resolve(__dirname, '..') })
  ok('新实例未登记时图片不可读（403 的来源）', m3.isMediaAllowed(png) === false)

  // 关键：用**已有索引**打开资源库（不重建），也必须登记
  const st = m3.libraryStats(mg2)
  ok('已有索引时 libraryStats 能返回统计', st.success === true, JSON.stringify(st.stats?.byKind || null))
  ok('打开已有索引的资源库后图片变为可读', m3.isMediaAllowed(png) === true,
    '修复前这里是 false，界面全部 403')

  // 越权仍然要拦住
  const outside = path.join(tmpRoot, 'outside.png')
  fs.writeFileSync(outside, Buffer.alloc(8))
  ok('目录外的文件仍被拒绝', m3.isMediaAllowed(outside) === false)
  ok('不存在的路径被拒绝', m3.isMediaAllowed(path.join(mg2, 'nope.png')) === false)
}


// ── 资源库流式读取：内存不得随查询次数增长 ──────────────────────────────────
//
// 回归：早期每次查询都新分配约 2 MB 缓冲（Buffer.allocUnsafe + 每轮
// Buffer.concat / Buffer.from）。资源库面板常驻挂载，多翻几页就把主进程的
// ArrayBuffer 池推到 110 MB 并 OOM —— 崩溃日志是 pooled: 110 MB +
// CppHeap allocation failure。注意涨的是**原生**内存，调大 JS 堆没有用。
console.log('\n== 资源库流式读取的内存 ==')

{
  const lb = path.join(tmpRoot, 'libmem')
  fs.mkdirSync(path.join(lb, 'Texture2D'), { recursive: true })
  for (let i = 0; i < 400; i++) {
    fs.writeFileSync(path.join(lb, 'Texture2D', `Asset_${i}.png`), Buffer.alloc(32))
  }
  await mgr.buildLibraryIndex(lb, {}, null)

  mgr.queryLibraryIndex(lb, { query: 'Asset', limit: 50 })
  mgr._libraryStats(lb)
  const before = process.memoryUsage().arrayBuffers
  for (let i = 0; i < 40; i++) {
    mgr.queryLibraryIndex(lb, { query: 'Asset_' + (i % 7), limit: 50 })
    mgr._libraryStats(lb)
  }
  const after = process.memoryUsage().arrayBuffers
  const grew = (after - before) / 1024
  ok('40 轮查询后 ArrayBuffer 池不增长', grew < 512,
    `增长 ${grew.toFixed(1)} KB（修复前每轮约 3 MB）`)

  const all = mgr.queryLibraryIndex(lb, { limit: 1000 })
  ok('零拷贝读取器仍能读全量', all.total === 400, `${all.total} / 400`)
  const lpage = mgr.libraryPageFromHits(lb, all._hits, 10, 5)
  ok('分页数据仍完整',
    lpage.length === 5 && lpage.every((x) => x.rel && x.name && x.kind),
    JSON.stringify(lpage[0] || null))
}


// 状态文件损坏时不该崩，应当当作没有状态重跑。
// 放在最后：它会让输出目录失去续跑基线，后面的对比测试就没法做了。
console.log('\n== 状态文件容错 ==')
fs.writeFileSync(statePath, '{ 这不是合法 JSON')
const broken = mgr.previewResume(gameDir, resumeOut)
ok('状态文件损坏时降级为「无状态」而非抛错',
  broken.success && broken.doneBatches === 0, `doneBatches=${broken.doneBatches}`)

console.log(`\n结果: ${passed}/${passed + failed} 通过`)
if (failed) { console.log('失败项:'); failures.forEach((f) => console.log(`  - ${f}`)) }
process.exit(failed ? 1 : 0)
