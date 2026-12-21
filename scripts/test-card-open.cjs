#!/usr/bin/env electron
/*
 * 卡片打开动画（角色板块 · 画廊卡片）回归
 *
 * 针对用户反馈的两件事：
 *   1) 点击后角色卡上的头像不消失、挡在放大动画前面 —— 现在 click up 时浮层直接盖住卡片，
 *      浮层里**不再克隆卡片本身**（本测试断言任何一帧都不存在 .co-card / .co-card-layer）；
 *   2) 开屏动画模式下开屏 logo 显示异常（位置 / 尺寸 / 裁切）；
 * 以及「两种模式动画速度需要提高」的时长口径。
 *
 * 采样方式：点击前后在页面里逐帧读取
 *   · 浮层里是否出现卡片克隆体（必须始终为 false）
 *   · .co-launch 的 rect / computed position / transform-origin（开屏画面几何）
 *   · .co-launch-logo 的 computed 尺寸 / 圆角 / 图片 object-fit（logo 是否按 128px 画）
 *   · .co-page-inner 是否挂上详情页克隆（自然模式）
 * 真发鼠标事件（与用户点击同一条路径），不靠改 className 模拟。
 *
 * Run: npm run test:card-open
 */
const { app } = require('electron')
const fs = require('fs')
const path = require('path')

app.commandLine.appendSwitch('no-sandbox')
app.commandLine.appendSwitch('disable-gpu')
app.commandLine.appendSwitch('disable-gpu-sandbox')
app.disableHardwareAcceleration()

