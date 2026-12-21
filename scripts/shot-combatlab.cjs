#!/usr/bin/env electron
/**
 * 提瓦特实战分析局 — 冒烟 / 截图。
 *
 * 覆盖：
 *   1. 终端 → 资源库 → 提瓦特实战分析局 能打开
 *   2. 选角色 → 新建配装 → 配装编辑器可见
 *   3. 复制配装 → 实战分析工作台能同时显示 2 套配装
 *   4. 配装写入 user.db（combat_lab_loadouts）
 *
 * Run: env -u ELECTRON_RUN_AS_NODE electron scripts/shot-combatlab.cjs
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
const OUT_DIR = path.join(PROJECT_ROOT, '.combatlab-preview')
fs.mkdirSync(OUT_DIR, { recursive: true })

const { sweepLeftovers, makeCleanup, installCleanupHook } = require('./lib/sandbox.cjs')
sweepLeftovers(['silvermoon-combatlab-'])

const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'silvermoon-combatlab-'))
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
  try { fs.writeSync(1, `\n===COMBATLAB===\n${JSON.stringify(payload, null, 2)}\n`) } catch (_) {}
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
  await wait(1200)
  await exec(win, `location.hash = '#/terminal'`)
  await waitFor(win, `location.hash.includes('/terminal') && !!document.querySelector('[data-desktop-icon]')`, 'terminal page', 20000)
  await wait(400)
  await waitFor(win, `!!document.querySelector('[data-app-id="library"]')`, 'resource library button', 20000)
  await exec(win, `document.querySelector('[data-app-id="library"]').click()`)
  await waitFor(win, `[...document.querySelectorAll('span')].some(el => (el.textContent || '').trim() === '提瓦特实战分析局')`, 'combatlab in library', 15000)
  const opened = await exec(win, `(() => {
    const label = [...document.querySelectorAll('span')].find(el => (el.textContent || '').trim() === '提瓦特实战分析局')
    if (!label) return false
    label.click()
    return true
  })()`)
  await waitFor(win, `!!document.querySelector('[data-combatlab-root]')`, 'combatlab root', 20000)
  await wait(900)
  const initialShot = await shot(win, path.join(OUT_DIR, 'combatlab-initial.png'))

  // 角色网格：点击后顺序必须保持不变，选中态跟着点击项走
  const pickerBefore = await exec(win, `(() => {
    const grid = document.querySelector('[data-combatlab-char-grid]')
    const buttons = [...(grid?.querySelectorAll('button[data-char-id]') || [])]
    const target = buttons[4] || buttons[0]
    return {
      found: !!grid,
      count: buttons.length,
      before: buttons.map(b => b.getAttribute('data-char-id')),
      target: target?.getAttribute('data-char-id') || '',
    }
  })()`)
  if (pickerBefore.target) {
    await exec(win, `document.querySelector('[data-combatlab-char-grid] button[data-char-id="${pickerBefore.target}"]')?.click()`)
    await wait(450)
  }
  const pickerAfter = await exec(win, `(() => {
    const grid = document.querySelector('[data-combatlab-char-grid]')
    const after = [...(grid?.querySelectorAll('button[data-char-id]') || [])].map(b => b.getAttribute('data-char-id'))
    return {
      after,
      active: grid?.querySelector('[data-active="1"]')?.getAttribute('data-char-id') || '',
    }
  })()`)
  const pickerShared = {
    found: pickerBefore.found,
    count: pickerBefore.count,
    sameOrder: JSON.stringify(pickerBefore.before) === JSON.stringify(pickerAfter.after),
    activeMatches: pickerAfter.active === pickerBefore.target,
  }

  // 选一个角色；优先胡桃 / 芙宁娜，选不到就用第一个角色行
  const picked = await exec(win, `(() => {
    const names = ['胡桃', '芙宁娜', '钟离', '雷电将军', '纳西妲']
    const cards = [...document.querySelectorAll('[data-combatlab-char-grid] button[data-char-id]')]
    for (const name of names) {
      const el = cards.find(b => (b.textContent || '').includes(name))
      if (el) { el.click(); return name }
    }
    const first = cards[0]
    if (first) { first.click(); return (first.textContent || '').trim().slice(0, 20) }
    return ''
  })()`)
  await wait(500)

  // 新建配装
  const created = await exec(win, `(() => {
    const btn = [...document.querySelectorAll('[data-combatlab-root] button')].find(b => (b.textContent || '').includes('新建配装'))
    if (!btn) return false
    btn.click()
    return true
  })()`)
  await waitFor(win, `document.body.innerText.includes('角色基础值') && document.body.innerText.includes('面板微调')`, 'build editor', 15000)
  await wait(500)
  const buildShot = await shot(win, path.join(OUT_DIR, 'combatlab-build.png'))

  // 装配一件手动圣遗物，确认编辑器与落库
  const artifactOpened = await exec(win, `(() => {
    const btn = [...document.querySelectorAll('[data-combatlab-root] button')].find(b => (b.textContent || '').trim() === '装配')
    if (!btn) return false
    btn.click()
    return true
  })()`)
  await waitFor(win, `document.body.innerText.includes('装配圣遗物')`, 'artifact editor', 10000)
  const artifactSaved = await exec(win, `(() => {
    const btn = [...document.querySelectorAll('[data-combatlab-root] button')].find(b => (b.textContent || '').includes('保存并装配'))
    if (!btn) return false
    btn.click()
    return true
  })()`)
  await wait(700)
  const artifactCount = await exec(win, `(() => {
    const text = document.querySelector('[data-combatlab-root]')?.innerText || ''
    return { hasOne: text.includes('1/5'), closed: !document.querySelector('[data-artifact-editor]') }
  })()`)

  // 复制配装，确认多套并存
  const duplicated = await exec(win, `(() => {
    const btn = [...document.querySelectorAll('[data-combatlab-root] button')].find(b => (b.textContent || '').includes('复制'))
    if (!btn) return false
    btn.click()
    return true
  })()`)
  await wait(700)

  // 开始分析
  const analysisStarted = await exec(win, `(() => {
    const btn = [...document.querySelectorAll('[data-combatlab-root] button')].find(b => (b.textContent || '').includes('开始分析'))
    if (!btn) return false
    btn.click()
    return true
  })()`)
  await waitFor(win, `!!document.querySelector('[data-combat-analysis-dialog]')`, 'combat analysis workbench', 20000)
  await wait(1500)
  const analysis = await exec(win, `(() => {
    const dialog = document.querySelector('[data-combat-analysis-dialog]')
    const root = document.querySelector('[data-combatlab-root]')
    const winRoot = root?.closest('[data-window-root]')
    const rect = winRoot?.getBoundingClientRect()
    const text = dialog?.innerText || ''
    return {
      hasDialog: !!dialog,
      appVisible: winRoot ? getComputedStyle(winRoot).display !== 'none' : false,
      windowRect: rect ? { left: Math.round(rect.left), top: Math.round(rect.top), width: Math.round(rect.width), height: Math.round(rect.height) } : null,
      inner: { w: window.innerWidth, h: window.innerHeight },
      rootScroll: root ? { clientWidth: root.clientWidth, scrollWidth: root.scrollWidth } : null,
      hasMulti: text.includes('套配装并排') || text.includes('多配装面板对比'),
      damageCards: dialog ? dialog.querySelectorAll('[data-damage-card]').length : 0,
      hasWorldTreeJump: text.includes('去世界树找圣遗物'),
      text: text.slice(0, 400),
    }
  })()`)
  const analysisShot = await shot(win, path.join(OUT_DIR, 'combatlab-analysis.png'))

  // 展开「每词条成长性收益」，把加载局窗口压到 780px，确认权重不会溢出卡片
  const growthOpened = await exec(win, `(() => {
    const summary = [...document.querySelectorAll('[data-combat-analysis-dialog] summary')].find(s => (s.textContent || '').includes('每词条成长性收益'))
    const details = summary?.closest('details')
    if (!details) return false
    details.open = true
    return true
  })()`)
  await wait(600)
  const growthInfo = await exec(win, `(() => {
    const dialog = document.querySelector('[data-combat-analysis-dialog]')
    const details = [...(dialog?.querySelectorAll('details') || [])].find(d => (d.textContent || '').includes('每词条成长性收益'))
    return { open: !!details?.open, rows: details?.querySelectorAll('[data-growth-row]').length || 0, text: (details?.innerText || '').slice(0, 500) }
  })()`)
  const growth = await exec(win, `(() => {
    const root = document.querySelector('[data-combatlab-root]')
    const winRoot = root?.closest('[data-window-root]')
    if (!winRoot) return { resized: false, count: 0, bad: [] }
    const oldWidth = winRoot.style.width
    winRoot.style.width = '780px'
    const rows = [...document.querySelectorAll('[data-growth-row]')]
    const bad = rows.map((row) => {
      const box = row.getBoundingClientRect()
      const weight = row.querySelector('[data-growth-weight]')?.getBoundingClientRect()
      return {
        overflow: row.scrollWidth > row.clientWidth + 1,
        weightOutside: weight ? (weight.right > box.right + 1 || weight.left < box.left - 1) : false,
        width: Math.round(box.width),
        weight: row.querySelector('[data-growth-weight]')?.textContent || '',
      }
    }).filter((row) => row.overflow || row.weightOutside)
    winRoot.style.width = oldWidth
    return { resized: true, count: rows.length, bad: bad.slice(0, 5) }
  })()`)

  await exec(win, `(() => {
    const root = document.querySelector('[data-combatlab-root]')
    const winRoot = root?.closest('[data-window-root]')
    if (winRoot) winRoot.style.width = '780px'
    const details = [...document.querySelectorAll('[data-combat-analysis-dialog] details')].find(d => (d.textContent || '').includes('每词条成长性收益'))
    details?.scrollIntoView({ block: 'center' })
    return true
  })()`)
  await wait(400)
  const growthShot = await shot(win, path.join(OUT_DIR, 'combatlab-growth-narrow.png'))

  // 写入配装权重：独立分析局必须把权重落到当前 loadout.analysis.weights
  const weightApplied = await exec(win, `(() => {
    const button = [...document.querySelectorAll('[data-combat-analysis-dialog] button')].find(b => (b.textContent || '').includes('写入配装权重'))
    if (!button) return { clicked: false, disabled: false, reason: 'missing' }
    if (button.disabled) return { clicked: false, disabled: true, reason: 'disabled' }
    button.click()
    return { clicked: true, disabled: false }
  })()`)
  await wait(800)
  const weightDb = await exec(win, `(async () => {
    const res = await window.electronAPI.combatLabLoadoutsList()
    const rows = (res?.loadouts || []).filter(row => row.data?.analysis?.weights && Object.keys(row.data.analysis.weights).length > 0)
    const first = rows[0]
    return {
      success: res?.success,
      count: rows.length,
      name: first?.name || '',
      keys: first ? Object.keys(first.data.analysis.weights) : [],
      values: first ? first.data.analysis.weights : {},
    }
  })()`)
  await exec(win, `(() => {
    const root = document.querySelector('[data-combatlab-root]')
    const winRoot = root?.closest('[data-window-root]')
    if (winRoot) winRoot.style.width = ''
    return true
  })()`)

  const db = await exec(win, `(async () => {
    const res = await window.electronAPI.combatLabLoadoutsList()
    return { success: res?.success, count: res?.loadouts?.length || 0, names: (res?.loadouts || []).map(l => l.name) }
  })()`)

  const ok = Boolean(
    opened && pickerShared.found && pickerShared.count > 0 && pickerShared.sameOrder && pickerShared.activeMatches &&
    picked && created && artifactOpened && artifactSaved && artifactCount.hasOne &&
    duplicated && analysisStarted && analysis.appVisible && analysis.hasMulti &&
    analysis.damageCards >= 2 && growthOpened && growth.count > 0 && growth.bad.length === 0 &&
    weightApplied.clicked && weightDb.success && weightDb.count > 0 &&
    db.success && db.count >= 2
  )
  return {
    ok,
    pickerShared,
    picked,
    created,
    artifactOpened,
    artifactSaved,
    artifactCount,
    duplicated,
    analysisStarted,
    analysis,
    growthOpened,
    growthInfo,
    growth,
    weightApplied,
    weightDb,
    db,
    shots: [initialShot, buildShot, analysisShot, growthShot],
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
    } catch (e) {
      finish({ ok: false, error: e.message, stack: e.stack }, 1)
    }
  })
})
setTimeout(() => finish({ ok: false, error: 'watchdog 120s' }, 1), 120000)
require(path.join(PROJECT_ROOT, 'electron', 'main.js'))
