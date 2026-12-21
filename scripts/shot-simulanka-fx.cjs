#!/usr/bin/env electron
/**
 * 希穆兰卡 · 抽卡动画 / 罗列 定向视觉核验
 *
 * 与 shot-simulanka.cjs（全流程回归）互补：这里只盯本次改动涉及的三块画面，
 * 用真实数据目录 + 隔离 profile 起主进程，深链到抽卡界面后：
 *
 *   1) 卡池横幅：常驻/集录祈愿的「角色胶囊 + 武器方砖」两行是否越界
 *      —— 用 DOM 实测每一行的外接矩形与横幅右边界之差，越界就是正数；
 *         终端窗口宽度按 820 / 980 / 1180 / 1440 四档扫一遍
 *   2) 逐件展示：连拍整段动画（虚→实→大→小 → 右移 → 点亮 → 一次性强光）
 *      —— 另外用 Web Animations API 的 pause + currentTime 摆拍到指定毫秒，
 *         拿到与真实时间无关的定格帧
 *   3) 罗列：本批全部结果的「长条一排」形态与几何
 *
 * 截图输出到 .simulanka-preview/fx/。
 * Run: env -u ELECTRON_RUN_AS_NODE electron scripts/shot-simulanka-fx.cjs
 */
const { app } = require('electron')
const fs = require('fs')
const os = require('os')
const path = require('path')

app.commandLine.appendSwitch('no-sandbox')
app.commandLine.appendSwitch('disable-gpu')
app.commandLine.appendSwitch('disable-gpu-sandbox')
app.disableHardwareAcceleration()

const PROJECT_ROOT = path.resolve(__dirname, '..')
const REAL_DATA = '/Users/stargomia/Files/GenshinWikiData'
const OUT_DIR = path.join(PROJECT_ROOT, '.simulanka-preview', 'fx')
fs.mkdirSync(OUT_DIR, { recursive: true })

// 真实 user.db 的指纹：跑完必须一字未改
function realDbFingerprint() {
  try {
    const b = fs.readFileSync(path.join(REAL_DATA, 'user.db'))
    return require('crypto').createHash('sha256').update(b).digest('hex')
  } catch (_) { return null }
}
const REAL_DB_BEFORE = realDbFingerprint()

const { cloneTree, sweepLeftovers, makeCleanup, installCleanupHook, guardSandboxSize, volumeFreeBytes } =
  require('./lib/sandbox.cjs')
sweepLeftovers(['silvermoon-fx-'])
const freeBeforeClone = volumeFreeBytes(os.tmpdir())

const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'silvermoon-fx-'))
const profileDir = path.join(tmpRoot, 'profile')
const dataDir = path.join(tmpRoot, 'data')
fs.mkdirSync(profileDir, { recursive: true })
fs.mkdirSync(dataDir, { recursive: true })

for (const f of ['silvermoon_terminal.db', 'user.db']) {
  const src = path.join(REAL_DATA, f)
  if (fs.existsSync(src)) fs.copyFileSync(src, path.join(dataDir, f))
}
for (const entry of fs.readdirSync(REAL_DATA)) {
  if (!entry.startsWith('images-')) continue
  const src = path.join(REAL_DATA, entry)
  if (!fs.statSync(src).isDirectory()) continue
  cloneTree(src, path.join(dataDir, entry))
}

let userJson = {}
try { userJson = JSON.parse(fs.readFileSync(path.join(REAL_DATA, 'user.json'), 'utf8')) } catch (_) {}
userJson.terminalDesktopIcons = { ...(userJson.terminalDesktopIcons || {}), simulanka: { col: 0, row: 0 } }
fs.writeFileSync(path.join(dataDir, 'user.json'), JSON.stringify(userJson, null, 2))
fs.writeFileSync(path.join(profileDir, 'config.json'),
  JSON.stringify({ dbDir: dataDir, activeBaseDb: 'silvermoon_terminal.db' }, null, 2))
guardSandboxSize(tmpRoot, { freeBefore: freeBeforeClone, label: 'shot-simulanka-fx.cjs' })
app.setPath('userData', profileDir)
Object.defineProperty(app, 'isPackaged', { value: true, configurable: true })
process.env.SILVERMOON_DISABLE_DEVTOOLS = '1'

let finished = false
const cleanup = makeCleanup(tmpRoot)
installCleanupHook(cleanup)
function finish(payload, code) {
  if (finished) return
  finished = true
  try {
    const after = realDbFingerprint()
    payload = payload || {}
    payload.realDbUntouched = after === null || REAL_DB_BEFORE === null || after === REAL_DB_BEFORE
  } catch (_) {}
  cleanup()
  try {
    fs.writeFileSync(path.join(OUT_DIR, 'report.json'), JSON.stringify(payload, null, 2))
  } catch (_) {}
  // 只打印提要：完整报告在 .simulanka-preview/fx/report.json（终端里 tail 会把关键指标截掉）
  try {
    const brief = {
      ok: !payload?.error,
      error: payload?.error || null,
      realDbUntouched: payload?.realDbUntouched,
      consoleErrors: (payload?.errors || []).length,
      steps: (payload?.steps || []).map(s => {
        if (s.step?.startsWith('banner-overflow')) {
          return `${s.step}: ${s.error || (s.rows || []).map(r => `${r.row}×${r.count} 右越界${r.overflowRight} 左越界${r.overflowLeft}`).join(' | ')}`
        }
        if (s.step?.startsWith('grid-') && s.count) {
          return `${s.step}: ${s.count} 条 ${s.strip?.w}×${s.strip?.h} 行数${s.distinctRows} 左${s.leftGap} 右${s.rightGap} 上越界${s.overflowTop} 下越界${s.overflowBottom}`
        }
        if (s.step === 'showcase-10-items') return `showcase-10-items: ${s.perItem.map(x => `${x.rarity}★${x.name}`).join(' ')}`
        if (s.step === 'showcase-10-first' || s.step === 'showcase-single') return `${s.step}: ${s.showcase ? `${s.showcase.rarity}★ ${s.showcase.name} (${s.showcase.index + 1}/${s.showcase.total})` : 'null'}`
        if (s.step === 'showcase-burst-stamps') return `burst: ${s.stamps.join(',')}ms`
        return `${s.step}: ${JSON.stringify(s).slice(0, 160)}`
      }),
    }
    fs.writeSync(1, `\n===SIMFX===\n${JSON.stringify(brief, null, 2)}\n`)
  } catch (_) {}
  process.exitCode = code
  setTimeout(() => { try { app.exit(code) } catch (_) { process.exit(code) } }, 150)
}

