#!/usr/bin/env node
/**
 * 析构万理 · 侧车管理器单元测试
 *
 * 覆盖 electron/xigou-manager.js 中不依赖 Electron 运行时的纯逻辑：
 *   - .NET 运行时探测输出的解析
 *   - 命令行参数拼装
 *   - NDJSON 事件流的解析与计数
 *   - 任务注册表的生命周期
 *   - 侧车产物定位
 *
 * 跑法：node scripts/test-xigou-manager.mjs
 */

import { createRequire } from 'module'
import path from 'path'
import fs from 'fs'
import os from 'os'
import { fileURLToPath } from 'url'

const require = createRequire(import.meta.url)
const __dirname = path.dirname(fileURLToPath(import.meta.url))
const PROJECT_ROOT = path.join(__dirname, '..')

const { XigouManager, parseRuntimes, findDotnetExecutable, REQUIRED_DOTNET_MAJOR } =
  require('../electron/xigou-manager.js')

let failures = 0
const ok = (name, cond, extra) => {
  if (cond) console.log(`  ✓ ${name}`)
  else { failures++; console.log(`  ✗ ${name}`, extra ?? '') }
}
const eq = (name, actual, expected) => {
  const a = JSON.stringify(actual), e = JSON.stringify(expected)
  ok(name, a === e, `got ${a}, want ${e}`)
}

// ═══════════════════════════════════════════════════════════
console.log('\n== parseRuntimes：.NET 运行时输出解析 ==')
// ═══════════════════════════════════════════════════════════

const sample = [
  'Microsoft.AspNetCore.App 10.0.12 [/usr/local/share/dotnet/shared/Microsoft.AspNetCore.App]',
  'Microsoft.NETCore.App 10.0.12 [/usr/local/share/dotnet/shared/Microsoft.NETCore.App]',
  'Microsoft.NETCore.App 8.0.11 [/usr/local/share/dotnet/shared/Microsoft.NETCore.App]',
].join('\n')

{
  const r = parseRuntimes(sample)
  ok('识别出 .NET 10', r.satisfied)
  eq('只收集 NETCore.App 版本', r.versions, ['10.0.12', '8.0.11'])
}

{
  const r = parseRuntimes('Microsoft.NETCore.App 8.0.11 [/x]')
  ok('只有 .NET 8 时不满足要求', !r.satisfied)
  eq('版本列表正确', r.versions, ['8.0.11'])
}

{
  const r = parseRuntimes('')
  ok('空输出不满足要求', !r.satisfied)
  eq('空版本列表', r.versions, [])
}

{
  const r = parseRuntimes('garbage\nnot a runtime line\n')
  ok('垃圾输出不误判', !r.satisfied)
}

{
  // 未来版本也应满足（主版本 >= 要求值）
  const r = parseRuntimes('Microsoft.NETCore.App 11.0.0 [/x]')
  ok('更高主版本满足要求', r.satisfied)
}

ok(`所需主版本为 ${REQUIRED_DOTNET_MAJOR}`, REQUIRED_DOTNET_MAJOR === 10)

// ═══════════════════════════════════════════════════════════
console.log('\n== findDotnetExecutable：可执行文件探测 ==')
// ═══════════════════════════════════════════════════════════

{
  const found = findDotnetExecutable()
  // 本机已装 .NET 10（构建引擎用），找不到也不算失败，只提示
  if (found) {
    ok(`找到 dotnet: ${found}`, fs.existsSync(found))
  } else {
    console.log('  ⚠ 本机 PATH / 常见位置未找到 dotnet（跳过该项，不影响其他断言）')
  }
}

// ═══════════════════════════════════════════════════════════
console.log('\n== _buildArgs：选项 → 命令行参数 ==')
// ═══════════════════════════════════════════════════════════

const mgr = new XigouManager({ projectRoot: PROJECT_ROOT, isPackaged: false })

{
  // _buildArgs 只产出传给引擎的参数；dll 路径由 _buildCommand 按模式拼装
  const args = mgr._buildArgs(['/in/a.blk'], '/out', {})
  ok('不再包含 dll 路径（交由 _buildCommand 处理）', !args.some((a) => a.endsWith('xigou.dll')), args[0])
  ok('输入在最前', args[0] === '/in/a.blk')
  ok('包含输出标志', args.includes('--output'))
  ok('输出路径紧随其后', args[args.indexOf('--output') + 1] === '/out')
  ok('默认不带 --text（必须保持 NDJSON）', !args.includes('--text'))
}

