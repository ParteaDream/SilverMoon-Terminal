// ═════════════════════════════════════════════════════════════════
// ShenquHuajian.jsx — 神区话鉴入口
//   打开程序永远先进入存档库；新建 / 打开后才进入排行编辑器。
//   存档落 user.db；自定义物品图片落 user_images。
// ═════════════════════════════════════════════════════════════════
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Loader2, ListOrdered, RefreshCw } from 'lucide-react'
import { useDb } from '../../context/DbContext'
import {
  buildCover, createEmptyBoard, normalizeArchiveData, reconcileBoard, resolveScopeKeys,
} from '../../utils/shenqu.mjs'
import { replaceCatalogSection } from '../../utils/shenquCatalog.mjs'
import {
  listArchives as apiListArchives, loadArchive as apiLoadArchive,
  saveArchive as apiSaveArchive, removeArchive as apiRemoveArchive,
  renameArchive as apiRenameArchive, listCustomItems as apiListCustomItems,
  saveCustomItem as apiSaveCustomItem, removeCustomItem as apiRemoveCustomItem,
  loadShenquCatalog, buildCustomSectionItems,
} from './shenquRepo'
import { ShenquButton, Toast } from './ShenquShared'
import ShenquLibrary from './ShenquLibrary'
import ShenquEditor from './ShenquEditor'
import ShenquCreateDialog from './ShenquCreate'
import { ShenquCustomLibraryDialog } from './ShenquCustom'

