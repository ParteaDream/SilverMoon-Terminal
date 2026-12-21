#!/usr/bin/env electron
/*
 * 终端液态玻璃（OS 级）滚动性能度量台
 *
 * 复现用户报告：开启液态玻璃后，小程序窗口内滚动出现严重延迟、页面打开变慢。
 * 场景取「祈愿捕捉站 → 角色活动祈愿 → 显示详情」—— 4000+ 行带图列表，
 * 是仓库里已知最重、可稳定复现的滚动负载（见 bench-anim-perf.cjs 的同类口径）。
 *
 * 度量：
 *   1) 同一窗口、同一滚动距离，预热一轮后玻璃关 / 开各跑 3 轮，记录每帧间隔
 *      （取均值与 p95：均值抓持续掉帧，p95 容忍 120Hz 合成器的单帧 hiccup）
 *   2) 统计窗口内与文档级的 backdrop-filter 层数（结构性指标，与机器性能无关）
 *   3) 校验桌面 / Dock 图标确实玻璃化、去色，且不再各自挂 backdrop-filter
 *
 * 判定：均值 ≤ 关玻璃均值 × 1.25 + 1ms，p95 ≤ max(关玻璃 p95 × 1.25 + 2ms, 18ms)；
 * 窗口内 > 1 层、文档级 > 8 层、图标仍挂滤镜或仍是彩色渐变，均退出码 1。
 * （本脚本是回归度量，不是截图脚本。）
 *
 * Run: npm run perf:osglass
 */
const { app } = require('electron')
const fs = require('fs')
const path = require('path')

app.commandLine.appendSwitch('no-sandbox')
app.commandLine.appendSwitch('disable-background-timer-throttling')
app.commandLine.appendSwitch('disable-renderer-backgrounding')
app.commandLine.appendSwitch('disable-backgrounding-occluded-windows')
// 不 disableHardwareAcceleration：用户看到的就是 GPU 合成下的掉帧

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

// 每轮都从「玻璃关」起步（写一份 v2 显式关的缓存），避免默认开 / 上轮残留污染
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

// ── 页面内探针 ──────────────────────────────────────────────────────────────

const LIST_PROBE = `(() => {
  const root = [...document.querySelectorAll('[data-window-root="true"]')]
    .find(r => (r.querySelector('[data-window-titlebar="true"]') || {}).textContent?.includes('祈愿捕捉站'))
  if (!root) return null
  const list = [...root.querySelectorAll('div')]
    .find(d => (d.className || '').includes('space-y-0.5') && (d.className || '').includes('overflow-y-auto'))
  return list ? {
    scrollHeight: list.scrollHeight,
    clientHeight: list.clientHeight,
    children: list.children.length,
    rows: root.querySelectorAll('img').length,
  } : null
})()`

const SCROLL_BENCH = `(async () => {
  const sleep = ms => new Promise(r => setTimeout(r, ms))
  const root = [...document.querySelectorAll('[data-window-root="true"]')]
    .find(r => (r.querySelector('[data-window-titlebar="true"]') || {}).textContent?.includes('祈愿捕捉站'))
  if (!root) return { error: 'gacha window missing' }
  const list = [...root.querySelectorAll('div')]
    .find(d => (d.className || '').includes('space-y-0.5') && (d.className || '').includes('overflow-y-auto'))
  if (!list) return { error: 'record list missing' }

  const scroller = list
  const max = () => Math.max(0, scroller.scrollHeight - scroller.clientHeight)
  const pass = () => new Promise(resolve => {
    const frames = []
    let last = 0, n = 0
    const tick = now => {
      if (last) frames.push(now - last)
      last = now
      // 每帧 56px ≈ 一档滚轮，连续 120 帧；到顶后回到 0 继续，避免停在底部空转
      let next = scroller.scrollTop + 56
      if (next >= max()) next = 0
      scroller.scrollTop = next
      if (++n >= 120) resolve(frames)
      else requestAnimationFrame(tick)
    }
    scroller.scrollTop = 0
    requestAnimationFrame(tick)
  })

  await sleep(350)
  // 预热一轮（丢弃）：图片解码 / 行高测量 / 合成层建立都算在这一轮里，
  // 否则「先测关、再测开」时关玻璃会替开玻璃吃掉冷启动成本。
  await pass()
  await sleep(350)
  const passes = []
  for (let i = 0; i < 3; i++) {
    passes.push(await pass())
    await sleep(350)
  }
  const all = passes.flat().sort((a, b) => a - b)
  const at = q => all.length ? all[Math.min(all.length - 1, Math.floor(all.length * q))] : 0
  const mean = all.reduce((s, v) => s + v, 0) / Math.max(1, all.length)
  return {
    frames: all.length,
    mean: +mean.toFixed(2),
    p50: +at(0.5).toFixed(2),
    p95: +at(0.95).toFixed(2),
    max: +all[all.length - 1]?.toFixed?.(2),
    over33: all.filter(v => v > 33.4).length,
    scrollHeight: scroller.scrollHeight,
    clientHeight: scroller.clientHeight,
  }
})()`

