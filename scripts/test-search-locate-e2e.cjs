#!/usr/bin/env electron
/**
 * 全局搜索「内容定位」端到端回归（真实 Electron 主进程 + 临时目录）
 *
 * 覆盖三件事（都曾经坏过或容易坏）：
 *   1. 智慧宫「日月全事」正文命中：窗口打开后要在阅读器里滚动定位 + 画金色取景框
 *      （条目只有 action、没有 route，靠 /terminal 当定位宿主页 + 阅读器 scope）
 *   2. 书籍「描述」命中：标记先落在卷栏简介上；用户点开某一卷时标记要搬进阅读器，
 *      阅读器里没有该词就直接清除，不能留在旧位置
 *   3. 书籍「正文」命中：自动打开命中卷，标记落在 Reader 里（2 的回归对照）
 *
 * 不联网：wisehall 表由 electron/wisehall-seed.json 自动导入，书籍数据在本脚本里插入。
 * Run:
 *   npm run test:search:e2e
 */
const { app } = require('electron')
const fs = require('fs')
const os = require('os')
const path = require('path')
const initSqlJs = require('sql.js')
const { installCleanupHook, sweepLeftovers } = require('./lib/sandbox.cjs')

app.commandLine.appendSwitch('no-sandbox')
app.commandLine.appendSwitch('disable-gpu')

sweepLeftovers(['silvermoon-search-locate-'])

const PROJECT_ROOT = path.resolve(__dirname, '..')
const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'silvermoon-search-locate-'))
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
    fs.writeFileSync('/tmp/search-locate-e2e-result.json', JSON.stringify(payload, null, 2))
    fs.writeSync(1, `\n===SEARCH-LOCATE-E2E===\n${JSON.stringify(payload, null, 2)}\n`)
  } catch (_) {}
  process.exitCode = code
  setTimeout(() => { try { app.exit(code) } catch (_) { process.exit(code) } }, 200)
}

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))
async function waitFor(win, expression, timeoutMs = 30000, label = expression) {
  const started = Date.now()
  let lastError = ''
  while (Date.now() - started < timeoutMs) {
    try {
      const value = await win.webContents.executeJavaScript(expression, true)
      if (value) return value
    } catch (e) { lastError = e.message }
    await sleep(200)
  }
  throw new Error(`等待超时：${label}${lastError ? `（${lastError}）` : ''}`)
}
async function screenshot(win, name) {
  try {
    win.webContents.invalidate()
    await sleep(400)
    const image = await win.capturePage()
    fs.writeFileSync(`/tmp/search-locate-${name}.png`, image.toPNG())
  } catch (_) {}
}

const BOOK_TITLE = '定位测试书'
const DESC_PHRASE = '灯塔熄灭之后海面会变成什么样子'
const CONTENT_PHRASE = '潮汐与礁石之间藏着古老的名字'
// 日月全事「降临者 · 降临之剑」正文里的一句；落在首屏下方，能验证「有没有滚动定位」
const WISE_PHRASE = '这是你用特殊方式到达这个世界的证明'

/** 插入一本测试书：两个命中词分别只出现在「书籍描述」和「第一卷正文」里 */
const BOOK_INSERT_SQL = `INSERT INTO books (name_zh, rarity, genre, country, version, description_zh, author, volume_count, sort_order)
  VALUES (?, 4, '测试', '蒙德', '7.2', ?, '测试作者', 2, 0)`
// 书籍级描述不一定在详情页渲染出来，所以「描述命中」放在第一卷的简介里
// （这正是用户遇到的那处：卷栏里每卷下方的简介文字）。
const BOOK_DESC_TEXT = '这是为全局搜索定位回归准备的书籍级描述。'
const VOLUME_ONE_DESC = `「${DESC_PHRASE}？」第一卷简介，用来验证卷栏简介命中后的标记去向。`
const VOLUME_ONE_TEXT = `${CONTENT_PHRASE}。这一段用来验证正文命中会自动翻到对应卷。`
const VOLUME_INSERT_SQL = `INSERT INTO book_volumes (book_id, volume_no, title_zh, description_zh, content, source)
  VALUES (?, ?, ?, ?, ?, '测试')`

