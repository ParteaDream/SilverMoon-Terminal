import RangeSlider from './RangeSlider'

const SHORT_LABELS = {
  '角色等级': '角色', '普通攻击': '普攻', '元素战技': '战技', '元素爆发': '大招', '武器等级': '武器',
}

/**
 * 一行进度条：精简模式单行、完整模式带标题与大号区间
 */
export default function SliderBlock({ label, nodes, values, onChange, compact = true, hint = null }) {
  const from = nodes[values[0]]
  const to = nodes[values[1]]
  if (compact) {
    return (
      <div className="flex items-center gap-2">
        <span className="text-[11px] text-surface-400 w-8 shrink-0 text-right font-medium">{SHORT_LABELS[label] || label}</span>
        <div className="flex-1 min-w-0">
          <RangeSlider nodes={nodes} values={values} onChange={onChange} ariaLabel={label} />
        </div>
        <span className="text-[10px] text-surface-500 font-mono w-14 shrink-0 text-right">{from}→{to}</span>
      </div>
    )
  }
  return (
    <div>
      <div className="flex items-center justify-between mb-0.5">
        <span className="text-[11px] text-surface-400">{label}{hint && <span className="text-surface-600 ml-1">{hint}</span>}</span>
        <span className="text-[11px] text-surface-300 font-mono">Lv.{from} → Lv.{to}</span>
      </div>
      <RangeSlider nodes={nodes} values={values} onChange={onChange} ariaLabel={label} />
    </div>
  )
}
