#!/usr/bin/env electron
/**
 * 成就 IPC 冒烟测试（真实 Electron 主进程，不联网）。
 * Run: env -u ELECTRON_RUN_AS_NODE electron scripts/test-achievements-ipc.cjs
 */
const { app } = require('electron')
const fs = require('fs')
const os = require('os')
const path = require('path')

const PROJECT_ROOT = path.resolve(__dirname, '..')

app.commandLine.appendSwitch('no-sandbox')
app.commandLine.appendSwitch('disable-gpu')
app.commandLine.appendSwitch('disable-gpu-sandbox')
app.disableHardwareAcceleration()

const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'silvermoon-achievements-ipc-'))
const profileDir = path.join(tmpRoot, 'profile')
fs.mkdirSync(profileDir, { recursive: true })
app.setPath('userData', profileDir)

Object.defineProperty(app, 'isPackaged', { value: true, configurable: true })
process.env.SILVERMOON_DISABLE_DEVTOOLS = '1'
process.env.SILVERMOON_TEST_BACKGROUND = '1'

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
let finished = false
function finish(code, error) {
  if (finished) return
  finished = true
  if (error) console.error(error)
  try { app.exit(code) } catch (_) { process.exit(code) }
}

app.on('web-contents-created', (_e, wc) => {
  wc.on('console-message', (_event, level, message) => {
    if (level >= 3) console.error('[renderer]', String(message).slice(0, 300))
  })
})

app.whenReady().then(async () => {
  try {
    const { BrowserWindow } = require('electron')
    const deadline = Date.now() + 45000
    while (Date.now() < deadline && !BrowserWindow.getAllWindows().length) await wait(100)
    const win = BrowserWindow.getAllWindows()[0]
    if (!win) throw new Error('main window not created')
    if (win.webContents.isLoading()) {
      await new Promise((resolve) => win.webContents.once('did-finish-load', resolve))
    }
    await wait(800)

    const result = await win.webContents.executeJavaScript(`(async () => {
      const api = window.electronAPI
      const out = {
        hasLoad: typeof api.achievementsLoad === 'function',
        hasSync: typeof api.achievementsSync === 'function',
        hasListener: typeof api.onAchievementsCatalogUpdated === 'function',
      }
      out.load = await api.achievementsLoad()
      const off = api.onAchievementsCatalogUpdated(() => {})
      out.listenerOff = typeof off === 'function'
      if (typeof off === 'function') off()
      return out
    })()`)

    const fail = (message) => { throw new Error(message) }
    if (!result.hasLoad || !result.hasSync || !result.hasListener) fail('preload 缺少成就接口')
    if (!result.listenerOff) fail('onAchievementsCatalogUpdated 未返回取消函数')
    if (!result.load?.success) fail(`achievementsLoad 失败：${result.load?.error || '未知错误'}`)
    const meta = result.load.meta || {}
    if (meta.achievements !== 1621 || meta.groups !== 75) {
      fail(`内置成就数量异常：${meta.achievements} / ${meta.groups}`)
    }
    if (meta.source !== 'bundled') fail(`初始来源应为 bundled，实际 ${meta.source}`)
    if (String(meta.commit || '').length !== 40) fail(`内置成就 commit 异常：${meta.commit}`)

    console.log('achievements ipc')
    console.log(`  ok  achievements=${meta.achievements} groups=${meta.groups} source=${meta.source} commit=${String(meta.commit).slice(0, 12)}`)
    console.log('all passed')
    finish(0)
  } catch (error) {
    finish(1, error?.stack || error)
  }
})

require(path.join(PROJECT_ROOT, 'electron', 'main.js'))
