#!/usr/bin/env electron
/**
 * 挑战页敌人关联冒烟：深渊/剧诗引用敌情图片、默认等级、血量、点击跳转、编辑器。
 * Run: SILVERMOON_TEST_NO_SANDBOX=1 env -u ELECTRON_RUN_AS_NODE electron scripts/test-challenge-enemies.cjs [--shot]
 */
const { app } = require('electron')
const fs = require('fs')
const os = require('os')
const path = require('path')
const { installCleanupHook, sweepLeftovers } = require('./lib/sandbox.cjs')

sweepLeftovers(['silvermoon-challenge-enemies-'])
if (process.env.SILVERMOON_TEST_NO_SANDBOX === '1') {
  app.commandLine.appendSwitch('no-sandbox')
  app.commandLine.appendSwitch('disable-gpu')
  app.disableHardwareAcceleration()
}

const PROJECT_ROOT = path.resolve(__dirname, '..')
const DATA_DIRS = [process.env.SILVERMOON_TEST_DATA_DIR, '/Users/stargomia/Files/GenshinWikiData'].filter(Boolean)
const OUT_DIR = path.join(PROJECT_ROOT, '.challenge-enemies-preview')
const WANT_SHOT = process.argv.includes('--shot')
const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'silvermoon-challenge-enemies-'))
const profileDir = path.join(tmpRoot, 'profile')
const dataDir = path.join(tmpRoot, 'data')
fs.mkdirSync(profileDir, { recursive: true })
fs.mkdirSync(dataDir, { recursive: true })
for (const f of ['silvermoon_terminal.db', 'user.db', 'user.json']) {
  const src = DATA_DIRS.map(d => path.join(d, f)).find(p => fs.existsSync(p))
  if (src) fs.copyFileSync(src, path.join(dataDir, f))
}
const imagesSrc = DATA_DIRS.map(d => path.join(d, 'images-Medium', 'Monster')).find(p => fs.existsSync(p))
if (imagesSrc) {
  try {
    fs.mkdirSync(path.join(dataDir, 'images-test'), { recursive: true })
    fs.cpSync(imagesSrc, path.join(dataDir, 'images-test', 'Monster'), { recursive: true })
  } catch (_) {}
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
  try { fs.writeSync(1, `\n===CHALLENGE-ENEMIES===\n${JSON.stringify(payload, null, 2)}\n`) } catch (_) {}
  process.exitCode = code
  setTimeout(() => { try { app.exit(code) } catch (_) { process.exit(code) } }, 200)
}

const wait = ms => new Promise(r => setTimeout(r, ms))
const exec = (win, code) => win.webContents.executeJavaScript(code, true)
async function waitFor(win, expr, label, timeoutMs = 60000) {
  const deadline = Date.now() + timeoutMs
  let last = null
  while (Date.now() < deadline) {
    try { const v = await exec(win, expr); if (v) return v } catch (e) { last = e }
    await wait(100)
  }
  throw new Error(`timeout waiting for ${label}${last ? `: ${last.message}` : ''}`)
}
async function openChallengeEdit(win, id) {
  const ok = await exec(win, `(() => {
    const card = document.querySelector('[data-challenge-id="${id}"]')
    const btn = card && [...card.querySelectorAll('button')].find(b => b.textContent.trim() === '编辑')
    if (!btn) return false
    btn.click(); return true
  })()`)
  return ok
}
async function shot(win, file) {
  try { win.webContents.invalidate() } catch (_) {}
  await wait(500)
  const img = await win.webContents.capturePage()
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, img.toPNG())
}

const probeCard = id => `(() => {
  const root = document.querySelector('[data-challenge-id="${id}"]')
  const chips = root ? [...root.querySelectorAll('[data-enemy-ref]')].filter(c => c.getClientRects().length > 0) : []
  const imgs = root ? [...root.querySelectorAll('[data-enemy-ref] img')] : []
  return {
    chips: chips.length,
    text: chips.map(c => c.innerText).join(' | '),
    ids: chips.map(c => c.getAttribute('data-enemy-ref')).filter(Boolean),
    images: imgs.length,
    broken: imgs.filter(i => i.complete && i.naturalWidth === 0).length,
    hash: location.hash,
  }
})()`

