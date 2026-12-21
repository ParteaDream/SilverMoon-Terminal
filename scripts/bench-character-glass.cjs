#!/usr/bin/env electron
/*
 * 角色板块 · 液态玻璃（画廊卡片）性能度量台
 *
 * 复现用户报告：开启角色卡液态玻璃后，角色画廊的加载与滚动明显变慢。
 * 现在的液态玻璃是「设置 → 外观」里的常规设置（默认开启，固定标准观感）。
 *
 * 两种状态：off / default（固定标准玻璃、信息条玻璃 + 色散描边）。
 *
 * 度量：
 *   1) 页面加载：设置页 → 角色画廊，卡片出现 + 连续两帧的时间
 *   2) 滚动：同一滚动距离、预热一轮后 3 轮，记录帧间隔均值 / p95
 *   3) 结构性预算：卡片本身不允许再有 backdrop-filter（背景是统一页面底色，
 *      模糊它没有视觉收益；光晕 / 折射已删除）
 *
 * 判定：默认口径的加载 / 滚动不得比关玻璃差；卡片滤镜层必须为 0。
 * 超过即退出码 1。
 *
 * Run: npm run perf:charglass
 */
const { app } = require('electron')
const fs = require('fs')
const path = require('path')

// 本机沙箱里 GPU 进程起不来（与其它 Electron 度量台同口径）：默认软件渲染，
// 滤镜成本会被放大，做「开 / 关」相对比较反而更敏感。--gpu 可切回硬件加速。
const USE_GPU = process.argv.includes('--gpu')
app.commandLine.appendSwitch('no-sandbox')
if (!USE_GPU) {
  app.commandLine.appendSwitch('disable-gpu')
  app.commandLine.appendSwitch('disable-gpu-sandbox')
  app.disableHardwareAcceleration()
}

const PROJECT_ROOT = path.resolve(__dirname, '..')
const RUN_ROOT = path.join(PROJECT_ROOT, '.glass-preview', 'run')
const OUT_DIR = path.join(PROJECT_ROOT, '.bench')
const profileDir = path.join(RUN_ROOT, 'profile')
const dataDir = path.join(RUN_ROOT, 'data')
const DB = path.join(dataDir, 'silvermoon_terminal.db')
if (!fs.existsSync(DB)) {
  fs.writeSync(2, `缺少可复用测试数据：${DB}\n先准备 .glass-preview/run 测试数据目录。\n`)
  process.exit(2)
}
fs.mkdirSync(OUT_DIR, { recursive: true })
fs.mkdirSync(profileDir, { recursive: true })
// 每轮从默认状态起步：清掉上一轮可能写进 user.json 的外观配置
try {
  const userJson = path.join(dataDir, 'user.json')
  if (fs.existsSync(userJson)) {
    const cfg = JSON.parse(fs.readFileSync(userJson, 'utf8'))
    delete cfg.appearanceEffects
    fs.writeFileSync(userJson, JSON.stringify(cfg, null, 2))
  }
} catch (_) {}
fs.writeFileSync(path.join(profileDir, 'config.json'),
  JSON.stringify({ dbDir: dataDir, activeBaseDb: 'silvermoon_terminal.db' }, null, 2))
app.setPath('userData', profileDir)
Object.defineProperty(app, 'isPackaged', { value: true, configurable: true })
process.env.SILVERMOON_DISABLE_DEVTOOLS = '1'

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

const STATE = {
  off: { glass: false },
  default: { glass: true },
}

function setGlassCode(name) {
  const st = STATE[name]
  const appearance = {
    v: 2,
    glass: { enabled: st.glass, bar: true, dispersion: true },
    cardOpen: { enabled: false, mode: 'natural' },
    updatedAt: Date.now(),
  }
  return `(() => {
    localStorage.setItem('appearance_effects', JSON.stringify(${JSON.stringify(appearance)}))
    // 旧测试功能状态清掉，避免残留
    localStorage.removeItem('test_features')
    return ${JSON.stringify(appearance)}
  })()`
}

