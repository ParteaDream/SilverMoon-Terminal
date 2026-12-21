#!/usr/bin/env electron
/*
 * 交互流畅性度量台（液态玻璃开 / 关对比）
 *
 * 滚动已经有 bench-os-glass-perf 守着，这里补的是「用户手指下的动作」：
 *   drag      — 拖动小程序窗口标题栏（每帧改 left/top）
 *   maximize  — 最大化 / 还原（0.5s 尺寸过渡）
 *   hide      — 最小化吸入 Dock + 从 Dock 唤回（Web Animations transform）
 *   sidebar   — 材料页侧栏展开 / 收缩（宽度过渡）
 *   route     — 角色页 ↔ 武器页切换（页面 .animate-slide-up）
 *   slider    — 拖「液态玻璃 → 通透性」滑杆（每 tick 改 <html> CSS 变量）
 *
 * 每个场景在玻璃开 / 关各跑一遍，输出每帧间隔的均值 / p95 / 超 33ms 帧数，
 * 以及 longtask。判定预算：玻璃开 ≤ 玻璃关 × 1.25 + 2ms（均值）。
 *
 * 数据复用 .glass-preview/os-run（先跑 npm run test:osglass:e2e 播种）。
 * 额外支持 --css=<file> 注入消融样式，用来定位是哪个效果在花钱。
 *
 * Run: env -u ELECTRON_RUN_AS_NODE electron scripts/bench-ui-motion.cjs [--only=drag,route] [--css=abl.css]
 */
const { app } = require('electron')
const fs = require('fs')
const path = require('path')

app.commandLine.appendSwitch('no-sandbox')
app.commandLine.appendSwitch('disable-background-timer-throttling')
app.commandLine.appendSwitch('disable-renderer-backgrounding')
app.commandLine.appendSwitch('disable-backgrounding-occluded-windows')

const PROJECT_ROOT = path.resolve(__dirname, '..')
const OUT_DIR = path.join(PROJECT_ROOT, '.bench')
const RUN_ROOT = path.join(PROJECT_ROOT, '.glass-preview', 'os-run')
const profileDir = path.join(RUN_ROOT, 'profile')
const dataDir = path.join(RUN_ROOT, 'data')
const DB = path.join(dataDir, 'silvermoon_terminal.db')
if (!fs.existsSync(DB)) {
  fs.writeSync(2, `缺少可复用测试数据：${DB}\n先跑一次 npm run test:osglass:e2e 播种。\n`)
  process.exit(2)
}
fs.mkdirSync(OUT_DIR, { recursive: true })
fs.mkdirSync(profileDir, { recursive: true })
try {
  const userJson = path.join(dataDir, 'user.json')
  if (fs.existsSync(userJson)) {
    const cfg = JSON.parse(fs.readFileSync(userJson, 'utf8'))
    delete cfg.terminalGlass
    fs.writeFileSync(userJson, JSON.stringify(cfg, null, 2))
  }
} catch (_) {}
fs.writeFileSync(path.join(profileDir, 'config.json'),
  JSON.stringify({ dbDir: dataDir, activeBaseDb: 'silvermoon_terminal.db' }, null, 2))
app.setPath('userData', profileDir)
Object.defineProperty(app, 'isPackaged', { value: true, configurable: true })
process.env.SILVERMOON_DISABLE_DEVTOOLS = '1'

const only = (process.argv.find(a => a.startsWith('--only=')) || '').slice('--only='.length).split(',').filter(Boolean)
// --ablate=名字:文件 可重复。在「玻璃开」的同一份基线上逐个插入消融样式，
// 用来定位到底是哪一层（窗框 / 侧栏 / Dock / 环境光）在花时间。
const ablations = []
for (const arg of process.argv) {
  if (!arg.startsWith('--ablate=')) continue
  const spec = arg.slice('--ablate='.length)
  const i = spec.indexOf(':')
  const name = i >= 0 ? spec.slice(0, i) : spec
  const file = i >= 0 ? spec.slice(i + 1) : ''
  if (!file || !fs.existsSync(file)) { fs.writeSync(2, `跳过消融 ${spec}（文件不存在）\n`); continue }
  ablations.push({ name, css: fs.readFileSync(file, 'utf8') })
}

