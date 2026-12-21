#!/usr/bin/env electron
/**
 * 分享卡「真实数据 + 真实 UI」回归测试。
 *
 * 走生产构建与真实主进程，逐个板块打开分享弹窗，核验：
 *   S1 角色 / 武器 / 圣遗物 / 背包 / 食物 / 书籍 / 祈愿 / 挑战 / 数据
 *      都能找到入口，点开后能渲染出 PNG 预览；
 *   S2 预览图有真实尺寸（不是空白 canvas）；
 *   S3 离屏 DOM 卡片确实保留了富文本颜色/粗体、图片/图标与 Genshin Impact 字体；
 *   S4 书籍「包含正文内容」勾选后，重新生成的图明显更高；
 *   S5 保存按钮在预览就绪后可用，且能真的写出 PNG；全程无渲染错误。
 *
 * 生成的整图写到 .share-preview/real-<板块>.png，弹窗截图写到
 * .share-preview/ui-<板块>.png，便于人工核对真实图片与排版。
 *
 * Run: npm run test:share:ui
 *      （等价于 env -u ELECTRON_RUN_AS_NODE electron scripts/test-share-ui.cjs）
 */
const { app, dialog } = require('electron')
const fs = require('fs')
const os = require('os')
const path = require('path')

app.commandLine.appendSwitch('no-sandbox')
app.commandLine.appendSwitch('disable-gpu')
app.disableHardwareAcceleration()

const PROJECT_ROOT = path.resolve(__dirname, '..')
const DATA_DIR = path.join(PROJECT_ROOT, '.glass-preview', 'run', 'data')
const OUT_DIR = path.join(PROJECT_ROOT, '.share-preview')
const profileDir = fs.mkdtempSync(path.join(os.tmpdir(), 'silvermoon-share-'))
fs.mkdirSync(OUT_DIR, { recursive: true })
fs.mkdirSync(profileDir, { recursive: true })
fs.writeFileSync(path.join(profileDir, 'config.json'),
  JSON.stringify({ dbDir: DATA_DIR, activeBaseDb: 'silvermoon_terminal.db' }, null, 2))
app.setPath('userData', profileDir)
process.env.SILVERMOON_DISABLE_DEVTOOLS = '1'
Object.defineProperty(app, 'isPackaged', { value: true, configurable: true })

let finished = false
function cleanup() { try { fs.rmSync(profileDir, { recursive: true, force: true }) } catch (_) {} }
function finish(payload, code) {
  if (finished) return
  finished = true
  cleanup()
  try { fs.writeSync(1, `\n===SHARE-UI===\n${JSON.stringify(payload, null, 2)}\n`) } catch (_) {}
  process.exitCode = code
  setTimeout(() => { try { app.exit(code) } catch (_) { process.exit(code) } }, 200)
}

const wait = ms => new Promise(r => setTimeout(r, ms))
const exec = (win, code) => win.webContents.executeJavaScript(code, true)
async function waitFor(win, expr, label, timeoutMs = 40000) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    try { if (await exec(win, expr)) return true } catch (_) {}
    await wait(100)
  }
  throw new Error(`timeout waiting for ${label}`)
}
async function shot(win, file) {
  try { win.webContents.invalidate() } catch (_) {}
  await wait(400)
  const img = await win.webContents.capturePage()
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, img.toPNG())
}

const clickShare = (label) => `(() => {
  const buttons = [...document.querySelectorAll('button')].filter(b => (b.getAttribute('aria-label') || '') === ${JSON.stringify(label)})
  const visible = buttons.find(b => b.getClientRects().length > 0)
  if (!visible) return 'not-found'
  visible.click()
  return 'ok'
})()`

const CLOSE_DIALOG = `(() => {
  const dialog = document.querySelector('[role="dialog"][aria-label]')
  if (!dialog) return 'no-dialog'
  const btn = [...document.querySelectorAll('button')].find(b => b.getAttribute('aria-label') === '关闭')
  if (btn) btn.click()
  return 'ok'
})()`

