import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Maximize2, X, ZoomIn, ZoomOut } from 'lucide-react'
import { useData } from '../lib/DataProvider'
import { hdImageUrl, imageUrl } from '../lib/images'

const MIN_ZOOM = 1
const MAX_ZOOM = 3

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value))
}

/**
 * Full-screen photo viewer used for version wallpapers, character splash art
 * and weapon art. Supports double tap/click, wheel, pinch, pan and swipe-down.
 */
export default function PhotoViewer({ open, name, title = '', onClose }) {
  const { imageMeta, imageHdMeta } = useData()
  const url = hdImageUrl(imageHdMeta, name) || imageUrl(imageMeta, name)
  const stageRef = useRef(null)
  const onCloseRef = useRef(onClose)
  const gesture = useRef(null)
  const lastTap = useRef(0)
  const [zoom, setZoom] = useState({ scale: 1, x: 0, y: 0 })
  const [dragY, setDragY] = useState(0)
  const [failed, setFailed] = useState(false)

  useEffect(() => { onCloseRef.current = onClose }, [onClose])

  useEffect(() => {
    if (!open) return
    setZoom({ scale: 1, x: 0, y: 0 })
    setDragY(0)
    setFailed(false)
    const previous = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    const onKey = event => {
      if (event.key === 'Escape') onCloseRef.current?.()
    }
    window.addEventListener('keydown', onKey)
    return () => {
      document.body.style.overflow = previous
      window.removeEventListener('keydown', onKey)
    }
  }, [open, name])

  if (!open) return null

  const setScale = (scale, x = 0, y = 0) => {
    setZoom({ scale: clamp(scale, MIN_ZOOM, MAX_ZOOM), x, y })
  }

  const toggleZoom = () => {
    setZoom(current => current.scale > 1 ? { scale: 1, x: 0, y: 0 } : { scale: 2, x: 0, y: 0 })
  }

  const clampPan = (x, y, scale) => {
    const stage = stageRef.current
    if (!stage || scale <= 1) return { x: 0, y: 0 }
    const maxX = (stage.clientWidth * (scale - 1)) / 2
    const maxY = (stage.clientHeight * (scale - 1)) / 2
    return { x: clamp(x, -maxX, maxX), y: clamp(y, -maxY, maxY) }
  }

  const onTouchStart = event => {
    if (event.touches.length === 2) {
      const [a, b] = event.touches
      gesture.current = {
        type: 'pinch',
        startDistance: Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY),
        startScale: zoom.scale,
      }
      return
    }
    const touch = event.touches[0]
    if (!touch) return
    gesture.current = {
      type: 'pan',
      startX: touch.clientX,
      startY: touch.clientY,
      baseX: zoom.x,
      baseY: zoom.y,
      moved: false,
      dy: 0,
    }
  }

  const onTouchMove = event => {
    if (gesture.current?.type === 'pinch' && event.touches.length === 2) {
      const [a, b] = event.touches
      const distance = Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY)
      const next = clamp(gesture.current.startScale * (distance / gesture.current.startDistance), MIN_ZOOM, MAX_ZOOM)
      setZoom(current => ({ ...current, scale: next, ...(next === 1 ? { x: 0, y: 0 } : {}) }))
      return
    }
    if (gesture.current?.type !== 'pan') return
    const touch = event.touches[0]
    if (!touch) return
    const dx = touch.clientX - gesture.current.startX
    const dy = touch.clientY - gesture.current.startY
    if (Math.abs(dx) > 4 || Math.abs(dy) > 4) gesture.current.moved = true
    if (zoom.scale > 1) {
      const next = clampPan(gesture.current.baseX + dx, gesture.current.baseY + dy, zoom.scale)
      setZoom(current => ({ ...current, ...next }))
    } else {
      gesture.current.dy = Math.max(0, dy)
      setDragY(Math.max(0, dy))
    }
  }

  const onTouchEnd = () => {
    const current = gesture.current
    gesture.current = null
    if (!current) return
    if (current.type === 'pan' && zoom.scale === 1 && current.dy > 110) {
      onClose?.()
      return
    }
    setDragY(0)
    if (current.type === 'pan' && !current.moved) {
      const now = Date.now()
      if (now - lastTap.current < 320) {
        lastTap.current = 0
        toggleZoom()
      } else {
        lastTap.current = now
      }
    }
  }

  const onWheel = event => {
    if (!event.ctrlKey && Math.abs(event.deltaY) < 4) return
    event.preventDefault()
    const next = clamp(zoom.scale + (event.deltaY < 0 ? 0.25 : -0.25), MIN_ZOOM, MAX_ZOOM)
    setZoom(current => ({ ...current, scale: next, ...(next === 1 ? { x: 0, y: 0 } : {}) }))
  }

  const startMousePan = event => {
    if (event.pointerType !== 'mouse' || event.button !== 0 || zoom.scale <= 1) return
    event.currentTarget.setPointerCapture?.(event.pointerId)
    gesture.current = {
      type: 'mouse',
      startX: event.clientX,
      startY: event.clientY,
      baseX: zoom.x,
      baseY: zoom.y,
    }
  }

  const moveMousePan = event => {
    if (gesture.current?.type !== 'mouse') return
    const next = clampPan(
      gesture.current.baseX + event.clientX - gesture.current.startX,
      gesture.current.baseY + event.clientY - gesture.current.startY,
      zoom.scale,
    )
    setZoom(current => ({ ...current, ...next }))
  }

  const endMousePan = () => {
    if (gesture.current?.type === 'mouse') gesture.current = null
  }

  return createPortal(
    <div className="photo-viewer" role="dialog" aria-modal="true" aria-label={title || '图片预览'} data-no-swipe>
      <div className="photo-viewer-top">
        <span>{title || '图片预览'}</span>
        <button type="button" className="icon-btn photo-close" onClick={onClose} aria-label="关闭">
          <X size={20} />
        </button>
      </div>
      <div
        ref={stageRef}
        className={`photo-stage ${zoom.scale > 1 ? 'is-zoomed' : ''}`}
        onDoubleClick={toggleZoom}
        onWheel={onWheel}
        onTouchStart={onTouchStart}
        onTouchMove={onTouchMove}
        onTouchEnd={onTouchEnd}
        onTouchCancel={onTouchEnd}
        onPointerDown={startMousePan}
        onPointerMove={moveMousePan}
        onPointerUp={endMousePan}
        onPointerCancel={endMousePan}
      >
        {url && !failed ? (
          <img
            className="photo-image"
            src={url}
            alt={title || name || ''}
            draggable={false}
            style={{
              transform: `translate3d(${zoom.x}px, ${zoom.y + dragY}px, 0) scale(${zoom.scale})`,
              transition: gesture.current ? 'none' : undefined,
              opacity: 1 - Math.min(0.5, dragY / 500),
            }}
            onError={() => setFailed(true)}
          />
        ) : (
          <div className="photo-fallback"><Maximize2 size={30} /><span>图片暂不可用</span></div>
        )}
      </div>
      <div className="photo-controls" onClick={event => event.stopPropagation()}>
        <button type="button" className="icon-btn" onClick={() => setScale(Math.max(1, zoom.scale - 0.5), zoom.x, zoom.y)} aria-label="缩小" disabled={zoom.scale <= 1}>
          <ZoomOut size={17} />
        </button>
        <span>{Math.round(zoom.scale * 100)}%</span>
        <button type="button" className="icon-btn" onClick={() => setScale(Math.min(3, zoom.scale + 0.5), zoom.x, zoom.y)} aria-label="放大" disabled={zoom.scale >= 3}>
          <ZoomIn size={17} />
        </button>
      </div>
      <p className="photo-hint">双击放大 · 双指缩放 · 下滑关闭</p>
    </div>,
    document.body,
  )
}
