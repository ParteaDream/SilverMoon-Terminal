#!/usr/bin/env electron
/**
 * 神区话鉴 · 端到端视觉/行为核验
 *
 * 流程：终端桌面图标 → 存档库 → 新建话鉴（角色 + 自定义物品）→ 排行编辑器
 *      → 点击入榜 → 右键切外观 → 纵横切换 → 右键加入档间区 → 返回存档库
 *      → 缩略图/列表视图 → 重命名 → 重新打开验证自动保存
 *
 * Run: env -u ELECTRON_RUN_AS_NODE electron scripts/shot-shenqu.cjs
 *
 * 磁盘安全：图包一律走 scripts/lib/sandbox.cjs 的 cloneTree（APFS 写时复制）。
 */
const { app, dialog } = require('electron')
const fs = require('fs')
const os = require('os')
const path = require('path')
const crypto = require('crypto')

app.commandLine.appendSwitch('no-sandbox')
app.commandLine.appendSwitch('disable-gpu')
app.commandLine.appendSwitch('disable-gpu-sandbox')
app.disableHardwareAcceleration()

const PROJECT_ROOT = path.resolve(__dirname, '..')
const REAL_DATA = '/Users/stargomia/Files/GenshinWikiData'
const OUT_DIR = path.join(PROJECT_ROOT, '.shenqu-preview')
fs.mkdirSync(OUT_DIR, { recursive: true })
const SHARE_PATH = path.join(OUT_DIR, 'share-export.png')
const H_SHARE_PATH = path.join(OUT_DIR, 'share-horizontal.png')
let shareDialogPath = SHARE_PATH
let lastSaveOptions = null
// 端到端测试不真的弹系统保存框：把保存对话框固定到预览目录，
// 其余逻辑（canvas 生成 → base64 → 主进程写盘）仍走真实 IPC。
dialog.showSaveDialog = async (_win, options) => {
  lastSaveOptions = options || null
  return { canceled: false, filePath: shareDialogPath }
}

function fingerprintDb() {
  try {
    return crypto.createHash('sha256').update(fs.readFileSync(path.join(REAL_DATA, 'user.db'))).digest('hex')
  } catch (_) { return null }
}
const REAL_DB_BEFORE = fingerprintDb()

const { cloneTree, sweepLeftovers, makeCleanup, installCleanupHook, guardSandboxSize, volumeFreeBytes } =
  require('./lib/sandbox.cjs')
sweepLeftovers(['silvermoon-shenqu-'])
const freeBeforeClone = volumeFreeBytes(os.tmpdir())

const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'silvermoon-shenqu-'))
const profileDir = path.join(tmpRoot, 'profile')
const dataDir = path.join(tmpRoot, 'data')
fs.mkdirSync(profileDir, { recursive: true })
fs.mkdirSync(dataDir, { recursive: true })

// 只复刻基准库；user.db 故意不复制，测试从「没有 user.db」开始，
// 由主进程在首次保存时创建，这样不会受真实库里已有存档/自定义物品影响。
{
  const src = path.join(REAL_DATA, 'silvermoon_terminal.db')
  if (fs.existsSync(src)) fs.copyFileSync(src, path.join(dataDir, 'silvermoon_terminal.db'))
}
for (const entry of fs.readdirSync(REAL_DATA)) {
  if (!entry.startsWith('images-')) continue
  const src = path.join(REAL_DATA, entry)
  if (!fs.statSync(src).isDirectory()) continue
  cloneTree(src, path.join(dataDir, entry))
}
let userJson = {}
try { userJson = JSON.parse(fs.readFileSync(path.join(REAL_DATA, 'user.json'), 'utf8')) } catch (_) {}
userJson.terminalDesktopIcons = { shenquhuajian: { col: 0, row: 0 } }
fs.writeFileSync(path.join(dataDir, 'user.json'), JSON.stringify(userJson, null, 2))
fs.writeFileSync(path.join(profileDir, 'config.json'),
  JSON.stringify({ dbDir: dataDir, activeBaseDb: 'silvermoon_terminal.db' }, null, 2))
guardSandboxSize(tmpRoot, { freeBefore: freeBeforeClone, label: 'shot-shenqu.cjs' })

app.setPath('userData', profileDir)
Object.defineProperty(app, 'isPackaged', { value: true, configurable: true })
process.env.SILVERMOON_DISABLE_DEVTOOLS = '1'

let finished = false
const cleanup = makeCleanup(tmpRoot)
installCleanupHook(cleanup)
const wait = ms => new Promise(r => setTimeout(r, ms))
const REPORT = { ok: false, steps: [], shots: [], errors: [] }
let win = null

