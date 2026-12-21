// ═════════════════════════════════════════════════════════════════
// VoiceVolumeControl.jsx — 角色语音音量弹层
//
// 锚定式 popover：触发按钮 + fixed 面板（portal 到 body），
// 避免被播放器底栏 / 滚动容器裁切。面板内是原生 range，
// 键盘方向键可调，Esc 关闭，点击面板外关闭。
// ═════════════════════════════════════════════════════════════════
import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Volume1, Volume2, VolumeX } from 'lucide-react'
import useOverlay from '../hooks/useOverlay'

const PANEL_WIDTH = 244
const EDGE = 8
const GAP = 8

function clampPercent(value) {
  const num = Math.round(Number(value) * 100)
  if (!Number.isFinite(num)) return 100
  return Math.min(100, Math.max(0, num))
}

export default function VoiceVolumeControl({
  volume = 1,
  muted = false,
  onChange,
  onToggleMute,
  accent = 'rgb(125 211 252)',
  buttonClassName = '',
  buttonStyle,
  compact = false,
  panelZIndex = 300,
}) {
  const [open, setOpen] = useState(false)
  const [pos, setPos] = useState({ top: 0, left: 0 })
  const triggerRef = useRef(null)
  const panelRef = useRef(null)
  const panelId = useId()
  const percent = clampPercent(volume)

  const ov = useOverlay({
    open,
    onClose: () => setOpen(false),
    label: '音量调节',
    dialog: false,
    initialFocus: '[data-voice-volume-slider]',
  })

  useLayoutEffect(() => {
    if (!open) return undefined
    const update = () => {
      const trigger = triggerRef.current
      if (!trigger) return
      const rect = trigger.getBoundingClientRect()
      const width = panelRef.current?.offsetWidth || PANEL_WIDTH
      const height = panelRef.current?.offsetHeight || 118
      const viewportW = window.innerWidth
      const viewportH = window.innerHeight
      let left = rect.left + rect.width / 2 - width / 2
      left = Math.min(Math.max(EDGE, left), Math.max(EDGE, viewportW - width - EDGE))
      const spaceAbove = rect.top - EDGE
      const spaceBelow = viewportH - rect.bottom - EDGE
      let top
      if (spaceAbove >= height + GAP || spaceAbove >= spaceBelow) {
        top = rect.top - height - GAP
      } else {
        top = rect.bottom + GAP
      }
      top = Math.min(Math.max(EDGE, top), Math.max(EDGE, viewportH - height - EDGE))
      setPos({ top, left })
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

  const Icon = muted || percent === 0 ? VolumeX : percent < 50 ? Volume1 : Volume2

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        onClick={() => setOpen(value => !value)}
        aria-label={muted ? `音量 ${percent}%，已静音` : `音量 ${percent}%`}
        aria-haspopup="true"
        aria-expanded={open}
        aria-controls={open ? panelId : undefined}
        title={muted ? `音量 ${percent}%（已静音）` : `音量 ${percent}%`}
        className={`relative flex shrink-0 items-center justify-center rounded-lg transition-colors ${
          compact ? 'h-7 w-7' : 'h-8 w-8'
        } ${buttonClassName}`}
        style={buttonStyle}
      >
        <Icon className={compact ? 'h-3.5 w-3.5' : 'h-4 w-4'} aria-hidden="true" />
        {muted && (
          <span className="absolute bottom-1 right-1 h-1 w-1 rounded-full bg-rose-400" aria-hidden="true" />
        )}
      </button>

      {open && createPortal(
        <div
          id={panelId}
          ref={(node) => { panelRef.current = node; ov.overlayRef(node) }}
          {...ov.overlayProps}
          role="group"
          data-voice-volume-panel=""
          className="fixed w-[244px] rounded-2xl border border-white/10 p-3 text-white shadow-2xl"
          style={{
            top: pos.top,
            left: pos.left,
            zIndex: panelZIndex,
            background: 'rgba(15, 23, 42, 0.96)',
            boxShadow: '0 20px 50px -12px rgba(0, 0, 0, 0.7)',
            backdropFilter: 'blur(18px)',
            WebkitBackdropFilter: 'blur(18px)',
          }}
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-medium text-white/60">音量</span>
            <span className="text-[11px] tabular-nums" style={{ color: muted ? 'rgba(255,255,255,.45)' : accent }}>
              {muted ? '已静音' : `${percent}%`}
            </span>
          </div>
          <div className="mt-2 flex items-center gap-2.5">
            <button
              type="button"
              onClick={() => onToggleMute?.()}
              aria-label={muted ? '取消静音' : '静音'}
              title={muted ? '取消静音' : '静音'}
              className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-md transition-colors ${
                muted ? 'bg-rose-500/15 text-rose-300' : 'text-white/60 hover:bg-white/10 hover:text-white'
              }`}
            >
              {muted ? <VolumeX className="h-3.5 w-3.5" aria-hidden="true" /> : <Volume2 className="h-3.5 w-3.5" aria-hidden="true" />}
            </button>
            <div className="flex h-6 min-w-0 flex-1 items-center">
              <input
                type="range"
                min="0"
                max="100"
                step="1"
                value={percent}
                onChange={(event) => onChange?.(Number(event.target.value) / 100)}
                data-voice-volume-slider=""
                className="os-glass-range w-full"
                style={{ accentColor: accent }}
                aria-label="音量"
                aria-valuetext={`${percent}%`}
              />
            </div>
          </div>
          <div className="mt-1.5 flex items-center justify-between text-[9px] text-white/35">
            <span>静音</span>
            <span>最大</span>
          </div>
        </div>,
        document.body,
      )}
    </>
  )
}
