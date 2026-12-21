// 新建话鉴：名称 + 可选范围
import { useMemo, useState } from 'react'
import { Loader2, Sparkles, X } from 'lucide-react'
import useOverlay from '../../hooks/useOverlay'
import { createDefaultScope, resolveScopeItems } from '../../utils/shenqu.mjs'
import { ShenquButton } from './ShenquShared'
import ShenquScopeEditor from './ShenquScope'

export default function ShenquCreateDialog({
  catalog, suggestedName = '未命名话鉴', onClose, onCreate,
  onSaveCustomItem, onOpenCustomLibrary,
}) {
  const ov = useOverlay({ open: true, onClose, label: '新建话鉴', initialFocus: 'auto' })
  const [name, setName] = useState(suggestedName)
  const [scope, setScope] = useState(() => createDefaultScope())
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const selectedCount = useMemo(() => resolveScopeItems(scope, catalog).length, [scope, catalog])
  const canCreate = !!name.trim() && selectedCount > 0 && !busy

  async function submit() {
    if (!canCreate) return
    setBusy(true)
    setError('')
    try {
      const res = await onCreate({ name: name.trim(), scope })
      if (!res?.success) setError(res?.error || '创建失败')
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
        className="absolute inset-0 bg-transparent hover:bg-transparent cursor-default"
      />
      <div className="relative w-full max-w-[1040px] h-[90%] max-h-[780px] rounded-xl bg-surface-900 border border-white/10 shadow-2xl flex flex-col overflow-hidden">
        <div className="px-4 py-2.5 border-b border-white/10 flex items-center gap-3">
          <Sparkles className="w-4 h-4 text-primary-300 shrink-0" aria-hidden="true" />
          <div className="min-w-0 flex-1">
            <h3 className="text-sm font-medium text-white">新建话鉴</h3>
            <p className="text-[10px] text-surface-500 mt-0.5 truncate">
              选好可选范围后就能开始拖排行；范围之后还能随时改。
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

        <div className="px-4 py-3 border-b border-white/10 flex items-center gap-3">
          <label className="flex items-center gap-2 min-w-0 flex-1">
            <span className="text-[11px] text-surface-400 shrink-0">名称</span>
            <input
              value={name}
              onChange={e => setName(e.target.value)}
              onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); submit() } }}
              maxLength={60}
              autoFocus
              placeholder="给这个话鉴起个名字"
              className="flex-1 min-w-0 px-2.5 py-1.5 text-xs rounded-lg bg-black/30 border border-white/10 text-white
                placeholder-surface-600 focus:outline-none focus:ring-2 focus:ring-primary-400/60"
            />
          </label>
          <span className="text-[10px] text-surface-500 shrink-0">默认勾选「角色」，其余手动勾选</span>
        </div>

        <div className="flex-1 min-h-0 flex">
          <ShenquScopeEditor
            scope={scope}
            onChange={setScope}
            catalog={catalog}
            onSaveCustomItem={onSaveCustomItem}
            onOpenCustomLibrary={onOpenCustomLibrary}
          />
        </div>

        <div className="px-4 py-2.5 border-t border-white/10 flex items-center gap-3">
          <div className="text-[11px] text-surface-400">
            可选区 <span className="text-white tabular-nums">{selectedCount}</span> 件
            {selectedCount === 0 && <span className="text-amber-300 ml-2">至少选择一件物品</span>}
          </div>
          {error && <div className="text-[11px] text-red-300 truncate">{error}</div>}
          <div className="ml-auto flex items-center gap-2">
            <ShenquButton onClick={onClose} disabled={busy}>取消</ShenquButton>
            <ShenquButton variant="primary" onClick={submit} disabled={!canCreate}>
              {busy && <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />}
              {busy ? '创建中…' : '创建并进入'}
            </ShenquButton>
          </div>
        </div>
      </div>
    </div>
  )
}
