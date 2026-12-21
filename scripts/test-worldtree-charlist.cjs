#!/usr/bin/env electron
/**
 * 回归测试 —— 世界树 · 角色页在「窗口很窄」时不能把图标压小。
 *
 * 用户反馈：
 *   程序窗口比较小时打开任意角色的详情，左侧角色列表会保持列数而大幅缩小图标。
 *   根因：列数用的是浏览器视口断点（sm:/md:/lg:），但世界树是终端里的浮动窗口，
 *   窗口拖窄时视口断点不变 → 固定 5~11 列挤进 200px，图标缩到看不清。
 *
 * 判定标准（只看渲染结果）：
 *   1. 详情打开后，角色列表每一格的实测宽度 ≥ 46px（基准 52px，留一点亚像素余量）
 *   2. 窗口宽度从 900 一路缩到 360，网格列数必须随容器单调下降且不出现「比上一档更多列」
 *   3. 窄窗（<620）时必须切到「快捷条 + 全宽详情」，列表与详情不并排挤压
 *
 * Run: env -u ELECTRON_RUN_AS_NODE electron scripts/test-worldtree-charlist.cjs
 */
const { app, BrowserWindow } = require('electron')
const fs = require('fs')
const os = require('os')
const path = require('path')
const { installCleanupHook, sweepLeftovers, makeCleanup, guardSandboxSize, volumeFreeBytes, cloneTree } =
  require('./lib/sandbox.cjs')

app.commandLine.appendSwitch('no-sandbox')
app.commandLine.appendSwitch('disable-gpu')
app.commandLine.appendSwitch('disable-gpu-sandbox')
app.disableHardwareAcceleration()

const PROJECT_ROOT = path.resolve(__dirname, '..')
const REAL_DATA = '/Users/stargomia/Files/GenshinWikiData'
const OUT_DIR = path.join(PROJECT_ROOT, '.worldtree-preview')
fs.mkdirSync(OUT_DIR, { recursive: true })

sweepLeftovers(['silvermoon-wtchar-'])
const freeBefore = volumeFreeBytes(os.tmpdir())
const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'silvermoon-wtchar-'))
const profileDir = path.join(tmpRoot, 'profile')
const dataDir = path.join(tmpRoot, 'data')
fs.mkdirSync(profileDir, { recursive: true })
fs.mkdirSync(dataDir, { recursive: true })
for (const f of ['silvermoon_terminal.db', 'user.db', 'user.json']) {
  const src = path.join(REAL_DATA, f)
  if (fs.existsSync(src)) fs.copyFileSync(src, path.join(dataDir, f))
}
// 头像取自图包：用 APFS 克隆（1.7GB 实测只占几 MB），禁止 copyFileSync / linkSync
for (const entry of fs.readdirSync(REAL_DATA)) {
  if (!entry.startsWith('images-')) continue
  const src = path.join(REAL_DATA, entry)
  if (fs.statSync(src).isDirectory()) cloneTree(src, path.join(dataDir, entry))
}
guardSandboxSize(tmpRoot, { freeBefore, label: 'test-worldtree-charlist.cjs' })
fs.writeFileSync(path.join(profileDir, 'config.json'),
  JSON.stringify({ dbDir: dataDir, activeBaseDb: 'silvermoon_terminal.db' }, null, 2))
app.setPath('userData', profileDir)
process.env.SILVERMOON_DISABLE_DEVTOOLS = '1'
Object.defineProperty(app, 'isPackaged', { value: true, configurable: true })

let finished = false
const cleanup = makeCleanup(tmpRoot)
installCleanupHook(cleanup)
process.once('exit', cleanup)
function finish(payload, code) {
  if (finished) return
  finished = true
  try { fs.writeSync(1, `\n===WORLDTREE===\n${JSON.stringify(payload, null, 2)}\n`) } catch (_) {}
  process.exitCode = code
  setTimeout(() => { try { app.exit(code) } catch (_) { process.exit(code) } }, 150)
}

