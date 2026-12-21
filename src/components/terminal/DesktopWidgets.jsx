// ═════════════════════════════════════════════════════════════════
// DesktopWidgets.jsx — 终端桌面的 iOS 风格小组件
//
// 与桌面图标共用同一张网格（GRID_CELL=110），但独立存放在
// user.json 的 terminalWidgets 里：图标是「程序入口」，小组件是「信息块」，
// 混存会让资源库 / 桌面图标逻辑互相污染。
//
// 交互：拖拽吸附网格；右键编辑 / 改尺寸 / 收回；右上角「＋」打开选择器。
// ═════════════════════════════════════════════════════════════════
import { useEffect, useMemo, useRef, useState } from 'react'
import {
  Clock, CalendarHeart, BarChart3, Search, Plus, X, Check,
  Square, RectangleHorizontal, RectangleVertical, LayoutGrid, Sparkles,
} from 'lucide-react'
import { useDb } from '../../context/DbContext'
import useOverlay from '../../hooks/useOverlay'
import { resolveWidgetDrop } from '../../utils/desktopPlacement.mjs'

export const GRID_CELL = 110

export const WIDGET_TYPES = {
  clock: {
    name: '时钟',
    description: '当前时间、日期与星期',
    icon: Clock,
    accent: 'from-sky-500/25 via-cyan-400/10 to-transparent',
    sizes: [[1, 1], [1, 2], [2, 1], [2, 2], [2, 3], [4, 2]],
    defaultSize: [2, 1],
    defaultConfig: { hour24: true, seconds: false },
  },
  birthday: {
    name: '生日',
    description: '今天是谁的生日，或下一位寿星',
    icon: CalendarHeart,
    accent: 'from-rose-500/25 via-pink-400/10 to-transparent',
    sizes: [[1, 1], [1, 2], [2, 1], [2, 2], [2, 3], [4, 2]],
    defaultSize: [2, 1],
    defaultConfig: { mode: 'auto' },
  },
  stats: {
    name: '数据统计',
    description: '角色 / 武器 / 圣遗物收录数量',
    icon: BarChart3,
    accent: 'from-emerald-500/25 via-teal-400/10 to-transparent',
    sizes: [[1, 1], [1, 2], [2, 1], [2, 2], [2, 3], [4, 2]],
    defaultSize: [2, 2],
    defaultConfig: { metrics: ['characters', 'weapons', 'artifacts'] },
  },
  search: {
    name: '全局搜索',
    description: '一键打开 Spotlight 搜索',
    icon: Search,
    accent: 'from-violet-500/25 via-fuchsia-400/10 to-transparent',
    sizes: [[1, 1], [1, 2], [2, 1], [2, 2], [4, 2]],
    defaultSize: [1, 1],
    defaultConfig: {},
  },
}

export const WIDGET_TYPE_LIST = Object.entries(WIDGET_TYPES).map(([id, def]) => ({ id, ...def }))

export function createWidgetId() {
  return `w_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`
}

function widgetRect(widget) {
  return {
    left: widget.col * GRID_CELL + 4,
    top: widget.row * GRID_CELL + 4,
    width: widget.w * GRID_CELL - 8,
    height: widget.h * GRID_CELL - 8,
  }
}

function sizeAllowed(typeId, w, h) {
  const def = WIDGET_TYPES[typeId]
  return !!def && def.sizes.some(([sw, sh]) => sw === w && sh === h)
}

// ── 小组件内容 ────────────────────────────────────────────────────
const MONTH_DAYS = ['日', '一', '二', '三', '四', '五', '六']

function MiniMonth({ today, birthdays }) {
  const year = today.getFullYear()
  const month = today.getMonth()
  const first = new Date(year, month, 1).getDay()
  const days = new Date(year, month + 1, 0).getDate()
  const cells = [...Array(first).fill(null), ...Array.from({ length: days }, (_, i) => i + 1)]
  while (cells.length % 7) cells.push(null)
  const monthKey = String(month + 1).padStart(2, '0')
  return (
    <div className="grid grid-cols-7 gap-y-px text-center">
      {MONTH_DAYS.map(d => <div key={d} className="text-[8px] leading-4 text-white/35">{d}</div>)}
      {cells.map((day, i) => {
        if (!day) return <div key={`b${i}`} />
        const key = `${monthKey}-${String(day).padStart(2, '0')}`
        const hasBirthday = birthdays.has(key)
        const isToday = day === today.getDate()
        return (
          <div key={key} className="relative flex h-4 items-center justify-center">
            <span className={`flex h-3.5 min-w-3.5 items-center justify-center rounded-full text-[9px] tabular-nums ${
              isToday ? 'bg-white text-slate-900 font-semibold' : hasBirthday ? 'text-rose-200 font-semibold' : 'text-white/55'
            }`}>{day}</span>
            {hasBirthday && !isToday && <span className="absolute bottom-0 h-0.5 w-0.5 rounded-full bg-rose-300" />}
          </div>
        )
      })}
    </div>
  )
}