const wait = ms => new Promise(r => setTimeout(r, ms))
const exec = (win, code) => win.webContents.executeJavaScript(code, true)
async function waitFor(win, expr, label, timeoutMs = 40000) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    try { if (await exec(win, expr)) return true } catch (_) {}
    await wait(70)
  }
  throw new Error(`timeout waiting for ${label}`)
}
const SHOTS = []
/** 步骤证据放模块级：run() 中途抛错时，catch 里仍能把它带回去 */
const STEPS = []
/**
 * 截图。capturePage() 返回的是「已提交」的那一帧，状态刚变时往往还是上一帧
 * （实测：切进逐件展示后立刻抓会拿到蓄力阶段的画面），所以固定抓两次、留第二张。
 */
async function shot(win, name, tag = '') {
  await win.webContents.capturePage()
  await wait(160)
  const img = await win.webContents.capturePage()
  fs.writeFileSync(path.join(OUT_DIR, name), img.toPNG())
  SHOTS.push({ name, tag })
  return name
}
/** 连拍：返回每帧的真实耗时（ms，自第一帧起算） */
async function burst(win, prefix, frames, gapMs = 0) {
  const stamps = []
  const t0 = Date.now()
  for (let i = 0; i < frames; i++) {
    const at = Date.now() - t0
    stamps.push(at)
    await shot(win, `${prefix}-${String(i).padStart(2, '0')}.png`, `t≈${at}ms`)
    if (gapMs) await wait(gapMs)
  }
  return stamps
}

// ── 窗口内定位（主应用侧栏也有「祈愿」等字样，必须限定范围）──
const IN_WIN = `(() => {
  const roots = [...document.querySelectorAll('[data-window-root]')]
  return roots.find(r => r.innerText.includes('希穆兰卡')) || null
})()`
const winText = `(() => { const r = ${IN_WIN}; return r ? r.innerText : '' })()`
const clickText = (txt, exact = false) => `(() => {
  const root = ${IN_WIN}
  if (!root) return false
  const b = [...root.querySelectorAll('button')].find(x => ${exact
    ? `x.innerText.trim() === ${JSON.stringify(txt)}`
    : `x.innerText.includes(${JSON.stringify(txt)})`})
  if (b) { b.click(); return true }
  return false
})()`
/** 「祈愿 ×N」按钮：×1 与 ×10 的前缀相同，必须用负向断言区分 */
const clickWish = (n) => `(() => {
  const root = ${IN_WIN}
  if (!root) return false
  const re = new RegExp('祈愿\\\\s*×' + ${n} + '(?!\\\\d)')
  const b = [...root.querySelectorAll('button')].find(x => re.test(x.innerText))
  if (b) { b.click(); return true }
  return false
})()`
const clickAria = (label) => `(() => {
  const root = ${IN_WIN}
  if (!root) return false
  const b = [...root.querySelectorAll('button')].find(x => x.getAttribute('aria-label') === ${JSON.stringify(label)})
  if (b) { b.click(); return true }
  return false
})()`
const clickPool = (label) => `(() => {
  const root = ${IN_WIN}
  if (!root) return false
  const b = [...root.querySelectorAll('nav button')].find(x => x.innerText.includes(${JSON.stringify(label)}))
  if (b) { b.click(); return true }
  return false
})()`
const FX_PHASE = `(() => {
  const root = ${IN_WIN}
  if (!root) return 'none'
  const has = (a) => [...root.querySelectorAll('button')].some(x => x.getAttribute('aria-label') === a)
  if (has('跳过祈愿动画')) return 'anim'
  if (has('下一件')) return 'showcase'
  if (has('继续')) return 'grid'
  return 'none'
})()`