const LAYER_PROBE = `(() => {
  const root = [...document.querySelectorAll('[data-window-root="true"]')]
    .find(r => (r.querySelector('[data-window-titlebar="true"]') || {}).textContent?.includes('祈愿捕捉站'))
  const count = (scope) => {
    if (!scope) return { layers: 0, area: 0, sample: [] }
    const out = []
    for (const el of [scope, ...scope.querySelectorAll('*')]) {
      const cs = getComputedStyle(el)
      const bf = cs.backdropFilter || cs.webkitBackdropFilter
      if (!bf || bf === 'none') continue
      const r = el.getBoundingClientRect()
      if (!r.width || !r.height) continue
      out.push({
        tag: el.tagName,
        cls: String(el.className || '').slice(0, 80),
        filter: bf.slice(0, 70),
        w: Math.round(r.width), h: Math.round(r.height),
      })
    }
    return {
      layers: out.length,
      area: Math.round(out.reduce((s, x) => s + x.w * x.h, 0)),
      sample: out.slice(0, 8),
    }
  }
  return {
    window: count(root),
    document: count(document.body),
    ambient: !!document.querySelector('.os-glass-ambient'),
    ambientFilter: (() => {
      const a = document.querySelector('.os-glass-ambient')
      return a ? getComputedStyle(a).filter : null
    })(),
    attr: document.documentElement.getAttribute('data-os-glass'),
  }
})()`

const ICON_PROBE = `(() => {
  const pick = (el) => {
    if (!el) return null
    const cs = getComputedStyle(el)
    const glyph = el.querySelector('svg, span')
    return {
      marked: el.getAttribute('data-app-icon-tile') === '',
      backgroundImage: cs.backgroundImage.slice(0, 160),
      backgroundColor: cs.backgroundColor,
      color: cs.color,
      glyphColor: glyph ? getComputedStyle(glyph).color : null,
      filter: cs.filter,
      backdropFilter: cs.backdropFilter || cs.webkitBackdropFilter,
      boxShadow: cs.boxShadow.slice(0, 160),
    }
  }
  const desktop = pick(document.querySelector('[data-desktop-icon] [data-app-icon-tile]'))
  const dock = pick(document.querySelector('.terminal-dock-icon'))
  return { desktop, dock }
})()`

// ── 场景装配 ────────────────────────────────────────────────────────────────

