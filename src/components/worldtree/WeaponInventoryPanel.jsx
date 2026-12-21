import { useEffect, useMemo, useRef, useState } from 'react'
import { Lock, Search, Swords, UserRound } from 'lucide-react'
import { useLazyImage } from '../../hooks/useLazyImage'

const WEAPON_TYPES = { 1: '单手剑', 2: '弓', 3: '长柄武器', 4: '法器', 5: '大剑', 10: '单手剑', 11: '弓', 12: '长柄武器', 13: '法器', 14: '大剑' }
const RARITY_BG = { 5: 'from-amber-500/25 via-yellow-700/10 to-surface-900', 4: 'from-purple-500/25 via-violet-700/10 to-surface-900', 3: 'from-blue-500/20 via-sky-700/10 to-surface-900' }

function Img({ filename, size = 64 }) {
  const { ref, src } = useLazyImage(filename, size)
  return (
    <div ref={ref} className="w-full h-full flex items-center justify-center">
      {src ? <img src={src} alt="" draggable={false} className="w-full h-full object-contain" /> : <Swords className="w-1/2 h-1/2 text-surface-500" />}
    </div>
  )
}

function Avatar({ filename, name }) {
  const { ref, src } = useLazyImage(filename, 40)
  return (
    <div ref={ref} title={name || ''} className="w-6 h-6 rounded-full overflow-hidden border border-white/20 bg-surface-900/80 flex items-center justify-center">
      {src ? <img src={src} alt="" className="w-full h-full object-cover" /> : <UserRound className="w-3 h-3 text-surface-500" />}
    </div>
  )
}

function secondaryText(weapon) {
  if (!weapon.secondaryStat) return '—'
  const raw = String(weapon.maxSecondaryValue ?? '—')
  const percent = !/元素精通/.test(weapon.secondaryStat)
  return `${weapon.secondaryStat} ${raw}${percent && !raw.includes('%') ? '%' : ''}`
}