function ClockWidget({ w, h, config }) {
  const [now, setNow] = useState(() => new Date())
  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), 1000)
    return () => clearInterval(timer)
  }, [])
  const compact = w === 1 && h === 1
  const wide = w >= 4
  const tallShape = w === 2 && h === 3
  const big = w >= 2 && h >= 2
  const hour24 = config?.hour24 !== false
  const showSeconds = !!config?.seconds && !compact
  const time = now.toLocaleTimeString('zh-CN', {
    hour12: !hour24,
    hour: '2-digit',
    minute: '2-digit',
    ...(showSeconds ? { second: '2-digit' } : {}),
  })
  const date = `${now.getMonth() + 1}月${now.getDate()}日`
  const weekday = now.toLocaleDateString('zh-CN', { weekday: 'long' })

  if (compact) {
    return (
      <div className="flex h-full w-full flex-col items-center justify-center p-2">
        <div className="text-[22px] font-semibold leading-none tracking-tight tabular-nums text-white">{time}</div>
        <div className="mt-1.5 text-[9px] text-white/55">{weekday}</div>
      </div>
    )
  }

  if (w === 1 && h === 2) {
    return (
      <div className="flex h-full w-full flex-col justify-between p-3">
        <div className="text-[9px] uppercase tracking-[0.18em] text-white/55">Silvermoon</div>
        <div>
          <div className="text-[28px] font-semibold leading-none tracking-tight tabular-nums text-white">{time}</div>
          <div className="mt-2 text-[10px] leading-relaxed text-white/65">{date}<br />{weekday}</div>
        </div>
      </div>
    )
  }

  if (wide) {
    return (
      <div className="flex h-full w-full items-stretch gap-4 p-4">
        <div className="flex min-w-0 flex-1 flex-col justify-between">
          <div className="text-[10px] uppercase tracking-[0.2em] text-white/55">Silvermoon</div>
          <div className="font-semibold tabular-nums leading-none tracking-tight text-white text-[58px]">{time}</div>
        </div>
        <div className="w-px self-stretch bg-white/15" />
        <div className="flex w-[30%] min-w-[104px] flex-col justify-center gap-2">
          <div className="text-[20px] font-medium leading-tight text-white/90">{date}</div>
          <div className="text-[12px] text-white/55">{weekday}</div>
          <div className="mt-1 text-[9px] uppercase tracking-[0.16em] text-white/30">Local time</div>
        </div>
      </div>
    )
  }

  if (tallShape) {
    return (
      <div className="flex h-full w-full flex-col justify-center gap-3 p-4">
        <div className="text-[10px] uppercase tracking-[0.2em] text-white/55">Silvermoon</div>
        <div>
          <div className="text-[52px] font-semibold leading-none tracking-tight tabular-nums text-white">{time}</div>
          <div className="mt-3 text-[13px] text-white/70">{date}</div>
          <div className="mt-1 text-[11px] text-white/45">{weekday}</div>
        </div>
      </div>
    )
  }

  return (
    <div className={`flex h-full w-full flex-col justify-between ${big ? 'p-4' : 'p-3.5'}`}>
      <div className="text-[10px] uppercase tracking-[0.18em] text-white/55">Silvermoon</div>
      <div>
        <div className={`font-semibold tabular-nums tracking-tight text-white leading-none ${big ? 'text-[44px]' : 'text-[32px]'}`}>
          {time}
        </div>
        <div className={`mt-2 text-white/65 ${big ? 'text-xs' : 'text-[10px]'}`}>
          {date} · {weekday}
        </div>
      </div>
    </div>
  )
}

