import { useState, useEffect, useRef, memo } from 'react'
import { useParams } from 'react-router-dom'
import { useDb } from '../context/DbContext'
import { loadPageStateSync } from '../utils/pageStateStore'
import { useScrollMemory } from '../hooks/useScrollMemory'
import useSplitDetail from '../hooks/useSplitDetail'
import { gridCols, useListColumns, LIST_COLS_VAR } from '../hooks/useElementWidth'
import useGallerySize from '../hooks/useGallerySize'
import GallerySizeControl from '../components/GallerySizeControl'
import SplitDetail from '../components/SplitDetail'
import { ArtifactDetailPanel } from './ArtifactDetailPage'
import { useLazyImage, bumpLazyRevision } from '../hooks/useLazyImage'
import DataTable, { useSortFilter, SortBar, FilterBar } from '../components/DataTable'
import SearchBar from '../components/SearchBar'
import EditModal, { FormInput, ImagePicker } from '../components/EditModal'
import { SourceCell } from '../components/DomainSourceChips'
import { useDomainSources } from '../utils/domainSources'
import { LayoutList, LayoutGrid, Plus, Gem, ArrowUpDown, Filter } from 'lucide-react'

// 星级背景图片 URL（只计算一次）
const RARITY_BG_URLS = {
  1: './background/1star.webp',
  2: './background/2star.webp',
  3: './background/3star.webp',
  4: './background/4star.webp',
  5: './background/5star.webp',
}
const RARITY_BG_STYLES = Object.fromEntries(
  Object.entries(RARITY_BG_URLS).map(([r, url]) => [r, { backgroundImage: `url(${url})`, backgroundSize: 'cover', backgroundPosition: 'center' }])
)
RARITY_BG_STYLES[0] = RARITY_BG_STYLES[1] // fallback

// 模块加载时预缓存星级背景图
Object.values(RARITY_BG_URLS).forEach(url => { const img = new Image(); img.src = url })

// 模块级数据缓存 — 返回列表时命中缓存避免重新查询 SQLite，增删改时失效
let _cachedArtifacts = null
function _invalidateArtifactsCache() { _cachedArtifacts = null }

const RARITY_STARS = { 1: '★', 2: '★★', 3: '★★★', 4: '★★★★', 5: '★★★★★' }
const RARITY_COLOR = { 1: 'text-gray-300', 2: 'text-green-400', 3: 'text-blue-400', 4: 'text-purple-400', 5: 'text-accent-gold' }