/**
 * 预置一本测试书。基准库写入要开 devMode：非开发者模式会落到 user.db 的增量表，
 * 读的时候不会长出整行（书籍页看不到）。写完立刻关掉，避免影响其它断言。
 */
const SEED_FIXTURES = `(async () => {
  const api = window.electronAPI
  let bookId = null
  await api.setDevMode(true)
  try {
    const exists = await api.dbQuery('SELECT id FROM books WHERE name_zh = ?', [${JSON.stringify(BOOK_TITLE)}])
    if (!exists || !exists.data || exists.data.length === 0) {
      const ins = await api.dbQuery(${JSON.stringify(BOOK_INSERT_SQL)}, [${JSON.stringify(BOOK_TITLE)}, ${JSON.stringify(BOOK_DESC_TEXT)}])
      if (ins && ins.error) return { error: ins.error }
    }
    const row = await api.dbQuery('SELECT id FROM books WHERE name_zh = ?', [${JSON.stringify(BOOK_TITLE)}])
    bookId = row && row.data && row.data[0] ? row.data[0].id : null
    if (!bookId) return { error: 'book insert failed', row }
    const vols = await api.dbQuery('SELECT COUNT(*) AS c FROM book_volumes WHERE book_id = ?', [bookId])
    if (!vols || !vols.data || Number(vols.data[0].c) === 0) {
      await api.dbQuery(${JSON.stringify(VOLUME_INSERT_SQL)},
        [bookId, 1, '定位测试书·第一卷', ${JSON.stringify(VOLUME_ONE_DESC)}, ${JSON.stringify(VOLUME_ONE_TEXT)}])
      await api.dbQuery(${JSON.stringify(VOLUME_INSERT_SQL)},
        [bookId, 2, '定位测试书·第二卷', '第二卷简介：远方的信。', '与搜索无关的正文，只用来占位。'])
    }
  } finally {
    await api.setDevMode(false)
  }
  const one = async (sql, params) => (await api.dbQuery(sql, params)).data?.[0] || {}
  return {
    books: (await one('SELECT COUNT(*) AS c FROM books WHERE name_zh = ?', [${JSON.stringify(BOOK_TITLE)}])).c,
    volumes: (await one('SELECT COUNT(*) AS c FROM book_volumes WHERE book_id = ?', [bookId])).c,
    wiseSections: (await one('SELECT COUNT(*) AS c FROM wisehall_sections', [])).c,
  }
})()`

const OPEN_SEARCH = `(() => {
  const btn = document.querySelector('button[aria-label="打开全局搜索"]')
  if (!btn) return false
  btn.click()
  return true
})()`

const TYPE = (value) => `(() => {
  const input = document.querySelector('[data-search-panel] input[aria-label="全局搜索"]')
  if (!input) return false
  const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set
  setter.call(input, ${JSON.stringify(value)})
  input.dispatchEvent(new Event('input', { bubbles: true }))
  return true
})()`

const RESULTS = `(() => [...document.querySelectorAll('[data-search-panel] [data-search-result]')].map(el => el.innerText))()`

const CLICK_RESULT = (needles) => `(() => {
  const list = ${JSON.stringify(needles)}
  const rows = [...document.querySelectorAll('[data-search-panel] [data-search-result]')]
  const row = rows.find(el => list.some(n => (el.innerText || '').includes(n)))
  if (!row) return false
  row.click()
  return true
})()`

/** 点结果行：列表会在索引/防抖更新时重渲染，所以「找到就点」要重试到目标状态出现 */
async function clickResult(win, needles, predicate, timeoutMs = 20000) {
  const started = Date.now()
  let last = false
  while (Date.now() - started < timeoutMs) {
    last = await win.webContents.executeJavaScript(CLICK_RESULT(needles), true).catch(() => false)
    if (last) {
      await sleep(250)
      const ok = await win.webContents.executeJavaScript(predicate, true).catch(() => false)
      if (ok) return true
    }
    await sleep(200)
  }
  return false
}