/** 逐件展示 / 罗列 的当前内容快照（实现里挂了 data-sim-* 钩子） */
const ITEM_PROBE = `(() => {
  const root = ${IN_WIN}
  if (!root) return null
  const cur = root.querySelector('[data-sim-item]')
  const strips = [...root.querySelectorAll('[data-sim-strip]')].map(s => ({
    rarity: Number(s.getAttribute('data-sim-rarity') || 0),
    name: s.getAttribute('data-sim-name') || '',
    badge: (() => { const b = s.querySelector('img[title]'); return b ? (b.getAttribute('title') || b.getAttribute('alt') || '?') : null })(),
    stars: (s.innerText.match(/★/g) || []).length,
    rect: (() => { const r = s.getBoundingClientRect(); return { w: Math.round(r.width), h: Math.round(r.height) } })(),
  }))
  return {
    showcase: cur ? {
      rarity: Number(cur.getAttribute('data-sim-rarity') || 0),
      name: cur.getAttribute('data-sim-name') || '',
      index: Number(cur.getAttribute('data-sim-index') || 0),
      total: Number(cur.getAttribute('data-sim-total') || 0),
      // 名称左侧的类型标记（武器 = 类型名，角色 = 元素名）
      badge: (() => { const b = cur.querySelector('img[title]'); return b ? (b.getAttribute('title') || b.getAttribute('alt') || '?') : null })(),
      badgeIsImg: !!cur.querySelector('img[title]'),
      // 右侧「额外获得」面板文本（注意：本探针整体在模板字符串里，
      // 注释与字符串里都不能出现「反斜杠 + n」这两个字符本身，它会被外层模板解析成真换行，
      // 把这一行劈成两半、后半截变成代码 → 注入页面时报 SyntaxError）
      extra: (() => {
        const t = cur.innerText.split(String.fromCharCode(10)).map(x => x.trim()).filter(Boolean)
        const i = t.indexOf('额外获得')
        return i >= 0 ? t.slice(i, i + 6).join(' ') : null
      })(),
      // 图片区：是否已经铺满整个祈愿界面（曾经被上下内边距限在一个更小的矩形里）
      artBox: (() => {
        const ov = root.getBoundingClientRect()
        const imgs = [...cur.querySelectorAll('img')].map(i => {
          const r = i.getBoundingClientRect()
          return { alt: i.getAttribute('alt') || '', w: Math.round(r.width), h: Math.round(r.height), fit: getComputedStyle(i).objectFit }
        })
        return { ov: { w: Math.round(ov.width), h: Math.round(ov.height) }, imgs }
      })(),
      // 额外获得面板：盒子宽度是否装得下内容（曾经被 shrink-to-fit 压窄、文字溢出到框外）
      extraRect: (() => {
        const el = cur.querySelector('[data-sim-extra]')
        if (!el) return null
        const r = el.getBoundingClientRect()
        const row = el.firstElementChild ? el.firstElementChild.getBoundingClientRect() : null
        const ov = root.getBoundingClientRect()
        return {
          w: Math.round(r.width), right: Math.round(r.right),
          winRight: Math.round(ov.right), gapRight: Math.round(ov.right - r.right),
          rowW: row ? Math.round(row.width) : null,
          overflow: row ? Math.round(row.width - r.width) : null,
        }
      })(),
      // 物品层与类型底图层的锚点：横向必须为 0（不被 bbox 重新居中）
      anchors: (() => {
        const parse = (el) => {
          if (!el) return null
          const n = getComputedStyle(el).transform.match(/matrix\\(([^)]+)\\)/)
          if (!n) return { raw: getComputedStyle(el).transform }
          const v = n[1].split(',').map(Number)
          return { k: Number(v[0].toFixed(3)), tx: Number(v[4].toFixed(1)), ty: Number(v[5].toFixed(1)) }
        }
        return {
          art: parse(cur.querySelector('[data-sim-artfit]')),
          bg: parse(cur.querySelector('[data-sim-bgfit]')),
        }
      })(),
      rowBg: (() => {
        const ov = root.querySelector('[data-sim-item]').parentElement
        const cs = getComputedStyle(ov)
        return { image: cs.backgroundImage.slice(0, 90), size: cs.backgroundSize }
      })(),
    } : null,
    strips,
  }
})()`

/** 悬停第 i 根长条（React 的 onMouseEnter 走 mouseover 合成，必须冒泡） */
const hoverStrip = (i) => `(() => {
  const root = ${IN_WIN}
  if (!root) return false
  const s = [...root.querySelectorAll('[data-sim-strip]')][${i}]
  if (!s) return false
  s.dispatchEvent(new MouseEvent('mouseover', { bubbles: true, clientX: 0, clientY: 0 }))
  return true
})()`
const unhoverStrip = `(() => {
  const root = ${IN_WIN}
  if (!root) return false
  for (const s of root.querySelectorAll('[data-sim-strip]')) {
    s.dispatchEvent(new MouseEvent('mouseout', { bubbles: true, clientX: 0, clientY: 0 }))
  }
  return true
})()`
/** 槽位外形是否真的套上了 Gacha Slot Mask（mask-image 生效） */
const SLOT_FRAME_PROBE = `(() => {
  const root = ${IN_WIN}
  if (!root) return { error: 'no-window' }
  const s = root.querySelector('[data-sim-strip]')
  if (!s) return { error: 'no-strip' }
  const r = s.getBoundingClientRect()
  const layers = [...s.querySelectorAll('div')].slice(0, 3).map(d => {
    const cs = getComputedStyle(d)
    const boxImg = cs.webkitMaskBoxImage || cs.maskBoxImage || 'none'
    return {
      // 九宫格遮罩（-webkit-mask-box-image）是否生效，切片与拉伸后的帽高
      maskBoxImage: boxImg === 'none' ? 'none' : boxImg.split('/').pop().trim(),
      bg: (cs.backgroundImage || '').split('/').pop().slice(0, 46),
      bgSize: cs.backgroundSize,
    }
  })
  const img = s.querySelector('img')
  const ir = img ? img.getBoundingClientRect() : null
  const cs2 = img ? getComputedStyle(img) : null
  return {
    rect: { w: Math.round(r.width), h: Math.round(r.height), aspect: +(r.height / r.width).toFixed(3) },
    art: ir ? { w: Math.round(ir.width), h: Math.round(ir.height), overL: Math.round(r.left - ir.left), overR: Math.round(ir.right - r.right), overT: Math.round(r.top - ir.top), overB: Math.round(ir.bottom - r.bottom), fit: getComputedStyle(img).objectFit } : null,
    artStyle: cs2 ? { fit: cs2.objectFit, transform: cs2.transform } : null,
    // 画布中心必须与框中心重合（只允许纵向 dy，横向必须为 0）——防止再出现「按 bbox 重新居中」把构图挪位
    // 每根长条的物品图锚点：横向必须为 0（画布中心对齐框中心），纵向只允许那个固定的小偏移
    anchors: [...root.querySelectorAll('[data-sim-strip]')].map(st => {
      const el = st.querySelector('[data-sim-rowart]')
      if (!el) return null
      const cs = getComputedStyle(el)
      const n = cs.transform.match(/matrix\\(([^)]+)\\)/)
      const v = n ? n[1].split(',').map(Number) : null
      if (!v) return { name: st.getAttribute('data-sim-name'), transform: cs.transform }
      return {
        name: st.getAttribute('data-sim-name'),
        rarity: Number(st.getAttribute('data-sim-rarity') || 0),
        k: Number(v[0].toFixed(3)),
        tx: Number(v[4].toFixed(1)),
        ty: Number(v[5].toFixed(1)),
      }
    }).filter(Boolean),
    layers,
  }
})()`

