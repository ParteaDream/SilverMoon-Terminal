#!/usr/bin/env electron
/**
 * 设置 → 版本信息 → 软件更新 Changelog 视觉 / 契约核验。
 *
 * 1) 版本信息模块里有入口按钮
 * 2) 打开后能看到版本列表、当前版本标记、分类与条目
 * 3) 切换到上一版本后内容跟着换
 *
 * 生产构建 + 隔离数据目录（只复制数据库，不搬图包）。
 * Run: env -u ELECTRON_RUN_AS_NODE electron scripts/shot-software-changelog.cjs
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
const OUT_DIR = path.join(PROJECT_ROOT, '.changelog-preview')
fs.mkdirSync(OUT_DIR, { recursive: true })

const { sweepLeftovers, makeCleanup, installCleanupHook } = require('./lib/sandbox.cjs')
sweepLeftovers(['silvermoon-changelog-'])

const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'silvermoon-changelog-'))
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
  try { fs.writeSync(1, `\n===SOFTWARE-CHANGELOG===\n${JSON.stringify(payload, null, 2)}\n`) } catch (_) {}
  process.exitCode = code
  setTimeout(() => { try { app.exit(code) } catch (_) { process.exit(code) } }, 150)
}

const wait = ms => new Promise(r => setTimeout(r, ms))
const exec = (win, code) => win.webContents.executeJavaScript(code, true)
async function waitFor(win, expr, label, timeoutMs = 45000) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    try { if (await exec(win, expr)) return } catch (_) {}
    await wait(100)
  }
  throw new Error(`timeout waiting for ${label}`)
}
async function shot(win, file) {
  const img = await win.webContents.capturePage()
  fs.writeFileSync(file, img.toPNG())
  return path.basename(file)
}

const PROBE = `(() => {
  const root = document.querySelector('[data-software-changelog-root]')
  if (!root) return { error: 'no-root' }
  const versions = [...root.querySelectorAll('[data-changelog-version]')].map(b => ({
    label: b.getAttribute('data-changelog-version'),
    current: b.getAttribute('data-changelog-current') === '1',
    text: (b.textContent || '').trim().replace(/\\s+/g, ' '),
  }))
  const content = root.querySelector('[data-changelog-content]')
  const sections = [...content.querySelectorAll('section')].map(s => ({
    title: (s.querySelector('div')?.textContent || '').trim(),
    items: s.querySelectorAll('li').length,
  }))
  return {
    versions,
    currentCount: versions.filter(v => v.current).length,
    selected: content.getAttribute('data-changelog-content'),
    heading: (content.querySelector('h3')?.textContent || '').trim(),
    itemCount: content.querySelectorAll('li').length,
    sections,
  }
})()`

async function run(win) {
  await waitFor(win, `!!document.querySelector('main')`, 'app shell')
  await wait(1200)
  await exec(win, `location.hash = '#/settings?module=version'`)
  await waitFor(win, `document.body.innerText.includes('软件更新 Changelog')`, 'settings version module', 20000)
  await wait(500)

  const entry = await exec(win, `(() => {
    const btn = [...document.querySelectorAll('button')].find(b => (b.textContent || '').includes('软件更新 Changelog'))
    if (!btn) return { found: false }
    const r = btn.getBoundingClientRect()
    btn.click()
    return { found: true, x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) }
  })()`)
  await waitFor(win, `!!document.querySelector('[data-software-changelog-root]')`, 'software changelog modal', 15000)
  await wait(700)
  const current = await exec(win, PROBE)
  const topShot = await shot(win, path.join(OUT_DIR, 'software-changelog-top.png'))

  // 版本栏必须能滚到最早版本：验证内容高度超过视口、滚到底后 1.0.0 完整可见
  const rail = await exec(win, `(() => {
    const el = document.querySelector('[data-changelog-rail]')
    if (!el) return { found: false }
    const scrollHeight = el.scrollHeight
    const clientHeight = el.clientHeight
    el.scrollTop = el.scrollHeight
    const buttons = [...el.querySelectorAll('[data-changelog-version]')]
    const last = buttons[buttons.length - 1]
    if (!last) return { found: true, scrollHeight, clientHeight, scrollable: false, lastVisible: false }
    const box = el.getBoundingClientRect()
    const lastBox = last.getBoundingClientRect()
    return {
      found: true,
      scrollHeight,
      clientHeight,
      scrollTop: el.scrollTop,
      scrollable: scrollHeight > clientHeight + 1,
      lastLabel: last.getAttribute('data-changelog-version'),
      lastVisible: lastBox.bottom <= box.bottom + 1 && lastBox.top >= box.top - 1,
    }
  })()`)
  await wait(350)
  const railShot = await shot(win, path.join(OUT_DIR, 'software-changelog-rail-bottom.png'))

  // 滚到分类区域，截一张内容图
  await exec(win, `(() => { const c = document.querySelector('[data-changelog-content]'); if (c) c.scrollTop = 220 })()`)
  await wait(350)
  const midShot = await shot(win, path.join(OUT_DIR, 'software-changelog-content.png'))

  // 切换到上一版本（2.2.0-beta）
  const switched = await exec(win, `(async () => {
    const sleep = ms => new Promise(r => setTimeout(r, ms))
    const btn = [...document.querySelectorAll('[data-changelog-version]')].find(b => b.getAttribute('data-changelog-version') === '2.2.0-beta')
    if (!btn) return { found: false }
    btn.click()
    await sleep(450)
    const c = document.querySelector('[data-changelog-content]')
    return { found: true, selected: c?.getAttribute('data-changelog-content'), heading: (c?.querySelector('h3')?.textContent || '').trim(), items: c?.querySelectorAll('li').length || 0 }
  })()`)
  await wait(250)
  const oldShot = await shot(win, path.join(OUT_DIR, 'software-changelog-2.2.0-beta.png'))

  // Esc 关闭，确认弹层卸载
  await exec(win, `window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`)
  await wait(400)
  const closed = await exec(win, `!document.querySelector('[data-software-changelog-root]')`)

  const ok = Boolean(
    entry.found &&
    current.versions.length >= 20 &&
    current.currentCount === 1 &&
    rail.found &&
    rail.scrollable &&
    rail.lastVisible &&
    switched.found &&
    closed
  )
  return {
    ok,
    entry,
    current,
    rail,
    switched,
    closed,
    shots: [topShot, railShot, midShot, oldShot],
  }
}

let started = false
app.on('browser-window-created', (_e, win) => {
  if (started) return
  win.webContents.once('did-finish-load', async () => {
    if (started) return
    started = true
    try {
      const result = await run(win)
      finish(result, result.ok ? 0 : 1)
    } catch (e) { finish({ ok: false, error: e.message }, 1) }
  })
})
setTimeout(() => finish({ ok: false, error: 'watchdog 90s' }, 1), 90000)
require(path.join(PROJECT_ROOT, 'electron', 'main.js'))
