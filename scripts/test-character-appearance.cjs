#!/usr/bin/env electron
/*
 * 角色板块「外观」回归：液态玻璃 / 卡片打开动画 / 默认视图（幽境危战）
 *
 * 这两项已从「设置 → 测试功能」转正到「设置 → 外观」：
 *   · 液态玻璃：默认开启，固定标准观感；信息条玻璃 / 色散描边两个开关
 *   · 卡片打开动画：默认关闭；模式默认自然模式
 * 幽境危战默认视图（卡片 / 缩略图 / 索引）也在外观的默认视图模式里。
 *
 * Run: npm run test:appearance
 */
const { app } = require('electron')
const fs = require('fs')
const path = require('path')

app.commandLine.appendSwitch('no-sandbox')
app.commandLine.appendSwitch('disable-gpu')
app.commandLine.appendSwitch('disable-gpu-sandbox')
app.disableHardwareAcceleration()

const PROJECT_ROOT = path.resolve(__dirname, '..')
const RUN_ROOT = path.join(PROJECT_ROOT, '.glass-preview', 'run')
const OUT_DIR = path.join(PROJECT_ROOT, '.glass-preview')
const profileDir = path.join(RUN_ROOT, 'profile')
const dataDir = path.join(RUN_ROOT, 'data')
const DB = path.join(dataDir, 'silvermoon_terminal.db')
if (!fs.existsSync(DB)) {
  fs.writeSync(2, `缺少可复用测试数据：${DB}\n先准备 .glass-preview/run 测试数据目录。\n`)
  process.exit(2)
}
fs.mkdirSync(profileDir, { recursive: true })
fs.mkdirSync(OUT_DIR, { recursive: true })
// 每轮从默认外观起步：清掉上一轮可能写进 user.json 的配置
try {
  const userJson = path.join(dataDir, 'user.json')
  if (fs.existsSync(userJson)) {
    const cfg = JSON.parse(fs.readFileSync(userJson, 'utf8'))
    delete cfg.appearanceEffects
    delete cfg.defaultViewMode
    fs.writeFileSync(userJson, JSON.stringify(cfg, null, 2))
  }
} catch (_) {}
fs.writeFileSync(path.join(profileDir, 'config.json'),
  JSON.stringify({ dbDir: dataDir, activeBaseDb: 'silvermoon_terminal.db' }, null, 2))
app.setPath('userData', profileDir)
Object.defineProperty(app, 'isPackaged', { value: true, configurable: true })
process.env.SILVERMOON_DISABLE_DEVTOOLS = '1'

const wait = ms => new Promise(r => setTimeout(r, ms))
const exec = (win, code) => win.webContents.executeJavaScript(code, true)
async function waitFor(win, expr, label, timeoutMs = 30000) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    try { if (await exec(win, expr)) return true } catch (_) {}
    await wait(80)
  }
  throw new Error(`timeout waiting for ${label}`)
}
async function shot(win, name) {
  const img = await win.webContents.capturePage()
  fs.writeFileSync(path.join(OUT_DIR, name), img.toPNG())
}

const DEFAULT_APPEARANCE = {
  v: 2,
  glass: { enabled: true, bar: true, dispersion: true },
  cardOpen: { enabled: true, mode: 'natural' },
}

async function setAppearance(win, partial) {
  const next = {
    ...DEFAULT_APPEARANCE,
    ...(partial || {}),
    glass: { ...DEFAULT_APPEARANCE.glass, ...(partial?.glass || {}) },
    cardOpen: { ...DEFAULT_APPEARANCE.cardOpen, ...(partial?.cardOpen || {}) },
    updatedAt: Date.now(),
  }
  await exec(win, `localStorage.setItem('appearance_effects', JSON.stringify(${JSON.stringify(next)}))`)
  return next
}

async function reload(win) {
  await exec(win, `location.reload()`)
  await waitFor(win, `!!document.querySelector('main') && !!document.querySelector('aside')`, 'reload')
  await wait(800)
}

async function goCharacters(win) {
  await exec(win, `location.hash = '#/characters'`)
  await waitFor(win, `document.querySelectorAll('[data-item-id]').length > 0`, 'characters page')
  await wait(900)
  // 默认视图可能是表格；画廊才有玻璃
  if (!(await exec(win, `!!document.querySelector('.lg-grid')`))) {
    await exec(win, `(() => { const b = [...document.querySelectorAll('button')].find(x => x.title === '画廊视图'); if (b) b.click(); return !!b })()`)
    await wait(700)
  }
}

