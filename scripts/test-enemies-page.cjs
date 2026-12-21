#!/usr/bin/env electron
/**
 * 敌情板块冒烟测试：内置档案导入、列表渲染、详情栏、搜索、深链。
 * Run: env -u ELECTRON_RUN_AS_NODE electron scripts/test-enemies-page.cjs [--shot]
 */
const { app } = require('electron')
const fs = require('fs')
const os = require('os')
const path = require('path')
const { installCleanupHook, sweepLeftovers } = require('./lib/sandbox.cjs')

sweepLeftovers(['silvermoon-enemies-'])
if (process.env.SILVERMOON_TEST_NO_SANDBOX === '1') {
  app.commandLine.appendSwitch('no-sandbox')
  app.commandLine.appendSwitch('disable-gpu')
  app.disableHardwareAcceleration()
}

const PROJECT_ROOT = path.resolve(__dirname, '..')
const DATA_DIRS = ['/Users/stargomia/Files/GenshinWikiData']
const OUT_DIR = path.join(PROJECT_ROOT, '.enemies-preview')
const WANT_SHOT = process.argv.includes('--shot')
const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'silvermoon-enemies-'))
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
    const foodSrc = path.join(path.dirname(imagesSrc), 'ItemIcon', 'UI_ItemIcon_100001.webp')
    if (fs.existsSync(foodSrc)) fs.cpSync(foodSrc, path.join(dataDir, 'images-test', 'Monster', 'UI_ItemIcon_100001.webp'))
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
  try { fs.writeSync(1, `\n===ENEMIES-PAGE===\n${JSON.stringify(payload, null, 2)}\n`) } catch (_) {}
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
async function shot(win, file) {
  try { win.webContents.invalidate() } catch (_) {}
  await wait(500)
  const img = await win.webContents.capturePage()
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, img.toPNG())
}

