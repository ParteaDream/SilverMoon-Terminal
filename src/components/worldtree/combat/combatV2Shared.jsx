import { Layers, Skull, Sparkles, Swords, Tag, UserRound } from 'lucide-react'
import { useLazyImage } from '../../../hooks/useLazyImage'
import { clearZeroOnNumberFocus, restoreZeroOnNumberBlur } from '../../../utils/numberInput.js'
import {
  ELEMENT_LABELS, damageTypeMeta, scopeSummary, statDef, summarizeEntry,
} from '../../../utils/combatV2.mjs'

export function fmt(value, digits = 0) {
  const n = Number(value)
  if (!Number.isFinite(n)) return '—'
  return n.toLocaleString('zh-CN', { maximumFractionDigits: digits, minimumFractionDigits: digits })
}

export function pct(value, digits = 1) {
  const n = Number(value) || 0
  return `${n >= 0 ? '+' : ''}${n.toFixed(digits)}%`
}

export function fixed(value, digits = 2) {
  const n = Number(value) || 0
  return n.toFixed(digits)
}

export function ImageThumb({ filename, size = 28, alt = '', fallback = null, className = '' }) {
  const { ref, src } = useLazyImage(filename, Math.max(24, size * 2))
  return (
    <span
      ref={ref}
      style={{ width: size, height: size }}
      className={`inline-flex shrink-0 items-center justify-center overflow-hidden rounded-md border border-surface-700/50 bg-surface-800 ${className}`}
    >
      {src
        ? <img src={src} alt={alt} className="h-full w-full object-cover" draggable={false} />
        : (fallback || <UserRound className="h-3.5 w-3.5 text-surface-400" />)}
    </span>
  )
}

// 圣遗物套装的图标不一定在 image 上：祭礼系列只收录了理之冠图，炉火融炼之心这类
// 新套装只有各部位图（image 为空）。按「套装图 → 生之花 → 羽 → 沙 → 杯 → 冠」回退。
export function artifactSetImage(row) {
  if (!row) return ''
  return row.image || row.flower_image || row.plume_image || row.sands_image || row.goblet_image || row.circlet_image || ''
}

const SOURCE_META = {
  character: { label: '角色', icon: UserRound, className: 'text-sky-300' },
  weapon: { label: '武器', icon: Swords, className: 'text-amber-300' },
  artifact: { label: '圣遗物', icon: Layers, className: 'text-emerald-300' },
  enemy: { label: '敌人', icon: Skull, className: 'text-rose-300' },
  resonance: { label: '共鸣', icon: Sparkles, className: 'text-purple-300' },
  manual: { label: '手动', icon: Tag, className: 'text-surface-300' },
  other: { label: '其他', icon: Tag, className: 'text-surface-300' },
}

export function sourceLabel(type) {
  return SOURCE_META[type]?.label || '其他'
}

export function SourceBadge({ source, size = 24, showType = false }) {
  const meta = SOURCE_META[source?.type] || SOURCE_META.other
  const Icon = meta.icon
  const image = source?.image
  return (
    <span className="inline-flex min-w-0 items-center gap-1" title={source?.name || meta.label}>
      <ImageThumb
        filename={image}
        size={size}
        fallback={<Icon className={`h-3.5 w-3.5 ${meta.className}`} />}
      />
      <span className="min-w-0 text-left leading-tight">
        <span className="block max-w-[120px] truncate text-[9px] text-surface-200">{source?.name || meta.label}</span>
        {showType && <span className="block text-[8px] text-surface-500">{meta.label}</span>}
      </span>
      {source?.tag && (
        <span className="shrink-0 rounded bg-surface-700/70 px-1 py-0.5 text-[8px] font-medium text-surface-100">{source.tag}</span>
      )}
    </span>
  )
}

export function Section({ icon: Icon, title, hint, actions, children, className = '', bodyClassName = '' }) {
  return (
    <section className={`min-w-0 rounded-xl border border-surface-700/50 bg-surface-800/30 ${className}`}>
      <div className="flex min-h-[34px] flex-wrap items-center gap-2 border-b border-surface-700/40 px-2.5 py-1.5">
        {Icon && <Icon className="h-3.5 w-3.5 shrink-0 text-amber-300" aria-hidden="true" />}
        <span className="shrink-0 text-[11px] font-medium text-surface-200">{title}</span>
        {hint && <span className="min-w-0 flex-1 text-[9px] text-surface-500">{hint}</span>}
        {actions && <div className="ml-auto flex flex-wrap items-center gap-1.5">{actions}</div>}
      </div>
      <div className={`p-2.5 ${bodyClassName}`}>{children}</div>
    </section>
  )
}

export function MiniField({ label, value, onChange, step = '1', suffix = '', min, max, className = '', disabled = false }) {
  return (
    <label className={`flex flex-col gap-0.5 ${className}`}>
      <span className="text-[9px] text-surface-400">{label}</span>
      <span className="flex items-center gap-0.5 rounded border border-surface-700/60 bg-surface-900/70 px-1.5">
        <input
          type="number"
          step={step}
          min={min}
          max={max}
          disabled={disabled}
          value={value ?? ''}
          onChange={(event) => onChange?.(event.target.value)}
          onFocus={clearZeroOnNumberFocus}
          onBlur={restoreZeroOnNumberBlur}
          className="h-7 min-w-0 flex-1 bg-transparent text-[10px] text-surface-100 tabular-nums focus:outline-none disabled:opacity-50"
        />
        {suffix && <span className="shrink-0 text-[9px] text-surface-400">{suffix}</span>}
      </span>
    </label>
  )
}

