import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Cake, CalendarDays, ChevronLeft, ChevronRight, Loader2, RefreshCw } from 'lucide-react'
import { useDb } from '../../context/DbContext'
import { useTerminalOptional } from '../../context/TerminalContext'
import { useLazyImage } from '../../hooks/useLazyImage'
import {
  WEEK_LABELS, buildBirthdayIndex, buildMonthCells, birthdaysForCell,
  countBirthdaysByMonth, formatBirthday, isLeapYear,
} from '../../utils/birthdayCalendar.mjs'

const ELEMENT_RING = {
  1: 'ring-red-500/50',
  2: 'ring-blue-500/50',
  3: 'ring-cyan-500/50',
  4: 'ring-purple-500/50',
  5: 'ring-green-500/50',
  6: 'ring-sky-400/50',
  7: 'ring-yellow-400/50',
}

function CharacterAvatar({ character }) {
  const filename = character.card_art || character.splash_art || null
  const { ref, src } = useLazyImage(filename, 96)
  return (
    <span
      ref={ref}
      className={`flex h-6 w-6 shrink-0 items-center justify-center overflow-hidden rounded-full bg-surface-700 ring-1 ${ELEMENT_RING[character.element_id] || 'ring-surface-600/60'}`}
    >
      {src
        ? <img src={src} alt="" className="h-full w-full object-cover" draggable={false} />
        : <span className="text-[10px] font-semibold text-surface-300">{String(character.name_zh || '?').slice(0, 1)}</span>}
    </span>
  )
}

function BirthdayChip({ character, isFocused, isLeapOverflow, onOpen }) {
  return (
    <button
      type="button"
      onClick={() => onOpen(character)}
      data-birthday-chip=""
      data-birthday-focus={isFocused ? 'true' : undefined}
      title={`${character.name_zh} · ${formatBirthday(character.birthdayInfo)} 生日${isLeapOverflow ? '（闰日，平年显示在 2 月 28 日）' : ''}`}
      className={`group flex w-full min-w-0 items-center gap-1.5 rounded-lg border px-1 py-1 text-left transition-all ${
        isFocused
          ? 'border-accent-gold/60 bg-accent-gold/10 ring-1 ring-accent-gold/50'
          : 'border-transparent hover:border-surface-600/60 hover:bg-surface-700/50'
      }`}
    >
      <CharacterAvatar character={character} />
      <span className="min-w-0 flex-1 truncate text-[11px] text-surface-200 group-hover:text-white">
        {character.name_zh}
      </span>
      {isLeapOverflow && (
        <span className="shrink-0 rounded bg-sky-500/15 px-1 text-[9px] leading-4 text-sky-300">闰</span>
      )}
    </button>
  )
}

/**
 * 生日日历小程序。
 * initialData: { month?: 1-12, focus?: 角色 id, __ts?: number }
 */
