#!/usr/bin/env electron
/**
 * UI 图标改版 · 视觉核验
 *
 * 覆盖本次改动中不需要走业务流程的部分：
 *   1) 侧栏 11 个板块 + 终端 / Changelog 图标是否渲染（mask 生效、资源可达、颜色跟随文字）
 *   2) 通用设置「默认启动页」/「默认视图模式」里的板块名是否为「背包」
 *   3) Changelog 专栏图标是否换成对应板块图标
 *
 * 真实数据目录 + 隔离 profile（APFS 克隆，见 scripts/lib/sandbox.cjs）。
 * 截图输出到 .ui-preview/。
 * Run: env -u ELECTRON_RUN_AS_NODE electron scripts/shot-ui-refresh.cjs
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
const OUT_DIR = path.join(PROJECT_ROOT, '.ui-preview')
fs.mkdirSync(OUT_DIR, { recursive: true })

const { cloneTree, sweepLeftovers, makeCleanup, installCleanupHook, guardSandboxSize, volumeFreeBytes } =
  require('./lib/sandbox.cjs')
sweepLeftovers(['silvermoon-ui-'])
const freeBeforeClone = volumeFreeBytes(os.tmpdir())

const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'silvermoon-ui-'))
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
guardSandboxSize(tmpRoot, { freeBefore: freeBeforeClone, label: 'shot-ui-refresh.cjs' })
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
  try { fs.writeSync(1, `\n===UI===\n${JSON.stringify(payload, null, 2)}\n`) } catch (_) {}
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

/** 侧栏图标体检：mask 生效 + 资源真的能加载 + 拿到的颜色 */
const ICON_PROBE = `(async () => {
  const aside = document.querySelector('aside')
  if (!aside) return { error: 'no-aside' }
  const nodes = [...aside.querySelectorAll('span')].filter(s => {
    const cs = getComputedStyle(s)
    return cs.maskImage && cs.maskImage !== 'none' && cs.webkitMaskImage && cs.webkitMaskImage !== 'none'
  })
  const out = []
  for (const s of nodes) {
    const cs = getComputedStyle(s)
    const raw = cs.maskImage || cs.webkitMaskImage || ''
    const m = raw.match(/url\\("?(.*?)"?\\)/)
    const url = m ? m[1] : null
    const r = s.getBoundingClientRect()
    let loaded = null
    if (url) {
      loaded = await new Promise(res => {
        const im = new Image()
        im.onload = () => res({ w: im.naturalWidth, h: im.naturalHeight })
        im.onerror = () => res(false)
        im.src = url
      })
    }
    out.push({
      label: (s.parentElement && s.parentElement.innerText || '').trim().split('\\n')[0],
      url: url ? url.split('/').pop() : null,
      cssSize: cs.width + 'x' + cs.height,
      rect: Math.round(r.width) + 'x' + Math.round(r.height),
      color: cs.backgroundColor,
      loaded,
    })
  }
  return { count: nodes.length, icons: out }
})()`

