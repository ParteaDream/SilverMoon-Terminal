#!/usr/bin/env electron
/**
 * 幽境危战：缩略图 / 索引表 / 右侧详情栏 / 卡片视图浮动切换 的回归测试。
 *
 * 背景：
 *   · 原来只有一条超长的纵向卡片列表，找某一期要一路滚
 *   · 缩略图视图最初一期占一行、名称压在图片上，既浪费横向空间又看不清名字
 *   · 现在缩略图只展示「绝境」三只 BOSS，名称在图下方，卡片按容器宽度自动排
 *   · 点缩略图卡片 / 索引行 → 右侧展开详情栏（与武器等板块同一套，默认收起）
 *   · 卡片视图滚下去之后，右下角浮动按钮可一键切到另外两种视图
 *
 * Run: env -u ELECTRON_RUN_AS_NODE electron scripts/test-perilous-views.cjs
 *      ... --shot   额外输出截图到 .perilous-preview/
 */
const { app } = require('electron')
const fs = require('fs')
const os = require('os')
const path = require('path')
const { installCleanupHook, sweepLeftovers } = require('./lib/sandbox.cjs')

sweepLeftovers(['silvermoon-perilous-'])

if (process.env.SILVERMOON_TEST_NO_SANDBOX === '1') {
  app.commandLine.appendSwitch('no-sandbox')
  app.commandLine.appendSwitch('disable-gpu')
  app.disableHardwareAcceleration()
}

const PROJECT_ROOT = path.resolve(__dirname, '..')
const DATA_DIRS = ['/Users/stargomia/Files/GenshinWikiData']
const OUT_DIR = path.join(PROJECT_ROOT, '.perilous-preview')
const WANT_SHOT = process.argv.includes('--shot')
const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'silvermoon-perilous-'))
const profileDir = path.join(tmpRoot, 'profile')
const dataDir = path.join(tmpRoot, 'data')
fs.mkdirSync(profileDir, { recursive: true })
fs.mkdirSync(dataDir, { recursive: true })
for (const f of ['silvermoon_terminal.db', 'user.db', 'user.json']) {
  const src = DATA_DIRS.map(d => path.join(d, f)).find(p => fs.existsSync(p))
  if (src) fs.copyFileSync(src, path.join(dataDir, f))
}
fs.writeFileSync(path.join(profileDir, 'config.json'),
  JSON.stringify({ dbDir: dataDir, activeBaseDb: 'silvermoon_terminal.db' }, null, 2))
app.setPath('userData', profileDir)
process.env.SILVERMOON_DISABLE_DEVTOOLS = '1'
Object.defineProperty(app, 'isPackaged', { value: true, configurable: true })

let finished = false
function cleanup() { try { fs.rmSync(tmpRoot, { recursive: true, force: true }) } catch (_) {} }
installCleanupHook(cleanup)
function finish(payload, code) {
  if (finished) return
  finished = true
  try { fs.writeSync(1, `\n===PERILOUS-VIEWS===\n${JSON.stringify(payload, null, 2)}\n`) } catch (_) {}
  process.exitCode = code
  setTimeout(() => { try { app.exit(code) } catch (_) { process.exit(code) } }, 200)
}

const wait = ms => new Promise(r => setTimeout(r, ms))
const exec = (win, code) => win.webContents.executeJavaScript(code, true)
async function waitFor(win, expr, label, timeoutMs = 40000) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    try { if (await exec(win, expr)) return true } catch (_) {}
    await wait(80)
  }
  throw new Error(`timeout waiting for ${label}`)
}
async function shot(win, file) {
  try { win.webContents.invalidate() } catch (_) {}
  await wait(700)
  const img = await win.webContents.capturePage()
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, img.toPNG())
}

const clickView = (label) => `(() => {
  const b = [...document.querySelectorAll('button')].find(x => x.getAttribute('aria-label') === ${JSON.stringify(label)})
  if (!b) return 'not-found'
  b.click()
  return 'ok'
})()`

