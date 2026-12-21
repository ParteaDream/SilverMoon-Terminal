#!/usr/bin/env electron
/*
 * 北国银行日历滚动回归：
 *   · 打开日历，翻到有记录的月份，悬停一条记录让 CalendarTip 打开；
 *   · 在记录格上连续滚轮（上下各 40 次）→ 月份不能被滚轮改掉、提示窗不能消失、
 *     渲染进程必须仍然响应；
 *   · 左右按钮仍然可以正常切月。
 *
 * 数据用 .glass-preview/os-run（由 npm run test:osglass:e2e 生成）。
 * Run: env -u ELECTRON_RUN_AS_NODE electron scripts/test-northlandbank-calendar.cjs
 */
const { app } = require('electron')
const fs = require('fs')
const path = require('path')

app.commandLine.appendSwitch('no-sandbox')
app.commandLine.appendSwitch('disable-gpu')
app.commandLine.appendSwitch('disable-gpu-sandbox')
app.disableHardwareAcceleration()

const PROJECT_ROOT = path.resolve(__dirname, '..')
const OUT_DIR = path.join(PROJECT_ROOT, '.glass-preview')
const RUN_ROOT = path.join(OUT_DIR, 'os-run')
const profileDir = path.join(RUN_ROOT, 'profile')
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
async function ping(win, timeoutMs = 3000) {
  const started = Date.now()
  try {
    const result = await Promise.race([
      exec(win, `({ ok: true, t: Date.now() })`),
      new Promise((_, reject) => setTimeout(() => reject(new Error('renderer ping timeout')), timeoutMs)),
    ])
    return { ...result, ms: Date.now() - started }
  } catch (e) {
    return { ok: false, error: String(e.message || e), ms: Date.now() - started }
  }
}
async function wheelBurst(win, point, count, deltaY, gap = 16) {
  for (let i = 0; i < count; i++) {
    win.webContents.sendInputEvent({
      type: 'mouseWheel',
      x: Math.round(point.x),
      y: Math.round(point.y),
      deltaX: 0,
      deltaY,
      canScroll: true,
    })
    await wait(gap)
  }
}
const monthLabel = `document.querySelector('button[aria-label="选择月份"]')?.textContent?.trim() || ''`

let started = false
const checks = []
const errors = []

function add(id, ok, detail) {
  checks.push({ id, ok: !!ok, ...(detail !== undefined ? { detail } : {}) })
}
function shot(win, name) {
  const file = path.join(OUT_DIR, name)
  return win.webContents.capturePage().then(img => { fs.writeFileSync(file, img.toPNG()); return name })
}