function BirthdayWidget({ w, h, rows, onOpen }) {
  const today = new Date()
  const mmdd = `${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`
  const list = useMemo(() => (rows || [])
    .filter(row => row && row.birthday && /^\d{2}-\d{2}$/.test(String(row.birthday)) && row.birthday !== '00-00')
    .map(row => ({ name: row.name_zh, birthday: String(row.birthday) })), [rows])
  const info = useMemo(() => {
    const todayList = list.filter(row => row.birthday === mmdd)
    if (todayList.length) return { today: todayList, next: null }
    const month = today.getMonth() + 1
    const day = today.getDate()
    const asDay = (m, d) => {
      const start = new Date(today.getFullYear(), 0, 1).getTime()
      return Math.round((new Date(today.getFullYear(), m - 1, d).getTime() - start) / 86400000)
    }
    const nowDay = asDay(month, day)
    let best = null
    for (const row of list) {
      const [m, d] = row.birthday.split('-').map(Number)
      let diff = asDay(m, d) - nowDay
      if (diff < 0) diff += asDay(12, 31) + 1
      if (!best || diff < best.diff) best = { ...row, diff }
    }
    return { today: [], next: best }
  }, [list, mmdd, today])

  const todayList = info.today
  const next = info.next
  const compact = w === 1 && h === 1
  const wide = w >= 4
  const tallShape = w === 2 && h === 3
  const big = w >= 2 && h >= 2
  const birthdays = useMemo(() => new Set(list.map(row => row.birthday)), [list])
  const upcoming = useMemo(() => {
    if (!list.length) return []
    const asDay = (m, d) => Math.round((new Date(today.getFullYear(), m - 1, d).getTime() - new Date(today.getFullYear(), 0, 1).getTime()) / 86400000)
    const nowDay = asDay(today.getMonth() + 1, today.getDate())
    return list.map((row) => {
      const [m, d] = row.birthday.split('-').map(Number)
      let diff = asDay(m, d) - nowDay
      if (diff < 0) diff += asDay(12, 31) + 1
      return { ...row, diff, month: m, day: d }
    }).sort((a, b) => a.diff - b.diff).slice(0, 3)
  }, [list, today])
  const todayNames = todayList.map(row => row.name).join('、')
  const primaryName = todayList[0]?.name || next?.name || ''
  const nextText = todayList.length ? '今天生日' : next ? (next.diff === 1 ? '明天生日' : `${next.diff} 天后生日`) : '暂无生日数据'
  const nextDate = next ? `${Number(next.birthday.slice(0, 2))}月${Number(next.birthday.slice(3, 5))}日` : ''

  if (compact) {
    return (
      <button
        type="button"
        data-widget-control=""
        onClick={(e) => { e.stopPropagation(); onOpen?.('birthday') }}
        className="flex h-full w-full flex-col items-center justify-center px-1.5 text-center"
      >
        <div className="text-[8px] uppercase tracking-[0.16em] text-white/45">Birthday</div>
        <div className={`mt-0.5 font-semibold leading-none text-white ${todayList.length ? 'text-[20px]' : 'text-[30px] tabular-nums'}`}>
          {todayList.length ? '今天' : next ? next.diff : '—'}
        </div>
        <div className="mt-1 text-[8px] text-white/55">{todayList.length ? '生日' : next ? '天后' : '暂无'}</div>
        <div className="mt-1 max-w-full truncate text-[10px] text-rose-100/90">{primaryName}</div>
      </button>
    )
  }

  if (wide) {
    return (
      <div className="flex h-full w-full gap-3 p-3">
        <div className="flex w-[44%] flex-col rounded-xl bg-black/10 px-2 py-1">
          <div className="flex items-center justify-between text-[9px] uppercase tracking-[0.14em] text-white/55">
            <span className="flex items-center gap-1"><CalendarHeart className="h-3 w-3" /> Birthday</span>
            <span className="text-white/40">{today.getMonth() + 1} 月</span>
          </div>
          <div className="mt-1 flex-1"><MiniMonth today={today} birthdays={birthdays} /></div>
        </div>
        <div className="flex min-w-0 flex-1 flex-col">
          <div className="text-[9px] uppercase tracking-[0.16em] text-white/45">接下来</div>
          <div className="mt-1 flex-1 space-y-1">
            {upcoming.length ? upcoming.map(item => (
              <button
                key={`${item.name}-${item.birthday}`}
                type="button"
                data-widget-control=""
                onClick={(e) => { e.stopPropagation(); onOpen?.('birthday') }}
                className="flex w-full items-center gap-2 rounded-lg px-1.5 py-1 text-left transition-colors hover:bg-white/10"
              >
                <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full border border-rose-200/20 bg-rose-400/15 text-[10px] font-semibold text-rose-100">{item.name.slice(0, 1)}</span>
                <span className="min-w-0 flex-1 truncate text-[11px] text-white/85">{item.name}</span>
                <span className="shrink-0 text-[10px] tabular-nums text-rose-100/70">{item.diff === 0 ? '今天' : `${item.diff} 天`}</span>
              </button>
            )) : <div className="px-1.5 py-2 text-[10px] text-white/40">暂无生日数据</div>}
          </div>
          <button
            type="button"
            data-widget-control=""
            onClick={(e) => { e.stopPropagation(); onOpen?.('birthday') }}
            className="mt-1 self-start text-[9px] text-white/45 transition-colors hover:text-white/80"
          >
            打开生日日历 →
          </button>
        </div>
      </div>
    )
  }

  if (tallShape) {
    return (
      <div className="flex h-full w-full flex-col p-3">
        <div className="flex items-center justify-between text-[9px] uppercase tracking-[0.14em] text-white/55">
          <span className="flex items-center gap-1"><CalendarHeart className="h-3 w-3" /> Birthday</span>
          <span className="text-white/40">{today.getMonth() + 1} 月</span>
        </div>
        <div className="mt-2 flex-1 rounded-xl bg-black/10 px-2 py-1">
          <MiniMonth today={today} birthdays={birthdays} />
        </div>
        <div className="mt-2 space-y-0.5">
          {upcoming.slice(0, 2).map(item => (
            <div key={`${item.name}-${item.birthday}`} className="flex items-center justify-between gap-2 px-0.5 text-[10px]">
              <span className="min-w-0 truncate text-white/65">{item.name}</span>
              <span className="shrink-0 tabular-nums text-rose-100/65">{item.diff === 0 ? '今天' : `${item.diff} 天`}</span>
            </div>
          ))}
        </div>
        <button
          type="button"
          data-widget-control=""
          onClick={(e) => { e.stopPropagation(); onOpen?.('birthday') }}
          className="mt-1 self-start text-[9px] text-white/45 transition-colors hover:text-white/80"
        >
          打开 →
        </button>
      </div>
    )
  }

  if (big) {
    return (
      <div className="flex h-full w-full flex-col p-2.5">
        <div className="flex items-center justify-between text-[10px] uppercase tracking-[0.14em] text-white/55">
          <span className="flex items-center gap-1"><CalendarHeart className="h-3 w-3" /> Birthday</span>
          <span className="text-white/40">{today.getMonth() + 1} 月</span>
        </div>
        <div className="mt-1 flex-1 rounded-xl bg-black/10 px-1 py-0">
          <MiniMonth today={today} birthdays={birthdays} />
        </div>
        <button
          type="button"
          data-widget-control=""
          onClick={(e) => { e.stopPropagation(); onOpen?.('birthday') }}
          className="mt-1 flex items-center justify-between gap-1.5 text-left text-[9px] text-white/55 hover:text-white/85"
        >
          <span className="min-w-0 flex-1 truncate">{todayList.length ? `今天 · ${todayNames}` : next ? `${nextDate} · ${next.name} · ${nextText}` : '暂无生日数据'}</span>
          <span className="shrink-0 whitespace-nowrap text-white/35">打开 →</span>
        </button>
      </div>
    )
  }

  if (w === 1 && h === 2) {
    return (
      <div className="flex h-full w-full flex-col p-3">
        <div className="flex items-center gap-1.5 text-[9px] uppercase tracking-[0.14em] text-white/55">
          <CalendarHeart className="h-3 w-3" /> Birthday
        </div>
        <div className="flex min-w-0 flex-1 flex-col items-center justify-center text-center">
          <div className={`font-semibold leading-none text-white ${todayList.length ? 'text-[24px]' : 'text-[34px] tabular-nums'}`}>
            {todayList.length ? '今天' : next ? next.diff : '—'}
          </div>
          <div className="mt-1 text-[9px] text-white/55">{todayList.length ? '生日' : next ? '天后' : '暂无'}</div>
          <div className="mt-2 max-w-full truncate text-[13px] font-medium text-rose-100/90">{primaryName || '暂无寿星'}</div>
          {nextDate && <div className="mt-1 text-[9px] text-white/45">{nextDate}</div>}
        </div>
        <button
          type="button"
          data-widget-control=""
          onClick={(e) => { e.stopPropagation(); onOpen?.('birthday') }}
          className="self-start text-[9px] text-white/50 transition-colors hover:text-white/85"
        >
          打开 →
        </button>
      </div>
    )
  }

  return (
    <div className="flex h-full w-full flex-col p-3.5">
      <div className="flex items-center gap-1.5 text-[10px] uppercase tracking-[0.16em] text-white/55">
        <CalendarHeart className="h-3 w-3" /> Birthday
      </div>
      <div className="flex min-w-0 flex-1 items-center gap-2.5">
        <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-rose-200/20 bg-rose-400/15 text-[13px] font-semibold text-rose-100">
          {primaryName ? primaryName.slice(0, 1) : '—'}
        </div>
        <div className="min-w-0">
          <div className="truncate text-[14px] font-semibold leading-tight text-white">{primaryName || '暂无寿星'}</div>
          <div className="mt-0.5 truncate text-[10px] text-white/55">{nextText}{nextDate ? ` · ${nextDate}` : ''}</div>
        </div>
      </div>
      <button
        type="button"
        data-widget-control=""
        onClick={(e) => { e.stopPropagation(); onOpen?.('birthday') }}
        className="self-start text-[10px] text-white/50 transition-colors hover:text-white/85"
      >
        打开生日日历 →
      </button>
    </div>
  )
}