const LIST_SCROLLER = `(document.querySelector('[data-split-detail] > div > div.overflow-y-auto') || document.querySelector('main'))`

const PROBE = `(() => {
  const root = document.querySelector('[data-split-detail]')
  const panel = root ? root.querySelector('section[data-detail-id]') : null
  const rail = root ? [...root.querySelectorAll('button')].find(b => b.getAttribute('aria-label') === '展开详情栏') : null
  const sep = root ? root.querySelector('[role="separator"]') : null
  const thumbs = [...document.querySelectorAll('[data-perilous-thumb]')]
  const indexTable = [...document.querySelectorAll('main table')].find(t => /版本/.test(t.innerText || ''))
  const rows = indexTable ? [...indexTable.querySelectorAll('tbody tr')] : []
  const dialog = document.querySelector('[role="dialog"][data-overlay]')
  const cards = document.querySelectorAll('[data-challenge-id]')
  const visibleCards = [...cards].filter(el => el.getClientRects().length > 0)

  const thumbInfo = thumbs.map(t => {
    const imgs = [...t.querySelectorAll('.aspect-square')]
    // .aspect-square 就是图片容器，紧随其后的兄弟节点是名称块
    const nameEls = imgs.map(box => box.nextElementSibling).filter(Boolean)
    const overlapping = imgs.filter((img, i) => {
      const n = nameEls[i]
      if (!n) return false
      const ir = img.getBoundingClientRect()
      const nr = n.getBoundingClientRect()
      return nr.top < ir.bottom - 2 && nr.bottom > ir.top + 2
    }).length
    return {
      id: t.getAttribute('data-perilous-thumb'),
      tiles: imgs.length,
      names: nameEls.filter(n => (n.innerText || '').trim()).length,
      overlapping,
      rowKey: Math.round(t.getBoundingClientRect().top),
    }
  })
  const rowsOfThumbs = [...new Set(thumbInfo.map(t => t.rowKey))].length

  let railOverlap = null
  if (rail) {
    const rr = rail.getBoundingClientRect()
    const nav = document.querySelector('[title="上一步"]')
    const nr = nav ? nav.getBoundingClientRect() : null
    railOverlap = nr ? Math.round(nr.right - rr.left) : null
  }

  return {
    hash: location.hash,
    hasSplitRoot: !!root,
    panelOpen: !!panel,
    detailId: panel ? String(panel.getAttribute('data-detail-id')) : null,
    panelText: panel ? (panel.innerText || '').slice(0, 300) : '',
    panelTextAll: panel ? (panel.innerText || '') : '',
    hasRail: !!rail,
    hasSeparator: !!sep,
    railOverlap,
    thumbs: thumbs.length,
    thumbTiles: thumbInfo.length ? thumbInfo[0].tiles : 0,
    thumbNames: thumbInfo.length ? thumbInfo[0].names : 0,
    thumbOverlapping: thumbInfo.reduce((a, t) => a + t.overlapping, 0),
    thumbRows: rowsOfThumbs,
    thumbSample: thumbInfo.slice(0, 3),
    indexRows: rows.length,
    visibleCards: visibleCards.length,
    dialogOpen: !!dialog,
    pressed: {
      card: (document.querySelector('button[aria-label="卡片视图"]') || {}).getAttribute?.('aria-pressed'),
      thumb: (document.querySelector('button[aria-label="缩略图视图"]') || {}).getAttribute?.('aria-pressed'),
      index: (document.querySelector('button[aria-label="索引表视图"]') || {}).getAttribute?.('aria-pressed'),
    },
    floatActions: [...document.querySelectorAll('button[aria-label="切到缩略图视图"], button[aria-label="切到索引表视图"]')]
      .filter(b => b.getClientRects().length > 0).map(b => b.getAttribute('aria-label')),
    toTopVisible: !![...document.querySelectorAll('button[aria-label="返回顶部"]')].find(b => b.getClientRects().length > 0),
  }
})()`

