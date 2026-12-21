// ═════════════════════════════════════════════════════════════════
// PageHelpOverlay.jsx — 当前页面的「PPT 式」操作指南
//
// 不是一段纯文字说明：先在页面里找 data-help-target 元素，挖空蒙版把交互点
// 露出来，圈上编号，然后**把每条说明贴在该交互点旁边**（右 / 左 / 下 / 上取
// 空间最大的一侧），用一根短引导线连过去。不再把所有文字堆在右侧长栏里。
//
// 目标位置全部按 getBoundingClientRect 现算（fixed 坐标），页面滚动、窗口缩放
// 都会重新对齐；卡片高度先渲染再量，避免长文案互相压住。窄窗口退化为底部
// 列表，且隐藏引导线。
//
// 打开时会先把页面主滚动容器和相关内层列表**回到顶部**再测量 —— 否则用户在
// 页面中部打开帮助时，顶部那些交互点的视口坐标全在屏幕外，圈会画到错误位置。
// 关闭帮助再把原来的滚动位置还原。如果页面专属指引全部在当前视野之外（例如
// 角色详情页的「角色故事」在很下面），会自动滚到第一个专属指引处；仍然不可见
// 的条目不会被画圈（避免再次指错），但通用侧栏指引不受影响。
// ═════════════════════════════════════════════════════════════════
import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { X, Sparkles } from 'lucide-react'
import useOverlay from '../hooks/useOverlay'
import { getPageHelp } from '../utils/pageHelp.mjs'

const COMPACT_W = 1000
const CARD_W = 252
const CARD_GAP = 18
const MIN_CARD_GAP = 18
const EDGE = 14

const isVisible = (el) => {
  if (!el || !el.isConnected) return false
  if (el.getClientRects().length === 0) return false
  try {
    const cs = getComputedStyle(el)
    return cs.visibility !== 'hidden' && cs.display !== 'none'
  } catch (_) {
    return false
  }
}

function rectOf(el) {
  const r = el.getBoundingClientRect()
  return {
    x: Math.round(r.left),
    y: Math.round(r.top),
    w: Math.round(r.width),
    h: Math.round(r.height),
  }
}

/** 目标是否和当前视口有交集。完全在屏幕外的圈没有意义，还会把说明卡
 *  的避让算法带偏，因此测量阶段就过滤掉。 */
function isOnScreen(rect) {
  if (typeof window === 'undefined') return true
  return rect.x + rect.w > 0
    && rect.y + rect.h > 0
    && rect.x < window.innerWidth
    && rect.y < window.innerHeight
}

function isScrollable(el) {
  if (!el || el.nodeType !== 1) return false
  try {
    const cs = getComputedStyle(el)
    return /(auto|scroll|overlay)/.test(cs.overflowY) && el.scrollHeight > el.clientHeight + 1
  } catch (_) {
    return false
  }
}

const clamp = (v, min, max) => Math.max(min, Math.min(max, v))

function overlapArea(a, b) {
  const w = Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x))
  const h = Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y))
  return w * h
}