function StatsWidget({ w, h, config, rows, onOpenPage }) {
  const metrics = Array.isArray(config?.metrics) && config.metrics.length
    ? config.metrics
    : ['characters', 'weapons', 'artifacts']
  const labels = { characters: '角色', weapons: '武器', artifacts: '圣遗物' }
  const paths = { characters: '/characters', weapons: '/weapons', artifacts: '/artifacts' }
  const counts = rows || {}
  const compact = w === 1 && h === 1
  const wide = w >= 4
  const tallShape = w === 2 && h === 3
  const big = w >= 2 && h >= 2
  const total = metrics.reduce((sum, key) => sum + (Number(counts[key]) || 0), 0)

  if (compact) {
    return (
      <button
        type="button"
        data-widget-control=""
        onClick={(e) => { e.stopPropagation(); onOpenPage?.('/characters') }}
        className="flex h-full w-full flex-col items-center justify-center p-2 text-center"
      >
        <BarChart3 className="mb-1 h-3.5 w-3.5 text-emerald-200/80" />
        <div className="text-[24px] font-semibold leading-none tabular-nums text-white">{total}</div>
        <div className="mt-1 text-[9px] text-white/55">收录条目</div>
      </button>
    )
  }

  if (w === 1 && h === 2) {
    return (
      <div className="flex h-full w-full flex-col p-3">
        <div className="flex items-center gap-1.5 text-[9px] uppercase tracking-[0.14em] text-white/55">
          <BarChart3 className="h-3 w-3" /> Database
        </div>
        <div className="mt-2">
          <div className="text-[28px] font-semibold leading-none tabular-nums text-white">{total}</div>
          <div className="mt-1 text-[9px] text-white/50">收录条目</div>
        </div>
        <div className="mt-2 flex flex-1 flex-col justify-end gap-0.5">
          {metrics.map((key) => (
            <button
              key={key}
              type="button"
              data-widget-control=""
              onClick={(e) => { e.stopPropagation(); onOpenPage?.(paths[key] || '/characters') }}
              className="flex items-center justify-between rounded-lg px-1.5 py-1 text-left transition-colors hover:bg-white/10"
            >
              <span className="text-[10px] text-white/55">{labels[key] || key}</span>
              <span className="text-[13px] font-semibold tabular-nums text-white">{Number.isFinite(Number(counts[key])) ? counts[key] : '—'}</span>
            </button>
          ))}
        </div>
      </div>
    )
  }

  if (wide) {
    return (
      <div className="flex h-full w-full items-stretch gap-4 p-4">
        <div className="flex w-[32%] min-w-[112px] flex-col justify-center">
          <div className="flex items-center gap-1.5 text-[9px] uppercase tracking-[0.16em] text-white/50">
            <BarChart3 className="h-3 w-3" /> Database
          </div>
          <div className="mt-2 text-[44px] font-semibold leading-none tabular-nums text-white">{total}</div>
          <div className="mt-1.5 text-[10px] text-white/50">收录条目</div>
        </div>
        <div className="grid flex-1 grid-cols-3 gap-2">
          {metrics.map((key) => (
            <button
              key={key}
              type="button"
              data-widget-control=""
              onClick={(e) => { e.stopPropagation(); onOpenPage?.(paths[key] || '/characters') }}
              className="flex flex-col justify-center rounded-2xl bg-white/5 px-3 py-2 text-left transition-colors hover:bg-white/10"
            >
              <div className="text-[22px] font-semibold leading-none tabular-nums text-white">{Number.isFinite(Number(counts[key])) ? counts[key] : '—'}</div>
              <div className="mt-1.5 text-[10px] text-white/50">{labels[key] || key}</div>
            </button>
          ))}
        </div>
      </div>
    )
  }

  if (tallShape) {
    return (
      <div className="flex h-full w-full flex-col p-4">
        <div className="flex items-center gap-1.5 text-[9px] uppercase tracking-[0.16em] text-white/55">
          <BarChart3 className="h-3 w-3" /> Database
        </div>
        <div className="mt-3">
          <div className="text-[40px] font-semibold leading-none tabular-nums text-white">{total}</div>
          <div className="mt-1 text-[10px] text-white/50">收录条目</div>
        </div>
        <div className="mt-4 flex flex-1 flex-col justify-center gap-2">
          {metrics.map((key) => (
            <button
              key={key}
              type="button"
              data-widget-control=""
              onClick={(e) => { e.stopPropagation(); onOpenPage?.(paths[key] || '/characters') }}
              className="flex items-center justify-between rounded-xl bg-white/5 px-3 py-2 text-left transition-colors hover:bg-white/10"
            >
              <span className="text-[11px] text-white/60">{labels[key] || key}</span>
              <span className="text-[17px] font-semibold tabular-nums text-white">{Number.isFinite(Number(counts[key])) ? counts[key] : '—'}</span>
            </button>
          ))}
        </div>
      </div>
    )
  }

  return (
    <div className={`flex h-full w-full flex-col ${big ? 'p-4' : 'p-3.5'}`}>
      <div className="flex items-center gap-1.5 text-[10px] uppercase tracking-[0.16em] text-white/55">
        <BarChart3 className="h-3 w-3" /> Database
      </div>
      {big ? (
        <div className="flex flex-1 flex-col justify-center">
          <div className="text-[38px] font-semibold leading-none tabular-nums text-white">{total}</div>
          <div className="mt-1 text-[10px] text-white/50">收录条目</div>
          <div className="mt-3 grid grid-cols-3 gap-1.5">
            {metrics.map((key) => (
              <button
                key={key}
                type="button"
                data-widget-control=""
                onClick={(e) => { e.stopPropagation(); onOpenPage?.(paths[key] || '/characters') }}
                className="rounded-xl bg-white/5 px-1.5 py-1.5 text-left transition-colors hover:bg-white/10"
              >
                <div className="text-[15px] font-semibold tabular-nums leading-none text-white">{Number.isFinite(Number(counts[key])) ? counts[key] : '—'}</div>
                <div className="mt-1 text-[9px] text-white/50">{labels[key] || key}</div>
              </button>
            ))}
          </div>
        </div>
      ) : (
        <div className="flex min-w-0 flex-1 items-center">
          {metrics.map((key) => (
            <button
              key={key}
              type="button"
              data-widget-control=""
              onClick={(e) => { e.stopPropagation(); onOpenPage?.(paths[key] || '/characters') }}
              className="min-w-0 flex-1 rounded-lg px-1 py-1 text-left transition-colors hover:bg-white/10"
            >
              <div className="text-[17px] font-semibold leading-none tabular-nums text-white">{Number.isFinite(Number(counts[key])) ? counts[key] : '—'}</div>
              <div className="mt-1 truncate text-[9px] text-white/50">{labels[key] || key}</div>
            </button>
          ))}
        </div>
      )}
    </div>
  )
}