export default function ArtifactsPage() {
  const { query } = useDb()
  // /artifacts/:id 深链：详情栏直接定位到该条目
  const routeId = useParams().id
  const [artifacts, setArtifacts] = useState([])

  // ── 同步初始化：仅 viewMode 从缓存恢复 ──
  const initViewMode = loadPageStateSync('artifacts')?.state?.viewMode
  const [search, setSearch] = useState('')
  const [viewMode, setViewMode] = useState(() => {
    if (initViewMode) return initViewMode
    try {
      const defs = JSON.parse(localStorage.getItem('default_view_mode') || '{}')
      if (defs.artifacts) return defs.artifacts
    } catch (_) {}
    return 'gallery'
  })
  const [modalOpen, setModalOpen] = useState(false)
  const [editing, setEditing] = useState(null)
  const [form, setForm] = useState({})
  const [selected, setSelected] = useState(new Set())
  const [contextMenu, setContextMenu] = useState(null)

  // ── 滚动位置记忆 ──
  // 状态字段随滚动一起落盘；返回列表时按「内容锚点」精确还原（见 utils/scrollMemory.mjs）。
  // stateRef 的实际内容在 useSortFilter 之后填充。
  // 两栏布局后列表自成一栏滚动容器，快照必须落在它身上（<main> 不再滚动）
  const listScrollRef = useRef(null)
  const stateRef = useRef({})
  const { restoring, readSaved, restore, saveNow, shouldRestore } = useScrollMemory('artifacts', {
    getState: () => stateRef.current,
    scrollerRef: listScrollRef,
  })

  // ── 挂载：返回则恢复（状态 + 滚动位置），从侧栏进入则置顶 ──
  useEffect(() => {
    if (!shouldRestore()) {
      const main = listScrollRef.current
      if (main) main.scrollTop = 0
      try {
        const defs = JSON.parse(localStorage.getItem('default_view_mode') || '{}')
        if (defs.artifacts) setViewMode(defs.artifacts)
      } catch (_) {}
      loadData()
      return undefined
    }
    let cancelled = false
    ;(async () => {
      // 从详情页返回，模块缓存可能已过期，强制刷新
      _invalidateArtifactsCache()
      const saved = readSaved()
      const st = saved && saved.state
      if (st) {
        if (st.viewMode) setViewMode(st.viewMode)
        if (st.search) setSearch(st.search)
      }
      await loadData()
      if (cancelled) return
      await restore(saved && saved.snapshot)
    })()
    return () => { cancelled = true }
  }, [])

  async function loadData() {
    if (_cachedArtifacts) { setArtifacts(_cachedArtifacts); return }
    const result = await query('SELECT * FROM artifacts ORDER BY id')
    _cachedArtifacts = result.data || []
    setArtifacts(_cachedArtifacts)
  }

  // 同步选中圣遗物到 DevToolbar
  useEffect(() => {
    const selectedData = artifacts.filter(a => selected.has(a.id))
    window.dispatchEvent(new CustomEvent('devtoolbar-artifact-selection', { detail: selectedData }))
  }, [selected, artifacts])

  // 详情不再跳页：点卡片只把右侧详情栏切到这一条
  const splitRef = useRef(null)
  function navigateToDetail(id) {
    saveNow()
    splitRef.current?.setActiveId(id)
  }

  function toggleSelect(id) {
    setSelected(prev => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id); else next.add(id)
      return next
    })
  }
  function toggleSelectAll() {
    const ids = processed.map(r => r.id)
    if (ids.every(id => selected.has(id))) setSelected(new Set())
    else setSelected(new Set(ids))
  }

  function openAdd() { setEditing(null); setForm({ id: 0, max_rarity: 5, sort_order: 0 }); setModalOpen(true) }
  function openEdit(row) { setEditing(row); setForm({ ...row }); setModalOpen(true) }

  async function handleSave() {
    const newId = Number(form.id)
    // 检查 ID 重复
    if (editing) {
      if (newId !== editing.id) {
        const dup = await query('SELECT COUNT(*) as cnt FROM artifacts WHERE id = ?', [newId])
        if (dup.data?.[0]?.cnt > 0) { alert(`ID ${newId} 已存在，请使用其他 ID`); return }
      }
      const keys = Object.keys(form)
      const sets = keys.map(k => `${k} = ?`).join(', ')
      await query(`UPDATE artifacts SET ${sets} WHERE id = ?`, [...keys.map(k => form[k]), editing.id])
    } else {
      const dup = await query('SELECT COUNT(*) as cnt FROM artifacts WHERE id = ?', [newId])
      if (dup.data?.[0]?.cnt > 0) { alert(`ID ${newId} 已存在，请使用其他 ID`); return }
      const keys = Object.keys(form)
      await query(`INSERT INTO artifacts (${keys.join(', ')}) VALUES (${keys.map(() => '?').join(', ')})`, keys.map(k => form[k]))
    }
    setModalOpen(false); _invalidateArtifactsCache(); loadData()
  }

  async function handleDelete(row) {
    if (!confirm(`确定删除圣遗物「${row.name_zh}」？`)) return
    await query('DELETE FROM artifacts WHERE id = ?', [row.id])
    _invalidateArtifactsCache(); loadData()
  }

  const filtered = artifacts.filter(a =>
    !search || a.name_zh.includes(search) || (a.name_en || '').toLowerCase().includes(search.toLowerCase())
  )

  // 炼武秘境关联索引（摹忆中枢变更时自动刷新）；ref 保持 columns 引用稳定
  const domainIndex = useDomainSources()
  const domainIndexRef = useRef(domainIndex)
  domainIndexRef.current = domainIndex

  const columns = [
    { key: 'image', label: '', width: '56px', render: row => <ArtThumb filename={row.flower_image || row.image || row.circlet_image} rarity={row.max_rarity} /> },
    { key: 'id', label: 'ID', width: '50px',
      render: row => <span className="text-surface-500 font-mono text-xs">{row.id}</span> },
    { key: 'max_rarity', label: '稀有度', width: '70px',
      render: row => <span className={RARITY_COLOR[row.max_rarity] || 'text-amber-400'}>{'★'.repeat(row.max_rarity || 5)}</span>,
      filterType: 'select', filterOptions: [3, 4, 5], filterLabel: v => '★'.repeat(v) },
    { key: 'name_zh', label: '名称', width: '160px',
      render: row => <span className="font-medium text-white hover:text-primary-400 cursor-pointer transition-colors" onClick={e => { e.stopPropagation(); navigateToDetail(row.id) }}>{row.name_zh}</span>,
      filterType: 'text' },
    { key: 'source', label: '获取来源', render: row => (
      <SourceCell source={row.source} domains={domainIndexRef.current.artifacts.get(row.id)} />
    ), filterType: 'text' },
    { key: 'two_piece_bonus', label: '2件套', render: row => <span className="text-xs text-surface-400 whitespace-normal">{row.two_piece_bonus || '-'}</span> },
    { key: 'four_piece_bonus', label: '4件套', render: row => <span className="text-xs text-surface-400 whitespace-normal">{row.four_piece_bonus || '-'}</span> },
  ]

  const {
    sortKeys, setSortKeys, handleSort, removeSort, clearSorts, reorderSorts,
    filters, setFilter, clearFilters,
    showFilters, setShowFilters, filterableCols, filterOptions,
    processed, activeFilterCount,
  } = useSortFilter(filtered, columns)
  stateRef.current = { viewMode, search, sortKeys, filters }

  // ── 两栏布局：左列表 + 右详情栏 ──
  const split = useSplitDetail({
    storageKey: 'artifacts',
    items: processed,
    initialId: routeId,
    enabled: !restoring,
    listRef: listScrollRef,
  })

  // 画廊卡片大小：默认最小格宽 150px（基准库 settings.gallery_card_size 可调）× 本机缩放；
  // Ctrl+滚轮绑在左列滚动容器上 —— 指针在列表里就能缩放（见 hooks/useGallerySize.js）
  const gallery = useGallerySize('artifacts', {
    min: 150, gap: 8, max: 10, minCols: 2, wheelRef: split.listRef, imageBase: 256,
  })

  // 左列列数：写进左列滚动容器（--list-cols），画廊网格用 gridCols(cols, gallery.opts, LIST_COLS_VAR) 消费；
  // 写入发生在 ResizeObserver 回调里（paint 之前），所以本页打开/详情栏开合时不会闪一帧
  const cols = useListColumns({ ref: split.listRef, opts: gallery.opts })
  splitRef.current = split
  const activeArtifact = split.activeId != null ? artifacts.find(a => a.id === split.activeId) : null

  // 排序/筛选变化时通知懒加载图片重新检查视口
  useEffect(() => { bumpLazyRevision() }, [sortKeys, filters])

  return (
    <>
    <SplitDetail
      state={split}
      storageKey="artifacts"
      className="gap-3 p-6"
      detailTitle={activeArtifact?.name_zh || '圣遗物详情'}
      detail={<ArtifactDetailPanel id={split.activeId} />}
      list={(listWidth) => (
      <div className={restoring ? 'opacity-0' : 'opacity-100 transition-opacity duration-100'}>
      <div className="flex flex-wrap items-center justify-between gap-y-2 mb-4">
        <div><h1 className="text-lg font-semibold tracking-tight">圣遗物</h1><p className="text-xs text-surface-500 mt-0.5">{processed.length} 条记录</p></div>
        <div className="flex items-center gap-2">
          <div className="flex items-center rounded-lg bg-surface-800 border border-surface-700 p-0.5">
            <button onClick={() => setViewMode('table')} className={`p-1.5 rounded-md transition-colors ${viewMode === 'table' ? 'bg-surface-700 text-white' : 'text-surface-400 hover:text-surface-200'}`}><LayoutList className="w-3.5 h-3.5" /></button>
            <button onClick={() => setViewMode('gallery')} className={`p-1.5 rounded-md transition-colors ${viewMode === 'gallery' ? 'bg-surface-700 text-white' : 'text-surface-400 hover:text-surface-200'}`}><LayoutGrid className="w-3.5 h-3.5" /></button>
          </div>
          {viewMode === 'gallery' && <GallerySizeControl {...gallery} />}
          <SearchBar value={search} onChange={setSearch} placeholder="搜索圣遗物..." />
          <button
            onClick={() => {
              if (sortKeys.length === 0) setSortKeys([{ key: 'id', dir: 'desc' }])
              else setSortKeys(prev => prev.map(s => ({ ...s, dir: s.dir === 'asc' ? 'desc' : 'asc' })))
            }}
            className="flex items-center gap-1 px-2.5 py-2 rounded-lg text-xs flex-shrink-0 text-surface-400"
            title="颠倒排序"
          >
            <ArrowUpDown className="w-3.5 h-3.5" />
          </button>
          {/* Filter toggle button */}
          <button
            onClick={() => setShowFilters(!showFilters)}
            className={`flex items-center gap-1 px-2.5 py-2 rounded-lg text-xs transition-colors flex-shrink-0
              ${showFilters || activeFilterCount > 0
                ? 'bg-primary-500/10 text-primary-400 border border-primary-500/20'
                : 'text-surface-400 hover:text-surface-200 hover:bg-surface-800 border border-transparent'
              }`}
          >
            <Filter className="w-3.5 h-3.5" />
            筛选
            {activeFilterCount > 0 && (
              <span className="w-4 h-4 rounded-full bg-primary-500 text-[10px] font-bold text-white flex items-center justify-center">
                {activeFilterCount}
              </span>
            )}
          </button>
          <button onClick={openAdd} className="flex items-center gap-1.5 px-3 py-2 bg-primary-600 hover:bg-primary-500 rounded-lg text-xs font-medium text-white transition-colors"><Plus className="w-3.5 h-3.5" />添加</button>
        </div>
      </div>

      {/* Filter bar */}
      {showFilters && filterableCols.length > 0 && (
        <FilterBar {...{ filterableCols, filters, setFilter, clearFilters, filterOptions, activeFilterCount }} />
      )}

      {/* Sort bar */}
      <SortBar sortKeys={sortKeys} columns={columns}
        onToggleSort={handleSort} onRemoveSort={removeSort} onClearSorts={clearSorts} onReorderSorts={reorderSorts} />

      {viewMode === 'table' ? (
        <DataTable title="" columns={columns} data={filtered}
          sortKeys={sortKeys} handleSort={handleSort} removeSort={removeSort} clearSorts={clearSorts} reorderSorts={reorderSorts}
          filters={filters} setFilter={setFilter} clearFilters={clearFilters}
          showFilters={false} filterableCols={filterableCols} filterOptions={filterOptions}
          processed={processed} activeFilterCount={activeFilterCount}
          onEdit={null} onDelete={null} onAdd={null} searchBar={null}
          selectable selectedIds={selected} onToggleSelect={toggleSelect} onToggleSelectAll={toggleSelectAll}
          onRowClick={row => navigateToDetail(row.id)} onRowContextMenu={(e, row) => { e.preventDefault(); setContextMenu({ x: e.clientX, y: e.clientY, art: row }) }} itemIdKey="id" />
      ) : (
        <div className="grid gap-2" style={{ gridTemplateColumns: gridCols(cols, gallery.opts, LIST_COLS_VAR), '--gallery-card-h': `${gallery.cardHeight}px` }}>
          {processed.map(a => (
            <ArtGalleryCard
              key={a.id + '|s' + sortKeys.map(s => s.key + s.dir).join(',') + '|f' + Object.entries(filters).flat().join(',')}
              art={a}
              imgWidth={gallery.imgWidth}
              rarityStars_5={RARITY_STARS}
              rarityColor={RARITY_COLOR}
              bgStyle={RARITY_BG_STYLES[a.max_rarity || 5]}
              onNavigate={navigateToDetail}
              onContextMenu={(e, art) => { e.preventDefault(); setContextMenu({ x: e.clientX, y: e.clientY, art }) }}
            />
          ))}
          {processed.length === 0 && (
            <div className="col-span-full py-16 text-center text-surface-500 text-sm">
              {artifacts.length === 0 ? '暂无圣遗物数据' : '没有匹配筛选条件的结果'}
            </div>
          )}
        </div>
      )}


      {/* 右键菜单 */}
      {contextMenu && (
        <div className="fixed z-[300] w-40 py-1 rounded-xl bg-surface-900/95 backdrop-blur-xl border border-white/10 shadow-2xl animate-scale-in"
          style={{ left: Math.min(contextMenu.x, window.innerWidth - 170), top: Math.min(contextMenu.y, window.innerHeight - 100) }}
          onClick={e => e.stopPropagation()}>
          <button onClick={() => { openEdit(contextMenu.art); setContextMenu(null) }}
            className="w-full flex items-center gap-2.5 px-3.5 py-2 text-xs text-surface-300 hover:bg-white/10 transition-colors">
            <svg xmlns="http://www.w3.org/2000/svg" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M17 3a2.83 2.83 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5Z"/></svg>
            编辑
          </button>
          <button onClick={() => { if (window.confirm(`确认删除圣遗物「${contextMenu.art.name_zh}」？此操作不可撤销。`)) handleDelete(contextMenu.art); setContextMenu(null) }}
            className="w-full flex items-center gap-2.5 px-3.5 py-2 text-xs text-red-400 hover:bg-red-500/10 transition-colors">
            <svg xmlns="http://www.w3.org/2000/svg" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M3 6h18"/><path d="M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6"/><path d="M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2"/></svg>
            删除
          </button>
        </div>
      )}
      {contextMenu && <div className="fixed inset-0 z-[299]" onClick={() => setContextMenu(null)} />}
      </div>
      )}
    />

      <EditModal isOpen={modalOpen} onClose={() => setModalOpen(false)} onSave={handleSave} title={editing ? `编辑圣遗物 - ${editing.name_zh}` : '添加圣遗物'}>
        <div className="grid grid-cols-2 gap-x-6">
          <FormInput label="ID" value={form.id ?? 0} onChange={v => setForm({ ...form, id: v === '' ? 0 : Number(v) })} type="number" />
          <FormInput label="中文名" value={form.name_zh} onChange={v => setForm({ ...form, name_zh: v })} />
          <FormInput label="英文名" value={form.name_en} onChange={v => setForm({ ...form, name_en: v })} />
          <FormInput label="最高稀有度" value={form.max_rarity} onChange={v => setForm({ ...form, max_rarity: Number(v) })} type="number" />
        </div>
        <FormInput label="获取来源" value={form.source ?? ''} onChange={v => setForm({ ...form, source: v })} placeholder="例：通关炼武秘境获得" />
        <FormInput label="简介（生之花）" value={form.description_zh} onChange={v => setForm({ ...form, description_zh: v })} multiline />
        <FormInput label="介绍（死之羽）" value={form.plume_description_zh} onChange={v => setForm({ ...form, plume_description_zh: v })} multiline />
        <FormInput label="介绍（时之沙）" value={form.sands_description_zh} onChange={v => setForm({ ...form, sands_description_zh: v })} multiline />
        <FormInput label="介绍（空之杯）" value={form.goblet_description_zh} onChange={v => setForm({ ...form, goblet_description_zh: v })} multiline />
        <FormInput label="介绍（理之冠）" value={form.circlet_description_zh} onChange={v => setForm({ ...form, circlet_description_zh: v })} multiline />
        <div className="grid grid-cols-2 gap-x-6">
          <FormInput label="生之花" value={form.flower_name_zh} onChange={v => setForm({ ...form, flower_name_zh: v })} />
          <FormInput label="死之羽" value={form.plume_name_zh} onChange={v => setForm({ ...form, plume_name_zh: v })} />
          <FormInput label="时之沙" value={form.sands_name_zh} onChange={v => setForm({ ...form, sands_name_zh: v })} />
          <FormInput label="空之杯" value={form.goblet_name_zh} onChange={v => setForm({ ...form, goblet_name_zh: v })} />
          <FormInput label="理之冠" value={form.circlet_name_zh} onChange={v => setForm({ ...form, circlet_name_zh: v })} />
        </div>
        <FormInput label="2件套效果" value={form.two_piece_bonus} onChange={v => setForm({ ...form, two_piece_bonus: v })} multiline />
        <FormInput label="4件套效果" value={form.four_piece_bonus} onChange={v => setForm({ ...form, four_piece_bonus: v })} multiline />
        <FormInput label="故事（生之花）" value={form.story_zh} onChange={v => setForm({ ...form, story_zh: v })} multiline />
        <FormInput label="故事（死之羽）" value={form.plume_story_zh} onChange={v => setForm({ ...form, plume_story_zh: v })} multiline />
        <FormInput label="故事（时之沙）" value={form.sands_story_zh} onChange={v => setForm({ ...form, sands_story_zh: v })} multiline />
        <FormInput label="故事（空之杯）" value={form.goblet_story_zh} onChange={v => setForm({ ...form, goblet_story_zh: v })} multiline />
        <FormInput label="故事（理之冠）" value={form.circlet_story_zh} onChange={v => setForm({ ...form, circlet_story_zh: v })} multiline />
        <div className="grid grid-cols-2 md:grid-cols-3 gap-x-6">
          <ImagePicker label="生之花图片" currentImage={form.flower_image} onSelect={v => setForm({ ...form, flower_image: v })} onRemove={() => setForm({ ...form, flower_image: null })} />
          <ImagePicker label="死之羽图片" currentImage={form.plume_image} onSelect={v => setForm({ ...form, plume_image: v })} onRemove={() => setForm({ ...form, plume_image: null })} />
          <ImagePicker label="时之沙图片" currentImage={form.sands_image} onSelect={v => setForm({ ...form, sands_image: v })} onRemove={() => setForm({ ...form, sands_image: null })} />
          <ImagePicker label="空之杯图片" currentImage={form.goblet_image} onSelect={v => setForm({ ...form, goblet_image: v })} onRemove={() => setForm({ ...form, goblet_image: null })} />
          <ImagePicker label="理之冠图片" currentImage={form.circlet_image} onSelect={v => setForm({ ...form, circlet_image: v })} onRemove={() => setForm({ ...form, circlet_image: null })} />
        </div>
      </EditModal>
    </>
  )
}