const PROJECT_ROOT = path.resolve(__dirname, '..')
const PERSIST_ROOT = path.join(PROJECT_ROOT, '.glass-preview', 'run')
const profileDir = path.join(PERSIST_ROOT, 'profile')
const dataDir = path.join(PERSIST_ROOT, 'data')
const OUT_DIR = path.join(PROJECT_ROOT, '.glass-preview')
const DB = path.join(dataDir, 'silvermoon_terminal.db')
if (!fs.existsSync(DB)) {
  fs.writeSync(2, `缺少可复用测试数据：${DB}\n先准备 .glass-preview/run 测试数据目录。\n`)
  process.exit(2)
}
fs.mkdirSync(profileDir, { recursive: true })
fs.mkdirSync(OUT_DIR, { recursive: true })
// 每轮从默认外观起步：清掉上一轮可能写进 user.json 的配置
try {
  const userJson = path.join(dataDir, 'user.json')
  if (fs.existsSync(userJson)) {
    const cfg = JSON.parse(fs.readFileSync(userJson, 'utf8'))
    delete cfg.appearanceEffects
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

const SET_STATE = (mode, glass) => `(() => {
  const state = {
    v: 2,
    glass: { enabled: ${glass ? 'true' : 'false'}, bar: true, dispersion: true },
    cardOpen: { enabled: true, mode: ${JSON.stringify(mode)} },
    updatedAt: Date.now(),
  }
  localStorage.setItem('appearance_effects', JSON.stringify(state))
  // 测试功能已移除；顺手清掉旧状态，避免残留
  localStorage.removeItem('test_features')
  return state
})()`

const ENSURE_GALLERY = `(async () => {
  for (let i = 0; i < 40; i++) {
    if (document.querySelector('[data-item-id]')) return true
    const b = [...document.querySelectorAll('button')].find(x => x.title === '画廊视图')
    if (b) b.click()
    await new Promise(r => setTimeout(r, 200))
  }
  return false
})()`

const AUDIT_START = `(() => {
  const out = { t0: performance.now(), samples: [], stopped: false }
  const rect = (el) => {
    if (!el) return null
    const r = el.getBoundingClientRect()
    return { x: +r.left.toFixed(1), y: +r.top.toFixed(1), w: +r.width.toFixed(1), h: +r.height.toFixed(1) }
  }
  const cs = (el) => el ? getComputedStyle(el) : null
  const read = () => {
    const clip = document.querySelector('.co-clip')
    if (!clip) return null
    const launch = document.querySelector('.co-launch')
    const launchScreen = document.querySelector('.co-launch-screen')
    const logo = document.querySelector('.co-launch-logo')
    const logoImg = logo ? logo.querySelector('img') : null
    const inner = document.querySelector('.co-page-inner')
    const backdrop = document.querySelector('.co-backdrop')
    const pageImgs = inner ? [...inner.querySelectorAll('img')] : []
    const pageCritical = inner ? [...inner.querySelectorAll('[data-co-critical]')] : []
    const pageCheckImgs = pageCritical.length ? pageCritical : pageImgs
    const host = document.querySelector('main [data-page-host]')
    const hostImgs = host ? [...host.querySelectorAll('img')] : []
    const hostCritical = host ? [...host.querySelectorAll('[data-co-critical]')] : []
    const hostCheckImgs = hostCritical.length ? hostCritical : hostImgs
    const probe = document.querySelector('.co-probe')
    const frame = (() => {
      const v = ((probe && probe.dataset.frame) || '').split(',').map(Number)
      return v.length === 4 && v.every(Number.isFinite)
        ? { x: v[0], y: v[1], w: v[2], h: v[3] } : null
    })()
    const lcs = cs(launch), lgo = cs(logo), ligo = cs(logoImg)
    const lscs = cs(launchScreen)
    return {
      t: Math.round(performance.now() - out.t0),
      phase: clip.getAttribute('data-phase'),
      mode: clip.getAttribute('data-mode'),
      durations: {
        expand: Number(clip.getAttribute('data-expand-ms')),
        fade: Number(clip.getAttribute('data-fade-ms')),
      },
      frame,
      hasCardClone: !!document.querySelector('.co-card-layer, .co-card'),
      backdrop: backdrop ? {
        hasClone: !!backdrop.querySelector('[data-page-host]'),
        imgs: backdrop.querySelectorAll('img').length,
        text: (backdrop.innerText || '').slice(0, 20),
      } : null,
      launch: launch ? {
        rect: rect(launch),
        position: lcs.position,
        origin: lcs.transformOrigin,
        transform: lcs.transform,
      } : null,
      content: launchScreen ? {
        rect: rect(launchScreen),
        position: lscs.position,
        origin: lscs.transformOrigin,
        opacity: +lscs.opacity,
      } : null,
      logo: logo ? {
        rect: rect(logo),
        width: lgo.width,
        height: lgo.height,
        radius: lgo.borderTopLeftRadius,
        overflow: lgo.overflow,
      } : null,
      logoImg: logoImg ? {
        complete: logoImg.complete,
        naturalWidth: logoImg.naturalWidth,
        fit: ligo ? ligo.objectFit : null,
      } : null,
      page: inner ? {
        rect: rect(inner),
        hasClone: !!inner.firstChild,
        imgs: pageImgs.length,
        critical: pageCritical.length,
        imagesReady: pageCheckImgs.length > 0
          && pageCheckImgs.every(im => im.complete && im.naturalWidth > 0),
        hostImgs: hostImgs.length,
        hostCritical: hostCritical.length,
        hostReady: hostCheckImgs.length > 0
          && hostCheckImgs.every(im => im.complete && im.naturalWidth > 0),
      } : null,
    }
  }
  const tick = () => {
    if (out.stopped) return
    const sample = read()
    if (sample) out.samples.push(sample)
    requestAnimationFrame(tick)
  }
  requestAnimationFrame(tick)
  window.__coAudit = out
  window.__coAuditStop = () => { out.stopped = true; return out }
  return true
})()`

const AUDIT_STOP = `(() => {
  if (!window.__coAuditStop) return null
  const out = window.__coAuditStop()
  return { samples: out.samples, after: {
    hash: location.hash,
    overlayGone: !document.querySelector('.co-clip'),
    listGone: !document.querySelector('[data-item-id]'),
    title: (document.querySelector('main h1') || {}).innerText || null,
  } }
})()`

function analyze(mode, run, cardRect, mainRect, glass = false) {
  const samples = run?.samples || []
  const first = samples[0] || null
  const last = samples[samples.length - 1] || null
  const expand = samples.filter(s => s.phase === 'expand')
  const launchSamples = samples.filter(s => s.launch)
  const cloneSamples = samples.filter(s => s.page && s.page.hasClone)
  const lastExpand = expand[expand.length - 1] || null
  const lastExpandPage = lastExpand?.page || null
  // 自然模式：动画还在 expand（未铺满）时，克隆里就必须有已完成的关键图；
  // 否则就是铺满后还要空一下等图。
  const pageImagesOk = mode !== 'natural'
    || !!(lastExpandPage?.hasClone && lastExpandPage.critical > 0 && lastExpandPage.imagesReady)
  const firstHostImg = samples.find(s => s.page && s.page.hostImgs > 0) || null
  const firstHostReady = samples.find(s => s.page && s.page.hostReady) || null
  const firstClone = cloneSamples[0] || null
  const launchStart = launchSamples[0] || null
  const launchEnd = launchSamples[launchSamples.length - 1] || null
  const logo = samples.find(s => s.logo)?.logo || null
  const logoImg = samples.find(s => s.logoImg)?.logoImg || null
  const expandStartT = expand[0]?.t ?? null
  const expandEndT = expand[expand.length - 1]?.t ?? null
  const fadeAt = samples.find(s => s.phase === 'fade')?.t ?? null
  const goneAt = run?.after?.overlayGone ? (last ? last.t + 40 : null) : null

  // click up 后卡片必须立刻消失：浮层里任何一帧都不允许出现卡片克隆体
  const noCardClone = samples.length > 0 && samples.every(s => s.hasCardClone === false)
  // 列表页卸载后必须还有一层背景克隆；否则动画起手时整片卡片会闪掉。
  const backdropSamples = samples.filter(s => s.backdrop?.hasClone)
  const backdropOk = mode !== 'natural'
    || (backdropSamples.length > 0 && backdropSamples.some(s => s.backdrop.imgs > 0))

  // 开屏画面几何：起手 ≈ 卡片那一格；结尾 ≈ <main> 那一块
  const near = (a, b, tol = 10) => !!(a && b &&
    Math.abs(a.x - b.x) <= tol && Math.abs(a.y - b.y) <= tol &&
    Math.abs(a.w - b.w) <= tol && Math.abs(a.h - b.h) <= tol)
  const launchStartOk = near(launchStart?.launch?.rect, cardRect, 12)
  const launchEndOk = near(launchEnd?.launch?.rect, mainRect, 12)
  const launchStyleOk = !!launchStart && launchStart.launch.position === 'absolute'
    && launchStart.launch.origin === '0px 0px'
  // 开屏内容层固定在 <main> 那块、不参与窗的非等比缩放；128px logo 因此全程是正方形
  const contentSamples = samples.filter(s => s.content)
  const contentRectOk = contentSamples.length > 0 && contentSamples.every(s => near(s.content.rect, mainRect, 4))
  const contentStyleOk = contentSamples.length > 0
    && contentSamples[0].content.position === 'absolute'
    && (() => {
      const o = String(contentSamples[0].content.origin || '').split(' ').map(parseFloat)
      return String(contentSamples[0].content.origin) === '50% 50%'
        || (o.length === 2 && Math.abs(o[0] - mainRect.w / 2) <= 1 && Math.abs(o[1] - mainRect.h / 2) <= 1)
    })()
  const contentVisible = expand.some(s => s.content && s.content.opacity > 0.5)
  const logoOk = !!logo && logo.width === '128px' && logo.height === '128px'
    && parseFloat(logo.radius) >= 24 && logo.overflow === 'hidden'
    && !!logoImg && logoImg.fit === 'cover' && logoImg.complete && logoImg.naturalWidth > 0
    && !!logo.rect && Math.abs(logo.rect.w - 128) <= 1 && Math.abs(logo.rect.h - 128) <= 1
  // logo 不能跟着整屏铺开（128px 固定尺寸）
  const logoMaxW = launchSamples.reduce((m, s) => Math.max(m, s.logo?.rect?.w || 0), 0)
  const logoNotFullscreen = logoMaxW > 0 && logoMaxW <= 140
  // 时长：打开到收起 ≤ 750ms（实测 ~560ms；旧口径约 730ms + 调度开销）
  const total = goneAt != null && first ? goneAt - first.t : null
  const fast = total != null && total <= 750
  // 时长口径：放大 ≤320ms、淡出 ≤140ms（旧实现是 400 / 160）
  const durationsOk = !!first?.durations && first.durations.expand > 0 && first.durations.expand <= 320
    && first.durations.fade > 0 && first.durations.fade <= 140

  const ok = !!run?.after?.overlayGone && run.after.hash.includes('/characters/')
    && noCardClone && backdropOk && fast && durationsOk
    && (mode === 'launch'
      ? (launchStyleOk && launchStartOk && launchEndOk && logoOk && logoNotFullscreen
        && contentRectOk && contentStyleOk && contentVisible)
      : (cloneSamples.length > 0 && launchSamples.length === 0 && pageImagesOk))

  return {
    ok,
    mode,
    first, last,
    counts: { samples: samples.length, expand: expand.length, launch: launchSamples.length, clone: cloneSamples.length,
              content: contentSamples.length, cardCloneFrames: samples.filter(s => s.hasCardClone).length,
              backdropFrames: backdropSamples.length },
    backdrop: {
      ok: backdropOk,
      frames: backdropSamples.length,
      first: backdropSamples[0]?.backdrop || null,
    },
    timings: { expandStartT, expandEndT, fadeAt, goneAt, total, durations: first?.durations || null, durationsOk },
    cardAbsent: { ok: noCardClone, framesWithClone: samples.filter(s => s.hasCardClone).length },
    launch: {
      start: launchStart?.launch || null,
      end: launchEnd?.launch || null,
      cardRect, mainRect,
      startOk: launchStartOk, endOk: launchEndOk, styleOk: launchStyleOk,
    },
    content: {
      position: contentSamples[0]?.content || null,
      rectOk: contentRectOk, styleOk: contentStyleOk, visible: contentVisible,
    },
    logo: { computed: logo, img: logoImg, maxScreenW: +logoMaxW.toFixed(1), ok: logoOk && logoNotFullscreen },
    pageImages: {
      ok: pageImagesOk, lastExpand: lastExpandPage,
      firstHostImgT: firstHostImg?.t ?? null,
      firstHostReadyT: firstHostReady?.t ?? null,
      firstCloneT: firstClone?.t ?? null,
      firstHostImg: firstHostImg?.page || null,
    },
    glass: { enabled: glass },
    after: run?.after || null,
  }
}

async function prepare(win) {
  await exec(win, `location.reload()`)
  await waitFor(win, `!!document.querySelector('main') && !!document.querySelector('aside')`, 'reload')
  await wait(700)
  await exec(win, `location.hash = '#/characters'`)
  await waitFor(win, `document.querySelectorAll('[data-item-id]').length > 0`, 'characters page')
  await exec(win, ENSURE_GALLERY)
  await wait(1200)
}

async function runMode(win, mode, glass = false) {
  await exec(win, SET_STATE(mode, glass))
  await prepare(win)
  // 页面可能恢复了上次的滚动位置；把第一张卡滚进视口再取几何，避免点到屏幕外。
  await exec(win, `document.querySelector('[data-item-id]')?.scrollIntoView({ block: 'center' })`)
  await wait(400)
  const geo = await exec(win, `(() => {
    const c = document.querySelector('[data-item-id]')
    if (!c) return null
    const r = c.getBoundingClientRect()
    const m = document.querySelector('main')
    const mr = m.getBoundingClientRect()
    return {
      card: { x: +r.left.toFixed(1), y: +r.top.toFixed(1), w: +r.width.toFixed(1), h: +r.height.toFixed(1) },
      main: { x: +mr.left.toFixed(1), y: +mr.top.toFixed(1), w: +(m.clientWidth).toFixed(1), h: +(m.clientHeight).toFixed(1) },
      pt: { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height * 0.3) },
    }
  })()`)
  if (!geo) throw new Error('no card')
  await exec(win, AUDIT_START)
  win.webContents.sendInputEvent({ type: 'mouseDown', x: geo.pt.x, y: geo.pt.y, button: 'left', clickCount: 1 })
  await wait(40)
  win.webContents.sendInputEvent({ type: 'mouseUp', x: geo.pt.x, y: geo.pt.y, button: 'left', clickCount: 1 })
  await wait(1500)
  const run = await exec(win, AUDIT_STOP)
  return analyze(mode, run, geo.card, geo.main, glass)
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
      await wait(900)
      const launch = await runMode(win, 'launch')
      const natural = await runMode(win, 'natural')
      // 玻璃 + 打开动画同时开：克隆卡片要抄到 --lg-* 变量，且仍然要让位
      const launchGlass = await runMode(win, 'launch', true)
      const ignore = /Autofill|DevTools|Download the React|preload|Content-Security-Policy|Security Warning/i
      const report = {
        ok: launch.ok && natural.ok && launchGlass.ok,
        launch,
        natural,
        launchGlass,
        consoleErrors: errors.filter(e => !ignore.test(e)).slice(0, 10),
      }
      fs.writeFileSync(path.join(OUT_DIR, 'card-open-report.json'), JSON.stringify(report, null, 2))
      fs.writeSync(1, `\n===CARD-OPEN-TEST===\n${JSON.stringify(report, null, 2)}\n`)
      process.exitCode = report.ok ? 0 : 1
      setTimeout(() => { try { app.exit(report.ok ? 0 : 1) } catch (_) { process.exit(report.ok ? 0 : 1) } }, 80)
    } catch (e) {
      const report = { ok: false, error: String((e && e.stack) || e), consoleErrors: errors.slice(0, 10) }
      fs.writeFileSync(path.join(OUT_DIR, 'card-open-report.json'), JSON.stringify(report, null, 2))
      fs.writeSync(1, `\n===CARD-OPEN-TEST===\n${JSON.stringify(report, null, 2)}\n`)
      process.exitCode = 1
      setTimeout(() => { try { app.exit(1) } catch (_) { process.exit(1) } }, 80)
    }
  })
})

setTimeout(() => {
  fs.writeSync(2, '\nCard open test watchdog 180s\n')
  try { app.exit(1) } catch (_) { process.exit(1) }
}, 180000)
require(path.join(PROJECT_ROOT, 'electron', 'main.js'))
