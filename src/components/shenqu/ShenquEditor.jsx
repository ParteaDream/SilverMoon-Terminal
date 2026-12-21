// ═════════════════════════════════════════════════════════════════
// ShenquEditor.jsx — 单个话鉴的排行编辑器
//   · 顶栏：返回存档库 / 重命名 / 自动保存状态 / 纵横切换 / 编辑范围
//   · 左侧可选区 + 右侧排行板；拖拽智能吸附、右键外观、自动落库
// ═════════════════════════════════════════════════════════════════
import { useCallback, useEffect, useRef, useState } from 'react'
import {
  AlertTriangle, ArrowDown, ArrowLeft, ArrowUp, Columns3, Loader2,
  Pencil, Plus, Rows3, Share2, SlidersHorizontal, Undo2,
} from 'lucide-react'
import {
  addBoardItem, buildCover, computeInsertionIndex, countBoardItems, findBoardLocation,
  flattenBoard, flowAxis, moveBoardItem, nextContainerId, normalizeArchiveData,
  reconcileBoard, removeBoardItem, resolveScopeItems, resolveScopeKeys,
  CONTAINER_SEQUENCE, TIER_BY_ID, GAP_BY_ID,
} from '../../utils/shenqu.mjs'
import {
  Menu, NameDialog, ShenquButton, ShenquImageRoot, Toast, buildAppearanceMenuItems,
} from './ShenquShared'
import { saveArchive } from './shenquRepo'
import { renderShenquShare, shenquShareFileName } from './shenquShare'
import { useDb } from '../../context/DbContext'
import ShenquBoard from './ShenquBoard'
import ShenquPool from './ShenquPool'
import ShenquScopeDialog from './ShenquScopeDialog'
import ShenquGlyph, { SHENQU_APP_COLOR } from './ShenquGlyph'

function timeLabel(date = new Date()) {
  try {
    return date.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })
  } catch (_) { return '' }
}

