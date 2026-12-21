// ═════════════════════════════════════════════════════════════════
// ShenquCustom.jsx — 自定义物品（全局库）
//   · 名称 + 可选图片；图片导入 user_images，元数据落 user.db
//   · 新建/编辑弹窗、全局库列表弹窗；供存档库与范围选择器复用
// ═════════════════════════════════════════════════════════════════
import { useCallback, useEffect, useRef, useState } from 'react'
import {
  ImagePlus, Loader2, Pencil, Plus, Sparkles, Trash2, Upload, X,
} from 'lucide-react'
import useOverlay from '../../hooks/useOverlay'
import {
  ConfirmDialog, EmptyState, ItemFallback, ShenquButton, ShenquImage,
  formatUpdated as fmt, invalidateUserImageCache,
} from './ShenquShared'

// ── 新建 / 编辑单个自定义物品 ───────────────────────────────────
export function ShenquCustomItemDialog({ item = null, onClose, onSubmit }) {
  const isEdit = !!item
  const ov = useOverlay({ open: true, onClose, label: isEdit ? '编辑自定义物品' : '添加自定义物品' })
  const [name, setName] = useState(item?.name || '')
  const [image, setImage] = useState(item?.image || null)
  const [busy, setBusy] = useState(false)
  const [importing, setImporting] = useState(false)
  const [error, setError] = useState('')
  const aliveRef = useRef(true)

  useEffect(() => () => { aliveRef.current = false }, [])

  const pickImage = useCallback(async () => {
    if (importing) return
    setImporting(true)
    setError('')
    try {
      const res = await window.electronAPI?.importUserImage?.()
      if (!aliveRef.current) return
      if (res?.filename) {
        invalidateUserImageCache()
        setImage(res.filename)
      } else if (res?.error) {
        setError(res.error)
      }
    } finally {
      if (aliveRef.current) setImporting(false)
    }
  }, [importing])

  const handleDrop = useCallback(async (e) => {
    e.preventDefault()
    e.stopPropagation()
    if (importing) return
    const file = e.dataTransfer?.files?.[0]
    const srcPath = file?.path || e.dataTransfer?.getData('text/plain') || ''
    if (!srcPath) return
    setImporting(true)
    setError('')
    try {
      const res = await window.electronAPI?.importUserImageFile?.(srcPath)
      if (!aliveRef.current) return
      if (res?.filename) {
        invalidateUserImageCache()
        setImage(res.filename)
      } else if (res?.error) {
        setError(res.error)
      }
    } finally {
      if (aliveRef.current) setImporting(false)
    }
  }, [importing])

  async function submit() {
    const clean = name.trim()
    if (!clean || busy) return
    setBusy(true)
    setError('')
    try {
      const res = await onSubmit({ id: item?.id, name: clean, image })
      if (!res?.success) {
        setError(res?.error || '保存失败')
        return
      }
      onClose()
    } finally {
      if (aliveRef.current) setBusy(false)
    }
  }

  return (
    <div
      ref={ov.overlayRef}
      {...ov.overlayProps}
      className="absolute inset-0 z-[100] flex items-center justify-center bg-black/60 backdrop-blur-sm p-4"
    >
      <button
        type="button"
        aria-label="关闭"
        onClick={onClose}
        className="absolute inset-0 bg-transparent hover:bg-transparent cursor-default"
      />
      <div className="relative w-full max-w-[480px] rounded-xl bg-surface-900 border border-white/10 shadow-2xl overflow-hidden">
        <div className="px-4 py-2.5 border-b border-white/10 flex items-center justify-between">
          <h3 className="text-sm font-medium text-white flex items-center gap-2">
            <Sparkles className="w-4 h-4 text-primary-300" aria-hidden="true" />
            {isEdit ? '编辑自定义物品' : '添加自定义物品'}
          </h3>
          <button
            type="button"
            onClick={onClose}
            aria-label="关闭"
            className="p-1 rounded-md text-surface-500 hover:text-white hover:bg-white/10 transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
        <div className="p-4 space-y-3.5">
          <label className="block">
            <span className="text-[11px] text-surface-400">物品名称</span>
            <input
              value={name}
              onChange={e => setName(e.target.value)}
              placeholder="例如：提瓦特煎蛋"
              maxLength={60}
              autoFocus
              className="mt-1 w-full px-2.5 py-1.5 text-xs rounded-lg bg-black/30 border border-white/10 text-white
                placeholder-surface-600 focus:outline-none focus:ring-2 focus:ring-primary-400/60"
            />
          </label>

          <div>
            <div className="text-[11px] text-surface-400 mb-1">图片（可留空）</div>
            <div className="flex items-center gap-3">
              <div className="w-20 h-20 rounded-lg overflow-hidden border border-white/10 bg-black/25 shrink-0">
                <ShenquImage
                  file={image}
                  kind="user"
                  maxWidth={160}
                  className="w-full h-full p-1.5"
                  fallback={<ItemFallback item={{ name: name || '?', section: 'custom', key: item?.id || 'new' }} />}
                />
              </div>
              <div className="flex-1 min-w-0 space-y-1.5">
                <div
                  onDragOver={(e) => { e.preventDefault(); e.stopPropagation() }}
                  onDrop={handleDrop}
                  className="rounded-lg border border-dashed border-white/15 bg-white/5 px-3 py-2 text-[11px] text-surface-400 leading-relaxed"
                >
                  把图片拖到这里，或
                  <button
                    type="button"
                    onClick={pickImage}
                    disabled={importing}
                    className="ml-1 inline-flex items-center gap-1 text-primary-300 hover:text-primary-200 hover:bg-white/10 rounded px-1 py-0.5 transition-colors disabled:opacity-50"
                  >
                    {importing ? <Loader2 className="w-3 h-3 animate-spin" aria-hidden="true" /> : <Upload className="w-3 h-3" aria-hidden="true" />}
                    选择文件
                  </button>
                </div>
                <div className="flex items-center gap-2">
                  <span className="text-[10px] text-surface-500">保存到 user_images；不导入图片则显示文字卡</span>
                  {image && (
                    <ShenquButton size="sm" variant="ghost" onClick={() => setImage(null)} className="text-surface-400">
                      <X className="w-3 h-3" aria-hidden="true" />移除
                    </ShenquButton>
                  )}
                </div>
              </div>
            </div>
          </div>

          {error && (
            <div className="rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-[11px] text-red-300">
              {error}
            </div>
          )}

          <div className="flex items-center justify-end gap-2 pt-1">
            <ShenquButton onClick={onClose} disabled={busy}>取消</ShenquButton>
            <ShenquButton variant="primary" onClick={submit} disabled={!name.trim() || busy}>
              {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" /> : <ImagePlus className="w-3.5 h-3.5" aria-hidden="true" />}
              {busy ? '保存中…' : (isEdit ? '保存修改' : '加入全局库')}
            </ShenquButton>
          </div>
        </div>
      </div>
    </div>
  )
}

// ── 全局自定义物品库 ────────────────────────────────────────────
export function ShenquCustomLibraryDialog({
  items = [], onClose, onSave, onDelete, onCreated,
}) {
  const ov = useOverlay({ open: true, onClose, label: '自定义物品库' })
  const [editing, setEditing] = useState(null) // { item } | { item: null }
  const [deleting, setDeleting] = useState(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  async function handleSave(payload) {
    setError('')
    const res = await onSave(payload)
    if (res?.success) {
      setEditing(null)
      if (!payload.id && onCreated) onCreated(res.item)
    }
    return res
  }

  async function handleDelete() {
    if (!deleting || busy) return
    setBusy(true)
    setError('')
    try {
      const res = await onDelete(deleting.id)
      if (res?.success) setDeleting(null)
      else setError(res?.error || '删除失败')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div
      ref={ov.overlayRef}
      {...ov.overlayProps}
      className="absolute inset-0 z-[95] flex items-center justify-center bg-black/60 backdrop-blur-sm p-4"
    >
      <button
        type="button"
        aria-label="关闭"
        onClick={onClose}
        className="absolute inset-0 bg-transparent hover:bg-transparent cursor-default"
      />
      <div className="relative w-full max-w-[680px] h-[78%] max-h-[560px] rounded-xl bg-surface-900 border border-white/10 shadow-2xl flex flex-col overflow-hidden">
        <div className="px-4 py-2.5 border-b border-white/10 flex items-center justify-between gap-3">
          <div className="min-w-0">
            <h3 className="text-sm font-medium text-white flex items-center gap-2">
              <Sparkles className="w-4 h-4 text-primary-300" aria-hidden="true" />
              自定义物品库
            </h3>
            <p className="text-[10px] text-surface-500 mt-0.5 truncate">
              全局共享：之后创建任何话鉴都能直接选用；图片保存在 user_images，数据保存在 user.db
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <ShenquButton variant="primary" size="sm" onClick={() => setEditing({ item: null })}>
              <Plus className="w-3.5 h-3.5" aria-hidden="true" />添加物品
            </ShenquButton>
            <button
              type="button"
              onClick={onClose}
              aria-label="关闭"
              className="p-1 rounded-md text-surface-500 hover:text-white hover:bg-white/10 transition-colors"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {error && (
          <div className="mx-4 mt-3 rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-[11px] text-red-300">
            {error}
          </div>
        )}

        <div className="flex-1 overflow-y-auto p-3">
          {items.length === 0 ? (
            <EmptyState
              icon={Sparkles}
              title="全局库还是空的"
              hint="添加数据库里没有的物品：填一个名称，图片可以导入也可以留空。加入后会被所有话鉴共享。"
              action={<ShenquButton variant="primary" onClick={() => setEditing({ item: null })}><Plus className="w-3.5 h-3.5" aria-hidden="true" />添加第一个物品</ShenquButton>}
            />
          ) : (
            <div className="space-y-1.5">
              {items.map(it => (
                <div key={it.id} className="flex items-center gap-3 px-2.5 py-2 rounded-lg border border-white/10 bg-white/5">
                  <ShenquImage
                    file={it.image}
                    kind="user"
                    maxWidth={128}
                    className="w-10 h-10 rounded-md border border-white/10 bg-black/25 p-0.5 shrink-0"
                    fallback={<ItemFallback item={{ name: it.name, section: 'custom', key: it.id }} compact />}
                  />
                  <div className="min-w-0 flex-1">
                    <div className="text-xs text-white/90 truncate">{it.name}</div>
                    <div className="text-[10px] text-white/40 truncate">
                      {it.image ? it.image : '无图片 · 文字卡'} · 收录于 {fmt(it.createdAt)}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setEditing({ item: it })}
                    aria-label={`编辑 ${it.name}`}
                    title="编辑名称 / 图片"
                    className="p-1.5 rounded-md text-surface-400 hover:text-white hover:bg-white/10 transition-colors"
                  >
                    <Pencil className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setDeleting(it)}
                    aria-label={`删除 ${it.name}`}
                    title="从全局库删除"
                    className="p-1.5 rounded-md text-red-400/80 hover:text-red-300 hover:bg-red-500/10 transition-colors"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
        <div className="px-4 py-2 border-t border-white/10 text-[10px] text-surface-500">
          共 {items.length} 件自定义物品。删除后，引用它的存档里也会随之消失；图片文件不会被自动删除。
        </div>
      </div>

      {editing && (
        <ShenquCustomItemDialog
          item={editing.item}
          onClose={() => setEditing(null)}
          onSubmit={handleSave}
        />
      )}

      <ConfirmDialog
        open={!!deleting}
        title="从全局库删除"
        message={deleting ? `确定删除「${deleting.name}」吗？\n\n引用它的存档里，这件物品会从可选区与排行板上消失。图片文件不会自动删除。` : ''}
        confirmLabel="删除"
        danger
        busy={busy}
        error={error}
        onCancel={() => setDeleting(null)}
        onConfirm={handleDelete}
      />
    </div>
  )
}