function SearchWidget({ w, h, onOpen }) {
  const compact = w === 1 && h === 1
  const tall = w === 1 && h === 2
  const wide = w >= 4
  const square = w >= 2 && h >= 2

  if (wide) {
    return (
      <button
        type="button"
        data-widget-control=""
        onClick={(e) => { e.stopPropagation(); onOpen?.('search') }}
        className="flex h-full w-full items-center gap-5 p-5 text-left"
      >
        <span className="flex h-14 w-14 shrink-0 items-center justify-center rounded-2xl border border-white/20 bg-white/15">
          <Search className="h-6 w-6 text-white" />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block text-[18px] font-semibold leading-tight text-white">搜索整台终端</span>
          <span className="mt-1 block text-[11px] leading-relaxed text-white/55">角色、武器、圣遗物、书籍与页面内容</span>
        </span>
        <span className="shrink-0 text-[10px] text-white/40">打开 →</span>
      </button>
    )
  }

  if (square) {
    return (
      <button
        type="button"
        data-widget-control=""
        onClick={(e) => { e.stopPropagation(); onOpen?.('search') }}
        className="flex h-full w-full flex-col items-center justify-center gap-3 p-4 text-center"
      >
        <span className="flex h-14 w-14 items-center justify-center rounded-2xl border border-white/20 bg-white/15">
          <Search className="h-6 w-6 text-white" />
        </span>
        <span>
          <span className="block text-[13px] font-semibold text-white">搜索整台终端</span>
          <span className="mt-1 block text-[10px] text-white/45">点击打开 Spotlight</span>
        </span>
      </button>
    )
  }

  return (
    <button
      type="button"
      data-widget-control=""
      onClick={(e) => { e.stopPropagation(); onOpen?.('search') }}
      className={`flex h-full w-full flex-col items-center justify-center text-center ${compact ? 'gap-1 p-2' : tall ? 'gap-2 p-3' : 'gap-2 p-3'}`}
    >
      <span className={`flex items-center justify-center rounded-2xl border border-white/20 bg-white/15 ${compact ? 'h-9 w-9' : 'h-11 w-11'}`}>
        <Search className={`${compact ? 'h-4 w-4' : 'h-5 w-5'} text-white`} />
      </span>
      {tall && <span className="text-[10px] text-white/70">搜索</span>}
      {w >= 2 && <span className="text-[11px] text-white/75">搜索整台终端</span>}
    </button>
  )
}

