// ═════════════════════════════════════════════════════════════════
// SearchHighlightHost.jsx — 全局搜索点「内容命中」结果后的正文定位层
//
// 流程：GlobalSearch 写入 pending（query + route）→ 目标页/阅读器挂载 →
// 本组件在可见正文里找匹配串 → CSS Custom Highlight API 高亮所有命中 →
// 滚到第一处并在它周围画一个金色取景框。
//
// 几个关键口径：
//   · 只搜「目标区域」：有阅读器正文时只搜阅读器；两栏详情页只搜右侧详情栏；
//     其余搜 main 里的当前页。不会把侧栏/搜索结果面板的文字当成正文。
//   · 文本按「最近块级祖先」分组拼接，能命中被 ColoredText 拆成多个 span 的句子。
//   · 内容可能晚到（角色故事折叠、书籍阅读器异步开）→ 重试 + MutationObserver；
//     仅在找不到时展开带 data-search-expandable 的折叠块。
//   · 高亮用 CSS.highlights，不改 DOM；取景框是 pointer-events:none 的 portal，
//     滚动时用 rAF 跟随；目标滚出可视区时只隐藏取景框，不取消高亮。
//   · 右下角固定一个「搜索命中 · N 处 ×」标记，× 主动清除；路由切换或目标
//     节点被卸载（关阅读器/切详情栏）时自动清除。
// ═════════════════════════════════════════════════════════════════
import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useLocation } from 'react-router-dom'
import {
  clearSearchHighlight, extractHighlightNeedles, getSearchHighlight,
  routeMatchesHighlight, useSearchHighlightPending,
} from '../utils/searchHighlight.mjs'

const HIGHLIGHT_NAME = 'silvermoon-search'
const MAX_RANGES = 240
const MAX_ATTEMPTS = 70

const IGNORE_SELECTOR = [
  '[data-search-hit-badge]',
  '[data-search-hit-frame]',
  '[data-search-panel]',
  '[data-search-highlight-ignore]',
  'aside', 'nav', 'button',
  'script', 'style', 'noscript', 'textarea', 'select',
].join(',')

const isVisible = (el) => {
  if (!el || !el.isConnected) return false
  if (el.getClientRects().length === 0) return false
  try { return getComputedStyle(el).visibility !== 'hidden' } catch (_) { return false }
}

const displayCache = new WeakMap()
function displayOf(el) {
  if (displayCache.has(el)) return displayCache.get(el)
  let value = 'block'
  try { value = getComputedStyle(el).display } catch (_) {}
  displayCache.set(el, value)
  return value
}

/** 找到包含这段文字的最小块级祖先；用于把 inline span 拼回完整段落 */
function nearestBlock(el, root) {
  let cur = el
  while (cur && cur !== root) {
    const display = displayOf(cur)
    if (display !== 'inline' && display !== 'contents') return cur
    cur = cur.parentElement
  }
  return root
}

function getReaderScopes() {
  return [...document.querySelectorAll('[data-search-highlight-scope]')].filter(isVisible)
}

/**
 * 旅记正文结果会带 locateId（quest-step-… / quest-block-…）：
 * 只在这一个步骤 / 任务块里找，避免同章其他段落先命中、把用户带到错误位置。
 */
function getAnchorRoot(itemId) {
  if (typeof itemId !== 'string' || !itemId.startsWith('quest-')) return null
  const node = document.getElementById(itemId)
  return node && isVisible(node) ? node : null
}

/** 当前应该高亮的区域：正文锚点 > 阅读器正文 > 两栏详情 > 当前路由页 */
function collectRoots() {
  const scopes = getReaderScopes()
  if (scopes.length > 0) return scopes
  const detail = document.querySelector('main [data-detail-id]:not([data-detail-id=""])')
  if (detail && isVisible(detail)) return [detail]
  const host = document.querySelector('main [data-page-host]')
  return host && isVisible(host) ? [host] : []
}

function walkTextGroups(roots) {
  const groups = new Map()
  const order = []
  const seen = new Set()
  for (const root of roots) {
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
    let node
    while ((node = walker.nextNode())) {
      if (!node.nodeValue || seen.has(node)) continue
      const parent = node.parentElement
      if (!parent) continue
      if (parent.closest(IGNORE_SELECTOR) || parent.closest('[aria-hidden="true"]')) continue
      if (!isVisible(parent)) continue
      seen.add(node)
      const block = nearestBlock(parent, root)
      let group = groups.get(block)
      if (!group) {
        group = { block, nodes: [] }
        groups.set(block, group)
        order.push(group)
      }
      group.nodes.push(node)
    }
  }
  return order
}

