import { useState } from 'react'
import { X, User, Loader2, Check, AlertTriangle } from 'lucide-react'
import useOverlay from '../../hooks/useOverlay'

/**
 * 「填入账号数据」弹窗（仅角色）：列出世界树已登录账号，选中后回填等级与技能等级
 */
export default function AccountPicker({ open, onClose, onPick, onRefresh, accounts, loading, filling, notice, mode = 'progress' }) {
  const ov = useOverlay({ open, onClose, label: mode === 'materials' ? '选择账号填入已有材料' : '选择世界树账号' })
  const [refreshing, setRefreshing] = useState(false)

  if (!open) return null

  const handleRefresh = async () => {
    setRefreshing(true)
    try { await onRefresh?.() } finally { setRefreshing(false) }
  }

  return (
    <div
      ref={ov.overlayRef}
      {...ov.overlayProps}
      className="absolute inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-sm"
    >
      <div className="w-72 max-h-96 flex flex-col rounded-xl bg-surface-900 border border-white/10 shadow-2xl animate-scale-in">
        <div className="flex items-center justify-between px-3 py-2.5 border-b border-white/5 shrink-0">
          <span className="text-xs font-medium text-surface-300">{ov.overlayProps['aria-label'] || '选择世界树账号'}</span>
          <div className="flex items-center gap-1">
            <button type="button" onClick={handleRefresh} disabled={loading || refreshing}
              className="p-1 rounded-lg hover:bg-white/10 text-surface-500 hover:text-white transition-colors disabled:opacity-50"
              title="重新读取账号列表" aria-label="重新读取账号列表">
              <Loader2 className={`w-3.5 h-3.5 ${(loading || refreshing) ? 'animate-spin' : ''}`} />
            </button>
            <button type="button" onClick={onClose}
              className="p-1 rounded-lg hover:bg-white/10 text-surface-500 hover:text-white transition-colors"
              aria-label="关闭">
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
        <div className="flex-1 overflow-auto p-2 space-y-1">
          {loading ? (
            <div className="flex items-center justify-center gap-2 py-8 text-surface-500">
              <Loader2 className="w-4 h-4 animate-spin" />
              <span className="text-[11px]">加载中…</span>
            </div>
          ) : accounts.length === 0 ? (
            <div className="py-8 px-4 text-center space-y-1">
              <p className="text-[11px] text-surface-500">暂无世界树账号</p>
              <p className="text-[10px] text-surface-600">请先在「终端 → 世界树」登录并爬取数据</p>
            </div>
          ) : (
            accounts.map(acc => (
              <button
                key={acc.uid}
                type="button"
                onClick={() => onPick?.(acc.uid)}
                disabled={filling !== null}
                className="w-full flex items-center gap-2.5 px-2.5 py-2 rounded-lg hover:bg-white/5 transition-colors text-left disabled:opacity-60"
              >
                <div className="w-8 h-8 rounded-full bg-gradient-to-br from-green-500/20 to-emerald-700/20 border border-green-500/30 flex items-center justify-center shrink-0">
                  <span className="text-sm font-bold text-green-400">{(acc.nickname || '?')[0]}</span>
                </div>
                <div className="flex-1 min-w-0">
                  <p className="text-[11px] font-medium text-surface-200 truncate">{acc.nickname || '旅行者'}</p>
                  <p className="text-[9px] text-surface-500">UID {acc.uid}</p>
                </div>
                {filling === acc.uid ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin text-primary-400 shrink-0" />
                ) : (
                  <span className="text-[9px] px-1.5 py-0.5 rounded bg-amber-500/10 text-amber-400 shrink-0">{acc.level != null ? `Lv.${acc.level}` : 'GOOD'}</span>
                )}
              </button>
            ))
          )}
        </div>
        <div className="px-3 py-2 border-t border-white/5 shrink-0 space-y-1">
          <p className="text-[10px] text-surface-500 flex items-start gap-1">
            <User className="w-3 h-3 shrink-0 mt-[1px]" />
            {mode === 'materials'
              ? '从该账号的 GOOD 快照读取材料数量，填入「已有」；不会改动进度条。摩拉不在游戏物品包里，快照缺摩拉时保留原值。'
              : '填入的是「当前练度」——会成为进度条的起点；终点保持不变。'}
          </p>
          {notice && (
            <p className={`text-[10px] flex items-center gap-1 ${
              notice.type === 'error' ? 'text-red-400' : notice.type === 'warn' ? 'text-amber-400' : 'text-green-400'
            }`}>
              {notice.type === 'error' ? <X className="w-3 h-3" />
                : notice.type === 'warn' ? <AlertTriangle className="w-3 h-3" />
                  : <Check className="w-3 h-3" />}
              {notice.text}
            </p>
          )}
        </div>
      </div>
    </div>
  )
}