const COUNT_FILTERS = `(() => {
  const count = (scope) => {
    if (!scope) return 0
    let n = 0
    for (const el of [scope, ...scope.querySelectorAll('*')]) {
      const cs = getComputedStyle(el)
      const bf = cs.backdropFilter || cs.webkitBackdropFilter
      if (bf && bf !== 'none') n++
    }
    return n
  }
  return {
    gridFilters: count(document.querySelector('.lg-grid')),
    mainFilters: count(document.querySelector('main')),
    cards: document.querySelectorAll('[data-item-id]').length,
    isGlass: !!document.querySelector('.lg-card'),
  }
})()`

const LOAD_BENCH = `(async () => {
  const sleep = ms => new Promise(r => setTimeout(r, ms))
  const frame = () => new Promise(r => requestAnimationFrame(r))

  // 先离开角色页，保证下面的 hash 变化真的会重新挂载角色页
  location.hash = '#/settings'
  for (let i = 0; i < 80 && !document.querySelector('aside'); i++) await frame()
  await sleep(250)
  if (document.querySelector('[data-item-id]')) return { error: 'characters page did not unmount' }

  const longTasks = []
  let obs = null
  try {
    obs = new PerformanceObserver(list => {
      for (const e of list.getEntries()) longTasks.push(Math.round(e.duration))
    })
    obs.observe({ entryTypes: ['longtask'] })
  } catch (_) {}

  const t0 = performance.now()
  location.hash = '#/characters'
  let firstCardAt = null
  let cards = 0
  for (let i = 0; i < 600; i++) {
    const n = document.querySelectorAll('[data-item-id]').length
    if (n && firstCardAt == null) firstCardAt = performance.now() - t0
    if (n) cards = n
    // 卡片出现后再等两帧：第一帧布局、第二帧画出来
    if (n) {
      await frame()
      await frame()
      break
    }
    await frame()
  }
  const firstPaintAt = performance.now() - t0
  await sleep(250)
  if (obs) obs.disconnect()
  const filters = ${COUNT_FILTERS}
  return {
    firstCardAt: firstCardAt == null ? null : Math.round(firstCardAt * 10) / 10,
    firstPaintAt: Math.round(firstPaintAt * 10) / 10,
    cards,
    longTasks: longTasks.slice(0, 10),
    ...filters,
  }
})()`

const SCROLL_BENCH = `(async () => {
  const main = document.querySelector('main')
  if (!main) return { error: 'no-main' }
  const max = () => Math.max(0, main.scrollHeight - main.clientHeight)
  const pass = (frames) => new Promise(resolve => {
    const dt = []
    let last = 0, n = 0
    const tick = now => {
      if (last) dt.push(now - last)
      last = now
      let next = main.scrollTop + 28
      if (next >= max()) next = 0
      main.scrollTop = next
      if (++n >= frames) resolve(dt)
      else requestAnimationFrame(tick)
    }
    requestAnimationFrame(tick)
  })
  main.scrollTop = 0
  await new Promise(r => setTimeout(r, 300))
  await pass(60)   // 预热：图片解码 / 行高 / 合成层
  await new Promise(r => setTimeout(r, 300))
  const all = []
  for (let i = 0; i < 3; i++) {
    all.push(...await pass(100))
    await new Promise(r => setTimeout(r, 250))
  }
  const s = all.sort((a, b) => a - b)
  const at = p => s.length ? s[Math.min(s.length - 1, Math.floor(s.length * p))] : 0
  const mean = s.reduce((a, v) => a + v, 0) / Math.max(1, s.length)
  return {
    frames: s.length,
    mean: Math.round(mean * 100) / 100,
    p50: Math.round(at(0.5) * 100) / 100,
    p95: Math.round(at(0.95) * 100) / 100,
    max: Math.round(s[s.length - 1] * 100) / 100,
    over33: s.filter(v => v > 33.4).length,
    scrollHeight: main.scrollHeight,
    clientHeight: main.clientHeight,
  }
})()`