const wait = ms => new Promise(r => setTimeout(r, ms))
const exec = (win, code) => win.webContents.executeJavaScript(code, true)
async function waitFor(win, expr, label, timeoutMs = 30000) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    try { if (await exec(win, expr)) return true } catch (_) {}
    await wait(80)
  }
  throw new Error(`timeout waiting for ${label}`)
}

const SAMPLER = `
window.__motion = (() => {
  let frames = [], on = false, last = 0, raf = 0, longTasks = []
  try {
    if (window.PerformanceObserver && PerformanceObserver.supportedEntryTypes?.includes('longtask')) {
      new PerformanceObserver(list => { for (const e of list.getEntries()) longTasks.push({ start: e.startTime, dur: e.duration }) })
        .observe({ entryTypes: ['longtask'] })
    }
  } catch (_) {}
  const tick = now => { if (!on) return; if (last) frames.push(now - last); last = now; raf = requestAnimationFrame(tick) }
  return {
    start () { frames = []; longTasks = []; last = 0; on = true; raf = requestAnimationFrame(tick) },
    stop () { on = false; cancelAnimationFrame(raf); return { frames, longTasks } },
  }
})()
true`

// 打开祈愿捕捉站（窗口内容为空即可：拖拽/缩放的成本来自窗框玻璃采样，
// 与窗口里有多少行无关；重内容场景由 bench-os-glass-perf 覆盖）
const OPEN_WINDOW = `(async () => {
  const sleep = ms => new Promise(r => setTimeout(r, ms))
  const rootOf = () => [...document.querySelectorAll('[data-window-root="true"]')]
    .find(r => (r.textContent || '').includes('祈愿捕捉站'))
  if (!location.hash.includes('/terminal')) location.hash = '#/terminal'
  for (let i = 0; i < 300 && !document.querySelector('[data-desktop-icon="gachastation"]'); i++) await sleep(50)
  if (rootOf()) return { ok: true, reused: true }
  const icon = document.querySelector('[data-desktop-icon="gachastation"]')
  if (!icon) return { ok: false, why: 'gachastation icon missing' }
  icon.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
  for (let i = 0; i < 200 && !rootOf(); i++) await sleep(50)
  return rootOf() ? { ok: true } : { ok: false, why: 'window missing' }
})()`

const WIN_RECT = `(() => {
  const r = [...document.querySelectorAll('[data-window-root="true"]')].find(x => (x.textContent || '').includes('祈愿捕捉站'))
  if (!r) return null
  const tb = r.querySelector('[data-window-titlebar="true"]')
  const bar = tb ? tb.getBoundingClientRect() : r.getBoundingClientRect()
  const b = r.getBoundingClientRect()
  return { barX: bar.left + bar.width / 2, barY: bar.top + bar.height / 2, left: b.left, top: b.top, width: b.width, height: b.height }
})()`

const WIN_BUTTON = (title) => `(() => {
  const r = [...document.querySelectorAll('[data-window-root="true"]')].find(x => (x.textContent || '').includes('祈愿捕捉站'))
  if (!r) return null
  const b = [...r.querySelectorAll('button')].find(x => x.title === ${JSON.stringify(title)})
  if (!b) return null
  const q = b.getBoundingClientRect()
  return { x: q.left + q.width / 2, y: q.top + q.height / 2 }
})()`

function stats(raw) {
  const frames = (raw.frames || []).filter(v => v > 0).sort((a, b) => a - b)
  if (!frames.length) return { frames: 0 }
  const sum = frames.reduce((a, b) => a + b, 0)
  const pick = q => frames[Math.min(frames.length - 1, Math.floor(frames.length * q))]
  return {
    frames: frames.length,
    mean: +(sum / frames.length).toFixed(2),
    p50: +pick(0.5).toFixed(2),
    p95: +pick(0.95).toFixed(2),
    max: +frames[frames.length - 1].toFixed(2),
    over16: frames.filter(v => v > 17).length,
    over33: frames.filter(v => v > 33).length,
    longTasks: (raw.longTasks || []).map(t => +t.dur.toFixed(1)),
  }
}

