import { useEffect, useLayoutEffect, useRef, useState } from 'react'

/**
 * 容器宽度 → 「列数」CSS 变量，且必须当帧生效
 *
 * ── 为什么 ──────────────────────────────────────────────────────────────
 * 画廊网格的列数要按容器宽度算，但「列表 + 详情栏」布局里容器宽度会突变：
 * 进入板块时详情栏打开，左列瞬间从整宽被挤到半宽。此时若按 React state 里的宽度
 * 渲染列数，会慢一帧 —— ResizeObserver 回调里 setState 触发的重渲染实测在下一帧
 * 才生效，于是那一帧里列数还是旧的（格子被压扁），下一帧才跳回正常列数，
 * 用户看到的就是「打开武器/背包/圣遗物/食物/书籍时界面闪一下」。
 *
 * ── 怎么解决 ────────────────────────────────────────────────────────────
 * ResizeObserver 回调跑在 layout 之后、paint 之前。因此在回调里**直接**把算好的列数
 * 写进 CSS 变量，同一次样式重算里 `var()` 就已经是新的，抢在该帧 paint 之前生效。
 * 网格写成 `grid-template-columns: repeat(var(--el-cols, 4), minmax(0, 1fr))`。
 *
 * ⚠️ 变量里放的是「列数」（repeat 的次数），不是像素宽度：
 *      repeat(var(--el-cols, 7), …)   ✅
 *      repeat(var(--list-w, 7), …)    ❌ 变量若是 647 就变成 647 条 0 宽轨道
 *
 * ⚠️ 变量名区分作用域：同一页面里可能同时有多个使用者（详情栏里的 AutoGrid 就嵌在
 * SplitDetail 的 --list-cols 子树里），共用一个名字会互相覆盖。
 */
export const LIST_COLS_VAR = '--list-cols'
export const EL_COLS_VAR = '--el-cols'

/**
 * measureContentWidth(el) — 元素的内容盒宽度
 *
 * 单独导出是给「拖拽时也要按同一套口径算」的场景用的：拖拽用 border box 宽度
 * 解算、渲染用内容盒宽度解算，两者会差出一个 padding，表现为拖到边上还差一截。
 */
export function measureContentWidth(el) {
  if (!el) return 0
  const cs = typeof getComputedStyle === 'function' ? getComputedStyle(el) : null
  const pad = cs ? (parseFloat(cs.paddingLeft) || 0) + (parseFloat(cs.paddingRight) || 0) : 0
  return Math.max(0, (el.clientWidth || el.getBoundingClientRect().width || 0) - pad)
}

/**
 * columnsForWidth(w, { min, gap, max }) — 按「每格不小于 min 像素」算列数
 *
 * 图标过小的根因是列数固定而容器变窄；这里让列数跟着容器走，
 * 于是任何窗口宽度下每格都保持在 min 以上。
 */
export function columnsForWidth(w, { min = 52, gap = 4, max = 11, minCols = 2 } = {}) {
  if (!w) return minCols
  const cols = Math.floor((w + gap) / (min + gap))
  return Math.max(minCols, Math.min(max, cols))
}

/** 把列数写进 CSS 变量（值没变就不动 DOM，避免每帧写样式） */
function writeColsVar(el, cols, varName) {
  const next = String(cols)
  if (el.style.getPropertyValue(varName) === next) return
  el.style.setProperty(varName, next)
}

/** 观测某个元素，宽度一变「当帧」就把列数写进它的 CSS 变量 */
function observeCols(el, opts, onWidth) {
  const apply = () => {
    const w = measureContentWidth(el)
    writeColsVar(el, columnsForWidth(w, opts), opts.varName)
    if (onWidth) onWidth(w)
  }
  apply()
  if (typeof ResizeObserver === 'undefined') {
    window.addEventListener('resize', apply)
    return { disconnect: () => window.removeEventListener('resize', apply) }
  }
  const ro = new ResizeObserver(apply)
  ro.observe(el)
  return ro
}

/**
 * useElementColumns(opts, fallback) — 观测元素自身宽度，并把列数写回它自己
 *
 * 用法（网格容器 = 被观测容器）：
 *   const [ref, cols] = useElementColumns({ min: 150, gap: 8, max: 10, minCols: 2 })
 *   <div ref={ref} style={{ display: 'grid', gridTemplateColumns: gridCols(cols, opts) }}>
 *
 * @returns {[React.RefObject, number]} 列数（JS 侧用；CSS 侧由变量保证当帧生效）
 */
export function useElementColumns({
  min = 150, gap = 8, max = 10, minCols = 1, fallback = 0, varName = EL_COLS_VAR,
} = {}) {
  const ref = useRef(null)
  const [cols, setCols] = useState(() => columnsForWidth(fallback, { min, gap, max, minCols }))
  const optsRef = useRef(null)
  optsRef.current = { min, gap, max, minCols, varName }

  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return undefined
    // ⚠️ 清理函数必须「调用」disconnect：写成 `return ro.disconnect` 会把方法本身
    // 当成清理函数返回，React 之后拿它当 this=undefined 调用 → Illegal invocation
    const ro = observeCols(el, optsRef.current, w => {
      const next = columnsForWidth(w, optsRef.current)
      setCols(prev => (prev === next ? prev : next))
    })
    return () => ro.disconnect()
  })

  return [ref, cols]
}

