import { useEffect, useMemo, useState } from 'react'
import {
  Landmark, Loader2, Minus, Sparkle, TrendingDown, TrendingUp,
} from 'lucide-react'
import useElementWidth from '../hooks/useElementWidth'
import ChartHoverReadout, { ReadoutMetric } from './ChartHoverReadout'
import { buildBankSeries } from '../utils/bankAnalysis.mjs'
import { PITY_GROUPS } from '../utils/pityAtDate'
import {
  niceScale, formatAxisValue, truncateLabel, toDayNumber,
  medianSpacing, nearestIndexByPosition, pickLabelIndicesByGap,
} from '../utils/chartScale.mjs'

// ═══════════════════════════════════════
// 格式化
// ═══════════════════════════════════════
const fmtInt = (n) => Math.round(Number(n) || 0).toLocaleString('zh-CN')
const fmtSigned = (n) => `${n > 0 ? '+' : ''}${fmtInt(n)}`
const fmtDate = (date) => String(date || '')
const fmtShortDate = (date) => {
  const s = String(date || '')
  return s.length >= 10 ? s.slice(5, 10) : s
}

const TABLE_COLUMNS = 'minmax(92px,1.15fr) minmax(64px,0.85fr) minmax(64px,0.85fr) minmax(64px,0.85fr) minmax(80px,1fr)'
const TABLE_GRID = 'grid w-full items-center gap-2 px-4'
const SUMMARY_COLUMNS = 'repeat(auto-fit, minmax(128px, 1fr))'

// 日内区间蜡烛默认关闭，用户打开后记住选择（只存本机偏好，不进基准库）。
const SHOW_CANDLES_STORAGE_KEY = 'northlandbank:chart-candles'
const readShowCandles = () => {
  try { return window.localStorage.getItem(SHOW_CANDLES_STORAGE_KEY) === '1' } catch (_) { return false }
}

