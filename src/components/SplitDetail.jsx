// ═════════════════════════════════════════════════════════════════
// SplitDetail.jsx — 「左侧列表 + 右侧详情栏」布局外壳
//
// 7 个板块（武器/圣遗物/背包/食物/书籍/数据/站点）共用这一个外壳：
//   左列  可滚动列表（内容由调用方给，实测宽度回传给 render prop 用于算列数）
//   中间  分隔条：可拖拽调宽、方向键微调、双击/回车恢复自适应
//   右栏  详情：可收起（收成一条窄导轨）、可展开；过窄容器下退化为浮层
//
// 布局与状态解算在 hooks/useSplitDetail.js，宽度算法在 utils/splitLayout.mjs，
// 这里只负责把它们画出来。
// ═════════════════════════════════════════════════════════════════
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { PanelRightClose, PanelRightOpen, ArrowUp } from 'lucide-react'
import { useDb } from '../context/DbContext'
import usePanelScroll from '../hooks/usePanelScroll'
import useElementWidth from '../hooks/useElementWidth'
import { RESIZE_STEP } from '../hooks/useSplitDetail'
import { DETAIL_MIN_W } from '../utils/splitLayout.mjs'

/** 收起导轨与浮动按钮之间要留的缝（导轨宽度实测，见下面的 layout effect） */
const RAIL_GAP_W = 12

