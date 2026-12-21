// ═════════════════════════════════════════════════════════════════
// GallerySizeControl.jsx — 画廊卡片大小的界面控件（7 个画廊板块共用）
//
// 放在各板块工具栏「表格/画廊」切换按钮旁边：点开是一块小面板，
// 里面是滑块 + 四档快捷档位 + 恢复默认；面板外任意处点击或 Esc 关闭。
//
// ⚠️ 面板走 portal + fixed 定位，不用「按钮旁边的 absolute」：
//   小窗（或工具栏换行）时按钮可能被挤到内容区最左边，absolute right-0 会让面板
//   向左探出滚动容器，被容器 overflow 裁掉、或被左侧板块侧栏盖住（用户反馈）。
//   现在按按钮实测位置摆：默认右对齐按钮；左边放不下就改成左对齐按钮；
//   无论哪种都夹在「侧栏右缘 … 窗口右缘」之间，并在滚动/改窗口大小时跟着按钮走。
// 同一个缩放也能用 Ctrl（macOS 上 ⌘）+ 滚轮直接调，两种入口写的是同一份值
// （见 hooks/useGallerySize.js），所以无论从哪边调，改动都会立刻反映到另一边。
//
// 面板上给出的两个数字是有意区分的：
//   「默认 150px」= 基准库里的默认最小格宽（开发者工具栏调它，随基准库走）
//   「当前 188px」= 默认 × 本机缩放（用户调的就是这个倍数）
// 用户侧只改倍数、不改默认值，换基准库或别人分享的基准库都不会被本地口味污染。
// ═════════════════════════════════════════════════════════════════
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { RotateCcw, SlidersHorizontal } from 'lucide-react'
import useOverlay from '../hooks/useOverlay'
import {
  SCALE_MAX, SCALE_MIN, SCALE_PRESETS, SCALE_STEP, clampScale, formatScale,
} from '../utils/gallerySize.mjs'

/** 缩放读数的浮层提示：Ctrl+滚轮时工具栏可能不在视野里，需要就地给个反馈 */
function SizeToast({ scale }) {
  return (
    <div
      role="status"
      aria-live="polite"
      className="pointer-events-none fixed bottom-16 left-1/2 -translate-x-1/2 z-[300]
                 px-3.5 py-2 rounded-xl bg-surface-900/95 border border-white/10 shadow-2xl
                 text-xs text-surface-200 animate-fade-in"
    >
      卡片大小 <span className="font-semibold text-primary-300">{formatScale(scale)}</span>
      <span className="text-surface-500 ml-2">Ctrl+滚轮可继续缩放</span>
    </div>
  )
}

/** 面板宽度（与下面的 w-[232px] 保持一致；测量不到时用它兜底算对齐） */
const PANEL_W = 232
/** 面板与窗口/侧栏之间至少留的空隙 */
const EDGE = 8

