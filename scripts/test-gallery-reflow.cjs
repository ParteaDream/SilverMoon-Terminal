#!/usr/bin/env electron
/**
 * 回归测试 —— 画廊重排（打开板块「闪一下」）与详情图完整显示。
 *
 * 用户反馈：
 *   ① 打开武器/背包/圣遗物/食物/书籍时界面会闪一下，图标像先变小再调成正常大小；
 *   ② 摹忆中枢的标点悬停详情里图片显示需要优化，点开详情页要能看到完整图片。
 *
 * 根因（已修）：
 *   ① 画廊列数按「列表实测宽度」算，而宽度走 React state 会慢一帧 —— 详情栏打开把左列
 *      挤窄的那一帧仍按旧宽度画（列数不变、每格被压扁），下一帧才跳回正常列数。
 *      现在列数由 ResizeObserver 回调直接写进 CSS 变量，当帧生效。
 *   ② 详情弹窗图片用 `w-full object-cover`：容器约 488×288（比例 1.69），方形立绘
 *      （1024×1024，比例 1.0）被拉满宽度后**上下各裁掉约 41%**，用户只能看到中间一条。
 *      现在改用 object-contain（完整不裁切）+ 按可视高度设上限。
 *
 * 判定标准（只看用户能看到的东西）：
 *   F1 画廊卡片宽度在「详情栏打开」前后不被过度挤压（卡片大小稳定）
 *   F2 画廊卡片不横向溢出列表容器（列数算多了的典型症状）
 *   F3 详情弹窗图片按原比例完整显示（不裁切、不拉伸）
 *   F4 详情弹窗图片在可视区内完整可见（不需要滚动才看得到整张）
 *   F5 画廊卡片大小控件在场：工具栏按钮 → 面板（滑块 + 四档预设）
 *   F6 拖小/拖大真的改变卡片宽度与列数，并记进本机（localStorage），切板块回来还在
 *   F7 Ctrl+滚轮缩放（事件被拦下，不会连带缩放整个界面）
 *   F8 开发者工具栏的「画廊尺寸」把默认值写进基准库 settings，画廊立刻跟着变；
 *      用户自己的缩放不写基准库（默认值与本机口味互不污染）
 *
 * Run: npm run test:gallery            （正常桌面环境）
 *      npm run test:gallery:nosandbox （受限环境：无 GUI 沙箱）
 */
const { app, BrowserWindow } = require('electron')
const fs = require('fs')
const os = require('os')
const path = require('path')
const { installCleanupHook, sweepLeftovers } = require('./lib/sandbox.cjs')
const initSqlJs = require('sql.js')

sweepLeftovers(['silvermoon-gallery-'])

if (process.env.SILVERMOON_TEST_NO_SANDBOX === '1') {
  app.commandLine.appendSwitch('no-sandbox')
  app.commandLine.appendSwitch('disable-gpu')
  app.disableHardwareAcceleration()
}

const PROJECT_ROOT = path.resolve(__dirname, '..')
const REAL_DATA = '/Users/stargomia/Files/GenshinWikiData'
const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'silvermoon-gallery-'))
const profileDir = path.join(tmpRoot, 'profile')
const dataDir = path.join(tmpRoot, 'data')
fs.mkdirSync(profileDir, { recursive: true })
fs.mkdirSync(dataDir, { recursive: true })
for (const f of ['silvermoon_terminal.db', 'user.db', 'user.json']) {
  const src = path.join(REAL_DATA, f)
  if (fs.existsSync(src)) fs.copyFileSync(src, path.join(dataDir, f))
}
// 详情图测试用图：方形怪物立绘（最容易暴露「裁切 / 看不全」）
const probeImages = []
for (const rel of ['Monster/Img/UI_MonsterImg_GiantChess.png', 'Map/marker_info/Map_img_Dvalin_Domain.png']) {
  const src = path.join(REAL_DATA, 'images-Medium', rel)
  if (fs.existsSync(src)) {
    const dest = path.join(dataDir, 'user_images', path.basename(rel))
    fs.mkdirSync(path.dirname(dest), { recursive: true })
    fs.copyFileSync(src, dest)
    probeImages.push(path.basename(rel))
  }
}
fs.writeFileSync(path.join(profileDir, 'config.json'),
  JSON.stringify({ dbDir: dataDir, activeBaseDb: 'silvermoon_terminal.db' }, null, 2))