function finish(code = 0) {
  if (finished) return
  finished = true
  try {
    const after = fingerprintDb()
    REPORT.steps.push({ step: 'real-db-untouched', same: after === REAL_DB_BEFORE })
    if (after !== REAL_DB_BEFORE) { REPORT.ok = false; REPORT.error = '真实 user.db 被写入' }
  } catch (_) {}
  try {
    const src = path.join(dataDir, 'user.db')
    if (fs.existsSync(src)) fs.copyFileSync(src, path.join(OUT_DIR, 'last-user.db'))
  } catch (_) {}
  cleanup()
  try { fs.writeSync(1, `\n===SHENQU===\n${JSON.stringify(REPORT, null, 2)}\n`) } catch (_) {}
  setTimeout(() => { try { app.exit(code) } catch (_) { process.exit(code) } }, 150)
}

const exec = (code) => win.webContents.executeJavaScript(code, true)
async function waitFor(expr, label, timeoutMs = 30000) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    try { if (await exec(expr)) return true } catch (_) {}
    await wait(100)
  }
  throw new Error('timeout waiting for ' + label)
}
async function shot(name) {
  const img = await win.webContents.capturePage()
  const file = path.join(OUT_DIR, name)
  fs.writeFileSync(file, img.toPNG())
  REPORT.shots.push(name)
  return file
}

async function readPngInfo(file) {
  try {
    if (!fs.existsSync(file)) return null
    const buf = fs.readFileSync(file)
    if (buf.length < 24) return null
    if (!(buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47)) return null
    return { bytes: buf.length, width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) }
  } catch (_) { return null }
}

async function waitForPng(file, timeoutMs = 25000) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    const info = await readPngInfo(file)
    if (info) return info
    await wait(250)
  }
  return null
}

const IN_WIN = `(() => {
  const roots = [...document.querySelectorAll('[data-window-root]')]
  return roots.find(r => r.innerText.includes('神区话鉴')) || null
})()`
const winText = `(() => { const r = ${IN_WIN}; return r ? r.innerText : '' })()`
const clickText = (txt) => `(() => {
  const root = ${IN_WIN}
  if (!root) return false
  const b = [...root.querySelectorAll('button')].find(x => x.innerText.includes(${JSON.stringify(txt)}))
  if (b) { b.click(); return true }
  return false
})()`
const globalMenuButton = (txt) => `(() => {
  const menu = document.querySelector('[role="menu"]')
  if (!menu) return false
  const b = [...menu.querySelectorAll('[role="menuitem"]')].find(x => x.innerText.includes(${JSON.stringify(txt)}))
  if (b) { b.click(); return true }
  return false
})()`
const TOP_DIALOG = `(() => {
  const all = [...document.querySelectorAll('[data-overlay-dialog]')].filter(el => el.getClientRects().length > 0)
  return all[all.length - 1] || null
})()`
const clickTextInTop = (txt) => `(() => {
  const root = ${TOP_DIALOG}
  if (!root) return false
  const b = [...root.querySelectorAll('button')].find(x => x.innerText.includes(${JSON.stringify(txt)}))
  if (b) { b.click(); return true }
  return false
})()`
const topDialogText = `(() => { const r = ${TOP_DIALOG}; return r ? r.innerText : '' })()`
const clickTextExactInTop = (txt) => `(() => {
  const root = ${TOP_DIALOG}
  if (!root) return false
  const b = [...root.querySelectorAll('button')].find(x => x.innerText.trim() === ${JSON.stringify(txt)})
  if (b) { b.click(); return true }
  return false
})()`