const clickFirstThumb = `(() => {
  const t = document.querySelector('[data-perilous-thumb]')
  if (!t) return 'no-thumb'
  t.click()
  return t.getAttribute('data-perilous-thumb')
})()`

const clickIndexRow = `(() => {
  const t = [...document.querySelectorAll('main table')].find(x => /版本/.test(x.innerText || ''))
  if (!t) return 'no-table'
  const row = t.querySelector('tbody tr')
  if (!row) return 'no-row'
  row.click()
  return row.getAttribute('data-item-id')
})()`

const clickIndexPreview = `(() => {
  const t = [...document.querySelectorAll('main table')].find(x => /版本/.test(x.innerText || ''))
  if (!t) return 'no-table'
  const row = t.querySelector('tbody tr')
  const b = row && [...row.querySelectorAll('button')].find(x => /预览/.test(x.textContent || ''))
  if (!b) return 'no-preview'
  b.click()
  return 'ok'
})()`

const CLOSE_DIALOG = `(() => {
  const d = document.querySelector('[role="dialog"][data-overlay]')
  if (!d) return 'no-dialog'
  const b = [...d.querySelectorAll('button')].find(x => x.getAttribute('aria-label') === '关闭')
  if (!b) return 'no-close'
  b.click()
  return 'ok'
})()`

const collapsePanel = `(() => {
  const b = [...document.querySelectorAll('button')].find(x => x.getAttribute('aria-label') === '收起详情栏')
  if (!b) return 'no-collapse'
  b.click()
  return 'ok'
})()`

const scrollList = (px) => `(() => { const m = ${LIST_SCROLLER}; m.scrollTop = ${px}; return Math.round(m.scrollTop) })()`

/** 打开某一期的编辑弹窗（卡片视图里第一张卡的「编辑」） */
const EDIT_PROBE_OPEN = `(() => {
  const card = document.querySelector('[data-challenge-id]')
  if (!card) return { opened: false, reason: 'no-card' }
  const btn = [...card.querySelectorAll('button')].find(b => (b.textContent || '').trim() === '编辑')
  if (!btn) return { opened: false, reason: 'no-edit-button' }
  btn.click()
  return { opened: true }
})()`

/** 编辑弹窗内部几何：BOSS 编辑器个数、选择条格子数、源码编辑区宽度、抗性输入个数 */
const EDIT_PROBE = `(() => {
  // 可能有多个弹层节点留在 DOM 里，取真正可见的那个
  const modals = [...document.querySelectorAll('[data-overlay][role="dialog"]')]
    .filter(m => m.getClientRects().length > 0)
  const modal = modals[modals.length - 1]
  if (!modal) return { bossEditors: -1, tiles: -1, textareaW: -1, resistInputs: -1, resistPresets: -1 }
  const editors = [...modal.querySelectorAll('[data-boss-editor]')]
  const textareas = [...modal.querySelectorAll('textarea')]
  const textareaW = textareas.length ? Math.round(textareas[0].getBoundingClientRect().width) : 0
  const resistInputs = [...modal.querySelectorAll('input[type="number"]')].filter(i => {
    const r = i.getBoundingClientRect()
    return r.width > 0 && r.width < 90
  }).length
  const presets = [...modal.querySelectorAll('button')].filter(b => /^(0%|10%|20%|30%|50%|70%|90%|免疫)$/.test((b.textContent || '').trim())).length
  return {
    bossEditors: editors.length,
    editorKey: editors.length ? editors[0].getAttribute('data-boss-editor') : '',
    tiles: modal.querySelectorAll('[data-boss-tile]').length,
    textareaW,
    sourcePanes: textareas.length,
    resistInputs,
    resistPresets: presets,
  }
})()`

const rendererErrors = []
let started = false

