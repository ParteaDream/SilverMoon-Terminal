#!/usr/bin/env electron
/**
 * 旅记 / Quest 档案端到端回归（真实 Electron 主进程 + 临时目录）
 *
 * 覆盖：
 *   1. 空目录建库后自动导入 electron/quest-catalog.json（至少 1737 章）
 *   2. /quests 目录页渲染五类标签与章节
 *   3. 预置 quest.db 后，/quests/2001 阅读页渲染章节 / 任务 / 角色对话 / 旁白
 *   4. 阅读页「问 AI」把任务上下文预填进 AI 输入框（不自动发送）
 *   5. 非开发者模式 quest-sync 被主进程拒绝
 *
 * 不联网。Run:
 *   env -u ELECTRON_RUN_AS_NODE electron scripts/test-quest-e2e.cjs
 */
const { app } = require('electron')
const fs = require('fs')
const os = require('os')
const path = require('path')
const initSqlJs = require('sql.js')
const { installCleanupHook, sweepLeftovers } = require('./lib/sandbox.cjs')

app.commandLine.appendSwitch('no-sandbox')
app.commandLine.appendSwitch('disable-gpu')

sweepLeftovers(['silvermoon-quest-test-'])

const PROJECT_ROOT = path.resolve(__dirname, '..')
const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'silvermoon-quest-test-'))
const profileDir = path.join(tmpRoot, 'profile')
const dataDir = path.join(tmpRoot, 'data')
fs.mkdirSync(profileDir, { recursive: true })
fs.mkdirSync(dataDir, { recursive: true })
fs.writeFileSync(path.join(profileDir, 'config.json'),
  JSON.stringify({ dbDir: dataDir, activeBaseDb: 'silvermoon_terminal.db' }, null, 2))
app.setPath('userData', profileDir)
Object.defineProperty(app, 'isPackaged', { value: true, configurable: true })
process.env.SILVERMOON_DISABLE_DEVTOOLS = '1'

let finished = false
function cleanup() { try { fs.rmSync(tmpRoot, { recursive: true, force: true }) } catch (_) {} }
installCleanupHook(cleanup)
function finish(payload, code) {
  if (finished) return
  finished = true
  try {
    fs.writeFileSync('/tmp/quest-e2e-result.json', JSON.stringify(payload, null, 2))
    fs.writeSync(1, `\n===QUEST-E2E===\n${JSON.stringify(payload, null, 2)}\n`)
  } catch (_) {}
  process.exitCode = code
  setTimeout(() => { try { app.exit(code) } catch (_) { process.exit(code) } }, 200)
}

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))
async function waitFor(win, expression, timeoutMs = 20000, label = expression) {
  const started = Date.now()
  let lastError = ''
  while (Date.now() - started < timeoutMs) {
    try {
      const value = await win.webContents.executeJavaScript(expression, true)
      if (value) return value
    } catch (e) { lastError = e.message }
    await sleep(250)
  }
  throw new Error(`等待超时：${label}${lastError ? `（${lastError}）` : ''}`)
}

async function screenshot(win, name) {
  try {
    win.webContents.invalidate()
    await sleep(350)
    const image = await win.capturePage()
    fs.writeFileSync(`/tmp/quest-${name}.png`, image.toPNG())
  } catch (_) {}
}

