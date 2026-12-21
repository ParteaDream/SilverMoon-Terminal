import { useState, useEffect, useRef } from 'react'
import { useDb } from '../../context/DbContext'
import { commonNamePrefix } from '../../utils/trainCalcMath'

// ═══════════════════════════════════════
// 通用小组件（养成计算器专用）
// ═══════════════════════════════════════

/** 懒加载图片（角色立绘 / 武器图 / 材料图标） */
export function LazyImg({ name, className, fallback = null }) {
  const { readImage } = useDb()
  const [src, setSrc] = useState(null)
  useEffect(() => {
    let alive = true
    if (!name) { setSrc(null); return }
    readImage(name).then(d => { if (alive) setSrc(d || null) }).catch(() => {})
    return () => { alive = false }
  }, [name, readImage])
  if (!src) return fallback ?? <div className={`${className} bg-surface-700`} />
  return <img src={src} alt="" className={className} draggable={false} />
}

/** 材料图标（优先用上层已批量加载的数据，避免每行一次 IPC） */
export function MatIcon({ id, name, src, className = 'w-5 h-5' }) {
  if (src) return <img src={src} alt="" className={`${className} rounded object-cover`} draggable={false} />
  return <LazyImg name={name} className={`${className} rounded object-cover`} />
}

/**
 * 稀有度填充框 —— 稀有度只由「底色 + 边框颜色」表达，不写星数
 *
 * 上一版是「色块 + 星数」，仍然把稀有度当成一条独立信息占位；这一版把它压进
 * 「图标 + 名称」这一块本身的底色里：颜色一眼分档、不占额外宽度、也不用一个个数星星。
 *
 * 取色口径 = 武器 / 背包 / 书籍 / 食物板块那张 N★ 底图（public/background/Nstar.webp）
 * 里对应色相，而不是随手挑一个 Tailwind 色。实测各图中心区平均色：
 *   1★ #5f6672 灰蓝 · 2★ #4b6c66 青绿 · 3★ #4f6e8c 钢蓝 · 4★ #876ab1 紫 · 5★ #be824e 金
 * 旧值有两处对不上：2★ 用了纯绿（色相 142°，底图是 173° 的青绿）、5★ 用了 amber（橙）
 * 而全应用 5★ 的规范色是 accent-gold #d4a853（`RARITY_COLOR[5]` / 星串颜色），
 * 于是计算器里的 5★ 看着发褐，和其它板块的"金"对不上。填充透明度也整体提了一档：
 * 旧值 15~25% 洗在深色面板上，五档看着都像同一个灰底子。
 *
 * ⚠️ 透明度只能用 5 的倍数：Tailwind 默认 opacity 刻度是 0,5,10,…,100，
 *    写成 /12 这类值类名看着对、CSS 里却根本没有这条规则（有静态兜底测试拦着）。
 */
export const RARITY_PLATE = {
  1: 'bg-slate-500/25 border-slate-400/45',
  2: 'bg-teal-600/30 border-teal-400/50',
  3: 'bg-blue-500/30 border-blue-400/50',
  4: 'bg-purple-500/30 border-purple-400/50',
  5: 'bg-accent-gold/40 border-accent-gold/60',
}

/** 取某个稀有度的填充框配色（未知/无稀有度 → 中性灰底） */
export function rarityPlate(rarity) {
  return RARITY_PLATE[Number(rarity) || 0] || 'bg-surface-800/40 border-white/10'
}

/**
 * 「图标 + 名称」的稀有度填充框（材料行 / 页面头部 / 组合成员卡共用同一形状）
 * 需要别的形状（如选择列表的整张卡片）时直接用 rarityPlate() 拼类名。
 */
export function RarityPlate({ rarity, className = '', children, title = undefined }) {
  const n = Number(rarity) || 0
  return (
    <span
      data-tc="rarity-plate"
      data-tc-rarity={n || undefined}
      title={title}
      className={`inline-flex items-center gap-1.5 min-w-0 rounded-md border px-1.5 py-[1px] ${rarityPlate(n)} ${className}`}
    >
      {children}
    </span>
  )
}

/** 材料类别名（分块标题 / 汇总行共用） */
export const KIND_LABEL = {
  mora: '摩拉',
  expBook: '经验书',
  ore: '武器经验',
  gem: '元素石',
  boss: '世界Boss',
  specialty: '地区特产',
  talentBook: '天赋书',
  weekly: '周本掉落',
  crown: '智识之冕',
  talentCommon: '通用掉落',
  weaponAsc: '武器突破素材',
  weaponElite: '精英怪掉落',
  weaponCommon: '普通怪掉落',
  common: '通用掉落',
}

