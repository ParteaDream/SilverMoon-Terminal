#!/usr/bin/env electron
/**
 * 智慧宫 / 日月全事 端到端回归（真实 Electron 主进程 + 临时基准库）
 *
 * 覆盖：
 *   1. 空目录建库后自动建 wisehall_* 五表并导入内置快照（16 篇 / 1166 节 / 266 脚注 / 296 格）
 *   2. 资源库打开智慧宫，默认落在北陆图书馆；切到日月全事 → 基本设定卡片
 *   3. 提瓦特历史阅读页：标题 / 目录 / 正文
 *   4. 各国历史 → 璃月篇阅读页
 *   5. 时间线矩阵：表头九国 + 单元格渲染
 *   6. 阅读页「问 AI」把篇目 / 章节预填进 AI 输入框（不自动发送）
 *   7. 非开发者模式 sync 被主进程拒绝
 *
 * 不联网。Run:
 *   env -u ELECTRON_RUN_AS_NODE electron scripts/test-wisehall-e2e.cjs
 */
const { app } = require('electron')
const fs = require('fs')
const os = require('os')
const path = require('path')
const { installCleanupHook, sweepLeftovers } = require('./lib/sandbox.cjs')

app.commandLine.appendSwitch('no-sandbox')
app.commandLine.appendSwitch('disable-gpu')

sweepLeftovers(['silvermoon-wisehall-test-'])

const PROJECT_ROOT = path.resolve(__dirname, '..')
const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'silvermoon-wisehall-test-'))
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
    fs.writeFileSync('/tmp/wisehall-e2e-result.json', JSON.stringify(payload, null, 2))
    fs.writeSync(1, `\n===WISEHALL-E2E===\n${JSON.stringify(payload, null, 2)}\n`)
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

async function clickText(win, selector, text) {
  return win.webContents.executeJavaScript(`(() => {
    const nodes = [...document.querySelectorAll(${JSON.stringify(selector)})]
    const hit = nodes.find(el => (el.innerText || el.textContent || '').trim() === ${JSON.stringify(text)})
      || nodes.find(el => (el.innerText || el.textContent || '').includes(${JSON.stringify(text)}))
    if (!hit) return false
    hit.click()
    return true
  })()`, true)
}