const PREVIEW_INFO = `(() => {
  const dialog = document.querySelector('[role="dialog"][aria-label]')
  if (!dialog) return { ok: false, reason: 'no-dialog' }
  const img = dialog.querySelector('img[alt$="分享图预览"]')
  if (!img) return { ok: false, reason: 'no-preview' }
  return {
    ok: true,
    label: dialog.getAttribute('aria-label'),
    src: img.src,
    naturalWidth: img.naturalWidth,
    naturalHeight: img.naturalHeight,
    saveDisabled: (() => {
      const b = [...dialog.querySelectorAll('button')].find(x => (x.textContent || '').includes('保存图片'))
      return b ? b.disabled : null
    })(),
    text: (dialog.innerText || '').slice(0, 400),
  }
})()`

const rendererErrors = []
let started = false

function parseDataUrl(src) {
  return Buffer.from(String(src).replace(/^data:image\/png;base64,/, ''), 'base64')
}

/** 打开某个 hash 页 → 点分享 → 等预览 → 存整图与弹窗截图 */
async function captureModule(win, item) {
  const problems = []
  await exec(win, `location.hash = ${JSON.stringify(item.hash)}`)
  await waitFor(win, `document.querySelector('main')`, `${item.label} main`)
  await wait(item.wait || 2200)
  // 详情栏/详情页可能还在异步读库
  if (item.readyExpr) {
    await waitFor(win, item.readyExpr, `${item.label} ready`, 30000).catch(() => {})
  }
  if (item.prepare) {
    const prepared = await exec(win, item.prepare)
    if (prepared !== 'ok') {
      problems.push(`准备${item.label}失败：${prepared}`)
      return { name: item.label, pass: false, problems }
    }
    await wait(item.prepareWait || 600)
  }
  const clicked = await exec(win, clickShare(item.ariaLabel))
  if (clicked !== 'ok') {
    problems.push(`找不到分享入口（${item.ariaLabel}）`)
    return { name: item.label, pass: false, problems }
  }
  try {
    await waitFor(win, `(() => {
      const d = document.querySelector('[role="dialog"][aria-label=${JSON.stringify(item.dialogLabel)}]')
      if (!d) return false
      const img = d.querySelector('img[alt$="分享图预览"]')
      return !!(img && img.complete && img.naturalWidth > 0)
    })()`, `${item.label} 预览`, 60000)
  } catch (e) {
    problems.push(`分享图预览没有生成：${e.message}`)
    await exec(win, CLOSE_DIALOG)
    return { name: item.label, pass: false, problems }
  }
  const info = await exec(win, PREVIEW_INFO)
  if (!info.ok) problems.push(`预览不可用：${info.reason}`)
  if (info.ok) {
    if (!(info.naturalWidth >= 1120)) problems.push(`预览宽度异常：${info.naturalWidth}`)
    if (!(info.naturalHeight >= 600)) problems.push(`预览高度异常：${info.naturalHeight}`)
    if (info.saveDisabled) problems.push('保存按钮在预览就绪后仍然是禁用状态')
    fs.writeFileSync(path.join(OUT_DIR, `real-${item.key}.png`), parseDataUrl(info.src))
  }
  await shot(win, path.join(OUT_DIR, `ui-${item.key}.png`))
  const result = {
    name: item.label,
    pass: problems.length === 0,
    problems,
    width: info.naturalWidth,
    height: info.naturalHeight,
    dialogLabel: info.label,
  }

  if (item.key === 'character') {
    const fidelity = await exec(win, `(() => {
      const card = document.querySelector('[data-share-card]')
      if (!card) return { ok: false, reason: 'no-card' }
      const spans = [...card.querySelectorAll('span[style]')]
      const styleOf = el => el.getAttribute('style') || ''
      return {
        ok: true,
        richColors: spans.filter(el => /(^|;)\\s*color:/.test(styleOf(el))).length,
        richBold: spans.filter(el => /font-weight/.test(styleOf(el))).length,
        images: card.querySelectorAll('[data-share-image]').length,
        icons: card.querySelectorAll('svg').length,
        font: getComputedStyle(card).fontFamily,
        fontLoaded: document.fonts.check('16px "Genshin Impact"'),
        height: card.scrollHeight,
      }
    })()`)
    result.fidelity = fidelity
    if (!fidelity.ok) problems.push(`找不到离屏分享卡：${fidelity.reason}`)
    else {
      if (fidelity.richColors + fidelity.richBold < 1) problems.push('分享卡没有保留富文本颜色/粗体')
      if (fidelity.images < 1) problems.push('分享卡没有保留图片/图标')
      if (!/Genshin Impact/.test(fidelity.font)) problems.push(`分享卡字体丢失：${fidelity.font}`)
      if (!fidelity.fontLoaded) problems.push('Genshin Impact 字体没有加载')
    }
  }
  // 幽境危战：默认只勾选 N6，其余难度按需加入
  if (item.key === 'challenge') {
    const options = await exec(win, `(() => {
      const d = document.querySelector('[role="dialog"][aria-label]')
      if (!d) return []
      return [...d.querySelectorAll('label')]
        .filter(l => l.querySelector('input[type=checkbox]'))
        .map(l => ({
          text: (l.innerText || '').trim().split('\\n')[0],
          checked: !!l.querySelector('input[type=checkbox]').checked,
        }))
    })()`)
    result.difficultyOptions = options
    if (options.length !== 3) problems.push(`幽境危战难度选项数量异常：${options.length}`)
    const n6 = options.find(o => o.text.includes('绝境'))
    if (!n6) problems.push('缺少绝境（N6）选项')
    else if (!n6.checked) problems.push('绝境（N6）默认没有勾选')
    if (options.filter(o => o.checked).length !== 1) problems.push('默认勾选的难度不止 N6 一个')
  }

  // 幻想真境剧诗：推荐元素 / 开幕角色 / 特邀角色都要带图标
  if (item.key === 'theater') {
    const iconCount = await exec(win, `document.querySelectorAll('[data-share-card] [data-share-tags] [data-share-image], [data-share-card] [data-share-characters] [data-share-image]').length`)
    result.theaterTagIcons = iconCount
    if (!(iconCount >= 10)) problems.push(`剧诗分享卡的元素/角色图标数量异常：${iconCount}`)
  }

  // 书籍：勾选「包含正文内容」后应重新生成一张更高的图
  if (item.testBodyOption) {
    const check = await exec(win, `(() => {
      const d = document.querySelector('[role="dialog"][aria-label]')
      const labels = [...d.querySelectorAll('label')]
      const label = labels.find(l => (l.innerText || '').includes('包含正文内容'))
      if (!label) return 'no-option'
      const input = label.querySelector('input[type=checkbox]')
      if (!input) return 'no-checkbox'
      input.click()
      return 'ok'
    })()`)
    if (check !== 'ok') {
      problems.push(`书籍正文选项不可用：${check}`)
    } else {
      await waitFor(win, `(() => {
        const d = document.querySelector('[role="dialog"][aria-label]')
        const img = d ? d.querySelector('img[alt$="分享图预览"]') : null
        return !!(img && img.complete && img.naturalHeight > ${info.naturalHeight + 400})
      })()`, '书籍正文版预览', 90000).catch(() => {})
      const withBody = await exec(win, PREVIEW_INFO)
      if (!withBody.ok || !(withBody.naturalHeight > info.naturalHeight + 400)) {
        problems.push(`勾选正文后图片没有明显变高（${info.naturalHeight} → ${withBody.naturalHeight || 0}）`)
      } else {
        fs.writeFileSync(path.join(OUT_DIR, 'real-book-with-content.png'), parseDataUrl(withBody.src))
        await shot(win, path.join(OUT_DIR, 'ui-book-with-content.png'))
        result.bodyHeight = withBody.naturalHeight
      }
    }
  }

  // 首个板块顺带验证完整保存链路：临时接管保存对话框，点「保存图片」，
  // 确认主进程真的把 PNG 写到盘上（这一步同时覆盖 share-card-export IPC）。
  if (item.testSave) {
    const target = path.join(OUT_DIR, 'saved-from-ui.png')
    try { fs.rmSync(target, { force: true }) } catch (_) {}
    const originalShowSaveDialog = dialog.showSaveDialog
    dialog.showSaveDialog = async () => ({ canceled: false, filePath: target })
    try {
      const saveApi = await exec(win, `typeof window.electronAPI?.shareCardExport === 'function'`)
      if (!saveApi) problems.push('preload 没有暴露 shareCardExport')
      const clickedSave = await exec(win, `(() => {
        const d = document.querySelector('[role="dialog"][aria-label]')
        if (!d) return 'no-dialog'
        const b = [...d.querySelectorAll('button')].find(x => (x.textContent || '').includes('保存图片'))
        if (!b || b.disabled) return 'no-save-button'
        b.click()
        return 'ok'
      })()`)
      if (clickedSave !== 'ok') {
        problems.push(`保存按钮不可点：${clickedSave}`)
      } else {
        const deadline = Date.now() + 20000
        while (Date.now() < deadline && !(fs.existsSync(target) && fs.statSync(target).size > 10000)) await wait(150)
        if (!fs.existsSync(target) || fs.statSync(target).size < 10000) {
          problems.push('点击保存后没有写出 PNG 文件')
        } else {
          result.savedBytes = fs.statSync(target).size
        }
      }
    } finally {
      dialog.showSaveDialog = originalShowSaveDialog
    }
  }

  await exec(win, CLOSE_DIALOG)
  await wait(400)
  result.pass = problems.length === 0
  return result
}

