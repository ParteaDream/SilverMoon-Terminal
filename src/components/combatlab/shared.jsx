import { useEffect, useState } from 'react'

const imageCache = new Map()
const imagePending = new Map()

function loadImage(filename) {
  if (!filename) return Promise.resolve('')
  const key = String(filename)
  if (imageCache.has(key)) return Promise.resolve(imageCache.get(key))
  if (imagePending.has(key)) return imagePending.get(key)
  const task = (async () => {
    try {
      const result = await window.electronAPI?.readImage?.(key.replace(/\.png$/i, ''))
      const src = result?.data || ''
      imageCache.set(key, src)
      return src
    } catch (_) {
      imageCache.set(key, '')
      return ''
    } finally {
      imagePending.delete(key)
    }
  })()
  imagePending.set(key, task)
  return task
}

export function useLabImage(filename) {
  const [src, setSrc] = useState(() => imageCache.get(String(filename || '')) || '')
  useEffect(() => {
    let cancelled = false
    if (!filename) { setSrc(''); return undefined }
    const cached = imageCache.get(String(filename))
    if (cached != null) { setSrc(cached); return undefined }
    loadImage(filename).then((value) => { if (!cancelled) setSrc(value || '') })
    return () => { cancelled = true }
  }, [filename])
  return src
}

export function LabImage({ file, alt = '', className = '', fallback = null, contain = false }) {
  const src = useLabImage(file)
  if (!src) return fallback || <span className={`${className} flex items-center justify-center bg-surface-800/70 text-surface-500`}>{alt ? alt.slice(0, 1) : '·'}</span>
  return <img src={src} alt={alt} className={`${className} ${contain ? 'object-contain' : 'object-cover'}`} draggable={false} />
}

export const ELEMENT_STYLE = {
  pyro: { label: '火', text: 'text-orange-300', bg: 'bg-orange-500/15 border-orange-500/30' },
  hydro: { label: '水', text: 'text-sky-300', bg: 'bg-sky-500/15 border-sky-500/30' },
  cryo: { label: '冰', text: 'text-cyan-200', bg: 'bg-cyan-500/15 border-cyan-500/30' },
  electro: { label: '雷', text: 'text-violet-300', bg: 'bg-violet-500/15 border-violet-500/30' },
  anemo: { label: '风', text: 'text-emerald-300', bg: 'bg-emerald-500/15 border-emerald-500/30' },
  geo: { label: '岩', text: 'text-amber-300', bg: 'bg-amber-500/15 border-amber-500/30' },
  dendro: { label: '草', text: 'text-lime-300', bg: 'bg-lime-500/15 border-lime-500/30' },
  physical: { label: '物理', text: 'text-surface-300', bg: 'bg-surface-500/15 border-surface-500/30' },
}

export function ElementBadge({ element, className = '' }) {
  const style = ELEMENT_STYLE[element] || ELEMENT_STYLE.physical
  return (
    <span className={`inline-flex items-center rounded border px-1.5 py-0.5 text-[10px] ${style.bg} ${style.text} ${className}`}>
      {style.label}
    </span>
  )
}

export function SectionCard({ title, hint, icon: Icon, actions, children, className = '', bodyClassName = '' }) {
  return (
    <section className={`min-w-0 rounded-xl border border-surface-700/45 bg-surface-900/45 ${className}`}>
      <div className="flex flex-wrap items-center gap-2 border-b border-surface-700/35 px-3 py-2">
        {Icon && <Icon className="h-3.5 w-3.5 text-amber-300" />}
        <h3 className="text-[12px] font-semibold text-surface-100">{title}</h3>
        {hint && <span className="min-w-0 flex-1 truncate text-[9px] text-surface-500">{hint}</span>}
        {actions && <div className="ml-auto flex flex-wrap items-center gap-1">{actions}</div>}
      </div>
      <div className={`space-y-2.5 p-3 ${bodyClassName}`}>{children}</div>
    </section>
  )
}