// 每次采样同时抓一份 CDP 主线程计数器（Script / Layout / RecalcStyle），
// 这样「17ms 的帧」能直接看出是脚本、布局还是样式重算花掉的。
const cdpMetrics = async (win) => {
  const dbg = win.webContents.debugger
  if (!dbg.isAttached()) return null
  try { return metricsMap(await dbg.sendCommand('Performance.getMetrics')) } catch (_) { return null }
}

async function withSampler(win, fn) {
  const before = await cdpMetrics(win)
  await exec(win, 'window.__motion.start()')
  await fn()
  const out = stats(await exec(win, 'window.__motion.stop()'))
  const after = await cdpMetrics(win)
  if (before && after) {
    out.main = {}
    for (const k of ['TaskDuration', 'ScriptDuration', 'LayoutDuration', 'RecalcStyleDuration', 'LayoutCount', 'RecalcStyleCount']) {
      if (k in after) out.main[k] = +(after[k] - before[k]).toFixed(3)
    }
  }
  return out
}

const metricsMap = res => Object.fromEntries((res.metrics || []).map(m => [m.name, m.value]))
const METRIC_KEYS = ['TaskDuration', 'ScriptDuration', 'LayoutDuration', 'RecalcStyleDuration', 'LayoutCount', 'RecalcStyleCount']

// 空闲成本：rAF 只说明「有没有卡帧」，说明不了「每帧还剩多少余量」。
// 玻璃是合成器成本，所以要同时看 GPU / 渲染进程的 CPU，以及主线程
// TaskDuration / LayoutDuration 这些 CDP 计数器。
async function sampleCost(win, ms) {
  let dbg = null, before = null
  try {
    dbg = win.webContents.debugger
    if (!dbg.isAttached()) dbg.attach('1.3')
    await dbg.sendCommand('Performance.enable')
    before = metricsMap(await dbg.sendCommand('Performance.getMetrics'))
  } catch (_) { dbg = null }
  await exec(win, 'window.__motion.start()')
  const cpu = []
  const t0 = Date.now()
  while (Date.now() - t0 < ms) {
    try { cpu.push(app.getAppMetrics()) } catch (_) {}
    await wait(400)
  }
  const frames = stats(await exec(win, 'window.__motion.stop()'))
  const out = { frames }
  if (cpu.length) {
    const acc = {}
    const cnt = {}
    for (const list of cpu) for (const p of list) {
      const key = p.type === 'Tab' ? 'renderer' : p.type
      acc[key] = (acc[key] || 0) + (p.cpu && p.cpu.percentCPUUsage || 0)
      cnt[key] = (cnt[key] || 0) + 1
    }
    out.cpuAvg = Object.fromEntries(Object.keys(acc).map(k => [k, +(acc[k] / cnt[k]).toFixed(2)]))
  }
  if (dbg) {
    try {
      const after = metricsMap(await dbg.sendCommand('Performance.getMetrics'))
      out.main = Object.fromEntries(METRIC_KEYS.filter(k => k in after).map(k => [k, +(after[k] - before[k]).toFixed(3)]))
    } catch (_) {}
  }
  return out
}

async function doDrag(win, steps, stepMs) {
  const rect = await exec(win, WIN_RECT)
  if (!rect) return { error: 'window missing' }
  win.webContents.sendInputEvent({ type: 'mouseDown', x: Math.round(rect.barX), y: Math.round(rect.barY), button: 'left', clickCount: 1 })
  for (let i = 1; i <= steps; i++) {
    win.webContents.sendInputEvent({
      type: 'mouseMove', button: 'left',
      x: Math.round(rect.barX + 150 * i / steps),
      y: Math.round(rect.barY + 90 * i / steps),
    })
    await wait(stepMs)
  }
  win.webContents.sendInputEvent({ type: 'mouseUp', x: Math.round(rect.barX + 150), y: Math.round(rect.barY + 90), button: 'left', clickCount: 1 })
  await wait(100)
  // 拖完再拖回去，保证两次测量都在同一片桌面区域上
  const back = await exec(win, WIN_RECT)
  if (back) {
    win.webContents.sendInputEvent({ type: 'mouseDown', x: Math.round(back.barX), y: Math.round(back.barY), button: 'left', clickCount: 1 })
    for (let i = 1; i <= steps; i++) {
      win.webContents.sendInputEvent({
        type: 'mouseMove', button: 'left',
        x: Math.round(back.barX - 150 * i / steps),
        y: Math.round(back.barY - 90 * i / steps),
      })
      await wait(stepMs)
    }
    win.webContents.sendInputEvent({ type: 'mouseUp', x: Math.round(back.barX - 150), y: Math.round(back.barY - 90), button: 'left', clickCount: 1 })
  }
  await wait(100)
  return { before: rect, after: await exec(win, WIN_RECT) }
}

