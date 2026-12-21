import { useState, useEffect, useRef, memo, useMemo, useCallback } from 'react'
import { useParams } from 'react-router-dom'
import { useDb } from '../context/DbContext'
import { loadPageStateSync } from '../utils/pageStateStore'
import { useScrollMemory } from '../hooks/useScrollMemory'
import useSplitDetail from '../hooks/useSplitDetail'
import { gridCols, useListColumns, LIST_COLS_VAR } from '../hooks/useElementWidth'
import useGallerySize from '../hooks/useGallerySize'
import GallerySizeControl from '../components/GallerySizeControl'
import SplitDetail from '../components/SplitDetail'
import { MaterialDetailPanel } from './MaterialDetailPage'
import { useLazyImage, bumpLazyRevision } from '../hooks/useLazyImage'
import DataTable, { useSortFilter, SortBar, FilterBar } from '../components/DataTable'
import SearchBar from '../components/SearchBar'
import EditModal, { FormInput, FormSelect, ImagePicker } from '../components/EditModal'
import ColoredText from '../components/ColoredText'
import { SourceCell } from '../components/DomainSourceChips'
import { useDomainSources } from '../utils/domainSources'
import { LayoutList, LayoutGrid, Plus, Package, ArrowUpDown, Filter } from 'lucide-react'

// 星级背景图片 URL（只计算一次，避免每条记录重复拼接字符串和创建 style 对象）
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

// 模块加载时预缓存 5 张星级背景图，避免首屏白底闪动
Object.values(RARITY_BG_URLS).forEach(url => { const img = new Image(); img.src = url })

const RARITY_STARS = { 1: '★', 2: '★★', 3: '★★★', 4: '★★★★', 5: '★★★★★' }
const RARITY_COLOR = { 1: 'text-gray-300', 2: 'text-green-400', 3: 'text-blue-400', 4: 'text-purple-400', 5: 'text-accent-gold' }

const MATERIAL_TYPES = {
  character_ascension: '角色突破', weapon_ascension: '武器突破', talent: '天赋书',
  cooking: '食材', local_specialty: '地区特产', common: '通用掉落',
  boss_drop: 'Boss掉落', weekly_boss_drop: '周本掉落', event: '活动材料',
  valuable: '贵重物品',
}

// 数据库中存在中英文混用的 type 值，统一映射为英文 key
const TYPE_CN_TO_EN = {
  '天赋书': 'talent', 'Boss掉落': 'boss_drop', '周本掉落': 'weekly_boss_drop',
  '通用掉落': 'common', '角色突破素材': 'character_ascension',
  '武器突破': 'weapon_ascension', '至冬区域特产': 'local_specialty',
}
function normalizeType(type) {
  return TYPE_CN_TO_EN[type] || type
}

// 模块级数据缓存 — 返回列表时命中缓存避免重新查询 SQLite，增删改时失效
let _cachedMaterials = null
function _invalidateMaterialsCache() { _cachedMaterials = null }

