import { Fragment, useEffect, useMemo, useRef, useState } from 'react'
import {
  Crown, Feather, FileJson, Flower2, Hourglass,
  Lock, Search, Sparkles, UserRound, Wine,
} from 'lucide-react'
import { useLazyImage } from '../../hooks/useLazyImage'
import artifactMainStats from '../../data/artifact-main-stats.json'
import { formatMainStat } from '../../utils/artifactStats.mjs'

const SLOT_ICON = {
  flower: Flower2,
  plume: Feather,
  sands: Hourglass,
  goblet: Wine,
  circlet: Crown,
}
const SLOT_ORDER = ['flower', 'plume', 'sands', 'goblet', 'circlet']
const SLOT_NAME = { flower: '生之花', plume: '死之羽', sands: '时之沙', goblet: '空之杯', circlet: '理之冠' }
const PERCENT_STATS = new Set([
  'hp_', 'atk_', 'def_', 'enerRech_', 'critRate_', 'critDMG_', 'heal_', 'physical_', 'physical_dmg_',
  'anemo_dmg_', 'geo_dmg_', 'electro_dmg_', 'hydro_dmg_', 'pyro_dmg_', 'cryo_dmg_', 'dendro_dmg_',
])

function statValue(item) {
  const value = Number(item.value)
  const text = Number.isFinite(value) ? (Math.round(value * 10) / 10).toString() : String(item.value ?? '')
  return PERCENT_STATS.has(item.key) ? `${text}%` : text
}

function ArtifactImage({ filename, fallback: Fallback, size = 64, className = '' }) {
  const { ref, src } = useLazyImage(filename, size)
  return (
    <div ref={ref} className={`flex items-center justify-center overflow-hidden ${className}`}>
      {src
        ? <img src={src} alt="" draggable={false} className="w-full h-full object-contain" />
        : Fallback ? <Fallback className="w-1/2 h-1/2 opacity-70" /> : null}
    </div>
  )
}

function LazyAvatar({ filename, name, size = 20 }) {
  const { ref, src } = useLazyImage(filename, size)
  return (
    <div ref={ref} title={name || ''} className="w-full h-full rounded-full overflow-hidden bg-surface-900/80 border border-white/20 flex items-center justify-center">
      {src
        ? <img src={src} alt="" draggable={false} className="w-full h-full object-cover object-top" />
        : <UserRound className="w-3 h-3 text-surface-400" />}
    </div>
  )
}

function Stars({ rarity }) {
  if (!rarity) return null
  return <span className="text-amber-400 tracking-tighter">{'★'.repeat(rarity)}</span>
}

function EmptyGood({ onImportGood }) {
  return (
    <div className="flex flex-col items-center justify-center py-12 gap-2 text-center">
      <FileJson className="w-8 h-8 text-surface-600" />
      <div className="text-[11px] text-surface-300">还没有 GOOD 数据</div>
      <div className="text-[9px] text-surface-500 max-w-[320px]">
        圣遗物背包需要 GOOD 快照（扫码接口只返回已装备的圣遗物）。导入 GGScanner / ggcapture 的 result.json 后，这里会显示全部圣遗物。
      </div>
      <button onClick={onImportGood} className="mt-1 px-2.5 py-1 rounded bg-green-600 hover:bg-green-500 text-white text-[10px]">
        导入 GOOD 数据
      </button>
    </div>
  )
}