// 开发者工具栏要在场（F8 通过它写基准库默认值）；user.json 是测试拷来的副本
const userJsonPath = path.join(dataDir, 'user.json')
try {
  const cfg = JSON.parse(fs.readFileSync(userJsonPath, 'utf-8'))
  fs.writeFileSync(userJsonPath, JSON.stringify({ ...cfg, devMode: true }, null, 2))
} catch (_) {
  fs.writeFileSync(userJsonPath, JSON.stringify({ devMode: true }, null, 2))
}
app.setPath('userData', profileDir)
process.env.SILVERMOON_DISABLE_DEVTOOLS = '1'
Object.defineProperty(app, 'isPackaged', { value: true, configurable: true })

let finished = false
function cleanup() { try { fs.rmSync(tmpRoot, { recursive: true, force: true }) } catch (_) {} }
installCleanupHook(cleanup)
function finish(payload, code) {
  if (finished) return
  finished = true
  try { fs.writeSync(1, `\n===GALLERY===\n${JSON.stringify(payload, null, 2)}\n`) } catch (_) {}
  process.exitCode = code
  setTimeout(() => { try { app.exit(code) } catch (_) { process.exit(code) } }, 200)
}

const wait = ms => new Promise(r => setTimeout(r, ms))
const exec = (win, code) => win.webContents.executeJavaScript(code, true)
async function waitFor(win, expr, label, timeoutMs = 40000) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    try { if (await exec(win, expr)) return true } catch (_) {}
    await wait(60)
  }
  throw new Error(`timeout waiting for ${label}`)
}

/**
 * 逐帧采样画廊：从设置页切到目标板块，记录每帧的
 *   列表宽度 / 卡片宽度 / 卡片是否横向溢出
 * CSS 变量不会被 getComputedStyle 展开，所以只量真实几何。
 */
const SAMPLE = (hash) => `(async () => {
  const frames = []
  const probe = () => {
    const root = document.querySelector('[data-split-detail]')
    if (!root) return { items: 0 }
    const scroller = root.querySelector('div.flex-1.min-h-0.overflow-y-auto')
    const panel = root.querySelector('section[aria-label]')
    // 画廊网格 = 直接子元素里带 data-item-id 最多的容器
    let grid = null, best = 0
    for (const el of root.querySelectorAll('div')) {
      const n = el.querySelectorAll(':scope > [data-item-id]').length
      if (n > best) { best = n; grid = el }
    }
    if (!grid || !best) return { items: 0 }
    const kids = [...grid.querySelectorAll(':scope > [data-item-id]')]
    const rects = kids.slice(0, 40).map(k => k.getBoundingClientRect())
    const sr = scroller.getBoundingClientRect()
    return {
      items: best,
      listW: Math.round(sr.width),
      panelW: panel ? Math.round(panel.getBoundingClientRect().width) : 0,
      cardW: Math.round(rects[0].width),
      cols: new Set(rects.map(r => Math.round(r.left))).size,
      // 横向溢出：卡片跑出列表容器（列数算多了的典型症状）
      overflowPx: Math.round(Math.max(0, ...rects.map(r => r.right - sr.right), ...rects.map(r => sr.left - r.left))),
    }
  }
  const nextFrame = () => new Promise(r => requestAnimationFrame(() => r()))
  location.hash = '#/settings?gallery=1'
  await nextFrame()
  location.hash = ${JSON.stringify(hash)}
  await nextFrame()
  for (let i = 0; i < 26; i++) { frames.push({ f: i, ...probe() }); await nextFrame() }
  await new Promise(r => setTimeout(r, 600))
  frames.push({ f: 'settled', ...probe() })
  return frames
})()`

const MODULES = [
  { hash: '#/weapons', label: '武器' },
  { hash: '#/artifacts', label: '圣遗物' },
  { hash: '#/materials', label: '背包' },
  { hash: '#/foods', label: '食物' },
  { hash: '#/books', label: '书籍' },
]

/**
 * 画廊几何探针：列数 / 卡片宽高 / 横向溢出，外加工具栏上的大小读数。
 * 网格的定位沿用 F1/F2 的口径：直接子元素里带 data-item-id 最多的那个容器
 * （所以卡片必须保持是网格的直接子元素，中间不能再套一层）。
 */