{
  const args = mgr._buildArgs(['/in'], '/out', {
    game: 'GI', groupAssets: 'ByType', exportType: 'Convert',
    modelFormat: 'gltf', imageFormat: 'Png', unityVersion: '2017.4.30f1',
  })
  eq('字符串选项映射', args.slice(1), [
    '--output', '/out',
    '--game', 'GI',
    '--group-assets', 'ByType',
    '--export-type', 'Convert',
    '--model-format', 'gltf',
    '--image-format', 'Png',
    '--unity-version', '2017.4.30f1',
  ])
}

{
  const args = mgr._buildArgs(['/in'], '/out', { types: ['Texture2D', 'TextAsset'] })
  eq('类型列表用逗号连接', args[args.indexOf('--types') + 1], 'Texture2D,TextAsset')
}

{
  const args = mgr._buildArgs(['/in'], '/out', { names: ['^UI_', '^Eff_'], containers: ['UI/'] })
  eq('多个名称过滤各自成对', args.filter((a, i) => args[i - 1] === '--names'), ['^UI_', '^Eff_'])
  eq('容器过滤重复标志', args.filter((a, i) => args[i - 1] === '--containers'), ['UI/'])
}

{
  const args = mgr._buildArgs(['/in'], '/out', {
    noTextures: true, noAudio: true, materials: true, allowDuplicates: true, dryRun: true, silent: true,
  })
  for (const f of ['--no-textures', '--no-audio', '--materials', '--allow-duplicates', '--dry-run', '--silent']) {
    ok(`布尔选项 ${f}`, args.includes(f))
  }
}

{
  // 空字符串 / null / undefined 不应产生孤立标志
  const args = mgr._buildArgs(['/in'], '/out', { game: '', modelFormat: null, imageFormat: undefined })
  ok('空值选项被跳过', !args.includes('--game') && !args.includes('--model-format') && !args.includes('--image-format'))
}

// ═══════════════════════════════════════════════════════════
console.log('\n== NDJSON 事件解析 ==')
// ═══════════════════════════════════════════════════════════

function makeJob() {
  return {
    id: 'test-job', inputs: ['/in'], outputDir: '/out', args: [],
    webContents: null, state: 'running', startedAt: Date.now(), finishedAt: null,
    exitCode: null, child: null, cancelTimer: null,
    counters: { exported: 0, skipped: 0, assets: 0, errors: 0 },
    progress: { current: 0, total: 0, percent: 0, stage: null },
    phase: 'starting', summary: null, fatalError: null,
    recentSkipped: [], recentExported: [], stderrTail: [], logTail: [],
  }
}

{
  const job = makeJob()
  mgr._handleEvent(job, JSON.stringify({ type: 'phase', phase: 'load', message: '解析容器' }))
  eq('phase 事件更新阶段', job.phase, 'load')

  mgr._handleEvent(job, JSON.stringify({ type: 'progress', current: 50, total: 200, percent: 25, stage: 'load' }))
  eq('progress 事件更新进度', job.progress, { current: 50, total: 200, percent: 25, stage: 'load' })

  mgr._handleEvent(job, JSON.stringify({ type: 'asset', name: 'A', classId: 'Texture2D', size: 1, container: '' }))
  mgr._handleEvent(job, JSON.stringify({ type: 'asset', name: 'B', classId: 'Texture2D', size: 1, container: '' }))
  eq('asset 事件累加计数', job.counters.assets, 2)

  mgr._handleEvent(job, JSON.stringify({ type: 'exported', name: 'A', classId: 'Texture2D', path: '/out/A.png' }))
  eq('exported 计入导出数', job.counters.exported, 1)
  eq('exported 记录真实路径', job.recentExported[0].path, '/out/A.png')

  mgr._handleEvent(job, JSON.stringify({ type: 'skipped', name: 'C', classId: 'Texture2D', reason: '缺少资源' }))
  eq('skipped 计入跳过数', job.counters.skipped, 1)
  eq('skipped 记录原因', job.recentSkipped[0].reason, '缺少资源')

  mgr._handleEvent(job, JSON.stringify({ type: 'summary', exported: 1, skipped: 1, total: 2, elapsedMs: 100 }))
  eq('summary 被保留', job.summary, { exported: 1, skipped: 1, total: 2, elapsedMs: 100 })

  mgr._handleEvent(job, JSON.stringify({ type: 'error', message: '炸了' }))
  eq('error 计入错误数', job.counters.errors, 1)
  eq('error 记录致命信息', job.fatalError, '炸了')
}

{
  // 非 JSON 行不应崩溃，应转为 warning 日志
  const job = makeJob()
  let threw = false
  try { mgr._handleEvent(job, 'dyld: warning something') } catch { threw = true }
  ok('非 JSON 行不抛异常', !threw)
  eq('非 JSON 行计为 0 错误', job.counters.errors, 0)
}

