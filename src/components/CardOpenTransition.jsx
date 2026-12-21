import { useCallback, useEffect, useLayoutEffect, useRef, useSyncExternalStore } from 'react'
import { flushSync } from 'react-dom'

// ═════════════════════════════════════════════════════════════════
// CardOpenTransition.jsx — 点角色卡 → 放大铺满「详情页那块」→ 详情页
//
// 两个阶段（总时长 ~540ms）：
//   ① 放大    0 → 300ms  点下去**立刻**起手。浮层是**固定尺寸**（= 详情页那块，
//                        <main> 的客户区），几何由 rAF 每帧写行内 style.transform 表达：
//                          translate(card.x - to.x, card.y - to.y) scale(card.w/to.w, card.h/to.h)
//                        —— 起手帧就是被点卡片的外接矩形，终点是那块区域的 1:1。
//                        只动 transform / opacity（不碰 width/height/left/top）：
//                        主线程在忙（路由换页、详情页首帧取数）时不会每帧重排整棵克隆子树。
//   ② 换页+淡出 开屏模式铺满之后才导航；自然模式点击时就导航（要等详情页取数才能克隆它），
//                        两种模式都在详情页接手 + 一小段缓冲后整层淡出。
//
// 目标画面（mode）两种，设置 → 外观 → 卡片打开动画 里选：
//   · 开屏动画模式（launch）：点下去角色卡**立刻消失**（浮层从卡片那一格盖上来），
//     背景随「窗」放大；128px 圆角 logo / 角色名 / 称号固定在 <main> 那块的内容层里，
//     不参与窗的非等比缩放，靠 clip-path 随窗揭开（详见 .co-launch-screen 的注释）。
//   · 自然模式（natural，默认）：目标画面换成**详情页自己的克隆** —— 先导航让详情页挂载取数，拿到它的
//     DOM 后整块克隆进浮层。克隆体按"页尺寸"（= <main> 客户宽高）布局，于是它与浮层**共用同一个
//     transform**：浮层多大，克隆体的渲染尺寸就是多大，两者逐帧严丝合缝，收尾 1:1 接得上。
//     克隆前必须等 `[data-co-critical]` 的横幅 / 头像 load 完（详情页图片是异步 readImage），
//     否则会克隆出空图框，铺满后还要再等一轮。卡片 pointerdown / click 会先按 high 预取这些图。
//
// ⚠️ 浮层**不再克隆卡片本身**。早先为了起手无缝，会把卡片的立绘区 / 信息条整块 clone 进浮层并
//    钉在卡片那一格；但那一层始终压在动画上面，用户会看到「角色卡 / 头像挡在放大动画前面」，
//    即使再加快淡出也还是多一层遮挡。现在 click up 时浮层直接盖住卡片（卡片本身随即被
//    新的详情页替换），动画从卡片的位置开始、画面里不再有第二张卡。
//    卡片上只保留**头像 src**（开屏 logo 用）与几何（起手矩形）。
//
// ⚠️ 状态必须是**模块级**、宿主必须挂在路由外面（App.jsx 的 <CardOpenHost />）：
//    点卡片会 push 到详情页，列表页当场卸载 —— 浮层放页面里渲染，路由一切切换就跟着没了。
//
// ⚠️ 起手几何用 card.offsetWidth/offsetHeight（**布局**尺寸），不是 getBoundingClientRect()：
//    点下去那一刻卡片正处在 :active（card-spring 的 scale(0.965)），rect 量到的是按下态，
//    放大起点会先"缩一下再长"，而且导航后卡片还要用 420ms 弹回，浮层会与卡片错开一大截。
//
// ⚠️ 自然模式等克隆时必须**认准角色 id**（watchDetail 的第二个判据）：
//    只看"host 里有 h1"会把列表页克隆进去；只看路由会在详情页还没挂载时克隆到**上一个角色**
//    的详情页（两个角色的页宽能差一条滚动条，克隆体与浮层整块错位）。
//
// 兜底：任何一步出岔子都必须把浮层收掉，而且**导航一定会发生**，最坏情况只是少一段动画。
// ═════════════════════════════════════════════════════════════════

const EXPAND_MS = 300        // 放大铺满（data-expand-ms 暴露给回归测试）
const NAV_SETTLE_MS = 120    // 导航后先给详情页一点时间取数/首帧，再淡出
const FADE_MS = 120          // 淡出
const SWAP_WAIT_MS = 380     // 换页后最多再等这么久，等列表真的被详情页换掉
const GIVE_UP_MS = 520       // 自然模式：等详情页克隆最多等这么久，超时改用开屏画面兜底
const IMG_GRACE_MS = 260     // 无 critical 图时：数据到了之后再等这么久才接受空图框
const SAFETY_MS = 2000       // 兜底拆除