function buildGroup(group) {
  if (group.text != null) return group
  const segments = []
  let text = ''
  for (const node of group.nodes) {
    segments.push({ node, start: text.length, end: text.length + node.nodeValue.length })
    text += node.nodeValue
  }
  group.text = text
  group.lower = text.toLowerCase()
  group.segments = segments
  return group
}

function rangeFromOffset(group, start, end) {
  const { segments } = group
  let startSeg = null
  let endSeg = null
  for (const seg of segments) {
    if (!startSeg && start >= seg.start && start <= seg.end) startSeg = seg
    if (end >= seg.start && end <= seg.end) { endSeg = seg; break }
  }
  if (!startSeg || !endSeg) return null
  const range = document.createRange()
  try {
    range.setStart(startSeg.node, Math.max(0, Math.min(startSeg.node.nodeValue.length, start - startSeg.start)))
    range.setEnd(endSeg.node, Math.max(0, Math.min(endSeg.node.nodeValue.length, end - endSeg.start)))
  } catch (_) {
    return null
  }
  return range
}

function findMatchesIn(groups, needles) {
  const found = []
  const intervals = new Map()
  for (const group of groups) {
    buildGroup(group)
    const ranges = []
    for (const needle of needles) {
      if (!needle) continue
      let from = 0
      while (ranges.length < MAX_RANGES) {
        const idx = group.lower.indexOf(needle, from)
        if (idx < 0) break
        ranges.push([idx, idx + needle.length])
        from = idx + Math.max(1, needle.length)
      }
    }
    if (ranges.length === 0) continue
    ranges.sort((a, b) => a[0] - b[0] || b[1] - a[1])
    const kept = []
    for (const [start, end] of ranges) {
      if (kept.length > 0 && start < kept[kept.length - 1][1]) continue
      kept.push([start, end])
    }
    intervals.set(group, kept)
  }
  for (const group of groups) {
    const kept = intervals.get(group)
    if (!kept) continue
    for (const [start, end] of kept) {
      const range = rangeFromOffset(group, start, end)
      if (!range) continue
      found.push({ range, block: group.block })
      if (found.length >= MAX_RANGES) return found
    }
  }
  return found
}


/** 找到真正的滚动父级（阅读器正文 / 两栏详情栏 / main） */
function findScrollParent(el) {
  let cur = el?.parentElement
  while (cur && cur !== document.body && cur !== document.documentElement) {
    let style = null
    try { style = getComputedStyle(cur) } catch (_) {}
    if (style && /(auto|scroll|overlay)/.test(style.overflowY) && cur.scrollHeight > cur.clientHeight + 1) {
      return cur
    }
    cur = cur.parentElement
  }
  return document.scrollingElement || document.documentElement
}

/**
 * 用滚动容器自身的 scrollTop 计算居中位置，而不是 element.scrollIntoView。
 * 日历/阅读器这种带 transform / 多级 overflow 的布局里，scrollIntoView 在
 * 某些 Chromium 版本会把「居中」算成向下滚一大段；这里显式计算更稳。
 */
function rangeOutOfView(range) {
  try {
    const el = range.startContainer.parentElement
    if (!el) return true
    const scroller = findScrollParent(el)
    const docScroll = scroller === document.scrollingElement || scroller === document.documentElement
    const scrollerRect = docScroll ? { top: 0, bottom: window.innerHeight } : scroller.getBoundingClientRect()
    const rect = range.getBoundingClientRect()
    return rect.bottom < scrollerRect.top + 4 || rect.top > scrollerRect.bottom - 4
  } catch (_) {
    return false
  }
}

