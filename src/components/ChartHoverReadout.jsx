// 折线图下方的悬停读数槽：静态说明占位，悬停时把读数浮在说明上方。
// 读数不在 SVG 绘图区内，也不参与 SVG 尺寸计算，所以不会遮挡曲线。
export default function ChartHoverReadout({ active = false, readout = null, children }) {
  return (
    <div className="relative mt-1 min-h-[40px]">
      <div className={active ? 'invisible' : undefined}>{children}</div>
      {active && readout && (
        <div
          data-chart-readout
          className="pointer-events-none absolute inset-x-0 top-0 z-10 rounded-lg border border-white/10 bg-surface-950/90 px-2.5 py-1.5 shadow-lg backdrop-blur-xl"
        >
          {readout}
        </div>
      )}
    </div>
  )
}

export function ReadoutMetric({ label, value, tone = 'text-surface-200' }) {
  return (
    <span className="inline-flex items-baseline gap-1 whitespace-nowrap text-[10px]">
      <span className="text-[9px] text-surface-500">{label}</span>
      <span className={`tabular-nums ${tone}`}>{value}</span>
    </span>
  )
}
