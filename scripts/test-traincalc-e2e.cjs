#!/usr/bin/env electron
/**
 * 养成计算器 E2E —— 只看用户能看到的东西
 *
 * 场景：
 *   S1 打开计算器：角色列表 + 搜索框可用
 *   S2 角色页数值口径：胡桃满级满天赋 → 摩拉 7,070,205 / 「勤劳」的教导 9 / 智识之冕 3
 *   S3 已有材料输入 → 「还需刷」与 3:1 合成折算即时更新
 *   S4 进度条 + 已有数量即时保存：刷新应用后重新打开，页面完全复原
 *   S5 武器模式：护摩之杖 1→90 → 摩拉 1,131,445 / 经验 9,064,450 / 突破·精英·普通三类齐全
 *   S6 1★ 武器上限 70（6 个等级节点）且首个突破阶段不花摩拉
 *
 * 输入走真实键盘事件（webContents.sendInputEvent），不走 nativeSetter —— 见 doc/开发约定.md 铁律 H。
 * user.db 不复制：应用会自动新建空库，从而保证每次都从"没有计算器存档"开始。
 *
 * Run: npm run test:traincalc:e2e
 */
const { app } = require('electron')
const fs = require('fs')
const os = require('os')
const path = require('path')
const { installCleanupHook, sweepLeftovers } = require('./lib/sandbox.cjs')
sweepLeftovers(['silvermoon-traincalc-'])

if (process.env.SILVERMOON_TEST_NO_SANDBOX === '1') {
  app.commandLine.appendSwitch('no-sandbox')
  app.commandLine.appendSwitch('disable-gpu')
  app.disableHardwareAcceleration()
}