function uid(prefix = 'shenqu') {
  try {
    if (typeof crypto !== 'undefined' && crypto.randomUUID) return `${prefix}_${crypto.randomUUID()}`
  } catch (_) {}
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 9)}`
}

function suggestName(archives) {
  const base = '未命名话鉴'
  const names = new Set((archives || []).map(a => a.name))
  if (!names.has(base)) return base
  let i = 2
  while (names.has(`${base} ${i}`)) i++
  return `${base} ${i}`
}

export default function ShenquHuajian() {
  const { query } = useDb()
  const [view, setView] = useState('library')
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [archives, setArchives] = useState([])
  const [baseCatalog, setBaseCatalog] = useState(null)
  const [customRows, setCustomRows] = useState([])
  const [archive, setArchive] = useState(null)
  const [createOpen, setCreateOpen] = useState(false)
  const [customLibraryOpen, setCustomLibraryOpen] = useState(false)
  const [toast, setToast] = useState(null)

  const mountedRef = useRef(true)
  const loadSeqRef = useRef(0)
  const toastTimerRef = useRef(null)

  const catalog = useMemo(() => {
    if (!baseCatalog) return null
    return replaceCatalogSection(baseCatalog, 'custom', buildCustomSectionItems(customRows))
  }, [baseCatalog, customRows])

  const showToast = useCallback((text, type = 'success') => {
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current)
    setToast({ text, type })
    toastTimerRef.current = setTimeout(() => setToast(null), 3000)
  }, [])

  const loadAll = useCallback(async () => {
    const seq = ++loadSeqRef.current
    setLoading(true)
    setError('')
    try {
      if (!window.electronAPI) throw new Error('请在桌面客户端中使用「神区话鉴」')
      const [cat, archRes, customRes] = await Promise.all([
        loadShenquCatalog(query),
        apiListArchives(),
        apiListCustomItems(),
      ])
      if (seq !== loadSeqRef.current || !mountedRef.current) return
      setBaseCatalog(cat)
      setArchives(archRes.success ? archRes.archives : [])
      if (!archRes.success) setError(archRes.error || '存档库读取失败')
      setCustomRows(customRes.success ? customRes.items : [])
      if (!customRes.success) console.warn('[shenqu] custom items:', customRes.error)
    } catch (e) {
      if (seq === loadSeqRef.current && mountedRef.current) setError(e?.message || '读取失败')
    } finally {
      if (seq === loadSeqRef.current && mountedRef.current) setLoading(false)
    }
  }, [query])

  useEffect(() => {
    mountedRef.current = true
    loadAll()
    return () => {
      mountedRef.current = false
      if (toastTimerRef.current) clearTimeout(toastTimerRef.current)
    }
  }, [loadAll])

  const reloadArchives = useCallback(async () => {
    const res = await apiListArchives()
    if (res.success) setArchives(res.archives)
    return res
  }, [])

  const reloadCustomRows = useCallback(async () => {
    const res = await apiListCustomItems()
    if (res.success) setCustomRows(res.items)
    return res
  }, [])

  async function handleOpenArchive(id) {
    if (!catalog) {
      showToast('物品目录还在读取，请稍候', 'error')
      return
    }
    const res = await apiLoadArchive(id)
    if (!res.success) {
      showToast(res.error || '无法打开存档', 'error')
      return
    }
    let data = normalizeArchiveData(res.archive.data)
    const allowed = new Set(resolveScopeKeys(data.scope, catalog))
    const { board, removed } = reconcileBoard(data.board, allowed)
    const appearance = {}
    for (const [key, value] of Object.entries(data.appearance || {})) {
      if (allowed.has(key)) appearance[key] = value
    }
    data = { ...data, board, appearance }
    if (removed > 0) showToast(`有 ${removed} 件物品已不在范围内，已从排行板移出`, 'error')
    setArchive({ ...res.archive, data })
    setView('editor')
  }

  async function handleCreate({ name, scope }) {
    if (!catalog) return { success: false, error: '物品目录尚未就绪' }
    const id = uid('shenqu')
    const data = normalizeArchiveData({
      layout: 'vertical',
      scope,
      board: createEmptyBoard(),
      appearance: {},
      weaponImageMode: 'equip',
    })
    const cover = buildCover(data.board, catalog.byKey, data.appearance, data.weaponImageMode, data.layout)
    const res = await apiSaveArchive({ id, name, data, cover })
    if (!res.success) return res
    setCreateOpen(false)
    await reloadArchives()
    setArchive({ id, name, data, cover, createdAt: null, updatedAt: null })
    setView('editor')
    return { success: true }
  }

  async function handleRenameArchive(id, name) {
    const res = await apiRenameArchive(id, name)
    if (res.success) {
      await reloadArchives()
      if (archive?.id === id) setArchive(prev => (prev ? { ...prev, name } : prev))
    }
    return res
  }

  async function handleDeleteArchive(id) {
    const res = await apiRemoveArchive(id)
    if (res.success) {
      await reloadArchives()
      if (archive?.id === id) { setArchive(null); setView('library') }
    }
    return res
  }

  async function handleBackToLibrary() {
    setArchive(null)
    setView('library')
    await reloadArchives()
  }

  async function handleSaveCustomItem(payload) {
    const res = await apiSaveCustomItem(payload)
    if (res?.success) await reloadCustomRows()
    return res
  }

  async function handleDeleteCustomItem(id) {
    const res = await apiRemoveCustomItem(id)
    if (res?.success) await reloadCustomRows()
    return res
  }

  function handleNew() {
    if (!catalog) {
      showToast('物品目录还在读取，请稍候', 'error')
      return
    }
    setCreateOpen(true)
  }

  if (loading) {
    return (
      <div className="h-full flex items-center justify-center bg-surface-900">
        <div className="text-center">
          <Loader2 className="w-8 h-8 text-surface-500 animate-spin mx-auto mb-3" aria-hidden="true" />
          <div className="text-xs text-surface-400">正在载入话鉴…</div>
          <div className="text-[10px] text-surface-600 mt-1">读取角色 / 武器 / 圣遗物 / 背包 / 书籍 / 食物 / 幽境危战 / 数据 / 站点</div>
        </div>
      </div>
    )
  }

  if (error) {
    return (
      <div className="h-full flex items-center justify-center bg-surface-900 p-6">
        <div className="text-center max-w-[420px]">
          <ListOrdered className="w-10 h-10 text-surface-500 mx-auto mb-3" aria-hidden="true" />
          <div className="text-sm text-white">神区话鉴载入失败</div>
          <div className="text-[11px] text-surface-500 mt-1.5 leading-relaxed">{error}</div>
          <ShenquButton variant="primary" className="mt-4" onClick={loadAll}>
            <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />重试
          </ShenquButton>
        </div>
      </div>
    )
  }

  return (
    <div className="h-full relative overflow-hidden bg-surface-900">
      {view === 'library' ? (
        <ShenquLibrary
          archives={archives}
          loading={false}
          error=""
          onRetry={loadAll}
          onOpen={handleOpenArchive}
          onNew={handleNew}
          onManageCustom={() => setCustomLibraryOpen(true)}
          onRename={handleRenameArchive}
          onDelete={handleDeleteArchive}
        />
      ) : archive ? (
        <ShenquEditor
          key={archive.id}
          archive={archive}
          catalog={catalog}
          onBack={handleBackToLibrary}
          onSaveCustomItem={handleSaveCustomItem}
          onOpenCustomLibrary={() => setCustomLibraryOpen(true)}
        />
      ) : null}

      {createOpen && (
        <ShenquCreateDialog
          catalog={catalog}
          suggestedName={suggestName(archives)}
          onClose={() => setCreateOpen(false)}
          onCreate={handleCreate}
          onSaveCustomItem={handleSaveCustomItem}
          onOpenCustomLibrary={() => setCustomLibraryOpen(true)}
        />
      )}

      {customLibraryOpen && (
        <ShenquCustomLibraryDialog
          items={customRows}
          onClose={() => setCustomLibraryOpen(false)}
          onSave={handleSaveCustomItem}
          onDelete={handleDeleteCustomItem}
        />
      )}

      <Toast toast={toast} />
    </div>
  )
}
