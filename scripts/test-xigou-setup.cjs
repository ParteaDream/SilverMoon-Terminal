#!/usr/bin/env electron
/**
 * 析构万理 —— 运行环境缺失时的引导页测试。
 *
 * 为什么单独一个用例：主 E2E（test-xigou-ui.cjs）跑在本机已装好 .NET 的环境下，
 * 只会走「引擎就绪」分支。而「用户还没装运行时 / 还没构建引擎」恰恰是**首次使用**
 * 的默认状态 —— 这条分支如果渲染成白屏或抛错，用户看到的就是一个坏掉的功能。
 * 目标里明确要求「缺失探测与引导」，所以必须真的测到。
 *
 * 做法：把 XIGOU_SIDECAR_DIR 指向一个不存在的目录，让 manager 判定为未就绪。
 * 实际触发的 reason 取决于环境：本机没把 .NET 装到标准位置时会走 `dotnet-missing`
 * （这也是真实用户最常见的失败模式），否则会是 `sidecar-broken`。
 * 两者都要求同一个结果：**渲染出带可操作指引的引导页**，而不是白屏或静默失败。
 *
 * Run: npm run test:xigou:setup
 */
const { app } = require('electron')
const fs = require('fs')
const os = require('os')
const path = require('path')
const { installCleanupHook, sweepLeftovers } = require('./lib/sandbox.cjs')

sweepLeftovers(['silvermoon-xigousetup-'])

if (process.env.SILVERMOON_TEST_NO_SANDBOX === '1') {
  app.commandLine.appendSwitch('no-sandbox')
  app.commandLine.appendSwitch('disable-gpu')
  app.disableHardwareAcceleration()
}

const PROJECT_ROOT = path.resolve(__dirname, '..')
const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'silvermoon-xigousetup-'))
const profileDir = path.join(tmpRoot, 'profile')
const dataDir = path.join(tmpRoot, 'data')
fs.mkdirSync(profileDir, { recursive: true })
fs.mkdirSync(dataDir, { recursive: true })

// 必须带一份真实数据库，否则应用会停在首次运行向导而不是终端页面
const REAL_DATA = process.env.SILVERMOON_TEST_DATA || '/Users/stargomia/Files/GenshinWikiData'
for (const f of ['silvermoon_terminal.db', 'user.db', 'user.json']) {
  const src = path.join(REAL_DATA, f)
  if (fs.existsSync(src)) fs.copyFileSync(src, path.join(dataDir, f))
}
fs.writeFileSync(path.join(profileDir, 'config.json'),
  JSON.stringify({ dbDir: dataDir, activeBaseDb: 'silvermoon_terminal.db' }, null, 2))
app.setPath('userData', profileDir)
process.env.SILVERMOON_DISABLE_DEVTOOLS = '1'
Object.defineProperty(app, 'isPackaged', { value: true, configurable: true })

// 关键：让侧车定位必然失败。manager 单例首次构造时读取该变量。
//
// 同时必须清掉 XIGOU_DOTNET_PATH —— 那是给其他用例（以及排障）用的 dotnet 路径覆盖，
// 留着它会让 apphost 成功找到运行时，于是走「就绪」分支，本用例就测不到引导页了。
// 这类「测试环境互相污染」的问题不会报错，只会让断言静默失效。
process.env.XIGOU_SIDECAR_DIR = path.join(tmpRoot, 'definitely-not-here')
delete process.env.XIGOU_DOTNET_PATH
delete process.env.DOTNET_ROOT

let finished = false
installCleanupHook(() => { try { fs.rmSync(tmpRoot, { recursive: true, force: true }) } catch (_) {} })
function finish(payload, code) {
  if (finished) return
  finished = true
  try { fs.writeSync(1, `\n===XIGOU-SETUP===\n${JSON.stringify(payload, null, 2)}\n`) } catch (_) {}
  process.exitCode = code
  setTimeout(() => { try { app.exit(code) } catch (_) { process.exit(code) } }, 300)
}

const wait = (ms) => new Promise((r) => setTimeout(r, ms))
const exec = (win, code) => win.webContents.executeJavaScript(code, true)

async function waitFor(win, expr, label, timeoutMs = 60000) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    try { if (await exec(win, expr)) return true } catch { /* 重试 */ }
    await wait(300)
  }
  throw new Error(`等待超时：${label}`)
}

const results = []
const check = (name, pass, detail) => {
  results.push({ name, pass: Boolean(pass), detail: detail ?? null })
  console.log(`  ${pass ? '✓' : '✗'} ${name}${detail ? ` — ${detail}` : ''}`)
}

