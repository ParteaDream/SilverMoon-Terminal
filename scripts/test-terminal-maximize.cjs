#!/usr/bin/env electron
/*
 * 小程序窗口最大化 / 恢复动画回归（角色、武器等重页面）
 *
 * 背景：最大化动画靠 .terminal-window-maximizing 的 left/top/width/height transition。
 * 旧实现只在 fullscreen 变化后的 useLayoutEffect 里加 class；角色 / 武器等重页面
 * 会在同一帧先 flush 新几何，浏览器没有旧几何可过渡，窗口直接跳大。
 * 现在 toggleFullscreen 先让 class 落一帧，再改 fullscreen。
 *
 * 判定：在 /characters 与 /weapons 上各做一次最大化 + 恢复，采样窗口 rect，
 * 必须出现多个中间宽度（不能只有起点 / 终点两档）。
 *
 * Run: npm run test:terminal-maximize
 */
const { app } = require('electron')
const fs = require('fs')
const path = require('path')

app.commandLine.appendSwitch('no-sandbox')
app.commandLine.appendSwitch('disable-gpu')
app.commandLine.appendSwitch('disable-gpu-sandbox')
app.disableHardwareAcceleration()

const PROJECT_ROOT = path.resolve(__dirname, '..')
const RUN_ROOT = path.join(PROJECT_ROOT, '.glass-preview', 'run')
const profileDir = path.join(RUN_ROOT, 'profile')
const dataDir = path.join(RUN_ROOT, 'data')
const DB = path.join(dataDir, 'silvermoon_terminal.db')
if (!fs.existsSync(DB)) {
  fs.writeSync(2, `缺少可复用测试数据：${DB}\n先准备 .glass-preview/run 测试数据目录。\n`)
  process.exit(2)
}
fs.mkdirSync(profileDir, { recursive: true })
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

const SAMPLE_MS = 850
const SAMPLE = `(async () => {
  const root = document.querySelector('[data-window-root]')
  const out = { samples: [] }
  const t0 = performance.now()
  await new Promise(resolve => {
    const tick = () => {
      if (!root) return resolve()
      const r = root.getBoundingClientRect()
      out.samples.push({ t: Math.round(performance.now() - t0), w: Math.round(r.width), h: Math.round(r.height) })
      if (performance.now() - t0 < ${SAMPLE_MS}) requestAnimationFrame(tick)
      else resolve()
    }
    requestAnimationFrame(tick)
  })
  return out
})()`

async function goPage(win, hash) {
  await exec(win, `location.hash = '${hash}'`)
  await waitFor(win, `!!document.querySelector('main')`, `route ${hash}`)
  await wait(700)
}

async function summonCustomize(win) {
  await exec(win, `window.dispatchEvent(new CustomEvent('terminal-dock-peek'))`)
  await waitFor(win, `!!document.querySelector('[data-dock-root] [data-app-id="customize"]')`, 'peek dock')
  await exec(win, `document.querySelector('[data-dock-root] [data-app-id="customize"]')?.click()`)
  await waitFor(win, `!!document.querySelector('[data-window-root]')`, 'customize window')
  await wait(800)
}

async function measure(win, label) {
  const before = await exec(win, `(() => {
    const root = document.querySelector('[data-window-root]')
    const r = root.getBoundingClientRect()
    return { w: Math.round(r.width), h: Math.round(r.height) }
  })()`)
  await exec(win, `document.querySelector('[data-window-root] button[title="全屏"]')?.click()`)
  const expand = await exec(win, SAMPLE)
  const full = await exec(win, `(() => {
    const root = document.querySelector('[data-window-root]')
    const r = root.getBoundingClientRect()
    return { w: Math.round(r.width), h: Math.round(r.height), title: root.querySelector('button[title="还原"]')?.title || null }
  })()`)
  await exec(win, `document.querySelector('[data-window-root] button[title="还原"]')?.click()`)
  const restore = await exec(win, SAMPLE)
  const after = await exec(win, `(() => {
    const root = document.querySelector('[data-window-root]')
    const r = root.getBoundingClientRect()
    return { w: Math.round(r.width), h: Math.round(r.height) }
  })()`)
  const distinct = (samples) => [...new Set(samples.map(s => s.w))]
  const expandW = distinct(expand.samples)
  const restoreW = distinct(restore.samples)
  const intermediate = (samples, a, b) => samples.some(s => s.w > Math.min(a, b) + 12 && s.w < Math.max(a, b) - 12)
  return {
    label,
    before, full, after,
    expand: { samples: expand.samples.length, distinct: expandW.length, intermediate: intermediate(expand.samples, before.w, full.w) },
    restore: { samples: restore.samples.length, distinct: restoreW.length, intermediate: intermediate(restore.samples, full.w, after.w) },
    ok: !!full.title && full.w > before.w + 150
      && expandW.length >= 4 && intermediate(expand.samples, before.w, full.w)
      && restoreW.length >= 4 && intermediate(restore.samples, full.w, after.w)
      && Math.abs(after.w - before.w) <= 2,
  }
}

async function run(win) {
  const out = []
  await goPage(win, '/characters')
  await summonCustomize(win)
  out.push(await measure(win, 'characters'))
  await goPage(win, '/weapons')
  await summonCustomize(win)
  out.push(await measure(win, 'weapons'))
  return out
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
      const runs = await run(win)
      const failed = runs.filter(r => !r.ok).map(r => r.label)
      const report = { ok: failed.length === 0, failed, runs, consoleErrors: errors.slice(0, 10) }
      fs.writeFileSync(path.join(PROJECT_ROOT, '.bench', 'terminal-maximize.json'), JSON.stringify(report, null, 2))
      fs.writeSync(1, `\n===TERMINAL-MAXIMIZE===\n${JSON.stringify(report, null, 2)}\n`)
      process.exitCode = report.ok ? 0 : 1
      setTimeout(() => { try { app.exit(report.ok ? 0 : 1) } catch (_) { process.exit(report.ok ? 0 : 1) } }, 80)
    } catch (e) {
      const report = { ok: false, error: String((e && e.stack) || e), consoleErrors: errors.slice(0, 10) }
      fs.writeFileSync(path.join(PROJECT_ROOT, '.bench', 'terminal-maximize.json'), JSON.stringify(report, null, 2))
      fs.writeSync(1, `\n===TERMINAL-MAXIMIZE===\n${JSON.stringify(report, null, 2)}\n`)
      process.exitCode = 1
      setTimeout(() => { try { app.exit(1) } catch (_) { process.exit(1) } }, 80)
    }
  })
})

setTimeout(() => {
  fs.writeSync(2, '\nTerminal maximize test watchdog 180s\n')
  try { app.exit(1) } catch (_) { process.exit(1) }
}, 180000)
require(path.join(PROJECT_ROOT, 'electron', 'main.js'))
