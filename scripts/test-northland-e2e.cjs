#!/usr/bin/env electron
/**
 * 北陆图书馆 / 角色语音 端到端回归（真实 Electron 主进程 + 临时基准库）
 *
 * 覆盖：
 *   1. 空目录 → initDatabase 建库后，migrateSchema 自动补齐 northland_entries /
 *      northland_meta / character_voices，且内置种子已导入
 *   2. 终端 → 资源库 → 北陆图书馆 能打开；总览 / 目录 / 正文可见，来源地址可见
 *   3. 库内搜索走数据库（搜索「七龙王」能命中）
 *   4. 非开发者模式 sync 必须被主进程拒绝；开发者模式可同步
 *   5. crawl-character 返回角色语音文字（胡桃），可供开发者工具栏落库
 *
 * 需要联网（同步 / 角色爬虫）。Run:
 *   env -u ELECTRON_RUN_AS_NODE electron scripts/test-northland-e2e.cjs
 */
const { app } = require('electron')
const fs = require('fs')
const os = require('os')
const path = require('path')
const { installCleanupHook, sweepLeftovers } = require('./lib/sandbox.cjs')

// CI / DSH 沙箱里 Chromium 的 SUID sandbox 起不来（Operation not permitted）；
// 端到端脚本与 shot-*.cjs 一样显式关闭 GPU 沙箱。
app.commandLine.appendSwitch('no-sandbox')
app.commandLine.appendSwitch('disable-gpu')

sweepLeftovers(['silvermoon-northland-test-'])

const PROJECT_ROOT = path.resolve(__dirname, '..')
const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'silvermoon-northland-test-'))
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
    fs.writeFileSync('/tmp/northland-e2e-result.json', JSON.stringify(payload, null, 2))
    fs.writeSync(1, `\n===NORTHLAND-E2E===\n${JSON.stringify(payload, null, 2)}\n`)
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