/** 三次贝塞尔求值（CSS 的 cubic-bezier(x1,y1,x2,y2)）：放大过程的时间线用它，与 CSS 同源 */
function cubicBezier(x1, y1, x2, y2, t) {
  if (t <= 0) return 0
  if (t >= 1) return 1
  const cx = 3 * x1, bx = 3 * (x2 - x1) - cx, ax = 1 - cx - bx
  const cy = 3 * y1, by = 3 * (y2 - y1) - cy, ay = 1 - cy - by
  const sampleX = u => ((ax * u + bx) * u + cx) * u
  const sampleY = u => ((ay * u + by) * u + cy) * u
  let lo = 0, hi = 1, u = t
  for (let i = 0; i < 24; i++) {
    const x = sampleX(u)
    if (Math.abs(x - t) < 1e-5) break
    if (x < t) lo = u; else hi = u
    u = (lo + hi) / 2
  }
  return sampleY(u)
}

/**
 * 放大过程的几何：渲染与 rAF 共用这一个函数（两条路不可能算出不同结果）。
 *
 * 目标：起手帧 = 被点卡片那块，收尾帧 = 详情页那块（<main> 的客户区）。
 * 卡片本身在 click up 时就被浮层盖住（不再克隆进浮层），所以画面里只有
 * 详情页克隆 / 开屏背景在长大。
 *
 * 做法：浮层按终点尺寸布局、摆在终点位置（保证收尾 1:1 对得上真页面），
 * 整段动画的几何全交给 transform —— "把终点那块缩回卡片那块"：
 *   translate(a) scale(k)，a = (卡片左上 - 终点左上)·(1-e)、k = lerp(k0, 1, e)、k0 = cardW/to.width
 * 内容插座（详情页克隆）左上角按 socket 插值、按 k 缩放；开屏背景共用同一套 socket 几何，
 * 开屏内容层则固定在 <main> 那块、不参与 kx/ky 的非等比缩放（否则 logo 会被拉长）。
 *
 * ⚠️ 四轮踩坑都栽在"反变换"上，别再回去用：
 *   ① 只抵消缩放、不抵消位移 → 内容被浮层一路拖到左上角（用户反馈的"卡片跑到左上角"）；
 *   ② translate 与 scale 的顺序写反 → 平移量被再缩一次，内容反向漂出去、尺寸也错；
 *   ③ 用 transform-origin 凑（试过"围绕卡片中心缩放"）→ 浮层位置必须固定，
 *      缩放原点一动，终点那块边缘也跟着动，收尾就对不上真页面；
 *   ④ 直接把 layout 尺寸改成卡片大小 → 起手帧只剩 k0 倍（先"啪"地缩一下）。
 * 正解：不抵消，内容插座 + clip-path 共用同一套几何。
 */

