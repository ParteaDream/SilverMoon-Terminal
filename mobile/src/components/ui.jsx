import { useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { ChevronLeft, Search, X } from 'lucide-react'
import { useData } from '../lib/DataProvider'
import { imageBase, imageColor, imageUrl } from '../lib/images'
import { richTextHtml } from '../lib/format'
import { useBack } from '../lib/useBack'

export function Img({ name, alt = '', className = '', ratio, rounded = 16, eager = false, fit = 'cover', icon = null, style: extraStyle }) {
  const { imageMeta } = useData()
  const url = imageUrl(imageMeta, name)
  const color = imageColor(imageMeta, name)
  const [failed, setFailed] = useState(false)
  const style = {
    borderRadius: rounded,
    aspectRatio: ratio,
    background: `radial-gradient(120% 120% at 30% 15%, ${color}, #101528 72%)`,
    objectFit: fit,
    ...extraStyle,
  }
  if (!url || failed) {
    return (
      <div className={`img-fallback ${className}`} style={style} aria-label={alt || '暂无图片'}>
        {icon ? <span className="img-fallback-icon">{icon}</span> : <span className="img-fallback-moon" />}
      </div>
    )
  }
  return (
    <img
      src={url}
      alt={alt}
      className={className}
      style={style}
      loading={eager ? 'eager' : 'lazy'}
      decoding="async"
      draggable={false}
      onError={() => setFailed(true)}
    />
  )
}

export function Glass({ as: Tag = 'div', className = '', children, ...rest }) {
  return <Tag className={`glass ${className}`} {...rest}>{children}</Tag>
}

export function PageHeader({ title, subtitle, back = false, right = null, floating = false, onBack }) {
  const fallbackBack = useBack('/')
  return (
    <header className={`topbar ${floating ? 'topbar-floating' : ''}`}>
      <div className="topbar-row">
        <div className="topbar-left">
          {back ? (
            <button type="button" className="icon-btn" onClick={onBack || fallbackBack} aria-label="返回">
              <ChevronLeft size={22} />
            </button>
          ) : null}
          <div className="topbar-titles">
            {subtitle ? <span className="topbar-kicker">{subtitle}</span> : null}
            <h1>{title}</h1>
          </div>
        </div>
        {right ? <div className="topbar-right">{right}</div> : null}
      </div>
    </header>
  )
}

export function SectionTitle({ children, action = null, kicker = '' }) {
  return (
    <div className="section-title">
      <div>
        {kicker ? <span className="section-kicker">{kicker}</span> : null}
        <h2>{children}</h2>
      </div>
      {action}
    </div>
  )
}

export function Chip({ active = false, children, onClick, color, className = '' }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`chip ${active ? 'chip-on' : ''} ${className}`}
      style={active && color ? { borderColor: `${color}88`, color, background: `${color}1f` } : undefined}
    >
      {children}
    </button>
  )
}

export function Segmented({ options, value, onChange }) {
  return (
    <div className="segmented" role="tablist">
      {options.map(option => (
        <button
          key={option.key}
          type="button"
          role="tab"
          aria-selected={value === option.key}
          className={value === option.key ? 'on' : ''}
          onClick={() => onChange(option.key)}
        >
          {option.label}
          {option.count != null ? <span className="seg-count">{option.count}</span> : null}
        </button>
      ))}
    </div>
  )
}

export function SearchField({ value, onChange, placeholder = '搜索', autoFocus = false }) {
  return (
    <label className="search-field glass">
      <Search size={17} />
      <input
        value={value}
        onChange={event => onChange(event.target.value)}
        placeholder={placeholder}
        autoFocus={autoFocus}
        autoCapitalize="off"
        autoCorrect="off"
        spellCheck={false}
      />
      {value ? (
        <button type="button" aria-label="清空" onClick={() => onChange('')} className="search-clear">
          <X size={14} />
        </button>
      ) : null}
    </label>
  )
}

export function Loading({ label = '正在整理资料…', progress }) {
  return (
    <div className="loading-block">
      <div className="loading-moon" />
      <span>{label}</span>
      {progress != null ? (
        <div className="progress">
          <i style={{ width: `${Math.round(progress * 100)}%` }} />
        </div>
      ) : null}
    </div>
  )
}

export function Empty({ title = '没有找到结果', hint = '换个关键词或筛选条件试试。', icon = '✦' }) {
  return (
    <div className="empty-block">
      <span className="empty-icon">{icon}</span>
      <strong>{title}</strong>
      <p>{hint}</p>
    </div>
  )
}

export function ErrorState({ message }) {
  return (
    <div className="empty-block">
      <span className="empty-icon">!</span>
      <strong>资料库载入失败</strong>
      <p>{message}</p>
    </div>
  )
}