/**
 * useElementWidth() — 只观测宽度（不做列数决策的通用场景）
 *
 * 用法：
 *   const [ref, width] = useElementWidth()
 *   <div ref={ref}>{width}</div>
 *
 * 网格列数请改用 useElementColumns()（列数走 CSS 变量，当帧生效）。
 *
 * ⚠️ 第一个返回值是**普通 ref 对象**，允许调用方自己接管挂载：
 *   const attach = (el) => { measureRef.current = el; listRef.current = el }
 *   <div ref={attach} />
 *   —— `useSplitDetail` / `SplitDetail` 都依赖 `.current`，不要改成 callback ref。
 *
 * @param {number} fallback 观测到之前返回的初始宽度（默认 0，调用方据此走保守分支）
 */
export default function useElementWidth(fallback = 0) {
  const ref = useRef(null)
  const [width, setWidth] = useState(fallback)
  const observerRef = useRef(null)
  const observedRef = useRef(null)

  // 刻意不写依赖数组：每次渲染都检查「被观测的节点是否换了」。
  // 既保留 ref 对象的用法（调用方可自行往 .current 塞节点），又能兜住
  // 「首屏渲染的分支里没有该节点、之后才挂上」——固定 deps=[] 的 effect 那时已跑过
  // 且 ref.current 为 null，宽度会永远停在 fallback（组合编辑器踩过这个坑）。
  useLayoutEffect(() => {
    const el = ref.current
    if (el === observedRef.current) return
    if (observerRef.current) { observerRef.current.disconnect(); observerRef.current = null }
    observedRef.current = el
    if (!el) return

    const apply = () => {
      // 取内容盒宽度（clientWidth 含 padding，布局决策要的是真正可用的那部分）
      const w = measureContentWidth(el)
      setWidth(prev => (Math.abs(prev - w) < 1 ? prev : w))
    }
    apply()
    if (typeof ResizeObserver === 'undefined') {
      window.addEventListener('resize', apply)
      observerRef.current = { disconnect: () => window.removeEventListener('resize', apply) }
      return
    }
    const ro = new ResizeObserver(apply)
    ro.observe(el)
    observerRef.current = ro
  })

  useEffect(() => () => {
    if (observerRef.current) { observerRef.current.disconnect(); observerRef.current = null }
    observedRef.current = null
  }, [])

  return [ref, width]
}

/**
 * useListColumns({ ref, opts, enabled, varName }) — 两栏板块（武器/背包/圣遗物/食物/书籍/站点）用
 *
 * 观测左列滚动容器（`SplitDetail` 的 `listRef`），把算好的列数写进它自己的
 * `--list-cols` 变量；页面画廊网格用 `gridCols(cols, 同一份 opts, LIST_COLS_VAR)` 消费。
 * 变量写在滚动容器而不是外层包装 div：包装 div 上挂着页面自己的 `--el-cols`
 * （详情栏里的 AutoGrid 在用），两个变量同名会互相覆盖。
 *
 * 放在页面里调用（而不是塞进 SplitDetail）：列宽约束是各页面自己的（min/max/minCols
 * 各不相同），谁消费列数谁负责算，避免外壳与页面两处参数漂移——但两边必须用同一份 opts。
 *
 * 同一页面里还有第二个网格、且缩放参数与画廊不同时（武器页的「装备」密集视图不跟
 * 卡片大小缩放），传一个自己的 varName 再调用一次：两个观察者写同一个元素的两个
 * 变量，互不覆盖。
 *
 * @param {{ref: object, opts: object, enabled?: boolean, varName?: string}} args
 * @returns {number} 列数（JS 侧用；CSS 侧由该变量保证当帧生效）
 */
export function useListColumns({ ref, opts, enabled = true, varName = LIST_COLS_VAR }) {
  const [cols, setCols] = useState(() => columnsForWidth(0, opts))
  const optsRef = useRef(null)
  optsRef.current = { ...opts, varName }

  // 不写依赖数组：ref 可能晚一帧才挂上（页面首屏渲染的分支里还没有这个节点），
  // 每次渲染都检查一遍，挂上就立刻测量。
  useLayoutEffect(() => {
    const el = ref ? ref.current : null
    if (!enabled || !el) return undefined
    const apply = () => {
      const w = measureContentWidth(el)
      const next = columnsForWidth(w, optsRef.current)
      // ① 当帧生效：列数写进 CSS 变量（ResizeObserver 回调跑在 paint 之前）
      writeColsVar(el, next, optsRef.current.varName)
      // ② 供 JS 判断：值没变就不触发重渲染
      setCols(prev => (prev === next ? prev : next))
    }
    apply()
    if (typeof ResizeObserver === 'undefined') {
      window.addEventListener('resize', apply)
      return () => window.removeEventListener('resize', apply)
    }
    const ro = new ResizeObserver(apply)
    ro.observe(el)
    return () => ro.disconnect()
  })

  return cols
}

/**
 * gridCols(cols, opts, varName) — 交给 CSS 的列数表达式（首帧兜底用）
 *
 * 返回形如 `repeat(var(--el-cols, 4), minmax(0, 1fr))`：变量由 useElementColumns /
 * useListColumns 写在容器上，容器一变同一帧内就重排列数。
 * cols 只在变量还没写上（首屏首帧）时当兜底值用。
 *
 * ⚠️ varName 要和产生列数的调用点一致：
 *    页面画廊 → --list-cols（SplitDetail 写在左列滚动容器上，即 useListColumns 的默认值）；
 *    自己观测自己的网格 → --el-cols（useElementColumns 的默认值）。
 */
export function gridCols(cols, opts = {}, varName = EL_COLS_VAR) {
  const n = cols > 0 ? cols : columnsForWidth(0, opts)
  return `repeat(var(${varName}, ${n}), minmax(0, 1fr))`
}