export function SelectField({ label, value, onChange, children, className = '', disabled = false }) {
  return (
    <label className={`flex flex-col gap-0.5 ${className}`}>
      <span className="text-[9px] text-surface-400">{label}</span>
      <select
        value={value ?? ''}
        disabled={disabled}
        onChange={(event) => onChange?.(event.target.value)}
        className="h-7 rounded border border-surface-700/60 bg-surface-900/80 px-1.5 text-[10px] text-surface-100 focus:border-sky-400/60 focus:outline-none disabled:opacity-50"
      >
        {children}
      </select>
    </label>
  )
}

export function Chip({ active = false, onClick, children, title, disabled = false, className = '' }) {
  return (
    <button
      type="button"
      title={title}
      disabled={disabled}
      onClick={onClick}
      className={`rounded-full border px-2 py-0.5 text-[9px] transition-colors disabled:opacity-40 ${
        active
          ? 'border-sky-400/60 bg-sky-500/15 text-sky-200'
          : 'border-surface-700/60 bg-surface-900/40 text-surface-300 hover:border-surface-500 hover:text-surface-100'
      } ${className}`}
    >
      {children}
    </button>
  )
}

export function StatPill({ statKey, value }) {
  const def = statDef(statKey)
  const n = Number(value) || 0
  return (
    <span className="inline-flex items-center gap-0.5 rounded bg-surface-900/60 px-1.5 py-0.5 text-[9px] text-surface-200">
      <span className="text-surface-400">{def.label}</span>
      <span className={`font-mono ${n >= 0 ? 'text-green-300' : 'text-rose-300'}`}>{n >= 0 ? '+' : ''}{n}{def.unit === 'percent' ? '%' : ''}</span>
    </span>
  )
}

export function EntryRow({ entry, onToggle, onEdit, onDelete }) {
  const isDebuff = entry.kind === 'debuff'
  const enabled = entry.enabled !== false
  return (
    <div className={`rounded-lg border px-2 py-1.5 ${enabled ? (isDebuff ? 'border-rose-500/20 bg-rose-500/5' : 'border-surface-700/40 bg-surface-900/40') : 'border-surface-800/60 bg-surface-950/30 opacity-60'}`}>
      <div className="flex items-start gap-1.5">
        <input
          type="checkbox"
          checked={enabled}
          onChange={() => onToggle?.(entry)}
          aria-label={`${enabled ? '停用' : '启用'} ${entry.label || '增益条目'}`}
          className={`mt-0.5 ${isDebuff ? 'accent-rose-500' : 'accent-sky-500'}`}
        />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5">
            <SourceBadge source={entry.source} size={20} />
            <span className={`min-w-0 truncate text-[10px] ${isDebuff ? 'text-rose-100' : 'text-surface-100'}`}>{entry.label || '未命名条目'}</span>
            {entry.candidate && <span className="rounded bg-purple-500/15 px-1 py-0.5 text-[8px] text-purple-200">候选</span>}
          </div>
          <div className="mt-0.5 text-[9px] leading-relaxed text-surface-300">{summarizeEntry(entry)}</div>
          <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[8px] text-surface-500">
            <span>范围：{scopeSummary(entry.scope)}</span>
            {entry.condition && <span className="truncate" title={entry.condition}>条件：{entry.condition}</span>}
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-0.5">
          <button type="button" onClick={() => onEdit?.(entry)} aria-label={`编辑 ${entry.label || '条目'}`}
            className="rounded px-1 py-0.5 text-[8px] text-surface-400 hover:bg-surface-700/50 hover:text-surface-100">编辑</button>
          <button type="button" onClick={() => onDelete?.(entry)} aria-label={`删除 ${entry.label || '条目'}`}
            className="rounded px-1 py-0.5 text-[8px] text-surface-500 hover:bg-red-500/10 hover:text-red-300">删除</button>
        </div>
      </div>
    </div>
  )
}

export function panelStatRows(stats) {
  if (!stats) return []
  return [
    ['攻击力', fmt(stats.atk)],
    ['生命值', fmt(stats.hp)],
    ['防御力', fmt(stats.def)],
    ['元素精通', fmt(stats.em)],
    ['暴击率', `${fixed(stats.critRate, 1)}%`],
    ['暴击伤害', `${fixed(stats.critDMG, 1)}%`],
    ['充能效率', `${fixed(stats.er, 1)}%`],
    ['通用增伤', `${fixed(stats.genericDmgBonus, 1)}%`],
    ['元素/物理增伤', `${fixed(Number(stats.dmgBonus?.[stats.element || ''] || 0), 1)}%`],
  ]
}

export function damageTypeChipLabel(key) {
  const meta = damageTypeMeta(key)
  return meta.kind === 'normal' ? (ELEMENT_LABELS[meta.element] || meta.label) : meta.short
}
