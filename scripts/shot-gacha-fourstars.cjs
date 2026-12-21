#!/usr/bin/env electron
/**
 * 祈愿捕捉站 · 五星条四星小图核验
 * 流程：终端图标 → 祈愿档案 → 角色活动祈愿 → 五星时间线截图
 * Run: env -u ELECTRON_RUN_AS_NODE electron scripts/shot-gacha-fourstars.cjs
 */
const { app } = require('electron')
const fs = require('fs')
const os = require('os')
const path = require('path')

app.commandLine.appendSwitch('no-sandbox')
app.commandLine.appendSwitch('disable-gpu')
app.commandLine.appendSwitch('disable-gpu-sandbox')
app.disableHardwareAcceleration()

const PROJECT_ROOT = path.resolve(__dirname, '..')
const REAL_DATA = '/Users/stargomia/Files/GenshinWikiData'
const OUT_DIR = path.join(PROJECT_ROOT, '.gacha-preview')
fs.mkdirSync(OUT_DIR, { recursive: true })

const { cloneTree, sweepLeftovers, makeCleanup, installCleanupHook } = require('./lib/sandbox.cjs')
sweepLeftovers(['silvermoon-gacha-'])
const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'silvermoon-gacha-'))
const profileDir = path.join(tmpRoot, 'profile')
const dataDir = path.join(tmpRoot, 'data')
fs.mkdirSync(profileDir, { recursive: true })
fs.mkdirSync(dataDir, { recursive: true })

for (const name of ['silvermoon_terminal.db', 'user.db']) {
  const src = path.join(REAL_DATA, name)
  if (!fs.existsSync(src)) throw new Error('missing data file: ' + src)
  fs.copyFileSync(src, path.join(dataDir, name))
}
const srcImages = path.join(REAL_DATA, 'images-Lite')
if (fs.existsSync(srcImages)) cloneTree(srcImages, path.join(dataDir, 'images-Lite'))

fs.writeFileSync(path.join(dataDir, 'user.json'), JSON.stringify({
  terminalDesktopIcons: { gachastation: { col: 0, row: 0 } },
}, null, 2))
fs.writeFileSync(path.join(profileDir, 'config.json'), JSON.stringify({
  dbDir: dataDir,
  activeBaseDb: 'silvermoon_terminal.db',
}, null, 2))

app.setPath('userData', profileDir)
Object.defineProperty(app, 'isPackaged', { value: true, configurable: true })
process.env.SILVERMOON_DISABLE_DEVTOOLS = '1'

const cleanup = makeCleanup(tmpRoot)
installCleanupHook(cleanup)
const wait = ms => new Promise(resolve => setTimeout(resolve, ms))
const REPORT = { ok: false, steps: [], shots: [], errors: [] }
let win = null
let finished = false

function finish(code = 0) {
  if (finished) return
  finished = true
  cleanup()
  try { fs.writeSync(1, `\n===GACHA===\n${JSON.stringify(REPORT, null, 2)}\n`) } catch (_) {}
  setTimeout(() => { try { app.exit(code) } catch (_) { process.exit(code) } }, 150)
}

async function exec(code) {
  return win.webContents.executeJavaScript(code, true)
}

async function waitFor(expr, label, timeoutMs = 30000) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    try { if (await exec(expr)) return true } catch (_) {}
    await wait(120)
  }
  throw new Error('timeout waiting for ' + label)
}

async function shot(name) {
  const image = await win.webContents.capturePage()
  fs.writeFileSync(path.join(OUT_DIR, name), image.toPNG())
  REPORT.shots.push(name)
}

async function run() {
  await waitFor(`!!document.querySelector('#root')`, 'react root')
  await exec(`location.hash = '#/terminal'`)
  await waitFor(`!!document.querySelector('[data-desktop-icon="gachastation"]')`, 'gacha icon')
  await wait(400)
  await exec(`(() => {
    const el = document.querySelector('[data-desktop-icon="gachastation"]')
    if (!el) return false
    for (const type of ['mousedown', 'mouseup', 'click']) {
      el.dispatchEvent(new MouseEvent(type, { bubbles: true, clientX: 10, clientY: 10, button: 0 }))
    }
    return true
  })()`)
  await waitFor(`document.body.innerText.includes('祈愿捕捉站') && document.body.innerText.includes('个祈愿档案')`, 'gacha home')
  await wait(700)
  await shot('01-home.png')

  const opened = await exec(`(() => {
    const row = [...document.querySelectorAll('div')].find(el =>
      el.className && String(el.className).includes('cursor-pointer') && el.innerText.includes('UID ')
    )
    if (!row) return false
    row.click()
    return true
  })()`)
  await waitFor(`document.body.innerText.includes('各类型统计')`, 'archive view')
  await wait(500)

  const picked = await exec(`(() => {
    const button = [...document.querySelectorAll('button')].find(el => el.innerText.includes('角色活动祈愿'))
    if (!button) return ''
    button.click()
    return button.innerText.replace(/\\s+/g, ' ').slice(0, 80)
  })()`)
  await waitFor(`document.body.innerText.includes('五星时间线')`, 'timeline')
  await wait(2500)
  await shot('02-timeline.png')

  const strips = await exec(`(() => {
    const nodes = [...document.querySelectorAll('[data-gacha-four-stars]')]
    return {
      strips: nodes.length,
      items: nodes.reduce((sum, node) => sum + Number(node.dataset.gachaFourStars || 0), 0),
      images: nodes.reduce((sum, node) => sum + node.querySelectorAll('img').length, 0),
      body: document.body.innerText.slice(0, 500),
    }
  })()`)
  REPORT.steps.push({ step: 'timeline', opened, picked, ...strips })
  REPORT.ok = Boolean(opened && picked && strips.strips > 0 && strips.items > 0 && strips.images > 0)
  if (!REPORT.ok) REPORT.error = '未找到四星小图条或图片'
  finish(REPORT.ok ? 0 : 1)
}

app.on('web-contents-created', (_event, contents) => {
  contents.on('console-message', (_event, level, message, line, sourceId) => {
    if (level >= 2) REPORT.errors.push({ level, message: String(message).slice(0, 400), line, source: String(sourceId || '').slice(-60) })
  })
})

app.whenReady().then(async () => {
  try {
    const { BrowserWindow } = require('electron')
    const deadline = Date.now() + 30000
    while (Date.now() < deadline) {
      const windows = BrowserWindow.getAllWindows()
      if (windows.length) { win = windows[0]; break }
      await wait(100)
    }
    if (!win) throw new Error('main window not created')
    try { win.webContents.setBackgroundThrottling(false) } catch (_) {}
    try { win.show() } catch (_) {}
    await run()
  } catch (error) {
    REPORT.ok = false
    REPORT.error = String((error && error.stack) || error)
    try { if (win) await shot('99-failure.png') } catch (_) {}
    finish(1)
  }
})

setTimeout(() => {
  REPORT.ok = false
  REPORT.error = REPORT.error || 'watchdog 300s'
  finish(1)
}, 300000)

require(path.join(PROJECT_ROOT, 'electron', 'main.js'))