function ArtThumb({ filename, rarity }) {
  const { ref, src } = useLazyImage(filename, 256)
  const bgStyle = RARITY_BG_STYLES[rarity || 5]
  return (
    <div ref={ref} className="w-10 h-10 rounded-lg overflow-hidden shrink-0 flex items-center justify-center" style={bgStyle}>
      {src ? <img src={src} alt="" className="w-7 h-7 object-contain drop-shadow-md" /> : <Gem className="w-5 h-5 text-surface-500" />}
    </div>
  )
}

function ArtThumbGallery({ filename, imgWidth = 256 }) {
  const { ref, src } = useLazyImage(filename, imgWidth)
  return (
    <div ref={ref} className="w-full h-full flex items-center justify-center">
      {src ? <img src={src} alt="" className="max-w-[85%] max-h-[85%] object-contain drop-shadow-md" /> : null}
    </div>
  )
}

// React.memo 画廊卡片
const ArtGalleryCard = memo(function ArtGalleryCard({ art, imgWidth, rarityStars_5, rarityColor, bgStyle, onNavigate, onContextMenu }) {
  return (
    <div data-item-id={art.id} onClick={() => onNavigate(art.id)}
      onContextMenu={(e) => onContextMenu(e, art)}
      className="group relative rounded-xl overflow-hidden border border-surface-700 bg-surface-800/50 hover:border-primary-500/50 hover:scale-[1.02] transition-all duration-200 cursor-pointer"
      style={{ contentVisibility: 'auto', containIntrinsicSize: 'auto var(--gallery-card-h, 200px)' }}>
      <div className="aspect-square relative flex items-center justify-center p-2" style={bgStyle}>
        {(art.flower_image || art.image || art.circlet_image)
          ? <ArtThumbGallery filename={art.flower_image || art.image || art.circlet_image} imgWidth={imgWidth} />
          : <Gem className="w-10 h-10 text-surface-500" />}
      </div>
      <div className="p-2">
        <p className="text-xs font-semibold text-white break-words leading-tight line-clamp-2">{art.name_zh}</p>
        <p className={`text-[10px] ${rarityColor[art.max_rarity] || 'text-amber-400'}`}>{rarityStars_5[art.max_rarity] || '★★★★★'}</p>
      </div>
    </div>
  )
})