export default function PageHelpOverlay({ open, onClose, pathname }) {
  const page = useMemo(() => getPageHelp(pathname), [pathname])
  const ov = useOverlay({
    open,
    onClose,
    label: `页面操作指南：${page.title}`,
    initialFocus: 'auto',
    dialog: true,
    trap: true,
  })
  const [targets, setTargets] = useState([])
  const [callouts, setCallouts] = useState([])
  const [compact, setCompact] = useState(() => typeof window !== 'undefined' && window.innerWidth < COMPACT_W)
  const cardRefs = useRef(new Map())
  // 打开帮助前的滚动位置（主滚动容器 + 目标所在的列表/详情栏），关闭时还原
  const savedScrollRef = useRef([])
  // 页面专属指引全在屏幕外时，只自动定位一次，避免每次测量都抢滚动条
  const revealedRef = useRef(false)
  // useId 可能带冒号，SVG mask 的 url(#…) 里不能直接用
  const rawId = useId()
  const maskId = `page-help-mask-${rawId.replace(/[^a-zA-Z0-9_-]/g, '')}`

  const measureTargets = useCallback(() => {
    const found = new Set()
    const list = []
    for (const item of page.items) {
      let el = null
      try {
        el = [...document.querySelectorAll(item.target)].find(node => !found.has(node) && isVisible(node)) || null
      } catch (_) { el = null }
      if (!el) continue
      const rect = rectOf(el)
      if (rect.w < 2 || rect.h < 2) continue
      // 整栏容器（列表/详情栏）太大时只圈左上角一块代表区域，避免卡片无处可放
      if (item.maxW) rect.w = Math.min(rect.w, item.maxW)
      if (item.maxH) rect.h = Math.min(rect.h, item.maxH)
      found.add(el)
      list.push({ item, rect, el })
    }
    // 只保留和视口相交的目标：页面滚到中部时，顶部元素的 rect 是负数，
    // 画出来的圈/引导线会指向屏幕外，正是用户报告「圈错位置」的来源。
    setTargets(list.filter(t => isOnScreen(t.rect)))
    return list
  }, [page])

  /**
   * 打开帮助前把页面相关滚动容器全部归零。
   * 主滚动容器是 <main>；两栏板块的列表、以及搜索栏所在的列表，各自又是
   * overflow-y-auto 的内层滚动容器 —— 只滚 main 不够。
   */
  const resetGuideScroll = useCallback(() => {
    const scrollers = new Set()
    const main = document.querySelector('main')
    if (main) scrollers.add(main)
    for (const item of page.items) {
      let nodes = []
      try { nodes = [...document.querySelectorAll(item.target)] } catch (_) { continue }
      for (const el of nodes) {
        let node = el.parentElement
        while (node && node !== document.body && node !== document.documentElement) {
          if (isScrollable(node)) scrollers.add(node)
          node = node.parentElement
        }
      }
    }
    for (const el of scrollers) {
      // 即使当前位置就是 0 也要记下来：后面「定位屏幕外专属指引」可能会把它
      // 滚走（scrollIntoView），关闭帮助时必须能还原到打开前的状态。
      savedScrollRef.current.push({ el, top: el.scrollTop, left: el.scrollLeft })
      if (el.scrollTop !== 0 || el.scrollLeft !== 0) {
        el.scrollTo({ top: 0, left: 0, behavior: 'auto' })
      }
    }
    // 兜底：某些布局下页面由 window 滚动
    savedScrollRef.current.push({ el: window, top: window.scrollY, left: window.scrollX })
    if (window.scrollY > 0 || window.scrollX > 0) {
      window.scrollTo({ top: 0, left: 0, behavior: 'auto' })
    }
  }, [page])

  const restoreGuideScroll = useCallback(() => {
    for (let i = savedScrollRef.current.length - 1; i >= 0; i--) {
      const { el, top, left } = savedScrollRef.current[i]
      try {
        if (el === window) window.scrollTo({ top, left, behavior: 'auto' })
        else if (el.isConnected) el.scrollTo({ top, left, behavior: 'auto' })
      } catch (_) { /* 容器已卸载时忽略 */ }
    }
    savedScrollRef.current = []
  }, [])

  // 打开时滚回顶部并测量一次；页面数据晚到 / 窗口尺寸变化时再补量。
  // cleanup 里还原打开前的滚动位置（StrictMode 双跑也安全：第二次挂载会重新记录）。
  useEffect(() => {
    if (!open) return undefined
    savedScrollRef.current = []
    revealedRef.current = false
    setTargets([])
    setCallouts([])
    cardRefs.current.clear()
    resetGuideScroll()

    const measureVisible = () => {
      const all = measureTargets()
      // 页面专属指引全部在屏幕外时，滚到第一个专属目标处再量一次。
      // 通用侧栏目标是 fixed 的，不会受影响。
      if (!revealedRef.current) {
        const pageTargets = all.filter(t => t.item.scope === 'page')
        if (pageTargets.length > 0 && !pageTargets.some(t => isOnScreen(t.rect))) {
          revealedRef.current = true
          const el = pageTargets[0].el
          if (el) {
            el.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'auto' })
            requestAnimationFrame(measureTargets)
          }
        }
      }
    }

    const raf = requestAnimationFrame(measureVisible)
    const timers = [setTimeout(measureVisible, 160), setTimeout(measureVisible, 620)]
    const interval = setInterval(measureTargets, 1200)
    const onResize = () => {
      setCompact(window.innerWidth < COMPACT_W)
      measureTargets()
    }
    const onScroll = () => measureTargets()
    window.addEventListener('resize', onResize)
    window.addEventListener('scroll', onScroll, true)
    return () => {
      cancelAnimationFrame(raf)
      for (const t of timers) clearTimeout(t)
      clearInterval(interval)
      window.removeEventListener('resize', onResize)
      window.removeEventListener('scroll', onScroll, true)
      restoreGuideScroll()
    }
  }, [open, measureTargets, resetGuideScroll, restoreGuideScroll])

  /**
   * 把说明卡摆到目标附近，同时保证「卡片之间不重叠、不压住自己的目标」。
   *
   * 只用四个方向 + 贪心时，顶部搜索/缩放、底部终端/收起侧栏这种相邻目标
   * 会互相抢同一个位置，最后叠在一起。这里改成：
   *   1. 每个目标生成一组候选位（四边 + 错位 + 更远一档）；
   *   2. 按多种遍历顺序各排一遍，硬性拒绝卡片重叠/压住自己目标/压住工具条；
   *   3. 实在没有近位就做一次近邻网格搜索，放到最近空位；
   *   4. 从所有顺序里取总分最低、且没有卡片重叠的方案。
   * 卡片之间至少留 MIN_CARD_GAP，不再出现两张卡挤在一起。
   */
  const layoutCallouts = useCallback(() => {
    if (compact || targets.length === 0) { setCallouts([]); return }
    const vw = window.innerWidth
    const vh = window.innerHeight
    const toolbar = { x: vw / 2 - 230, y: 8, w: 460, h: 58 }
    const hint = { x: vw / 2 - 190, y: vh - 40, w: 380, h: 34 }
    const heights = new Map()
    for (const target of targets) {
      const cardEl = cardRefs.current.get(target.item.id)
      heights.set(target.item.id, Math.max(64, cardEl?.offsetHeight || 96))
    }

    // 候选位：四边 + 沿边错位 + 远一档；全部夹在窗口内
    const candidatesFor = (t, h) => {
      const out = []
      const add = (side, x, y) => {
        const rx = clamp(Math.round(x), EDGE, vw - CARD_W - EDGE)
        const ry = clamp(Math.round(y), EDGE, vh - h - EDGE)
        if (out.some(o => o.rect.x === rx && o.rect.y === ry)) return
        const rect = { x: rx, y: ry, w: CARD_W, h }
        const dist = Math.hypot(rect.x + CARD_W / 2 - (t.x + t.w / 2), rect.y + h / 2 - (t.y + t.h / 2))
        // 侧栏目标的卡片尽量往侧栏右侧放，别把整列导航压在卡片下面
        const sidebarOcc = t.x < 230 ? Math.max(0, 230 - rx) : 0
        out.push({
          side,
          rect,
          base: dist * 0.12 + (side === 'top' || side === 'bottom' ? 10 : 0) + sidebarOcc * 1.2,
        })
      }
      const right = t.x + t.w + CARD_GAP
      const left = t.x - CARD_GAP - CARD_W
      const top = t.y - h - CARD_GAP
      const bottom = t.y + t.h + CARD_GAP
      const cx = t.x + t.w / 2 - CARD_W / 2
      const cy = t.y + t.h / 2 - h / 2
      for (const dy of [0, -h * 0.55, h * 0.55, -h, h]) {
        add('right', right, cy + dy)
        add('left', left, cy + dy)
      }
      for (const dx of [0, -CARD_W * 0.5, CARD_W * 0.5, -CARD_W * 0.9, CARD_W * 0.9]) {
        add('bottom', cx + dx, bottom)
        add('top', cx + dx, top)
      }
      for (const extra of [56, 112]) {
        add('right', right + extra, cy)
        add('left', left - extra, cy)
        add('bottom', cx, bottom + extra)
        add('top', cx, top - extra)
      }
      return out
    }

    const obstacle = (r) => ({ x: r.x - MIN_CARD_GAP / 2, y: r.y - MIN_CARD_GAP / 2, w: r.w + MIN_CARD_GAP, h: r.h + MIN_CARD_GAP })
    // 小按钮（搜索框、缩放按钮、分隔条、侧栏按钮）尽量别盖；整块列表/详情栏
    // 这类大面板允许压到，否则卡片会被赶到离目标很远的地方。
    const isSmallTarget = (r) => r.w * r.h < 22000 || r.w < 40 || r.h < 40
    const targetPenalty = (rect, other) => overlapArea(rect, other.rect) * (isSmallTarget(other.rect) ? 30 : 0)
    const hardBlocked = (rect, t) => (
      overlapArea(rect, t) > 0 || overlapArea(rect, toolbar) > 0 || overlapArea(rect, hint) > 0
    )
    const sideOf = (rect, t) => {
      const dx = rect.x + rect.w / 2 - (t.x + t.w / 2)
      const dy = rect.y + rect.h / 2 - (t.y + t.h / 2)
      if (Math.abs(dx) >= Math.abs(dy)) return dx >= 0 ? 'right' : 'left'
      return dy >= 0 ? 'bottom' : 'top'
    }

    // 近位都被占时，围绕目标做网格搜索找最近空位；仍找不到就扫全屏
    const fallbackFor = (t, h, placed) => {
      const blocked = placed.map(obstacle)
      let best = null
      const tryAt = (x, y) => {
        const rx = clamp(x, EDGE, vw - CARD_W - EDGE)
        const ry = clamp(y, EDGE, vh - h - EDGE)
        const rect = { x: rx, y: ry, w: CARD_W, h }
        if (hardBlocked(rect, t)) return
        if (blocked.some(b => overlapArea(rect, b) > 0)) return
        let score = Math.hypot(rect.x + CARD_W / 2 - (t.x + t.w / 2), rect.y + h / 2 - (t.y + t.h / 2)) * 0.2
        if (t.x < 230) score += Math.max(0, 230 - rx) * 1.2
        for (const other of targets) {
          if (other === t) continue
          score += targetPenalty(rect, other)
        }
        if (!best || score < best.score) best = { side: sideOf(rect, t), rect, base: score, score }
      }
      const x0 = Math.max(EDGE, t.x - 360)
      const x1 = Math.min(vw - CARD_W - EDGE, t.x + t.w + 360)
      const y0 = Math.max(EDGE, t.y - 320)
      const y1 = Math.min(vh - h - EDGE, t.y + t.h + 320)
      for (let y = y0; y <= y1; y += 24) for (let x = x0; x <= x1; x += 24) tryAt(x, y)
      if (!best) {
        for (let y = EDGE; y <= vh - h - EDGE; y += 28) for (let x = EDGE; x <= vw - CARD_W - EDGE; x += 28) tryAt(x, y)
      }
      return best
    }

    const placeOrder = (order) => {
      const placed = []
      const chosen = new Map()
      let score = 0
      for (const target of order) {
        const t = target.rect
        const h = heights.get(target.item.id) || 96
        const blocked = placed.map(obstacle)
        let best = null
        for (const c of candidatesFor(t, h)) {
          if (hardBlocked(c.rect, t)) continue
          if (blocked.some(b => overlapArea(c.rect, b) > 0)) continue
          let s = c.base
          for (const other of targets) {
            if (other === target) continue
            s += targetPenalty(c.rect, other)
          }
          if (!best || s < best.score) best = { ...c, score: s }
        }
        if (!best) best = fallbackFor(t, h, placed)
        if (!best) {
          // 极端窗口下实在找不到空位：退而求其次，选压住卡片最少的近位
          for (const c of candidatesFor(t, h)) {
            if (hardBlocked(c.rect, t)) continue
            let ov = 0
            for (const p of placed) ov += overlapArea(c.rect, p)
            const s = c.base + ov * 20
            if (!best || s < best.score) best = { ...c, score: s }
          }
          score += 100000
        }
        if (!best) {
          const rect = { x: EDGE, y: EDGE, w: CARD_W, h }
          best = { side: 'right', rect, score: 0 }
          score += 100000
        }
        placed.push(best.rect)
        chosen.set(target.item.id, best)
        score += best.score || 0
      }
      // 整体评分：卡片之间绝不允许重叠；其它目标尽量不压
      for (let i = 0; i < placed.length; i++) {
        for (let j = i + 1; j < placed.length; j++) score += overlapArea(placed[i], placed[j]) * 100000
      }
      for (let i = 0; i < placed.length; i++) {
        const target = order[i]
        score += overlapArea(placed[i], target.rect) * 100000
        score += overlapArea(placed[i], toolbar) * 100000
        score += overlapArea(placed[i], hint) * 100000
        for (const other of targets) {
          if (other === target) continue
          score += targetPenalty(placed[i], other)
        }
      }
      return { chosen, score }
    }

    const orders = [
      targets,
      [...targets].reverse(),
      [...targets].sort((a, b) => a.rect.y - b.rect.y || a.rect.x - b.rect.x),
      [...targets].sort((a, b) => a.rect.x - b.rect.x || a.rect.y - b.rect.y),
      [...targets].sort((a, b) => (b.rect.w * b.rect.h) - (a.rect.w * a.rect.h)),
      [...targets].sort((a, b) => (b.rect.x + b.rect.w) - (a.rect.x + a.rect.w)),
      [...targets].sort((a, b) => (b.rect.y + b.rect.h) - (a.rect.y + a.rect.h)),
    ]
    let bestLayout = null
    for (const order of orders) {
      const result = placeOrder(order)
      if (!bestLayout || result.score < bestLayout.score) bestLayout = result
    }

    const next = []
    for (let i = 0; i < targets.length; i++) {
      const target = targets[i]
      const t = target.rect
      const c = bestLayout?.chosen.get(target.item.id)
      if (!c) continue
      const r = c.rect
      const side = c.side || sideOf(r, t)
      let sx, sy, ex, ey
      if (side === 'right') {
        sx = t.x + t.w + 2; sy = t.y + t.h / 2
        ex = r.x - 2; ey = r.y + r.h / 2
      } else if (side === 'left') {
        sx = t.x - 2; sy = t.y + t.h / 2
        ex = r.x + r.w + 2; ey = r.y + r.h / 2
      } else if (side === 'bottom') {
        sx = t.x + t.w / 2; sy = t.y + t.h + 2
        ex = r.x + r.w / 2; ey = r.y - 2
      } else {
        sx = t.x + t.w / 2; sy = t.y - 2
        ex = r.x + r.w / 2; ey = r.y + r.h + 2
      }
      const horizontal = side === 'right' || side === 'left'
      const c1 = horizontal
        ? { x: sx + (ex - sx) * 0.42, y: sy }
        : { x: sx, y: sy + (ey - sy) * 0.42 }
      const c2 = horizontal
        ? { x: ex - (ex - sx) * 0.34, y: ey }
        : { x: ex, y: ey - (ey - sy) * 0.34 }
      next.push({
        id: target.item.id,
        item: target.item,
        index: i,
        side,
        rect: r,
        d: `M ${sx} ${sy} C ${c1.x} ${c1.y}, ${c2.x} ${c2.y}, ${ex} ${ey}`,
        sx, sy, ex, ey,
      })
    }
    setCallouts(next)
  }, [compact, targets])

  useLayoutEffect(() => {
    if (open) layoutCallouts()
  }, [open, layoutCallouts])

  if (!open) return null

  return createPortal(
    <div
      ref={ov.overlayRef}
      {...ov.overlayProps}
      data-page-help
      className="page-help-root"
      onClick={onClose}
    >
      <div className="page-help-grid" aria-hidden="true" />

      {/* 挖空蒙版：白色整块 + 黑色目标矩形，黑色处透出页面 */}
      <svg className="page-help-mask-svg" aria-hidden="true">
        <defs>
          <mask id={maskId}>
            <rect width="100%" height="100%" fill="white" />
            {targets.map(t => (
              <rect
                key={t.item.id}
                x={Math.max(0, t.rect.x - 5)}
                y={Math.max(0, t.rect.y - 5)}
                width={t.rect.w + 10}
                height={t.rect.h + 10}
                rx="14"
                fill="black"
              />
            ))}
          </mask>
        </defs>
        <rect width="100%" height="100%" fill="rgba(3,5,12,0.74)" mask={`url(#${maskId})`} />
      </svg>

      {/* 目标圈 + 编号 */}
      {targets.map((t, i) => (
        <div
          key={t.item.id}
          data-help-ring={t.item.id}
          className="page-help-ring"
          style={{
            left: t.rect.x - 5,
            top: t.rect.y - 5,
            width: t.rect.w + 10,
            height: t.rect.h + 10,
            animationDelay: `${i * 50}ms`,
          }}
        >
          <span className="page-help-number" style={{ animationDelay: `${110 + i * 50}ms` }}>{i + 1}</span>
        </div>
      ))}

      {/* 短引导线：只连目标到它自己的说明卡 */}
      {!compact && callouts.length > 0 && (
        <svg className="page-help-lines" aria-hidden="true">
          {callouts.map((c, i) => (
            <g key={c.id}>
              <path
                className="page-help-line"
                d={c.d}
                pathLength="1"
                style={{ animationDelay: `${130 + i * 50}ms` }}
              />
              <circle className="page-help-line-dot" cx={c.sx} cy={c.sy} r="3.5" style={{ animationDelay: `${110 + i * 50}ms` }} />
              <circle className="page-help-line-dot" cx={c.ex} cy={c.ey} r="3" style={{ animationDelay: `${150 + i * 50}ms` }} />
            </g>
          ))}
        </svg>
      )}

      {/* 贴近目标的说明卡；未量好高度前先隐藏，避免闪一下错位 */}
      {!compact && targets.map((t, i) => {
        const c = callouts.find(x => x.id === t.item.id)
        return (
          <div
            key={t.item.id}
            ref={el => {
              if (el) cardRefs.current.set(t.item.id, el)
              else cardRefs.current.delete(t.item.id)
            }}
            data-help-card={t.item.id}
            className={`page-help-callout ${c ? 'is-ready' : ''}`}
            style={c
              ? { left: c.rect.x, top: c.rect.y, width: c.rect.w }
              : { left: 0, top: 0, width: CARD_W, visibility: 'hidden' }}
            onClick={e => e.stopPropagation()}
          >
            <span className="page-help-callout-num">{i + 1}</span>
            <h3 className="page-help-callout-title">{t.item.title}</h3>
            <p className="page-help-callout-text">{t.item.text}</p>
          </div>
        )
      })}

      {/* 顶部工具条：不再承载正文，只放页面标题 / 数量 / 关闭 */}
      <div className="page-help-toolbar" onClick={e => e.stopPropagation()}>
        <span className="page-help-kicker"><Sparkles className="w-3 h-3" aria-hidden="true" />操作指南</span>
        <strong className="page-help-toolbar-title">{page.title}</strong>
        <span className="page-help-count">{targets.length} 个交互点</span>
        <button
          type="button"
          onClick={onClose}
          aria-label="关闭页面帮助"
          className="page-help-close"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      {/* 窄窗口：退化为底部列表，隐藏引导线 */}
      {compact && (
        <aside className="page-help-panel is-compact" onClick={e => e.stopPropagation()}>
          <div className="page-help-rows">
            {targets.length === 0 ? (
              <p className="page-help-empty">当前页面暂时没有可标注的隐藏操作，先记住侧栏的四个入口吧。</p>
            ) : targets.map((t, i) => (
              <div key={t.item.id} className="page-help-row" style={{ animationDelay: `${60 + i * 45}ms` }}>
                <span className="page-help-row-num">{i + 1}</span>
                <div className="min-w-0">
                  <h3 className="page-help-row-title">{t.item.title}</h3>
                  <p className="page-help-row-text">{t.item.text}</p>
                </div>
              </div>
            ))}
          </div>
        </aside>
      )}

      {!compact && (
        <div className="page-help-hint" onClick={e => e.stopPropagation()}>
          点击空白处或按 Esc 关闭
        </div>
      )}
    </div>,
    document.body,
  )
}