function frameGeometry(anim, now) {
  const p = anim.phase === 'start' ? 0 : Math.min(1, Math.max(0, (now - (anim.t0 || now)) / EXPAND_MS))
  const e = cubicBezier(0.32, 0.72, 0, 1, p)
  const kx0 = anim.to.width > 0 ? anim.cardW / anim.to.width : 1
  const ky0 = anim.to.height > 0 ? anim.cardH / anim.to.height : 1
  const kx = kx0 + (1 - kx0) * e
  const ky = ky0 + (1 - ky0) * e
  const lerp = (a, b) => a + (b - a) * e
  // 「框」= 一层 viewport 大小的浮层，用 clip-path 裁出一个矩形。矩形从**被点卡片那一格**
  // 长大到**整个视口** —— 于是它是"从卡片往外开一扇窗"：
  //   卡片的左上角是矩形的一角，卡片全程完整可见（不会被裁掉一角、也不会被推到角上）；
  //   窗口长大 = 周围露出来的详情页越来越多。
  // 内容（详情页克隆）单独放在矩形左上角，按 k 从卡片尺寸放大到终点尺寸。
  const L = Math.round(lerp(anim.cardLeft, 0) * 100) / 100
  const T = Math.round(lerp(anim.cardTop, 0) * 100) / 100
  const R = Math.round(lerp(window.innerWidth - anim.cardLeft - anim.cardW, 0) * 100) / 100
  const B = Math.round(lerp(window.innerHeight - anim.cardTop - anim.cardH, 0) * 100) / 100
  return {
    clip: `inset(${T}px ${R}px ${B}px ${L}px)`,
    // 这一帧"窗"的屏幕矩形（测试与排查直接读它，别去解析 clip-path 字符串）
    frameBox: { left: L, top: T, width: window.innerWidth - L - R, height: window.innerHeight - T - B },
    // 内容：左上角钉在卡片左上角，按 k 放大（起手 = 卡片那一格，收尾 = 终点那一格）。
    // ⚠️ 位移要按**放大后**的坐标系写：translate(-a) scale(k) 会让位移被再缩一次，
    //    必须写成 scale(k) translate(-a)（CSS 从右往左作用于内容）。
    // 内容插座：位置用 translate 表达，且必须写在 scale **后面**（先平移、再缩放）——
    // 这样"插座左上角"落在框的左上角，而插座内部按 k 放大：
    //   起手 = 卡片那一格，收尾 = 整页那块（scale 1 + translate 到布局原点）。
    // ⚠️ 别改成在 scale 外面写 left/top：外层的位移不会被缩放，
    //    收尾时克隆体会停在"卡片左上角"而不是详情页那块（实测差 25×133px）。
    // 插座位置（屏幕坐标）：起手 = 卡片左上角，收尾 = <main> 的内容原点
    socketLeft: Math.round(lerp(anim.cardLeft, anim.to.left) * 100) / 100,
    socketTop: Math.round(lerp(anim.cardTop, anim.to.top) * 100) / 100,
    scale: `scale(${kx}, ${ky})`,
    kx, ky,
    // 进度（0~1）：开屏画面的内容层用它做淡入 / 轻微落定，不参与非等比缩放
    e,
    done: p >= 1,
  }
}

// ── 模块级状态（活过路由切换） ──────────────────────────────────────
let _anim = null
const _subs = new Set()
const _timers = []
let _watchStop = null        // 上一次「等详情页」的观察者：重新起手时必须先停掉
function setAnim(next) {
  const value = typeof next === 'function' ? next(_anim) : next
  if (value === _anim) return
  _anim = value
  for (const fn of [..._subs]) {
    try { fn() } catch (_) {}
  }
}
function subscribe(fn) {
  _subs.add(fn)
  return () => { _subs.delete(fn) }
}
function getSnapshot() { return _anim }
function stopWatch() {
  if (_watchStop) { try { _watchStop() } catch (_) {} _watchStop = null }
}
function clearTimers() {
  while (_timers.length) clearTimeout(_timers.pop())
  stopWatch()
}
function later(fn, ms) {
  _timers.push(setTimeout(fn, ms))
}

/** <main> 那块区域的几何。拿不到时退回整窗 */
function mainBox() {
  const main = typeof document !== 'undefined' ? document.querySelector('main') : null
  if (main && main.clientWidth > 80 && main.clientHeight > 80) {
    const r = main.getBoundingClientRect()
    return { left: r.left, top: r.top, width: main.clientWidth, height: main.clientHeight, main }
  }
  return { left: 0, top: 0, width: window.innerWidth, height: window.innerHeight, main: null }
}

/**
 * 从被点击的卡片上取「打开动画」要用的素材：起手矩形 + 开屏 logo 的头像 src。
 * 被点的卡片本身不作为动画主体；整个列表页会由 snapshotBackdrop 复制到背景层。
 * ⚠️ 几何用 offset*（布局尺寸）：此刻卡片多半在 :active，rect 是按下态的。
 */
function snapshotCard(el) {
  const avatar = el.querySelector('[data-co-art] img') || el.querySelector('img')
  const w = el.offsetWidth || 0
  const h = el.offsetHeight || 0
  const rect = el.getBoundingClientRect()
  return {
    avatarSrc: avatar ? avatar.getAttribute('src') : '',
    cardW: w > 20 ? w : rect.width,
    cardH: h > 20 ? h : rect.height,
    cardLeft: rect.left,
    cardTop: rect.top,
  }
}

/**
 * 列表页背景克隆：起手时把当前的 <main> 页面完整抄一份，垫在放大窗口**下面**。
 *
 * 为什么：自然模式为了拿到详情页 DOM 必须立刻导航；路由一切换，列表页就卸载了，
 * 而放大窗口此时还只有一张卡片那么大 —— 用户看到的就是"所有角色卡瞬间消失"。
 * 把列表页克隆放到 co-backdrop（z-49，低于窗口的 z-50）后，窗口没盖到的区域
 * 仍然是刚才的卡片；等窗口铺满、进入 fade 时再移除克隆，交棒给真实详情页。
 *
 * ⚠️ 必须去掉 [data-item-id]：阶段推进用 document.querySelector('[data-item-id]')
 *    判断"列表是否已经被详情页换掉"，克隆体带着这个属性会让动画一直以为还没换页。
 * ⚠️ 克隆体只用于看，不接任何事件（pointer-events:none），也不需要它的 scrollTop；
 *    滚动位置换算成 inner 的 translate。
 */