const PROJECT_ROOT = path.resolve(__dirname, '..')
const REAL_DATA = '/Users/stargomia/Files/GenshinWikiData'
const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'silvermoon-traincalc-'))
const profileDir = path.join(tmpRoot, 'profile')
const dataDir = path.join(tmpRoot, 'data')
fs.mkdirSync(profileDir, { recursive: true })
fs.mkdirSync(dataDir, { recursive: true })
// 隔离副本：绝不动用户真实数据
// 注意：**不复制 user.db** —— 里面可能存着用户自己的养成计算器存档，
// 而且应用启动即把 user.db 读进内存，测试端再清就晚了；缺文件时应用会自动新建空库。
for (const f of ['silvermoon_terminal.db', 'user.json']) {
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
  try { fs.writeSync(1, `\n===TRAINCALC-E2E===\n${JSON.stringify(payload, null, 2)}\n`) } catch (_) {}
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

/** 注入到页面里的窗口定位辅助 */
const ROOT_HELPER = `
function CALC_ROOT() {
  return [...document.querySelectorAll('[data-window-root="true"]')]
    .find(r => ((r.querySelector('[data-window-titlebar="true"]') || {}).textContent || '').includes('养成计算器')) || null
}`

const OPEN_CALC = `(async () => {
  ${ROOT_HELPER}
  const sleep = ms => new Promise(r => setTimeout(r, ms))
  if (!location.hash.includes('/terminal')) location.hash = '#/terminal'
  for (let i = 0; i < 400 && !document.querySelector('[data-desktop-icon="traincalc"]'); i++) await sleep(50)
  const icon = document.querySelector('[data-desktop-icon="traincalc"]')
  if (!icon) return { ok: false, why: '桌面图标缺失' }
  icon.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
  let root = null
  for (let i = 0; i < 400 && !(root = CALC_ROOT()); i++) await sleep(50)
  if (!root) return { ok: false, why: '窗口未打开' }
  for (let i = 0; i < 400; i++) {
    if (root.querySelector('[data-tc="picker-item"]') || root.querySelector('[data-tc="material-row"]')) break
    await sleep(50)
  }
  return { ok: true, view: root.querySelector('[data-tc="picker-item"]') ? 'list' : 'detail' }
})()`

const PICK = (name) => `(async () => {
  ${ROOT_HELPER}
  const sleep = ms => new Promise(r => setTimeout(r, ms))
  const root = CALC_ROOT(); if (!root) return { ok: false, why: 'no window' }
  const items = [...root.querySelectorAll('[data-tc="picker-item"]')]
  const item = items.find(b => (b.getAttribute('data-tc-name') || '').includes(${JSON.stringify(name)}))
  if (!item) return { ok: false, why: '未找到条目 ' + ${JSON.stringify(name)}, total: items.length, sample: items.slice(0, 15).map(b => b.getAttribute('data-tc-name')) }
  item.click()
  for (let i = 0; i < 400 && !root.querySelector('[data-tc="material-row"]'); i++) await sleep(50)
  await sleep(300)
  return { ok: true, id: item.getAttribute('data-tc-id'), rows: root.querySelectorAll('[data-tc="material-row"]').length }
})()`

const BACK = `(async () => {
  ${ROOT_HELPER}
  const sleep = ms => new Promise(r => setTimeout(r, ms))
  const root = CALC_ROOT(); if (!root) return { ok: false, why: 'no window' }
  const btn = root.querySelector('[data-tc="back"]')
  if (!btn) return { ok: false, why: 'back missing' }
  btn.click()
  for (let i = 0; i < 300 && !root.querySelector('[data-tc="picker-item"]'); i++) await sleep(50)
  return { ok: true }
})()`

const MATERIALS = `(() => {
  ${ROOT_HELPER}
  const root = CALC_ROOT(); if (!root) return null
  const out = {}
  for (const row of root.querySelectorAll('[data-tc="material-row"]')) {
    const key = row.getAttribute('data-tc-key')
    const input = row.querySelector('[data-tc="owned-input"]')
    out[key] = {
      need: (row.querySelector('[data-tc="need"]')?.textContent || '').trim(),
      owned: input ? input.value : null,
      remaining: (row.querySelector('[data-tc="remaining"]')?.textContent || '').trim(),
    }
  }
  return out
})()`

const SUMMARY_TEXT = `(() => {
  ${ROOT_HELPER}
  const root = CALC_ROOT(); if (!root) return null
  // 「还需获取」已并入「体力与时间」卡（同一件事不再写两遍）—— 结果文本统一从这里取
  const s = root.querySelector('[data-tc="resin-summary"]')
  return s ? (s.innerText || '').replace(/\\s+/g, ' ').trim() : null
})()`

const RANGES = `(() => {
  ${ROOT_HELPER}
  const root = CALC_ROOT(); if (!root) return null
  return [...root.querySelectorAll('[data-tc="slider-track"]')].map(t => ({
    label: t.getAttribute('data-tc-label'),
    nodes: t.dataset.nodes,
    min: t.querySelectorAll('button[role="slider"]')[0]?.getAttribute('aria-valuenow'),
    max: t.querySelectorAll('button[role="slider"]')[1]?.getAttribute('aria-valuenow'),
  }))
})()`

const FOCUS_OWNED = (key) => `(() => {
  ${ROOT_HELPER}
  const root = CALC_ROOT(); if (!root) return { ok: false, why: 'no window' }
  const input = root.querySelector('[data-tc="owned-input"][data-tc-key="' + ${JSON.stringify(String(key))} + '"]')
  if (!input) return { ok: false, why: 'input missing' }
  input.focus()
  input.select()
  return { ok: document.activeElement === input }
})()`

const DRAG_MIN = (label, idx) => `(async () => {
  ${ROOT_HELPER}
  const sleep = ms => new Promise(r => setTimeout(r, ms))
  const root = CALC_ROOT(); if (!root) return { ok: false, why: 'no window' }
  const track = [...root.querySelectorAll('[data-tc="slider-track"]')]
    .find(t => (t.getAttribute('data-tc-label') || '') === ${JSON.stringify(label)})
  if (!track) return { ok: false, why: 'track missing' }
  const n = Number(track.dataset.nodes || 0)
  const knobs = track.querySelectorAll('button[role="slider"]')
  const rect = track.getBoundingClientRect()
  const x = n > 1 ? rect.left + (rect.width * ${idx} / (n - 1)) : rect.left
  const y = rect.top + rect.height / 2
  knobs[0].dispatchEvent(new MouseEvent('mousedown', { bubbles: true, clientX: rect.left, clientY: y }))
  await sleep(50)
  window.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, clientX: x, clientY: y }))
  await sleep(50)
  window.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, clientX: x, clientY: y }))
  await sleep(250)
  return { ok: true, nodes: n }
})()`

const SWITCH_MODE = (m) => `(async () => {
  ${ROOT_HELPER}
  const sleep = ms => new Promise(r => setTimeout(r, ms))
  const root = CALC_ROOT(); if (!root) return { ok: false, why: 'no window' }
  const btn = root.querySelector('[data-tc="mode-${m}"]')
  if (!btn) return { ok: false, why: 'mode button missing' }
  btn.click()
  for (let i = 0; i < 400 && !root.querySelector('[data-tc="picker-item"]'); i++) await sleep(50)
  await sleep(200)
  return { ok: true, items: root.querySelectorAll('[data-tc="picker-item"]').length }
})()`

/** 用真实键盘事件往聚焦的输入框里打字（铁律 H：不用 nativeSetter） */
async function typeText(win, text) {
  for (const ch of String(text)) {
    win.webContents.sendInputEvent({ type: 'char', keyCode: ch })
    await wait(30)
  }
  await wait(200)
}

async function run(win) {
  const results = []
  const problems = []
  const note = (step, data) => { results.push({ step, ...data }) }

  // 收集渲染进程告警。
  // ⚠️ 注意：生产构建（dist）里 React 的**开发期告警已被编译掉**，所以
  //    「two children with the same key」这类问题在这里抓不到 —— 它由
  //    scripts/test-traincalc.mjs 的「体力条目 key 唯一」用例把关。
  //    这里兜的是其它 console.error / 运行时告警。
  const consoleWarnings = []
  win.webContents.on('console-message', (...args) => {
    // Electron 各版本签名不同（旧版 (e, level, msg, line, src)，新版 (e, details)），
    // 这里把所有字符串参数拼起来判断，避免因为签名变化而静默失效
    const msg = args.filter(a => typeof a === 'string').join(' ')
    if (/same key|Warning:|Each child in a list/i.test(msg)) consoleWarnings.push(msg.slice(0, 300))
  })

  try {
    await waitFor(win, `!!document.querySelector('main')`, '应用就绪')

    // ── S1 打开计算器 ──
    const opened = await exec(win, OPEN_CALC)
    if (!opened.ok) throw new Error('S1 打开失败: ' + opened.why)
    const listInfo = await exec(win, `(() => {
      ${ROOT_HELPER}
      const root = CALC_ROOT()
      return { view: ${JSON.stringify(opened.view)}, items: root.querySelectorAll('[data-tc="picker-item"]').length, hasSearch: !!root.querySelector('input[aria-label="搜索角色"]') }
    })()`)
    note('S1 打开计算器', listInfo)
    if (listInfo.view !== 'list') problems.push('S1 首次打开应停在列表页')
    if (!(listInfo.items > 100)) problems.push(`S1 角色列表条目异常：${listInfo.items}`)
    if (!listInfo.hasSearch) problems.push('S1 缺少搜索框')

    // ── S1b 选择列表悬停：应当是「卡片放大」，不是整卡提亮（头像会像曝光过度） ──
    const beforeHover = await exec(win, `(() => {
      ${ROOT_HELPER}
      const root = CALC_ROOT()
      const it = root.querySelectorAll('[data-tc="picker-item"]')[4]
      const r = it.getBoundingClientRect()
      return {
        w: Math.round(r.width), h: Math.round(r.height),
        filter: getComputedStyle(it).filter,
        cls: it.className,
        x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2),
      }
    })()`)
    win.webContents.sendInputEvent({ type: 'mouseMove', x: beforeHover.x, y: beforeHover.y })
    await wait(400)
    const afterHover = await exec(win, `(() => {
      ${ROOT_HELPER}
      const root = CALC_ROOT()
      const it = root.querySelectorAll('[data-tc="picker-item"]')[4]
      const r = it.getBoundingClientRect()
      return { w: Math.round(r.width), h: Math.round(r.height), filter: getComputedStyle(it).filter, z: getComputedStyle(it).zIndex }
    })()`)
    note('S1b 选择列表悬停', { before: beforeHover.w, after: afterHover.w, filter: afterHover.filter })
    if (/brightness-125/.test(beforeHover.cls)) problems.push('S1b 悬停仍在用 brightness 提亮（头像会曝光过度），应改为卡片放大')
    if (afterHover.filter !== 'none') problems.push(`S1b 悬停时卡片被加了 filter（${afterHover.filter}），应只放大`)
    if (!(afterHover.w > beforeHover.w)) problems.push(`S1b 悬停没有放大卡片：${beforeHover.w}px → ${afterHover.w}px`)
    if (!(Number(afterHover.z) > 0)) problems.push(`S1b 悬停放大的卡片应抬到同排之上（z-index=${afterHover.z}）`)
    // 鼠标移开，别影响后续步骤
    win.webContents.sendInputEvent({ type: 'mouseMove', x: 8, y: 8 })
    await wait(200)

    // ── S2 角色页数值口径 ──
    const picked = await exec(win, PICK('胡桃'))
    if (!picked.ok) throw new Error('S2 选择角色失败: ' + picked.why)
    const mats = await exec(win, MATERIALS)
    const ranges0 = await exec(win, RANGES)
    note('S2 胡桃满级满天赋', {
      mora: mats['202']?.need, 教导: mats['104313']?.need, 指引: mats['104314']?.need,
      哲学: mats['104315']?.need, 智识之冕: mats['104319']?.need, 特产: mats['100029']?.need,
      exp: mats['exp']?.need, ranges: ranges0,
    })
    if (mats['202']?.need !== '7,070,205') problems.push(`S2 摩拉不符：${mats['202']?.need}（期望 7,070,205）`)
    if (mats['104313']?.need !== '9') problems.push(`S2 教导需求不符：${mats['104313']?.need}（期望 9）`)
    if (mats['104314']?.need !== '63') problems.push(`S2 指引需求不符：${mats['104314']?.need}（期望 63）`)
    if (mats['104315']?.need !== '114') problems.push(`S2 哲学需求不符：${mats['104315']?.need}（期望 114）`)
    if (mats['104319']?.need !== '3') problems.push(`S2 智识之冕需求不符：${mats['104319']?.need}（期望 3）`)
    if (mats['100029']?.need !== '168') problems.push(`S2 特产需求不符：${mats['100029']?.need}（期望 168）`)

    // ── S3 已有材料 → 还需刷（并入体力卡）+ 合成折算 ──
    const focusRes = await exec(win, FOCUS_OWNED(104314))
    if (!focusRes.ok) throw new Error('S3 聚焦输入框失败: ' + focusRes.why)
    await typeText(win, '50')
    const mats2 = await exec(win, MATERIALS)
    const summary = await exec(win, SUMMARY_TEXT)
    note('S3 填写已有 3★天赋书 50', { owned: mats2['104314']?.owned, remaining: mats2['104314']?.remaining, summary })
    if (mats2['104314']?.owned !== '50') problems.push(`S3 已有数量未写入 React 状态：${mats2['104314']?.owned}`)
    if (!/还需刷/.test(summary || '')) problems.push('S3 未出现「还需刷」汇总')
    if (!/合成/.test(summary || '')) problems.push('S3 未给出合成折算')
    // 三项天赋 1→10 需 2★9 / 3★63 / 4★114（价值 1224），已有 50×3★（150）→ 缺口 1074
    // → 每次秘境期望 10.12 价值 → 107 次 / 2,140 体力
    if (!/天赋书秘境\s*×\s*107\s*次/.test(summary || '')) problems.push(`S3 天赋书还需次数不符（期望 107 次）：${summary}`)
    if (!/2,140 体力/.test(summary || '')) problems.push(`S3 天赋书体力不符（期望 2,140）：${summary}`)
    if (!/预计产出/.test(summary || '')) problems.push(`S3 缺少预计产出：${summary}`)

    // ── S3a 排版：一张结论卡（还需获取已并入）、同系列加框、稀有度用填充框、合成加成收起 ──
    const layoutInfo = await exec(win, `(() => {
      ${ROOT_HELPER}
      const root = CALC_ROOT(); if (!root) return null
      const resin = root.querySelector('[data-tc="resin-summary"]')
      const groups = [...root.querySelectorAll('[data-tc="series-group"]')].map(g => ({
        series: g.getAttribute('data-tc-series'),
        rows: g.querySelectorAll('[data-tc="material-row"]').length,
      }))
      const rows = [...root.querySelectorAll('[data-tc="material-row"]')]
      const plates = rows.map(r => {
        const p = r.querySelector('[data-tc="rarity-plate"]')
        if (!p) return null
        const n = Number(p.getAttribute('data-tc-rarity'))
        // 填充框必须真的把「图标 + 名称」框住，且配色随稀有度变化
        return {
          rarity: n,
          hasIcon: !!p.querySelector('img, .rounded'),
          hasName: (p.textContent || '').trim().length > 0,
          tone: ['slate', 'teal', 'blue', 'purple', 'gold'][n - 1] || null,
          // 底色 + 边框都要有（token 允许 accent-gold 这类没有数字刻度的名字，见 shared.jsx 取色口径）
          filled: /bg-[\\w-]+\\/\\d+/.test(p.className) && /border-[\\w-]+\\/\\d+/.test(p.className),
        }
      })
      return {
        hasOldPanel: !!root.querySelector('[data-tc="plan-summary"]'),
        hasOldRarityBox: !!root.querySelector('[data-tc="rarity-box"]'),
        groups,
        rows: rows.length,
        starsInRows: rows.filter(r => (r.textContent || '').includes('★')).length,
        digitsInRows: rows.filter(r => /(^|\\s)[1-5]\\s*(★|星)/.test(r.textContent || '')).length,
        plates,
        pendingGapRows: root.querySelectorAll('[data-tc="remaining"][data-tc-done="0"]').length,
        bonusCollapsed: !root.querySelector('#craft-bonus-talent'),
        resinFontSize: resin ? parseFloat(getComputedStyle(resin.querySelector('[data-tc="resin-total"] span')).fontSize) : 0,
        resinHasRuns: /还需刷/.test((resin || {}).innerText || ''),
      }
    })()`)
    note('S3a 排版', layoutInfo)
    if (layoutInfo?.hasOldPanel) problems.push('S3a 「还需获取」不该再单独占一块（已并入体力与时间卡）')
    if (layoutInfo?.hasOldRarityBox) problems.push('S3a 仍有独立稀有度色块（应改为图标+名称的填充框）')
    if (!layoutInfo?.resinHasRuns) problems.push('S3a 体力与时间卡里缺少「还需刷」的次数明细')
    // 胡桃：元素石 4 阶 / 天赋书 3 阶 / 通用掉落 3 阶 —— 同系列必须被框成一块
    const groupShape = (layoutInfo?.groups || []).map(g => `${g.series}:${g.rows}`).join(' ')
    if ((layoutInfo?.groups || []).length !== 3) problems.push(`S3a 同系列分块数不符（期望 3 块）：${groupShape}`)
    if (!/gem:104111:4/.test(groupShape)) problems.push(`S3a 元素石 4 阶未框在一起：${groupShape}`)
    if (!/tb:104313:3/.test(groupShape)) problems.push(`S3a 天赋书 3 阶未框在一起：${groupShape}`)
    if (!/cm:112038:3/.test(groupShape)) problems.push(`S3a 通用掉落 3 阶未框在一起：${groupShape}`)
    if (layoutInfo?.starsInRows !== 0) problems.push(`S3a 材料行里仍有星星（${layoutInfo?.starsInRows} 行）`)
    if (layoutInfo?.digitsInRows !== 0) problems.push(`S3a 材料行里仍在写稀有度数字（${layoutInfo?.digitsInRows} 行）`)
    const plates = layoutInfo?.plates || []
    if (plates.some(p => !p)) problems.push('S3a 有材料行缺少稀有度填充框')
    if (plates.some(p => p && (!p.hasIcon || !p.hasName))) problems.push('S3a 填充框没有同时框住图标与名称')
    if (plates.some(p => p && !p.filled)) problems.push('S3a 填充框缺少底色/边框配色')
    const plateRarities = [...new Set(plates.filter(Boolean).map(p => p.rarity))]
    if (plateRarities.length < 3) problems.push(`S3a 填充框配色档位太少：${JSON.stringify(plateRarities)}`)
    if (!(layoutInfo?.pendingGapRows > 0)) problems.push('S3a 「还需」有缺口的行没有被标出来')
    if (!(layoutInfo?.resinFontSize >= 16)) problems.push(`S3a 合计体力字号不够突出：${layoutInfo?.resinFontSize}px`)
    if (!layoutInfo?.bonusCollapsed) problems.push('S3a 合成加成应默认收起（次要栏给重点让路）')

    // 支出明细里的预计产出 / 合成建议：默认收起，点开后要能读到
    const craftDetail = await exec(win, `(async () => {
      ${ROOT_HELPER}
      const sleep = ms => new Promise(r => setTimeout(r, ms))
      const root = CALC_ROOT()
      const toggle = root.querySelector('[data-tc="toggle-crafts"]')
      if (!toggle) return { ok: false, why: '缺少支出明细开关' }
      if (toggle.getAttribute('aria-expanded') !== 'true') { toggle.click(); await sleep(250) }
      const text = ((root.querySelector('[data-tc="resin-summary"]') || {}).innerText || '').replace(/\\s+/g, ' ')
      return { ok: true, text }
    })()`)
    note('S3a 支出明细', { has: /预计产出/.test(craftDetail.text || ''), hasCraft: /合成建议/.test(craftDetail.text || '') })
    if (!craftDetail.ok) problems.push('S3a ' + craftDetail.why)
    else {
      if (!/预计产出/.test(craftDetail.text || '')) problems.push(`S3a 支出明细缺少预计产出：${craftDetail.text}`)
      if (!/合成建议/.test(craftDetail.text || '')) problems.push(`S3a 支出明细缺少合成建议：${craftDetail.text}`)
      // 明细里用材料短名（教导→指引）而不是「2★→3★」
      if (!/教导.*指引/.test(craftDetail.text || '')) problems.push(`S3a 合成建议未用材料短名：${craftDetail.text}`)
    }

    // ── S3b 体力与时间：默认合计 + 勾选后只算所选 ──
    const resinTotal = () => exec(win, `(() => {
      ${ROOT_HELPER}
      const root = CALC_ROOT(); if (!root) return null
      const el = root.querySelector('[data-tc="resin-total"]')
      if (!el) return null
      // 数值与时间在相邻两个 span 里，取整行文本
      return ((el.parentElement || el).textContent || '').replace(/\\s+/g, ' ').trim()
    })()`)
    const t0 = await resinTotal()
    note('S3b 默认合计体力', { total: t0 })
    // 胡桃（已有 3★×50）：经验 1300 + 摩拉 2300 + 世界Boss 680 + 周本 450 + 天赋书 2140 = 6870
    if (!/合计\s*6,870 体力/.test(t0 || '')) problems.push(`S3b 合计体力不符（期望合计 6,870）：${t0}`)
    if (!/天/.test(t0 || '')) problems.push(`S3b 未给出时间文案：${t0}`)

    const picked2 = await exec(win, `(async () => {
      ${ROOT_HELPER}
      const sleep = ms => new Promise(r => setTimeout(r, ms))
      const root = CALC_ROOT()
      const cb = root.querySelector('[data-tc="resin-check"][data-tc-key="104313"]')
      if (!cb) return { ok: false, why: '天赋书复选框缺失' }
      cb.click(); await sleep(200)
      const btn = root.querySelector('[data-tc="calc-selected"]')
      if (!btn || btn.disabled) return { ok: false, why: '计算所选按钮不可用' }
      btn.click(); await sleep(300)
      return { ok: true }
    })()`)
    if (!picked2.ok) problems.push('S3b 勾选计算失败：' + picked2.why)
    const t1 = await resinTotal()
    const sel1 = await exec(win, `(() => {
      ${ROOT_HELPER}
      const root = CALC_ROOT()
      const el = root.querySelector('[data-tc="resin-selected"]')
      return el ? ((el.parentElement || el).textContent || '').replace(/\\s+/g, ' ').trim() : null
    })()`)
    note('S3b 合计与所选分开显示', { 合计: t1, 所选: sel1 })
    // 合计必须保持 6,870 不变，所选单独给出 2,140
    if (!/合计\s*6,870 体力/.test(t1 || '')) problems.push(`S3b 勾选后合计被改动（应仍为 6,870）：${t1}`)
    if (!/所选\s*2,140 体力/.test(sel1 || '')) problems.push(`S3b 只算天赋书应为 2,140 体力：${sel1}`)

    const excludedNote = await exec(win, `(() => {
      ${ROOT_HELPER}
      const root = CALC_ROOT()
      const el = root.querySelector('[data-tc="resin-summary"]')
      return el ? (el.innerText || '').replace(/\\s+/g, ' ') : ''
    })()`)
    if (!/未计入体力/.test(excludedNote || '')) problems.push('S3b 未提示「未计入体力」的材料')

    // 清掉选择，恢复默认合计（后续场景不受影响）
    await exec(win, `(async () => {
      ${ROOT_HELPER}
      const sleep = ms => new Promise(r => setTimeout(r, ms))
      const root = CALC_ROOT()
      const cb = root.querySelector('[data-tc="resin-check"][data-tc-key="104313"]')
      if (cb) cb.click(); await sleep(150)
      const btn = root.querySelector('[data-tc="calc-selected"]')
      if (btn && !btn.disabled) { btn.click(); await sleep(200) }
    })()`)

    // ── S3c 合成加成：下拉项带效果括号，且切换后次数实时变化 ──
    const bonusInfo = await exec(win, `(async () => {
      ${ROOT_HELPER}
      const sleep = ms => new Promise(r => setTimeout(r, ms))
      const root = CALC_ROOT()
      // 合成加成默认收起（次要栏）→ 先展开再动下拉
      const toggle = root.querySelector('[data-tc="toggle-bonus"]')
      if (toggle && toggle.getAttribute('aria-expanded') !== 'true') { toggle.click(); await sleep(200) }
      const sel = root.querySelector('#craft-bonus-talent')
      if (!sel) return { ok: false, why: '天赋书合成加成下拉缺失' }
      const options = [...sel.options].map(o => o.textContent)
      const setter = Object.getOwnPropertyDescriptor(window.HTMLSelectElement.prototype, 'value').set
      setter.call(sel, '行秋')
      sel.dispatchEvent(new Event('change', { bubbles: true }))
      await sleep(500)
      const summary = (root.querySelector('[data-tc="resin-summary"]') || {}).innerText || ''
      return { ok: true, options, summary: summary.replace(/\\s+/g, ' ') }
    })()`)
    note('S3c 合成加成', { options: bonusInfo.options, summary: bonusInfo.summary })
    if (!bonusInfo.ok) problems.push('S3c ' + bonusInfo.why)
    else {
      const optText = (bonusInfo.options || []).join(' | ')
      if (!/行秋 · 灵光乍现（25%返还材料）/.test(optText)) problems.push(`S3c 下拉项未带效果括号：${optText}`)
      if (!/（10%双倍产出）/.test(optText)) problems.push(`S3c 双倍产出括号缺失：${optText}`)
      if (!/额外随机素材/.test(optText)) problems.push(`S3c 随机素材括号缺失：${optText}`)
      // 行秋 25% 返还：c=2.75 → 价值 9+13×2.75+114×7.5625 = 906.875，每次 9.30875 → 98 次
      if (!/天赋书秘境\s*×\s*98\s*次/.test(bonusInfo.summary || '')) problems.push(`S3c 选行秋后次数不符（期望 98 次）：${bonusInfo.summary}`)
    }
    // 还原为不使用，避免影响后续场景
    await exec(win, `(async () => {
      ${ROOT_HELPER}
      const root = CALC_ROOT()
      const sel = root.querySelector('#craft-bonus-talent')
      const setter = Object.getOwnPropertyDescriptor(window.HTMLSelectElement.prototype, 'value').set
      setter.call(sel, '')
      sel.dispatchEvent(new Event('change', { bubbles: true }))
    })()`)
    await wait(400)

    // ── S3d 经验书按经验值互通：600 本大英雄足以覆盖三类书 ──
    const bookGroup = await exec(win, `(async () => {
      ${ROOT_HELPER}
      const sleep = ms => new Promise(r => setTimeout(r, ms))
      const root = CALC_ROOT()
      const rows = () => {
        const out = {}
        for (const k of ['104001', '104002', '104003']) {
          const row = root.querySelector('[data-tc="material-row"][data-tc-key="' + k + '"]')
          out[k] = row ? {
            need: (row.querySelector('[data-tc="need"]') || {}).textContent,
            remaining: (row.querySelector('[data-tc="remaining"]') || {}).textContent,
          } : null
        }
        return out
      }
      const input = root.querySelector('[data-tc="owned-input"][data-tc-key="104003"]')
      if (!input) return { ok: false, why: '大英雄的经验输入框缺失' }
      input.focus(); input.select()
      return { ok: true, before: rows() }
    })()`)
    if (!bookGroup.ok) problems.push('S3d ' + bookGroup.why)
    else {
      await typeText(win, '600')
      await wait(500)
      const after = await exec(win, `(() => {
        ${ROOT_HELPER}
        const root = CALC_ROOT()
        const out = {}
        for (const k of ['104001', '104002', '104003']) {
          const row = root.querySelector('[data-tc="material-row"][data-tc-key="' + k + '"]')
          out[k] = {
            need: (row.querySelector('[data-tc="need"]') || {}).textContent,
            remaining: (row.querySelector('[data-tc="remaining"]') || {}).textContent,
          }
        }
        return out
      })()`)
      note('S3d 已有 600 本大英雄的经验', { before: bookGroup.before, after })
      for (const k of ['104001', '104002', '104003']) {
        if (after[k]?.remaining !== '✓') problems.push(`S3d ${k} 应已满足（600 本大英雄 = 12,000,000 经验）：${after[k]?.remaining}`)
        if (after[k]?.need !== bookGroup.before[k]?.need) problems.push(`S3d ${k} 的需求列不该变化`)
      }
    }
    // ── S3e 精简：材料表只留未完成项（同系列整块留/走）+ 体力卡只留合计与所选 ──
    const leanProbe = `(async () => {
      ${ROOT_HELPER}
      const sleep = ms => new Promise(r => setTimeout(r, ms))
      const root = CALC_ROOT()
      const snap = () => {
        const rows = [...root.querySelectorAll('[data-tc="material-row"]')].map(r => ({
          key: r.getAttribute('data-tc-key'),
          remaining: ((r.querySelector('[data-tc="remaining"]') || {}).textContent || '').trim(),
        }))
        const series = [...root.querySelectorAll('[data-tc="series-group"]')].map(g => ({
          series: g.getAttribute('data-tc-series'),
          keys: [...g.querySelectorAll('[data-tc="material-row"]')].map(r => r.getAttribute('data-tc-key')),
          remaining: [...g.querySelectorAll('[data-tc="remaining"]')].map(x => (x.textContent || '').trim()),
        }))
        const summary = root.querySelector('[data-tc="resin-summary"]')
        const text = (summary || {}).textContent || ''
        return {
          rows, series,
          rowCount: rows.length,
          seriesKeys: series.map(x => x.series),
          hasRuns: /还需刷/.test(text),
          hasCraftToggle: !!root.querySelector('[data-tc="toggle-crafts"]'),
          hasCraftDetail: /预计产出/.test(text),
          hasTotal: !!root.querySelector('[data-tc="resin-total"]'),
          hasSelected: /所选/.test(text) && !!root.querySelector('[data-tc="calc-selected"]'),
          leanPressed: (root.querySelector('[data-tc="toggle-lean"]') || {}).getAttribute?.('aria-pressed') ?? null,
        }
      }
      const btn = root.querySelector('[data-tc="toggle-lean"]')
      if (!btn) return { ok: false, why: '材料表头没有精简按钮' }
      const before = snap()
      btn.click()
      await sleep(400)
      const after = snap()
      btn.click()
      await sleep(400)
      const restored = snap()

      // ── 同系列「全部完成才整块隐藏」：把天赋书 3 阶都填满，整块应当消失；
      //    少填一阶（哲学）就该整块回来（含已完成的阶）。改完原样还原。 ──
      // 胡桃天赋书 3 阶（S3a 断言过 tb:104313:3）；备齐用「填一个足够大的数」，
      // 不去读需求列 —— 需求列的口径以后改了也不影响这条断言
      const TB = ['104313', '104314', '104315']
      const FILL = 99999
      const setOwned = (key, val) => {
        const input = root.querySelector('[data-tc="owned-input"][data-tc-key="' + key + '"]')
        if (!input) return false
        const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set
        setter.call(input, String(val))
        input.dispatchEvent(new Event('input', { bubbles: true }))
        return true
      }
      const readOwned = key => {
        const input = root.querySelector('[data-tc="owned-input"][data-tc-key="' + key + '"]')
        return input ? input.value : null
      }
      const tbSeriesKey = (before.series.find(g => g.keys.some(k => TB.includes(k))) || {}).series || null
      const owns = Object.fromEntries(TB.map(k => [k, readOwned(k)]))
      const seriesVisible = () => !!root.querySelector('[data-tc="series-group"][data-tc-series="' + tbSeriesKey + '"]')
      const tbRowsVisible = () => [...root.querySelectorAll('[data-tc="material-row"]')]
        .filter(r => TB.includes(r.getAttribute('data-tc-key'))).length

      if (!tbSeriesKey) return { ok: true, before, after, restored, series: { why: '没有天赋书系列块' } }
      const toggle = async () => { btn.click(); await sleep(350) }
      const log = []
      // ① 部分完成：只把最高阶填满（合成只会向上，低阶不会因此变完整）
      await toggle()                                   // 进精简
      log.push(['top', TB[2], setOwned(TB[2], FILL)])
      await sleep(600)
      const partial = {
        visible: seriesVisible(),
        rows: tbRowsVisible(),
        remaining: [...root.querySelectorAll('[data-tc="series-group"] [data-tc="remaining"]')].map(x => (x.textContent || '').trim()),
      }
      // ② 全部完成：把最低阶填满 —— 3:1 合成会一路覆盖到最高阶
      await toggle()                                   // 退出精简（行都在，才能改值）
      log.push(['reset-top', TB[2], setOwned(TB[2], 0)])
      await sleep(400)
      await toggle()                                   // 进精简
      log.push(['low', TB[0], setOwned(TB[0], FILL)])
      await sleep(700)
      const fullDone = { visible: seriesVisible(), rows: tbRowsVisible() }
      // ③ 还原：低阶 / 最高阶写回原值，退出精简
      await toggle()
      TB.forEach(k => setOwned(k, Number(owns[k] || 0)))
      await sleep(600)
      const restored2 = snap()

      // ── 经验书整组：总经验没满足时，哪怕大英雄已备齐也要三行一起显示 ──
      //    414 本大英雄 = 8,280,000，正好填平大英雄一列，但总需求 8,367,000 仍差 87,000
      const BOOKS = ['104001', '104002', '104003']
      const bookKeys = () => [...root.querySelectorAll('[data-tc="material-row"]')]
        .map(r => r.getAttribute('data-tc-key')).filter(k => BOOKS.includes(k))
      const bookRemaining = () => Object.fromEntries(bookKeys().map(k => [k,
        ((root.querySelector('[data-tc="material-row"][data-tc-key="' + k + '"] [data-tc="remaining"]') || {}).textContent || '').trim()]))
      setOwned('104003', 414)
      await sleep(500)
      await toggle() // 进精简
      const partialBooks = { keys: bookKeys(), remaining: bookRemaining() }
      setOwned('104003', 600) // 总经验满足 → 三行一起隐藏
      await sleep(600)
      const doneBooks = { keys: bookKeys() }
      await toggle() // 退出精简
      setOwned('104003', 600)
      await sleep(400)

      return { ok: true, before, after, restored, restored2,
        series: { key: tbSeriesKey, owns, partial, fullDone, log,
          debug: before.series.map(g => ({ series: g.series, keys: g.keys, remaining: g.remaining })) },
        books: { partial: partialBooks, done: doneBooks } }
    })()`
    const lean = await exec(win, leanProbe)
    if (!lean.ok) problems.push('S3e ' + lean.why)
    else {
      const { before, after, restored } = lean
      note('S3e 精简模式', {
        行数: `${before.rowCount}→${after.rowCount}→${restored.rowCount}`,
        系列: `${before.seriesKeys.length}→${after.seriesKeys.length}→${restored.seriesKeys.length}`,
        还需刷: `${before.hasRuns}→${after.hasRuns}→${restored.hasRuns}`,
      })
      // 结论卡：只剩合计与所选
      if (!after.hasTotal) problems.push('S3e 精简后体力卡丢了「合计」')
      if (!after.hasSelected) problems.push('S3e 精简后应保留「所选」与「计算所选」')
      if (after.hasRuns) problems.push('S3e 精简后不该再显示「还需刷」明细')
      if (after.hasCraftToggle || after.hasCraftDetail) problems.push('S3e 精简后不该再显示支出明细')
      if (before.hasRuns !== true || restored.hasRuns !== true) problems.push('S3e 取消精简后「还需刷」应恢复')
      if (after.leanPressed !== 'true') problems.push(`S3e 精简按钮 aria-pressed 应为 true：${after.leanPressed}`)
      if (restored.leanPressed !== 'false') problems.push('S3e 再点一次应退出精简')

      // 材料表：只留未完成项 —— 大英雄的经验（3 阶全完成）整块隐藏
      const BOOKS = ['104001', '104002', '104003']
      const leanKeys = after.rows.map(r => r.key)
      const stillThere = BOOKS.filter(k => leanKeys.includes(k))
      if (stillThere.length) problems.push(`S3e 已备齐的经验书仍显示：${stillThere.join(',')}`)
      const bookSeries = before.series.find(g => g.keys.some(k => BOOKS.includes(k)))
      if (bookSeries && after.seriesKeys.includes(bookSeries.series)) {
        problems.push(`S3e 已全部完成的系列不该显示：${bookSeries.series}`)
      }
      // 未完成的系列：整块留下（含它已完成的阶）
      const TB = ['104313', '104314', '104315']
      const tbSeries = before.series.find(g => g.keys.some(k => TB.includes(k)))
      if (!tbSeries) problems.push('S3e 找不到天赋书系列块（测试前提变了）')
      else {
        if (!after.seriesKeys.includes(tbSeries.series)) {
          problems.push(`S3e 还有未完成阶的天赋书系列被整块隐藏了：${tbSeries.series}`)
        } else {
          const shown = after.series.find(g => g.series === tbSeries.series)?.keys || []
          const missing = tbSeries.keys.filter(k => !shown.includes(k))
          if (missing.length) problems.push(`S3e 同系列应整块显示，缺了：${missing.join(',')}`)
        }
      }
      // 精简后剩下的每一行都必须还欠着（或属于仍欠着的系列）
      const openKeys = new Set()
      for (const r of before.rows) if (r.remaining !== '✓') openKeys.add(r.key)
      for (const g of before.series) if (g.remaining.some(x => x !== '✓')) for (const k of g.keys) openKeys.add(k)
      const badShown = leanKeys.filter(k => !openKeys.has(k))
      if (badShown.length) problems.push(`S3e 精简后仍显示已备齐的行：${badShown.join(',')}`)
      if (!(after.rowCount < before.rowCount)) problems.push(`S3e 精简后行数没有减少：${before.rowCount} → ${after.rowCount}`)
      if (restored.rowCount !== before.rowCount) problems.push(`S3e 取消精简后行数没复原：${before.rowCount} → ${restored.rowCount}`)

      // 同系列：全部完成才整块隐藏，缺一阶就整块回来
      const sr = lean.series || {}
      note('S3e 同系列隐藏规则', sr)
      if (sr.key) {
        // 还有一阶没完成 → 整块留下，且连已完成的阶一起显示
        if (!sr.partial?.visible) problems.push('S3e 只完成最高阶时整个系列被隐藏了（应整块显示）')
        if ((sr.partial?.rows || 0) !== 3) problems.push(`S3e 系列应整块显示 3 阶，实际 ${sr.partial?.rows} 行`)
        if (!(sr.partial?.remaining || []).includes('✓')) problems.push(`S3e 系列里已完成的阶应显示为 ✓：${JSON.stringify(sr.partial?.remaining)}`)
        // 三阶全部完成 → 整块隐藏
        if (sr.fullDone?.visible) problems.push('S3e 同系列三阶全部备齐后整块没隐藏')
        if (sr.fullDone?.rows) problems.push(`S3e 全部备齐后系列内仍显示 ${sr.fullDone.rows} 行`)
        if (lean.restored2?.rowCount !== before.rowCount) problems.push(`S3e 系列用例还原后行数不对：${lean.restored2?.rowCount} vs ${before.rowCount}`)
      }

      // 经验书：总经验还差时三行同显（含已备齐的那本），总经验满足后三行同隐
      const books = lean.books || {}
      note('S3e 经验书整组', books)
      const partialKeys = books.partial?.keys || []
      const partialRemaining = books.partial?.remaining || {}
      if (partialKeys.length !== 3) problems.push(`S3e 总经验未满足时应显示 3 本经验书，实际 ${partialKeys.join(',') || '无'}`)
      if (partialRemaining['104003'] !== '✓') problems.push(`S3e 414 本大英雄应正好填平大英雄一列：${partialRemaining['104003']}`)
      if (!(Number(partialRemaining['104001']) > 0) || !(Number(partialRemaining['104002']) > 0)) {
        problems.push(`S3e 另两本经验书应仍欠着：${JSON.stringify(partialRemaining)}`)
      }
      if ((books.done?.keys || []).length) problems.push(`S3e 总经验满足后经验书仍在显示：${(books.done?.keys || []).join(',')}`)
    }

    // 清掉大英雄输入，避免影响后续断言
    await exec(win, `(async () => {
      ${ROOT_HELPER}
      const sleep = ms => new Promise(r => setTimeout(r, ms))
      const root = CALC_ROOT()
      const input = root.querySelector('[data-tc="owned-input"][data-tc-key="104003"]')
      if (input) { input.focus(); input.select() }
      await sleep(100)
    })()`)
    for (let i = 0; i < 3; i++) { win.webContents.sendInputEvent({ type: 'char', keyCode: 'Backspace' }); await wait(60) }
    await wait(400)

    // ── S4 进度条调整 + 刷新后完全复原 ──
    const drag = await exec(win, DRAG_MIN('角色等级', 1)) // 起点 → Lv.20
    if (!drag.ok) throw new Error('S4 拖动失败: ' + drag.why)
    const ranges1 = await exec(win, RANGES)
    note('S4 拖动角色等级起点到 Lv.20', ranges1)
    if (ranges1[0]?.min !== '20') problems.push(`S4 拖动未生效：min=${ranges1[0]?.min}`)

    await wait(900) // 等 debounce 落盘
    await exec(win, 'location.reload()')
    await waitFor(win, `!!document.querySelector('main')`, '刷新后应用就绪')
    await wait(2000)

    const reopened = await exec(win, OPEN_CALC)
    if (!reopened.ok) throw new Error('S4 重开失败: ' + reopened.why)
    await wait(700)
    const after = await exec(win, `(() => {
      ${ROOT_HELPER}
      const root = CALC_ROOT(); if (!root) return null
      const input = root.querySelector('[data-tc="owned-input"][data-tc-key="104314"]')
      return {
        view: root.querySelector('[data-tc="material-row"]') ? 'detail' : 'list',
        mode: root.querySelector('[data-tc="mode-character"]')?.getAttribute('aria-selected'),
        ranges: [...root.querySelectorAll('[data-tc="slider-track"]')].map(t => ({
          label: t.getAttribute('data-tc-label'),
          min: t.querySelectorAll('button[role="slider"]')[0]?.getAttribute('aria-valuenow'),
          max: t.querySelectorAll('button[role="slider"]')[1]?.getAttribute('aria-valuenow'),
        })),
        owned: input ? input.value : null,
      }
    })()`)
    note('S4 刷新后复原', after)
    if (after?.view !== 'detail') problems.push('S4 刷新后没有回到此前的计算页')
    if (after?.mode !== 'true') problems.push('S4 刷新后模式不是角色')
    if (after?.ranges?.[0]?.min !== '20') problems.push(`S4 进度条未复原：min=${after?.ranges?.[0]?.min}`)
    if (after?.owned !== '50') problems.push(`S4 已有数量未复原：${after?.owned}`)

    // ── S5 武器模式 ──
    const sw = await exec(win, SWITCH_MODE('weapon'))
    if (!sw.ok) throw new Error('S5 切换武器模式失败: ' + sw.why)
    const pickedW = await exec(win, PICK('护摩之杖'))
    if (!pickedW.ok) throw new Error('S5 选择武器失败: ' + pickedW.why)
    await wait(500)
    const wmats = await exec(win, MATERIALS)
    const wranges = await exec(win, RANGES)
    note('S5 护摩之杖 1→90', {
      mora: wmats['202']?.need, exp: wmats['exp']?.need, 一粒: wmats['114021']?.need,
      一片: wmats['114022']?.need, 一块: wmats['114024']?.need,
      旧枝: wmats['112020']?.need, 新芽: wmats['112022']?.need, 凝液: wmats['112002']?.need,
      ranges: wranges,
    })
    if (wmats['202']?.need !== '1,131,445') problems.push(`S5 武器摩拉不符：${wmats['202']?.need}（期望 1,131,445）`)
    // 武器经验已换算成矿：9,064,450 → 魔矿 906 + 良矿 2 + 杂矿 2
    if (wmats['exp'] !== undefined) problems.push('S5 不应再出现「武器经验」需求行')
    if (wmats['104013']?.need !== '906') problems.push(`S5 精锻用魔矿需求不符：${wmats['104013']?.need}（期望 906）`)
    if (wmats['104012']?.need !== '2') problems.push(`S5 精锻用良矿需求不符：${wmats['104012']?.need}（期望 2）`)
    if (wmats['104011']?.need !== '2') problems.push(`S5 精锻用杂矿需求不符：${wmats['104011']?.need}（期望 2）`)
    if (wmats['114021']?.need !== '5') problems.push(`S5 2★突破不符：${wmats['114021']?.need}（期望 5）`)
    if (wmats['114022']?.need !== '14') problems.push(`S5 3★突破不符：${wmats['114022']?.need}（期望 14）`)
    if (wmats['114024']?.need !== '6') problems.push(`S5 5★突破不符：${wmats['114024']?.need}（期望 6）`)
    if (wmats['112020']?.need !== '23') problems.push(`S5 2★精英不符：${wmats['112020']?.need}（期望 23）`)
    if (wmats['112022']?.need !== '41') problems.push(`S5 4★精英不符：${wmats['112022']?.need}（期望 41）`)
    if (wmats['112002']?.need !== '15') problems.push(`S5 1★普通不符：${wmats['112002']?.need}（期望 15）`)
    if (wranges?.[0]?.nodes !== '8') problems.push(`S5 武器等级节点数不符：${wranges?.[0]?.nodes}（期望 8）`)
    // 三种精锻矿的「已有」输入行（不是需求，仅用于抵扣经验）
    const ores = await exec(win, `(() => {
      ${ROOT_HELPER}
      const root = CALC_ROOT()
      return ['104011', '104012', '104013'].map(k => !!root.querySelector('[data-tc="owned-input"][data-tc-key="' + k + '"]'))
    })()`)
    if (!ores.every(Boolean)) problems.push(`S5 精锻矿输入行缺失：${JSON.stringify(ores)}`)

    // 体验 3:1 折算：已有 2★突破素材 200
    const f2 = await exec(win, FOCUS_OWNED(114021))
    if (f2.ok) {
      await typeText(win, '200')
      const wmats2 = await exec(win, MATERIALS)
      const summary2 = await exec(win, SUMMARY_TEXT)
      note('S5b 武器素材折算（已有 2★×200）', { remaining: wmats2['114021']?.remaining, summary: summary2 })
      // 已有 2★×200：价值 335−200=135 → 每次秘境 17.08 价值 → 8 次 / 160 体力
      if (!/武器突破素材秘境\s*×\s*8\s*次/.test(summary2 || '')) problems.push(`S5b 武器突破还需次数不符（期望 8 次）：${summary2}`)
      if (!/160 体力/.test(summary2 || '')) problems.push(`S5b 武器突破体力不符（期望 160）：${summary2}`)
    } else {
      problems.push('S5b 未找到 2★突破素材输入框')
    }

    // S5c 已有精锻矿按经验抵扣：900 个魔矿 = 9,000,000 经验 → 剩余 64,450 → 6/2/2
    const f3 = await exec(win, FOCUS_OWNED(104013))
    if (f3.ok) {
      await typeText(win, '900')
      const wmats3 = await exec(win, MATERIALS)
      note('S5c 已有魔矿 900 后的还需', {
        魔矿: wmats3['104013']?.remaining, 良矿: wmats3['104012']?.remaining, 杂矿: wmats3['104011']?.remaining,
      })
      if (wmats3['104013']?.remaining !== '6') problems.push(`S5c 魔矿还需不符：${wmats3['104013']?.remaining}（期望 6）`)
      if (wmats3['104012']?.remaining !== '2') problems.push(`S5c 良矿还需不符：${wmats3['104012']?.remaining}（期望 2）`)
      if (wmats3['104011']?.remaining !== '2') problems.push(`S5c 杂矿还需不符：${wmats3['104011']?.remaining}（期望 2）`)
    } else {
      problems.push('S5c 未找到精锻用魔矿输入框')
    }

    // ── S6 1★ 武器 ──
    const backW = await exec(win, BACK)
    if (!backW.ok) throw new Error('S6 返回列表失败: ' + backW.why)
    const picked1 = await exec(win, PICK('无锋剑'))
    if (!picked1.ok) throw new Error('S6 选择 1★ 武器失败: ' + picked1.why)
    await wait(500)
    const dmats = await exec(win, MATERIALS)
    const dranges = await exec(win, RANGES)
    note('S6 无锋剑（1★，上限 70）', { nodes: dranges?.[0]?.nodes, max: dranges?.[0]?.max, mora: dmats['202']?.need, 魔矿: dmats['104013']?.need, 良矿: dmats['104012']?.need, 杂矿: dmats['104011']?.need })
    if (dranges?.[0]?.nodes !== '6') problems.push(`S6 1★ 武器节点数不符：${dranges?.[0]?.nodes}（期望 6）`)
    if (dmats['202']?.need !== '91,988') problems.push(`S6 1★ 武器摩拉不符：${dmats['202']?.need}（期望 91,988）`)
    // 719,875 经验 → 魔矿 71 + 良矿 4 + 杂矿 5
    if (dmats['104013']?.need !== '71') problems.push(`S6 1★ 魔矿需求不符：${dmats['104013']?.need}（期望 71）`)
    if (dmats['104012']?.need !== '4') problems.push(`S6 1★ 良矿需求不符：${dmats['104012']?.need}（期望 4）`)
    if (dmats['104011']?.need !== '5') problems.push(`S6 1★ 杂矿需求不符：${dmats['104011']?.need}（期望 5）`)
    // ── S7 旅行者：元素切换 + 硬编码材料表（DB 无数据）──
    const backC = await exec(win, BACK)
    if (!backC.ok) throw new Error('S7 返回列表失败: ' + backC.why)
    await exec(win, SWITCH_MODE('character'))
    const pickedT = await exec(win, PICK('旅行者'))
    if (pickedT.ok) {
      await wait(600)
      const travelerUi = await exec(win, `(() => {
        ${ROOT_HELPER}
        const root = CALC_ROOT(); if (!root) return null
        const elemBtns = [...root.querySelectorAll('button')].filter(b => /^(风|岩|雷|草|水|火|冰)$/.test((b.textContent || '').trim()))
        return {
          hasElementPicker: elemBtns.length > 0,
          elements: elemBtns.map(b => b.textContent.trim()),
          rows: root.querySelectorAll('[data-tc="material-row"]').length,
          hasNormalAtk: (root.innerText || '').includes('普通攻击'),
        }
      })()`)
      note('S7 旅行者（元素变体）', travelerUi)
      if (!travelerUi?.hasElementPicker) problems.push('S7 旅行者缺少元素切换')
      if (!(travelerUi?.rows > 5)) problems.push(`S7 旅行者材料行为空：${travelerUi?.rows}`)
      // 切到岩元素：普攻使用风元素材料（normalTalentBooks 例外分支）
      const geo = await exec(win, `(async () => {
        ${ROOT_HELPER}
        const sleep = ms => new Promise(r => setTimeout(r, ms))
        const root = CALC_ROOT()
        const btn = [...root.querySelectorAll('button')].find(b => (b.textContent || '').trim() === '岩')
        if (!btn) return { ok: false, why: '岩元素按钮缺失' }
        btn.click(); await sleep(1200)
        return { ok: true, rows: root.querySelectorAll('[data-tc="material-row"]').length }
      })()`)
      note('S7b 切到岩元素', geo)
      if (!geo.ok || !(geo.rows > 5)) problems.push(`S7b 岩元素旅行者材料异常：${JSON.stringify(geo)}`)
    } else {
      problems.push('S7 未找到旅行者：' + pickedT.why)
    }
    // ── S8 数据板块里的「地脉掉率 / 地脉衍出」词条 ──
    const gameData = await exec(win, `(async () => {
      const sleep = ms => new Promise(r => setTimeout(r, ms))
      location.hash = '#/data'
      for (let i = 0; i < 400; i++) {
        const t = document.body.innerText || ''
        if (t.includes('地脉掉率') && t.includes('地脉衍出')) break
        await sleep(50)
      }
      await sleep(300)
      const t = (document.body.innerText || '').replace(/\\s+/g, ' ')
      return {
        hasRate: t.includes('地脉掉率'),
        hasOutgrowth: t.includes('地脉衍出'),
        sample: t.slice(0, 160),
      }
    })()`)
    note('S8 数据板块词条', gameData)
    if (!gameData?.hasRate) problems.push('S8 数据板块缺少「地脉掉率」词条')
    if (!gameData?.hasOutgrowth) problems.push('S8 数据板块缺少「地脉衍出」词条')
    // ── S9 宽屏双列布局：把窗口拉宽后应变成两列 ──
    const layout = await exec(win, `(async () => {
      ${ROOT_HELPER}
      const sleep = ms => new Promise(r => setTimeout(r, ms))
      // S8 去了数据板块，计算器窗口在那里是隐藏的（showOnPage），先回终端
      if (!location.hash.includes('/terminal')) location.hash = '#/terminal'
      await sleep(800)
      const root = CALC_ROOT()
      if (!root.querySelector('[data-tc="material-row"]')) {
        // 回到角色页
        root.querySelector('[data-tc="mode-character"]')?.click()
        await sleep(400)
        const item = [...root.querySelectorAll('[data-tc="picker-item"]')].find(b => (b.getAttribute('data-tc-name') || '').includes('胡桃'))
        item?.click()
        for (let i = 0; i < 200 && !root.querySelector('[data-tc="material-row"]'); i++) await sleep(50)
      }
      const rowIsHorizontal = () => [...root.querySelectorAll('.overflow-auto > div')]
        .some(el => String(el.className).includes('flex-row'))
      return { wide: rowIsHorizontal(), width: Math.round(root.getBoundingClientRect().width) }
    })()`)
    note('S9 窄窗口布局', layout)
    if (layout?.wide) problems.push('S9 窄窗口不应是双列')

    // 把计算器窗口拉宽到 900（通过窗口自身的缩放热区）
    const resized = await exec(win, `(async () => {
      ${ROOT_HELPER}
      const sleep = ms => new Promise(r => setTimeout(r, ms))
      const root = CALC_ROOT()
      const handle = root.querySelector('.cursor-e-resize')
      if (!handle) return { ok: false, why: '找不到缩放热区' }
      const r = root.getBoundingClientRect()
      const start = { x: r.right - 2, y: r.top + 40 }
      const want = 900
      handle.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, clientX: start.x, clientY: start.y, button: 0 }))
      await sleep(60)
      for (let step = 1; step <= 12; step++) {
        const x = start.x + (want - r.width) * step / 12
        window.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, clientX: x, clientY: start.y }))
        await sleep(30)
      }
      window.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, clientX: start.x + (want - r.width), clientY: start.y }))
      await sleep(600)
      const width = Math.round(root.getBoundingClientRect().width)
      const horizontal = [...root.querySelectorAll('.overflow-auto > div')].some(el => String(el.className).includes('flex-row'))
      // 宽屏的核心诉求：材料表从右列顶端开始（结论卡在左列），不用滚动就能多看几行
      const scroller = [...root.querySelectorAll('.overflow-auto')].pop()
      const firstRow = root.querySelector('[data-tc="material-row"]')
      const resin = root.querySelector('[data-tc="resin-summary"]')
      const scRect = scroller ? scroller.getBoundingClientRect() : null
      const rowRect = firstRow ? firstRow.getBoundingClientRect() : null
      const resinRect = resin ? resin.getBoundingClientRect() : null
      return {
        ok: true, width, horizontal,
        rowOffsetTop: scRect && rowRect ? Math.round(rowRect.top - scRect.top) : null,
        resinLeftOfRows: !!(resinRect && rowRect && resinRect.right <= rowRect.left + 4),
      }
    })()`)
    note('S9 拉宽后布局', resized)
    if (!resized.ok) problems.push('S9 ' + resized.why)
    else if (resized.width < 800) problems.push(`S9 窗口未成功拉宽：${resized.width}`)
    else if (!resized.horizontal) problems.push('S9 窗口拉宽后仍不是双列布局')
    else {
      // 顶部：窗口标题栏 + 模式页签 + 实体头部 ≈ 100px，材料表必须就在这之下
      if (!(resized.rowOffsetTop !== null && resized.rowOffsetTop < 140)) {
        problems.push(`S9 宽屏下材料表没有顶到最上面（距滚动区顶部 ${resized.rowOffsetTop}px）`)
      }
      if (!resized.resinLeftOfRows) problems.push('S9 宽屏下结论卡应在左列（把右列整块让给材料表）')
    }

    // ── S10 组合：新建存档 → 加成员 → 合计 → 改名 → 返回列表 → 重新打开 ──
    const combo = await exec(win, `(async () => {
      ${ROOT_HELPER}
      const sleep = ms => new Promise(r => setTimeout(r, ms))
      const root = CALC_ROOT()
      if (!location.hash.includes('/terminal')) { location.hash = '#/terminal'; await sleep(600) }
      root.querySelector('[data-tc="mode-combo"]').click()
      await sleep(400)
      let btn = root.querySelector('[data-tc="combo-new"]')
      if (!btn) return { ok: false, why: '新建组合按钮缺失' }
      btn.click()
      for (let i = 0; i < 200 && !root.querySelector('[data-tc="combo-add"]'); i++) await sleep(50)
      await sleep(300)
      return { ok: true }
    })()`)
    if (!combo.ok) problems.push('S10 ' + combo.why)

    // 加一个角色
    const addChar = await exec(win, `(async () => {
      ${ROOT_HELPER}
      const sleep = ms => new Promise(r => setTimeout(r, ms))
      const root = CALC_ROOT()
      root.querySelector('[data-tc="combo-add"]').click()
      for (let i = 0; i < 200 && !root.querySelector('[data-tc="picker-item"]'); i++) await sleep(50)
      const item = [...root.querySelectorAll('[data-tc="picker-item"]')].find(b => (b.getAttribute('data-tc-name') || '').includes('胡桃'))
      if (!item) return { ok: false, why: '组合里找不到胡桃' }
      item.click()
      for (let i = 0; i < 200 && !root.querySelector('[data-tc="material-row"]'); i++) await sleep(50)
      await sleep(400)
      return { ok: true }
    })()`)
    if (!addChar.ok) problems.push('S10 加角色失败：' + addChar.why)

    // 再加一把武器（护摩之杖）
    const addWeapon = await exec(win, `(async () => {
      ${ROOT_HELPER}
      const sleep = ms => new Promise(r => setTimeout(r, ms))
      const root = CALC_ROOT()
      root.querySelector('[data-tc="combo-add"]').click()
      for (let i = 0; i < 200 && !root.querySelector('[data-tc="picker-item"]'); i++) await sleep(50)
      // 切到「武器」页签（用组合选择器自己的按钮，避免命中顶部的模式页签）
      const wTab = root.querySelector('[data-tc="combo-pick-weapon"]')
      if (!wTab) return { ok: false, why: '组合武器页签缺失' }
      wTab.click(); await sleep(400)
      const item = [...root.querySelectorAll('[data-tc="picker-item"]')].find(b => (b.getAttribute('data-tc-name') || '').includes('护摩之杖'))
      if (!item) return { ok: false, why: '组合里找不到护摩之杖' }
      item.click()
      for (let i = 0; i < 200 && !root.querySelector('[data-tc="material-row"]'); i++) await sleep(50)
      await sleep(600)
      return { ok: true }
    })()`)
    if (!addWeapon.ok) problems.push('S10 加武器失败：' + addWeapon.why)

    const comboMats = await exec(win, `(() => {
      ${ROOT_HELPER}
      const root = CALC_ROOT()
      const get = k => {
        const row = root.querySelector('[data-tc="material-row"][data-tc-key="' + k + '"]')
        return row ? (row.querySelector('[data-tc="need"]') || {}).textContent : null
      }
      return { mora: get(202), '104013': get('104013'), '104315': get('104315'), '114021': get('114021') }
    })()`)
    note('S10 组合合计', comboMats)
    // 胡桃摩拉 7,070,205 + 护摩之杖 1,131,445 = 8,201,650
    if (comboMats.mora !== '8,201,650') problems.push(`S10 组合摩拉不符：${comboMats.mora}（期望 8,201,650）`)
    if (comboMats['104315'] !== '114') problems.push(`S10 组合里角色天赋书不符：${comboMats['104315']}`)
    if (comboMats['114021'] !== '5') problems.push(`S10 组合里武器突破素材不符：${comboMats['114021']}`)
    if (comboMats['104013'] !== '906') problems.push(`S10 组合里精锻矿不符：${comboMats['104013']}`)

    // 改名 + 返回列表 + 重新打开
    const rename = await exec(win, `(async () => {
      ${ROOT_HELPER}
      const sleep = ms => new Promise(r => setTimeout(r, ms))
      const root = CALC_ROOT()
      root.querySelector('[data-tc="combo-name"]').click()
      await sleep(200)
      const input = root.querySelector('input[aria-label="组合名称"]')
      if (!input) return { ok: false, why: '改名输入框缺失' }
      input.focus(); input.select()
      return { ok: true }
    })()`)
    if (!rename.ok) problems.push('S10 ' + rename.why)
    for (let i = 0; i < 12; i++) { win.webContents.sendInputEvent({ type: 'char', keyCode: 'Backspace' }); await wait(20) }
    await typeText(win, '深渊测试队')
    await exec(win, `(() => {
      ${ROOT_HELPER}
      const root = CALC_ROOT()
      const input = root.querySelector('input[aria-label="组合名称"]')
      input?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
    })()`)
    await wait(500)
    const savedName = await exec(win, `(() => {
      ${ROOT_HELPER}
      const root = CALC_ROOT()
      return (root.querySelector('[data-tc="combo-name"]') || {}).textContent || null
    })()`)
    note('S10 改名后', { name: savedName })
    if (savedName !== '深渊测试队') problems.push(`S10 组合改名失败：${savedName}`)

    await wait(700)
    const comboReopened = await exec(win, `(async () => {
      ${ROOT_HELPER}
      const sleep = ms => new Promise(r => setTimeout(r, ms))
      const root = CALC_ROOT()
      root.querySelector('[data-tc="combo-back"]')?.click()
      for (let i = 0; i < 200 && !root.querySelector('[data-tc="combo-open"]'); i++) await sleep(50)
      const entry = [...root.querySelectorAll('[data-tc="combo-open"]')].find(b => (b.textContent || '').includes('深渊测试队'))
      if (!entry) return { ok: false, why: '存档列表里没有「深渊测试队」' }
      entry.click()
      for (let i = 0; i < 200 && !root.querySelector('[data-tc="material-row"]'); i++) await sleep(50)
      await sleep(600)
      const get = k => {
        const row = root.querySelector('[data-tc="material-row"][data-tc-key="' + k + '"]')
        return row ? (row.querySelector('[data-tc="need"]') || {}).textContent : null
      }
      return { ok: true, name: (root.querySelector('[data-tc="combo-name"]') || {}).textContent, mora: get(202), members: root.querySelectorAll('[data-tc="material-row"]').length > 0 }
    })()`)
    note('S10 从存档列表重新打开', comboReopened)
    if (!comboReopened.ok) problems.push('S10 ' + comboReopened.why)
    else {
      if (comboReopened.name !== '深渊测试队') problems.push(`S10 重开后名字不符：${comboReopened.name}`)
      if (comboReopened.mora !== '8,201,650') problems.push(`S10 重开后合计不符：${comboReopened.mora}`)
    }

  } catch (e) {
    problems.push('异常：' + (e && e.message ? e.message : String(e)))
  }

  // ── 控制台告警（React key 重复等）──
  if (consoleWarnings.length) {
    const uniq = [...new Set(consoleWarnings)]
    note('控制台告警', { count: uniq.length, samples: uniq.slice(0, 3) })
    for (const w of uniq.slice(0, 3)) problems.push('控制台告警：' + w)
  }

  console.log('\n=== 结果 ===')
  for (const r of results) console.log(JSON.stringify(r))
  if (problems.length) {
    console.log('\n❌ 问题：')
    for (const p of problems) console.log('  - ' + p)
    finish({ ok: false, problems, results }, 1)
  } else {
    console.log('\n✅ 全部场景通过')
    finish({ ok: true, results }, 0)
  }
}

// ── 启动真实主进程（与其它 e2e 脚本一致：本脚本即 electron 入口，再 require 应用 main.js）──
let started = false
app.on('browser-window-created', (_e, win) => {
  if (started) return
  started = true
  win.webContents.once('did-finish-load', () => {
    run(win).catch(e => {
      console.log(`\n❌ 异常：${e && e.message ? e.message : e}`)
      finish({ ok: false, problems: ['异常：' + (e && e.message ? e.message : String(e))], results: [] }, 1)
    })
  })
})
setTimeout(() => { if (!started) { console.log('❌ watchdog: 窗口未创建'); finish({ ok: false, problems: ['watchdog: 窗口未创建'] }, 1) } }, 90000)
require(path.join(PROJECT_ROOT, 'electron', 'main.js'))
