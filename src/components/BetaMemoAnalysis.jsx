import { useMemo, useState } from 'react'
import {
  ArrowLeft, BarChart3, Minus, TrendingDown, TrendingUp,
} from 'lucide-react'
import useElementWidth from '../hooks/useElementWidth'
import ChartHoverReadout, { ReadoutMetric } from './ChartHoverReadout'
import { buildEarningsSeries } from '../utils/betamemoAnalysis.mjs'
import { niceScale, formatAxisValue, truncateLabel, pickLabelIndices } from '../utils/chartScale.mjs'

// ═══════════════════════════════════════
// 格式化
// ═══════════════════════════════════════
const fmtInt = (n) => Math.round(Number(n) || 0).toLocaleString('zh-CN')
const fmtRmb = (n) => Number(n || 0).toLocaleString('zh-CN', { maximumFractionDigits: 2 })
const fmtSigned = (n) => `${n > 0 ? '+' : ''}${fmtInt(n)}`

const TABLE_COLUMNS = 'minmax(84px, 1.2fr) minmax(64px, 0.9fr) minmax(64px, 0.9fr) minmax(72px, 0.9fr) minmax(84px, 1fr)'
const TABLE_GRID = 'grid items-center gap-2 px-4'
const SUMMARY_COLUMNS = 'repeat(auto-fit, minmax(130px, 1fr))'