function snapshotBackdrop() {
  const main = typeof document !== 'undefined' ? document.querySelector('main') : null
  const host = main ? main.querySelector('[data-page-host]') : null
  if (!main || !host) return null
  const node = host.cloneNode(true)
  node.querySelectorAll('[id]').forEach(el => { try { el.removeAttribute('id') } catch (_) {} })
  node.querySelectorAll('[data-item-id]').forEach(el => { try { el.removeAttribute('data-item-id') } catch (_) {} })
  node.classList.remove('animate-slide-up')
  const rect = main.getBoundingClientRect()
  return {
    node,
    scrollTop: main.scrollTop || 0,
    scrollLeft: main.scrollLeft || 0,
    width: rect.width,
    contentWidth: main.clientWidth || rect.width,
  }
}

/**
 * 自然模式：等**目标那一个**详情页渲染好，把它的整块 DOM 克隆进来。
 *
 * ⚠️ 判据必须卡死"就是这一个角色的详情页"：
 *    · 只看 "host 里有 h1" 会把**列表页**克隆进去（列表页也有 h1「角色」）；
 *    · 只看路由不看 DOM，会在详情页还没挂载时克隆到**上一个角色**的详情页 ——
 *      实测两个角色的页宽差 96px（滚动条），克隆体与浮层差了近 300px，动画中段整块错位。
 *    所以：路由 = 这个 id、host 里有 h1、且**不含**列表卡片标记，三个一起卡。
 *    MutationObserver 而不是定时器：详情页一挂上就动手，克隆能在放大早期就位。
 */
function watchDetail(id, onReady, onFail) {
  stopWatch()
  const startedAt = performance.now()
  let dataSeenAt = 0
  let obs = null
  let timer = 0
  let pulse = 0
  const done = () => { stopWatch() }
  const check = () => {
    if (!_anim) { done(); return }                       // 动画已被跳过/兜底收掉
    const routed = String(id) && window.location.hash.includes(`/characters/${id}`)
    const host = routed ? document.querySelector('main [data-page-host]') : null
    const ok = !!(host && host.querySelector('h1') && !host.querySelector('[data-item-id]'))
    if (!ok) {
      dataSeenAt = 0
      if (performance.now() - startedAt > GIVE_UP_MS) { done(); onFail() }
      return
    }
    if (!dataSeenAt) dataSeenAt = performance.now()
    // 页面里的立绘是异步 readImage 出来的。只认横幅 / 头像这几张关键图：
    // 它们不 load 完就克隆，必然克隆到空图框，铺满后还要再等一轮。
    // MutationObserver 对 <img> 的 load 不触发，所以下面另起 40ms 轮询。
    const critical = [...host.querySelectorAll('[data-co-critical]')]
    const imgs = critical.length ? critical : [...host.querySelectorAll('img')]
    const imgsReady = imgs.length > 0
      && imgs.every(im => !im.getAttribute('src') || (im.complete && im.naturalWidth > 0))
    // 有 critical 图时绝不等宽限就克隆（那会克隆出空图框）；没有 critical 的页面
    // 才用超时兜底，避免永远等不到图。
    const timedOut = performance.now() - dataSeenAt > IMG_GRACE_MS
    if (imgsReady || (critical.length === 0 && timedOut)) {
      done()
      try { onReady(host, host.cloneNode(true)) } catch (_) { onFail() }
    }
  }
  obs = new MutationObserver(check)
  obs.observe(document.body, { childList: true, subtree: true })
  // <img> 加载完成不会产生 mutation，必须自己轮询；40ms 足够在动画结束前接住。
  pulse = setInterval(check, 40)
  _watchStop = () => {
    if (obs) { try { obs.disconnect() } catch (_) {} obs = null }
    if (timer) { clearTimeout(timer); timer = 0 }
    if (pulse) { clearInterval(pulse); pulse = 0 }
    _watchStop = null
  }
  timer = setTimeout(() => { done(); onFail() }, GIVE_UP_MS)
  check()
}