const GEO = `(() => {
  let grid = null, best = 0
  for (const el of document.querySelectorAll('div')) {
    const n = el.querySelectorAll(':scope > [data-item-id]').length
    if (n > best) { best = n; grid = el }
  }
  const trigger = document.querySelector('[data-gallery-size-trigger]')
  if (!grid || !best) return { items: 0, size: trigger ? trigger.textContent.trim() : null }
  const rects = [...grid.querySelectorAll(':scope > [data-item-id]')].slice(0, 30).map(k => k.getBoundingClientRect())
  const host = document.querySelector('main').getBoundingClientRect()
  return {
    items: best,
    cols: new Set(rects.map(r => Math.round(r.left))).size,
    cardW: Math.round(rects[0].width),
    cardH: Math.round(rects[0].height),
    overflow: Math.round(Math.max(0, ...rects.map(r => r.right - host.right))),
    size: trigger ? trigger.textContent.trim() : null,
    hasControl: !!trigger,
  }
})()`

/** 站点页的几何探针：卡片外还套了一层 draggable 包装，所以量包装盒 */
const GEO_SITES = `(() => {
  const cards = [...document.querySelectorAll('[data-item-id]')]
  const trigger = document.querySelector('[data-gallery-size-trigger]')
  if (!cards.length) return { items: 0, hasControl: !!trigger }
  const boxes = cards.slice(0, 20).map(c => (c.parentElement || c).getBoundingClientRect())
  return {
    items: cards.length,
    cols: new Set(boxes.map(r => Math.round(r.left))).size,
    cardW: Math.round(boxes[0].width),
    cardH: Math.round(boxes[0].height),
    size: trigger ? trigger.textContent.trim() : null,
    hasControl: !!trigger,
  }
})()`

/** 确保当前板块处在画廊视图（默认视图可能是表格 / 装备），切好返回 true */
const ENSURE_GALLERY = `(async () => {
  if (document.querySelector('[data-gallery-size-trigger]')) return true
  const btn = document.querySelector('button[title="画廊视图"]')
  if (!btn) return false
  btn.click()
  const deadline = Date.now() + 4000
  while (Date.now() < deadline) {
    if (document.querySelector('[data-gallery-size-trigger]')) return true
    await new Promise(r => setTimeout(r, 60))
  }
  return false
})()`

/** 打开大小面板，返回面板里的读数与预设按钮文本（React 渲染是异步的，要点完等一拍） */
const OPEN_SIZE_PANEL = `(async () => {
  const trigger = document.querySelector('[data-gallery-size-trigger]')
  if (!trigger) return { ok: false, error: '工具栏上没有大小按钮' }
  if (!document.querySelector('[data-gallery-size-panel]')) trigger.click()
  const deadline = Date.now() + 3000
  while (Date.now() < deadline && !document.querySelector('[data-gallery-size-panel]')) {
    await new Promise(r => setTimeout(r, 50))
  }
  const panel = document.querySelector('[data-gallery-size-panel]')
  if (!panel) return { ok: false, error: '点了按钮但面板没出来' }
  const slider = panel.querySelector('input[type="range"]')
  return {
    ok: true,
    label: panel.getAttribute('aria-label'),
    sliderValue: slider ? Number(slider.value) : null,
    sliderMin: slider ? Number(slider.min) : null,
    sliderMax: slider ? Number(slider.max) : null,
    presets: [...panel.querySelectorAll('button')].map(b => b.textContent.trim()).filter(t => ['小','标准','大','特大'].includes(t)),
    readout: panel.textContent.replace(/\\s+/g, ' ').trim().slice(0, 80),
  }
})()`

/** 点面板里的某个预设（按文本），返回是否点到 */
const clickPreset = (text) => `(() => {
  const panel = document.querySelector('[data-gallery-size-panel]')
  if (!panel) return false
  const btn = [...panel.querySelectorAll('button')].find(b => b.textContent.trim() === ${JSON.stringify(text)})
  if (!btn) return false
  btn.click()
  return true
})()`

/** 点面板里的「恢复」 */
const CLICK_SIZE_RESET = `(() => {
  const panel = document.querySelector('[data-gallery-size-panel]')
  if (!panel) return false
  const btn = [...panel.querySelectorAll('button')].find(b => b.textContent.includes('恢复'))
  if (!btn) return false
  btn.click()
  return true
})()`