/** 横幅两行的越界实测：任何一张图的右边界超出横幅容器即为正数 */
const ROW_OVERFLOW = `(() => {
  const root = ${IN_WIN}
  if (!root) return { error: 'no-window' }
  const banner = root.querySelector('[data-sim-banner]')
  if (!banner) return { error: 'no-banner-hook' }
  const br = banner.getBoundingClientRect()
  const rows = [...banner.querySelectorAll('[data-sim-row]')].map(row => {
    const kids = [...row.children].map(k => k.getBoundingClientRect())
    const left = kids.length ? Math.min(...kids.map(k => k.left)) : 0
    const right = kids.length ? Math.max(...kids.map(k => k.right)) : 0
    return {
      row: row.getAttribute('data-sim-row'),
      count: kids.length,
      overflowRight: Math.round(right - br.right),
      overflowLeft: Math.round(br.left - left),
    }
  })
  return { bannerW: Math.round(br.width), bannerH: Math.round(br.height), rows }
})()`

/** 罗列长条一排的几何：行数 / 总宽 / 左右留白 */
/** 武器池横幅铭牌位置（相对横幅左上角） */
const PLATE_PROBE = `(() => {
  const root = ${IN_WIN}
  if (!root) return { error: 'no-window' }
  const banner = root.querySelector('[data-sim-banner]')
  if (!banner) return { error: 'no-banner' }
  const br = banner.getBoundingClientRect()
  const leaves = [...banner.querySelectorAll('div')].filter(d => d.children.length === 0 && /[\u4e00-\u9fa5]/.test(d.innerText))
  return leaves.map(d => {
    const r = d.getBoundingClientRect()
    return {
      text: d.innerText.trim().slice(0, 10),
      right: Math.round(r.right - br.left),
      bottom: Math.round(r.bottom - br.top),
      cx: Math.round((r.left + r.right) / 2 - br.left),
    }
  })
})()`

/** 整期导入：点开弹窗后选「版本号最高的那一期」（这一期通常没有常驻祈愿） */
const PERIOD_IMPORT_OPEN = `(() => {
  const root = ${IN_WIN}
  if (!root) return false
  // ⚠️ 整期导入的按钮文案是「按版本整期导入」；「导入历史卡池」是各池的单类型按钮
  const b = [...root.querySelectorAll('button')].find(x => x.innerText.includes('按版本整期导入'))
  if (b) { b.click(); return true }
  return false
})()`
const PERIOD_IMPORT_PICK = `(() => {
  const root = ${IN_WIN}
  if (!root) return { ok: false, why: 'no-window' }
  const h = [...root.querySelectorAll('h3')].find(x => x.innerText.includes('从祈愿板块导入历史卡池'))
  if (!h) return { ok: false, why: 'no-dialog' }
  const box = h.closest('div') ? h.closest('div').parentElement.parentElement : null
  if (!box) return { ok: false, why: 'no-box' }
  const btns = [...box.querySelectorAll('button')].filter(x => /^[0-9]+[.][0-9]/.test(x.innerText.trim()))
  if (!btns.length) return { ok: false, why: 'no-card' }
  const picked = btns[0].innerText.replace(/\s+/g, ' ').slice(0, 40)
  btns[0].click()
  return { ok: true, count: btns.length, picked }
})()`
/** 整期导入后：常驻祈愿是否仍然被安排上（配置页里的固定文案） */
const STANDARD_ARRANGED = `(() => {
  const root = ${IN_WIN}
  if (!root) return { error: 'no-window' }
  const t = root.innerText
  return { arranged: t.includes('内容固定为常驻池'), hasStandardRow: t.includes('常驻祈愿') }
})()`

/** 抽卡数据页的口径：是否只统计本次模拟（导入的垫池/历史不计入） */
const STATS_PROBE = `(() => {
  const root = ${IN_WIN}
  if (!root) return { error: 'no-window' }
  const t = root.innerText
  const m = t.match(/总抽数[^0-9]{0,4}([0-9]+)/)
  return {
    totalShown: m ? Number(m[1]) : null,
    hint: t.includes('仅统计本次模拟的抽取'),
    rows: root.querySelectorAll('tbody tr').length,
  }
})()`

