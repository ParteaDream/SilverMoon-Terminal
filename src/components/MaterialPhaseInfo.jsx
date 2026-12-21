// ═════════════════════════════════════════════════════════════════
// MaterialPhaseInfo.jsx — 培养素材栏的「阶段明细」信息按钮
//
// 一个栏目只留一个信息入口：悬停 / 点击按钮展开锚定浮层，
// 按突破节点列出该节点需要的材料与数量，避免逐个材料悬停时不断弹窗。
// 浮层 portal 到 body，用 fixed 定位避开详情栏 overflow；滚动 / 缩放时跟随按钮。
// ═════════════════════════════════════════════════════════════════
import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Info } from 'lucide-react'
import { useDb } from '../context/DbContext'
import useOverlay from '../hooks/useOverlay'

const PANEL_WIDTH = 404
const PANEL_MAX_HEIGHT = 560
const MIN_PANEL_HEIGHT = 160
const EDGE = 8
const GAP = 6
const CLOSE_DELAY = 140

const RARITY_TONES = {
  1: 'bg-gray-500/20',
  2: 'bg-green-500/20',
  3: 'bg-blue-500/20',
  4: 'bg-purple-500/20',
  5: 'bg-amber-500/20',
}

function MaterialIcon({ image, rarity }) {
  const { readImage } = useDb()
  const [src, setSrc] = useState(null)

  useEffect(() => {
    let cancelled = false
    setSrc(null)
    if (!image) return () => { cancelled = true }
    ;(async () => {
      const data = await readImage(image)
      if (!cancelled && data) setSrc(data)
    })()
    return () => { cancelled = true }
  }, [image, readImage])

  if (src) {
    return <img src={src} alt="" className="h-4 w-4 shrink-0 rounded-sm object-cover" draggable={false} />
  }
  return <span className={`h-4 w-4 shrink-0 rounded-sm ${RARITY_TONES[rarity] || 'bg-surface-700'}`} aria-hidden="true" />
}

/**
 * @param {object} props
 * @param {{ key: string, title: string, note?: string, nodes: { label: string, items: object[] }[] }[]} props.groups
 * @param {string} [props.title] 面板标题，同时作为按钮的无障碍名称
 */
