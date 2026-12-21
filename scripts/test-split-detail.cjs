#!/usr/bin/env electron
/**
 * 「列表 + 详情栏」两栏布局回归测试（武器/圣遗物/背包/食物/书籍/数据/站点 共 7 个板块）。
 *
 * 判定标准（只看用户能看到的东西）：
 *   B1 进入板块详情栏默认打开，且展示的是列表第一个条目
 *   B2 详情栏宽度落在算法区间内，且列表始终拿得到最小宽度
 *   B3 拖拽分隔条能改宽度；双击恢复自适应宽度
 *   B4 收起后详情栏消失、出现展开导轨；展开后回到该条目
 *   B5 窗口变窄时宽度跟着收（列表不被挤没）；变宽时跟着放（不超过上限）
 *
 * Run: env -u ELECTRON_RUN_AS_NODE electron scripts/test-split-detail.cjs
 *      env -u ELECTRON_RUN_AS_NODE electron scripts/test-split-detail.cjs --shot
 */
const { app, BrowserWindow } = require('electron')
const fs = require('fs')
const os = require('os')
const path = require('path')
const { installCleanupHook, sweepLeftovers } = require('./lib/sandbox.cjs')

sweepLeftovers(['silvermoon-split-'])

if (process.env.SILVERMOON_TEST_NO_SANDBOX === '1') {
  app.commandLine.appendSwitch('no-sandbox')
  app.commandLine.appendSwitch('disable-gpu')
  app.disableHardwareAcceleration()
}

const PROJECT_ROOT = path.resolve(__dirname, '..')
const REAL_DATA = '/Users/stargomia/Files/GenshinWikiData'
const OUT_DIR = path.join(PROJECT_ROOT, '.split-preview')
const WANT_SHOT = process.argv.includes('--shot')
const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'silvermoon-split-'))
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
process.env.SILVERMOON_DISABLE_DEVTOOLS = '1'
Object.defineProperty(app, 'isPackaged', { value: true, configurable: true })

let finished = false
function cleanup() { try { fs.rmSync(tmpRoot, { recursive: true, force: true }) } catch (_) {} }
installCleanupHook(cleanup)
function finish(payload, code) {
  if (finished) return
  finished = true
  try { fs.writeSync(1, `\n===SPLIT-DETAIL===\n${JSON.stringify(payload, null, 2)}\n`) } catch (_) {}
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

// ── 布局探针：两栏几何 + 详情栏内容概要 ──
const PROBE = `(() => {
  const root = document.querySelector('[data-split-detail]')
  if (!root) return { ok: false, reason: 'no-split-root' }
  const sep = root.querySelector('[role="separator"]')
  const panel = root.querySelector('section[aria-label]')
  const rail = [...root.querySelectorAll('button')].find(b => b.getAttribute('aria-label') === '展开详情栏')
  const scroller = panel ? panel.querySelector('div.overflow-y-auto') : null
  const rr = root.getBoundingClientRect()
  const pr = panel ? panel.getBoundingClientRect() : null
  const first = document.querySelector('[data-item-id]')
  const firstText = first ? (first.getAttribute('data-name') || first.innerText || '').split('\\n')[0].trim() : ''
  const firstId = first ? String(first.getAttribute('data-item-id')) : ''
  const detailId = panel ? String(panel.getAttribute('data-detail-id')) : ''
  return {
    firstId,
    detailId,
    ok: true,
    containerW: Math.round(rr.width),
    panelW: pr ? Math.round(pr.width) : 0,
    listW: Math.round(rr.width - (pr ? pr.width : 0) - (sep ? sep.getBoundingClientRect().width : 0)),
    hasSeparator: !!sep,
    hasRail: !!rail,
    overlay: !!(panel && getComputedStyle(panel).position === 'absolute'),
    items: document.querySelectorAll('[data-item-id]').length,
    firstText,
    panelText: scroller ? (scroller.innerText || '').slice(0, 400) : '',
    panelScrollTop: scroller ? Math.round(scroller.scrollTop) : 0,
    panelScrollMax: scroller ? Math.max(0, scroller.scrollHeight - scroller.clientHeight) : 0,
  }
})()`

/** 模拟拖拽分隔条：dispatch 真实 PointerEvent，走的是组件里那条 pointerdown/window.pointermove 通路 */
const dragSeparator = (dx) => `(() => {
  const sep = document.querySelector('[role="separator"]')
  if (!sep) return 'no-separator'
  const r = sep.getBoundingClientRect()
  const y = r.top + r.height / 2
  const x0 = r.left + r.width / 2
  const opts = (x) => ({ bubbles: true, cancelable: true, clientX: x, clientY: y, button: 0, buttons: 1, pointerId: 1, pointerType: 'mouse' })
  sep.dispatchEvent(new PointerEvent('pointerdown', opts(x0)))
  for (let i = 1; i <= 6; i++) {
    window.dispatchEvent(new PointerEvent('pointermove', opts(x0 + (${dx} * i) / 6)))
  }
  window.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, cancelable: true, pointerId: 1, pointerType: 'mouse' }))
  return 'ok'
})()`

const dblClickSeparator = `(() => {
  const sep = document.querySelector('[role="separator"]')
  if (!sep) return 'no-separator'
  sep.dispatchEvent(new MouseEvent('dblclick', { bubbles: true, cancelable: true }))
  return 'ok'
})()`

const clickLabel = (label) => `(() => {
  const b = [...document.querySelectorAll('button')].find(x => x.getAttribute('aria-label') === ${JSON.stringify(label)})
  if (!b) return 'not-found'
  b.click()
  return 'ok'
})()`

async function shot(win, file) {
  try { win.webContents.invalidate() } catch (_) {}
  await wait(500)
  const img = await win.webContents.capturePage()
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, img.toPNG())
}