const OPEN_GACHA = `(async () => {
  const sleep = ms => new Promise(r => setTimeout(r, ms))
  const roots = () => [...document.querySelectorAll('[data-window-root="true"]')]
  const winRoot = n => roots().find(r => (r.querySelector('[data-window-titlebar="true"]') || {}).textContent?.includes(n))
  const byText = (root, text) => [...root.querySelectorAll('div')]
    .filter(d => (d.textContent || '').includes(text))
    .sort((a, b) => a.textContent.length - b.textContent.length)[0]

  if (!location.hash.includes('/terminal')) location.hash = '#/terminal'
  for (let i = 0; i < 300 && !document.querySelector('[data-desktop-icon="gachastation"]'); i++) await sleep(50)
  const icon = document.querySelector('[data-desktop-icon="gachastation"]')
  if (!icon) return { ok: false, why: 'gachastation icon missing' }
  const t0 = performance.now()
  icon.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
  let root = null
  for (let i = 0; i < 200 && !(root = winRoot('祈愿捕捉站')); i++) await sleep(30)
  if (!root) return { ok: false, why: 'gachastation window missing' }
  const openMs = performance.now() - t0
  const acc = byText(root, 'UID 188296354')
  if (!acc) return { ok: false, why: 'archive 188296354 not listed' }
  acc.click()
  await sleep(1200)
  const typeBtn = [...root.querySelectorAll('button')].find(b => {
    const t = b.textContent || ''
    return t.includes('角色活动祈愿') && !t.includes('角色活动祈愿-2')
  })
  if (!typeBtn) return { ok: false, why: '301 type button missing' }
  typeBtn.click()
  await sleep(3000)
  const detailBtn = [...root.querySelectorAll('button')].find(b => (b.textContent || '').includes('显示详情'))
  if (!detailBtn) return { ok: false, why: '显示详情 button missing' }
  detailBtn.click()
  await sleep(5000)
  return { ok: true, openMs: +openMs.toFixed(1) }
})()`

const TOGGLE_GLASS = `(async () => {
  const sleep = ms => new Promise(r => setTimeout(r, ms))
  const want = document.documentElement.getAttribute('data-os-glass') !== 'on'
  const dockBtn = document.querySelector('[data-app-id="customize"]')
  if (dockBtn) dockBtn.click()
  for (let i = 0; i < 150 && !document.body.innerText.includes('液态玻璃'); i++) await sleep(50)
  const tab = [...document.querySelectorAll('button')].find(b => b.textContent.trim() === '液态玻璃')
  if (tab) tab.click()
  for (let i = 0; i < 100 && !document.querySelector('#os-glass-transparency'); i++) await sleep(50)
  const sw = document.querySelector('button[role="switch"][aria-label="开启液态玻璃"]')
  if (!sw) return { ok: false, why: 'switch missing' }
  if ((sw.getAttribute('aria-checked') === 'true') !== want) sw.click()
  for (let i = 0; i < 100 && (document.documentElement.getAttribute('data-os-glass') === 'on') !== want; i++) await sleep(50)
  // 通透性用中间档，避免只测极端值
  if (want) {
    const slider = document.querySelector('#os-glass-transparency')
    if (slider) {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set
      setter.call(slider, '58')
      slider.dispatchEvent(new Event('input', { bubbles: true }))
    }
  }
  // 关掉自定义窗口，别让它挡在 gacha 上面影响滚动负载
  if (dockBtn) dockBtn.click()
  await sleep(400)
  return { ok: true, on: document.documentElement.getAttribute('data-os-glass') === 'on' }
})()`

