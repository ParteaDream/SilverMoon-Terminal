import { useMemo, useState } from 'react'
import { ChevronDown, Timer, Calculator, X, Info } from 'lucide-react'
import { fmt, KIND_LABEL, seriesTitle } from './shared'
import { computeResinPlan } from '../../utils/trainCalcResin'
import { CRAFT_BONUS_EFFECT, commonNamePrefix, stripSeriesPrefix } from '../../utils/trainCalcMath'

/**
 * 体力与时间（唯一的结论卡）
 *
 * 上一版这里是「体力与时间」+「还需获取」两张卡：前者列每次刷什么、后者列还需刷几次，
 * 同一件事写了两遍（「天赋书秘境 ×107 次」与「还需刷 107 次天赋书秘境」），还各占一块版面。
 * 现在合成一张：
 *
 *   合计体力 / 时间     ← 重点 1（17px）
 *   所选                ← 勾选材料后点「计算所选」另给一份，与合计互不影响
 *   还需刷（来源明细）   ← 重点 2：每项来源的次数与体力，即原来的「还需获取」
 *   不耗体力的缺口       ← 元素石 / 通用掉落等按阶折算的个数
 *   支出明细            ← 预计产出、合成建议、取整缺口（默认收起）
 *   未计入体力           ← 一行脚注
 *
 * 精简（lean，材料表表头的「精简」按钮）：只留「合计」与「所选」两行数字 ——
 * 中间那三段（还需刷明细 / 不耗体力的缺口 / 支出明细）是"怎么算出来的"，
 * 已经按这个计划刷本的人不需要每次都看。数值口径不变。
 */