export default function SplitDetail({
  state,
  storageKey,
  list,
  detail,
  detailTitle,
  detailActions,
  className = 'gap-3 p-6',
  listClassName = '',
  /** 左列右下角的浮动快捷操作（与"回到顶部"同一摞，仅在列表滚动后出现） */
  floatActions = null,
}) {
  const { devMode } = useDb()
  const {
    containerRef, listRef, width, overlay, collapsed, open,
    collapse, expand, startResize, resetWidth, setWidth, maxWidth, auto, dragging, activeId,
  } = state

  const panelRef = useRef(null)
  const railRef = useRef(null)
  const [showTop, setShowTop] = useState(false)

  // 左列宽度只用来决定「挂载点」：列数本身由页面用 useListColumns({ ref: listRef, opts })
  // 直接写进这个滚动容器的 --list-cols（写在滚动容器而不是外层，才不会覆盖页面自己的
  // --el-cols），再配合 gridCols(cols, opts, LIST_COLS_VAR) 在容器变化的同一帧重排列数。
  // 页面拿到的宽度值会比 DOM 慢一帧，所以它只适合做首帧兜底，不能拿来算列数。
  const [, listWidth] = useElementWidth()
  const attachList = useCallback((el) => {
    listRef.current = el
  }, [listRef])

  // 详情栏滚动位置：按条目记忆，切回看过的条目时回到原处
  usePanelScroll(`${storageKey}:${activeId ?? ''}`, panelRef, open)

  // 左列滚动 → 显示"回到顶部"（这一列是自己的滚动容器，全局那个按钮够不到）
  useEffect(() => {
    const el = listRef.current
    if (!el) return undefined
    const onScroll = () => setShowTop(el.scrollTop > 400)
    el.addEventListener('scroll', onScroll, { passive: true })
    return () => el.removeEventListener('scroll', onScroll)
  }, [listRef, open])

  const scrollListTop = useCallback(() => {
    listRef.current?.scrollTo({ top: 0, behavior: 'smooth' })
  }, [listRef])

  // 收起后的导轨贴在右缘，而全局的「上一步/下一步」浮动按钮默认也贴右缘 —— 两者会叠在一起。
  // 按 VersionNavigator 的做法广播一个宽度变量，让浮动按钮整体左移（见 App.jsx）。
  // 宽度实测而不是写死：导轨左边还有一层页面 padding（各板块不同），
  // 只按导轨自身宽度算，浮动按钮仍会压上去几个像素。
  useLayoutEffect(() => {
    const root = document.documentElement
    if (!collapsed) return undefined
    const apply = () => {
      const el = railRef.current
      if (!el) return
      const w = Math.max(0, Math.round(window.innerWidth - el.getBoundingClientRect().left))
      root.style.setProperty('--split-rail-w', `${w + RAIL_GAP_W}px`)
    }
    apply()
    window.addEventListener('resize', apply)
    return () => {
      window.removeEventListener('resize', apply)
      root.style.removeProperty('--split-rail-w')
    }
  }, [collapsed])

  // 分隔条键盘操作：左右调宽、Home/End 到边界、回车恢复自适应、Esc 收起
  const onResizerKeyDown = useCallback((e) => {
    const k = e.key
    if (k === 'ArrowLeft') { e.preventDefault(); setWidth(width + RESIZE_STEP) }       // 分隔条左移 = 详情栏变宽
    else if (k === 'ArrowRight') { e.preventDefault(); setWidth(width - RESIZE_STEP) }
    else if (k === 'Home') { e.preventDefault(); setWidth(DETAIL_MIN_W) }
    else if (k === 'End') { e.preventDefault(); setWidth(maxWidth) }
    else if (k === 'Enter' || k === ' ') { e.preventDefault(); resetWidth() }
    else if (k === 'Escape') { e.preventDefault(); collapse() }
  }, [width, maxWidth, setWidth, resetWidth, collapse])

  return (
    <div ref={containerRef} data-split-detail="" className={`relative flex h-full min-h-0 w-full ${className}`}>
      {/* ── 左：列表 ── */}
      <div className="relative flex-1 min-w-0 flex flex-col">
        <div ref={attachList} data-help-target="split-list" className={`flex-1 min-h-0 overflow-y-auto overflow-x-hidden ${listClassName}`}>
          {typeof list === 'function' ? list(listWidth) : list}
          {devMode && <div className="h-12" aria-hidden="true" />}
        </div>
        {showTop && (
          <div className="absolute bottom-4 right-4 z-20 flex flex-col items-end gap-2">
            {floatActions}
            <button
              type="button"
              onClick={scrollListTop}
              aria-label="返回顶部"
              title="返回顶部"
              data-cursor-exempt
              data-ui-glass-chip=""
              className="p-2 rounded-lg border shadow-lg transition-all
                bg-surface-800/90 border-surface-600 text-surface-300 hover:text-white hover:bg-surface-700 hover:border-surface-500"
            >
              <ArrowUp className="w-4 h-4" />
            </button>
          </div>
        )}
      </div>

      {/* ── 中：可拖拽分隔条 ── */}
      {open && !overlay && (
        <div
          role="separator"
          aria-orientation="vertical"
          aria-label="调整详情栏宽度"
          aria-valuenow={width}
          aria-valuemin={DETAIL_MIN_W}
          aria-valuemax={maxWidth}
          data-help-target="split-resizer"
          tabIndex={0}
          onPointerDown={startResize}
          onDoubleClick={resetWidth}
          onKeyDown={onResizerKeyDown}
          title="拖拽调整详情栏宽度，双击恢复自适应；方向键微调"
          className={`group relative w-1.5 flex-shrink-0 cursor-col-resize rounded-full
            focus:outline-none focus-visible:ring-2 focus-visible:ring-primary-500/70
            ${dragging ? 'bg-primary-500/20' : 'hover:bg-primary-500/10'}`}
        >
          <span className="pointer-events-none absolute inset-y-0 left-1/2 -translate-x-1/2 w-px bg-surface-800 group-hover:bg-primary-500/40" />
          <span className="pointer-events-none absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 h-10 w-[3px] rounded-full bg-surface-700 group-hover:bg-primary-400 transition-colors" />
        </div>
      )}

      {/* ── 右：详情栏（过窄时浮在列表上，点外部收起） ── */}
      {open && overlay && (
        <button
          type="button"
          aria-label="关闭详情栏"
          data-cursor-exempt
          onClick={collapse}
          className="absolute inset-0 z-20 bg-black/40 hover:bg-black/50 transition-colors"
        />
      )}
      {open && (
        <section
          aria-label={detailTitle ? `${detailTitle}详情栏` : '详情栏'}
          data-detail-id={activeId ?? ''}
          data-help-target="split-detail"
          data-ui-glass-panel=""
          data-ui-glass-read=""
          style={{ width }}
          className={`flex flex-col min-h-0 overflow-hidden bg-surface-900 border border-surface-700 animate-slide-up
            ${overlay ? 'absolute inset-y-0 right-0 z-30 rounded-l-xl shadow-2xl' : 'flex-shrink-0 rounded-xl'}`}
        >
          {/* 工具条：标题 + 自定义操作 + 收起 */}
          <div className="flex items-center gap-2 px-3 h-9 flex-shrink-0 border-b border-surface-700 bg-surface-900/95 backdrop-blur-sm">
            <div className="min-w-0 flex-1 truncate text-xs text-surface-400">{detailTitle || '详情'}</div>
            {detailActions}
            <button
              type="button"
              onClick={collapse}
              aria-label="收起详情栏"
              title="收起详情栏（分隔条上按 Esc 也可以）"
              data-help-target="split-collapse"
              className="p-1 rounded text-surface-400 hover:text-white hover:bg-surface-700 transition-colors"
            >
              <PanelRightClose className="w-3.5 h-3.5" />
            </button>
          </div>
          <div ref={panelRef} className="flex-1 min-h-0 overflow-y-auto overflow-x-hidden">
            {detail}
          </div>
        </section>
      )}

      {/* ── 收起后的展开导轨 ── */}
      {collapsed && (
        <button
          type="button"
          ref={railRef}
          onClick={expand}
          aria-label="展开详情栏"
          title="展开详情栏"
          data-help-target="split-expand"
          className="w-8 flex-shrink-0 border-l border-surface-800 flex flex-col items-center justify-center gap-2
            text-surface-500 hover:text-primary-400 hover:bg-surface-800/40 transition-colors"
        >
          <PanelRightOpen className="w-4 h-4" />
          <span className="text-[10px] tracking-widest [writing-mode:vertical-rl]">详情</span>
        </button>
      )}
    </div>
  )
}
