#!/usr/bin/env electron
/**
 * 回归测试 — 页面帮助的滚动定位与板块文案
 *
 * 用户反馈：
 *   1. 页面滚到中部后打开帮助，很多圈圈在屏幕外 / 位置错误，因为帮助不会回顶；
 *   2. 数据板块没有列表右键菜单，帮助却仍提示「列表里的右键菜单」。
 *
 * 判定标准（只看用户能看到的东西）：
 *   S1 角色列表：主滚动条在 900px → 打开帮助后 main.scrollTop 必须回到 0，
 *      角色卡圈位与卡片 rect 对齐；关闭帮助后恢复原滚动位置。
 *   S2 数据板块：左侧列表滚到 500px → 打开帮助后列表回到顶部；
 *      帮助里不能再出现「列表里的右键菜单」，必须出现数据板块自己的指引；
 *      数据列表圈位与 data-table 容器对齐；表格导出按钮存在。
 *   S3 角色详情：专属指引「角色故事」在首屏之外时，帮助要自动定位到它，
 *      且圈位对齐、处于视口内。
 *
 * Run: env -u ELECTRON_RUN_AS_NODE electron scripts/test-page-help.cjs
 */
const { app } = require('electron')
const fs = require('fs')
const os = require('os')
const path = require('path')
const { makeCleanup, installCleanupHook, sweepLeftovers } = require('./lib/sandbox.cjs')

if (process.env.SILVERMOON_TEST_NO_SANDBOX === '1') {
  app.commandLine.appendSwitch('no-sandbox')
  app.commandLine.appendSwitch('disable-gpu')
  app.disableHardwareAcceleration()
}

const PROJECT_ROOT = path.resolve(__dirname, '..')
const REAL_DATA = '/Users/stargomia/Files/GenshinWikiData'
sweepLeftovers(['silvermoon-page-help-'])
const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'silvermoon-page-help-'))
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
Object.defineProperty(app, 'isPackaged', { value: true, configurable: true })
process.env.SILVERMOON_DISABLE_DEVTOOLS = '1'

const cleanup = makeCleanup(tmpRoot)
installCleanupHook(cleanup)
let finished = false
function finish(payload, code) {
  if (finished) return
  finished = true
  try { fs.writeSync(1, `\n===PAGE-HELP===\n${JSON.stringify(payload, null, 2)}\n`) } catch (_) {}
  process.exitCode = code
  setTimeout(() => { try { app.exit(code) } catch (_) { process.exit(code) } }, 200)
}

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

async function openPageHelp(win) {
  const focused = await exec(win, `(() => {
    const b = document.querySelector('[data-help-target="sidebar-settings"]')
    if (!b) return false
    b.focus()
    // 焦点在部分环境里不一定触发 React 的 onFocus（窗口未激活等），
    // 再补一次键盘右箭头：Sidebar 的 onKeyDown 会显式打开轮盘。
    b.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }))
    b.dispatchEvent(new MouseEvent('mouseover', { bubbles: true, relatedTarget: document.body }))
    return true
  })()`)
  if (!focused) throw new Error('找不到侧栏设置按钮')
  await waitFor(win, `!!document.querySelector('[data-help-target="help-wheel"]')`, '快捷轮盘')
  await wait(160)
  await exec(win, `document.querySelector('[data-help-target="help-wheel"]').click()`)
  await waitFor(win, `!!document.querySelector('[data-page-help]')`, '页面帮助浮层')
  await wait(900)
}

async function closePageHelp(win) {
  await exec(win, `document.querySelector('.page-help-close')?.click()`)
  await waitFor(win, `!document.querySelector('[data-page-help]')`, '关闭帮助')
  await wait(300)
}

const ringAlign = (ringId, targetSelector, withSize = true) => `(() => {
  const ring = document.querySelector('[data-help-ring=${JSON.stringify(ringId)}]')
  const target = document.querySelector(${JSON.stringify(targetSelector)})
  if (!ring || !target) return null
  const rr = ring.getBoundingClientRect()
  const tr = target.getBoundingClientRect()
  return {
    dx: Math.round(rr.left - (tr.left - 5)),
    dy: Math.round(rr.top - (tr.top - 5)),
    dw: ${withSize ? 'Math.round(rr.width - (tr.width + 10))' : '0'},
    dh: ${withSize ? 'Math.round(rr.height - (tr.height + 10))' : '0'},
    visible: tr.bottom > 0 && tr.top < window.innerHeight,
  }
})()`

