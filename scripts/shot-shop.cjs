#!/usr/bin/env electron
/**
 * 希穆兰卡 · 商城视觉核验（只到「进商城」，不抽卡）
 *
 * 商城 UI 的改动不需要跑完整抽卡流程 —— shot-simulanka.cjs 会把单抽/十连/动画/
 * 记录/存档那条链路全跑一遍，用来验收商城纯属浪费。这个脚本只走：
 *   桌面图标 → 存档库 → 新建模拟 → 开始模拟 → 商城 → 凝取结晶
 * 并对六个档位卡面做几何 + 像素校验（内框是否被卡面铺满），输出截图到 .shop-preview/。
 *
 * 真实数据目录 + 隔离 profile（APFS 克隆，见 scripts/lib/sandbox.cjs）。
 * Run: env -u ELECTRON_RUN_AS_NODE electron scripts/shot-shop.cjs
 */
const { app } = require('electron')
const fs = require('fs')
const os = require('os')
const path = require('path')

app.commandLine.appendSwitch('no-sandbox')
app.commandLine.appendSwitch('disable-gpu')
app.commandLine.appendSwitch('disable-gpu-sandbox')
// 让 canvas 能读取 file:// 图片像素，用于量「卡面是否真的铺满内框」
app.commandLine.appendSwitch('allow-file-access-from-files')
app.disableHardwareAcceleration()

const PROJECT_ROOT = path.resolve(__dirname, '..')
const REAL_DATA = '/Users/stargomia/Files/GenshinWikiData'
const OUT_DIR = path.join(PROJECT_ROOT, '.shop-preview')
fs.mkdirSync(OUT_DIR, { recursive: true })

const { cloneTree, sweepLeftovers, makeCleanup, installCleanupHook, guardSandboxSize, volumeFreeBytes } =
  require('./lib/sandbox.cjs')
sweepLeftovers(['silvermoon-shop-'])
const freeBeforeClone = volumeFreeBytes(os.tmpdir())

const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'silvermoon-shop-'))
const profileDir = path.join(tmpRoot, 'profile')
const dataDir = path.join(tmpRoot, 'data')
fs.mkdirSync(profileDir, { recursive: true })
fs.mkdirSync(dataDir, { recursive: true })
for (const f of ['silvermoon_terminal.db', 'user.db', 'user.json']) {
  const src = path.join(REAL_DATA, f)
  if (fs.existsSync(src)) fs.copyFileSync(src, path.join(dataDir, f))
}
for (const entry of fs.readdirSync(REAL_DATA)) {
  if (!entry.startsWith('images-')) continue
  const src = path.join(REAL_DATA, entry)
  if (!fs.statSync(src).isDirectory()) continue
  cloneTree(src, path.join(dataDir, entry))
}
fs.writeFileSync(path.join(profileDir, 'config.json'),
  JSON.stringify({ dbDir: dataDir, activeBaseDb: 'silvermoon_terminal.db' }, null, 2))
guardSandboxSize(tmpRoot, { freeBefore: freeBeforeClone, label: 'shot-shop.cjs' })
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
  try { fs.writeSync(1, `\n===SHOP===\n${JSON.stringify(payload, null, 2)}\n`) } catch (_) {}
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
async function shot(win, file) {
  const img = await win.webContents.capturePage()
  fs.writeFileSync(file, img.toPNG())
  return path.basename(file)
}

const IN_WIN = `(() => {
  const roots = [...document.querySelectorAll('[data-window-root]')]
  return roots.find(r => r.innerText.includes('希穆兰卡')) || null
})()`
const clickText = (txt, exact = false) => `(() => {
  const root = ${IN_WIN}
  if (!root) return false
  const bs = [...root.querySelectorAll('button')]
  const b = bs.find(x => ${exact ? `x.innerText.trim() === ${JSON.stringify(txt)}` : `x.innerText.includes(${JSON.stringify(txt)})`})
  if (b) { b.click(); return true }
  return false
})()`

/**
 * 六个档位卡面的校验：
 *   covers   —— 图片元素的盒子是否完全盖住「卡面框」（几何）
 *   coverage —— 把卡面框对应的源图区域画进 canvas，量 alpha>16 的像素占比（像素）
 *   sameWidth / flush —— 道具槽与人民币底是否同宽、上下紧贴（合成一个档位）
 * 前两者都成立才算「卡面撑满了卡面框」。
 */