/** 预置一个最小 quest.db：一章、一任务、两步（角色对话 + 旁白 + 备选） */
async function writeQuestDb() {
  const SQL = await initSqlJs({ locateFile: f => path.join(PROJECT_ROOT, 'node_modules/sql.js/dist', f) })
  const db = new SQL.Database()
  db.run(`
    CREATE TABLE quest_meta (id INTEGER PRIMARY KEY CHECK (id = 1), source_url TEXT, fetched_at TEXT,
      chapter_count INTEGER NOT NULL DEFAULT 0, quest_count INTEGER NOT NULL DEFAULT 0,
      step_count INTEGER NOT NULL DEFAULT 0, line_count INTEGER NOT NULL DEFAULT 0, char_count INTEGER NOT NULL DEFAULT 0);
    CREATE TABLE quest_chapters (id TEXT PRIMARY KEY, type TEXT NOT NULL, chapter_num TEXT, title TEXT NOT NULL,
      icon TEXT, route TEXT, quest_count INTEGER NOT NULL DEFAULT 0, step_count INTEGER NOT NULL DEFAULT 0,
      line_count INTEGER NOT NULL DEFAULT 0, char_count INTEGER NOT NULL DEFAULT 0, synced_at TEXT);
    CREATE TABLE quests (id TEXT PRIMARY KEY, chapter_id TEXT NOT NULL, title TEXT NOT NULL, description TEXT,
      reward_json TEXT, npc_json TEXT, sort_index INTEGER NOT NULL DEFAULT 0,
      line_count INTEGER NOT NULL DEFAULT 0, char_count INTEGER NOT NULL DEFAULT 0);
    CREATE TABLE quest_steps (step_key TEXT PRIMARY KEY, chapter_id TEXT NOT NULL, quest_id TEXT NOT NULL,
      step_index INTEGER NOT NULL DEFAULT 0, title TEXT, description TEXT, hidden INTEGER NOT NULL DEFAULT 0,
      lines_json TEXT, line_count INTEGER NOT NULL DEFAULT 0, char_count INTEGER NOT NULL DEFAULT 0);
  `)
  const lines1 = JSON.stringify([
    { role: '凯亚', text: '哦，感谢千风。Traveler，你的出现一定是神对我的恩赐。', kind: 'dialog' },
    { role: '', text: '【测试旁白】海风拂过礁石，远处传来船歌。', black: true, kind: 'narrator' },
  ])
  const lines2 = JSON.stringify([
    { dialogKey: '1', role: '派蒙', text: '这里就是海盗藏宝的地方吗？', kind: 'dialog', next: '2' },
    { dialogKey: '2', role: '旅人', text: '', kind: 'choice', next: '', options: [
      { text: '应该是吧。', next: '3' },
      { text: '再找找看。', next: '4' },
    ] },
    { dialogKey: '3', role: '凯亚', text: '那就直接问问当地人。', kind: 'dialog', next: '5' },
    { dialogKey: '4', role: '凯亚', text: '别急，先看看周围有没有机关。', kind: 'dialog', next: '5' },
    { dialogKey: '5', role: '凯亚', text: '潮声里藏着答案。', kind: 'dialog', next: '' },
  ])
  db.run(`INSERT INTO quest_meta (id, source_url, fetched_at, chapter_count, quest_count, step_count, line_count, char_count)
          VALUES (1, 'https://gi.yatta.moe/chs/archive/quest', '2026-10-27T00:00:00.000Z', 1, 1, 2, 5, 200)`)
  db.run(`INSERT INTO quest_chapters (id, type, chapter_num, title, icon, route, quest_count, step_count, line_count, char_count, synced_at)
          VALUES ('2001', 'lq', '第一章', '测试章·海盗秘宝', 'UI_ChapterIcon_Mengde', '/quests/2001', 1, 2, 5, 200, '2026-10-27T00:00:00.000Z')`)
  db.run(`INSERT INTO quests (id, chapter_id, title, description, reward_json, npc_json, sort_index, line_count, char_count)
          VALUES ('2001', '2001', '海盗秘宝', '测试用任务描述：凯亚的谜题。', '[{"id":201,"icon":"UI_ItemIcon_201","count":30,"type":"原石"}]', '[{"name":"凯亚"},{"name":"派蒙"}]', 0, 5, 200)`)
  db.run(`INSERT INTO quest_steps (step_key, chapter_id, quest_id, step_index, title, description, hidden, lines_json, line_count, char_count)
          VALUES ('2001:2001:0', '2001', '2001', 0, '凯亚的谜题', '与凯亚交谈', 0, ?, 2, 80)`, [lines1])
  db.run(`INSERT INTO quest_steps (step_key, chapter_id, quest_id, step_index, title, description, hidden, lines_json, line_count, char_count)
          VALUES ('2001:2001:1', '2001', '2001', 1, '凯亚的收获', '', 0, ?, 3, 120)`, [lines2])
  fs.writeFileSync(path.join(dataDir, 'quest.db'), Buffer.from(db.export()))
  db.close()

  // 图包资源用 1x1 PNG 占位，验证 local-media 从图包读取图标（数据目录本身即无图包时的图包根）
  const iconDir = path.join(dataDir, 'Quest')
  fs.mkdirSync(iconDir, { recursive: true })
  const pixel = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64')
  fs.writeFileSync(path.join(iconDir, 'UI_ChapterIcon_Mengde.png'), pixel)
  fs.writeFileSync(path.join(iconDir, 'UI_ItemIcon_201.png'), pixel)
}

