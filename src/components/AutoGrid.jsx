import { useElementColumns, gridCols } from '../hooks/useElementWidth'

/**
 * AutoGrid —— 按**容器实际宽度**决定列数的网格
 *
 * 为什么需要它：Tailwind 的 `sm:` / `md:` 断点看的是**浏览器视口**，而「列表 + 详情栏」
 * 布局里详情栏可能只有 380px 宽（视口却是 1400px）——`md:grid-cols-4` 照样生效，
 * 于是格子被压到 80px，材料名只剩「牢固…」这样的省略号。
 *
 * 用法：
 *   <AutoGrid min={150} gap={8}>…</AutoGrid>
 * 每个格子保证不小于 min（容器更宽就多给几列），上下限与列间距可调。
 *
 * 列数走 CSS 变量（useElementColumns 在 ResizeObserver 回调里当帧写入），
 * 所以详情栏开合/窗口缩放导致本网格变宽变窄时，不会先按旧宽度闪一帧。
 */
export default function AutoGrid({
  min = 150, max = 8, minCols = 1, gap = 8, className = '', style = null, children,
}) {
  const opts = { min, gap, max, minCols }
  const [ref, cols] = useElementColumns(opts)
  return (
    <div
      ref={ref}
      className={className}
      style={{ display: 'grid', gridTemplateColumns: gridCols(cols, opts), gap, ...(style || {}) }}
    >
      {children}
    </div>
  )
}
