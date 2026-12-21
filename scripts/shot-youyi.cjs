#!/usr/bin/env electron
/**
 * 游逸奇缘 · 视觉/交互核验
 * 流程：终端桌面图标 → 角色语音页签（默认）→ 选角色 / 语音 → 播放 → 搜索 → 关系网页签 → 筛选
 * Run: env -u ELECTRON_RUN_AS_NODE electron scripts/shot-youyi.cjs
 */
const { app } = require('electron')
const fs = require('fs')
const os = require('os')
const path = require('path')

app.commandLine.appendSwitch('no-sandbox')
app.commandLine.appendSwitch('disable-gpu')
app.commandLine.appendSwitch('disable-gpu-sandbox')
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required')
app.disableHardwareAcceleration()

const PROJECT_ROOT = path.resolve(__dirname, '..')
const REAL_DATA = '/Users/stargomia/Files/GenshinWikiData'
const OUT_DIR = path.join(PROJECT_ROOT, '.youyi-preview')
fs.mkdirSync(OUT_DIR, { recursive: true })

const { cloneTree, sweepLeftovers, makeCleanup, installCleanupHook } = require('./lib/sandbox.cjs')
sweepLeftovers(['silvermoon-youyi-'])
const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'silvermoon-youyi-'))
const profileDir = path.join(tmpRoot, 'profile')
const dataDir = path.join(tmpRoot, 'data')
fs.mkdirSync(profileDir, { recursive: true })
fs.mkdirSync(dataDir, { recursive: true })

const srcDb = path.join(REAL_DATA, 'silvermoon_terminal.db')
if (!fs.existsSync(srcDb)) throw new Error('missing baseline db: ' + srcDb)
fs.copyFileSync(srcDb, path.join(dataDir, 'silvermoon_terminal.db'))
const srcImages = path.join(REAL_DATA, 'images-Lite')
if (fs.existsSync(srcImages)) cloneTree(srcImages, path.join(dataDir, 'images-Lite'))

fs.writeFileSync(path.join(dataDir, 'user.json'), JSON.stringify({
  terminalDesktopIcons: { youyiqiyuan: { col: 0, row: 0 } },
}, null, 2))
fs.writeFileSync(path.join(profileDir, 'config.json'), JSON.stringify({
  dbDir: dataDir,
  activeBaseDb: 'silvermoon_terminal.db',
}, null, 2))

app.setPath('userData', profileDir)
Object.defineProperty(app, 'isPackaged', { value: true, configurable: true })
process.env.SILVERMOON_DISABLE_DEVTOOLS = '1'

const cleanup = makeCleanup(tmpRoot)
installCleanupHook(cleanup)
const wait = ms => new Promise(resolve => setTimeout(resolve, ms))
const REPORT = { ok: false, steps: [], shots: [], errors: [] }
let win = null
let finished = false

function finish(code = 0) {
  if (finished) return
  finished = true
  cleanup()
  try { fs.writeSync(1, `\n===YOUYI===\n${JSON.stringify(REPORT, null, 2)}\n`) } catch (_) {}
  setTimeout(() => { try { app.exit(code) } catch (_) { process.exit(code) } }, 150)
}

async function exec(code) {
  return win.webContents.executeJavaScript(code, true)
}

async function waitFor(expr, label, timeoutMs = 30000) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    try { if (await exec(expr)) return true } catch (_) {}
    await wait(120)
  }
  throw new Error('timeout waiting for ' + label)
}

async function shot(name) {
  const image = await win.webContents.capturePage()
  const file = path.join(OUT_DIR, name)
  fs.writeFileSync(file, image.toPNG())
  REPORT.shots.push(name)
  return file
}