export default function ShenquEditor({
  archive, catalog, onBack, onSaveCustomItem, onOpenCustomLibrary,
}) {
  const { readImage } = useDb()
  const [data, setData] = useState(() => normalizeArchiveData(archive.data))
  const [name, setName] = useState(archive.name)
  const [saveState, setSaveState] = useState('saved')
  const [saveError, setSaveError] = useState('')
  const [savedLabel, setSavedLabel] = useState(() => {
    const s = String(archive.updatedAt || '')
    return s.length >= 16 ? s.slice(11, 16) : ''
  })
  const [poolCollapsed, setPoolCollapsed] = useState(() => {
    try { return localStorage.getItem('shenqu_pool_collapsed') === '1' } catch (_) { return false }
  })
  const [scopeOpen, setScopeOpen] = useState(false)
  const [renameOpen, setRenameOpen] = useState(false)
  const [renameBusy, setRenameBusy] = useState(false)
  const [renameError, setRenameError] = useState('')
  const [sharing, setSharing] = useState(false)
  const [poolDropActive, setPoolDropActive] = useState(false)
  const [menu, setMenu] = useState(null)
  const [dropTarget, setDropTarget] = useState(null)
  const [draggingKey, setDraggingKey] = useState(null)
  const [toast, setToast] = useState(null)

  const boardScrollRef = useRef(null)
  const dragRef = useRef(null)
  const menuRef = useRef(null)
  const timerRef = useRef(null)
  const toastTimerRef = useRef(null)
  const saveChainRef = useRef(Promise.resolve())
  const mountedRef = useRef(true)
  const editedRef = useRef(false)
  const revisionRef = useRef(0)
  const dataRef = useRef(data)
  const nameRef = useRef(name)
  const catalogRef = useRef(catalog)
  const saveStateRef = useRef(saveState)

  useEffect(() => { dataRef.current = data }, [data])
  useEffect(() => { nameRef.current = name }, [name])
  useEffect(() => { catalogRef.current = catalog }, [catalog])
  useEffect(() => { saveStateRef.current = saveState }, [saveState])

  const showToast = useCallback((text, type = 'success') => {
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current)
    setToast({ text, type })
    toastTimerRef.current = setTimeout(() => setToast(null), 2800)
  }, [])

  function buildPayload() {
    const d = dataRef.current
    const cover = buildCover(d.board, catalogRef.current?.byKey, d.appearance, d.weaponImageMode, d.layout)
    return { id: archive.id, name: nameRef.current, data: d, cover }
  }

  async function persist() {
    if (timerRef.current) { clearTimeout(timerRef.current); timerRef.current = null }
    const run = async () => {
      if (!mountedRef.current) return { success: false, error: '已离开编辑器' }
      const revision = revisionRef.current
      setSaveState('saving')
      try {
        const res = await saveArchive(buildPayload())
        if (!mountedRef.current) return res
        if (res?.success) {
          setSaveError('')
          if (revisionRef.current === revision) {
            editedRef.current = false
            setSaveState('saved')
            setSavedLabel(timeLabel())
          } else {
            // 保存过程中又有新修改：保持待保存，让后续定时器再写一次
            setSaveState('pending')
          }
        } else {
          setSaveState('error')
          setSaveError(res?.error || '保存失败')
        }
        return res
      } catch (e) {
        const res = { success: false, error: e?.message || '保存失败' }
        if (mountedRef.current) {
          setSaveState('error')
          setSaveError(res.error)
        }
        return res
      }
    }
    const p = saveChainRef.current.then(run, run)
    saveChainRef.current = p.then(() => {}, () => {})
    return p
  }

  function scheduleSave() {
    if (timerRef.current) clearTimeout(timerRef.current)
    timerRef.current = setTimeout(() => { persist() }, 700)
  }

  function markDirty(next) {
    editedRef.current = true
    revisionRef.current++
    dataRef.current = next
    setData(next)
    setSaveState('pending')
    scheduleSave()
  }

  // 目录变化（删除自定义物品 / 数据库条目消失）时，把已不存在的物品移出排行板
  useEffect(() => {
    const d = dataRef.current
    if (!d || !catalog) return
    const allowed = new Set(resolveScopeKeys(d.scope, catalog))
    const { board, removed } = reconcileBoard(d.board, allowed)
    if (removed > 0) {
      const appearance = {}
      for (const [key, value] of Object.entries(d.appearance || {})) {
        if (allowed.has(key)) appearance[key] = value
      }
      markDirty({ ...d, board, appearance })
      showToast(`有 ${removed} 件物品已不在目录或可选范围内，已从排行板移出`, 'error')
    }
    // 只在目录对象变化时检查；markDirty/showToast 均为稳定引用
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [catalog])

  // 组件卸载：清定时器；若还有未落库的修改，尽力补一次（不依赖 setState）
  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      if (timerRef.current) clearTimeout(timerRef.current)
      if (toastTimerRef.current) clearTimeout(toastTimerRef.current)
      if (editedRef.current) {
        try {
          const payload = buildPayload()
          window.electronAPI?.shenquSaveArchive?.(payload)
        } catch (_) { /* 关闭窗口时尽力而为 */ }
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [archive.id])

  async function handleBack() {
    const res = await persist()
    if (res?.success) {
      // 已成功落库：离开时不再重复补写
      editedRef.current = false
      onBack()
    } else {
      showToast(res?.error || '保存失败，暂不能返回存档库', 'error')
    }
  }

  async function handleRename(nextName) {
    if (renameBusy) return
    const previous = nameRef.current
    setRenameBusy(true)
    setRenameError('')
    editedRef.current = true
    revisionRef.current++
    nameRef.current = nextName
    setName(nextName)
    const res = await persist()
    setRenameBusy(false)
    if (res?.success) {
      setRenameOpen(false)
      showToast('已重命名')
    } else {
      nameRef.current = previous
      setName(previous)
      setRenameError(res?.error || '重命名失败')
    }
  }

  function togglePool() {
    setPoolCollapsed(prev => {
      const next = !prev
      try { localStorage.setItem('shenqu_pool_collapsed', next ? '1' : '0') } catch (_) {}
      return next
    })
  }

  function setLayout(layout) {
    if (dataRef.current.layout === layout) return
    markDirty({ ...dataRef.current, layout })
  }

  function handleAddItem(key, target) {
    const d = dataRef.current
    if (!catalogRef.current?.byKey?.has(key)) return
    if (findBoardLocation(d.board, key)) {
      showToast('这件物品已在排行榜上，可直接在榜上拖动调整')
      return
    }
    const index = (d.board?.[target] || []).length
    markDirty({ ...d, board: addBoardItem(d.board, key, target, index) })
  }

  function applyScope(nextScope) {
    const allowed = new Set(resolveScopeKeys(nextScope, catalogRef.current))
    const d = dataRef.current
    const { board, removed } = reconcileBoard(d.board, allowed)
    const appearance = {}
    for (const [key, value] of Object.entries(d.appearance || {})) {
      if (allowed.has(key)) appearance[key] = value
    }
    markDirty({ ...d, scope: nextScope, board, appearance })
    setScopeOpen(false)
    showToast(removed > 0
      ? `范围已更新，移出 ${removed} 件不在范围内的物品`
      : '范围已更新')
    return { success: true }
  }

  // ── 拖拽 ──────────────────────────────────────────────────────
  function handleDragStart(e, key, source) {
    if (!catalogRef.current?.byKey?.has(key)) return
    dragRef.current = { key, source }
    setDraggingKey(key)
    try {
      e.dataTransfer.effectAllowed = 'move'
      e.dataTransfer.setData('application/x-shenqu-item', JSON.stringify({ key, source }))
      e.dataTransfer.setData('text/plain', `shenqu:${key}`)
    } catch (_) { /* 某些环境禁止 setData，仍可用 dragRef */ }
  }

  function clearDrag() {
    dragRef.current = null
    setDraggingKey(null)
    setDropTarget(null)
    setPoolDropActive(false)
  }

  // 把榜单上的卡片拖回可选区 = 移出排行榜（不删除物品本身）
  function handlePoolDragOver(e) {
    if (dragRef.current?.source !== 'board') return
    e.preventDefault()
    e.stopPropagation()
    try { e.dataTransfer.dropEffect = 'move' } catch (_) {}
    setPoolDropActive(true)
  }

  function handlePoolDragLeave(e) {
    if (e.currentTarget.contains(e.relatedTarget)) return
    setPoolDropActive(false)
  }

  function handlePoolDrop(e) {
    if (dragRef.current?.source !== 'board') return
    e.preventDefault()
    e.stopPropagation()
    const key = dragRef.current.key
    markDirty({ ...dataRef.current, board: removeBoardItem(dataRef.current.board, key) })
    showToast('已移回可选区')
    clearDrag()
  }

  function autoScrollBoard(e) {
    const el = boardScrollRef.current
    if (!el) return
    const r = el.getBoundingClientRect()
    const edge = 48
    const step = 18
    if (e.clientY < r.top + edge) el.scrollTop = Math.max(0, el.scrollTop - step)
    else if (e.clientY > r.bottom - edge) el.scrollTop += step
    if (e.clientX < r.left + edge) el.scrollLeft = Math.max(0, el.scrollLeft - step)
    else if (e.clientX > r.right - edge) el.scrollLeft += step
  }

  function handleDragOverContainer(e, container) {
    if (!dragRef.current) return
    e.preventDefault()
    e.stopPropagation()
    try { e.dataTransfer.dropEffect = 'move' } catch (_) {}
    autoScrollBoard(e)
    const nodes = e.currentTarget.querySelectorAll('[data-shenqu-card]')
    const rects = Array.from(nodes).map(n => n.getBoundingClientRect())
    const index = computeInsertionIndex(rects, e.clientX, e.clientY, flowAxis(dataRef.current.layout))
    setDropTarget(prev => (
      prev && prev.container === container && prev.index === index ? prev : { container, index }
    ))
  }

  function handleDragLeaveContainer(e, container) {
    if (e.currentTarget.contains(e.relatedTarget)) return
    setDropTarget(prev => (prev?.container === container ? null : prev))
  }

  function handleDropContainer(e, container) {
    e.preventDefault()
    e.stopPropagation()
    const payload = dragRef.current
    if (!payload) { clearDrag(); return }
    const d = dataRef.current
    const nodes = e.currentTarget.querySelectorAll('[data-shenqu-card]')
    const rects = Array.from(nodes).map(n => n.getBoundingClientRect())
    const computed = computeInsertionIndex(rects, e.clientX, e.clientY, flowAxis(d.layout))
    const index = dropTarget?.container === container ? dropTarget.index : computed
    const next = payload.source === 'pool'
      ? addBoardItem(d.board, payload.key, container, index)
      : moveBoardItem(d.board, payload.key, container, index)
    markDirty({ ...d, board: next })
    clearDrag()
  }

  async function handleShare() {
    if (sharing) return
    if (countBoardItems(dataRef.current.board) === 0) {
      showToast('排行板还是空的，先拖几件物品进来', 'error')
      return
    }
    setSharing(true)
    try {
      const result = await renderShenquShare({
        name: nameRef.current,
        data: dataRef.current,
        catalog: catalogRef.current,
        readImageData: async (file, kind) => {
          if (!file) return null
          try {
            if (kind === 'user') {
              const res = await window.electronAPI?.readUserImage?.(file, 256)
              return res?.data || null
            }
            return await readImage(file, 256)
          } catch (_) {
            return null
          }
        },
      })
      const base64 = String(result?.dataUrl || '').split(',')[1]
      if (!base64) throw new Error('生成分享图失败')
      const res = await window.electronAPI?.shenquExportImage?.({
        base64,
        defaultName: shenquShareFileName(nameRef.current),
        title: '导出神区话鉴排行图',
      })
      if (res?.success) showToast('已导出 PNG 图片')
      else if (res?.error) showToast(res.error, 'error')
      else if (res?.message && res.message !== '已取消') showToast(res.message)
    } catch (e) {
      showToast(e?.message || '导出分享图失败', 'error')
    } finally {
      setSharing(false)
    }
  }

  // ── 右键菜单 ──────────────────────────────────────────────────
  function openItemMenu(key, anchor) {
    const item = catalogRef.current?.byKey?.get(key)
    if (!item) return
    const d = dataRef.current
    const items = buildAppearanceMenuItems(item, d)
    if (items.length) items.push({ id: '__sep-appearance', separator: true })
    const loc = findBoardLocation(d.board, key)
    if (loc) {
      const prev = nextContainerId(loc.container, -1)
      const next = nextContainerId(loc.container, 1)
      items.push({ id: 'move-prev', label: '移到上一档', icon: ArrowUp, disabled: !prev })
      items.push({ id: 'move-next', label: '移到下一档', icon: ArrowDown, disabled: !next })
      items.push({ id: '__sep-move', separator: true })
      items.push({ id: 'remove', label: '移出排行榜', icon: Undo2, danger: true })
    } else {
      if (items.length) items.push({ id: '__sep-add', separator: true })
      for (const id of CONTAINER_SEQUENCE) {
        const label = TIER_BY_ID[id]?.label || GAP_BY_ID[id]?.label || id
        items.push({ id: `add:${id}`, label: `加入「${label}」`, icon: Plus })
      }
    }
    const state = { key, anchor, items }
    menuRef.current = state
    setMenu(state)
  }

  function handleMenuSelect(id) {
    const st = menuRef.current
    if (!st) return
    const d = dataRef.current
    const key = st.key
    let next = null

    if (id === 'remove') {
      next = { ...d, board: removeBoardItem(d.board, key) }
    } else if (id === 'move-prev' || id === 'move-next') {
      const loc = findBoardLocation(d.board, key)
      if (loc) {
        const target = nextContainerId(loc.container, id === 'move-prev' ? -1 : 1)
        if (target) {
          const index = (d.board[target] || []).length
          next = { ...d, board: moveBoardItem(d.board, key, target, index) }
        }
      }
    } else if (id.startsWith('add:')) {
      const container = id.slice(4)
      if (CONTAINER_SEQUENCE.includes(container)) {
        const index = (d.board[container] || []).length
        next = { ...d, board: addBoardItem(d.board, key, container, index) }
      }
    } else if (id.startsWith('weapon-mode:')) {
      next = { ...d, weaponImageMode: id === 'weapon-mode:icon' ? 'icon' : 'equip' }
    } else if (id.startsWith('appearance:')) {
      const appearance = { ...(d.appearance || {}) }
      if (id === 'appearance:avatar' || id === 'appearance:flower') {
        delete appearance[key]
      } else if (id.startsWith('appearance:outfit:')) {
        appearance[key] = { type: 'outfit', outfitId: id.slice('appearance:outfit:'.length) }
      } else if (id === 'appearance:splash') {
        appearance[key] = { type: 'splash' }
      } else if (id === 'appearance:circlet') {
        appearance[key] = { type: 'circlet' }
      }
      next = { ...d, appearance }
    }

    menuRef.current = null
    setMenu(null)
    if (next) markDirty(next)
  }

  const poolItems = resolveScopeItems(data.scope, catalog)
  const placedSet = new Set(flattenBoard(data.board))
  const boardCount = countBoardItems(data.board)
  const layout = data.layout === 'horizontal' ? 'horizontal' : 'vertical'

  return (
    <div className="h-full flex flex-col relative">
      {/* 顶栏 */}
      <div className="shrink-0 px-3 py-2 border-b border-white/10 flex flex-wrap items-center gap-2">
        <ShenquButton size="sm" variant="ghost" onClick={handleBack}>
          <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" />存档库
        </ShenquButton>
        <div className="w-px h-4 bg-white/10" />
        <button
          type="button"
          onClick={() => { setRenameError(''); setRenameOpen(true) }}
          className="group min-w-0 flex items-center gap-1.5 px-1.5 py-1 rounded-md text-left
            hover:bg-white/10 transition-colors focus:outline-none focus:ring-2 focus:ring-primary-400/60"
          title="重命名话鉴"
        >
          <span className="max-w-[300px] truncate text-sm font-medium text-white">{name}</span>
          <Pencil className="w-3 h-3 text-surface-500 opacity-0 group-hover:opacity-100 transition-opacity" aria-hidden="true" />
        </button>
        <SaveIndicator
          state={saveState}
          error={saveError}
          savedLabel={savedLabel}
          onRetry={() => persist()}
        />
        <div className="ml-auto flex items-center gap-1.5 flex-wrap">
          <div className="flex items-center gap-1 bg-white/5 rounded-lg p-0.5 border border-white/10" role="group" aria-label="排行板版式">
            <button
              type="button"
              onClick={() => setLayout('vertical')}
              aria-label="纵向版式"
              aria-pressed={layout === 'vertical'}
              title="纵向：档位从上到下"
              className={`p-1.5 rounded-md transition-colors ${layout === 'vertical' ? 'bg-white/15 text-white' : 'text-surface-500 hover:text-surface-200 hover:bg-white/10'}`}
            >
              <Rows3 className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => setLayout('horizontal')}
              aria-label="横向版式"
              aria-pressed={layout === 'horizontal'}
              title="横向：档位从左到右"
              className={`p-1.5 rounded-md transition-colors ${layout === 'horizontal' ? 'bg-white/15 text-white' : 'text-surface-500 hover:text-surface-200 hover:bg-white/10'}`}
            >
              <Columns3 className="w-3.5 h-3.5" />
            </button>
          </div>
          <ShenquButton
            size="sm"
            onClick={handleShare}
            disabled={sharing}
            title="把当前排行板导出为 PNG 图片，可选择保存位置"
          >
            {sharing
              ? <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
              : <Share2 className="w-3.5 h-3.5" aria-hidden="true" />}
            {sharing ? '生成中…' : '分享'}
          </ShenquButton>
          <ShenquButton size="sm" onClick={() => setScopeOpen(true)}>
            <SlidersHorizontal className="w-3.5 h-3.5" aria-hidden="true" />编辑范围
          </ShenquButton>
        </div>
      </div>

      {/* 可选区 + 排行板 */}
      <div className="flex-1 min-h-0 flex">
        <ShenquPool
          data={data}
          poolItems={poolItems}
          placedSet={placedSet}
          collapsed={poolCollapsed}
          onToggleCollapsed={togglePool}
          onOpenMenu={openItemMenu}
          onAddItem={handleAddItem}
          onEditScope={() => setScopeOpen(true)}
          onDragStart={handleDragStart}
          onDragEnd={clearDrag}
          draggingKey={draggingKey}
          poolDropActive={poolDropActive}
          onPoolDragOver={handlePoolDragOver}
          onPoolDragLeave={handlePoolDragLeave}
          onPoolDrop={handlePoolDrop}
        />

        <div className="flex-1 min-w-0 min-h-0 relative flex flex-col bg-gradient-to-b from-surface-950/30 to-surface-900/10">
          {boardCount === 0 && (
            <div className="shrink-0 mx-3 mt-3 rounded-xl border border-white/10 bg-surface-900/70 backdrop-blur-sm px-4 py-3 flex items-start gap-3">
              <div className={`w-9 h-9 rounded-lg shrink-0 bg-gradient-to-br ${SHENQU_APP_COLOR} flex items-center justify-center`}>
                <ShenquGlyph className="text-[22px] text-[#f3dfb3]" />
              </div>
              <div className="min-w-0">
                <div className="text-xs font-medium text-white">把可选区的物品拖进来</div>
                <div className="text-[11px] text-surface-400 mt-0.5 leading-relaxed">
                  松手会自动吸附到最近的档位；拖到两档之间的分界线即可放入「夯与顶级之间」。
                  右键物品可切换头像 / 立绘 / 装备图等外观。
                </div>
              </div>
            </div>
          )}
          <div ref={boardScrollRef} className="flex-1 min-h-0 overflow-auto">
            <ShenquImageRoot rootRef={boardScrollRef}>
              <ShenquBoard
                data={data}
                catalog={catalog}
                dropTarget={dropTarget}
                onDragOverContainer={handleDragOverContainer}
                onDropContainer={handleDropContainer}
                onDragLeaveContainer={handleDragLeaveContainer}
                onDragStartItem={(e, key) => handleDragStart(e, key, 'board')}
                onDragEndItem={clearDrag}
                onOpenMenu={openItemMenu}
                draggingKey={draggingKey}
              />
            </ShenquImageRoot>
          </div>
        </div>
      </div>

      {menu && (
        <Menu
          open
          anchor={menu.anchor}
          items={menu.items}
          width={224}
          zIndex={100000}
          onClose={() => { menuRef.current = null; setMenu(null) }}
          onSelect={handleMenuSelect}
        />
      )}

      {renameOpen && (
        <NameDialog
          open
          title="重命名话鉴"
          label="话鉴名称"
          initial={name}
          placeholder="给这个话鉴起个名字"
          confirmLabel="保存"
          busy={renameBusy}
          error={renameError}
          onCancel={() => { if (!renameBusy) setRenameOpen(false) }}
          onConfirm={handleRename}
        />
      )}

      {scopeOpen && (
        <ShenquScopeDialog
          scope={data.scope}
          catalog={catalog}
          appearance={data.appearance}
          weaponImageMode={data.weaponImageMode}
          onClose={() => setScopeOpen(false)}
          onConfirm={applyScope}
          onSaveCustomItem={onSaveCustomItem}
          onOpenCustomLibrary={onOpenCustomLibrary}
        />
      )}

      <Toast toast={toast} />
    </div>
  )
}