const PROBE = `(() => {
  const cards = [...document.querySelectorAll('[data-enemy-id]')]
  const visible = cards.filter(c => c.getClientRects().length > 0)
  const detail = document.querySelector('[data-help-target="enemy-detail"]')
  const imgs = [...document.querySelectorAll('[data-enemy-id] img')]
  return {
    cards: visible.length,
    firstId: visible[0]?.getAttribute('data-enemy-id') || '',
    detailOpen: !!document.querySelector('[data-split-detail] section[data-detail-id]'),
    detailText: detail ? (detail.innerText || '').slice(0, 4000) : '',
    images: imgs.length,
    brokenImages: imgs.filter(i => i.complete && i.naturalWidth === 0).length,
    title: document.querySelector('h1')?.textContent || '',
    empty: !!(document.body.innerText || '').includes('没有匹配的敌人'),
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
      await exec(win, `location.hash = '#/enemies'`)
      await waitFor(win, `document.querySelectorAll('[data-enemy-id]').length > 0`, '敌情卡片')
      await wait(1200)

      const a = await exec(win, PROBE)
      steps.push({ step: '列表', ...a })
      if (a.title !== '敌情') problems.push(`标题不是敌情：${a.title}`)
      if (a.cards < 100) problems.push(`列表卡片过少：${a.cards}`)
      if (a.firstId !== '101') problems.push(`默认编号排序首项不是草史莱姆 #101：${a.firstId}`)
      if (a.brokenImages > 0) problems.push(`有 ${a.brokenImages} 张图标加载失败`)
      if (WANT_SHOT) await shot(win, path.join(OUT_DIR, '1-list.png'))

      // 详情栏默认展开第一条；再点一次确保标题存在
      await exec(win, `document.querySelector('[data-enemy-id]').click()`)
      await waitFor(win, `!!document.querySelector('[data-split-detail] section[data-detail-id]')`, '详情栏展开')
      await wait(700)
      const b = await exec(win, PROBE)
      steps.push({ step: '详情', ...b })
      if (!/生命\s*Lv\.103/.test(b.detailText)) problems.push('详情栏缺少「生命 Lv.103」真实值')
      if (!/攻击\s*Lv\.103/.test(b.detailText)) problems.push('详情栏缺少「攻击 Lv.103」真实值')
      if (!/Lv\.93/.test(b.detailText)) problems.push('详情栏缺少「Lv.93」真实值')
      if (!/基础抗性/.test(b.detailText)) problems.push('详情栏缺少「基础抗性」区块')
      if (!/#101/.test(b.detailText)) problems.push('详情栏缺少 alioth ID #101')
      if (WANT_SHOT) await shot(win, path.join(OUT_DIR, '2-detail.png'))

      // 三种视图：网格（默认）/ 紧凑列表 / 卡片
      for (const [label, name] of [['紧凑列表', '4-compact.png'], ['卡片视图', '5-card.png']]) {
        const switched = await exec(win, `(() => {
          const b = document.querySelector('button[aria-label="${label}"]')
          if (!b) return false
          b.click(); return true
        })()`)
        await wait(500)
        const v = await exec(win, PROBE)
        steps.push({ step: `视图：${label}`, switched, cards: v.cards })
        if (!switched) problems.push(`找不到「${label}」视图按钮`)
        if (v.cards < 100) problems.push(`${label}视图卡片过少：${v.cards}`)
        if (WANT_SHOT) await shot(win, path.join(OUT_DIR, name))
      }
      await exec(win, `document.querySelector('button[aria-label="网格视图"]')?.click()`)
      await wait(400)

      // 搜索
      const searched = await exec(win, `(() => {
        const i = document.querySelector('[data-help-target="page-search"]')
        if (!i) return { ok: false, reason: 'no-input' }
        const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set
        setter.call(i, '史莱姆')
        i.dispatchEvent(new Event('input', { bubbles: true }))
        return { ok: true }
      })()`)
      await wait(800)
      const c = await exec(win, PROBE)
      steps.push({ step: '搜索史莱姆', searched, ...c })
      if (!searched.ok) problems.push('找不到搜索框')
      if (c.cards === 0) problems.push('搜索「史莱姆」没有结果')

      // 深链到草史莱姆
      await exec(win, `location.hash = '#/enemies?detail=101'`)
      await waitFor(win, `(document.querySelector('[data-help-target="enemy-detail"]')?.innerText || '').includes('草史莱姆')`, '深链草史莱姆')
      const d = await exec(win, PROBE)
      steps.push({ step: '深链 101', ...d })
      if (!d.detailText.includes('草史莱姆')) problems.push('深链没有定位到草史莱姆')

      // 详情头像点击应打开图片观看器
      await exec(win, `document.querySelector('[data-help-target="enemy-portrait"]')?.click()`)
      await waitFor(win, `(document.querySelector('[data-overlay] img')?.naturalWidth || 0) > 0`, '头像灯箱')
      if (WANT_SHOT) await shot(win, path.join(OUT_DIR, '13-enemy-lightbox.png'))
      const lb = await exec(win, `(() => { const img = document.querySelector('[data-overlay] img'); return { alt: img?.alt || '', w: img?.naturalWidth || 0 } })()`)
      steps.push({ step: '头像灯箱', ...lb })
      if (!lb.alt.includes('草史莱姆')) problems.push('头像灯箱标签不对')
      await exec(win, `[...document.querySelectorAll('[data-overlay]')].find(e => e.className.includes('fixed'))?.click()`)
      await wait(250)

      // 名称里的 <color> 标记必须清掉
      await exec(win, `location.hash = '#/enemies?detail=60501'`)
      await waitFor(win, `(document.querySelector('[data-help-target="enemy-detail"]')?.innerText || '').includes('古岩龙蜥')`, '深链古岩龙蜥')
      const clean = await exec(win, PROBE)
      steps.push({ step: '名称格式清理', detailName: clean.detailText.split('\n')[0], hasTag: /<color|<\/color/i.test(clean.detailText) })
      if (clean.hasTag) problems.push('详情里仍有 <color> 标记')
      if (!clean.detailText.includes('古岩龙蜥')) problems.push('名称清理后没有命中古岩龙蜥')

      // 从摹忆中枢按名称跳转：带「」的名称需要归一化后命中
      await exec(win, `location.hash = '#/enemies?name=${encodeURIComponent('嵌合神骨的蛇姬')}'`)
      await waitFor(win, `(document.querySelector('[data-help-target="enemy-detail"]')?.innerText || '').includes('嵌合神骨的蛇姬')`, '名称深链')
      const dn = await exec(win, PROBE)
      steps.push({ step: '名称深链 嵌合神骨的蛇姬', ...dn })
      if (!/夜魂试炼/.test(dn.detailText) && !/夜魂/.test(dn.detailText)) problems.push('名称深链没有定位到夜魂试炼敌人')

      // 地图 tooltip 的 title / 组合名要能回到真实档案，不能留在 map: 占位条目
      await exec(win, `location.hash = '#/enemies?name=${encodeURIComponent('守望者·堕天')}'`)
      await waitFor(win, `(document.querySelector('[data-help-target="enemy-detail"]')?.innerText || '').includes('开眼者')`, '守望者·堕天深链')
      const dw = await exec(win, PROBE)
      steps.push({ step: '守望者·堕天 → 开眼者', ...dw })
      if (!dw.detailText.includes('#41111')) problems.push('守望者·堕天没有关联到 alioth #41111')
      if (!/自律机关/.test(dw.detailText)) problems.push('守望者·堕天分类不是自律机关')
      if (WANT_SHOT) await shot(win, path.join(OUT_DIR, '11-watcher.png'))

      await exec(win, `location.hash = '#/foods/100001'`)
      await waitFor(win, `!!document.querySelector('[aria-label="查看苹果大图"]')`, '食物详情')
      await exec(win, `document.querySelector('[aria-label="查看苹果大图"]')?.click()`)
      await waitFor(win, `(document.querySelector('[data-overlay] img')?.naturalWidth || 0) > 0`, '食物图片灯箱')
      const foodLightbox = await exec(win, `(() => { const img = document.querySelector('[data-overlay] img'); return { alt: img?.alt, w: img?.naturalWidth } })()`)
      if ((foodLightbox?.w || 0) < 1) problems.push('食物图片灯箱没有加载图片')
      if (WANT_SHOT) await shot(win, path.join(OUT_DIR, '12-food-lightbox.png'))

      await exec(win, `location.hash = '#/enemies?name=${encodeURIComponent('纯水精灵')}'`)
      await waitFor(win, `(document.querySelector('[data-help-target="enemy-detail"]')?.innerText || '').includes('纯水精灵')`, '纯水精灵深链')
      const dp = await exec(win, PROBE)
      steps.push({ step: '纯水精灵 nanoka 补录', ...dp })
      if (!dp.detailText.includes('#20050101')) problems.push('纯水精灵没有 nanoka 编号')
      if (!/nanoka 补录/.test(dp.detailText)) problems.push('纯水精灵没有标记 nanoka 补录')
      if (!/548\.7万/.test(dp.detailText)) problems.push('纯水精灵没有真实生命面板')
      if (WANT_SHOT) await shot(win, path.join(OUT_DIR, '10-pure-water.png'))

      // 「历经百战」名称应解析到对应地方传奇（丘丘萨满 → 丘尔德里克），并带上摹忆中枢标点
      await exec(win, `location.hash = '#/enemies?name=${encodeURIComponent('历经百战的丘丘萨满')}'`)
      await waitFor(win, `(document.querySelector('[data-help-target="enemy-detail"]')?.innerText || '').includes('丘尔德里克')`, '历经百战名称深链')
      const dh = await exec(win, PROBE)
      steps.push({ step: '历经百战 → 地方传奇', name: dh.detailText.split('\n')[0], hasLoc: /摹忆中枢标点/.test(dh.detailText) })
      if (!dh.detailText.includes('丘尔德里克')) problems.push('历经百战名称没有回挂到丘尔德里克')
      if (!/摹忆中枢标点/.test(dh.detailText)) problems.push('丘尔德里克详情缺少摹忆中枢标点')
      if (!/手写机制与成就/.test(dh.detailText)) problems.push('丘尔德里克详情没有合并摹忆中枢手写机制')
      if (!/架设「汤锅」/.test(dh.detailText)) problems.push('丘尔德里克详情缺少手写机制正文')
      if (WANT_SHOT) {
        await exec(win, `[...document.querySelectorAll('div')].find(e => e.textContent.includes('手写机制与成就'))?.scrollIntoView({ block: 'center' })`)
        await wait(400)
        await shot(win, path.join(OUT_DIR, '6-local-legend.png'))
      }

      // 地图 tooltip 的错字名也要能回到成员档案
      await exec(win, `location.hash = '#/enemies?name=${encodeURIComponent('赤璋寻岳府君')}'`)
      await waitFor(win, `(document.querySelector('[data-help-target="enemy-detail"]')?.innerText || '').includes('赤璋巡岳府君')`, '地图别名深链')
      const da = await exec(win, PROBE)
      steps.push({ step: '地图别名 → 赤璋巡岳府君', name: da.detailText.split('\n')[0], hasLoc: /摹忆中枢标点/.test(da.detailText) })
      if (!da.detailText.includes('赤璋巡岳府君')) problems.push('「赤璋寻岳府君」没有解析到成员档案')
      if (!/摹忆中枢标点/.test(da.detailText)) problems.push('赤璋成员缺少摹忆中枢标点')

      // 挑战版本差异：打开危战 BOSS 的出场记录并展开版本信息
      await exec(win, `location.hash = '#/enemies?detail=51346'`)
      await waitFor(win, `(document.querySelector('[data-help-target="enemy-detail"]')?.innerText || '').includes('浪涛锚定者')`, '深链浪涛锚定者')
      await wait(500)
      const variantOpen = await exec(win, `(() => {
        const bs = [...document.querySelectorAll('button[aria-label="版本信息"]')]
        if (!bs.length) return false
        // 优先点带生命倍率的危战变体（深渊版本可能没有 hp_mult）
        const target = document.querySelector('button[data-variant-mult="1"]') || bs[0]
        target.click()
        return bs.length
      })()`)
      await wait(500)
      const variantText = await exec(win, `(document.querySelector('[data-help-target="enemy-detail"]')?.innerText || '')`)
      steps.push({ step: '展开危战版本信息', variantOpen, hasVersionRes: /版本抗性/.test(variantText), hasHpMult: /生命 ×/.test(variantText) })
      if (!variantOpen) problems.push('危战出场记录没有「版本信息」按钮')
      if (!/版本抗性/.test(variantText) && !/生命 ×/.test(variantText)) problems.push('版本信息没有渲染抗性或生命倍率')
      await exec(win, `document.querySelector('button[data-variant-mult="1"]')?.scrollIntoView({ block: 'center' })`)
      await wait(400)
      if (WANT_SHOT) await shot(win, path.join(OUT_DIR, '3-variant.png'))

      // 分类筛选：先清掉搜索词，否则分类与搜索是叠加关系
      await exec(win, `(() => {
        const i = document.querySelector('[data-help-target=\"page-search\"]')
        if (!i) return
        const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set
        setter.call(i, '')
        i.dispatchEvent(new Event('input', { bubbles: true }))
      })()`)
      await exec(win, `location.hash = '#/enemies'`)
      await waitFor(win, `document.querySelectorAll('[data-enemy-id]').length > 0`, '返回列表')
      await wait(600)
      const clicked = await exec(win, `(() => {
        const s = document.querySelector('[data-filter="category"]')
        if (!s) return false
        const setter = Object.getOwnPropertyDescriptor(window.HTMLSelectElement.prototype, 'value').set
        setter.call(s, '地方传奇')
        s.dispatchEvent(new Event('change', { bubbles: true }))
        return true
      })()`)
      await wait(600)
      const e = await exec(win, PROBE)
      steps.push({ step: '分类：地方传奇', clicked, ...e })
      if (!clicked) problems.push('找不到「地方传奇」分类下拉')
      if (e.cards !== 66) problems.push(`地方传奇分类数量不是 66：${e.cards}`)

      // 详情手动编辑：改名 + 手动关联摹忆中枢标点，保存后回显；再恢复默认
      await exec(win, `location.hash = '#/enemies?detail=101'`)
      await waitFor(win, `(document.querySelector('[data-help-target="enemy-detail"]')?.innerText || '').includes('草史莱姆')`, '编辑前草史莱姆')
      await wait(500)
      await exec(win, `document.querySelector('button[title="手动修改详情与关联标点"]')?.click()`)
      await waitFor(win, `!!document.querySelector('[data-overlay] [data-enemy-field="name"]')`, '编辑弹窗')
      const editForm = await exec(win, `(() => {
        const i = document.querySelector('[data-enemy-field="name"]')
        const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set
        setter.call(i, '草史莱姆·测试')
        i.dispatchEvent(new Event('input', { bubbles: true }))
        // 候选默认展示前 24 个敌人标点，直接选第一个即可
        return true
      })()`)
      await wait(500)
      const markerPicked = await exec(win, `(() => {
        const b = document.querySelector('[data-marker-placement]')
        if (!b) return ''
        const id = b.getAttribute('data-marker-placement'); b.click(); return id
      })()`)
      await wait(300)
      if (WANT_SHOT) await shot(win, path.join(OUT_DIR, '8-edit-modal.png'))
      await exec(win, `document.querySelector('[data-enemy-field="marker-search"]')?.scrollIntoView({ block: 'center' })`)
      await wait(300)
      if (WANT_SHOT) await shot(win, path.join(OUT_DIR, '9-edit-markers.png'))
      await exec(win, `(() => { const b = [...document.querySelectorAll('[data-overlay] button')].find(x => x.textContent.trim() === '保存'); b?.click() })()`)
      await waitFor(win, `!document.querySelector('[data-overlay] [data-enemy-field="name"]')`, '编辑保存关闭弹窗')
      await wait(900)
      const edited = await exec(win, PROBE)
      steps.push({ step: '手动编辑', form: editForm, markerPicked, name: edited.detailText.split('\n')[0], edited: /已编辑/.test(edited.detailText), manual: /手动/.test(edited.detailText) })
      if (!edited.detailText.includes('草史莱姆·测试')) problems.push('手动改名没有回显')
      if (!/已编辑/.test(edited.detailText)) problems.push('保存后详情没有「已编辑」标记')
      if (!markerPicked) problems.push('编辑弹窗没有可关联的摹忆中枢标点')
      if (!/手动/.test(edited.detailText)) problems.push('手动关联标点后详情没有「手动」标记')
      if (WANT_SHOT) await shot(win, path.join(OUT_DIR, '7-edited.png'))

      await exec(win, `window.confirm = () => true; document.querySelector('button[title="手动修改详情与关联标点"]')?.click()`)
      await waitFor(win, `!!document.querySelector('[data-overlay] [data-enemy-field="name"]')`, '再次打开编辑弹窗')
      await exec(win, `(() => { const b = [...document.querySelectorAll('[data-overlay] button')].find(x => x.textContent.includes('恢复默认')); b?.click() })()`)
      await waitFor(win, `!document.querySelector('[data-overlay] [data-enemy-field="name"]')`, '恢复默认关闭弹窗')
      await wait(900)
      const restored = await exec(win, PROBE)
      steps.push({ step: '恢复默认', restored: /草史莱姆/.test(restored.detailText) && !/已编辑/.test(restored.detailText) })
      if (/已编辑/.test(restored.detailText)) problems.push('恢复默认后仍有「已编辑」标记')
      if (!restored.detailText.includes('草史莱姆')) problems.push('恢复默认后名称没有还原')

      if (process.env.LIVE_CRAWL === '1') {
        // 可选：真跑一次主进程爬虫（约 2 分钟，联网），验证 IPC + 入库链路。
        const live = await exec(win, `window.electronAPI.crawlEnemies({})`)
        steps.push({ step: 'LIVE_CRAWL', live })
        const counts = await exec(win, `window.electronAPI.dbQuery('SELECT (SELECT COUNT(*) FROM enemy_archive) AS monsters, (SELECT COUNT(*) FROM enemy_appearances) AS appearances, (SELECT COUNT(*) FROM enemy_locations) AS locations')`)
        steps.push({ step: 'LIVE_CRAWL 入库', counts })
        if (!live?.success) problems.push(`实时爬虫失败：${live?.error || 'unknown'}`)
        const row = counts?.data?.[0] || {}
        if (Number(row.monsters) < 490 || Number(row.appearances) < 5000 || Number(row.locations) < 90) {
          problems.push(`实时爬虫入库数量异常：${JSON.stringify(row)}`)
        }
      }

      if (rendererErrors.length) problems.push(...rendererErrors.slice(0, 5))
      finish({ ok: problems.length === 0, problems, steps }, problems.length === 0 ? 0 : 1)
    } catch (err) {
      finish({ ok: false, problems: [err.message, ...problems], steps }, 1)
    }
  })
})

setTimeout(() => finish({ ok: false, error: 'watchdog 300s' }, 1), 300000)

try {
  require(path.join(PROJECT_ROOT, 'electron', 'main.js'))
} catch (e) {
  finish({ ok: false, error: `启动失败: ${e.message}` }, 1)
}
