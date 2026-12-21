#!/usr/bin/env electron
/*
 * 终端级液态玻璃 + Dock 全局搜索 —— 真实 Electron 冒烟测试
 *
 * 走真实生产构建（dist）与真实主进程，数据目录跨次保留在 .glass-preview/os-run：
 *   G1 终端桌面 / Dock / 自定义窗口存在，玻璃默认开（html[data-os-glass=on]）
 *   G1b 左上角软件图标 hover 放大到 1.25、按下缩放类存在
 *   G2 自定义 → 液态玻璃：默认开 → 关 → 开后 <html> 回到 on，Dock 与小程序窗框真的拿到
 *      backdrop-filter；桌面出现环境光晕
 *   G2f 有色玻璃：开关后 data-os-glass-colored=on、--os-glass-tint > 0，窗框背景多一层主题色
 *   G3 通透性预设「通透」把 --os-glass-alpha 拉到 < 0.35（方向不能反）
 *   G4 Dock 搜索图标打开 Spotlight 浮层：无标题栏、套玻璃；首次打开不自动扫库，
 *      显示「编制索引」；手动点击后编制完成并写入 IndexedDB
 *   G4c 鼠标点入搜索框不出现 focus 框/焦点边框
 *   G5 输入 hu tao → 命中角色「胡桃」；默认列表视图；可切画廊；分类筛选有效
 *   G6 点击结果跳到 /characters/:id，搜索浮层自动关闭
 *   G7 点左上角软件图标再次唤出：恢复上次 query/分类/排序/视图并聚焦，且直接读缓存索引
 *   G7b 大量结果时面板限高（≤560px）且结果区可滚动
 *   G8 点击遮罩空白处关闭搜索浮层
 *   G9a 左上角唤出搜索不出现 focus 框 / 焦点边框
 *   G9 内容命中打开书籍：标记必须落在 Reader 正文，而不是卷栏简介
 *   G9b 关闭阅读器后自动清除正文标记
 *   G10 角色天赋内容命中同样定位并框出
 *   G11 角色故事（默认折叠）自动展开并定位
 *   G12 滚动出视口只隐藏取景框、不取消高亮；滚回恢复取景框
 *   G13 右下角标记的 × 主动清除本次高亮
 *   G14 页面切换自动清除高亮
 *
 * Run: env -u ELECTRON_RUN_AS_NODE electron scripts/test-os-glass-search.cjs
 */
const { app } = require('electron')
const fs = require('fs')
const path = require('path')

const { cloneTree } = require('./lib/sandbox.cjs')

app.commandLine.appendSwitch('no-sandbox')
app.commandLine.appendSwitch('disable-gpu')
app.commandLine.appendSwitch('disable-gpu-sandbox')
app.disableHardwareAcceleration()

const PROJECT_ROOT = path.resolve(__dirname, '..')
const REAL_DATA = '/Users/stargomia/Files/GenshinWikiData'
const OUT_DIR = path.join(PROJECT_ROOT, '.glass-preview')
const RUN_ROOT = path.join(OUT_DIR, 'os-run')
const profileDir = path.join(RUN_ROOT, 'profile')
const dataDir = path.join(RUN_ROOT, 'data')
fs.mkdirSync(profileDir, { recursive: true })
fs.mkdirSync(dataDir, { recursive: true })

