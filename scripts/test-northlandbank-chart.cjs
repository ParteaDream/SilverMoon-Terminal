#!/usr/bin/env electron
/**
 * 北国银行抽数折线：点击节点打开当天明细。
 *
 * 数据复用 .glass-preview/os-run（由 osglass 端到端生成）。
 * Run: env -u ELECTRON_RUN_AS_NODE electron scripts/test-northlandbank-chart.cjs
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

let started = false
app.on('browser-window-created', (_event, win) => {
  if (started) return
  win.webContents.once('did-finish-load', async () => {
    if (started) return
    started = true
    try {
      win.setSize(1440, 960)
      win.show()
      await wait(1500)
      await waitFor(win, `!!document.querySelector('aside')`, 'sidebar', 20000)
      await wait(1000)
      await exec(win, `location.hash = '#/terminal'`)
      await waitFor(win, `location.hash === '#/terminal'`, 'terminal route')
      await wait(800)
      await waitFor(win, `!!document.querySelector('[data-desktop-icon="northlandbank"]')`, 'bank icon')
      // 蜡烛默认关闭：清掉本机偏好，确保本次走默认状态。
      await exec(win, `localStorage.removeItem('northlandbank:chart-candles')`)
      await exec(win, `document.querySelector('[data-desktop-icon="northlandbank"]').click()`)
      await waitFor(win, `!!document.querySelector('[data-window-root]') && document.body.innerText.includes('北国银行')`, 'bank window')
      await wait(1000)
      const chartTab = await exec(win, `(() => {
        const button = document.querySelector('button[title="抽数变化折线图"]')
        if (!button) return false
        button.click()
        return true
      })()`)
      await waitFor(win, `!!document.querySelector('[data-chart-node]')`, 'chart node')
      const candleSwitch = await exec(win, `(() => {
        const el = document.querySelector('[role="switch"][aria-label="显示日内区间蜡烛"]')
        return { present: !!el, checked: el?.getAttribute('aria-checked') || '' }
      })()`)
      await wait(400)
      const offImage = await shot(win, 'bank-chart-candles-off.png')
      const candleToggle = await exec(win, `(() => {
        const el = document.querySelector('[role="switch"][aria-label="显示日内区间蜡烛"]')
        if (!el) return false
        if (el.getAttribute('aria-checked') !== 'true') el.click()
        return true
      })()`)
      await waitFor(win, `!!document.querySelector('[data-chart-candle]')`, 'candles enabled')
      const candleCount = await exec(win, `document.querySelectorAll('[data-chart-candle]').length`)
      const candle = await exec(win, `(() => {
        const group = document.querySelector('[data-chart-candle]')
        const body = group?.querySelector('rect')
        if (!body) return null
        const rect = body.getBoundingClientRect()
        return { date: group.getAttribute('data-chart-candle-date') || '', x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 }
      })()`)
      const candleClicked = candle ? await exec(win, `(() => {
        const group = document.querySelector('[data-chart-candle]')
        const body = group?.querySelector('rect')
        if (!body) return false
        const rect = body.getBoundingClientRect()
        body.dispatchEvent(new MouseEvent('click', {
          bubbles: true, cancelable: true,
          clientX: rect.left + rect.width / 2,
          clientY: rect.top + rect.height / 2,
        }))
        return true
      })()`) : false
      await waitFor(win, `!!document.querySelector('[data-bank-detail]')`, 'candle detail')
      const candleDetail = await exec(win, `(() => {
        const root = document.querySelector('[data-bank-detail]')
        const date = ${JSON.stringify(candle?.date || '')}
        return { hasDate: !!root && !!date && root.innerText.includes(date) }
      })()`)
      await exec(win, `document.querySelector('[data-bank-detail] button')?.click()`)
      await waitFor(win, `!document.querySelector('[data-bank-detail]') && !!document.querySelector('[data-chart-candle]')`, 'chart after candle back')
      const node = await exec(win, `(() => {
        const circle = document.querySelector('[data-chart-node]')
        if (!circle) return null
        const rect = circle.getBoundingClientRect()
        return { date: circle.getAttribute('data-chart-node-date') || '', x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 }
      })()`)
      const clicked = node ? await exec(win, `(() => {
        const circle = document.querySelector('[data-chart-node]')
        if (!circle) return false
        const rect = circle.getBoundingClientRect()
        circle.dispatchEvent(new MouseEvent('click', {
          bubbles: true, cancelable: true,
          clientX: rect.left + rect.width / 2,
          clientY: rect.top + rect.height / 2,
        }))
        return true
      })()`) : false
      await waitFor(win, `!!document.querySelector('[data-bank-detail]')`, 'bank detail')
      await wait(400)
      const detail = await exec(win, `(() => {
        const root = document.querySelector('[data-bank-detail]')
        const date = ${JSON.stringify(node?.date || '')}
        return { text: root?.innerText?.slice(0, 200) || '', hasDate: !!root && !!date && root.innerText.includes(date) }
      })()`)
      const image = await shot(win, 'bank-chart-detail.png')
      const ok = Boolean(chartTab && candleSwitch.present && candleSwitch.checked === 'false' && candleToggle && candleCount > 0 && candleClicked && candleDetail.hasDate && node && clicked && detail.hasDate)
      fs.writeSync(1, `\n===BANK-CHART===\n${JSON.stringify({ ok, chartTab, candleSwitch, offImage, candleToggle, candleCount, candle, candleClicked, candleDetail, node, clicked, detail, image }, null, 2)}\n`)
      process.exitCode = ok ? 0 : 1
      setTimeout(() => { try { app.exit(ok ? 0 : 1) } catch (_) { process.exit(ok ? 0 : 1) } }, 200)
    } catch (error) {
      fs.writeSync(1, `\n===BANK-CHART===\n${JSON.stringify({ ok: false, error: error.message, stack: error.stack }, null, 2)}\n`)
      process.exitCode = 1
      setTimeout(() => { try { app.exit(1) } catch (_) { process.exit(1) } }, 200)
    }
  })
})

require(path.join(PROJECT_ROOT, 'electron', 'main.js'))