const HELP_PROBE = `(() => {
  const overlay = document.querySelector('[data-page-help]')
  const main = document.querySelector('main')
  const list = document.querySelector('[data-help-target="split-list"]')
  return {
    open: !!overlay,
    mainTop: main ? Math.round(main.scrollTop) : -1,
    listTop: list ? Math.round(list.scrollTop) : -1,
    rings: overlay ? [...overlay.querySelectorAll('[data-help-ring]')].map(el => el.getAttribute('data-help-ring')) : [],
    text: overlay ? overlay.innerText : '',
  }
})()`

function assertAligned(problems, label, align) {
  if (!align) { problems.push(`${label}：圈或目标不存在`); return }
  if (Math.abs(align.dx) > 2 || Math.abs(align.dy) > 2) {
    problems.push(`${label}：圈位偏移 dx=${align.dx}, dy=${align.dy}`)
  }
  if (Math.abs(align.dw) > 2 || Math.abs(align.dh) > 2) {
    problems.push(`${label}：圈尺寸偏移 dw=${align.dw}, dh=${align.dh}`)
  }
}

async function scenarioCharacters(win) {
  const problems = []
  const steps = []
  await exec(win, `location.hash = '#/characters'`)
  await waitFor(win, `location.hash.startsWith('#/characters') && document.querySelectorAll('[data-item-id]').length > 0`, '角色列表')
  await wait(1400)

  await exec(win, `(() => { const m = document.querySelector('main'); m.scrollTop = 900; return m.scrollTop })()`)
  await wait(400)
  const before = await exec(win, `Math.round(document.querySelector('main').scrollTop)`)
  steps.push({ step: '打开帮助前', mainTop: before })
  if (before < 500) throw new Error('角色列表没有滚动起来，场景无效')

  await openPageHelp(win)
  const opened = await exec(win, HELP_PROBE)
  steps.push({ step: '打开帮助后', ...opened })
  if (!opened.open) problems.push('帮助没有打开')
  if (opened.mainTop !== 0) problems.push(`打开帮助后主滚动条不在顶部：${opened.mainTop}`)
  if (!opened.rings.includes('character-card')) problems.push('没有圈出角色卡')
  assertAligned(problems, '角色卡', await exec(win, ringAlign('character-card', '[data-help-target="character-card"]')))
  if (!opened.text.includes('角色卡右键')) problems.push('缺少角色卡右键指引')

  await closePageHelp(win)
  const restored = await exec(win, `Math.round(document.querySelector('main').scrollTop)`)
  steps.push({ step: '关闭帮助后', mainTop: restored })
  if (Math.abs(restored - before) > 8) problems.push(`关闭帮助后没有恢复滚动位置：${restored}（期望≈${before}）`)

  return { name: 'S1 角色列表 · 滚到中部打开帮助', problems, steps, pass: problems.length === 0 }
}

async function scenarioData(win) {
  const problems = []
  const steps = []
  const rowId = await exec(win, `window.electronAPI.dbQuery("SELECT id FROM game_data WHERE tables IS NOT NULL AND length(tables) > 10 ORDER BY id LIMIT 1").then(r => r?.data?.[0]?.id ?? null)`)
  if (rowId == null) throw new Error('基准库里没有带表格的数据条目，场景无效')
  await exec(win, `location.hash = '#/data?detail_id=${rowId}'`)
  await waitFor(win, `location.hash.includes('/data') && document.querySelectorAll('[data-item-id]').length > 0`, '数据列表')
  await waitFor(win, `!!document.querySelector('[data-help-target="data-export-all"]')`, '数据导出按钮')
  await wait(900)

  await exec(win, `(() => { const el = document.querySelector('[data-help-target="split-list"]'); el.scrollTop = 500; return el.scrollTop })()`)
  await wait(400)
  const before = await exec(win, `Math.round(document.querySelector('[data-help-target="split-list"]').scrollTop)`)
  steps.push({ step: '打开帮助前', listTop: before })

  await openPageHelp(win)
  const opened = await exec(win, HELP_PROBE)
  steps.push({ step: '打开帮助后', ...opened })
  if (opened.listTop !== 0) problems.push(`打开帮助后数据列表不在顶部：${opened.listTop}`)
  if (opened.text.includes('列表里的右键菜单')) problems.push('数据板块仍然出现了不存在的「列表里的右键菜单」提示')
  if (!opened.text.includes('点击条目打开详情')) problems.push('缺少数据板块的「点击条目打开详情」指引')
  if (!opened.text.includes('导出数据列表')) problems.push('缺少数据列表导出指引')
  if (!opened.rings.includes('data-row-open')) problems.push('没有圈出数据列表')
  assertAligned(problems, '数据列表', await exec(win, ringAlign('data-row-open', '[data-help-target="data-table"]', false)))
  if (!opened.rings.includes('data-list-export')) problems.push('没有圈出「导出列表」按钮')
  const exportButtons = await exec(win, `({
    list: !!document.querySelector('[data-help-target="data-list-export"]'),
    all: !!document.querySelector('[data-help-target="data-export-all"]'),
    one: !!document.querySelector('[data-help-target="data-export-one"]'),
  })`)
  steps.push({ step: '导出按钮', ...exportButtons })
  if (!exportButtons.list || !exportButtons.all || !exportButtons.one) {
    problems.push(`导出按钮缺失：${JSON.stringify(exportButtons)}`)
  }

  await closePageHelp(win)
  const restored = await exec(win, `Math.round(document.querySelector('[data-help-target="split-list"]').scrollTop)`)
  steps.push({ step: '关闭帮助后', listTop: restored })
  if (before > 0 && Math.abs(restored - before) > 8) {
    problems.push(`关闭帮助后数据列表没有恢复滚动位置：${restored}（期望≈${before}）`)
  }

  return { name: 'S2 数据板块 · 列表滚动 + 专属文案', problems, steps, pass: problems.length === 0 }
}