async function scenarioDrag(win) {
  // 刚 reload 完的第一下鼠标会撞上字体/图片解码，先用一小段拖动热身并丢弃
  await withSampler(win, () => doDrag(win, 12, 8))
  await wait(350)
  const runs = []
  for (let k = 0; k < 2; k++) {
    const run = await withSampler(win, () => doDrag(win, 40, 12))
    runs.push(run)
    await wait(350)
  }
  return { runs, geo: await exec(win, WIN_RECT) }
}

async function scenarioIdle(win) {
  return { runs: [await withSampler(win, () => wait(600))] }
}

async function scenarioMaximize(win) {
  const runs = []
  for (let k = 0; k < 2; k++) {
    const btn = await exec(win, WIN_BUTTON(k === 0 ? '全屏' : '还原'))
    if (!btn) return { error: 'fullscreen button missing', runs }
    runs.push(await withSampler(win, async () => {
      win.webContents.sendInputEvent({ type: 'mouseDown', x: Math.round(btn.x), y: Math.round(btn.y), button: 'left', clickCount: 1 })
      win.webContents.sendInputEvent({ type: 'mouseUp', x: Math.round(btn.x), y: Math.round(btn.y), button: 'left', clickCount: 1 })
      await wait(900)
    }))
    await wait(500)
  }
  return { runs }
}

async function scenarioHide(win) {
  const runs = []
  for (let k = 0; k < 2; k++) {
    // k=0：隐藏（吸进 Dock）；k=1：点 Dock 图标唤回
    const target = k === 0
      ? await exec(win, WIN_BUTTON('隐藏'))
      : await exec(win, `(() => {
          const b = document.querySelector('.terminal-dock-icon[data-app-id="gachastation"]')
          if (!b) return null
          const q = b.getBoundingClientRect()
          return { x: q.left + q.width / 2, y: q.top + q.height / 2 }
        })()`)
    if (!target) return { error: k === 0 ? 'minimize button missing' : 'dock icon missing', runs }
    runs.push(await withSampler(win, async () => {
      win.webContents.sendInputEvent({ type: 'mouseDown', x: Math.round(target.x), y: Math.round(target.y), button: 'left', clickCount: 1 })
      win.webContents.sendInputEvent({ type: 'mouseUp', x: Math.round(target.x), y: Math.round(target.y), button: 'left', clickCount: 1 })
      await wait(780)
    }))
    await wait(450)
  }
  return { runs }
}

const OPEN_SETTINGS = `(async () => {
  const sleep = ms => new Promise(r => setTimeout(r, ms))
  if (!location.hash.includes('/terminal')) location.hash = '#/terminal'
  for (let i = 0; i < 200 && !document.querySelector('[data-app-id="customize"]'); i++) await sleep(50)
  const dock = document.querySelector('[data-app-id="customize"]')
  if (!dock) return { ok: false, why: 'customize dock icon missing' }
  dock.click()
  for (let i = 0; i < 200 && !document.body.innerText.includes('液态玻璃'); i++) await sleep(50)
  const tab = [...document.querySelectorAll('button')].find(b => b.textContent.trim() === '液态玻璃')
  if (tab) tab.click()
  for (let i = 0; i < 150 && !document.querySelector('#os-glass-transparency'); i++) await sleep(50)
  return document.querySelector('#os-glass-transparency') ? { ok: true } : { ok: false, why: 'transparency slider missing' }
})()`