async function gotoCharactersWarm(win) {
  await exec(win, `location.hash = '#/characters'`)
  await waitFor(win, `document.querySelectorAll('[data-item-id]').length > 0`, 'characters cards')
  await wait(700)
}

async function measureState(win, name) {
  await exec(win, setGlassCode(name))
  await exec(win, `location.reload()`)
  await waitFor(win, `!!document.querySelector('main') && !!document.querySelector('aside')`, 'reload')
  await wait(700)
  // 预热一次角色页（图片 / 网格 / 字体进缓存），再回到设置页做正式加载测量
  await gotoCharactersWarm(win)
  const load = await exec(win, LOAD_BENCH)
  const scroll = await exec(win, SCROLL_BENCH)
  const filters = await exec(win, COUNT_FILTERS)
  return { name, load, scroll, filters }
}

function fail(payload) {
  fs.writeFileSync(path.join(OUT_DIR, 'character-glass-perf.json'), JSON.stringify(payload, null, 2))
  fs.writeSync(1, `\n===CHARACTER-GLASS-PERF===\n${JSON.stringify(payload, null, 2)}\n`)
  process.exitCode = 1
  setTimeout(() => { try { app.exit(1) } catch (_) { process.exit(1) } }, 60)
}

let started = false
const errors = []
app.on('browser-window-created', (_e, win) => {
  win.webContents.on('console-message', (_ev, level, message) => {
    if (level >= 2) errors.push(String(message).slice(0, 300))
  })
  if (started) return
  win.webContents.once('did-finish-load', async () => {
    if (started) return
    started = true
    try {
      win.setSize(1440, 960)
      win.show()
      await wait(900)

      const off = await measureState(win, 'off')
      const def = await measureState(win, 'default')

      const loadBudget = off.load.firstPaintAt * 1.25 + 60
      const meanBudget = off.scroll.mean * 1.15 + 1
      const p95Budget = Math.max(off.scroll.p95 * 1.25 + 2, 18)
      const loadOkay = def.load.firstPaintAt <= loadBudget
      const scrollOkay = def.scroll.mean <= meanBudget && def.scroll.p95 <= p95Budget
      const layerOkay = def.filters.gridFilters === 0
      const report = {
        ok: loadOkay && scrollOkay && layerOkay,
        off,
        default: def,
        checks: {
          load: { ok: loadOkay, offMs: off.load.firstPaintAt, defaultMs: def.load.firstPaintAt, budgetMs: Math.round(loadBudget * 10) / 10 },
          scroll: { ok: scrollOkay, offMean: off.scroll.mean, onMean: def.scroll.mean, budgetMean: Math.round(meanBudget * 100) / 100, offP95: off.scroll.p95, onP95: def.scroll.p95, budgetP95: Math.round(p95Budget * 10) / 10 },
          layers: { ok: layerOkay, defaultGridFilters: def.filters.gridFilters },
        },
        consoleErrors: errors.filter(e => !/Autofill|DevTools|Download the React|preload|Content-Security-Policy|Security Warning/i.test(e)).slice(0, 10),
      }
      fs.writeFileSync(path.join(OUT_DIR, 'character-glass-perf.json'), JSON.stringify(report, null, 2))
      fs.writeSync(1, `\n===CHARACTER-GLASS-PERF===\n${JSON.stringify(report, null, 2)}\n`)
      process.exitCode = report.ok ? 0 : 1
      setTimeout(() => { try { app.exit(report.ok ? 0 : 1) } catch (_) { process.exit(report.ok ? 0 : 1) } }, 80)
    } catch (e) {
      fail({ ok: false, error: String((e && e.stack) || e), consoleErrors: errors.slice(0, 10) })
    }
  })
})

setTimeout(() => {
  fs.writeSync(2, '\nCharacter glass perf watchdog 300s\n')
  try { app.exit(1) } catch (_) { process.exit(1) }
}, 300000)
require(path.join(PROJECT_ROOT, 'electron', 'main.js'))