/**
 * 在列表滚动容器上滚 n 次「Ctrl+滚轮」，返回事件是否被拦下（拦下 = 不会缩放整个界面）
 *
 * ⚠️ 滚 5 格（+50%）而不是 1 格：单格 10% 在宽一点的列表上可能跨不过列数分界线，
 * 此时列数不变、卡片按格子铺满也不变宽 —— 那是正确行为，不是没生效。
 * 而且基准库里的默认值是可调的（开发者工具栏改过就不是 150px 了），
 * 断言必须对「任意默认值」都成立。
 */
const CTRL_WHEEL = (steps = 5) => `(() => {
  const gridOwner = document.querySelector('[data-split-detail] div.flex-1.min-h-0.overflow-y-auto') || document.querySelector('main')
  const target = gridOwner.querySelector('[data-item-id]') || gridOwner
  let prevented = false
  for (let i = 0; i < ${steps}; i++) {
    const ev = new WheelEvent('wheel', { deltaY: -120, ctrlKey: true, bubbles: true, cancelable: true })
    target.dispatchEvent(ev)
    prevented = prevented || ev.defaultPrevented
  }
  return { prevented, steps: ${steps} }
})()`

/**
 * 开发者工具栏：把某个板块的默认最小格宽改掉并保存到基准库
 * （滑块是受控组件，必须走原生 setter + input 事件才会被 React 认到）
 */
const SET_DEV_DEFAULT = (section, value) => `(async () => {
  const barButton = [...document.querySelectorAll('button')].find(b => b.textContent.trim() === '画廊尺寸')
  if (!barButton) return { ok: false, error: '开发者工具栏里没有「画廊尺寸」按钮（devMode 没开？）' }
  barButton.click()
  await new Promise(r => setTimeout(r, 60))
  const modal = document.querySelector('[data-gallery-size-defaults]')
  if (!modal) return { ok: false, error: '默认值面板没打开' }
  const inputs = [...modal.querySelectorAll('[data-gallery-size-default]')]
  const slider = inputs.find(i => i.getAttribute('data-gallery-size-default') === ${JSON.stringify(section)})
  if (!slider) return { ok: false, error: '没有该板块的滑块' }
  const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set
  setter.call(slider, String(${Number(value)}))
  slider.dispatchEvent(new Event('input', { bubbles: true }))
  await new Promise(r => setTimeout(r, 60))
  const saveBtn = [...modal.querySelectorAll('button')].find(b => b.textContent.includes('保存到基准库'))
  if (!saveBtn) return { ok: false, error: '没有「保存到基准库」按钮（改了值才会出现？）' }
  saveBtn.click()
  // 等落库 + 成功提示
  const deadline = Date.now() + 5000
  let banner = ''
  while (Date.now() < deadline) {
    banner = modal.textContent
    if (banner.includes('已保存到基准库')) break
    await new Promise(r => setTimeout(r, 80))
  }
  const sections = inputs.length
  const closeBtn = [...modal.querySelectorAll('button')].find(b => b.getAttribute('aria-label') === '关闭')
  if (closeBtn) closeBtn.click()
  return { ok: banner.includes('已保存到基准库'), banner: banner.replace(/\\s+/g, ' ').slice(-60), sections }
})()`

/** 读回基准库里的默认值（IPC 直读，不经界面） */
const READ_BASELINE_SIZE = `window.electronAPI.settingsGetBaseline('gallery_card_size').then(r => r && r.value)`