function SaveIndicator({ state, error, savedLabel, onRetry }) {
  if (state === 'saving') {
    return (
      <span className="inline-flex items-center gap-1.5 text-[10px] text-surface-400">
        <Loader2 className="w-3 h-3 animate-spin" aria-hidden="true" />保存中…
      </span>
    )
  }
  if (state === 'pending') {
    return (
      <span className="inline-flex items-center gap-1.5 text-[10px] text-amber-300/80">
        <span className="w-1.5 h-1.5 rounded-full bg-amber-400" aria-hidden="true" />待保存
      </span>
    )
  }
  if (state === 'error') {
    return (
      <button
        type="button"
        onClick={onRetry}
        title={error || '保存失败'}
        className="inline-flex items-center gap-1.5 text-[10px] text-red-300 hover:text-red-200 hover:bg-red-500/10 rounded px-1.5 py-0.5 transition-colors"
      >
        <AlertTriangle className="w-3 h-3" aria-hidden="true" />保存失败，重试
      </button>
    )
  }
  return (
    <span className="inline-flex items-center gap-1.5 text-[10px] text-surface-500">
      <span className="w-1.5 h-1.5 rounded-full bg-green-400" aria-hidden="true" />
      已保存{savedLabel ? ` ${savedLabel}` : ''}
    </span>
  )
}