export function FieldLabel({ children, hint }) {
  return (
    <span className="flex flex-col gap-0.5">
      <span className="text-[9px] text-surface-400">{children}</span>
      {hint && <span className="text-[8px] text-surface-600">{hint}</span>}
    </span>
  )
}

export function NumberField({ label, value, onChange, min, max, step = 1, suffix, className = '', disabled = false, placeholder = '' }) {
  return (
    <label className={`flex min-w-0 flex-col gap-1 ${className}`}>
      <FieldLabel>{label}</FieldLabel>
      <span className="flex h-7 items-center gap-1 rounded-md border border-surface-700/60 bg-surface-800/70 px-1.5">
        <input
          type="number"
          value={value ?? ''}
          min={min}
          max={max}
          step={step}
          placeholder={placeholder}
          disabled={disabled}
          onChange={(event) => onChange(event.target.value === '' ? '' : Number(event.target.value))}
          className="min-w-0 flex-1 bg-transparent text-right text-[11px] text-surface-100 tabular-nums focus:outline-none disabled:text-surface-500"
        />
        {suffix && <span className="shrink-0 text-[9px] text-surface-500">{suffix}</span>}
      </span>
    </label>
  )
}

export function TextField({ label, value, onChange, placeholder, className = '', disabled = false }) {
  return (
    <label className={`flex min-w-0 flex-col gap-1 ${className}`}>
      <FieldLabel>{label}</FieldLabel>
      <input
        value={value ?? ''}
        placeholder={placeholder}
        disabled={disabled}
        onChange={(event) => onChange(event.target.value)}
        className="h-7 w-full min-w-0 rounded-md border border-surface-700/60 bg-surface-800/70 px-2 text-[11px] text-surface-100 placeholder:text-surface-600 focus:border-amber-400/50 focus:outline-none disabled:text-surface-500"
      />
    </label>
  )
}

export function SelectField({ label, value, onChange, children, className = '', disabled = false }) {
  return (
    <label className={`flex min-w-0 flex-col gap-1 ${className}`}>
      <FieldLabel>{label}</FieldLabel>
      <select
        value={value ?? ''}
        disabled={disabled}
        onChange={(event) => onChange(event.target.value)}
        className="h-7 w-full min-w-0 rounded-md border border-surface-700/60 bg-surface-800/70 px-1.5 text-[11px] text-surface-100 focus:border-amber-400/50 focus:outline-none disabled:text-surface-500"
      >
        {children}
      </select>
    </label>
  )
}

export function Chip({ active = false, onClick, children, title, disabled = false }) {
  return (
    <button
      type="button"
      title={title}
      disabled={disabled}
      onClick={onClick}
      className={`rounded-md border px-1.5 py-0.5 text-[9px] transition-colors disabled:opacity-40 ${
        active
          ? 'border-amber-400/50 bg-amber-500/15 text-amber-200'
          : 'border-surface-700/60 bg-surface-800/50 text-surface-400 hover:border-surface-500 hover:text-surface-200'
      }`}
    >
      {children}
    </button>
  )
}

export function EmptyState({ icon: Icon, title, hint, action }) {
  return (
    <div className="flex flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-surface-700/50 px-6 py-10 text-center">
      {Icon && <Icon className="h-7 w-7 text-surface-600" />}
      <div className="text-[12px] font-medium text-surface-300">{title}</div>
      {hint && <div className="max-w-md text-[10px] leading-relaxed text-surface-500">{hint}</div>}
      {action}
    </div>
  )
}

export function fmtNumber(value, digits = 0) {
  const number = Number(value)
  if (!Number.isFinite(number)) return '—'
  return number.toLocaleString('zh-CN', { maximumFractionDigits: digits, minimumFractionDigits: digits })
}

export function fmtPct(value, digits = 1) {
  const number = Number(value)
  if (!Number.isFinite(number)) return '—'
  return `${number.toFixed(digits)}%`
}