const ROW_GEOMETRY = `(() => {
  const root = ${IN_WIN}
  if (!root) return { error: 'no-window' }
  const rects = [...root.querySelectorAll('[data-sim-strip]')].map(s => s.getBoundingClientRect())
  if (!rects.length) return { error: 'no-strip' }
  const hostEl = root.querySelector('[data-sim-striprow]')
  if (!hostEl) return { error: 'no-striprow-hook' }
  const host = hostEl.getBoundingClientRect()
  return {
    count: rects.length,
    distinctRows: new Set(rects.map(r => Math.round(r.top))).size,
    strip: { w: Math.round(rects[0].width), h: Math.round(rects[0].height) },
    totalW: Math.round(Math.max(...rects.map(r => r.right)) - Math.min(...rects.map(r => r.left))),
    leftGap: Math.round(Math.min(...rects.map(r => r.left)) - host.left),
    rightGap: Math.round(host.right - Math.max(...rects.map(r => r.right))),
    hostW: Math.round(host.width),
    hostH: Math.round(host.height),
    overflowTop: Math.round(host.top - Math.min(...rects.map(r => r.top))),
    overflowBottom: Math.round(Math.max(...rects.map(r => r.bottom)) - host.bottom),
  }
})()`

/** 存档库里当前有几条存档（新建模拟不该凭空多出一条） */
const ARCHIVE_COUNT = `(async () => {
  const r = await window.electronAPI?.wishsimListArchives?.()
  return (r?.archives || []).length
})()`
/** 从世界树读取账号名单（导入垫池弹窗里的账号选择器） */
const WT_ACCOUNTS = `(async () => {
  const r = await window.electronAPI?.genshinListAccounts?.()
  return (r?.accounts || []).map(a => ({ uid: String(a.uid), nickname: a.nickname }))
})()`

/** 摆拍：暂停文档里全部动画并把时间轴拨到 ms（返回被暂停的数量） */
const poseAt = (ms) => `(() => {
  const as = document.getAnimations()
  for (const a of as) { try { a.pause(); a.currentTime = ${ms} } catch (_) {} }
  return as.length
})()`
const resumeAnim = `(() => { for (const a of document.getAnimations()) { try { a.play() } catch (_) {} } return true })()`

/** 直接改终端窗口的宽高（它是 position:fixed + 显式尺寸，改主窗口不会带动它） */
const setWinBox = (w, h, left = 24, top = 56) => `(() => {
  const root = ${IN_WIN}
  if (!root) return false
  root.style.left = ${left} + 'px'
  root.style.top = ${top} + 'px'
  root.style.width = ${w} + 'px'
  root.style.height = ${h} + 'px'
  return { w: root.getBoundingClientRect().width, h: root.getBoundingClientRect().height }
})()`