let started = false
const results = []
app.on('browser-window-created', (_e, win) => {
  if (started) return
  win.webContents.on('console-message', (_evt, level, message) => {
    if (level >= 2) console.error('[renderer]', message)
  })
  win.webContents.once('did-finish-load', async () => {
    if (started) return
    started = true
    try {
      await writeQuestDb()
      await sleep(600)
      const init = await win.webContents.executeJavaScript('window.electronAPI.initDatabase()', true)
      if (!init || !init.success) throw new Error('initDatabase 失败：' + JSON.stringify(init))
      results.push({ name: 'initDatabase', pass: true, detail: init.message })
      await win.webContents.reload()
      await waitFor(win, '!!window.electronAPI && !!document.querySelector("[data-app-root]")', 30000, 'React 挂载')
      await sleep(1200)

      const db = await win.webContents.executeJavaScript(`(async () => {
        const one = async (sql) => (await window.electronAPI.dbQuery(sql, [])).data?.[0] || {}
        return {
          catalog: (await one('SELECT COUNT(*) AS cnt FROM quest_catalog')).cnt,
          aq: (await one("SELECT COUNT(*) AS cnt FROM quest_catalog WHERE type='aq'")).cnt,
          status: await window.electronAPI.questDbStatus(),
        }
      })()`, true)
      results.push({
        name: 'auto-catalog',
        pass: Number(db.catalog) >= 1737 && Number(db.aq) >= 51 && db.status?.installed === true && Number(db.status?.chapterCount) === 1,
        detail: db,
      })

      // 目录页（宽屏下应为多列）
      win.setSize(1440, 1000)
      await sleep(400)
      await win.webContents.executeJavaScript(`window.location.hash = '#/quests'`, true)
      await waitFor(win, '!!document.querySelector("[data-quest-catalog]")', 20000, '旅记目录页')
      await sleep(600)
      const catalog = await win.webContents.executeJavaScript(`(() => {
        const root = document.querySelector('[data-quest-catalog]')
        const text = root ? root.innerText : ''
        return {
          heading: text.includes('旅记'),
          types: ['魔神任务', '传说任务', '活动任务', '世界任务', '委托'].every(t => text.includes(t)),
          cards: root ? root.querySelectorAll('[data-quest-chapter]').length : 0,
          columns: (() => {
            const items = [...document.querySelectorAll('[data-quest-chapter]')].slice(0, 12)
            if (!items.length) return 0
            const top = Math.round(items[0].getBoundingClientRect().top)
            return items.filter(item => Math.round(item.getBoundingClientRect().top) === top).length
          })(),
          text: text.slice(0, 300),
        }
      })()`, true)
      await screenshot(win, '01a-catalog-default')
      // 目录已去掉「全部」tab，默认落在魔神任务；该分类全部章节会一次展示，没有「再显示」。
      const initialCards = await win.webContents.executeJavaScript(`document.querySelectorAll('[data-quest-chapter]').length`, true)
      const tabs = await win.webContents.executeJavaScript(`(() => {
        const all = document.querySelector('[data-quest-tab="all"]')
        const aq = document.querySelector('[data-quest-tab="aq"]')
        const more = [...document.querySelectorAll('[data-quest-catalog] button')].find(b => (b.innerText || '').includes('再显示'))
        return { allTabGone: !all, defaultAq: !!aq && aq.getAttribute('aria-pressed') === 'true', hasMore: !!more }
      })()`, true)
      // 切到传说任务时同样直接展示该分类全部章节
      const typed = await win.webContents.executeJavaScript(`(async () => {
        const chip = [...document.querySelectorAll('[data-quest-catalog] button')].find(b => (b.innerText || '').trim().startsWith('传说任务') && (b.className || '').includes('rounded-full'))
        if (!chip) return { clicked: false }
        chip.click()
        await new Promise(r => setTimeout(r, 350))
        return { clicked: true, cards: document.querySelectorAll('[data-quest-chapter]').length }
      })()`, true)
      results.push({
        name: 'catalog-page',
        pass: catalog.heading && catalog.types && catalog.columns >= 2 && tabs.allTabGone && tabs.defaultAq && initialCards >= 50 && !tabs.hasMore && typed.clicked && typed.cards >= 80,
        detail: { ...catalog, initialCards, ...tabs, typed },
      })
      await screenshot(win, '01-catalog')

      // 返回恢复：切到传说任务、滚动后打开章节，返回时应恢复 tab 与滚动位置
      const restoreClicked = await win.webContents.executeJavaScript(`(async () => {
        const wait = ms => new Promise(r => setTimeout(r, ms))
        const root = document.querySelector('[data-quest-catalog]')
        const chip = document.querySelector('[data-quest-tab="lq"]')
        if (!root || !chip) return { clicked: false }
        chip.click()
        await wait(400)
        root.scrollTop = 700
        await wait(250)
        const before = root.scrollTop
        const card = document.querySelector('[data-quest-chapter]')
        const id = card ? card.getAttribute('data-quest-chapter') : ''
        if (card) card.click()
        return { clicked: !!card, id, before }
      })()`, true)
      await waitFor(win, '!!document.querySelector("[data-quest-detail]")', 20000, '从目录打开章节')
      await win.webContents.executeJavaScript(`(() => {
        const back = [...document.querySelectorAll('[data-quest-detail] button')].find(b => (b.innerText || '').trim() === '旅记')
        if (back) back.click()
        return !!back
      })()`, true)
      await waitFor(win, '!!document.querySelector("[data-quest-catalog]")', 20000, '返回旅记目录')
      await sleep(700)
      const restoreState = await win.webContents.executeJavaScript(`(() => {
        const root = document.querySelector('[data-quest-catalog]')
        const chip = document.querySelector('[data-quest-tab="lq"]')
        return {
          active: chip ? chip.getAttribute('aria-pressed') === 'true' : false,
          scrollTop: root ? Math.round(root.scrollTop) : 0,
          cards: document.querySelectorAll('[data-quest-chapter]').length,
        }
      })()`, true)
      await screenshot(win, '01c-catalog-restored')
      results.push({
        name: 'catalog-restore',
        pass: restoreClicked.clicked && restoreClicked.before > 100 && restoreState.active && restoreState.scrollTop > 100,
        detail: { ...restoreClicked, ...restoreState },
      })

      // 对话人搜索：搜索框输入「凯亚」应命中 quest.db 里的说话人（标题里没有这两个字），
      // 卡片出现对话人摘要；点开后阅读页带 ?q= 自动在正文里标出。
      const speakerSearch = await win.webContents.executeJavaScript(`(async () => {
        const input = document.querySelector('[data-quest-catalog] input[aria-label="搜索旅记章节或对话人"]')
        if (!input) return { hasInput: false }
        const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set
        setter.call(input, '凯亚')
        input.dispatchEvent(new Event('input', { bubbles: true }))
        const started = Date.now()
        let card = null
        while (Date.now() - started < 8000) {
          card = document.querySelector('[data-quest-chapter="2001"]')
          if (card && card.querySelector('[data-quest-speaker-hit]')) break
          await new Promise(r => setTimeout(r, 150))
        }
        return {
          hasInput: true,
          found: !!card,
          chip: card && card.querySelector('[data-quest-speaker-hit]') ? card.querySelector('[data-quest-speaker-hit]').innerText.trim() : '',
          hint: (document.querySelector('[data-quest-speaker-hint]') || {}).innerText || '',
        }
      })()`, true)
      results.push({
        name: 'catalog-speaker-search',
        pass: speakerSearch.found && speakerSearch.chip.includes('凯亚') && speakerSearch.hint.includes('对话人命中'),
        detail: speakerSearch,
      })
      await screenshot(win, '01d-catalog-speaker')

      const openedBySpeaker = await win.webContents.executeJavaScript(`(() => {
        const card = document.querySelector('[data-quest-chapter="2001"]')
        if (!card) return false
        card.click()
        return true
      })()`, true)
      await waitFor(win, '!!document.querySelector("[data-quest-detail]") && !!document.querySelector("[data-quest-findbar] input")', 20000, '从对话人打开章节')
      await sleep(900)
      const seededFind = await win.webContents.executeJavaScript(`(() => {
        const input = document.querySelector('[data-quest-findbar] input')
        const hit = window.CSS && window.CSS.highlights ? window.CSS.highlights.get('silvermoon-search') : null
        return {
          query: input ? input.value : '',
          ranges: hit ? hit.size : 0,
          badge: !!document.querySelector('[data-search-hit-badge]'),
          frame: !!document.querySelector('[data-search-hit-frame]'),
          url: window.location.hash,
        }
      })()`, true)
      results.push({
        name: 'detail-seed-highlight',
        pass: openedBySpeaker && seededFind.query === '凯亚' && seededFind.ranges > 0 && seededFind.badge && seededFind.url.includes('q='),
        detail: seededFind,
      })
      await screenshot(win, '01e-detail-seed-highlight')
      // 清掉高亮，避免影响后面的选择分支 / 步骤目录检查
      await win.webContents.executeJavaScript(`(() => {
        const btn = document.querySelector('[data-quest-findbar] button[aria-label="清除本文搜索"]')
        if (btn) btn.click()
        return !!btn
      })()`, true)
      await sleep(400)

      // 阅读页
      await win.webContents.executeJavaScript(`window.location.hash = '#/quests/2001'`, true)
      await waitFor(win, '!!document.querySelector("[data-quest-detail]") && document.body.innerText.includes("海盗秘宝")', 20000, '旅记阅读页')
      await sleep(500)
      const detail = await win.webContents.executeJavaScript(`(() => {
        const root = document.querySelector('[data-quest-detail]')
        const text = root ? root.innerText : ''
        const images = [...document.querySelectorAll('img')].filter(img => img.naturalWidth > 0).length
        return {
          title: text.includes('测试章·海盗秘宝'),
          task: text.includes('海盗秘宝'),
          kaeya: text.includes('凯亚'),
          narration: text.includes('海风拂过礁石'),
          choice: text.includes('选择回应') && text.includes('应该是吧。') && text.includes('再找找看。'),
          reward: text.includes('原石 ×30'),
          stepIndex: !!document.querySelector('button[title="凯亚的谜题"]'),
          askAi: !!([...document.querySelectorAll('button')].find(b => (b.innerText || '').includes('问 AI'))),
          images,
        }
      })()`, true)
      results.push({
        name: 'detail-page',
        pass: detail.title && detail.task && detail.kaeya && detail.narration && detail.choice && detail.reward && detail.stepIndex && detail.askAi && detail.images >= 2,
        detail,
      })
      await screenshot(win, '02-detail')

      // 阅读页「在本文中搜索」：输入 + 回车应高亮命中、画取景框；
      // 点 × 清除后高亮与角标都要消失。
      const manualFind = await win.webContents.executeJavaScript(`(async () => {
        const input = document.querySelector('[data-quest-findbar] input')
        if (!input) return { hasInput: false }
        const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set
        setter.call(input, '潮声')
        input.dispatchEvent(new Event('input', { bubbles: true }))
        input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
        const started = Date.now()
        let ranges = 0
        let badge = false
        let frame = false
        while (Date.now() - started < 5000) {
          const hit = window.CSS && window.CSS.highlights ? window.CSS.highlights.get('silvermoon-search') : null
          ranges = hit ? hit.size : 0
          badge = !!document.querySelector('[data-search-hit-badge]')
          frame = !!document.querySelector('[data-search-hit-frame]')
          if (ranges > 0 && badge) break
          await new Promise(r => setTimeout(r, 120))
        }
        const label = (document.querySelector('[data-quest-findbar] [data-search-highlight-ignore]') || {}).innerText || ''
        const clear = document.querySelector('[data-quest-findbar] button[aria-label="清除本文搜索"]')
        if (clear) clear.click()
        await new Promise(r => setTimeout(r, 500))
        const after = window.CSS && window.CSS.highlights ? window.CSS.highlights.get('silvermoon-search') : null
        const clearedRanges = after ? after.size : 0
        const clearedBadge = !!document.querySelector('[data-search-hit-badge]')
        const clearedInput = (document.querySelector('[data-quest-findbar] input') || {}).value || ''
        // Esc 只清本文搜索：不能被全局「Esc 返回侧栏」抢走焦点
        const again = document.querySelector('[data-quest-findbar] input')
        setter.call(again, '凯亚')
        again.dispatchEvent(new Event('input', { bubbles: true }))
        again.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
        await new Promise(r => setTimeout(r, 700))
        again.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
        await new Promise(r => setTimeout(r, 500))
        const escaped = window.CSS && window.CSS.highlights ? window.CSS.highlights.get('silvermoon-search') : null
        return {
          hasInput: true,
          ranges,
          badge,
          frame,
          label,
          clearedRanges,
          clearedBadge,
          clearedInput,
          escKeepsFocus: document.activeElement === again,
          escCleared: (escaped ? escaped.size : 0) === 0,
          escInput: again.value,
        }
      })()`, true)
      results.push({
        name: 'detail-find',
        pass: manualFind.hasInput && manualFind.ranges > 0 && manualFind.badge && manualFind.frame
          && manualFind.label.includes('潮声') && manualFind.clearedRanges === 0
          && !manualFind.clearedBadge && manualFind.clearedInput === ''
          && manualFind.escKeepsFocus && manualFind.escCleared && manualFind.escInput === '',
        detail: manualFind,
      })
      await screenshot(win, '02a-detail-find')

      // 查找条外观：内部输入必须是透明的（玻璃输入框规则不能给它套直角亮块），
      // 浏览器焦点框整体隐藏，焦点反馈只留外层 focus-within 描边。
      const findbarLook = await win.webContents.executeJavaScript(`(async () => {
        const bar = document.querySelector('[data-quest-findbar]')
        if (!bar) return { found: false }
        const input = bar.querySelector('input')
        const settle = () => new Promise(r => setTimeout(r, 280))
        input.blur()
        await settle()
        const before = window.getComputedStyle(bar).borderColor
        input.focus()
        await settle()
        const inputStyle = window.getComputedStyle(input)
        const result = {
          found: true,
          inputBg: inputStyle.backgroundColor,
          inputOutlineStyle: inputStyle.outlineStyle,
          inputOutlineWidth: inputStyle.outlineWidth,
          inputBorderTopWidth: inputStyle.borderTopWidth,
          inputRadius: inputStyle.borderRadius,
          barRadius: window.getComputedStyle(bar).borderRadius,
          barBorderBefore: before,
          barBorderFocus: window.getComputedStyle(bar).borderColor,
        }
        input.blur()
        return result
      })()`, true)
      results.push({
        name: 'findbar-look',
        pass: findbarLook.found
          && findbarLook.inputBg === 'rgba(0, 0, 0, 0)'
          && findbarLook.inputOutlineStyle === 'none'
          && findbarLook.inputBorderTopWidth === '0px'
          && findbarLook.barBorderBefore !== findbarLook.barBorderFocus,
        detail: findbarLook,
      })

      // 选择第 2 项：分支文本切换、合流文本仍在
      const switched = await win.webContents.executeJavaScript(`(async () => {
        const btn = [...document.querySelectorAll('button')].find(b => (b.innerText || '').trim() === '再找找看。')
        if (!btn) return { found: false }
        btn.click()
        await new Promise(r => setTimeout(r, 350))
        const text = (document.querySelector('[data-quest-detail]') || document.body).innerText
        return {
          found: true,
          branch: text.includes('别急，先看看周围有没有机关。'),
          merged: text.includes('潮声里藏着答案。'),
          oldBranchGone: !text.includes('那就直接问问当地人。'),
        }
      })()`, true)
      results.push({ name: 'choice-switch', pass: switched.found && switched.branch && switched.merged && switched.oldBranchGone, detail: switched })

      // 宽屏步骤目录 + 回到顶部
      const outline = await win.webContents.executeJavaScript(`(async () => {
        const aside = [...document.querySelectorAll('aside')].find(a => (a.innerText || '').includes('步骤目录'))
        const steps = aside ? [...aside.querySelectorAll('button')].filter(b => /^\\d/.test((b.innerText || '').trim())) : []
        const root = document.querySelector('[data-quest-detail]')
        if (!root) return { exists: false, steps: 0 }
        root.scrollTop = 2200
        await new Promise(r => setTimeout(r, 400))
        const stickyTop = aside ? Math.round(aside.getBoundingClientRect().top) : -999
        const top = aside ? [...aside.querySelectorAll('button')].find(b => (b.innerText || '').includes('回到顶部')) : null
        const shown = !!top
        if (top) top.click()
        await new Promise(r => setTimeout(r, 900))
        const floatingBtn = [...document.querySelectorAll('button')].find(b => (b.getAttribute('aria-label') || '') === '回到顶部')
        const floatingHidden = !floatingBtn || getComputedStyle(floatingBtn).display === 'none'
        const devBar = [...document.querySelectorAll('div')].find(d => (d.innerText || '').startsWith('DEV') && d.className.includes('fixed') && d.className.includes('bottom-0'))
        const asideClear = !!aside && aside.getBoundingClientRect().bottom <= innerHeight - (devBar ? 40 : 0) + 1
        return { exists: !!aside, steps: steps.length, shown, stickyTop, asideClear, backTop: root.scrollTop < 120, floatingHidden }
      })()`, true)
      results.push({
        name: 'wide-outline',
        pass: outline.exists && outline.steps >= 2 && outline.shown && outline.stickyTop >= 0 && outline.stickyTop <= 140 && outline.asideClear && outline.backTop && outline.floatingHidden,
        detail: outline,
      })
      await screenshot(win, '02b-outline')

      // 窄窗：侧栏隐藏，回到顶部浮动按钮出现
      win.setSize(1080, 900)
      await sleep(700)
      const narrow = await win.webContents.executeJavaScript(`(async () => {
        const root = document.querySelector('[data-quest-detail]')
        const aside = [...document.querySelectorAll('aside')].find(a => (a.innerText || '').includes('步骤目录'))
        const asideHidden = !aside || aside.getClientRects().length === 0
        const inline = document.querySelector('[data-quest-step-index]')
        root.scrollTop = 1200
        await new Promise(r => setTimeout(r, 500))
        const top = [...document.querySelectorAll('button')].find(b => (b.getAttribute('aria-label') || '') === '回到顶部')
        const floating = !!top && getComputedStyle(top).display !== 'none'
        if (top) top.click()
        await new Promise(r => setTimeout(r, 900))
        const devBar = [...document.querySelectorAll('div')].find(d => (d.innerText || '').startsWith('DEV') && d.className.includes('fixed') && d.className.includes('bottom-0'))
        const floatingBottom = top ? getComputedStyle(top).bottom : ''
        return { asideHidden, inline: !!inline, floating, floatingBottom, expectedBottom: devBar ? '60px' : '20px', backTop: root.scrollTop < 120 }
      })()`, true)
      results.push({ name: 'narrow-outline', pass: narrow.asideHidden && narrow.inline && narrow.floating && narrow.floatingBottom === narrow.expectedBottom && narrow.backTop, detail: narrow })
      win.setSize(1440, 1000)
      await sleep(400)

      // 全局搜索：说话人名也要能搜到（结果带「对话人」标记，点开落到旅记目录）
      const openedSearch = await win.webContents.executeJavaScript(`(() => {
        const btn = document.querySelector('button[aria-label="打开全局搜索"]')
        if (!btn) return false
        btn.click()
        return true
      })()`, true)
      await waitFor(win, '!!document.querySelector("[data-search-panel] input[aria-label=\\"全局搜索\\"]")', 20000, '全局搜索面板')
      const globalSpeaker = await win.webContents.executeJavaScript(`(async () => {
        const input = document.querySelector('[data-search-panel] input[aria-label="全局搜索"]')
        const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set
        setter.call(input, '凯亚')
        input.dispatchEvent(new Event('input', { bubbles: true }))
        const started = Date.now()
        let rows = []
        while (Date.now() - started < 6000) {
          rows = [...document.querySelectorAll('[data-search-result]')].map(el => (el.innerText || '').replace(/\\s+/g, ' ').trim())
          if (rows.some(text => text.includes('对话人'))) break
          await new Promise(r => setTimeout(r, 150))
        }
        // 搜索框不画浏览器焦点框：Tailwind 的 outline-none 兜底是「2px 透明描边」，
        // 这里断言描边完全透明，避免以后又被 *:focus-visible 染成主题色。
        input.focus()
        const style = window.getComputedStyle(input)
        return {
          count: rows.length,
          speaker: rows.find(text => text.includes('对话人')) || '',
          sample: rows.slice(0, 3),
          outlineColor: style.outlineColor,
        }
      })()`, true)
      results.push({
        name: 'global-search-speaker',
        pass: openedSearch && !!globalSpeaker.speaker
          && (globalSpeaker.outlineColor === 'rgba(0, 0, 0, 0)' || globalSpeaker.outlineColor === 'transparent'),
        detail: globalSpeaker,
      })
      await screenshot(win, '02c-global-search-speaker')

      // 全局搜索：旅记正文（台词）也要能搜到，点开后定位到具体步骤并高亮
      const bodySearch = await win.webContents.executeJavaScript(`(async () => {
        const input = document.querySelector('[data-search-panel] input[aria-label="全局搜索"]')
        const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set
        setter.call(input, '潮声里藏着答案')
        input.dispatchEvent(new Event('input', { bubbles: true }))
        const started = Date.now()
        let rows = []
        while (Date.now() - started < 10000) {
          rows = [...document.querySelectorAll('[data-search-result]')]
          const bodyRow = rows.find(el => {
            const text = (el.innerText || '').replace(/\s+/g, ' ')
            return text.includes('潮声里藏着答案') && text.includes('正文')
          })
          if (bodyRow) {
            const text = (bodyRow.innerText || '').replace(/\s+/g, ' ').trim()
            bodyRow.click()
            return { clicked: true, text, sample: rows.slice(0, 3).map(el => (el.innerText || '').replace(/\s+/g, ' ').trim()) }
          }
          await new Promise(r => setTimeout(r, 150))
        }
        return { clicked: false, sample: rows.slice(0, 5).map(el => (el.innerText || '').replace(/\s+/g, ' ').trim()) }
      })()`, true)
      await waitFor(win, `location.hash.includes('/quests/2001') && !!document.querySelector('#quest-step-2001-1')`, 20000, '旅记正文定位')
      await sleep(1800)
      const bodyState = await win.webContents.executeJavaScript(`(() => {
        const hl = window.CSS && CSS.highlights ? CSS.highlights.get('silvermoon-search') : null
        const ranges = hl ? [...hl] : []
        const inStep = ranges.some(range => {
          const node = range.startContainer.nodeType === 1 ? range.startContainer : range.startContainer.parentElement
          return !!(node && node.closest('#quest-step-2001-1'))
        })
        const step = document.querySelector('#quest-step-2001-1')
        const findInput = document.querySelector('[data-quest-findbar] input')
        return {
          hash: location.hash,
          highlightSize: ranges.length,
          inStep,
          hasFrame: !!document.querySelector('[data-search-hit-frame]'),
          hasBadge: !!document.querySelector('[data-search-hit-badge]'),
          stepText: (step ? step.innerText : '').slice(0, 160),
          findText: findInput ? findInput.value : '',
        }
      })()`, true)
      results.push({
        name: 'global-search-quest-body',
        pass: bodySearch.clicked && bodyState.highlightSize > 0 && bodyState.inStep
          && bodyState.hasFrame && bodyState.hasBadge && bodyState.stepText.includes('潮声里藏着答案'),
        detail: { bodySearch, bodyState },
      })
      await screenshot(win, '02d-global-search-body')

      // 关掉搜索浮层（如果还开着），回到阅读页继续后面的检查
      await win.webContents.executeJavaScript(`(() => {
        const backdrop = document.querySelector('[data-search-backdrop]')
        if (backdrop) backdrop.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }))
        return !!backdrop
      })()`, true)
      await sleep(500)

      // 问 AI → 预填
      const asked = await win.webContents.executeJavaScript(`(() => {
        const btn = [...document.querySelectorAll('button')].find(b => (b.innerText || '').includes('问 AI'))
        if (!btn) return false
        btn.click()
        return true
      })()`, true)
      if (!asked) throw new Error('找不到问 AI 按钮')
      await waitFor(win, `[...document.querySelectorAll('[data-window-titlebar]')].some(el => (el.innerText || '').includes('AI'))`, 20000, 'AI 窗口')
      await sleep(1200)
      const prefill = await win.webContents.executeJavaScript(`(() => {
        const areas = [...document.querySelectorAll('textarea')].map(el => el.value)
        const hit = areas.find(v => v && v.includes('海盗秘宝'))
        return { found: !!hit, sample: (hit || areas[0] || '').slice(0, 160) }
      })()`, true)
      results.push({ name: 'ai-prefill', pass: prefill.found, detail: prefill })
      await screenshot(win, '03-ai-prefill')

      // 非 dev 同步拒绝
      const sync = await win.webContents.executeJavaScript('window.electronAPI.questSync()', true)
      results.push({ name: 'sync-denied', pass: sync && sync.success === false, detail: sync })

      const failed = results.filter(r => !r.pass)
      finish({ ok: failed.length === 0, results }, failed.length === 0 ? 0 : 1)
    } catch (error) {
      results.push({ name: 'exception', pass: false, detail: String(error && error.stack || error) })
      finish({ ok: false, error: String(error && error.message || error), results }, 1)
    }
  })
})

app.on('window-all-closed', () => {})
setTimeout(() => finish({ ok: false, error: 'watchdog 300s', results }, 1), 300000)
require(path.join(PROJECT_ROOT, 'electron', 'main.js'))