export default function ResinSummary({ plan, selected, onClearSelection, lean = false }) {
  const [applied, setApplied] = useState(null) // 已点「计算」的来源集合
  const [detailOpen, setDetailOpen] = useState(false)

  // 合计与「所选」分别算、分别展示：改动勾选不会影响合计的数值
  const totalResin = useMemo(() => computeResinPlan(plan, null), [plan])
  const appliedResin = useMemo(() => (applied && applied.size ? computeResinPlan(plan, applied) : null), [plan, applied])
  const pendingCount = selected?.size || 0

  if (!plan) return null
  const rows = plan.rows || []
  const missing = rows.filter(r => !r.optional && r.remaining > 0)
  const seriesPlans = plan.series || []
  const domainSeries = seriesPlans.filter(s => s.mode === 'domain' && s.domain.runs > 0)
  const unitSeries = seriesPlans.filter(s => s.mode !== 'domain' && s.unit.amountCeil > 0)
  const allDone = missing.length === 0

  return (
    <div data-tc="resin-summary" className="rounded-xl bg-sky-500/10 border border-sky-500/25 p-2.5 space-y-1.5">
      <p className="text-[11px] text-sky-300 font-medium flex items-center gap-1">
        <Timer className="w-3 h-3" />体力与时间
      </p>

      {/* ── 重点：合计体力与时间 ── */}
      <div className="flex items-baseline gap-1.5 flex-wrap">
        <span className="text-[10px] text-surface-400 shrink-0">合计</span>
        <span data-tc="resin-total" className="font-mono text-sky-100 whitespace-nowrap">
          <span className="text-[17px] font-semibold leading-none">{fmt(totalResin.totalResin)}</span> 体力
        </span>
        <span className="text-[11px] text-sky-200/80">≈ {totalResin.text}</span>
      </div>

      <div className="flex items-baseline gap-1.5 flex-wrap">
        <span className="text-[10px] text-surface-400 shrink-0">所选</span>
        {appliedResin ? (
          <>
            <span data-tc="resin-selected" className="font-mono text-sky-200 whitespace-nowrap">
              <span className="text-[13px] font-semibold leading-none">{fmt(appliedResin.totalResin)}</span> 体力
            </span>
            <span className="text-[10px] text-surface-500">≈ {appliedResin.text}</span>
            <button type="button" onClick={() => { setApplied(null); onClearSelection?.() }}
              className="ml-auto text-[9px] text-surface-500 hover:text-surface-200 inline-flex items-center gap-0.5">
              <X className="w-2.5 h-2.5" />清除
            </button>
          </>
        ) : (
          <span className="text-[10px] text-surface-600">未选（勾选材料后点「计算所选」）</span>
        )}
      </div>

      <div className="flex items-center gap-1.5">
        <button
          type="button"
          data-tc="calc-selected"
          disabled={pendingCount === 0}
          onClick={() => setApplied(new Set(selected))}
          className={`px-2 py-0.5 rounded-lg text-[10px] flex items-center gap-1 whitespace-nowrap shrink-0 transition-colors ${
            pendingCount === 0
              ? 'bg-white/5 text-surface-600'
              : 'bg-sky-500/20 text-sky-300 border border-sky-500/30 hover:bg-sky-500/30'}`}
        >
          <Calculator className="w-3 h-3" />计算所选
        </button>
        <span className="text-[9px] text-surface-500 leading-tight">
          {pendingCount === 0 ? '勾选材料后可单独计算' : `已勾选 ${pendingCount} 类材料`}
        </span>
      </div>

      {/* ── 还需刷：每项体力来源的次数（原「还需获取」并入这里） ── */}
      {!lean && (
      <div className="pt-1 border-t border-white/5 space-y-0.5">
        <p className="text-[9px] text-surface-500">
          还需刷（{totalResin.entries.length} 项来源）
        </p>
        {totalResin.entries.map(e => {
          const on = appliedResin ? appliedResin.entries.some(x => x.key === e.key) : false
          return (
            <div key={e.key} title={e.detail}
              className="flex items-baseline gap-1 text-[11px] leading-relaxed">
              <span className={on ? 'text-sky-300' : 'text-surface-300'}>{e.name}</span>
              <span className="text-surface-500 text-[10px]">×</span>
              <span className={`font-mono font-semibold ${on ? 'text-sky-200' : 'text-surface-100'}`}>{e.runs}</span>
              <span className="text-surface-500 text-[10px]">次</span>
              <span className="ml-auto font-mono text-[10px] text-sky-300/90">{fmt(e.resin)} 体力</span>
              {e.warn && <span className="text-amber-400/80 text-[9px]">限次</span>}
            </div>
          )
        })}
        {totalResin.entries.length === 0 && (
          <p className="text-[10px] text-surface-500">当前无需消耗体力的材料</p>
        )}
      </div>
      )}

      {/* ── 不耗体力的缺口（元素石 / 通用掉落 / 精锻矿等按阶折算） ── */}
      {!lean && unitSeries.length > 0 && (
        <div className="pt-1 border-t border-white/5 space-y-0.5">
          <p className="text-[9px] text-surface-500">不耗体力的缺口</p>
          {unitSeries.map(s => (
            <div key={s.series} className="text-[10px] leading-relaxed">
              <span className="text-surface-300">{KIND_LABEL[s.kind] || '材料'}{seriesName(s) ? ` · ${seriesName(s)}` : ''}</span>
              <span className="text-surface-500"> 还需约 </span>
              <span className="font-mono font-semibold text-primary-200">{fmt(s.unit.amountCeil)}</span>
              <span className="text-surface-300">{` 个「${s.unit.name}」`}{s.tiers.length === 3 ? '（按中间阶计）' : ''}</span>
            </div>
          ))}
        </div>
      )}

      {allDone && <p className="text-[11px] text-green-400">已有材料已满足全部需求 🎉</p>}

      {/* ── 支出明细：预计产出 / 合成建议 / 取整缺口（默认收起） ── */}
      {!lean && domainSeries.length > 0 && (
        <button type="button" data-tc="toggle-crafts" onClick={() => setDetailOpen(v => !v)} aria-expanded={detailOpen}
          className="flex items-center gap-0.5 text-[9px] text-surface-500 hover:text-surface-200 transition-colors">
          <ChevronDown className={`w-3 h-3 transition-transform ${detailOpen ? 'rotate-180' : ''}`} />
          {detailOpen ? '收起支出明细' : '支出明细（预计产出 / 合成建议）'}
        </button>
      )}
      {!lean && detailOpen && domainSeries.map(s => {
        const prefix = seriesName(s)
        const short = name => stripSeriesPrefix(name, prefix)
        return (
          <div key={s.series} data-tc="plan-series" className="text-[9px] text-surface-500 space-y-0.5">
            <div>
              <span className="text-surface-400">{KIND_LABEL[s.kind] || '材料'}{prefix ? ` · ${prefix}` : ''}</span>
              <span> 预计产出 </span>
              {s.domain.yieldPerTier.filter(y => y.count >= 0.5).map((y, i) => (
                <span key={y.tier} className="text-surface-400">
                  {i > 0 ? ' / ' : ''}{short(y.name)}×{Math.round(y.count)}
                </span>
              ))}
            </div>
            {s.domain.crafts.length > 0 && (
              <div>
                <span>合成建议 </span>
                {s.domain.crafts.map((c, i) => (
                  <span key={`${c.fromTier}-${c.toTier}`} className="text-surface-400">
                    {i > 0 ? '、' : ''}{tierShortName(s, c.fromTier, short)}→{tierShortName(s, c.toTier, short)}×{c.count}
                  </span>
                ))}
              </div>
            )}
            {s.domain.missing > 0.5 && (
              <div className="text-amber-400/80">仍有约 {Math.ceil(s.domain.missing)} 个最低阶缺口（取整导致，多刷 1 次即可）</div>
            )}
          </div>
        )
      })}

      {!lean && seriesPlans.some(s => !s.helps && s.factor?.effect === CRAFT_BONUS_EFFECT.RANDOM) && (
        <p className="text-[9px] text-amber-400/80 flex items-start gap-1">
          <Info className="w-3 h-3 shrink-0 mt-[1px]" />
          当前合成加成产出的是「同地区同阶的其他随机素材」，与所需系列不同且游戏内无法跨系列转换，故未计入减负。
        </p>
      )}

      {!lean && totalResin.excluded.length > 0 && (
        <p className="text-[9px] text-surface-600 leading-relaxed">
          未计入体力：{totalResin.excluded.join('、')}；树脂按每 8 分钟 1 点估算。
        </p>
      )}
    </div>
  )
}

function seriesName(s) {
  const names = (s.tiers || []).map(t => t.name).filter(Boolean)
  return names.length ? commonNamePrefix(names) : ''
}

function tierShortName(s, tier, short) {
  const t = (s.tiers || []).find(x => x.tier === tier)
  return t ? short(t.name) : `${tier} 阶`
}