export default function MaterialsPage() {
  const { query } = useDb()
  // /materials/:id 深链：详情栏直接定位到该条目
  const routeId = useParams().id
  const [materials, setMaterials] = useState([])

  // ── 同步初始化：仅 viewMode 从缓存恢复 ──
  const initViewMode = loadPageStateSync('materials')?.state?.viewMode
  const [search, setSearch] = useState('')
  const [viewMode, setViewMode] = useState(() => {
    if (initViewMode) return initViewMode
    try {
      const defs = JSON.parse(localStorage.getItem('default_view_mode') || '{}')
      if (defs.materials) return defs.materials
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
  const stateRef = useRef({ viewMode, search })
  stateRef.current = { viewMode, search }
  // 两栏布局后列表自成一栏滚动容器，快照必须落在它身上（<main> 不再滚动）
  const listScrollRef = useRef(null)
  const { restoring, readSaved, restore, saveNow, shouldRestore } = useScrollMemory('materials', {
    getState: () => stateRef.current,
    scrollerRef: listScrollRef,
  })

  // ── 挂载：返回则恢复（视图模式 + 滚动位置），从侧栏进入则置顶 ──
  useEffect(() => {
    if (!shouldRestore()) {
      const main = listScrollRef.current
      if (main) main.scrollTop = 0
      try {
        const defs = JSON.parse(localStorage.getItem('default_view_mode') || '{}')
        if (defs.materials) setViewMode(defs.materials)
      } catch (_) {}
      loadData()
      return undefined
    }
    let cancelled = false
    ;(async () => {
      // 从详情页返回，模块缓存可能已过期，强制刷新
      _invalidateMaterialsCache()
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
    if (_cachedMaterials) { setMaterials(_cachedMaterials); return }
    const result = await query('SELECT * FROM materials ORDER BY id')
    const data = (result.data || []).map(r => ({ ...r, type: normalizeType(r.type) }))
    _cachedMaterials = data
    setMaterials(data)
  }

  // 开发者工具栏的材料爬虫写库后，模块缓存不会自己失效：回源刷新列表，
  // 当前选中项由 useSplitDetail 保持不变。
  useEffect(() => {
    const onChanged = () => {
      _invalidateMaterialsCache()
      loadData()
    }
    window.addEventListener('material-data-changed', onChanged)
    return () => window.removeEventListener('material-data-changed', onChanged)
  }, [])

  // 详情不再跳页：点卡片只把右侧详情栏切到这一条
  const splitRef = useRef(null)
  const navigateToDetail = useCallback((id) => {
    saveNow()
    splitRef.current?.setActiveId(id)
  }, [saveNow])
  // 稳定引用：卡片是 memo 的，若每次渲染新建箭头函数会让 memo 完全失效，
  // 于是任意状态变化（搜索输入、右键菜单开合、勾选）都会重渲染全部卡片。
  const handleCardContextMenu = useCallback((e, mat) => {
    e.preventDefault()
    setContextMenu({ x: e.clientX, y: e.clientY, mat })
  }, [])
  const handleRowContextMenu = useCallback((e, row) => {
    e.preventDefault()
    setContextMenu({ x: e.clientX, y: e.clientY, mat: row })
  }, [])

  function openAdd() { setEditing(null); setForm({ id: 0, type: 'common', rarity: 1, sort_order: 0 }); setModalOpen(true) }
  function openEdit(row) { setEditing(row); setForm({ ...row, type: normalizeType(row.type) }); setModalOpen(true) }

  async function handleSave() {
    if (editing) {
      const newId = Number(form.id)
      const oldId = editing.id
      if (newId !== oldId) {
        // 检查 ID 重复
        const dup = await query('SELECT COUNT(*) as cnt FROM materials WHERE id = ?', [newId])
        if (dup.data?.[0]?.cnt > 0) { alert(`ID ${newId} 已存在，请使用其他 ID`); return }
        // 关闭外键检查以允许级联修改 ID
        await query('PRAGMA foreign_keys = OFF')
        try {
          await query('UPDATE character_ascension_materials SET material_id = ? WHERE material_id = ?', [newId, oldId])
          await query('UPDATE character_talent_materials SET material_id = ? WHERE material_id = ?', [newId, oldId])
          await query('UPDATE weapon_ascension_materials SET material_id = ? WHERE material_id = ?', [newId, oldId])
          await query('UPDATE food_materials SET material_id = ? WHERE material_id = ?', [newId, oldId])
        } finally {
          await query('PRAGMA foreign_keys = ON')
        }
      }
      const keys = Object.keys(form)
      const sets = keys.map(k => `${k} = ?`).join(', ')
      await query(`UPDATE materials SET ${sets} WHERE id = ?`, [...keys.map(k => form[k]), oldId])
    } else {
      const newId = Number(form.id)
      const dup = await query('SELECT COUNT(*) as cnt FROM materials WHERE id = ?', [newId])
      if (dup.data?.[0]?.cnt > 0) { alert(`ID ${newId} 已存在，请使用其他 ID`); return }
      const keys = Object.keys(form)
      await query(`INSERT INTO materials (${keys.join(', ')}) VALUES (${keys.map(() => '?').join(', ')})`, keys.map(k => form[k]))
    }
    setModalOpen(false); _invalidateMaterialsCache(); loadData()
  }

  async function handleDelete(row) {
    if (!confirm(`确定删除物品「${row.name_zh}」？`)) return
    await query('DELETE FROM materials WHERE id = ?', [row.id])
    _invalidateMaterialsCache(); loadData()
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
    if (ids.every(id => selected.has(id))) {
      setSelected(new Set())
    } else {
      setSelected(new Set(ids))
    }
  }

  async function handleBulkDelete() {
    if (selected.size === 0) return
    if (!confirm(`确定删除选中的 ${selected.size} 个物品？此操作不可撤销。`)) return
    const ids = [...selected]
    await query(`DELETE FROM materials WHERE id IN (${ids.map(() => '?').join(',')})`, ids)
    setSelected(new Set())
    _invalidateMaterialsCache(); loadData()
  }

  // 记忆化搜索过滤：此前每次渲染都会生成新数组，导致 useSortFilter 的
  // processed 每次都重算并换新引用，所有卡片随之重渲染。
  const filtered = useMemo(() => materials.filter(m =>
    !search || m.name_zh.includes(search) || (m.name_en || '').toLowerCase().includes(search.toLowerCase())
  ), [materials, search])

  // 同步选中物品到 DevToolbar
  useEffect(() => {
    const selectedData = materials.filter(m => selected.has(m.id))
    window.dispatchEvent(new CustomEvent('devtoolbar-material-selection', { detail: selectedData }))
  }, [selected, materials])

  // 炼武秘境关联索引（摹忆中枢变更时自动刷新）
  const domainIndex = useDomainSources()
  // ref 让 columns（useMemo 固定引用）内部的 render 始终读到最新索引，避免同步刷新触发全量重排
  const domainIndexRef = useRef(domainIndex)
  domainIndexRef.current = domainIndex

  // 表格/画廊列定义 — useMemo 固定引用，避免每次渲染重建导致 useSortFilter 全量重排
  const columns = useMemo(() => [
    { key: 'image', label: '', width: '64px', render: row => <MatThumb filename={row.image} rarity={row.rarity} /> },
    { key: 'id', label: 'ID', width: '60px',
      render: row => <span className="text-xs text-surface-400 font-mono">{row.id}</span>,
      filterType: 'text' },
    { key: 'rarity', label: '稀有度', width: '70px',
      render: row => <span className={RARITY_COLOR[row.rarity] || 'text-amber-400'}>{RARITY_STARS[row.rarity]}</span>,
      filterType: 'select', filterOptions: [1, 2, 3, 4, 5], filterLabel: v => '★'.repeat(v) },
    { key: 'name_zh', label: '名称',
      render: row => <span className="font-medium text-white hover:text-primary-400 cursor-pointer transition-colors" onClick={() => navigateToDetail(row.id)}>{row.name_zh}</span>,
      filterType: 'text' },
    { key: 'type', label: '类型', width: '100px',
      render: row => <span className="inline-block text-xs px-2 py-0.5 rounded-full bg-surface-700 text-surface-300">{MATERIAL_TYPES[row.type] || row.type}</span>,
      filterType: 'select', filterValue: v => MATERIAL_TYPES[v] || v,
      filterOptions: () => Object.entries(MATERIAL_TYPES).map(([k, v]) => ({ value: k, label: v })) },
    { key: 'source', label: '获取来源', render: row => (
      <SourceCell source={row.source} domains={domainIndexRef.current.materials.get(row.id)} />
    ), filterType: 'text' },
    { key: 'description_zh', label: '说明',
      render: row => <span className="text-xs text-surface-500 max-w-xs line-clamp-2"><ColoredText text={row.description_zh || '-'} /></span>, filterType: 'text' },
  ], [])

  const {
    sortKeys, setSortKeys, handleSort, removeSort, clearSorts, reorderSorts,
    filters, setFilter, clearFilters,
    showFilters, setShowFilters, filterableCols, filterOptions,
    processed, activeFilterCount,
  } = useSortFilter(filtered, columns)

  // 排序/筛选变化时通知懒加载图片重新检查视口（挂载时跳过，见 useLazyImage 注释）
  const lazySyncDone = useRef(false)
  useEffect(() => {
    if (!lazySyncDone.current) { lazySyncDone.current = true; return }
    bumpLazyRevision()
  }, [sortKeys, filters])

  // 用 ref 保持最新状态
  stateRef.current = { viewMode, search, sortKeys, filters }

  // ── 两栏布局：左列表 + 右详情栏 ──
  const split = useSplitDetail({
    storageKey: 'materials',
    items: processed,
    initialId: routeId,
    enabled: !restoring,
    listRef: listScrollRef,
  })

  // 画廊卡片大小：默认最小格宽 96px（基准库 settings.gallery_card_size 可调）× 本机缩放；
  // Ctrl+滚轮绑在左列滚动容器上 —— 指针在列表里就能缩放（见 hooks/useGallerySize.js）
  const gallery = useGallerySize('materials', {
    min: 96, gap: 4, max: 16, minCols: 4, wheelRef: split.listRef, imageBase: 256,
  })

  // 左列列数：写进左列滚动容器（--list-cols），画廊网格用 gridCols(cols, gallery.opts, LIST_COLS_VAR) 消费；
  // 写入发生在 ResizeObserver 回调里（paint 之前），所以本页打开/详情栏开合时不会闪一帧
  const cols = useListColumns({ ref: split.listRef, opts: gallery.opts })
  splitRef.current = split
  const activeMaterial = split.activeId != null ? materials.find(m => m.id === split.activeId) : null

  return (
    <>
    <SplitDetail
      state={split}
      storageKey="materials"
      className="gap-3 p-6"
      detailTitle={activeMaterial?.name_zh || '物品详情'}
      detail={<MaterialDetailPanel id={split.activeId} />}
      list={(listWidth) => (
      <div className={restoring ? 'opacity-0' : 'opacity-100 transition-opacity duration-100'}>
      <div className="flex flex-wrap items-center justify-between gap-y-2 mb-4">
        <div><h1 className="text-lg font-semibold tracking-tight">背包</h1><p className="text-xs text-surface-500 mt-0.5">{processed.length} 条记录</p></div>
        <div className="flex items-center gap-2">
          <div className="flex items-center rounded-lg bg-surface-800 border border-surface-700 p-0.5">
            <button onClick={() => setViewMode('table')} className={`p-1.5 rounded-md transition-colors ${viewMode === 'table' ? 'bg-surface-700 text-white' : 'text-surface-400 hover:text-surface-200'}`}><LayoutList className="w-3.5 h-3.5" /></button>
            <button onClick={() => setViewMode('gallery')} className={`p-1.5 rounded-md transition-colors ${viewMode === 'gallery' ? 'bg-surface-700 text-white' : 'text-surface-400 hover:text-surface-200'}`}><LayoutGrid className="w-3.5 h-3.5" /></button>
          </div>
          {viewMode === 'gallery' && <GallerySizeControl {...gallery} />}
          <SearchBar value={search} onChange={setSearch} placeholder="搜索物品..." />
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
          selectable
          selectedIds={selected}
          onToggleSelect={toggleSelect}
          onToggleSelectAll={toggleSelectAll}
          onBulkDelete={handleBulkDelete}
          onRowClick={row => navigateToDetail(row.id)} onRowContextMenu={handleRowContextMenu} itemIdKey="id"
        />
      ) : (
        <div className="grid gap-1" style={{ gridTemplateColumns: gridCols(cols, gallery.opts, LIST_COLS_VAR), '--gallery-card-h': `${gallery.cardHeight}px` }}>
          {processed.map(m => (
            <MatGalleryCard
              key={m.id}
              mat={m}
              imgWidth={gallery.imgWidth}
              rarityStars={RARITY_STARS}
              rarityColor={RARITY_COLOR}
              bgStyle={RARITY_BG_STYLES[m.rarity || 1]}
              onNavigate={navigateToDetail}
              onContextMenu={handleCardContextMenu}
            />
          ))}
          {processed.length === 0 && (
            <div className="col-span-full py-16 text-center text-surface-500 text-sm">
              {materials.length === 0 ? '暂无物品数据' : '没有匹配筛选条件的结果'}
            </div>
          )}
        </div>
      )}


      {/* 右键菜单 */}
      {contextMenu && (
        <div className="fixed z-[300] w-40 py-1 rounded-xl bg-surface-900/95 backdrop-blur-xl border border-white/10 shadow-2xl animate-scale-in"
          style={{ left: Math.min(contextMenu.x, window.innerWidth - 170), top: Math.min(contextMenu.y, window.innerHeight - 100) }}
          onClick={e => e.stopPropagation()}>
          <button onClick={() => { openEdit(contextMenu.mat); setContextMenu(null) }}
            className="w-full flex items-center gap-2.5 px-3.5 py-2 text-xs text-surface-300 hover:bg-white/10 transition-colors">
            <svg xmlns="http://www.w3.org/2000/svg" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M17 3a2.83 2.83 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5Z"/></svg>
            编辑
          </button>
          <button onClick={() => { if (window.confirm(`确认删除物品「${contextMenu.mat.name_zh}」？此操作不可撤销。`)) handleDelete(contextMenu.mat); setContextMenu(null) }}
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

      <EditModal isOpen={modalOpen} onClose={() => setModalOpen(false)} onSave={handleSave} title={editing ? `编辑物品 - ${editing.name_zh}` : '添加物品'}>
        <div className="grid grid-cols-2 gap-x-6">
          <FormInput label="ID" value={form.id ?? 0} onChange={v => setForm({ ...form, id: v === '' ? 0 : Number(v) })} />
          <FormInput label="中文名" value={form.name_zh} onChange={v => setForm({ ...form, name_zh: v })} />
          <FormInput label="英文名" value={form.name_en} onChange={v => setForm({ ...form, name_en: v })} />
          <FormSelect label="类型" value={form.type} onChange={v => setForm({ ...form, type: v })} options={Object.entries(MATERIAL_TYPES).map(([k, v]) => ({ value: k, label: v }))} />
          <FormInput label="稀有度 (1-5)" value={form.rarity} onChange={v => setForm({ ...form, rarity: Number(v) })} type="number" />
        </div>
        <FormInput label="说明" value={form.description_zh} onChange={v => setForm({ ...form, description_zh: v })} multiline />
        <div className="grid grid-cols-2 gap-x-6">
          <FormInput label="获取来源" value={form.source} onChange={v => setForm({ ...form, source: v })} />
          <FormInput label="用途" value={form.usage} onChange={v => setForm({ ...form, usage: v })} multiline />
        </div>
        <ImagePicker label="物品图片" currentImage={form.image} onSelect={v => setForm({ ...form, image: v })} onRemove={() => setForm({ ...form, image: null })} />
      </EditModal>
    </>
  )
}

// ── 辅助组件 ──

function MatThumb({ filename, rarity }) {
  const { ref, src } = useLazyImage(filename, 256)
  const bgStyle = RARITY_BG_STYLES[rarity || 1]
  return (
    <div ref={ref} className="w-10 h-10 rounded-lg overflow-hidden shrink-0 flex items-center justify-center" style={bgStyle}>
      {src ? <img src={src} alt="" className="w-7 h-7 object-contain drop-shadow-md" /> : <Package className="w-5 h-5 text-surface-500" />}
    </div>
  )
}

function MatThumbGallery({ filename, imgWidth = 256 }) {
  const { ref, src } = useLazyImage(filename, imgWidth)
  return (
    <div ref={ref} className="w-full h-full flex items-center justify-center">
      {src ? <img src={src} alt="" className="max-w-[85%] max-h-[85%] object-contain drop-shadow-md" /> : null}
    </div>
  )
}

// React.memo 画廊卡片 — 先检查 rarity 变化（最可能改变），再深层比较，避免筛选/排序变化时的全量重渲染
const MatGalleryCard = memo(function MatGalleryCard({ mat, imgWidth, rarityStars, rarityColor, bgStyle, onNavigate, onContextMenu }) {
  return (
    <div data-item-id={mat.id} onClick={() => onNavigate(mat.id)}
      onContextMenu={(e) => onContextMenu(e, mat)}
      className="group relative rounded-lg overflow-hidden border border-surface-700/50 bg-surface-800/50 hover:border-primary-500/50 hover:scale-105 transition-all duration-200 cursor-pointer"
      style={{ contentVisibility: 'auto', containIntrinsicSize: 'auto var(--gallery-card-h, 90px)' }}>
      <div className="aspect-square relative flex items-center justify-center p-1.5" style={bgStyle}>
        {mat.image ? <MatThumbGallery filename={mat.image} imgWidth={imgWidth} /> : <Package className="w-6 h-6 text-surface-500" />}
      </div>
      <div className="px-1.5 pb-1.5">
        <p className="text-[10px] font-semibold text-white break-words leading-tight line-clamp-2">{mat.name_zh}</p>
        <p className={`text-[9px] ${rarityColor[mat.rarity] || 'text-surface-400'}`}>{rarityStars[mat.rarity]}</p>
      </div>
    </div>
  )
})