export function RichText({ text, notes, className = '' }) {
  const [activeNote, setActiveNote] = useState(null)
  const html = useMemo(() => richTextHtml(text), [text])

  if (!text) return null

  const openNote = event => {
    const el = event.target.closest?.('.note')
    if (!el) return
    const title = el.dataset.note || el.textContent?.trim() || '附注'
    setActiveNote({ title, content: notes?.[title] || title })
  }

  return (
    <>
      <div
        className={`rich-text ${className}`}
        onClick={openNote}
        onKeyDown={event => {
          if ((event.key === 'Enter' || event.key === ' ') && event.target.closest?.('.note')) {
            event.preventDefault()
            openNote(event)
          }
        }}
        dangerouslySetInnerHTML={{ __html: html }}
      />
      <Sheet
        open={Boolean(activeNote)}
        onClose={() => setActiveNote(null)}
        title={activeNote?.title || '说明'}
      >
        <div className="note-sheet">
          <RichText text={activeNote?.content || ''} />
        </div>
      </Sheet>
    </>
  )
}

export function Sheet({ open, onClose, title, children, footer = null, tall = false }) {
  const [dragY, setDragY] = useState(0)
  const [dragging, setDragging] = useState(false)
  const [dragged, setDragged] = useState(false)
  const [closing, setClosing] = useState(false)
  const sheetRef = useRef(null)
  const bodyRef = useRef(null)
  const closeTimer = useRef(null)
  const closeRef = useRef(onClose)
  const suppressClick = useRef(false)
  const suppressTimer = useRef(null)
  const gesture = useRef({ active: false, started: false, startX: 0, startY: 0, lastY: 0, startedAt: 0, fromBody: false })

  useEffect(() => { closeRef.current = onClose }, [onClose])

  useEffect(() => {
    if (!open) return undefined
    setDragY(0)
    setDragging(false)
    setDragged(false)
    setClosing(false)
    suppressClick.current = false
    const previous = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    const onKey = event => { if (event.key === 'Escape') closeRef.current?.() }
    window.addEventListener('keydown', onKey)
    return () => {
      document.body.style.overflow = previous
      window.removeEventListener('keydown', onKey)
    }
  }, [open])

  useEffect(() => () => {
    if (closeTimer.current) clearTimeout(closeTimer.current)
    if (suppressTimer.current) clearTimeout(suppressTimer.current)
  }, [])

  const canStartDrag = target => {
    if (!target || target.closest?.('input, textarea, select, [contenteditable="true"], [data-no-sheet-drag]')) return false
    const body = bodyRef.current
    return !(body && body.contains(target) && body.scrollTop > 1)
  }

  const finishDrag = (dy, elapsed) => {
    const height = sheetRef.current?.offsetHeight || 560
    const closeDistance = Math.min(240, Math.max(160, height * 0.28))
    setDragging(false)
    if (dy > closeDistance || dy > height * 0.55 || dy / Math.max(1, elapsed) > 0.7) {
      setClosing(true)
      setDragY(Math.max(height, dy))
      if (closeTimer.current) clearTimeout(closeTimer.current)
      closeTimer.current = setTimeout(() => closeRef.current?.(), 280)
    } else {
      setDragY(0)
    }
  }

  const markSuppressed = () => {
    suppressClick.current = true
    if (suppressTimer.current) clearTimeout(suppressTimer.current)
    suppressTimer.current = setTimeout(() => { suppressClick.current = false }, 280)
  }

  // Native touch handling: whole sheet is draggable, but inner scrolling wins
  // unless the gesture starts at the top and moves downward.
  useEffect(() => {
    if (!open) return undefined
    const node = sheetRef.current
    if (!node) return undefined

    const start = event => {
      if (event.touches.length !== 1) return
      if (!canStartDrag(event.target)) return
      const touch = event.touches[0]
      gesture.current = {
        active: true,
        started: false,
        startX: touch.clientX,
        startY: touch.clientY,
        lastY: touch.clientY,
        startedAt: performance.now(),
        fromBody: Boolean(bodyRef.current?.contains(event.target)),
      }
    }
    const move = event => {
      const state = gesture.current
      if (!state.active) return
      const touch = event.touches[0]
      if (!touch) return
      const dx = touch.clientX - state.startX
      const dy = touch.clientY - state.startY
      if (!state.started) {
        if (dy < 8 || Math.abs(dy) <= Math.abs(dx)) return
        if (state.fromBody && (bodyRef.current?.scrollTop || 0) > 1) {
          state.active = false
          return
        }
        state.started = true
        setDragging(true)
        setDragged(true)
      }
      if (event.cancelable) event.preventDefault()
      state.lastY = touch.clientY
      setDragY(Math.max(0, dy))
    }
    const end = () => {
      const state = gesture.current
      if (!state.active) return
      state.active = false
      if (!state.started) return
      const dy = Math.max(0, state.lastY - state.startY)
      const elapsed = Math.max(1, performance.now() - state.startedAt)
      if (dy > 6) markSuppressed()
      finishDrag(dy, elapsed)
    }
    const cancel = () => {
      gesture.current.active = false
      gesture.current.started = false
      setDragging(false)
      setDragY(0)
    }
    const click = event => {
      if (!suppressClick.current) return
      event.preventDefault()
      event.stopPropagation()
      suppressClick.current = false
    }

    node.addEventListener('touchstart', start, { passive: true })
    node.addEventListener('touchmove', move, { passive: false })
    node.addEventListener('touchend', end, { passive: true })
    node.addEventListener('touchcancel', cancel, { passive: true })
    node.addEventListener('click', click, true)
    return () => {
      node.removeEventListener('touchstart', start)
      node.removeEventListener('touchmove', move)
      node.removeEventListener('touchend', end)
      node.removeEventListener('touchcancel', cancel)
      node.removeEventListener('click', click, true)
    }
  }, [open])

  const pointerStart = event => {
    if (event.pointerType === 'touch') return
    if (!canStartDrag(event.target)) return
    gesture.current = {
      active: true,
      started: false,
      startX: event.clientX,
      startY: event.clientY,
      lastY: event.clientY,
      startedAt: performance.now(),
      fromBody: Boolean(bodyRef.current?.contains(event.target)),
    }
    try { event.currentTarget.setPointerCapture?.(event.pointerId) } catch (_) {}
  }
  const pointerMove = event => {
    const state = gesture.current
    if (!state.active) return
    const dx = event.clientX - state.startX
    const dy = event.clientY - state.startY
    if (!state.started) {
      if (dy < 8 || Math.abs(dy) <= Math.abs(dx)) return
      state.started = true
      setDragging(true)
      setDragged(true)
    }
    event.preventDefault()
    state.lastY = event.clientY
    setDragY(Math.max(0, dy))
  }
  const pointerEnd = () => {
    const state = gesture.current
    if (!state.active) return
    state.active = false
    if (!state.started) return
    const dy = Math.max(0, state.lastY - state.startY)
    const elapsed = Math.max(1, performance.now() - state.startedAt)
    if (dy > 6) markSuppressed()
    finishDrag(dy, elapsed)
  }

  if (!open) return null
  return createPortal(
    <div className={`sheet-layer ${closing ? 'is-closing' : ''}`} role="dialog" aria-modal="true" aria-label={title} data-no-swipe>
      <button type="button" className="sheet-backdrop" onClick={onClose} aria-label="关闭" />
      <div
        ref={sheetRef}
        className={`sheet ${tall ? 'sheet-tall' : ''} ${dragging ? 'is-dragging' : ''} ${dragged ? 'is-dragged' : ''} ${closing ? 'is-closing' : ''}`}
        style={{ transform: dragY ? `translateY(${dragY}px)` : undefined }}
        onPointerDown={pointerStart}
        onPointerMove={pointerMove}
        onPointerUp={pointerEnd}
        onPointerCancel={pointerEnd}
      >
        <div className="sheet-drag-area" title="向下拖动关闭" aria-label="向下拖动关闭">
          <div className="sheet-drag-zone"><div className="sheet-grabber" /></div>
          <div className="sheet-head">
            <h3>{title}</h3>
            <button type="button" className="icon-btn small" onClick={onClose} onPointerDown={event => event.stopPropagation()} aria-label="关闭">
              <X size={17} />
            </button>
          </div>
        </div>
        <div className="sheet-body" ref={bodyRef}>{children}</div>
        {footer ? <div className="sheet-foot">{footer}</div> : null}
      </div>
    </div>,
    document.body,
  )
}

