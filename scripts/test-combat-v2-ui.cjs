#!/usr/bin/env electron
/**
 * 实战分析 v2 工作台 UI 冒烟：
 * 世界树 → 账号 → 角色 → 圣遗物分配建议 → 开始计算 → 实战分析
 * 校验：工作台/增减益编辑器/包保存/包仓库/差分/轮盘/测试组合对比（含跨角色隐藏）/开发者转移/计算过程。
 *
 * 需要真实数据库 + 图包（/Users/stargomia/Files/GenshinWikiData）；
 * 开发者转移断言需要配置里 devMode=true，否则会跳过/失败。
 *
 * Run: env -u ELECTRON_RUN_AS_NODE electron scripts/test-combat-v2-ui.cjs
 */
const { app, BrowserWindow } = require('electron')
const fs = require('fs')
const os = require('os')
const path = require('path')
const { installCleanupHook, sweepLeftovers, makeCleanup, guardSandboxSize, volumeFreeBytes, cloneTree, resolveBaseDb } =
  require('./lib/sandbox.cjs')
const { ensureFixtureUserDb, goodImportPayload } = require('./lib/worldtree-user-fixture.cjs')

app.commandLine.appendSwitch('no-sandbox')
app.commandLine.appendSwitch('disable-gpu')
app.commandLine.appendSwitch('disable-gpu-sandbox')
app.disableHardwareAcceleration()

const PROJECT_ROOT = path.resolve(__dirname, '..')
const REAL_DATA = '/Users/stargomia/Files/GenshinWikiData'
const OUT_DIR = path.join(PROJECT_ROOT, '.worldtree-preview')
fs.mkdirSync(OUT_DIR, { recursive: true })

sweepLeftovers(['silvermoon-combatv2-'])
const freeBefore = volumeFreeBytes(os.tmpdir())
const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'silvermoon-combatv2-'))
const profileDir = path.join(tmpRoot, 'profile')
const dataDir = path.join(tmpRoot, 'data')
fs.mkdirSync(profileDir, { recursive: true })
fs.mkdirSync(dataDir, { recursive: true })
fs.copyFileSync(resolveBaseDb(REAL_DATA), path.join(dataDir, 'silvermoon_terminal.db'))
if (fs.existsSync(path.join(REAL_DATA, 'user.json'))) {
  fs.copyFileSync(path.join(REAL_DATA, 'user.json'), path.join(dataDir, 'user.json'))
}
// 测试必须能跑开发者转移，不依赖用户当前 devMode 配置。
try {
  const configPath = path.join(dataDir, 'user.json')
  const cfg = fs.existsSync(configPath) ? JSON.parse(fs.readFileSync(configPath, 'utf8') || '{}') : {}
  cfg.devMode = true
  fs.writeFileSync(configPath, JSON.stringify(cfg, null, 2))
} catch (_) {}
// 账号/GOOD 数据用固定夹具，避免用户正在 SetupWizard 或清空 user.db 时测试失去数据。
ensureFixtureUserDb(dataDir)
for (const entry of fs.readdirSync(REAL_DATA)) {
  if (!entry.startsWith('images-')) continue
  const src = path.join(REAL_DATA, entry)
  if (fs.statSync(src).isDirectory()) cloneTree(src, path.join(dataDir, entry))
}
guardSandboxSize(tmpRoot, { freeBefore, label: 'test-combat-v2-ui.cjs' })
fs.writeFileSync(path.join(profileDir, 'config.json'),
  JSON.stringify({ dbDir: dataDir, activeBaseDb: 'silvermoon_terminal.db' }, null, 2))
app.setPath('userData', profileDir)
process.env.SILVERMOON_DISABLE_DEVTOOLS = '1'
Object.defineProperty(app, 'isPackaged', { value: true, configurable: true })

let finished = false
const cleanup = makeCleanup(tmpRoot)
installCleanupHook(cleanup)
process.once('exit', cleanup)
function finish(payload, code) {
  if (finished) return
  finished = true
  try { fs.writeSync(1, `\n===COMBATV2===\n${JSON.stringify(payload, null, 2)}\n`) } catch (_) {}
  process.exitCode = code
  setTimeout(() => { try { app.exit(code) } catch (_) { process.exit(code) } }, 200)
}

const wait = ms => new Promise(r => setTimeout(r, ms))
const exec = (win, code) => win.webContents.executeJavaScript(code, true)
async function waitFor(win, expr, label, timeoutMs = 30000) {
  const deadline = Date.now() + timeoutMs
  let lastError = ''
  while (Date.now() < deadline) {
    try { if (await exec(win, expr)) return true } catch (e) { lastError = e.message }
    await wait(80)
  }
  throw new Error(`timeout waiting for ${label}${lastError ? ` (${lastError})` : ''}`)
}
async function shot(win, file) {
  const img = await win.webContents.capturePage()
  fs.writeFileSync(file, img.toPNG())
  return file
}
async function clickText(win, text) {
  return exec(win, `(() => {
    const dialogs = [...document.querySelectorAll('[data-ui-glass-dialog]')]
    const roots = dialogs.length ? [dialogs[dialogs.length - 1], document] : [document]
    for (const root of roots) {
      const b = [...root.querySelectorAll('button')].find(x => !x.disabled && (x.innerText || '').includes(${JSON.stringify(text)}))
      if (b) {
        b.scrollIntoView({ block: 'center' })
        b.click()
        return true
      }
    }
    return false
  })()`)
}