async function scenarioSlider(win) {
  const setup = await exec(win, OPEN_SETTINGS)
  if (!setup.ok) return { error: setup.why }
  const box = await exec(win, `(() => {
    const s = document.querySelector('#os-glass-transparency')
    if (!s) return null
    const b = s.getBoundingClientRect()
    return { x0: b.left + b.width * 0.22, x1: b.left + b.width * 0.82, y: b.top + b.height / 2 }
  })()`)
  if (!box) return { error: 'slider box missing' }
  const runs = []
  for (let k = 0; k < 2; k++) {
    const x0 = k === 0 ? box.x0 : box.x1
    const x1 = k === 0 ? box.x1 : box.x0
    runs.push(await withSampler(win, async () => {
      win.webContents.sendInputEvent({ type: 'mouseDown', x: Math.round(x0), y: Math.round(box.y), button: 'left', clickCount: 1 })
      for (let i = 1; i <= 40; i++) {
        win.webContents.sendInputEvent({ type: 'mouseMove', button: 'left', x: Math.round(x0 + (x1 - x0) * i / 40), y: Math.round(box.y) })
        await wait(16)
      }
      win.webContents.sendInputEvent({ type: 'mouseUp', x: Math.round(x1), y: Math.round(box.y), button: 'left', clickCount: 1 })
      await wait(250)
    }))
    await wait(450)
  }
  await exec(win, `document.querySelector('[data-app-id="customize"]')?.click()`)
  await wait(500)
  return { runs }
}

const CARD_GRID = `(async () => {
  const sleep = ms => new Promise(r => setTimeout(r, ms))
  location.hash = '#/characters'
  for (let i = 0; i < 400 && !document.querySelector('[data-cursor-item],[data-card-id]'); i++) await sleep(50)
  await sleep(1600)
  const card = document.querySelector('[data-cursor-item],[data-card-id]')
  if (!card) return null
  const b = card.getBoundingClientRect()
  return { x: b.left + b.width / 2, y: b.top + b.height / 2 }
})()`

async function scenarioCardHover(win) {
  const at = await exec(win, CARD_GRID)
  if (!at) return { error: 'character card missing' }
  const runs = []
  for (let k = 0; k < 2; k++) {
    const target = k === 0 ? at : { x: at.x + 140, y: at.y + 120 }
    runs.push(await withSampler(win, async () => {
      win.webContents.sendInputEvent({ type: 'mouseMove', x: Math.round(target.x), y: Math.round(target.y) })
      await wait(620)
    }))
    await wait(250)
  }
  return { runs }
}

async function scenarioCardOpen(win) {
  const runs = []
  for (let k = 0; k < 2; k++) {
    const at = await exec(win, CARD_GRID)
    if (!at) return { error: 'character card missing', runs }
    runs.push(await withSampler(win, async () => {
      win.webContents.sendInputEvent({ type: 'mouseDown', x: Math.round(at.x), y: Math.round(at.y), button: 'left', clickCount: 1 })
      win.webContents.sendInputEvent({ type: 'mouseUp', x: Math.round(at.x), y: Math.round(at.y), button: 'left', clickCount: 1 })
      await wait(1300)
    }))
    await exec(win, `location.hash = '#/characters'`)
    await wait(900)
  }
  return { runs }
}

async function scenarioOpen(win) {
  // 先把窗口收进 Dock，再点桌面图标重新打开：测「新建窗口 + 唤起动画 + 首帧内容」
  const runs = []
  for (let k = 0; k < 2; k++) {
    await exec(win, `(() => {
      const r = [...document.querySelectorAll('[data-window-root="true"]')].find(x => (x.textContent || '').includes('祈愿捕捉站'))
      const b = r && [...r.querySelectorAll('button')].find(x => x.title === '关闭')
      b?.click()
      return true
    })()`)
    await wait(700)
    runs.push(await withSampler(win, async () => {
      await exec(win, `(() => {
        const icon = document.querySelector('[data-desktop-icon="gachastation"]')
        icon?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
        return !!icon
      })()`)
      await wait(1100)
    }))
    await wait(400)
  }
  return { runs }
}

const MATERIALS_SETUP = `(async () => {
  const sleep = ms => new Promise(r => setTimeout(r, ms))
  location.hash = '#/materials'
  for (let i = 0; i < 400 && !document.querySelector('[data-item-id]'); i++) await sleep(50)
  if (!document.querySelector('[data-item-id]')) return { ok: false, why: 'materials grid did not render' }
  await sleep(1800)
  const toggle = [...document.querySelectorAll('button')].find(b => (b.title || '').includes('侧栏'))
  return toggle ? { ok: true, cards: document.querySelectorAll('[data-item-id]').length } : { ok: false, why: 'sidebar toggle missing' }
})()`