function ArtifactCard({ item, selected, onClick }) {
  const Icon = SLOT_ICON[item.slotKey] || Flower2
  return (
    <button onClick={onClick} title={`${item.pieceName || item.setName || ''} · ${item.slotName || SLOT_NAME[item.slotKey] || ''}`}
      className={`relative rounded-lg border p-1 text-left transition-all ${
        selected ? 'ring-2 ring-amber-300 border-amber-400/60' : 'border-surface-700/40 hover:border-amber-400/40'
      } ${
        item.rarity === 5 ? 'bg-gradient-to-b from-amber-500/25 via-yellow-700/10 to-surface-900' :
        item.rarity === 4 ? 'bg-gradient-to-b from-purple-500/25 via-violet-700/10 to-surface-900' :
        'bg-gradient-to-b from-surface-700/40 to-surface-900'
      }`}>
      <div className="relative aspect-square">
        <ArtifactImage filename={item.iconImage || item.setImage} fallback={Icon} size={96} className="w-full h-full" />
        {item.lock && <div className="absolute left-0 top-0 w-4 h-4 rounded bg-surface-950/70 border border-white/10 flex items-center justify-center"><Lock className="w-2.5 h-2.5 text-amber-300" /></div>}
        {item.location && (
          <div className="absolute -right-1 -top-1 w-6 h-6 z-10 rounded-full shadow-md shadow-black/50">
            <LazyAvatar filename={item.locationImage} name={item.locationName || item.location} size={48} />
          </div>
        )}
        {item.astralMark && <div className="absolute right-0 bottom-0 w-3.5 h-3.5 rounded-full bg-purple-600/80 border border-purple-300/40 flex items-center justify-center"><Sparkles className="w-2 h-2 text-white" /></div>}
      </div>
      <div className="mt-0.5 text-center text-[11px] font-bold text-surface-100">+{item.level || 0}</div>
    </button>
  )
}