{
  // 未知事件类型应被忽略而不是崩溃
  const job = makeJob()
  let threw = false
  try { mgr._handleEvent(job, JSON.stringify({ type: 'future-event-type', x: 1 })) } catch { threw = true }
  ok('未知事件类型被忽略', !threw)
}

{
  // recentExported / recentSkipped 必须有上限，否则大任务会撑爆内存
  const job = makeJob()
  for (let i = 0; i < 500; i++) {
    mgr._handleEvent(job, JSON.stringify({ type: 'exported', name: `n${i}`, classId: 'T', path: `/p/${i}` }))
  }
  eq('导出计数完整', job.counters.exported, 500)
  ok('recentExported 有上限', job.recentExported.length <= 200, `len=${job.recentExported.length}`)
  ok('保留的是最新的', job.recentExported[job.recentExported.length - 1].name === 'n499')
}

// ═══════════════════════════════════════════════════════════
console.log('\n== 任务生命周期 ==')
// ═══════════════════════════════════════════════════════════

{
  const job = makeJob()
  mgr.jobs.set(job.id, job)
  mgr._finish(job, 'succeeded', 0)
  eq('状态改为 succeeded', job.state, 'succeeded')
  eq('退出码记录', job.exitCode, 0)
  ok('记录结束时间', typeof job.finishedAt === 'number')
  eq('子进程引用被释放', job.child, null)

  const s = mgr._summary(job)
  eq('summary 暴露状态', s.state, 'succeeded')
  ok('summary 不含 child（不可序列化）', !('child' in s))
  mgr.jobs.delete(job.id)
}

{
  // 取消中的任务退出时应归为 cancelled，而不是把 SIGTERM 当作失败
  const job = makeJob()
  job.state = 'cancelling'
  mgr._finish(job, 'failed', null, 'SIGTERM')
  eq('取消中的任务记为 cancelled', job.state, 'cancelled')
}

{
  // 重复 finish 不应覆盖首次结果
  const job = makeJob()
  mgr._finish(job, 'succeeded', 0)
  const firstFinish = job.finishedAt
  mgr._finish(job, 'failed', 1)
  eq('重复 finish 不覆盖状态', job.state, 'succeeded')
  eq('重复 finish 不覆盖时间', job.finishedAt, firstFinish)
}

{
  const job = makeJob()
  const res = mgr.cancel(job.id)
  ok('取消不存在的任务返回失败', res.success === false)
}

{
  const job = makeJob()
  job.state = 'succeeded'
  mgr.jobs.set(job.id, job)
  const res = mgr.cancel(job.id)
  ok('取消已结束的任务返回失败', res.success === false)
  mgr.jobs.delete(job.id)
}

// ═══════════════════════════════════════════════════════════
console.log('\n== 侧车定位 ==')
// ═══════════════════════════════════════════════════════════

{
  const sidecar = mgr.resolveSidecar()
  if (sidecar.found) {
    ok('定位到解包引擎', true, `mode=${sidecar.mode}`)
    ok('引擎目录存在', fs.existsSync(sidecar.dir))
    ok('原生库随输出目录存在',
      fs.readdirSync(sidecar.dir).some((f) => f.endsWith('.dylib')),
      fs.readdirSync(sidecar.dir).join(', '))

    if (sidecar.mode === 'apphost') {
      ok('apphost 有执行位', (() => {
        try { fs.accessSync(sidecar.apphost, fs.constants.X_OK); return true } catch { return false }
      })(), sidecar.apphost)

      // apphost 模式下必须能直接拼出可执行命令，不依赖 dotnet
      const runtime = { sidecar, dotnetPath: null }
      const { command, argv } = mgr._buildCommand(runtime, ['--list-games'])
      ok('apphost 模式命令为可执行文件本身', command === sidecar.apphost)
      eq('apphost 模式参数不含 dll 前缀', argv, ['--list-games'])
    } else {
      ok('dotnet 模式回退到 xigou.dll', fs.existsSync(sidecar.dll))
      const runtime = { sidecar, dotnetPath: '/usr/local/bin/dotnet' }
      const { command, argv } = mgr._buildCommand(runtime, ['--list-games'])
      ok('dotnet 模式命令为 dotnet', command === '/usr/local/bin/dotnet')
      ok('dotnet 模式参数以 dll 开头', argv[0] === sidecar.dll)
    }
  } else {
    console.log('  ⚠ 未找到解包引擎（需先运行 native/xigou/build-macos.sh --publish）')
    console.log('    已检查:', sidecar.checked.join('\n              '))
  }
}

// ═══════════════════════════════════════════════════════════
console.log('\n== 打包后的路径解析（模拟 .app/Contents/Resources） ==')
// ═══════════════════════════════════════════════════════════
//
// 打包后 electron-builder 会把 native/xigou/dist/xigou 复制到
// <app>/Contents/Resources/xigou。这里用临时目录复刻该布局，
// 验证 manager 能在「脱离开发树」的情况下定位引擎 —— 这是 DMG 能否跑起来的关键。