async function run() {
  REPORT.steps.push({ step: 'start' })
  await waitFor(`!!document.querySelector('#root')`, 'react root')
  await exec(`location.hash = '#/terminal'`)
  await waitFor(`!!document.querySelector('[data-desktop-icon="youyiqiyuan"]')`, 'desktop icon', 30000)
  await wait(500)
  await exec(`(() => {
    const el = document.querySelector('[data-desktop-icon="youyiqiyuan"]')
    if (!el) return false
    el.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, clientX: 10, clientY: 10, button: 0 }))
    el.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, clientX: 10, clientY: 10, button: 0 }))
    el.dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: 10, clientY: 10, button: 0 }))
    return true
  })()`)
  await waitFor(`document.body.innerText.includes('游逸奇缘') && document.body.innerText.includes('全库语音') && document.body.innerText.includes('关系网')`, 'youyi voice view', 30000)
  await wait(2500)
  await shot('01-voices.png')

  const overview = await exec(`(() => {
    const text = document.body.innerText
    const tabButtons = [...document.querySelectorAll('button')].filter((button) => /^(角色语音|关系网)\\s*\\d+/.test(button.textContent.trim()))
    return {
      hasTabs: tabButtons.length >= 2,
      tabText: tabButtons.map((button) => button.textContent.trim()).slice(0, 4),
      hasLibrary: text.includes('全库语音') && text.includes('下载 0'),
      hasCharacterFilter: !!document.querySelector('input[placeholder="筛选角色…"]'),
      hasVoiceSearch: !!document.querySelector('input[placeholder="搜索标题或原文…"]'),
      hasRelationHint: text.includes('这些关系是怎么来的') || text.includes('全库角色语音与'),
      canvas: !!document.querySelector('canvas'),
      topText: text.slice(0, 160),
    }
  })()`)
  REPORT.steps.push({ step: 'overview', ...overview })

  const sortCheck = await exec(`(async () => {
    const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
    const button = [...document.querySelectorAll('button')].find((item) => (item.getAttribute('aria-label') || '').includes('角色栏按 ID'))
    const names = () => [...document.querySelectorAll('aside button[class*="mb-0.5"]')].map((item) => (item.innerText || '').split('\\n')[0].trim()).filter(Boolean)
    const before = names()
    if (!button) return { ok: false, reason: '没有 ID 排序按钮', before }
    button.click()
    await sleep(350)
    const after = names()
    return {
      ok: before.length > 2 && after.length === before.length && after[0] === before[before.length - 1],
      before: before.slice(0, 3),
      after: after.slice(0, 3),
      label: button.getAttribute('aria-label'),
    }
  })()`)
  REPORT.steps.push({ step: 'sort-by-id', ...sortCheck })

  const leftPlay = await exec(`(async () => {
    const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
    const button = [...document.querySelectorAll('button')].find((item) => (item.getAttribute('aria-label') || '').startsWith('播放：'))
    if (!button) return { clicked: false }
    const label = button.getAttribute('aria-label')
    button.click()
    await sleep(2200)
    const audio = document.querySelector('audio')
    return {
      clicked: true,
      label,
      hasAudio: !!audio,
      paused: audio ? audio.paused : null,
      currentTime: audio ? Number(audio.currentTime.toFixed(2)) : null,
    }
  })()`)
  REPORT.steps.push({ step: 'left-play-button', ...leftPlay })
  await exec(`(async () => {
    const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
    const button = [...document.querySelectorAll('button')].find((item) => (item.getAttribute('aria-label') || '').startsWith('暂停或继续'))
    if (button) button.click()
    await sleep(250)
  })()`)

  const picked = await exec(`(() => {
    const buttons = [...document.querySelectorAll('[role="button"]')].filter((button) => button.textContent.includes('初次见面'))
    const button = buttons.find((item) => item.textContent.includes('角色语音')) || buttons[0]
    if (!button) return ''
    button.click()
    return button.innerText.slice(0, 100)
  })()`)
  await wait(1000)
  await shot('02-voice-detail.png')
  REPORT.steps.push({ step: 'pick-voice', picked })

  const detail = await exec(`(() => {
    const text = document.body.innerText
    return {
      hasOriginalText: text.includes('语音原文'),
      hasLanguagePicker: text.includes('播放语言'),
      hasPlayButton: [...document.querySelectorAll('aside button')].some((button) => button.textContent.trim() === '播放'),
      hasDownloadButton: [...document.querySelectorAll('aside button')].some((button) => button.textContent.trim() === '下载'),
    }
  })()`)
  REPORT.steps.push({ step: 'detail', ...detail })

  const played = await exec(`(() => {
    const button = [...document.querySelectorAll('aside button')].find((item) => item.textContent.trim() === '播放')
    if (!button) return false
    button.click()
    return true
  })()`)
  await wait(3000)
  const playback = await exec(`(() => {
    const audio = document.querySelector('audio')
    return {
      hasPlayerBar: !!document.querySelector('button[title="暂停"], button[title="播放"]'),
      hasAudio: !!audio,
      src: audio ? audio.src.slice(0, 120) : '',
      paused: audio ? audio.paused : null,
      currentTime: audio ? Number(audio.currentTime.toFixed(2)) : null,
    }
  })()`)
  await shot('03-playing.png')
  REPORT.steps.push({ step: 'play', played, ...playback })

  const volumeCheck = await exec(`(async () => {
    const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
    const audio = document.querySelector('audio')
    const trigger = [...document.querySelectorAll('button')].find((button) => (button.getAttribute('aria-label') || '').startsWith('音量'))
    if (!audio || !trigger) return { ok: false, reason: '缺少音频或音量按钮' }
    const before = audio.volume
    trigger.click()
    await sleep(350)
    const panel = document.querySelector('[data-voice-volume-panel]')
    const slider = panel && panel.querySelector('input[type="range"]')
    if (!panel || !slider) return { ok: false, before, hasPanel: !!panel }
    const rect = panel.getBoundingClientRect()
    const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set
    setter.call(slider, '35')
    slider.dispatchEvent(new Event('input', { bubbles: true }))
    await sleep(250)
    const after = audio.volume
    const mute = panel.querySelector('button[aria-label="静音"]')
    if (mute) mute.click()
    await sleep(200)
    const muted = audio.muted
    const unmute = panel.querySelector('button[aria-label="取消静音"]')
    if (unmute) unmute.click()
    await sleep(200)
    const unmuted = audio.muted
    return {
      ok: Math.abs(after - 0.35) < 0.011 && muted === true && unmuted === false,
      before, after, muted, unmuted,
      hasPanel: true,
      panelInViewport: rect.width > 0 && rect.height > 0 && rect.top >= 0 && rect.left >= 0,
      panelText: panel.innerText.replace(/\s+/g, ' ').trim(),
      triggerLabel: trigger.getAttribute('aria-label'),
      stored: localStorage.getItem('voicePlaybackVolume'),
    }
  })()`)
  await shot('03b-volume.png')
  await exec(`(() => {
    const trigger = [...document.querySelectorAll('button')].find((button) => (button.getAttribute('aria-label') || '').startsWith('音量'))
    if (trigger) trigger.click()
  })()`)
  await wait(150)
  REPORT.steps.push({ step: 'volume', ...volumeCheck })

  const searched = await exec(`(() => {
    const input = [...document.querySelectorAll('input')].find((item) => item.placeholder.includes('搜索标题'))
    if (!input) return false
    const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set
    setter.call(input, '关于')
    input.dispatchEvent(new Event('input', { bubbles: true }))
    return true
  })()`)
  await wait(900)
  const searchState = await exec(`(() => {
    const text = document.body.innerText
    return {
      value: [...document.querySelectorAll('input')].find((item) => item.placeholder.includes('搜索标题'))?.value || '',
      hasMatches: text.includes('关于'),
      empty: text.includes('没有匹配的语音'),
      listText: document.body.innerText.slice(0, 260),
    }
  })()`)
  REPORT.steps.push({ step: 'search', searched, ...searchState })

  const switched = await exec(`(() => {
    const button = [...document.querySelectorAll('button')].find((item) => /^关系网\\s*\\d+/.test(item.textContent.trim()))
    if (!button) return false
    button.click()
    return true
  })()`)
  await waitFor(`!!document.querySelector('canvas')`, 'relation canvas', 30000)
  await wait(2200)
  await shot('04-relations.png')
  const relations = await exec(`(() => {
    const text = document.body.innerText
    const root = document.querySelector('[data-youyi-visible]')
    return {
      switched: true,
      canvas: !!document.querySelector('canvas'),
      hasStats: text.includes('语音线索') && text.includes('双向'),
      hasSourceNote: text.includes('这些关系是怎么来的'),
      visible: root ? Number(root.dataset.youyiVisible) : null,
      edges: root ? Number(root.dataset.youyiEdges) : null,
    }
  })()`)
  REPORT.steps.push({ step: 'relations', switched, ...relations })

  const filter = await exec(`(() => {
    const selects = [...document.querySelectorAll('select')]
    const select = selects.find((item) => [...item.options].some((option) => option.value === 'family'))
    if (!select) return { ok: false, count: selects.length, values: selects.map((item) => item.value) }
    const setter = Object.getOwnPropertyDescriptor(window.HTMLSelectElement.prototype, 'value').set
    const before = select.value
    setter.call(select, 'family')
    select.dispatchEvent(new Event('change', { bubbles: true }))
    return { ok: true, count: selects.length, before, after: select.value, values: selects.map((item) => item.value) }
  })()`)
  await wait(1800)
  const filterState = await exec(`(() => {
    const root = document.querySelector('[data-youyi-visible]')
    const typeSelect = [...document.querySelectorAll('select')].find((item) => [...item.options].some((option) => option.value === 'family'))
    return {
      visible: root ? Number(root.dataset.youyiVisible) : null,
      edges: root ? Number(root.dataset.youyiEdges) : null,
      typeValue: typeSelect ? typeSelect.value : null,
      body: document.body.innerText.slice(0, 400),
    }
  })()`)
  REPORT.steps.push({ step: 'filter-family', filter, state: filterState })
  await shot('05-filter-family.png')

  REPORT.ok = Boolean(
    overview.hasTabs
    && overview.hasLibrary
    && overview.hasCharacterFilter
    && overview.hasVoiceSearch
    && sortCheck.ok
    && leftPlay.clicked
    && leftPlay.hasAudio
    && leftPlay.paused === false
    && picked
    && detail.hasOriginalText
    && detail.hasLanguagePicker
    && detail.hasPlayButton
    && played
    && playback.hasAudio
    && playback.src
    && volumeCheck.ok
    && searched
    && searchState.value === '关于'
    && switched
    && relations.canvas
    && relations.hasStats
    && relations.hasSourceNote
    && filter?.ok
    && filterState?.typeValue === 'family'
    && Number(filterState?.visible) > 0
  )
  if (!REPORT.ok) REPORT.error = '语音页签 / ID 排序 / 行内播放 / 选人 / 播放 / 音量 / 搜索 / 关系画布 / 筛选至少一项未通过'
  finish(REPORT.ok ? 0 : 1)
}

app.on('web-contents-created', (_event, contents) => {
  contents.on('console-message', (_event, level, message, line, sourceId) => {
    if (level >= 2) REPORT.errors.push({ level, message: String(message).slice(0, 500), line, source: String(sourceId || '').slice(-80) })
  })
  contents.on('render-process-gone', (_event, details) => {
    REPORT.errors.push({ rendererGone: details?.reason || 'unknown' })
  })
})

app.whenReady().then(async () => {
  try {
    const { BrowserWindow } = require('electron')
    const deadline = Date.now() + 30000
    while (Date.now() < deadline) {
      const windows = BrowserWindow.getAllWindows()
      if (windows.length) { win = windows[0]; break }
      await wait(100)
    }
    if (!win) throw new Error('main window not created')
    try { win.webContents.setBackgroundThrottling(false) } catch (_) {}
    try { win.show() } catch (_) {}
    await run()
  } catch (error) {
    REPORT.ok = false
    REPORT.error = String((error && error.stack) || error)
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