function ArtifactDetail({ item }) {
  if (!item) {
    return <aside className="w-[300px] shrink-0 rounded-lg border border-surface-700/40 bg-surface-800/30 p-3 text-center text-[9px] text-surface-600">选择一件圣遗物查看详情</aside>
  }
  const Icon = SLOT_ICON[item.slotKey] || Flower2
  const mainStatValue = formatMainStat(artifactMainStats, item.rarity, item.level, item.mainStatKey)
  return (
    <aside className="w-[300px] shrink-0 sticky top-0 max-h-[560px] overflow-y-auto rounded-lg border border-surface-700/50 bg-gradient-to-b from-surface-800 to-surface-900">
      <div className={`px-2.5 py-1.5 flex items-center justify-between border-b ${item.rarity === 5 ? 'bg-gradient-to-r from-amber-600/30 to-yellow-700/10 border-amber-500/20' : item.rarity === 4 ? 'bg-gradient-to-r from-purple-600/30 to-violet-700/10 border-purple-500/20' : 'bg-surface-700/40 border-surface-700/30'}`}>
        <span className="text-[9px] font-semibold text-surface-100">{item.slotName || SLOT_NAME[item.slotKey]}</span>
        <div className="flex items-center gap-1">
          {item.lock && <Lock className="w-3 h-3 text-amber-300" />}
          {item.astralMark && <Sparkles className="w-3 h-3 text-purple-300" />}
        </div>
      </div>
      <div className="p-2">
        <ArtifactImage filename={item.iconImage || item.setImage} fallback={Icon} size={180} className="w-24 h-24 mx-auto drop-shadow-lg" />
        <div className="mt-1 text-center text-[13px] font-semibold text-surface-100 leading-tight">
          {item.pieceName || item.setName} <span className="text-amber-200">+{item.level}</span>
        </div>
        <div className="mt-0.5 text-center text-[8px]"><Stars rarity={item.rarity} /></div>
        <div className="text-center text-[8px] text-surface-500 truncate">{item.setName || item.setKey}</div>

        <div className="mt-1 text-center">
          <div className="text-[8px] text-surface-500">主词条</div>
          <div className="text-[12px] text-surface-300">{item.mainStatName || '—'}</div>
          <div className="text-[20px] font-bold text-surface-50">{mainStatValue || '—'}</div>
        </div>

        <div className="mt-2 border-t border-surface-700/30 pt-1.5">
          {item.substats.length ? (
            <div className="grid grid-cols-[auto_auto] justify-center gap-x-5 gap-y-1 text-[10px]">
              {item.substats.map((stat) => {
                const hits = stat.rollCount == null ? null : Math.max(0, stat.rollCount - 1)
                return (
                  <Fragment key={`${stat.key}-${stat.value}`}>
                    <span className="flex items-center justify-end gap-1 text-surface-400"
                      title={stat.rolls?.length ? `初始 ${stat.initialValue ?? stat.rolls[0]} · 每次强化 ${stat.rolls.map((value) => Math.round(value * 10) / 10).join(' / ')}` : undefined}>
                      {stat.name}
                      {hits > 0 && <span title={`强化命中 ${hits} 次`} className="inline-flex h-4 w-4 items-center justify-center rounded-full bg-amber-500/20 text-[8px] font-medium text-amber-300">{hits}</span>}
                    </span>
                    <span className="text-left font-mono text-surface-200">+{statValue(stat)}</span>
                  </Fragment>
                )
              })}
            </div>
          ) : (
            <div className="text-[8px] text-surface-600">无副词条</div>
          )}
        </div>

        {(item.elixirCrafted || item.totalRolls != null || item.unactivatedSubstats?.length > 0) && (
          <div className="mt-1.5 flex flex-wrap gap-1 text-[7px]">
            {item.elixirCrafted && <span className="px-1 py-0.5 rounded bg-purple-500/10 border border-purple-500/25 text-purple-300">圣化之油</span>}
            {item.totalRolls != null && <span className="px-1 py-0.5 rounded bg-surface-800 border border-surface-700/40 text-surface-400">副词条 {item.totalRolls} 次</span>}
            {item.unactivatedSubstats?.length > 0 && <span className="px-1 py-0.5 rounded bg-surface-800 border border-surface-700/40 text-surface-400">未激活 {item.unactivatedSubstats.map((stat) => stat.name).join(' / ')}</span>}
          </div>
        )}

        <div className="mt-2 flex items-center gap-1.5 border-t border-surface-700/30 pt-1.5">
          <div className="w-6 h-6">
            <LazyAvatar filename={item.locationImage} name={item.locationName || item.location} size={40} />
          </div>
          <div className="min-w-0">
            <div className="text-[8px] text-surface-500">持有者</div>
            <div className="text-[9px] text-surface-200 truncate">{item.locationName || item.location || '未装备'}</div>
          </div>
        </div>

        <div className="mt-2 border-t border-surface-700/30 pt-1.5">
          <div className="text-[8px] text-surface-500">套装效果</div>
          {item.twoPieceBonus && <div className="mt-0.5 text-[7px] text-surface-500 line-clamp-1">2件套：{item.twoPieceBonus}</div>}
          {item.fourPieceBonus && <div className="mt-0.5 text-[7px] text-surface-500 line-clamp-1">4件套：{item.fourPieceBonus}</div>}
        </div>
      </div>
    </aside>
  )
}