async function screenshot(win, name) {
  try {
    win.webContents.invalidate()
    await sleep(350)
    const image = await win.capturePage()
    fs.writeFileSync(path.join(tmpRoot, `${name}.png`), image.toPNG())
    fs.writeFileSync(`/tmp/wisehall-${name}.png`, image.toPNG())
  } catch (_) {}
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
      await sleep(800)
      const init = await win.webContents.executeJavaScript('window.electronAPI.initDatabase()', true)
      if (!init || !init.success) throw new Error('initDatabase 失败：' + JSON.stringify(init))
      results.push({ name: 'initDatabase', pass: true, detail: init.message })
      await win.webContents.reload()
      await waitFor(win, '!!window.electronAPI && !!document.querySelector("[data-app-root]")', 30000, 'React 挂载')
      await sleep(1200)

      const db = await win.webContents.executeJavaScript(`(async () => {
        const q = (sql) => window.electronAPI.dbQuery(sql, [])
        const one = async (sql) => (await q(sql)).data?.[0] || {}
        return {
          pages: (await one('SELECT COUNT(*) AS cnt FROM wisehall_pages')).cnt,
          sections: (await one('SELECT COUNT(*) AS cnt FROM wisehall_sections')).cnt,
          footnotes: (await one('SELECT COUNT(*) AS cnt FROM wisehall_footnotes')).cnt,
          timeline: (await one('SELECT COUNT(*) AS cnt FROM wisehall_timeline')).cnt,
          meta: await one('SELECT seed_version, source_kind, page_count, section_count FROM wisehall_meta WHERE id = 1'),
          liyue: await one("SELECT COUNT(*) AS cnt FROM wisehall_sections WHERE page_key = 'his/Liyue'"),
          footnoteSample: await one("SELECT text FROM wisehall_footnotes WHERE page_key = 'his/Liyue' AND n = 1"),
        }
      })()`, true)
      results.push({
        name: 'auto-seed',
        pass: Number(db.pages) === 16 && Number(db.sections) === 1166 && Number(db.footnotes) === 266 &&
          Number(db.timeline) === 296 && Number(db.meta?.seed_version) === 1 &&
          db.meta?.source_kind === 'seed' && Number(db.liyue?.cnt) > 50 &&
          !!String(db.footnoteSample?.text || '').trim(),
        detail: db,
      })

      // 打开终端 → 资源库 → 智慧宫
      await win.webContents.executeJavaScript(`window.location.hash = '#/terminal'`, true)
      await waitFor(win, '!!document.querySelector("[data-app-id=\\"library\\"]")', 15000, 'Dock 资源库按钮')
      await win.webContents.executeJavaScript(`document.querySelector('[data-app-id="library"]').click()`, true)
      await waitFor(win, `[...document.querySelectorAll('span')].some(el => (el.textContent || '').trim() === '智慧宫')`, 15000, '资源库中的智慧宫')
      const opened = await win.webContents.executeJavaScript(`(() => {
        const label = [...document.querySelectorAll('span')].find(el => (el.textContent || '').trim() === '智慧宫')
        if (!label) return false
        label.click()
        return true
      })()`, true)
      results.push({ name: 'open-app', pass: !!opened })
      await waitFor(win, `[...document.querySelectorAll('[data-window-titlebar]')].some(el => (el.innerText || '').includes('智慧宫'))`, 20000, '智慧宫窗口')
      await sleep(2500)
      const openDiag = await win.webContents.executeJavaScript(`(() => {
        const wins = [...document.querySelectorAll('[data-window-root]')].map(el => ({
          title: el.querySelector('[data-window-titlebar]')?.innerText || '',
          text: (el.innerText || '').slice(0, 160),
        }))
        return { hash: location.hash, body: document.body.innerText.slice(0, 600), wins }
      })()`, true)
      results.push({ name: 'open-diag', pass: true, detail: openDiag })
      await screenshot(win, '00-open')
      await waitFor(win, `document.body.innerText.includes('馆藏编目') && document.body.innerText.includes('日月全事')`, 20000, '北陆图书馆默认页')
      results.push({ name: 'default-northland', pass: true })
      await screenshot(win, '01-northland')

      // 认知层 → 条目列表 → 详情（主张 / 引文 / 来源）
      const loreTabOk = await clickText(win, 'button', '认知层')
      if (!loreTabOk) throw new Error('找不到认知层切换按钮')
      await waitFor(win, `document.body.innerText.includes('COMPREHENSION LAYER') && document.body.innerText.includes('已复核')`, 20000, '认知层列表')
      results.push({ name: 'lore-list', pass: true })
      await screenshot(win, '01b-lore')
      const loreCardOk = await win.webContents.executeJavaScript(`(() => {
        const el = document.querySelector('[data-lore-id="descenders"]')
        if (!el) return false
        el.click()
        return true
      })()`, true)
      if (!loreCardOk) throw new Error('找不到降临者条目')
      const loreDetail = await waitFor(win, `(() => {
        const text = document.body.innerText
        return text.includes('原文直述') && text.includes('来源') && text.includes('法涅斯')
      })()`, 20000, '降临者条目详情')
      results.push({ name: 'lore-detail', pass: !!loreDetail })
      await screenshot(win, '01c-lore-detail')

      // 切到日月全事 → 基本设定
      const tabOk = await clickText(win, 'button', '日月全事')
      if (!tabOk) throw new Error('找不到日月全事切换按钮')
      await waitFor(win, `document.body.innerText.includes('龙/龙蜥/光界') && document.body.innerText.includes('降临者')`, 20000, '基本设定卡片')
      results.push({ name: 'moon-basiclore', pass: true })
      await screenshot(win, '02-basiclore')

      // 提瓦特历史
      await clickText(win, 'button', '提瓦特历史')
      await waitFor(win, `!!document.querySelector('[data-wisehall-reader]') && document.body.innerText.includes('提瓦特·日月前事')`, 25000, '提瓦特历史阅读页')
      const reader = await win.webContents.executeJavaScript(`(() => {
        const root = document.querySelector('[data-wisehall-reader]')
        return {
          headings: root ? root.querySelectorAll('h2, h3, h4').length : 0,
          paragraphs: root ? root.querySelectorAll('p').length : 0,
          askAi: !!([...document.querySelectorAll('button')].find(b => (b.innerText || '').includes('问 AI'))),
        }
      })()`, true)
      results.push({ name: 'teyvathis-reader', pass: reader.headings > 20 && reader.paragraphs > 50 && reader.askAi, detail: reader })
      await screenshot(win, '03-teyvathis')

      // 各国历史 → 璃月
      await clickText(win, 'button', '各国历史')
      await waitFor(win, `document.body.innerText.includes('璃月') && document.body.innerText.includes('坎瑞亚')`, 20000, '各国历史卡片')
      // 国家卡背景图：种子里的 bg_image 已是绝对地址，若再拼一次站点前缀就会得到
      // https://站https//站/img/... 这种解析不出主机的地址（控制台 ERR_NAME_NOT_RESOLVED）。
      const nationBg = await win.webContents.executeJavaScript(`(() => {
        const urls = [...document.querySelectorAll('span[style*="background-image"]')]
          .map(el => el.style.backgroundImage)
          .map(value => (value.match(/url\\(["']?([^"')]+)["']?\\)/) || [])[1] || '')
          .filter(Boolean)
        return {
          count: urls.length,
          bad: urls.filter(url => !url.startsWith('https://genshinlore.makotowu.cn/img/country/')),
          sample: urls.slice(0, 2),
        }
      })()`, true)
      results.push({ name: 'nations-bg', pass: nationBg.count >= 8 && nationBg.bad.length === 0, detail: nationBg })
      await clickText(win, 'button', '璃月')
      await waitFor(win, `document.body.innerText.includes('辞行久远之躯')`, 25000, '璃月阅读页')
      const liyue = await win.webContents.executeJavaScript(`(() => {
        const root = document.querySelector('[data-wisehall-reader]')
        const text = root ? root.innerText : ''
        return {
          toc: root ? root.querySelectorAll('nav a, nav button').length : 0,
          tables: root ? root.querySelectorAll('table').length : 0,
          footnotes: root ? root.querySelectorAll('button[title^="脚注"], button[title]').length : 0,
          hasYaksha: text.includes('夜叉') || text.includes('若陀'),
        }
      })()`, true)
      results.push({ name: 'liyue-reader', pass: liyue.tables >= 1 && liyue.hasYaksha, detail: liyue })
      await screenshot(win, '04-liyue')

      // 时间线矩阵
      await clickText(win, 'button', '时间线')
      await waitFor(win, `!!document.querySelector('[data-wisehall-timeline]')`, 25000, '时间线矩阵')
      const timeline = await win.webContents.executeJavaScript(`(() => {
        const table = document.querySelector('[data-wisehall-timeline]')
        const headers = [...table.querySelectorAll('thead th')].map(el => (el.innerText || '').trim())
        return {
          headers,
          dataCells: table.querySelectorAll('tbody td').length,
          hasNation: headers.some(t => t.includes('至冬')) && headers.some(t => t.includes('坎瑞亚')),
          hasPeriod: table.innerText.includes('时期') && table.innerText.includes('子时期'),
          matrixButton: !![...document.querySelectorAll('button')].find(b => (b.innerText || '').includes('矩阵')),
        }
      })()`, true)
      results.push({
        name: 'timeline',
        pass: timeline.hasNation && timeline.hasPeriod && timeline.dataCells > 60 && timeline.matrixButton,
        detail: { headers: timeline.headers.slice(0, 26), dataCells: timeline.dataCells },
      })
      await screenshot(win, '05-timeline')

      // 纵向列表 + 按国家筛选
      await clickText(win, 'button', '纵向')
      await waitFor(win, `!!document.querySelector('[data-wisehall-timeline-list]')`, 10000, '时间线纵向列表')
      const listInfo = await win.webContents.executeJavaScript(`(() => {
        const box = document.querySelector('[data-wisehall-timeline-list]')
        return { sections: box ? box.querySelectorAll('section').length : 0, hasNation: box ? box.innerText.includes('璃月') : false }
      })()`)
      results.push({ name: 'timeline-list', pass: listInfo.sections >= 4 && listInfo.hasNation, detail: listInfo })
      await screenshot(win, '05b-timeline-list')
      await clickText(win, 'button', '矩阵')
      await waitFor(win, `!!document.querySelector('[data-wisehall-timeline]')`, 10000, '时间线矩阵回归')

      await win.webContents.executeJavaScript(`(() => {
        const select = [...document.querySelectorAll('select')].find(node => node.title === '按国家筛选')
        if (!select) return false
        const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set
        setter.call(select, '璃月')
        select.dispatchEvent(new Event('change', { bubbles: true }))
        return true
      })()`)
      await waitFor(win, `document.querySelectorAll('[data-wisehall-timeline] thead th').length === 3`, 10000, '按国家筛选')
      const filtered = await win.webContents.executeJavaScript(`(() => {
        const heads = [...document.querySelectorAll('[data-wisehall-timeline] thead th')].map(th => th.innerText.trim())
        return { heads, rows: document.querySelectorAll('[data-wisehall-timeline] tbody tr').length }
      })()`)
      results.push({ name: 'timeline-nation-filter', pass: filtered.heads.join(',') === '时期,子时期,璃月' && filtered.rows >= 10, detail: filtered })
      await screenshot(win, '05c-timeline-liyue')
      await win.webContents.executeJavaScript(`(() => {
        const select = [...document.querySelectorAll('select')].find(node => node.title === '按国家筛选')
        if (!select) return false
        const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set
        setter.call(select, 'all')
        select.dispatchEvent(new Event('change', { bubbles: true }))
        return true
      })()`)

      // 问 AI：回提瓦特历史，点问 AI 后 AI 窗口应预填篇目
      await clickText(win, 'button', '提瓦特历史')
      await waitFor(win, `document.body.innerText.includes('提瓦特·日月前事')`, 20000, '回到提瓦特历史')
      await clickText(win, 'button', '问 AI')
      await waitFor(win, `[...document.querySelectorAll('[data-window-titlebar]')].some(el => (el.innerText || '').includes('AI'))`, 20000, 'AI 窗口')
      const prefill = await waitFor(win, `(() => {
        const values = [...document.querySelectorAll('textarea')].map(t => t.value).filter(Boolean)
        return values.find(v => v.includes('日月全事')) || ''
      })()`, 15000, 'AI 输入框预填')
      results.push({
        name: 'ai-prefill',
        pass: String(prefill).includes('提瓦特·日月前事') && String(prefill).includes('genshinlore.makotowu.cn'),
        detail: String(prefill).slice(0, 220),
      })
      await screenshot(win, '06-ai-prefill')

      // 非开发者模式：主进程必须拒绝同步
      const denied = await win.webContents.executeJavaScript(`(async () => {
        await window.electronAPI.setDevMode(false)
        return await window.electronAPI.wisehallSync()
      })()`, true)
      results.push({
        name: 'sync-denied',
        pass: denied && denied.success === false && String(denied.error || '').includes('开发者'),
        detail: denied,
      })

      const failed = results.filter(r => !r.pass)
      finish({ ok: failed.length === 0, results }, failed.length === 0 ? 0 : 1)
    } catch (e) {
      results.push({ name: 'exception', pass: false, detail: e.message })
      finish({ ok: false, results, error: e.message }, 1)
    }
  })
})

app.on('window-all-closed', () => {})
setTimeout(() => finish({ ok: false, error: 'watchdog 300s', results }, 1), 300000)
require(path.join(PROJECT_ROOT, 'electron', 'main.js'))