async function goAppearance(win) {
  await exec(win, `location.hash = '#/settings'`)
  await waitFor(win, `!!document.querySelector('aside')`, 'settings page')
  await wait(500)
  await exec(win, `(() => {
    const b = [...document.querySelectorAll('aside button')].find(x => x.textContent.trim().startsWith('外观'))
    if (b) b.click()
    return !!b
  })()`)
  await waitFor(win, `!!document.querySelector('button[role="switch"][aria-label="开启角色卡液态玻璃"]')`, 'appearance module')
  await wait(500)
}

async function goChallenges(win) {
  await exec(win, `location.hash = '#/challenges'`)
  await waitFor(win, `!!document.querySelector('button[aria-label="卡片视图"]') || !!document.querySelector('button[aria-label="缩略图视图"]')`, 'challenges page')
  await wait(900)
}

const PROBE_GLASS = `(() => {
  const grid = document.querySelector('.lg-grid')
  const card = document.querySelector('.lg-card')
  const cs = card ? getComputedStyle(card) : null
  return {
    cards: document.querySelectorAll('[data-item-id]').length,
    glassCards: document.querySelectorAll('.lg-card').length,
    hasGrid: !!grid,
    filters: card ? (cs.backdropFilter || cs.webkitBackdropFilter) : null,
    disp: card ? card.getAttribute('data-lg-disp') : null,
    bars: document.querySelectorAll('.lg-card .lg-bar').length,
    hasFrostOverlay: !!document.querySelector('.lg-art-frost'),
  }
})()`

async function run(win) {
  const checks = []
  const add = (id, ok, detail) => checks.push({ id, ok: !!ok, detail })

  await setAppearance(win, {})
  await exec(win, `localStorage.removeItem('default_view_mode'); localStorage.removeItem('perilous_view')`)
  await reload(win)
  await goCharacters(win)

  // ── 1. 默认开启：卡片挂玻璃但没有滤镜 ──
  const glass = await exec(win, PROBE_GLASS)
  add('A1-液态玻璃默认开启、卡片无 backdrop-filter / 无霜层',
    glass.glassCards > 0 && glass.hasGrid && glass.filters === 'none' && !glass.hasFrostOverlay,
    glass)
  await shot(win, 'appearance-characters-glass.png')

  // ── 2. 设置 → 外观：两个面板 + 默认值 ──
  await goAppearance(win)
  const panel = await exec(win, `(() => {
    const glassSwitch = document.querySelector('button[role="switch"][aria-label="开启角色卡液态玻璃"]')
    const openSwitch = document.querySelector('button[role="switch"][aria-label="开启卡片打开动画"]')
    const modeButtons = [...document.querySelectorAll('button[aria-pressed]')]
      .filter(b => ['自然模式', '开屏动画模式'].some(t => b.textContent.includes(t)))
    const sideTexts = [...document.querySelectorAll('aside button')].map(b => b.textContent.trim())
    const perilousButtons = [...document.querySelectorAll('button[aria-pressed]')]
      .filter(b => ['卡片', '缩略图', '索引'].includes(b.textContent.trim()))
    const perilousBtn = perilousButtons.find(b => b.textContent.trim() === '卡片')
    return {
      glassSwitch: glassSwitch ? glassSwitch.getAttribute('aria-checked') : null,
      openSwitch: openSwitch ? openSwitch.getAttribute('aria-checked') : null,
      hasTransparencyControl: !!document.querySelector('#character-glass-transparency'),
      hasFrostOverlay: !!document.querySelector('.lg-art-frost'),
      glassPreview: !!document.querySelector('.lg-grid .lg-card'),
      modes: modeButtons.map(b => ({ text: b.textContent.trim(), pressed: b.getAttribute('aria-pressed') })),
      hasTestModule: sideTexts.some(t => t === '测试功能'),
      hasPerilous: [...document.querySelectorAll('*')].some(el => el.children.length === 0 && el.textContent.trim() === '幽境危战'),
      perilousPressed: perilousBtn ? perilousBtn.getAttribute('aria-pressed') : null,
    }
  })()`)
  add('A2-设置侧栏不再有「测试功能」', !panel.hasTestModule, { hasTestModule: panel.hasTestModule })
  add('A3-液态玻璃面板：默认开、有预览、没有通透性滑杆',
    panel.glassSwitch === 'true' && panel.glassPreview
      && panel.hasTransparencyControl === false && panel.hasFrostOverlay === false, panel)
  add('A4-打开动画面板：默认开、默认自然模式',
    panel.openSwitch === 'true' && panel.modes.some(m => m.text.includes('自然模式') && m.pressed === 'true'), panel)
  add('A5-默认视图模式含幽境危战且默认卡片',
    panel.hasPerilous && panel.perilousPressed === 'true', panel)
  await exec(win, `document.querySelector('.lg-grid')?.scrollIntoView({ block: 'center' })`)
  await wait(500)
  await shot(win, 'appearance-settings.png')
  await exec(win, `[...document.querySelectorAll('*')].find(el => el.children.length === 0 && el.textContent.trim() === '幽境危战')?.scrollIntoView({ block: 'center' })`)
  await wait(500)
  await shot(win, 'appearance-settings-default-views.png')

  add('A6-通透性调节与霜层已从界面/卡片移除',
    panel.hasTransparencyControl === false && panel.hasFrostOverlay === false, panel)

  // ── 4. 关掉液态玻璃：卡片回到无玻璃形态 ──
  await goAppearance(win)
  await exec(win, `document.querySelector('button[role="switch"][aria-label="开启角色卡液态玻璃"]').click()`)
  await wait(500)
  await goCharacters(win)
  const glassOff = await exec(win, PROBE_GLASS)
  add('A7-关闭液态玻璃后卡片不再挂 .lg-card', glassOff.glassCards === 0 && !glassOff.hasGrid, glassOff)

  // ── 5. 幽境危战默认视图：缩略图 ──
  await goAppearance(win)
  const setThumb = await exec(win, `(() => {
    const label = [...document.querySelectorAll('*')].find(el => el.children.length === 0 && el.textContent.trim() === '幽境危战')
    const row = label && label.closest('.bg-surface-800\\\\/40')
    if (!row) return false
    const b = [...row.querySelectorAll('button')].find(x => x.textContent.trim() === '缩略图')
    if (!b) return false
    b.click()
    return true
  })()`)
  await wait(400)
  // 从侧栏重新进入挑战页（默认视图只在「非返回」入口生效）
  await exec(win, `location.hash = '#/characters'`)
  await wait(400)
  await goChallenges(win)
  const thumb = await exec(win, `(() => {
    const b = document.querySelector('button[aria-label="缩略图视图"]')
    return b ? b.getAttribute('aria-pressed') : null
  })()`)
  add('A8-幽境危战默认视图=缩略图', setThumb && thumb === 'true', { setThumb, thumb })

  // ── 6. 卡片打开动画：默认开启 → 自然模式缩放层出现 ──
  await goCharacters(win)
  const openAnim = await exec(win, `(async () => {
    const card = document.querySelector('[data-item-id]')
    if (!card) return { error: 'no-card' }
    const r = card.getBoundingClientRect()
    const pt = { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height * 0.3) }
    card.dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: pt.x, clientY: pt.y }))
    let saw = false
    for (let i = 0; i < 30; i++) {
      if (document.querySelector('.co-clip')) { saw = true; break }
      await new Promise(res => requestAnimationFrame(res))
    }
    return { saw, hash: location.hash, hasCardClone: !!document.querySelector('.co-card, .co-card-layer') }
  })()`)
  add('A9-打开动画默认开启后点击卡片出现浮层，且浮层里没有卡片克隆',
    openAnim.saw && openAnim.hasCardClone === false, openAnim)
  await wait(1000)
  await shot(win, 'appearance-detail.png')

  return { checks, shots: ['appearance-characters-glass.png', 'appearance-settings.png', 'appearance-settings-default-views.png', 'appearance-detail.png'] }
}

