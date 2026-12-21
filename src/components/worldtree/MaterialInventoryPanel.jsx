import { useEffect, useMemo, useRef, useState } from 'react'
import { Boxes, FileJson, Search } from 'lucide-react'
import { useDb } from '../../context/DbContext'
import { useLazyImage } from '../../hooks/useLazyImage'

const TYPE_LABELS = {
  valuable: '贵重物品',
  cooking: '食材',
  local_specialty: '区域特产',
  common: '通用材料',
  character_ascension: '角色突破素材',
  event: '活动材料',
}
const RARITY_BG = { 5: 'from-amber-500/25 via-yellow-700/10 to-surface-900', 4: 'from-purple-500/25 via-violet-700/10 to-surface-900', 3: 'from-blue-500/20 via-sky-700/10 to-surface-900' }

function Img({ filename, size = 64 }) {
  const { ref, src } = useLazyImage(filename, size)
  return (
    <div ref={ref} className="w-full h-full flex items-center justify-center">
      {src ? <img src={src} alt="" className="w-full h-full object-contain" draggable={false} /> : <Boxes className="w-1/2 h-1/2 text-surface-500" />}
    </div>
  )
}

export default function MaterialInventoryPanel({ good, onImportGood }) {
  const { query } = useDb()
  const [localMaterials, setLocalMaterials] = useState([])
  const [search, setSearch] = useState('')
  const [type, setType] = useState('')
  const [rarity, setRarity] = useState('')
  const [selectedItem, setSelectedItem] = useState(null)
  const [sort, setSort] = useState('id')
  const [visibleCount, setVisibleCount] = useState(120)
  const sentinelRef = useRef(null)

  useEffect(() => {
    let cancelled = false
    query('SELECT id, name_zh, type, rarity, image, description_zh, source, usage FROM materials ORDER BY type, rarity DESC, name_zh')
      .then((res) => { if (!cancelled) setLocalMaterials(res?.data || []) })
      .catch(() => {})
    return () => { cancelled = true }
  }, [query])

  const rows = useMemo(() => {
    const byId = new Map(localMaterials.map((item) => [Number(item.id), item]))
    return (good?.materials || []).map((item) => {
      const local = byId.get(Number(item.id))
      return {
        id: Number(item.id),
        count: Number(item.count) || 0,
        name: local?.name_zh || `物品 #${item.id}`,
        type: TYPE_LABELS[local?.type] || local?.type || '未分类',
        rarity: local?.rarity || 0,
        image: local?.image || null,
        description: local?.description_zh || '',
        source: local?.source || '',
        usage: local?.usage || '',
      }
    }).filter((item) => item.count > 0)
  }, [good, localMaterials])

  const types = useMemo(() => [...new Set(rows.map((item) => item.type))].sort((a, b) => a.localeCompare(b, 'zh')), [rows])
  const filtered = useMemo(() => {
    const needle = search.trim().toLowerCase()
    return rows.filter((item) => {
      if (type && item.type !== type) return false
      if (rarity && Number(item.rarity) !== Number(rarity)) return false
      if (needle && !`${item.name} ${item.type} ${item.id}`.toLowerCase().includes(needle)) return false
      return true
    }).sort((a, b) => {
      if (sort === 'rarity') return (b.rarity || 0) - (a.rarity || 0) || b.count - a.count
      if (sort === 'count') return b.count - a.count
      return a.id - b.id
    })
  }, [rows, search, type, rarity, sort])

  const visibleItems = filtered.slice(0, visibleCount)
  const hasMore = visibleItems.length < filtered.length
  const selected = filtered.includes(selectedItem) ? selectedItem : filtered[0] || null

  useEffect(() => { setVisibleCount(120) }, [search, type, rarity, sort])
  useEffect(() => {
    const node = sentinelRef.current
    if (!node || !hasMore) return undefined
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) setVisibleCount((count) => Math.min(count + 160, filtered.length))
    }, { rootMargin: '600px 0px' })
    observer.observe(node)
    return () => observer.disconnect()
  }, [hasMore, filtered.length, visibleCount])

  if (!good) {
    return (
      <div className="flex flex-col items-center justify-center py-12 gap-2 text-center">
        <FileJson className="w-8 h-8 text-surface-600" />
        <div className="text-[11px] text-surface-300">还没有 GOOD 数据</div>
        <button onClick={onImportGood} className="mt-1 px-2.5 py-1 rounded bg-green-600 hover:bg-green-500 text-white text-[10px]">导入 GOOD 数据</button>
      </div>
    )
  }

  if (!rows.length) {
    return (
      <div className="flex flex-col items-center justify-center py-12 gap-2 text-center">
        <Boxes className="w-8 h-8 text-surface-600" />
        <div className="text-[11px] text-surface-300">这份 GOOD 快照没有材料数据</div>
        <div className="text-[9px] text-surface-500 max-w-[340px]">材料需要新版 ggcapture / GGScanner 导出 `materials` 扩展字段；重新抓包并导入后即可查看。</div>
        <button onClick={onImportGood} className="mt-1 px-2.5 py-1 rounded bg-green-600 hover:bg-green-500 text-white text-[10px]">导入新的 GOOD 数据</button>
      </div>
    )
  }

  return (
    <div className="space-y-2.5">
      <div className="grid grid-cols-3 gap-1.5">
        <div className="rounded-lg border border-surface-700/40 bg-surface-800/40 px-2 py-1.5"><div className="text-[8px] text-surface-500">材料种类</div><div className="text-[16px] font-bold text-surface-100">{rows.length}</div></div>
        <div className="rounded-lg border border-surface-700/40 bg-surface-800/40 px-2 py-1.5"><div className="text-[8px] text-surface-500">总数量</div><div className="text-[16px] font-bold text-amber-300">{rows.reduce((sum, item) => sum + item.count, 0).toLocaleString('zh-CN')}</div></div>
        <div className="rounded-lg border border-surface-700/40 bg-surface-800/40 px-2 py-1.5"><div className="text-[8px] text-surface-500">分类</div><div className="text-[16px] font-bold text-surface-100">{types.length}</div></div>
      </div>

      <div className="flex flex-wrap items-center gap-1.5">
        <div className="flex items-center gap-1 px-2 py-1 rounded-lg bg-surface-800/60 border border-surface-700/40">
          <Search className="w-3 h-3 text-surface-500" />
          <input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="搜索材料名称 / ID"
            className="w-36 bg-transparent text-[10px] text-surface-200 placeholder:text-surface-600 focus:outline-none" />
        </div>
        <select value={type} onChange={(event) => setType(event.target.value)} className="max-w-[170px] px-1.5 py-1 rounded bg-surface-800/60 border border-surface-700/40 text-[9px] text-surface-300">
          <option value="">全部分类</option>{types.map((item) => <option key={item} value={item}>{item}</option>)}
        </select>
        <select value={rarity} onChange={(event) => setRarity(event.target.value)} className="px-1.5 py-1 rounded bg-surface-800/60 border border-surface-700/40 text-[9px] text-surface-300">
          <option value="">全部星级</option><option value="5">五星</option><option value="4">四星</option><option value="3">三星</option><option value="2">二星</option><option value="1">一星</option>
        </select>
        <select value={sort} onChange={(event) => setSort(event.target.value)} className="ml-auto px-1.5 py-1 rounded bg-surface-800/60 border border-surface-700/40 text-[9px] text-surface-300">
          <option value="id">按ID顺序</option><option value="rarity">按星级</option><option value="count">按数量</option>
        </select>
        <span className="text-[8px] text-surface-500">{filtered.length} 种</span>
      </div>

      <div className="flex gap-2 items-start">
        <div className="flex-1 min-w-0 space-y-2">
          <div className="grid gap-1.5 justify-start" style={{ gridTemplateColumns: 'repeat(auto-fill, 74px)' }}>
            {!visibleItems.length && <div className="col-span-full text-center text-[9px] text-surface-600 py-8">没有符合条件的材料</div>}
            {visibleItems.map((item) => (
              <button key={item.id} onClick={() => setSelectedItem(item)} title={`${item.name} ×${item.count}`}
                className={`relative rounded-lg border p-1 transition-all ${selected === item ? 'ring-2 ring-amber-300 border-amber-400/60' : 'border-surface-700/40 hover:border-amber-400/40'} bg-gradient-to-b ${RARITY_BG[item.rarity] || 'from-surface-800 to-surface-900'}`}>
                <div className="aspect-square"><Img filename={item.image} size={96} /></div>
                <div className="mt-0.5 text-center text-[10px] font-semibold text-surface-100">{item.count.toLocaleString('zh-CN')}</div>
              </button>
            ))}
          </div>
          {hasMore && <div ref={sentinelRef} className="h-6 text-center text-[8px] text-surface-600">继续向下滚动加载…</div>}
          <div className="flex items-center justify-between text-[9px] text-surface-500"><span>已显示 {visibleItems.length} / {filtered.length} 种</span>{!hasMore && <span>已到末尾</span>}</div>
        </div>

        <aside className="w-[300px] shrink-0 sticky top-0 max-h-[560px] overflow-y-auto rounded-lg border border-surface-700/50 bg-gradient-to-b from-surface-800 to-surface-900">
          {!selected ? <div className="p-3 text-center text-[9px] text-surface-600">选择一种材料查看详情</div> : (
            <>
              <div className={`px-2.5 py-1.5 border-b ${selected.rarity >= 4 ? 'bg-gradient-to-r from-purple-600/25 to-violet-700/10 border-purple-500/20' : 'bg-surface-700/40 border-surface-700/30'}`}>
                <span className="text-[9px] font-semibold text-surface-100">{selected.type}</span>
              </div>
              <div className="p-2">
                <div className="w-24 h-24 mx-auto"><Img filename={selected.image} size={200} /></div>
                <div className="mt-1 text-center text-[13px] font-semibold text-surface-100 leading-tight">{selected.name}</div>
                <div className="mt-0.5 text-center text-[8px] text-amber-300">{selected.rarity ? '★'.repeat(selected.rarity) : '—'}</div>
                <div className="mt-1 text-center text-[20px] font-bold text-surface-50">{selected.count.toLocaleString('zh-CN')}</div>
                <div className="text-center text-[7px] text-surface-500">持有数量 · ID {selected.id}</div>
                {selected.description && <div className="mt-2 text-[8px] text-surface-400 leading-relaxed max-h-[180px] overflow-y-auto">{selected.description}</div>}
                {selected.source && <div className="mt-1.5 border-t border-surface-700/30 pt-1 text-[7px] text-surface-500">来源：{selected.source}</div>}
                {selected.usage && <div className="mt-1 text-[7px] text-surface-500">用途：{selected.usage}</div>}
              </div>
            </>
          )}
        </aside>
      </div>
      <div className="text-[8px] text-surface-600">材料数量来自 GOOD `materials` 扩展；摩拉等货币不在游戏物品包里，通常抓不到。可在养成计算器的「填入已有材料」中选择账号自动填入（缺摩拉时保留原值）。</div>
    </div>
  )
}