// ── 单个小组件 ────────────────────────────────────────────────────
function WidgetTile({
  widget, def, gridCols, desktopRef, getOccupiedCells, onMove, onResize, onRemove,
  onEdit, onOpenApp, onOpenPage, birthdayRows, statRows, editMode,
}) {
  const [dragging, setDragging] = useState(false)
  const [dragPos, setDragPos] = useState(null)
  const [menu, setMenu] = useState(null)
  const [resizeTarget, setResizeTarget] = useState(null)
  const resizeStart = useRef(null)
  const resizeTargetRef = useRef(null)
  const dragStart = useRef({ x: 0, y: 0 })
  const dragOffset = useRef({ x: 0, y: 0 })
  const tileRef = useRef(null)

  useEffect(() => {
    if (!menu) return
    const close = () => setMenu(null)
    window.addEventListener('mousedown', close)
    window.addEventListener('contextmenu', close)
    return () => {
      window.removeEventListener('mousedown', close)
      window.removeEventListener('contextmenu', close)
    }
  }, [menu])

  const handleMouseDown = (e) => {
    if (e.button !== 0) return
    // 小组件是桌面上的独立层，按下时不能触发桌面框选。
    e.stopPropagation()
    if (e.target.closest('[data-widget-control]')) return
    e.preventDefault()
    const rect = tileRef.current?.getBoundingClientRect()
    if (!rect) return
    dragStart.current = { x: e.clientX, y: e.clientY }
    dragOffset.current = { x: e.clientX - rect.left, y: e.clientY - rect.top }
    setDragging(true)
    setDragPos({ x: e.clientX, y: e.clientY })
  }

  useEffect(() => {
    if (!dragging) return
    const handleMove = (e) => setDragPos({ x: e.clientX, y: e.clientY })
    const handleUp = (e) => {
      setDragging(false)
      setDragPos(null)
      const rect = desktopRef.current?.getBoundingClientRect()
      if (!rect) return
      const rawCol = Math.round((e.clientX - rect.left - dragOffset.current.x) / GRID_CELL)
      const rawRow = Math.round((e.clientY - rect.top - dragOffset.current.y) / GRID_CELL)
      onMove(widget.id, rawCol, rawRow)
    }
    window.addEventListener('mousemove', handleMove)
    window.addEventListener('mouseup', handleUp)
    return () => {
      window.removeEventListener('mousemove', handleMove)
      window.removeEventListener('mouseup', handleUp)
    }
  }, [dragging, desktopRef, onMove, widget.id])

  // iOS 编辑模式：拖右下角手柄，吸附到该小组件允许的尺寸。
  const resizing = resizeTarget !== null
  useEffect(() => {
    if (!resizing) return
    const handleMove = (e) => {
      const start = resizeStart.current
      if (!start) return
      const dx = Math.round((e.clientX - start.x) / GRID_CELL)
      const dy = Math.round((e.clientY - start.y) / GRID_CELL)
      const maxW = Math.max(...def.sizes.map(([sw]) => sw))
      const maxH = Math.max(...def.sizes.map(([, sh]) => sh))
      const rawW = Math.max(1, Math.min(maxW, start.w + dx))
      const rawH = Math.max(1, Math.min(maxH, start.h + dy))
      let best = null
      let bestDistance = Infinity
      for (const [aw, ah] of def.sizes) {
        const distance = Math.abs(aw - rawW) + Math.abs(ah - rawH)
        if (distance < bestDistance || (distance === bestDistance && best && aw * ah > best[0] * best[1])) {
          bestDistance = distance
          best = [aw, ah]
        }
      }
      if (!best) return
      const next = { w: best[0], h: best[1] }
      resizeTargetRef.current = next
      setResizeTarget(next)
    }
    const handleUp = () => {
      const target = resizeTargetRef.current
      const start = resizeStart.current
      resizeStart.current = null
      resizeTargetRef.current = null
      setResizeTarget(null)
      if (target && start && (target.w !== widget.w || target.h !== widget.h)) {
        onResize(widget.id, target.w, target.h)
      }
    }
    window.addEventListener('mousemove', handleMove)
    window.addEventListener('mouseup', handleUp)
    return () => {
      window.removeEventListener('mousemove', handleMove)
      window.removeEventListener('mouseup', handleUp)
    }
  }, [resizing, def.sizes, onResize, widget.id, widget.w, widget.h])

  const handleResizeStart = (e) => {
    if (!editMode || e.button !== 0) return
    e.preventDefault()
    e.stopPropagation()
    const start = { x: e.clientX, y: e.clientY, w: widget.w, h: widget.h }
    resizeStart.current = start
    const initial = { w: widget.w, h: widget.h }
    resizeTargetRef.current = initial
    setResizeTarget(initial)
  }

  const rect = widgetRect(widget)
  const boxRect = resizeTarget
    ? { ...rect, width: resizeTarget.w * GRID_CELL - 8, height: resizeTarget.h * GRID_CELL - 8 }
    : rect
  const draggingStyle = dragging && dragPos && desktopRef.current
    ? {
        left: dragPos.x - desktopRef.current.getBoundingClientRect().left - dragOffset.current.x,
        top: dragPos.y - desktopRef.current.getBoundingClientRect().top - dragOffset.current.y,
        width: rect.width,
        height: rect.height,
        zIndex: 50,
        transition: 'none',
      }
    : { ...boxRect, zIndex: resizing ? 60 : 2, transition: resizing ? 'left 150ms cubic-bezier(.22,1,.36,1), top 150ms cubic-bezier(.22,1,.36,1), width 190ms cubic-bezier(.22,1,.36,1), height 190ms cubic-bezier(.22,1,.36,1)' : 'left .15s ease, top .15s ease, width .15s ease, height .15s ease' }

  const previewW = resizeTarget?.w ?? widget.w
  const previewH = resizeTarget?.h ?? widget.h
  const content = widget.type === 'clock'
    ? <ClockWidget w={previewW} h={previewH} config={widget.config} />
    : widget.type === 'birthday'
      ? <BirthdayWidget w={previewW} h={previewH} rows={birthdayRows} onOpen={onOpenApp} />
      : widget.type === 'stats'
        ? <StatsWidget w={previewW} h={previewH} config={widget.config} rows={statRows} onOpenPage={onOpenPage} />
        : <SearchWidget w={previewW} h={previewH} onOpen={onOpenApp} />

  return (
    <>
      <div
        ref={tileRef}
        className="absolute select-none"
        style={draggingStyle}
        data-desktop-widget={widget.id}
        data-widget-type={widget.type}
        data-widget-size={`${widget.w}x${widget.h}`}
        onMouseDown={handleMouseDown}
        onContextMenu={(e) => { e.preventDefault(); e.stopPropagation(); setMenu({ x: e.clientX, y: e.clientY }) }}
      >
        <div className={`relative h-full w-full overflow-hidden border border-white/15 bg-white/10 bg-gradient-to-br transition-[border-radius] duration-200 ease-out ${def?.accent || 'from-white/10 to-white/5'} backdrop-blur-2xl shadow-[0_12px_32px_rgba(0,0,0,0.28)] ${previewW === 1 && previewH === 1 ? 'rounded-[18px]' : 'rounded-[22px]'} ${dragging ? 'scale-[1.02] shadow-2xl' : ''} ${resizing ? 'ring-2 ring-white/45' : ''}`}>
          <div className="absolute inset-x-0 top-0 h-px bg-white/30 pointer-events-none" />
          <div className={`h-full w-full ${editMode ? 'pointer-events-none' : ''}`}>{content}</div>
        </div>
        {resizing && (
          <div data-widget-size-badge="" className="pointer-events-none absolute bottom-2 left-2 z-30 rounded-md bg-black/45 px-1.5 py-0.5 text-[9px] tabular-nums text-white/75 backdrop-blur-md">
            {previewW} × {previewH}
          </div>
        )}
        {editMode && (
          <button
            type="button"
            data-widget-control=""
            data-widget-remove=""
            aria-label="收回小组件"
            title="收回"
            onMouseDown={(e) => { e.preventDefault(); e.stopPropagation() }}
            onClick={(e) => { e.preventDefault(); e.stopPropagation(); onRemove(widget.id) }}
            className="absolute -left-1.5 -top-1.5 z-30 flex h-5 w-5 items-center justify-center rounded-full border border-white/60 bg-neutral-500/95 text-white shadow-md transition-colors hover:bg-neutral-400"
          >
            <X className="h-3 w-3" strokeWidth={3} />
          </button>
        )}
        {editMode && (
          <button
            type="button"
            data-widget-control=""
            data-widget-resize=""
            aria-label="拖动调整小组件尺寸"
            title="拖动调整尺寸"
            onMouseDown={handleResizeStart}
            className="absolute -bottom-1 -right-1 z-30 flex h-6 w-6 cursor-se-resize items-center justify-center rounded-full border border-white/50 bg-slate-950/70 text-white/85 shadow-lg backdrop-blur-md transition-transform hover:scale-110 hover:bg-slate-950/85 hover:text-white"
          >
            <svg width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round">
              <path d="M10.2 1.8 1.8 10.2M10.2 5.8 5.8 10.2" />
            </svg>
          </button>
        )}
      </div>

      {menu && (
        <div
          className="os-glass-panel fixed z-[300] w-44 py-1 rounded-2xl bg-surface-900/95 backdrop-blur-xl border border-white/10 shadow-2xl animate-scale-in"
          style={{ left: Math.min(menu.x, window.innerWidth - 200), top: Math.min(menu.y, window.innerHeight - 250) }}
          onMouseDown={e => e.stopPropagation()}
          onContextMenu={e => e.stopPropagation()}
        >
          <button onClick={() => { setMenu(null); onEdit(widget.id) }} className="w-full flex items-center gap-2.5 px-3.5 py-2 text-sm text-surface-200 hover:bg-white/10 transition-colors">
            <Sparkles className="w-3.5 h-3.5" /> 编辑小组件
          </button>
          <div className="px-3.5 pt-2 pb-1 text-[10px] uppercase tracking-wider text-surface-500">尺寸</div>
          <div className="px-2 pb-1 grid grid-cols-3 gap-1">
            {def.sizes.map(([w, h]) => {
              const active = widget.w === w && widget.h === h
              return (
                <button
                  key={`${w}x${h}`}
                  onClick={() => { setMenu(null); onResize(widget.id, w, h) }}
                  title={`${w}×${h}`}
                  className={`flex-1 flex items-center justify-center gap-1 rounded-lg py-1.5 text-[11px] border transition-colors ${active ? 'border-blue-400/70 bg-blue-500/20 text-blue-100' : 'border-white/10 text-surface-300 hover:bg-white/10'}`}
                >
                  {w === 1 && h === 1 ? <Square className="w-3.5 h-3.5" /> : w > h ? <RectangleHorizontal className="w-3.5 h-3.5" /> : h > w ? <RectangleVertical className="w-3.5 h-3.5" /> : <LayoutGrid className="w-3.5 h-3.5" />}
                  {w}×{h}
                </button>
              )
            })}
          </div>
          <button onClick={() => { setMenu(null); onRemove(widget.id) }} className="w-full flex items-center gap-2.5 px-3.5 py-2 text-sm text-surface-400 hover:bg-white/10 hover:text-surface-200 transition-colors">
            <X className="w-3.5 h-3.5" /> 收回
          </button>
        </div>
      )}
    </>
  )
}

