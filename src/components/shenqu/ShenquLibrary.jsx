// ═════════════════════════════════════════════════════════════════
// ShenquLibrary.jsx — 存档库（打开程序的第一个界面）
//   · 列表视图 / 缩略图视图
//   · 打开、重命名、删除；新建话鉴；全局自定义物品库
// ═════════════════════════════════════════════════════════════════
import { useEffect, useMemo, useRef, useState } from 'react'
import {
  Clock, Grid3X3, LayoutList, Loader2, Pencil, Plus, Search, Sparkles,
  Trash2, ListOrdered, X,
} from 'lucide-react'
import {
  ArchiveCover, ConfirmDialog, EmptyState, NameDialog, ShenquButton, ShenquImageRoot,
  Toast, formatUpdated,
} from './ShenquShared'
import ShenquGlyph, { SHENQU_APP_COLOR } from './ShenquGlyph'

export default function ShenquLibrary({
  archives = [], loading = false, error = '', onRetry,
  onOpen, onNew, onManageCustom, onRename, onDelete,
}) {
  const [view, setView] = useState(() => {
    try {
      return localStorage.getItem('shenqu_library_view') === 'list' ? 'list' : 'grid'
    } catch (_) { return 'grid' }
  })
  const [search, setSearch] = useState('')
  const [renaming, setRenaming] = useState(null)
  const [deleting, setDeleting] = useState(null)
  const [dialogError, setDialogError] = useState('')
  const [busy, setBusy] = useState(false)
  const [toast, setToast] = useState(null)
  const scrollRef = useRef(null)
  const toastTimer = useRef(null)

  useEffect(() => () => {
    if (toastTimer.current) clearTimeout(toastTimer.current)
  }, [])

  function setViewMode(next) {
    setView(next)
    try { localStorage.setItem('shenqu_library_view', next) } catch (_) {}
  }

  function flash(text, type = 'success') {
    if (toastTimer.current) clearTimeout(toastTimer.current)
    setToast({ text, type })
    toastTimer.current = setTimeout(() => setToast(null), 2600)
  }

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase()
    if (!q) return archives
    return archives.filter(a => String(a.name || '').toLowerCase().includes(q))
  }, [archives, search])

  async function handleRename(name) {
    if (!renaming || busy) return
    setBusy(true)
    setDialogError('')
    try {
      const res = await onRename(renaming.id, name)
      if (res?.success) {
        setRenaming(null)
        flash('已重命名')
      } else {
        setDialogError(res?.error || '重命名失败')
      }
    } finally {
      setBusy(false)
    }
  }

  async function handleDelete() {
    if (!deleting || busy) return
    setBusy(true)
    setDialogError('')
    try {
      const res = await onDelete(deleting.id)
      if (res?.success) {
        setDeleting(null)
        flash('存档已删除')
      } else {
        setDialogError(res?.error || '删除失败')
      }
    } finally {
      setBusy(false)
    }
  }

  function openRename(a) {
    setDialogError('')
    setRenaming({ id: a.id, name: a.name })
  }
  function openDelete(a) {
    setDialogError('')
    setDeleting({ id: a.id, name: a.name })
  }

  const archiveCount = archives.length

  return (
    <div className="h-full flex flex-col relative">
      {/* 顶栏 */}
      <div className="shrink-0 px-4 pt-3.5 pb-3 border-b border-white/10 flex flex-wrap items-center gap-3">
        <div className={`w-10 h-10 rounded-xl bg-gradient-to-br ${SHENQU_APP_COLOR} flex items-center justify-center shadow-lg shadow-black/20 shrink-0`}>
          <ShenquGlyph className="text-[26px] text-[#f3dfb3] drop-shadow" />
        </div>
        <div className="min-w-0 flex-1">
          <h1 className="text-base font-semibold text-white leading-tight">神区话鉴</h1>
          <p className="text-[11px] text-surface-500 mt-0.5 truncate">从夯到拉，给一切排个座 · 存档库</p>
        </div>
        <div className="flex items-center gap-2 flex-wrap">
          <ShenquButton variant="ghost" onClick={onManageCustom}>
            <Sparkles className="w-3.5 h-3.5" aria-hidden="true" />自定义物品库
          </ShenquButton>
          <ShenquButton variant="primary" onClick={onNew}>
            <Plus className="w-3.5 h-3.5" aria-hidden="true" />新建话鉴
          </ShenquButton>
        </div>
      </div>

      {/* 工具栏 */}
      <div className="shrink-0 px-4 py-2 border-b border-white/10 flex flex-wrap items-center gap-2">
        <div className="flex items-center gap-2 px-2.5 py-1.5 rounded-lg bg-black/25 border border-white/10 min-w-[180px] flex-1 max-w-[340px]">
          <Search className="w-3.5 h-3.5 text-surface-500 shrink-0" aria-hidden="true" />
          <input
            value={search}
            onChange={e => setSearch(e.target.value)}
            placeholder="搜索存档名称…"
            aria-label="搜索存档名称"
            className="flex-1 min-w-0 bg-transparent text-xs text-surface-200 placeholder-surface-600 outline-none"
          />
          {search && (
            <button
              type="button"
              onClick={() => setSearch('')}
              aria-label="清空搜索"
              className="p-0.5 rounded text-surface-500 hover:text-white hover:bg-white/10 transition-colors"
            >
              <X className="w-3 h-3" />
            </button>
          )}
        </div>
        <span className="text-[10px] text-surface-500 tabular-nums">{archiveCount} 个存档</span>
        <div className="ml-auto flex items-center gap-1 bg-white/5 rounded-lg p-0.5 border border-white/10">
          <button
            type="button"
            onClick={() => setViewMode('grid')}
            aria-label="缩略图视图"
            aria-pressed={view === 'grid'}
            title="缩略图视图"
            className={`p-1.5 rounded-md transition-colors ${view === 'grid' ? 'bg-white/15 text-white' : 'text-surface-500 hover:text-surface-200 hover:bg-white/10'}`}
          >
            <Grid3X3 className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => setViewMode('list')}
            aria-label="列表视图"
            aria-pressed={view === 'list'}
            title="列表视图"
            className={`p-1.5 rounded-md transition-colors ${view === 'list' ? 'bg-white/15 text-white' : 'text-surface-500 hover:text-surface-200 hover:bg-white/10'}`}
          >
            <LayoutList className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* 内容 */}
      <div ref={scrollRef} className="flex-1 min-h-0 overflow-y-auto">
        <ShenquImageRoot rootRef={scrollRef}>
          {loading ? (
            <div className="h-full flex items-center justify-center py-16">
              <div className="text-center">
                <Loader2 className="w-7 h-7 text-surface-500 animate-spin mx-auto mb-3" aria-hidden="true" />
                <div className="text-xs text-surface-500">正在读存档库…</div>
              </div>
            </div>
          ) : error ? (
            <EmptyState
              icon={Clock}
              title="存档库读取失败"
              hint={error}
              action={<ShenquButton variant="primary" onClick={onRetry}>重试</ShenquButton>}
            />
          ) : filtered.length === 0 ? (
            <EmptyState
              icon={ListOrdered}
              title={archives.length === 0 ? '还没有任何话鉴' : '没有匹配的存档'}
              hint={archives.length === 0
                ? '新建一个话鉴：先选好可选物品的范围，再把它们拖进夯、顶级、人上人、NPC、拉完了五档里。'
                : '换个关键词试试，或者新建一个话鉴。'}
              action={archives.length === 0
                ? <ShenquButton variant="primary" onClick={onNew}><Plus className="w-3.5 h-3.5" aria-hidden="true" />新建第一个话鉴</ShenquButton>
                : null}
            />
          ) : view === 'grid' ? (
            <div
              className="grid gap-3 p-4"
              style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(236px, 1fr))' }}
            >
              {filtered.map(a => (
                <div key={a.id} data-shenqu-archive-id={a.id} className="group relative rounded-xl border border-white/10 bg-white/5 hover:bg-white/10 hover:border-white/20 transition-colors overflow-hidden">
                  <button
                    type="button"
                    onClick={() => onOpen(a.id)}
                    className="w-full text-left focus:outline-none focus:ring-2 focus:ring-primary-400/60 rounded-xl"
                    title={`打开 ${a.name}`}
                  >
                    <div className="h-[104px] bg-gradient-to-br from-surface-800/90 to-surface-900 border-b border-white/10">
                      <ArchiveCover cover={a.cover} className="h-full" />
                    </div>
                    <div className="p-2.5">
                      <div className="text-xs font-medium text-white truncate">{a.name}</div>
                      <div className="mt-0.5 text-[10px] text-surface-500 flex items-center gap-1.5">
                        <span className="tabular-nums">{a.cover?.total != null ? `${a.cover.total} 件` : '—'}</span>
                        {a.cover?.gapTotal > 0 && (
                          <span className="text-amber-300/70 tabular-nums">档间 {a.cover.gapTotal}</span>
                        )}
                        <span className="text-surface-600">·</span>
                        <span className="truncate">更新于 {formatUpdated(a.updatedAt)}</span>
                      </div>
                    </div>
                  </button>
                  <div className="absolute top-2 right-2 flex items-center gap-1 opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 transition-opacity">
                    <button
                      type="button"
                      onClick={() => openRename(a)}
                      aria-label={`重命名 ${a.name}`}
                      title="重命名"
                      className="p-1.5 rounded-md bg-black/50 text-surface-300 hover:text-white hover:bg-black/70 transition-colors"
                    >
                      <Pencil className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => openDelete(a)}
                      aria-label={`删除 ${a.name}`}
                      title="删除存档"
                      className="p-1.5 rounded-md bg-black/50 text-red-300 hover:text-red-200 hover:bg-red-600/70 transition-colors"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <div className="p-3 space-y-1.5">
              {filtered.map(a => (
                <div key={a.id} data-shenqu-archive-id={a.id} className="group flex items-center gap-3 p-2 rounded-lg border border-white/10 bg-white/5 hover:bg-white/10 transition-colors">
                  <button
                    type="button"
                    onClick={() => onOpen(a.id)}
                    className="flex items-center gap-3 flex-1 min-w-0 text-left focus:outline-none focus:ring-2 focus:ring-primary-400/60 rounded-md"
                    title={`打开 ${a.name}`}
                  >
                    <div className="w-14 h-10 rounded-md overflow-hidden border border-white/10 bg-surface-900 shrink-0">
                      <ArchiveCover cover={a.cover} compact className="h-full" />
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="text-xs text-white truncate">{a.name}</div>
                      <div className="text-[10px] text-surface-500 truncate">
                        {a.cover?.total != null ? `${a.cover.total} 件物品` : '尚未排行'}
                        {a.cover?.gapTotal > 0 ? `（档间 ${a.cover.gapTotal}）` : ''} · 更新于 {formatUpdated(a.updatedAt)}
                      </div>
                    </div>
                  </button>
                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      onClick={() => openRename(a)}
                      aria-label={`重命名 ${a.name}`}
                      title="重命名"
                      className="p-1.5 rounded-md text-surface-400 hover:text-white hover:bg-white/10 transition-colors"
                    >
                      <Pencil className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => openDelete(a)}
                      aria-label={`删除 ${a.name}`}
                      title="删除存档"
                      className="p-1.5 rounded-md text-red-400/80 hover:text-red-300 hover:bg-red-500/10 transition-colors"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </ShenquImageRoot>
      </div>

      {renaming && (
        <NameDialog
          open
          title="重命名话鉴"
          label="话鉴名称"
          initial={renaming.name}
          placeholder="给这个话鉴起个名字"
          confirmLabel="保存"
          busy={busy}
          error={dialogError}
          onCancel={() => { if (!busy) { setRenaming(null); setDialogError('') } }}
          onConfirm={handleRename}
        />
      )}

      {deleting && (
        <ConfirmDialog
          open
          title="删除话鉴"
          message={`确定删除「${deleting.name}」吗？\n\n该存档的排行与外观选择都会一并删除，无法恢复。`}
          confirmLabel="删除"
          danger
          busy={busy}
          error={dialogError}
          onCancel={() => { if (!busy) { setDeleting(null); setDialogError('') } }}
          onConfirm={handleDelete}
        />
      )}

      <Toast toast={toast} />
    </div>
  )
}
