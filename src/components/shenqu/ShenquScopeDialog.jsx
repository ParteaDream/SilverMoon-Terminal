// 编辑已有存档的可选范围
import { useMemo, useState } from 'react'
import { Loader2, SlidersHorizontal, X } from 'lucide-react'
import useOverlay from '../../hooks/useOverlay'
import { normalizeScope, resolveScopeItems } from '../../utils/shenqu.mjs'
import { ShenquButton } from './ShenquShared'
import ShenquScopeEditor from './ShenquScope'

export default function ShenquScopeDialog({
  scope, catalog, appearance, weaponImageMode,
  onClose, onConfirm, onSaveCustomItem, onOpenCustomLibrary,
}) {
  const ov = useOverlay({ open: true, onClose, label: '编辑可选范围', initialFocus: 'auto' })
  const [working, setWorking] = useState(() => normalizeScope(scope))
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const selectedCount = useMemo(() => resolveScopeItems(working, catalog).length, [working, catalog])

  async function submit() {
    if (busy || selectedCount === 0) return
    setBusy(true)
    setError('')
    try {
      const res = await onConfirm(working)
      if (!res?.success) setError(res?.error || '更新范围失败')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div
      ref={ov.overlayRef}
      {...ov.overlayProps}
      className="absolute inset-0 z-[85] flex items-center justify-center bg-black/60 backdrop-blur-sm p-3"
    >
      <button
        type="button"
        aria-label="关闭"
        onClick={onClose}
        className="absolute inset-0 bg-transparent hover:bg-transparent cursor-pointer"
      />
      <div className="relative w-full max-w-[1040px] h-[90%] max-h-[780px] rounded-xl bg-surface-900 border border-white/10 shadow-2xl flex flex-col overflow-hidden">
        <div className="px-4 py-2.5 border-b border-white/10 flex items-center gap-3">
          <SlidersHorizontal className="w-4 h-4 text-primary-300 shrink-0" aria-hidden="true" />
          <div className="min-w-0 flex-1">
            <h3 className="text-sm font-medium text-white">编辑可选范围</h3>
            <p className="text-[10px] text-surface-500 mt-0.5 truncate">
              从范围里移除的物品，会同时从排行板上移出。
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="关闭"
            className="p-1 rounded-md text-surface-500 hover:text-white hover:bg-white/10 transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex-1 min-h-0 flex">
          <ShenquScopeEditor
            scope={working}
            onChange={setWorking}
            catalog={catalog}
            appearance={appearance}
            weaponImageMode={weaponImageMode}
            onSaveCustomItem={onSaveCustomItem}
            onOpenCustomLibrary={onOpenCustomLibrary}
          />
        </div>

        <div className="px-4 py-2.5 border-t border-white/10 flex items-center gap-3">
          <div className="text-[11px] text-surface-400">
            可选区 <span className="text-white tabular-nums">{selectedCount}</span> 件
            {selectedCount === 0 && <span className="text-amber-300 ml-2">至少保留一件物品</span>}
          </div>
          {error && <div className="text-[11px] text-red-300 truncate">{error}</div>}
          <div className="ml-auto flex items-center gap-2">
            <ShenquButton onClick={onClose} disabled={busy}>取消</ShenquButton>
            <ShenquButton variant="primary" onClick={submit} disabled={busy || selectedCount === 0}>
              {busy && <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />}
              {busy ? '应用中…' : '应用范围'}
            </ShenquButton>
          </div>
        </div>
      </div>
    </div>
  )
}
