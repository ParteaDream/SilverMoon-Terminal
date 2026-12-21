#!/usr/bin/env electron
/**
 * AI 数据库导览 UI 冒烟：
 *   终端 → 资源库 → AI → 库导览 → 检查领域路由 / schema 工具名 / 表目录
 *
 * Run: env -u ELECTRON_RUN_AS_NODE electron scripts/shot-ai-guide.cjs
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
const OUT_DIR = path.join(PROJECT_ROOT, '.ai-preview')
fs.mkdirSync(OUT_DIR, { recursive: true })

const { sweepLeftovers, makeCleanup, installCleanupHook } = require('./lib/sandbox.cjs')
sweepLeftovers(['silvermoon-ai-guide-'])
const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'silvermoon-ai-guide-'))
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
  try { fs.writeSync(1, `\n===AI-GUIDE===\n${JSON.stringify(payload, null, 2)}\n`) } catch (_) {}
  process.exitCode = code
  setTimeout(() => { try { app.exit(code) } catch (_) { process.exit(code) } }, 150)
}

const wait = ms => new Promise(r => setTimeout(r, ms))
const exec = (win, code) => win.webContents.executeJavaScript(code, true)
async function waitFor(win, expression, label, timeoutMs = 45000) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    try { if (await exec(win, expression)) return } catch (_) {}
    await wait(120)
  }
  throw new Error(`timeout waiting for ${label}`)
}
async function shot(win, file) {
  const img = await win.webContents.capturePage()
  fs.writeFileSync(file, img.toPNG())
  return path.basename(file)
}

async function run(win) {
  await waitFor(win, `!!document.querySelector('main')`, 'app shell')
  await wait(1000)
  await exec(win, `location.hash = '#/terminal'`)
  await waitFor(win, `location.hash.includes('/terminal') && !!document.querySelector('[data-desktop-icon]')`, 'terminal page', 20000)
  await waitFor(win, `!!document.querySelector('[data-app-id="ai"]')`, 'AI dock icon', 20000)
  const opened = await exec(win, `(() => {
    const button = document.querySelector('[data-app-id="ai"]')
    if (!button) return false
    button.click()
    return true
  })()`)
  await waitFor(win, `document.body.innerText.includes('库导览')`, 'AI tool header', 20000)
  await wait(1600)
  const modeToggle = await exec(win, `(() => {
    const group = document.querySelector('[aria-label="回答模式"]')
    if (!group) return { found: false }
    const buttons = [...group.querySelectorAll('button')]
    return {
      found: true,
      labels: buttons.map(b => (b.textContent || '').trim()),
      quickPressed: buttons[0]?.getAttribute('aria-pressed') || '',
      deepPressed: buttons[1]?.getAttribute('aria-pressed') || '',
    }
  })()`)
  await exec(win, `(() => {
    const group = document.querySelector('[aria-label="回答模式"]')
    const deep = [...(group?.querySelectorAll('button') || [])].find(b => (b.textContent || '').includes('深度'))
    deep?.click()
  })()`)
  await wait(500)
  const modePersisted = await exec(win, `(async () => {
    const res = await window.electronAPI.getUserConfig()
    return res?.config?.aiSettings?.mode || ''
  })()`)
  await exec(win, `(() => {
    const group = document.querySelector('[aria-label="回答模式"]')
    const quick = [...(group?.querySelectorAll('button') || [])].find(b => (b.textContent || '').includes('快速'))
    quick?.click()
  })()`)
  const guideClicked = await exec(win, `(() => {
    const button = [...document.querySelectorAll('button')].find(btn => (btn.textContent || '').includes('库导览'))
    if (!button) return false
    button.click()
    return true
  })()`)
  await waitFor(win, `document.body.innerText.includes('AI 数据库导览')`, 'database guide view', 15000)
  await wait(500)
  const guide = await exec(win, `(() => {
    const text = document.body.innerText || ''
    return {
      hasTitle: text.includes('AI 数据库导览'),
      hasRouting: text.includes('领域路由'),
      hasTableCatalog: text.includes('表目录'),
      hasSearchTool: text.includes('search_database_schema'),
      hasDescribeTool: text.includes('describe_database_table'),
      hasCharacterSection: text.includes('角色与养成'),
      hasWorldTreeSection: text.includes('世界树'),
      hasCoverage: /覆盖 \\d+ 张表/.test(text),
      text: text.slice(0, 600),
    }
  })()`)
  const guideShot = await shot(win, path.join(OUT_DIR, 'ai-database-guide.png'))
  const ok = Boolean(opened && modeToggle.found && modePersisted === 'deep' && guideClicked && guide.hasTitle && guide.hasRouting && guide.hasTableCatalog &&
    guide.hasSearchTool && guide.hasDescribeTool && guide.hasCharacterSection && guide.hasWorldTreeSection && guide.hasCoverage)
  return { ok, opened, modeToggle, modePersisted, guideClicked, guide, shots: [guideShot] }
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

require(path.join(PROJECT_ROOT, 'electron', 'main.js'))
