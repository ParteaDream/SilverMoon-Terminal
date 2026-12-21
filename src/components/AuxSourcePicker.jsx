import { Sparkles } from 'lucide-react'
import { CRAWL_SOURCES, crawlSourceEntryTitle } from '../utils/crawlSources'
import { AUX_SOURCE_IDS } from '../utils/auxSourcePrefs'

/**
 * 辅助源选择器：勾选后主进程会在 nanoka 缺字段时补空。
 * 只用于展示，不直接改数据；真正的合并规则在 electron/aux-sources.cjs。
 */
export default function AuxSourcePicker({
  value = [], onChange, disabled = false, compact = false, className = '',
  ids = AUX_SOURCE_IDS, title = '辅助数据源', hint = '仅在 nanoka 缺内容时补空',
}) {
  return (
    <div className={compact ? `flex flex-wrap items-center gap-1.5 ${className}` : `space-y-1.5 ${className}`}>
      {!compact && (
        <div className="flex items-center gap-1.5">
          <Sparkles className="w-3 h-3 text-primary-400" />
          <span className="text-xs text-surface-400">{title}</span>
          <span className="text-[10px] text-surface-500">{hint}</span>
        </div>
      )}
      <div className="flex flex-wrap gap-1.5">
        {ids.map(id => {
          const source = CRAWL_SOURCES[id]
          const checked = value.includes(id)
          return (
            <button
              key={id}
              type="button"
              onClick={() => onChange && onChange(id)}
              disabled={disabled}
              title={crawlSourceEntryTitle(source)}
              className={`flex items-center gap-1.5 px-2 py-1 rounded-lg border text-xs transition-colors disabled:opacity-50 ${
                checked
                  ? 'border-primary-500/40 bg-primary-500/10 text-primary-200'
                  : 'border-surface-700 bg-surface-800/40 text-surface-400 hover:text-surface-200 hover:border-surface-600'
              }`}
            >
              <span className={`w-3 h-3 rounded border flex items-center justify-center text-[9px] ${
                checked ? 'border-primary-400 bg-primary-500 text-white' : 'border-surface-600'
              }`}>
                {checked ? '✓' : ''}
              </span>
              {source?.label || id}
            </button>
          )
        })}
      </div>
    </div>
  )
}
