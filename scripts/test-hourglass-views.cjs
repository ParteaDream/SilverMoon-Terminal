#!/usr/bin/env electron
/**
 * 时之沙（基准库对比）端到端回归 —— 重点是本次扩大的适用范围「幽境危战」。
 *
 * 做法：造一份改过几行的「外部基准库」（期次名 + 某个 BOSS 的血量与抗性），
 * 从终端打开时之沙、把这份 .db 投进去，看界面上真的多出一个「幽境危战」分类、
 * 期次名带版本号、差异路径是中文可读的、左右两栏分别是导入库与当前基准库的值。
 *
 * 判定标准（只看用户能看到的东西）：
 *   H1 四个分类都在场：角色 / 武器 / 圣遗物 / 幽境危战
 *   H2 只有幽境危战有差异时，结果页默认就停在该分类（不必用户手点一下）
 *   H3 期次条目写「版本 + 期次名」与差异条数（期次名 + 两个 BOSS 字段 = 3 处）
 *   H4 详情页默认是「页面视图」：左右两栏同时渲染两版页面、滚动同步、可缩放、
 *      有差异导航；切到「字段差异」后左右两栏各自渲染差异卡片（左=导入库改后的值）
 *   H5 未改动的分类（角色/武器/圣遗物）不报差异
 *   H6 页面视图：两栏内容、滚动同步、缩放、折叠与差异导航都工作
 *
 * ⚠️ 时之沙的「左 = 导入库、右 = 当前基准库」，所以改在外部库里，左栏看到的是改动后的值。
 *
 * Run: npm run test:hourglass:e2e
 *      npm run test:hourglass:e2e:nosandbox   （受限环境：无 GUI 沙箱）
 */
const { app, BrowserWindow } = require('electron')
const fs = require('fs')
const os = require('os')
const path = require('path')
const initSqlJs = require('sql.js')
const { installCleanupHook, sweepLeftovers } = require('./lib/sandbox.cjs')

sweepLeftovers(['silvermoon-hourglass-'])

if (process.env.SILVERMOON_TEST_NO_SANDBOX === '1') {
  app.commandLine.appendSwitch('no-sandbox')
  app.commandLine.appendSwitch('disable-gpu')
  app.disableHardwareAcceleration()
}

const PROJECT_ROOT = path.resolve(__dirname, '..')
const REAL_DATA = process.env.SILVERMOON_DATA_DIR || '/Users/stargomia/Files/GenshinWikiData'
const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'silvermoon-hourglass-'))
const profileDir = path.join(tmpRoot, 'profile')
const dataDir = path.join(tmpRoot, 'data')
fs.mkdirSync(profileDir, { recursive: true })
fs.mkdirSync(dataDir, { recursive: true })
for (const f of ['silvermoon_terminal.db', 'user.db', 'user.json']) {
  const src = path.join(REAL_DATA, f)
  if (fs.existsSync(src)) fs.copyFileSync(src, path.join(dataDir, f))
}
// 测试只要时之沙本身：
//   · 关掉开发者工具栏（界面干净，也不占底部 64px）
//   · 把时之沙放到终端桌面第一格 —— 桌面图标是用户自己的排布（默认空桌面），
//     测试环境不能指望别人机器上恰好摆着它
const userJsonPath = path.join(dataDir, 'user.json')
try {
  const cfg = JSON.parse(fs.readFileSync(userJsonPath, 'utf-8'))
  fs.writeFileSync(userJsonPath, JSON.stringify({
    ...cfg,
    devMode: false,
    terminalDesktopIcons: { ...(cfg.terminalDesktopIcons || {}), hourglass: { col: 0, row: 0 } },
  }, null, 2))
} catch (_) {
  fs.writeFileSync(userJsonPath, JSON.stringify({
    devMode: false, terminalDesktopIcons: { hourglass: { col: 0, row: 0 } },
  }, null, 2))
}
fs.writeFileSync(path.join(profileDir, 'config.json'),
  JSON.stringify({ dbDir: dataDir, activeBaseDb: 'silvermoon_terminal.db' }, null, 2))
app.setPath('userData', profileDir)
process.env.SILVERMOON_DISABLE_DEVTOOLS = '1'
Object.defineProperty(app, 'isPackaged', { value: true, configurable: true })