// ═══════════════════════════════════════
// 抽数折线视图
// ═══════════════════════════════════════
export default function NorthlandBankChart({ records, pity, onSelect }) {
  const includePity = !!pity?.ready
  const series = useMemo(() => buildBankSeries(records, {
    pityByRecordId: pity?.byRecordId,
    selectedKeys: pity?.selectedKeys,
    includePity,
  }), [records, pity?.byRecordId, pity?.selectedKeys, includePity])

  const [chartRef, chartWidth] = useElementWidth(640)
  const [showCandles, setShowCandles] = useState(readShowCandles)
  useEffect(() => {
    try { window.localStorage.setItem(SHOW_CANDLES_STORAGE_KEY, showCandles ? '1' : '0') } catch (_) {}
  }, [showCandles])
  const { points, first, latest, maxPoint } = series
  const hasIntraday = points.some(point => point.periodCount > 1)
  const recordById = useMemo(() => new Map((records || []).map(r => [r.id, r])), [records])
  const selectPoint = useMemo(() => (point) => {
    const record = recordById.get(point?.id)
    if (record) onSelect?.(record)
  }, [onSelect, recordById])

  const pityEnabled = !!pity?.settings?.enabled
  const pityReady = !!pity?.ready

  return (
    <div className="flex-1 overflow-auto p-4 space-y-4">
      {points.length === 0 ? (
        <div className="h-full min-h-[320px] flex flex-col items-center justify-center text-surface-500">
          <Landmark className="w-12 h-12 mb-3 opacity-20" />
          <p className="text-xs">暂无收支记录</p>
          <p className="text-[11px] mt-1 opacity-60">点击右上角「新建记录」开始记账，之后这里会生成抽数折线</p>
        </div>
      ) : (
        <>
          {/* 汇总卡片 */}
          <div className="grid gap-2.5" style={{ gridTemplateColumns: SUMMARY_COLUMNS }}>
            <StatCard
              label="当前抽数"
              value={fmtInt(latest?.total)}
              unit="抽"
              sub={`${latest?.date || ''}${includePity ? ` · 含已垫 ${fmtInt(latest?.pity)}` : ' · 未计入已垫'}`}
              tone="text-sky-300"
            />
            <StatCard
              label="区间变化"
              value={series.change > 0 ? `+${fmtInt(series.change)}` : fmtInt(series.change)}
              unit="抽"
              sub={`${fmtShortDate(first?.date)} → ${fmtShortDate(latest?.date)}`}
              tone={series.change > 0 ? 'text-green-400' : series.change < 0 ? 'text-red-400' : 'text-surface-100'}
            />
            <StatCard
              label="最高抽数"
              value={fmtInt(maxPoint?.total)}
              unit="抽"
              sub={maxPoint?.date || ''}
              tone="text-amber-300"
            />
            <StatCard
              label="记录数"
              value={fmtInt(points.length)}
              unit="条"
              sub={first ? `${first.date} 起` : ''}
            />
          </div>

          {/* 折线图 */}
          <div className="rounded-xl bg-surface-800/50 border border-white/5 p-4">
            <div className="flex flex-wrap items-center gap-x-4 gap-y-2 mb-2">
              <h3 className="text-xs font-semibold text-surface-200 flex items-center gap-1.5">
                抽数变化
                {pityEnabled && pity?.loading && <Loader2 className="w-3 h-3 text-violet-300 animate-spin" aria-hidden="true" />}
              </h3>
              <div className="flex flex-wrap items-center gap-x-3.5 gap-y-1 text-[10px] text-surface-400">
                {includePity ? (
                  <>
                    <span className="inline-flex items-center gap-1.5">
                      <span className="w-4 h-0.5 rounded-full bg-sky-400" />
                      合计抽数
                    </span>
                    <span className="inline-flex items-center gap-1.5">
                      <span className="w-4 h-0.5 rounded-full bg-amber-400" />
                      折算抽数
                    </span>
                    <span className="inline-flex items-center gap-1.5">
                      <span className="w-4 border-t border-dashed border-violet-400" />
                      已垫抽数
                    </span>
                  </>
                ) : (
                  <span className="inline-flex items-center gap-1.5">
                    <span className="w-4 h-0.5 rounded-full bg-amber-400" />
                    折算抽数
                  </span>
                )}
                {hasIntraday && showCandles && (
                  <span className="inline-flex items-center gap-1.5" title="同一天内折算抽数的期初 → 期末区间；绿升红降，影线为日内最高 / 最低">
                    <svg width="16" height="14" viewBox="0 0 16 14" aria-hidden="true" className="shrink-0">
                      <line x1="4" y1="1" x2="4" y2="13" stroke="#4ade80" strokeWidth="1" />
                      <rect x="1.5" y="4" width="5" height="6" rx="1" fill="#4ade80" fillOpacity="0.3" stroke="#4ade80" />
                      <line x1="11.5" y1="1" x2="11.5" y2="13" stroke="#f87171" strokeWidth="1" />
                      <rect x="9" y="5" width="5" height="6" rx="1" fill="#f87171" fillOpacity="0.3" stroke="#f87171" />
                    </svg>
                    日内区间
                  </span>
                )}
              </div>
              {hasIntraday && (
                <button
                  type="button"
                  role="switch"
                  aria-checked={showCandles}
                  aria-label="显示日内区间蜡烛"
                  title={showCandles ? '隐藏日内区间蜡烛' : '显示日内区间蜡烛'}
                  onClick={() => setShowCandles(value => !value)}
                  className={`ml-auto inline-flex items-center gap-1.5 rounded-lg border px-2 py-1 text-[10px] transition-colors ${
                    showCandles
                      ? 'border-amber-400/30 bg-amber-400/10 text-amber-200'
                      : 'border-white/10 bg-surface-800/60 text-surface-400 hover:border-white/20 hover:text-surface-200'
                  }`}
                >
                  <svg width="14" height="12" viewBox="0 0 16 14" aria-hidden="true" className="shrink-0">
                    <line x1="4" y1="1" x2="4" y2="13" stroke="currentColor" strokeWidth="1" />
                    <rect x="1.5" y="4" width="5" height="6" rx="1" fill="currentColor" fillOpacity="0.25" stroke="currentColor" />
                    <line x1="11.5" y1="1" x2="11.5" y2="13" stroke="currentColor" strokeWidth="1" />
                    <rect x="9" y="5" width="5" height="6" rx="1" fill="currentColor" fillOpacity="0.25" stroke="currentColor" />
                  </svg>
                  <span>日内柱</span>
                  <span className={`relative h-4 w-7 shrink-0 rounded-full transition-colors ${showCandles ? 'bg-amber-400/70' : 'bg-surface-600'}`}>
                    <span className={`absolute top-0.5 h-3 w-3 rounded-full bg-white shadow transition-all ${showCandles ? 'left-3.5' : 'left-0.5'}`} />
                  </span>
                </button>
              )}
            </div>

            <div ref={chartRef} className="w-full">
              <BankLineChart width={chartWidth} series={series} includePity={includePity} showCandles={showCandles} onSelectPoint={selectPoint} />
            </div>
          </div>

          {/* 已垫抽数状态提示 */}
          {!pityEnabled && (
            <div className="flex items-start gap-2 rounded-xl bg-violet-500/5 border border-violet-500/20 px-3 py-2.5">
              <Sparkle className="w-3.5 h-3.5 text-violet-300 shrink-0 mt-0.5" aria-hidden="true" />
              <p className="text-[11px] text-surface-400 leading-relaxed">
                已垫抽数未计入折线。打开右上角「<span className="text-violet-300">已垫抽数</span>」开关后，
                合计线会叠加垫抽，并单独画出垫抽变化。
              </p>
            </div>
          )}
          {pityEnabled && !pityReady && (
            <div className="flex items-start gap-2 rounded-xl bg-violet-500/5 border border-violet-500/20 px-3 py-2.5">
              {pity?.loading
                ? <Loader2 className="w-3.5 h-3.5 text-violet-300 shrink-0 mt-0.5 animate-spin" aria-hidden="true" />
                : <Sparkle className="w-3.5 h-3.5 text-violet-300 shrink-0 mt-0.5" aria-hidden="true" />}
              <p className="text-[11px] text-surface-400 leading-relaxed">
                {pity?.loading
                  ? '正在读取祈愿数据…'
                  : pity?.settings?.uid
                    ? '正在准备已垫抽数…'
                    : '开关已打开，但还没有选择祈愿档案。请在右上角「已垫抽数」设置里选择账号。'}
              </p>
            </div>
          )}

          {/* 记录明细 */}
          <div className="rounded-xl bg-surface-800/50 border border-white/5 overflow-hidden">
            <div className="flex items-center justify-between gap-3 px-4 py-2.5 border-b border-white/5">
              <h3 className="text-xs font-semibold text-surface-200">抽数明细</h3>
              <span className="text-[10px] text-surface-500 text-right">
                {includePity ? '合计 = 折算 + 已垫' : '已垫抽数未计入'}
              </span>
            </div>
            <div className="overflow-x-auto">
              <div className="min-w-[500px]">
                <div
                  className={`${TABLE_GRID} py-2 text-[10px] text-surface-500 border-b border-white/5`}
                  style={{ gridTemplateColumns: TABLE_COLUMNS }}
                >
                  <span>日期</span>
                  <span className="text-right">折算</span>
                  <span className="text-right">已垫</span>
                  <span className="text-right">合计</span>
                  <span className="text-right">较上次</span>
                </div>
                {points.map(point => {
                  const record = recordById.get(point.id)
                  return (
                    <button
                      key={point.id}
                      type="button"
                      onClick={() => record && onSelect?.(record)}
                      className={`${TABLE_GRID} py-2.5 border-b border-white/5 last:border-b-0 text-left transition-colors hover:bg-surface-800/40`}
                      style={{ gridTemplateColumns: TABLE_COLUMNS }}
                      title={record ? `查看 ${point.date} 收支明细` : point.date}
                    >
                      <div className="min-w-0">
                        <div className="text-xs text-surface-200 truncate">{fmtDate(point.date)}</div>
                        <div className="text-[10px] text-surface-500">{point.periodCount} 期</div>
                      </div>
                      <div className="text-right">
                        <span className="text-xs tabular-nums text-amber-200">{fmtInt(point.fates)}</span>
                      </div>
                      <div className="text-right">
                        {includePity ? (
                          <span className="text-xs tabular-nums text-violet-200" title={pityBreakdownText(point)}>
                            {fmtInt(point.pity)}
                          </span>
                        ) : (
                          <span className="text-[10px] text-surface-600">未计入</span>
                        )}
                      </div>
                      <div className="text-right">
                        <span className="text-xs font-semibold tabular-nums text-sky-200">{fmtInt(point.total)}</span>
                      </div>
                      <div className="flex justify-end">
                        <DeltaCell delta={point.totalDelta} />
                      </div>
                    </button>
                  )
                })}
              </div>
            </div>
          </div>
        </>
      )}
    </div>
  )
}