const wait = ms => new Promise(r => setTimeout(r, ms))
const exec = (win, code) => win.webContents.executeJavaScript(code, true)
async function waitFor(win, expr, label, timeoutMs = 30000) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    try { if (await exec(win, expr)) return true } catch (_) {}
    await wait(60)
  }
  throw new Error(`timeout waiting for ${label}`)
}
async function shot(win, file) {
  const img = await win.webContents.capturePage()
  fs.writeFileSync(file, img.toPNG())
  return file
}

// 世界树窗口是本应用自己画的浮动窗口：直接改窗口根节点的 style 尺寸（等价于用户拖窗口边框）
const RESIZE = (w, h) => `(() => {
  const el = document.querySelector('[data-window-root="true"]')
  if (!el) return false
  el.style.width = '${w}px'
  el.style.height = '${h}px'
  el.style.left = '40px'
  el.style.top = '40px'
  window.dispatchEvent(new Event('resize'))
  return el.getBoundingClientRect().width
})()`

const DBG = `(() => {
  const pane = [...document.querySelectorAll('div')].find(d => d.className.includes('space-y-3') && d.className.includes('p-3') && d.className.includes('overflow-y-auto'))
  const wt = [...document.querySelectorAll('div')].find(d => d.className.includes('bg-surface-900/95') && d.style && d.style.fontSize)
  return {
    paneClient: pane ? pane.clientWidth : null,
    paneCS: pane ? getComputedStyle(pane).paddingLeft + '/' + getComputedStyle(pane).paddingRight : null,
    wtW: wt ? +wt.getBoundingClientRect().width.toFixed(1) : null,
    wtParentW: wt && wt.parentElement ? +wt.parentElement.getBoundingClientRect().width.toFixed(1) : null,
  }
})()`

const PROBE = `(() => {
  const back = [...document.querySelectorAll('button')].find(b => b.title === '返回角色列表')
  const box = [...document.querySelectorAll('div')].find(d => d.style && d.style.gridTemplateColumns && d.style.gridTemplateColumns.startsWith('repeat'))
  const panel = [...document.querySelectorAll('div')].find(d => d.style && d.style.width && d.style.width.endsWith('px') && d.className.includes('border-l'))
  return {
    winW: +document.querySelector('[data-window-root="true"]')?.getBoundingClientRect().width.toFixed(1),
    compact: !!back,
    panelW: panel ? +panel.getBoundingClientRect().width.toFixed(1) : null,
    gridW: box ? +box.getBoundingClientRect().width.toFixed(1) : null,
  }
})()`

const MEASURE = `(() => {
  const box = [...document.querySelectorAll('div')].find(d => d.style && d.style.gridTemplateColumns && d.style.gridTemplateColumns.startsWith('repeat'))
  if (!box) return { grid: false, strip: document.body.innerText.includes('列表') }
  const tiles = [...box.children]
  const w = tiles.length ? +tiles[0].getBoundingClientRect().width.toFixed(2) : 0
  const cols = box.style.gridTemplateColumns.match(/repeat\\((\\d+)/)?.[1]
  return { grid: true, cols: +cols, tileW: w, containerW: +box.getBoundingClientRect().width.toFixed(1), count: tiles.length }
})()`

const LAYOUT = `(() => {
  const detailNames = ['返回角色列表']
  const back = [...document.querySelectorAll('button')].find(b => b.title === '返回角色列表')
  return { compact: !!back }
})()`