app.on('browser-window-created', (_e, win) => {
  if (started) return
  win.webContents.on('console-message', (_ev, level, message) => {
    if (level >= 3) { rendererErrors.push(message); console.log(`[renderer:${level}] ${message}`) }
  })
  win.webContents.once('did-finish-load', async () => {
    if (started) return
    started = true
    const problems = []
    const steps = []
    const note = (o) => steps.push(o)
    try {
      await waitFor(win, `!!document.querySelector('main')`, 'main')
      await wait(1500)
      await exec(win, `location.hash = '#/challenges'`)
      await waitFor(win, `document.querySelectorAll('[data-challenge-id]').length > 0`, '幽境危战卡片')
      await wait(2500)

      // ── 1. 默认：卡片视图 + 详情栏收起 ──
      const a = await exec(win, PROBE)
      note({ step: '进入挑战页', panelOpen: a.panelOpen, hasRail: a.hasRail, pressed: a.pressed, visibleCards: a.visibleCards })
      if (!a.hasSplitRoot) problems.push('没有渲染出两栏根节点')
      if (a.panelOpen) problems.push('详情栏默认应当是收起的')
      if (!a.hasRail) problems.push('详情栏收起时应当有一条展开导轨')
      if (a.pressed.card !== 'true') problems.push('默认不是卡片视图')
      if (a.visibleCards === 0) problems.push('卡片视图没有可见卡片')
      if (WANT_SHOT) await shot(win, path.join(OUT_DIR, '1-card.png'))

      // ── 2. 卡片视图滚下去后出现浮动切换按钮 ──
      await exec(win, scrollList(1200))
      await wait(900)
      const scrolled = await exec(win, PROBE)
      note({ step: '卡片视图滚动后', floatActions: scrolled.floatActions, toTopVisible: scrolled.toTopVisible })
      for (const w of ['切到缩略图视图', '切到索引表视图']) {
        if (!scrolled.floatActions.includes(w)) problems.push(`滚动后没有出现浮动按钮「${w}」`)
      }
      if (WANT_SHOT) await shot(win, path.join(OUT_DIR, '2-card-scrolled.png'))

      // ── 3. 用浮动按钮切到缩略图 ──
      await exec(win, `(() => { const b = document.querySelector('button[aria-label="切到缩略图视图"]'); if (b) b.click() })()`)
      await waitFor(win, `document.querySelectorAll('[data-perilous-thumb]').length > 0`, '缩略图卡片')
      await wait(1800)
      const b = await exec(win, PROBE)
      note({
        step: '缩略图视图', thumbs: b.thumbs, tiles: b.thumbTiles, names: b.thumbNames,
        overlapping: b.thumbOverlapping, rows: b.thumbRows, visibleCards: b.visibleCards,
        sample: b.thumbSample,
      })
      if (b.pressed.thumb !== 'true') problems.push('浮动按钮没有切到缩略图视图')
      if (b.thumbs === 0) problems.push('缩略图视图没有渲染任何版本卡片')
      if (b.thumbTiles !== 3) problems.push(`缩略图卡片里应当是绝境 3 只 BOSS，实际 ${b.thumbTiles}`)
      if (b.thumbNames !== 3) problems.push(`每只 BOSS 都该有名称，实际 ${b.thumbNames}/3`)
      if (b.thumbOverlapping > 0) problems.push(`有 ${b.thumbOverlapping} 处名称与图片重叠`)
      if (b.visibleCards > 0) problems.push('缩略图视图下卡片列表还占着位置')
      if (b.thumbRows >= b.thumbs) problems.push(`缩略图仍是一行一期（${b.thumbs} 期占了 ${b.thumbRows} 行）`)
      if (WANT_SHOT) await shot(win, path.join(OUT_DIR, '3-thumb.png'))

      // ── 4. 点缩略图卡片 → 右侧详情栏 ──
      const wantId = await exec(win, clickFirstThumb)
      await waitFor(win, `document.querySelector('[data-split-detail] section[data-detail-id]')`, '详情栏')
      await wait(1600)
      const c = await exec(win, PROBE)
      note({ step: '点缩略图 → 详情栏', want: wantId, got: c.detailId, head: c.panelText.slice(0, 60).replace(/\n/g, ' ') })
      if (!c.panelOpen) problems.push('点缩略图没有展开右侧详情栏')
      if (String(c.detailId) !== String(wantId)) problems.push(`详情栏不是被点击的那一期（期望 ${wantId}，实际 ${c.detailId}）`)
      if (c.hasSeparator !== true) problems.push('详情栏展开后应当有可拖拽的分隔条')
      if (!/绝境/.test(c.panelTextAll)) problems.push('详情栏里没有绝境难度的内容')
      if (!/险恶/.test(c.panelTextAll) || !/无畏/.test(c.panelTextAll)) problems.push('详情栏缺少险恶/无畏难度的内容')

      // 抗性必须落在血量旁边（只测有抗性数据的那一期：7.2 本身没录抗性）
      const resPanel = await exec(win, `(() => {
        const t = [...document.querySelectorAll('[data-perilous-thumb]')][1]
        if (!t) return 'no-thumb'
        t.click()
        return t.getAttribute('data-perilous-thumb')
      })()`)
      await wait(1600)
      const withRes = await exec(win, PROBE)
      note({ step: '切到有抗性的一期', id: resPanel, hasRes: /抗性/.test(withRes.panelTextAll) })
      if (!/抗性/.test(withRes.panelTextAll)) {
        problems.push(`第 2 期的详情栏里看不到抗性（该期 9 个 BOSS 都有抗性数据）`)
      }
      // 抗性应当和血量排在同一行附近，而不是另起一块
      const resLayout = await exec(win, `(() => {
        const panel = document.querySelector('[data-split-detail] section[data-detail-id]')
        if (!panel) return null
        const hp = [...panel.querySelectorAll('div')].find(d => /^HP:/.test((d.textContent || '').trim()))
        if (!hp) return 'no-hp'
        const badge = hp.querySelector('[title^="抗性"]')
        return { sameRow: !!badge, text: badge ? badge.textContent.trim() : '' }
      })()`)
      note({ step: '抗性与血量同一行', ...(typeof resLayout === 'object' ? resLayout : { res: resLayout }) })
      if (resLayout === 'no-hp') problems.push('详情栏里找不到血量行')
      else if (resLayout && resLayout.sameRow === false) problems.push('抗性没有和血量排在一起')
      if (WANT_SHOT) await shot(win, path.join(OUT_DIR, '4b-panel-resist.png'))
      if (WANT_SHOT) await shot(win, path.join(OUT_DIR, '4-thumb-detail.png'))

      // ── 5. 索引表：行点击开详情栏、预览按钮开浮层 ──
      await exec(win, clickView('索引表视图'))
      await wait(1500)
      const d = await exec(win, PROBE)
      note({ step: '索引表视图', rows: d.indexRows })
      if (d.indexRows === 0) problems.push('索引表没有任何行')
      if (WANT_SHOT) await shot(win, path.join(OUT_DIR, '5-index.png'))

      const previewRes = await exec(win, clickIndexPreview)
      await wait(900)
      const pv = await exec(win, PROBE)
      note({ step: '索引「预览」→ 浮层', res: previewRes, dialogOpen: pv.dialogOpen })
      if (!pv.dialogOpen) problems.push('索引表的「预览」没有打开快速预览浮层')
      await exec(win, CLOSE_DIALOG)
      await wait(500)

      const rowId = await exec(win, clickIndexRow)
      await wait(1400)
      const e = await exec(win, PROBE)
      note({ step: '索引行 → 详情栏', want: rowId, got: e.detailId })
      if (!e.panelOpen) problems.push('点索引行没有展开详情栏')
      if (String(e.detailId) !== String(rowId)) problems.push(`详情栏不是被点击的那一期（期望 ${rowId}，实际 ${e.detailId}）`)

      // ── 6. 收起详情栏后，导轨不能压住「上一步/下一步」 ──
      await exec(win, collapsePanel)
      await wait(700)
      const f = await exec(win, PROBE)
      note({ step: '收起详情栏', panelOpen: f.panelOpen, hasRail: f.hasRail, railOverlap: f.railOverlap })
      if (f.panelOpen) problems.push('收起后详情栏还在')
      if (!f.hasRail) problems.push('收起后没有展开导轨')
      if (f.railOverlap != null && f.railOverlap > 0) {
        problems.push(`展开导轨与「上一步」按钮重叠（重叠 ${f.railOverlap}px）`)
      }
      if (WANT_SHOT) await shot(win, path.join(OUT_DIR, '6-collapsed.png'))

      // ── 7. 视图选择被记住 ──
      await exec(win, `location.reload()`)
      await wait(1500)
      await waitFor(win, `!!document.querySelector('[data-split-detail]')`, '重载后两栏')
      await waitFor(win, `document.querySelectorAll('[data-challenge-id]').length > 0`, '重载后卡片')
      await wait(2000)
      const g = await exec(win, PROBE)
      note({ step: '重载后', pressed: g.pressed, panelOpen: g.panelOpen })
      if (g.pressed.index !== 'true') problems.push('重载后没有保持索引表视图')
      if (g.panelOpen) problems.push('重载后详情栏应当仍然是收起的')

      // ── 8. 编辑弹窗：一次只渲染一个 BOSS，文本编辑区拿到整幅宽度 ──
      await exec(win, clickView('卡片视图'))
      await wait(1200)
      const modalProbe = await exec(win, EDIT_PROBE_OPEN)
      note({ step: '打开编辑弹窗', ...modalProbe })
      if (!modalProbe.opened) {
        problems.push('没能打开幽境危战的编辑弹窗：' + modalProbe.reason)
      } else {
        await wait(1800)
        const ed = await exec(win, EDIT_PROBE)
        note({
          step: '编辑弹窗内部', bossEditors: ed.bossEditors, tiles: ed.tiles,
          textareaW: ed.textareaW, resistInputs: ed.resistInputs, resistPresets: ed.resistPresets,
          sourcePanes: ed.sourcePanes, editorKey: ed.editorKey,
        })
        // 一次只渲染一个 BOSS（旧版一行三列会把 9 个全铺开，纵向十几屏）
        if (ed.bossEditors !== 1) problems.push(`编辑弹窗里同时渲染了 ${ed.bossEditors} 个 BOSS 编辑器，应当只有 1 个`)
        if (ed.tiles !== 9) problems.push(`左侧 BOSS 选择条应有 9 个（3 难度 × 3），实际 ${ed.tiles}`)
        // 源码编辑区必须拿到整幅宽度（旧版被三列挤到 ~180px）
        if (ed.textareaW < 380) problems.push(`源码编辑区被挤到 ${ed.textareaW}px（应 ≥380px）`)
        // 抗性编辑器：8 种类型 + 基准 + 预设
        if (ed.resistInputs !== 9) problems.push(`抗性编辑器应有 8 个类型输入 + 1 个基准输入，实际 ${ed.resistInputs}`)
        if (ed.resistPresets < 5) problems.push(`抗性快捷预设太少：${ed.resistPresets}`)
        if (WANT_SHOT) await shot(win, path.join(OUT_DIR, '7-edit-form.png'))

        // 切到另一个难度/条目，编辑器应当跟着换
        const switched = await exec(win, `(() => {
          const btns = [...document.querySelectorAll('[data-boss-tile]')]
          const last = btns[btns.length - 1]
          if (!last) return null
          last.click()
          return last.getAttribute('data-boss-tile')
        })()`)
        await wait(1200)
        const ed2 = await exec(win, EDIT_PROBE)
        note({ step: '切到最后一个 BOSS', switched, bossEditors: ed2.bossEditors, editorKey: ed2.editorKey })
        if (ed2.bossEditors !== 1) problems.push('切换 BOSS 后编辑器数量不是 1')
        if (!/^desperate/.test(ed2.editorKey || '')) problems.push(`点最后一个 BOSS 后编辑器不是绝境：${ed2.editorKey}`)
      }

      // ── 9. 切 Tab 的过渡窗口不能崩 ──
      // 剧诗的子数据是「一个挑战 → 一行对象」，危战是「一个挑战 → 多行数组」。
      // activeType 立刻变、challenges 要等异步查询回来才换，中间那段里危战详情栏
      // 会拿到剧诗的对象当列表用，直接 bosses.filter is not a function 白屏。
      // 触发条件：先展开过某一期的详情栏（否则面板根本不渲染），再切走切回。
      await exec(win, `location.hash = '#/challenges'`)
      await waitFor(win, `document.querySelectorAll('[data-challenge-id]').length > 0`, '回到挑战页')
      await wait(1500)
      await exec(win, clickView('缩略图视图'))
      await waitFor(win, `document.querySelectorAll('[data-perilous-thumb]').length > 0`, '缩略图卡片')
      await wait(1200)
      await exec(win, clickFirstThumb)
      await waitFor(win, `document.querySelector('[data-split-detail] section[data-detail-id]')`, '详情栏已展开')
      await wait(1200)

      const tabErrorsBefore = rendererErrors.length
      const tabRes = await exec(win, `(async () => {
        const tab = (label) => [...document.querySelectorAll('button')].find(b => (b.textContent || '').trim() === label)
        const seq = ['幻想真境剧诗', '幽境危战', '深境螺旋', '幽境危战', '幻想真境剧诗', '幽境危战']
        const missing = []
        for (const label of seq) {
          const b = tab(label)
          if (!b) { missing.push(label); break }
          b.click()
          // 只等很短：正好落在"类型已变、数据未回"的窗口里
          await new Promise(r => setTimeout(r, 80))
        }
        await new Promise(r => setTimeout(r, 2200))
        return { missing }
      })()`)
      await wait(1500)
      const afterTabs = await exec(win, PROBE)
      note({ step: '展开详情栏后连续快速切 Tab', res: tabRes, hasSplitRoot: afterTabs.hasSplitRoot, view: afterTabs.pressed })
      if (tabRes.missing.length) problems.push(`切到「${tabRes.missing[0]}」时 Tab 已经不在了（页面崩过）`)
      if (!afterTabs.hasSplitRoot) problems.push('快速切 Tab 后两栏根节点消失了（页面崩过）')
      // 落回卡片视图再验列表：缩略图视图下卡片列表本来就是 display:none，
      // 直接数可见卡片会误判成"空列表"
      await exec(win, clickView('卡片视图'))
      await wait(2000)
      const afterCard = await exec(win, PROBE)
      note({ step: '切回卡片视图', visibleCards: afterCard.visibleCards, pressed: afterCard.pressed })
      if (afterCard.visibleCards === 0) problems.push('快速切 Tab 后切回卡片视图，列表是空的（异步结果被旧请求覆盖）')
      const tabErrors = rendererErrors.slice(tabErrorsBefore)
      if (tabErrors.length > 0) problems.push('快速切 Tab 过程中抛出错误：' + tabErrors.slice(0, 3).join(' | '))

      if (rendererErrors.length > 0) problems.push(...rendererErrors.slice(0, 5))
      finish({ ok: problems.length === 0, problems, steps }, problems.length === 0 ? 0 : 1)
    } catch (err) {
      finish({ ok: false, problems: [err.message, ...problems], steps }, 1)
    }
  })
})

setTimeout(() => finish({ ok: false, error: 'watchdog 300s' }, 1), 300000)

try {
  require(path.join(PROJECT_ROOT, 'electron', 'main.js'))
} catch (e) {
  finish({ ok: false, error: `启动失败: ${e.message}` }, 1)
}
