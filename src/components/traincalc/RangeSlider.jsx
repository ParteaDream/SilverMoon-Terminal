import { useCallback, useRef } from 'react'

/**
 * 双端范围滑块（节点离散吸附）
 *
 * 交互：
 *   · 拖拽圆手柄 —— 精细调整
 *   · 左键点轨道 —— 移动左端点（起点）
 *   · 右键点轨道 —— 移动右端点（终点）
 *   · 键盘：手柄可聚焦，←/→ 移动一格，Home/End 到两端
 */
export default function RangeSlider({ nodes, values, onChange, ariaLabel = '区间' }) {
  const [min, max] = values
  const nodeCount = nodes.length
  const trackRef = useRef(null)
  const dragging = useRef(null)

  const valueFromClientX = useCallback((clientX) => {
    if (!trackRef.current) return 0
    const rect = trackRef.current.getBoundingClientRect()
    const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width))
    return Math.round(ratio * (nodeCount - 1))
  }, [nodeCount])

  const handleKnobStart = useCallback((which, e) => {
    e.preventDefault()
    e.stopPropagation()
    dragging.current = which
    const move = ev => {
      const v = valueFromClientX(ev.clientX)
      if (which === 'min') { if (v <= max) onChange([v, max]) }
      else if (v >= min) onChange([min, v])
    }
    const up = () => {
      dragging.current = null
      window.removeEventListener('mousemove', move)
      window.removeEventListener('mouseup', up)
    }
    window.addEventListener('mousemove', move)
    window.addEventListener('mouseup', up)
  }, [min, max, onChange, valueFromClientX])

  const handleKey = (which, e) => {
    const step = e.key === 'ArrowLeft' ? -1 : e.key === 'ArrowRight' ? 1 : 0
    const jump = e.key === 'Home' ? -99 : e.key === 'End' ? 99 : 0
    if (!step && !jump) return
    e.preventDefault()
    if (which === 'min') {
      const v = Math.max(0, Math.min(max, min + step + jump))
      onChange([v, max])
    } else {
      const v = Math.min(nodeCount - 1, Math.max(min, max + step + jump))
      onChange([min, v])
    }
  }

  const minPct = (min / (nodeCount - 1)) * 100
  const maxPct = (max / (nodeCount - 1)) * 100

  return (
    <div className="relative pt-2 pb-3">
      <div className="flex justify-between text-[10px] text-surface-500 mb-1 px-1">
        {nodes.map((n, i) => (
          <span key={i} className={i === min || i === max ? 'text-white font-medium' : ''}>{n}</span>
        ))}
      </div>
      <div
        ref={trackRef}
        data-tc="slider-track"
        data-tc-label={ariaLabel}
        data-nodes={nodeCount}
        className="relative h-2 bg-surface-700 rounded-full cursor-pointer"
        onMouseDown={e => {
          if (e.button !== 0) return
          const v = valueFromClientX(e.clientX)
          if (v < min) onChange([v, max])
          else if (v > max) onChange([min, v])
          else onChange([v, max])
        }}
        onContextMenu={e => {
          e.preventDefault()
          const v = valueFromClientX(e.clientX)
          if (v < min) onChange([v, max])
          else if (v > max) onChange([min, v])
          else onChange([min, v])
        }}
      >
        <div className="absolute h-full rounded-full bg-primary-500/50"
          style={{ left: `${minPct}%`, width: `${maxPct - minPct}%` }} />
        <button
          type="button"
          role="slider"
          aria-label={`${ariaLabel}起点`}
          aria-valuemin={nodes[0]}
          aria-valuemax={nodes[max]}
          aria-valuenow={nodes[min]}
          aria-valuetext={`Lv.${nodes[min]}`}
          className="absolute top-1/2 -translate-y-1/2 w-4 h-4 rounded-lg bg-primary-400 border-2 border-white/30 shadow-md cursor-grab active:cursor-grabbing hover:scale-110 focus:scale-110 focus:outline-none focus:ring-2 focus:ring-primary-300/60 transition-transform"
          style={{ left: `calc(${minPct}% - 8px)`, zIndex: 10 }}
          onMouseDown={e => handleKnobStart('min', e)}
          onKeyDown={e => handleKey('min', e)}
        />
        <button
          type="button"
          role="slider"
          aria-label={`${ariaLabel}终点`}
          aria-valuemin={nodes[min]}
          aria-valuemax={nodes[nodeCount - 1]}
          aria-valuenow={nodes[max]}
          aria-valuetext={`Lv.${nodes[max]}`}
          className="absolute top-1/2 -translate-y-1/2 w-4 h-4 rounded-lg bg-primary-400 border-2 border-white/30 shadow-md cursor-grab active:cursor-grabbing hover:scale-110 focus:scale-110 focus:outline-none focus:ring-2 focus:ring-primary-300/60 transition-transform"
          style={{ left: `calc(${maxPct}% - 8px)`, zIndex: 10 }}
          onMouseDown={e => handleKnobStart('max', e)}
          onKeyDown={e => handleKey('max', e)}
        />
      </div>
    </div>
  )
}
