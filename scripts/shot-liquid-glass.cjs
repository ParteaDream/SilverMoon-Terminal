#!/usr/bin/env electron
/**
 * 全局界面液态玻璃 · 视觉核验
 *
 * 打开真实主进程（隔离 profile + APFS 克隆图包），逐页截图：
 *   · 角色画廊 / 背包列表（页面卡片玻璃）
 *   · 设置 → 外观（统一切换入口 + 实时预览）
 *   · 终端桌面（OS 玻璃不受影响）
 *   · 关闭界面玻璃后的对照图
 * 同时探测 <html data-ui-glass>、侧栏 / 卡片计算样式、终端开关同步。
 *
 * Run: env -u ELECTRON_RUN_AS_NODE electron scripts/shot-liquid-glass.cjs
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
const OUT_DIR = path.join(PROJECT_ROOT, '.glass-preview', 'ui-v1')
fs.mkdirSync(OUT_DIR, { recursive: true })

const { cloneTree, sweepLeftovers, makeCleanup, installCleanupHook, guardSandboxSize, volumeFreeBytes } =
  require('./lib/sandbox.cjs')
sweepLeftovers(['silvermoon-uiglass-'])
const freeBeforeClone = volumeFreeBytes(os.tmpdir())

const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'silvermoon-uiglass-'))
const profileDir = path.join(tmpRoot, 'profile')
const dataDir = path.join(tmpRoot, 'data')
fs.mkdirSync(profileDir, { recursive: true })
fs.mkdirSync(dataDir, { recursive: true })
for (const f of ['silvermoon_terminal.db', 'user.db', 'user.json']) {
  const src = path.join(REAL_DATA, f)
  if (fs.existsSync(src)) fs.copyFileSync(src, path.join(dataDir, f))
}
// 截图必须可重复：把三套玻璃强制打开（真实 user.json 可能被用户手动关掉）
try {
  const userJsonPath = path.join(dataDir, 'user.json')
  const cfg = fs.existsSync(userJsonPath) ? JSON.parse(fs.readFileSync(userJsonPath, 'utf8')) : {}
  const now = Date.now()
  const ui = cfg.uiGlass && typeof cfg.uiGlass === 'object' ? cfg.uiGlass : {}
  cfg.uiGlass = { v: 1, transparency: 58, colored: true, grain: true, dispersion: true, ...ui, enabled: true, updatedAt: now }
  const term = cfg.terminalGlass && typeof cfg.terminalGlass === 'object' ? cfg.terminalGlass : {}
  cfg.terminalGlass = { v: 3, transparency: 58, colored: true, ...term, enabled: true, updatedAt: now }
  const ae = cfg.appearanceEffects && typeof cfg.appearanceEffects === 'object' ? cfg.appearanceEffects : {}
  cfg.appearanceEffects = {
    ...ae,
    v: 2,
    glass: { bar: true, dispersion: true, ...(ae.glass || {}), enabled: true },
    cardOpen: { mode: 'natural', ...(ae.cardOpen || {}), enabled: true },
    updatedAt: now,
  }
  fs.writeFileSync(userJsonPath, JSON.stringify(cfg, null, 2))
} catch (e) {
  fs.writeSync(2, `[shot-liquid-glass] 强制开启玻璃失败（继续用原配置）：${e.message}\n`)
}
for (const entry of fs.readdirSync(REAL_DATA)) {
  if (!entry.startsWith('images-')) continue
  const src = path.join(REAL_DATA, entry)
  if (!fs.statSync(src).isDirectory()) continue
  cloneTree(src, path.join(dataDir, entry))
}
fs.writeFileSync(path.join(profileDir, 'config.json'),
  JSON.stringify({ dbDir: dataDir, activeBaseDb: 'silvermoon_terminal.db' }, null, 2))
guardSandboxSize(tmpRoot, { freeBefore: freeBeforeClone, label: 'shot-liquid-glass.cjs' })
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
  try { fs.writeSync(1, `\n===LIQUID-GLASS===\n${JSON.stringify(payload, null, 2)}\n`) } catch (_) {}
  process.exitCode = code
  setTimeout(() => { try { app.exit(code) } catch (_) { process.exit(code) } }, 150)
}

const wait = ms => new Promise(r => setTimeout(r, ms))
const exec = (win, code) => win.webContents.executeJavaScript(code, true)
async function waitFor(win, expr, label, timeoutMs = 40000) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    try { if (await exec(win, expr)) return true } catch (_) {}
    await wait(100)
  }
  throw new Error(`timeout waiting for ${label}`)
}
async function shot(win, name) {
  const img = await win.webContents.capturePage()
  const file = path.join(OUT_DIR, name)
  fs.writeFileSync(file, img.toPNG())
  return path.relative(PROJECT_ROOT, file)
}
async function go(win, hash, ready = `!!document.querySelector('main h1, [data-page-host] h1')`) {
  await exec(win, `location.hash = ${JSON.stringify(hash)}`)
  await wait(300)
  await waitFor(win, ready, hash)
  await wait(1400)
}

const STYLE_PROBE = `(() => {
  const root = document.documentElement
  const aside = document.querySelector('[data-ui-glass-sidebar]')
  const card = document.querySelector('[data-glass-settings-card]')
  const cs = el => el ? getComputedStyle(el) : null
  const a = cs(aside)
  const c = cs(card)
  const ambient = document.querySelector('.ui-glass-ambient')
  return {
    attrs: {
      uiGlass: root.getAttribute('data-ui-glass'),
      colored: root.getAttribute('data-ui-glass-colored'),
      grain: root.getAttribute('data-ui-glass-grain'),
      disp: root.getAttribute('data-ui-glass-disp'),
      osGlass: root.getAttribute('data-os-glass'),
    },
    tokens: {
      panelAlpha: root.style.getPropertyValue('--ui-glass-panel-alpha'),
      chromeAlpha: root.style.getPropertyValue('--ui-glass-chrome-alpha'),
      blur: root.style.getPropertyValue('--ui-glass-blur'),
      tint: root.style.getPropertyValue('--ui-glass-tint'),
    },
    ambient: ambient ? { display: getComputedStyle(ambient).display, opacity: getComputedStyle(ambient).opacity } : null,
    sidebar: a ? {
      background: a.backgroundColor,
      backdropFilter: a.backdropFilter || a.webkitBackdropFilter,
      borderRight: a.borderRightColor,
    } : null,
    card: c ? {
      tag: card.tagName,
      background: c.backgroundColor,
      backgroundImage: c.backgroundImage.slice(0, 180),
      boxShadow: c.boxShadow.slice(0, 180),
    } : null,
    hasUiGlassPanelTitle: !!document.querySelector('[data-glass-section-title="ui"]'),
    hasTerminalGlassTitle: !!document.querySelector('[data-glass-section-title="terminal"]'),
    hasCharacterGlassTitle: !!document.querySelector('[data-glass-section-title="character"]'),
    glassOpen: [...document.querySelectorAll('[data-glass-section] .glass-acc')].map(el => el.getAttribute('data-open')),
  }
})()`

const clickSwitch = label => `(() => {
  const b = document.querySelector('button[role="switch"][aria-label=${JSON.stringify(label)}]')
  if (!b) return false
  b.click()
  return true
})()`

async function run(win) {
  const report = { shots: [], steps: [] }
  await waitFor(win, `!!document.querySelector('#root')`, 'react root')
  await waitFor(win, `!!document.querySelector('aside')`, 'sidebar')
  await wait(2200)

  // ── 1. 角色画廊 ──
  await go(win, '#/characters')
  report.steps.push({ step: 'characters-style', ...(await exec(win, STYLE_PROBE)) })
  report.shots.push(await shot(win, '1-characters-glass.png'))

  // ── 2. 背包（两栏 + 详情栏）──
  await go(win, '#/materials')
  await wait(1200)
  report.shots.push(await shot(win, '2-materials-glass.png'))

  // ── 2b. 编辑弹窗（玻璃对话框 + 玻璃输入框）──
  await exec(win, `(() => {
    const b = [...document.querySelectorAll('button')].find(x => x.innerText.trim() === '添加')
    if (b) { b.click(); return true }
    return false
  })()`)
  await wait(800)
  report.shots.push(await shot(win, '2b-edit-dialog.png'))
  await exec(win, `(() => {
    const b = document.querySelector('button[aria-label="关闭"]')
    if (b) { b.click(); return true }
    return false
  })()`)
  await wait(500)

  // ── 2c. 全局搜索（Spotlight 玻璃面板）──
  await exec(win, `(() => {
    const b = document.querySelector('[data-ui-glass-sidebar] button')
    if (b) { b.click(); return true }
    return false
  })()`)
  await wait(900)
  report.shots.push(await shot(win, '2c-global-search.png'))
  await exec(win, `(() => {
    const bg = document.querySelector('[data-search-backdrop]')
    if (!bg) return false
    bg.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }))
    return true
  })()`)
  await wait(500)

  // ── 3. 设置 → 外观：液态玻璃入口 ──
  await go(win, '#/settings?module=appearance')
  report.steps.push({ step: 'settings-style', ...(await exec(win, STYLE_PROBE)) })
  await exec(win, `(() => {
    const h = [...document.querySelectorAll('h3')].find(x => x.innerText.includes('液态玻璃'))
    if (h) h.scrollIntoView({ block: 'start' })
    return true
  })()`)
  await wait(700)
  report.shots.push(await shot(win, '3-settings-glass-collapsed.png'))

  // 展开第一组（界面玻璃），看参数区
  const expandedUi = await exec(win, `(() => {
    const b = document.querySelector('[data-glass-acc-toggle="ui"]')
    if (!b) return false
    b.click()
    return true
  })()`)
  await wait(500)
  report.steps.push({ step: 'expanded-ui', expandedUi, ...(await exec(win, STYLE_PROBE)) })
  report.shots.push(await shot(win, '3-settings-appearance-glass.png'))

  // ── 3b. 换几个主题，确认极光 / 玻璃会跟着主题走 ──
  for (const label of ['翡翠绿', '紫晶', '原初色彩']) {
    const ok = await exec(win, `(() => {
      const b = [...document.querySelectorAll('button')].find(x => x.innerText.trim().startsWith(${JSON.stringify(label)}))
      if (!b) return false
      b.click()
      return true
    })()`)
    if (ok) {
      await wait(700)
      report.shots.push(await shot(win, `3-theme-${label}.png`))
    }
  }
  report.steps.push({ step: 'themes', labels: ['翡翠绿', '紫晶', '原初色彩'] })

  // ── 3c. 有色玻璃关闭：中性玻璃对照 ──
  const neutralToggle = await exec(win, clickSwitch('开启界面有色玻璃'))
  await wait(600)
  report.shots.push(await shot(win, '3-ui-neutral.png'))
  await exec(win, clickSwitch('开启界面有色玻璃'))
  await wait(400)
  report.steps.push({ step: 'neutral-toggle', neutralToggle })

  // ── 3d. 折叠手风琴：终端 / 角色卡分组的内容体 ──
  const expand = (scope) => exec(win, `(() => {
    const b = document.querySelector('[data-glass-acc-toggle="${scope}"]')
    if (!b) return false
    b.click()
    return true
  })()`)
  await expand('terminal')
  await wait(500)
  report.shots.push(await shot(win, '4-settings-terminal-expanded.png'))
  await expand('character')
  await wait(500)
  report.shots.push(await shot(win, '4b-settings-character-expanded.png'))
  // 回到界面分组，后面关玻璃的对照图需要它展开
  await expand('ui')
  await wait(450)

  // ── 4. 终端开关与设置开关同步：在设置里关掉终端玻璃 ──
  const terminalBefore = await exec(win, `document.documentElement.getAttribute('data-os-glass')`)
  const clickedTerminal = await exec(win, clickSwitch('开启终端液态玻璃'))
  await wait(500)
  const terminalAfter = await exec(win, `document.documentElement.getAttribute('data-os-glass')`)
  report.steps.push({ step: 'terminal-sync', terminalBefore, clickedTerminal, terminalAfter })

  // ── 5. 关闭界面玻璃 → 对照图 ──
  const clickedUi = await exec(win, clickSwitch('开启界面液态玻璃'))
  await wait(700)
  report.steps.push({ step: 'ui-off', clickedUi, ...(await exec(win, STYLE_PROBE)) })
  await exec(win, `(() => {
    const h = [...document.querySelectorAll('h3')].find(x => x.innerText.includes('液态玻璃'))
    if (h) h.scrollIntoView({ block: 'start' })
    return true
  })()`)
  await wait(600)
  report.shots.push(await shot(win, '5-settings-glass-off.png'))

  // ── 6. 恢复开关，去终端桌面 ──
  await exec(win, clickSwitch('开启界面液态玻璃'))
  await wait(300)
  await exec(win, clickSwitch('开启终端液态玻璃'))
  await wait(700)
  report.steps.push({ step: 'restored', ...(await exec(win, STYLE_PROBE)) })

  await go(win, '#/terminal', `!!document.querySelector('.os-glass-desktop')`)
  await wait(1200)
  report.shots.push(await shot(win, '6-terminal-glass.png'))

  // ── 7. 回到角色页看正午观感 ──
  await go(win, '#/characters')
  report.shots.push(await shot(win, '7-characters-final.png'))

  return report
}

const errors = []
let started = false
app.on('browser-window-created', (_e, win) => {
  win.webContents.on('console-message', (_ev, level, message) => {
    if (level >= 2) errors.push(String(message).slice(0, 300))
  })
  if (started) return
  win.webContents.once('did-finish-load', async () => {
    if (started) return
    started = true
    try {
      win.setSize(1440, 960)
      win.show()
      await wait(800)
      const report = await run(win)
      report.errors = errors.slice(0, 30)
      report.ok = report.steps.some(s => s.step === 'settings-style'
        && s.attrs?.uiGlass === 'on'
        && s.sidebar?.background?.includes('rgba')
        && s.card?.backgroundImage?.includes('data:image/svg'))
      finish(report, report.ok ? 0 : 1)
    } catch (e) {
      try { await shot(win, 'error.png') } catch (_) {}
      let dbg = null
      try { dbg = await exec(win, 'document.body.innerText.slice(-800)') } catch (_) {}
      finish({ ok: false, error: String((e && e.stack) || e), errors: errors.slice(0, 30), dbg }, 1)
    }
  })
})

app.whenReady().then(() => {
  try {
    const cfg = JSON.parse(fs.readFileSync(path.join(app.getPath('userData'), 'config.json'), 'utf8'))
    const ok = path.resolve(cfg.dbDir) === path.resolve(dataDir)
    fs.writeSync(1, `\n===ISOLATION=== userData=${app.getPath('userData')} dbDir=${cfg.dbDir} ok=${ok}\n`)
    if (!ok) finish({ ok: false, error: 'profile isolation failed: ' + cfg.dbDir }, 1)
  } catch (e) {
    finish({ ok: false, error: 'profile isolation check failed: ' + e.message }, 1)
  }
})
setTimeout(() => finish({ ok: false, error: 'watchdog 420s' }, 1), 420000)
require(path.join(PROJECT_ROOT, 'electron', 'main.js'))