/**
 * 深链检查：/板块/:id 必须打开列表页并让详情栏定位到该条目。
 * 角色详情里的料理、武器详情里的材料、Changelog、摹忆中枢都还在用这种链接，
 * 改造后它们不能变成"点进去只看到列表第一条"。
 */
async function checkDeepLink(win) {
  const problems = []
  const steps = []
  for (const item of [{ hash: '#/weapons', label: '武器' }, { hash: '#/materials', label: '背包' }, { hash: '#/books', label: '书籍' }]) {
    // 先进入列表拿到一个真实存在的 id（挑第 3 条，避免和"默认第一条"混淆）
    await enterModule(win, item, 'deep')
    const pick = await exec(win, `(() => {
      const els = [...document.querySelectorAll('[data-item-id]')]
      // 故意挑列表中后段：若深链只打开详情、不滚动列表，这个条目一定在视口外
      const el = els[Math.max(0, Math.min(els.length - 1, Math.floor(els.length * 0.75)))]
      return el ? { id: String(el.getAttribute('data-item-id')), name: (el.innerText || '').split('\\n')[0].trim() } : null
    })()`)
    if (!pick) { problems.push(`${item.label}：列表里取不到条目`); continue }
    // 绕开再直接深链进来
    await exec(win, `location.hash = '#/settings?fresh=deep'`)
    await wait(400)
    await exec(win, `location.hash = ${JSON.stringify(item.hash + '/')} + ${JSON.stringify(pick.id)}`)
    await waitFor(win, `document.querySelector('[data-split-detail] section[data-detail-id]')`, `${item.label} 深链详情栏`)
    // 深链定位带重试（滚动容器长高后再校正），这里多留一点收敛时间
    await wait(3000)
    const a = await exec(win, PROBE)
    const locate = await exec(win, `(() => {
      const list = document.querySelector('[data-help-target="split-list"]')
      const card = document.querySelector('[data-item-id="${pick.id}"]')
      const lr = list ? list.getBoundingClientRect() : null
      const cr = card ? card.getBoundingClientRect() : null
      return {
        cardVisible: !!(lr && cr && cr.top >= lr.top - 2 && cr.bottom <= lr.bottom + 2),
        listScrollTop: list ? Math.round(list.scrollTop) : null,
        cardTop: cr ? Math.round(cr.top) : null,
        listBottom: lr ? Math.round(lr.bottom) : null,
      }
    })()`)
    steps.push({ step: `${item.label} 深链 /${item.hash.slice(2)}/${pick.id}`, want: pick.id, got: a.detailId, name: pick.name, ...locate })
    if (String(a.detailId) !== String(pick.id)) {
      problems.push(`${item.label}：深链 ${pick.id} 没有定位到该条目（详情栏是 ${a.detailId}）`)
    }
    if (!locate.cardVisible) {
      problems.push(`${item.label}：深链只打开了详情，列表没有滚动到 ${pick.id}（scrollTop=${locate.listScrollTop}，卡片顶=${locate.cardTop}，列表底=${locate.listBottom}）`)
    }
  }

  // 数据板块走 ?detail_id= 查询参数（关联链接用的就是它）
  await exec(win, `location.hash = '#/data'`)
  await waitFor(win, `document.querySelectorAll('[data-item-id]').length > 0 && !!document.querySelector('[data-split-detail]')`, '数据列表')
  await wait(1800)
  const gdPick = await exec(win, `(() => {
    const els = [...document.querySelectorAll('[data-item-id]')]
    const el = els[Math.min(2, els.length - 1)]
    return el ? String(el.getAttribute('data-item-id')) : null
  })()`)
  await exec(win, `location.hash = '#/settings?fresh=deep2'`)
  await wait(400)
  await exec(win, `location.hash = '#/data?detail_id=' + ${JSON.stringify(gdPick)}`)
  await wait(2200)
  const gd = await exec(win, PROBE)
  steps.push({ step: `数据 ?detail_id=${gdPick}`, want: gdPick, got: gd.detailId })
  if (String(gd.detailId) !== String(gdPick)) problems.push(`数据：?detail_id=${gdPick} 没有定位到该条目（详情栏是 ${gd.detailId}）`)

  return { name: '深链（/:id 与 ?detail_id=）', problems, pass: problems.length === 0, steps }
}

