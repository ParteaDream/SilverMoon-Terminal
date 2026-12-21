import { safeParse } from '../../utils/hourglassText.mjs'

/**
 * 只读倍率表格（字段差异视图 / 页面视图共用）。
 * compare 可选：{ changedCells:Set("ri-ci"), labelChanged:Set(ri) } — 页面视图用它标出变化的格子。
 */
export function SkillTableReadonly({ data, side, compare, dense = false }) {
  const st = typeof data === 'string' ? safeParse(data) : data
  const rows = st?.rows || []
  if (!rows.length) return null
  // 取最长行的列数
  const maxLevels = Math.max(...rows.map(r => (r.values || []).length))
  const cellColor = side === 'old' ? 'text-red-300/80' : 'text-green-300/80'
  const bgColor = side === 'old' ? 'bg-red-950/30' : 'bg-green-950/30'
  const cellPad = dense ? 'px-1 py-0.5' : 'px-1.5 py-1'

  return (
    <div className="overflow-x-auto mt-1 rounded border border-white/5">
      <table className="text-[10px] border-collapse w-full min-w-[200px]" data-skill-table={side}>
        <thead>
          <tr className="bg-surface-700/40">
            <th className="sticky left-0 py-1 px-2 text-left font-medium border border-surface-700 whitespace-nowrap bg-surface-800 z-[5]"
              style={{ boxShadow: '2px 0 4px rgba(0,0,0,0.4)' }}></th>
            {Array.from({ length: maxLevels }, (_, i) => (
              <th key={i} className={`py-1 px-1.5 text-center font-medium border border-surface-700 whitespace-nowrap ${side === 'old' ? 'text-red-400/60' : 'text-green-400/60'}`}>
                Lv.{i + 1}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, ri) => (
            <tr key={ri}>
              <td className={`sticky left-0 py-1 px-2 text-surface-300 border border-surface-700 font-medium whitespace-nowrap bg-surface-900 z-[5] ${
                compare?.labelChanged?.has(ri)
                  ? (side === 'old' ? 'ring-2 ring-inset ring-red-400/60' : 'ring-2 ring-inset ring-amber-400/60')
                  : ''
              }`}
                style={{ boxShadow: '2px 0 4px rgba(0,0,0,0.4)' }}>
                {row.label}
              </td>
              {row.values.map((v, ci) => {
                const changed = compare?.changedCells?.has(`${ri}-${ci}`)
                return (
                  <td key={ci} className={`${cellPad} text-center border border-surface-700 whitespace-nowrap ${cellColor} ${bgColor} ${
                    changed
                      ? (side === 'old' ? 'ring-2 ring-inset ring-red-400/60 bg-red-500/20' : 'ring-2 ring-inset ring-green-400/60 bg-green-500/20')
                      : ''
                  }`}>
                    {v || '—'}
                  </td>
                )
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}
