import { useEffect, useMemo, useRef, useState } from 'react'
import { ExternalLink, LayoutGrid, List, Loader2 } from 'lucide-react'

const COL_WIDTH = 108
const PERIOD_WIDTH = 88
const SUBPERIOD_WIDTH = 116
const FIRST_COLS_WIDTH = PERIOD_WIDTH + SUBPERIOD_WIDTH
const TEYVAT_WIDTH = 184

function nationWidth(range) {
  return range.nation === '提瓦特' ? TEYVAT_WIDTH : Math.max(1, range.span) * COL_WIDTH
}

function parseItems(raw) {
  if (Array.isArray(raw)) return raw.filter(Boolean)
  try {
    const value = JSON.parse(raw || '[]')
    return Array.isArray(value) ? value.filter(Boolean) : []
  } catch (_) {
    return []
  }
}

function buildNationRanges(columns) {
  let cursor = 0
  return (columns || []).map(column => {
    const range = { nation: column.nation, span: Math.max(1, Number(column.span) || 1), start: cursor }
    cursor += range.span
    return range
  })
}

function buildRowCells(cells, start, end) {
  const clipped = sliceCells(cells, start, end)
  const out = []
  let cursor = start
  for (const cell of clipped) {
    if (cell.col_start > cursor) {
      out.push({ empty: true, colspan: cell.col_start - cursor })
    }
    const from = Math.max(cell.col_start, cursor)
    const to = Math.min(cell.col_start + cell.colspan, end)
    if (to > from) {
      out.push({ ...cell, colspan: to - from })
      cursor = to
    }
  }
  if (cursor < end) out.push({ empty: true, colspan: end - cursor })
  return out
}

function sliceCells(cells, start, end) {
  return cells
    .filter(cell => cell.col_start < end && cell.col_start + cell.colspan > start)
    .map(cell => {
      const from = Math.max(cell.col_start, start)
      const to = Math.min(cell.col_start + cell.colspan, end)
      return { ...cell, colspan: Math.max(1, to - from) }
    })
    .sort((a, b) => a.col_start - b.col_start)
}