/** 待执行的导航（只允许发生一次：跳过 / 铺满 / 兜底 三条路都可能触发它） */
let _pendingNavigate = null
let _navigated = false
function doNavigate() {
  if (_navigated) return false
  _navigated = true
  const fn = _pendingNavigate
  _pendingNavigate = null
  if (typeof fn === 'function') { fn(); return true }
  return false
}

/** 打开动画进行中：App 侧据此压掉详情页自己的入场动画（否则克隆体停在半路，拆浮层时会跳一下） */
function setLive(on) {
  try {
    if (on) document.documentElement.setAttribute('data-co-live', '1')
    else document.documentElement.removeAttribute('data-co-live')
  } catch (_) {}
}

/**
 * 触发一次打开动画（在卡片的 onClick 里调）。
 * 无论动画走不走得完，onNavigate 都一定会被调用。
 *
 * @param {{el: HTMLElement, onNavigate: Function, id?: string|number, name?: string, title?: string,
 *          glow?: string, mode?: 'launch'|'natural', expand?: boolean}} payload
 */
export function startCardOpen(payload) {
  const el = payload?.el
  const navigate = payload?.onNavigate
  const mode = payload?.mode === 'natural' ? 'natural' : 'launch'
  const expand = payload?.expand !== false
  if (typeof navigate !== 'function') return
  // 减动效 / 拿不到元素：直接进详情，别让用户卡在动画里
  let reduceMotion = false
  try { reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches } catch (_) {}
  if (!el || reduceMotion) { navigate(); return }
  clearTimers()
  setAnim(null)
  _pendingNavigate = navigate
  _navigated = false
  // 兜底：无论动画走到哪一步，导航与拆除都必须发生
  later(() => { doNavigate(); setAnim(null) }, SAFETY_MS)

  if (!expand) { doNavigate(); return }

  // ① 立刻起手：点下去直接开始放大（不再等"水滴动画"播完）。
  const snap = snapshotCard(el)
  const to = mainBox()
  // 自然模式会提前导航并卸载列表页；先抄一份背景，窗口没铺满时卡片不会凭空消失。
  // 开屏模式本来就等铺满才导航，真实列表一直在，不需要额外克隆。
  const backdrop = mode === 'natural' ? snapshotBackdrop() : null
  // flushSync：先把浮层 + 背景克隆同步提交（含 useLayoutEffect 里的 appendChild），
  // 再进入下面的"等一帧才导航"，保证列表卸载前克隆已经在 DOM 里。
  flushSync(() => setAnim({
    ...snap,
    backdrop,
    id: payload?.id,
    mode,
    to,
    launch: {
      name: payload?.name || '',
      title: payload?.title || '',
      glow: payload?.glow || 'rgba(99, 102, 241, 0.30)',
    },
    pageNode: null,
    pageReady: false,
    phase: 'start',
    // 放大过程的时间原点：起手那一帧就定下来（rAF 与渲染共用它算进度）
    t0: performance.now(),
  }))

  if (mode === 'natural') {
    // 自然模式需要提前导航，才能拿到详情页 DOM 来克隆。
    // 但列表页会随着路由卸载，所以先让刚挂上的背景克隆至少画一帧，
    // 再执行导航 —— 否则详情页已经替换上来、克隆还没栅格化，会出现
    // 一帧"所有角色卡瞬间消失"的闪烁（用户反馈的现象）。
    setLive(true)
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        if (_pendingNavigate === navigate) doNavigate()
      })
    })
    watchDetail(payload?.id, (host, node) => {
      const box = mainBox()
      // 页尺寸 = 克隆体自己的布局尺寸（= 详情页客户区，滚动条已经让开）。
      // 浮层的终点几何与克隆体共用这一份尺寸，所以两者逐帧严丝合缝。
      const pw = node.offsetWidth || (host ? host.offsetWidth : 0) || box.width
      const ph = node.offsetHeight || (host ? host.offsetHeight : 0) || box.height
      setAnim(a => (a && a.mode === 'natural'
        ? { ...a, pageNode: node, pageReady: true, pageW: pw, pageH: ph, to: box }
        : a))
    }, () => {})
  }
}

