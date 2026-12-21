import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import {
  ChevronDown, ChevronUp, Database, Minus, Plus, RotateCcw,
} from 'lucide-react'
import { buildPagePair, collectDiffAnchors } from '../../utils/hourglassPage.mjs'
import { DiffTextView, MissingValue } from './DiffText.jsx'
import { SkillTableReadonly } from './SkillTable.jsx'

// ═════════════════════════════════════════════════════════════════
// PageCompareView — 时之沙「页面视图」
//
// 左右两栏是同一个条目的两版页面：每行都按内容锚点配对（同名字段 / 同一序号 /
// 同一个 BOSS），缺的一侧补空占位。两栏强制同高，所以 scrollTop 等值同步就够了。
//   · 滚动：任一侧滚动，另一侧同步（含横向）
//   · 拖拽：按住内容拖动可平移，两侧同步
//   · 缩放：CSS zoom 作用在内层页面容器上，两栏共用同一比例
//   · 差异：点差异行 / 上一处下一处，两侧同时滚到该锚点；悬停同名字段两侧高亮
//   · 折叠：区块折叠状态两栏共享（行集合相同，折叠后仍然对齐）
// ═════════════════════════════════════════════════════════════════

const MIN_ZOOM = 0.5
const MAX_ZOOM = 2
const ZOOM_STEP = 0.1

function clampZoom(v) {
  return Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, Math.round(v * 10) / 10))
}

function formatCell(v) {
  if (v === null || v === undefined || v === '') return '—'
  const n = Number(v)
  if (Number.isFinite(n) && String(v).trim() !== '') {
    return n.toLocaleString('zh-CN')
  }
  return String(v)
}

function PageImage({ file, caption, height, side, changed }) {
  const [src, setSrc] = useState(null)
  useEffect(() => {
    if (!file) { setSrc(null); return }
    let cancelled = false
    setSrc(null)
    window.electronAPI?.readImage(file, 720)
      .then(res => { if (!cancelled && res?.data) setSrc(res.data) })
      .catch(() => {})
    return () => { cancelled = true }
  }, [file])

  const ring = changed
    ? (side === 'old' ? 'ring-1 ring-red-400/50' : 'ring-1 ring-green-400/50')
    : 'ring-1 ring-white/10'

  return (
    <div className="min-w-0">
      <div
        className={`rounded-md bg-surface-900/60 flex items-center justify-center overflow-hidden ${ring}`}
        style={{ height }}
      >
        {src
          ? <img src={src} alt="" draggable={false} className="max-w-full max-h-full object-contain" />
          : <Database className="w-5 h-5 text-surface-600" />}
      </div>
      {caption ? <p className="mt-0.5 text-[10px] text-surface-600 truncate">{caption}</p> : null}
    </div>
  )
}

function ElementChips({ parts }) {
  return (
    <span className="whitespace-pre-wrap break-words leading-relaxed text-surface-300">
      {parts.map((p, i) => p.type === 'element'
        ? <span key={i} className="font-medium" style={{ color: p.color }}>{p.name}</span>
        : <span key={i}>{p.text}</span>)}
    </span>
  )
}

function RowHeading({ payload, side, changed }) {
  if (!payload) return <MissingValue />
  const color = changed ? (side === 'old' ? 'text-red-300' : 'text-green-300') : 'text-white'
  return (
    <div className="min-w-0">
      <p className={`text-[15px] font-semibold truncate ${color}`}>{payload.name || '未命名'}</p>
      <div className="flex items-center gap-2 text-[11px] text-surface-500 mt-0.5">
        {payload.rarity > 0 && <span className="text-amber-400">{'★'.repeat(payload.rarity)}</span>}
        {payload.note ? <span className="truncate">{payload.note}</span> : null}
      </div>
    </div>
  )
}

function RowSubhead({ payload, side, changed }) {
  if (!payload) return <MissingValue />
  const color = changed ? (side === 'old' ? 'text-red-300' : 'text-green-300') : 'text-surface-200'
  return (
    <div className="flex items-center gap-2 flex-wrap">
      {payload.badge
        ? <span className={`px-1.5 py-0.5 rounded text-[10px] border ${
            side === 'old'
              ? 'border-indigo-400/30 text-indigo-300 bg-indigo-500/10'
              : 'border-amber-400/30 text-amber-300 bg-amber-500/10'
          }`}>{payload.badge}</span>
        : null}
      <span className={`text-[13px] font-medium ${color}`}>{payload.title || ''}</span>
    </div>
  )
}