export default function ArtifactInventoryPanel({ good, onImportGood }) {
  const [search, setSearch] = useState('')
  const [slot, setSlot] = useState('')
  const [setKey, setSetKey] = useState('')
  const [rarity, setRarity] = useState('')
  const [lockedOnly, setLockedOnly] = useState(false)
  const [fiveStarOnly, setFiveStarOnly] = useState(false)
  const [sort, setSort] = useState('level-set-slot')
  const [visibleCount, setVisibleCount] = useState(120)
  const [selectedItem, setSelectedItem] = useState(null)
  const sentinelRef = useRef(null)

  const artifacts = good?.artifacts || []
  const sets = useMemo(() => {
    const map = new Map()
    for (const item of artifacts) {
      if (!map.has(item.setKey)) map.set(item.setKey, item.setName || item.setKey)
    }
    return [...map.entries()].sort((a, b) => String(a[1]).localeCompare(String(b[1]), 'zh'))
  }, [artifacts])

  const filtered = useMemo(() => {
    const needle = search.trim().toLowerCase()
    const slotIndex = (key) => {
      const index = SLOT_ORDER.indexOf(key)
      return index < 0 ? 99 : index
    }
    const setOrder = (item) => {
      const id = Number(item.setId)
      return item.setId != null && Number.isFinite(id) ? id : 99999
    }
    const list = artifacts.filter((item) => {
      if (slot && item.slotKey !== slot) return false
      if (setKey && item.setKey !== setKey) return false
      if (rarity && Number(item.rarity) !== Number(rarity)) return false
      if (lockedOnly && !item.lock) return false
      if (fiveStarOnly && item.rarity !== 5) return false
      if (needle) {
        const text = [item.setName, item.pieceName, item.setKey, item.locationName, item.location, item.mainStatName].join(' ').toLowerCase()
        if (!text.includes(needle)) return false
      }
      return true
    })
    list.sort((a, b) => {
      if (sort === 'level') return (b.level || 0) - (a.level || 0)
      if (sort === 'set') return String(a.setName || a.setKey).localeCompare(String(b.setName || b.setKey), 'zh') || slotIndex(a.slotKey) - slotIndex(b.slotKey)
      if (sort === 'slot') return slotIndex(a.slotKey) - slotIndex(b.slotKey) || (b.level || 0) - (a.level || 0)
      if (sort === 'rarity') return (b.rarity || 0) - (a.rarity || 0) || (b.level || 0) - (a.level || 0)
      if (sort === 'owner') return String(a.locationName || '~').localeCompare(String(b.locationName || '~'), 'zh')
      // 默认：等级降序 → 套装 ID → 部位顺序（GOOD 没有单件 ID，套装 ID 是稳定替代）
      return (b.level || 0) - (a.level || 0)
        || (setOrder(b) - setOrder(a))
        || (slotIndex(a.slotKey) - slotIndex(b.slotKey))
    })
    return list
  }, [artifacts, search, slot, setKey, rarity, lockedOnly, fiveStarOnly, sort])

  const visibleItems = filtered.slice(0, visibleCount)
  const selected = filtered.includes(selectedItem) ? selectedItem : filtered[0] || null
  const hasMore = visibleItems.length < filtered.length

  useEffect(() => { setVisibleCount(120) }, [search, slot, setKey, rarity, lockedOnly, fiveStarOnly, sort])

  useEffect(() => {
    const node = sentinelRef.current
    if (!node || !hasMore) return undefined
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) {
        setVisibleCount((count) => Math.min(count + 160, filtered.length))
      }
    }, { rootMargin: '600px 0px' })
    observer.observe(node)
    return () => observer.disconnect()
  }, [hasMore, filtered.length, visibleCount])

  const resetPage = (setter) => (value) => { setter(value); setVisibleCount(120) }

  if (!good) return <EmptyGood onImportGood={onImportGood} />

  const fiveStar = artifacts.filter((item) => item.rarity === 5).length
  const locked = artifacts.filter((item) => item.lock).length
  const equipped = artifacts.filter((item) => item.location).length

  return (
    <div className="space-y-2.5">
      <div className="grid grid-cols-4 gap-1.5">
        {[
          { label: '圣遗物总数', value: artifacts.length },
          { label: '五星', value: fiveStar },
          { label: '已锁定', value: locked },
          { label: '已装备', value: equipped, sub: `${artifacts.length ? Math.round((equipped / artifacts.length) * 100) : 0}%` },
        ].map((item) => (
          <div key={item.label} className="rounded-lg border border-surface-700/40 bg-surface-800/40 px-2 py-1.5">
            <div className="text-[8px] text-surface-500">{item.label}</div>
            <div className="text-[15px] font-bold text-surface-100">{item.value}</div>
            {item.sub && <div className="text-[8px] text-surface-500">{item.sub}</div>}
          </div>
        ))}
      </div>

      <div className="flex flex-wrap items-center gap-1.5">
        <div className="flex items-center gap-1 px-2 py-1 rounded-lg bg-surface-800/60 border border-surface-700/40">
          <Search className="w-3 h-3 text-surface-500" />
          <input value={search} onChange={(event) => resetPage(setSearch)(event.target.value)}
            placeholder="搜索套装 / 单件 / 持有者"
            className="w-36 bg-transparent text-[10px] text-surface-200 placeholder:text-surface-600 focus:outline-none" />
        </div>
        <select value={slot} onChange={(event) => resetPage(setSlot)(event.target.value)}
          className="px-1.5 py-1 rounded bg-surface-800/60 border border-surface-700/40 text-[9px] text-surface-300">
          <option value="">全部部位</option>
          {SLOT_ORDER.map((key) => <option key={key} value={key}>{SLOT_NAME[key]}</option>)}
        </select>
        <select value={setKey} onChange={(event) => resetPage(setSetKey)(event.target.value)}
          className="max-w-[145px] px-1.5 py-1 rounded bg-surface-800/60 border border-surface-700/40 text-[9px] text-surface-300">
          <option value="">全部套装</option>
          {sets.map(([key, name]) => <option key={key} value={key}>{name}</option>)}
        </select>
        <select value={rarity} onChange={(event) => resetPage(setRarity)(event.target.value)}
          className="px-1.5 py-1 rounded bg-surface-800/60 border border-surface-700/40 text-[9px] text-surface-300">
          <option value="">全部星级</option>
          <option value="5">五星</option>
          <option value="4">四星</option>
          <option value="3">三星</option>
          <option value="2">二星</option>
          <option value="1">一星</option>
        </select>
        <label className="flex items-center gap-1 px-1.5 py-1 rounded bg-surface-800/60 border border-surface-700/40 text-[9px] text-surface-300">
          <input type="checkbox" checked={fiveStarOnly} onChange={(event) => resetPage(setFiveStarOnly)(event.target.checked)} />仅五星
        </label>
        <label className="flex items-center gap-1 px-1.5 py-1 rounded bg-surface-800/60 border border-surface-700/40 text-[9px] text-surface-300">
          <input type="checkbox" checked={lockedOnly} onChange={(event) => resetPage(setLockedOnly)(event.target.checked)} />仅锁定
        </label>
        <select value={sort} onChange={(event) => setSort(event.target.value)}
          className="ml-auto px-1.5 py-1 rounded bg-surface-800/60 border border-surface-700/40 text-[9px] text-surface-300">
          <option value="level-set-slot">默认：等级 / 套装ID（倒序） / 部位</option>
          <option value="level">按等级</option>
          <option value="set">按套装</option>
          <option value="slot">按部位</option>
          <option value="rarity">按星级</option>
          <option value="owner">按持有者</option>
        </select>
      </div>

      <div className="flex gap-2 items-start">
        <div className="flex-1 min-w-0 space-y-2">
          <div className="grid gap-1.5 justify-start" style={{ gridTemplateColumns: 'repeat(auto-fill, 72px)' }}>
            {!visibleItems.length && <div className="col-span-full text-center text-[9px] text-surface-600 py-8">没有符合条件的圣遗物</div>}
            {visibleItems.map((item, index) => (
              <ArtifactCard key={`${item.setKey}-${item.slotKey}-${index}`} item={item} selected={item === selected} onClick={() => setSelectedItem(item)} />
            ))}
          </div>
          {hasMore && <div ref={sentinelRef} className="h-6 text-center text-[8px] text-surface-600">继续向下滚动加载…</div>}

          <div className="flex items-center justify-between text-[9px] text-surface-500">
            <span>已显示 {visibleItems.length} / {filtered.length} 件（全部 {artifacts.length}）</span>
            {!hasMore && <span>已到末尾</span>}
          </div>
        </div>

        <ArtifactDetail item={selected} />
      </div>

      <div className="text-[8px] text-surface-600">默认排序：等级降序 → 套装 ID 倒序 → 部位。单页滚动，不翻页。主词条数值按稀有度/等级由本地表补全；副词条、等级、持有者、锁定状态来自快照。</div>
    </div>
  )
}
