import { Maximize2 } from 'lucide-react'

/**
 * 角色详情里「展开语音」的入口：现在改为召唤游逸奇缘，而不是旧的全屏语音页。
 */
export function VoiceExpandButton({ onClick, count }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label="在游逸奇缘中展开角色语音"
      title="在游逸奇缘中展开角色语音"
      className="inline-flex items-center gap-1 rounded-full border border-surface-700 bg-surface-800/60 px-2.5 py-1 text-[10px] text-surface-400 transition-colors hover:border-primary-500/40 hover:text-primary-300"
    >
      <Maximize2 className="h-3 w-3" aria-hidden="true" />
      展开
      {count > 0 && <span className="text-[9px] opacity-60">{count}</span>}
    </button>
  )
}