// ═══════════════════════════════════════
// 数据分析视图
// ═══════════════════════════════════════
export default function BetaMemoAnalysis({ tasks, onBack }) {
  const series = useMemo(() => buildEarningsSeries(tasks), [tasks])
  const [chartRef, chartWidth] = useElementWidth(640)
  const { summary, latest, latestEstimate } = series

  const latestValue = latestEstimate
    ? fmtInt(latestEstimate.estimated)
    : latest?.hasActual
      ? fmtInt(latest.actualPrimogems)
      : latest?.hasRmb ? `¥${fmtRmb(latest.actualRmb)}` : '—'
  const latestUnit = latestEstimate
    ? '原石 · 估计'
    : latest?.hasActual ? '原石' : latest?.hasRmb ? '人民币' : '原石'
  const latestSub = latest
    ? `${latest.name}${latestEstimate ? ' 尚未实收' : latest.hasActual ? ' 实收' : latest.hasRmb ? ' 有人民币记录' : ''}`
    : ''

  return (
    <div className="h-full flex flex-col">
      {/* 头部 */}
      <div className="flex flex-wrap items-center gap-2 px-4 py-3 border-b border-white/5">
        <button
          onClick={onBack}
          aria-label="返回任务列表"
          title="返回任务列表"
          className="p-1 rounded-md text-surface-400 hover:text-white hover:bg-white/10 transition-colors"
        >
          <ArrowLeft className="w-4 h-4" />
        </button>
        <h2 className="text-sm font-semibold text-white flex-1 min-w-0 truncate">数据分析 · 历代版本收益</h2>
        <span className="text-[10px] text-surface-500">按版本号排序 · 实收 / 估计 / 人民币</span>
      </div>

      <div className="flex-1 overflow-auto betamemo-scroll p-4">
        {series.points.length === 0 ? (
          <div className="h-full min-h-[320px] flex flex-col items-center justify-center text-surface-500">
            <BarChart3 className="w-12 h-12 mb-3 opacity-30" />
            <p className="text-xs">暂无收益数据</p>
            <p className="text-[11px] mt-1 opacity-60 text-center leading-relaxed">
              在任务的「文字信息」里填写估计收入或实收后，<br />这里会生成历代版本收益折线
            </p>
            <button
              onClick={onBack}
              className="mt-4 px-3 py-1.5 rounded-lg bg-primary-500/20 hover:bg-primary-500/30 border border-primary-500/30 text-primary-300 text-xs font-medium transition-colors"
            >
              返回任务列表
            </button>
          </div>
        ) : (
          <div className="space-y-4">
            {/* 汇总卡片 */}
            <div className="grid gap-2.5" style={{ gridTemplateColumns: SUMMARY_COLUMNS }}>
              <StatCard
                label="累计实收"
                value={fmtInt(summary.actualTotal)}
                unit="原石"
                sub={`${summary.actualCount} 个版本有实收`}
                tone="text-amber-300"
              />
              <StatCard
                label="平均实收"
                value={fmtInt(summary.averageActual)}
                unit="原石/版本"
                sub="按有实收的版本计"
              />
              <StatCard
                label="人民币合计"
                value={`¥${fmtRmb(summary.rmbTotal)}`}
                sub={`${summary.rmbCount} 个版本有记录`}
                tone="text-emerald-300"
              />
              <StatCard
                label={latestEstimate ? '最新估计' : '最新实收'}
                value={latestValue}
                unit={latestUnit}
                sub={latestSub}
                tone={latestEstimate ? 'text-amber-300' : 'text-surface-100'}
              />
            </div>

            {/* 折线图 */}
            <div className="rounded-xl bg-surface-800/50 border border-white/5 p-4">
              <div className="flex flex-wrap items-center gap-x-4 gap-y-2 mb-2">
                <h3 className="text-xs font-semibold text-surface-200">收益折线</h3>
                <div className="flex flex-wrap items-center gap-x-3.5 gap-y-1 text-[10px] text-surface-400">
                  <span className="inline-flex items-center gap-1.5">
                    <span className="w-4 h-0.5 rounded-full bg-amber-400" />
                    实收原石
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <span className="w-4 border-t border-dashed border-amber-400" />
                    最新估计
                  </span>
                  {series.rmbPoints.length > 0 && (
                    <span className="inline-flex items-center gap-1.5">
                      <span className="w-2 h-2 rounded-sm bg-emerald-400" />
                      人民币（右轴 ¥）
                    </span>
                  )}
                </div>
              </div>

              <div ref={chartRef} className="w-full">
                <EarningsChart width={chartWidth} series={series} />
              </div>
            </div>

            {/* 逐版本明细 */}
            <div className="rounded-xl bg-surface-800/50 border border-white/5 overflow-hidden">
              <div className="flex items-center justify-between gap-3 px-4 py-2.5 border-b border-white/5">
                <h3 className="text-xs font-semibold text-surface-200">版本明细</h3>
                <span className="text-[10px] text-surface-500 text-right">估计 = 测试任务 + Bug反馈 + 已完成追加任务</span>
              </div>
              <div className="overflow-x-auto">
                <div className="min-w-[520px]">
                  <div
                    className={`${TABLE_GRID} py-2 text-[10px] text-surface-500 border-b border-white/5`}
                    style={{ gridTemplateColumns: TABLE_COLUMNS }}
                  >
                    <span>版本</span>
                    <span className="text-right">实收原石</span>
                    <span className="text-right">估计原石</span>
                    <span className="text-right">人民币</span>
                    <span className="text-right">环比</span>
                  </div>
                  {series.points.map(point => (
                    <div
                      key={point.id || point.name}
                      className={`${TABLE_GRID} py-2.5 border-b border-white/5 last:border-b-0 transition-colors hover:bg-surface-800/40 ${
                        point.isLatestEstimate ? 'bg-amber-500/5' : ''
                      }`}
                      style={{ gridTemplateColumns: TABLE_COLUMNS }}
                    >
                      <div className="flex items-center gap-1.5 min-w-0">
                        <span
                          className={`text-xs font-medium truncate ${point.isLatestEstimate ? 'text-amber-200' : 'text-surface-200'}`}
                          title={point.name}
                        >
                          {point.name}
                        </span>
                        {point.isLatestEstimate && (
                          <span className="shrink-0 rounded bg-amber-500/20 px-1 py-0.5 text-[9px] font-medium text-amber-300">估计</span>
                        )}
                      </div>
                      <div className="text-right" title={point.hasActual ? `实收 ${fmtInt(point.actualPrimogems)} 原石` : undefined}>
                        {point.hasActual ? (
                          <span className="text-xs tabular-nums text-amber-200">{fmtInt(point.actualPrimogems)}</span>
                        ) : (
                          <span className="text-[10px] text-surface-600">{point.isLatestEstimate ? '未到账' : '—'}</span>
                        )}
                      </div>
                      <div
                        className="text-right"
                        title={`测试任务 ${fmtInt(point.testTotal)} + Bug反馈 ${fmtInt(point.bug)} + 追加任务 ${fmtInt(point.addTotal)} = ${fmtInt(point.estimated)} 原石`}
                      >
                        <span className={`text-xs tabular-nums ${point.isLatestEstimate ? 'text-amber-300 font-semibold' : 'text-surface-400'}`}>
                          {point.estimated > 0 ? fmtInt(point.estimated) : '—'}
                        </span>
                      </div>
                      <div className="text-right">
                        {point.hasRmb ? (
                          <span className="text-xs tabular-nums text-emerald-300">¥{fmtRmb(point.actualRmb)}</span>
                        ) : (
                          <span className="text-[10px] text-surface-600">—</span>
                        )}
                      </div>
                      <div className="flex justify-end">
                        <DeltaCell delta={point.actualDelta} pct={point.actualDeltaPct} />
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </div>
        )}
      </div>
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
        {unit && <span className="text-[10px] text-surface-500 truncate">{unit}</span>}
      </p>
      {sub && <p className="mt-1 text-[10px] text-surface-500 truncate" title={sub}>{sub}</p>}
    </div>
  )
}

// ═══════════════════════════════════════
// 环比
// ═══════════════════════════════════════
function DeltaCell({ delta, pct }) {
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
      {pct != null && <span className="text-surface-500">({(pct * 100).toFixed(0)}%)</span>}
    </span>
  )
}

// ═══════════════════════════════════════
// 收益折线图
//   · 左轴：实收原石（实线 + 最新估计虚线）
//   · 右轴：有记录的人民币（独立刻度，避免被原石数值压扁）
// ═══════════════════════════════════════
function EarningsChart({ width, series }) {
  const [hover, setHover] = useState(null)
  const points = series.points
  const latestEstimate = series.latestEstimate

  const geom = useMemo(() => {
    const W = Math.max(240, Math.round(width || 640))
    const H = 320
    const hasRmb = series.rmbPoints.length > 0
    const maxLeft = Math.max(
      0,
      ...series.actualPoints.map(p => p.actualPrimogems),
      latestEstimate ? latestEstimate.estimated : 0,
    )
    const hasLeft = maxLeft > 0
    const maxRight = hasRmb ? Math.max(...series.rmbPoints.map(p => p.actualRmb)) : 0
    const leftScale = niceScale(maxLeft)
    const rightScale = niceScale(maxRight)
    const gridScale = hasLeft ? leftScale : rightScale
    const padL = hasLeft ? 58 : 24
    const padR = hasRmb ? 56 : 20
    const padT = 26
    const padB = 44
    const plotW = Math.max(10, W - padL - padR)
    const plotH = H - padT - padB
    const n = points.length
    const x = (i) => (n <= 1 ? padL + plotW / 2 : padL + (i / (n - 1)) * plotW)
    const yLeft = (v) => padT + (1 - (v / leftScale.max)) * plotH
    const yRight = (v) => padT + (1 - (v / rightScale.max)) * plotH
    const indexOf = new Map(points.map((p, i) => [p, i]))
    const actualXY = series.actualPoints.map(p => ({
      point: p,
      i: indexOf.get(p),
      x: x(indexOf.get(p)),
      y: yLeft(p.actualPrimogems),
    }))
    const rmbXY = series.rmbPoints.map(p => ({
      point: p,
      i: indexOf.get(p),
      x: x(indexOf.get(p)),
      y: yRight(p.actualRmb),
    }))
    const estimateXY = latestEstimate
      ? { point: latestEstimate, i: indexOf.get(latestEstimate), x: x(indexOf.get(latestEstimate)), y: yLeft(latestEstimate.estimated) }
      : null
    const estimateFrom = estimateXY
      ? [...actualXY].filter(p => p.i < estimateXY.i).pop() || null
      : null
    return {
      W, H, padL, padR, padT, padB, plotW, plotH, n, x, yLeft, yRight,
      hasLeft, hasRmb, leftScale, rightScale, gridScale, actualXY, rmbXY, estimateXY, estimateFrom,
      labelIndices: new Set(pickLabelIndices(n, plotW)),
    }
  }, [width, points, series.actualPoints, series.rmbPoints, latestEstimate])

  const {
    W, H, padL, padR, padT, padB, plotW, plotH, n, x, yLeft, yRight,
    hasLeft, hasRmb, leftScale, rightScale, gridScale, actualXY, rmbXY, estimateXY, estimateFrom, labelIndices,
  } = geom

  const onMove = (e) => {
    if (!n) return
    const rect = e.currentTarget.getBoundingClientRect()
    if (!rect.width) return
    const scaleX = W / rect.width
    const mx = (e.clientX - rect.left) * scaleX
    if (mx < padL - 12 || mx > W - padR + 12) { setHover(null); return }
    const step = n <= 1 ? 0 : plotW / (n - 1)
    const idx = n <= 1 ? 0 : Math.round((mx - padL) / step)
    setHover(Math.max(0, Math.min(n - 1, idx)))
  }

  const hoverPoint = hover != null ? points[hover] : null
  const estimateFromText = estimateFrom ? `自 ${estimateFrom.point.name} 实收` : '无更早的实收记录'
  const hoverNote = hoverPoint
    ? [
      hoverPoint.estimated > 0
        ? `测试 ${fmtInt(hoverPoint.testTotal)} + Bug ${fmtInt(hoverPoint.bug)} + 追加 ${fmtInt(hoverPoint.addTotal)}`
        : '',
      hoverPoint.isLatestEstimate ? `${estimateFromText}，虚线为估计值` : '',
    ].filter(Boolean).join(' · ')
    : ''
  const gridY = hasLeft ? yLeft : yRight

  return (
    <>
      <svg
        width={W}
        height={H}
        viewBox={`0 0 ${W} ${H}`}
        data-chart-plot
        role="img"
        aria-label="历代版本收益折线图：实收原石、最新估计与人民币"
        className="block max-w-full select-none"
        onMouseMove={onMove}
        onMouseLeave={() => setHover(null)}
      >
        {/* 横向网格 */}
        {gridScale.ticks.map(tick => (
          <line
            key={`grid-${tick}`}
            x1={padL}
            x2={W - padR}
            y1={gridY(tick)}
            y2={gridY(tick)}
            stroke="rgba(255,255,255,0.06)"
            strokeWidth="1"
          />
        ))}

        {/* x 轴基线（画在数据下面） */}
        <line x1={padL} x2={W - padR} y1={H - padB} y2={H - padB} stroke="rgba(255,255,255,0.12)" strokeWidth="1" />

        {/* 左轴（原石） */}
        {hasLeft && leftScale.ticks.map(tick => (
          <text
            key={`left-${tick}`}
            x={padL - 6}
            y={yLeft(tick) + 3}
            textAnchor="end"
            fontSize="9"
            fill="rgba(252,211,77,0.7)"
          >
            {formatAxisValue(tick, leftScale.step)}
          </text>
        ))}
        {hasLeft && (
          <text x={padL - 6} y={padT - 9} textAnchor="end" fontSize="9" fill="rgba(252,211,77,0.9)">原石</text>
        )}

        {/* 右轴（人民币） */}
        {hasRmb && rightScale.ticks.map(tick => (
          <text
            key={`right-${tick}`}
            x={W - padR + 6}
            y={yRight(tick) + 3}
            textAnchor="start"
            fontSize="9"
            fill="rgba(52,211,153,0.75)"
          >
            {formatAxisValue(tick, rightScale.step)}
          </text>
        ))}
        {hasRmb && (
          <text x={W - padR + 6} y={padT - 9} textAnchor="start" fontSize="9" fill="rgba(52,211,153,0.9)">¥</text>
        )}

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

        {/* 实收面积 + 折线 */}
        {actualXY.length >= 2 && (
          <polygon
            points={`${actualXY[0].x},${H - padB} ${actualXY.map(p => `${p.x},${p.y}`).join(' ')} ${actualXY[actualXY.length - 1].x},${H - padB}`}
            fill="#fbbf24"
            opacity="0.07"
          />
        )}
        {actualXY.length >= 2 && (
          <>
            <polyline
              points={actualXY.map(p => `${p.x},${p.y}`).join(' ')}
              fill="none"
              stroke="#fbbf24"
              strokeWidth="6"
              strokeLinejoin="round"
              strokeLinecap="round"
              opacity="0.14"
            />
            <polyline
              points={actualXY.map(p => `${p.x},${p.y}`).join(' ')}
              fill="none"
              stroke="#fbbf24"
              strokeWidth="2"
              strokeLinejoin="round"
              strokeLinecap="round"
            />
          </>
        )}

        {/* 最新估计：虚线 + 空心菱形 */}
        {estimateXY && (
          <>
            <line
              x1={estimateFrom ? estimateFrom.x : Math.max(padL, estimateXY.x - 28)}
              x2={estimateXY.x}
              y1={estimateFrom ? estimateFrom.y : estimateXY.y}
              y2={estimateXY.y}
              stroke="#fbbf24"
              strokeWidth="2"
              strokeDasharray="6 5"
              strokeLinecap="round"
            />
            <path
              d={`M ${estimateXY.x} ${estimateXY.y - 6} L ${estimateXY.x + 6} ${estimateXY.y} L ${estimateXY.x} ${estimateXY.y + 6} L ${estimateXY.x - 6} ${estimateXY.y} Z`}
              fill="#0b0b0c"
              fillOpacity="0.9"
              stroke="#fbbf24"
              strokeWidth="1.8"
            />
            <text
              x={estimateXY.x}
              y={estimateXY.y - 12}
              textAnchor="middle"
              fontSize="9"
              fill="#fcd34d"
            >
              估计 {fmtInt(estimateXY.point.estimated)}
            </text>
          </>
        )}

        {/* 实收数据点 */}
        {actualXY.map(p => (
          <circle
            key={`actual-${p.point.id || p.i}`}
            cx={p.x}
            cy={p.y}
            r={hover === p.i ? 5.5 : 4}
            fill="#fbbf24"
            stroke="#18181b"
            strokeWidth="2"
          />
        ))}

        {/* 人民币折线 */}
        {rmbXY.length >= 2 && (
          <polyline
            points={rmbXY.map(p => `${p.x},${p.y}`).join(' ')}
            fill="none"
            stroke="#34d399"
            strokeWidth="1.8"
            strokeLinejoin="round"
            strokeLinecap="round"
            opacity="0.9"
          />
        )}
        {rmbXY.map(p => (
          <rect
            key={`rmb-${p.point.id || p.i}`}
            x={p.x - (hover === p.i ? 4.5 : 3.5)}
            y={p.y - (hover === p.i ? 4.5 : 3.5)}
            width={hover === p.i ? 9 : 7}
            height={hover === p.i ? 9 : 7}
            rx="1.5"
            fill="#34d399"
            stroke="#18181b"
            strokeWidth="1.5"
          />
        ))}

        {/* x 轴 */}
        {points.map((point, i) => {
          if (!labelIndices.has(i)) return null
          const isHovered = hover === i
          return (
            <g key={`xlabel-${point.id || i}`}>
              <line x1={x(i)} x2={x(i)} y1={H - padB} y2={H - padB + 3} stroke="rgba(255,255,255,0.15)" strokeWidth="1" />
              <text
                x={x(i)}
                y={H - padB + 16}
                textAnchor="middle"
                fontSize="9"
                fill={isHovered ? '#fcd34d' : 'rgba(255,255,255,0.45)'}
              >
                {truncateLabel(point.name, 8)}
              </text>
              {point.isLatestEstimate && (
                <text x={x(i)} y={H - padB + 29} textAnchor="middle" fontSize="8" fill="rgba(252,211,77,0.65)">
                  估计
                </text>
              )}
            </g>
          )
        })}
      </svg>

      <ChartHoverReadout
        active={!!hoverPoint}
        readout={hoverPoint && (
          <>
            <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5">
              <span className="inline-flex min-w-0 items-center gap-1.5">
                <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-amber-400" aria-hidden="true" />
                <span className="max-w-[160px] truncate text-[11px] font-semibold text-white" title={hoverPoint.name}>
                  {hoverPoint.name}
                </span>
                {hoverPoint.isLatestEstimate && (
                  <span className="shrink-0 rounded bg-amber-500/20 px-1 py-0.5 text-[9px] text-amber-300">估计</span>
                )}
              </span>
              <ReadoutMetric
                label="实收原石"
                value={hoverPoint.hasActual ? fmtInt(hoverPoint.actualPrimogems) : '—'}
                tone="text-amber-200"
              />
              <ReadoutMetric
                label={hoverPoint.isLatestEstimate ? '估计原石' : '估计收入'}
                value={hoverPoint.estimated > 0 ? fmtInt(hoverPoint.estimated) : '—'}
                tone={hoverPoint.isLatestEstimate ? 'text-amber-300' : 'text-surface-400'}
              />
              {hoverPoint.hasRmb && (
                <ReadoutMetric label="人民币" value={`¥${fmtRmb(hoverPoint.actualRmb)}`} tone="text-emerald-300" />
              )}
              {hoverPoint.actualDelta != null && (
                <ReadoutMetric
                  label="较上一实收"
                  value={`${fmtSigned(hoverPoint.actualDelta)}${hoverPoint.actualDeltaPct != null ? `（${(hoverPoint.actualDeltaPct * 100).toFixed(0)}%）` : ''}`}
                  tone={hoverPoint.actualDelta >= 0 ? 'text-green-400' : 'text-red-400'}
                />
              )}
            </div>
            {hoverNote && <p className="mt-0.5 text-[9px] leading-snug text-surface-500">{hoverNote}</p>}
          </>
        )}
      >
        <ul className="space-y-0.5 text-[10px] text-surface-500 leading-relaxed">
          <li>· 实线连接有实收的版本；最新版本尚未实收时，用虚线接到「估计收入」。</li>
          <li>· 中间版本缺实收不补估计值；没有任何收入数据的版本不进入图表。</li>
          {series.rmbPoints.length > 0 && <li>· 人民币只连接有记录的版本，使用右侧 ¥ 轴。</li>}
        </ul>
      </ChartHoverReadout>
    </>
  )
}
