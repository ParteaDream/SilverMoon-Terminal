import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { colorOf, isSeriesStart, labelOf, majorOf, minorOf, toneOf } from '../utils/versionSeries'

/**
 * 版本导航条 —— 更新日志长页面的「版本目录胶囊」。
 *
 * 视觉结构（贴在滚动容器右缘的一条玻璃胶囊）：
 *
 *   ┌──────┐
 *   │ 当前  │  ← 顶部实时读数：当前版本 / 悬停预览
 *   │ 7.1  │
 *   │ 冰 · 8项
 *   ├──────┤
 *   │ ● 7.x │  ← 系列节点：x.0 用系列色标出，悬停展开该系列版本
 *   │ ·    │
 *   │ ·    │
 *   │ ● 6.x │
 *   │ ...  │
 *   │  ▐   │  ← 右侧细轨道 + 滑块，等价原生滚动条
 *   └──────┘
 *
 * 双列画册里同一行可能有两张卡，因此刻度按「行」去重：一个刻度对应一行卡片，
 * 点击滚到该行第一张卡。系列节点仍然独立显示，保证 x.0 的定位不被行合并掉。
 *
 * 位置全部由滚动容器实时几何算出，侧栏折叠 / 开发者工具栏 / 窗口缩放都会自动跟随。
 */

/** 胶囊距窗口右缘 */
const EDGE_W = 10
/** 胶囊宽度 */
const RAIL_W = 68
/** 胶囊与右侧浮动按钮之间留的缝 */
const GAP_TO_BUTTONS_W = 8
/**
 * 浮动按钮的右侧偏移：紧贴胶囊左侧、只留一条小缝。
 * 通过 --page-rail-reserve-w 广播给全局；没有导航条的页面由 CSS 回退到 0.5rem。
 */
const BUTTON_OFFSET_W = EDGE_W + RAIL_W + GAP_TO_BUTTONS_W
/**
 * 正文让出的右边距。
 *
 * 胶囊(68) + 右缘(10) + 按钮(38) + 两道缝 ≈ 136px。默认窗口(1400)下正文
 * 右缘距窗口右缘只有约 36px，塞不下这条车道，所以必须由正文让出空间——
 * 否则胶囊只能压在卡片上。页面根节点自身还有 px-5/6 内边距，因此 main
 * 的右 padding 取 112，实际正文右缘距窗口约 132–136，刚好在按钮左侧留 12px。
 */
const CONTENT_GUTTER_W = 112

/** 轨道距胶囊右缘 / 轨道宽度 */
const TRACK_RIGHT = 7
const TRACK_W = 4
/** 刻度带宽度：整体在轨道左侧，不会遮挡滑块 */
const BAND_W = 50
/** 顶部读数区高度 */
const HEADER_H = 44

const clampPct = pct => Math.min(99, Math.max(1, pct))