function RowStats({ payload, side, changed, rowChanged }) {
  if (!payload) return <MissingValue />
  return (
    <div className="overflow-x-auto rounded border border-white/5">
      <table className="text-[10px] border-collapse w-full min-w-[240px]" data-page-stats={side}>
        <thead>
          <tr className="bg-surface-700/40">
            <th className="py-1 px-2 text-left font-medium border border-surface-700 whitespace-nowrap"></th>
            {[80, 90, 95, 100].map(l => (
              <th key={l} className="py-1 px-1.5 text-center font-medium border border-surface-700 whitespace-nowrap text-surface-400">Lv.{l}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {payload.rows.map((r, ri) => (
            <tr key={ri}>
              <td className="py-1 px-2 border border-surface-700 font-medium whitespace-nowrap text-surface-300 bg-surface-900">{r.label}</td>
              {r.values.map((v, ci) => {
                const hit = rowChanged?.has(`${ri}-${ci}`)
                return (
                  <td key={ci} className={`py-1 px-1.5 text-center border border-surface-700 whitespace-nowrap ${
                    hit
                      ? (side === 'old'
                          ? 'ring-2 ring-inset ring-red-400/60 bg-red-500/20 text-red-200'
                          : 'ring-2 ring-inset ring-green-400/60 bg-green-500/20 text-green-200')
                      : 'text-surface-400'
                  }`}>
                    {formatCell(v)}
                  </td>
                )
              })}
            </tr>
          ))}
        </tbody>
      </table>
      {changed && !rowChanged?.size ? <p className="text-[10px] text-surface-500 mt-0.5">仅一侧存在等级属性</p> : null}
    </div>
  )
}

function RowContent({ row, side }) {
  const payload = side === 'old' ? row.left : row.right
  const changed = row.diff
  switch (row.kind) {
    case 'image':
      return payload
        ? <PageImage file={payload.file} caption={payload.caption} height={row.height} side={side} changed={changed} />
        : <MissingValue />
    case 'heading':
      return <RowHeading payload={payload} side={side} changed={changed} />
    case 'subhead':
      return <RowSubhead payload={payload} side={side} changed={changed} />
    case 'stats':
      return <RowStats payload={payload} side={side} changed={changed} rowChanged={new Set(row.changed || [])} />
    case 'skillTable':
      return payload ? <SkillTableReadonly data={{ rows: payload.rows }} side={side} compare={row.compare} dense /> : <MissingValue />
    case 'markup':
      return payload ? <ElementChips parts={payload.parts} /> : <MissingValue />
    default:
      return <DiffTextView text={payload?.text} side={side} inline={row.inline} changed={changed} />
  }
}

function PageRow({ row, side, hovered, onHoverEnter, onHoverLeave, onClick }) {
  const isSubhead = row.kind === 'subhead'
  const diffMark = row.diff
    ? (side === 'old' ? 'border-l-red-400/60' : 'border-l-green-400/60')
    : 'border-l-transparent'

  return (
    <div
      data-page-pair={row.key}
      data-page-diff={row.diff ? '1' : '0'}
      data-hourglass-page-side={side}
      onMouseEnter={onHoverEnter}
      onMouseLeave={onHoverLeave}
      onClick={onClick}
      className={`border-l-2 rounded-r px-1.5 py-1 transition-colors ${diffMark} ${
        row.diff ? 'cursor-pointer hover:bg-white/[0.04]' : ''
      } ${hovered
        ? (side === 'old'
            ? 'bg-indigo-500/[0.08] ring-1 ring-inset ring-indigo-400/30'
            : 'bg-amber-500/[0.08] ring-1 ring-inset ring-amber-400/30')
        : ''}`}
    >
      {isSubhead ? (
        <div className="px-0.5"><RowContent row={row} side={side} /></div>
      ) : (
        <div className={`flex gap-2 ${row.kind === 'heading' ? 'items-center' : 'items-start'}`}>
          <div className="w-[76px] shrink-0 text-right text-[11px] leading-relaxed text-surface-500 pt-0.5 break-words">
            {row.label}
          </div>
          <div className="flex-1 min-w-0">
            <RowContent row={row} side={side} />
          </div>
        </div>
      )}
    </div>
  )
}

export default function PageCompareView({ table, itemId, itemName, extData, curData, extDbName }) {
  const page = useMemo(
    () => buildPagePair({ table, id: itemId, name: itemName, extData, curData }),
    [table, itemId, itemName, extData, curData],
  )
  const anchors = useMemo(() => collectDiffAnchors(page), [page])

  const [collapsed, setCollapsed] = useState(() => new Set())
  const [zoom, setZoom] = useState(1)
  const [hoverKey, setHoverKey] = useState(null)
  const [activeKey, setActiveKey] = useState(null)

  const leftRef = useRef(null)
  const rightRef = useRef(null)
  const leftContentRef = useRef(null)
  const rightContentRef = useRef(null)
  const syncingRef = useRef(null)
  const rafRef = useRef(0)
  const panRef = useRef(null)
  const suppressClickRef = useRef(false)
  const prevZoomRef = useRef(1)

  const getSides = useCallback(() => ([
    { side: 'old', container: leftRef.current, content: leftContentRef.current },
    { side: 'new', container: rightRef.current, content: rightContentRef.current },
  ]), [])

  // ── 等高：同一 key 的行在两栏里强制同高，scrollTop 才能等值同步 ──
  const equalizeRows = useCallback(() => {
    const left = leftContentRef.current
    const right = rightContentRef.current
    if (!left || !right) return
    const rightRows = new Map()
    right.querySelectorAll('[data-page-pair]').forEach(el => {
      rightRows.set(el.getAttribute('data-page-pair'), el)
    })
    left.querySelectorAll('[data-page-pair]').forEach(el => {
      const other = rightRows.get(el.getAttribute('data-page-pair'))
      if (!other) return
      const h = Math.max(el.offsetHeight, other.offsetHeight)
      const want = `${h}px`
      if (el.style.minHeight !== want) el.style.minHeight = want
      if (other.style.minHeight !== want) other.style.minHeight = want
    })
  }, [])

  // 每帧渲染后对齐；折叠 / 数据变化都走这里
  useLayoutEffect(() => { equalizeRows() })

  useEffect(() => {
    const left = leftRef.current
    if (!left || typeof ResizeObserver === 'undefined') return
    let frame = 0
    const ro = new ResizeObserver(() => {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(equalizeRows)
    })
    ro.observe(left)
    return () => { ro.disconnect(); cancelAnimationFrame(frame) }
  }, [equalizeRows])

  // 缩放前后保持阅读位置（scrollTop 是缩放后的像素，按比例还原）
  useLayoutEffect(() => {
    const factor = zoom / prevZoomRef.current
    prevZoomRef.current = zoom
    if (factor !== 1) {
      ;[leftRef.current, rightRef.current].forEach(el => {
        if (!el) return
        el.scrollTop = el.scrollTop * factor
        el.scrollLeft = el.scrollLeft * factor
      })
    }
    equalizeRows()
  }, [zoom, equalizeRows])

  // ── 滚动同步 ──
  const handleScroll = useCallback((side) => {
    if (syncingRef.current === side) return
    const src = side === 'old' ? leftRef.current : rightRef.current
    const dst = side === 'old' ? rightRef.current : leftRef.current
    if (!src || !dst) return
    syncingRef.current = side === 'old' ? 'new' : 'old'
    dst.scrollTop = src.scrollTop
    dst.scrollLeft = src.scrollLeft
    cancelAnimationFrame(rafRef.current)
    rafRef.current = requestAnimationFrame(() => { syncingRef.current = null })
  }, [])

  // ── 锚点定位 ──
  const scrollToPair = useCallback((key) => {
    const targets = []
    for (const { container, content } of getSides()) {
      if (!container || !content) { targets.push(null); continue }
      const el = content.querySelector(`[data-page-pair="${key}"]`)
      if (!el) { targets.push(null); continue }
      const delta = (el.getBoundingClientRect().top - container.getBoundingClientRect().top) * zoom - 6
      targets.push(Math.max(0, container.scrollTop + delta))
    }
    syncingRef.current = 'both'
    getSides().forEach(({ container }, i) => {
      if (container && targets[i] != null) container.scrollTo({ top: targets[i] })
    })
    cancelAnimationFrame(rafRef.current)
    rafRef.current = requestAnimationFrame(() => { syncingRef.current = null })
  }, [getSides, zoom])

  const jumpDiff = useCallback((dir) => {
    if (!anchors.length) return
    const idx = activeKey ? anchors.indexOf(activeKey) : -1
    const next = idx < 0
      ? (dir > 0 ? 0 : anchors.length - 1)
      : (idx + dir + anchors.length) % anchors.length
    setActiveKey(anchors[next])
    scrollToPair(anchors[next])
  }, [activeKey, anchors, scrollToPair])

  // 打开页面视图先落在第一处差异上
  const initPageRef = useRef(null)
  useEffect(() => {
    if (initPageRef.current === page) return
    initPageRef.current = page
    if (anchors.length) {
      setActiveKey(anchors[0])
      const raf = requestAnimationFrame(() => scrollToPair(anchors[0]))
      return () => cancelAnimationFrame(raf)
    }
    setActiveKey(null)
  }, [page, anchors, scrollToPair])

  // ── 拖拽平移 ──
  const handlePointerDown = useCallback((e, side) => {
    if (e.button !== 0) return
    // 点在滚动条上（target 就是容器）时交给原生滚动条
    if (e.target === e.currentTarget) return
    const container = side === 'old' ? leftRef.current : rightRef.current
    if (!container) return
    panRef.current = {
      container,
      x: e.clientX,
      y: e.clientY,
      scrollLeft: container.scrollLeft,
      scrollTop: container.scrollTop,
      moved: false,
      pointerId: e.pointerId,
    }
  }, [])

  const handlePointerMove = useCallback((e) => {
    const pan = panRef.current
    if (!pan) return
    const dx = e.clientX - pan.x
    const dy = e.clientY - pan.y
    if (!pan.moved && Math.hypot(dx, dy) < 5) return
    if (!pan.moved) {
      pan.moved = true
      suppressClickRef.current = true
      try { pan.container.setPointerCapture(pan.pointerId) } catch { /* 指针已释放 */ }
      window.getSelection()?.removeAllRanges()
    }
    pan.container.scrollLeft = pan.scrollLeft - dx
    pan.container.scrollTop = pan.scrollTop - dy
  }, [])

  const endPan = useCallback(() => {
    if (panRef.current?.moved) {
      setTimeout(() => { suppressClickRef.current = false }, 0)
    }
    panRef.current = null
  }, [])

  const handleRowClick = useCallback((row) => {
    if (!row.diff || suppressClickRef.current) return
    setActiveKey(row.key)
    scrollToPair(row.key)
  }, [scrollToPair])

  const changeZoom = useCallback((delta) => {
    setZoom(z => clampZoom(z + delta))
  }, [])

  const toggleSection = useCallback((key) => {
    setCollapsed(prev => {
      const next = new Set(prev)
      if (next.has(key)) next.delete(key)
      else next.add(key)
      return next
    })
  }, [])

  const activeIndex = activeKey ? anchors.indexOf(activeKey) : -1

  return (
    <div className="flex-1 flex flex-col min-h-0" data-hourglass-page>
      {/* 同步工具条 */}
      <div className="flex items-center gap-2 px-3 py-1.5 border-b border-white/5 shrink-0">
        <span className="text-[10px] text-surface-500 hidden sm:inline">
          拖动内容可平移 · 两侧滚动 / 缩放 / 折叠同步 · 点差异行可定位
        </span>
        <div className="ml-auto flex items-center gap-1">
          <button
            onClick={() => jumpDiff(-1)}
            disabled={!anchors.length}
            data-page-diff-prev
            title="上一处差异"
            className="p-1 rounded text-surface-400 hover:text-white hover:bg-white/10 disabled:opacity-30 transition-colors"
          >
            <ChevronUp className="w-3.5 h-3.5" />
          </button>
          <span className="text-[10px] text-surface-500 tabular-nums min-w-[3.5rem] text-center" data-page-diff-counter>
            {activeIndex >= 0 ? `${activeIndex + 1} / ${anchors.length}` : `0 / ${anchors.length}`}
          </span>
          <button
            onClick={() => jumpDiff(1)}
            disabled={!anchors.length}
            data-page-diff-next
            title="下一处差异"
            className="p-1 rounded text-surface-400 hover:text-white hover:bg-white/10 disabled:opacity-30 transition-colors"
          >
            <ChevronDown className="w-3.5 h-3.5" />
          </button>

          <div className="mx-1 h-4 w-px bg-white/10" />

          <button onClick={() => changeZoom(-ZOOM_STEP)} data-page-zoom-out title="缩小"
            className="p-1 rounded text-surface-400 hover:text-white hover:bg-white/10 transition-colors">
            <Minus className="w-3.5 h-3.5" />
          </button>
          <button onClick={() => setZoom(1)} title="恢复 100%" data-page-zoom-reset
            className="text-[10px] tabular-nums text-surface-400 hover:text-white w-10 text-center">
            {Math.round(zoom * 100)}%
          </button>
          <button onClick={() => changeZoom(ZOOM_STEP)} data-page-zoom-in title="放大"
            className="p-1 rounded text-surface-400 hover:text-white hover:bg-white/10 transition-colors">
            <Plus className="w-3.5 h-3.5" />
          </button>
          <button onClick={() => setZoom(1)} title="重置缩放"
            className="p-1 rounded text-surface-500 hover:text-white hover:bg-white/10 transition-colors">
            <RotateCcw className="w-3 h-3" />
          </button>

          <div className="mx-1 h-4 w-px bg-white/10" />

          <button onClick={() => setCollapsed(new Set(page.sections.map(s => s.key)))} data-page-collapse-all
            className="px-1.5 py-1 rounded text-[10px] text-surface-400 hover:text-white hover:bg-white/10 transition-colors">
            收起
          </button>
          <button onClick={() => setCollapsed(new Set())} data-page-expand-all
            className="px-1.5 py-1 rounded text-[10px] text-surface-400 hover:text-white hover:bg-white/10 transition-colors">
            展开
          </button>
        </div>
      </div>

      {/* 双栏页面 */}
      <div className="flex-1 flex min-h-0">
        {[
          { side: 'old', ref: leftRef, contentRef: leftContentRef, title: extDbName || '导入库', tone: 'indigo' },
          { side: 'new', ref: rightRef, contentRef: rightContentRef, title: '当前基准库', tone: 'amber' },
        ].map((col, colIdx) => (
          <div key={col.side} className={`flex-1 flex flex-col min-w-0 ${colIdx === 0 ? 'border-r border-white/5' : ''}`}>
            <div className={`px-3 py-1.5 border-b border-white/5 shrink-0 ${
              col.side === 'old' ? 'bg-indigo-500/10' : 'bg-amber-500/10'
            }`}>
              <p className={`text-[11px] font-medium truncate flex items-center gap-1.5 ${
                col.side === 'old' ? 'text-indigo-300' : 'text-amber-300'
              }`}>
                <Database className="w-3 h-3" />
                {col.title}
              </p>
            </div>
            <div
              ref={col.ref}
              data-hourglass-page-scroll={col.side}
              onScroll={() => handleScroll(col.side)}
              onPointerDown={(e) => handlePointerDown(e, col.side)}
              onPointerMove={handlePointerMove}
              onPointerUp={endPan}
              onPointerCancel={endPan}
              className="flex-1 overflow-auto overscroll-contain"
            >
              <div
                ref={col.contentRef}
                data-hourglass-page-content={col.side}
                style={{ zoom }}
                className="min-w-[420px] p-2 select-text"
              >
                {!page.sections.length ? (
                  <p className="text-xs text-surface-500 p-4">该条目没有可展示的页面数据。</p>
                ) : page.sections.map(section => {
                  const isCollapsed = collapsed.has(section.key)
                  const diffCount = section.rows.filter(r => r.diff).length
                  return (
                    <div key={section.key} data-page-section={section.key}
                      className="mb-2.5 rounded-lg bg-surface-800/20 border border-white/5 overflow-hidden">
                      <button
                        onClick={() => toggleSection(section.key)}
                        data-page-section-toggle={section.key}
                        className="w-full flex items-center gap-2 px-2.5 py-1.5 bg-surface-800/40 hover:bg-surface-800/60 transition-colors text-left"
                      >
                        <ChevronDown className={`w-3 h-3 text-surface-500 transition-transform ${isCollapsed ? '-rotate-90' : ''}`} />
                        <span className="text-[11px]">{section.icon}</span>
                        <span className="text-[11px] font-medium text-surface-200">{section.label}</span>
                        {diffCount > 0 && (
                          <span className={`ml-auto text-[10px] px-1.5 py-0.5 rounded-full ${
                            col.side === 'old' ? 'bg-red-500/15 text-red-300/80' : 'bg-green-500/15 text-green-300/80'
                          }`}>{diffCount} 处差异</span>
                        )}
                        {isCollapsed && <span className="text-[10px] text-surface-600 ml-1">已折叠</span>}
                      </button>
                      {!isCollapsed && (
                        <div className="px-1 py-1">
                          {section.rows.map(row => (
                            <PageRow
                              key={row.key}
                              row={row}
                              side={col.side}
                              hovered={hoverKey === row.key}
                              onHoverEnter={() => setHoverKey(row.key)}
                              onHoverLeave={() => setHoverKey(h => (h === row.key ? null : h))}
                              onClick={() => handleRowClick(row)}
                            />
                          ))}
                        </div>
                      )}
                    </div>
                  )
                })}
              </div>
            </div>
          </div>
        ))}
      </div>
    </div>
  )
}