{
  const published = path.join(PROJECT_ROOT, 'native', 'xigou', 'dist', 'xigou')
  if (!fs.existsSync(published)) {
    console.log('  ⚠ dist/xigou 不存在（需先运行 native/xigou/build-macos.sh --publish），跳过')
  } else {
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'silvermoon-xigou-pkg-'))
    const resources = path.join(tmpRoot, 'Resources')
    const target = path.join(resources, 'xigou')
    fs.mkdirSync(resources, { recursive: true })
    // 复制而非软链：软链会让 realpath 校验失真，且打包后本来就是实体副本
    fs.cpSync(published, target, { recursive: true })

    // 关键：projectRoot 指向一个**不含** native/ 的孤立目录，
    // 确保解析结果只可能来自 resourcesPath
    const packaged = new XigouManager({
      projectRoot: path.join(tmpRoot, 'nowhere'),
      resourcesPath: resources,
      isPackaged: true,
    })

    const s2 = packaged.resolveSidecar()
    ok('打包布局下找到引擎', s2.found, s2.found ? `mode=${s2.mode}` : s2.checked.join(', '))
    ok('走 apphost 模式', s2.mode === 'apphost', s2.mode)
    ok('解析到 resources/xigou 目录', s2.dir === target, s2.dir)
    ok('原生库已随包分发',
      s2.dir && fs.readdirSync(s2.dir).filter((f) => f.endsWith('.dylib')).length >= 3,
      s2.dir ? fs.readdirSync(s2.dir).filter((f) => f.endsWith('.dylib')).join(', ') : '')

    const built = packaged._buildCommand({ sidecar: s2, dotnetPath: null }, ['--output', '/tmp/x'])
    ok('打包模式下可直接执行', built.command === s2.apphost, built.command)

    // DOTNET_ROOT 注入：非标准安装位置的运行时必须显式告知 apphost。
    // 路径必须是**真实存在**的 —— 早先这里写死 /tmp/dotnet/dotnet，
    // 而 /tmp 会被系统定期清理，路径一消失断言就毫无道理地失败。
    // 用一个真实安装位置的父目录来构造即可。
    const realDotnet = ['/usr/local/share/dotnet/dotnet', '/usr/local/bin/dotnet', '/opt/homebrew/bin/dotnet']
      .find((p) => fs.existsSync(p))
    const env = packaged._spawnEnv({ sidecar: s2, dotnetPath: realDotnet || null })
    if (realDotnet) {
      ok('注入 DOTNET_ROOT', env.DOTNET_ROOT === path.dirname(realDotnet),
        `${env.DOTNET_ROOT}（dotnet=${realDotnet}）`)
    } else {
      ok('注入 DOTNET_ROOT', true, '（本机无 dotnet，跳过）')
    }
    ok('注入 DYLD_LIBRARY_PATH 指向引擎目录', env.DYLD_LIBRARY_PATH === s2.dir, env.DYLD_LIBRARY_PATH)

    const envNoDotnet = packaged._spawnEnv({ sidecar: s2, dotnetPath: null })
    ok('无 dotnet 时不注入 DOTNET_ROOT', !envNoDotnet.DOTNET_ROOT)

    try { fs.rmSync(tmpRoot, { recursive: true, force: true }) } catch { /* 忽略 */ }
  }
}

// ═══════════════════════════════════════════════════════════
console.log('\n== 运行时探测（真实调用） ==')
// ═══════════════════════════════════════════════════════════

{
  const runtime = await mgr.detectRuntime()
  console.log(`  实际结果: ready=${runtime.ready} reason=${runtime.reason}`)
  console.log(`  ${runtime.message}`)
  ok('探测返回结构化结果', typeof runtime.ready === 'boolean' && typeof runtime.reason === 'string')
  ok('未就绪时带安装引导',
    runtime.ready || Boolean(runtime.installUrl) || runtime.reason === 'sidecar-missing')

  if (runtime.ready) {
    ok('就绪时上报运行模式', runtime.mode === 'apphost' || typeof runtime.dotnetPath === 'string',
      runtime.mode || runtime.dotnetPath)
    ok('列出已加载原生库', Array.isArray(runtime.sidecar.natives))
    ok('列出原生库非空', (runtime.sidecar.natives || []).length >= 3,
      (runtime.sidecar.natives || []).join(', '))
  }
}

// ═══════════════════════════════════════════════════════════
console.log(failures === 0 ? '\n全部通过' : `\n${failures} 项失败`)
process.exit(failures === 0 ? 0 : 1)
