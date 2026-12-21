#!/usr/bin/env electron
/**
 * AI 数据工具双库路由回归（真实 Electron 主进程 + 临时目录）
 *
 * 覆盖：
 *   1. 基准库表（characters）走 base
 *   2. 本地存档表（betamemo_tasks）走 user.db；user.db 不存在时按需创建
 *   3. 会话保存不再因 userDb 未打开而失败，保存后可读回
 *   4. 不存在的表返回错误而不是进程异常
 *
 * Run: env -u ELECTRON_RUN_AS_NODE electron scripts/test-ai-db-routing.cjs
 */
const { app } = require('electron')
const fs = require('fs')
const os = require('os')
const path = require('path')
const { installCleanupHook, sweepLeftovers } = require('./lib/sandbox.cjs')

app.commandLine.appendSwitch('no-sandbox')
app.commandLine.appendSwitch('disable-gpu')

sweepLeftovers(['silvermoon-ai-db-'])

const PROJECT_ROOT = path.resolve(__dirname, '..')
const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'silvermoon-ai-db-'))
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
    const userDbPath = path.join(dataDir, 'user.db')
    payload.userDb = {
      exists: fs.existsSync(userDbPath),
      bytes: fs.existsSync(userDbPath) ? fs.statSync(userDbPath).size : 0,
    }
    fs.writeFileSync('/tmp/ai-db-routing.json', JSON.stringify(payload, null, 2))
    fs.writeSync(1, `\n===AI-DB-ROUTING===\n${JSON.stringify(payload, null, 2)}\n`)
  } catch (_) {}
  process.exitCode = code
  setTimeout(() => { try { app.exit(code) } catch (_) { process.exit(code) } }, 200)
}

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))
async function waitFor(win, expression, timeoutMs = 30000, label = expression) {
  const started = Date.now()
  while (Date.now() - started < timeoutMs) {
    try {
      const value = await win.webContents.executeJavaScript(expression, true)
      if (value) return value
    } catch (_) {}
    await sleep(250)
  }
  throw new Error(`等待超时：${label}`)
}

const results = []
let started = false
app.on('browser-window-created', (_e, win) => {
  if (started) return
  win.webContents.on('console-message', (_evt, level, message) => {
    if (level >= 2) console.error('[renderer]', message)
  })
  win.webContents.once('did-finish-load', async () => {
    if (started) return
    started = true
    try {
      const hadUserDbBefore = fs.existsSync(path.join(dataDir, 'user.db'))
      const init = await win.webContents.executeJavaScript('window.electronAPI.initDatabase()', true)
      if (!init || !init.success) throw new Error('initDatabase 失败：' + JSON.stringify(init))
      await win.webContents.reload()
      await waitFor(win, '!!window.electronAPI && !!document.querySelector("[data-app-root]")', 30000, 'React 挂载')
      await sleep(1000)

      const probe = await win.webContents.executeJavaScript(`(async () => {
        const base = await window.electronAPI.aiQueryDb('SELECT COUNT(*) AS cnt FROM characters')
        const user = await window.electronAPI.aiQueryDb('SELECT COUNT(*) AS cnt FROM betamemo_tasks')
        const bad = await window.electronAPI.aiQueryDb('SELECT * FROM __missing_table_xyz__')
        const save = await window.electronAPI.aiSaveConversation({
          id: 'ai-db-routing-test',
          title: '双库路由测试',
          messages: [{ role: 'user', content: '你好' }, { role: 'assistant', content: '测试' }],
        })
        const loaded = await window.electronAPI.aiLoadConversations()
        return {
          base: { db: base.db, error: base.error || null, cnt: base.data?.[0]?.cnt },
          user: { db: user.db, error: user.error || null, cnt: user.data?.[0]?.cnt },
          bad: { error: bad.error || null },
          save,
          loaded: Array.isArray(loaded) ? loaded.some(c => c.id === 'ai-db-routing-test') : false,
        }
      })()`, true)

      results.push({ name: 'base-table-routing', pass: probe.base.db === 'base' && !probe.base.error && Number(probe.base.cnt) > 0, detail: probe.base })
      results.push({ name: 'user-table-routing', pass: probe.user.db === 'user' && !probe.user.error && Number(probe.user.cnt) === 0, detail: probe.user })
      results.push({ name: 'missing-table-error', pass: !!probe.bad.error, detail: probe.bad })
      results.push({ name: 'save-conversation', pass: probe.save?.success === true && probe.loaded === true, detail: { save: probe.save, loaded: probe.loaded } })

      const userDbPath = path.join(dataDir, 'user.db')
      results.push({
        name: 'user-db-created',
        pass: fs.existsSync(userDbPath) && fs.statSync(userDbPath).size > 0 && !hadUserDbBefore,
        detail: { hadUserDbBefore, exists: fs.existsSync(userDbPath), bytes: fs.existsSync(userDbPath) ? fs.statSync(userDbPath).size : 0 },
      })

      finish({ ok: results.every(r => r.pass), results }, results.every(r => r.pass) ? 0 : 1)
    } catch (e) {
      finish({ ok: false, error: String(e && e.stack || e), results }, 1)
    }
  })
})

setTimeout(() => finish({ ok: false, error: 'timeout', results }, 2), 180000)
require(path.join(PROJECT_ROOT, 'electron', 'main.js'))