const HIGHLIGHT_STATE = `(() => {
  const hl = window.CSS && CSS.highlights ? CSS.highlights.get('silvermoon-search') : null
  const frame = document.querySelector('[data-search-hit-frame]')
  const badge = document.querySelector('[data-search-hit-badge]')
  const rect = frame ? frame.getBoundingClientRect() : null
  const scopes = [...document.querySelectorAll('[data-search-highlight-scope]')]
  return {
    highlightSize: hl ? hl.size : 0,
    hasFrame: !!frame,
    frameVisible: !!(rect && rect.width > 0 && rect.height > 0),
    hasBadge: !!badge,
    scopeCount: scopes.length,
    scopeScrollTop: scopes.map(el => Math.round(el.scrollTop)),
    scopeText: scopes.map(el => (el.innerText || '').slice(0, 80)),
  }
})()`

const results = []
function record(name, pass, detail) { results.push({ name, pass: !!pass, detail }) }

let started = false
app.on('browser-window-created', (_e, win) => {
  if (started) return
  win.webContents.on('console-message', (_evt, level, message) => {
    if (level >= 2) console.error('[renderer]', message)
  })
  win.webContents.once('did-finish-load', async () => {
    if (started) return
    started = true
    try {
      await waitFor(win, '!!window.electronAPI', 30000, 'electronAPI')
      const init = await win.webContents.executeJavaScript('window.electronAPI.initDatabase()', true)
      record('initDatabase', init && init.success, init && init.message)
      const seeded = await win.webContents.executeJavaScript(SEED_FIXTURES, true)
      record('seed-fixtures',
        Number(seeded.books) === 1 && Number(seeded.volumes) === 2 && Number(seeded.wiseSections) > 0,
        seeded)
      await win.webContents.reload()
      await waitFor(win, '!!window.electronAPI && !!document.querySelector("[data-app-root]")', 40000, 'React 挂载')
      await sleep(1200)
      win.setSize(1440, 1000)
      await win.webContents.executeJavaScript(`window.location.hash = '#/terminal'`, true)
      await waitFor(win, '!!document.querySelector("[data-page-host]")', 20000, '终端页')
      await sleep(500)

      // ── 编制索引（测试面板里点按钮，走真实构建流程） ──
      await win.webContents.executeJavaScript(OPEN_SEARCH, true)
      await waitFor(win, '!!document.querySelector("[data-search-panel]")', 15000, '搜索面板')
      await sleep(300)
      const built = await win.webContents.executeJavaScript(
        `(() => { const b = document.querySelector('[data-search-build-index]'); if (b) { b.click(); return true } return false })()`, true)
      if (built) {
        await waitFor(win, '!!document.querySelector("[data-search-rebuild-index]")', 180000, '索引编制完成')
        await sleep(500)
      }
      record('index-ready', true, { built: !!built })

      // ── 1. 智慧宫「日月全事」正文命中 ──
      await win.webContents.executeJavaScript(TYPE(WISE_PHRASE), true)
      await waitFor(win, `(${RESULTS}).some(t => t.includes('日月全事'))`, 30000, '日月全事搜索结果')
      const wiseRows = await win.webContents.executeJavaScript(RESULTS, true)
      record('wisehall-result', wiseRows.some(t => t.includes('日月全事')), wiseRows.slice(0, 3))
      const openedWise = await clickResult(win, ['日月全事'],
        `[...document.querySelectorAll('[data-window-titlebar="true"]')].some(el => (el.innerText || '').includes('智慧宫'))`)
      record('wisehall-click', openedWise, { opened: openedWise })
      await waitFor(win, `document.querySelectorAll('[data-search-highlight-scope]').length > 0`, 30000, '智慧宫阅读器')
      await sleep(2000)
      const wise = await win.webContents.executeJavaScript(HIGHLIGHT_STATE, true)
      record('wisehall-locate',
        wise.highlightSize > 0 && wise.hasFrame && wise.frameVisible && wise.scopeCount > 0
        && wise.scopeScrollTop.some(t => t > 0),
        wise)
      await screenshot(win, '01-wisehall')

      await win.webContents.executeJavaScript(`(() => {
        const bar = [...document.querySelectorAll('[data-window-titlebar="true"]')].find(el => (el.innerText || '').includes('智慧宫'))
        const btn = bar ? bar.querySelector('button[title="关闭"]') : null
        if (btn) btn.click()
        return !!btn
      })()`, true)
      await sleep(800)

      // ── 2. 书籍描述命中 → 点开卷后标记消失 ──
      await win.webContents.executeJavaScript(OPEN_SEARCH, true)
      await waitFor(win, '!!document.querySelector("[data-search-panel]")', 15000, '搜索面板（书籍）')
      await sleep(400)
      await win.webContents.executeJavaScript(TYPE(DESC_PHRASE), true)
      await waitFor(win, `(${RESULTS}).some(t => t.includes('${BOOK_TITLE}'))`, 30000, '书籍搜索结果')
      const clicked = await clickResult(win, [BOOK_TITLE], `location.hash.includes('/books/')`)
      record('book-desc-click', clicked, { clicked })
      await waitFor(win, `(() => {
        const detail = document.querySelector('main [data-detail-id]:not([data-detail-id=""])')
        return !!detail && (detail.innerText || '').includes('${BOOK_TITLE}')
      })()`, 20000, '书籍详情内容')
      await sleep(1800)
      const desc = await win.webContents.executeJavaScript(HIGHLIGHT_STATE, true)
      record('book-desc-mark', desc.highlightSize > 0 && desc.hasFrame && desc.scopeCount === 0, desc)
      await screenshot(win, '02-book-desc')

      const opened = await win.webContents.executeJavaScript(`(() => {
        const rows = [...document.querySelectorAll('div.space-y-2 > div')].filter(d => d.querySelector('span.tabular-nums'))
        if (!rows.length) return false
        rows[0].click()
        return true
      })()`, true)
      await sleep(2400)
      const cleared = await win.webContents.executeJavaScript(HIGHLIGHT_STATE, true)
      record('book-desc-cleared-after-open',
        opened && cleared.highlightSize === 0 && !cleared.hasFrame && !cleared.hasBadge,
        { opened, ...cleared })
      await screenshot(win, '03-book-reader')

      await win.webContents.executeJavaScript(`(() => {
        const btn = [...document.querySelectorAll('button[title^="关闭"]')].find(b => b.closest('[data-overlay]'))
        if (btn) btn.click()
        return !!btn
      })()`, true)
      await sleep(700)

      // ── 3. 书籍正文命中 → 自动开卷并在 Reader 里标记 ──
      await win.webContents.executeJavaScript(OPEN_SEARCH, true)
      await waitFor(win, '!!document.querySelector("[data-search-panel]")', 15000, '搜索面板（正文）')
      await sleep(400)
      await win.webContents.executeJavaScript(TYPE(CONTENT_PHRASE), true)
      await waitFor(win, `(${RESULTS}).some(t => t.includes('${BOOK_TITLE}'))`, 30000, '书籍正文搜索结果')
      const clickedContent = await clickResult(win, [BOOK_TITLE], `location.hash.includes('/books/')`)
      record('book-content-click', clickedContent, { clicked: clickedContent })
      await sleep(2600)
      const content = await win.webContents.executeJavaScript(HIGHLIGHT_STATE, true)
      const inReader = await win.webContents.executeJavaScript(`(() => {
        const scope = document.querySelector('[data-search-highlight-scope]')
        return !!scope && (scope.innerText || '').includes('古老的名字')
      })()`, true)
      record('book-content-in-reader',
        content.highlightSize > 0 && content.hasFrame && content.scopeCount > 0 && inReader,
        { ...content, inReader })
      await screenshot(win, '04-book-content')

      const failed = results.filter(r => !r.pass)
      finish({ ok: failed.length === 0, results }, failed.length === 0 ? 0 : 1)
    } catch (error) {
      results.push({ name: 'exception', pass: false, detail: String(error && error.stack || error) })
      finish({ ok: false, error: String(error && error.message || error), results }, 1)
    }
  })
})

app.on('window-all-closed', () => {})
setTimeout(() => finish({ ok: false, error: 'watchdog 420s', results }, 1), 420000)
require(path.join(PROJECT_ROOT, 'electron', 'main.js'))