/** 弹窗图片测试：在真实应用 DOM 内复刻详情弹窗结构，量图片几何 */
const IMAGE_PROBE = (files) => `(async () => {
  const out = []
  for (const file of ${JSON.stringify(files)}) {
    const src = await window.electronAPI.readImage(file).then(r => r?.data || null)
    if (!src) { out.push({ file, error: 'readImage 读不到图' }); continue }
    for (const [cls, tag] of [
      ['w-full max-h-72 rounded-xl object-cover cursor-zoom-in', '修复前'],
      ['w-full max-h-[min(30rem,50vh)] rounded-xl object-contain cursor-zoom-in', '修复后'],
    ]) {
      const res = await new Promise(resolve => {
        const overlay = document.createElement('div')
        overlay.style.cssText = 'position:fixed;inset:0;display:flex;align-items:center;justify-content:center;background:rgba(0,0,0,.5);z-index:99999'
        overlay.innerHTML = '<div class="animate-scale-in" style="background:#111;max-width:576px;width:100%;max-height:760px;display:flex;flex-direction:column;overflow:hidden;border-radius:16px">'
          + '<div style="padding:20px;border-bottom:1px solid #222;flex:0 0 auto">标题</div>'
          + '<div class="overflow-y-auto" style="flex:1 1 auto;overflow-y:auto;padding:20px"></div></div>'
        document.body.appendChild(overlay)
        const body = overlay.querySelector('.overflow-y-auto')
        const img = document.createElement('img')
        img.className = cls
        img.onload = () => {
          const p = document.createElement('p')
          p.style.cssText = 'color:#888;font-size:14px;margin-top:16px'
          p.textContent = '描述文字。'.repeat(40)
          body.appendChild(p)
          const ir = img.getBoundingClientRect()
          const br = body.getBoundingClientRect()
          const fit = getComputedStyle(img).objectFit
          const nAR = img.naturalWidth / img.naturalHeight
          const rAR = ir.width / ir.height
          // 按 object-fit 语义算「真正画出来的像素范围」：
          //   contain → 长边贴满盒子、短边居中留白（完整显示，不裁切）
          //   cover   → 短边贴满盒子、长边溢出（溢出部分被裁掉）
          let drawnW = ir.width, drawnH = ir.height, cropPct = 0
          if (fit === 'contain') {
            if (rAR > nAR) { drawnH = ir.height; drawnW = ir.height * nAR }
            else { drawnW = ir.width; drawnH = ir.width / nAR }
          } else if (fit === 'cover') {
            if (rAR > nAR) { drawnH = ir.width / nAR; cropPct = Math.round((1 - ir.height / drawnH) * 100) }
            else { drawnW = ir.height * nAR; cropPct = Math.round((1 - ir.width / drawnW) * 100) }
          }
          // 画出来的图在容器可视区里露出多少（未滚动时）
          const box = { top: ir.top + (ir.height - drawnH) / 2, bottom: ir.top + (ir.height + drawnH) / 2 }
          const visibleH = Math.max(0, Math.min(box.bottom, br.bottom) - Math.max(box.top, br.top))
          const result = {
            file, tag, fit,
            natural: img.naturalWidth + 'x' + img.naturalHeight,
            box: Math.round(ir.width) + 'x' + Math.round(ir.height),
            drawn: Math.round(drawnW) + 'x' + Math.round(drawnH),
            drawnAR: +(drawnW / drawnH).toFixed(3),
            naturalAR: +nAR.toFixed(3),
            cropPct,
            cropped: cropPct > 2,
            visiblePct: drawnH > 0 ? Math.round(visibleH / drawnH * 100) : 0,
            cutoff: Math.max(0, Math.round(drawnH - visibleH)),
          }
          overlay.remove()
          resolve(result)
        }
        img.onerror = () => { overlay.remove(); resolve({ file, tag, error: '图片加载失败' }) }
        img.src = src
        body.appendChild(img)
      })
      out.push(res)
    }
  }
  return out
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
    const results = []
    try {
      await waitFor(win, `!!document.querySelector('main')`, 'main')
      await wait(1500)

      // ── F1 / F2：画廊卡片宽度与溢出 ──
      for (const m of MODULES) {
        const problems = []
        let frames
        try { frames = await exec(win, SAMPLE(m.hash)) }
        catch (e) { results.push({ name: `${m.label} 画廊`, problems: [e.message], pass: false }); continue }
        const settled = frames[frames.length - 1]
        const withCards = frames.filter(f => f.items > 0 && f.cardW > 0 && f.f !== 'settled')
        if (!settled || !settled.items) { problems.push('没有渲染出画廊网格'); }
        else {
          // 最窄那一帧相对收敛值缩了多少（旧实现会缩到 ~35%）
          const worst = withCards.reduce((a, b) => (b.cardW < a.cardW ? b : a), withCards[0] || settled)
          const shrinkPct = Math.round((1 - worst.cardW / settled.cardW) * 100)
          const maxOverflow = Math.max(0, ...frames.map(f => f.overflowPx || 0))
          if (shrinkPct > 15) problems.push(`卡片宽度中途被压到 ${worst.cardW}px（收敛 ${settled.cardW}px，缩了 ${shrinkPct}%）`)
          if (maxOverflow > 2) problems.push(`卡片横向溢出列表 ${maxOverflow}px`)
        }
        results.push({
          name: `${m.label} 画廊`,
          problems,
          pass: problems.length === 0,
          settled: { listW: settled.listW, panelW: settled.panelW, cols: settled.cols, cardW: settled.cardW, items: settled.items },
          frames: frames.filter((f, i) => i === 0 || f.cardW !== frames[i - 1]?.cardW || f.panelW !== frames[i - 1]?.panelW)
            .map(f => ({ f: f.f, listW: f.listW, panelW: f.panelW, cols: f.cols, cardW: f.cardW })),
        })
      }

      // ── F3 / F4：详情弹窗图片完整显示 ──
      if (probeImages.length === 0) {
        results.push({ name: '详情图完整显示', problems: ['没有可用的测试图片（缺少图包）'], pass: false })
      } else {
        const imgs = await exec(win, IMAGE_PROBE(probeImages))
        const problems = []
        const before = imgs.filter(i => i.tag === '修复前' && !i.error)
        const after = imgs.filter(i => i.tag === '修复后' && !i.error)
        for (const a of after) {
          if (a.cropped) problems.push(`${a.file}：图片被裁掉 ${a.cropPct}%（object-fit: ${a.fit}）`)
          if (a.cutoff > 2) problems.push(`${a.file}：弹窗首屏差 ${a.cutoff}px 看不到（需滚动）`)
          if (a.drawnAR && Math.abs(a.drawnAR - a.naturalAR) > 0.04) problems.push(`${a.file}：画出来的比例被拉伸（${a.drawnAR} vs ${a.naturalAR}）`)
        }
        results.push({
          name: '详情弹窗图片完整显示',
          problems,
          pass: problems.length === 0 && after.length === probeImages.length,
          before: before.map(b => ({ file: b.file, fit: b.fit, box: b.box, drawn: b.drawn, cropPct: b.cropPct, cutoff: b.cutoff })),
          after: after.map(a => ({ file: a.file, fit: a.fit, box: a.box, drawn: a.drawn, cropPct: a.cropPct, cutoff: a.cutoff })),
        })
      }

      // ── F5~F8：画廊卡片大小（控件 / 缩放 / 基准库默认值）──
      try {
        await exec(win, `location.hash = '#/weapons'`)
        await waitFor(win, `document.querySelectorAll('[data-item-id]').length > 0`, '武器列表')
        await wait(400)
        const switched = await exec(win, ENSURE_GALLERY)
        await wait(300)

        // F5：控件在场，面板里滑块 + 四档预设齐全
        const panel = await exec(win, OPEN_SIZE_PANEL)
        const at100 = await exec(win, GEO)
        const f5 = []
        if (!switched) f5.push('切不到画廊视图（没有「画廊视图」按钮或点了没反应）')
        if (!panel.ok) f5.push(panel.error || '面板打不开')
        else {
          if (panel.sliderValue !== 100) f5.push(`初始缩放应为 100%，实际 ${panel.sliderValue}`)
          if (panel.sliderMin >= 100 || panel.sliderMax <= 100) f5.push(`滑块区间不合理：${panel.sliderMin}~${panel.sliderMax}`)
          if (panel.presets.length !== 4) f5.push(`预设档位应为 4 个，实际 ${panel.presets.join('/') || '无'}`)
        }
        if (!at100.hasControl) f5.push('工具栏上没有大小读数按钮')
        if (at100.size !== '100%') f5.push(`未缩放时读数应为 100%，实际 ${at100.size}`)
        results.push({ name: '画廊卡片大小控件', problems: f5, pass: f5.length === 0, panel, geo: at100 })

        // F6：拖小的确让卡片变小、列数变多，并写进本机；切板块回来仍生效
        const f6 = []
        const clickedSmall = await exec(win, clickPreset('小'))
        await wait(250)
        const small = await exec(win, GEO)
        const storedSmall = await exec(win, `(() => { try { return JSON.parse(localStorage.getItem('gallery_card_scale') || '{}').weapons } catch (_) { return null } })()`)
        if (!clickedSmall) f6.push('点不到「小」预设')
        if (!(small.cardW < at100.cardW)) f6.push(`拖小后卡片没变小：${at100.cardW}px → ${small.cardW}px`)
        if (!(small.cols > at100.cols)) f6.push(`拖小后列数没变多：${at100.cols} → ${small.cols}`)
        if (storedSmall !== 0.75) f6.push(`本机没有记住缩放：localStorage=${storedSmall}`)
        if (small.size !== '75%') f6.push(`读数没跟上：${small.size}`)

        // 切到别的板块再回来：缩放应当还在（状态来自 localStorage）
        await exec(win, `location.hash = '#/materials'`)
        await waitFor(win, `document.querySelectorAll('[data-item-id]').length > 0`, '背包画廊')
        await wait(300)
        await exec(win, `location.hash = '#/weapons'`)
        await waitFor(win, `document.querySelectorAll('[data-item-id]').length > 0`, '武器列表')
        await wait(400)
        await exec(win, ENSURE_GALLERY)
        await wait(300)
        const back = await exec(win, GEO)
        if (back.size !== '75%') f6.push(`切板块回来后缩放丢了：${back.size}`)

        // 恢复默认：读数与几何都要回到 100% 那一档
        await exec(win, OPEN_SIZE_PANEL)
        await exec(win, CLICK_SIZE_RESET)
        await wait(250)
        const reset = await exec(win, GEO)
        if (reset.size !== '100%') f6.push(`恢复默认后读数应为 100%，实际 ${reset.size}`)
        if (reset.cardW !== at100.cardW) f6.push(`恢复默认后卡片宽度应回到 ${at100.cardW}px，实际 ${reset.cardW}px`)
        results.push({
          name: '画廊卡片大小调节（预设 + 记忆 + 恢复）',
          problems: f6, pass: f6.length === 0,
          before: { cols: at100.cols, cardW: at100.cardW }, small: { cols: small.cols, cardW: small.cardW }, reset: { cols: reset.cols, cardW: reset.cardW },
        })

        // F7：Ctrl+滚轮 —— 事件被拦下（否则会连带缩放整个界面），卡片随之变大
        const f7 = []
        const wheel = await exec(win, CTRL_WHEEL(5))   // +50%：必然跨过列数分界线
        await wait(300)
        const zoomed = await exec(win, GEO)
        const storedWheel = await exec(win, `(() => { try { return JSON.parse(localStorage.getItem('gallery_card_scale') || '{}').weapons } catch (_) { return null } })()`)
        if (!wheel.prevented) f7.push('Ctrl+滚轮没有被拦下：会连带缩放整个界面')
        if (storedWheel !== 1.5) f7.push(`Ctrl+滚轮没有写进本机缩放：${storedWheel}（应为 1.5）`)
        if (!(zoomed.cols < at100.cols || zoomed.cardW > at100.cardW + 4)) {
          f7.push(`放大 50% 后列数与卡片宽度都没变：${at100.cols} 列 / ${at100.cardW}px → ${zoomed.cols} 列 / ${zoomed.cardW}px`)
        }
        if (zoomed.size !== '150%') f7.push(`读数应为 150%，实际 ${zoomed.size}`)
        if (zoomed.overflow > 2) f7.push(`放大后卡片横向溢出 ${zoomed.overflow}px`)
        results.push({
          name: '画廊卡片大小 · Ctrl+滚轮',
          problems: f7, pass: f7.length === 0,
          prevented: wheel.prevented, before: at100.cardW, after: zoomed.cardW,
        })

        // 回到未缩放状态，避免影响后面的观感与读数（F7 结束时是 150%）
        await exec(win, `(() => { const b = document.querySelector('[data-gallery-size-trigger]'); if (b) b.click() })()`)
        await wait(200)
        await exec(win, CLICK_SIZE_RESET)
        await wait(200)
        await exec(win, `(() => { const b = document.querySelector('[data-gallery-size-trigger]'); if (b) b.click() })()`)
        await wait(200)

        // F8：开发者工具栏写默认值 → 基准库 settings → 画廊跟着变；用户缩放不写基准库
        const f8 = []
        const beforeSettings = await exec(win, READ_BASELINE_SIZE)
        const dev = await exec(win, SET_DEV_DEFAULT('characters', 300))
        const afterSettings = await exec(win, READ_BASELINE_SIZE)
        let parsed = null
        try { parsed = JSON.parse(afterSettings) } catch (_) {}
        if (!dev.ok) f8.push(dev.error || `默认值面板保存失败：${dev.banner || ''}`)
        if (dev.sections != null && dev.sections !== 7) f8.push(`默认值面板应有 7 个板块，实际 ${dev.sections}`)
        if (!parsed || parsed.characters !== 300) f8.push(`基准库 settings 里的角色默认值应为 300，实际 ${parsed && parsed.characters}`)
        if (typeof beforeSettings === 'string' && beforeSettings.includes('"characters":300')) {
          f8.push('测试前基准库里的角色默认值就已经是 300，无法证明是本面板写进去的')
        }

        // 角色页：默认格宽 300px → 卡片明显比 150px 那一档大
        await exec(win, `location.hash = '#/characters'`)
        await waitFor(win, `document.querySelectorAll('[data-item-id]').length > 0`, '角色列表')
        await wait(500)
        await exec(win, ENSURE_GALLERY)
        await wait(400)
        const chars300 = await exec(win, GEO)
        if (!(chars300.cardW >= 250)) f8.push(`默认值 300px 下角色卡片宽度应 ≥250px，实际 ${chars300.cardW}px`)
        if (chars300.size !== '100%') f8.push(`角色页读数应为 100%（用户缩放只改了武器），实际 ${chars300.size}`)

        // 用户自己的缩放不该写进基准库
        const settingsAfterUserScale = await exec(win, READ_BASELINE_SIZE)
        if (typeof settingsAfterUserScale === 'string' && /"scale"|"weapons"\s*:\s*1\.1/.test(settingsAfterUserScale)) {
          f8.push('用户缩放被写进了基准库（应只记在本机）')
        }
        // 落盘校验：settings 行必须已经写进磁盘上的基准库文件
        let onDisk = null
        try {
          const SQL = await initSqlJs()
          const disk = new SQL.Database(fs.readFileSync(path.join(dataDir, 'silvermoon_terminal.db')))
          const r = disk.exec("SELECT value FROM settings WHERE key = 'gallery_card_size'")
          onDisk = r.length ? r[0].values[0][0] : null
          disk.close()
        } catch (e) { f8.push('读取磁盘上的基准库失败：' + e.message) }
        try {
          const diskVal = onDisk ? JSON.parse(onDisk) : null
          if (!diskVal || diskVal.characters !== 300) f8.push(`基准库文件里没写进去：${onDisk}`)
        } catch (_) { f8.push(`基准库文件里的值不是 JSON：${onDisk}`) }

        results.push({
          name: '画廊尺寸默认值（写基准库）',
          problems: f8, pass: f8.length === 0,
          sections: dev.sections, settings: parsed, disk: onDisk, charCardW: chars300.cardW,
        })

        // F9：站点板块（卡片外面还套了 draggable 包装、图片区高度是写死的 px）也要跟着缩放
        const f9 = []
        await exec(win, `location.hash = '#/websites'`)
        await waitFor(win, `document.querySelectorAll('[data-item-id]').length > 0`, '站点列表')
        await wait(400)
        const sitesGallery = await exec(win, ENSURE_GALLERY)
        await wait(400)
        const sites100 = await exec(win, GEO_SITES)
        if (!sitesGallery) f9.push('站点页切不到画廊视图')
        if (!sites100.hasControl) f9.push('站点画廊没有大小控件')
        await exec(win, OPEN_SIZE_PANEL)
        await exec(win, clickPreset('大'))
        await wait(300)
        const sites125 = await exec(win, GEO_SITES)
        if (!(sites125.cardW > sites100.cardW)) f9.push(`站点卡片没跟着变大：${sites100.cardW}px → ${sites125.cardW}px`)
        if (sites125.size !== '125%') f9.push(`站点读数应为 125%，实际 ${sites125.size}`)
        if (sites125.overflow != null && sites125.overflow > 2) f9.push(`站点卡片横向溢出 ${sites125.overflow}px`)
        results.push({
          name: '站点画廊的尺寸调节',
          problems: f9, pass: f9.length === 0,
          before: { cols: sites100.cols, cardW: sites100.cardW, cardH: sites100.cardH },
          after: { cols: sites125.cols, cardW: sites125.cardW, cardH: sites125.cardH },
        })
      } catch (e) {
        results.push({ name: '画廊卡片大小', problems: [e.message], pass: false })
      }

      if (rendererErrors.length > 0) results.push({ name: '渲染错误', problems: rendererErrors.slice(0, 5), pass: false })
      const failed = results.filter(r => !r.pass)
      finish({ ok: failed.length === 0, failed: failed.length, results }, failed.length === 0 ? 0 : 1)
    } catch (e) {
      finish({ ok: false, error: e.message, results }, 1)
    }
  })
})

setTimeout(() => finish({ ok: false, error: 'watchdog 240s' }, 1), 240000)

try {
  require(path.join(PROJECT_ROOT, 'electron', 'main.js'))
} catch (e) {
  finish({ ok: false, error: `启动失败: ${e.message}` }, 1)
}