async function run() {
  REPORT.steps.push({ step: 'start' })
  await waitFor(`!!document.querySelector('#root')`, 'react root')
  await exec(`location.hash = '#/terminal'`)
  await waitFor(`!!document.querySelector('[data-desktop-icon="shenquhuajian"]')`, 'desktop icon', 20000)
  await wait(500)
  await exec(`(() => {
    const el = document.querySelector('[data-desktop-icon="shenquhuajian"]')
    if (!el) return false
    el.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, clientX: 0, clientY: 0, button: 0 }))
    el.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, clientX: 0, clientY: 0, button: 0 }))
    el.dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: 0, clientY: 0, button: 0 }))
    return true
  })()`)
  await waitFor(`document.body.innerText.includes('新建话鉴')`, 'archive library', 30000)
  await wait(1200)
  await shot('01-library-empty.png')
  REPORT.steps.push({ step: 'library', text: (await exec(winText)).slice(0, 240) })

  // 新建
  await exec(clickText('新建话鉴'))
  await waitFor(`document.body.innerText.includes('创建并进入')`, 'create dialog', 20000)
  await wait(600)
  await shot('02-create.png')

  // 自定义板块 → 添加一个无图自定义物品
  await exec(`(() => {
    const root = ${TOP_DIALOG}
    const b = root && [...root.querySelectorAll('button')].find(x => x.innerText.trim().startsWith('自定义'))
    if (b) { b.click(); return true }
    return false
  })()`)
  await wait(500)
  REPORT.steps.push({ step: 'custom-section', text: (await exec(topDialogText)).slice(0, 260) })
  await exec(clickTextInTop('添加自定义'))
  await waitFor(`document.body.innerText.includes('添加自定义物品')`, 'custom item dialog', 15000)
  await exec(`(() => {
    const root = ${TOP_DIALOG}
    const input = root && [...root.querySelectorAll('input')].find(i => (i.placeholder || '').includes('提瓦特煎蛋'))
    if (!input) return false
    const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set
    setter.call(input, '测试自定义物品')
    input.dispatchEvent(new Event('input', { bubbles: true }))
    return true
  })()`)
  await wait(300)
  await shot('03-custom-item.png')
  await exec(clickTextInTop('加入全局库'))
  await wait(1800)
  await shot('04-create-custom.png')
  const createState = await exec(`(() => {
    const root = ${TOP_DIALOG}
    const t = root ? root.innerText : ''
    return { hasCustom: t.includes('测试自定义物品'), hasCreate: t.includes('创建并进入') }
  })()`)
  REPORT.steps.push({ step: 'custom-item', ...createState })

  await exec(clickTextInTop('创建并进入'))
  await waitFor(`(() => { const r = ${IN_WIN}; return !!r && r.innerText.includes('可选区') && r.innerText.includes('夯') })()`, 'editor', 30000)
  await wait(1800)
  await shot('05-editor-empty.png')
  const poolCount = await exec(`(() => document.querySelectorAll('[data-shenqu-pool-item]').length)()`)
  REPORT.steps.push({ step: 'editor', poolCount })

  // 点击前 6 个未上榜物品加入「夯」
  for (let i = 0; i < 6; i++) {
    const ok = await exec(`(() => {
      const b = [...document.querySelectorAll('[data-shenqu-pool-item]')].find(x => x.getAttribute('draggable') !== 'false')
      if (!b) return false
      b.click(); return true
    })()`)
    if (!ok) break
    await wait(250)
  }
  await wait(900)
  const boardState = await exec(`(() => ({
    cards: document.querySelectorAll('[data-shenqu-card]').length,
    hang: document.querySelectorAll('[data-shenqu-container="hang"] [data-shenqu-card]').length,
    placed: [...document.querySelectorAll('[data-shenqu-pool-item]')].filter(x => x.getAttribute('draggable') === 'false').length,
    text: (${IN_WIN}) ? (${IN_WIN}).innerText.slice(0, 200) : '',
  }))()`)
  REPORT.steps.push({ step: 'board', ...boardState })
  await shot('06-editor-board.png')

  // 可选区收起 / 展开
  await exec(`(() => {
    const root = ${IN_WIN}
    const b = root && root.querySelector('button[aria-label="收起可选区"]')
    if (b) { b.click(); return true }
    return false
  })()`)
  await wait(500)
  const collapsedState = await exec(`(() => ({
    poolCards: document.querySelectorAll('[data-shenqu-pool-item]').length,
    expandBtn: !!document.querySelector('button[aria-label="展开可选区"]'),
  }))()`)
  await shot('06b-pool-collapsed.png')
  await exec(`(() => {
    const root = ${IN_WIN}
    const b = root && root.querySelector('button[aria-label="展开可选区"]')
    if (b) { b.click(); return true }
    return false
  })()`)
  await wait(700)
  const expandedCount = await exec(`(() => document.querySelectorAll('[data-shenqu-pool-item]').length)()`)
  REPORT.steps.push({ step: 'pool-collapse', ...collapsedState, expandedCount })
  await shot('06c-pool-expanded.png')

  // 右键第一张卡 → 选立绘
  await exec(`(() => {
    const card = document.querySelector('[data-shenqu-card] button')
    if (!card) return false
    const r = card.getBoundingClientRect()
    card.dispatchEvent(new MouseEvent('contextmenu', {
      bubbles: true, cancelable: true, button: 2,
      clientX: r.left + 12, clientY: r.top + 12,
    }))
    return true
  })()`)
  await wait(500)
  const menuText = await exec(`(() => { const m = document.querySelector('[role="menu"]'); return m ? m.innerText : '' })()`)
  REPORT.steps.push({ step: 'appearance-menu', text: menuText.slice(0, 300) })
  await shot('07-context-menu.png')
  const picked = await exec(globalMenuButton('立绘'))
  REPORT.steps.push({ step: 'pick-splash', picked })
  await wait(900)
  await shot('08-after-splash.png')

  // 切横向
  await exec(`(() => {
    const root = ${IN_WIN}
    const b = root && root.querySelector('button[aria-label="横向版式"]')
    if (b) { b.click(); return true }
    return false
  })()`)
  await wait(1200)
  await shot('09-horizontal.png')
  await exec(`(() => {
    const root = ${IN_WIN}
    const b = root && root.querySelector('button[aria-label="纵向版式"]')
    if (b) { b.click(); return true }
    return false
  })()`)
  await wait(800)

  // 右键一个未上榜物品 → 加入「夯与顶级之间」
  await exec(`(() => {
    const b = [...document.querySelectorAll('[data-shenqu-pool-item]')].find(x => x.getAttribute('draggable') !== 'false')
    if (!b) return false
    const r = b.getBoundingClientRect()
    b.dispatchEvent(new MouseEvent('contextmenu', {
      bubbles: true, cancelable: true, button: 2,
      clientX: r.left + 10, clientY: r.top + 10,
    }))
    return true
  })()`)
  await wait(500)
  const gapMenu = await exec(`(() => { const m = document.querySelector('[role="menu"]'); return m ? m.innerText : '' })()`)
  REPORT.steps.push({ step: 'pool-menu', text: gapMenu.slice(0, 300) })
  await exec(globalMenuButton('夯与顶级之间'))
  await wait(900)
  const gapCount = await exec(`(() => document.querySelectorAll('[data-shenqu-container="hang-top"] [data-shenqu-card]').length)()`)
  REPORT.steps.push({ step: 'gap', gapCount })
  await shot('10-gap.png')

  // 拖动稳定性：拖拽经过档位 / 夹缝时，已有卡片与档位/夹缝的让位尺寸都不能变化
  let dragStability = { ok: false, reason: 'not-run' }
  try {
    await exec(`(() => {
      window.__shenquSnap = () => {
        const rect = el => { const r = el.getBoundingClientRect(); return [Math.round(r.left), Math.round(r.top), Math.round(r.width), Math.round(r.height)] }
        const cards = [...document.querySelectorAll('[data-shenqu-card]')].map(el => [el.getAttribute('data-shenqu-key'), ...rect(el)])
        const containers = [...document.querySelectorAll('[data-shenqu-container]')].map(el => [el.getAttribute('data-shenqu-container'), ...rect(el)])
        const hang = document.querySelector('[data-shenqu-container="hang"]')
        const scroll = hang && hang.closest('.overflow-auto')
        const counts = {}
        const active = []
        for (const el of document.querySelectorAll('[data-shenqu-container]')) {
          const id = el.getAttribute('data-shenqu-container')
          counts[id] = el.querySelectorAll('[data-shenqu-card]').length
          if (el.getAttribute('data-drop-active') === '1') active.push(id)
        }
        return {
          cards, containers, counts, active,
          scrollTop: scroll ? Math.round(scroll.scrollTop) : null,
          markers: document.querySelectorAll('[data-shenqu-drop-marker]').length,
        }
      }
      return true
    })()`)
    const before = await exec(`window.__shenquSnap()`)
    await exec(`(() => {
      const dt = new DataTransfer()
      const mk = (type, x, y) => {
        const ev = new Event(type, { bubbles: true, cancelable: true })
        Object.defineProperty(ev, 'dataTransfer', { value: dt })
        Object.defineProperty(ev, 'clientX', { value: x })
        Object.defineProperty(ev, 'clientY', { value: y })
        return ev
      }
      const src = document.querySelector('[data-shenqu-container="hang"] [data-shenqu-card] button')
      const top = document.querySelector('[data-shenqu-container="top"]')
      if (!src || !top) return false
      window.__shenquDragSrc = src
      window.__shenquMk = mk
      const r = src.getBoundingClientRect()
      src.dispatchEvent(mk('dragstart', r.left + r.width / 2, r.top + r.height / 2))
      const tr = top.getBoundingClientRect()
      top.dispatchEvent(mk('dragover', tr.left + tr.width / 2, tr.top + tr.height / 2))
      return true
    })()`)
    await wait(400)
    const tierSnap = await exec(`window.__shenquSnap()`)
    await exec(`(() => {
      const gap = document.querySelector('[data-shenqu-container="hang-top"]')
      const src = window.__shenquDragSrc
      const mk = window.__shenquMk
      if (!gap || !src || !mk) return false
      const gr = gap.getBoundingClientRect()
      gap.dispatchEvent(mk('dragover', gr.left + gr.width / 2, gr.top + gr.height / 2))
      return true
    })()`)
    await wait(400)
    const gapSnap = await exec(`window.__shenquSnap()`)
    await shot('10a-drag-hover.png')
    // 空夹缝：从整行带子的最右侧进入，验证识别区确实是整行（而不是中间一小块），
    // 并且空容器不画那条居中的指示线。
    const emptyGapId = await exec(`(() => {
      const empty = [...document.querySelectorAll('[data-shenqu-container]')].find(el => {
        const id = el.getAttribute('data-shenqu-container') || ''
        return id.includes('-') && el.querySelectorAll('[data-shenqu-card]').length === 0
      })
      if (!empty) return ''
      const id = empty.getAttribute('data-shenqu-container')
      window.__shenquEmptyGapId = id
      window.__shenquEmptyGapEl = empty
      const r = empty.getBoundingClientRect()
      window.__shenquEmptyGapPoint = { x: r.right - 8, y: r.top + r.height / 2 }
      return id
    })()`)
    const emptyGapHover = await exec(`(() => {
      const src = window.__shenquDragSrc
      const mk = window.__shenquMk
      const pt = window.__shenquEmptyGapPoint
      if (!src || !mk || !pt) return false
      window.__shenquEmptyGapEl.dispatchEvent(mk('dragover', pt.x, pt.y))
      return true
    })()`)
    await wait(350)
    const emptyGapSnap = await exec(`window.__shenquSnap()`)
    await exec(`(() => {
      const src = window.__shenquDragSrc
      if (src) src.dispatchEvent(window.__shenquMk('dragend', 0, 0))
      return true
    })()`)
    await wait(300)
    const after = await exec(`window.__shenquSnap()`)
    const same = (a, b) => JSON.stringify(a) === JSON.stringify(b)
    const tierCardsStable = same(before.cards, tierSnap.cards)
    const tierContainersStable = same(before.containers, tierSnap.containers)
    const gapCardsStable = same(before.cards, gapSnap.cards)
    const gapContainersStable = same(before.containers, gapSnap.containers)
    const scrollStable = before.scrollTop === tierSnap.scrollTop && before.scrollTop === gapSnap.scrollTop
    const tierMarkerExpected = (tierSnap.counts?.top || 0) > 0 ? 1 : 0
    const gapMarkerExpected = (gapSnap.counts?.['hang-top'] || 0) > 0 ? 1 : 0
    const tierMarkerOk = tierSnap.markers === tierMarkerExpected
    const gapMarkerOk = gapSnap.markers === gapMarkerExpected
    const emptyGapMarkerOk = emptyGapSnap.markers === 0
    const activeOk = (tierSnap.active || []).includes('top')
      && (gapSnap.active || []).includes('hang-top')
      && emptyGapId && (emptyGapSnap.active || []).includes(emptyGapId)
    const afterClean = (after.active || []).length === 0 && after.markers === 0
    const problems = []
    if (!tierCardsStable) problems.push('拖过档位时已有卡片位置变化')
    if (!tierContainersStable) problems.push('拖过档位时档位/夹缝尺寸变化')
    if (!gapCardsStable) problems.push('拖过夹缝时已有卡片位置变化')
    if (!gapContainersStable) problems.push('拖过夹缝时档位/夹缝尺寸变化')
    if (!scrollStable) problems.push('拖动稳定性检查期间榜单被意外滚动')
    if (!tierMarkerOk) problems.push(`档位指示线数量异常（有物品应为 1，实际 ${tierSnap.markers}）`)
    if (!gapMarkerOk) problems.push(`夹缝指示线数量异常（有物品应为 1，实际 ${gapSnap.markers}）`)
    if (!emptyGapMarkerOk) problems.push(`空夹缝不应画指示线，实际 ${emptyGapSnap.markers}`)
    if (!activeOk) problems.push(`整行命中区没有覆盖到目标（档位 ${(tierSnap.active || []).join(',')} / 夹缝 ${(gapSnap.active || []).join(',')} / 空夹缝 ${(emptyGapSnap.active || []).join(',')}）`)
    if (!afterClean) problems.push('拖动结束后命中态/指示线没有清空')
    if (!emptyGapHover) problems.push('空夹缝远端命中测试没有执行')
    dragStability = {
      ok: problems.length === 0, problems,
      tierCardsStable, tierContainersStable, gapCardsStable, gapContainersStable, scrollStable,
      tierMarkers: tierSnap.markers, gapMarkers: gapSnap.markers,
      emptyGapId, emptyGapMarkers: emptyGapSnap.markers,
      active: emptyGapSnap.active,
    }
  } catch (e) {
    dragStability = { ok: false, reason: e.message }
  }
  REPORT.steps.push({ step: 'drag-stability', ...dragStability })

  // 真实拖拽：可选区 → 顶级；再把人上人卡拖回顶级
  const dragState = await exec(`(() => {
    const dt = new DataTransfer()
    const mk = (type, x, y) => {
      const ev = new Event(type, { bubbles: true, cancelable: true })
      Object.defineProperty(ev, 'dataTransfer', { value: dt })
      Object.defineProperty(ev, 'clientX', { value: x })
      Object.defineProperty(ev, 'clientY', { value: y })
      return ev
    }
    const src = [...document.querySelectorAll('[data-shenqu-pool-item]')].find(x => x.getAttribute('draggable') !== 'false')
    const target = document.querySelector('[data-shenqu-container="top"]')
    if (!src || !target) return { ok: false, reason: 'missing source/target' }
    const tr = target.getBoundingClientRect()
    const sx = tr.left + tr.width / 2
    const sy = tr.top + tr.height / 2
    const payload = { key: src.getAttribute('data-shenqu-pool-item') }
    src.dispatchEvent(mk('dragstart', sx, sy))
    target.dispatchEvent(mk('dragover', sx, sy))
    target.dispatchEvent(mk('drop', sx, sy))
    src.dispatchEvent(mk('dragend', sx, sy))
    return { ok: true, payload }
  })()`)
  await wait(900)
  const topAfter = await exec(`(() => document.querySelectorAll('[data-shenqu-container="top"] [data-shenqu-card]').length)()`)
  REPORT.steps.push({ step: 'drag-pool-to-top', ...dragState, topAfter })
  await shot('10b-drag-top.png')

  // 榜单内拖拽：夯 → 人上人
  const dragState2 = await exec(`(() => {
    const dt = new DataTransfer()
    const mk = (type, x, y) => {
      const ev = new Event(type, { bubbles: true, cancelable: true })
      Object.defineProperty(ev, 'dataTransfer', { value: dt })
      Object.defineProperty(ev, 'clientX', { value: x })
      Object.defineProperty(ev, 'clientY', { value: y })
      return ev
    }
    const src = document.querySelector('[data-shenqu-container="hang"] [data-shenqu-card] button')
    const target = document.querySelector('[data-shenqu-container="human"]')
    if (!src || !target) return { ok: false, reason: 'missing source/target' }
    const tr = target.getBoundingClientRect()
    const sx = tr.left + tr.width / 2
    const sy = tr.top + tr.height / 2
    src.dispatchEvent(mk('dragstart', sx, sy))
    target.dispatchEvent(mk('dragover', sx, sy))
    target.dispatchEvent(mk('drop', sx, sy))
    src.dispatchEvent(mk('dragend', sx, sy))
    return { ok: true }
  })()`)
  await wait(900)
  const dragCounts = await exec(`(() => ({
    hang: document.querySelectorAll('[data-shenqu-container="hang"] [data-shenqu-card]').length,
    human: document.querySelectorAll('[data-shenqu-container="human"] [data-shenqu-card]').length,
    total: document.querySelectorAll('[data-shenqu-card]').length,
  }))()`)
  REPORT.steps.push({ step: 'drag-board-to-human', ...dragState2, ...dragCounts })
  await shot('10c-drag-human.png')

  // 编辑范围：加入一件武器
  await exec(clickText('编辑范围'))
  await waitFor(`document.body.innerText.includes('编辑可选范围')`, 'scope dialog', 15000)
  await wait(400)
  await exec(`(() => {
    const root = ${TOP_DIALOG}
    const b = root && [...root.querySelectorAll('button')].find(x => x.innerText.trim().startsWith('武器'))
    if (b) { b.click(); return true }
    return false
  })()`)
  await wait(500)
  const pickedWeapon = await exec(`(() => {
    const root = ${TOP_DIALOG}
    const grid = root && root.querySelector('[role="group"][aria-label*="可选物品"]')
    const b = grid && grid.querySelector('button')
    if (!b) return null
    const key = b.getAttribute('data-shenqu-pool-item') || null
    b.click()
    return { key, pressed: b.getAttribute('aria-pressed') }
  })()`)
  await wait(400)
  await exec(clickTextInTop('应用范围'))
  await wait(1200)
  const scopeState = await exec(`(() => ({
    pool: document.querySelectorAll('[data-shenqu-pool-item]').length,
    weapons: document.querySelectorAll('[data-shenqu-pool-item^="weapon:"]').length,
    board: document.querySelectorAll('[data-shenqu-card]').length,
  }))()`)
  REPORT.steps.push({ step: 'scope-add-weapon', pickedWeapon, ...scopeState })
  await shot('10d-scope-added.png')

  // 武器右键：菜单里必须有全局的装备图 / 武器图切换
  await exec(`(() => {
    const b = document.querySelector('[data-shenqu-pool-item^="weapon:"]')
    if (!b) return false
    const r = b.getBoundingClientRect()
    b.dispatchEvent(new MouseEvent('contextmenu', {
      bubbles: true, cancelable: true, button: 2,
      clientX: r.left + 10, clientY: r.top + 10,
    }))
    return true
  })()`)
  await wait(500)
  const weaponMenu = await exec(`(() => { const m = document.querySelector('[role="menu"]'); return m ? m.innerText : '' })()`)
  REPORT.steps.push({ step: 'weapon-menu', text: weaponMenu.slice(0, 300) })
  await shot('10e-weapon-menu.png')
  const weaponPicked = await exec(globalMenuButton('武器图片（全部武器）'))
  await wait(700)
  REPORT.steps.push({ step: 'weapon-mode-icon', picked: weaponPicked })

  // 把榜单卡片拖回可选区 = 移出排行榜（物品仍留在可选区）
  const beforePoolDrop = await exec(`(() => document.querySelectorAll('[data-shenqu-card]').length)()`)
  const poolDrop = await exec(`(() => {
    const dt = new DataTransfer()
    const mk = (type, x, y) => {
      const ev = new Event(type, { bubbles: true, cancelable: true })
      Object.defineProperty(ev, 'dataTransfer', { value: dt })
      Object.defineProperty(ev, 'clientX', { value: x })
      Object.defineProperty(ev, 'clientY', { value: y })
      return ev
    }
    const src = document.querySelector('[data-shenqu-container="hang"] [data-shenqu-card] button')
    const pool = document.querySelector('[data-shenqu-pool]')
    if (!src || !pool) return { ok: false, reason: 'missing source/pool' }
    const key = src.closest('[data-shenqu-card]').getAttribute('data-shenqu-key')
    const r = pool.getBoundingClientRect()
    const x = r.left + r.width / 2
    const y = r.top + r.height / 2
    src.dispatchEvent(mk('dragstart', x, y))
    pool.dispatchEvent(mk('dragover', x, y))
    pool.dispatchEvent(mk('drop', x, y))
    src.dispatchEvent(mk('dragend', x, y))
    return { ok: true, key }
  })()`)
  await wait(900)
  const afterPoolDrop = await exec(`(() => ({
    total: document.querySelectorAll('[data-shenqu-card]').length,
    remainingHang: document.querySelectorAll('[data-shenqu-container="hang"] [data-shenqu-card]').length,
  }))()`)
  const removedKey = poolDrop?.key || ''
  const poolCardAfter = removedKey
    ? await exec(`(() => {
        const card = document.querySelector('[data-shenqu-pool-item="' + ${JSON.stringify(removedKey)} + '"]')
        return { draggable: card ? card.getAttribute('draggable') : null, found: !!card }
      })()`)
    : { draggable: null, found: false }
  REPORT.steps.push({
    step: 'drag-back-to-pool',
    ...poolDrop,
    before: beforePoolDrop,
    after: afterPoolDrop.total,
    remainingHang: afterPoolDrop.remainingHang,
    poolCard: poolCardAfter,
  })
  await shot('10d2-pool-drop.png')

  // 分享：竖向导出当前排行板 PNG（保存对话框已在测试里固定到预览目录）
  try { fs.unlinkSync(SHARE_PATH) } catch (_) {}
  shareDialogPath = SHARE_PATH
  await exec(clickText('分享'))
  const verticalShare = await waitForPng(SHARE_PATH)
  const shareDefaultName = String(lastSaveOptions?.defaultPath || '')
  const shareState = { exported: !!verticalShare, defaultName: shareDefaultName, ...(verticalShare || {}) }
  REPORT.steps.push({ step: 'share-vertical', ...shareState })
  if (shareState.exported) await shot('10f-share.png')

  // 分享：横向版式再导一张，验证横向 canvas 版式
  await exec(`(() => {
    const root = ${IN_WIN}
    const b = root && root.querySelector('button[aria-label="横向版式"]')
    if (b) { b.click(); return true }
    return false
  })()`)
  await wait(900)
  try { fs.unlinkSync(H_SHARE_PATH) } catch (_) {}
  shareDialogPath = H_SHARE_PATH
  await exec(clickText('分享'))
  const horizontalShare = await waitForPng(H_SHARE_PATH)
  const hShareDefaultName = String(lastSaveOptions?.defaultPath || '')
  const hShareState = { exported: !!horizontalShare, defaultName: hShareDefaultName, ...(horizontalShare || {}) }
  REPORT.steps.push({ step: 'share-horizontal', ...hShareState })
  if (hShareState.exported) await shot('10g-share-horizontal-ui.png')
  await exec(`(() => {
    const root = ${IN_WIN}
    const b = root && root.querySelector('button[aria-label="纵向版式"]')
    if (b) { b.click(); return true }
    return false
  })()`)
  await wait(600)

  // 返回存档库（自动保存）
  await exec(clickText('存档库'))
  await waitFor(`document.body.innerText.includes('新建话鉴') && !document.body.innerText.includes('可选区')`, 'back to library', 20000)
  await wait(1200)
  await shot('11-library-thumbnail.png')
  const libraryState = await exec(`(() => {
    const card = document.querySelector('[data-shenqu-archive-id]')
    return {
      archives: document.querySelectorAll('[data-shenqu-archive-id]').length,
      coverImgs: card ? card.querySelectorAll('img').length : 0,
      text: (${IN_WIN}) ? (${IN_WIN}).innerText.slice(0, 240) : '',
      cardText: card ? card.innerText : '',
    }
  })()`)
  REPORT.steps.push({ step: 'library-saved', ...libraryState })

  // 列表视图
  await exec(`(() => {
    const root = ${IN_WIN}
    const b = root && root.querySelector('button[aria-label="列表视图"]')
    if (b) { b.click(); return true }
    return false
  })()`)
  await wait(700)
  await shot('12-library-list.png')

  // 重命名
  await exec(`(() => {
    const root = ${IN_WIN}
    const b = root && [...root.querySelectorAll('button')].find(x => (x.getAttribute('aria-label') || '').startsWith('重命名'))
    if (b) { b.click(); return true }
    return false
  })()`)
  await waitFor(`document.body.innerText.includes('话鉴名称')`, 'rename dialog', 10000)
  await exec(`(() => {
    const root = ${TOP_DIALOG}
    const input = root && root.querySelector('input')
    if (!input) return false
    input.focus(); input.select()
    const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set
    setter.call(input, '年终话鉴')
    input.dispatchEvent(new Event('input', { bubbles: true }))
    return true
  })()`)
  await wait(300)
  await exec(clickTextInTop('保存'))
  await wait(1200)
  const renamed = await exec(`(() => document.body.innerText.includes('年终话鉴'))()`)
  REPORT.steps.push({ step: 'rename', renamed })
  await shot('13-library-renamed.png')

  // 重新打开，验证排行与外观落库
  await exec(`(() => {
    const card = document.querySelector('[data-shenqu-archive-id]')
    const b = card && card.querySelector('button')
    if (b) { b.click(); return true }
    return false
  })()`)
  await waitFor(`(() => { const r = ${IN_WIN}; return !!r && r.innerText.includes('可选区') && r.innerText.includes('年终话鉴') })()`, 'reopen editor', 20000)
  await wait(1500)
  const reopenState = await exec(`(() => ({
    cards: document.querySelectorAll('[data-shenqu-card]').length,
    hang: document.querySelectorAll('[data-shenqu-container="hang"] [data-shenqu-card]').length,
    gap: document.querySelectorAll('[data-shenqu-container="hang-top"] [data-shenqu-card]').length,
    custom: !!document.querySelector('[data-shenqu-pool-item^="custom:"]'),
    name: (${IN_WIN}) ? (${IN_WIN}).innerText.includes('年终话鉴') : false,
  }))()`)
  REPORT.steps.push({ step: 'reopen', ...reopenState })
  await shot('14-reopen.png')

  // 删除存档（确认框）
  await exec(clickText('存档库'))
  await waitFor(`document.body.innerText.includes('新建话鉴') && !document.body.innerText.includes('可选区')`, 'back before delete', 20000)
  await wait(700)
  await exec(`(() => {
    const card = document.querySelector('[data-shenqu-archive-id]')
    const b = card && [...card.querySelectorAll('button')].find(x => (x.getAttribute('aria-label') || '').startsWith('删除'))
    if (b) { b.click(); return true }
    return false
  })()`)
  await waitFor(`document.body.innerText.includes('删除话鉴')`, 'delete confirm', 10000)
  await exec(clickTextExactInTop('删除'))
  await wait(1200)
  const deleted = await exec(`(() => document.body.innerText.includes('还没有任何话鉴'))()`)
  REPORT.steps.push({ step: 'delete', deleted })
  await shot('15-after-delete.png')

  const poolDropOk = !!poolDrop?.ok && afterPoolDrop.total === beforePoolDrop - 1 && poolCardAfter.draggable === 'true'
  const shareNameOk = shareDefaultName.startsWith('从夯到拉-') && hShareDefaultName.startsWith('从夯到拉-')
  REPORT.ok = reopenState.cards > 0 && reopenState.gap > 0 && reopenState.name && deleted && shareState.exported && hShareState.exported && poolDropOk && shareNameOk && dragStability?.ok
  if (!REPORT.ok) REPORT.error = '重新打开后排行/档间区/名称不完整，或删除存档未生效，或分享图未导出，或拖回可选区未生效，或拖动时布局不稳定'
  finish(REPORT.ok ? 0 : 1)
}

app.on('web-contents-created', (_e, wc) => {
  wc.on('console-message', (_event, level, message, line, sourceId) => {
    if (level >= 2) {
      REPORT.errors.push({ level, message: String(message).slice(0, 500), line, source: String(sourceId || '').slice(-80) })
    }
  })
  wc.on('render-process-gone', (_event, details) => {
    REPORT.errors.push({ rendererGone: details?.reason || 'unknown' })
  })
})

app.whenReady().then(async () => {
  try {
    const { BrowserWindow } = require('electron')
    const deadline = Date.now() + 30000
    while (Date.now() < deadline) {
      const wins = BrowserWindow.getAllWindows()
      if (wins.length) { win = wins[0]; break }
      await wait(100)
    }
    if (!win) throw new Error('main window not created')
    await run()
  } catch (e) {
    REPORT.ok = false
    REPORT.error = String((e && e.stack) || e)
    REPORT.errors.push({ fatal: REPORT.error })
    try { if (win) await shot('99-failure.png') } catch (_) {}
    finish(1)
  }
})

setTimeout(() => {
  REPORT.ok = false
  REPORT.error = REPORT.error || 'watchdog 300s'
  finish(1)
}, 300000)

require(path.join(PROJECT_ROOT, 'electron', 'main.js'))