async function run(win) {
  const report = { shots: [], steps: [] }
  await waitFor(win, `!!document.querySelector('#root')`, 'react root')
  await waitFor(win, `!!document.querySelector('aside')`, 'sidebar')
  await wait(1500)

  // ── 1. 侧栏 ──
  report.steps.push({ step: 'sidebar-icons', ...(await exec(win, ICON_PROBE)) })
  await exec(win, `location.hash = '#/characters'`)
  await wait(2500)
  report.shots.push(await shot(win, path.join(OUT_DIR, '1-sidebar-characters.png')))

  await exec(win, `location.hash = '#/materials'`)
  await wait(2500)
  report.shots.push(await shot(win, path.join(OUT_DIR, '2-inventory-page.png')))
  report.steps.push({ step: 'inventory-title', ...(await exec(win, `(() => {
    const h = document.querySelector('main h1') || document.querySelector('h1')
    const ph = document.querySelector('input[placeholder]')
    return { h1: h ? h.innerText.trim() : null, searchPlaceholder: ph ? ph.placeholder : null }
  })()`)) })

  // 侧栏收起态：图标居中，仍需正常着色
  await exec(win, `(() => {
    const b = [...document.querySelectorAll('aside button')].find(x => x.innerText.includes('收起侧栏'))
    if (b) { b.click(); return true }
    return false
  })()`)
  await wait(900)
  report.shots.push(await shot(win, path.join(OUT_DIR, '3-sidebar-collapsed.png')))
  await exec(win, `(() => {
    const b = [...document.querySelectorAll('aside button')].find(x => x.title === '展开侧栏')
    if (b) { b.click(); return true }
    return false
  })()`)
  await wait(900)

  // ── 2. 通用设置：默认启动页 ──
  await exec(win, `location.hash = '#/settings?module=general'`)
  await wait(2600)
  report.steps.push({ step: 'page-options', ...(await exec(win, `(() => {
    const labels = [...document.querySelectorAll('select option')].map(o => o.textContent.trim())
    return { options: labels, hasInventory: labels.includes('背包'), hasMaterial: labels.includes('材料') }
  })()`)) })
  // 滚到「默认启动页」卡片再截图，否则它在首屏之外
  await exec(win, `(() => {
    const el = [...document.querySelectorAll('p')].find(p => p.innerText.trim() === '默认启动页')
    if (!el) return false
    el.scrollIntoView({ block: 'center' })
    return true
  })()`)
  await wait(900)
  report.shots.push(await shot(win, path.join(OUT_DIR, '4-settings-general.png')))

  // ── 3. 外观设置：默认视图模式 ──
  // 注意：module 查询参数只在挂载时读一次（见 SettingsPage 的 activeModule 惰性初始化），
  // 已在设置页时改 hash 不会切模块，必须真的点左侧模块按钮。
  await exec(win, `(() => {
    const b = [...document.querySelectorAll('button')].find(x => x.innerText.trim().startsWith('外观'))
    if (b) { b.click(); return true }
    return false
  })()`)
  await wait(2000)
  report.steps.push({ step: 'view-mode-sections', ...(await exec(win, `(() => {
    const el = [...document.querySelectorAll('p')].find(p => p.innerText.trim() === '默认视图模式')
    if (!el) return { error: 'no-section' }
    el.scrollIntoView({ block: 'center' })
    const box = el.closest('div.bg-surface-900\\\\/60')
    const rows = box ? [...box.querySelectorAll('span.text-sm.text-surface-200')].map(s => s.innerText.trim()) : []
    return { rows, hasInventory: rows.includes('背包'), hasMaterial: rows.includes('材料') }
  })()`)) })
  await wait(700)
  report.shots.push(await shot(win, path.join(OUT_DIR, '5-settings-appearance.png')))

  // ── 4. Changelog 专栏图标 ──
  await exec(win, `location.hash = '#/changelog'`)
  await wait(4000)
  report.steps.push({ step: 'changelog-section-icons', ...(await exec(win, `(async () => {
    const h3s = [...document.querySelectorAll('h3')]
    const heads = h3s.filter(h => h.parentElement && h.parentElement.querySelector('span[style*="mask-image"]'))
    const rows = []
    for (const h of heads) {
      const span = h.parentElement.querySelector('span[style*="mask-image"]')
      const cs = getComputedStyle(span)
      const raw = cs.maskImage || cs.webkitMaskImage || ''
      const m = raw.match(/url\\("?(.*?)"?\\)/)
      const url = m ? m[1] : null
      const loaded = url ? await new Promise(res => {
        const im = new Image(); im.onload = () => res(im.naturalWidth); im.onerror = () => res(false); im.src = url
      }) : null
      rows.push({ label: h.innerText.trim(), url: url ? url.split('/').pop() : null, loaded })
    }
    return { sections: rows }
  })()`)) })
  report.shots.push(await shot(win, path.join(OUT_DIR, '6-changelog.png')))

  report.shots.push(await shot(win, path.join(OUT_DIR, '7-final.png')))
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
      report.ok = report.steps.some(s => s.step === 'sidebar-icons'
        && s.count >= 13 && s.icons.every(i => i.loaded && i.loaded.w > 0))
      report.errors = errors.slice(0, 20)
      finish(report, report.ok ? 0 : 1)
    } catch (e) {
      try { await shot(win, path.join(OUT_DIR, 'error.png')) } catch (_) {}
      let dbg = null
      try { dbg = await exec(win, `document.body.innerText.slice(-800)`) } catch (_) {}
      finish({ ok: false, error: String((e && e.stack) || e), errors: errors.slice(0, 30), dbg }, 1)
    }
  })
})

app.whenReady().then(() => {
  try {
    const cfg = JSON.parse(fs.readFileSync(path.join(app.getPath('userData'), 'config.json'), 'utf8'))
    const ok = path.resolve(cfg.dbDir) === path.resolve(dataDir)
    fs.writeSync(1, `\n===ISOLATION=== userData=${app.getPath('userData')} dbDir=${cfg.dbDir} ok=${ok}\n`)
    if (!ok) finish({ ok: false, error: 'profile isolation failed: ' + cfg.dbDir }, 1)
  } catch (e) {
    finish({ ok: false, error: 'profile isolation check failed: ' + e.message }, 1)
  }
})
// 复用真实主进程（IPC / 数据库 / 图包），窗口由它创建后再跑上面的流程
setTimeout(() => finish({ ok: false, error: 'watchdog 420s' }, 1), 420000)
require(path.join(PROJECT_ROOT, 'electron', 'main.js'))