const MEASURE = `(async () => {
  const root = ${IN_WIN}
  if (!root) return { error: 'no-window' }
  // 角标文字的墨宽：Range 量的是真实文字盒，比截图量像素准
  const inkWidth = node => {
    if (!node) return null
    const r = document.createRange(); r.selectNodeContents(node)
    const b = r.getBoundingClientRect()
    return { w: Math.round(b.width), left: Math.round(b.left), right: Math.round(b.right) }
  }
  const badgeMetrics = card => {
    const sr = card.getBoundingClientRect()
    const badge = card.querySelector('[title="首充双倍"]')
    if (badge) {
      const spans = [...badge.querySelectorAll('span')]
      const num = inkWidth(spans[spans.length - 1])
      const line1 = inkWidth(spans[0])
      const br = badge.getBoundingClientRect()
      return {
        kind: '双倍',
        size: Math.round(br.width) + 'x' + Math.round(br.height),
        // 角标画布左上角相对卡片左上角（占卡宽 %，负数=压出卡角）
        offset: [((br.left - sr.left) / sr.width * 100).toFixed(2),
                 ((br.top - sr.top) / sr.width * 100).toFixed(2)].join(','),
        line1: line1 && Math.round(line1.w),
        num: num && Math.round(num.w),
        numMargins: num ? [Math.round(num.left - br.left), Math.round(br.right - num.right)].join(',') : null,
      }
    }
    const pill = card.querySelector('span[style*="UI_Extra_Genesis_Crystal"]')
    if (!pill) return null
    const pr = pill.getBoundingClientRect()
    const b = inkWidth(pill)
    return {
      kind: '额外增',
      size: Math.round(pr.width) + 'x' + Math.round(pr.height),
      offset: [((pr.left - sr.left) / sr.width * 100).toFixed(2),
               ((pr.top - sr.top) / sr.width * 100).toFixed(2)].join(','),
      ink: b && Math.round(b.w),
    }
  }
  const cards = [...root.querySelectorAll('button')].filter(b => b.innerText.includes('枚创世结晶'))
  const out = []
  for (const card of cards) {
    const img = card.querySelector('img[src*="UI_Mall_Purchase"]')
    const slot = card.querySelector('div[style*="UI_MallSlotA_Bg0"]')
    const money = card.querySelector('div[style*="UI_MallSlotA_RealMoney_S"]')
    if (!img || !slot || !money || !img.parentElement) { out.push({ error: 'missing node' }); continue }
    const box = img.parentElement.getBoundingClientRect()   // 卡面框 = 卡面的定位基准
    const ir = img.getBoundingClientRect()
    const sr = slot.getBoundingClientRect()
    const mr = money.getBoundingClientRect()
    const covers = ir.width > 0 &&
      ir.left <= box.left + 0.5 && ir.top <= box.top + 0.5 &&
      ir.right >= box.right - 0.5 && ir.bottom >= box.bottom - 0.5
    let coverage = null
    try {
      const k = img.naturalWidth / ir.width
      const cv = document.createElement('canvas'); cv.width = 96; cv.height = 72
      const ctx = cv.getContext('2d')
      ctx.drawImage(img, (box.left - ir.left) * k, (box.top - ir.top) * k, box.width * k, box.height * k, 0, 0, cv.width, cv.height)
      const d = ctx.getImageData(0, 0, cv.width, cv.height).data
      let n = 0
      for (let i = 3; i < d.length; i += 4) if (d[i] > 16) n++
      coverage = +(n / (cv.width * cv.height)).toFixed(4)
    } catch (e) { coverage = 'err:' + String((e && e.message) || e).slice(0, 60) }
    out.push({
      label: (card.innerText.split('\\n').find(s => s.includes('枚创世结晶')) || '').trim(),
      slot: Math.round(sr.width) + 'x' + Math.round(sr.height),
      money: Math.round(mr.width) + 'x' + Math.round(mr.height),
      sameWidth: Math.abs(sr.width - mr.width) <= 1,
      flushGap: Math.round(mr.top - sr.bottom),
      artBox: Math.round(box.width) + 'x' + Math.round(box.height),
      artInset: [Math.round(box.left - sr.left), Math.round(box.top - sr.top),
                 Math.round(sr.right - box.right)].join(','),
      img: Math.round(ir.width) + 'x' + Math.round(ir.height),
      covers, coverage,
      badge: badgeMetrics(card),
    })
  }
  return { count: cards.length, cards: out }
})()`

