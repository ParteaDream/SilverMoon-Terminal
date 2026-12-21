import { useMemo, useState } from 'react'
import { Boxes, MapPin, Sparkles } from 'lucide-react'
import {
  Badge, CHEST_META, Chevron, EmptyHint, LocalIcon, OCULUS_META, PaneCard, ProgressBar, fmtNumber,
} from './worldtreeShared'
import {
  averageRegionPercent, buildExploreRegions, collectRegionOfferings, explorePercent,
} from '../../utils/worldtreeExplore'

function SubArea({ name, pct }) {
  const value = Number(pct) || 0
  return (
    <div className="min-w-0">
      <div className="flex items-center justify-between gap-1.5 text-[10px]">
        <span className="truncate text-surface-400">{name}</span>
        <span className={`shrink-0 font-mono tabular-nums ${value >= 100 ? 'text-green-300' : 'text-surface-300'}`}>{value}%</span>
      </div>
      <ProgressBar value={value} tone={value >= 100 ? 'bg-green-400' : 'bg-green-500/60'} height="h-1" className="mt-1" />
    </div>
  )
}

function OfferingChips({ title, items, tone = 'bg-purple-500/10 text-purple-300 border-purple-500/20' }) {
  if (!items.length) return null
  return (
    <div>
      <div className="mb-1 text-[9px] text-surface-500">{title}</div>
      <div className="flex flex-wrap gap-1">
        {items.map((item) => (
          <Badge key={`${item.name}-${item.level}`} tone={tone}>
            {item.name}<span className="text-surface-500">Lv.{item.level}</span>
          </Badge>
        ))}
      </div>
    </div>
  )
}

function RegionCard({ region, expanded, onToggle }) {
  const { parent, groups, detailAreas, pct } = region
  const hasDetail = groups.length > 0 || detailAreas.length > 0
  const offerings = collectRegionOfferings(parent, groups)
  const isFull = pct >= 100
  const miniItems = [
    ...detailAreas.map((area) => ({ name: area.name, pct: area.pct })),
    ...groups.map((group) => ({ name: group.groupName, pct: group.pct })),
  ]
  const shownMini = miniItems.slice(0, 6)
  const hiddenMini = Math.max(0, miniItems.length - shownMini.length)

  return (
    <section className={`rounded-xl border bg-surface-800/30 overflow-hidden ${isFull ? 'border-green-500/20' : 'border-surface-700/40'}`}>
      <button
        type="button"
        onClick={hasDetail ? onToggle : undefined}
        aria-expanded={hasDetail ? expanded : undefined}
        className={`block w-full px-3.5 py-2.5 text-left transition-colors ${hasDetail ? 'cursor-pointer hover:bg-surface-800/60' : 'cursor-default'}`}
      >
        <div className="flex items-start gap-2">
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-1.5">
              {hasDetail && <Chevron open={expanded} />}
              <span className="text-[13px] font-semibold text-surface-100">{parent.name}</span>
              {isFull && <Badge tone="bg-green-500/10 text-green-300 border-green-500/20">已满探索</Badge>}
              {parent.seven_statue_level > 0 && (
                <Badge tone="bg-cyan-500/10 text-cyan-300 border-cyan-500/20">七天神像 Lv.{parent.seven_statue_level}</Badge>
              )}
              {parent.type === 'Reputation' && parent.level > 0 && (
                <Badge tone="bg-amber-500/10 text-amber-300 border-amber-500/20">声望 Lv.{parent.level}</Badge>
              )}
              {offerings.inline.map((offering) => (
                <Badge key={offering.name} tone="bg-purple-500/10 text-purple-300 border-purple-500/20">
                  {offering.name}<span className="text-surface-500">Lv.{offering.level}</span>
                </Badge>
              ))}
            </div>
            {!expanded && shownMini.length > 0 && (
              <div className="mt-1.5 flex flex-wrap gap-x-3 gap-y-1 text-[10px]">
                {shownMini.map((item, index) => (
                  <span key={`${item.name}-${index}`} className="text-surface-500">
                    {item.name}<span className={`ml-1 font-mono tabular-nums ${item.pct >= 100 ? 'text-green-300/80' : 'text-surface-400'}`}>{item.pct}%</span>
                  </span>
                ))}
                {hiddenMini > 0 && <span className="text-surface-600">+{hiddenMini}</span>}
              </div>
            )}
          </div>
          <span className={`shrink-0 text-[19px] leading-tight font-bold tabular-nums ${isFull ? 'text-green-300' : 'text-surface-100'}`}>
            {pct}%
          </span>
        </div>
        <ProgressBar value={pct} tone={isFull ? 'bg-gradient-to-r from-green-500 to-emerald-300' : 'bg-green-500/60'} className="mt-2" height="h-1.5" />
      </button>

      {expanded && hasDetail && (
        <div className="space-y-3 border-t border-surface-700/30 px-3.5 py-3">
          {detailAreas.length > 0 && (
            <div>
              <div className="mb-1.5 text-[9px] text-surface-500">主要区域</div>
              <div className="grid gap-x-4 gap-y-2 grid-cols-[repeat(auto-fit,minmax(170px,1fr))]">
                {detailAreas.map((area) => <SubArea key={area.name} name={area.name} pct={area.pct} />)}
              </div>
            </div>
          )}
          {groups.map((group, index) => {
            if (!group.entries.length) return null
            const groupDetails = group.subDetail.length > 0
              ? group.subDetail
              : group.entries.length > 1
                ? group.entries.map((entry) => ({
                  name: entry.name,
                  pct: entry.exploration_percentage != null ? explorePercent(entry.exploration_percentage) : group.pct,
                }))
                : []
            return (
              <div key={`${group.groupName}-${index}`}>
                <div className="mb-1.5 flex flex-wrap items-center gap-1.5 text-[9px] text-surface-500">
                  <span>{group.groupName}</span>
                  <span className={`font-mono tabular-nums ${group.pct >= 100 ? 'text-green-300' : 'text-surface-400'}`}>{group.pct}%</span>
                  {group.entries[0]?.seven_statue_level > 0 && (
                    <Badge tone="bg-cyan-500/10 text-cyan-300 border-cyan-500/20">七天神像 Lv.{group.entries[0].seven_statue_level}</Badge>
                  )}
                </div>
                {groupDetails.length > 0 ? (
                  <div className="grid gap-x-4 gap-y-2 grid-cols-[repeat(auto-fit,minmax(170px,1fr))]">
                    {groupDetails.map((area, areaIndex) => (
                      <SubArea key={`${area.name}-${areaIndex}`} name={area.name} pct={area.pct ?? explorePercent(area.exploration_percentage)} />
                    ))}
                  </div>
                ) : (
                  <div className="text-[10px] text-surface-500">区域完成度 {group.pct}%</div>
                )}
              </div>
            )
          })}
          <OfferingChips title="聚所" items={offerings.hidden} />
          <OfferingChips title="部族声望" items={offerings.tribes} tone="bg-amber-500/10 text-amber-300 border-amber-500/20" />
        </div>
      )}
    </section>
  )
}