export function Stat({ label, value, hint = '' }) {
  return (
    <div className="stat">
      <span className="stat-label">{label}</span>
      <strong>{value}</strong>
      {hint ? <span className="stat-hint">{hint}</span> : null}
    </div>
  )
}

export function Meter({ value, max = 100, color = '#8ab4ff' }) {
  const pct = Math.max(0, Math.min(100, (Number(value) / Number(max || 1)) * 100))
  return (
    <div className="meter" aria-hidden="true">
      <i style={{ width: `${pct}%`, background: color }} />
    </div>
  )
}

export function useDebounced(value, delay = 180) {
  const [debounced, setDebounced] = useState(value)
  useEffect(() => {
    const timer = setTimeout(() => setDebounced(value), delay)
    return () => clearTimeout(timer)
  }, [value, delay])
  return debounced
}

export function useScrollTop() {
  const ref = useRef(null)
  useEffect(() => { ref.current?.scrollTo?.({ top: 0 }) }, [])
  return ref
}

export function ImageStrip({ items = [], onOpen, size = 78 }) {
  if (!items.length) return null
  return (
    <div className="image-strip" data-no-swipe>
      {items.map(item => (
        <button key={item.label || item.name} type="button" className="image-strip-item" onClick={() => onOpen?.(item)}>
          <Img name={item.name} alt={item.label || ''} rounded={14} className="image-strip-img" style={{ width: size, height: size }} />
          {item.label ? <span>{item.label}</span> : null}
        </button>
      ))}
    </div>
  )
}