// ═══════════════════════════════════════
// 汇总卡片
// ═══════════════════════════════════════
function StatCard({ label, value, unit, sub, tone = 'text-surface-100' }) {
  return (
    <div className="rounded-xl bg-surface-800/50 border border-white/5 p-3 min-w-0">
      <p className="text-[10px] text-surface-500">{label}</p>
      <p className="mt-1 flex items-baseline gap-1 min-w-0">
        <span className={`text-lg font-bold tabular-nums leading-none ${tone}`}>{value}</span>
        {unit && <span className="text-[10px] text-surface-500">{unit}</span>}
      </p>
      {sub && <p className="mt-1 text-[10px] text-surface-500 truncate" title={sub}>{sub}</p>}
    </div>
  )
}

// ═══════════════════════════════════════
// 环比
// ═══════════════════════════════════════
function DeltaCell({ delta }) {
  if (delta == null) return <span className="text-[10px] text-surface-600">—</span>
  if (delta === 0) {
    return (
      <span className="inline-flex items-center gap-1 text-[10px] text-surface-500">
        <Minus className="w-3 h-3" />持平
      </span>
    )
  }
  const up = delta > 0
  return (
    <span className={`inline-flex items-center gap-1 text-[10px] tabular-nums ${up ? 'text-green-400' : 'text-red-400'}`}>
      {up ? <TrendingUp className="w-3 h-3" /> : <TrendingDown className="w-3 h-3" />}
      {fmtSigned(delta)}
    </span>
  )
}

