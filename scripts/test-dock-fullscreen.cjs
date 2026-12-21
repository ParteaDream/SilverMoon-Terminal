#!/usr/bin/env electron
/**
 * 北陆图书馆阅读排版 + 全屏 Dock 回归
 *
 * 覆盖：
 *   1. 词条页「阅读排版」：字号 ± / 字重三档 / 重置，正文实时变化并写入 localStorage
 *   2. 小程序全屏后 Dock 自动隐藏
 *   3. 右键侧栏「终端」在全屏之上强行唤出 Dock：5 秒后不自动消失（常驻），
 *      资源库面板浮在全屏窗口之上，点程序后全屏自动退出且 Dock 仍可用
 *   4. 点击空白处才收起 Dock
 *
 * Run: env -u ELECTRON_RUN_AS_NODE ./node_modules/.bin/electron scripts/test-dock-fullscreen.cjs
 */
const { app } = require('electron')
const fs = require('fs')
const os = require('os')
const path = require('path')
const { installCleanupHook, sweepLeftovers } = require('./lib/sandbox.cjs')

app.commandLine.appendSwitch('no-sandbox')
app.commandLine.appendSwitch('disable-gpu')

sweepLeftovers(['silvermoon-docktest-'])

const PROJECT_ROOT = path.resolve(__dirname, '..')
const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'silvermoon-docktest-'))
const profileDir = path.join(tmpRoot, 'profile')
const dataDir = path.join(tmpRoot, 'data')
fs.mkdirSync(profileDir, { recursive: true })
fs.mkdirSync(dataDir, { recursive: true })
fs.writeFileSync(path.join(profileDir, 'config.json'),
  JSON.stringify({ dbDir: dataDir, activeBaseDb: 'silvermoon_terminal.db' }, null, 2))
app.setPath('userData', profileDir)
Object.defineProperty(app, 'isPackaged', { value: true, configurable: true })
process.env.SILVERMOON_DISABLE_DEVTOOLS = '1'

let finished = false
function cleanup() { try { fs.rmSync(tmpRoot, { recursive: true, force: true }) } catch (_) {} }
installCleanupHook(cleanup)
function finish(payload, code) {
  if (finished) return
  finished = true
  try {
    fs.writeFileSync('/tmp/dock-fullscreen-result.json', JSON.stringify(payload, null, 2))
    fs.writeSync(1, `\n===DOCK-FULLSCREEN===\n${JSON.stringify(payload, null, 2)}\n`)
  } catch (_) {}
  process.exitCode = code
  setTimeout(() => { try { app.exit(code) } catch (_) { process.exit(code) } }, 200)
}

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))
async function waitFor(win, expression, timeoutMs = 20000, label = expression) {
  const started = Date.now()
  let lastError = ''
  while (Date.now() - started < timeoutMs) {
    try {
      const value = await win.webContents.executeJavaScript(expression, true)
      if (value) return value
    } catch (e) { lastError = e.message }
    await sleep(200)
  }
  throw new Error(`等待超时：${label}${lastError ? `（${lastError}）` : ''}`)
}

