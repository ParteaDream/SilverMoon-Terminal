import { useMemo } from 'react'
import { ListFilter } from 'lucide-react'
import {
  ColumnHeads, MatIcon, OwnedInput, RarityPlate, RemainingCell, NumCell, KIND_LABEL, seriesTitle,
} from './shared'
import { resinSourceForRow } from '../../utils/trainCalcResin'
import { groupRowsBySeries } from '../../utils/trainCalcMath'

/**
 * 所需材料总计（需求 / 已有 / 还需）
 *
 * 「还需」= 同阶简单差额（需求 − 已有）；跨阶的合成与体力换算在 ResinSummary（体力与时间卡）里，
 * 这样不会再出现"把所有缺口一股脑折算成最低阶"的误导。
 *
 * 排版口径：
 *   · 行的总体顺序仍按类别（摩拉 → 经验书 → 元素石 → …），不做重排；
 *     但同系列（可 3:1 合成的同族材料）会被聚拢成一块并套上边框（groupRowsBySeries），
 *     免得两套系列按星级/名字交叉排列。
 *   · 稀有度不单独占位：把「图标 + 名称」整块放进稀有度配色的填充框里（RarityPlate）。
 *   · 「还需」是这一屏的主数据：有缺口 → 高亮 + 底色，已满足 → 压暗成 ✓。
 *
 * 复选框：只对消耗体力的材料显示，勾选后可在体力与时间卡里「计算所选」单独算时间。
 * 勾选状态由页面层持有（勾选框在这里、按钮在左列），见 hooks/useTrainCalcSelection。
 *
 * 精简（lean）：表头的「精简」按钮，只留未完成的项目 —— 一屏几十行里已备齐的那些
 * 除了占地方没有信息量。⚠️ 同系列（可 3:1 合成的同族材料）**整块一起留/一起走**：
 * 只要还有一阶没备齐，整块连它已完成的阶一起显示（否则剩一行"3 阶"系列头会让人看不懂
 * 是缺哪一阶，也看不到合成关系）。三种经验书同理：经验值互通、高级书能替代低级书，
 * 所以总经验还没满足时三行一起显示（即使其中某本已经够了），满足后再一起隐藏。
 */
