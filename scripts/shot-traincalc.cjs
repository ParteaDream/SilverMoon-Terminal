#!/usr/bin/env electron
/**
 * 养成计算器视觉核验（截图到 .traincalc-preview/）
 * Run: env -u ELECTRON_RUN_AS_NODE electron scripts/shot-traincalc.cjs
 *
 * 图包按铁律 E 用 cloneTree（APFS 克隆）搬进隔离数据目录 —— 不搬的话 readImage
 * 找不到文件，所有缩略图都退化成"首字"占位，图片相关的改动根本核验不了。
 * 除了截图，还会断言武器列表的缩略图是**方图装备图**（旧版用 1:2 的抽卡大图，
 * 在方框里被 object-cover 裁得只剩中段一截）。
 */
const { app } = require('electron')
app.disableHardwareAcceleration()
app.commandLine.appendSwitch('no-sandbox')
app.commandLine.appendSwitch('disable-gpu')
app.commandLine.appendSwitch('disable-gpu-compositing')
app.commandLine.appendSwitch('disable-software-rasterizer')
app.commandLine.appendSwitch('in-process-gpu')

const fs = require('fs')
const os = require('os')
const path = require('path')
const PROJECT_ROOT = path.resolve(__dirname, '..')
const REAL_DATA = '/Users/stargomia/Files/GenshinWikiData'
const OUT_DIR = path.join(PROJECT_ROOT, '.traincalc-preview')

// 磁盘安全：见 scripts/lib/sandbox.cjs 顶部的事故说明（禁止 linkSync/copyFileSync 搬图包）
const { cloneTree, sweepLeftovers, makeCleanup, installCleanupHook, guardSandboxSize, volumeFreeBytes } =
  require('./lib/sandbox.cjs')
sweepLeftovers(['silvermoon-traincalc-shot-'])
const freeBeforeClone = volumeFreeBytes(os.tmpdir())

// 预览目录里的旧图先清掉：编号会随流程增删变动，留着会看成"当前版本的样子"
if (fs.existsSync(OUT_DIR)) {
  for (const f of fs.readdirSync(OUT_DIR)) {
    if (f.endsWith('.png')) { try { fs.rmSync(path.join(OUT_DIR, f)) } catch (_) {} }
  }
}
fs.mkdirSync(OUT_DIR, { recursive: true })
const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'silvermoon-traincalc-shot-'))
const profileDir = path.join(tmpRoot, 'profile')
const dataDir = path.join(tmpRoot, 'data')
fs.mkdirSync(profileDir, { recursive: true })
fs.mkdirSync(dataDir, { recursive: true })
// 不复制 user.db：避免把用户自己的计算器存档带进来（应用会自动新建空库）
for (const f of ['silvermoon_terminal.db', 'user.json']) {
  const src = path.join(REAL_DATA, f)
  if (fs.existsSync(src)) fs.copyFileSync(src, path.join(dataDir, f))
}
for (const entry of fs.readdirSync(REAL_DATA)) {
  if (!entry.startsWith('images-')) continue
  const src = path.join(REAL_DATA, entry)
  if (!fs.statSync(src).isDirectory()) continue
  cloneTree(src, path.join(dataDir, entry))
}
guardSandboxSize(tmpRoot, { freeBefore: freeBeforeClone, label: 'shot-traincalc.cjs' })
fs.writeFileSync(path.join(profileDir, 'config.json'),
  JSON.stringify({ dbDir: dataDir, activeBaseDb: 'silvermoon_terminal.db' }, null, 2))
app.setPath('userData', profileDir)
process.env.SILVERMOON_DISABLE_DEVTOOLS = '1'
Object.defineProperty(app, 'isPackaged', { value: true, configurable: true })

let finished = false
const cleanup = makeCleanup(tmpRoot)
installCleanupHook(cleanup)
const failures = []
function expect(name, ok, detail = '') {
  console.log(`  ${ok ? '✓' : '✗'} ${name}${detail ? ` —— ${detail}` : ''}`)
  if (!ok) failures.push(name)
}
function finish(code) {
  if (finished) return
  finished = true
  console.log(failures.length ? `\n✗ 断言失败 ${failures.length} 项：${failures.join(' / ')}\n` : '\n✓ 全部断言通过\n')
  cleanup()
  try { app.exit(failures.length ? 1 : code) } catch (_) { process.exit(failures.length ? 1 : code) }
}

