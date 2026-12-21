import { useEffect, useState } from 'react'
import { ChevronDown, ChevronRight, CheckCircle2, UserRound } from 'lucide-react'
import { useLazyImage } from '../../hooks/useLazyImage'

// ═══════════════════════════════════════
// 世界树通用常量与小组件
// 概览/探索/挑战/便笺四个面板共用，避免每个面板各写一套配色。
// ═══════════════════════════════════════

export const EN = { Pyro: '火', Hydro: '水', Anemo: '风', Electro: '雷', Dendro: '草', Cryo: '冰', Geo: '岩' }
export const EB = {
  Pyro: 'bg-red-500/10', Hydro: 'bg-blue-500/10', Anemo: 'bg-cyan-500/10',
  Electro: 'bg-purple-500/10', Dendro: 'bg-green-500/10', Cryo: 'bg-sky-500/10', Geo: 'bg-yellow-500/10',
}
export const EC = {
  Pyro: 'text-red-400', Hydro: 'text-blue-400', Anemo: 'text-cyan-400',
  Electro: 'text-purple-400', Dendro: 'text-green-400', Cryo: 'text-sky-300', Geo: 'text-yellow-400',
}
// 命之座激活底色：比元素徽标的 /10 更深，再加一圈同色描边，保证「已激活」一眼可见
export const ECONS = {
  Pyro: 'bg-red-500/30 ring-1 ring-red-400/70',
  Hydro: 'bg-blue-500/30 ring-1 ring-blue-400/70',
  Anemo: 'bg-cyan-500/30 ring-1 ring-cyan-400/70',
  Electro: 'bg-purple-500/30 ring-1 ring-purple-400/70',
  Dendro: 'bg-green-500/30 ring-1 ring-green-400/70',
  Cryo: 'bg-sky-500/30 ring-1 ring-sky-400/70',
  Geo: 'bg-yellow-500/30 ring-1 ring-yellow-400/70',
}

// 神瞳：字段名 → 图包文件名（materials 表 image 列）
export const OCULUS_META = [
  { k: 'anemoculus_number', n: '风', img: 'UI_ItemIcon_107001.webp', tone: 'text-cyan-300' },
  { k: 'geoculus_number', n: '岩', img: 'UI_ItemIcon_107003.webp', tone: 'text-yellow-300' },
  { k: 'electroculus_number', n: '雷', img: 'UI_ItemIcon_107014.webp', tone: 'text-purple-300' },
  { k: 'dendroculus_number', n: '草', img: 'UI_ItemIcon_107017.webp', tone: 'text-green-300' },
  { k: 'hydroculus_number', n: '水', img: 'UI_ItemIcon_107023.webp', tone: 'text-blue-300' },
  { k: 'pyroculus_number', n: '火', img: 'UI_ItemIcon_107028.webp', tone: 'text-red-300' },
  { k: 'moonoculus_number', n: '月', img: 'UI_ItemIcon_107030.webp', tone: 'text-indigo-300' },
  { k: 'iceculus_number', n: '冰', img: 'UI_ItemIcon_107035.webp', tone: 'text-sky-300' },
]

export const CHEST_META = [
  { k: 'common_chest_number', n: '普通', tone: 'text-surface-300', dot: 'bg-surface-400' },
  { k: 'exquisite_chest_number', n: '精致', tone: 'text-blue-300', dot: 'bg-blue-400' },
  { k: 'precious_chest_number', n: '珍贵', tone: 'text-purple-300', dot: 'bg-purple-400' },
  { k: 'luxurious_chest_number', n: '华丽', tone: 'text-amber-300', dot: 'bg-amber-400' },
  { k: 'magic_chest_number', n: '奇馈', tone: 'text-green-300', dot: 'bg-green-400' },
]

/** 秒数 → 中文时长（树脂回满、派遣剩余、宝钱回满都用这一套）。 */
export function formatDuration(seconds) {
  const total = Math.max(0, Math.floor(Number(seconds) || 0))
  if (total <= 0) return '0分'
  const days = Math.floor(total / 86400)
  const hours = Math.floor((total % 86400) / 3600)
  const minutes = Math.floor((total % 3600) / 60)
  if (days > 0) return hours > 0 ? `${days}天${hours}小时` : `${days}天`
  if (hours > 0) return minutes > 0 ? `${hours}小时${minutes}分` : `${hours}小时`
  return minutes > 0 ? `${minutes}分` : '不足1分'
}

/** 数字格式化（上千加逗号；避免把 undefined 渲染成 NaN）。 */
export function fmtNumber(value) {
  const n = Number(value)
  if (!Number.isFinite(n)) return '—'
  return n.toLocaleString('zh-CN')
}

/** 0~100 的进度条。tone 传完整 Tailwind 类名。 */
export function ProgressBar({ value, tone = 'bg-green-400', track = 'bg-surface-700/70', className = '', height = 'h-1.5' }) {
  const pct = Math.max(0, Math.min(100, Number(value) || 0))
  return (
    <div className={`${height} w-full rounded-full ${track} overflow-hidden ${className}`}>
      <div className={`h-full rounded-full ${tone} transition-[width] duration-300`} style={{ width: `${pct}%` }} />
    </div>
  )
}