const SIDEBAR_TOGGLE = `(() => {
  const t = [...document.querySelectorAll('button')].find(b => (b.title || '').includes('侧栏'))
  if (!t) return false
  t.click()
  return true
})()`

async function scenarioSidebar(win) {
  const setup = await exec(win, MATERIALS_SETUP)
  if (!setup.ok) return { error: setup.why, setup }
  const runs = []
  for (let k = 0; k < 4; k++) {
    runs.push(await withSampler(win, async () => {
      await exec(win, SIDEBAR_TOGGLE)
      await wait(700)
    }))
    await wait(300)
  }
  return { setup, runs }
}

async function scenarioRoute(win) {
  await exec(win, `location.hash = '#/terminal'`)
  await waitFor(win, `!!document.querySelector('.os-glass-dock')`, 'dock')
  await wait(600)
  const runs = []
  for (let k = 0; k < 4; k++) {
    const to = k % 2 === 0 ? '/characters' : '/weapons'
    const ready = k % 2 === 0 ? '[data-card-id],[data-char-id],main img' : '[data-card-id],[data-item-id],main img'
    runs.push(await withSampler(win, async () => {
      await exec(win, `location.hash = '#${to}'`)
      await wait(900)
    }))
    try { await waitFor(win, `!!document.querySelector(${JSON.stringify(ready)})`, to, 6000) } catch (_) {}
    await wait(400)
  }
  return { runs }
}

// 自定义面板 → 液态玻璃 tab → 通透性滑杆：每次 input 都改 <html> 上的 CSS 变量，
// 所有玻璃面要重新算背景与阴影（这是「拖滑杆整机发涩」的怀疑点）。
const SCENARIOS = {
  idle: scenarioIdle,
  slider: scenarioSlider,
  cardhover: scenarioCardHover,
  cardopen: scenarioCardOpen,
  open: scenarioOpen,
  drag: scenarioDrag,
  maximize: scenarioMaximize,
  hide: scenarioHide,
  sidebar: scenarioSidebar,
  route: scenarioRoute,
}

let started = false
const errors = []
const errorsFrom = (win) => win.webContents.on('console-message', (_ev, level, message) => {
  if (level >= 2) errors.push(String(message).slice(0, 300))
})

function finish(payload) {
  fs.writeFileSync(path.join(OUT_DIR, 'ui-motion-perf.json'), JSON.stringify(payload, null, 2))
  fs.writeSync(1, `\n===UI-MOTION===\n${JSON.stringify(payload, null, 2)}\n`)
  process.exitCode = payload.ok === false ? 1 : 0
  setTimeout(() => { try { app.exit(process.exitCode) } catch (_) { process.exit(process.exitCode) } }, 80)
}

