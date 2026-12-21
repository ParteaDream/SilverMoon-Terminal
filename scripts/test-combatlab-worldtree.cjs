#!/usr/bin/env electron
/**
 * 世界树 ↔ 提瓦特实战分析局 双向联调。
 *
 * 覆盖：
 *   1. 世界树 → 账号 → 角色 → 圣遗物分配建议 → 载入已保存方案
 *   2. 实战最佳搭配搜索（使用方案里的 v2 实战配置）
 *   3. 点「实战分析」→ 实战分析局自动带入当前面板 + 推荐配装
 *   4. 分析局点「去世界树找圣遗物」→ 世界树重新打开圣遗物分配建议
 *
 * Run: env -u ELECTRON_RUN_AS_NODE electron scripts/test-combatlab-worldtree.cjs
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
sweepLeftovers(['silvermoon-combatlab-link-'])

const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'silvermoon-combatlab-link-'))
const profileDir = path.join(tmpRoot, 'profile')
const dataDir = path.join(tmpRoot, 'data')
fs.mkdirSync(profileDir, { recursive: true })
fs.mkdirSync(dataDir, { recursive: true })
for (const f of ['silvermoon_terminal.db', 'user.db', 'user.json']) {
  const src = path.join(REAL_DATA, f)
  if (fs.existsSync(src)) fs.copyFileSync(src, path.join(dataDir, f))
}
// 最小图包：来源选择的圣遗物图标断言需要真的能读到图（1x1 透明 PNG，按文件名主干命中）。
const testImagesDir = path.join(dataDir, 'images-Test', 'RelicIcon')
fs.mkdirSync(testImagesDir, { recursive: true })
const TINY_PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64')
for (const icon of ['UI_RelicIcon_15048_4', 'UI_RelicIcon_15009_3']) {
  fs.writeFileSync(path.join(testImagesDir, `${icon}.png`), TINY_PNG)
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
  try { fs.writeSync(1, `\n===COMBATLAB-WORLDTREE===\n${JSON.stringify(payload, null, 2)}\n`) } catch (_) {}
  process.exitCode = code
  setTimeout(() => { try { app.exit(code) } catch (_) { process.exit(code) } }, 150)
}

const wait = ms => new Promise(r => setTimeout(r, ms))
const exec = (win, code) => win.webContents.executeJavaScript(code, true)
async function waitFor(win, expression, label, timeoutMs = 60000) {
  const deadline = Date.now() + timeoutMs
  let lastError = ''
  while (Date.now() < deadline) {
    try { if (await exec(win, expression)) return } catch (e) { lastError = e.message }
    await wait(150)
  }
  throw new Error(`timeout waiting for ${label}${lastError ? `（${lastError}）` : ''}`)
}
async function shot(win, file) {
  const img = await win.webContents.capturePage()
  fs.writeFileSync(file, img.toPNG())
  return path.basename(file)
}
function estimateNextValue(text, label) {
  const lines = String(text || '').split('\n').map((line) => line.trim())
  const index = lines.indexOf(label)
  if (index < 0) return null
  // 结果页每一行依次是：标签 / 差值 / 当前 / 新方案
  const raw = lines[index + 3]
  if (raw == null) return null
  const value = Number(String(raw).replace(/[,%]/g, ''))
  return Number.isFinite(value) ? value : null
}

async function clickByText(win, selector, text) {
  return exec(win, `(() => {
    const el = [...document.querySelectorAll(${JSON.stringify(selector)})].find(b => (b.textContent || '').includes(${JSON.stringify(text)}))
    if (el) { el.click(); return true }
    const leaf = [...document.querySelectorAll('div,span')].find(node => node.children.length === 0 && (node.textContent || '').includes(${JSON.stringify(text)}))
    if (leaf) { leaf.click(); return true }
    return false
  })()`)
}

async function run(win) {
  await waitFor(win, `!!document.querySelector('main')`, 'app shell')
  await wait(1000)
  await exec(win, `location.hash = '#/terminal'`)
  await waitFor(win, `location.hash.includes('/terminal') && !!document.querySelector('[data-desktop-icon]')`, 'terminal page', 20000)
  await wait(400)
  await exec(win, `document.querySelector('[data-app-id="library"]').click()`)
  await waitFor(win, `[...document.querySelectorAll('span')].some(el => (el.textContent || '').trim() === '世界树')`, 'worldtree in library', 15000)
  await exec(win, `[...document.querySelectorAll('span')].find(el => (el.textContent || '').trim() === '世界树').click()`)
  await waitFor(win, `!!document.querySelector('[data-window-root]') && (document.body.innerText.includes('个账号') || document.body.innerText.includes('登录并爬取数据'))`, 'worldtree home', 20000)
  await wait(800)
  // 资源库是从 Dock 打开的浮层；启动应用后手动收起，避免截图和点击被它盖住
  try {
    await exec(win, `document.querySelector('[data-app-id="library"]')?.click()`)
    await wait(300)
  } catch (_) {}
  await waitFor(win, `document.body.innerText.includes('薰菓茶')`, 'account row', 15000)

  const accountClicked = await clickByText(win, 'button', '薰菓茶')
  await waitFor(win, `document.body.innerText.includes('概览') && document.body.innerText.includes('角色')`, 'worldtree account view', 30000)
  await wait(800)
  const tabClicked = await exec(win, `(() => {
    const tab = [...document.querySelectorAll('button')].find(b => (b.textContent || '').trim().startsWith('角色('))
    if (!tab) return false
    tab.click()
    return true
  })()`)
  await wait(500)
  const charClicked = await clickByText(win, 'button', '玛薇卡')
  await wait(500)
  const optimizerClicked = await clickByText(win, 'button', '圣遗物分配建议')
  await waitFor(win, `!!document.querySelector('[data-artifact-optimizer-panel]')`, 'artifact optimizer', 15000)
  await wait(700)

  // 已保存方案：载入第一个计划，拿到 v2 实战配置 + 推荐配装
  const loadedPlan = await clickByText(win, 'button', '载入配置')
  await waitFor(win, `document.body.innerText.includes('实战最佳搭配')`, 'combat search panel', 15000)
  await wait(600)

  const searchPanelBefore = await exec(win, `(() => {
    const panel = document.querySelector('[data-combat-artifact-search]')
    const text = panel?.innerText || ''
    return { found: !!panel, text: text.slice(0, 240), hasSearch: text.includes('搜索实战最佳搭配') }
  })()`)
  const worldtreeShot = await shot(win, path.join(OUT_DIR, 'combatlab-worldtree-search.png'))

  // 展开折叠面板，再搜索
  const expanded = await exec(win, `(() => {
    const panel = document.querySelector('[data-combat-artifact-search]')
    const btn = [...(panel?.querySelectorAll('button') || [])].find(b => (b.textContent || '').trim().startsWith('实战最佳搭配'))
    if (!btn) return false
    btn.click()
    return true
  })()`)
  await wait(400)
  await exec(win, `document.querySelector('[data-combat-artifact-search]')?.scrollIntoView({ block: 'center' })`)
  await wait(300)
  const searchClicked = await clickByText(win, '[data-combat-artifact-search] button', '搜索实战最佳搭配')
  await waitFor(win, `(() => {
    const panel = document.querySelector('[data-combat-artifact-search]')
    const text = panel?.innerText || ''
    return !!panel && (text.includes('应用为配装方案') || text.includes('没有找到') || text.includes('搜索失败') || text.includes('没有可计算的方案'))
  })()`, 'combat search result', 60000)
  const searchResult = await exec(win, `(() => {
    const panel = document.querySelector('[data-combat-artifact-search]')
    const text = panel?.innerText || ''
    return { text, hasResult: text.includes('应用为配装方案'), error: text.includes('搜索失败') || text.includes('没有找到') }
  })()`)
  const searchShot = await shot(win, path.join(OUT_DIR, 'combatlab-worldtree-result.png'))
  const optimizerEstimate = await exec(win, `(() => {
    const panel = document.querySelector('[data-artifact-optimizer-panel]')
    const text = panel?.innerText || ''
    const index = text.indexOf('换装后面板估算')
    return index >= 0 ? text.slice(index, index + 900) : ''
  })()`)

  // 世界树 → 实战分析局
  const combatClicked = await exec(win, `(() => {
    const btn = [...document.querySelectorAll('[data-artifact-optimizer-panel] button')].find(b => (b.textContent || '').trim() === '实战分析')
    if (!btn) return false
    btn.click()
    return true
  })()`)
  await waitFor(win, `!!document.querySelector('[data-combatlab-root]')`, 'combatlab root', 20000)
  await waitFor(win, `!!document.querySelector('[data-combat-analysis-dialog]')`, 'combatlab analysis dialog', 20000)
  await wait(1200)
  const linked = await exec(win, `(() => {
    const dialog = document.querySelector('[data-combat-analysis-dialog]')
    const text = dialog?.innerText || ''
    return {
      hasDialog: !!dialog,
      damageCards: dialog ? dialog.querySelectorAll('[data-damage-card]').length : 0,
      names: [...(dialog?.querySelectorAll('[data-damage-card]') || [])].map(el => el.getAttribute('data-damage-card')),
      text: text.slice(0, 240),
    }
  })()`)
  const linkedShot = await shot(win, path.join(OUT_DIR, 'combatlab-from-worldtree.png'))

  // 增益编辑器回归：真实鼠标勾选词条后再点数字框，勾选与可输入性不能被重置。
  // 分析局的 char 是父级每次渲染构造的面板对象；只要编辑器重置 effect 依赖它，
  // 窗口置顶的 mousedown 重渲染就会清空草稿（勾选取消、输入框禁用）。
  const buffAddClicked = await exec(win, `(() => {
    const dialog = document.querySelector('[data-combat-analysis-dialog]')
    const btn = dialog ? [...dialog.querySelectorAll('button')].find(b => (b.innerText || '').trim() === '增益') : null
    if (!btn) return false
    btn.click()
    return true
  })()`)
  let buffEditorOpened = false
  try {
    await waitFor(win, `[...document.querySelectorAll('[data-ui-glass-dialog]')].some(d => (d.innerText || '').includes('添加增益'))`, 'buff editor', 15000)
    buffEditorOpened = true
  } catch (_) {}
  let sourcePicker = { opened: false, artifactTab: false, furnace: false, ritual: false, closed: false }
  let buffStatInput = { ok: false, reason: buffAddClicked ? 'editor not opened' : 'add button missing' }
  if (buffEditorOpened) {
    await wait(600)
    const statRow = await exec(win, `(() => {
      const editor = [...document.querySelectorAll('[data-ui-glass-dialog]')].find(d => (d.innerText || '').includes('添加增益'))
      if (!editor) return null
      const rows = [...editor.querySelectorAll('div')].filter(d => d.querySelector(':scope > input[type=checkbox]') && d.querySelector(':scope > span > input[type=number]'))
      const row = rows.find(d => (d.querySelector(':scope > span')?.textContent || '').trim() === '攻击力')
      if (!row) return null
      row.scrollIntoView({ block: 'center' })
      const cb = row.querySelector(':scope > input[type=checkbox]')
      const input = row.querySelector(':scope > span > input[type=number]')
      const cr = cb.getBoundingClientRect()
      const ir = input.getBoundingClientRect()
      return {
        checkbox: { x: Math.round(cr.left + cr.width / 2), y: Math.round(cr.top + cr.height / 2) },
        input: { x: Math.round(ir.left + ir.width / 2), y: Math.round(ir.top + ir.height / 2) },
      }
    })()`)
    await wait(250)
    const readStat = () => exec(win, `(() => {
      const editor = [...document.querySelectorAll('[data-ui-glass-dialog]')].find(d => (d.innerText || '').includes('添加增益'))
      if (!editor) return { open: false }
      const rows = [...editor.querySelectorAll('div')].filter(d => d.querySelector(':scope > input[type=checkbox]') && d.querySelector(':scope > span > input[type=number]'))
      const row = rows.find(d => (d.querySelector(':scope > span')?.textContent || '').trim() === '攻击力')
      const cb = row?.querySelector(':scope > input[type=checkbox]')
      const input = row?.querySelector(':scope > span > input[type=number]')
      return { open: true, checked: Boolean(cb?.checked), disabled: Boolean(input?.disabled), value: input?.value ?? '' }
    })()`)
    const clickAt = async (pt) => {
      win.webContents.sendInputEvent({ type: 'mouseDown', x: pt.x, y: pt.y, button: 'left', clickCount: 1 })
      await wait(40)
      win.webContents.sendInputEvent({ type: 'mouseUp', x: pt.x, y: pt.y, button: 'left', clickCount: 1 })
    }
    if (statRow) {
      await clickAt(statRow.checkbox)
      await wait(350)
      const afterCheck = await readStat()
      await clickAt(statRow.input)
      await wait(350)
      const afterStatClick = await readStat()
      for (const ch of '100') {
        win.webContents.sendInputEvent({ type: 'char', keyCode: ch })
        await wait(40)
      }
      await wait(250)
      const afterType = await readStat()
      buffStatInput = {
        ok: Boolean(afterCheck.checked && afterStatClick.checked && !afterStatClick.disabled && afterType.value === '100'),
        afterCheck, afterStatClick, afterType,
      }
    } else {
      buffStatInput = { ok: false, reason: 'attack row missing' }
    }
    // 来源选择：圣遗物图标要能显示（image 为空时回退部位图）。
    const openSourcePicker = await exec(win, `(() => {
      const editor = [...document.querySelectorAll('[data-ui-glass-dialog]')].find(d => (d.innerText || '').includes('添加增益'))
      const btn = editor ? [...editor.querySelectorAll('button')].find(b => (b.getAttribute('aria-label') || '') === '选择增益来源') : null
      if (!btn) return false
      btn.click()
      return true
    })()`)
    if (openSourcePicker) {
      try {
        await waitFor(win, `!!document.querySelector('[aria-label="搜索来源名称"]')`, 'source picker', 10000)
        sourcePicker.opened = true
      } catch (_) {}
    }
    if (sourcePicker.opened) {
      sourcePicker.artifactTab = await exec(win, `(() => {
        const dialog = [...document.querySelectorAll('[data-ui-glass-dialog]')].find(d => d.querySelector('[aria-label="搜索来源名称"]'))
        const chip = dialog ? [...dialog.querySelectorAll('button')].find(b => (b.innerText || '').trim() === '圣遗物') : null
        if (!chip) return false
        chip.click()
        return true
      })()`)
      await wait(600)
      const findSourceIcon = async (name) => {
        await exec(win, `(() => {
          const el = document.querySelector('[aria-label="搜索来源名称"]')
          if (!el) return false
          const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set
          setter.call(el, ${JSON.stringify(name)})
          el.dispatchEvent(new Event('input', { bubbles: true }))
          return true
        })()`)
        try {
          await waitFor(win, `(() => {
            const dialog = [...document.querySelectorAll('[data-ui-glass-dialog]')].find(d => d.querySelector('[aria-label="搜索来源名称"]'))
            if (!dialog) return false
            return [...dialog.querySelectorAll('button')].some(b => (b.innerText || '').trim() === ${JSON.stringify(name)} && b.querySelector('img'))
          })()`, `来源图标 ${name}`, 8000)
          return true
        } catch (_) { return false }
      }
      sourcePicker.furnace = await findSourceIcon('炉火融炼之心')
      sourcePicker.ritual = await findSourceIcon('祭火之人')
      sourcePicker.closed = await exec(win, `(() => {
        const b = [...document.querySelectorAll('[aria-label="关闭来源选择"]')][0]
        if (!b) return false
        b.click()
        return true
      })()`)
      await wait(300)
    }
    await clickByText(win, '[data-ui-glass-dialog] button', '取消')
    await wait(400)
  }
  const buffEditorClosed = await exec(win, `![...document.querySelectorAll('[data-ui-glass-dialog]')].some(d => (d.innerText || '').includes('添加增益'))`)

  // 保存当前为包：分析局的 GOOD 是合成数据（角色/武器 key 为空），新建草稿的 owner
  // 会回退成数字 id；打开弹窗时不能因为 ownerKey 是数字而崩（曾报
  // ownerKey.includes is not a function）。
  const packageSaveClicked = await exec(win, `(() => {
    const dialog = document.querySelector('[data-combat-analysis-dialog]')
    const btn = dialog ? [...dialog.querySelectorAll('button')].find(b => (b.innerText || '').includes('保存当前为包')) : null
    if (!btn) return false
    btn.click()
    return true
  })()`)
  let packageEditorOpened = false
  try {
    await waitFor(win, `[...document.querySelectorAll('[data-ui-glass-dialog]')].some(d => (d.innerText || '').includes('新建增减益包'))`, 'save package editor', 15000)
    packageEditorOpened = true
  } catch (_) {}
  const packageEditor = await exec(win, `(() => {
    const d = [...document.querySelectorAll('[data-ui-glass-dialog]')].find(x => (x.innerText || '').includes('新建增减益包'))
    if (!d) return { open: false }
    const text = d.innerText || ''
    return { open: true, hasOwnerField: text.includes('包关联来源'), text: text.slice(0, 160) }
  })()`)
  const packageEditorClosed = await exec(win, `(() => {
    const b = [...document.querySelectorAll('button')].find(x => x.getAttribute('aria-label') === '关闭保存包')
    if (!b) return false
    b.click()
    return true
  })()`)
  await wait(400)

  const db = await exec(win, `(async () => {
    const res = await window.electronAPI.combatLabLoadoutsList()
    const list = res?.loadouts || []
    const current = list.find(l => l.name.includes('当前面板'))
    const recommended = list.find(l => l.name.includes('推荐配装'))
    const snapshotOf = (row) => row?.data?.snapshot?.panel ? {
      hp: row.data.snapshot.panel.hp,
      atk: row.data.snapshot.panel.atk,
      def: row.data.snapshot.panel.def,
      em: row.data.snapshot.panel.em,
      critRate: row.data.snapshot.panel.critRate,
      critDMG: row.data.snapshot.panel.critDMG,
      er: row.data.snapshot.panel.er,
    } : null
    return {
      success: res?.success,
      count: list.length,
      names: list.map(l => l.name).slice(0, 10),
      currentWeapon: current?.data?.weapon ? {
        name: current.data.weapon.name,
        secondaryLabel: current.data.weapon.secondaryLabel,
        secondaryValue: current.data.weapon.secondaryValue,
        baseAtk: current.data.weapon.baseAtk,
      } : null,
      currentSnapshot: snapshotOf(current),
      recommendedSnapshot: snapshotOf(recommended),
    }
  })()`)

  // 推荐配装面板应与结果页「换装后面板估算」的新方案逐项一致
  const estimateValues = {
    hp: estimateNextValue(optimizerEstimate, '生命值'),
    atk: estimateNextValue(optimizerEstimate, '攻击力'),
    def: estimateNextValue(optimizerEstimate, '防御力'),
    em: estimateNextValue(optimizerEstimate, '元素精通'),
    critRate: estimateNextValue(optimizerEstimate, '暴击率（总）'),
    critDMG: estimateNextValue(optimizerEstimate, '暴击伤害'),
    er: estimateNextValue(optimizerEstimate, '元素充能效率'),
  }
  const recommended = db.recommendedSnapshot || {}
  const panelParity = {
    hp: Math.abs((recommended.hp || 0) - (estimateValues.hp ?? 0)) < 0.5,
    atk: Math.abs((recommended.atk || 0) - (estimateValues.atk ?? 0)) < 0.5,
    def: Math.abs((recommended.def || 0) - (estimateValues.def ?? 0)) < 0.5,
    em: Math.abs((recommended.em || 0) - (estimateValues.em ?? 0)) < 0.5,
    critRate: Math.abs((recommended.critRate || 0) - (estimateValues.critRate ?? 0)) < 0.05,
    critDMG: Math.abs((recommended.critDMG || 0) - (estimateValues.critDMG ?? 0)) < 0.05,
    er: Math.abs((recommended.er || 0) - (estimateValues.er ?? 0)) < 0.05,
  }
  const panelParityOk = Object.values(panelParity).every(Boolean)

  // 实战分析局 → 世界树
  const backClicked = await clickByText(win, '[data-combat-analysis-dialog] button', '去世界树找圣遗物')
  await wait(900)
  await waitFor(win, `!!document.querySelector('[data-artifact-optimizer-panel]')`, 'worldtree optimizer after jump back', 20000)
  const back = await exec(win, `(() => {
    const panel = document.querySelector('[data-artifact-optimizer-panel]')
    const text = panel?.innerText || ''
    return { visible: !!panel, hasSearch: text.includes('实战最佳搭配'), hasLoadout: text.includes('已从「提瓦特实战分析局」带入') }
  })()`)
  const backShot = await shot(win, path.join(OUT_DIR, 'combatlab-back-to-worldtree.png'))

  const ok = Boolean(
    accountClicked && tabClicked && charClicked && optimizerClicked && loadedPlan &&
    searchPanelBefore.found && searchPanelBefore.hasSearch &&
    searchClicked && searchResult.hasResult &&
    combatClicked && linked.hasDialog && linked.damageCards >= 2 &&
    db.success && db.count >= 2 &&
    db.currentWeapon?.secondaryValue > 0 &&
    Boolean(db.currentSnapshot) && Boolean(db.recommendedSnapshot) && panelParityOk &&
    backClicked && back.visible && back.hasSearch &&
    buffEditorClosed && buffStatInput.ok &&
    sourcePicker.opened && sourcePicker.artifactTab && sourcePicker.furnace && sourcePicker.ritual && sourcePicker.closed &&
    packageSaveClicked && packageEditorOpened && packageEditor.hasOwnerField && packageEditorClosed
  )
  return {
    ok,
    accountClicked, tabClicked, charClicked, optimizerClicked, loadedPlan,
    searchPanelBefore, expanded, searchClicked, searchResult,
    optimizerEstimate, estimateValues, panelParity, panelParityOk,
    combatClicked, linked, db, backClicked, back,
    buffAddClicked, buffEditorOpened, buffEditorClosed, buffStatInput, sourcePicker,
    packageSaveClicked, packageEditorOpened, packageEditor, packageEditorClosed,
    shots: [worldtreeShot, searchShot, linkedShot, backShot],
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
setTimeout(() => finish({ ok: false, error: 'watchdog 240s' }, 1), 180000)
require(path.join(PROJECT_ROOT, 'electron', 'main.js'))