async function run(win) {
  const report = { shots: SHOTS, steps: STEPS, errors: [] }

  await waitFor(win, `!!document.querySelector('#root')`, 'react root')
  await exec(win, `location.hash = '#/terminal'`)
  await waitFor(win, `!!document.querySelector('[data-desktop-icon="simulanka"]')`, 'desktop icon', 20000)
  await wait(700)
  await exec(win, `(() => {
    const el = document.querySelector('[data-desktop-icon="simulanka"]')
    el.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, clientX: 0, clientY: 0, button: 0 }))
    el.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, clientX: 0, clientY: 0, button: 0 }))
    el.dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: 0, clientY: 0, button: 0 }))
    return true
  })()`)
  await waitFor(win, `document.body.innerText.includes('希穆兰卡')`, 'app window', 20000)
  // 页面错误收集：应用若被错误边界踢回首页，这里能看到原因
  await exec(win, `(() => {
    if (window.__DSH_ERRORS) return true
    window.__DSH_ERRORS = []
    window.addEventListener('error', e => window.__DSH_ERRORS.push('error: ' + (e.message || '') + ' @ ' + String(e.filename || '').split('/').pop() + ':' + e.lineno))
    window.addEventListener('unhandledrejection', e => window.__DSH_ERRORS.push('reject: ' + String(e.reason && e.reason.message || e.reason).slice(0, 240)))
    const oe = console.error
    console.error = (...a) => { try { window.__DSH_ERRORS.push('console: ' + a.map(x => String(x && x.message || x)).join(' ').slice(0, 240)) } catch (_) {} return oe.apply(console, a) }
    return true
  })()`)
  await waitFor(win, `document.body.innerText.includes('模拟存档') || document.body.innerText.includes('正在装配卡池数据')`, 'boot', 40000)
  await wait(1500)

  // ── 新建模拟 → 配置 ──
  const archivesBefore = await exec(win, ARCHIVE_COUNT)
  await exec(win, clickText('新建模拟'))
  await waitFor(win, `document.body.innerText.includes('模拟前配置')`, 'setup', 40000)
  await wait(1200)
  // 「只看一眼就返回」不该留下空存档（老实现会立刻落一条）
  await exec(win, clickText('返回', true))
  await waitFor(win, `document.body.innerText.includes('模拟存档')`, 'library again', 20000)
  await wait(900)
  const archivesAfter = await exec(win, ARCHIVE_COUNT)
  report.steps.push({ step: 'new-without-start-keeps-library-clean', before: archivesBefore, after: archivesAfter, same: archivesBefore === archivesAfter })

  await exec(win, clickText('新建模拟'))
  await waitFor(win, `document.body.innerText.includes('模拟前配置')`, 'setup 2', 40000)
  await wait(2000)
  // ── 整期导入：即使那一期没有常驻祈愿，也应当把常驻一并安排上 ──
  report.steps.push({ step: 'period-import-open', ok: await exec(win, PERIOD_IMPORT_OPEN) })
  await waitFor(win, `document.body.innerText.includes('从祈愿板块导入历史卡池')`, 'period dialog', 15000)
  await wait(900)
  report.steps.push({ step: 'period-import-pick', ...(await exec(win, PERIOD_IMPORT_PICK)) })
  await wait(2600)
  report.steps.push({ step: 'period-import-standard', ...(await exec(win, STANDARD_ARRANGED)) })
  await shot(win, 'setup-period-import.png')

  await exec(win, clickText('垫池与历史'))
  await wait(700)

  // ── 世界树角色获取情况导入（判断重复获取 → 命星 / 星辉）──
  //    注意顺序：导入垫池会把垫池状态整体覆盖，所以要放在手工设 p5 之前
  const wtAccounts = await exec(win, WT_ACCOUNTS)
  report.steps.push({ step: 'worldtree-accounts', accounts: wtAccounts })
  await exec(win, clickText('导入垫池'))
  await waitFor(win, `document.body.innerText.includes('从祈愿捕捉站导入')`, 'import dialog', 15000)
  // 勾上「角色获取情况」→ 账号选择器出现（多账号时必须选一个）
  const wtCheck = await exec(win, `(() => {
    const root = ${IN_WIN}
    if (!root) return { found: false }
    const boxes = [...root.querySelectorAll('input[type=checkbox]')].map(x => ({
      label: (x.closest('label')?.innerText || '').slice(0, 24), checked: x.checked,
    }))
    const cb = [...root.querySelectorAll('input[type=checkbox]')].find(x => (x.closest('label')?.innerText || '').includes('角色获取情况'))
    if (!cb) return { found: false, boxes }
    if (!cb.checked) cb.click()
    return { found: true, boxes, clicked: true }
  })()`)
  await wait(1600)
  report.steps.push({ step: 'worldtree-checkbox', ...wtCheck })
  // 多账号则挑命座最多的那个（第二个：薰菓茶，C6 角色最多）
  const pickedAccount = await exec(win, `(() => {
    const root = ${IN_WIN}
    if (!root) return { error: 'no-window' }
    const all = [...root.querySelectorAll('button')]
    const pressed = all.filter(b => b.getAttribute('aria-pressed') !== null)
    const btns = pressed.filter(b => /[0-9]{6,}/.test(b.innerText))
    if (btns.length > 1) btns[btns.length - 1].click()
    return {
      total: all.length, pressed: pressed.length, accounts: btns.length,
      texts: btns.map(b => b.innerText.replace(/\s+/g, ' ').slice(0, 32)),
    }
  })()`)
  await wait(1800)
  report.steps.push({ step: 'worldtree-pick', buttons: pickedAccount, info: await exec(win, `(() => {
    const root = ${IN_WIN}
    if (!root) return null
    const t = root.innerText.split(String.fromCharCode(10)).map(x => x.trim()).filter(Boolean)
    return t.filter(x => x.includes('已匹配')).join(' ') || null
  })()`)})
  await shot(win, 'setup-import-worldtree.png')
  await exec(win, clickText('导入', true))
  await wait(1200)
  report.steps.push({ step: 'worldtree-applied', bar: await exec(win, `(() => {
    const root = ${IN_WIN}
    if (!root) return null
    const m = root.innerText.match(/已导入 [0-9]+ 个角色的获取情况/)
    return m ? m[0] : null
  })()`)})
  await shot(win, 'setup-owned-bar.png')

  // 导入会覆盖垫池：这里再把角色池 p5 拉到 89，保证十连必出五星
  report.steps.push({ step: 'set-pity', ok: await exec(win, `(() => {
    const root = ${IN_WIN}
    if (!root) return false
    const label = [...root.querySelectorAll('p')].find(p => p.innerText.includes('角色池（含角色池-2）'))
    const box = label && label.closest('div')
    const el = box && box.querySelector('input[type=number]')
    if (!el) return false
    const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set
    setter.call(el, '89')
    el.dispatchEvent(new Event('input', { bubbles: true }))
    return true
  })()`)})
  await wait(500)

  await exec(win, clickText('开始模拟'))
  await waitFor(win, `document.body.innerText.includes('商城')`, 'gacha view', 25000)
  await wait(2200)

  const WIDTHS = [1440, 1180, 980, 820]

  // ── 1. 卡池横幅两行越界实测（常驻 = 8 角色 + 10 武器）──
  for (const [label, tag] of [['常驻祈愿', 'standard'], ['集录祈愿', 'chronicled']]) {
    await exec(win, clickPool(label))
    await wait(1500)
    for (const w of WIDTHS) {
      await exec(win, setWinBox(w, 900))
      await wait(700)
      report.steps.push({ step: `banner-overflow-${tag}@${w}`, ...(await exec(win, ROW_OVERFLOW)) })
      if (w === 1440 || w === 820) await shot(win, `banner-${tag}-${w}.png`)
    }
  }
  await exec(win, setWinBox(1440, 900))
  await wait(800)

  // 武器池横幅：铭牌位置（五星贴两把五星组合的右下、四星贴五把四星组的中下）
  await exec(win, clickPool('武器活动祈愿'))
  await wait(1500)
  await shot(win, 'banner-weapon.png')
  report.steps.push({ step: 'weapon-banner-plates', ...(await exec(win, PLATE_PROBE)) })

  // ── 2. 逐件展示：十连（首个必为五星）──
  await exec(win, clickPool('角色活动祈愿'))
  await wait(1200)
  await exec(win, clickWish(10))
  await waitFor(win, `${FX_PHASE} === 'anim'`, 'fx anim', 15000)
  await wait(300)
  await exec(win, clickAria('跳过祈愿动画'))
  await waitFor(win, `${FX_PHASE} === 'showcase'`, 'showcase', 10000)
  report.steps.push({ step: 'showcase-10-first', ...(await exec(win, ITEM_PROBE)) })

  // 2a. 定格帧：摆拍到整段动画的关键毫秒（与真实时间无关）
  //     头一帧要先把「上一帧的画面」冲掉：切进逐件展示后立刻抓一次会拿到蓄力阶段的旧帧
  await exec(win, poseAt(0))
  await wait(320)
  await shot(win, 'showcase-pose-prime.png', 'prime')
  for (const ms of [0, 120, 260, 400, 520, 640, 780, 920, 1100, 1300]) {
    await exec(win, poseAt(ms))
    await wait(220)
    await shot(win, `showcase-pose-${String(ms).padStart(4, '0')}.png`, `pose ${ms}ms`)
  }
  await exec(win, resumeAnim)

  // 2b. 这一批里有五星，先把「长条一排」抓下来（五星辉光最强，必须留证）
  await exec(win, clickText('跳过剩余'))
  await waitFor(win, `${FX_PHASE} === 'grid'`, 'grid 5star', 8000)
  await wait(1200)
  report.steps.push({ step: 'grid-10-with-5star', ...(await exec(win, ITEM_PROBE)) })
  await shot(win, 'result-row-10-with-5star.png')
  await exec(win, clickAria('继续'))
  await waitFor(win, `${FX_PHASE} === 'none'`, 'fx closed 5star', 8000)
  await wait(700)

  // 2c. 连拍：真实速度下的整段手感
  await exec(win, clickWish(10))
  await waitFor(win, `${FX_PHASE} === 'anim'`, 'fx anim 2', 15000)
  await wait(300)
  await exec(win, clickAria('跳过祈愿动画'))
  await waitFor(win, `${FX_PHASE} === 'showcase'`, 'showcase 2', 10000)
  report.steps.push({ step: 'showcase-burst-stamps', stamps: await burst(win, 'showcase-live', 9) })

  // 2d. 逐件推进：记录每一件的稀有度，新一件落地前后各留一张
  const perItem = []
  for (let i = 0; i < 10; i++) {
    const info = await exec(win, ITEM_PROBE)
    perItem.push(info?.showcase ? { ...info.showcase } : { missing: true })
    const idx = info?.showcase ? info.showcase.index : i
    if (i > 0) {
      // ⚠️ 不要用 poseAt 摆拍：动画被整体暂停后 Chromium 可能不再提交新帧，
      //    抓到的会是上一件的旧画面（实测多张截图完全相同）。等它自然放完再抓即可。
      await wait(1500)
      await shot(win, `showcase-item-${String(idx).padStart(2, '0')}-land.png`, 'landing')
    }
    const more = await exec(win, clickAria('下一件'))
    if (!more) break
    await wait(150)
    await shot(win, `showcase-item-${String(idx + 1).padStart(2, '0')}-slam.png`, 'slam')
    await wait(1250)
  }
  report.steps.push({ step: 'showcase-10-items', perItem })
  await waitFor(win, `${FX_PHASE} === 'grid'`, 'grid after all', 10000)

  // ── 3. 罗列：长条一排 ──
  await wait(1200)
  report.steps.push({ step: 'grid-10', ...(await exec(win, ITEM_PROBE)) })
  report.steps.push({ step: 'grid-10-slot-frame', ...(await exec(win, SLOT_FRAME_PROBE)) })
  await shot(win, 'result-row-10.png')
  // 悬停：最左一根、最强的一根、以及中间一根（中间那根才能验出放大后有没有被右边的长条压住）
  for (const [tag, pick] of [['hover-first', 0], ['hover-best', 'best'], ['hover-mid', 'mid']]) {
    const idx = pick === 'best'
      ? await exec(win, `(() => {
          const root = ${IN_WIN}
          if (!root) return -1
          const ss = [...root.querySelectorAll('[data-sim-strip]')]
          const i = ss.findIndex(s => Number(s.getAttribute('data-sim-rarity')) >= 5)
          return i >= 0 ? i : (ss.findIndex(s => Number(s.getAttribute('data-sim-rarity')) >= 4))
        })()`)
      : pick === 'mid'
        ? await exec(win, `(() => {
            const root = ${IN_WIN}
            if (!root) return -1
            return Math.min(5, root.querySelectorAll('[data-sim-strip]').length - 1)
          })()`)
        : pick
    if (idx < 0) continue
    await exec(win, hoverStrip(idx))
    await wait(500)
    await shot(win, `result-row-${tag}.png`)
    await exec(win, unhoverStrip)
    await wait(250)
  }
  for (const w of WIDTHS) {
    await exec(win, setWinBox(w, 900))
    await wait(600)
    report.steps.push({ step: `grid-10-geometry@${w}`, ...(await exec(win, ROW_GEOMETRY)) })
    if (w === 820) await shot(win, `result-row-10-${w}.png`)
  }
  // 若应用被错误边界踢回首页，先把原因记下来再自愈（重新进入希穆兰卡）
  const pageErrors = await exec(win, `(() => (window.__DSH_ERRORS || []).slice(0, 8))()`)
  if (pageErrors && pageErrors.length) report.steps.push({ step: 'page-errors', errors: pageErrors })
  const stillIn = await exec(win, `(() => !!(${IN_WIN}))()`)
  report.steps.push({ step: 'still-in-simulanka', stillIn })
  if (!stillIn) {
    await exec(win, clickText('希穆兰卡'))
    await waitFor(win, `document.body.innerText.includes('模拟存档') || document.body.innerText.includes('正在装配卡池数据')`, 're-enter simulanka', 40000)
    await wait(1500)
  }
  await exec(win, setWinBox(1440, 900))
  await wait(600)
  await exec(win, clickAria('继续'))
  await waitFor(win, `${FX_PHASE} === 'none'`, 'grid closed', 10000)
  await wait(500)

  // ── 单抽（一件）也要是长条 ──
  await exec(win, clickWish(1))
  await waitFor(win, `${FX_PHASE} === 'anim'`, 'fx anim 3', 15000)
  await wait(300)
  await exec(win, clickAria('跳过祈愿动画'))
  await waitFor(win, `${FX_PHASE} === 'showcase'`, 'showcase 3', 10000)
  report.steps.push({ step: 'showcase-single', ...(await exec(win, ITEM_PROBE)) })
  await exec(win, poseAt(1000))
  await wait(60)
  await shot(win, 'showcase-single-pose.png')
  await exec(win, resumeAnim)
  await wait(200)
  await exec(win, clickText('跳过剩余'))
  await waitFor(win, `${FX_PHASE} === 'grid'`, 'grid single', 8000)
  await wait(1200)
  report.steps.push({ step: 'grid-1-geometry', ...(await exec(win, ROW_GEOMETRY)) })
  await shot(win, 'result-row-1.png')
  await exec(win, clickAria('继续'))
  await wait(800)

  // ── 3b. 抽卡数据：只统计模拟期间的抽数（导入的垫池/历史不计入）──
  await exec(win, clickText('抽卡数据'))
  await wait(1600)
  report.steps.push({ step: 'stats-scope', ...(await exec(win, STATS_PROBE)) })
  await shot(win, 'stats-scope.png')
  await exec(win, clickText('祈愿'))
  await wait(900)

  // ── 4. 常驻池连抽：验证「角色的命星 / 无主的命星」额外获得 ──
  //    已导入世界树的角色获取情况，重复角色会按已有命座层数继续计数：
  //    未满命 → {角色名}的命星；满命五星 → 无主的命星
  await exec(win, clickPool('常驻祈愿'))
  await wait(1300)
  const sigilItems = []
  // 常驻池消耗「相遇之缘」，初始 20 个 → 刚好两轮十连；跑不动就停下并保留已收集的证据
  for (let round = 0; round < 2; round++) {
    await exec(win, clickWish(10))
    try {
      await waitFor(win, `${FX_PHASE} === 'anim'`, `std anim ${round}`, 12000)
    } catch (_) {
      report.steps.push({ step: 'sigil-hunt-stop', round, items: sigilItems })
      break
    }
    await wait(250)
    await exec(win, clickAria('跳过祈愿动画'))
    await waitFor(win, `${FX_PHASE} === 'showcase'`, `std showcase ${round}`, 10000)
    for (let i = 0; i < 10; i++) {
      const info = await exec(win, ITEM_PROBE)
      if (info?.showcase) {
        sigilItems.push(`${info.showcase.rarity}★${info.showcase.name}｜${info.showcase.extra || '无'}`)
        if (info.showcase.extra && info.showcase.extra.includes('命星')) {
          await wait(1500)
          await shot(win, `showcase-sigil-r${round}-i${i}.png`, info.showcase.extra)
        }
      }
      if (!(await exec(win, clickAria('下一件')))) break
      await wait(650)
    }
    await waitFor(win, `${FX_PHASE} === 'grid'`, `std grid ${round}`, 8000)
    await exec(win, clickAria('继续'))
    await waitFor(win, `${FX_PHASE} === 'none'`, `std closed ${round}`, 8000)
    await wait(400)
  }
  report.steps.push({ step: 'sigil-hunt', hits: sigilItems.filter(t => t.includes('命星')).length, items: sigilItems })

  // ── 5. 关掉动画时的罗列（应直接是无动画长条）──
  //    换回角色池：相遇之缘已经被常驻池那两轮用光，留在常驻池会抽不动
  await exec(win, clickPool('角色活动祈愿'))
  await wait(1000)
  await exec(win, clickText('抽卡动画'))
  await wait(400)
  await exec(win, clickWish(10))
  await waitFor(win, `${FX_PHASE} === 'grid'`, 'grid no-anim', 15000)
  await wait(1200)
  await shot(win, 'result-row-10-noanim.png')
  await exec(win, clickAria('继续'))
  await wait(500)

  return report
}