function CollectiblesCard({ stats }) {
  const oculi = OCULUS_META.filter((oculus) => stats[oculus.k] !== undefined)
  return (
    <PaneCard icon={Boxes} title="收集品" subtitle="宝箱与神瞳">
      <div>
        <div className="text-[10px] font-medium text-surface-400">宝箱</div>
        <div className="mt-1.5 grid gap-1 grid-cols-[repeat(auto-fit,minmax(48px,1fr))]">
          {CHEST_META.map((chest) => (
            <div key={chest.k} className="min-w-0 rounded-lg border border-surface-700/30 bg-surface-800/30 px-1.5 py-1.5">
              <div className="flex items-center gap-1 text-[8px] text-surface-500">
                <span className={`h-1.5 w-1.5 rounded-full ${chest.dot}`} aria-hidden="true" />{chest.n}
              </div>
              <div className={`text-[13px] leading-tight font-bold tabular-nums ${chest.tone}`}>{fmtNumber(stats[chest.k])}</div>
            </div>
          ))}
        </div>
      </div>
      <div className="mt-3 border-t border-surface-700/30 pt-2.5">
        <div className="flex items-center gap-1 text-[10px] font-medium text-surface-400"><Sparkles className="w-3 h-3 text-cyan-300" aria-hidden="true" />神瞳</div>
        {oculi.length > 0 ? (
          <div className="mt-1.5 grid gap-1.5 grid-cols-[repeat(auto-fit,minmax(56px,1fr))]">
            {oculi.map((oculus) => (
              <div key={oculus.k} className="rounded-lg border border-surface-700/30 bg-surface-800/30 px-1.5 py-1.5 text-center min-w-0">
                <LocalIcon
                  filename={oculus.img}
                  size={26}
                  className="mx-auto"
                  fallback={<span className={`text-[13px] font-semibold ${oculus.tone}`}>{oculus.n}</span>}
                />
                <div className="mt-0.5 text-[13px] leading-tight font-bold text-surface-100 tabular-nums">{fmtNumber(stats[oculus.k])}</div>
                <div className="text-[8px] text-surface-500 truncate">{oculus.n}神瞳</div>
              </div>
            ))}
          </div>
        ) : (
          <div className="mt-2 text-[10px] text-surface-600">该账号暂未返回神瞳数据</div>
        )}
      </div>
    </PaneCard>
  )
}