async function checkCharacterContextShare(win) {
  const problems = []
  await exec(win, `location.hash = '#/characters'`)
  await waitFor(win, `document.querySelectorAll('[data-item-id]').length > 0`, '角色卡片', 30000)
  await wait(1200)
  const opened = await exec(win, `(() => {
    const card = document.querySelector('[data-item-id]')
    if (!card) return false
    const r = card.getBoundingClientRect()
    card.dispatchEvent(new MouseEvent('contextmenu', {
      bubbles: true, cancelable: true, button: 2,
      clientX: r.left + r.width / 2, clientY: r.top + r.height / 2,
    }))
    return true
  })()`)
  if (!opened) problems.push('找不到角色卡片')
  await wait(300)
  const menuText = await exec(win, `(() => [...document.querySelectorAll('button')].filter(b => b.getClientRects().length).map(b => (b.innerText || '').trim()).filter(Boolean).slice(-8))()`)
  const clicked = await exec(win, `(() => {
    const btn = [...document.querySelectorAll('button')].find(b => (b.innerText || '').trim() === '分享' && b.getClientRects().length)
    if (!btn) return 'not-found'
    btn.click()
    return 'ok'
  })()`)
  if (clicked !== 'ok') problems.push(`右键菜单里找不到分享按钮：${clicked}（菜单文字：${(menuText || []).join(' / ')}）`)
  try {
    await waitFor(win, `(() => {
      const d = document.querySelector('[role="dialog"][aria-label="分享角色"]')
      const img = d && d.querySelector('img[alt$="分享图预览"]')
      return !!(img && img.complete && img.naturalWidth > 0)
    })()`, '角色右键分享预览', 60000)
  } catch (e) {
    problems.push(`右键分享没有生成预览：${e.message}`)
    await exec(win, CLOSE_DIALOG)
    return { name: '角色右键分享', pass: false, problems }
  }
  const info = await exec(win, PREVIEW_INFO)
  if (!info.ok) problems.push(`右键分享预览不可用：${info.reason}`)
  else {
    fs.writeFileSync(path.join(OUT_DIR, 'real-character-context.png'), parseDataUrl(info.src))
    await shot(win, path.join(OUT_DIR, 'ui-character-context.png'))
  }
  await exec(win, CLOSE_DIALOG)
  await wait(400)
  return { name: '角色右键分享', pass: problems.length === 0, problems, width: info.naturalWidth, height: info.naturalHeight }
}