let started = false
const errors = []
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
      await wait(900)
      const report = await run(win)
      const failed = report.checks.filter(c => !c.ok)
      const ignore = /Autofill|DevTools|Download the React|preload|Content-Security-Policy|Security Warning/i
      report.consoleErrors = errors.filter(e => !ignore.test(e)).slice(0, 12)
      report.ok = failed.length === 0 && report.consoleErrors.length === 0
      report.failed = failed.map(f => f.id)
      fs.writeFileSync(path.join(OUT_DIR, 'appearance-report.json'), JSON.stringify(report, null, 2))
      fs.writeSync(1, `\n===APPEARANCE===\n${JSON.stringify(report, null, 2)}\n`)
      process.exitCode = report.ok ? 0 : 1
      setTimeout(() => { try { app.exit(report.ok ? 0 : 1) } catch (_) { process.exit(report.ok ? 0 : 1) } }, 80)
    } catch (e) {
      const report = { ok: false, error: String((e && e.stack) || e), consoleErrors: errors.slice(0, 20) }
      fs.writeFileSync(path.join(OUT_DIR, 'appearance-report.json'), JSON.stringify(report, null, 2))
      fs.writeSync(1, `\n===APPEARANCE===\n${JSON.stringify(report, null, 2)}\n`)
      process.exitCode = 1
      setTimeout(() => { try { app.exit(1) } catch (_) { process.exit(1) } }, 80)
    }
  })
})

setTimeout(() => {
  fs.writeSync(2, '\nAppearance test watchdog 240s\n')
  try { app.exit(1) } catch (_) { process.exit(1) }
}, 240000)
require(path.join(PROJECT_ROOT, 'electron', 'main.js'))