export default function MaterialPhaseInfo({ groups = [], title = '培养素材明细' }) {
  const [open, setOpen] = useState(false)
  const [position, setPosition] = useState({
    left: EDGE,
    top: EDGE,
    width: PANEL_WIDTH,
    maxHeight: PANEL_MAX_HEIGHT,
  })
  const triggerRef = useRef(null)
  const panelRef = useRef(null)
  const closeTimerRef = useRef(0)
  const panelId = useId()

  const ov = useOverlay({
    open,
    onClose: () => setOpen(false),
    label: title,
    dialog: false,
    trap: false,
    initialFocus: 'none',
    restoreFocus: false,
  })

  const cancelClose = useCallback(() => {
    if (closeTimerRef.current) {
      window.clearTimeout(closeTimerRef.current)
      closeTimerRef.current = 0
    }
  }, [])

  const closeSoon = useCallback(() => {
    cancelClose()
    closeTimerRef.current = window.setTimeout(() => setOpen(false), CLOSE_DELAY)
  }, [cancelClose])

  const openNow = useCallback(() => {
    cancelClose()
    setOpen(true)
  }, [cancelClose])

  useEffect(() => () => {
    if (closeTimerRef.current) window.clearTimeout(closeTimerRef.current)
  }, [])

  useLayoutEffect(() => {
    if (!open) return undefined
    const update = () => {
      const trigger = triggerRef.current
      if (!trigger) return
      const rect = trigger.getBoundingClientRect()
      const viewportW = window.innerWidth
      const viewportH = window.innerHeight
      const width = Math.min(PANEL_WIDTH, Math.max(220, viewportW - EDGE * 2))
      let left = rect.right - width
      left = Math.min(Math.max(EDGE, left), Math.max(EDGE, viewportW - width - EDGE))

      const spaceBelow = viewportH - rect.bottom - GAP - EDGE
      const spaceAbove = rect.top - GAP - EDGE
      const opensAbove = spaceBelow < 220 && spaceAbove > spaceBelow
      const available = Math.max(MIN_PANEL_HEIGHT, opensAbove ? spaceAbove : spaceBelow)
      const maxHeight = Math.min(PANEL_MAX_HEIGHT, available)

      // 空间不足时固定在按钮上方（用 bottom 定位，内容再高也不会顶出视口）。
      setPosition(opensAbove
        ? { left, width, bottom: viewportH - rect.top + GAP, maxHeight }
        : { left, width, top: rect.bottom + GAP, maxHeight })
    }
    update()
    window.addEventListener('resize', update)
    window.addEventListener('scroll', update, true)
    return () => {
      window.removeEventListener('resize', update)
      window.removeEventListener('scroll', update, true)
    }
  }, [open])

  useEffect(() => {
    if (!open) return undefined
    const onPointerDown = (event) => {
      if (panelRef.current?.contains(event.target)) return
      if (triggerRef.current?.contains(event.target)) return
      setOpen(false)
    }
    document.addEventListener('pointerdown', onPointerDown, true)
    return () => document.removeEventListener('pointerdown', onPointerDown, true)
  }, [open])

  if (!groups.length) return null

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        aria-label={title}
        aria-haspopup="true"
        aria-expanded={open}
        aria-controls={open ? panelId : undefined}
        title="悬停查看每个突破节点的材料用量"
        onMouseEnter={openNow}
        onMouseLeave={closeSoon}
        onClick={openNow}
        onKeyDown={(event) => {
          if (event.key !== 'Escape' || !open) return
          event.preventDefault()
          event.stopPropagation()
          setOpen(false)
        }}
        className="p-1.5 rounded-md text-surface-400 hover:text-primary-400 hover:bg-surface-700 transition-colors"
      >
        <Info className="w-3.5 h-3.5" aria-hidden="true" />
      </button>

      {open && createPortal(
        <div
          id={panelId}
          ref={(node) => { panelRef.current = node; ov.overlayRef(node) }}
          {...ov.overlayProps}
          role="group"
          onMouseEnter={cancelClose}
          onMouseLeave={closeSoon}
          className="fixed flex flex-col overflow-hidden rounded-xl border border-surface-700 bg-surface-900/95 p-3 text-left shadow-2xl backdrop-blur animate-fade-in"
          style={{ ...position, zIndex: 100 }}
        >
          <div className="flex shrink-0 items-center justify-between gap-2 border-b border-surface-700/60 pb-2">
            <div className="flex items-center gap-1.5">
              <Info className="h-3.5 w-3.5 text-primary-400" aria-hidden="true" />
              <span className="text-xs font-semibold text-surface-100">{title}</span>
            </div>
            <span className="text-[10px] text-surface-500">按突破节点</span>
          </div>

          <div className="-mr-1 min-h-0 flex-1 space-y-3 overflow-y-auto overscroll-contain pt-2 pr-1">
            {groups.map(group => (
              <section key={group.key}>
                <div className="mb-1.5 flex items-baseline justify-between gap-2">
                  <h3 className="text-[11px] font-medium text-surface-300">{group.title}</h3>
                  {group.note && <span className="text-[10px] text-surface-500">{group.note}</span>}
                </div>
                <div className="space-y-1">
                  {group.nodes.map(node => (
                    <div key={node.label} className="flex gap-2 rounded-md bg-surface-800/50 px-2 py-1.5">
                      <span className="w-14 shrink-0 pt-0.5 text-[10px] tabular-nums text-surface-400">{node.label}</span>
                      <div className="flex min-w-0 flex-1 flex-wrap gap-1">
                        {node.items.map(item => (
                          <span
                            key={item.materialId ?? item.name}
                            className="inline-flex max-w-full items-center gap-1 rounded bg-surface-700/50 py-0.5 pl-0.5 pr-1.5 text-[10px] leading-4 text-surface-300"
                          >
                            <MaterialIcon image={item.image} rarity={item.rarity} />
                            <span className="min-w-0 max-w-[9rem] truncate">{item.name}</span>
                            <span className="shrink-0 font-medium tabular-nums text-surface-100">×{item.qty}</span>
                          </span>
                        ))}
                      </div>
                    </div>
                  ))}
                </div>
              </section>
            ))}
          </div>
        </div>,
        document.body,
      )}
    </>
  )
}