const basePath = path.join(dataDir, 'silvermoon_terminal.db')
const extPath = path.join(tmpRoot, 'external.db')

let finished = false
function cleanup() { try { fs.rmSync(tmpRoot, { recursive: true, force: true }) } catch (_) {} }
installCleanupHook(cleanup)
function finish(payload, code) {
  if (finished) return
  finished = true
  try { fs.writeSync(1, `\n===HOURGLASS===\n${JSON.stringify(payload, null, 2)}\n`) } catch (_) {}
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

/** 改动内容：期次名 + 该期第一个 BOSS 的血量与抗性 */
const EDITS = {
  challengeName: '烁煌之役·改',
  bossHp: '1234567',
  bossResist: '{"base":10,"6":70,"phys":-20}',
}

/** 取排序后的第 n 个 BOSS（与 hourglassDiff 的排序口径一致：险恶/无畏/绝境，再按序号） */
const BOSS_ORDER_SQL = `ORDER BY CASE difficulty
  WHEN 'treacherous' THEN 0 WHEN 'normal' THEN 0
  WHEN 'fearless' THEN 1 WHEN 'hard' THEN 1
  WHEN 'desperate' THEN 2 ELSE 99 END, boss_index`

/**
 * 造一份「外部基准库」：复制当前基准库，只改幽境危战的几行。
 * 返回改动前后的值，供界面断言比对。
 */
async function buildExternalDb() {
  const SQL = await initSqlJs()
  const db = new SQL.Database(fs.readFileSync(basePath))
  const pick = db.exec("SELECT id, name_zh FROM challenges WHERE type = 'perilous_trail' ORDER BY id DESC LIMIT 1")
  if (!pick.length || !pick[0].values.length) throw new Error('基准库里没有幽境危战数据')
  const [challengeId, originalName] = pick[0].values[0]

  const bossQuery = db.exec(`SELECT id, boss_hp, resistances FROM perilous_trail_bosses WHERE challenge_id = ${challengeId} ${BOSS_ORDER_SQL} LIMIT 1`)
  if (!bossQuery.length || !bossQuery[0].values.length) throw new Error('该期次没有 BOSS 行')
  const [bossId, originalHp, originalResist] = bossQuery[0].values[0]

  db.run('UPDATE challenges SET name_zh = ? WHERE id = ?', [EDITS.challengeName, challengeId])
  db.run('UPDATE perilous_trail_bosses SET boss_hp = ?, resistances = ? WHERE id = ?',
    [EDITS.bossHp, EDITS.bossResist, bossId])
  fs.writeFileSync(extPath, Buffer.from(db.export()))
  db.close()
  return { challengeId, originalName, bossId, originalHp, originalResist }
}

/** 结果页可见内容：分类 Tab（含角标数字）与当前分类的条目 */
const PROBE_RESULT = `(() => {
  const tabs = [...document.querySelectorAll('[data-hourglass-tab]')].map(b => ({
    key: b.getAttribute('data-hourglass-tab'),
    text: b.textContent.replace(/\\s+/g, ' ').trim(),
    active: b.className.includes('bg-indigo-500/20'),
  }))
  const items = [...document.querySelectorAll('[data-hourglass-item]')].map(b => ({
    id: b.getAttribute('data-hourglass-item'),
    text: b.textContent.replace(/\\s+/g, ' ').trim(),
  }))
  return { tabs, items }
})()`

/** 详情页：左右两栏的差异卡片（路径 + 值） */
const PROBE_DETAIL = `(() => {
  const cards = [...document.querySelectorAll('[data-hourglass-diff]')].map(c => ({
    side: c.getAttribute('data-hourglass-side'),
    path: c.querySelector('p')?.textContent?.trim() || '',
    text: c.textContent.replace(/\\s+/g, ' ').trim(),
  }))
  return {
    count: cards.length,
    old: cards.filter(c => c.side === 'old'),
    cur: cards.filter(c => c.side === 'new'),
    title: document.querySelector('h2')?.textContent?.trim() || '',
  }
})()`

/** 页面视图：两栏内容 / 滚动位置 / 缩放 / 差异计数 */
const PROBE_PAGE = `(() => {
  const cols = [...document.querySelectorAll('[data-hourglass-page-content]')].map(c => ({
    side: c.getAttribute('data-hourglass-page-content'),
    text: c.textContent.replace(/\\s+/g, ' ').trim(),
    pairs: c.querySelectorAll('[data-page-pair]').length,
    zoom: c.style.zoom || '',
  }))
  const scrolls = [...document.querySelectorAll('[data-hourglass-page-scroll]')].map(el => ({
    side: el.getAttribute('data-hourglass-page-scroll'),
    top: el.scrollTop,
  }))
  return {
    cols,
    scrolls,
    counter: document.querySelector('[data-page-diff-counter]')?.textContent?.trim() || '',
  }
})()`

const rendererErrors = []
let started = false
let info = null
// 外部基准库的准备与主进程启动并行跑；界面流程开始前 await 它，避免读到半成品
let prepError = null
const prepPromise = buildExternalDb()
  .then(res => { info = res; return res })
  .catch(e => { prepError = e; return null })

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
      await prepPromise
      if (prepError) throw new Error(`准备外部基准库失败: ${prepError.message}`)
      await waitFor(win, `!!document.querySelector('main')`, 'main')
      await wait(1200)

      // ── 打开终端 → 时之沙 ──
      await exec(win, `if (!location.hash.includes('/terminal')) location.hash = '#/terminal'`)
      await waitFor(win, `!!document.querySelector('[data-desktop-icon="hourglass"]')`, '时之沙桌面图标')
      await exec(win, `document.querySelector('[data-desktop-icon="hourglass"]').click()`)
      await waitFor(win, `!!document.querySelector('[data-hourglass-drop]')`, '时之沙导入区')
      await wait(300)

      // ── 把外部基准库投进去（合成 drop：事件里带 text/plain 路径）──
      const dropped = await exec(win, `(() => {
        const zone = document.querySelector('[data-hourglass-drop]')
        if (!zone) return { ok: false, error: '没有导入区' }
        const dt = new DataTransfer()
        dt.setData('text/plain', ${JSON.stringify(extPath)})
        zone.dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true }))
        return { ok: true }
      })()`)
      if (!dropped.ok) throw new Error(dropped.error)
      await waitFor(win, `document.querySelectorAll('[data-hourglass-tab]').length > 0`, '对比结果页', 60000)
      await wait(400)

      const result = await exec(win, PROBE_RESULT)
      const keys = result.tabs.map(t => t.key)
      const activeTab = (result.tabs.find(t => t.active) || {}).key
      const item = result.items[0] || {}

      // H1：四个分类都在场
      const h1 = []
      for (const k of ['characters', 'weapons', 'artifacts', 'perilous_trail']) {
        if (!keys.includes(k)) h1.push(`缺少分类 ${k}（实际：${keys.join('/')}）`)
      }
      if (!result.tabs.some(t => t.text.includes('幽境危战'))) h1.push('分类里没有「幽境危战」字样')
      results.push({ name: '时之沙分类（含幽境危战）', problems: h1, pass: h1.length === 0, tabs: result.tabs })

      // H2：默认停在有差异的幽境危战分类
      const h2 = []
      if (activeTab !== 'perilous_trail') h2.push(`默认分类应为 perilous_trail（只有它有差异），实际 ${activeTab}`)
      results.push({ name: '默认分类落在有差异的那一类', problems: h2, pass: h2.length === 0, activeTab, tabs: result.tabs })

      // H3：期次条目：版本 + 期次名 + 3 处差异（期次名 + BOSS 血量 + BOSS 抗性）
      const h3 = []
      if (result.items.length !== 1) h3.push(`幽境危战应列出 1 个期次，实际 ${result.items.length}`)
      if (!/^\d+\.\d+\s/.test(item.text || '')) h3.push(`期次名应带版本号（如「7.1 烁煌之役」），实际「${item.text}」`)
      // ⚠️ 列表/标题上的名字取「当前基准库」那条（时之沙是拿当前库当主视角，
      //    导入库只在左右对比里出现），所以这里应当是原名字而不是导入库里的改名
      if (info && info.originalName && !(item.text || '').includes(info.originalName)) {
        h3.push(`期次名应显示当前基准库的名字「${info.originalName}」，实际「${item.text}」`)
      }
      if ((item.text || '').includes(EDITS.challengeName)) h3.push(`列表里不该出现导入库的改名：${item.text}`)
      if (!/3\s*处差异/.test(item.text || '')) h3.push(`应报 3 处差异（期次名 + 血量 + 抗性），实际「${item.text}」`)
      results.push({ name: '幽境危战条目（名称与差异条数）', problems: h3, pass: h3.length === 0, items: result.items })

      // H5：未改动的分类不报差异
      const h5 = []
      for (const t of result.tabs.filter(t => t.key !== 'perilous_trail')) {
        const m = t.text.match(/(\d+)\s*$/)
        if (m && Number(m[1]) > 0) h5.push(`${t.key} 不应有差异，却显示 ${m[1]} 条`)
      }
      results.push({ name: '未改动的分类不报差异', problems: h5, pass: h5.length === 0, tabs: result.tabs })

      // ── H4/H6：进入详情，默认页面视图 ──
      await exec(win, `document.querySelector('[data-hourglass-item]').click()`)
      await waitFor(win, `!!document.querySelector('[data-hourglass-page]')`, '页面视图', 20000)
      await wait(500)
      const pageProbe = await exec(win, PROBE_PAGE)
      const h6 = []
      if (pageProbe.cols.length !== 2) h6.push(`页面视图应有左右两栏，实际 ${pageProbe.cols.length}`)
      const oldCol = pageProbe.cols.find(c => c.side === 'old')
      const newCol = pageProbe.cols.find(c => c.side === 'new')
      if (!oldCol || !newCol) h6.push('页面视图缺少 old/new 栏')
      if (oldCol && newCol && oldCol.pairs !== newCol.pairs) {
        h6.push(`两栏配对行数应一致，实际 ${oldCol.pairs} / ${newCol.pairs}`)
      }
      if (oldCol && !oldCol.text.includes(EDITS.challengeName)) h6.push('左栏页面没显示改后的期次名')
      if (newCol && info?.originalName && !newCol.text.includes(info.originalName)) h6.push('右栏页面没显示原期次名')
      if (oldCol && !oldCol.text.includes(EDITS.bossHp)) h6.push('左栏页面没显示改后的血量')
      if (oldCol && !oldCol.text.includes('70%')) h6.push('左栏页面没显示改后的抗性 70%')
      if (!/\d+\s*\/\s*\d+/.test(pageProbe.counter)) h6.push(`差异计数格式异常：${pageProbe.counter}`)

      // 滚动同步：滚左栏，右栏跟随
      await exec(win, `(() => {
        const el = document.querySelector('[data-hourglass-page-scroll="old"]')
        el.scrollTop = 120
        el.dispatchEvent(new Event('scroll'))
      })()`)
      await wait(150)
      const synced = await exec(win, PROBE_PAGE)
      const oldTop = synced.scrolls.find(s => s.side === 'old')?.top ?? 0
      const newTop = synced.scrolls.find(s => s.side === 'new')?.top ?? 0
      if (Math.abs(oldTop - newTop) > 2) h6.push(`滚动未同步：old=${oldTop} new=${newTop}`)

      // 缩放：点两次放大，两栏一起变
      await exec(win, `document.querySelector('[data-page-zoom-in]').click(); document.querySelector('[data-page-zoom-in]').click()`)
      await wait(120)
      const zoomed = await exec(win, PROBE_PAGE)
      const zOld = Number(zoomed.cols.find(c => c.side === 'old')?.zoom || 0)
      const zNew = Number(zoomed.cols.find(c => c.side === 'new')?.zoom || 0)
      if (!(zOld > 1 && Math.abs(zOld - zNew) < 0.001)) h6.push(`缩放未同步：old=${zOld} new=${zNew}`)
      await exec(win, `document.querySelector('[data-page-zoom-reset]').click()`)

      // 折叠：收起「BOSS 信息」后，两栏的行一起消失（仍保持等高配对）
      const bossSectionKey = await exec(win, `document.querySelector('[data-page-section-toggle]')?.getAttribute('data-page-section-toggle') || ''`)
      const pairsBefore = (await exec(win, PROBE_PAGE)).cols.find(c => c.side === 'old')?.pairs ?? 0
      if (bossSectionKey) {
        await exec(win, `document.querySelector('[data-page-section-toggle="${bossSectionKey}"]').click()`)
        await wait(150)
        const collapsed = await exec(win, PROBE_PAGE)
        const pairsOld = collapsed.cols.find(c => c.side === 'old')?.pairs ?? 0
        const pairsNew = collapsed.cols.find(c => c.side === 'new')?.pairs ?? 0
        if (pairsOld !== pairsNew) h6.push(`折叠后两栏行数不一致：${pairsOld} / ${pairsNew}`)
        if (pairsOld >= pairsBefore) h6.push(`折叠后行数没有减少：${pairsBefore} → ${pairsOld}`)
        await exec(win, `document.querySelector('[data-page-section-toggle="${bossSectionKey}"]').click()`)
        await wait(150)
      }

      // 差异导航：点「下一处」，计数变化
      const counterBefore = (await exec(win, PROBE_PAGE)).counter
      await exec(win, `document.querySelector('[data-page-diff-next]').click()`)
      await wait(200)
      const counterAfter = (await exec(win, PROBE_PAGE)).counter
      if (counterBefore === counterAfter) h6.push(`差异导航没有前进：${counterBefore}`)
      results.push({ name: '页面视图（双栏 / 同步滚动 / 缩放 / 折叠 / 差异导航）', problems: h6, pass: h6.length === 0, pageProbe: { cols: pageProbe.cols.map(c => ({ side: c.side, pairs: c.pairs, zoom: c.zoom })), counter: pageProbe.counter, scrolls: pageProbe.scrolls } })

      // ── H4：切到「字段差异」，看左右两栏与可读路径 ──
      await exec(win, `document.querySelector('[data-hourglass-mode="fields"]').click()`)
      await waitFor(win, `document.querySelectorAll('[data-hourglass-diff]').length > 0`, '差异详情', 20000)
      await wait(300)
      const detail = await exec(win, PROBE_DETAIL)
      const h4 = []
      const oldPaths = detail.old.map(c => c.path)
      const expectPaths = ['中文名', 'BOSS1 > 血量', 'BOSS1 > 抗性']
      if (JSON.stringify(oldPaths) !== JSON.stringify(expectPaths)) {
        h4.push(`导入库侧差异路径应为 ${JSON.stringify(expectPaths)}，实际 ${JSON.stringify(oldPaths)}`)
      }
      if (detail.count !== 6) h4.push(`左右两栏各 3 张差异卡，共应 6 张，实际 ${detail.count}`)
      const oldText = detail.old.map(c => c.text).join(' | ')
      const curText = detail.cur.map(c => c.text).join(' | ')
      if (!oldText.includes(EDITS.challengeName)) h4.push('左栏（导入库）没显示改后的期次名')
      if (!oldText.includes(EDITS.bossHp)) h4.push('左栏（导入库）没显示改后的血量')
      if (!oldText.includes('70%') && !oldText.includes(EDITS.bossResist)) h4.push('左栏（导入库）没显示改后的抗性')
      if (curText.includes(EDITS.challengeName)) h4.push('右栏（当前基准库）不该出现导入库的新名字')
      if (info && info.originalName && !curText.includes(info.originalName)) h4.push('右栏（当前基准库）没显示原期次名')
      if (info && info.originalHp != null && !curText.includes(String(info.originalHp))) h4.push('右栏（当前基准库）没显示原血量')
      if (info && info.originalName && !detail.title.includes(info.originalName)) {
        h4.push(`详情标题应显示当前基准库的名字「${info.originalName}」，实际「${detail.title}」`)
      }
      results.push({
        name: '幽境危战差异详情（左右两栏）',
        problems: h4, pass: h4.length === 0,
        oldPaths, detail,
      })

      if (rendererErrors.length > 0) results.push({ name: '渲染错误', problems: rendererErrors.slice(0, 5), pass: false })
      const failed = results.filter(r => !r.pass)
      finish({ ok: failed.length === 0, failed: failed.length, results, edits: EDITS, info }, failed.length === 0 ? 0 : 1)
    } catch (e) {
      finish({ ok: false, error: e.message, results }, 1)
    }
  })
})

setTimeout(() => finish({ ok: false, error: 'watchdog 240s' }, 1), 240000)

// ⚠️ 必须同步 require 主进程：它在模块顶层注册自定义协议，
// 而 registerSchemesAsPrivileged 只能在 app ready 之前调用（异步等一下就会报错）。
try {
  require(path.join(PROJECT_ROOT, 'electron', 'main.js'))
} catch (e) {
  finish({ ok: false, error: `启动失败: ${e.message}` }, 1)
}