/** 打开动画的宿主 —— 挂在 App 顶层（路由外面），一次即可。没有动画时返回 null */
export function CardOpenHost() {
  const anim = useSyncExternalStore(subscribe, getSnapshot, getSnapshot)
  const pageRef = useRef(null)
  const backdropRef = useRef(null)
  const launchRef = useRef(null)
  const launchScreenRef = useRef(null)
  const clipRef = useRef(null)
  const probeRef = useRef(null)

  const phase = anim?.phase
  const mode = anim?.mode
  const pageReady = anim?.pageReady

  // 详情页克隆体是普通 DOM 节点，用 ref 挂进去（不放 React 树里，省一次 diff）。
  // useLayoutEffect 而不是 useEffect：克隆在**画之前**就位，不会先闪一帧空浮层。
  useLayoutEffect(() => {
    const host = pageRef.current
    if (!anim || !anim.pageNode || !host || host.firstChild) return
    host.appendChild(anim.pageNode)
  }, [anim])

  useLayoutEffect(() => {
    const host = backdropRef.current
    if (!anim || !anim.backdrop || !host || host.firstChild) return
    host.appendChild(anim.backdrop.node)
  }, [anim])

  // 动画没在跑（被跳过 / 兜底拆掉）：标记不能留在 <html> 上。
  // 自然模式多一条：克隆来得太晚时浮层会多盖一会儿，等它淡入完再摘标记，
  // 否则真页面会在浮层底下把入场动画演一遍。
  useEffect(() => {
    if (!anim) setLive(false)
    else if (anim.mode === 'natural' && anim.pageReady) setLive(false)
  }, [anim])

  // 宿主卸载（整页重载 / 应用退出）：浮层、观察者、标记一起收干净
  useEffect(() => () => { clearTimers(); setAnim(null); setLive(false) }, [])

  // ② 相位推进：start →（等一帧让浏览器认下起点几何）expand →（等列表换掉）fade → 卸载
  useEffect(() => {
    if (!phase) return undefined
    if (phase === 'start') {
      // 必须等一帧让浏览器先认下"起点几何"，否则起点与终点合并、过渡不触发
      let raf2 = 0
      const raf1 = requestAnimationFrame(() => {
        raf2 = requestAnimationFrame(() => setAnim(a => (a && a.phase === 'start' ? { ...a, phase: 'expand' } : a)))
      })
      return () => { cancelAnimationFrame(raf1); if (raf2) cancelAnimationFrame(raf2) }
    }
    if (phase === 'expand') {
      const startedAt = performance.now()
      let timer = 0
      let stopped = false
      const tick = () => {
        if (stopped) return
        const settled = performance.now() - startedAt - EXPAND_MS
        if (settled >= 0) {
          // 开屏模式：铺满了才换页（浮层已不透明地盖住整块，换页过程看不到）
          // 自然模式：点击时就导航了，这里只等列表被换掉
          doNavigate()
          const swapped = !document.querySelector('[data-item-id]')
          if ((swapped && settled >= NAV_SETTLE_MS) || settled >= SWAP_WAIT_MS) {
            setAnim(a => (a ? { ...a, phase: 'fade' } : a))
            return
          }
        }
        // 40ms 一跳足够（换页检测不需要逐帧），而且这条链自己续命，
        // 不依赖 effect 依赖数组 —— 展开过程中 anim 会多次换引用，重跑 effect 会漏拍。
        timer = setTimeout(tick, 40)
      }
      timer = setTimeout(tick, EXPAND_MS + 10)
      return () => { stopped = true; clearTimeout(timer) }
    }
    if (phase === 'fade') {
      const timer = setTimeout(() => setAnim(null), FADE_MS)
      return () => clearTimeout(timer)
    }
    return undefined
  }, [phase])

  /**
   * 放大过程的时间线：由 rAF 每帧写**行内样式**（不进 React state）。
   *
   * 为什么不让 CSS 过渡跑（三条路都试过）：
   *   · 浮层用 transition：浏览器对过渡中的属性**读出来永远是终点值**，别处没法据此同步；
   *   · 每帧读布局再补：强制样式重算，帧间距 p95 从 8.4ms 掉到 58ms，比不优化还糟；
   *   · keyframes：.co-root *{animation:none!important}（克隆体不许重播入场动画）
   *     会把浮层里的关键帧一起按掉。
   *
   * ⚠️ 依赖数组刻意只放 phase / mode：详情页克隆到位（pageReady）会让 anim 换引用、
   *    组件重渲染，而 index 一旦变化 effect 就重跑、rAF 链被 cancel 再从头计时 ——
   *    实测动画会停在 87% 不动（帧间距 p95 也一起崩掉）。
   *    几何则每次渲染现算（首帧就带着正确 transform 挂上去，不会先闪一帧满屏浮层）。
   */
  useLayoutEffect(() => {
    const a = anim
    const clipEl = clipRef.current
    const probeEl = probeRef.current  // 只用来暴露"这一帧的框位"（不带行内样式，不会被 React 清掉）
    const el = pageRef.current        // 内容插座（详情页克隆挂在里面）
    const launchEl = launchRef.current // 开屏背景（开屏模式才有，跟着窗一起放大）
    const launchScreenEl = launchScreenRef.current // 开屏内容（固定尺寸，靠 clip 揭开）
    if (!a || !clipEl || !el) return undefined
    if (!a.t0) a.t0 = performance.now()
    const apply = (now) => {
      const g = frameGeometry(a, now)
      if (clipEl) clipEl.style.clipPath = g.clip
      if (probeEl) {
        const b = g.frameBox
        // 排查/测试读数（逗号分隔，方便脚本读）：
        //   frame  这一帧"窗"的屏幕矩形（左,上,宽,高）
        //   card   被点卡片当时的屏幕矩形（几何对照，浮层里不再有卡片克隆）
        //   k      内容当前缩放（起手 = k0，收尾 = 1）
        probeEl.dataset.frame = `${b.left},${b.top},${b.width},${b.height}`
        probeEl.dataset.card = `${a.cardLeft},${a.cardTop},${a.cardW},${a.cardH}`
        probeEl.dataset.k = `${g.kx},${g.ky}`
      }
      if (el) {
        el.style.transform = g.scale
        el.style.left = `${g.socketLeft}px`
        el.style.top = `${g.socketTop}px`
      }
      // 开屏画面必须与内容插座共用同一套逐帧几何。只在 React 渲染时算一次 g0
      // 会让它永远停在起手那一格（开屏 logo 不长大、浮层铺满后仍是个小卡片）。
      if (launchEl) {
        launchEl.style.transform = g.scale
        launchEl.style.left = `${g.socketLeft}px`
        launchEl.style.top = `${g.socketTop}px`
      }
      // 开屏内容层固定在 <main> 那块，不跟着窗做非等比缩放 —— 否则 128px 的方 logo
      // 会被 kx/ky 拉成竖条，正是用户反馈的「logo 显示异常」。
      // 这里只按进度淡入；尺寸固定，可见范围由外层 clip-path 揭开。
      if (launchScreenEl) {
        const ce = Math.min(1, Math.max(0, (g.e - 0.06) / 0.34))
        launchScreenEl.style.opacity = String(ce)
      }
      return g.done
    }
    apply(performance.now())
    if (a.phase === 'start') return undefined
    let raf = 0
    const step = () => {
      if (apply(performance.now())) return
      raf = requestAnimationFrame(step)
    }
    raf = requestAnimationFrame(step)
    return () => cancelAnimationFrame(raf)
  }, [anim?.phase, anim?.mode])

  /** 点一下浮层 = 跳过：立刻换页并淡出 */
  const skip = useCallback(() => {
    doNavigate()
    setAnim(a => (a && a.phase !== 'fade' ? { ...a, phase: 'fade' } : a))
  }, [])

  if (!anim) return null
  const { to } = anim
  // 整个放大过程的几何：由 frameGeometry 一处算出，渲染与 rAF 共用（见它的注释）。
  const g0 = frameGeometry(anim, anim.t0 || performance.now())
  const pageMode = anim.mode === 'natural'
  // ⚠️ 自然模式下**永远不显示**开屏画面。浮层里只有详情页克隆；克隆没到时是主题底色，
  //    到位后直接 1:1 接手（卡片本身不再克隆，避免任何"卡片挡在动画前"的层）。
  // portal 的第一个参数必须是单个 React 子节点，所以外面套一层 display:contents 的壳。
  // ⚠️ 必须渲染在 App 的 relative z-[1] 包装层里，而不是 portal 到 body：
  //    portal 到 body 会脱离 App 的层叠上下文，z-index 再低也会盖住侧栏 / 开发者工具栏。
  //    现在与它们同处一个层叠上下文，动画层 z-50，侧栏 z-52，工具栏 z-55/60。
  return (
    <div style={{ display: 'contents' }}>
      {/* ⓪ 列表页背景：自然模式为了克隆详情页会立刻导航，列表随之卸载；
             把这页克隆垫在窗口下面，窗口没盖到的卡片继续可见，铺满淡出时再撤。 */}
      {anim.phase !== 'fade' && anim.backdrop && (
        <div
          className="co-backdrop"
          aria-hidden="true"
          style={{
            left: `${to.left}px`,
            top: `${to.top}px`,
            width: `${anim.backdrop.width}px`,
            height: `${to.height}px`,
          }}
        >
          <div
            className="co-backdrop-inner"
            ref={backdropRef}
            style={{
              width: `${anim.backdrop.contentWidth}px`,
              height: `${to.height}px`,
              transform: `translate(${-(anim.backdrop.scrollLeft || 0)}px, ${-(anim.backdrop.scrollTop || 0)}px)`,
            }}
          />
        </div>
      )}
      {/* ① 裁剪层（= 那扇"窗"）：viewport 大小、用 clip-path 裁出一个矩形。
             矩形从被点卡片那一格长大到整个视口 —— 没被盖到的区域仍是背景里的
             列表页，铺满后才是完整详情页。 */}
      <div
        className="co-clip"
        ref={clipRef}
        data-phase={anim.phase}
        data-mode={anim.mode}
        data-expand-ms={EXPAND_MS}
        data-fade-ms={FADE_MS}
        style={{ clipPath: g0.clip, opacity: anim.phase === 'fade' ? 0 : 1 }}
      >
        {/* 内容插座：左上角钉在卡片左上角，按 k 放大（起手 = 卡片那一格，收尾 = 终点那一格） */}
        <div
          className="co-page-inner"
          ref={pageRef}
          style={{
            // 裁剪层铺满视口（自身在视口原点），所以这里用 left/top 定位 = 屏幕坐标，
            // 只有缩放交给 transform（transform-origin 0 0）。
            left: `${g0.socketLeft}px`,
            top: `${g0.socketTop}px`,
            width: `${anim.pageW || to.width}px`,
            height: `${anim.pageH || to.height}px`,
            transform: g0.scale,
          }}
        />
        {/* 开屏画面：**只属于开屏动画模式**。
            几何与详情页插座完全同源：左上角 = socket（起手卡片 / 收尾 <main>），
            尺寸 = <main> 那块，scale 与内容插座一致。这样它从卡片位置长出来、
            收尾正好铺满详情页那块；缺失 position/transform-origin 时它会从视口
            左上角按中心缩放，开屏 logo 就会跑到屏幕中央 / 尺寸失控。 */}
        {!pageMode && (
          <>
            {/* 开屏背景：跟着「窗」从卡片那一格放大到 <main> 那块 */}
            <div
              className="co-launch"
              ref={launchRef}
              style={{
                left: `${g0.socketLeft}px`,
                top: `${g0.socketTop}px`,
                width: `${to.width}px`,
                height: `${to.height}px`,
                transform: g0.scale,
              }}
            />
            {/* 开屏内容：固定在 <main> 那块，**不参与**窗的非等比缩放。
                128px logo 因此全程是正方形；可见范围由外层 clip-path 随窗揭开。
                透明度 / 轻微落定由 rAF 按进度写（CSS animation 会被
                .co-clip * 的 animation:none 压掉）。 */}
            <div
              className="co-launch-screen"
              ref={launchScreenRef}
              style={{ left: `${to.left}px`, top: `${to.top}px`, width: `${to.width}px`, height: `${to.height}px`, opacity: 0 }}
            >
              <div className="co-launch-glow" style={{ background: `radial-gradient(closest-side, ${anim.launch.glow}, transparent)` }} />
              {anim.avatarSrc && (
                <div className="co-launch-logo">
                  <img src={anim.avatarSrc} draggable={false} alt="" />
                </div>
              )}
              {anim.launch.name && <p className="co-launch-name">{anim.launch.name}</p>}
              {anim.launch.title && <p className="co-launch-title">{anim.launch.title}</p>}
            </div>
          </>
        )}
      </div>
      {/* 点一下跳过：整屏热区用**语义 button**（不是给根 div 挂 onClick ——
          键盘审计的 nonsemanticClickables 规则就是抓这个）。
          ⚠️ inset-0 的按钮必须显式写 hover:bg-transparent：index.css 有一条全局规则
          会给"没有 hover: 类"的按钮刷上 surface-800 底色，整屏按钮一悬停就把画面涂灰。 */}
      <button
        type="button"
        aria-label="跳过打开动画"
        onClick={skip}
        className="co-skip bg-transparent hover:bg-transparent cursor-pointer"
      />
      {/* 排查/测试用：这一帧"窗"的屏幕矩形（左,上,宽,高）。刻意不带行内样式 ——
          裁剪层的 style 会被 React 每帧重写，挂它身上的 dataset 会被一起清掉。 */}
      <span ref={probeRef} className="co-probe" hidden aria-hidden="true" />
    </div>
  )
}

export default CardOpenHost