// ── 选择器 / 编辑弹窗 ─────────────────────────────────────────────
function PickerDialog({ onClose, onPick }) {
  const { overlayRef, overlayProps } = useOverlay({ open: true, onClose, label: '添加小组件' })
  return (
    <div className="fixed inset-0 z-[1200] flex items-center justify-center bg-black/50 backdrop-blur-sm p-6" {...overlayProps} ref={overlayRef} onMouseDown={e => e.stopPropagation()}>
      <div className="w-full max-w-lg rounded-3xl border border-white/15 bg-surface-900/95 backdrop-blur-2xl shadow-2xl overflow-hidden">
        <div className="flex items-center justify-between px-5 py-4 border-b border-white/10">
          <div>
            <h3 className="text-sm font-semibold text-white">添加小组件</h3>
            <p className="text-[11px] text-surface-500 mt-0.5">选择后放到桌面，可随时拖动、改尺寸或收回</p>
          </div>
          <button onClick={onClose} aria-label="关闭" className="p-1.5 rounded-lg text-surface-400 hover:bg-white/10 hover:text-white transition-colors"><X className="w-4 h-4" /></button>
        </div>
        <div className="p-4 grid grid-cols-2 gap-3">
          {WIDGET_TYPE_LIST.map((def) => {
            const Icon = def.icon
            return (
              <button
                key={def.id}
                onClick={() => onPick(def)}
                className="group text-left rounded-2xl border border-white/10 bg-white/5 hover:bg-white/10 hover:border-white/20 p-4 transition-colors"
              >
                <span className={`inline-flex w-10 h-10 rounded-xl bg-gradient-to-br ${def.accent} border border-white/15 items-center justify-center mb-3`}>
                  <Icon className="w-5 h-5 text-white" />
                </span>
                <div className="text-sm font-medium text-white">{def.name}</div>
                <div className="text-[11px] text-surface-400 mt-1 leading-relaxed">{def.description}</div>
              </button>
            )
          })}
        </div>
      </div>
    </div>
  )
}

function EditDialog({ widget, def, onClose, onPatch, onResize, onRemove }) {
  const { overlayRef, overlayProps } = useOverlay({ open: true, onClose, label: '编辑小组件' })
  const config = widget.config || {}
  const patchConfig = (patch) => onPatch(widget.id, { config: { ...config, ...patch } })
  return (
    <div className="fixed inset-0 z-[1200] flex items-center justify-center bg-black/50 backdrop-blur-sm p-6" {...overlayProps} ref={overlayRef} onMouseDown={e => e.stopPropagation()}>
      <div className="w-full max-w-md rounded-3xl border border-white/15 bg-surface-900/95 backdrop-blur-2xl shadow-2xl overflow-hidden">
        <div className="flex items-center justify-between px-5 py-4 border-b border-white/10">
          <h3 className="text-sm font-semibold text-white">编辑 · {def?.name || widget.type}</h3>
          <button onClick={onClose} aria-label="关闭" className="p-1.5 rounded-lg text-surface-400 hover:bg-white/10 hover:text-white transition-colors"><X className="w-4 h-4" /></button>
        </div>
        <div className="p-5 space-y-4">
          <div>
            <div className="text-[10px] uppercase tracking-wider text-surface-500 mb-2">尺寸</div>
            <div className="grid grid-cols-3 gap-1.5">
              {def.sizes.map(([w, h]) => {
                const active = widget.w === w && widget.h === h
                return (
                  <button
                    key={`${w}x${h}`}
                    onClick={() => onResize(widget.id, w, h)}
                    className={`flex-1 rounded-xl border px-3 py-2 text-xs transition-colors ${active ? 'border-blue-400/70 bg-blue-500/20 text-blue-100' : 'border-white/10 text-surface-300 hover:bg-white/10'}`}
                  >
                    {w} × {h}
                  </button>
                )
              })}
            </div>
          </div>
          {widget.type === 'clock' && (
            <label className="flex items-center justify-between gap-3 text-sm text-surface-200">
              <span>24 小时制</span>
              <input type="checkbox" checked={config.hour24 !== false} onChange={e => patchConfig({ hour24: e.target.checked })} className="accent-blue-500" />
            </label>
          )}
          {widget.type === 'clock' && (
            <label className="flex items-center justify-between gap-3 text-sm text-surface-200">
              <span>显示秒</span>
              <input type="checkbox" checked={!!config.seconds} onChange={e => patchConfig({ seconds: e.target.checked })} className="accent-blue-500" />
            </label>
          )}
          {widget.type === 'stats' && (
            <div>
              <div className="text-[10px] uppercase tracking-wider text-surface-500 mb-2">显示指标</div>
              {[['characters', '角色'], ['weapons', '武器'], ['artifacts', '圣遗物']].map(([key, label]) => {
                const list = Array.isArray(config.metrics) ? config.metrics : ['characters', 'weapons', 'artifacts']
                const checked = list.includes(key)
                return (
                  <label key={key} className="flex items-center justify-between gap-3 py-1.5 text-sm text-surface-200">
                    <span>{label}</span>
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() => {
                        const next = checked ? list.filter(k => k !== key) : [...list, key]
                        if (next.length) patchConfig({ metrics: next })
                      }}
                      className="accent-blue-500"
                    />
                  </label>
                )
              })}
            </div>
          )}
          {widget.type === 'birthday' && (
            <p className="text-xs text-surface-400 leading-relaxed">自动显示今天的寿星；今天没人过生日时显示最近的一位。</p>
          )}
          <div className="flex items-center justify-between pt-2 border-t border-white/10">
            <button onClick={() => { onRemove(widget.id); onClose() }} className="text-xs text-rose-300/80 hover:text-rose-200 transition-colors">收回小组件</button>
            <button onClick={onClose} className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white/10 hover:bg-white/15 text-xs text-white transition-colors"><Check className="w-3.5 h-3.5" /> 完成</button>
          </div>
        </div>
      </div>
    </div>
  )
}