async function scenarioCharacterDetail(win) {
  const problems = []
  const steps = []
  const charId = await exec(win, `window.electronAPI.dbQuery('SELECT id FROM characters ORDER BY id LIMIT 1').then(r => r?.data?.[0]?.id ?? null)`)
  if (charId == null) throw new Error('基准库里没有角色，场景无效')
  await exec(win, `location.hash = '#/characters/${charId}'`)
  await waitFor(win, `location.hash === '#/characters/${charId}' && !!document.querySelector('[data-help-target="character-story"]')`, '角色详情')
  await wait(1500)
  await exec(win, `document.querySelector('main').scrollTop = 0`)
  await wait(500)

  const beforeTop = await exec(win, `Math.round(document.querySelector('main').scrollTop)`)
  const storyBefore = await exec(win, `(() => {
    const el = document.querySelector('[data-help-target="character-story"]')
    if (!el) return null
    const r = el.getBoundingClientRect()
    return { top: Math.round(r.top), bottom: Math.round(r.bottom), viewport: window.innerHeight }
  })()`)
  steps.push({ step: '打开帮助前', mainTop: beforeTop, story: storyBefore })

  await openPageHelp(win)
  const opened = await exec(win, HELP_PROBE)
  const story = await exec(win, `(() => {
    const el = document.querySelector('[data-help-target="character-story"]')
    if (!el) return null
    const r = el.getBoundingClientRect()
    return { top: Math.round(r.top), bottom: Math.round(r.bottom), viewport: window.innerHeight }
  })()`)
  steps.push({ step: '打开帮助后', mainTop: opened.mainTop, story })
  if (!opened.rings.includes('character-story')) problems.push('专属指引「角色故事」没有被圈出（可能仍在屏幕外）')
  if (story && !(story.bottom > 0 && story.top < story.viewport)) problems.push('角色故事目标没有进入视口')
  assertAligned(problems, '角色故事', await exec(win, ringAlign('character-story', '[data-help-target="character-story"]')))

  await closePageHelp(win)
  const restored = await exec(win, `Math.round(document.querySelector('main').scrollTop)`)
  steps.push({ step: '关闭帮助后', mainTop: restored })
  if (Math.abs(restored - beforeTop) > 8) problems.push(`关闭帮助后没有恢复角色详情滚动位置：${restored}（期望≈${beforeTop}）`)

  // ── 技能倍率：折叠条上只保留一个总按钮，点开后可多选导出 ──
  const exportEntries = await exec(win, `({
    open: document.querySelectorAll('[data-help-target="skill-export-open"]').length,
    perTable: document.querySelectorAll('[data-help-target="skill-export"]').length,
    oldAll: document.querySelectorAll('[data-help-target="skill-export-all"]').length,
  })`)
  steps.push({ step: '技能导出入口', ...exportEntries })
  if (exportEntries.open !== 1) problems.push(`技能导出总按钮数量应为 1，实际 ${exportEntries.open}`)
  if (exportEntries.perTable !== 0) problems.push('每张技能表上仍保留单独导出按钮')
  if (exportEntries.oldAll !== 0) problems.push('仍保留旧的「导出全部」按钮')

  if (exportEntries.open === 1) {
    await exec(win, `document.querySelector('[data-help-target="skill-export-open"]').click()`)
    await waitFor(win, `!!document.querySelector('[data-skill-export-modal]')`, '技能导出界面')
    await wait(250)

    const dialogProbe = `(() => {
      const modal = document.querySelector('[data-skill-export-modal]')
      if (!modal) return null
      const boxes = [...modal.querySelectorAll('[data-skill-export-item] input[type="checkbox"]')]
      const exportBtn = [...modal.querySelectorAll('button')].find(b => (b.textContent || '').includes('导出选中'))
      return {
        inputs: boxes.length,
        checked: boxes.filter(b => b.checked).length,
        countText: (modal.querySelector('[data-skill-export-count]')?.textContent || '').trim(),
        exportText: (exportBtn?.textContent || '').trim(),
        exportDisabled: !!exportBtn?.disabled,
      }
    })()`
    const initial = await exec(win, dialogProbe)
    steps.push({ step: '导出界面初始', ...initial })
    if (!initial || initial.inputs < 2) problems.push(`技能导出界面条目过少：${initial?.inputs}`)
    if (initial && initial.checked !== initial.inputs) problems.push('导出界面默认没有全选所有技能')

    await exec(win, `document.querySelector('[data-skill-export-item] input[type="checkbox"]').click()`)
    await wait(150)
    const oneOff = await exec(win, dialogProbe)
    steps.push({ step: '取消勾选一个', ...oneOff })
    if (initial && oneOff && oneOff.checked !== initial.inputs - 1) {
      problems.push(`取消一个后选中数不对：${oneOff.checked}（期望 ${initial.inputs - 1}）`)
    }
    if (oneOff && !oneOff.exportText.includes(`导出选中 (${oneOff.checked})`)) {
      problems.push(`导出按钮数量文案没有同步：${oneOff.exportText}`)
    }

    await exec(win, `document.querySelector('[data-skill-export-select-all]').click()`)
    await wait(150)
    const all = await exec(win, dialogProbe)
    steps.push({ step: '全选', ...all })
    if (all && all.checked !== all.inputs) problems.push('全选按钮没有选中全部技能')

    await exec(win, `document.querySelector('[data-skill-export-select-all]').click()`)
    await wait(150)
    const cleared = await exec(win, dialogProbe)
    steps.push({ step: '清空', ...cleared })
    if (cleared && cleared.checked !== 0) problems.push('取消全选后仍有勾选项')
    if (cleared && !cleared.exportDisabled) problems.push('没有勾选任何技能时导出按钮仍可点击')
    if (cleared && !cleared.exportText.includes('(0)')) problems.push('没有勾选时按钮文案未显示 0')

    await exec(win, `document.querySelector('[data-skill-export-select-all]').click()`)
    await wait(150)
    const reselected = await exec(win, dialogProbe)
    steps.push({ step: '重新全选', ...reselected })
    if (reselected && reselected.checked !== reselected.inputs) problems.push('重新全选失败')

    await exec(win, `document.querySelector('[aria-label="关闭导出界面"]').click()`)
    await waitFor(win, `!document.querySelector('[data-skill-export-modal]')`, '关闭技能导出界面')
  }

  return { name: 'S3 角色详情 · 帮助定位 + 技能多选导出界面', problems, steps, pass: problems.length === 0 }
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
      await waitFor(win, `!!document.querySelector('[data-help-target="sidebar-settings"]')`, '应用启动')
      for (const scenario of [scenarioCharacters, scenarioData, scenarioCharacterDetail]) {
        try {
          const r = await scenario(win)
          results.push(r)
        } catch (e) {
          results.push({ name: scenario.name, problems: [e.message], pass: false })
        }
      }
      if (rendererErrors.length > 0) results.push({ name: '渲染错误', problems: rendererErrors.slice(0, 5), pass: false })
      const failed = results.filter(r => !r.pass).length
      finish({ ok: failed === 0, results, failed }, failed === 0 ? 0 : 1)
    } catch (e) {
      finish({ ok: false, error: e.message }, 1)
    }
  })
})
setTimeout(() => finish({ ok: false, error: 'watchdog 180s' }, 1), 180000)

;(async () => {
  try {
    if (!fs.existsSync(path.join(REAL_DATA, 'silvermoon_terminal.db'))) {
      throw new Error(`找不到测试基准库：${REAL_DATA}`)
    }
    require(path.join(PROJECT_ROOT, 'electron', 'main.js'))
  } catch (e) {
    finish({ ok: false, error: `启动失败: ${e.message}` }, 1)
  }
})()