const wait = ms => new Promise(r => setTimeout(r, ms))
const ROOT_HELPER = `
function CALC_ROOT() {
  return [...document.querySelectorAll('[data-window-root="true"]')]
    .find(r => ((r.querySelector('[data-window-titlebar="true"]') || {}).textContent || '').includes('养成计算器')) || null
}`
const exec = (win, code) => win.webContents.executeJavaScript(code, true)

async function shoot(win, name) {
  // 只截计算器窗口，便于核对布局细节
  const rect = await exec(win, `(() => {
    ${ROOT_HELPER}
    const root = CALC_ROOT()
    if (!root) return null
    const r = root.getBoundingClientRect()
    return { x: Math.round(r.left), y: Math.round(r.top), width: Math.round(r.width), height: Math.round(r.height) }
  })()`)
  const img = rect && rect.width > 50
    ? await win.webContents.capturePage(rect)
    : await win.webContents.capturePage()
  fs.writeFileSync(path.join(OUT_DIR, `${name}.png`), img.toPNG())
  console.log('  shot:', name, rect ? JSON.stringify(rect) : 'full')
}

app.on('browser-window-created', (_e, win) => {
  win.webContents.once('did-finish-load', async () => {
    try {
      await wait(2500)
      await exec(win, `location.hash = '#/terminal'`)
      await wait(1500)
      await exec(win, `(async () => {
        ${ROOT_HELPER}
        const sleep = ms => new Promise(r => setTimeout(r, ms))
        for (let i = 0; i < 300 && !document.querySelector('[data-desktop-icon="traincalc"]'); i++) await sleep(50)
        document.querySelector('[data-desktop-icon="traincalc"]').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
        for (let i = 0; i < 300 && !CALC_ROOT(); i++) await sleep(50)
        const root = CALC_ROOT()
        for (let i = 0; i < 200 && !root.querySelector('[data-tc="picker-item"]') && !root.querySelector('[data-tc="back"]'); i++) await sleep(50)
        const back = root.querySelector('[data-tc="back"]')
        if (back) { back.click(); await sleep(400) }
        for (let i = 0; i < 300 && !root.querySelector('[data-tc="picker-item"]'); i++) await sleep(50)
      })()`)
      await wait(800)
      await shoot(win, '1-list')

      await exec(win, `(async () => {
        ${ROOT_HELPER}
        const sleep = ms => new Promise(r => setTimeout(r, ms))
        const root = CALC_ROOT()
        const item = [...root.querySelectorAll('[data-tc="picker-item"]')].find(b => (b.getAttribute('data-tc-name') || '').includes('胡桃'))
        item.click()
        for (let i = 0; i < 300 && !root.querySelector('[data-tc="material-row"]'); i++) await sleep(50)
        await sleep(600)
      })()`)
      await wait(400)
      await shoot(win, '2-character')
      await exec(win, `(() => {
        ${ROOT_HELPER}
        const root = CALC_ROOT()
        const input = root.querySelector('[data-tc="owned-input"][data-tc-key="104314"]')
        input.focus(); input.select()
      })()`)
      await wait(300)
      for (const ch of '50') { win.webContents.sendInputEvent({ type: 'char', keyCode: ch }); await wait(60) }
      await wait(900)
      // 滚动到材料区
      await exec(win, `(() => {
        ${ROOT_HELPER}
        const root = CALC_ROOT()
        const scs = [...root.querySelectorAll('.overflow-auto')]
        const sc = scs[scs.length - 1]
        if (sc) sc.scrollTop = 0
      })()`)
      await wait(500)
      await shoot(win, '3-character-summary')

      await exec(win, `(async () => {
        ${ROOT_HELPER}
        const sleep = ms => new Promise(r => setTimeout(r, ms))
        const root = CALC_ROOT()
        root.querySelector('[data-tc="mode-weapon"]').click()
        for (let i = 0; i < 300 && !root.querySelector('[data-tc="picker-item"]'); i++) await sleep(50)
        // 等缩略图把 IPC 队列跑完（289 把武器）
        for (let i = 0; i < 200; i++) {
          const imgs = [...root.querySelectorAll('[data-tc="picker-item"] img')]
          if (imgs.length >= 200 && imgs.filter(im => im.complete && im.naturalWidth > 0).length >= 200) break
          await sleep(100)
        }
        await sleep(600)
      })()`)
      await wait(600)
      await shoot(win, '4-weapon-list')

      // ★ 本轮改动的关键断言：武器缩略图必须是方图装备图（UI_EquipIcon_*，256×256），
      //   不能是 1:2 的抽卡大图（UI_Gacha_EquipIcon_*，512×1024）——后者在方框里只剩中段一截。
      const thumb = await exec(win, `(() => {
        ${ROOT_HELPER}
        const root = CALC_ROOT()
        const items = [...root.querySelectorAll('[data-tc="picker-item"]')]
        const loaded = items.map(b => b.querySelector('img')).filter(im => im && im.complete && im.naturalWidth > 0)
        const shapes = {}
        for (const im of loaded) {
          const k = im.naturalWidth + 'x' + im.naturalHeight
          shapes[k] = (shapes[k] || 0) + 1
        }
        return { items: items.length, loaded: loaded.length, shapes }
      })()`)
      const shapeList = Object.entries(thumb.shapes)
      const square = shapeList.filter(([k]) => { const [w, h] = k.split('x').map(Number); return h === w })
        .reduce((n, [, c]) => n + c, 0)
      const tall = shapeList.filter(([k]) => { const [w, h] = k.split('x').map(Number); return h / w >= 1.5 })
      console.log(`  缩略图尺寸分布：${shapeList.map(([k, c]) => `${k}×${c}`).join('  ')}`)
      expect('武器列表缩略图加载出来了（不是占位文字）', thumb.loaded >= 50, `${thumb.loaded}/${thumb.items} 张`)
      expect('缩略图是方图装备图，没有 1:2 竖长抽卡图', tall.length === 0 && square / Math.max(1, thumb.loaded) >= 0.95,
        `方图 ${square}/${thumb.loaded}${tall.length ? `，竖图 ${tall.map(([k, c]) => `${k}×${c}`).join(' ')}` : ''}`)

      await exec(win, `(async () => {
        ${ROOT_HELPER}
        const sleep = ms => new Promise(r => setTimeout(r, ms))
        const root = CALC_ROOT()
        const item = [...root.querySelectorAll('[data-tc="picker-item"]')].find(b => (b.getAttribute('data-tc-name') || '').includes('护摩之杖'))
        item.click()
        for (let i = 0; i < 300 && !root.querySelector('[data-tc="material-row"]'); i++) await sleep(50)
        await sleep(800)
      })()`)
      await wait(700)
      await shoot(win, '5-weapon')
      // 详情页头部的武器缩略图同样是方框，取图口径必须和列表一致
      const headThumb = await exec(win, `(() => {
        ${ROOT_HELPER}
        const root = CALC_ROOT()
        const im = root.querySelector('[data-tc="weapon-thumb"] img')
        return im ? { w: im.naturalWidth, h: im.naturalHeight } : null
      })()`)
      expect('武器详情页头部缩略图也是方图装备图',
        !!headThumb && headThumb.w > 0 && headThumb.w === headThumb.h,
        headThumb ? `${headThumb.w}×${headThumb.h}` : '未加载')
      await exec(win, `(() => {
        ${ROOT_HELPER}
        const root = CALC_ROOT()
        const scs = [...root.querySelectorAll('.overflow-auto')]
        const sc = scs[scs.length - 1]
        if (sc) sc.scrollTop = sc.scrollHeight
      })()`)
      await wait(700)
      await shoot(win, '6-weapon-materials')
      // 勾选一类材料后点「计算所选」，验证体力块的交互
      await exec(win, `(async () => {
        ${ROOT_HELPER}
        const sleep = ms => new Promise(r => setTimeout(r, ms))
        const root = CALC_ROOT()
        const cb = root.querySelector('[data-tc="resin-check"]')
        if (cb) cb.click()
        await sleep(200)
        const btn = root.querySelector('[data-tc="calc-selected"]')
        if (btn && !btn.disabled) btn.click()
        await sleep(300)
      })()`)
      await wait(500)
      await shoot(win, '7-resin-selected')

      // 宽屏双列：把窗口拉到 900 再各截一张
      await exec(win, `(async () => {
        ${ROOT_HELPER}
        const sleep = ms => new Promise(r => setTimeout(r, ms))
        const root = CALC_ROOT()
        const back = root.querySelector('[data-tc="back"]')
        if (back) { back.click(); await sleep(400) }
        root.querySelector('[data-tc="mode-character"]')?.click()
        await sleep(400)
        const item = [...root.querySelectorAll('[data-tc="picker-item"]')].find(b => (b.getAttribute('data-tc-name') || '').includes('胡桃'))
        item?.click()
        for (let i = 0; i < 200 && !root.querySelector('[data-tc="material-row"]'); i++) await sleep(50)
        await sleep(400)
        const handle = root.querySelector('.cursor-e-resize')
        const r = root.getBoundingClientRect()
        const want = 900
        handle.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, clientX: r.right - 2, clientY: r.top + 40, button: 0 }))
        await sleep(60)
        for (let k = 1; k <= 12; k++) {
          window.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, clientX: r.right - 2 + (want - r.width) * k / 12, clientY: r.top + 40 }))
          await sleep(30)
        }
        window.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, clientX: r.right - 2 + (want - r.width), clientY: r.top + 40 }))
        await sleep(700)
      })()`)
      await wait(900)
      await shoot(win, '8-wide-character')
      await exec(win, `(() => {
        ${ROOT_HELPER}
        const root = CALC_ROOT()
        const sc = [...root.querySelectorAll('.overflow-auto')].pop()
        if (sc) sc.scrollTop = sc.scrollHeight
      })()`)
      await wait(600)
      await shoot(win, '9-wide-materials')
      // 组合视图：新建存档 + 加角色 + 加武器
      await exec(win, `(async () => {
        ${ROOT_HELPER}
        const sleep = ms => new Promise(r => setTimeout(r, ms))
        const root = CALC_ROOT()
        root.querySelector('[data-tc="mode-combo"]')?.click()
        await sleep(400)
        root.querySelector('[data-tc="combo-new"]')?.click()
        for (let i = 0; i < 200 && !root.querySelector('[data-tc="combo-add"]'); i++) await sleep(50)
        await sleep(300)
        const addEntity = async (name, weapon) => {
          root.querySelector('[data-tc="combo-add"]')?.click()
          for (let i = 0; i < 200 && !root.querySelector('[data-tc="picker-item"]'); i++) await sleep(50)
          if (weapon) { root.querySelector('[data-tc="combo-pick-weapon"]')?.click(); await sleep(400) }
          const item = [...root.querySelectorAll('[data-tc="picker-item"]')].find(b => (b.getAttribute('data-tc-name') || '').includes(name))
          item?.click()
          for (let i = 0; i < 200 && !root.querySelector('[data-tc="material-row"]'); i++) await sleep(50)
          await sleep(400)
        }
        await addEntity('胡桃', false)
        await addEntity('护摩之杖', true)
        await addEntity('行秋', false)
        await sleep(500)
      })()`)
      await wait(900)
      await shoot(win, '10-combo')
      // 组合成员卡的缩略图（武器 + 角色）同样必须取方图
      const memberThumbs = await exec(win, `(() => {
        ${ROOT_HELPER}
        const root = CALC_ROOT()
        return [...root.querySelectorAll('[data-tc="member-thumb"] img')]
          .map(im => ({ w: im.naturalWidth, h: im.naturalHeight }))
      })()`)
      expect('组合成员卡缩略图都是方图（武器取装备图）',
        memberThumbs.length >= 3 && memberThumbs.every(t => t.w > 0 && t.w === t.h),
        memberThumbs.map(t => `${t.w}×${t.h}`).join('  ') || '未加载')
      await exec(win, `(() => {
        ${ROOT_HELPER}
        const root = CALC_ROOT()
        const sc = [...root.querySelectorAll('.overflow-auto')].pop()
        if (sc) sc.scrollTop = sc.scrollHeight
      })()`)
      await wait(600)
      await shoot(win, '11-combo-materials')
      finish(0)
    } catch (e) {
      console.log('FAIL', e.message)
      failures.push(`异常：${e.message}`)
      finish(1)
    }
  })
})
setTimeout(() => { console.log('watchdog'); try { app.exit(2) } catch (_) { process.exit(2) } }, 180000)
require(path.join(PROJECT_ROOT, 'electron', 'main.js'))
