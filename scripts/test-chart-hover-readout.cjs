#!/usr/bin/env electron
/**
 * 折线图悬停读数：北国银行 / Beta备忘录的悬停信息必须整体在 SVG 下方，
 * 不能再盖住折线图。顺带检查读数条没有溢出图表卡片。
 *
 * 数据复用 .glass-preview/os-run（由 osglass 端到端生成）。
 * Run: SILVERMOON_TEST_BACKGROUND=1 env -u ELECTRON_RUN_AS_NODE electron scripts/test-chart-hover-readout.cjs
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
const profileDir = path.join(OUT_DIR, 'os-run', 'profile')
app.setPath('userData', profileDir)
Object.defineProperty(app, 'isPackaged', { value: true, configurable: true })
process.env.SILVERMOON_DISABLE_DEVTOOLS = '1'

const wait = ms => new Promise(r => setTimeout(r, ms))
const exec = (win, code) => win.webContents.executeJavaScript(code, true)
async function waitFor(win, expression, label, timeoutMs = 30000) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    try { if (await exec(win, expression)) return } catch (_) {}
    await wait(100)
  }
  throw new Error(`timeout waiting for ${label}`)
}
async function shot(win, name) {
  const image = await win.webContents.capturePage()
  fs.writeFileSync(path.join(OUT_DIR, name), image.toPNG())
  return name
}

// 悬停到图表宽度的 fraction 处，返回读数条相对 SVG / 卡片的几何。
async function hoverAndMeasure(win, fraction, waitText = '') {
  const moved = await exec(win, `(() => {
    const svg = document.querySelector('[data-chart-plot]')
    if (!svg) return false
    const rect = svg.getBoundingClientRect()
    svg.dispatchEvent(new MouseEvent('mousemove', {
      bubbles: true, cancelable: true,
      clientX: rect.left + rect.width * ${fraction},
      clientY: rect.top + rect.height * 0.4,
    }))
    return true
  })()`)
  if (!moved) throw new Error('chart svg missing')
  const textCheck = waitText ? ` && document.querySelector('[data-chart-readout]').innerText.includes(${JSON.stringify(waitText)})` : ''
  await waitFor(win, `!!document.querySelector('[data-chart-readout]')${textCheck}`, `chart readout${waitText ? ` (${waitText})` : ''}`)
  await wait(150)
  return exec(win, `(() => {
    const svg = document.querySelector('[data-chart-plot]')
    const readout = document.querySelector('[data-chart-readout]')
    if (!svg || !readout) return null
    const a = svg.getBoundingClientRect()
    const b = readout.getBoundingClientRect()
    const card = readout.closest('.rounded-xl')
    const c = card ? card.getBoundingClientRect() : null
    return {
      svg: { top: a.top, bottom: a.bottom, left: a.left, right: a.right, width: a.width, height: a.height },
      readout: { top: b.top, bottom: b.bottom, left: b.left, right: b.right, width: b.width, height: b.height },
      card: c ? { top: c.top, bottom: c.bottom, left: c.left, right: c.right } : null,
      readoutCount: document.querySelectorAll('[data-chart-readout]').length,
      text: readout.innerText.replace(/\\s+/g, ' ').trim().slice(0, 240),
    }
  })()`)
}

function checkGeometry(label, m, expectedText) {
  const errors = []
  if (!m) return [`${label}: no measurement`]
  if (m.readoutCount !== 1) errors.push(`${label}: expected 1 readout, got ${m.readoutCount}`)
  if (m.readout.top < m.svg.bottom - 0.5) {
    errors.push(`${label}: readout top ${m.readout.top.toFixed(1)} is above svg bottom ${m.svg.bottom.toFixed(1)}`)
  }
  if (m.readout.left < m.svg.left - 0.5 || m.readout.right > m.svg.right + 0.5) {
    errors.push(`${label}: readout horizontally outside svg (${m.readout.left.toFixed(1)}..${m.readout.right.toFixed(1)} vs ${m.svg.left.toFixed(1)}..${m.svg.right.toFixed(1)})`)
  }
  if (m.card && m.readout.bottom > m.card.bottom + 0.5) {
    errors.push(`${label}: readout bottom ${m.readout.bottom.toFixed(1)} overflows card bottom ${m.card.bottom.toFixed(1)}`)
  }
  for (const token of expectedText) {
    if (!m.text.includes(token)) errors.push(`${label}: readout text missing "${token}"`)
  }
  return errors
}

let started = false
app.on('browser-window-created', (_event, win) => {
  if (started) return
  win.webContents.once('did-finish-load', async () => {
    if (started) return
    started = true
    const result = { ok: false, bank: null, betamemo: null, images: [], errors: [] }
    try {
      win.setSize(1440, 960)
      win.show()
      // 后台测试窗默认忽略鼠标事件；读数条靠合成 mousemove 驱动，恢复命中测试避免悬停态被系统清掉。
      try { win.setIgnoreMouseEvents(false) } catch (_) {}
      await wait(1500)
      await waitFor(win, `!!document.querySelector('aside')`, 'sidebar', 20000)
      await wait(1000)
      await exec(win, `location.hash = '#/terminal'`)
      await waitFor(win, `location.hash === '#/terminal'`, 'terminal route')
      await wait(800)

      // ── 北国银行 ──────────────────────────────
      await waitFor(win, `!!document.querySelector('[data-desktop-icon="northlandbank"]')`, 'bank icon')
      await exec(win, `document.querySelector('[data-desktop-icon="northlandbank"]').click()`)
      await waitFor(win, `!!document.querySelector('[data-window-root]') && document.body.innerText.includes('北国银行')`, 'bank window')
      await wait(900)
      const chartTab = await exec(win, `(() => {
        const button = document.querySelector('button[title="抽数变化折线图"]')
        if (!button) return false
        button.click()
        return true
      })()`)
      if (!chartTab) throw new Error('bank chart tab button missing')
      await waitFor(win, `!!document.querySelector('[data-chart-plot]')`, 'bank chart')
      // 蜡烛默认关闭；这里打开，覆盖蜡烛 + 日内读数的布局。
      await exec(win, `(() => {
        const el = document.querySelector('[role="switch"][aria-label="显示日内区间蜡烛"]')
        if (el && el.getAttribute('aria-checked') !== 'true') el.click()
        return true
      })()`)
      await waitFor(win, `!!document.querySelector('[data-chart-candle]')`, 'bank candles')
      await wait(300)
      result.bank = await hoverAndMeasure(win, 0.72)
      result.errors.push(...checkGeometry('bank', result.bank, ['合计抽数', '折算抽数']))
      result.images.push(await shot(win, 'chart-hover-readout-bank.png'))

      // 关掉银行窗，避免它盖住桌面图标
      await exec(win, `document.querySelector('[data-window-titlebar] button[title="关闭"]')?.click()`)
      await waitFor(win, `document.querySelectorAll('[data-window-root]').length === 0`, 'bank closed')
      await wait(400)

      // ── Beta备忘录 ────────────────────────────
      await waitFor(win, `!!document.querySelector('[data-desktop-icon="betamemo"]')`, 'betamemo icon')
      await exec(win, `document.querySelector('[data-desktop-icon="betamemo"]').click()`)
      await waitFor(win, `!!document.querySelector('[data-window-root]') && document.body.innerText.includes('测试任务列表')`, 'betamemo list')
      await wait(600)
      const analysis = await exec(win, `(() => {
        const button = document.querySelector('button[title="查看历代版本收益折线"]')
        if (!button) return false
        button.click()
        return true
      })()`)
      if (!analysis) throw new Error('betamemo analysis button missing')
      await waitFor(win, `!!document.querySelector('[data-chart-plot]')`, 'betamemo chart')
      await wait(300)
      result.betamemo = await hoverAndMeasure(win, 0.72)
      result.errors.push(...checkGeometry('betamemo', result.betamemo, ['实收原石', '估计']))
      result.images.push(await shot(win, 'chart-hover-readout-betamemo.png'))

      // 最新版本尚未实收：读数条要显示「估计」徽标与虚线说明
      result.betamemoLatest = await hoverAndMeasure(win, 0.93, '虚线为估计值')
      result.errors.push(...checkGeometry('betamemo-latest', result.betamemoLatest, ['估计', '虚线为估计值']))
      result.images.push(await shot(win, 'chart-hover-readout-betamemo-latest.png'))

      result.ok = result.errors.length === 0
      fs.writeSync(1, `\n===CHART-HOVER===\n${JSON.stringify(result, null, 2)}\n`)
      process.exitCode = result.ok ? 0 : 1
      setTimeout(() => { try { app.exit(result.ok ? 0 : 1) } catch (_) { process.exit(result.ok ? 0 : 1) } }, 200)
    } catch (error) {
      result.errors.push(error.message)
      fs.writeSync(1, `\n===CHART-HOVER===\n${JSON.stringify({ ...result, stack: error.stack }, null, 2)}\n`)
      process.exitCode = 1
      setTimeout(() => { try { app.exit(1) } catch (_) { process.exit(1) } }, 200)
    }
  })
})

require(path.join(PROJECT_ROOT, 'electron', 'main.js'))