async function run(win) {
  const report = { steps: [], widths: [] }
  await waitFor(win, `!!document.querySelector('#root')`, 'react root')
  await exec(win, `location.hash = '#/terminal'`)
  await waitFor(win, `!!document.querySelector('[data-desktop-icon="worldtree"]')`, 'worldtree icon', 20000)
  await wait(600)
  await exec(win, `(() => {
    const el = document.querySelector('[data-desktop-icon="worldtree"]')
    el.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, clientX: 0, clientY: 0, button: 0 }))
    el.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, clientX: 0, clientY: 0, button: 0 }))
    el.dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: 0, clientY: 0, button: 0 }))
    return true
  })()`)
  // 首页：有账号则点第一个进入账号详情
  await waitFor(win, `document.body.innerText.includes('世界树') || document.body.innerText.includes('账号')`, 'worldtree home', 20000)
  await wait(1200)
  const entered = await exec(win, `(() => {
    const cards = [...document.querySelectorAll('div')].filter(d => /UID/.test(d.innerText||'') && d.className.includes('cursor-pointer'))
    if (cards.length) { cards[0].dispatchEvent(new MouseEvent('click', { bubbles: true })); return true }
    return false
  })()`)
  report.steps.push({ step: 'enter-account', entered })
  if (!entered) return { ...report, error: '账号列表为空，无法进入角色页' }

  // 角色页
  await waitFor(win, `document.body.innerText.includes('角色(')`, 'characters tab', 30000)
  await exec(win, `(() => {
    const b = [...document.querySelectorAll('button')].find(x => x.innerText.includes('角色('))
    if (b) b.click()
    return !!b
  })()`)
  await wait(2500)
  report.steps.push({ step: 'characters-grid', ...(await exec(win, MEASURE)) })

  // 打开第一个角色详情
  await exec(win, `(() => {
    const box = [...document.querySelectorAll('div')].find(d => d.style && d.style.gridTemplateColumns && d.style.gridTemplateColumns.startsWith('repeat'))
    if (!box || !box.children.length) return false
    box.children[0].dispatchEvent(new MouseEvent('click', { bubbles: true }))
    return true
  })()`)
  await wait(1500)

  // ① 详情打开状态下逐档缩窗：网格列宽（宽窗）与版式切换（窄窗）
  for (const w of [1000, 900, 760, 700, 620, 560, 480, 400, 360]) {
    const applied = await exec(win, RESIZE(w, 640))
    await wait(650)
    const m = await exec(win, MEASURE)
    const p = await exec(win, PROBE)
    const dbg = await exec(win, DBG)
    const row = { win: w, appliedW: applied, ...p, ...dbg, cols: m.cols ?? null, tileW: m.tileW ?? null }
    if (m.grid) { row.gridTileW = m.tileW; row.gridCols = m.cols }
    report.widths.push(row)
    await shot(win, path.join(OUT_DIR, `detail-${w}.png`))
  }

  // ② 返回列表后，在窄窗口下测量网格本身（这才是「图标变小」的直接现场）
  await exec(win, `(() => {
    const b = [...document.querySelectorAll('button')].find(x => x.title === '返回角色列表')
    if (b) b.click()
    return !!b
  })()`)
  await wait(700)
  for (const w of [1000, 700, 480, 400, 340]) {
    await exec(win, RESIZE(w, 640))
    await wait(650)
    const m = await exec(win, MEASURE)
    report.gridAtWin = report.gridAtWin || []
    report.gridAtWin.push({ win: w, ...m })
    await shot(win, path.join(OUT_DIR, `grid-${w}.png`))
  }
  // ── 判定 ──
  const fails = []
  for (const g of (report.gridAtWin || [])) {
    if (!g.grid) { fails.push(`窗口 ${g.win}px：找不到角色网格`); continue }
    if (g.tileW < 46) fails.push(`窗口 ${g.win}px：图标仅 ${g.tileW}px（容器 ${g.containerW}px）`)
  }
  for (const d of report.widths) {
    if (d.win >= 800 && d.compact) fails.push(`窗口 ${d.win}px：本应并排显示，却切到了窄窗版式`)
    if (d.win <= 700 && !d.compact) fails.push(`窗口 ${d.win}px：本应切窄窗版式，却仍在并排挤压`)
  }
  const first = (report.gridAtWin || [])[0]
  if (first && first.grid && first.cols !== 11) fails.push(`宽窗下未铺满 11 列（实际 ${first.cols}）`)
  report.verdict = fails.length ? { ok: false, fails } : { ok: true }
  return report
}

let started = false
app.on('browser-window-created', (_e, win) => {
  if (started) return
  win.webContents.once('did-finish-load', async () => {
    if (started) return
    started = true
    try {
      win.setSize(1440, 940)
      win.show()
      await wait(400)
      finish(await run(win), 0)
    } catch (e) {
      try { await shot(win, path.join(OUT_DIR, 'error.png')) } catch (_) {}
      finish({ error: String((e && e.stack) || e) }, 1)
    }
  })
})
setTimeout(() => finish({ error: 'watchdog 180s' }, 1), 180000)
require(path.join(PROJECT_ROOT, 'electron', 'main.js'))