export default function MaterialList({
  plan, images = {}, owned = {}, onOwnedChange, onOpenMaterial,
  selected, onToggleSource, wide = false, lean = false, onToggleLean,
}) {
  const rowSources = useMemo(() => {
    const map = new Map()
    for (const r of (plan?.rows || [])) map.set(r.key, resinSourceForRow(r))
    return map
  }, [plan])

  // 行顺序不动，只把同系列成员拉到一起（渲染块）
  const allBlocks = useMemo(() => groupRowsBySeries(plan?.rows), [plan])
  /** 这一行是否还欠着（可选行不算"未完成"，它们不参与体力统计，只作提示） */
  const isOpen = row => !row.optional && row.remaining > 0
  /**
   * 三种经验书按经验值互通（高级可顶替低级），显隐必须同进同退：
   * 总经验还差就三行都留，总经验够了再一起隐藏。
   */
  const expBookPending = (plan?.rows || []).some(row => row.kind === 'expBook' && isOpen(row))
  const rowVisible = row => (row.kind === 'expBook' ? expBookPending : isOpen(row))
  /** 精简模式下要不要显示这个块：单行看自己，同系列看有没有任意一阶还欠着 */
  const blockVisible = b => b.rows.some(rowVisible)
  const blocks = lean ? allBlocks.filter(blockVisible) : allBlocks
  const hiddenBlocks = lean ? allBlocks.filter(b => !blockVisible(b)).length : 0

  if (!plan) return null
  const rows = plan.rows
  const missingCount = rows.filter(isOpen).length

  if (!rows.length) {
    return <p className="text-xs text-surface-500">此对象无需培养材料</p>
  }

  const renderRow = (row) => {
    const sourceKey = rowSources.get(row.key)
    const checked = sourceKey && selected ? selected.has(sourceKey) : false
    const satisfied = !row.optional && !(row.remaining > 0)
    return (
      <div key={row.key}
        data-tc="material-row" data-tc-key={row.key}
        className="grid grid-cols-[14px_1fr_60px_68px_60px] gap-1 items-center px-1 py-[2px] rounded hover:bg-white/5">
        {sourceKey ? (
          <input
            type="checkbox"
            data-tc="resin-check" data-tc-key={row.key} data-tc-source={sourceKey}
            checked={checked}
            onChange={() => onToggleSource?.(sourceKey)}
            aria-label={`计算「${row.name}」的体力`}
            className="w-3 h-3 accent-sky-400 cursor-pointer"
          />
        ) : <span />}
        <button
          type="button"
          onClick={() => row.id && onOpenMaterial?.(row.id)}
          disabled={!row.id}
          className="min-w-0 text-left disabled:cursor-default"
          title={row.name}
        >
          <RarityPlate rarity={row.rarity} className="w-full">
            <MatIcon id={row.id} name={row.image} src={images[row.key]} className="w-[18px] h-[18px] shrink-0" />
            <span className={`text-[11px] truncate ${satisfied ? 'text-surface-400' : 'text-surface-100'}`}>{row.name}</span>
          </RarityPlate>
        </button>
        <NumCell testAttr="need" testKey={row.key} value={row.optional ? '—' : row.count} tone="text-surface-400" />
        <OwnedInput
          testKey={row.key}
          value={owned[row.key] || 0}
          onChange={v => onOwnedChange?.(row.key, v)}
          ariaLabel={`已有 ${row.name}`}
        />
        <RemainingCell testKey={row.key}
          value={row.optional ? '—' : (row.remaining > 0 ? row.remaining : '✓')} />
      </div>
    )
  }

  return (
    <div className={wide ? 'max-w-[560px]' : ''}>
      <div className="flex items-baseline gap-1.5 mb-1 flex-wrap">
        <p className="text-xs text-surface-300 font-medium">所需材料总计</p>
        {missingCount > 0
          ? <span className="text-[10px] font-mono text-primary-300">还需 {missingCount} 项</span>
          : <span className="text-[10px] text-green-400">已备齐</span>}
        <button
          type="button"
          data-tc="toggle-lean"
          onClick={() => onToggleLean?.()}
          aria-pressed={lean}
          title={lean
            ? '精简：材料表只留未完成的项、体力卡只留合计与所选 —— 点击看全部'
            : '精简：材料表只留未完成的项（同系列 / 三种经验书要整组都齐才隐藏），体力卡只留合计与所选'}
          className={`px-1.5 py-0.5 rounded-md text-[10px] flex items-center gap-1 transition-colors shrink-0 ${
            lean
              ? 'bg-primary-500/20 text-primary-300 border border-primary-500/30'
              : 'bg-white/5 hover:bg-white/10 text-surface-400 hover:text-surface-200 border border-transparent'}`}
        >
          <ListFilter className="w-3 h-3" />精简
        </button>
        <span className="text-[10px] text-surface-600 truncate">
          {lean
            ? `（只显示未完成${hiddenBlocks > 0 ? ` · 已隐藏 ${hiddenBlocks} 项已备齐` : ''}；可直接填「已有」）`
            : '（可直接填「已有」；勾选可只算该材料的体力）'}
        </span>
      </div>
      <ColumnHeads withCheck />
      {lean && blocks.length === 0 && (
        <p data-tc="lean-empty" className="text-[11px] text-green-400 px-1 py-2">
          全部材料已备齐，精简模式下没有要显示的项目 🎉
        </p>
      )}
      <div className="space-y-[2px]">
        {blocks.map(b => {
          const kindLabel = KIND_LABEL[b.kind] || '材料'
          const title = seriesTitle(b.rows, b.kind)
          return b.multi ? (
            <div key={b.key}
              data-tc="series-group" data-tc-series={b.series}
              className="rounded-lg border border-white/10 bg-white/5 px-1 pt-[3px] pb-1 space-y-[1px]">
              <p className="px-1.5 pb-1 text-[9px] text-surface-500 flex items-center gap-1">
                <span className="text-surface-400">{kindLabel === title ? kindLabel : `${kindLabel} · ${title}`}</span>
                <span className="text-surface-600">系列（{b.rows.length} 阶 · 可 3:1 合成）</span>
              </p>
              {b.rows.map(renderRow)}
            </div>
          ) : b.rows.map(renderRow)
        })}
      </div>
    </div>
  )
}