function CellContent({ cell }) {
  const items = cell.items || []
  if (!cell.heading && items.length === 0) {
    return <div className="px-2 py-2 text-center text-[11px] text-surface-700">—</div>
  }
  return (
    <div className="min-w-0 break-words px-2 py-2 [overflow-wrap:anywhere]">
      {cell.heading ? (
        <div className="mb-1 text-[11.5px] font-semibold leading-snug text-amber-100/90">{cell.heading}</div>
      ) : null}
      {items.length > 0 ? (
        <ul className="space-y-1 text-[11px] leading-[1.6] text-surface-300">
          {items.map((item, index) => (
            <li key={index} className="relative pl-2.5 before:absolute before:left-0 before:top-[0.62em] before:h-1 before:w-1 before:rounded-full before:bg-amber-400/60">
              {item}
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  )
}

export default function WiseHallTimeline({ rows = [], columns = [], periods = [], loading = false, error = '', focusCellKey = '' }) {
  const [periodFilter, setPeriodFilter] = useState('all')
  const [nationFilter, setNationFilter] = useState('all')
  const [view, setView] = useState('matrix')
  const [activeCell, setActiveCell] = useState('')
  const rootRef = useRef(null)

  // 全局搜索命中的时间线单元格：等表格渲染出来后滚到视野中央并短暂描边，
  // 避免「打开了时间线却要自己横向找那一格」。
  useEffect(() => {
    if (!focusCellKey) return undefined
    setActiveCell('')
    const scrollTimer = setTimeout(() => {
      const el = rootRef.current?.querySelector(`[data-cell-key="${focusCellKey}"]`)
      if (!el) return
      el.scrollIntoView({ behavior: 'smooth', block: 'center', inline: 'center' })
      setActiveCell(focusCellKey)
    }, 180)
    const clearTimer = setTimeout(() => setActiveCell(''), 3600)
    return () => { clearTimeout(scrollTimer); clearTimeout(clearTimer) }
  }, [focusCellKey, view, rows.length])

  const nationRanges = useMemo(() => buildNationRanges(columns), [columns])

  const groupedRows = useMemo(() => {
    const map = new Map()
    for (const cell of rows) {
      let row = map.get(cell.row_index)
      if (!row) {
        row = {
          row_index: cell.row_index,
          period: cell.period || '',
          subperiod: cell.subperiod || '',
          cells: [],
        }
        map.set(cell.row_index, row)
      }
      row.cells.push({
        ...cell,
        colspan: Math.max(1, Number(cell.colspan) || 1),
        items: parseItems(cell.items_json),
        empty: Boolean(cell.empty) || !cell.heading && parseItems(cell.items_json).length === 0,
      })
    }
    const list = [...map.values()].sort((a, b) => a.row_index - b.row_index)
    let currentPeriod = ''
    for (const row of list) {
      if (row.period) currentPeriod = row.period
      row.groupPeriod = currentPeriod
      row.cells.sort((a, b) => a.col_start - b.col_start)
    }
    return list
  }, [rows])

  const visibleRows = useMemo(
    () => (periodFilter === 'all' ? groupedRows : groupedRows.filter(row => row.groupPeriod === periodFilter)),
    [groupedRows, periodFilter],
  )

  const activeRange = useMemo(() => {
    if (nationFilter === 'all') return null
    return nationRanges.find(range => range.nation === nationFilter) || null
  }, [nationFilter, nationRanges])

  const visibleNations = useMemo(
    () => (activeRange ? [activeRange] : nationRanges),
    [activeRange, nationRanges],
  )

  const matrixBlocks = useMemo(() => {
    // 时期列按连续分组算 rowSpan；筛选后也能正确合并。
    const spans = new Map()
    let index = 0
    while (index < visibleRows.length) {
      const row = visibleRows[index]
      let span = 1
      while (
        index + span < visibleRows.length
        && visibleRows[index + span].groupPeriod === row.groupPeriod
        && !visibleRows[index + span].period
      ) span += 1
      spans.set(row.row_index, span)
      index += span
    }
    return spans
  }, [visibleRows])

  const totalWidth = PERIOD_WIDTH + SUBPERIOD_WIDTH + visibleNations.reduce((sum, range) => sum + nationWidth(range), 0)

  if (loading) {
    return (
      <div className="flex h-full items-center justify-center gap-2 text-[12px] text-surface-500">
        <Loader2 size={14} className="animate-spin" /> 正在载入时间线…
      </div>
    )
  }
  if (error) {
    return (
      <div className="m-6 rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-[12.5px] text-rose-200">
        {error}
      </div>
    )
  }

  const cellCount = groupedRows.reduce((sum, row) => sum + row.cells.filter(cell => !cell.empty).length, 0)

  return (
    <div ref={rootRef} className="flex h-full min-h-0 flex-col">
      <div className="flex flex-wrap items-center gap-2 border-b border-surface-800/70 bg-surface-900/40 px-4 py-2.5">
        <select
          value={periodFilter}
          onChange={event => setPeriodFilter(event.target.value)}
          className="rounded-md border border-surface-700 bg-surface-900 px-2 py-1 text-[11.5px] text-surface-200 outline-none focus:border-amber-500/50"
          title="按时期筛选"
        >
          <option value="all">全部时期</option>
          {periods.map(period => <option key={period} value={period}>{period}</option>)}
        </select>
        <select
          value={nationFilter}
          onChange={event => setNationFilter(event.target.value)}
          className="rounded-md border border-surface-700 bg-surface-900 px-2 py-1 text-[11.5px] text-surface-200 outline-none focus:border-amber-500/50"
          title="按国家筛选"
        >
          <option value="all">九国全览</option>
          {nationRanges.map(range => <option key={range.nation} value={range.nation}>{range.nation}</option>)}
        </select>

        <div className="flex items-center rounded-md border border-surface-700 bg-surface-900 p-0.5">
          <button
            type="button"
            onClick={() => setView('matrix')}
            className={`inline-flex items-center gap-1 rounded px-2 py-1 text-[11px] transition-colors ${view === 'matrix' ? 'bg-surface-700/80 text-surface-50' : 'text-surface-400 hover:text-surface-200'}`}
          >
            <LayoutGrid size={12} /> 矩阵
          </button>
          <button
            type="button"
            onClick={() => setView('list')}
            className={`inline-flex items-center gap-1 rounded px-2 py-1 text-[11px] transition-colors ${view === 'list' ? 'bg-surface-700/80 text-surface-50' : 'text-surface-400 hover:text-surface-200'}`}
          >
            <List size={12} /> 纵向
          </button>
        </div>

        <span className="ml-auto text-[10.5px] text-surface-500">
          {groupedRows.length} 个时期段 · {cellCount} 处记载
          {view === 'matrix' ? ' · 表头与前两列已固定' : ''}
        </span>
      </div>

      {view === 'matrix' ? (
        <div data-search-highlight-scope="" className="min-h-0 flex-1 overflow-auto">
          <table
            data-wisehall-timeline="true"
            className="border-separate border-spacing-0 text-left"
            style={{ width: Math.max(totalWidth, 720), tableLayout: 'fixed' }}
          >
            <colgroup>
              <col style={{ width: PERIOD_WIDTH }} />
              <col style={{ width: SUBPERIOD_WIDTH }} />
              {visibleNations.flatMap(range => (
                range.nation === '提瓦特'
                  ? [<col key="提瓦特" style={{ width: TEYVAT_WIDTH }} />]
                  : Array.from({ length: Math.max(1, range.span) }, (_, index) => (
                    <col key={`${range.nation}-${index}`} style={{ width: COL_WIDTH }} />
                  ))
              ))}
            </colgroup>
            <thead>
              <tr>
                <th
                  className="sticky left-0 top-0 z-50 border-b border-r border-surface-700/70 bg-surface-850 px-2 py-2 text-[11px] font-semibold text-surface-300"
                  style={{ backgroundColor: 'rgb(var(--surface-850))' }}
                >时期</th>
                <th
                  className="sticky top-0 z-50 border-b border-r border-surface-700/70 bg-surface-850 px-2 py-2 text-[11px] font-semibold text-surface-300"
                  style={{ left: PERIOD_WIDTH, backgroundColor: 'rgb(var(--surface-850))' }}
                >子时期</th>
                {visibleNations.map(range => (
                  <th
                    key={range.nation}
                    colSpan={Math.max(1, range.span)}
                    className="sticky top-0 z-40 border-b border-r border-surface-700/70 bg-surface-900 px-2 py-2 text-center text-[11px] font-semibold tracking-wide text-amber-100/90"
                    style={{ backgroundColor: 'rgb(var(--surface-900))' }}
                  >
                    {range.nation}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {visibleRows.map(row => {
                const span = matrixBlocks.get(row.row_index)
                const rangeStart = activeRange ? activeRange.start : 0
                const rangeEnd = activeRange ? activeRange.start + activeRange.span : 22
                const cells = buildRowCells(row.cells, rangeStart, rangeEnd)
                return (
                  <tr key={row.row_index} className="group">
                    {span ? (
                      <th
                        rowSpan={span}
                        className="sticky left-0 z-30 border-b border-r border-surface-800/70 bg-surface-900 px-2 py-2 text-center align-middle text-[11.5px] font-semibold text-amber-100/90"
                        style={{ backgroundColor: 'rgb(var(--surface-900))' }}
                      >
                        {row.groupPeriod}
                      </th>
                    ) : null}
                    <td
                      className="sticky z-30 border-b border-r border-surface-800/70 bg-surface-900 px-2 py-2 align-top text-[11px] leading-snug text-surface-400"
                      style={{ left: PERIOD_WIDTH, backgroundColor: 'rgb(var(--surface-900))' }}
                    >
                      {row.subperiod || '\u3000'}
                    </td>
                    {cells.map((cell, index) => {
                      const cellKey = cell.empty ? '' : `${row.row_index}:${cell.col_start}`
                      return (
                        <td
                          key={`${cell.col_start}-${index}`}
                          data-cell-key={cellKey || undefined}
                          colSpan={cell.colspan}
                          className={`border-b border-r border-surface-800/50 align-top ${
                            cell.empty ? 'bg-surface-950/30' : 'bg-surface-900/30 group-hover:bg-surface-800/30'
                          } ${cellKey && cellKey === activeCell ? 'bg-amber-400/15 ring-2 ring-inset ring-amber-400/70' : ''}`}
                        >
                          <CellContent cell={cell} />
                        </td>
                      )
                    })}
                  </tr>
                )
              })}
            </tbody>
          </table>
          {visibleRows.length === 0 ? (
            <div className="px-4 py-8 text-center text-[12px] text-surface-500">当前筛选下没有记载</div>
          ) : null}
        </div>
      ) : (
        <div data-search-highlight-scope="" data-wisehall-timeline-list="true" className="min-h-0 flex-1 space-y-3 overflow-y-auto p-4">
          {visibleRows.map(row => {
            const rangeStart = activeRange ? activeRange.start : 0
            const rangeEnd = activeRange ? activeRange.start + activeRange.span : 22
            const cells = sliceCells(row.cells, rangeStart, rangeEnd).filter(cell => cell.heading || cell.items.length > 0)
            return (
              <section key={row.row_index} className="rounded-xl border border-surface-800/70 bg-surface-900/30 p-3">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="rounded bg-amber-500/15 px-1.5 py-0.5 text-[10.5px] font-medium text-amber-200">{row.groupPeriod}</span>
                  <span className="text-[11px] text-surface-400">{row.subperiod || '—'}</span>
                </div>
                {cells.length === 0 ? (
                  <div className="mt-2 text-[11px] text-surface-600">本时期暂无记载</div>
                ) : (
                  <div className="mt-2 grid gap-2 sm:grid-cols-2">
                    {cells.map((cell, index) => {
                      const cellKey = `${row.row_index}:${cell.col_start}`
                      return (
                        <div
                          key={`${cell.col_start}-${index}`}
                          data-cell-key={cellKey}
                          className={`rounded-lg border border-surface-800/60 bg-surface-950/40 p-2 ${
                            cellKey === activeCell ? 'border-amber-400/70 bg-amber-400/15 ring-2 ring-amber-400/60' : ''
                          }`}
                        >
                          <div className="text-[10px] uppercase tracking-wide text-amber-200/70">{cell.nation}</div>
                          <CellContent cell={cell} />
                        </div>
                      )
                    })}
                  </div>
                )}
              </section>
            )
          })}
          {visibleRows.length === 0 ? (
            <div className="px-4 py-8 text-center text-[12px] text-surface-500">当前筛选下没有记载</div>
          ) : null}
        </div>
      )}

      <div className="flex items-center justify-between border-t border-surface-800/60 bg-surface-900/40 px-4 py-1.5 text-[10px] text-surface-600">
        <span>数据来自「日月全事」时间线 · {FIRST_COLS_WIDTH}px 固定列</span>
        <a
          href="https://genshinlore.makotowu.cn/timeline.html"
          onClick={event => {
            event.preventDefault()
            window.electronAPI?.openExternal?.('https://genshinlore.makotowu.cn/timeline.html')
          }}
          className="inline-flex items-center gap-1 transition-colors hover:text-surface-400"
        >
          查看原站时间线 <ExternalLink size={10} />
        </a>
      </div>
    </div>
  )
}