const errors = []
let started = false
app.on('browser-window-created', (_e, win) => {
  win.webContents.on('console-message', (_ev, level, message) => {
    if (level >= 2) errors.push(String(message).slice(0, 300))
  })
  if (started) return
  win.webContents.once('did-finish-load', async () => {
    if (started) return
    started = true
    try {
      win.setSize(1440, 960)
      win.show()
      await wait(800)
      const report = await run(win)
      report.errors = errors.slice(0, 20)
      finish(report, 0)
    } catch (e) {
      try { await shot(win, 'error.png') } catch (_) {}
      let dbg = null
      try { dbg = await exec(win, `document.body.innerText.slice(-800)`) } catch (_) {}
      finish({ ok: false, error: String((e && e.stack) || e), steps: STEPS, shots: SHOTS, errors: errors.slice(0, 30), dbg }, 1)
    }
  })
})

app.whenReady().then(() => {
  try {
    const cfg = JSON.parse(fs.readFileSync(path.join(app.getPath('userData'), 'config.json'), 'utf8'))
    const ok = path.resolve(cfg.dbDir) === path.resolve(dataDir)
    fs.writeSync(1, `\n===ISOLATION=== userData=${app.getPath('userData')} dbDir=${cfg.dbDir} ok=${ok}\n`)
    if (!ok) finish({ ok: false, error: 'profile isolation failed: ' + cfg.dbDir }, 1)
  } catch (e) {
    finish({ ok: false, error: 'profile isolation check failed: ' + e.message }, 1)
  }
})
setTimeout(() => finish({ ok: false, error: 'watchdog 420s' }, 1), 420000)
require(path.join(PROJECT_ROOT, 'electron', 'main.js'))