/** 面板卡片外壳：统一的标题行、图标、右侧操作区。 */
export function PaneCard({ icon: Icon, title, subtitle, action, children, className = '', bodyClassName = 'p-3.5' }) {
  return (
    <section className={`rounded-xl border border-surface-700/40 bg-surface-800/30 overflow-hidden ${className}`}>
      {(title || action) && (
        <header className="flex flex-wrap items-center gap-x-2 gap-y-1 px-3.5 py-2.5 border-b border-surface-700/30">
          {Icon && <Icon className="w-3.5 h-3.5 text-surface-400 shrink-0" aria-hidden="true" />}
          {title && <h3 className="text-[12px] font-medium text-surface-200">{title}</h3>}
          {subtitle != null && <span className="text-[10px] text-surface-500 tabular-nums">{subtitle}</span>}
          {action && <div className="ml-auto flex items-center gap-1.5">{action}</div>}
        </header>
      )}
      <div className={bodyClassName}>{children}</div>
    </section>
  )
}

/** 概览用的大数字指标卡。 */
export function StatTile({ icon: Icon, label, value, sub, tone = 'text-green-300', iconBg = 'bg-green-500/10', className = '' }) {
  return (
    <div className={`rounded-xl border border-surface-700/40 bg-surface-800/30 px-3 py-2.5 flex items-center gap-3 min-w-0 ${className}`}>
      <div className={`w-9 h-9 rounded-lg ${iconBg} flex items-center justify-center shrink-0`}>
        <Icon className={`w-4 h-4 ${tone}`} aria-hidden="true" />
      </div>
      <div className="min-w-0">
        <div className="text-[10px] text-surface-500 truncate">{label}</div>
        <div className={`text-[19px] leading-tight font-bold tabular-nums truncate ${tone}`}>{value ?? '—'}</div>
        {sub && <div className="text-[9px] text-surface-500 truncate">{sub}</div>}
      </div>
    </div>
  )
}

/** 统一空状态。 */
export function EmptyHint({ icon: Icon, children, className = '' }) {
  return (
    <div className={`flex flex-col items-center justify-center gap-2 py-8 text-center text-surface-600 ${className}`}>
      {Icon && <Icon className="w-7 h-7 opacity-40" aria-hidden="true" />}
      <div className="text-[10px] max-w-[320px] leading-relaxed">{children}</div>
    </div>
  )
}

/** 远程头像（米游社 CDN）：加载失败时回退为名字首字。 */
export function Avatar({ src, name, size = 24, className = '' }) {
  const [failed, setFailed] = useState(false)
  useEffect(() => { setFailed(false) }, [src])
  const show = Boolean(src) && !failed
  return (
    <span
      title={name || ''}
      className={`inline-flex items-center justify-center rounded-full overflow-hidden bg-surface-800 ring-1 ring-white/10 shrink-0 ${className}`}
      style={{ width: size, height: size }}
    >
      {show
        ? <img src={src} alt="" className="w-full h-full object-cover" loading="lazy" draggable={false} onError={() => setFailed(true)} />
        : name
          ? <span className="text-[9px] font-semibold text-surface-400">{(String(name)[0] || '?')}</span>
          : <UserRound className="w-[55%] h-[55%] text-surface-500" aria-hidden="true" />}
    </span>
  )
}

/** 图包里的本地小图标（神瞳等）：懒加载 + 文字回退。 */
export function LocalIcon({ filename, size = 24, fallback, className = '' }) {
  const { ref, src } = useLazyImage(filename, size)
  return (
    <span ref={ref} className={`inline-flex items-center justify-center shrink-0 ${className}`} style={{ width: size, height: size }}>
      {src
        ? <img src={src} alt="" className="w-full h-full object-contain" draggable={false} />
        : fallback}
    </span>
  )
}

/** 小状态徽标。tone 传完整 Tailwind 类名。 */
export function Badge({ children, tone = 'bg-surface-700/50 text-surface-300 border-surface-600/40', className = '' }) {
  return (
    <span className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md border text-[9px] leading-tight whitespace-nowrap ${tone} ${className}`}>
      {children}
    </span>
  )
}

/** 折叠箭头（面板内部用）。 */
export function Chevron({ open, className = '' }) {
  return open
    ? <ChevronDown className={`w-3.5 h-3.5 text-surface-500 shrink-0 ${className}`} aria-hidden="true" />
    : <ChevronRight className={`w-3.5 h-3.5 text-surface-500 shrink-0 ${className}`} aria-hidden="true" />
}

/** 「已完成」标记（派遣 / 委托通用）。 */
export function DoneMark({ className = '' }) {
  return <CheckCircle2 className={`w-3.5 h-3.5 text-green-400 shrink-0 ${className}`} aria-hidden="true" />
}