function cleanPassive(text) {
  return String(text || '')
    .replace(/\[color=#[^\]]+\]/gi, '')
    .replace(/\[\/color\]/gi, '')
}

export default function WeaponInventoryPanel({ good, onImportGood }) {
  const [search, setSearch] = useState('')
  const [type, setType] = useState('')
  const [rarity, setRarity] = useState('')
  const [lockedOnly, setLockedOnly] = useState(false)
  const [sort, setSort] = useState('rarity')
  const [visibleCount, setVisibleCount] = useState(120)
  const [selectedItem, setSelectedItem] = useState(null)
  const sentinelRef = useRef(null)
  const weapons = good?.weapons || []

  const filtered = useMemo(() => {
    const needle = search.trim().toLowerCase()
    const list = weapons.filter((weapon) => {
      if (type && Number(weapon.weaponTypeId) !== Number(type)) return false
      if (rarity && Number(weapon.rarity) !== Number(rarity)) return false
      if (lockedOnly && !weapon.lock) return false
      if (needle && !`${weapon.name || ''} ${weapon.nameEn || ''} ${weapon.locationName || ''}`.toLowerCase().includes(needle)) return false
      return true
    })
    list.sort((a, b) => {
      if (sort === 'level') return (b.level || 0) - (a.level || 0)
      if (sort === 'refinement') return (b.refinement || 0) - (a.refinement || 0)
      if (sort === 'type') return (a.weaponTypeId || 0) - (b.weaponTypeId || 0) || (b.rarity || 0) - (a.rarity || 0)
      return (b.rarity || 0) - (a.rarity || 0) || (b.level || 0) - (a.level || 0)
    })
    return list
  }, [weapons, search, type, rarity, lockedOnly, sort])

  const visibleItems = filtered.slice(0, visibleCount)
  const hasMore = visibleItems.length < filtered.length
  const selected = filtered.includes(selectedItem) ? selectedItem : filtered[0] || null

  useEffect(() => { setVisibleCount(120) }, [search, type, rarity, lockedOnly, sort])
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
        <Swords className="w-8 h-8 text-surface-600" />
        <div className="text-[11px] text-surface-300">还没有 GOOD 武器数据</div>
        <button onClick={onImportGood} className="mt-1 px-2.5 py-1 rounded bg-green-600 hover:bg-green-500 text-white text-[10px]">导入 GOOD 数据</button>
      </div>
    )
  }

  const typeOptions = [...new Set(Object.values(WEAPON_TYPES))]
  return (
    <div className="space-y-2.5">
      <div className="grid grid-cols-3 gap-1.5">
        <div className="rounded-lg border border-surface-700/40 bg-surface-800/40 px-2 py-1.5"><div className="text-[8px] text-surface-500">武器总数</div><div className="text-[16px] font-bold text-surface-100">{weapons.length}</div></div>
        <div className="rounded-lg border border-surface-700/40 bg-surface-800/40 px-2 py-1.5"><div className="text-[8px] text-surface-500">五星</div><div className="text-[16px] font-bold text-amber-300">{weapons.filter((item) => item.rarity === 5).length}</div></div>
        <div className="rounded-lg border border-surface-700/40 bg-surface-800/40 px-2 py-1.5"><div className="text-[8px] text-surface-500">已装备</div><div className="text-[16px] font-bold text-green-300">{weapons.filter((item) => item.location).length}</div></div>
      </div>

      <div className="flex flex-wrap items-center gap-1.5">
        <div className="flex items-center gap-1 px-2 py-1 rounded-lg bg-surface-800/60 border border-surface-700/40">
          <Search className="w-3 h-3 text-surface-500" />
          <input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="搜索武器 / 持有者"
            className="w-36 bg-transparent text-[10px] text-surface-200 placeholder:text-surface-600 focus:outline-none" />
        </div>
        <select value={type} onChange={(event) => setType(event.target.value)} className="px-1.5 py-1 rounded bg-surface-800/60 border border-surface-700/40 text-[9px] text-surface-300">
          <option value="">全部类型</option>
          {typeOptions.map((name) => <option key={name} value={Object.keys(WEAPON_TYPES).find((key) => WEAPON_TYPES[key] === name)}>{name}</option>)}
        </select>
        <select value={rarity} onChange={(event) => setRarity(event.target.value)} className="px-1.5 py-1 rounded bg-surface-800/60 border border-surface-700/40 text-[9px] text-surface-300">
          <option value="">全部星级</option><option value="5">五星</option><option value="4">四星</option><option value="3">三星</option>
        </select>
        <label className="flex items-center gap-1 px-1.5 py-1 rounded bg-surface-800/60 border border-surface-700/40 text-[9px] text-surface-300">
          <input type="checkbox" checked={lockedOnly} onChange={(event) => setLockedOnly(event.target.checked)} />仅锁定
        </label>
        <select value={sort} onChange={(event) => setSort(event.target.value)} className="ml-auto px-1.5 py-1 rounded bg-surface-800/60 border border-surface-700/40 text-[9px] text-surface-300">
          <option value="rarity">按星级</option><option value="level">按等级</option><option value="refinement">按精炼</option><option value="type">按类型</option>
        </select>
        <span className="text-[8px] text-surface-500">{filtered.length} 件</span>
      </div>

      <div className="flex gap-2 items-start">
        <div className="flex-1 min-w-0 space-y-2">
          <div className="grid gap-1.5 justify-start" style={{ gridTemplateColumns: 'repeat(auto-fill, 88px)' }}>
            {!visibleItems.length && <div className="col-span-full text-center text-[9px] text-surface-600 py-8">没有符合条件的武器</div>}
            {visibleItems.map((weapon, index) => (
              <button key={`${weapon.key}-${weapon.location}-${index}`} onClick={() => setSelectedItem(weapon)}
                title={`${weapon.name || weapon.key} · ${WEAPON_TYPES[weapon.weaponTypeId] || ''}`}
                className={`relative rounded-lg border p-1 text-left transition-all ${selected === weapon ? 'ring-2 ring-amber-300 border-amber-400/60' : 'border-surface-700/40 hover:border-amber-400/40'} bg-gradient-to-b ${RARITY_BG[weapon.rarity] || 'from-surface-800 to-surface-900'}`}>
                <div className="relative aspect-square">
                  <Img filename={weapon.simpleArt} size={112} />
                  {weapon.lock && <div className="absolute left-0 top-0 w-4 h-4 rounded bg-surface-950/70 border border-white/10 flex items-center justify-center"><Lock className="w-2.5 h-2.5 text-amber-300" /></div>}
                  {weapon.location && <div className="absolute -right-1 -top-1 w-6 h-6 z-10 rounded-full shadow-md shadow-black/50"><Avatar filename={weapon.locationImage} name={weapon.locationName || weapon.location} /></div>}
                </div>
                <div className="mt-0.5 text-center text-[12px] font-bold text-surface-100">Lv.{weapon.level}</div>
              </button>
            ))}
          </div>
          {hasMore && <div ref={sentinelRef} className="h-6 text-center text-[8px] text-surface-600">继续向下滚动加载…</div>}
          <div className="flex items-center justify-between text-[9px] text-surface-500"><span>已显示 {visibleItems.length} / {filtered.length}</span>{!hasMore && <span>已到末尾</span>}</div>
        </div>

        <aside className="w-[300px] shrink-0 sticky top-0 max-h-[560px] overflow-y-auto rounded-lg border border-surface-700/50 bg-gradient-to-b from-surface-800 to-surface-900">
          {!selected ? <div className="p-3 text-center text-[9px] text-surface-600">选择一件武器查看详情</div> : (
            <>
              <div className={`px-2.5 py-1.5 flex items-center justify-between border-b ${selected.rarity === 5 ? 'bg-gradient-to-r from-amber-600/30 to-yellow-700/10 border-amber-500/20' : selected.rarity === 4 ? 'bg-gradient-to-r from-purple-600/30 to-violet-700/10 border-purple-500/20' : 'bg-surface-700/40 border-surface-700/30'}`}>
                <span className="text-[9px] font-semibold text-surface-100">{WEAPON_TYPES[selected.weaponTypeId] || '武器'}</span>
                {selected.lock && <Lock className="w-3 h-3 text-amber-300" />}
              </div>
              <div className="p-2">
                <div className="w-24 h-24 mx-auto"><Img filename={selected.simpleArt} size={220} /></div>
                <div className="mt-1 text-center text-[13px] font-semibold text-surface-100 leading-tight">{selected.name || selected.key}</div>
                <div className="mt-0.5 text-center text-[8px] text-amber-300">{'★'.repeat(selected.rarity || 0)}</div>
                <div className="mt-0.5 text-center text-[11px] text-surface-300">Lv.{selected.level} · 精炼 {selected.refinement || 1} 阶</div>

                <div className="mt-2 rounded-lg bg-surface-800/50 border border-surface-700/30 px-2 py-1.5 space-y-1">
                  <div className="flex items-center justify-between text-[9px]"><span className="text-surface-500">基础攻击力</span><span className="text-surface-100 font-semibold">{selected.maxBaseAtk ?? '—'}<span className="text-[7px] text-surface-500"> 满级</span></span></div>
                  <div className="flex items-center justify-between text-[9px]"><span className="text-surface-500">副属性</span><span className="text-surface-100 font-semibold">{secondaryText(selected)}</span></div>
                </div>

                {selected.passiveName && (
                  <div className="mt-2 border-t border-surface-700/30 pt-1.5">
                    <div className="text-[9px] font-medium text-amber-200">{selected.passiveName}</div>
                    {selected.passiveDescription && <div className="mt-0.5 text-[8px] text-surface-400 leading-relaxed line-clamp-5">{cleanPassive(selected.passiveDescription)}</div>}
                  </div>
                )}

                <div className="mt-2 flex items-center gap-1.5 border-t border-surface-700/30 pt-1.5">
                  <Avatar filename={selected.locationImage} name={selected.locationName || selected.location} />
                  <div className="min-w-0"><div className="text-[8px] text-surface-500">装备者</div><div className="text-[9px] text-surface-200 truncate">{selected.locationName || selected.location || '未装备'}</div></div>
                </div>
                <div className="mt-1 text-[7px] text-surface-600">基础攻击力/副属性显示满级数值（GOOD 只有等级，不提供逐级面板）。</div>
              </div>
            </>
          )}
        </aside>
      </div>
    </div>
  )
}