export default function VersionNavigator({ versions, meta = {}, bottomInset = 0 }) {
  const railRef = useRef(null)
  const bodyRef = useRef(null)
  const [marks, setMarks] = useState([])          // [{ version, offset }]
  const [view, setView] = useState({ scrollTop: 0, scrollHeight: 1, clientHeight: 1 })
  const [box, setBox] = useState(null)            // 滚动容器可视区 { top, bottom }
  const [vp, setVp] = useState(() => window.innerHeight)
  const [hoverMajor, setHoverMajor] = useState(null)   // 指针所在系列
  const [hoverMark, setHoverMark] = useState(null)     // 指针所在刻度 { version, offset, major, total }

  const getScroller = () => document.querySelector('main')

  const measureView = useCallback(() => {
    const c = getScroller()
    if (!c) return
    const r = c.getBoundingClientRect()
    setView({ scrollTop: c.scrollTop, scrollHeight: c.scrollHeight || 1, clientHeight: c.clientHeight })
    setBox({ top: r.top, bottom: r.bottom })
    setVp(window.innerHeight)
  }, [])

  // 刻度偏移只在布局变化时重算（展开/收起、筛选、图片撑高、窗口缩放）
  const measureMarks = useCallback(() => {
    const c = getScroller()
    if (!c) return
    const cRect = c.getBoundingClientRect()
    const base = c.scrollTop
    const next = []
    c.querySelectorAll('[data-version]').forEach(el => {
      const r = el.getBoundingClientRect()
      next.push({ version: el.dataset.version, offset: Math.max(0, r.top - cRect.top + base) })
    })
    setMarks(next)
  }, [])

  const remeasure = useCallback(() => { measureView(); measureMarks() }, [measureView, measureMarks])

  useLayoutEffect(() => {
    const c = getScroller()
    if (!c) return
    c.classList.add('page-rail-scroll')
    const root = document.documentElement
    root.style.setProperty('--page-rail-reserve-w', `${BUTTON_OFFSET_W}px`)
    root.style.setProperty('--page-rail-gutter-w', `${CONTENT_GUTTER_W}px`)
    remeasure()
    return () => {
      c.classList.remove('page-rail-scroll')
      root.style.removeProperty('--page-rail-reserve-w')
      root.style.removeProperty('--page-rail-gutter-w')
    }
  }, [remeasure])

  useEffect(() => {
    const c = getScroller()
    if (!c) return
    let raf = 0
    const onScroll = () => {
      if (raf) return
      raf = requestAnimationFrame(() => { raf = 0; measureView() })
    }
    const onResize = () => remeasure()
    c.addEventListener('scroll', onScroll, { passive: true })
    window.addEventListener('resize', onResize)

    const content = c.querySelector('[data-changelog-root]') || c.firstElementChild
    let ro = null
    if (content && typeof ResizeObserver !== 'undefined') {
      ro = new ResizeObserver(() => remeasure())
      ro.observe(content)
    }
    return () => {
      if (raf) cancelAnimationFrame(raf)
      c.removeEventListener('scroll', onScroll)
      window.removeEventListener('resize', onResize)
      ro?.disconnect()
    }
  }, [measureView, remeasure])

  useEffect(() => { measureMarks() }, [versions, measureMarks])

  // 滚动容器的 border box 可能比视口更高（例如 dev 工具栏的 pb-10），
  // 胶囊底边必须以视口为上限，否则会压到最底部的工具栏上。
  const railH = box
    ? Math.max(0, Math.min(box.bottom, vp) - box.top - 16 - bottomInset)
    : 0
  const bodyH = Math.max(0, railH - HEADER_H)

  // 系列区间：按文档偏移归组，区间向下取到下一个系列开头，保证指针命中唯一系列。
  // 系列节点优先落在 x.0（倒序时它位于该系列块的底部），缺少 x.0 时退回块内第一个版本。
  const series = useMemo(() => {
    const sorted = [...marks].sort((a, b) => a.offset - b.offset)
    const groups = []
    for (const m of sorted) {
      const maj = majorOf(m.version)
      const g = groups[groups.length - 1]
      if (!g || g.major !== maj) groups.push({ major: maj, start: m.offset, marks: [m] })
      else g.marks.push(m)
    }
    return groups.map(g => {
      const anchor = g.marks.find(m => minorOf(m.version) === 0) || g.marks[0]
      return { ...g, anchorOffset: anchor.offset, anchorVersion: anchor.version }
    })
  }, [marks])

  const seriesRanges = useMemo(
    () => series.map((s, i) => ({ ...s, end: i + 1 < series.length ? series[i + 1].start : Infinity })),
    [series],
  )
  const seriesAnchorKeys = useMemo(() => new Set(series.map(s => Math.round(s.anchorOffset))), [series])

  // 刻度按「行」去重：双列里同一行两张卡拥有同一个 offset
  const rows = useMemo(() => {
    const map = new Map()
    for (const m of marks) {
      const key = Math.round(m.offset)
      if (!map.has(key)) map.set(key, { offset: m.offset, versions: [] })
      map.get(key).versions.push(m.version)
    }
    return [...map.values()]
      .sort((a, b) => a.offset - b.offset)
      .map(row => ({
        ...row,
        key: Math.round(row.offset),
        major: majorOf(row.versions[0]),
        labelVersion: row.versions[0],
        isSeriesStart: row.versions.some(isSeriesStart),
      }))
  }, [marks])

  const activeRow = useMemo(() => {
    if (rows.length === 0) return null
    const t = view.scrollTop + 48
    let cur = rows[0]
    for (const row of rows) { if (row.offset <= t) cur = row; else break }
    return cur
  }, [rows, view.scrollTop])

  const activeVersion = activeRow?.versions[0] || null
  const activeMajor = activeRow?.major ?? null
  const activeExtra = activeRow ? activeRow.versions.length - 1 : 0

  // 非系列首行的刻度只在悬停该系列时展开；当前行始终保留一个定位点，
  // 默认态只显示系列，避免 50 行刻度把胶囊挤满。
  const visibleRows = useMemo(() => {
    const list = rows.filter(row => !row.isSeriesStart && row.major === hoverMajor)
    if (
      activeRow
      && !activeRow.isSeriesStart
      && !seriesAnchorKeys.has(activeRow.key)
      && !list.some(row => row.key === activeRow.key)
    ) {
      list.push(activeRow)
    }
    return list.sort((a, b) => a.offset - b.offset)
  }, [rows, hoverMajor, activeRow, seriesAnchorKeys])
  const visibleRowKeys = useMemo(() => new Set(visibleRows.map(row => row.key)), [visibleRows])

  // 其余行只留一颗极淡的装饰点，保留时间轴的密度感
  const dimRows = useMemo(
    () => rows.filter(row => !row.isSeriesStart && !visibleRowKeys.has(row.key)),
    [rows, visibleRowKeys],
  )

  const jumpTo = useCallback((offset) => {
    const c = getScroller()
    if (!c) return
    c.scrollTo({ top: Math.max(0, offset - 8), behavior: 'smooth' })
  }, [])

  const pctOf = offset => (offset / view.scrollHeight) * 100

  // 刻度带：命中所属系列，只负责展开，不参与滚动，因此不会和滑块抢事件
  const onBandMove = useCallback((e) => {
    const band = e.currentTarget
    if (!band) return
    const r = band.getBoundingClientRect()
    const ratio = Math.min(1, Math.max(0, (e.clientY - r.top) / r.height))
    const offset = ratio * view.scrollHeight
    const hit = seriesRanges.find(s => offset >= s.start && offset < s.end)
    setHoverMajor(hit ? hit.major : null)
  }, [seriesRanges, view.scrollHeight])

  // 轨道：按下即定位并进入拖拽（与原生滚动条一致）
  const onTrackMouseDown = useCallback((e) => {
    const c = getScroller()
    const body = bodyRef.current
    if (!c || !body) return
    e.preventDefault()
    e.stopPropagation()
    const r = body.getBoundingClientRect()
    const maxScroll = Math.max(0, c.scrollHeight - c.clientHeight)
    const apply = (clientY) => {
      const ratio = Math.min(1, Math.max(0, (clientY - r.top) / r.height))
      const target = ratio * c.scrollHeight - c.clientHeight / 2
      c.scrollTop = Math.max(0, Math.min(maxScroll, target))
    }
    apply(e.clientY)
    const onMove = (ev) => apply(ev.clientY)
    const onUp = () => {
      window.removeEventListener('mousemove', onMove)
      window.removeEventListener('mouseup', onUp)
    }
    window.addEventListener('mousemove', onMove)
    window.addEventListener('mouseup', onUp)
  }, [])

  if (!box || marks.length < 2 || railH < 80 || view.scrollHeight <= view.clientHeight + 40) return null

  const thumbTop = pctOf(view.scrollTop)
  const thumbH = Math.max(1.5, (view.clientHeight / view.scrollHeight) * 100)
  const displayVersion = hoverMark?.version || activeVersion
  const displayMajor = displayVersion ? majorOf(displayVersion) : activeMajor
  const displayColor = colorOf(displayMajor)
  const displayLabel = labelOf(displayMajor)
  const displayTotal = displayVersion ? meta?.[displayVersion]?.total : null
  const displayExtra = hoverMark ? 0 : activeExtra

  const clearHover = () => { setHoverMark(null); setHoverMajor(null) }

  return (
    <div
      ref={railRef}
      data-version-rail=""
      data-help-target="changelog-nav"
      role="navigation"
      aria-label="版本导航"
      onMouseLeave={clearHover}
      className="fixed z-[45] select-none"
      style={{ right: EDGE_W, top: box.top + 8, width: RAIL_W, height: railH }}
    >
      <div
        className="flex h-full flex-col overflow-hidden rounded-2xl border border-white/10 bg-surface-900/75 shadow-[0_18px_44px_-14px_rgba(0,0,0,0.85)]"
        style={{ backgroundImage: `linear-gradient(180deg, ${displayColor}18 0%, rgba(15,18,26,0) 180px)` }}
      >
        {/* 顶部实时读数：当前版本 / 悬停预览 */}
        <button
          type="button"
          data-rail-header=""
          onClick={() => activeRow && jumpTo(activeRow.offset)}
          className="group flex w-full flex-none flex-col items-center justify-center gap-0.5 border-b border-white/10 text-center transition-colors hover:bg-white/5"
          style={{ height: HEADER_H }}
          aria-label={`当前版本 ${activeVersion || ''}，点击定位`}
          title={displayVersion ? `${displayVersion}${displayLabel ? ` · ${displayLabel}` : ''}${displayTotal ? ` · ${displayTotal} 项` : ''}` : ''}
        >
          <span className="text-[9px] font-medium uppercase leading-none tracking-[0.16em] text-surface-500">
            {hoverMark ? '预览' : '版本'}
          </span>
          <span className="mt-1 flex items-baseline gap-0.5 text-[14px] font-bold leading-none tabular-nums text-white">
            {displayVersion || '—'}
            {displayExtra > 0 && <span className="text-[9px] font-medium text-surface-500">+{displayExtra}</span>}
          </span>
          <span className="mt-0.5 max-w-full truncate px-1 text-[9px] leading-none" style={{ color: displayColor }}>
            {displayLabel || '版本'}{displayTotal ? ` · ${displayTotal}项` : ''}
          </span>
        </button>

        {/* 刻度区：轨道在右，刻度带在左，两者交互区不重叠 */}
        <div ref={bodyRef} className="relative flex-1">
          <div
            data-rail-band=""
            className="absolute bottom-0 left-0 top-0 cursor-pointer"
            style={{ width: BAND_W }}
            onMouseMove={onBandMove}
          >
            {/* 未展开系列的淡刻度，只留密度，不参与交互 */}
            {dimRows.map(row => (
              <span
                key={`dim-${row.key}`}
                aria-hidden="true"
                className="absolute left-[10px] h-[2px] w-[5px] -translate-y-1/2 rounded-full bg-surface-500/20"
                style={{ top: `${clampPct(pctOf(row.offset))}%` }}
              />
            ))}

            {/* 系列节点：x.0 用系列色标出 */}
            {series.map(s => {
              const active = s.major === activeMajor
              return (
                <button
                  key={`series-${s.major}`}
                  type="button"
                  data-rail-mark=""
                  data-series={s.major}
                  style={{ top: `${clampPct(pctOf(s.anchorOffset))}%` }}
                  onMouseEnter={() => {
                    setHoverMajor(s.major)
                    setHoverMark({ version: s.anchorVersion, offset: s.anchorOffset, major: s.major, total: meta?.[s.anchorVersion]?.total })
                  }}
                  onMouseLeave={() => setHoverMark(null)}
                  onClick={e => { e.stopPropagation(); jumpTo(s.anchorOffset) }}
                  className="absolute left-0 z-10 flex h-4 w-[50px] -translate-y-1/2 items-center gap-1 pl-2"
                  aria-label={`跳转到版本 ${s.anchorVersion}`}
                  title={`${s.major}.x${labelOf(s.major) ? ` · ${labelOf(s.major)}` : ''} · ${s.marks.length} 个版本`}
                >
                  <span className={`h-1.5 w-1.5 flex-none rounded-full ${toneOf(s.major)} ${active ? 'ring-2 ring-white/30' : 'opacity-70'}`} />
                  <span className={`text-[9px] font-semibold leading-none tabular-nums ${active ? 'text-white' : 'text-surface-400'}`}>
                    {s.major}.x
                  </span>
                </button>
              )
            })}

            {/* 当前/悬停系列的具体版本刻度 */}
            {visibleRows.map(row => {
              const active = activeRow && row.offset === activeRow.offset
              const showLabel = row.major === hoverMajor
              return (
                <button
                  key={`row-${row.key}`}
                  type="button"
                  data-rail-mark=""
                  data-rail-expanded=""
                  style={{ top: `${clampPct(pctOf(row.offset))}%` }}
                  onMouseEnter={() => {
                    setHoverMajor(row.major)
                    setHoverMark({ version: row.labelVersion, offset: row.offset, major: row.major, total: meta?.[row.labelVersion]?.total })
                  }}
                  onMouseLeave={() => setHoverMark(null)}
                  onClick={e => { e.stopPropagation(); jumpTo(row.offset) }}
                  className="absolute left-0 z-10 flex h-4 w-[50px] -translate-y-1/2 items-center gap-1 pl-[11px]"
                  aria-label={`跳转到版本 ${row.labelVersion}`}
                  title={`${row.labelVersion}${row.versions.length > 1 ? ` · 同行 ${row.versions.join(' / ')}` : ''}`}
                >
                  {active ? (
                    <span className="h-1.5 w-1.5 flex-none rounded-full bg-primary-300 shadow-[0_0_0_2px_rgba(99,102,241,0.18)]" />
                  ) : (
                    <span className={`h-[2px] flex-none rounded-full transition-all ${showLabel ? 'w-2.5 bg-surface-500/70' : 'w-2 bg-surface-500/40'}`} />
                  )}
                  {showLabel && (
                    <span className={`text-[9px] leading-none tabular-nums ${active ? 'font-semibold text-white' : 'text-surface-400'}`}>
                      {row.labelVersion}
                    </span>
                  )}
                </button>
              )
            })}
          </div>

          {/* 轨道 + 滑块：等价原生滚动条 */}
          <div
            data-rail-track=""
            onMouseDown={onTrackMouseDown}
            className="absolute bottom-0 top-0 cursor-pointer rounded-full bg-surface-700/30 transition-colors hover:bg-surface-700/70"
            style={{ right: TRACK_RIGHT, width: TRACK_W }}
          />
          <div
            data-rail-thumb=""
            className="pointer-events-none absolute rounded-full bg-primary-400/80"
            style={{ right: TRACK_RIGHT, width: TRACK_W, top: `${thumbTop}%`, height: `${thumbH}%`, minHeight: 8 }}
          />
        </div>
      </div>
    </div>
  )
}