async function run(win) {
  const report = { steps: [], shots: [] }
  await waitFor(win, `!!document.querySelector('#root')`, 'react root')
  await exec(win, `location.hash = '#/terminal'`)
  await waitFor(win, `!!document.querySelector('[data-desktop-icon="simulanka"]')`, 'desktop icon', 25000)
  await wait(700)
  await exec(win, `(() => {
    const el = document.querySelector('[data-desktop-icon="simulanka"]')
    if (!el) return false
    el.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, clientX: 0, clientY: 0, button: 0 }))
    el.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, clientX: 0, clientY: 0, button: 0 }))
    el.dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: 0, clientY: 0, button: 0 }))
    return true
  })()`)

  await waitFor(win, `(() => { const r = ${IN_WIN}; return !!r && (r.innerText.includes('模拟存档') || r.innerText.includes('正在装配卡池数据')) })()`, 'simulanka boot', 40000)
  await wait(1500)
  report.shots.push(await shot(win, path.join(OUT_DIR, '1-library.png')))

  // 新建模拟 → 等卡池装配完成 → 直接开始（不导入历史、不抽卡）
  await exec(win, clickText('新建模拟'))
  await waitFor(win, `(() => { const r = ${IN_WIN}; return !!r && r.innerText.includes('模拟前配置') })()`, 'setup view', 30000)
  await wait(3500)
  const setup = await exec(win, `(() => {
    const t = (${IN_WIN}) ? (${IN_WIN}).innerText : ''
    return { pools: t.includes('角色活动祈愿') && t.includes('武器活动祈愿') && t.includes('集录祈愿') && t.includes('常驻祈愿'), assembling: t.includes('正在装配卡池数据') }
  })()`)
  report.steps.push({ step: 'setup', ...setup })
  if (!setup.pools) throw new Error('卡池未装配完成：' + JSON.stringify(setup))

  await exec(win, clickText('开始模拟'))
  await waitFor(win, `(() => { const r = ${IN_WIN}; return !!r && r.innerText.includes('商城') })()`, 'gacha view', 25000)
  await wait(1600)
  report.shots.push(await shot(win, path.join(OUT_DIR, '2-gacha-shop-button.png')))

  // 进商城 → 凝取结晶
  const openedShop = await exec(win, clickText('商城', true))
  await wait(1200)
  await exec(win, `(() => {
    const root = ${IN_WIN}
    const b = root && [...root.querySelectorAll('button')].find(x => x.innerText.trim() === '凝取结晶')
    if (b) { b.click(); return true }
    return false
  })()`)
  await wait(1200)
  report.steps.push({ step: 'open-shop', openedShop, ...(await exec(win, MEASURE)) })
  report.shots.push(await shot(win, path.join(OUT_DIR, '3-genesis-extra.png')))

  // 开首充双倍 → 角标换成星芒图
  await exec(win, `(() => {
    const root = ${IN_WIN}
    const cb = root && [...root.querySelectorAll('input[type=checkbox]')].find(x => x.closest('label') && x.closest('label').innerText.includes('首充双倍'))
    if (cb) { cb.click(); return true }
    return false
  })()`)
  await wait(900)
  report.steps.push({ step: 'genesis-doubled', ...(await exec(win, MEASURE)) })
  report.shots.push(await shot(win, path.join(OUT_DIR, '4-genesis-doubled.png')))

  // ── 点空白关商城 ──
  // 先验「面板内按下、遮罩上松手」不能误关（拖数量条最容易触发），再验正常点空白能关
  const dragFromPanel = await exec(win, `(() => {
    const root = ${IN_WIN}
    const panel = root && [...root.querySelectorAll('div')].find(d => String(d.className).includes('max-w-[820px]'))
    if (!panel) return false
    const backdrop = panel.parentElement
    panel.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }))
    backdrop.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }))
    backdrop.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    return true
  })()`)
  await wait(500)
  const stillOpen = await exec(win, `(() => { const r = ${IN_WIN}; return !!r && r.innerText.includes('请适度娱乐，理性消费') })()`)
  report.steps.push({ step: 'backdrop-drag-keeps-open', dragFromPanel, stillOpen })

  const clickedBackdrop = await exec(win, `(() => {
    const root = ${IN_WIN}
    const panel = root && [...root.querySelectorAll('div')].find(d => String(d.className).includes('max-w-[820px]'))
    if (!panel) return false
    const backdrop = panel.parentElement
    if (!backdrop) return false
    const r = backdrop.getBoundingClientRect()
    const opts = { bubbles: true, cancelable: true, button: 0, clientX: r.left + 8, clientY: r.top + 8 }
    backdrop.dispatchEvent(new MouseEvent('mousedown', opts))
    backdrop.dispatchEvent(new MouseEvent('mouseup', opts))
    backdrop.dispatchEvent(new MouseEvent('click', opts))
    return true
  })()`)
  await wait(700)
  const closed = await exec(win, `(() => { const r = ${IN_WIN}; return !!r && !r.innerText.includes('请适度娱乐，理性消费') })()`)
  report.steps.push({ step: 'backdrop-click-closes', clickedBackdrop, closed })
  report.shots.push(await shot(win, path.join(OUT_DIR, '5-shop-closed.png')))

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
      const full = s => Array.isArray(s.cards) && s.cards.length === 6 &&
        s.cards.every(c => c.covers === true && typeof c.coverage === 'number' && c.coverage >= 0.99 &&
                           c.sameWidth === true && Math.abs(c.flushGap) <= 1)
      report.ok = report.steps.some(s => s.step === 'open-shop' && full(s)) &&
                  report.steps.some(s => s.step === 'genesis-doubled' && full(s)) &&
                  report.steps.some(s => s.step === 'backdrop-drag-keeps-open' && s.dragFromPanel && s.stillOpen) &&
                  report.steps.some(s => s.step === 'backdrop-click-closes' && s.clickedBackdrop && s.closed)
      report.errors = errors.slice(0, 20)
      finish(report, report.ok ? 0 : 1)
    } catch (e) {
      try { await shot(win, path.join(OUT_DIR, 'error.png')) } catch (_) {}
      let dbg = null
      try { dbg = await exec(win, `document.body.innerText.slice(-600)`) } catch (_) {}
      finish({ ok: false, error: String((e && e.stack) || e), errors: errors.slice(0, 30), dbg }, 1)
    }
  })
})

setTimeout(() => finish({ ok: false, error: 'watchdog 240s' }, 1), 240000)
require(path.join(PROJECT_ROOT, 'electron', 'main.js'))