async function run(win) {
  const results = []
  // 从真实库里挑有图/有正文的条目，避免第一名是空数据
  const ids = await exec(win, `(async () => {
    const q = async (sql) => (await window.electronAPI.dbQuery(sql, [])).data || []
    const char = await q("SELECT c.id FROM characters c JOIN character_talents t ON t.character_id = c.id WHERE c.splash_art IS NOT NULL AND c.splash_art != '' AND t.description_zh LIKE '%[color%' LIMIT 1")
    const weapon = await q("SELECT id FROM weapons WHERE image IS NOT NULL AND image != '' LIMIT 1")
    const artifact = await q("SELECT id FROM artifacts WHERE image IS NOT NULL AND image != '' LIMIT 1")
    const material = await q("SELECT id FROM materials WHERE image IS NOT NULL AND image != '' LIMIT 1")
    const food = await q("SELECT id FROM foods WHERE image IS NOT NULL AND image != '' LIMIT 1")
    const book = await q("SELECT book_id AS id FROM book_volumes WHERE content IS NOT NULL AND content != '' LIMIT 1")
    return {
      character: char[0] && char[0].id,
      weapon: weapon[0] && weapon[0].id,
      artifact: artifact[0] && artifact[0].id,
      material: material[0] && material[0].id,
      food: food[0] && food[0].id,
      book: book[0] && book[0].id,
    }
  })()`)

  const modules = [
    { key: 'character', label: '角色', hash: ids.character ? `#/characters/${ids.character}` : '#/characters', ariaLabel: '把条目整理成一张图片分享', dialogLabel: '分享角色', wait: 2600, testSave: true },
    { key: 'weapon', label: '武器', hash: ids.weapon ? `#/weapons/${ids.weapon}` : '#/weapons', ariaLabel: '把条目整理成一张图片分享', dialogLabel: '分享武器', wait: 2600 },
    { key: 'artifact', label: '圣遗物', hash: ids.artifact ? `#/artifacts/${ids.artifact}` : '#/artifacts', ariaLabel: '把条目整理成一张图片分享', dialogLabel: '分享圣遗物', wait: 2600 },
    { key: 'material', label: '背包', hash: ids.material ? `#/materials/${ids.material}` : '#/materials', ariaLabel: '把条目整理成一张图片分享', dialogLabel: '分享物品', wait: 2600 },
    { key: 'food', label: '食物', hash: ids.food ? `#/foods/${ids.food}` : '#/foods', ariaLabel: '把条目整理成一张图片分享', dialogLabel: '分享食物', wait: 2600 },
    { key: 'book', label: '书籍', hash: ids.book ? `#/books/${ids.book}` : '#/books', ariaLabel: '把条目整理成一张图片分享', dialogLabel: '分享书籍', wait: 2600, testBodyOption: true },
    { key: 'wish', label: '祈愿', hash: '#/wishes', ariaLabel: '分享为图片', dialogLabel: '分享祈愿', wait: 3000 },
    { key: 'challenge', label: '挑战', hash: '#/challenges', ariaLabel: '把这期挑战整理成分享图', dialogLabel: '分享挑战', wait: 3000 },
    {
      key: 'theater',
      label: '挑战（剧诗）',
      hash: '#/challenges',
      ariaLabel: '把这期挑战整理成分享图',
      dialogLabel: '分享挑战',
      wait: 2600,
      prepare: `(async () => {
        const tab = [...document.querySelectorAll('button')].find(b => (b.textContent || '').trim() === '幻想真境剧诗')
        if (!tab) return 'no-tab'
        tab.click()
        for (let i = 0; i < 60; i++) {
          await new Promise(r => setTimeout(r, 100))
          const btn = [...document.querySelectorAll('button')].find(b => (b.getAttribute('aria-label') || '') === '把这期挑战整理成分享图')
          if (btn && document.body.innerText.includes('推荐元素')) return 'ok'
        }
        return 'no-share'
      })()`,
      prepareWait: 500,
    },
    { key: 'data', label: '数据', hash: '#/data', ariaLabel: '把这条数据整理成分享图', dialogLabel: '分享数据', wait: 3000, readyExpr: `!!document.querySelector('[data-split-detail] section[data-detail-id]')` },
  ]

  for (const mod of modules) {
    try { results.push(await captureModule(win, mod)) }
    catch (e) { results.push({ name: mod.label, pass: false, problems: [e.message] }) }
  }
  try { results.push(await checkCharacterContextShare(win)) }
  catch (e) { results.push({ name: '角色右键分享', pass: false, problems: [e.message] }) }
  return results
}

app.on('browser-window-created', (_e, win) => {
  if (started) return
  win.webContents.on('console-message', (_ev, level, message) => {
    if (level >= 3) { rendererErrors.push(message); console.log(`[renderer:${level}] ${message}`) }
  })
  win.webContents.once('did-finish-load', async () => {
    if (started) return
    started = true
    try {
      await waitFor(win, `!!document.querySelector('main')`, 'main')
      await wait(1800)
      await exec(win, `window.__shareProbeReady = true`)
      const results = await run(win)
      if (rendererErrors.length) results.push({ name: '渲染错误', pass: false, problems: rendererErrors.slice(0, 5) })
      const failed = results.filter(r => !r.pass)
      finish({ ok: failed.length === 0, failed: failed.length, results }, failed.length === 0 ? 0 : 1)
    } catch (e) {
      finish({ ok: false, error: e.message, results: [] }, 1)
    }
  })
})

setTimeout(() => finish({ ok: false, error: 'watchdog 420s' }, 1), 420000)

try {
  require(path.join(PROJECT_ROOT, 'electron', 'main.js'))
} catch (e) {
  finish({ ok: false, error: `启动失败: ${e.message}` }, 1)
}