/**
 * 探索：顶部总览 + 地区卡片网格 + 收集品侧栏。
 * 地区卡默认折叠，可全部展开 / 只看未满探索；宽度由 auto-fit 决定，窄窗单列、宽窗双列。
 */
export default function ExplorePanel({ stats = {}, worlds = [], worldDisplay = [] }) {
  const regions = useMemo(() => buildExploreRegions({ worlds, worldDisplay }), [worlds, worldDisplay])
  const [expanded, setExpanded] = useState(() => new Set())
  const [onlyIncomplete, setOnlyIncomplete] = useState(false)

  const avgPct = averageRegionPercent(regions)
  const fullRegions = regions.filter((region) => region.pct >= 100).length
  const chestTotal = CHEST_META.reduce((sum, chest) => sum + (Number(stats[chest.k]) || 0), 0)
  const oculusTotal = OCULUS_META.reduce((sum, oculus) => sum + (Number(stats[oculus.k]) || 0), 0)
  const allExpanded = regions.length > 0 && regions.every((region) => expanded.has(region.parent.id))
  const visibleRegions = onlyIncomplete ? regions.filter((region) => region.pct < 100) : regions

  const toggleRegion = (id) => {
    setExpanded((current) => {
      const next = new Set(current)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }
  const toggleAll = () => {
    setExpanded(allExpanded ? new Set() : new Set(regions.map((region) => region.parent.id)))
  }

  return (
    <div className="space-y-2.5">
      <div className="flex flex-wrap items-center gap-3 rounded-xl border border-surface-700/40 bg-surface-800/30 px-3.5 py-3">
        <div className="flex items-center gap-2.5 min-w-[180px]">
          <div className="w-10 h-10 rounded-xl bg-green-500/10 border border-green-500/20 flex items-center justify-center shrink-0">
            <MapPin className="w-5 h-5 text-green-300" aria-hidden="true" />
          </div>
          <div>
            <div className="text-[10px] text-surface-500">地区平均探索度</div>
            <div className="flex items-baseline gap-1.5">
              <span className="text-[24px] leading-none font-bold text-green-300 tabular-nums">{avgPct}%</span>
              <span className="text-[10px] text-surface-500">共 {regions.length} 个地区</span>
            </div>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[10px] text-surface-500">
          <span>已满探索 <span className="font-semibold text-green-300">{fullRegions}</span> / {regions.length}</span>
          <span>宝箱 <span className="font-semibold text-surface-200 tabular-nums">{fmtNumber(chestTotal)}</span></span>
          <span>神瞳 <span className="font-semibold text-surface-200 tabular-nums">{fmtNumber(oculusTotal)}</span></span>
        </div>
        <div className="ml-auto flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => setOnlyIncomplete((value) => !value)}
            aria-pressed={onlyIncomplete}
            className={`px-2 py-1 rounded-lg border text-[10px] transition-colors ${onlyIncomplete ? 'bg-green-500/15 border-green-500/40 text-green-300' : 'bg-surface-800/50 border-surface-700/40 text-surface-400 hover:text-surface-200'}`}
          >
            仅看未满
          </button>
          <button
            type="button"
            onClick={toggleAll}
            className="px-2 py-1 rounded-lg border border-surface-700/40 bg-surface-800/50 text-[10px] text-surface-400 hover:text-surface-200 hover:bg-surface-700/50 transition-colors"
          >
            {allExpanded ? '全部收起' : '全部展开'}
          </button>
        </div>
      </div>

      <div className="flex flex-wrap items-start gap-2.5">
        <div className="flex-[2_1_420px] min-w-[280px]">
          {visibleRegions.length > 0 ? (
            <div className="grid gap-2 grid-cols-[repeat(auto-fit,minmax(300px,1fr))]">
              {visibleRegions.map((region) => (
                <RegionCard
                  key={region.parent.id}
                  region={region}
                  expanded={expanded.has(region.parent.id)}
                  onToggle={() => toggleRegion(region.parent.id)}
                />
              ))}
            </div>
          ) : (
            <PaneCard>
              <EmptyHint icon={MapPin}>
                {regions.length ? '所有地区都已满探索' : '地区探索信息将在下次登录爬取后显示'}
              </EmptyHint>
            </PaneCard>
          )}
        </div>
        <div className="flex-[1_1_250px] min-w-[220px]">
          <CollectiblesCard stats={stats} />
        </div>
      </div>
    </div>
  )
}