app.on('browser-window-created', (_e, win) => {
  errorsFrom(win)
  if (started) return
  win.webContents.once('did-finish-load', async () => {
    if (started) return
    started = true
    try {
      win.setSize(1440, 960)
      win.show()
      await wait(900)
      await exec(win, `location.hash = '#/terminal'`)
      await waitFor(win, `!!document.querySelector('.os-glass-dock')`, 'terminal dock')
      await wait(700)

      const setGlass = (on) => exec(win, `localStorage.setItem('os_glass', JSON.stringify({ v: 2, enabled: ${on}, transparency: 58, updatedAt: Date.now() }))`)

      const modes = only.length ? only : Object.keys(SCENARIOS)
      const profiles = [
        { label: 'off', glass: false, css: '' },
        { label: 'on', glass: true, css: '' },
        ...ablations.map(a => ({ label: `on+${a.name}`, glass: true, css: a.css })),
      ]
      const results = {}
      for (const profile of profiles) {
        // reload 前先摘掉调试器：attached 状态下切 profile 偶尔会让新页面卡住不出首帧
        try { if (win.webContents.debugger.isAttached()) win.webContents.debugger.detach() } catch (_) {}
        // 上一轮可能停在角色/武器页，先回桌面，否则 reload 后没有 Dock 可等
        try { await exec(win, `location.hash = '#/terminal'`) } catch (_) {}
        await wait(400)
        await setGlass(profile.glass)
        await exec(win, 'location.reload()')
        await waitFor(win, `!!document.querySelector('.os-glass-dock')`, `dock (${profile.label})`)
        await wait(900)
        await exec(win, SAMPLER)
        let cssKey = null
        if (profile.css) cssKey = await win.webContents.insertCSS(profile.css, { cssOrigin: 'user' })
        const open = await exec(win, OPEN_WINDOW)
        if (!open.ok) { finish({ ok: false, error: `open window: ${open.why}` }); return }
        await wait(1400)
        // 空闲成本：窗口开着、什么都不动，看每帧还剩多少余量（rAF 是 vsync 封顶的，
        // 玻璃若有合成器成本，会体现在 GPU / 渲染进程 CPU 与主线程 TaskDuration 上）
        results[`cost@${profile.label}`] = await sampleCost(win, 3200)
        for (const mode of modes) {
          if (!SCENARIOS[mode]) continue
          results[`${mode}@${profile.label}`] = await SCENARIOS[mode](win)
          await wait(250)
        }
        // 每个场景都可能把窗口挪走 / 最大化，下一轮前恢复几何
        try {
          await exec(win, `(() => {
            const r = [...document.querySelectorAll('[data-window-root="true"]')].find(x => (x.textContent || '').includes('祈愿捕捉站'))
            const b = r && [...r.querySelectorAll('button')].find(x => x.title === '还原')
            if (b) b.click()
            return true
          })()`)
        } catch (_) {}
        await wait(600)
        if (cssKey) { try { await win.webContents.removeInsertedCSS(cssKey) } catch (_) {} }
      }

      // 汇总：只看均值。frames=0 表示整个动作期间主线程一帧都没跑出来（冻结），
      // 单独记 frozen，不能当成 missing 静默略过。
      const meanOf = x => {
        if (!x || !x.runs || !x.runs.length) return { mean: null, frozen: 0 }
        const runs = x.runs.filter(r => typeof r.mean === 'number')
        return {
          mean: runs.length ? +(runs.reduce((a, r) => a + r.mean, 0) / runs.length).toFixed(2) : null,
          frozen: x.runs.filter(r => !r.frames).length,
        }
      }
      const summary = {}
      for (const mode of modes) {
        if (!SCENARIOS[mode]) continue
        const off = meanOf(results[`${mode}@off`])
        const on = meanOf(results[`${mode}@on`])
        const row = { off: off.mean, on: on.mean, frozenOn: on.frozen }
        if (on.mean != null && off.mean != null) {
          row.delta = +(on.mean - off.mean).toFixed(2)
          row.ok = on.mean <= off.mean * 1.25 + 2
        }
        const mainOf = x => {
          const runs = (x && x.runs || []).filter(r => r.main)
          if (!runs.length) return null
          const sum = k => +(runs.reduce((a, r) => a + (r.main[k] || 0), 0) / runs.length).toFixed(3)
          return { task: sum('TaskDuration'), script: sum('ScriptDuration'), layout: sum('LayoutDuration'), style: sum('RecalcStyleDuration'), layouts: Math.round(sum('LayoutCount')) }
        }
        row.mainOff = mainOf(results[`${mode}@off`])
        row.mainOn = mainOf(results[`${mode}@on`])
        if (ablations.length) {
          row.ablations = {}
          for (const a of ablations) {
            const r = meanOf(results[`${mode}@on+${a.name}`])
            row.ablations[a.name] = { mean: r.mean, frozen: r.frozen, vsOn: r.mean != null && on.mean != null ? +(r.mean - on.mean).toFixed(2) : null }
          }
        }
        summary[mode] = row
      }
      finish({
        ok: Object.values(summary).every(s => s.ok !== false),
        ablations: ablations.map(a => a.name),
        summary,
        results,
        consoleErrors: errors.filter(e => !/Autofill|DevTools|Download the React|preload|Content-Security-Policy|Security Warning/i.test(e)).slice(0, 8),
      })
    } catch (e) {
      finish({ ok: false, error: String((e && e.stack) || e), consoleErrors: errors.slice(0, 8) })
    }
  })
})

setTimeout(() => {
  fs.writeSync(2, '\nUI motion perf watchdog 420s\n')
  try { app.exit(1) } catch (_) { process.exit(1) }
}, 420000)
require(path.join(PROJECT_ROOT, 'electron', 'main.js'))