const MODULES = [
  { hash: '#/weapons', label: '武器' },
  { hash: '#/artifacts', label: '圣遗物' },
  { hash: '#/materials', label: '背包' },
  { hash: '#/foods', label: '食物' },
  { hash: '#/books', label: '书籍' },
  { hash: '#/data', label: '数据' },
  { hash: '#/websites', label: '站点' },
]

async function enterModule(win, item, idx) {
  // 先绕道一个无关页面，保证每次都是"从侧栏全新进入"
  await exec(win, `location.hash = '#/settings?fresh=${idx}'`)
  await wait(300)
  await exec(win, `location.hash = ${JSON.stringify(item.hash)}`)
  await waitFor(win, `location.hash.startsWith(${JSON.stringify(item.hash)}) && document.querySelector('[data-split-detail]')`, `${item.label} 两栏根节点`)
  await waitFor(win, `document.querySelectorAll('[data-item-id]').length > 0`, `${item.label} 列表条目`)
  await wait(2200)
}

async function checkModule(win, item, idx) {
  const problems = []
  const steps = []
  await enterModule(win, item, idx)

  // ── B1：默认打开 + 首条详情 ──
  const a = await exec(win, PROBE)
  steps.push({ step: '进入板块', ...a })
  if (!a.ok) { problems.push('没有渲染出两栏根节点'); return { name: item.label, problems, pass: false, steps } }
  if (!a.hasSeparator || a.panelW === 0) problems.push('详情栏没有默认打开')
  // 详情栏打开的是不是列表第一条：直接比 id（列表首条的 data-item-id vs 详情栏 data-detail-id）
  if (a.firstId && a.detailId !== a.firstId) {
    problems.push(`详情栏不是第一个条目（列表首条 id=${a.firstId}「${a.firstText}」，详情栏 id=${a.detailId}）`)
  }
  if (a.detailId && !a.panelText) problems.push('详情栏没有渲染出正文')

  // ── B2：几何约束 ──
  if (a.panelW && (a.panelW < 360 || a.panelW > 800)) problems.push(`详情栏宽度越界：${a.panelW}`)
  if (!a.overlay && a.listW < 320) problems.push(`列表被挤太窄：${a.listW}`)
  if (a.panelW + Math.round((a.containerW - a.panelW) * 0) > a.containerW) problems.push('两栏总宽超出容器')

  if (WANT_SHOT) await shot(win, path.join(OUT_DIR, `${idx}-${item.hash.replace(/[#/]/g, '')}-default.png`))

  // ── B3：拖拽调宽 + 双击恢复 ──
  const autoW = a.panelW
  await exec(win, dragSeparator(-120))     // 分隔条左移 → 详情栏变宽
  await wait(400)
  const wide = await exec(win, PROBE)
  steps.push({ step: '拖宽 120px', panelW: wide.panelW })
  if (!(wide.panelW > autoW + 40)) problems.push(`拖拽没有变宽（${autoW} → ${wide.panelW}）`)

  const maxAllowed = Math.min(780, wide.containerW - 360)
  if (wide.panelW > maxAllowed + 2) problems.push(`拖拽越过了列表保底（panelW=${wide.panelW}，上限 ${maxAllowed}）`)
  if (WANT_SHOT) await shot(win, path.join(OUT_DIR, `${idx}-${item.hash.replace(/[#/]/g, '')}-dragged.png`))

  await exec(win, dblClickSeparator)
  await wait(500)
  const restored = await exec(win, PROBE)
  steps.push({ step: '双击恢复自适应', panelW: restored.panelW })
  if (Math.abs(restored.panelW - autoW) > 4) problems.push(`双击没有回到自适应宽度（期望 ${autoW}，实际 ${restored.panelW}）`)

  // ── B4：收起 / 展开 ──
  await exec(win, clickLabel('收起详情栏'))
  await wait(500)
  const collapsed = await exec(win, PROBE)
  steps.push({ step: '收起', panelW: collapsed.panelW, hasRail: collapsed.hasRail })
  if (collapsed.panelW !== 0) problems.push('收起后详情栏还在')
  if (!collapsed.hasRail) problems.push('收起后没有展开导轨')
  if (WANT_SHOT) await shot(win, path.join(OUT_DIR, `${idx}-${item.hash.replace(/[#/]/g, '')}-collapsed.png`))

  await exec(win, clickLabel('展开详情栏'))
  await wait(600)
  const expanded = await exec(win, PROBE)
  steps.push({ step: '展开', panelW: expanded.panelW })
  if (expanded.panelW === 0) problems.push('展开后详情栏没回来')

  // ── B5：窗口宽度变化 ──
  const before = await exec(win, PROBE)
  const [w0, h0] = win.getSize()
  win.setSize(1000, h0)
  await wait(900)
  const narrow = await exec(win, PROBE)
  steps.push({ step: `窗口 ${w0} → 1000`, containerW: narrow.containerW, panelW: narrow.panelW, overlay: narrow.overlay })
  if (!narrow.overlay && narrow.listW < 320) problems.push(`窗口变窄后列表被挤没：${narrow.listW}`)
  if (narrow.panelW > narrow.containerW) problems.push('窗口变窄后详情栏超出容器')

  win.setSize(2000, h0)
  await wait(900)
  const wide2 = await exec(win, PROBE)
  steps.push({ step: '窗口 1000 → 2000', containerW: wide2.containerW, panelW: wide2.panelW, listW: wide2.listW })
  if (wide2.panelW > 784) problems.push(`窗口变宽后详情栏超过上限：${wide2.panelW}`)
  if (wide2.panelW < narrow.panelW && !narrow.overlay) problems.push(`窗口变宽后详情栏反而变窄：${narrow.panelW} → ${wide2.panelW}`)

  win.setSize(w0, h0)
  await wait(700)

  return { name: item.label, problems, pass: problems.length === 0, steps, before }
}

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
    const results = []
    try {
      await waitFor(win, `!!document.querySelector('main')`, 'main')
      await wait(1500)
      // 开发者工具栏的「爬取当前条目」靠这个广播才知道现在看的是哪一条（点列表不再改 URL）
      await exec(win, `window.__splitActive = []; window.addEventListener('split-detail-active', e => window.__splitActive.push(e.detail))`)
      let i = 0
      for (const m of MODULES) {
        i++
        try { results.push(await checkModule(win, m, i)) }
        catch (e) { results.push({ name: m.label, problems: [e.message], pass: false, steps: [] }) }
      }
      try { results.push(await checkDeepLink(win)) }
      catch (e) { results.push({ name: '深链', problems: [e.message], pass: false, steps: [] }) }

      // 广播：最后停在书籍板块，应能收到 module='books' 且 id 非空
      try {
        const events = await exec(win, `(() => {
          const list = window.__splitActive || []
          const last = list[list.length - 1]
          const withId = [...new Set(list.filter(e => e.id != null).map(e => e.module))]
          return { count: list.length, last, modules: [...new Set(list.map(e => e.module))], withId }
        })()`)
        const problems2 = []
        const want = ['weapons', 'artifacts', 'materials', 'foods', 'books', 'gamedata', 'websites']
        if (!events || events.count === 0) problems2.push('没有任何 split-detail-active 广播')
        else {
          const missing = want.filter(m => !events.withId.includes(m))
          if (missing.length) problems2.push(`这些板块没有广播过有效条目：${missing.join('/')}`)
        }
        results.push({ name: '当前详情条目广播（开发者工具栏依赖）', problems: problems2, pass: problems2.length === 0, steps: [events] })
      } catch (e) {
        results.push({ name: '当前详情条目广播', problems: [e.message], pass: false, steps: [] })
      }
      if (rendererErrors.length > 0) results.push({ name: '渲染错误', problems: rendererErrors.slice(0, 5), pass: false, steps: [] })
      const failed = results.filter(r => !r.pass)
      finish({ ok: failed.length === 0, failed: failed.length, results }, failed.length === 0 ? 0 : 1)
    } catch (e) {
      finish({ ok: false, error: e.message, results }, 1)
    }
  })
})

setTimeout(() => finish({ ok: false, error: 'watchdog 300s' }, 1), 300000)

try {
  require(path.join(PROJECT_ROOT, 'electron', 'main.js'))
} catch (e) {
  finish({ ok: false, error: `启动失败: ${e.message}` }, 1)
}