function scrollRangeIntoView(range, { instant = false } = {}) {
  const el = range.startContainer.parentElement
  if (!el) return
  const scroller = findScrollParent(el)
  const rect = range.getBoundingClientRect()
  if (!rect || rect.width <= 0 || rect.height <= 0) return
  const docScroll = scroller === document.scrollingElement || scroller === document.documentElement
  const scrollerRect = docScroll ? { top: 0 } : scroller.getBoundingClientRect()
  const current = docScroll ? (window.scrollY || 0) : scroller.scrollTop
  const viewportH = docScroll ? window.innerHeight : scroller.clientHeight
  const delta = (rect.top - scrollerRect.top) - Math.max(0, (viewportH - rect.height) / 2)
  const top = Math.max(0, current + delta)
  // 大跨度（阅读器刚挂载 / 正文重排把目标顶飞）不要做平滑滚动：几十屏的
  // smooth scroll 会让标记在空中飘一两秒，用户看起来就是"没定位"。直接落位，
  // 之后的小幅校正再用平滑。
  const useInstant = instant || Math.abs(delta) > viewportH * 1.2
  try {
    scroller.scrollTo({ top, behavior: useInstant ? 'auto' : 'smooth' })
  } catch (_) {
    try { scroller.scrollTop = top } catch (_) {}
  }
}

function setCssHighlight(ranges) {
  try {
    if (typeof CSS === 'undefined' || !CSS.highlights || typeof Highlight !== 'function') return
    CSS.highlights.set(HIGHLIGHT_NAME, new Highlight(...ranges))
  } catch (_) {}
}

function clearCssHighlight() {
  try { CSS?.highlights?.delete(HIGHLIGHT_NAME) } catch (_) {}
}

function expandCollapsedSections() {
  const nodes = [...document.querySelectorAll('main [data-search-expandable][data-collapsed="1"]')]
    .filter(isVisible)
  for (const node of nodes.slice(0, 12)) {
    try { node.click() } catch (_) {}
  }
  return nodes.length
}