app.on('browser-window-created', (_e, win) => {
  win.webContents.on('console-message', (_ev, level, message) => {
    if (level >= 2) errors.push(String(message).slice(0, 300))
  })
  if (started) return
  win.webContents.once('did-finish-load', async () => {
    if (started) return
    started = true
    const shots = []
    try {
      win.setSize(1440, 960)
      win.show()
      await wait(1500)
      await waitFor(win, `!!document.querySelector('#root')`, 'root')
      await waitFor(win, `!!document.querySelector('aside')`, 'sidebar', 20000)
      await wait(1200)
      await exec(win, `location.hash = '#/terminal'`)
      await waitFor(win, `location.hash === '#/terminal'`, 'terminal route', 10000)
      await wait(800)
      await waitFor(win, `!!document.querySelector('[data-desktop-icon="northlandbank"]')`, 'desktop bank icon', 15000)
      await exec(win, `document.querySelector('[data-desktop-icon="northlandbank"]').click()`)
      await waitFor(win, `!!document.querySelector('[data-window-root]') && document.body.innerText.includes('北国银行')`, 'bank window')
      await wait(1000)
      const tab = await exec(win, `(() => {
        const b = [...document.querySelectorAll('button')].find(x => x.textContent.trim() === '日历')
        if (!b) return false
        b.click()
        return true
      })()`)
      add('B1-打开日历视图', tab)
      await waitFor(win, `!!document.querySelector('[data-calendar-scroll]')`, 'calendar grid')
      await wait(500)

      // 从当前月份往前翻，直到任意一个月出现记录格（测试数据的记账月份是 2026-07/08）
      let withRecords = false
      for (let i = 0; i < 60 && !withRecords; i++) {
        withRecords = await exec(win, `!!document.querySelector('[data-calendar-scroll] .grid > div.cursor-pointer')`)
        if (withRecords) break
        await exec(win, `(() => { const b = [...document.querySelectorAll('button')].find(x => x.title === '上个月'); b?.click(); return true })()`)
        await wait(120)
      }
      add('B2-翻到有记录的月份', withRecords, { month: await exec(win, monthLabel) })
      if (!withRecords) throw new Error('no record cell found in 60 months')

      const before = await exec(win, `(() => {
        const cells = [...document.querySelectorAll('[data-calendar-scroll] .grid > div')].filter(el => el.className.includes('cursor-pointer'))
        const el = cells[0]
        const r = el.getBoundingClientRect()
        return {
          month: ${monthLabel},
          x: Math.round(r.left + r.width/2),
          y: Math.round(r.top + r.height/2),
          cell: el.textContent.trim().slice(0, 40),
          count: cells.length,
          scroll: (() => { const s = document.querySelector('[data-calendar-scroll]'); return { top: s.scrollTop, h: s.scrollHeight, ch: s.clientHeight } })(),
        }
      })()`)
      win.webContents.sendInputEvent({ type: 'mouseMove', x: before.x, y: before.y })
      await wait(600)
      const tipBefore = await exec(win, `(() => { const el = document.querySelector('[data-calendar-tip]'); return el ? { text: el.textContent.slice(0, 60), h: el.offsetHeight } : null })()`)
      add('B3-悬停记录打开小窗', !!tipBefore, tipBefore)

      await wheelBurst(win, before, 40, 120)
      const afterDownPing = await ping(win, 4000)
      const afterDown = await exec(win, `({ month: ${monthLabel}, tip: !!document.querySelector('[data-calendar-tip]') })`)
      await wheelBurst(win, before, 40, -120)
      const afterUpPing = await ping(win, 4000)
      const afterUp = await exec(win, `({ month: ${monthLabel}, tip: !!document.querySelector('[data-calendar-tip]') })`)

      add('B4-滚轮不再翻月', afterDown.month === before.month && afterUp.month === before.month, { before: before.month, afterDown, afterUp })
      add('B5-滚轮期间提示窗不消失', afterDown.tip && afterUp.tip, { tipBefore: !!tipBefore, afterDown, afterUp })
      add('B6-滚轮期间渲染进程不卡死', afterDownPing.ok && afterUpPing.ok, { afterDownPing, afterUpPing })

      // 左右按钮仍能切月
      await exec(win, `(() => { const b = [...document.querySelectorAll('button')].find(x => x.title === '上个月'); b?.click(); return true })()`)
      await wait(260)
      const prevMonth = await exec(win, monthLabel)
      await exec(win, `(() => { const b = [...document.querySelectorAll('button')].find(x => x.title === '下个月'); b?.click(); return true })()`)
      await wait(260)
      const backMonth = await exec(win, monthLabel)
      add('B7-左右按钮切月仍正常', prevMonth !== before.month && backMonth === before.month, { before: before.month, prevMonth, backMonth })

      shots.push(await shot(win, 'bank-calendar.png'))
    } catch (e) {
      add('B0-测试未抛错', false, { error: String(e.stack || e) })
    }
    const ok = checks.every(c => c.ok)
    fs.writeSync(1, `\n===BANK-CALENDAR===\n${JSON.stringify({ ok, checks, errors, shots }, null, 2)}\n`)
    process.exitCode = ok ? 0 : 1
    setTimeout(() => { try { app.exit(ok ? 0 : 1) } catch (_) { process.exit(ok ? 0 : 1) } }, 200)
  })
})
setTimeout(() => { fs.writeSync(2, 'bank calendar test watchdog 180s\n'); try { app.exit(1) } catch (_) { process.exit(1) } }, 180000)
require(path.join(PROJECT_ROOT, 'electron', 'main.js'))
