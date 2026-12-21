#!/usr/bin/env electron
/**
 * 阅览小程序回归测试（角色故事 + 书籍卷章）
 *
 * 角色详情与书籍详情不再打开旧的 Reader 全屏浮层，而是召唤终端小程序「阅览」，
 * 把章节作为 initialData 传入并浮在当前路由上。这里盯住迁移后的关键行为：
 *   · 角色详情页的「阅读」按钮召唤阅览，章节来自 character_stories，入口页不跳走
 *   · J / K 前后翻页（翻页模式下按页，滚动模式下按章），目录点击可跳卷
 *   · Esc 收侧栏 / 回书架，但不销毁窗口
 *   · 主题与字号改动会写进 user.json（重新打开仍然生效）
 *   · 阅读进度按 progressKey 记忆（角色故事与每本书各记各的）
 *   · 书籍详情页的「阅读」打开同一套阅览，章节是卷
 *
 * 生产构建 + 隔离数据目录。
 * Run: env -u ELECTRON_RUN_AS_NODE electron scripts/test-reader.cjs
 */
const fs = require('fs')
const os = require('os')
const path = require('path')

const { app } = require('electron')
// 磁盘安全：见 scripts/lib/sandbox.cjs 顶部的事故说明
const { installCleanupHook, sweepLeftovers } = require('./lib/sandbox.cjs')
sweepLeftovers(['silvermoon-reader-test-'])   // 异常信号（SIGTRAP/SIGKILL）会绕过退出钩子，只能靠下次启动自愈
app.disableHardwareAcceleration()
app.commandLine.appendSwitch('no-sandbox')
app.commandLine.appendSwitch('disable-gpu')
app.commandLine.appendSwitch('disable-gpu-compositing')
app.commandLine.appendSwitch('disable-software-rasterizer')
app.commandLine.appendSwitch('in-process-gpu')

const PROJECT_ROOT = path.resolve(__dirname, '..')
const REAL_DATA = '/Users/stargomia/Files/GenshinWikiData'
const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'silvermoon-reader-test-'))
const profileDir = path.join(tmpRoot, 'profile')
const dataDir = path.join(tmpRoot, 'data')
fs.mkdirSync(profileDir, { recursive: true })
fs.mkdirSync(dataDir, { recursive: true })
for (const f of ['silvermoon_terminal.db', 'user.db']) {
  const src = path.join(REAL_DATA, f)
  if (fs.existsSync(src)) fs.copyFileSync(src, path.join(dataDir, f))
}
fs.mkdirSync(path.join(dataDir, 'images-Medium'), { recursive: true })
// user.json 复制过来（开发者模式等设置要一致），但清掉阅读偏好与页面状态，
// 让断言从默认值出发、不受上一次运行的残留影响
try {
  const srcCfg = path.join(REAL_DATA, 'user.json')
  if (fs.existsSync(srcCfg)) {
    const cfg = JSON.parse(fs.readFileSync(srcCfg, 'utf-8'))
    delete cfg.readerTheme; delete cfg.readerMode; delete cfg.readerFontSize
    cfg.pageStates = []
    // 阅读器 portal 回归必须让详情栏真的挂上 backdrop-filter：
    // 这就是「fixed 被详情栏收成一块」的触发条件，不能依赖用户当前是否开着玻璃。
    cfg.uiGlass = { v: 1, transparency: 58, colored: true, grain: true, dispersion: true, ...(cfg.uiGlass || {}), enabled: true, updatedAt: Date.now() }
    fs.writeFileSync(path.join(dataDir, 'user.json'), JSON.stringify(cfg, null, 2))
  }
} catch (_) {}
fs.writeFileSync(path.join(profileDir, 'config.json'),
  JSON.stringify({ dbDir: dataDir, activeBaseDb: 'silvermoon_terminal.db' }, null, 2))
app.setPath('userData', profileDir)
Object.defineProperty(app, 'isPackaged', { value: true, configurable: true })
process.env.SILVERMOON_DISABLE_DEVTOOLS = '1'