export default function BirthdayCalendarApp({ initialData }) {
  const { query } = useDb()
  const terminal = useTerminalOptional()
  const navigate = useNavigate()
  const [today] = useState(() => new Date())
  const appliedTs = useRef(0)

  const [year, setYear] = useState(() => today.getFullYear())
  const [month, setMonth] = useState(() => today.getMonth() + 1)
  const [focusId, setFocusId] = useState('')
  const [rows, setRows] = useState([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState(null)
  const [reloadKey, setReloadKey] = useState(0)

  useEffect(() => {
    if (!initialData || initialData.__ts === appliedTs.current) return
    appliedTs.current = initialData.__ts || 0
    const m = Number(initialData.month)
    if (Number.isInteger(m) && m >= 1 && m <= 12) setMonth(m)
    setFocusId(initialData.focus != null ? String(initialData.focus) : '')
  }, [initialData])

  useEffect(() => {
    let cancelled = false
    setLoading(true)
    setError(null)
    query('SELECT id, name_zh, birthday, card_art, splash_art, element_id FROM characters ORDER BY birthday, id')
      .then(result => {
        if (!cancelled) setRows(Array.isArray(result?.data) ? result.data : [])
      })
      .catch(err => {
        if (!cancelled) setError(err?.message || String(err))
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })
    return () => { cancelled = true }
  }, [query, reloadKey])

  const birthdayIndex = useMemo(() => buildBirthdayIndex(rows), [rows])
  const allCharacters = useMemo(() => Array.from(birthdayIndex.values()).flat(), [birthdayIndex])
  const monthCounts = useMemo(() => countBirthdaysByMonth(birthdayIndex), [birthdayIndex])
  const monthEntries = useMemo(() => (
    allCharacters
      .filter(character => character.birthdayInfo.month === month)
      .sort((a, b) => (
        a.birthdayInfo.day - b.birthdayInfo.day
        || String(a.name_zh || '').localeCompare(String(b.name_zh || ''), 'zh-Hans-CN')
      ))
  ), [allCharacters, month])

  const focusEntry = useMemo(
    () => allCharacters.find(character => String(character.id) === focusId) || null,
    [allCharacters, focusId],
  )

  const openCharacter = useCallback((character) => {
    const path = `/characters/${character.id}`
    // 窗口跟随底层路由，点开角色详情时日历仍然浮在详情页上
    terminal?.updateAppState?.('birthday', { showOnPage: path })
    navigate(path)
  }, [navigate, terminal])

  const changeMonth = (delta) => {
    const offset = month - 1 + delta
    setYear(value => value + Math.floor(offset / 12))
    setMonth(((offset % 12) + 12) % 12 + 1)
  }

  const goToday = () => {
    setYear(today.getFullYear())
    setMonth(today.getMonth() + 1)
  }

  const isCurrentMonth = year === today.getFullYear() && month === today.getMonth() + 1
  const cells = useMemo(() => buildMonthCells(year, month), [year, month])
  const todayBirthdays = useMemo(
    () => birthdaysForCell(birthdayIndex, today.getFullYear(), today.getMonth() + 1, today.getDate()),
    [birthdayIndex, today],
  )
  const maxMonthCount = Math.max(1, ...monthCounts)
  const hasLeapDayBirthday = (birthdayIndex.get('02-29')?.length || 0) > 0
  const showLeapNote = month === 2 && !isLeapYear(year) && hasLeapDayBirthday
  const missingCount = rows.length - allCharacters.length

  return (
    <div className="h-full overflow-y-auto p-4" data-ui-glass-read="">
      <header className="mb-4 flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-start gap-3">
          <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-xl border border-accent-gold/30 bg-accent-gold/10 text-accent-gold">
            <CalendarDays className="h-4 w-4" />
          </span>
          <div>
            <h1 className="flex items-center gap-2 text-base font-semibold tracking-tight text-white">
              角色生日日历
              {focusEntry && <span className="rounded-full bg-accent-gold/10 px-2 py-0.5 text-[10px] font-normal text-accent-gold">已定位 · {focusEntry.name_zh}</span>}
            </h1>
            <p className="mt-0.5 text-[11px] text-surface-500">
              按月查看所有角色的生日；点击寿星会打开角色详情，日历窗口会一起跟过去。
            </p>
          </div>
        </div>

        {!loading && !error && (
          <div className="flex flex-wrap items-center gap-2">
            <span
              className="inline-flex items-center gap-1.5 rounded-full border border-surface-700 bg-surface-800/60 px-2.5 py-1 text-[11px] text-surface-300"
              title={missingCount > 0 ? `有 ${missingCount} 位角色未登记生日，不会出现在月历中` : '所有角色都已登记生日'}
            >
              <Cake className="h-3.5 w-3.5 text-accent-gold/80" />
              {allCharacters.length} / {rows.length} 位已登记
            </span>
            {todayBirthdays.length > 0 && (
              <span className="inline-flex items-center gap-1.5 rounded-full border border-accent-gold/30 bg-accent-gold/10 px-2.5 py-1 text-[11px] text-accent-gold">
                <Cake className="h-3.5 w-3.5" />
                今天生日 · {todayBirthdays.map(character => character.name_zh).join('、')}
              </span>
            )}
          </div>
        )}
      </header>

      {error ? (
        <div className="rounded-xl border border-red-500/20 bg-red-500/5 p-4 text-xs text-red-300">
          <p>读取角色生日失败：{error}</p>
          <button
            type="button"
            onClick={() => setReloadKey(value => value + 1)}
            className="mt-3 inline-flex items-center gap-1.5 rounded-lg border border-red-500/30 px-2.5 py-1.5 text-[11px] text-red-200 transition-colors hover:bg-red-500/10"
          >
            <RefreshCw className="h-3 w-3" />
            重试
          </button>
        </div>
      ) : loading ? (
        <div className="flex h-[420px] items-center justify-center rounded-xl border border-surface-800 bg-surface-900/40 text-xs text-surface-500">
          <Loader2 className="mr-2 h-4 w-4 animate-spin" />
          正在读取角色生日…
        </div>
      ) : allCharacters.length === 0 ? (
        <div className="rounded-xl border border-dashed border-surface-700 bg-surface-900/40 px-4 py-16 text-center">
          <Cake className="mx-auto h-8 w-8 text-surface-600" />
          <p className="mt-3 text-sm text-surface-300">还没有角色登记生日</p>
          <p className="mt-1 text-xs text-surface-500">在角色详情或角色列表里补充生日后，这里会自动出现。</p>
        </div>
      ) : (
        <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_264px]">
          <section className="overflow-hidden rounded-xl border border-surface-800 bg-surface-900/60" data-ui-glass-read="">
            <div
              data-help-target="birthday-month-nav"
              className="flex flex-wrap items-center justify-between gap-2 border-b border-surface-800 px-3 py-2.5"
            >
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => changeMonth(-1)}
                  aria-label="上一个月"
                  title="上一个月"
                  className="rounded-lg p-1.5 text-surface-400 transition-colors hover:bg-surface-800 hover:text-white"
                >
                  <ChevronLeft className="h-4 w-4" />
                </button>
                <div className="min-w-[7.5rem] px-1 text-center text-sm font-semibold tabular-nums text-surface-100">
                  {year} 年 {month} 月
                </div>
                <button
                  type="button"
                  onClick={() => changeMonth(1)}
                  aria-label="下一个月"
                  title="下一个月"
                  className="rounded-lg p-1.5 text-surface-400 transition-colors hover:bg-surface-800 hover:text-white"
                >
                  <ChevronRight className="h-4 w-4" />
                </button>
              </div>
              <div className="flex items-center gap-2">
                <span className="text-[10px] text-surface-500">当月 {monthEntries.length} 位寿星</span>
                <button
                  type="button"
                  onClick={goToday}
                  disabled={isCurrentMonth}
                  className={`rounded-lg border px-2.5 py-1 text-[11px] transition-colors ${
                    isCurrentMonth
                      ? 'cursor-default border-surface-800 text-surface-600'
                      : 'border-surface-700 text-surface-300 hover:border-surface-600 hover:bg-surface-800 hover:text-white'
                  }`}
                >
                  回到本月
                </button>
              </div>
            </div>

            <div className="grid grid-cols-7 gap-1.5 px-3 pb-1 pt-2.5">
              {WEEK_LABELS.map((label, index) => (
                <div
                  key={label}
                  className={`py-1 text-center text-[10px] tracking-widest ${index >= 5 ? 'text-surface-600' : 'text-surface-500'}`}
                >
                  {label}
                </div>
              ))}
            </div>

            <div className="grid grid-cols-7 gap-1.5 p-3 pt-1">
              {cells.map((day, index) => {
                if (day == null) {
                  return <div key={`blank-${index}`} aria-hidden="true" className="min-h-[104px] rounded-xl border border-surface-800/40 bg-surface-900/20" />
                }
                const dayBirthdays = birthdaysForCell(birthdayIndex, year, month, day)
                const isToday = year === today.getFullYear() && month === today.getMonth() + 1 && day === today.getDate()
                const isWeekend = index % 7 >= 5
                return (
                  <div
                    key={day}
                    className={`relative min-h-[104px] rounded-xl border p-2 transition-colors ${
                      isToday
                        ? 'border-accent-gold/60 bg-accent-gold/10'
                        : dayBirthdays.length > 0
                          ? 'border-surface-800 bg-surface-800/40'
                          : 'border-surface-800/70 bg-surface-900/40'
                    }`}
                  >
                    <div className="mb-1 flex items-center justify-between gap-1">
                      <span className={`text-xs tabular-nums ${
                        isToday
                          ? 'font-semibold text-accent-gold'
                          : isWeekend ? 'text-surface-500' : 'text-surface-400'
                      }`}>
                        {day}
                      </span>
                      {isToday && <span className="text-[9px] tracking-wider text-accent-gold/80">今天</span>}
                    </div>
                    <div className="space-y-1">
                      {dayBirthdays.map(character => {
                        const isLeapOverflow = month === 2 && day === 28
                          && character.birthdayInfo.month === 2 && character.birthdayInfo.day === 29
                          && !isLeapYear(year)
                        return (
                          <BirthdayChip
                            key={character.id}
                            character={character}
                            isFocused={String(character.id) === focusId}
                            isLeapOverflow={isLeapOverflow}
                            onOpen={openCharacter}
                          />
                        )
                      })}
                    </div>
                  </div>
                )
              })}
            </div>

            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-surface-800 px-3 py-2 text-[10px] text-surface-500">
              <span className="flex items-center gap-1.5">
                <span className="h-2 w-2 rounded-full bg-accent-gold/70" />
                今天
              </span>
              <span>点击寿星可打开角色详情</span>
              {showLeapNote && <span>2 月 29 日生日在平年并入 2 月 28 日显示</span>}
            </div>
          </section>

          <aside className="space-y-4">
            <section className="overflow-hidden rounded-xl border border-surface-800 bg-surface-900/60" data-ui-glass-read="">
              <div className="flex items-center justify-between border-b border-surface-800 px-3 py-2.5">
                <h2 className="text-xs font-medium text-surface-300">当月生日</h2>
                <span className="text-[10px] tabular-nums text-surface-500">{monthEntries.length} 位</span>
              </div>
              <div className="max-h-[360px] overflow-y-auto p-1.5">
                {monthEntries.length === 0 ? (
                  <div className="flex flex-col items-center gap-2 px-3 py-8 text-center">
                    <Cake className="h-6 w-6 text-surface-600" />
                    <p className="text-[11px] text-surface-500">这个月没有角色过生日</p>
                  </div>
                ) : monthEntries.map(character => {
                  const isFocused = String(character.id) === focusId
                  const isLeapOverflow = month === 2 && !isLeapYear(year)
                    && character.birthdayInfo.month === 2 && character.birthdayInfo.day === 29
                  return (
                    <button
                      key={character.id}
                      type="button"
                      onClick={() => openCharacter(character)}
                      aria-label={`查看${character.name_zh}的角色详情`}
                      className={`group flex w-full items-center gap-2 rounded-lg px-1.5 py-1.5 text-left transition-colors ${
                        isFocused ? 'bg-accent-gold/10' : 'hover:bg-surface-800/70'
                      }`}
                    >
                      <CharacterAvatar character={character} />
                      <span className="min-w-0 flex-1">
                        <span className={`block truncate text-[11px] ${isFocused ? 'text-accent-gold' : 'text-surface-200'}`}>
                          {character.name_zh}
                        </span>
                        <span className="block text-[9px] text-surface-500">
                          {character.birthdayInfo.month} 月 {character.birthdayInfo.day} 日
                          {isLeapOverflow ? ' · 闰日' : ''}
                        </span>
                      </span>
                      {isFocused && (
                        <span className="shrink-0 rounded bg-accent-gold/15 px-1 text-[9px] text-accent-gold">定位</span>
                      )}
                    </button>
                  )
                })}
              </div>
            </section>

            <section
              data-help-target="birthday-year-overview"
              className="overflow-hidden rounded-xl border border-surface-800 bg-surface-900/60"
              data-ui-glass-read=""
            >
              <div className="flex items-center justify-between border-b border-surface-800 px-3 py-2.5">
                <h2 className="text-xs font-medium text-surface-300">全年分布</h2>
                <span className="text-[10px] tabular-nums text-surface-500">{year} 年</span>
              </div>
              <div className="p-2">
                <div className="grid grid-cols-3 gap-1.5">
                  {monthCounts.map((count, index) => {
                    const targetMonth = index + 1
                    const active = targetMonth === month
                    return (
                      <button
                        key={targetMonth}
                        type="button"
                        onClick={() => setMonth(targetMonth)}
                        aria-pressed={active}
                        title={`${targetMonth} 月 · ${count} 位角色生日`}
                        className={`rounded-lg border px-1.5 py-1.5 text-left transition-colors ${
                          active
                            ? 'border-accent-gold/50 bg-accent-gold/10'
                            : 'border-surface-800 bg-surface-800/40 hover:border-surface-600 hover:bg-surface-800/70'
                        }`}
                      >
                        <span className="flex items-baseline justify-between gap-1">
                          <span className={`text-[10px] ${active ? 'text-accent-gold' : 'text-surface-400'}`}>
                            {targetMonth} 月
                          </span>
                          <span className={`text-[10px] tabular-nums ${
                            active ? 'text-accent-gold' : count > 0 ? 'text-surface-300' : 'text-surface-600'
                          }`}>
                            {count}
                          </span>
                        </span>
                        <span className="mt-1 block h-0.5 overflow-hidden rounded-full bg-surface-700/60">
                          <span
                            className={`block h-full rounded-full ${active ? 'bg-accent-gold/80' : 'bg-surface-500/70'}`}
                            style={{ width: count > 0 ? `${Math.max(8, Math.round((count / maxMonthCount) * 100))}%` : '0%' }}
                          />
                        </span>
                      </button>
                    )
                  })}
                </div>
                <p className="mt-2 px-1 text-[9px] leading-relaxed text-surface-600">
                  数字为当月生日人数，点击月份可跳转。
                </p>
              </div>
            </section>
          </aside>
        </div>
      )}
    </div>
  )
}