export default function SearchHighlightHost() {
  const pending = useSearchHighlightPending()
  const location = useLocation()
  const locationRef = useRef(location.pathname)
  locationRef.current = location.pathname
  // 只有「有没有命中 / 命中几处」走 state；取景框的坐标每帧直接写 DOM。
  // 走 state 时 React 渲染要晚一两帧，滚动起来框会明显追不上文字。
  const [hitActive, setHitActive] = useState(false)
  const [hitCount, setHitCount] = useState(0)
  const frameRef = useRef(null)
  const clipRef = useRef(null)
  const cleanupRef = useRef(null)
  const dismissRef = useRef(null)

  useEffect(() => {
    // 切换路由 / 新一次搜索：先清掉上一次的金框与 CSS 高亮
    if (cleanupRef.current) {
      try { cleanupRef.current() } catch (_) {}
      cleanupRef.current = null
    }
    clearCssHighlight()
    setHitActive(false)

    if (!pending || !pending.query) return undefined
    if (!routeMatchesHighlight(pending.route, location.pathname)) {
      // 页面已经切走：立即不画，450ms 后仍不在目标路由就清掉 pending，
      // 避免用户切回来时旧标记又被重新挂上。延迟是为了让「先 set 高亮、
      // 紧接着 navigate」这一拍不被误清。
      const token = pending.token
      const expected = pending.route
      const timerId = setTimeout(() => {
        if (routeMatchesHighlight(expected, locationRef.current)) return
        const cur = getSearchHighlight()
        if (cur && cur.token === token) clearSearchHighlight()
      }, 450)
      return () => clearTimeout(timerId)
    }
    const { primary, fallback } = extractHighlightNeedles(pending.query)
    if (primary.length === 0 && fallback.length === 0) return undefined

    const startedAt = Date.now()
    let cancelled = false
    let applied = false
    let expandTried = false
    let attempts = 0
    let timer = null
    let aliveTimer = null
    let recenterTimers = []
    let raf = null
    let frameRaf = null
    let firstRange = null
    let firstBlock = null
    let observer = null
    let targetObserver = null

    // 取景框跟随滚动有两条路：
    //  1) ScrollTimeline（首选）：把框挂在一个固定在滚动容器可视区、overflow:hidden 的
    //     夹层里，用滚动时间线驱动 transform —— 位置由合成器按滚动进度算，和正文
    //     完全同一帧，滚动时主线程一帧 JS 都不用跑。
    //  2) 兜底：每帧读 Range 的 rect 直接写 transform（不走 React state）。
    // 旧的 setState 方案要等 React 提交渲染，框永远慢一两帧，快速滚动时看得最明显。
    const CAN_TIMELINE = typeof ScrollTimeline === 'function'
    let paint = null
    let scrollerEl = null
    let followAnim = null
    let followSig = ''
    const scrollerNow = () => {
      if (scrollerEl && scrollerEl.isConnected) return scrollerEl
      scrollerEl = findScrollParent(firstRange?.startContainer?.parentElement)
      return scrollerEl
    }
    const cancelFollow = () => {
      if (followAnim) {
        // 取消后元素会掉回基础样式（夹层左上角）；先藏起来，等下一帧重新落位，
        // 否则重新定位时会闪一下角上的金框。
        try { followAnim.cancel() } catch (_) {}
        if (frameRef.current) frameRef.current.style.visibility = 'hidden'
      }
      followAnim = null
      followSig = ''
    }
    const hideFrame = () => {
      paint = { visible: false }
      const el = frameRef.current
      const clip = clipRef.current
      if (el) el.style.visibility = 'hidden'
      if (clip) clip.style.display = 'none'
      // 时间线的「签名」也要清掉：否则下一次 updateFrameTimeline 会因为签名没变
      // 直接 return，框就一直停在隐藏状态。
      cancelFollow()
    }

    const updateFrameFixed = () => {
      const el = frameRef.current
      // portal 刚挂上 / React 还没提交这一帧：下一帧再画，别丢掉落位。
      if (!el) { scheduleFrame(); return }
      const rect = firstRange.getBoundingClientRect()
      if (!rect) return
      const scroller = scrollerNow()
      const docScroll = scroller === document.scrollingElement || scroller === document.documentElement
      const scrollerRect = docScroll
        ? { top: 0, bottom: window.innerHeight, left: 0, right: window.innerWidth }
        : scroller.getBoundingClientRect()
      const visible = rect.width > 0 && rect.height > 0
        && rect.bottom > 0 && rect.top < window.innerHeight
        && rect.right > 0 && rect.left < window.innerWidth
        && rect.bottom > scrollerRect.top + 2 && rect.top < scrollerRect.bottom - 2
        && rect.right > scrollerRect.left + 2 && rect.left < scrollerRect.right - 2
      if (!visible) { hideFrame(); return }
      const clip = clipRef.current
      if (clip) {
        clip.style.display = 'block'
        clip.style.left = '0px'
        clip.style.top = '0px'
        clip.style.width = '0px'
        clip.style.height = '0px'
        clip.style.overflow = 'visible'
      }
      el.style.position = 'fixed'
      const top = Math.max(2, rect.top - 4)
      const left = Math.max(2, rect.left - 4)
      const width = rect.width + 8
      const height = rect.height + 8
      // 位置没变就不写样式：避免每帧把同一套 transform 再刷一遍。
      if (paint && paint.visible && paint.top === top && paint.left === left
        && paint.width === width && paint.height === height) return
      paint = { visible: true, top, left, width, height }
      el.style.visibility = 'visible'
      el.style.width = `${width}px`
      el.style.height = `${height}px`
      el.style.transform = `translate3d(${left}px, ${top}px, 0)`
    }

    // 滚动时间线：框的 transform 从「scrollTop=0 时的位置」线性走到「滚到底时的位置」，
    // 进度由滚动进度决定，合成器负责，滚动中不产生任何 JS 布局读取。
    const updateFrameTimeline = () => {
      const el = frameRef.current
      const clip = clipRef.current
      if (!el || !clip) { scheduleFrame(); return }
      const rect = firstRange.getBoundingClientRect()
      if (!rect || rect.width <= 0 || rect.height <= 0) { hideFrame(); return }
      const scroller = scrollerNow()
      const docScroll = scroller === document.scrollingElement || scroller === document.documentElement
      const source = docScroll ? document.documentElement : scroller
      const sRect = docScroll
        ? { top: 0, left: 0, width: window.innerWidth, height: window.innerHeight }
        : source.getBoundingClientRect()
      const scrollTop = docScroll ? (window.scrollY || 0) : source.scrollTop
      const maxScroll = Math.max(0,
        (docScroll ? document.documentElement.scrollHeight : source.scrollHeight)
        - (docScroll ? window.innerHeight : source.clientHeight))
      const left = rect.left - sRect.left
      const topAtZero = rect.top - sRect.top + scrollTop
      const width = rect.width + 8
      const height = rect.height + 8
      const sig = [Math.round(left), Math.round(topAtZero), Math.round(maxScroll),
        Math.round(sRect.top), Math.round(sRect.left), Math.round(sRect.width), Math.round(sRect.height),
        Math.round(width), Math.round(height)].join(',')
      if (sig === followSig && followAnim) return
      // 夹层固定在滚动容器可视区，框滚出这条可视区就被裁掉（与「滚出视口只隐藏」一致）。
      clip.style.display = 'block'
      clip.style.left = `${Math.round(sRect.left)}px`
      clip.style.top = `${Math.round(sRect.top)}px`
      clip.style.width = `${Math.round(sRect.width)}px`
      clip.style.height = `${Math.round(sRect.height)}px`
      clip.style.overflow = 'hidden'
      el.style.position = 'absolute'
      el.style.marginLeft = '-4px'
      el.style.marginTop = '-4px'
      el.style.width = `${width}px`
      el.style.height = `${height}px`
      // 先取消旧的跟随动画（它会顺手把框藏起来），再挂新动画，最后才显示，
      // 否则重定位时会停在「有动画但 visibility:hidden」的状态。
      cancelFollow()
      followSig = sig
      try {
        followAnim = el.animate([
          { transform: `translate3d(${left}px, ${topAtZero}px, 0)` },
          { transform: `translate3d(${left}px, ${topAtZero - maxScroll}px, 0)` },
        ], {
          timeline: new ScrollTimeline({ source, axis: 'block', fill: 'both' }),
          fill: 'both',
          easing: 'linear',
        })
      } catch (_) {
        followAnim = null
        followSig = ''
        updateFrameFixed()
        return
      }
      el.style.visibility = 'visible'
      paint = { visible: true }
    }

    const updateFrame = () => {
      if (cancelled || !firstRange) return
      if (CAN_TIMELINE) updateFrameTimeline()
      else updateFrameFixed()
    }

    const scheduleFrame = () => {
      if (raf != null) return
      raf = requestAnimationFrame(() => {
        raf = null
        updateFrame()
      })
    }

    // 只停「跟随/轮询」这一套：重新落位（阅读器打开）时要复用同一套闭包变量，
    // 所以不能像 stop() 那样把 cancelled 也置上。
    const stopTracking = () => {
      if (timer) { clearTimeout(timer); timer = null }
      if (aliveTimer) { clearInterval(aliveTimer); aliveTimer = null }
      for (const t of recenterTimers) clearTimeout(t)
      recenterTimers = []
      if (raf != null) { cancelAnimationFrame(raf); raf = null }
      if (frameRaf != null) { cancelAnimationFrame(frameRaf); frameRaf = null }
      observer?.disconnect()
      targetObserver?.disconnect()
      document.removeEventListener('scroll', scheduleFrame, true)
      window.removeEventListener('resize', scheduleFrame)
    }

    const stop = () => {
      cancelled = true
      stopTracking()
      cancelFollow()
      hideFrame()
      clearCssHighlight()
      dismissRef.current = null
    }
    cleanupRef.current = () => {
      stop()
      setHitActive(false)
    }

    let drop = null
    const apply = (found) => {
      // 重新落位（详情栏 → 阅读器）时先把上一轮的跟随定时器/监听停掉，
      // 否则两套 rAF 与 scroll 监听会同时往取景框里写坐标。
      stopTracking()
      applied = true
      firstRange = found[0].range
      firstBlock = found[0].block
      scrollerEl = null
      paint = null
      followSig = ''
      setHitActive(true)
      setHitCount(found.length)
      setCssHighlight(found.map(f => f.range))
      // 先直接落位：阅读器/详情栏刚挂载时正文宽度可能还没定，先量到的位置
      // 往往偏差很大，平滑滚动会把标记拖在空中飘一两秒。
      scrollRangeIntoView(firstRange, { instant: true })
      // 滚动时间线模式下滚动由合成器驱动，不需要 scroll 监听；只有兜底绘制
      // 才靠滚动事件重画。
      if (!CAN_TIMELINE) document.addEventListener('scroll', scheduleFrame, { capture: true, passive: true })
      window.addEventListener('resize', scheduleFrame)
      drop = () => {
        // 手动/目标消失清除：清 store + CSS range + 取景框/标记，停掉所有跟随定时器
        clearSearchHighlight()
        clearCssHighlight()
        paint = null
        setHitActive(false)
        cleanupRef.current?.()
        cleanupRef.current = null
      }
      dismissRef.current = drop
      // 先给一帧，再画框；平滑滚动期间靠 scroll 监听跟随
      requestAnimationFrame(updateFrame)
      setTimeout(updateFrame, 220)
      // 阅读器里的图片 / 懒加载内容会在挂载后继续撑高布局；同时部分
      // Chromium 版本对 nested scroll 的 scroll 捕获不稳定。命中后 3.2 秒内
      // 每帧按 Range 的真实 rect 重画取景框（位置没变就跳过写样式），
      // 并在布局稳定前后校正滚动，保证最后框和文字重合。
      const trackStart = Date.now()
      let lastLayoutCheck = 0
      let wasVisible = false
      const track = () => {
        if (cancelled) return
        updateFrame()
        const now = Date.now()
        // 正文宽度/图片懒加载会让命中块在挂载后继续位移。目标第一次进入
        // 可视区之前，按 180ms 的节奏检查并直接落位；一旦可见就不再抢用户的
        // 滚动手势（后面 4 个 recenterTimers 只做兜底）。
        if (now - trackStart < 3200 && now - lastLayoutCheck >= 180) {
          lastLayoutCheck = now
          if (!rangeOutOfView(firstRange)) {
            wasVisible = true
          } else if (!wasVisible) {
            scrollRangeIntoView(firstRange, { instant: true })
            scheduleFrame()
          }
        }
        if (now - trackStart < 3200) frameRaf = requestAnimationFrame(track)
      }
      frameRaf = requestAnimationFrame(track)
      for (const delay of [320, 760, 1500, 2600]) {
        recenterTimers.push(setTimeout(() => {
          if (cancelled) return
          if (rangeOutOfView(firstRange)) scrollRangeIntoView(firstRange)
          scheduleFrame()
        }, delay))
      }
      // 目标节点被卸载（关阅读器 / 切详情 / 换路由）时立刻清掉，避免
      // 「内容没了，金色标记还挂在半空」。滚动出视口只是隐藏取景框，不触发清除。
      const targetLost = () => {
        if (cancelled) return true
        // 不能只看 Range.startContainer：DOM 被拔掉时 Chromium 可能把 Range
        // 重锚到仍连接的祖先/邻近节点，导致 isConnected 仍为 true、标记留在
        // 已经不在的正文位置。块级元素引用在 apply 时固定，节点被卸载即失效。
        if (!firstBlock?.isConnected) return true
        if (firstBlock.getClientRects().length === 0) return true
        const node = firstRange?.startContainer
        const parent = node?.parentElement
        return !node?.isConnected || !parent || parent.getClientRects().length === 0
      }
      // 阅读器（书籍卷 / 角色故事 / 旅记正文）打开时会整块换掉正文区域。命中原先
      // 画在详情栏上时，把标记搬进阅读器；阅读器里没有这个词就直接清掉 —— 否则
      // 会出现「已经翻到正文，旧位置还挂着金框」的残影。
      const relocateIntoScopes = () => {
        if (cancelled) return
        const scopes = getReaderScopes()
        if (scopes.length === 0) return
        if (firstBlock && scopes.some(scope => scope.contains(firstBlock))) return
        const groups = walkTextGroups(scopes)
        let found = primary.length > 0 ? findMatchesIn(groups, primary) : []
        if (found.length === 0 && fallback.length > 0) found = findMatchesIn(groups, fallback)
        if (found.length > 0) apply(found)
        else drop()
      }
      aliveTimer = setInterval(() => {
        if (targetLost()) {
          drop()
          return
        }
        relocateIntoScopes()
        // 正文高度会随图片 / 懒加载内容变化，滚动时间线的终点要跟着重算。
        if (CAN_TIMELINE) scheduleFrame()
      }, 450)
      // 关闭阅读器 / 切详情栏时节点会被 React 拔出；MutationObserver 比轮询更
      // 及时，确保内容消失后标记不会留在半空。
      targetObserver = new MutationObserver(() => {
        if (cancelled) return
        if (targetLost()) {
          drop()
          return
        }
        relocateIntoScopes()
      })
      try {
        targetObserver.observe(document.body, { childList: true, subtree: true })
      } catch (_) {}
    }

    const attempt = () => {
      if (cancelled || applied) return
      attempts += 1
      // 书籍正文只在 Reader 里；详情栏只显示卷标题/简介。内容命中后先给
      // 书籍详情一点时间自动打开命中卷的 Reader，避免把标记画在卷栏简介上。
      // 650ms 足够本地 SQLite 读出卷并挂载 Reader；以前等 2.2s 会让用户
      // 明显感觉「跳过去以后先顿一下」。
      const readerScopes = getReaderScopes()
      const bookGrace = pending.category === 'books' ? 650 : 0
      if (readerScopes.length === 0 && bookGrace > 0 && Date.now() - startedAt < bookGrace) {
        if (attempts < MAX_ATTEMPTS) timer = setTimeout(attempt, 60)
        return
      }
      const wantsAnchor = typeof pending.itemId === 'string' && pending.itemId.startsWith('quest-')
      const anchorRoot = getAnchorRoot(pending.itemId)
      // 旅记正文结果必须等目标步骤 / 任务块挂载后再找；等待期间不能退回全页，
      // 否则同一句话出现在别的步骤时会在错误位置落框并提前结束。
      if (wantsAnchor && !anchorRoot) {
        if (attempts < MAX_ATTEMPTS) timer = setTimeout(attempt, attempts < 10 ? 55 : 160)
        return
      }
      const roots = anchorRoot ? [anchorRoot] : (readerScopes.length > 0 ? readerScopes : collectRoots())
      if (roots.length > 0) {
        const groups = walkTextGroups(roots)
        let found = primary.length > 0 ? findMatchesIn(groups, primary) : []
        if (found.length === 0 && fallback.length > 0) {
          found = findMatchesIn(groups, fallback)
        }
        if (found.length > 0) {
          apply(found)
          return
        }
        // 正文可能在折叠块里：只在没找到时展开一次，再给 React 一帧
        if (!expandTried && attempts >= 3) {
          expandTried = true
          if (expandCollapsedSections() > 0) {
            timer = setTimeout(attempt, 80)
            return
          }
        }
      }
      if (attempts < MAX_ATTEMPTS) {
        // 前 10 次用短间隔，页面/数据一出现就立刻落位；之后退回 160ms 省 CPU。
        timer = setTimeout(attempt, attempts < 10 ? 55 : 160)
      }
    }

    // 晚挂载的阅读器 / 异步卷内容：DOM 变化后补一次尝试。短延迟让目标
    // 内容一渲染出来就滚动过去，而不是固定等 180ms。
    observer = new MutationObserver(() => {
      if (cancelled || applied) return
      if (timer) clearTimeout(timer)
      timer = setTimeout(attempt, 50)
    })
    try {
      observer.observe(document.body, { childList: true, subtree: true, characterData: true })
    } catch (_) {}

    // 页面路由已经切过去，第一帧就开始找；不要再固定等 120ms。
    timer = setTimeout(attempt, 0)
    return () => {
      stop()
      cleanupRef.current = null
      setHitActive(false)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pending?.token, location.key])

  if (!hitActive) return null
  return createPortal(
    <>
      {/* 取景框常驻、靠 visibility 开关；位置要么由滚动时间线（合成器）驱动，
          要么由 updateFrame 直接写 DOM。React 只在「有没有命中」变化时重渲染。
          clip 层固定在滚动容器可视区：时间线模式下用 overflow:hidden 把滚出
          可视区的框裁掉，兜底模式则撑满视口、不裁剪。 */}
      <div
        ref={clipRef}
        data-search-hit-clip
        style={{
          position: 'fixed', left: 0, top: 0, width: 0, height: 0,
          overflow: 'visible', pointerEvents: 'none', zIndex: 400, display: 'none',
        }}
      >
        <div
          ref={frameRef}
          data-search-hit-frame
          className="search-hit-frame"
          style={{ visibility: 'hidden' }}
        />
      </div>
      <div
        data-search-hit-badge
        className="fixed bottom-16 right-5 z-[401] flex items-center gap-1.5 pl-2.5 pr-1 py-1
          rounded-lg border border-amber-400/40 bg-surface-900/95 text-[11px] text-amber-100
          shadow-lg backdrop-blur-md"
      >
        <span className="tabular-nums whitespace-nowrap">
          搜索命中{hitCount > 1 ? ` · ${hitCount} 处` : ''}
        </span>
        <button
          type="button"
          onClick={() => dismissRef.current?.()}
          aria-label="清除搜索高亮"
          title="清除搜索高亮"
          className="w-5 h-5 flex items-center justify-center rounded text-[14px] leading-none
            text-amber-200/80 hover:text-white hover:bg-amber-400/15 transition-colors"
        >
          ×
        </button>
      </div>
    </>,
    document.body,
  )
}