// ── 小组件层 ──────────────────────────────────────────────────────
export default function DesktopWidgetLayer({
  widgets = {},
  gridCols,
  desktopRef,
  getOccupiedCells,
  onWidgetsChange,
  onOpenApp,
  onOpenPage,
  editMode = false,
  onExitEditMode,
}) {
  const db = useDb()
  const [pickerOpen, setPickerOpen] = useState(false)
  const [editingId, setEditingId] = useState(null)
  const [notice, setNotice] = useState('')
  const [birthdayRows, setBirthdayRows] = useState([])
  const [statRows, setStatRows] = useState({})

  useEffect(() => {
    let alive = true
    db.query('SELECT name_zh, birthday FROM characters WHERE birthday IS NOT NULL').then(res => {
      if (alive) setBirthdayRows(Array.isArray(res?.data) ? res.data : [])
    }).catch(() => {})
    db.query(`SELECT
      (SELECT COUNT(*) FROM characters) AS characters,
      (SELECT COUNT(*) FROM weapons) AS weapons,
      (SELECT COUNT(*) FROM artifacts) AS artifacts`).then(res => {
      if (alive && res?.data?.[0]) setStatRows(res.data[0])
    }).catch(() => {})
    return () => { alive = false }
  }, [db])

  // 配置对象的 key 才是稳定 id；兼容早期没有写 id 字段的小组件。
  const list = Object.entries(widgets || {}).map(([id, widget]) => ({ ...widget, id }))

  const persist = (next) => onWidgetsChange(next)

  const patchWidget = (id, patch) => {
    const cur = widgets[id]
    if (!cur) return
    persist({ ...widgets, [id]: { ...cur, ...patch } })
  }

  const removeWidget = (id) => {
    const next = { ...widgets }
    delete next[id]
    persist(next)
  }

  const moveWidget = (id, rawCol, rawRow) => {
    const cur = widgets[id]
    if (!cur) return
    const size = resolveWidgetDrop({
      rawCol, rawRow, width: cur.w, height: cur.h,
      occupied: getOccupiedCells(id), gridCols, maxRows: 40,
    })
    if (!size) return
    persist({ ...widgets, [id]: { ...cur, col: size.col, row: size.row } })
  }

  const resizeWidget = (id, w, h) => {
    const cur = widgets[id]
    if (!cur) return
    if (!sizeAllowed(cur.type, w, h)) return
    const size = resolveWidgetDrop({
      rawCol: cur.col, rawRow: cur.row, width: w, height: h,
      occupied: getOccupiedCells(id), gridCols, maxRows: 40,
    })
    if (!size) {
      setNotice('这个尺寸在当前位置放不下，先挪开一点再试')
      return
    }
    persist({ ...widgets, [id]: { ...cur, col: size.col, row: size.row, w: size.width, h: size.height } })
  }

  const addWidget = (def) => {
    const [w, h] = def.defaultSize
    const size = resolveWidgetDrop({
      rawCol: 0, rawRow: 0, width: w, height: h,
      occupied: getOccupiedCells(null), gridCols, maxRows: 40,
    })
    setPickerOpen(false)
    if (!size) {
      setNotice('桌面没有空位了，先收回一个图标或小组件')
      return
    }
    const id = createWidgetId()
    persist({
      ...widgets,
      [id]: {
        id, type: def.id, col: size.col, row: size.row,
        w: size.width, h: size.height, config: { ...def.defaultConfig },
      },
    })
  }

  const editing = editingId ? widgets[editingId] : null
  const editingDef = editing ? WIDGET_TYPES[editing.type] : null

  return (
    <>
      {list.map(widget => {
        const def = WIDGET_TYPES[widget.type]
        if (!def) return null
        return (
          <WidgetTile
            key={widget.id}
            widget={widget}
            def={def}
            gridCols={gridCols}
            desktopRef={desktopRef}
            getOccupiedCells={getOccupiedCells}
            onMove={moveWidget}
            onResize={resizeWidget}
            onRemove={removeWidget}
            onEdit={setEditingId}
            onOpenApp={onOpenApp}
            onOpenPage={onOpenPage}
            birthdayRows={birthdayRows}
            statRows={statRows}
            editMode={editMode}
          />
        )
      })}

      {editMode && (
        <div className="absolute right-3 top-3 z-30 flex items-center gap-2" onMouseDown={e => e.stopPropagation()}>
          <button
            type="button"
            data-widget-add=""
            onClick={() => setPickerOpen(true)}
            className="flex items-center gap-1.5 rounded-full border border-white/20 bg-black/35 px-3 py-1.5 text-[11px] text-white/85 backdrop-blur-xl transition-colors hover:bg-black/55 hover:text-white"
            title="添加小组件"
          >
            <Plus className="h-3.5 w-3.5" /> 小组件
          </button>
          <button
            type="button"
            data-desktop-edit-done=""
            onClick={() => onExitEditMode?.()}
            className="rounded-full border border-white/25 bg-white/90 px-3.5 py-1.5 text-[11px] font-medium text-slate-900 shadow-lg transition-colors hover:bg-white"
          >
            完成
          </button>
        </div>
      )}

      {notice && (
        <div className="absolute bottom-3 left-1/2 -translate-x-1/2 z-40 px-3 py-1.5 rounded-lg bg-black/60 backdrop-blur-xl border border-white/10 text-[11px] text-white/80">
          {notice}
          <button onClick={() => setNotice('')} className="ml-2 text-white/50 hover:text-white">×</button>
        </div>
      )}

      {pickerOpen && <PickerDialog onClose={() => setPickerOpen(false)} onPick={addWidget} />}
      {editing && editingDef && (
        <EditDialog
          widget={editing}
          def={editingDef}
          onClose={() => setEditingId(null)}
          onPatch={patchWidget}
          onResize={resizeWidget}
          onRemove={removeWidget}
        />
      )}
    </>
  )
}