const RESEED = !fs.existsSync(path.join(dataDir, 'silvermoon_terminal.db'))
if (RESEED) {
  for (const f of ['silvermoon_terminal.db', 'user.db', 'user.json']) {
    const src = path.join(REAL_DATA, f)
    if (fs.existsSync(src)) fs.copyFileSync(src, path.join(dataDir, f))
  }
  for (const entry of fs.readdirSync(REAL_DATA)) {
    if (!entry.startsWith('images-')) continue
    const src = path.join(REAL_DATA, entry)
    if (!fs.statSync(src).isDirectory()) continue
    const dst = path.join(dataDir, entry)
    if (fs.existsSync(dst)) continue
    try { cloneTree(src, dst) } catch (e) { fs.writeSync(2, `clone ${entry} failed: ${e.message}\n`) }
  }
}
// 上一轮跑完会把 terminalGlass 写进 user.json；本轮清掉，回到默认口径（开）测 G1。
try {
  const userJson = path.join(dataDir, 'user.json')
  if (fs.existsSync(userJson)) {
    const cfg = JSON.parse(fs.readFileSync(userJson, 'utf8'))
    delete cfg.terminalGlass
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
  return name
}

const errors = []
let started = false

const GLASS_PROBE = `(() => {
  const root = document.documentElement
  const dock = document.querySelector('.os-glass-dock')
  const dcs = dock ? getComputedStyle(dock) : null
  const frame = document.querySelector('[data-window-root] [data-os-glass-frame]')
  const fcs = frame ? getComputedStyle(frame) : null
  const title = document.querySelector('[data-window-titlebar]')
  const tcs = title ? getComputedStyle(title) : null
  const searchPanel = document.querySelector('[data-search-panel]')
  const pcs = searchPanel ? getComputedStyle(searchPanel) : null
  const tile = document.querySelector('[data-desktop-icon] [data-app-icon-tile]')
  const tileCs = tile ? getComputedStyle(tile) : null
  const glyph = tile ? tile.querySelector('svg, span') : null
  const glyphCs = glyph ? getComputedStyle(glyph) : null
  const dockIcon = document.querySelector('.terminal-dock-icon')
  const dockIconCs = dockIcon ? getComputedStyle(dockIcon) : null
  const contentEl = document.querySelector('[data-os-glass-content]')
  const contentCs = contentEl ? getComputedStyle(contentEl) : null
  return {
    attr: root.getAttribute('data-os-glass'),
    searchPanelExists: !!searchPanel,
    searchPanelBackdrop: pcs ? (pcs.backdropFilter || pcs.webkitBackdropFilter) : '',
    searchPanelHasTitlebar: !!document.querySelector('[data-search-panel] [data-window-titlebar]'),
    alpha: Number(root.style.getPropertyValue('--os-glass-alpha')),
    colored: root.getAttribute('data-os-glass-colored'),
    tint: Number(root.style.getPropertyValue('--os-glass-tint')),
    blur: root.style.getPropertyValue('--os-glass-blur'),
    dockBackdrop: dcs ? (dcs.backdropFilter || dcs.webkitBackdropFilter) : '',
    dockBg: dcs ? dcs.backgroundColor : '',
    frameBackdrop: fcs ? (fcs.backdropFilter || fcs.webkitBackdropFilter) : '',
    frameBg: fcs ? fcs.backgroundImage.slice(0, 280) : '',
    titleBackdrop: tcs ? (tcs.backdropFilter || tcs.webkitBackdropFilter) : '',
    frames: document.querySelectorAll('[data-os-glass-frame]').length,
    ambient: !!document.querySelector('.os-glass-ambient'),
    desktopGlass: !!document.querySelector('.os-glass-desktop'),
    contentBg: contentCs ? contentCs.backgroundImage.slice(0, 300) : '',
    desktopIcon: tile ? {
      marked: tile.getAttribute('data-app-icon-tile') === '',
      hasGradient: tile.hasAttribute('data-app-icon-gradient'),
      backgroundImage: tileCs.backgroundImage.slice(0, 520),
      backgroundColor: tileCs.backgroundColor,
      glyphColor: glyphCs ? glyphCs.color : null,
      backdropFilter: tileCs.backdropFilter || tileCs.webkitBackdropFilter,
    } : null,
    dockIcon: dockIcon ? {
      marked: dockIcon.getAttribute('data-app-icon-tile') === '',
      hasGradient: dockIcon.hasAttribute('data-app-icon-gradient'),
      backgroundImage: dockIconCs.backgroundImage.slice(0, 140),
      backgroundColor: dockIconCs.backgroundColor,
      backdropFilter: dockIconCs.backdropFilter || dockIconCs.webkitBackdropFilter,
    } : null,
  }
})()`

const SEARCH_PROBE = `(() => {
  const input = document.querySelector('input[aria-label="全局搜索"]')
  const galleries = document.querySelectorAll('[data-search-result]')
  const chips = [...document.querySelectorAll('button[aria-pressed]')].map(b => b.textContent.trim())
  const listBtn = document.querySelector('button[aria-label="列表视图"]')
  const galleryBtn = document.querySelector('button[aria-label="画廊视图"]')
  return {
    open: !!input,
    value: input ? input.value : '',
    results: galleries.length,
    chips,
    listPressed: listBtn ? listBtn.getAttribute('aria-pressed') : null,
    galleryPressed: galleryBtn ? galleryBtn.getAttribute('aria-pressed') : null,
    text: (document.querySelector('[data-window-root]')?.innerText || '').slice(0, 500),
  }
})()`

async function run(win) {
  const checks = []
  const shots = []
  const add = (id, ok, detail) => checks.push({ id, ok: !!ok, detail })

  const clickText = async (selector, text) => exec(win, `(() => {
    const el = [...document.querySelectorAll(${JSON.stringify(selector)})]
      .find(x => x.textContent.trim() === ${JSON.stringify(text)})
    if (el) { el.click(); return true }
    return false
  })()`)

  // ── 1. 终端页 + 默认开启 ──
  await waitFor(win, `!!document.querySelector('#root')`, 'react root')
  await wait(900)
  // 清掉上一轮留在 profile 里的 os_glass 缓存，保证 G1 的「默认开」是真默认
  await exec(win, `localStorage.removeItem('os_glass'); localStorage.removeItem('global_search_view'); localStorage.removeItem('global_search_view2'); localStorage.removeItem('global_search_sort')`)
  await exec(win, `location.hash = '#/terminal'; location.reload()`)
  await waitFor(win, `!!document.querySelector('#root')`, 'react root (clean)')
  await wait(1200)
  await waitFor(win, `!!document.querySelector('.os-glass-dock') && !!document.querySelector('[data-app-id="customize"]')`, 'terminal dock')
  const base = await exec(win, GLASS_PROBE)
  add('G1-默认开（玻璃 + 有色）', base.attr === 'on' && base.colored === 'on' && base.dockBackdrop.includes('blur'), base)

  // ── 1b. 左上角软件图标的悬停放大 / 按下缩小 ──
  const brandPoint = await exec(win, `(() => {
    const icon = document.querySelector('button[aria-label="打开全局搜索"] .app-icon-bg')
    const r = icon ? icon.getBoundingClientRect() : null
    return r ? { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) } : null
  })()`)
  let brandFeedback = null
  for (let attempt = 0; brandPoint && attempt < 3; attempt++) {
    // 先把指针移开再移入，避免上一帧的 hover 状态被继承/窗口刚显示时事件丢失
    win.webContents.sendInputEvent({ type: 'mouseMove', x: 2, y: 2 })
    await wait(90)
    win.webContents.sendInputEvent({ type: 'mouseMove', x: brandPoint.x, y: brandPoint.y })
    await wait(420)
    brandFeedback = await exec(win, `(() => {
      const icon = document.querySelector('button[aria-label="打开全局搜索"] .app-icon-bg')
      const cls = icon ? icon.className : ''
      return {
        hoverScaleClass: cls.includes('group-hover:scale-125'),
        activeScaleClass: cls.includes('group-active:scale-95'),
        transform: icon ? getComputedStyle(icon).transform : '',
      }
    })()`)
    if (/matrix\(1\.25/.test(brandFeedback.transform)) break
  }
  add('G1b-左上角图标悬停放大且带按下缩放', !!brandFeedback
    && brandFeedback.hoverScaleClass
    && brandFeedback.activeScaleClass
    && /matrix\(1\.25/.test(brandFeedback.transform), brandFeedback)

  // ── 2. 打开自定义 → 液态玻璃页签 → 开启 ──
  await exec(win, `document.querySelector('[data-app-id="customize"]').click()`)
  await waitFor(win, `!!document.querySelector('[data-window-root]') && document.body.innerText.includes('自定义')`, 'customize window')
  await wait(350)
  const tab = await clickText('button', '液态玻璃')
  add('G2a-自定义页签存在', tab, { tab })
  await waitFor(win, `!!document.querySelector('#os-glass-transparency')`, 'glass slider')
  // 默认是开：先关掉再打开，验证双向开关；也从「关」状态走一遍 G2c。
  const toggle = await exec(win, `(() => {
    const b = document.querySelector('button[role="switch"][aria-label="开启液态玻璃"]')
    if (!b) return null
    const before = b.getAttribute('aria-checked')
    b.click()
    return { before }
  })()`)
  const offOk = await (async () => {
    try {
      await waitFor(win, `document.documentElement.getAttribute('data-os-glass') === 'off'`, 'glass off', 3000)
      return true
    } catch (_) { return false }
  })()
  const toggleBack = offOk && await exec(win, `(() => {
    const b = document.querySelector('button[role="switch"][aria-label="开启液态玻璃"]')
    if (!b) return false
    b.click()
    return true
  })()`)
  add('G2b-开关可点（默认开 → 关 → 开）', !!toggle && toggle.before === 'true' && offOk && toggleBack, { toggle, offOk, toggleBack })
  await waitFor(win, `document.documentElement.getAttribute('data-os-glass') === 'on'`, 'glass on')
  await wait(450)
  const on = await exec(win, GLASS_PROBE)
  // 标题栏从 2025-10 起不再单独挂 backdrop-filter：它整块压在窗框玻璃上，
  // 再模糊一次只是多一层全宽采样。它的背景仍必须拿到玻璃变量（tint 变浅）。
  add('G2c-玻璃生效', on.attr === 'on' && on.frames > 0 && on.dockBackdrop.includes('blur')
    && on.frameBackdrop.includes('blur') && on.titleBackdrop === 'none' && on.ambient && on.desktopGlass, on)
  const whiteGlyph = (c) => /^rgba?\(255,\s*255,\s*255/.test(String(c || ''))
  add('G2d-软件图标玻璃化（高光/字形/无滤镜）', !!on.desktopIcon && on.desktopIcon.marked && !!on.dockIcon && on.dockIcon.marked
    && on.desktopIcon.backdropFilter === 'none' && on.dockIcon.backdropFilter === 'none'
    && on.desktopIcon.backgroundImage.includes('145deg')
    && on.dockIcon.backgroundImage.includes('145deg')
    && whiteGlyph(on.desktopIcon.glyphColor), { desktopIcon: on.desktopIcon, dockIcon: on.dockIcon })
  shots.push(await shot(win, 'os-1-glass-on.png'))

  // ── 2f. 有色玻璃：默认开；关掉 → 再开，验证只给有 App 颜色的图标上色 ──
  const coloredToggle = await exec(win, `(() => {
    const b = document.querySelector('button[role="switch"][aria-label="开启有色玻璃"]')
    if (!b) return false
    b.click()
    return true
  })()`)
  await waitFor(win, `document.documentElement.getAttribute('data-os-glass-colored') === 'off'`, 'colored glass off')
  await wait(300)
  const offColored = await exec(win, GLASS_PROBE)
  const coloredToggleBack = await exec(win, `(() => {
    const b = document.querySelector('button[role="switch"][aria-label="开启有色玻璃"]')
    if (!b) return false
    b.click()
    return true
  })()`)
  await waitFor(win, `document.documentElement.getAttribute('data-os-glass-colored') === 'on'`, 'colored glass on')
  await wait(350)
  const colored = await exec(win, GLASS_PROBE)
  add('G2f-有色玻璃默认开，关→开后只给有 App 颜色的图标上色', coloredToggle && coloredToggleBack
    && colored.colored === 'on' && colored.tint > 0.1 && colored.frameBg !== offColored.frameBg
    && colored.desktopIcon && offColored.desktopIcon && colored.desktopIcon.hasGradient
    && colored.desktopIcon.backgroundImage !== offColored.desktopIcon.backgroundImage
    && colored.dockIcon && offColored.dockIcon && !colored.dockIcon.hasGradient
    && colored.dockIcon.backgroundImage === offColored.dockIcon.backgroundImage
    && colored.contentBg === offColored.contentBg,
  { coloredToggle, coloredToggleBack, offFrameBg: offColored.frameBg, offIcon: offColored.desktopIcon?.backgroundImage, colored })
  shots.push(await shot(win, 'os-2-colored.png'))

  // ── 2b. 滚动降级：内容区里的工具类 backdrop-blur 在滚动期间必须被摘掉 ──
  const scrollGuard = await exec(win, `(async () => {
    const sleep = ms => new Promise(r => setTimeout(r, ms))
    const host = document.querySelector('[data-os-glass-content]')
    if (!host) return { ok: false, why: 'content missing' }
    const box = document.createElement('div')
    box.setAttribute('data-os-scroll-probe', '')
    box.style.cssText = 'position:absolute;left:0;top:0;width:80px;height:40px;overflow:auto;z-index:-1;opacity:0;pointer-events:none'
    const tall = document.createElement('div')
    tall.style.height = '600px'
    const blur = document.createElement('div')
    blur.className = 'backdrop-blur-xl'
    blur.style.cssText = 'position:sticky;top:0;height:20px'
    box.append(tall, blur)
    host.append(box)
    await sleep(80)
    box.scrollTop = 160
    await sleep(120)
    const during = {
      attr: document.documentElement.getAttribute('data-os-glass-scrolling'),
      filter: getComputedStyle(blur).backdropFilter || getComputedStyle(blur).webkitBackdropFilter,
    }
    await sleep(320)
    const after = {
      attr: document.documentElement.getAttribute('data-os-glass-scrolling'),
      filter: getComputedStyle(blur).backdropFilter || getComputedStyle(blur).webkitBackdropFilter,
    }
    box.remove()
    return { ok: true, during, after }
  })()`)
  add('G2e-滚动期间摘掉内容区滤镜、停手后恢复', scrollGuard.ok
    && scrollGuard.during.attr === '1' && scrollGuard.during.filter === 'none'
    && scrollGuard.after.attr === null && scrollGuard.after.filter.includes('blur'), scrollGuard)

  // ── 3. 通透性预设：alpha 应该变小（更高通透 = 更低 alpha）──
  const preset = await clickText('button', '通透')
  await waitFor(win, `Number(document.documentElement.style.getPropertyValue('--os-glass-alpha')) < 0.35`, 'transparency 90')
  await wait(650)
  const clear = await exec(win, GLASS_PROBE)
  const panel = await exec(win, `({
    slider: document.querySelector('#os-glass-transparency')?.value,
    checked: document.querySelector('button[role="switch"][aria-label="开启液态玻璃"]')?.getAttribute('aria-checked'),
    text: document.querySelector('[data-window-root]')?.innerText.slice(0, 220),
  })`)
  add('G3-通透预设方向正确', preset && clear.alpha < on.alpha && clear.alpha < 0.35
    && panel.slider === '90' && panel.checked === 'true', { before: on.alpha, after: clear.alpha, preset, panel })
  const layers = await exec(win, `(() => {
    const frame = document.querySelector('[data-window-root] [data-os-glass-frame]')
    const content = frame ? frame.querySelector('[data-os-glass-content]') : null
    const out = []
    if (content) {
      for (const el of [content, ...content.querySelectorAll('*')]) {
        const r = el.getBoundingClientRect()
        if (r.width < 120 || r.height < 80) continue
        const cs = getComputedStyle(el)
        if (cs.backgroundColor === 'rgba(0, 0, 0, 0)' && cs.backgroundImage === 'none') continue
        out.push({ tag: el.tagName, cls: String(el.className).slice(0, 70), bg: cs.backgroundColor, bi: cs.backgroundImage.slice(0, 90), w: Math.round(r.width), h: Math.round(r.height) })
      }
    }
    return {
      frameBg: frame ? getComputedStyle(frame).backgroundColor : null,
      contentBg: content ? getComputedStyle(content).backgroundColor : null,
      contentImage: content ? getComputedStyle(content).backgroundImage.slice(0, 120) : null,
      layers: out.slice(0, 10),
    }
  })()`)
  add('G3b-玻璃层次', !!(layers.frameBg && layers.contentBg), layers)
  shots.push(await shot(win, 'os-2-glass-clear.png'))

  // ── 3c. 桌面图标 / 文字胶囊不能再逐个挂 backdrop-filter ──
  // 这是 2025-10 的滚动掉帧根因：7 个图标 × (图标底 + 文字胶囊) 每帧重采样，
  // 4000 行列表滚动 p95 25.2ms → 17ms 以内。图标玻璃化改为纯合成（高光 + 内缘亮线）。
  const desktopLayers = await exec(win, `(() => {
    const bf = (el) => getComputedStyle(el).backdropFilter || getComputedStyle(el).webkitBackdropFilter
    const labels = [...document.querySelectorAll('.os-glass-desktop-label')]
    const tiles = [...document.querySelectorAll('[data-desktop-icon] [data-app-icon-tile]')]
    return {
      labels: labels.length,
      tiles: tiles.length,
      labelBackdrops: [...new Set(labels.map(bf))],
      tileBackdrops: [...new Set(tiles.map(bf))],
      labelShadows: [...new Set(labels.map(el => getComputedStyle(el).textShadow))].slice(0, 2),
    }
  })()`)
  add('G3c-桌面图标与文字胶囊不再逐层开滤镜', desktopLayers.labels > 0 && desktopLayers.tiles > 0
    && desktopLayers.labelBackdrops.every(v => v === 'none')
    && desktopLayers.tileBackdrops.every(v => v === 'none')
    && desktopLayers.labelShadows.every(v => v !== 'none'), desktopLayers)

  // 收起自定义窗口，免得挡住 Dock / 搜索窗截图
  await exec(win, `document.querySelector('[data-app-id="customize"]').click()`)
  await wait(450)
  shots.push(await shot(win, 'os-2b-desktop-icons.png'))

  // ── 4. 从 Dock 打开全局搜索（先清掉 IndexedDB 索引，验证「手动编制」）──
  await exec(win, `new Promise(resolve => {
    try {
      const req = indexedDB.deleteDatabase('silvermoon_search_index')
      req.onsuccess = req.onerror = req.onblocked = () => resolve(true)
    } catch (_) { resolve(false) }
  })`)
  await exec(win, `document.querySelector('[data-app-id="search"]').click()`)
  await waitFor(win, `!!document.querySelector('input[aria-label="全局搜索"]')`, 'global search window')
  await waitFor(win, `document.querySelector('[data-search-index-status]')?.getAttribute('data-search-index-status') === 'missing'`, 'search index missing')
  await wait(350)
  const searchFrame = await exec(win, GLASS_PROBE)
  add('G4-搜索浮层无标题栏且套玻璃', searchFrame.searchPanelExists
    && !searchFrame.searchPanelHasTitlebar
    && searchFrame.searchPanelBackdrop.includes('blur'), searchFrame)

  await wait(700)
  shots.push(await shot(win, 'os-3-search-index-missing.png'))

  // ── 鼠标点进搜索框：不应出现浏览器 focus 框（键盘 focus-visible 另算）──
  const inputPoint = await exec(win, `(() => {
    const i = document.querySelector('input[aria-label="全局搜索"]')
    const r = i.getBoundingClientRect()
    return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) }
  })()`)
  win.webContents.sendInputEvent({ type: 'mouseDown', x: inputPoint.x, y: inputPoint.y, button: 'left', clickCount: 1 })
  await wait(40)
  win.webContents.sendInputEvent({ type: 'mouseUp', x: inputPoint.x, y: inputPoint.y, button: 'left', clickCount: 1 })
  await wait(250)
  const focusBox = await exec(win, `(() => {
    const panel = document.querySelector('[data-search-panel]')
    const input = document.querySelector('input[aria-label="全局搜索"]')
    const field = input?.parentElement
    const cs = input ? getComputedStyle(input) : null
    return {
      pointer: panel?.getAttribute('data-search-pointer'),
      focused: document.activeElement === input,
      inputOutline: cs ? cs.outlineStyle : null,
      inputOutlineFull: cs ? cs.outline : null,
      matchesPointer: input
        ? input.matches('[data-search-panel][data-search-pointer="1"] :is(button, select, input, [tabindex]):focus')
        : null,
      fieldShadow: field ? getComputedStyle(field).boxShadow : null,
    }
  })()`)
  // 窗口失去 OS 焦点时 CSS :focus 可能不匹配，Tailwind outline-none 会留下
  // 2px 透明描边（用户看不到）；两种都算「没有可见焦点框」。
  const outlineInvisible = (o) => !o || o.inputOutline === 'none' || o.inputOutline === '0px'
    || /rgba\(0,\s*0,\s*0,\s*0\)|transparent/i.test(o.inputOutlineFull || '')
  add('G4c-鼠标点击搜索不出现焦点框', focusBox.pointer === '1' && focusBox.focused
    && outlineInvisible(focusBox)
    && (focusBox.fieldShadow === 'none' || focusBox.fieldShadow === '0px 0px 0px 0px'), focusBox)

  const buildBtn = await exec(win, `(() => {
    const b = document.querySelector('[data-search-build-index]')
    if (!b) return false
    b.click()
    return true
  })()`)
  add('G4b-首次打开不自动扫库，提供编制索引按钮', buildBtn, { buildBtn })
  await waitFor(win, `document.querySelector('[data-search-index-status]')?.getAttribute('data-search-index-status') === 'ready'`, 'manual index ready', 90000)
  await wait(700)
  shots.push(await shot(win, 'os-3-search-empty.png'))

  // 用真实键盘输入（insertText 走 Chromium 输入管线，受控 input 会收到 input 事件）
  await exec(win, `(() => { const i = document.querySelector('input[aria-label="全局搜索"]'); i.focus(); i.select(); return true })()`)
  await win.webContents.insertText('hu tao')
  await waitFor(win, `document.querySelector('input[aria-label="全局搜索"]').value.toLowerCase() === 'hu tao'`, 'typed query')
  await waitFor(win, `document.body.innerText.includes('胡桃') && document.querySelectorAll('[data-search-result]').length > 0`, 'search result', 15000)
  await wait(800)
  const listProbe = await exec(win, SEARCH_PROBE)
  add('G5a-搜索命中胡桃', listProbe.open && listProbe.value === 'hu tao' && listProbe.results > 0, listProbe)
  add('G5b-默认列表视图', listProbe.listPressed === 'true', { galleryPressed: listProbe.galleryPressed, listPressed: listProbe.listPressed })
  shots.push(await shot(win, 'os-4-search-list.png'))

  // ── 5. 画廊视图（缩略图 54px）──
  const toGallery = await exec(win, `(() => {
    const b = document.querySelector('button[aria-label="画廊视图"]')
    if (!b) return false
    b.click()
    return true
  })()`)
  await waitFor(win, `document.querySelector('button[aria-label="画廊视图"]')?.getAttribute('aria-pressed') === 'true'`, 'gallery view')
  await wait(650)
  const galleryProbe = await exec(win, SEARCH_PROBE)
  add('G5c-画廊视图可用', toGallery && galleryProbe.galleryPressed === 'true' && galleryProbe.results > 0, { results: galleryProbe.results })
  shots.push(await shot(win, 'os-3-search-gallery.png'))

  // 切回列表，后续状态恢复也验证列表
  await exec(win, `(() => {
    const b = document.querySelector('button[aria-label="列表视图"]')
    if (b) b.click()
    return true
  })()`)
  await waitFor(win, `document.querySelector('button[aria-label="列表视图"]')?.getAttribute('aria-pressed') === 'true'`, 'list view again')
  await wait(350)

  // ── 6b. 分类排序：选「分类」后应出现分组标题（h3） ──
  await exec(win, `(() => {
    const s = document.querySelector('select[aria-label="排序方式"]')
    if (!s) return false
    s.focus()
    // React 受控 select 的值跟踪器：必须走原型 setter 再派发 change，直接 s.value 赋值会被吞
    const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')?.set
    setter.call(s, 'category')
    s.dispatchEvent(new Event('change', { bubbles: true }))
    return true
  })()`)
  await wait(600)
  const grouped = await exec(win, `({
    sort: document.querySelector('select[aria-label="排序方式"]')?.value,
    headings: [...document.querySelectorAll('section h3')].map(x => x.textContent.trim()),
  })`)
  add('G5e-分类排序出现分组', grouped.headings.some(x => x.startsWith('角色')), grouped)

  // ── 6. 分类筛选：点「角色」chip ──
  const categoryClick = await exec(win, `(() => {
    const b = [...document.querySelectorAll('button[aria-pressed]')]
      .find(x => x.textContent.trim().startsWith('角色'))
    if (!b) return false
    b.click()
    return true
  })()`)
  await wait(450)
  const filtered = await exec(win, SEARCH_PROBE)
  add('G5d-分类筛选可用', categoryClick && filtered.chips.some(c => c.startsWith('角色')), { chips: filtered.chips, results: filtered.results })

  // ── 7. 点结果跳转，搜索窗关闭 ──
  const clicked = await exec(win, `(() => {
    const btn = [...document.querySelectorAll('[data-search-result]')]
      .find(x => x.textContent.includes('胡桃'))
    if (!btn) return false
    btn.click()
    return true
  })()`)
  await waitFor(win, `location.hash.startsWith('#/characters/')`, 'navigate to character detail')
  await wait(500)
  const after = await exec(win, `({
    hash: location.hash,
    searchOpen: !!document.querySelector('input[aria-label="全局搜索"]'),
    glass: document.documentElement.getAttribute('data-os-glass'),
  })`)
  add('G6-点击结果跳转且搜索窗关闭', clicked && after.hash.startsWith('#/characters/') && !after.searchOpen && after.glass === 'on', after)
  shots.push(await shot(win, 'os-5-after-jump.png'))

  // ── 8. 左上角软件图标唤出：Spotlight 式恢复上次搜索状态 ──
  const brandClicked = await exec(win, `(() => {
    const b = document.querySelector('button[aria-label="打开全局搜索"]')
    if (!b) return false
    b.click()
    return true
  })()`)
  await waitFor(win, `!!document.querySelector('input[aria-label="全局搜索"]')`, 'search window re-open', 15000)
  await waitFor(win, `document.querySelector('[data-search-index-status]')?.getAttribute('data-search-index-status') === 'ready'`, 'restored index ready', 30000)
  await wait(600)
  const restored = await exec(win, `(() => {
    const input = document.querySelector('input[aria-label="全局搜索"]')
    const listBtn = document.querySelector('button[aria-label="列表视图"]')
    const sortSel = document.querySelector('select[aria-label="排序方式"]')
    const chip = [...document.querySelectorAll('button[aria-pressed]')]
      .find(b => b.textContent.trim().startsWith('角色'))
    return {
      value: input ? input.value : '',
      focused: document.activeElement === input,
      listPressed: listBtn ? listBtn.getAttribute('aria-pressed') : null,
      sort: sortSel ? sortSel.value : null,
      chipPressed: chip ? chip.getAttribute('aria-pressed') : null,
      results: document.querySelectorAll('[data-search-result]').length,
      indexStatus: document.querySelector('[data-search-index-status]')?.getAttribute('data-search-index-status'),
      buildButton: !!document.querySelector('[data-search-build-index]'),
    }
  })()`)
  add('G7-再次唤出恢复上次搜索状态并聚焦', brandClicked
    && restored.value === 'hu tao'
    && restored.focused
    && restored.listPressed === 'true'
    && restored.sort === 'category'
    && restored.chipPressed === 'true'
    && restored.results > 0
    && restored.indexStatus === 'ready'
    && !restored.buildButton, restored)
  shots.push(await shot(win, 'os-6-search-restored.png'))

  // ── 8b. 大量结果时面板限高、结果区可滚动（Spotlight 的自适应高度）──
  await exec(win, `(() => {
    const i = document.querySelector('input[aria-label="全局搜索"]')
    i.focus(); i.select(); return true
  })()`)
  await win.webContents.insertText('角色')
  await waitFor(win, `document.querySelectorAll('[data-search-result]').length > 5`, 'many results', 15000)
  await wait(700)
  const many = await exec(win, `(() => {
    const panel = document.querySelector('[data-search-panel]')
    const res = document.querySelector('[data-search-results]')
    return {
      results: document.querySelectorAll('[data-search-result]').length,
      panelH: panel ? Math.round(panel.getBoundingClientRect().height) : 0,
      clientH: res ? res.clientHeight : 0,
      scrollH: res ? res.scrollHeight : 0,
      canScroll: !!res && res.scrollHeight > res.clientHeight + 1,
    }
  })()`)
  add('G7b-大量结果时面板限高且结果可滚动', many.results > 5 && many.panelH <= 570 && many.canScroll, many)
  shots.push(await shot(win, 'os-6-search-many.png'))

  // ── 9. 点击遮罩空白处关闭 ──
  const outside = await exec(win, `(() => {
    const backdrop = document.querySelector('[data-search-backdrop]')
    if (!backdrop) return false
    backdrop.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }))
    return true
  })()`)
  await waitFor(win, `!document.querySelector('input[aria-label="全局搜索"]')`, 'search closed by backdrop', 10000)
  add('G8-点击空白处关闭搜索浮层', outside, { outside })

  // ── 10. 内容命中：打开书籍 → 自动翻到命中卷 → 正文高亮 + 取景框 ──
  await exec(win, `document.querySelector('button[aria-label="打开全局搜索"]').click()`)
  await waitFor(win, `!!document.querySelector('input[aria-label="全局搜索"]')`, 'search reopen for content')
  await waitFor(win, `document.querySelector('[data-search-index-status]')?.getAttribute('data-search-index-status') === 'ready'`, 'content index ready', 20000)
  const initialSearchFocus = await exec(win, `(() => {
    const panel = document.querySelector('[data-search-panel]')
    const input = document.querySelector('input[aria-label="全局搜索"]')
    const field = input?.parentElement
    const cs = input ? getComputedStyle(input) : null
    return {
      pointer: panel?.getAttribute('data-search-pointer'),
      focused: document.activeElement === input,
      inputOutline: cs ? cs.outlineStyle : null,
      inputOutlineFull: cs ? cs.outline : null,
      matchesPointer: input
        ? input.matches('[data-search-panel][data-search-pointer="1"] :is(button, select, input, [tabindex]):focus')
        : null,
      fieldShadow: field ? getComputedStyle(field).boxShadow : null,
      fieldBorder: field ? getComputedStyle(field).borderColor : null,
    }
  })()`)
  add('G9a-左上角唤出搜索不出现焦点框', initialSearchFocus.pointer === '1'
    && initialSearchFocus.focused
    && outlineInvisible(initialSearchFocus)
    && (initialSearchFocus.fieldShadow === 'none' || initialSearchFocus.fieldShadow === '0px 0px 0px 0px'), initialSearchFocus)
  await exec(win, `(() => { const i = document.querySelector('input[aria-label="全局搜索"]'); i.focus(); i.select(); return true })()`)
  await win.webContents.insertText('夜母统治着一切臣民')
  await wait(400)
  await exec(win, `(() => {
    const b = [...document.querySelectorAll('[data-search-panel] button[aria-pressed]')].find(x => x.textContent.trim().startsWith('全部'))
    if (b) b.click()
    return !!b
  })()`)
  await waitFor(win, `document.body.innerText.includes('白之公主') && document.querySelectorAll('[data-search-result]').length > 0`, 'book content result', 15000)
  const bookResult = await exec(win, `(() => {
    const b = [...document.querySelectorAll('[data-search-result]')].find(x => x.textContent.includes('白之公主'))
    if (!b) return false
    b.click()
    return true
  })()`)
  await waitFor(win, `location.hash.startsWith('#/books/')`, 'book route', 15000)
  await waitFor(win, `!!document.querySelector('[data-search-hit-badge]')`, 'book highlight badge', 20000)
  await waitFor(win, `!!document.querySelector('[data-search-hit-frame]')`, 'book highlight frame', 20000)
  await waitFor(win, `(() => {
    const h = CSS.highlights?.get('silvermoon-search')
    if (!h || !h.size) return false
    const r = [...h][0].getBoundingClientRect()
    return r.width > 0 && r.height > 0 && r.top >= 0 && r.top < window.innerHeight - 8
  })()`, 'visible book highlight', 15000)
  const bookHighlight = await exec(win, `(() => {
    const scope = document.querySelector('[data-search-highlight-scope]')
    const h = CSS.highlights?.get('silvermoon-search')
    const range = h && h.size ? [...h][0] : null
    const rr = range ? range.getBoundingClientRect() : null
    const frameEl = document.querySelector('[data-search-hit-frame]')
    const badgeEl = document.querySelector('[data-search-hit-badge]')
    const fr = frameEl?.getBoundingClientRect()
    return {
      hash: location.hash,
      readerOpen: !!scope,
      badge: !!badgeEl,
      frame: !!frameEl,
      highlightCount: h ? h.size : 0,
      badgeText: badgeEl?.textContent || '',
      rangeText: range ? range.toString() : '',
      rangeInReader: !!(range && range.startContainer.parentElement?.closest('[data-search-highlight-scope]')),
      rangeTop: rr ? Math.round(rr.top) : null,
      frameTop: fr ? Math.round(fr.top) : null,
    }
  })()`)
  add('G9-内容命中打开书籍并在正文中框出', bookResult
    && bookHighlight.hash.startsWith('#/books/')
    && bookHighlight.readerOpen
    && bookHighlight.badge
    && bookHighlight.frame
    && bookHighlight.highlightCount > 0
    && bookHighlight.rangeText.includes('夜母统治着一切臣民')
    && bookHighlight.rangeInReader
    && bookHighlight.rangeTop >= 0
    && bookHighlight.rangeTop < 900
    && bookHighlight.frameTop >= 0 && bookHighlight.frameTop < 900, bookHighlight)
  await wait(2600)
  shots.push(await shot(win, 'os-7-book-highlight.png'))

  // ── 11. 另一类正文（角色天赋）也走同一套定位/高亮 ──
  await exec(win, `document.querySelector('button[title="关闭 (Esc)"]')?.click()`)
  await waitFor(win, `!document.querySelector('[data-search-highlight-scope]')`, 'reader closed', 10000)
  await wait(700)
  const afterReaderClose = await exec(win, `(() => {
    const h = CSS.highlights?.get('silvermoon-search')
    const range = h && h.size ? [...h][0] : null
    const node = range?.startContainer
    const parent = node?.parentElement
    return {
      badge: !!document.querySelector('[data-search-hit-badge]'),
      frame: !!document.querySelector('[data-search-hit-frame]'),
      count: h ? h.size : 0,
      range: node ? {
        connected: node.isConnected,
        parentTag: parent?.tagName,
        parentRects: parent ? parent.getClientRects().length : null,
        parentScope: !!(parent && parent.closest('[data-search-highlight-scope]')),
        parentDetail: !!(parent && parent.closest('[data-detail-id]')),
        parentMain: !!(parent && parent.closest('main')),
        parentClass: String(parent?.className || '').slice(0, 120),
        parentText: parent?.textContent?.slice(0, 160),
        text: node.nodeValue?.slice(0, 30),
      } : null,
    }
  })()`)
  add('G9b-关闭阅读器后自动清除标记', !afterReaderClose.badge && !afterReaderClose.frame && afterReaderClose.count === 0, afterReaderClose)
  await exec(win, `document.querySelector('button[aria-label="打开全局搜索"]').click()`)
  await waitFor(win, `!!document.querySelector('input[aria-label="全局搜索"]')`, 'search reopen for character')
  await waitFor(win, `document.querySelector('[data-search-index-status]')?.getAttribute('data-search-index-status') === 'ready'`, 'character index ready', 20000)
  await exec(win, `(() => { const i = document.querySelector('input[aria-label="全局搜索"]'); i.focus(); i.select(); return true })()`)
  await win.webContents.insertText('所闻遍计')
  await wait(400)
  await exec(win, `(() => {
    const b = [...document.querySelectorAll('[data-search-panel] button[aria-pressed]')].find(x => x.textContent.trim().startsWith('全部'))
    if (b) b.click()
    return !!b
  })()`)
  await waitFor(win, `document.body.innerText.includes('纳西妲') && document.querySelectorAll('[data-search-result]').length > 0`, 'character content result', 15000)
  const charResult = await exec(win, `(() => {
    const b = [...document.querySelectorAll('[data-search-result]')].find(x => x.textContent.includes('纳西妲'))
    if (!b) return false
    b.click()
    return true
  })()`)
  await waitFor(win, `location.hash.startsWith('#/characters/')`, 'character route', 15000)
  await waitFor(win, `!!document.querySelector('[data-search-hit-badge]')`, 'character highlight badge', 20000)
  await waitFor(win, `!!document.querySelector('[data-search-hit-frame]')`, 'character highlight frame', 20000)
  await waitFor(win, `(() => {
    const h = CSS.highlights?.get('silvermoon-search')
    if (!h || !h.size) return false
    const r = [...h][0].getBoundingClientRect()
    return r.width > 0 && r.height > 0 && r.top >= 0 && r.top < window.innerHeight - 8
  })()`, 'visible character highlight', 15000)
  await wait(1600)
  const charHighlight = await exec(win, `(() => {
    const h = CSS.highlights?.get('silvermoon-search')
    const range = h && h.size ? [...h][0] : null
    const rr = range ? range.getBoundingClientRect() : null
    const frameEl = document.querySelector('[data-search-hit-frame]')
    const fr = frameEl?.getBoundingClientRect()
    return {
      hash: location.hash,
      badge: !!document.querySelector('[data-search-hit-badge]'),
      frame: !!frameEl,
      highlightCount: h ? h.size : 0,
      rangeText: range ? range.toString() : '',
      rangeTop: rr ? Math.round(rr.top) : null,
      frameTop: fr ? Math.round(fr.top) : null,
      innerHeight: window.innerHeight,
    }
  })()`)
  add('G10-角色天赋内容命中同样定位并框出', charResult
    && charHighlight.hash.startsWith('#/characters/')
    && charHighlight.badge
    && charHighlight.frame
    && charHighlight.highlightCount > 0
    && charHighlight.rangeText.includes('所闻遍计')
    && charHighlight.rangeTop >= 0
    && charHighlight.rangeTop < charHighlight.innerHeight - 100
    && charHighlight.frameTop >= 0
    && charHighlight.frameTop < charHighlight.innerHeight - 100, charHighlight)
  await wait(2200)
  shots.push(await shot(win, 'os-8-character-highlight.png'))

  // ── 12. 角色故事（默认折叠）也能自动展开并定位 ──
  await exec(win, `document.querySelector('button[aria-label="打开全局搜索"]').click()`)
  await waitFor(win, `!!document.querySelector('input[aria-label="全局搜索"]')`, 'search reopen for story')
  await waitFor(win, `document.querySelector('[data-search-index-status]')?.getAttribute('data-search-index-status') === 'ready'`, 'story index ready', 20000)
  await exec(win, `(() => { const i = document.querySelector('input[aria-label="全局搜索"]'); i.focus(); i.select(); return true })()`)
  await win.webContents.insertText('谢贝蕾妲追寻报纸上的广告')
  await wait(400)
  await exec(win, `(() => {
    const b = [...document.querySelectorAll('[data-search-panel] button[aria-pressed]')].find(x => x.textContent.trim().startsWith('全部'))
    if (b) b.click()
    return !!b
  })()`)
  await waitFor(win, `document.body.innerText.includes('芙宁娜') && document.querySelectorAll('[data-search-result]').length > 0`, 'story content result', 15000)
  const storyResult = await exec(win, `(() => {
    const b = [...document.querySelectorAll('[data-search-result]')].find(x => x.textContent.includes('芙宁娜'))
    if (!b) return false
    b.click()
    return true
  })()`)
  await waitFor(win, `location.hash.startsWith('#/characters/')`, 'story character route', 15000)
  await waitFor(win, `!!document.querySelector('[data-search-hit-badge]')`, 'story highlight badge', 25000)
  await waitFor(win, `!!document.querySelector('[data-search-hit-frame]')`, 'story highlight frame', 20000)
  await wait(1200)
  const storyHighlight = await exec(win, `(() => {
    const h = CSS.highlights?.get('silvermoon-search')
    const range = h && h.size ? [...h][0] : null
    const rr = range ? range.getBoundingClientRect() : null
    const frameEl = document.querySelector('[data-search-hit-frame]')
    const fr = frameEl?.getBoundingClientRect()
    return {
      hash: location.hash,
      badge: !!document.querySelector('[data-search-hit-badge]'),
      frame: !!frameEl,
      highlightCount: h ? h.size : 0,
      rangeText: range ? range.toString() : '',
      rangeTop: rr ? Math.round(rr.top) : null,
      frameTop: fr ? Math.round(fr.top) : null,
      loreExpanded: [...document.querySelectorAll('[data-search-expandable]')].some(el => el.getAttribute('aria-expanded') === 'true'),
    }
  })()`)
  add('G11-角色故事正文自动展开并定位', storyResult
    && storyHighlight.hash.startsWith('#/characters/')
    && storyHighlight.badge
    && storyHighlight.frame
    && storyHighlight.highlightCount > 0
    && storyHighlight.rangeText.includes('谢贝蕾妲')
    && storyHighlight.rangeTop >= 0
    && storyHighlight.rangeTop < 880
    && storyHighlight.loreExpanded, storyHighlight)
  await wait(1600)
  shots.push(await shot(win, 'os-9-story-highlight.png'))

  // ── 13. 滚动出视口：只隐藏取景框，不取消高亮；滚回来重新出现 ──
  // 判「框有没有画出来」：常驻节点 + clip 层裁剪（时间线模式）或 visibility（兜底模式）。
  const FRAME_SHOWN_JS = `(() => {
  const frameEl = document.querySelector('[data-search-hit-frame]')
  const clipEl = document.querySelector('[data-search-hit-clip]')
  if (!frameEl || getComputedStyle(frameEl).visibility === 'hidden') return false
  const fr = frameEl.getBoundingClientRect()
  const cr = clipEl ? clipEl.getBoundingClientRect() : null
  // 时间线模式下框常驻、由 clip 层（滚动容器可视区）裁剪：滚出后 rect 与 clip 不再相交
  if (cr && (fr.bottom <= cr.top || fr.top >= cr.bottom || fr.right <= cr.left || fr.left >= cr.right)) return false
  return fr.width > 0 && fr.height > 0
})()`
  const mainBefore = await exec(win, `document.querySelector('main')?.scrollTop || 0`)
  await exec(win, `document.querySelector('main')?.scrollBy({ top: 900, behavior: 'auto' })`)
  await wait(700)
  const scrolledOut = await exec(win, `(() => {
    const h = CSS.highlights?.get('silvermoon-search')
    const frameEl = document.querySelector('[data-search-hit-frame]')
    return {
      badge: !!document.querySelector('[data-search-hit-badge]'),
      frame: !!frameEl,
      // 取景框是常驻节点：时间线模式下靠 clip 层裁剪，兜底模式靠 visibility 隐藏
      frameShown: ${FRAME_SHOWN_JS},
      count: h ? h.size : 0,
      scrollTop: document.querySelector('main')?.scrollTop || 0,
    }
  })()`)
  await exec(win, `(() => { const m = document.querySelector('main'); if (m) m.scrollTop = ${mainBefore}; return true })()`)
  await wait(700)
  const scrolledBack = await exec(win, `(() => {
    const h = CSS.highlights?.get('silvermoon-search')
    const frameEl = document.querySelector('[data-search-hit-frame]')
    return {
      badge: !!document.querySelector('[data-search-hit-badge]'),
      frame: !!frameEl,
      frameShown: ${FRAME_SHOWN_JS},
      count: h ? h.size : 0,
      scrollTop: document.querySelector('main')?.scrollTop || 0,
    }
  })()`)
  add('G12-滚出视口只隐藏取景框不取消高亮', scrolledOut.badge && !scrolledOut.frameShown && scrolledOut.count > 0
    && scrolledBack.badge && scrolledBack.frameShown && scrolledBack.count > 0, { scrolledOut, scrolledBack })

  // ── 14. 标记上的叉叉主动清除 ──
  const clearClicked = await exec(win, `(() => {
    const b = document.querySelector('[data-search-hit-badge] button[aria-label="清除搜索高亮"]')
    if (!b) return false
    b.click()
    return true
  })()`)
  await wait(450)
  const cleared = await exec(win, `(() => {
    const h = CSS.highlights?.get('silvermoon-search')
    return {
      badge: !!document.querySelector('[data-search-hit-badge]'),
      frame: !!document.querySelector('[data-search-hit-frame]'),
      count: h ? h.size : 0,
    }
  })()`)
  add('G13-标记叉叉主动清除高亮', clearClicked && !cleared.badge && !cleared.frame && cleared.count === 0, cleared)

  // ── 15. 页面切换时自动清除（重新触发一次内容高亮后切板块）──
  await exec(win, `document.querySelector('button[aria-label="打开全局搜索"]').click()`)
  await waitFor(win, `!!document.querySelector('input[aria-label="全局搜索"]')`, 'search reopen for route clear')
  await waitFor(win, `document.querySelector('[data-search-index-status]')?.getAttribute('data-search-index-status') === 'ready'`, 'route clear index ready', 20000)
  await exec(win, `(() => { const i = document.querySelector('input[aria-label="全局搜索"]'); i.focus(); i.select(); return true })()`)
  await win.webContents.insertText('所闻遍计')
  await wait(400)
  await exec(win, `(() => {
    const b = [...document.querySelectorAll('[data-search-panel] button[aria-pressed]')].find(x => x.textContent.trim().startsWith('全部'))
    if (b) b.click()
    return !!b
  })()`)
  await waitFor(win, `document.body.innerText.includes('纳西妲') && document.querySelectorAll('[data-search-result]').length > 0`, 'route clear content result', 15000)
  await exec(win, `(() => {
    const b = [...document.querySelectorAll('[data-search-result]')].find(x => x.textContent.includes('纳西妲'))
    if (b) b.click()
    return !!b
  })()`)
  await waitFor(win, `!!document.querySelector('[data-search-hit-badge]')`, 'pre-switch highlight badge', 25000)
  const beforeSwitch = await exec(win, `(() => {
    const h = CSS.highlights?.get('silvermoon-search')
    return { badge: !!document.querySelector('[data-search-hit-badge]'), count: h ? h.size : 0 }
  })()`)
  await exec(win, `location.hash = '#/characters'`)
  await waitFor(win, `!document.querySelector('[data-search-hit-badge]')`, 'badge cleared on route switch', 10000)
  await wait(350)
  const afterSwitch = await exec(win, `(() => {
    const h = CSS.highlights?.get('silvermoon-search')
    return {
      hash: location.hash,
      badge: !!document.querySelector('[data-search-hit-badge]'),
      frame: !!document.querySelector('[data-search-hit-frame]'),
      count: h ? h.size : 0,
    }
  })()`)
  add('G14-页面切换自动清除高亮', beforeSwitch.badge && afterSwitch.hash === '#/characters'
    && !afterSwitch.badge && !afterSwitch.frame && afterSwitch.count === 0, { beforeSwitch, afterSwitch })

  // ── 16. 右键侧栏「终端」临时调出 Dock（先 reload 清掉早前开着的窗口）──
  await exec(win, `location.hash = '#/characters'; location.reload()`)
  await waitFor(win, `!!document.querySelector('#root')`, 'reload root for dock peek')
  await waitFor(win, `!!document.querySelector('aside')`, 'reload sidebar for dock peek', 20000)
  await wait(1000)
  const noDockBefore = await exec(win, `!document.querySelector('[data-dock-root]')`)
  const peekTrigger = await exec(win, `(() => {
    const b = document.querySelector('[data-dock-peek-trigger]')
    if (!b) return false
    b.dispatchEvent(new MouseEvent('contextmenu', {
      bubbles: true,
      cancelable: true,
      clientX: 80,
      clientY: 820,
    }))
    return true
  })()`)
  await waitFor(win, `!!document.querySelector('[data-dock-root][data-dock-peek="1"]')`, 'temporary dock peek', 10000)
  await wait(350)
  const peekState = await exec(win, `({
    hash: location.hash,
    dock: !!document.querySelector('[data-dock-root]'),
    peek: document.querySelector('[data-dock-root]')?.getAttribute('data-dock-peek'),
    icons: document.querySelectorAll('[data-dock-root] [data-app-id]').length,
  })`)
  await wait(300)
  shots.push(await shot(win, 'os-10-dock-peek.png'))
  add('G15-右键终端板块临时调出 Dock', noDockBefore && peekTrigger
    && peekState.hash === '#/characters'
    && peekState.dock && peekState.peek === '1' && peekState.icons > 0, { noDockBefore, peekState })

  const outsideClick = await exec(win, `(() => {
    const main = document.querySelector('main')
    if (!main) return false
    main.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    return true
  })()`)
  await waitFor(win, `!document.querySelector('[data-dock-root]')`, 'temporary dock closed by outside click', 5000)
  const afterPeek = await exec(win, `({
    hash: location.hash,
    dock: !!document.querySelector('[data-dock-root]'),
  })`)
  add('G15b-临时 Dock 点击空白处收起', outsideClick && afterPeek.hash === '#/characters' && !afterPeek.dock, afterPeek)

  // 不改左键原行为：左键「终端」仍导航到终端页并显示正式 Dock
  await exec(win, `document.querySelector('[data-dock-peek-trigger]')?.click()`)
  await waitFor(win, `location.hash === '#/terminal'`, 'terminal left-click navigation', 10000)
  await waitFor(win, `!!document.querySelector('[data-dock-root]')`, 'terminal dock visible', 10000)
  const leftNav = await exec(win, `({
    hash: location.hash,
    dock: !!document.querySelector('[data-dock-root]'),
    peek: document.querySelector('[data-dock-root]')?.getAttribute('data-dock-peek'),
  })`)
  add('G15c-左键终端仍正常导航', leftNav.hash === '#/terminal' && leftNav.dock && leftNav.peek === '0', leftNav)

  return { checks, shots }
}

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
      const failed = report.checks.filter(c => !c.ok)
      const ignore = /Autofill|DevTools|Download the React|preload|Content-Security-Policy|Security Warning/i
      report.consoleErrors = errors.filter(e => !ignore.test(e)).slice(0, 12)
      report.ok = failed.length === 0 && report.consoleErrors.length === 0
      report.failed = failed.map(f => f.id)
      fs.writeSync(1, `\n===OS-GLASS-SEARCH===\n${JSON.stringify(report, null, 2)}\n`)
      process.exitCode = report.ok ? 0 : 1
      setTimeout(() => { try { app.exit(report.ok ? 0 : 1) } catch (_) { process.exit(report.ok ? 0 : 1) } }, 200)
    } catch (e) {
      try { await shot(win, 'os-error.png') } catch (_) {}
      let dbg = null
      try { dbg = await exec(win, `document.body.innerText.slice(-800)`) } catch (_) {}
      const report = { ok: false, error: String((e && e.stack) || e), consoleErrors: errors.slice(0, 20), dbg }
      fs.writeSync(1, `\n===OS-GLASS-SEARCH===\n${JSON.stringify(report, null, 2)}\n`)
      process.exitCode = 1
      setTimeout(() => { try { app.exit(1) } catch (_) { process.exit(1) } }, 200)
    }
  })
})

setTimeout(() => {
  fs.writeSync(2, '\nOS glass/search watchdog 600s\n')
  try { app.exit(1) } catch (_) { process.exit(1) }
}, 600000)
require(path.join(PROJECT_ROOT, 'electron', 'main.js'))