async function run(win) {
  await waitFor(win, `!!document.querySelector('#root')`, 'React 挂载')
  await wait(1200)

  // 进入终端
  await exec(win, `(() => {
    const hit = Array.from(document.querySelectorAll('a, button'))
      .find(el => (el.getAttribute('href') || '').endsWith('/terminal') || (el.textContent || '').trim() === '终端')
    if (hit) hit.click()
    return true
  })()`)
  await wait(1200)

  // 等桌面图标渲染出来。
  // 注意不能用「资源库」作为判据 —— 那是打开资源库面板**之后**才出现的文字，
  // 拿它当等待条件会必然超时（本用例一开始就踩了这个坑）。
  await waitFor(win,
    `(document.body.innerText || '').includes('养成计算器') || (document.body.innerText || '').includes('希穆兰卡')`,
    '终端桌面渲染')

  // 打开资源库 → 启动析构万理
  await exec(win, `(() => {
    const b = Array.from(document.querySelectorAll('button'))
      .find(x => ((x.getAttribute('aria-label') || '') + (x.title || '') + (x.textContent || '')).includes('资源库'))
    if (b) b.click()
    return true
  })()`)
  await wait(800)
  await exec(win, `(() => {
    const el = Array.from(document.querySelectorAll('button, [role="button"], [draggable="true"]'))
      .find(x => (x.textContent || '').includes('析构万理'))
    if (el) el.click()
    return true
  })()`)

  // ── 应渲染引导页而非白屏 ──────────────────────────────────────────────
  await waitFor(win, `(document.body.innerText || '').includes('运行环境未就绪')`, '引导页出现')

  const ui = await exec(win, `(() => {
    const t = document.body.innerText || ''
    const btns = Array.from(document.querySelectorAll('button'))
    return {
      hasTitle: t.includes('析构万理'),
      notReady: t.includes('运行环境未就绪'),
      hasSidecarHint: t.includes('npm run build:xigou'),
      hasDotnetHint: t.includes('.NET'),
      hasRetry: btns.some(b => (b.textContent || '').includes('重新检测')),
      hasCopyDiag: btns.some(b => (b.textContent || '').includes('复制诊断信息')),
      // 未就绪时不应出现「开始解包」—— 点了必然失败
      hasStartButton: btns.some(b => (b.textContent || '').includes('开始解包')),
      textSample: t.replace(/\\n+/g, ' | ').slice(0, 220),
    }
  })()`)

  check('小程序仍渲染出标题（不是白屏）', ui.hasTitle)
  check('显示「运行环境未就绪」', ui.notReady)
  check('给出可操作的构建指引', ui.hasSidecarHint || ui.hasDotnetHint,
    ui.hasSidecarHint ? 'npm run build:xigou' : (ui.hasDotnetHint ? '.NET 安装指引' : null))
  check('提供「重新检测」按钮', ui.hasRetry)
  check('提供「复制诊断信息」按钮', ui.hasCopyDiag)
  check('未就绪时不显示「开始解包」（避免点了必然失败）', !ui.hasStartButton)

  // ── 重新检测仍然失败时不应崩溃 ────────────────────────────────────────
  await exec(win, `(() => {
    const b = Array.from(document.querySelectorAll('button')).find(x => (x.textContent || '').includes('重新检测'))
    if (b) b.click()
    return true
  })()`)
  await wait(2500)

  const afterRetry = await exec(win, `(() => {
    const t = document.body.innerText || ''
    return { stillGuided: t.includes('运行环境未就绪'), rootAlive: !!document.querySelector('#root') }
  })()`)
  check('重新检测后仍稳定（未崩溃）', afterRetry.rootAlive && afterRetry.stillGuided)

  // ── IPC 层也要如实报告未就绪 ──────────────────────────────────────────
  const ipc = await exec(win, `window.electronAPI.xigouDetectRuntime()`)
  check('IPC 探测如实返回未就绪', ipc && ipc.success && ipc.runtime && ipc.runtime.ready === false,
    ipc && ipc.runtime ? ipc.runtime.reason : '?')

  const startTry = await exec(win, `window.electronAPI.xigouStart({
    inputs: ['/tmp'], outputDir: '/tmp/xigou-should-not-write', options: {}
  })`)
  check('未就绪时启动任务被拒绝且带原因', startTry && startTry.success === false && Boolean(startTry.error || startTry.reason),
    startTry ? (startTry.reason || startTry.error) : '?')

  return { ui, ipc, startTry }
}

app.on('browser-window-created', (_e, win) => {
  win.webContents.once('did-finish-load', async () => {
    try {
      const out = await run(win)
      const failed = results.filter((r) => !r.pass)
      finish({ ok: failed.length === 0, summary: `${results.length - failed.length}/${results.length} 通过`, results, ...out },
        failed.length === 0 ? 0 : 1)
    } catch (e) {
      finish({ ok: false, error: e.message, results }, 1)
    }
  })
})

setTimeout(() => finish({ ok: false, error: '看门狗超时 180s', results }, 1), 180000)
require(path.join(PROJECT_ROOT, 'electron', 'main.js'))