let started = false
app.on('browser-window-created', (_e, win) => {
  if (started) return
  const rendererErrors = []
  win.webContents.on('console-message', (_ev, level, message) => {
    if (level >= 3) { rendererErrors.push(message); console.log(`[renderer:${level}] ${message}`) }
  })
  win.webContents.once('did-finish-load', async () => {
    if (started) return
    started = true
    const problems = []
    const steps = []
    try {
      await waitFor(win, `!!document.querySelector('main')`, 'main')
      await exec(win, `location.hash = '#/challenges?type=spiral_abyss&focus=88'`)
      await waitFor(win, `!!document.querySelector('[data-challenge-id="88"] [data-enemy-ref="20012301"]')`, '深渊敌人 chip')
      await wait(1000)
      const abyss = await exec(win, probeCard(88))
      steps.push({ step: '深渊', ...abyss })
      if (!abyss.text.includes('Lv.95')) problems.push('深渊 chip 没有 Lv.95')
      if (!abyss.text.includes('664.6万')) problems.push('深渊 chip 没有 664.6万 血量')
      if (abyss.broken > 0) problems.push(`深渊有 ${abyss.broken} 张图损坏`)
      if (!abyss.ids.includes('20012301')) problems.push('深渊没有关联到虹彩史莱姆基础档案 20012301')
      if (WANT_SHOT) await shot(win, path.join(OUT_DIR, '1-abyss.png'))

      // 点击第一只已关联的敌人 → 敌情详情
      const clicked = await exec(win, `(() => {
        const c = document.querySelector('[data-enemy-ref="20012301"]')
        if (!c) return false
        c.click()
        return true
      })()`)
      await waitFor(win, `location.hash.includes('/enemies?detail=20012301')`, '跳转敌情详情')
      await waitFor(win, `(document.querySelector('[data-help-target="enemy-detail"]')?.innerText || '').includes('虹彩史莱姆')`, '敌情详情内容')
      steps.push({ step: '点击跳转', clicked, hash: await exec(win, 'location.hash') })
      if (!clicked) problems.push('找不到虹彩史莱姆 chip')

      await exec(win, `location.hash = '#/challenges?type=imaginarium_theater&focus=87'`)
      await waitFor(win, `!!document.querySelector('[data-challenge-id="87"] [data-enemy-ref="40801"]')`, '剧诗敌人 chip')
      await wait(900)
      const theater = await exec(win, probeCard(87))
      steps.push({ step: '剧诗', ...theater })
      if (!theater.text.includes('Lv.90')) problems.push('剧诗 chip 没有 Lv.90')
      if (!theater.text.includes('332万')) problems.push('剧诗 chip 没有 332万 血量')
      if (!theater.ids.includes('40801')) problems.push('剧诗没有关联到实验性场力发生装置 40801')
      if (theater.broken > 0) problems.push(`剧诗有 ${theater.broken} 张图损坏`)
      if (WANT_SHOT) await shot(win, path.join(OUT_DIR, '2-theater.png'))

      // 剧诗编辑器：坚持战斗应变成勾选框，而不是怪物堆里的文字
      const theaterEditOpened = await openChallengeEdit(win, 87)
      await waitFor(win, `!!document.querySelector('[data-overlay]')`, '剧诗编辑器')
      await wait(500)
      const theaterEditor = await exec(win, `(() => {
        const labels = [...document.querySelectorAll('label')].map(l => l.textContent.trim())
        return {
          holdChecks: [...document.querySelectorAll('input[type="checkbox"]')].filter(i => (i.closest('label')?.textContent || '').includes('坚持战斗')).length,
          hasHoldLabel: labels.some(t => t.includes('坚持战斗')),
          text: (document.body.innerText || '').slice(-1400),
        }
      })()`)
      steps.push({ step: '剧诗编辑器', theaterEditOpened, ...theaterEditor })
      if (!theaterEditOpened) problems.push('找不到剧诗编辑按钮')
      if (theaterEditor.holdChecks < 2) problems.push('剧诗编辑器没有两个坚持战斗勾选框')
      if (WANT_SHOT) await shot(win, path.join(OUT_DIR, '4-theater-editor.png'))
      await exec(win, `(() => { const b = [...document.querySelectorAll('button')].find(b => b.textContent.trim() === '取消'); b?.click() })()`)
      await waitFor(win, `!document.querySelector('[data-overlay]')`, '关闭剧诗编辑器')

      // 编辑器：第一张卡片点编辑，确认结构化行与敌情 select 出现
      await exec(win, `location.hash = '#/challenges?type=spiral_abyss&focus=88'`)
      await waitFor(win, `!!document.querySelector('[data-challenge-id="88"] [data-enemy-ref="20012301"]')`, '回到深渊')
      await wait(500)
      const editOpened = await exec(win, `(() => {
        const card = document.querySelector('[data-challenge-id="88"]')
        const btn = card && [...card.querySelectorAll('button')].find(b => b.textContent.trim() === '编辑')
        if (!btn) return false
        btn.click(); return true
      })()`)
      await waitFor(win, `document.querySelectorAll('select').length > 0`, '编辑器 select')
      await wait(500)
      const editor = await exec(win, `(() => {
        const selects = [...document.querySelectorAll('select')]
        const inputs = [...document.querySelectorAll('input')]
        return {
          selects: selects.length,
          enemyOptions: selects[0] ? selects[0].options.length : 0,
          nameInputs: inputs.filter(i => (i.placeholder || '').includes('显示名')).length,
          hpInputs: inputs.filter(i => (i.placeholder || '') === 'HP').length,
          text: (document.body.innerText || '').slice(-1600),
        }
      })()`)
      steps.push({ step: '编辑器', editOpened, ...editor })
      if (!editOpened) problems.push('找不到编辑按钮')
      if (editor.enemyOptions < 100) problems.push(`敌情下拉选项过少：${editor.enemyOptions}`)
      if (editor.nameInputs < 1) problems.push('编辑器没有显示名输入框')
      if (editor.hpInputs < 1) problems.push('编辑器没有血量输入框')
      if (WANT_SHOT) await shot(win, path.join(OUT_DIR, '3-editor.png'))

      // 手动改显示名并保存，验证接口不是只读的
      const customName = '测试·虹彩史莱姆'
      await exec(win, `(() => {
        const input = [...document.querySelectorAll('input')].find(i => (i.placeholder || '').includes('显示名'))
        if (!input) return false
        const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set
        setter.call(input, ${JSON.stringify(customName)})
        input.dispatchEvent(new Event('input', { bubbles: true }))
        return true
      })()`)
      await wait(300)
      const saved = await exec(win, `(() => {
        const btn = [...document.querySelectorAll('button')].find(b => b.textContent.trim() === '保存')
        if (!btn) return false
        btn.click(); return true
      })()`)
      await waitFor(win, `!document.querySelector('[data-overlay]')`, '保存后关闭编辑器')
      await waitFor(win, `(document.querySelector('[data-challenge-id="88"]')?.innerText || '').includes(${JSON.stringify(customName)})`, '保存后的显示名')
      steps.push({ step: '手动改名并保存', saved })
      if (!saved) problems.push('找不到保存按钮')

      // 幽境危战：复用往期 BOSS，不按往期位置过滤，一次填目标位三个难度
      await exec(win, `location.hash = '#/challenges?type=perilous_trail'`)
      await waitFor(win, `!!document.querySelector('[data-challenge-id]')`, '幽境危战卡片')
      await wait(500)
      const perilousId = await exec(win, `document.querySelector('[data-challenge-id]')?.getAttribute('data-challenge-id')`)
      const perilousEditOpened = await openChallengeEdit(win, perilousId)
      await waitFor(win, `!!document.querySelector('[data-reuse-slot="1"]')`, '危战复用控件')
      await wait(500)
      const beforeReuse = await exec(win, `(() => {
        const selects = [...document.querySelectorAll('[data-reuse-slot]')]
        const s = document.querySelector('[data-reuse-slot="1"]')
        const values = selects.map(sel => [...sel.options].map(o => o.value).join('|'))
        return {
          slots: selects.length,
          options: s ? s.options.length : 0,
          first: s?.options[1]?.textContent || '',
          sameOptions: values.length === 3 && values.every(v => v === values[0]),
        }
      })()`)
      const reuseSelected = await exec(win, `(() => {
        const s = document.querySelector('[data-reuse-slot="1"]')
        const opt = s && [...s.options].find(o => o.value)
        if (!opt) return false
        s.value = opt.value
        s.dispatchEvent(new Event('change', { bubbles: true }))
        return true
      })()`)
      await wait(800)
      const afterReuse = await exec(win, `(() => {
        const hpInputs = [...document.querySelectorAll('input')].filter(i => (i.placeholder || '').includes('1,200,000'))
        const values = [...document.querySelectorAll('input')].map(i => i.value).filter(Boolean)
        return { filled: values.filter(v => v.includes('BOSS') || v.length > 1).length, hpFilled: hpInputs.filter(i => i.value.trim()).length, sample: values.slice(0, 6) }
      })()`)
      steps.push({ step: '危战复用', perilousEditOpened, reuseSelected, beforeReuse, afterReuse })
      if (!perilousEditOpened) problems.push('找不到危战编辑按钮')
      if (beforeReuse.slots !== 3) problems.push('危战复用控件不是三个目标位')
      if (beforeReuse.options < 2) problems.push('危战复用没有往期可选 BOSS')
      if (!beforeReuse.sameOptions) problems.push('危战三个目标位的往期 BOSS 选项不一致（仍在按位置过滤）')
      if (!reuseSelected) problems.push('危战复用无法选择历史 BOSS')
      if (afterReuse.hpFilled < 1) problems.push('危战复用没有填入历史血量')

      // 最新一期（7.4）整期缺图片 / 信息补充等字段；复用 嵌合翼骏狮 时
      // 必须从更早一期（7.0）兜底，不能因为是旧版本就把非空值丢掉。
      const fallbackSelected = await exec(win, `(() => {
        const s = document.querySelector('[data-reuse-slot="1"]')
        const opt = s && [...s.options].find(o => (o.textContent || '').includes('嵌合翼骏狮'))
        if (!opt) return { selected: false, label: '' }
        s.value = opt.value
        s.dispatchEvent(new Event('change', { bubbles: true }))
        return { selected: true, label: opt.textContent || '' }
      })()`)
      // 复用时焦点回到第一难度，切到绝境（N6）的 BOSS 1 才能看到信息补充和图片
      await exec(win, `document.querySelector('[data-boss-tile="desperate-0"]')?.click()`)
      await wait(1200)
      const fallbackFilled = await exec(win, `(() => {
        const pane = document.querySelector('[data-boss-editor="desperate-0"]')
        const text = pane ? pane.innerText : ''
        const img = pane?.querySelector('.w-20.h-20 img')
        return { hiddenFilled: text.includes('强敌开局会展开'), imagePreview: !!img && (img.src || '').startsWith('data:image'), image: img?.src || '' }
      })()`)
      steps.push({ step: '危战复用历史信息兜底', fallbackSelected, fallbackFilled })
      if (!fallbackSelected.selected) problems.push('找不到 嵌合翼骏狮 的复用选项')
      if (fallbackSelected.selected && !fallbackFilled.hiddenFilled) problems.push('危战复用没有填入更早版本的 N6 信息补充')
      if (fallbackSelected.selected && !fallbackFilled.imagePreview) problems.push('危战复用没有填入更早版本的 BOSS 图片')

      // N4/N5 是怪物图标，N6 是剧情横幅，复用时几种难度的图片不能混用。
      await exec(win, `document.querySelector('[data-boss-tile="fearless-0"]')?.click()`)
      await wait(800)
      const fearlessFilled = await exec(win, `(() => {
        const img = document.querySelector('[data-boss-editor="fearless-0"] .w-20.h-20 img')
        return { image: img?.src || '' }
      })()`)
      await exec(win, `document.querySelector('[data-boss-tile="treacherous-0"]')?.click()`)
      await wait(800)
      const treacherousFilled = await exec(win, `(() => {
        const img = document.querySelector('[data-boss-editor="treacherous-0"] .w-20.h-20 img')
        return { image: img?.src || '' }
      })()`)
      steps.push({ step: '危战复用分难度图片', fearlessFilled, treacherousFilled })
      if (!fearlessFilled.image) problems.push('危战复用没有给 N4 填入 BOSS 图片')
      if (!treacherousFilled.image) problems.push('危战复用没有给 N5 填入 BOSS 图片')
      if (fallbackFilled.image && fearlessFilled.image === fallbackFilled.image) problems.push('N4 的 BOSS 图片与 N6 相同（误用了 N6 横幅）')
      if (fallbackFilled.image && treacherousFilled.image === fallbackFilled.image) problems.push('N5 的 BOSS 图片与 N6 相同（误用了 N6 横幅）')
      if (WANT_SHOT) await shot(win, path.join(OUT_DIR, '5-perilous-reuse.png'))

      if (rendererErrors.length) problems.push(`控制台错误：${rendererErrors.slice(0, 3).join(' / ')}`)
      finish({ ok: problems.length === 0, problems, steps }, problems.length ? 1 : 0)
    } catch (e) {
      problems.push(e.message)
      finish({ ok: false, problems, steps }, 1)
    }
  })
})

setTimeout(() => finish({ ok: false, error: 'watchdog 300s' }, 1), 300000)

try {
  require(path.join(PROJECT_ROOT, 'electron', 'main.js'))
} catch (e) {
  finish({ ok: false, error: `启动失败: ${e.message}` }, 1)
}