function fail(payload) {
  fs.writeFileSync(path.join(OUT_DIR, 'os-glass-perf.json'), JSON.stringify(payload, null, 2))
  fs.writeSync(1, `\n===OS-GLASS-PERF===\n${JSON.stringify(payload, null, 2)}\n`)
  process.exitCode = 1
  setTimeout(() => { try { app.exit(1) } catch (_) { process.exit(1) } }, 50)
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
      await exec(win, `location.hash = '#/terminal'`)
      await waitFor(win, `!!document.querySelector('.os-glass-dock')`, 'terminal dock')
      await wait(800)

      // 显式写一份 v2 的「关」缓存；user.json 里已删除 terminalGlass，hydrate 不会覆盖
      await exec(win, `localStorage.setItem('os_glass', JSON.stringify({ v: 2, enabled: false, transparency: 58, updatedAt: Date.now() }))`)
      await exec(win, `location.reload()`)
      await waitFor(win, `!!document.querySelector('.os-glass-dock')`, 'terminal dock after reload')
      await wait(900)

      const setup = await exec(win, OPEN_GACHA)
      if (!setup.ok) return fail({ ok: false, error: `gacha setup: ${setup.why}` })
      const list = await exec(win, LIST_PROBE)
      if (!list || !list.scrollHeight) return fail({ ok: false, error: 'record list not scrollable', list })
      await wait(600)

      const offScroll = await exec(win, SCROLL_BENCH)
      const offLayers = await exec(win, LAYER_PROBE)
      const offIcons = await exec(win, ICON_PROBE)

      const toggled = await exec(win, TOGGLE_GLASS)
      if (!toggled.ok || !toggled.on) return fail({ ok: false, error: 'failed to enable glass', toggled })
      await wait(900)

      const onScroll = await exec(win, SCROLL_BENCH)
      const onLayers = await exec(win, LAYER_PROBE)
      const onIcons = await exec(win, ICON_PROBE)

      // 预算：
      //   ① 均值帧时间 —— 反映「持续掉帧」，不受 120Hz/60Hz 合成器单帧抖动影响。
      //      修复前 on 均值 19.2ms（关 10.4ms），修复后 8.8ms（关 8.8ms，同档）。
      //   ② p95 —— 允许单个合成器 hiccup（120Hz 上 9.1ms 与 16.6ms 会来回跳），
      //      下限 18ms；修复前的 25.2ms 仍然会越线。
      const budgetMean = offScroll.mean * 1.25 + 1
      const budgetP95 = Math.max(offScroll.p95 * 1.25 + 2, 18)
      const scrollOkay = onScroll.mean <= budgetMean && onScroll.p95 <= budgetP95
      // 结构性预算：窗口内容区里只允许窗框那一层玻璃；整页（文档级）也不允许
      // 回到「每个图标 / 每个文字胶囊各一层」的高密度滤镜。
      // 修复前：窗口 2 层、文档 25 层；修复后：窗口 1 层、文档 4 层。
      // 这一条与机器性能无关，是防止「又给图标挂回 backdrop-filter」的硬闸。
      const layerOkay = onLayers.window.layers <= 1 && onLayers.document.layers <= 8
      // 图标玻璃化 / 去色化：玻璃底用白色高光渐变（145deg 是 index.css 里的标记），
      // 并且不能再挂 backdrop-filter。
      const glassIcon = (x) => !!x && x.marked
        && x.backgroundImage.includes('145deg')
        && x.backdropFilter === 'none'
      const iconOkay = glassIcon(onIcons.desktop) && glassIcon(onIcons.dock)
      const report = {
        ok: scrollOkay && layerOkay && iconOkay,
        setup,
        list,
        off: { scroll: offScroll, layers: offLayers, icons: offIcons },
        on: { scroll: onScroll, layers: onLayers, icons: onIcons },
        budget: {
          mean: +budgetMean.toFixed(2),
          p95: +budgetP95.toFixed(2),
          windowLayers: 1,
          documentLayers: 8,
        },
        checks: {
          scroll: {
            ok: scrollOkay,
            onMean: onScroll.mean, offMean: offScroll.mean, budgetMean: +budgetMean.toFixed(2),
            onP95: onScroll.p95, offP95: offScroll.p95, budgetP95: +budgetP95.toFixed(2),
          },
          layers: { ok: layerOkay, windowLayers: onLayers.window.layers, documentLayers: onLayers.document.layers, budget: { window: 1, document: 8 } },
          icons: { ok: iconOkay },
        },
        consoleErrors: errors.filter(e => !/Autofill|DevTools|Download the React|preload|Content-Security-Policy|Security Warning/i.test(e)).slice(0, 10),
      }
      fs.writeFileSync(path.join(OUT_DIR, 'os-glass-perf.json'), JSON.stringify(report, null, 2))
      fs.writeSync(1, `\n===OS-GLASS-PERF===\n${JSON.stringify(report, null, 2)}\n`)
      process.exitCode = report.ok ? 0 : 1
      setTimeout(() => { try { app.exit(report.ok ? 0 : 1) } catch (_) { process.exit(report.ok ? 0 : 1) } }, 80)
    } catch (e) {
      fail({ ok: false, error: String((e && e.stack) || e), consoleErrors: errors.slice(0, 10) })
    }
  })
})

setTimeout(() => {
  fs.writeSync(2, '\nOS glass perf watchdog 300s\n')
  try { app.exit(1) } catch (_) { process.exit(1) }
}, 300000)
require(path.join(PROJECT_ROOT, 'electron', 'main.js'))