/** 系列标题：优先取材料名的公共前缀（如「勤劳」/漆黑陨铁），取不到时回落到类别名 */
export function seriesTitle(rows, kind) {
  return commonNamePrefix((rows || []).map(r => r.name).filter(Boolean)) || KIND_LABEL[kind] || '材料'
}

/** 数字格式化（保留 2 位小数，去掉无意义的 0） */
export function fmt(n) {
  const v = Number(n) || 0
  if (Number.isInteger(v)) return v.toLocaleString()
  return v.toLocaleString(undefined, { maximumFractionDigits: 2 })
}

/** 顶层标签（需求 / 已有 / 还需） */
export function ColumnHeads({ className = '', withCheck = false }) {
  return (
    <div className={`grid ${withCheck ? 'grid-cols-[14px_1fr_60px_68px_60px]' : 'grid-cols-[1fr_60px_68px_60px]'} gap-1 px-2 pb-1 text-[9px] text-surface-600 ${className}`}>
      {withCheck && <span />}
      <span>材料</span>
      <span className="text-right">需求</span>
      <span className="text-right">已有</span>
      <span className="text-right font-medium text-surface-500">还需</span>
    </div>
  )
}

/** 数字单元格：位数多时自动缩一号字号，避免被列宽截断 */
export function NumCell({ value, className = '', testKey, testAttr = 'need', tone = '' }) {
  const text = typeof value === 'string' ? value : fmt(value)
  const long = text.length >= 9
  return (
    <span
      data-tc={testAttr}
      data-tc-key={testKey ?? undefined}
      title={text}
      className={`text-right font-mono whitespace-nowrap ${long ? 'text-[9px]' : 'text-[10px]'} ${tone} ${className}`}
    >
      {text}
    </span>
  )
}

/**
 * 「还需」单元格 —— 全表最该被看见的一列
 *
 * 有缺口：高亮 + 底色 + 加粗（这是玩家真正要刷的量）
 * 已满足：压成绿色对勾，视觉上退出视线
 * 不适用（可选行）：保持沉默
 */
export function RemainingCell({ value, testKey = null }) {
  const text = typeof value === 'string' ? value : fmt(value)
  const isDash = text === '—'
  const num = typeof value === 'number' ? value : (text === '✓' ? 0 : Number(String(text).replace(/,/g, '')))
  const done = !isDash && !(num > 0)
  const long = text.length >= 9
  const tone = isDash
    ? 'text-surface-600'
    : done
      ? 'text-green-500/80'
      : 'text-primary-200 font-semibold bg-primary-500/15'
  return (
    <span
      data-tc="remaining"
      data-tc-key={testKey ?? undefined}
      data-tc-done={done ? '1' : '0'}
      title={text}
      className={`text-right font-mono whitespace-nowrap rounded px-1 py-[1px] ${long ? 'text-[9px]' : 'text-[11px]'} ${tone}`}
    >
      {text}
    </span>
  )
}

/** 「已有数量」输入框 —— 受控、即时回调（列宽按 8 位数字设计） */
export function OwnedInput({ value, onChange, ariaLabel, testKey = null }) {
  const [text, setText] = useState(value ? String(value) : '')
  const focused = useRef(false)
  useEffect(() => {
    if (!focused.current) setText(value ? String(value) : '')
  }, [value])
  return (
    <input
      type="text"
      inputMode="numeric"
      aria-label={ariaLabel}
      data-tc="owned-input"
      data-tc-key={testKey ?? undefined}
      value={text}
      placeholder="0"
      onFocus={() => { focused.current = true }}
      onBlur={() => { focused.current = false; setText(value ? String(value) : '') }}
      onChange={e => {
        const raw = e.target.value.replace(/[^\d]/g, '').slice(0, 8)
        setText(raw)
        onChange(raw === '' ? 0 : parseInt(raw, 10))
      }}
      title={text || '0'}
      className="w-full px-1 py-[1px] text-right text-[10px] font-mono rounded bg-surface-800/80 border border-white/10 text-surface-100 outline-none focus:border-primary-500/60 placeholder-surface-600"
    />
  )
}