let started = false
const partialResults = []
app.on('browser-window-created', (_e, win) => {
  if (started) return
  win.webContents.once('did-finish-load', async () => {
    if (started) return
    started = true
    const results = []
    try {
      await sleep(800)
      // 1. 初始化数据库
      const init = await win.webContents.executeJavaScript('window.electronAPI.initDatabase()', true)
      if (!init || !init.success) throw new Error('initDatabase 失败：' + JSON.stringify(init))
      results.push({ name: 'initDatabase', pass: true, detail: init.message })
      await win.webContents.reload()
      await waitFor(win, '!!window.electronAPI && !!document.querySelector("[data-app-root]")', 30000, 'React 挂载')
      await sleep(1200)

      const counts = await win.webContents.executeJavaScript(`(async () => {
        const q = (sql) => window.electronAPI.dbQuery(sql, [])
        const entries = await q('SELECT COUNT(*) AS cnt FROM northland_entries')
        const meta = await q('SELECT entry_count, revision, source_url, seed_version FROM northland_meta WHERE id = 1')
        const voices = await q('SELECT COUNT(*) AS cnt FROM character_voices')
        const hutao = await q('SELECT COUNT(*) AS cnt FROM character_voices WHERE character_id = 10000046')
        const guming = await q("SELECT content FROM northland_entries WHERE entry_key = '纳塔 / 人文 / 古名'")
        const lords = await q("SELECT content FROM northland_entries WHERE entry_key = '提瓦特 / 龙 / 七龙王'")
        return {
          entries: entries.data?.[0]?.cnt,
          meta: meta.data?.[0],
          voices: voices.data?.[0]?.cnt,
          hutao: hutao.data?.[0]?.cnt,
          guming: guming.data?.[0]?.content || '',
          lords: lords.data?.[0]?.content || '',
        }
      })()`, true)
      results.push({
        name: 'auto-seed',
        pass: Number(counts.entries) === 273 && Number(counts.voices) > 5000 &&
          Number(counts.meta?.seed_version) === 5 &&
          counts.guming.includes('纳塔在历史上曾经面临过无数场危机') && !counts.guming.includes('详见词条') &&
          counts.lords.includes('| 元素 | 名字 |'),
        detail: { ...counts, guming: counts.guming.slice(0, 120), lords: counts.lords.slice(0, 120) },
      })

      // 1.5 模拟老基准库：把古名改回旧版「详见词条」占位，再触发一次数据库重开，
      // migrateSchema 应只修正这类未展开条目并把 seed_version 提升到 2。
      const repair = await win.webContents.executeJavaScript(`(async () => {
        const q = (sql, params = []) => window.electronAPI.dbQuery(sql, params)
        await q("UPDATE northland_entries SET content = '（详见词条「古名 · 介绍」）', summary = '（详见词条「古名 · 介绍」）' WHERE entry_key = '纳塔 / 人文 / 古名'", [])
        await q('UPDATE northland_meta SET seed_version = 0 WHERE id = 1', [])
        const backup = await window.electronAPI.createBackup('repair-test')
        const base = (backup.files || []).find(file => file.endsWith('_base.db'))
        if (!base) return { ok: false, error: '没有生成基准库备份' }
        const restored = await window.electronAPI.restoreBackup(base)
        if (!restored?.success) return { ok: false, error: restored?.error || '恢复失败' }
        const after = await q("SELECT content FROM northland_entries WHERE entry_key = '纳塔 / 人文 / 古名'", [])
        const meta = await q('SELECT seed_version FROM northland_meta WHERE id = 1', [])
        return {
          ok: true,
          content: after.data?.[0]?.content || '',
          seedVersion: meta.data?.[0]?.seed_version,
        }
      })()`, true)
      results.push({
        name: 'seed-repair',
        pass: !!repair?.ok && repair.content.includes('纳塔在历史上曾经面临过无数场危机') &&
          !repair.content.includes('详见词条') && Number(repair.seedVersion) === 5,
        detail: { ...repair, content: String(repair?.content || '').slice(0, 100) },
      })

      // 2. 进入终端，从资源库打开北陆图书馆
      await win.webContents.executeJavaScript(`window.location.hash = '#/terminal'`, true)
      await waitFor(win, '!!document.querySelector("[data-app-id=\\"library\\"]")', 15000, 'Dock 资源库按钮')
      await win.webContents.executeJavaScript(`document.querySelector('[data-app-id="library"]').click()`, true)
      await waitFor(win, `[...document.querySelectorAll('span')].some(el => (el.textContent || '').trim() === '北陆图书馆')`, 15000, '资源库中的北陆图书馆')
      const opened = await win.webContents.executeJavaScript(`(() => {
        // 资源库的程序项是带 onClick 的 div，名称在内部 span 上；点 span 让事件冒泡
        const label = [...document.querySelectorAll('span')].find(el => (el.textContent || '').trim() === '北陆图书馆')
        if (!label) return false
        label.click()
        return true
      })()`, true)
      results.push({ name: 'open-app', pass: !!opened })
      await waitFor(win, `document.body.innerText.includes('原神考据智库') && document.body.innerText.includes('信息来源')`, 20000, '北陆图书馆总览')
      const overviewText = await win.webContents.executeJavaScript(`document.body.innerText`, true)
      const sourceVisible = overviewText.includes('wiki.biligame.com/ys') && overviewText.includes('哔哩哔哩原神 WIKI')
      const rootsVisible = ['提瓦特', '蒙德', '璃月', '稻妻', '须弥', '枫丹', '纳塔', '至冬', '坎瑞亚', '天空岛'].every(t => overviewText.includes(t))
      results.push({ name: 'overview', pass: sourceVisible && rootsVisible, detail: { sourceVisible, rootsVisible } })

      const diag = await win.webContents.executeJavaScript(`(() => {
        const wins = [...document.querySelectorAll('[data-window-root]')].map(el => {
          const r = el.getBoundingClientRect()
          const cs = getComputedStyle(el)
          return { id: el.querySelector('[data-window-titlebar]')?.innerText || '', display: cs.display, opacity: cs.opacity, z: cs.zIndex, rect: [r.left, r.top, r.width, r.height], text: (el.innerText || '').slice(0, 80) }
        })
        return { hash: location.hash, pathname: location.pathname, wins, bodyHasOverview: document.body.innerText.includes('馆藏编目') }
      })()`, true)
      results.push({ name: 'diag-after-open', pass: true, detail: diag })

      // 截图（便于人工核对美观/可读性）
      try {
        await sleep(1500)
        win.webContents.invalidate()
        await sleep(300)
        const image = await win.capturePage()
        fs.writeFileSync(path.join(tmpRoot, 'overview.png'), image.toPNG())
        fs.writeFileSync('/tmp/northland-overview.png', image.toPNG())
      } catch (_) {}

      // 3. 点开「蒙德」编目
      await win.webContents.executeJavaScript(`(() => {
        const card = [...document.querySelectorAll('button')].find(b => {
          const t = b.textContent || ''
          return t.includes('蒙德') && t.includes('风与牧歌')
        })
        if (card) card.click()
        return !!card
      })()`, true)
      await waitFor(win, `document.body.innerText.includes('风与牧歌的城邦') && document.body.innerText.includes('本编目下的词条')`, 15000, '蒙德词条')
      const mondstadt = await win.webContents.executeJavaScript(`document.body.innerText`, true)
      results.push({ name: 'open-entry', pass: mondstadt.includes('四风守护') && mondstadt.includes('本编目下的词条') })

      // 4. 库内搜索（走数据库）
      const searchOk = await win.webContents.executeJavaScript(`(async () => {
        const input = document.querySelector('input[aria-label="搜索北陆图书馆词条与正文"]')
        if (!input) return { ok: false, reason: 'no input' }
        const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set
        setter.call(input, '元素龙王')
        input.dispatchEvent(new Event('input', { bubbles: true }))
        await new Promise(r => setTimeout(r, 900))
        const text = document.body.innerText
        return { ok: text.includes('个匹配词条') && text.includes('七龙王'), text: text.slice(0, 500) }
      })()`, true)
      results.push({ name: 'db-search', pass: !!searchOk.ok, detail: searchOk.reason || '' })
      await win.webContents.executeJavaScript(`(() => {
        const item = [...document.querySelectorAll('aside button')].find(b => (b.textContent || '').includes('七龙王'))
        if (item) item.click()
        return !!item
      })()`, true)
      await waitFor(win, `!!document.querySelector('mark') && document.body.innerText.includes('七龙王')`, 15000, '搜索高亮')
      results.push({ name: 'search-jump', pass: true })

      // 4.5 转写进来的表格应渲染成真正的 <table>，而不是原始 {| 标记
      const tableRender = await win.webContents.executeJavaScript(`(() => {
        const table = document.querySelector('[data-northland-root] table')
        const text = document.body.innerText
        return { hasTable: !!table, headers: table ? [...table.querySelectorAll('th')].map(el => el.textContent.trim()) : [], hasBody: text.includes('法涅斯占领提瓦特') }
      })()`, true)
      results.push({ name: 'table-render', pass: !!tableRender.hasTable && tableRender.hasBody && tableRender.headers.includes('元素'), detail: tableRender })

      // 5. 同步权限
      const denied = await win.webContents.executeJavaScript(`(async () => {
        await window.electronAPI.setDevMode(false)
        return await window.electronAPI.northlandSync()
      })()`, true)
      results.push({ name: 'sync-denied', pass: denied && denied.success === false && String(denied.error || '').includes('开发者'), detail: denied })

      const synced = await win.webContents.executeJavaScript(`(async () => {
        await window.electronAPI.setDevMode(true)
        const res = await window.electronAPI.northlandSync()
        await window.electronAPI.setDevMode(false)
        const q = await window.electronAPI.dbQuery("SELECT content FROM northland_entries WHERE entry_key = '纳塔 / 人文 / 古名'", [])
        return { ...res, guming: q.data?.[0]?.content || '' }
      })()`, true)
      results.push({
        name: 'sync-dev',
        pass: !!synced && synced.success === true && Number(synced.count) >= 250 &&
          synced.guming.includes('纳塔在历史上曾经面临过无数场危机') && !synced.guming.includes('详见词条'),
        detail: { ...synced, guming: String(synced.guming || '').slice(0, 120) },
      })

      // 6. 角色语音爬虫（直接取 wiki 语音页；不依赖 nanoka 的完整角色接口）
      const voice = await win.webContents.executeJavaScript(`window.electronAPI.crawlCharacterVoices('胡桃')`, true)
      const voices = voice?.data?.voices || []
      const clean = voices.every(v => v.content && !/[<>[\\]]/.test(v.content))
      results.push({
        name: 'crawl-character-voices',
        pass: !!voice?.success && voices.length > 40 && clean && String(voice.data.source_url || '').includes('%'),
        detail: { success: voice?.success, error: voice?.error, count: voices.length, clean, sample: voices[0] },
      })

      // 6.5 角色详情页：语音栏可见（基准库内置语音）
      await win.webContents.executeJavaScript(`window.location.hash = '#/characters/10000046'`, true)
      await waitFor(win, `document.body.innerText.includes('角色语音') && document.body.innerText.includes('初次见面')`, 20000, '角色语音栏')
      const voiceSection = await win.webContents.executeJavaScript(`(() => {
        const text = document.body.innerText
        return { hasSection: text.includes('角色语音'), hasLine: text.includes('唷，找本堂主有何贵干'), hasSource: text.includes('文本来源') }
      })()`, true)
      results.push({ name: 'character-voice-ui', pass: !!(voiceSection.hasSection && voiceSection.hasLine && voiceSection.hasSource), detail: voiceSection })
      try {
        // 滚到语音栏再截图，用于人工核对阅读排版
        await win.webContents.executeJavaScript(`(() => {
          const heading = [...document.querySelectorAll('h2')].find(el => (el.textContent || '').trim() === '角色语音')
          if (heading) heading.scrollIntoView({ block: 'start' })
          return !!heading
        })()`, true)
        await sleep(1200)
        win.webContents.invalidate()
        await sleep(300)
        const image = await win.capturePage()
        fs.writeFileSync('/tmp/northland-character-voice.png', image.toPNG())
      } catch (_) {}

      // 6.8 全局搜索适配：编制索引后能搜到「七龙王」，点击结果应打开图书馆并定位
      await win.webContents.executeJavaScript(`document.querySelector('[data-app-id="search"]')?.click()`, true)
      await waitFor(win, `document.querySelector('input[placeholder^="搜索名称"]')`, 15000, '全局搜索输入框')
      // 等 IndexedDB 读取完成（loading → missing/ready），再决定是否编制
      await waitFor(win, `['missing','ready'].includes(document.querySelector('[data-search-index-status]')?.getAttribute('data-search-index-status'))`, 20000, '全局搜索索引状态')
      const indexStatus = await win.webContents.executeJavaScript(`document.querySelector('[data-search-index-status]')?.getAttribute('data-search-index-status')`, true)
      if (indexStatus !== 'ready') {
        await win.webContents.executeJavaScript(`(() => {
          const b = [...document.querySelectorAll('button')].find(x => (x.textContent || '').trim() === '编制索引')
          if (b) b.click()
          return !!b
        })()`, true)
        await waitFor(win, `document.querySelector('[data-search-index-status="ready"]')`, 120000, '全局搜索索引编制')
      }
      const globalSearch = await win.webContents.executeJavaScript(`(async () => {
        const input = document.querySelector('input[placeholder^="搜索名称"]')
        if (!input) return { ok: false, reason: 'no input' }
        const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set
        setter.call(input, '元素龙王')
        input.dispatchEvent(new Event('input', { bubbles: true }))
        await new Promise(r => setTimeout(r, 900))
        const text = document.body.innerText
        const results = [...document.querySelectorAll('[data-search-result]')]
        const hit = results.find(b => {
          const t = b.textContent || ''
          return t.includes('七龙王')
        })
        if (hit) hit.click()
        return {
          ok: !!hit,
          resultCount: results.length,
          indexStatus: document.querySelector('[data-search-index-status]')?.getAttribute('data-search-index-status'),
          hasCategory: text.includes('北陆图书馆'),
          resultTexts: results.slice(0, 5).map(b => (b.textContent || '').slice(0, 80)),
        }
      })()`, true)
      results.push({ name: 'global-search-northland', pass: !!globalSearch.ok, detail: globalSearch })
      await waitFor(win, `document.body.innerText.includes('提瓦特 / 龙 / 七龙王') && !!document.querySelector('mark')`, 20000, '全局搜索定位词条')
      results.push({ name: 'global-search-jump', pass: true })

      // 7. 刷新后仍能显示同步后的数据（不依赖前端缓存）
      const refresh = await win.webContents.executeJavaScript(`(async () => {
        const q = (sql) => window.electronAPI.dbQuery(sql, [])
        const entries = await q('SELECT COUNT(*) AS cnt FROM northland_entries')
        const meta = await q('SELECT entry_count, last_synced_at FROM northland_meta WHERE id = 1')
        return { entries: entries.data?.[0]?.cnt, meta: meta.data?.[0] }
      })()`, true)
      results.push({ name: 'db-persisted', pass: Number(refresh.entries) >= 250 && !!refresh.meta?.last_synced_at, detail: refresh })

      const failed = results.filter(r => !r.pass)
      finish({ ok: failed.length === 0, failed: failed.length, results }, failed.length === 0 ? 0 : 1)
    } catch (e) {
      finish({ ok: false, error: e.message, stack: e.stack, results }, 1)
    }
  })
})
setTimeout(() => finish({ ok: false, error: 'watchdog 300s', results: partialResults }, 1), 300000)
require(path.join(PROJECT_ROOT, 'electron', 'main.js'))
