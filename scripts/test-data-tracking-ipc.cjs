#!/usr/bin/env electron
/**
 * 数据追踪 IPC 冒烟测试（真实 Electron 主进程 + 网络）。
 * Run: env -u ELECTRON_RUN_AS_NODE electron scripts/test-data-tracking-ipc.cjs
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

const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'silvermoon-tracking-ipc-'))
const profileDir = path.join(tmpRoot, 'profile')
fs.mkdirSync(profileDir, { recursive: true })
app.setPath('userData', profileDir)

// 可选：传入一个已初始化的数据库目录，用于验证设置页/面板真实渲染。
// 不传时只跑 IPC，不触碰任何用户数据库。
const sourceDbDir = process.env.SILVERMOON_TEST_DB_DIR || ''
const uiEnabled = Boolean(sourceDbDir)
if (uiEnabled) {
  const dataDir = path.join(tmpRoot, 'data')
  fs.mkdirSync(dataDir, { recursive: true })
  for (const name of ['silvermoon_terminal.db', 'user.db', 'user.json']) {
    const from = path.join(sourceDbDir, name)
    if (fs.existsSync(from)) fs.copyFileSync(from, path.join(dataDir, name))
  }
  fs.writeFileSync(path.join(profileDir, 'config.json'), JSON.stringify({
    dbDir: dataDir,
    activeBaseDb: 'silvermoon_terminal.db',
  }, null, 2))
}
Object.defineProperty(app, 'isPackaged', { value: true, configurable: true })
process.env.SILVERMOON_DISABLE_DEVTOOLS = '1'
process.env.SILVERMOON_TEST_BACKGROUND = '1'

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
let finished = false
function finish(code) {
  if (finished) return
  finished = true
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
    await wait(1200)

    const result = await win.webContents.executeJavaScript(`(async () => {
      const api = window.electronAPI
      const out = { checks: {} }
      const ids = ${JSON.stringify(process.env.SILVERMOON_TEST_TRACKING_IDS || 'characters,weapons,artifacts,wishes,books,achievements,goodscanner')}.split(',').map((id) => id.trim()).filter(Boolean)
      for (const id of ids) {
        out.checks[id] = await api.dataTrackingCheck(id)
      }
      out.materials = await api.dataTrackingCheck('materials')
      out.before = await api.dataTrackingLoad()
      out.save = await api.dataTrackingSave({ version: 1, updatedAt: new Date().toISOString(), sources: { characters: { checkedAt: new Date().toISOString(), remoteKeys: ['1'] } } })
      out.after = await api.dataTrackingLoad()
      return out
    })()`)

    const ui = !uiEnabled ? { skipped: true } : await win.webContents.executeJavaScript(`(async () => {
      const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
      window.location.hash = '#/settings?module=advanced'
      await wait(1200)
      const buttonByText = (text) => [...document.querySelectorAll('button')].find((button) => button.textContent.trim().includes(text))
      const open = buttonByText('打开数据追踪')
      if (!open) return { error: 'open button not found', hash: window.location.hash, buttons: [...document.querySelectorAll('button')].map((button) => button.textContent.trim()).filter(Boolean).slice(0, 40), body: (document.body.textContent || '').slice(0, 500) }
      open.click()
      await wait(500)
      const overlay = document.querySelector('[data-overlay]')
      if (!overlay) return { error: 'overlay not found' }
      const clear = [...overlay.querySelectorAll('button')].find((button) => button.textContent.trim() === '清空')
      if (!clear) return { error: 'clear button not found' }
      clear.click()
      await wait(100)
      const checkbox = overlay.querySelector('button[aria-label="选择角色目录与详情"]')
      if (!checkbox) return { error: 'character checkbox not found', labels: [...overlay.querySelectorAll('[aria-label]')].map((node) => node.getAttribute('aria-label')).slice(0, 30) }
      checkbox.click()
      await wait(100)
      const run = [...overlay.querySelectorAll('button')].find((button) => button.textContent.includes('开始检测'))
      if (!run) return { error: 'run button not found' }
      run.click()
      const deadline = Date.now() + 60000
      while (Date.now() < deadline) {
        await wait(500)
        const text = overlay.textContent || ''
        if (text.includes('已是最新') || text.includes('待补齐') || text.includes('无法确认') || text.includes('本次新增')) break
      }
      return { text: (overlay.textContent || '').slice(0, 1200) }
    })()`)

    const errors = []
    if (!ui?.skipped) {
      if (ui?.error) { console.error('UI DEBUG:', JSON.stringify(ui, null, 2)); errors.push(`UI smoke failed: ${ui.error}`) }
      else if (!ui?.text?.includes('角色目录与详情')) errors.push('UI smoke: source row missing')
      else if (!/(已是最新|待补齐|无法确认|本次新增)/.test(ui.text)) errors.push('UI smoke: no result status')
    }
    const fail = (message) => { errors.push(message); console.error('FAIL:', message) }
    const check = (id) => result.checks[id]
    const wanted = new Set((process.env.SILVERMOON_TEST_TRACKING_IDS || 'characters,weapons,artifacts,wishes,books,achievements,goodscanner').split(',').map((id) => id.trim()).filter(Boolean))
    if (wanted.has('characters') && (!check('characters')?.success || !Array.isArray(check('characters').data?.items) || check('characters').data.items.length < 100)) fail('characters check invalid')
    if (wanted.has('weapons') && check('weapons')?.success && (!Array.isArray(check('weapons').data?.items) || check('weapons').data.items.length < 200)) fail('weapons check invalid')
    if (wanted.has('artifacts') && check('artifacts')?.success && (!Array.isArray(check('artifacts').data?.items) || check('artifacts').data.items.length < 40)) fail('artifacts check invalid')
    if (wanted.has('wishes') && (!check('wishes')?.success || !Array.isArray(check('wishes').data?.items) || check('wishes').data.items.length < 50)) fail('wishes check invalid')
    if (wanted.has('books') && (!check('books')?.success || !Array.isArray(check('books').data?.items) || check('books').data.items.length < 100)) fail('books check invalid')
    if (wanted.has('achievements') && (!check('achievements')?.success || String(check('achievements').data?.commit || '').length < 20)) fail('achievements check invalid')
    if (wanted.has('goodscanner') && (!check('goodscanner')?.success || !String(check('goodscanner').data?.tag || '').startsWith('v'))) fail('goodscanner check invalid')
    if (result.materials?.success !== false) fail('materials should be rejected')
    if (result.save?.success !== true) fail(`snapshot save failed: ${JSON.stringify(result.save)}`)
    if (result.after?.snapshot?.sources?.characters?.remoteKeys?.[0] !== '1') fail('snapshot did not round-trip')

    if (errors.length) {
      console.error(JSON.stringify({ ok: false, errors }, null, 2))
      finish(1)
    } else {
      console.log(JSON.stringify({
        ok: true,
        counts: Object.fromEntries(Object.entries(result.checks).map(([id, value]) => [id, value?.success ? (value?.data?.items?.length ?? value?.data?.count ?? null) : ('ERR: ' + value?.error)])),
        wishesLatest: check('wishes')?.data?.latest?.label,
        goodscanner: check('goodscanner')?.data?.tag,
      }, null, 2))
      finish(0)
    }
  } catch (error) {
    console.error('FAIL:', error.stack || String(error))
    finish(1)
  }
})

setTimeout(() => { console.error('FAIL: watchdog'); finish(1) }, 150000)

require(path.join(PROJECT_ROOT, 'electron', 'main.js'))