export default function GallerySizeControl({
  scale = 1, base = 150, min = 150, setScale, reset, isDefault = true, label = '卡片大小',
}) {
  const [open, setOpen] = useState(false)
  const [toast, setToast] = useState(false)
  const [pos, setPos] = useState(null)     // { left, top }（fixed 坐标），量到之前不显示
  const panelRef = useRef(null)
  const triggerRef = useRef(null)
  const firstScaleRef = useRef(true)

  const close = useCallback(() => setOpen(false), [])
  // trap 保持开启：Esc 与「页面快捷键在浮层打开时屏蔽」都由它负责（见 hooks/useOverlay.js）
  const ov = useOverlay({ open, onClose: close, label: `画廊${label}`, dialog: false, initialFocus: 'none' })
  const overlayRef = ov.overlayRef
  // 稳定引用的回调 ref：写成内联箭头函数的话每次渲染都会先解绑再重绑，
  // useOverlay 在打开瞬间读 overlayElRef.current 就会读到 null（初始聚焦/圈闭失效）
  const setPanel = useCallback((node) => { panelRef.current = node; overlayRef(node) }, [overlayRef])

  /**
   * 按按钮实测位置摆面板（fixed 坐标）
   *
   * 左边界取 `main` 的左缘：两侧布局里 main 就在左侧板块侧栏右边，
   * 这样面板永远不会滑到侧栏底下去。右边放不下时优先「左对齐按钮」，
   * 再不行才夹到窗口内（宁可压住按钮也不出屏）。
   */
  const place = useCallback(() => {
    const btn = triggerRef.current
    if (!btn) return
    const r = btn.getBoundingClientRect()
    const panel = panelRef.current
    const w = panel?.offsetWidth || PANEL_W
    const h = panel?.offsetHeight || 236
    const mainLeft = document.querySelector('main')?.getBoundingClientRect().left ?? 0
    const minLeft = Math.max(EDGE, mainLeft + EDGE)
    const maxLeft = Math.max(minLeft, window.innerWidth - w - EDGE)
    // 默认右对齐按钮；左边放不下就改成左对齐按钮
    let left = r.right - w
    if (left < minLeft) left = r.left
    left = Math.min(Math.max(left, minLeft), maxLeft)
    // 下方放不下就翻到按钮上方
    let top = r.bottom + EDGE
    if (top + h > window.innerHeight - EDGE) {
      top = Math.max(EDGE, r.top - h - EDGE)
    }
    setPos(prev => (prev && prev.left === left && prev.top === top ? prev : { left, top }))
  }, [])

  // 打开后先量再画（layout 阶段，paint 之前，不会闪到别处）
  useLayoutEffect(() => {
    if (!open) { setPos(null); return }
    place()
  })

  // 面板是 fixed：滚动/改窗口大小时跟着按钮挪，别让它飘在原地
  useEffect(() => {
    if (!open) return undefined
    const onScroll = () => place()
    window.addEventListener('scroll', onScroll, true)
    window.addEventListener('resize', onScroll)
    return () => {
      window.removeEventListener('scroll', onScroll, true)
      window.removeEventListener('resize', onScroll)
    }
  }, [open, place])

  // 面板外按下即关闭。不用整屏透明遮罩：那会在每个板块里多出一个无语义的固定层。
  useEffect(() => {
    if (!open) return undefined
    const onDown = (e) => {
      const t = e.target
      if (panelRef.current?.contains(t)) return
      if (t?.closest?.('[data-gallery-size-trigger]')) return
      setOpen(false)
    }
    document.addEventListener('pointerdown', onDown, true)
    return () => document.removeEventListener('pointerdown', onDown, true)
  }, [open])

  // 缩放变化（滑块或 Ctrl+滚轮）时冒一下读数，1 秒后自己消失；首帧不冒
  useEffect(() => {
    if (firstScaleRef.current) { firstScaleRef.current = false; return undefined }
    setToast(true)
    const t = setTimeout(() => setToast(false), 1000)
    return () => clearTimeout(t)
  }, [scale])

  const pct = Math.round(clampScale(scale) * 100)

  return (
    <div className="relative">
      <button
        type="button"
        ref={triggerRef}
        data-gallery-size-trigger=""
        data-help-target="gallery-size"
        onClick={() => setOpen(o => !o)}
        aria-label={`画廊${label}（Ctrl+滚轮可直接缩放）`}
        aria-expanded={open}
        title={`画廊${label}（Ctrl+滚轮可直接缩放）`}
        className={`flex items-center gap-1 px-2 py-1.5 rounded-lg border text-xs transition-colors ${
          open || !isDefault
            ? 'bg-primary-500/10 text-primary-300 border-primary-500/25'
            : 'text-surface-400 hover:text-surface-200 hover:bg-surface-800 border-surface-700'
        }`}
      >
        <SlidersHorizontal className="w-3.5 h-3.5" />
        <span className="font-mono tabular-nums">{pct}%</span>
      </button>

      {open && createPortal(
        <div
          ref={setPanel}
          data-gallery-size-panel=""
          {...ov.overlayProps}
          style={{ position: 'fixed', left: pos ? pos.left : 0, top: pos ? pos.top : 0, visibility: pos ? 'visible' : 'hidden' }}
          className="z-[120] w-[232px] p-3 rounded-xl
                     bg-surface-900/95 border border-surface-700 shadow-2xl backdrop-blur-xl animate-scale-in"
        >
          <div className="flex items-center justify-between mb-2">
            <span className="text-[11px] font-semibold text-surface-200">画廊{label}</span>
            <span className="text-[11px] font-mono text-primary-300 tabular-nums">{pct}%</span>
          </div>

          {/* 滑块 + 两端步进 */}
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setScale?.(s => clampScale(s - SCALE_STEP))}
              disabled={scale <= SCALE_MIN}
              aria-label="缩小卡片"
              title="缩小卡片"
              className="p-1 rounded-md text-surface-400 hover:text-surface-100 hover:bg-surface-700
                         disabled:opacity-30 disabled:hover:bg-transparent transition-colors"
            >
              <span className="block w-3 h-3 leading-none text-center font-bold">−</span>
            </button>
            <input
              type="range"
              min={Math.round(SCALE_MIN * 100)}
              max={Math.round(SCALE_MAX * 100)}
              step={Math.round(SCALE_STEP * 100)}
              value={pct}
              onChange={e => setScale?.(Number(e.target.value) / 100)}
              aria-label={`画廊${label}缩放比例`}
              className="flex-1 h-1.5 accent-primary-500 cursor-pointer"
            />
            <button
              type="button"
              onClick={() => setScale?.(s => clampScale(s + SCALE_STEP))}
              disabled={scale >= SCALE_MAX}
              aria-label="放大卡片"
              title="放大卡片"
              className="p-1 rounded-md text-surface-400 hover:text-surface-100 hover:bg-surface-700
                         disabled:opacity-30 disabled:hover:bg-transparent transition-colors"
            >
              <span className="block w-3 h-3 leading-none text-center font-bold">+</span>
            </button>
          </div>

          {/* 快捷档位 */}
          <div className="flex items-center gap-1 mt-2.5">
            {SCALE_PRESETS.map(p => {
              const active = Math.abs(scale - p.value) < 0.001
              return (
                <button
                  key={p.value}
                  type="button"
                  onClick={() => setScale?.(p.value)}
                  className={`flex-1 py-1 rounded-md text-[10px] transition-colors ${
                    active
                      ? 'bg-primary-500/20 text-primary-200 border border-primary-500/30'
                      : 'bg-surface-800/60 text-surface-400 hover:text-surface-200 hover:bg-surface-700 border border-transparent'
                  }`}
                >
                  {p.label}
                </button>
              )
            })}
          </div>

          {/* 默认值 / 当前值：默认值来自基准库，改它要去开发者工具栏 */}
          <div className="flex items-center justify-between mt-2.5 pt-2 border-t border-surface-700/60">
            <span className="text-[10px] text-surface-500">
              默认 <span className="font-mono text-surface-400">{base}px</span>
              <span className="mx-1 text-surface-600">→</span>
              当前 <span className="font-mono text-surface-300">{min}px</span>
            </span>
            <button
              type="button"
              onClick={() => reset?.()}
              disabled={isDefault}
              title="恢复默认大小"
              className="flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] text-surface-400
                         hover:text-surface-200 hover:bg-surface-700 disabled:opacity-30
                         disabled:hover:bg-transparent transition-colors"
            >
              <RotateCcw className="w-3 h-3" />
              恢复
            </button>
          </div>

          <p className="text-[10px] text-surface-600 mt-1.5 leading-relaxed">
            Ctrl（⌘）+ 滚轮也可缩放；默认值由开发者工具栏写入基准库。
          </p>
        </div>,
        document.body,
      )}

      {/* 读数提示也走 portal：它若落在带 transform / will-change 的祖先里，
          position:fixed 会改成相对那个祖先定位（页面容器上就有动画类） */}
      {toast && createPortal(<SizeToast scale={scale} />, document.body)}
    </div>
  )
}
