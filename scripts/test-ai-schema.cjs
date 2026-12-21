#!/usr/bin/env electron
/**
 * AI schema metadata 回归：
 *   ai-get-schema 返回结构化 tables（列 / 外键 / 索引 / 行数）
 *   ai-describe-table 返回 DDL / 样例 / 行数
 *
 * Run: env -u ELECTRON_RUN_AS_NODE electron scripts/test-ai-schema.cjs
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
const { sweepLeftovers, makeCleanup, installCleanupHook } = require('./lib/sandbox.cjs')
sweepLeftovers(['silvermoon-ai-schema-'])

const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'silvermoon-ai-schema-'))
const profileDir = path.join(tmpRoot, 'profile')
const dataDir = path.join(tmpRoot, 'data')
fs.mkdirSync(profileDir, { recursive: true })
fs.mkdirSync(dataDir, { recursive: true })
for (const f of ['silvermoon_terminal.db', 'user.db', 'user.json']) {
  const src = path.join(REAL_DATA, f)
  if (fs.existsSync(src)) fs.copyFileSync(src, path.join(dataDir, f))
}
fs.writeFileSync(path.join(profileDir, 'config.json'),
  JSON.stringify({ dbDir: dataDir, activeBaseDb: 'silvermoon_terminal.db' }, null, 2))
app.setPath('userData', profileDir)
Object.defineProperty(app, 'isPackaged', { value: true, configurable: true })
process.env.SILVERMOON_DISABLE_DEVTOOLS = '1'

let finished = false
const cleanup = makeCleanup(tmpRoot)
installCleanupHook(cleanup)
function finish(payload, code) {
  if (finished) return
  finished = true
  cleanup()
  try { fs.writeSync(1, `\n===AI-SCHEMA===\n${JSON.stringify(payload, null, 2)}\n`) } catch (_) {}
  process.exitCode = code
  setTimeout(() => { try { app.exit(code) } catch (_) { process.exit(code) } }, 150)
}

const wait = ms => new Promise(r => setTimeout(r, ms))
const exec = (win, code) => win.webContents.executeJavaScript(code, true)

async function run(win) {
  // 等数据库和 preload 就绪
  let schema = null
  for (let i = 0; i < 120; i++) {
    try {
      schema = await exec(win, `(async () => await window.electronAPI?.aiGetSchema?.() || null)()`)
      if (schema?.success) break
    } catch (_) {}
    await wait(250)
  }
  if (!schema?.success) return { ok: false, error: schema?.error || 'aiGetSchema 未就绪' }

  const tables = Array.isArray(schema.tables) ? schema.tables : []
  const characters = tables.find((table) => table.name === 'characters')
  const combat = tables.find((table) => table.name === 'combat_lab_loadouts')
  const account = tables.find((table) => table.name === 'genshin_accounts')

  const desc = await exec(win, `(async () => await window.electronAPI.aiDescribeTable('characters') || null)()`)
  const missing = await exec(win, `(async () => await window.electronAPI.aiDescribeTable('definitely_not_a_table') || null)()`)

  const hasUserDb = fs.existsSync(path.join(dataDir, 'user.db'))
  const result = {
    schemaSuccess: schema.success,
    hasUserDb,
    tableCount: schema.tableCount,
    hasSchemaText: typeof schema.schema === 'string' && schema.schema.includes('characters('),
    characters: characters ? {
      columns: characters.columns?.length || 0,
      hasHp90: characters.columns?.some((col) => col.name === 'hp_90') || false,
      hasElementFk: characters.foreignKeys?.some((fk) => fk.from === 'element_id' && fk.table === 'elements') || false,
      rowCount: characters.rowCount,
    } : null,
    combatLabLoadouts: Boolean(combat),
    genshinAccounts: Boolean(account),
    describe: desc ? {
      success: desc.success,
      table: desc.table,
      columns: desc.columns?.length || 0,
      hasDdl: typeof desc.ddl === 'string' && desc.ddl.includes('CREATE TABLE'),
      sampleRows: Array.isArray(desc.sample) ? desc.sample.length : 0,
      rowCounts: desc.rowCounts || null,
      sampleName: desc.sample?.[0]?.name_zh || '',
    } : null,
    missing: missing ? { success: missing.success, error: missing.error } : null,
  }
  result.ok = Boolean(
    result.schemaSuccess && tables.length >= 30 && result.hasSchemaText &&
    result.characters?.columns >= 20 && result.characters?.hasHp90 && result.characters?.hasElementFk &&
    result.combatLabLoadouts && (result.genshinAccounts || !result.hasUserDb) &&
    result.describe?.success && result.describe.hasDdl && result.describe.sampleRows >= 1 &&
    result.missing && result.missing.success === false
  )
  return result
}

let started = false
app.on('browser-window-created', (_event, win) => {
  if (started) return
  win.webContents.once('did-finish-load', async () => {
    if (started) return
    started = true
    try {
      const result = await run(win)
      finish(result, result.ok ? 0 : 1)
    } catch (error) {
      finish({ ok: false, error: error.message, stack: error.stack }, 1)
    }
  })
})

// 启动银月终端主进程（测试脚本本身是 Electron main，必须显式 require）
require(path.join(PROJECT_ROOT, 'electron', 'main.js'))