function pityBreakdownText(point) {
  if (!point?.pityBreakdown) return '未计入已垫抽数'
  const parts = PITY_GROUPS
    .filter(group => point.pityBreakdown[group.key] != null)
    .map(group => `${group.short} ${point.pityBreakdown[group.key]}`)
  return parts.length ? `已垫：${parts.join(' · ')}` : '未计入已垫抽数'
}

// ═══════════════════════════════════════
// 抽数折线图
//   · 合计：折算 + 已垫（开关打开时才有）
//   · 折算：四种货币换算成纠缠之缘等价
//   · 已垫：当日结束前一刻的垫抽数（可随祈愿勾选调整）
// ═══════════════════════════════════════
function BankLineChart({ width, series, includePity, showCandles, onSelectPoint }) {
  const [hover, setHover] = useState(null)
  const points = series.points

  const geom = useMemo(() => {
    const W = Math.max(240, Math.round(width || 640))
    const H = 300
    const maxValue = Math.max(
      1,
      ...points.map(p => p.total),
      ...points.map(p => p.fates),
      ...(showCandles ? points.map(p => p.fatesHigh ?? p.fates) : []),
      ...(includePity ? points.map(p => p.pity) : []),
    )
    const scale = niceScale(maxValue)
    const padL = 48
    const padR = 20
    const padT = 24
    const padB = 40
    const plotW = Math.max(10, W - padL - padR)
    const plotH = H - padT - padB
    const n = points.length
    // 时间轴：x 由记录日的实际天数差决定 —— 相邻两天贴得近，隔了两个月就拉得远。
    // 日期缺失 / 全部落在同一天时退回等距下标，避免除零后所有点叠在一起。
    const dayNumbers = points.map(p => toDayNumber(p.date))
    const timeAxis = n > 1
      && dayNumbers.every(Number.isFinite)
      && dayNumbers[n - 1] - dayNumbers[0] > 0
    const firstDay = timeAxis ? dayNumbers[0] : 0
    const daySpan = timeAxis ? dayNumbers[n - 1] - firstDay : 0
    const x = (i) => {
      if (n <= 1) return padL + plotW / 2
      if (!timeAxis) return padL + (i / (n - 1)) * plotW
      return padL + ((dayNumbers[i] - firstDay) / daySpan) * plotW
    }
    const xList = points.map((_, i) => x(i))
    const y = (v) => padT + (1 - (v / scale.max)) * plotH
    const xy = (getter) => points.map((p, i) => ({ point: p, i, x: x(i), y: y(getter(p)) }))
    // 日内区间蜡烛：只在同一天有 2 期以上记录时出现，
    // 柱体 = 折算期初 → 期末，影线 = 当日最高 / 最低折算。
    // 柱宽按相邻间距的中位数算，日期疏密不均时柱子也不会忽大忽小。
    const candleWidth = n <= 1 ? 12 : Math.max(5, Math.min(14, medianSpacing(xList) * 0.5))
    const candles = showCandles ? points.flatMap((point, i) => {
      if (point.periodCount < 2) return []
      const open = point.fatesOpen ?? point.fates
      const close = point.fates
      const high = Math.max(point.fatesHigh ?? close, open, close)
      const low = Math.min(point.fatesLow ?? close, open, close)
      const top = Math.min(y(open), y(close))
      const bottom = Math.max(y(open), y(close))
      return [{
        point,
        i,
        x: x(i),
        color: close >= open ? '#4ade80' : '#f87171',
        width: candleWidth,
        bodyTop: top,
        bodyHeight: Math.max(1.5, bottom - top),
        wickTop: y(high),
        wickBottom: y(low),
      }]
    }) : []
    const totalXY = xy(p => p.total)
    const fatesXY = xy(p => p.fates)
    const pityXY = includePity ? xy(p => p.pity) : []
    const fatesEntries = points.map(p => y(showCandles ? (p.fatesOpen ?? p.fates) : p.fates))
    const fatesExits = points.map(p => y(p.fates))
    const totalYs = points.map(p => y(p.total))

    // 折线在蜡烛处断开：上一日收盘 → 当日开盘（柱体起点），
    // 当日收盘（柱体出口）→ 下一日开盘。单期日期开盘 = 收盘，折线保持连续。
    const buildLinePath = (entries, exits) => {
      if (!entries.length) return ''
      let d = `M${x(0)},${exits[0]}`
      for (let i = 1; i < n; i += 1) {
        d += `L${x(i)},${entries[i]}`
        if (i < n - 1 && entries[i] !== exits[i]) d += `M${x(i)},${exits[i]}`
      }
      return d
    }
    const buildAreaPath = (entries, exits) => {
      if (!entries.length) return ''
      let d = `M${x(0)},${H - padB}L${x(0)},${exits[0]}`
      for (let i = 1; i < n; i += 1) {
        d += `L${x(i)},${entries[i]}`
        if (i < n - 1 && entries[i] !== exits[i]) d += `L${x(i)},${exits[i]}`
      }
      d += `L${x(n - 1)},${H - padB}Z`
      return d
    }

    return {
      W, H, padL, padR, padT, padB, plotW, plotH, n, x, xList, y, scale, timeAxis,
      totalXY,
      fatesXY,
      pityXY,
      candles,
      candleByIndex: new Map(candles.map(candle => [candle.i, candle])),
      labelIndices: new Set(pickLabelIndicesByGap(xList)),
      fatesLinePath: buildLinePath(fatesEntries, fatesExits),
      fatesAreaPath: buildAreaPath(fatesEntries, fatesExits),
      totalLinePath: buildLinePath(totalYs, totalYs),
      totalAreaPath: buildAreaPath(totalYs, totalYs),
    }
  }, [width, points, includePity, showCandles])

  const {
    W, H, padL, padR, padT, padB, n, x, xList, y, scale, timeAxis,
    totalXY, fatesXY, pityXY, candles, candleByIndex, labelIndices,
    fatesLinePath, fatesAreaPath, totalLinePath, totalAreaPath,
  } = geom

  const onMove = (e) => {
    if (!n) return
    const rect = e.currentTarget.getBoundingClientRect()
    if (!rect.width) return
    const scaleX = W / rect.width
    const mx = (e.clientX - rect.left) * scaleX
    if (mx < padL - 12 || mx > W - padR + 12) { setHover(null); return }
    // 时间轴不等距，取横向距离最近的那条记录，而不是「第几个槽位」
    setHover(nearestIndexByPosition(xList, mx))
  }

  const pointAtEvent = (e) => {
    if (!n) return null
    const rect = e.currentTarget.getBoundingClientRect()
    if (!rect.width || !rect.height) return null
    const scaleX = W / rect.width
    const scaleY = H / rect.height
    const mx = (e.clientX - rect.left) * scaleX
    const my = (e.clientY - rect.top) * scaleY
    if (mx < padL - 12 || mx > W - padR + 12 || my < padT - 12 || my > H - padB + 12) return null
    const idx = nearestIndexByPosition(xList, mx)
    if (idx < 0) return null
    // 日内蜡烛同样是可点击节点：落在柱体 / 影线的纵向范围内即可打开当天明细。
    const candle = candleByIndex.get(idx)
    if (candle) {
      const halfWidth = Math.max(6, candle.width / 2 + 3)
      if (Math.abs(mx - candle.x) <= halfWidth && my >= candle.wickTop - 4 && my <= candle.wickBottom + 4) {
        return points[idx]
      }
    }
    const ys = [totalXY[idx]?.y, fatesXY[idx]?.y, pityXY[idx]?.y].filter((value) => Number.isFinite(value))
    if (!ys.length) return null
    // 只把点击落在节点附近（含合计 / 折算 / 已垫三条线）视为点节点；
    // 离节点太远时保留图表原本的空白区域，不误开明细。
    if (Math.min(...ys.map((value) => Math.abs(my - value))) > 18) return null
    return points[idx]
  }

  const onClick = (e) => {
    const point = pointAtEvent(e)
    if (point) onSelectPoint?.(point)
  }

  const onKeyDown = (e) => {
    if (e.key !== 'Enter' && e.key !== ' ') return
    e.preventDefault()
    const point = hover != null ? points[hover] : points[Math.max(0, n - 1)]
    if (point) onSelectPoint?.(point)
  }

  const hoverPoint = hover != null ? points[hover] : null
  const hoverLeftover = hoverPoint
    ? [
      hoverPoint.leftoverPrimo > 0 ? `${fmtInt(hoverPoint.leftoverPrimo)} 原石` : '',
      hoverPoint.leftoverGlitter > 0 ? `${fmtInt(hoverPoint.leftoverGlitter)} 星辉` : '',
    ].filter(Boolean).join(' · ')
    : ''
  const hoverPity = includePity && hoverPoint ? pityBreakdownShort(hoverPoint) : ''
  const mainXY = includePity ? totalXY : fatesXY
  const mainColor = includePity ? '#38bdf8' : '#fbbf24'
  const mainLinePath = includePity ? totalLinePath : fatesLinePath
  const mainAreaPath = includePity ? totalAreaPath : fatesAreaPath

  return (
    <>
      <svg
        width={W}
        height={H}
        viewBox={`0 0 ${W} ${H}`}
        data-chart-plot
        role="button"
        tabIndex={0}
        aria-label={`北国银行抽数变化折线图：折算抽数、已垫抽数与合计抽数${showCandles ? '，以及同一天内的折算区间蜡烛' : ''}；点击节点${showCandles ? '、蜡烛' : ''}或按 Enter 打开最近一条收支明细`}
        className="block max-w-full select-none cursor-pointer focus:outline-none focus-visible:ring-1 focus-visible:ring-sky-400/60"
        onMouseMove={onMove}
        onMouseLeave={() => setHover(null)}
        onClick={onClick}
        onKeyDown={onKeyDown}
      >
        {/* 横向网格 */}
        {scale.ticks.map(tick => (
          <line
            key={`grid-${tick}`}
            x1={padL}
            x2={W - padR}
            y1={y(tick)}
            y2={y(tick)}
            stroke="rgba(255,255,255,0.06)"
            strokeWidth="1"
          />
        ))}

        {/* x 轴基线（画在数据下面，垫抽为 0 时不会被压断） */}
        <line x1={padL} x2={W - padR} y1={H - padB} y2={H - padB} stroke="rgba(255,255,255,0.12)" strokeWidth="1" />

        {/* y 轴 */}
        {scale.ticks.map(tick => (
          <text
            key={`tick-${tick}`}
            x={padL - 6}
            y={y(tick) + 3}
            textAnchor="end"
            fontSize="9"
            fill="rgba(255,255,255,0.4)"
          >
            {formatAxisValue(tick, scale.step)}
          </text>
        ))}
        <text x={padL - 6} y={padT - 9} textAnchor="end" fontSize="9" fill="rgba(255,255,255,0.5)">抽</text>

        {/* 悬停竖线 */}
        {hover != null && (
          <line
            x1={x(hover)}
            x2={x(hover)}
            y1={padT}
            y2={H - padB}
            stroke="rgba(255,255,255,0.16)"
            strokeWidth="1"
            strokeDasharray="3 3"
          />
        )}

        {/* 日内区间蜡烛：同一天多期记录的折算期初 → 期末 */}
        {candles.map(candle => {
          const active = hover === candle.i
          const dimmed = hover != null && !active
          return (
            <g
              key={`candle-${candle.point.id}`}
              data-chart-candle={candle.point.id}
              data-chart-candle-date={candle.point.date}
              opacity={dimmed ? 0.3 : 1}
            >
              <title>{`${candle.point.date} 日内折算 ${fmtInt(candle.point.fatesOpen)} → ${fmtInt(candle.point.fates)}（区间 ${fmtInt(candle.point.fatesLow)}–${fmtInt(candle.point.fatesHigh)}）`}</title>
              <line
                x1={candle.x}
                x2={candle.x}
                y1={candle.wickTop}
                y2={candle.wickBottom}
                stroke={candle.color}
                strokeWidth={active ? 1.6 : 1}
                opacity={active ? 0.9 : 0.55}
                strokeLinecap="round"
              />
              <rect
                x={candle.x - candle.width / 2}
                y={candle.bodyTop}
                width={candle.width}
                height={candle.bodyHeight}
                rx={Math.min(1.5, candle.width / 4)}
                fill={candle.color}
                fillOpacity={active ? 0.42 : 0.22}
                stroke={candle.color}
                strokeWidth={active ? 1.5 : 1}
                opacity={active ? 1 : 0.85}
              />
            </g>
          )
        })}

        {/* 已垫抽数（虚线，先画在底层） */}
        {includePity && pityXY.length >= 2 && (
          <polyline
            points={pityXY.map(p => `${p.x},${p.y}`).join(' ')}
            fill="none"
            stroke="#c4b5fd"
            strokeWidth="1.5"
            strokeDasharray="5 4"
            strokeLinejoin="round"
            strokeLinecap="round"
            opacity="0.8"
          />
        )}

        {/* 折算抽数（开关打开时是细线；关闭时由主线负责绘制） */}
        {includePity && fatesXY.length >= 2 && (
          <path
            d={fatesLinePath}
            fill="none"
            stroke="#fbbf24"
            strokeWidth="1.3"
            strokeLinejoin="round"
            strokeLinecap="round"
            opacity="0.8"
          />
        )}

        {/* 主线面积 + 折线（合计，或关闭垫抽时的折算） */}
        {mainXY.length >= 2 && (
          <path d={mainAreaPath} fill={mainColor} opacity="0.07" />
        )}
        {mainXY.length >= 2 && (
          <>
            <path
              d={mainLinePath}
              fill="none"
              stroke={mainColor}
              strokeWidth="6"
              strokeLinejoin="round"
              strokeLinecap="round"
              opacity="0.14"
            />
            <path
              d={mainLinePath}
              fill="none"
              stroke={mainColor}
              strokeWidth="2"
              strokeLinejoin="round"
              strokeLinecap="round"
            />
          </>
        )}

        {/* 已垫数据点（菱形） */}
        {includePity && pityXY.map(p => (
          <path
            key={`pity-${p.point.id}`}
            d={`M ${p.x} ${p.y - (hover === p.i ? 4.5 : 3.5)} L ${p.x + (hover === p.i ? 4.5 : 3.5)} ${p.y} L ${p.x} ${p.y + (hover === p.i ? 4.5 : 3.5)} L ${p.x - (hover === p.i ? 4.5 : 3.5)} ${p.y} Z`}
            fill="#18181b"
            stroke="#c4b5fd"
            strokeWidth="1.4"
          />
        ))}

        {/* 折算数据点（小圆） */}
        {includePity && fatesXY.map(p => (
          <circle
            key={`fates-${p.point.id}`}
            cx={p.x}
            cy={p.y}
            r={hover === p.i ? 3.2 : 2.4}
            fill="#fbbf24"
          />
        ))}

        {/* 合计数据点（圆） */}
        {mainXY.map(p => (
          <circle
            key={`total-${p.point.id}`}
            data-chart-node={p.point.id}
            data-chart-node-date={p.point.date}
            cx={p.x}
            cy={p.y}
            r={hover === p.i ? 5.5 : 4}
            fill={mainColor}
            stroke="#18181b"
            strokeWidth="2"
          >
            <title>{`查看 ${p.point.date} 收支明细`}</title>
          </circle>
        ))}

        {/* x 轴 */}
        {points.map((point, i) => {
          if (!labelIndices.has(i)) return null
          return (
            <g key={`xlabel-${point.id}`}>
              <line x1={x(i)} x2={x(i)} y1={H - padB} y2={H - padB + 3} stroke="rgba(255,255,255,0.15)" strokeWidth="1" />
              <text
                x={x(i)}
                y={H - padB + 16}
                textAnchor="middle"
                fontSize="9"
                fill={hover === i ? '#e2e8f0' : 'rgba(255,255,255,0.45)'}
              >
                {truncateLabel(fmtShortDate(point.date), 8)}
              </text>
            </g>
          )
        })}
      </svg>

      <ChartHoverReadout
        active={!!hoverPoint}
        readout={hoverPoint && (
          <>
            <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5">
              <span className="inline-flex items-center gap-1.5">
                <span className={`h-1.5 w-1.5 rounded-full ${includePity ? 'bg-sky-400' : 'bg-amber-400'}`} aria-hidden="true" />
                <span className="text-[11px] font-semibold text-white">{hoverPoint.date}</span>
                <span className="text-[9px] text-surface-500">{hoverPoint.periodCount} 期</span>
              </span>
              <ReadoutMetric label="合计抽数" value={`${fmtInt(hoverPoint.total)} 抽`} tone="text-sky-200" />
              <ReadoutMetric label="折算抽数" value={`${fmtInt(hoverPoint.fates)} 抽`} tone="text-amber-200" />
              {showCandles && hoverPoint.periodCount > 1 && (
                <ReadoutMetric
                  label="日内折算"
                  value={`${fmtInt(hoverPoint.fatesOpen)} → ${fmtInt(hoverPoint.fates)}（${fmtSigned(hoverPoint.intradayDelta)}）`}
                  tone={hoverPoint.intradayDelta > 0 ? 'text-green-400' : hoverPoint.intradayDelta < 0 ? 'text-red-400' : 'text-surface-300'}
                />
              )}
              {includePity && (
                <ReadoutMetric label="已垫抽数" value={`${fmtInt(hoverPoint.pity)} 抽`} tone="text-violet-200" />
              )}
              {hoverPoint.totalDelta != null && (
                <ReadoutMetric
                  label="较上次"
                  value={fmtSigned(hoverPoint.totalDelta)}
                  tone={hoverPoint.totalDelta >= 0 ? 'text-green-400' : 'text-red-400'}
                />
              )}
              <span className="ml-auto whitespace-nowrap text-[9px] text-surface-500">
                点击节点查看当天收支明细
              </span>
            </div>
            {((showCandles && hoverPoint.periodCount > 1) || hoverLeftover || hoverPity) && (
              <p className="mt-0.5 text-[9px] leading-snug text-surface-500">
                {showCandles && hoverPoint.periodCount > 1 && (
                  <span>日内区间 {fmtInt(hoverPoint.fatesLow)}–{fmtInt(hoverPoint.fatesHigh)}</span>
                )}
                {showCandles && hoverPoint.periodCount > 1 && (hoverLeftover || hoverPity) && <span> · </span>}
                {hoverLeftover && <span>余 {hoverLeftover}</span>}
                {hoverLeftover && hoverPity && <span> · </span>}
                {hoverPity && <span>垫抽构成：{hoverPity}</span>}
              </p>
            )}
          </>
        )}
      >
        <ul className="space-y-0.5 text-[10px] text-surface-500 leading-relaxed">
          <li>· 每条记录取当日最后一期折算：纠缠之缘 +（原石 + 创世结晶）÷160 + 星辉 ÷5。</li>
          {timeAxis && (
            <li>· 横轴按记录日期的实际间隔铺开：两天相邻就挨得近，中间隔了多久就拉开多远。</li>
          )}
          {showCandles && (
            <li>· 同一天有 2 期以上记录时画出「日内区间」：柱体从期初到期末（绿升红降），上下影线为当日最高 / 最低折算；折线在柱体处断开，前一段接到期初，后一段从期末接出。</li>
          )}
          <li>· 已垫抽数按「当日结束前一刻」推算；右上角开关 / 计入的祈愿勾选变化时，折线同步调整。</li>
          <li>· 点击折线节点{showCandles ? '、日内柱体' : ''}或下方明细行可打开当天收支记录。</li>
        </ul>
      </ChartHoverReadout>
    </>
  )
}

function pityBreakdownShort(point) {
  if (!point?.pityBreakdown) return ''
  return PITY_GROUPS
    .filter(group => point.pityBreakdown[group.key] != null)
    .map(group => `${group.short} ${point.pityBreakdown[group.key]}`)
    .join(' · ')
}
