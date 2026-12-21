#!/usr/bin/env electron
/**
 * 世界树 · GOOD 导入弹窗端到端截图/行为核验。
 * Run: env -u ELECTRON_RUN_AS_NODE electron scripts/shot-good-import.cjs
 */
const { app, dialog } = require('electron')
const fs = require('fs')
const os = require('os')
const path = require('path')

app.commandLine.appendSwitch('no-sandbox')
app.commandLine.appendSwitch('disable-gpu')
app.commandLine.appendSwitch('disable-gpu-sandbox')
app.disableHardwareAcceleration()

const PROJECT_ROOT = path.resolve(__dirname, '..')
const REAL_DATA = '/Users/stargomia/Files/GenshinWikiData'
const OUT_DIR = path.join(PROJECT_ROOT, '.good-preview')
fs.mkdirSync(OUT_DIR, { recursive: true })
const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'silvermoon-good-ui-'))
const profileDir = path.join(tmpRoot, 'profile')
const dataDir = path.join(tmpRoot, 'data')
fs.mkdirSync(profileDir, { recursive: true })
fs.mkdirSync(dataDir, { recursive: true })
try {
  const src = path.join(REAL_DATA, 'silvermoon_terminal.db')
  if (fs.existsSync(src)) fs.copyFileSync(src, path.join(dataDir, 'silvermoon_terminal.db'))
} catch (_) {}
fs.writeFileSync(path.join(profileDir, 'config.json'),
  JSON.stringify({ dbDir: dataDir, activeBaseDb: 'silvermoon_terminal.db' }, null, 2))
fs.writeFileSync(path.join(dataDir, 'user.json'), JSON.stringify({
  terminalDesktopIcons: { worldtree: { col: 0, row: 0 } },
}, null, 2))
app.setPath('userData', profileDir)
Object.defineProperty(app, 'isPackaged', { value: true, configurable: true })
process.env.SILVERMOON_DISABLE_DEVTOOLS = '1'

const FIXTURE = path.join(tmpRoot, 'genshin_export_test.json')
fs.writeFileSync(FIXTURE, JSON.stringify({
  schema: 1,
  engine: { name: 'ggcapture', version: '0.1.0', backend: 'pcap' },
  capturedAtUnix: 1790000000,
  uid: null,
  data: {
  format: 'GOOD',
  version: 3,
  source: 'yas-GOODScanner',
  characters: [
    { key: 'HuTao', level: 90, ascension: 6, constellation: 1, talent: { auto: 10, skill: 10, burst: 10 } },
    { key: 'NotARealCharacter', level: 1, ascension: 0, constellation: 0, talent: {} },
  ],
  weapons: [
    { key: 'StaffOfHoma', level: 90, ascension: 6, refinement: 1, location: 'HuTao' },
  ],
  artifacts: [
    { setKey: 'CrimsonWitchOfFlames', slotKey: 'flower', rarity: 5, level: 20, mainStatKey: 'hp', substats: [{ key: 'critRate_', value: 10.5 }], location: 'HuTao', lock: true },
  ],
  achievements: [80001, 80002],
  },
}, null, 2))
dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [FIXTURE] })

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
let win = null
let finished = false
const errors = []

function finish(code) {
  if (finished) return
  finished = true
  try { app.exit(code) } catch (_) { process.exit(code) }
}

async function exec(js) {
  return win.webContents.executeJavaScript(js, true)
}

async function waitFor(js, label, timeout = 15000) {
  const deadline = Date.now() + timeout
  while (Date.now() < deadline) {
    try { if (await exec(`Boolean(${js})`)) return } catch (_) {}
    await wait(150)
  }
  throw new Error(`timeout waiting for ${label}`)
}

const clickText = (text) => `(() => {
  const nodes = [...document.querySelectorAll('button,div,span')]
  const el = nodes.find((node) => node.children.length === 0 && node.textContent.trim() === ${JSON.stringify(text)})
  if (!el) return false
  const target = el.closest('button') || el
  target.click()
  return true
})()`

const clickContains = (text) => `(() => {
  const buttons = [...document.querySelectorAll('button')]
  const button = buttons.find((node) => node.textContent.includes(${JSON.stringify(text)}))
  if (button) { button.click(); return true }
  const nodes = [...document.querySelectorAll('div,span')]
  const el = nodes.find((node) => node.children.length === 0 && node.textContent.includes(${JSON.stringify(text)}))
  if (!el) return false
  el.click()
  return true
})()`

async function shot(name) {
  await wait(120)
  const image = await win.webContents.capturePage()
  const file = path.join(OUT_DIR, name)
  fs.writeFileSync(file, image.toPNG())
  return file
}

app.on('web-contents-created', (_e, wc) => {
  wc.on('console-message', (_event, level, message) => {
    if (level >= 3) errors.push(String(message).slice(0, 300))
  })
})

app.whenReady().then(async () => {
  try {
    const { BrowserWindow } = require('electron')
    const deadline = Date.now() + 30000
    while (Date.now() < deadline && !BrowserWindow.getAllWindows().length) await wait(100)
    win = BrowserWindow.getAllWindows()[0]
    if (!win) throw new Error('main window not created')
    if (win.webContents.isLoading()) {
      await new Promise((resolve) => win.webContents.once('did-finish-load', resolve))
    }
    await waitFor(`document.body.innerText.length > 0`, 'app shell', 20000)
    if (!(await exec(`Boolean(document.querySelector('[data-desktop-icon="worldtree"]'))`))) {
      // 应用可能恢复在角色页；先进入终端桌面
      await exec(clickText('终端'))
    }
    await waitFor(`document.querySelector('[data-desktop-icon="worldtree"]')`, 'worldtree icon', 20000)
    await exec(`(() => {
      const el = document.querySelector('[data-desktop-icon="worldtree"]')
      el.dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: 0, clientY: 0, button: 0 }))
      el.dispatchEvent(new MouseEvent('dblclick', { bubbles: true, clientX: 0, clientY: 0, button: 0 }))
      return true
    })()`)
    await waitFor(`document.body.innerText.includes('不登录，直接导入 GOOD 数据')`, 'worldtree empty state', 20000)
    await exec(clickContains('不登录，直接导入 GOOD 数据'))
    await waitFor(`document.body.innerText.includes('点击选择，或把 GOOD JSON 拖到这里')`, 'good modal')
    await exec(clickContains('点击选择，或把 GOOD JSON 拖到这里'))
    await waitFor(`document.body.innerText.includes('保存快照')`, 'parsed preview')
    const previewText = await exec(`document.body.innerText`)
    if (!previewText.includes('未匹配')) errors.push('unknown-key panel did not render')
    const shot1 = await shot('01-good-preview.png')

    await exec(clickContains('保存快照'))
    await waitFor(`document.body.innerText.includes('已保存到本地快照')`, 'saved notice')
    const shot2 = await shot('02-good-saved.png')
    const list = await exec(`window.electronAPI.goodImportList()`)
    if (!list?.success || !list.snapshots?.length) errors.push('snapshot list is empty')

    console.log(JSON.stringify({ ok: errors.length === 0, shots: [shot1, shot2], errors }, null, 2))
    finish(errors.length ? 1 : 0)
  } catch (error) {
    errors.push(String(error.stack || error))
    try { if (win) await shot('99-failure.png') } catch (_) {}
    console.log(JSON.stringify({ ok: false, errors }, null, 2))
    finish(1)
  }
})

setTimeout(() => { console.error('FAIL: watchdog'); finish(1) }, 120000)

require(path.join(PROJECT_ROOT, 'electron', 'main.js'))