let started = false
const partialResults = []
app.on('browser-window-created', (_e, win) => {
  if (started) return
  win.webContents.once('did-finish-load', async () => {
    if (started) return
    started = true
    const results = partialResults
    const push = (name, pass, detail) => results.push({ name, pass: !!pass, detail })
    try {
      await sleep(700)
      const init = await win.webContents.executeJavaScript('window.electronAPI.initDatabase()', true)
      if (!init || !init.success) throw new Error('initDatabase 失败：' + JSON.stringify(init))
      await win.webContents.reload()
      await waitFor(win, '!!document.querySelector("[data-app-root]")', 30000, 'React 挂载')
      await win.webContents.executeJavaScript(`window.location.hash = '#/terminal'`, true)
      await waitFor(win, '!!document.querySelector("[data-app-id=\\"library\\"]")', 15000, 'Dock 资源库按钮')

      // 打开北陆图书馆
      await win.webContents.executeJavaScript(`document.querySelector('[data-app-id="library"]').click()`, true)
      await waitFor(win, `[...document.querySelectorAll('span')].some(el => (el.textContent || '').trim() === '北陆图书馆')`, 15000, '资源库中的北陆图书馆')
      await win.webContents.executeJavaScript(`(() => {
        const label = [...document.querySelectorAll('span')].find(el => (el.textContent || '').trim() === '北陆图书馆')
        if (label) label.click()
      })()`, true)
      await waitFor(win, `document.body.innerText.includes('馆藏编目')`, 20000, '图书馆总览')

      // 打开「蒙德」词条
      await win.webContents.executeJavaScript(`(() => {
        const card = [...document.querySelectorAll('button')].find(b => (b.textContent || '').includes('蒙德') && (b.textContent || '').includes('风与牧歌'))
        if (card) card.click()
      })()`, true)
      await waitFor(win, `!!document.querySelector('[data-northland-root]')`, 15000, '图书馆根节点')
      await win.webContents.executeJavaScript(`document.querySelector('button[aria-label="打开北陆图书馆设置"]').click()`, true)
      await waitFor(win, `!!document.querySelector('[data-northland-settings]')`, 5000, '北陆图书馆设置面板')

      const initial = await win.webContents.executeJavaScript(`(() => {
        const root = document.querySelector('[data-northland-root]')
        const cs = getComputedStyle(root)
        const child = document.querySelector('[data-northland-root] .nl-fs-10')
        return {
          size: root.getAttribute('data-northland-font-size'),
          weight: root.getAttribute('data-northland-font-weight'),
          cssSize: cs.fontSize,
          cssWeight: cs.fontWeight,
          childSize: child ? getComputedStyle(child).fontSize : '',
        }
      })()`, true)
      push('typography-default', initial.size === '14' && initial.weight === '400' && initial.cssSize === '14px' && initial.cssWeight === '400', initial)

      const typography = await win.webContents.executeJavaScript(`(async () => {
        const root = document.querySelector('[data-northland-root]')
        const plus = document.querySelector('button[aria-label="增大字号"]')
        const minus = document.querySelector('button[aria-label="减小字号"]')
        const bold = [...document.querySelectorAll('[data-northland-settings] button')].find(b => (b.textContent || '').trim() === '加粗')
        plus.click(); plus.click(); plus.click()
        await new Promise(r => setTimeout(r, 120))
        const big = {
          size: root.getAttribute('data-northland-font-size'),
          css: getComputedStyle(root).fontSize,
          childCss: getComputedStyle(document.querySelector('[data-northland-root] .nl-fs-10')).fontSize,
        }
        bold.click()
        await new Promise(r => setTimeout(r, 120))
        const heavy = { weight: root.getAttribute('data-northland-font-weight'), css: getComputedStyle(root).fontWeight }
        minus.click()
        await new Promise(r => setTimeout(r, 80))
        const smaller = root.getAttribute('data-northland-font-size')
        const reset = [...document.querySelectorAll('[data-northland-settings] button')].find(b => (b.textContent || '').includes('恢复默认'))
        reset.click()
        await new Promise(r => setTimeout(r, 120))
        const afterReset = { size: root.getAttribute('data-northland-font-size'), weight: root.getAttribute('data-northland-font-weight') }
        return {
          big, heavy, smaller, afterReset,
          storedSize: localStorage.getItem('northland:font-size'),
          storedWeight: localStorage.getItem('northland:font-weight'),
        }
      })()`, true)
      push(
        'typography-adjust',
        typography.big?.size === '17' && typography.big?.css === '17px' && parseFloat(typography.big?.childCss) > 12 && parseFloat(typography.big?.childCss) < 13 &&
          typography.heavy?.weight === '700' && typography.heavy?.css === '700' &&
          typography.smaller === '16' &&
          typography.afterReset?.size === '14' && typography.afterReset?.weight === '400' &&
          typography.storedSize === '14' && typography.storedWeight === '400',
        typography,
      )

      try {
        await sleep(400)
        const image = await win.capturePage()
        fs.writeFileSync('/tmp/northland-typography.png', image.toPNG())
      } catch (_) {}
      await win.webContents.executeJavaScript(`document.querySelector('button[aria-label="关闭设置"]')?.click()`, true)
      await sleep(250)

      // 全屏
      await win.webContents.executeJavaScript(`(() => {
        const winEl = document.querySelector('[data-window-root]')
        const btn = winEl?.querySelector('button[title="全屏"]')
        if (btn) btn.click()
      })()`, true)
      await sleep(900)
      const fullscreen = await win.webContents.executeJavaScript(`(() => {
        const winEl = document.querySelector('[data-window-root]')
        const r = winEl?.getBoundingClientRect()
        const sidebar = localStorage.getItem('sidebar_collapsed') === '1' ? 56 : 224
        return { rect: r && [r.left, r.top, r.width, r.height], sidebar, inner: [innerWidth, innerHeight], dock: !!document.querySelector('[data-dock-root]') }
      })()`, true)
      push('fullscreen-hides-dock', !fullscreen.dock && Math.abs(fullscreen.rect?.[0] - fullscreen.sidebar) < 3 && fullscreen.rect?.[1] === 0, fullscreen)

      // 右键侧栏「终端」强行唤出
      await win.webContents.executeJavaScript(`document.querySelector('[data-dock-peek-trigger]').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }))`, true)
      await waitFor(win, `!!document.querySelector('[data-dock-root]')`, 5000, '全屏上的临时 Dock')
      push('peek-shows-over-fullscreen', true)

      // 常驻：5 秒后仍在
      await sleep(5400)
      const afterTimeout = await win.webContents.executeJavaScript(`(() => {
        const dock = document.querySelector('[data-dock-root]')
        return { exists: !!dock, z: dock ? getComputedStyle(dock.parentElement).zIndex : '' }
      })()`, true)
      push('peek-persistent-over-fullscreen', afterTimeout.exists && Number(afterTimeout.z) >= 10000, afterTimeout)

      try {
        const image = await win.capturePage()
        fs.writeFileSync('/tmp/dock-fullscreen-peek.png', image.toPNG())
      } catch (_) {}

      // 全屏仍在：点击空白处应收起强行唤出的 Dock
      await win.webContents.executeJavaScript(`document.body.dispatchEvent(new MouseEvent('click', { bubbles: true }))`, true)
      await sleep(350)
      const afterBlankFullscreen = await win.webContents.executeJavaScript(`!!document.querySelector('[data-dock-root]')`, true)
      push('blank-click-hides-dock', !afterBlankFullscreen, { dock: afterBlankFullscreen })

      // 再次强行唤出，继续验证资源库与切换程序
      await win.webContents.executeJavaScript(`document.querySelector('[data-dock-peek-trigger]').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }))`, true)
      await waitFor(win, `!!document.querySelector('[data-dock-root]')`, 5000, '再次唤出 Dock')

      // 资源库必须浮在全屏窗口之上
      await win.webContents.executeJavaScript(`document.querySelector('[data-app-id="library"]').click()`, true)
      await waitFor(win, `document.querySelector('.os-glass-panel')`, 5000, '资源库面板')
      const library = await win.webContents.executeJavaScript(`(() => {
        const panels = [...document.querySelectorAll('.os-glass-panel')]
        const panel = panels.find(el => (el.textContent || '').includes('资源库'))
        return panel ? { z: getComputedStyle(panel.parentElement).zIndex, visible: panel.getBoundingClientRect().height > 100 } : null
      })()`, true)
      push('library-above-fullscreen', library && Number(library.z) > 9999 && library.visible, library)

      // 从资源库打开别的程序：应退出全屏，并且常驻 Dock 仍在
      await win.webContents.executeJavaScript(`(() => {
        const label = [...document.querySelectorAll('span')].find(el => (el.textContent || '').trim() === '养成计算器')
        if (label) label.click()
      })()`, true)
      await sleep(800)
      const switchApp = await win.webContents.executeJavaScript(`(() => {
        const wins = [...document.querySelectorAll('[data-window-root]')].map(el => {
          const r = el.getBoundingClientRect()
          return { title: el.querySelector('[data-window-titlebar]')?.innerText || '', rect: [r.left, r.top, r.width, r.height], display: getComputedStyle(el).display }
        })
        return { wins, dock: !!document.querySelector('[data-dock-root]') }
      })()`, true)
      const northland = switchApp.wins.find(w => w.title.includes('北陆图书馆'))
      const calc = switchApp.wins.find(w => w.title.includes('养成计算器'))
      push(
        'switch-app-leaves-fullscreen',
        northland && northland.rect[1] > 0 && northland.rect[2] < fullscreen.inner[0] &&
          calc && calc.display !== 'none' && switchApp.dock,
        switchApp,
      )

      const failed = results.filter(r => !r.pass)
      finish({ ok: failed.length === 0, failed: failed.length, results }, failed.length === 0 ? 0 : 1)
    } catch (e) {
      finish({ ok: false, error: e.message, stack: e.stack, results }, 1)
    }
  })
})
setTimeout(() => finish({ ok: false, error: 'watchdog 180s', results: partialResults }, 1), 180000)
require(path.join(PROJECT_ROOT, 'electron', 'main.js'))