let finished = false
function cleanup() { try { fs.rmSync(tmpRoot, { recursive: true, force: true }) } catch (_) {} }
installCleanupHook(cleanup)   // ⚠️ app.exit() 不触发 'exit'，清理必须靠劫持（见 lib/sandbox.cjs）
function finish(payload, code) {
  if (finished) return
  finished = true
  try { fs.writeSync(1, `\n===READER===\n${JSON.stringify(payload, null, 2)}\n`) } catch (_) {}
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


// 阅读器根节点：新「阅览」小程序是可嵌入终端窗口的常驻应用，不再是 z-[250] 全屏 portal。
const READER = `document.querySelector('[data-reader-root]')`
const READER_INFO = `(() => {
  const o = ${READER}
  if (!o) return null
  const text = (o.innerText || '').replace(/\\r/g, '')
  const counter = text.match(/·\\s*(\\d+)\\s*\\/\\s*(\\d+)\\s*·/)
  const page = text.match(/(\\d+)\\s*\\/\\s*(\\d+)\\s*页/)
  const main = o.querySelector('main')
  return {
    view: o.getAttribute('data-reader-view'),
    activeTheme: o.getAttribute('data-active-theme'),
    themeKeys: [...o.querySelectorAll('[data-reader-theme]')].map(el => el.getAttribute('data-reader-theme')),
    unit: counter ? Number(counter[1]) : null,
    page: page ? Number(page[1]) : null,
    pages: page ? Number(page[2]) : null,
    paged: main?.getAttribute('data-reader-page-mode') === 'true',
    hasMain: !!main,
    mainMode: main?.getAttribute('data-reader-page-mode') || null,
    noVerticalScroll: !!main && main.scrollHeight <= main.clientHeight + 2,
    total: counter ? Number(counter[2]) : null,
    text: text.slice(0, 240),
  }
})()`

const consoleErrors = []
async function run(win) {
  try { win.webContents.setBackgroundThrottling(false) } catch (_) {}
  win.webContents.on('console-message', (_e, level, message) => {
    if (level >= 2 && !message.includes('Electron Security Warning')) consoleErrors.push(message)
  })
  await waitFor(win, `!!document.querySelector('#root')`, 'react root')
  await waitFor(win, `!!document.querySelector('main')`, 'main')
  await wait(1200)

  const checks = []
  const push = (name, pass, detail) => checks.push({ name, pass, detail })

  // ═══ 1. 角色故事 → 阅览 ═══
  const charId = await exec(win, `(async () => {
    const q = window.electronAPI.dbQuery
    const r = await q("SELECT s.character_id AS id, COUNT(*) AS n FROM character_stories s GROUP BY s.character_id HAVING n >= 3 ORDER BY n DESC LIMIT 1")
    return (r.data && r.data[0]) || null
  })()`)
  if (!charId) {
    push('角色故事：找到可测角色', false, '库里没有带 3 篇以上故事的角色')
  } else {
    await exec(win, `location.hash = '#/characters/${charId.id}'`)
    await waitFor(win, `!!document.querySelector('main') && location.hash.includes('/characters/')`, 'character detail')
    await waitFor(win, `[...document.querySelectorAll('button')].some(b => b.textContent.trim() === '阅读')`, '角色故事阅读按钮', 25000)
    await wait(400)

    const opened = await exec(win, `(async () => {
      const sleep = ms => new Promise(r => setTimeout(r, ms))
      const btn = [...document.querySelectorAll('button')].find(b => b.textContent.trim() === '阅读')
      if (!btn) return { ok: false, reason: '没找到阅读按钮' }
      btn.click()
      for (let i = 0; i < 60 && !${READER}; i++) await sleep(100)
      return { ok: true, info: ${READER_INFO}, hash: location.hash }
    })()`)
    push('角色故事：阅读按钮召唤阅览小程序', !!(opened.ok && opened.info), JSON.stringify(opened))
    if (opened.ok && opened.info) {
      push('角色故事：章节数 = 库里故事数', opened.info.total === Number(charId.n), `阅览 ${opened.info.total} / 库里 ${charId.n}`)
      push('角色故事：正文有内容', opened.info.text.length > 40, `预览 ${opened.info.text.slice(0, 80)}`)
      push('角色故事：停留当前详情页（窗口浮层）', opened.hash.includes('/characters/'), opened.hash)
    }

    // J 翻到下一章，再 K 翻回来
    const nav = await exec(win, `(async () => {
      const sleep = ms => new Promise(r => setTimeout(r, ms))
      const root = ${READER}
      if (!root) return { reason: '阅览未打开' }
      root.focus()
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'f', bubbles: true }))
      await sleep(550)
      const before = ${READER_INFO}
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'j', bubbles: true }))
      await sleep(600)
      const afterJ = ${READER_INFO}
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', bubbles: true }))
      await sleep(600)
      const afterK = ${READER_INFO}
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'j', bubbles: true }))
      await sleep(600)
      const final = ${READER_INFO}
      return {
        before: before && { unit: before.unit, page: before.page, pages: before.pages, paged: before.paged, noVerticalScroll: before.noVerticalScroll },
        afterJ: afterJ && { unit: afterJ.unit, page: afterJ.page, pages: afterJ.pages, paged: afterJ.paged, noVerticalScroll: afterJ.noVerticalScroll },
        afterK: afterK && { unit: afterK.unit, page: afterK.page },
        final: final && { unit: final.unit, page: final.page },
      }
    })()`)
    const advanced = !!nav.before && !!nav.afterJ && (
      nav.afterJ.page > nav.before.page || nav.afterJ.unit > nav.before.unit
    )
    const returned = !!nav.before && !!nav.afterK && nav.afterK.page === nav.before.page && nav.afterK.unit === nav.before.unit
    const forwardAgain = !!nav.final && !!nav.afterJ && nav.final.page === nav.afterJ.page && nav.final.unit === nav.afterJ.unit
    push('阅览：翻页模式下 J / K 前后翻页',
      !!nav.before?.paged && advanced && returned && forwardAgain,
      JSON.stringify(nav))
    push('阅览：翻页模式页内不再纵向滚动',
      !!nav.before?.noVerticalScroll && !!nav.afterJ?.noVerticalScroll,
      JSON.stringify({ before: nav.before?.noVerticalScroll, afterJ: nav.afterJ?.noVerticalScroll }))

    // 主题 / 字号写入 user.json
    const prefs = await exec(win, `(async () => {
      const sleep = ms => new Promise(r => setTimeout(r, ms))
      const root = ${READER}
      if (!root) return { reason: '阅览未打开' }
      const settings = [...root.querySelectorAll('button')].find(b => b.getAttribute('aria-label') === '阅读设置')
      if (settings) settings.click()
      await sleep(300)
      const light = root.querySelector('[data-reader-theme="light"]')
      if (light) light.click()
      await sleep(350)
      const xl = [...root.querySelectorAll('button')].find(b => b.textContent.trim() === '特大')
      if (xl) xl.click()
      await sleep(500)
      const cfg = await window.electronAPI.getUserConfig()
      return {
        theme: cfg.config.readerTheme,
        mode: cfg.config.readerMode,
        fontSize: cfg.config.readerFontSize,
        info: ${READER_INFO},
      }
    })()`)
    push('阅读器：主题/字号写进 user.json',
      prefs.theme === 'light' && prefs.fontSize === 'xl' && prefs.info?.activeTheme === 'light',
      JSON.stringify(prefs))

    // 翻页模式：同一章内 J 翻到下一页，K 翻回来（字号变大后该章应超过一页）
    const flip = await exec(win, `(async () => {
      const sleep = ms => new Promise(r => setTimeout(r, ms))
      const root = ${READER}
      if (!root) return { reason: '阅览未打开' }
      root.focus()
      const before = ${READER_INFO}
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'j', bubbles: true }))
      await sleep(500)
      const after = ${READER_INFO}
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', bubbles: true }))
      await sleep(500)
      const back = ${READER_INFO}
      return {
        before: before && { unit: before.unit, page: before.page, pages: before.pages },
        after: after && { unit: after.unit, page: after.page, pages: after.pages },
        back: back && { unit: back.unit, page: back.page, pages: back.pages },
      }
    })()`)
    push('阅览：翻页模式在同一章内按页翻转',
      !!flip.before && flip.before.pages > 1 && !!flip.after
        && flip.after.unit === flip.before.unit && flip.after.page === flip.before.page + 1
        && !!flip.back && flip.back.page === flip.before.page,
      JSON.stringify(flip))

    // 进度写入 + Esc 回书架（窗口不销毁）
    const closed = await exec(win, `(async () => {
      const sleep = ms => new Promise(r => setTimeout(r, ms))
      const root = ${READER}
      if (!root) return { reason: '阅览未打开' }
      const key = Object.keys(localStorage).find(k => k.startsWith('reader_progress:character_'))
      const saved = key ? localStorage.getItem(key) : null
      root.focus()
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
      await sleep(300)
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
      await sleep(500)
      const info = ${READER_INFO}
      return { key, saved, view: info && info.view, stillMounted: !!${READER} }
    })()`)
    push('阅读器：进度写入 localStorage',
      !!closed.key && Number(closed.saved) === 1,
      JSON.stringify(closed))
    push('阅读器：Esc 回到书架而不是关掉窗口',
      closed.stillMounted === true && closed.view === 'library',
      JSON.stringify(closed))

    // 重新打开沿用进度
    const reopened = await exec(win, `(async () => {
      const sleep = ms => new Promise(r => setTimeout(r, ms))
      const btn = [...document.querySelectorAll('button')].find(b => b.textContent.trim() === '阅读')
      if (!btn) return { ok: false, reason: '没找到阅读按钮' }
      btn.click()
      for (let i = 0; i < 50; i++) {
        const info = ${READER_INFO}
        if (info && info.view === 'reading' && info.unit === 2) return { ok: true, info }
        await sleep(100)
      }
      return { ok: false, info: ${READER_INFO} }
    })()`)
    push('阅读器：重新打开沿用上次进度', !!(reopened.ok), JSON.stringify(reopened))
    await exec(win, `(async () => {
      const root = ${READER}
      if (root) root.focus()
      for (let i = 0; i < 3; i++) window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    })()`)
    await wait(400)
  }

  // ═══ 2. 书籍详情 → 阅览，并测试目录跳转 ═══
  await exec(win, `window.electronAPI.setDevMode(true)`)
  await wait(300)
  const bookId = await exec(win, `(async () => {
    const q = (sql, p) => window.electronAPI.dbQuery(sql, p || [])
    for (const id of [990777]) {
      try { await q('DELETE FROM book_volumes WHERE book_id = ?', [id]) } catch (_) {}
      try { await q('DELETE FROM books WHERE id = ?', [id]) } catch (_) {}
    }
    const ins = await q(\`INSERT INTO books (id, name_zh, rarity, genre, country, version, description_zh, image, volume_count)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)\`,
      [990777, '阅览测试书', 3, '故事传说', '蒙德', '1.0', '用于验证阅览的合成条目', '', 6])
    if (ins && ins.error) return { error: ins.error }
    for (let i = 1; i <= 6; i++) {
      await q(\`INSERT INTO book_volumes (book_id, volume_no, title_zh, description_zh, content, source, content_source)
        VALUES (?, ?, ?, ?, ?, ?, ?)\`,
        [990777, i, '阅览测试书·卷' + i, '第 ' + i + ' 卷简介', '第 ' + i + ' 卷正文。\\n第二段落。', '测试地点', 'mihoyo'])
    }
    const r = await q("SELECT COUNT(*) AS n FROM book_volumes WHERE book_id = ?", [990777])
    return { id: 990777, n: (r.data || [{}])[0].n }
  })()`)
  if (!bookId || bookId.error || !bookId.id) {
    push('书籍：造一本 6 卷合成书', false, JSON.stringify(bookId))
  } else {
    await exec(win, `location.hash = '#/books/${bookId.id}'`)
    await waitFor(win, `location.hash.includes('/books/')`, 'book detail')
    await waitFor(win, `[...document.querySelectorAll('button')].some(b => b.textContent.trim() === '阅读')`, '书籍阅读按钮', 20000)
    await wait(400)
    const bookReader = await exec(win, `(async () => {
      const sleep = ms => new Promise(r => setTimeout(r, ms))
      const btn = [...document.querySelectorAll('button')].find(b => b.textContent.trim() === '阅读')
      if (!btn) return { ok: false, reason: '没找到阅读按钮' }
      btn.click()
      for (let i = 0; i < 80; i++) {
        const info = ${READER_INFO}
        if (info && info.view === 'reading' && info.text.includes('阅览测试书')) break
        await sleep(100)
      }
      const info = ${READER_INFO}
      const root = ${READER}
      if (!root || !info) return { ok: false, reason: '阅览未打开' }
      const jump = [...root.querySelectorAll('button')].find(b => (b.innerText || '').includes('卷4'))
      if (jump) jump.click()
      await sleep(700)
      const after = ${READER_INFO}
      return { ok: true, info, after, jumped: jump ? jump.innerText.trim().split('\\n').pop() : null }
    })()`)
    push('书籍：详情页阅读按钮召唤阅览小程序', !!(bookReader.ok && bookReader.info), JSON.stringify(bookReader))
    if (bookReader.ok && bookReader.info) {
      push('书籍：章节数 = 卷数', bookReader.info.total === Number(bookId.n), `${bookReader.info.total} / ${bookId.n}`)
      push('书籍：目录点击可跳卷', bookReader.after?.unit !== bookReader.info.unit, JSON.stringify({ from: bookReader.info.unit, to: bookReader.after?.unit, jumped: bookReader.jumped }))
    }
    await exec(win, `(async () => {
      const root = ${READER}
      if (root) root.focus()
      for (let i = 0; i < 3; i++) window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    })()`)
    await wait(300)

    // 拖拽导入：构造带 path 的 File，验证 UI 拖拽 → IPC → 打开新书
    const dragPath = path.join(tmpRoot, '拖拽导入测试.txt')
    fs.writeFileSync(dragPath, '拖拽导入测试正文\n' + '这是一段用于验证拖拽导入的正文。\n'.repeat(40))
    const drag = await exec(win, `(async () => {
      const sleep = ms => new Promise(r => setTimeout(r, ms))
      const root = ${READER}
      if (!root) return { ok: false, reason: '阅览未打开' }
      const dt = new DataTransfer()
      const file = new File(['拖拽导入测试正文'], '拖拽导入测试.txt', { type: 'text/plain' })
      Object.defineProperty(file, 'path', { value: ${JSON.stringify(dragPath)} })
      dt.items.add(file)
      root.dispatchEvent(new DragEvent('dragenter', { bubbles: true, cancelable: true, dataTransfer: dt }))
      root.dispatchEvent(new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer: dt }))
      root.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: dt }))
      for (let i = 0; i < 80; i++) {
        const text = root.innerText || ''
        if (text.includes('拖拽导入测试')) break
        await sleep(100)
      }
      const data = await window.electronAPI.listReaderDocs()
      const doc = (data.docs || []).find(item => item.name.includes('拖拽导入测试'))
      return { ok: !!doc, name: doc && doc.name, text: (root.innerText || '').slice(0, 120) }
    })()`)
    push('阅览：拖拽文件导入并打开', !!drag.ok, JSON.stringify(drag))
    await exec(win, `(async () => {
      const data = await window.electronAPI.listReaderDocs()
      const doc = (data.docs || []).find(item => item.name.includes('拖拽导入测试'))
      if (doc) await window.electronAPI.deleteReaderDoc(doc.name)
      const root = ${READER}
      if (root) root.focus()
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    })()`)
    await wait(300)
  }

  // 清理合成书
  await exec(win, `(async () => {
    const q = (sql, p) => window.electronAPI.dbQuery(sql, p || [])
    try { await q('DELETE FROM book_volumes WHERE book_id = ?', [990777]) } catch (_) {}
    try { await q('DELETE FROM books WHERE id = ?', [990777]) } catch (_) {}
    return true
  })()`)

  const failed = checks.filter(c => !c.pass)
  finish({
    ok: failed.length === 0 && consoleErrors.length === 0,
    failed: failed.length,
    checks,
    consoleErrors: consoleErrors.slice(0, 6),
  }, failed.length === 0 && consoleErrors.length === 0 ? 0 : 1)
}

let started = false
app.on('browser-window-created', (_e, win) => {
  if (started) return
  win.webContents.once('did-finish-load', async () => {
    if (started) return
    started = true
    try { await run(win) } catch (e) {
      finish({ ok: false, error: e.message, stack: (e.stack || '').split('\n').slice(0, 4).join('\n') }, 1)
    }
  })
})
setTimeout(() => finish({ ok: false, error: 'watchdog 300s' }, 1), 300000)
require(path.join(PROJECT_ROOT, 'electron', 'main.js'))
