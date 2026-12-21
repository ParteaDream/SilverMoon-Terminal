#!/usr/bin/env electron
/**
 * GOOD 导入 IPC / user.db 端到端测试（不依赖真实 GUI 操作）。
 * Run: env -u ELECTRON_RUN_AS_NODE electron scripts/test-good-ipc.cjs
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
const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'silvermoon-good-ipc-'))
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
app.setPath('userData', profileDir)
Object.defineProperty(app, 'isPackaged', { value: true, configurable: true })
process.env.SILVERMOON_DISABLE_DEVTOOLS = '1'

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
let win = null
let finished = false
const errors = []

function finish(code) {
  if (finished) return
  finished = true
  try { app.exit(code) } catch (_) { process.exit(code) }
}

const GOOD = JSON.stringify({
  schema: 1,
  engine: { name: 'ggcapture', version: '0.1.0', backend: 'pcap' },
  capturedAtUnix: 1790000000,
  uid: null,
  data: {
  format: 'GOOD',
  version: 3,
  source: 'yas-GOODScanner',
  characters: [{ key: 'HuTao', level: 90, ascension: 6, constellation: 1, talent: { auto: 10, skill: 10, burst: 10 } }],
  weapons: [{ key: 'StaffOfHoma', level: 90, ascension: 6, refinement: 1, location: 'HuTao' }],
  artifacts: [{ setKey: 'CrimsonWitchOfFlames', slotKey: 'flower', rarity: 5, level: 20, mainStatKey: 'hp', substats: [{ key: 'critRate_', value: 10.5 }], location: 'HuTao', lock: true }],
  achievements: [80001, 80002],
  },
})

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
    await wait(800)

    const result = await win.webContents.executeJavaScript(`(async () => {
      const api = window.electronAPI
      const out = { steps: [] }
      const save = await api.goodImportSave({ text: ${JSON.stringify(GOOD)}, uid: '100000001', source: 'test.json', stats: { characters: 1, weapons: 1, artifacts: 1, achievements: 2 }, capturedAt: 1790000000, captureStartedAt: 1789999900, elapsedMs: 100000 })
      out.save = save
      const list = await api.goodImportList()
      out.list = list
      const id = save.success ? save.id : list.snapshots?.[0]?.id
      out.get = await api.goodImportGet(id)
      out.invalid = await api.goodImportSave({ text: '{"format":"UIGF","version":3}', source: 'bad.json' })
      const unbound = await api.goodImportSave({ text: ${JSON.stringify(GOOD)}, uid: '', source: 'unbound.json' })
      out.bind = await api.goodImportBind(unbound.id, '100000002')
      out.latest = await api.goodImportLatest('100000002')
      await api.goodImportDelete(unbound.id)
      out.deleted = await api.goodImportDelete(id)
      out.after = await api.goodImportList()
      return out
    })()`)

    const fail = (message) => { errors.push(message); console.error('FAIL:', message) }
    if (!result.save?.success) fail(`save failed: ${JSON.stringify(result.save)}`)
    if (!result.list?.snapshots?.length) fail('list is empty after save')
    if (!result.get?.success || !String(result.get.snapshot?.text || '').includes('"format":"GOOD"')) fail('get did not return the payload')
    if (result.invalid?.success) fail('invalid format was accepted')
    if (result.bind?.success !== true) fail('bind failed')
    if (!result.latest?.success || String(result.latest.snapshot?.uid) !== '100000002') fail('latest after bind failed')
    if (result.list?.snapshots?.[0]?.captured_at !== 1790000000) fail('captured_at not stored')
    if (result.list?.snapshots?.[0]?.capture_started_at !== 1789999900) fail('capture_started_at not stored')
    if (result.deleted?.success !== true) fail('delete failed')
    if (result.after?.snapshots?.length !== 0) fail('snapshot still present after delete')

    if (errors.length) {
      console.error(JSON.stringify({ ok: false, errors }, null, 2))
      finish(1)
    } else {
      console.log(JSON.stringify({ ok: true, stats: result.get.snapshot?.stats, listCount: result.list.snapshots.length }, null, 2))
      finish(0)
    }
  } catch (error) {
    console.error('FAIL:', error.stack || String(error))
    finish(1)
  }
})

setTimeout(() => { console.error('FAIL: watchdog'); finish(1) }, 120000)

require(path.join(PROJECT_ROOT, 'electron', 'main.js'))