async function run(win) {
  const report = { steps: [], errors: [], checks: {} }
  win.webContents.on('console-message', (_event, level, message) => {
    if (level >= 2 && !/Warning:/i.test(message)) report.errors.push(message.slice(0, 300))
  })
  await waitFor(win, `!!document.querySelector('#root')`, 'react root')
  const goodImported = await exec(win, `(() => {
    window.__fixtureGood = null
    window.electronAPI.goodImportSave(${JSON.stringify(goodImportPayload())})
      .then((result) => { window.__fixtureGood = result })
      .catch((error) => { window.__fixtureGood = { success: false, error: String(error) } })
    return true
  })()`)
  await waitFor(win, `window.__fixtureGood != null`, 'fixture GOOD import', 20000)
  const goodResult = await exec(win, `window.__fixtureGood`)
  report.steps.push({ step: 'fixture-good', ok: goodResult?.success === true })
  if (!goodResult?.success) throw new Error(`GOOD fixture import failed: ${goodResult?.error || 'unknown'}`)
  // 基准库备份/用户库里可能残留之前转移的包和测试组合；先清空沙箱内的数据，
  // 避免测试导入到旧包、变体轮盘对不上。只影响临时沙箱。
  await exec(win, `(() => {
    window.__clearedStores = null
    ;(async () => {
      try {
        await window.electronAPI.setDevMode(true)
        const pkgList = await window.electronAPI.combatPackagesList()
        for (const row of pkgList.packages || []) {
          await window.electronAPI.combatPackagesDelete({ id: row.id, storage: row.storage })
        }
        const comboList = await window.electronAPI.combatCombosList()
        for (const row of comboList.combos || []) {
          await window.electronAPI.combatCombosDelete(row.id)
        }
        window.__clearedStores = { success: true, packages: (pkgList.packages || []).length, combos: (comboList.combos || []).length }
      } catch (e) {
        window.__clearedStores = { success: false, error: String(e) }
      }
    })()
    return true
  })()`)
  await waitFor(win, `window.__clearedStores != null`, 'fixture store cleanup', 20000)
  const clearedStores = await exec(win, `window.__clearedStores`)
  report.steps.push({ step: 'fixture-store-cleanup', ok: clearedStores?.success === true })
  if (!clearedStores?.success) throw new Error(`fixture store cleanup failed: ${clearedStores?.error || 'unknown'}`)
  // 夹具：先放一个属于其他角色的测试组合，验证工作台只显示当前角色（胡桃）的组合。
  await exec(win, `(() => {
    window.__foreignCombo = null
    window.electronAPI.combatCombosSave({
      id: 'ui-smoke-foreign-combo',
      name: '其他角色的测试组合',
      characterId: 10000007,
      characterName: '其他角色',
      data: { damageType: 'hydro', reaction: 'none', enemy: { level: 90, resistance: 10 } },
    }).then((result) => { window.__foreignCombo = result })
      .catch((error) => { window.__foreignCombo = { success: false, error: String(error) } })
    return true
  })()`)
  await waitFor(win, `window.__foreignCombo != null`, 'foreign combo fixture', 20000)
  const foreignCombo = await exec(win, `window.__foreignCombo`)
  report.steps.push({ step: 'fixture-foreign-combo', ok: foreignCombo?.success === true })
  if (!foreignCombo?.success) throw new Error(`foreign combo fixture failed: ${foreignCombo?.error || 'unknown'}`)
  await exec(win, `location.hash = '#/terminal'`)
  await waitFor(win, `!!document.querySelector('[data-desktop-icon="worldtree"]')`, 'worldtree icon', 20000)
  await wait(500)
  await exec(win, `(() => {
    const el = document.querySelector('[data-desktop-icon="worldtree"]')
    el.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, clientX: 0, clientY: 0, button: 0 }))
    el.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, clientX: 0, clientY: 0, button: 0 }))
    el.dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: 0, clientY: 0, button: 0 }))
    return true
  })()`)
  await waitFor(win, `document.body.innerText.includes('世界树') || document.body.innerText.includes('账号')`, 'worldtree home', 20000)
  const initialWindowGlass = await exec(win, `(() => {
    const roots = [...document.querySelectorAll('[data-window-root]')].filter((el) => el.getClientRects().length > 0 && getComputedStyle(el).display !== 'none')
    const root = roots[roots.length - 1]
    const frame = root?.querySelector('[data-os-glass-frame]')
    return {
      animating: document.documentElement.hasAttribute('data-animating'),
      filter: frame ? getComputedStyle(frame).backdropFilter : '',
      windows: roots.length,
    }
  })()`)
  report.checks.windowOpensWithGlass = !initialWindowGlass.animating
    && Boolean(initialWindowGlass.filter)
    && initialWindowGlass.filter !== 'none'
  report.initialWindowGlassDebug = initialWindowGlass
  await wait(1000)
  const entered = await exec(win, `(() => {
    const cards = [...document.querySelectorAll('div')].filter(d => /UID/.test(d.innerText||'') && d.className.includes('cursor-pointer'))
    if (cards.length) { cards[0].dispatchEvent(new MouseEvent('click', { bubbles: true })); return true }
    return false
  })()`)
  report.steps.push({ step: 'enter-account', entered })
  if (!entered) throw new Error('账号列表为空')
  await waitFor(win, `document.body.innerText.includes('角色(')`, 'characters tab', 30000)
  await clickText(win, '角色(')
  await wait(1800)
  const opened = await exec(win, `(() => {
    const box = [...document.querySelectorAll('div')].find(d => d.style && d.style.gridTemplateColumns && d.style.gridTemplateColumns.startsWith('repeat'))
    if (!box || !box.children.length) return false
    box.children[0].dispatchEvent(new MouseEvent('click', { bubbles: true }))
    return true
  })()`)
  report.steps.push({ step: 'open-character', opened })
  if (!opened) throw new Error('角色网格为空')
  await waitFor(win, `document.body.innerText.includes('圣遗物分配建议')`, 'artifact optimizer entry', 15000)
  await clickText(win, '圣遗物分配建议')
  await waitFor(win, `document.body.innerText.includes('开始计算')`, 'optimizer dialog', 15000)
  await wait(500)
  const optimizerEmbedded = await exec(win, `(() => {
    const overlay = document.querySelector('[data-artifact-optimizer-overlay]')
    const host = overlay?.closest('[data-worldtree-overlay-host]')
    const win = overlay?.closest('[data-window-root]')
    const titlebar = win?.querySelector('[data-window-titlebar]')
    if (!overlay || !host || !win || !titlebar) return { ok: false }
    const o = overlay.getBoundingClientRect()
    const h = host.getBoundingClientRect()
    const t = titlebar.getBoundingClientRect()
    const panel = overlay.querySelector('[role="dialog"]')
    const panelBg = panel ? getComputedStyle(panel).backgroundColor : ''
    const panelAlpha = panelBg.match(/rgba?\(([^)]+)\)/)?.[1]?.split(',')?.[3]
    return {
      ok: true,
      position: getComputedStyle(overlay).position,
      panelOpaque: panelAlpha == null || Number(panelAlpha) >= 0.99,
      insideHost: host.contains(overlay),
      insideContent: Boolean(win.querySelector('[data-os-glass-content]')?.contains(host)),
      belowTitlebar: h.top >= t.bottom - 1,
      coversHost: Math.abs(o.top - h.top) < 2 && Math.abs(o.left - h.left) < 2
        && Math.abs(o.width - h.width) < 2 && Math.abs(o.height - h.height) < 2,
    }
  })()`)
  report.checks.optimizerEmbedded = Boolean(optimizerEmbedded.ok)
    && optimizerEmbedded.position === 'absolute'
    && optimizerEmbedded.insideHost
    && optimizerEmbedded.insideContent
    && optimizerEmbedded.belowTitlebar
    && optimizerEmbedded.coversHost
    && optimizerEmbedded.panelOpaque
  const optimizerGlass = await exec(win, `(() => {
    const overlay = document.querySelector('[data-artifact-optimizer-overlay]')
    if (!overlay) return { total: 0, blurred: 1, sheen: 1 }
    const nodes = [overlay, ...overlay.querySelectorAll('*')].slice(0, 600)
    let blurred = 0
    let sheen = 0
    for (const el of nodes) {
      const s = getComputedStyle(el)
      const bf = s.backdropFilter || s.webkitBackdropFilter
      if (bf && bf !== 'none') blurred++
      if (el.className && String(el.className).includes('bg-surface-') && s.backgroundImage !== 'none') sheen++
    }
    return { total: nodes.length, blurred, sheen }
  })()`)
  report.checks.optimizerGlassFlat = optimizerGlass.blurred === 0 && optimizerGlass.sheen === 0
  report.optimizerGlassAudit = optimizerGlass
  const resizeGlassGuard = await exec(win, `(() => {
    const root = document.documentElement
    const overlay = document.querySelector('[data-artifact-optimizer-overlay]')
    const el = overlay?.querySelector('[class*="bg-surface-"]')
    if (!el) return false
    root.setAttribute('data-terminal-resizing', '1')
    const s = getComputedStyle(el)
    const ok = (s.backdropFilter || s.webkitBackdropFilter || 'none') === 'none'
      && s.backgroundImage === 'none' && s.boxShadow === 'none'
    root.removeAttribute('data-terminal-resizing')
    return ok
  })()`)
  report.checks.resizeGlassGuard = resizeGlassGuard
  const numberFocusStarted = await exec(win, `(() => {
    const input = [...document.querySelectorAll('[data-worldtree-overlay-host] input[type="number"]')]
      .find(el => !el.disabled && el.value === '0')
    if (!input) return false
    window.__numberTestInput = input
    if (document.activeElement === input) input.blur()
    input.focus()
    input.dispatchEvent(new FocusEvent('focusin', { bubbles: true }))
    return true
  })()`)
  await wait(120)
  const numberFocusClear = await exec(win, `(() => {
    const input = document.activeElement
    if (!input || input.type !== 'number') return { ok: false, reason: 'not focused' }
    return {
      ok: input.value === '' && input.dataset.numberZeroCleared === '1',
      value: input.value,
      active: document.activeElement === input,
      dataset: input.dataset.numberZeroCleared || '',
      className: String(input.className || ''),
      parentText: (input.closest('label,div')?.innerText || '').slice(0, 60),
    }
  })()`)
  const numberManualClear = await exec(win, `(() => {
    const input = document.activeElement
    if (!input || input.type !== 'number') return { ok: false }
    input.value = ''
    return { before: input.value, dataset: input.dataset.numberZeroCleared || '' }
  })()`)
  await wait(150)
  const numberManualClearAfter = await exec(win, `(() => {
    const input = document.activeElement
    return { value: input?.value ?? '', dataset: input?.dataset?.numberZeroCleared || '' }
  })()`)
  report.numberManualClearDebug = { ...numberManualClear, after: numberManualClearAfter }
  await exec(win, `(() => {
    const input = window.__numberTestInput
    if (input) input.dispatchEvent(new FocusEvent('focusout', { bubbles: true }))
    document.activeElement?.blur()
    return true
  })()`)
  await wait(120)
  const numberBlurRestore = await exec(win, `(() => {
    const input = window.__numberTestInput
    delete window.__numberTestInput
    return { ok: Boolean(input && input.value === '0' && input.dataset.numberZeroCleared !== '1'), value: input?.value || '' }
  })()`)
  report.checks.numberFocusClearsZero = numberFocusStarted && Boolean(numberFocusClear.ok)
  report.checks.numberBlurRestoresZero = Boolean(numberBlurRestore.ok)
  report.numberFocusClearDebug = numberFocusClear
  report.numberBlurRestoreDebug = numberBlurRestore
  report.screenshotOptimizer = await shot(win, path.join(OUT_DIR, 'combat-v2-optimizer.png'))
  const started = await clickText(win, '开始计算')
  report.steps.push({ step: 'run-optimizer', started })
  await waitFor(win, `document.body.innerText.includes('实战分析')`, 'combat analysis entry', 30000)
  await waitFor(win, `(() => {
    const dialogs = [...document.querySelectorAll('[data-ui-glass-dialog]')]
    const root = dialogs.length ? dialogs[dialogs.length - 1] : document
    return [...root.querySelectorAll('button')].some(x => !x.disabled && (x.innerText || '').includes('实战分析'))
  })()`, 'enabled combat analysis button', 30000)
  await wait(900)
  let combatOpened = false
  let combatDialogOpened = false
  for (let attempt = 0; attempt < 3; attempt++) {
    combatOpened = await clickText(win, '实战分析')
    try {
      await waitFor(win, `!!document.querySelector('[data-combat-analysis-dialog]')`, 'combat dialog', 20000)
      combatDialogOpened = true
      break
    } catch (_) {
      await wait(1200)
    }
  }
  report.steps.push({ step: 'open-combat', combatOpened, combatDialogOpened })
  if (!combatDialogOpened) throw new Error('combat dialog did not open after retries')
  await wait(1200)
  const combatEmbedded = await exec(win, `(() => {
    const dialog = document.querySelector('[data-combat-analysis-dialog]')
    const overlay = dialog?.parentElement
    const host = dialog?.closest('[data-worldtree-overlay-host]')
    const win = dialog?.closest('[data-window-root]')
    const titlebar = win?.querySelector('[data-window-titlebar]')
    if (!dialog || !overlay || !host || !win || !titlebar) return { ok: false }
    const d = dialog.getBoundingClientRect()
    const h = host.getBoundingClientRect()
    const t = titlebar.getBoundingClientRect()
    const panelBg = getComputedStyle(dialog).backgroundColor
    const panelAlpha = panelBg.match(/rgba?\(([^)]+)\)/)?.[1]?.split(',')?.[3]
    return {
      ok: true,
      position: getComputedStyle(overlay).position,
      panelOpaque: panelAlpha == null || Number(panelAlpha) >= 0.99,
      insideHost: host.contains(dialog),
      insideContent: Boolean(win.querySelector('[data-os-glass-content]')?.contains(host)),
      belowTitlebar: h.top >= t.bottom - 1,
      coversHost: Math.abs(d.top - h.top) < 2 && Math.abs(d.left - h.left) < 2
        && Math.abs(d.width - h.width) < 2 && Math.abs(d.height - h.height) < 2,
    }
  })()`)
  report.checks.combatEmbedded = Boolean(combatEmbedded.ok)
    && combatEmbedded.position === 'absolute'
    && combatEmbedded.insideHost
    && combatEmbedded.insideContent
    && combatEmbedded.belowTitlebar
    && combatEmbedded.coversHost
    && combatEmbedded.panelOpaque
  const combatGlass = await exec(win, `(() => {
    const root = document.querySelector('[data-combat-analysis-dialog]')
    if (!root) return { total: 0, blurred: 1, sheen: 1 }
    const nodes = [root, ...root.querySelectorAll('*')].slice(0, 600)
    let blurred = 0
    let sheen = 0
    for (const el of nodes) {
      const s = getComputedStyle(el)
      const bf = s.backdropFilter || s.webkitBackdropFilter
      if (bf && bf !== 'none') blurred++
      if (el.className && String(el.className).includes('bg-surface-') && s.backgroundImage !== 'none') sheen++
    }
    return { total: nodes.length, blurred, sheen }
  })()`)
  report.checks.combatGlassFlat = combatGlass.blurred === 0 && combatGlass.sheen === 0
  report.combatGlassAudit = combatGlass
  await waitFor(win, `(document.querySelector('[data-combat-analysis-dialog]')?.innerText || '').includes('测试组合')`, 'combos section', 15000)
  const text = await exec(win, `document.querySelector('[data-combat-analysis-dialog]')?.innerText || ''`)
  const checks = {
    hasDamageSection: text.includes('伤害类型与技能'),
    hasTeamSection: text.includes('配队 · 元素共鸣'),
    hasBuffSection: text.includes('增益与减益'),
    hasEnemySection: text.includes('怪物配置'),
    hasProcess: text.includes('完整计算过程'),
    hasCurrentCard: text.includes('当前仓库面板'),
    hasPanelCompare: text.includes('面板对比'),
    comboForeignHidden: !text.includes('其他角色的测试组合') && text.includes('已隐藏 1 个其他角色的组合'),
    hasErrorText: /读取技能数据失败|计算失败|RuntimeError|TypeError/.test(text),
  }
  report.checks = { ...report.checks, ...checks }
  // 实战最佳搭配：按当前实战伤害搜索，而不是只看词条评分
  const combatSearchStarted = await clickText(win, '搜索实战最佳搭配')
  report.checks.combatSearchStarted = combatSearchStarted
  await waitFor(win, `(document.querySelector('[data-combat-analysis-dialog]')?.innerText || '').includes('实战最佳期望')`, 'combat build result', 30000)
  await wait(700)
  const combatBuildText = await exec(win, `document.querySelector('[data-combat-analysis-dialog]')?.innerText || ''`)
  report.checks.combatBuildResult = combatBuildText.includes('实战最佳期望') && combatBuildText.includes('应用为配装方案')
  const combatBuildCards = await exec(win, `(() => {
    const section = [...document.querySelectorAll('section')].find((node) => (node.innerText || '').includes('实战最佳搭配'))
    const cards = section ? [...section.querySelectorAll('article')] : []
    return {
      count: cards.length,
      hasOwner: cards.some((card) => (card.innerText || '').includes('装备者')),
      hasImage: cards.some((card) => Boolean(card.querySelector('img'))),
    }
  })()`)
  report.checks.combatBuildCards = combatBuildCards.count === 5 && combatBuildCards.hasOwner && combatBuildCards.hasImage
  report.combatBuildCardsDebug = combatBuildCards
  const combatBuildApplied = await clickText(win, '应用为配装方案')
  await wait(400)
  report.checks.combatBuildApplied = combatBuildApplied
    && await exec(win, `(document.querySelector('[data-combat-analysis-dialog]')?.innerText || '').includes('已应用为配装方案')`)
  report.checks.combatOptimizedBadge = await exec(win, `document.body.innerText.includes('实战优化')`)
  report.screenshot = await shot(win, path.join(OUT_DIR, 'combat-v2-workbench.png'))
  const combatBuildToggle = await exec(win, `(() => {
    const section = [...document.querySelectorAll('[data-combat-analysis-dialog] section')].find((node) => (node.innerText || '').includes('实战最佳搭配'))
    const button = section ? section.querySelector('button[aria-expanded]') : null
    if (!button) return false
    button.click()
    return true
  })()`)
  await wait(400)
  const combatBuildCollapsed = await exec(win, `(() => {
    const section = [...document.querySelectorAll('[data-combat-analysis-dialog] section')].find((node) => (node.innerText || '').includes('实战最佳搭配'))
    const button = section ? section.querySelector('button[aria-expanded]') : null
    return { expanded: button?.getAttribute('aria-expanded'), hasBody: (section?.innerText || '').includes('实战最佳期望') }
  })()`)
  report.checks.combatBuildCollapsible = combatBuildToggle
    && combatBuildCollapsed.expanded === 'false'
    && !combatBuildCollapsed.hasBody
  report.combatBuildCollapseDebug = combatBuildCollapsed
  const damageBefore = await exec(win, `(() => {
    const card = document.querySelector('[data-damage-card="当前仓库面板"]')
    const text = card?.innerText || ''
    const m = text.match(/([\\d,]{4,})/)
    return m ? Number(m[1].replace(/,/g, '')) : null
  })()`)

  // 打开添加增益编辑器
  const addOpened = await exec(win, `(() => {
    const section = [...document.querySelectorAll('section')].find(s => (s.innerText || '').includes('增益与减益'))
    if (!section) return false
    const b = [...section.querySelectorAll('button')].find(x => {
      const t = (x.innerText || '').replace(/\\s+/g, '')
      return t.includes('增益') && !t.includes('减益') && !t.includes('候选')
    })
    if (!b) return false
    b.click(); return true
  })()`)
  await wait(900)
  const editorText = await exec(win, `document.body.innerText`)
  report.checks.addBuffEditor = addOpened && editorText.includes('添加增益') && editorText.includes('基础攻击力')
  report.checks.buffEditorOnTop = await exec(win, `(() => {
    const editor = [...document.querySelectorAll('[data-ui-glass-dialog]')].find(d => (d.innerText || '').includes('添加增益'))
    if (!editor) return false
    const r = editor.getBoundingClientRect()
    const top = document.elementFromPoint(r.left + 30, r.top + 20)
    return Boolean(top && editor.contains(top))
  })()`)
  report.screenshotEditor = await shot(win, path.join(OUT_DIR, 'combat-v2-buff-editor.png'))

  // 羽毛基准名称必须能区分「当前分析角色」与「来源提供者」
  const featherToggle = await exec(win, `(() => {
    const editor = [...document.querySelectorAll('[data-ui-glass-dialog]')].find(d => (d.innerText || '').includes('添加增益'))
    if (!editor) return false
    const toggle = [...editor.querySelectorAll('input[type=checkbox]')].find(input => (input.closest('label')?.innerText || '').includes('额外基础伤害（羽毛）'))
    if (!toggle) return false
    toggle.click(); return true
  })()`)
  await wait(350)
  const featherText = await exec(win, `(() => {
    const editor = [...document.querySelectorAll('[data-ui-glass-dialog]')].find(d => (d.innerText || '').includes('添加增益'))
    if (!editor) return { text: '', options: '' }
    return {
      text: editor.innerText || '',
      options: [...editor.querySelectorAll('option')].map(o => o.textContent || '').join('|'),
    }
  })()`)
  const featherLabels = `${featherText.text}\n${featherText.options}`
  report.checks.featherLabelsClear = featherToggle && featherLabels.includes('当前分析角色面板') && featherLabels.includes('来源提供者面板')
  await exec(win, `(() => {
    const editor = [...document.querySelectorAll('[data-ui-glass-dialog]')].find(d => (d.innerText || '').includes('添加增益'))
    const toggle = editor ? [...editor.querySelectorAll('input[type=checkbox]')].find(input => (input.closest('label')?.innerText || '').includes('额外基础伤害（羽毛）')) : null
    if (!toggle) return false
    if (toggle.checked) toggle.click()
    return true
  })()`)
  await wait(250)

  // 勾选「攻击力」并填 100，保存
  const filled = await exec(win, `(() => {
    const labels = [...document.querySelectorAll('span')].filter(s => (s.textContent || '').trim() === '攻击力')
    const label = labels.find(s => s.closest('div')?.querySelector('input[type=checkbox]') && s.closest('div')?.querySelector('input[type=number]'))
    const row = label?.closest('div')
    if (!row) return { ok: false, reason: 'row not found' }
    const checkbox = row.querySelector('input[type=checkbox]')
    checkbox.click()
    const input = row.querySelector('input[type=number]')
    if (!input) return { ok: false, reason: 'input not found' }
    const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set
    setter.call(input, '100')
    input.dispatchEvent(new Event('input', { bubbles: true }))
    return { ok: true, value: input.value }
  })()`)
  await wait(350)
  const saved = await exec(win, `(() => {
    const b = [...document.querySelectorAll('button')].find(x => (x.innerText || '').trim() === '保存条目')
    if (!b) return false
    b.click(); return true
  })()`)
  await wait(800)
  const modalText = await exec(win, `document.querySelector('[data-combat-analysis-dialog]')?.innerText || ''`)
  const damageAfter = await exec(win, `(() => {
    const card = document.querySelector('[data-damage-card="当前仓库面板"]')
    const text = card?.innerText || ''
    const m = text.match(/([\\d,]{4,})/)
    return m ? Number(m[1].replace(/,/g, '')) : null
  })()`)
  report.checks.addBuffSaved = saved && /攻击力 \+100%/.test(modalText) && Number(damageAfter) > Number(damageBefore)
  report.buffInteraction = { filled, saved, damageBefore, damageAfter }
  report.debug = {
    cardBefore: await exec(win, `document.querySelector('[data-damage-card="当前仓库面板"]')?.innerText?.slice(0, 200) || ''`),
    cardAfter: await exec(win, `document.querySelector('[data-damage-card="当前仓库面板"]')?.innerText?.slice(0, 200) || ''`),
    hasBuffText: /攻击力 \+100%/.test(modalText),
  }

  // 减益编辑器：只显示敌方减益、无增益词条页签、无羽毛；来源按钮明显
  const debuffOpened = await exec(win, `(() => {
    const section = [...document.querySelectorAll('section')].find(s => (s.innerText || '').includes('增益与减益'))
    if (!section) return false
    const b = [...section.querySelectorAll('button')].find(x => (x.innerText || '').replace(/\\s+/g, '') === '减益')
    if (!b) return false
    b.click(); return true
  })()`)
  await wait(800)
  const debuffInfo = await exec(win, `(() => {
    const editor = [...document.querySelectorAll('[data-ui-glass-dialog]')].find(d => (d.innerText || '').includes('添加减益'))
    if (!editor) return { found: false }
    const text = editor.innerText || ''
    const sourceBtn = [...editor.querySelectorAll('button')].find(b => (b.innerText || '').includes('选择来源'))
    return {
      found: true,
      hasBuffTabs: ['面板属性', '伤害加成', '反应与月/星'].some(key => text.includes(key)),
      hasFeather: text.includes('额外基础伤害（羽毛）'),
      hasEnemyTab: text.includes('敌方减益'),
      sourceBtn: !!sourceBtn,
      sourceProminent: !!sourceBtn && /bg-sky-500\\/10/.test(sourceBtn.className),
    }
  })()`)
  report.checks.debuffEditorOpened = debuffOpened
  report.checks.debuffOnlyEnemyTab = debuffInfo.found && debuffInfo.hasEnemyTab && !debuffInfo.hasBuffTabs && !debuffInfo.hasFeather
  report.checks.sourceButtonProminent = debuffInfo.sourceProminent
  report.debuffEditor = debuffInfo
  report.screenshotDebuffEditor = await shot(win, path.join(OUT_DIR, 'combat-v2-debuff-editor.png'))

  // 点击减益编辑器空白遮罩不应关闭
  const editorBackdropSafe = await exec(win, `(() => {
    const editor = [...document.querySelectorAll('[data-ui-glass-dialog]')].find(d => (d.innerText || '').includes('添加减益'))
    if (!editor || !editor.parentElement) return false
    editor.parentElement.click()
    return true
  })()`)
  await wait(350)
  const editorStillOpen = await exec(win, `[...document.querySelectorAll('[data-ui-glass-dialog]')].some(d => (d.innerText || '').includes('添加减益'))`)
  report.checks.editorBackdropSafe = editorBackdropSafe && editorStillOpen
  // 取消关闭减益编辑器
  await exec(win, `(() => {
    const editor = [...document.querySelectorAll('[data-ui-glass-dialog]')].find(d => (d.innerText || '').includes('添加减益'))
    const b = editor ? [...editor.querySelectorAll('button')].find(x => (x.innerText || '').trim() === '取消') : null
    if (b) b.click()
    return !!b
  })()`)
  await wait(400)

  // 点击实战分析空白遮罩不应关闭
  const mainBackdropSafe = await exec(win, `(() => {
    const dialog = document.querySelector('[data-combat-analysis-dialog]')
    if (!dialog || !dialog.parentElement) return false
    dialog.parentElement.click()
    return true
  })()`)
  await wait(350)
  const mainStillOpen = await exec(win, `!!document.querySelector('[data-combat-analysis-dialog]')`)
  report.checks.mainBackdropSafe = mainBackdropSafe && mainStillOpen

  // ── 增减益包：保存 → 仓库导入 → 差分 → 轮盘切换 ──
  const savePackageOpened = await exec(win, `(() => {
    const b = [...document.querySelectorAll('button')].find(x => (x.innerText || '').trim() === '保存当前为包')
    if (!b) return false
    b.click(); return true
  })()`)
  await wait(800)
  const packageSaveText = await exec(win, `(() => {
    const modal = [...document.querySelectorAll('[data-ui-glass-dialog]')].find(d => (d.innerText || '').includes('新建增减益包'))
    return modal ? modal.innerText || '' : ''
  })()`)
  report.checks.packageSaveOpened = savePackageOpened && packageSaveText.includes('新建增减益包')
  report.checks.packageSaveOnTop = await exec(win, `(() => {
    const modal = [...document.querySelectorAll('[data-ui-glass-dialog]')].find(d => (d.innerText || '').includes('新建增减益包'))
    if (!modal) return false
    const r = modal.getBoundingClientRect()
    const top = document.elementFromPoint(r.left + 30, r.top + 20)
    return Boolean(top && modal.contains(top))
  })()`)
  report.checks.packageSaveIncludesBuff = /攻击力 \+100%/.test(packageSaveText)
  report.checks.packageOwnerSourceUi = packageSaveText.includes('包关联来源') && packageSaveText.includes('包内来源')
  const tagFilled = await exec(win, `(() => {
    const input = [...document.querySelectorAll('[data-ui-glass-dialog] input[aria-label="变体自定义 tag"]')][0]
    if (!input) return false
    const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set
    setter.call(input, '满辉')
    input.dispatchEvent(new Event('input', { bubbles: true }))
    return true
  })()`)
  report.checks.packageVariantTagInput = tagFilled
  const numberFieldVisual = await exec(win, `(() => {
    const input = document.querySelector('[data-worldtree-overlay-host] input[type="number"][class*="bg-transparent"]')
    if (!input) return { found: false }
    const s = getComputedStyle(input)
    return {
      found: true,
      transparent: s.backgroundColor === 'rgba(0, 0, 0, 0)' || s.backgroundColor === 'transparent',
      noImage: s.backgroundImage === 'none',
      noShadow: s.boxShadow === 'none',
    }
  })()`)
  report.checks.numberFieldVisual = Boolean(numberFieldVisual.found
    && numberFieldVisual.transparent && numberFieldVisual.noImage && numberFieldVisual.noShadow)
  report.numberFieldVisualDebug = numberFieldVisual

  // 包编辑页：已有条目可以点「编辑」修改，而不是只能删/加
  const entryEditOpened = await exec(win, `(() => {
    const modal = [...document.querySelectorAll('[data-ui-glass-dialog]')].find(d => (d.innerText || '').includes('新建增减益包'))
    const b = modal ? [...modal.querySelectorAll('button')].find(x => (x.getAttribute('aria-label') || '').startsWith('编辑包内')) : null
    if (!b) return false
    b.click(); return true
  })()`)
  await wait(800)
  const entryEditText = await exec(win, `(() => {
    const editor = [...document.querySelectorAll('[data-ui-glass-dialog]')].find(d => (d.innerText || '').includes('编辑增益'))
    return editor ? editor.innerText || '' : ''
  })()`)
  report.checks.packageEntryEditOpened = entryEditOpened && entryEditText.includes('编辑增益')
  const entryLabelFilled = await exec(win, `(() => {
    const editor = [...document.querySelectorAll('[data-ui-glass-dialog]')].find(d => (d.innerText || '').includes('编辑增益'))
    const input = editor ? [...editor.querySelectorAll('input')].find(x => (x.placeholder || '').includes('班尼特 Q')) : null
    if (!input) return false
    const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set
    setter.call(input, '编辑测试')
    input.dispatchEvent(new Event('input', { bubbles: true }))
    return true
  })()`)
  await wait(250)
  const entryEditSaved = await exec(win, `(() => {
    const editor = [...document.querySelectorAll('[data-ui-glass-dialog]')].find(d => (d.innerText || '').includes('编辑增益'))
    const b = editor ? [...editor.querySelectorAll('button')].find(x => (x.innerText || '').trim() === '保存条目') : null
    if (!b) return false
    b.click(); return true
  })()`)
  await wait(800)
  const packageAfterEntryEdit = await exec(win, `(() => {
    const modal = [...document.querySelectorAll('[data-ui-glass-dialog]')].find(d => (d.innerText || '').includes('新建增减益包'))
    return modal ? modal.innerText || '' : ''
  })()`)
  report.checks.packageEntryEdited = entryLabelFilled && entryEditSaved && packageAfterEntryEdit.includes('编辑测试')

  // 新建条目：差分包/覆盖包也能直接加条目
  const newEntryOpened = await exec(win, `(() => {
    const modal = [...document.querySelectorAll('[data-ui-glass-dialog]')].find(d => (d.innerText || '').includes('新建增减益包'))
    const b = modal ? [...modal.querySelectorAll('button')].find(x => (x.innerText || '').trim() === '新建条目') : null
    if (!b) return false
    b.click(); return true
  })()`)
  await wait(900)
  const newEntryText = await exec(win, `(() => {
    const editor = [...document.querySelectorAll('[data-ui-glass-dialog]')].find(d => (d.innerText || '').includes('添加增益'))
    return editor ? editor.innerText || '' : ''
  })()`)
  report.checks.packageNewEntryOpened = newEntryOpened && newEntryText.includes('添加增益')
  report.checks.packageNewEntryOnTop = await exec(win, `(() => {
    const editor = [...document.querySelectorAll('[data-ui-glass-dialog]')].find(d => (d.innerText || '').includes('添加增益'))
    if (!editor) return false
    const r = editor.getBoundingClientRect()
    const top = document.elementFromPoint(r.left + 30, r.top + 20)
    return Boolean(top && editor.contains(top))
  })()`)
  const conditionFilled = await exec(win, `(() => {
    const editor = [...document.querySelectorAll('[data-ui-glass-dialog]')].find(d => (d.innerText || '').includes('添加增益'))
    const input = editor ? [...editor.querySelectorAll('input')].find(x => (x.placeholder || '').includes('Q 领域内')) : null
    if (!input) return false
    const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set
    setter.call(input, '测试添加')
    input.dispatchEvent(new Event('input', { bubbles: true }))
    return true
  })()`)
  await wait(250)
  const newEntrySaved = await exec(win, `(() => {
    const editor = [...document.querySelectorAll('[data-ui-glass-dialog]')].find(d => (d.innerText || '').includes('添加增益'))
    const b = editor ? [...editor.querySelectorAll('button')].find(x => (x.innerText || '').trim() === '保存条目') : null
    if (!b) return false
    b.click(); return true
  })()`)
  await wait(900)
  const packageAfterAdd = await exec(win, `(() => {
    const modal = [...document.querySelectorAll('[data-ui-glass-dialog]')].find(d => (d.innerText || '').includes('新建增减益包'))
    return modal ? modal.innerText || '' : ''
  })()`)
  const entryEditorClosed = await exec(win, `![...document.querySelectorAll('[data-ui-glass-dialog]')].some(d => (d.innerText || '').includes('添加增益'))`)
  report.checks.packageNewEntryAdded = conditionFilled && newEntrySaved
    && packageAfterAdd.includes('测试添加')
    && (packageAfterAdd.includes('2/2 启用') || packageAfterAdd.includes('包内 2 条'))
  report.checks.packageNewEntryClosed = entryEditorClosed
  report.screenshotPackageSave = await shot(win, path.join(OUT_DIR, 'combat-v2-package-save.png'))
  const packageSaved = await exec(win, `(() => {
    const modal = [...document.querySelectorAll('[data-ui-glass-dialog]')].find(d => (d.innerText || '').includes('新建增减益包'))
    const b = modal ? [...modal.querySelectorAll('button')].find(x => (x.innerText || '').trim() === '保存包') : null
    if (!b) return false
    b.click(); return true
  })()`)
  await wait(1400)
  report.checks.packageSaved = packageSaved && !(await exec(win, `[...document.querySelectorAll('[data-ui-glass-dialog]')].some(d => (d.innerText || '').includes('新建增减益包'))`))

  const libraryOpened = await exec(win, `(() => {
    const b = [...document.querySelectorAll('button')].find(x => (x.innerText || '').trim() === '包仓库')
    if (!b) return false
    b.click(); return true
  })()`)
  await wait(900)
  const libraryText = await exec(win, `(() => {
    const modal = [...document.querySelectorAll('[data-ui-glass-dialog]')].find(d => (d.innerText || '').includes('增减益包仓库'))
    return modal ? modal.innerText || '' : ''
  })()`)
  report.checks.packageLibraryOpened = libraryOpened && libraryText.includes('增减益包仓库')
  report.checks.packageLibraryHasPackage = libraryText.includes('增减益包') && /1 个变体/.test(libraryText)
  report.checks.packageVariantTagSaved = libraryText.includes('满辉')
  const libraryStack = await exec(win, `(() => {
    const lib = [...document.querySelectorAll('[data-ui-glass-dialog]')].find(d => (d.innerText || '').includes('增减益包仓库'))
    const combat = document.querySelector('[data-combat-analysis-dialog]')
    if (!lib) return { ok: false, reason: 'library not found' }
    const r = lib.getBoundingClientRect()
    const top = document.elementFromPoint(r.left + Math.min(40, r.width / 2), r.top + 30)
    const libOverlay = lib.parentElement
    const combatOverlay = combat?.parentElement
    const host = lib.closest('[data-worldtree-overlay-host]')
    const combatHost = combat?.closest('[data-worldtree-overlay-host]')
    return {
      ok: Boolean(top && lib.contains(top)),
      libInHost: Boolean(host && host.contains(lib)),
      combatInHost: Boolean(host && combatHost && host.contains(combat)),
      libParentIsHost: Boolean(host && libOverlay && libOverlay.parentElement === host),
      combatParentIsHost: Boolean(host && combatOverlay && combatOverlay.parentElement === host),
      libOverlayParentTag: libOverlay?.parentElement?.tagName || '',
      libOverlayParentIsBody: libOverlay?.parentElement === document.body,
      libZ: libOverlay ? getComputedStyle(libOverlay).zIndex : '',
      libPosition: libOverlay ? getComputedStyle(libOverlay).position : '',
      combatZ: combatOverlay ? getComputedStyle(combatOverlay).zIndex : '',
      combatPosition: combatOverlay ? getComputedStyle(combatOverlay).position : '',
      libRect: { x: r.x, y: r.y, w: r.width, h: r.height },
      topTag: top?.tagName || '',
      topText: (top?.innerText || '').slice(0, 40),
      topInLib: Boolean(top && lib.contains(top)),
      topInCombat: Boolean(top && combat?.contains(top)),
    }
  })()`)
  report.checks.packageLibraryOnTop = Boolean(libraryStack.ok)
  report.libraryStackDebug = libraryStack
  report.screenshotPackageLibrary = await shot(win, path.join(OUT_DIR, 'combat-v2-package-library.png'))
  const imported = await exec(win, `(() => {
    const modal = [...document.querySelectorAll('[data-ui-glass-dialog]')].find(d => (d.innerText || '').includes('增减益包仓库'))
    const b = modal ? [...modal.querySelectorAll('button')].find(x => (x.innerText || '').includes('导入此变体')) : null
    if (!b) return false
    b.click(); return true
  })()`)
  await wait(900)
  const importedText = await exec(win, `(() => {
    const modal = [...document.querySelectorAll('[data-ui-glass-dialog]')].find(d => (d.innerText || '').includes('增减益包仓库'))
    const main = document.querySelector('[data-combat-analysis-dialog]')
    return ((modal?.innerText || '') + '\\n' + (main?.innerText || ''))
  })()`)
  report.checks.packageImported = imported && importedText.includes('已导入')
  await exec(win, `(() => { const b = [...document.querySelectorAll('button')].find(x => x.getAttribute('aria-label') === '关闭包仓库'); if (b) b.click(); return !!b })()`)
  await wait(700)
  const shelfHasPackage = await exec(win, `(() => {
    const text = document.querySelector('[data-combat-analysis-dialog]')?.innerText || ''
    return text.includes('已导入的增减益包') && text.includes('增减益包')
  })()`)
  report.checks.packageShelfHasPackage = shelfHasPackage

  // 悬停/点击包卡片，检查悬停面板
  const packageCardOpened = await exec(win, `(() => {
    const cards = [...document.querySelectorAll('button')].filter(b => b.getAttribute('aria-expanded') !== null && (b.innerText || '').includes('增减益包'))
    if (!cards.length) return false
    if (cards[0].getAttribute('aria-expanded') !== 'true') cards[0].click()
    return true
  })()`)
  await wait(500)
  const packagePopoverText = await exec(win, `document.querySelector('[data-combat-analysis-dialog]')?.innerText || ''`)
  report.checks.packagePopover = packageCardOpened && packagePopoverText.includes('覆盖到包') && packagePopoverText.includes('移除包') && packagePopoverText.includes('包面板用于')
  report.screenshotPackagePopover = await shot(win, path.join(OUT_DIR, 'combat-v2-package-popover.png'))

  // 包内条目可以单独编辑（改完再覆盖回包）
  const packageBuffEditorOpened = await exec(win, `(() => {
    const b = [...document.querySelectorAll('button')].find(x => (x.getAttribute('aria-label') || '').startsWith('编辑包内'))
    if (!b) return false
    b.click(); return true
  })()`)
  await wait(800)
  const packageBuffEditorText = await exec(win, `(() => {
    const modal = [...document.querySelectorAll('[data-ui-glass-dialog]')].find(d => (d.innerText || '').includes('编辑增益'))
    return modal ? modal.innerText || '' : ''
  })()`)
  report.checks.packageBuffEditable = packageBuffEditorOpened && packageBuffEditorText.includes('编辑增益') && packageBuffEditorText.includes('攻击力')
  await exec(win, `(() => { const b = [...document.querySelectorAll('button')].find(x => x.getAttribute('aria-label') === '关闭编辑'); if (b) b.click(); return !!b })()`)
  await wait(400)

  // 新建差分
  const libraryOpened2 = await exec(win, `(() => {
    const b = [...document.querySelectorAll('button')].find(x => (x.innerText || '').trim() === '包仓库')
    if (!b) return false
    b.click(); return true
  })()`)
  await wait(800)
  const diffOpened = await exec(win, `(() => {
    const modal = [...document.querySelectorAll('[data-ui-glass-dialog]')].find(d => (d.innerText || '').includes('增减益包仓库'))
    const b = modal ? [...modal.querySelectorAll('button')].find(x => (x.innerText || '').trim() === '新建差分') : null
    if (!b) return false
    b.click(); return true
  })()`)
  await wait(800)
  const diffModalText = await exec(win, `(() => {
    const modal = [...document.querySelectorAll('[data-ui-glass-dialog]')].find(d => (d.innerText || '').includes('新建差分包'))
    return modal ? modal.innerText || '' : ''
  })()`)
  report.checks.packageDiffOpened = libraryOpened2 && diffOpened && diffModalText.includes('新建差分包')
  report.checks.packageDiffAddControls = diffModalText.includes('新建条目') && diffModalText.includes('从当前分析添加')
  const diffSaved = await exec(win, `(() => {
    const modal = [...document.querySelectorAll('[data-ui-glass-dialog]')].find(d => (d.innerText || '').includes('新建差分包'))
    const b = modal ? [...modal.querySelectorAll('button')].find(x => (x.innerText || '').trim() === '保存包') : null
    if (!b) return false
    b.click(); return true
  })()`)
  await wait(1500)
  const libraryAfterDiff = await exec(win, `(() => {
    const modal = [...document.querySelectorAll('[data-ui-glass-dialog]')].find(d => (d.innerText || '').includes('增减益包仓库'))
    return modal ? modal.innerText || '' : ''
  })()`)
  report.checks.packageDiffSaved = diffSaved && /2 个变体/.test(libraryAfterDiff) && libraryAfterDiff.includes('C2')
  await exec(win, `(() => { const b = [...document.querySelectorAll('button')].find(x => x.getAttribute('aria-label') === '关闭包仓库'); if (b) b.click(); return !!b })()`)
  await wait(600)

  // 变体轮盘切换
  const wheelOpened = await exec(win, `(() => {
    const cards = [...document.querySelectorAll('button')].filter(b => b.getAttribute('aria-expanded') !== null && (b.innerText || '').includes('增减益包'))
    if (!cards.length) return false
    if (cards[0].getAttribute('aria-expanded') !== 'true') cards[0].click()
    return true
  })()`)
  await wait(600)
  const wheelVisible = await exec(win, `(() => (document.querySelector('[data-combat-analysis-dialog]')?.innerText || '').includes('变体轮盘'))()`)
  const switched = await exec(win, `(() => {
    const buttons = [...document.querySelectorAll('button')].filter(b => (b.innerText || '').trim().startsWith('C2') && (b.title || '').includes('C2'))
    if (!buttons.length) return false
    buttons[buttons.length - 1].click()
    return true
  })()`)
  await wait(600)
  const cardAfterSwitch = await exec(win, `(() => {
    const cards = [...document.querySelectorAll('button')].filter(b => b.getAttribute('aria-expanded') !== null && (b.innerText || '').includes('增减益包'))
    return cards[0] ? cards[0].innerText || '' : ''
  })()`)
  report.checks.packageWheelSwitch = wheelOpened && wheelVisible && switched && cardAfterSwitch.includes('C2')

  // ── 测试组合：保存 → 勾选对比 → 载入 ──
  const comboSaved = await exec(win, `(() => {
    const b = [...document.querySelectorAll('button')].find(x => (x.innerText || '').trim() === '保存当前')
    if (!b) return false
    b.click(); return true
  })()`)
  await wait(1400)
  const combosText = await exec(win, `document.querySelector('[data-combat-analysis-dialog]')?.innerText || ''`)
  report.checks.comboSaved = comboSaved && combosText.includes('组合 1')
  const renameOpened = await exec(win, `(() => {
    const b = [...document.querySelectorAll('button')].find(x => (x.getAttribute('aria-label') || '').startsWith('重命名组合'))
    if (!b) return false
    b.click(); return true
  })()`)
  await wait(300)
  const renameFilled = await exec(win, `(() => {
    const input = [...document.querySelectorAll('input')].find(x => (x.getAttribute('aria-label') || '').startsWith('重命名组合'))
    if (!input) return false
    const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set
    setter.call(input, '重命名测试组合')
    input.dispatchEvent(new Event('input', { bubbles: true }))
    return true
  })()`)
  await wait(200)
  const renameSaved = await exec(win, `(() => {
    const b = [...document.querySelectorAll('button')].find(x => x.getAttribute('aria-label') === '确认重命名')
    if (!b) return false
    b.click(); return true
  })()`)
  await wait(1000)
  const afterRenameText = await exec(win, `document.querySelector('[data-combat-analysis-dialog]')?.innerText || ''`)
  report.checks.comboRenamed = renameOpened && renameFilled && renameSaved && afterRenameText.includes('重命名测试组合')

  const comboCompared = await exec(win, `(() => {
    const b = [...document.querySelectorAll('button')].find(x => (x.getAttribute('aria-label') || '').startsWith('加入对比'))
    if (!b) return false
    b.click(); return true
  })()`)
  await wait(700)
  const compareText = await exec(win, `document.querySelector('[data-combat-analysis-dialog]')?.innerText || ''`)
  report.checks.comboCompare = comboCompared && compareText.includes('多组合对比') && compareText.includes('当前编辑') && compareText.includes('当前配装') && compareText.includes('配装方案')
  report.screenshotCombos = await shot(win, path.join(OUT_DIR, 'combat-v2-combos.png'))
  const comboLoaded = await exec(win, `(() => {
    const b = [...document.querySelectorAll('button')].find(x => (x.innerText || '').trim() === '载入')
    if (!b) return false
    b.click(); return true
  })()`)
  await wait(700)
  const afterLoadText = await exec(win, `document.querySelector('[data-combat-analysis-dialog]')?.innerText || ''`)
  report.checks.comboLoaded = comboLoaded && afterLoadText.includes('已载入测试组合')

  // 覆盖 / 删除组合
  await exec(win, `(() => { window.confirm = () => true; return true })()`)
  const comboOverwritten = await exec(win, `(() => {
    const b = [...document.querySelectorAll('button')].find(x => (x.innerText || '').trim() === '覆盖')
    if (!b) return false
    b.click(); return true
  })()`)
  await wait(900)
  const afterOverwriteText = await exec(win, `document.querySelector('[data-combat-analysis-dialog]')?.innerText || ''`)
  report.checks.comboOverwritten = comboOverwritten && afterOverwriteText.includes('已用当前配置覆盖组合')
  const comboDeleted = await exec(win, `(() => {
    const b = [...document.querySelectorAll('button')].find(x => (x.getAttribute('aria-label') || '').startsWith('删除组合'))
    if (!b) return false
    b.click(); return true
  })()`)
  await wait(900)
  const afterDeleteText = await exec(win, `document.querySelector('[data-combat-analysis-dialog]')?.innerText || ''`)
  report.checks.comboDeleted = comboDeleted
    && afterDeleteText.includes('还没有') && afterDeleteText.includes('测试组合')
    && !afterDeleteText.includes('其他角色的测试组合')
  const foreignComboDeleted = await exec(win, `window.electronAPI.combatCombosDelete('ui-smoke-foreign-combo')`)
  report.checks.comboForeignCleanup = foreignComboDeleted?.success === true

  // ── 自身候选包：按钮 → 保存包弹窗（或提示没有候选） ──
  const candidateClicked = await exec(win, `(() => {
    const b = [...document.querySelectorAll('button')].find(x => (x.innerText || '').trim() === '候选包')
    if (!b) return false
    b.click(); return true
  })()`)
  await wait(1200)
  const candidateState = await exec(win, `(() => {
    const modal = [...document.querySelectorAll('[data-ui-glass-dialog]')].find(d => (d.innerText || '').includes('新建增减益包'))
    const main = document.querySelector('[data-combat-analysis-dialog]')
    return { modal: modal ? modal.innerText || '' : '', main: main ? main.innerText || '' : '' }
  })()`)
  report.checks.candidatePackage = candidateClicked && (
    candidateState.modal.includes('自动识别候选')
    || candidateState.main.includes('没有识别到可打包的自身增益候选')
  )
  if (candidateState.modal) {
    await exec(win, `(() => { const b = [...document.querySelectorAll('button')].find(x => x.getAttribute('aria-label') === '关闭保存包'); if (b) b.click(); return !!b })()`)
    await wait(400)
  }

  // ── 开发者转移：用户库 ⇄ 基准库 ──
  await exec(win, `(() => { window.confirm = () => true; return true })()`)
  await exec(win, `(() => {
    const b = [...document.querySelectorAll('button')].find(x => (x.innerText || '').trim() === '包仓库')
    if (b) b.click()
    return !!b
  })()`)
  await wait(800)
  const transferToBaseline = await exec(win, `(() => {
    const modal = [...document.querySelectorAll('[data-ui-glass-dialog]')].find(d => (d.innerText || '').includes('增减益包仓库'))
    const b = modal ? [...modal.querySelectorAll('button')].find(x => (x.innerText || '').trim() === '转入基准库') : null
    if (!b) return false
    b.click(); return true
  })()`)
  await wait(1500)
  const libraryAfterBaseline = await exec(win, `(() => {
    const modal = [...document.querySelectorAll('[data-ui-glass-dialog]')].find(d => (d.innerText || '').includes('增减益包仓库'))
    return modal ? modal.innerText || '' : ''
  })()`)
  report.checks.devTransferToBaseline = transferToBaseline && libraryAfterBaseline.includes('基准库') && libraryAfterBaseline.includes('转出基准库')
  const transferToUser = await exec(win, `(() => {
    const modal = [...document.querySelectorAll('[data-ui-glass-dialog]')].find(d => (d.innerText || '').includes('增减益包仓库'))
    const b = modal ? [...modal.querySelectorAll('button')].find(x => (x.innerText || '').trim() === '转出基准库') : null
    if (!b) return false
    b.click(); return true
  })()`)
  await wait(1500)
  const libraryAfterUser = await exec(win, `(() => {
    const modal = [...document.querySelectorAll('[data-ui-glass-dialog]')].find(d => (d.innerText || '').includes('增减益包仓库'))
    return modal ? modal.innerText || '' : ''
  })()`)
  report.checks.devTransferToUser = transferToUser && libraryAfterUser.includes('用户库') && libraryAfterUser.includes('转入基准库')
  await exec(win, `(() => { const b = [...document.querySelectorAll('button')].find(x => x.getAttribute('aria-label') === '关闭包仓库'); if (b) b.click(); return !!b })()`)
  await wait(500)

  // 滚到完整计算过程并截图
  await exec(win, `(() => {
    const hit = [...document.querySelectorAll('*')].find(el => (el.textContent || '').trim() === '完整计算过程')
    if (hit) hit.scrollIntoView({ block: 'start' })
    return !!hit
  })()`)
  await wait(900)
  report.screenshotProcess = await shot(win, path.join(OUT_DIR, 'combat-v2-process.png'))
  const processText = await exec(win, `document.querySelector('[data-combat-analysis-dialog]')?.innerText || ''`)
  report.checks.processZones = ['基础区', '增伤区', '防御区', '抗性区', '双暴区', '擢升区', '最终伤害'].every((key) => processText.includes(key))
  // 词条权重：旧「每词条成长性收益」保留为局部 +1 展示；写入配装权重改用从零开始平均的整体权重。
  report.checks.growthDefaultOpen = await exec(win, `(() => {
    const details = [...document.querySelectorAll('[data-combat-analysis-dialog] details')].find(d => (d.innerText || '').includes('每词条成长性收益'))
    return Boolean(details?.open)
  })()`)
  const growthOpened = await exec(win, `(() => {
    const details = [...document.querySelectorAll('[data-combat-analysis-dialog] details')].find(d => (d.innerText || '').includes('每词条成长性收益'))
    if (!details) return false
    if (!details.open) details.querySelector('summary')?.click()
    return true
  })()`)
  await waitFor(win, `(() => {
    const details = [...document.querySelectorAll('[data-combat-analysis-dialog] details')].find(d => (d.innerText || '').includes('每词条成长性收益'))
    const b = details ? [...details.querySelectorAll('button')].find(x => (x.innerText || '').includes('写入配装权重')) : null
    return Boolean(b && !b.disabled)
  })()`, 'growth weights ready', 8000)
  const growthText = await exec(win, `(() => {
    const details = [...document.querySelectorAll('[data-combat-analysis-dialog] details')].find(d => (d.innerText || '').includes('每词条成长性收益'))
    return details ? details.innerText || '' : ''
  })()`)
  report.checks.growthSections = growthOpened && growthText.includes('局部边际收益') && growthText.includes('整体成长性权重')
  const growthWrote = await exec(win, `(() => {
    const details = [...document.querySelectorAll('[data-combat-analysis-dialog] details')].find(d => (d.innerText || '').includes('每词条成长性收益'))
    const b = details ? [...details.querySelectorAll('button')].find(x => (x.innerText || '').includes('写入配装权重')) : null
    if (!b || b.disabled) return false
    b.click()
    return true
  })()`)
  await wait(500)
  const growthNotice = await exec(win, `(document.querySelector('[data-combat-analysis-dialog]')?.innerText || '').includes('已写入配装权重')`)
  report.checks.growthWeightsApplied = growthWrote && growthNotice
  // 关闭编辑器（如果还开着）
  await exec(win, `(() => { const b = [...document.querySelectorAll('button')].find(x => x.getAttribute('aria-label') === '关闭编辑'); if (b) b.click(); return !!b })()`)
  await wait(300)
  report.verdict = Object.entries(report.checks).filter(([key, value]) => key !== 'hasErrorText' && !value).length === 0 && !report.checks.hasErrorText
  return report
}

let started = false
app.on('browser-window-created', (_e, win) => {
  if (started) return
  win.webContents.once('did-finish-load', async () => {
    if (started) return
    started = true
    try {
      win.setSize(1500, 960)
      win.show()
      win.focus()
      await wait(500)
      const report = await run(win)
      finish(report, report.verdict ? 0 : 1)
    } catch (e) {
      try { await shot(win, path.join(OUT_DIR, 'combat-v2-error.png')) } catch (_) {}
      finish({ error: String((e && e.stack) || e) }, 1)
    }
  })
})
setTimeout(() => finish({ error: 'watchdog 240s' }, 1), 240000)
require(path.join(PROJECT_ROOT, 'electron', 'main.js'))
