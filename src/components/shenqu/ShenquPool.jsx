// ═════════════════════════════════════════════════════════════════
// ShenquPool.jsx — 可选区（左侧可展开/收起面板）
//   · 点击 = 加入当前目标档位；拖动 = 精确放置；右键 = 切换外观
//   · 搜索 + 板块筛选 + 目标档位选择；已上榜物品仍可右键切外观
// ═════════════════════════════════════════════════════════════════
import { useEffect, useMemo, useRef, useState } from 'react'
import { Check, ChevronLeft, ChevronRight, Search, SlidersHorizontal } from 'lucide-react'
import useRovingFocus from '../../hooks/useRovingFocus'
import {
  CONTAINER_SEQUENCE, CONTAINER_LABELS, SECTION_DEFS, appearanceLabel,
} from '../../utils/shenqu.mjs'
import {
  ItemVisual, ShenquButton, ShenquImageRoot, rarityBorder,
} from './ShenquShared'

export default function ShenquPool({
  data, poolItems, placedSet, collapsed, onToggleCollapsed,
  onOpenMenu, onAddItem, onEditScope, onDragStart, onDragEnd, draggingKey,
  poolDropActive = false, onPoolDragOver, onPoolDragLeave, onPoolDrop,
}) {
  const [activeSection, setActiveSection] = useState('all')
  const [search, setSearch] = useState('')
  const [target, setTarget] = useState(() => {
    try {
      const saved = localStorage.getItem('shenqu_add_target')
      return CONTAINER_SEQUENCE.includes(saved) ? saved : 'hang'
    } catch (_) { return 'hang' }
  })
  const scrollRef = useRef(null)

  useEffect(() => {
    try { localStorage.setItem('shenqu_add_target', target) } catch (_) {}
  }, [target])

  const counts = useMemo(() => {
    const out = {}
    for (const item of poolItems) out[item.section] = (out[item.section] || 0) + 1
    return out
  }, [poolItems])

  const tabs = useMemo(() => [
    { id: 'all', label: '全部', count: poolItems.length },
    ...SECTION_DEFS.map(def => ({ id: def.id, label: def.label, count: counts[def.id] || 0 }))
      .filter(t => t.count > 0),
  ], [poolItems.length, counts])

  useEffect(() => {
    if (activeSection !== 'all' && !(counts[activeSection] > 0)) setActiveSection('all')
  }, [activeSection, counts])

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase()
    return poolItems.filter(item => {
      if (activeSection !== 'all' && item.section !== activeSection) return false
      if (!q) return true
      return `${item.name || ''} ${item.sublabel || ''}`.toLowerCase().includes(q)
    })
  }, [poolItems, activeSection, search])

  // Enter / Space 交给原生 button click（避免 roving 拦截后再次触发 click）
  const roving = useRovingFocus({
    count: filtered.length,
    onOpenMenu: (index) => onOpenMenu(filtered[index]?.key, document.activeElement),
  })

  const targetLabel = CONTAINER_LABELS[target] || target

  if (collapsed) {
    return (
      <aside
        data-shenqu-pool=""
        onDragOver={onPoolDragOver}
        onDragLeave={onPoolDragLeave}
        onDrop={onPoolDrop}
        className={`relative w-10 shrink-0 border-r border-white/10 flex flex-col items-center py-2 gap-2 min-h-0 transition-colors
          ${poolDropActive ? 'bg-primary-500/10 ring-2 ring-primary-400/50 ring-inset' : ''}`}
      >
        <button
          type="button"
          onClick={onToggleCollapsed}
          aria-label="展开可选区"
          title="展开可选区"
          className="p-1 rounded-md text-surface-400 hover:text-white hover:bg-white/10 transition-colors"
        >
          <ChevronRight className="w-4 h-4" />
        </button>
        <span className="text-[10px] text-surface-500 select-none" style={{ writingMode: 'vertical-rl' }}>可选区</span>
        <span className="text-[10px] text-surface-400 tabular-nums" title={`${poolItems.length} 件可选物品`}>{poolItems.length}</span>
        {poolDropActive && (
          <span className="absolute inset-0 flex items-center justify-center pointer-events-none">
            <span className="text-[10px] text-primary-200 font-medium" style={{ writingMode: 'vertical-rl' }}>松手移回</span>
          </span>
        )}
      </aside>
    )
  }

  return (
    <aside
      data-shenqu-pool=""
      onDragOver={onPoolDragOver}
      onDragLeave={onPoolDragLeave}
      onDrop={onPoolDrop}
      className={`relative w-[286px] shrink-0 border-r border-white/10 flex flex-col min-h-0 transition-colors
        ${poolDropActive ? 'bg-primary-500/10 ring-2 ring-primary-400/50 ring-inset' : ''}`}
    >
      {poolDropActive && (
        <div className="pointer-events-none absolute inset-2 z-30 rounded-xl border-2 border-dashed border-primary-400/60 bg-primary-500/10 flex items-center justify-center">
          <span className="text-[11px] text-primary-100 font-medium bg-surface-900/80 border border-primary-400/30 rounded-full px-3 py-1">松手移回可选区</span>
        </div>
      )}
      <div className="shrink-0 px-3 py-2 border-b border-white/10">
        <div className="flex items-center gap-2">
          <span className="text-xs font-medium text-white">可选区</span>
          <span className="text-[10px] text-surface-500 tabular-nums">{poolItems.length} 件</span>
          <button
            type="button"
            onClick={onToggleCollapsed}
            aria-label="收起可选区"
            title="收起可选区"
            className="ml-auto p-1 rounded-md text-surface-400 hover:text-white hover:bg-white/10 transition-colors"
          >
            <ChevronLeft className="w-4 h-4" />
          </button>
        </div>
        <div className="mt-1.5 flex items-center gap-1.5">
          <label className="flex items-center gap-1 text-[10px] text-surface-500 min-w-0 flex-1">
            点击加入
            <select
              value={target}
              onChange={e => setTarget(e.target.value)}
              aria-label="点击可选区物品时加入的位置"
              className="min-w-0 flex-1 px-1.5 py-1 rounded-md bg-black/30 border border-white/10 text-[10px] text-surface-200
                focus:outline-none focus:ring-2 focus:ring-primary-400/60"
            >
              {CONTAINER_SEQUENCE.map(id => (
                <option key={id} value={id} className="bg-surface-900">
                  {CONTAINER_LABELS[id]}
                </option>
              ))}
            </select>
          </label>
          <ShenquButton size="sm" variant="ghost" onClick={onEditScope}>
            <SlidersHorizontal className="w-3 h-3" aria-hidden="true" />范围
          </ShenquButton>
        </div>
      </div>

      <div className="shrink-0 px-3 py-2 border-b border-white/10">
        <div className="flex items-center gap-2 px-2.5 py-1.5 rounded-lg bg-black/25 border border-white/10">
          <Search className="w-3.5 h-3.5 text-surface-500 shrink-0" aria-hidden="true" />
          <input
            value={search}
            onChange={e => setSearch(e.target.value)}
            placeholder="搜索可选物品…"
            aria-label="搜索可选物品"
            className="flex-1 min-w-0 bg-transparent text-xs text-surface-200 placeholder-surface-600 outline-none"
          />
          {search && (
            <button
              type="button"
              onClick={() => setSearch('')}
              aria-label="清空搜索"
              className="p-0.5 rounded text-surface-500 hover:text-white hover:bg-white/10 transition-colors"
            >
              <span className="text-[11px] leading-none">×</span>
            </button>
          )}
        </div>
      </div>

      <div className="shrink-0 px-2 py-1.5 border-b border-white/10 flex flex-wrap gap-1">
        {tabs.map(t => {
          const active = activeSection === t.id
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => setActiveSection(t.id)}
              aria-pressed={active}
              className={`px-1.5 py-0.5 rounded text-[10px] border transition-colors
                ${active
                  ? 'bg-primary-500/15 border-primary-400/40 text-primary-200'
                  : 'bg-white/5 border-white/10 text-surface-400 hover:text-surface-200 hover:bg-white/10'}`}
            >
              {t.label} <span className="tabular-nums text-surface-500">{t.count}</span>
            </button>
          )
        })}
      </div>

      <div ref={scrollRef} className="flex-1 min-h-0 overflow-y-auto p-2">
        <ShenquImageRoot rootRef={scrollRef}>
          {poolItems.length === 0 ? (
            <div className="px-2 py-6 text-center">
              <div className="text-[11px] text-surface-400">可选区是空的</div>
              <div className="text-[10px] text-surface-500 mt-1">点上方「范围」或顶栏「编辑范围」勾选物品</div>
            </div>
          ) : filtered.length === 0 ? (
            <div className="px-2 py-6 text-center text-[11px] text-surface-500">没有匹配的物品</div>
          ) : (
            <div
              {...roving.containerProps}
              role="group"
              aria-label="可选区物品"
              className="grid gap-1.5"
              style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(64px, 1fr))' }}
            >
              {filtered.map((item, index) => {
                const placed = placedSet.has(item.key)
                const label = appearanceLabel(item, data.appearance?.[item.key], data.weaponImageMode)
                return (
                  <div key={item.key} className="relative">
                    <button
                      type="button"
                      {...roving.itemProps(index)}
                      data-shenqu-pool-item={item.key}
                      draggable={!placed}
                      onDragStart={(e) => { if (!placed) onDragStart(e, item.key, 'pool') }}
                      onDragEnd={onDragEnd}
                      onClick={() => onAddItem(item.key, target)}
                      onContextMenu={(e) => { e.preventDefault(); e.stopPropagation(); onOpenMenu(item.key, { x: e.clientX, y: e.clientY }) }}
                      aria-label={`${item.name}，${placed ? '已在排行榜' : `点击加入${targetLabel}`}`}
                      title={`${item.name}${label ? ` · ${label}` : ''}\n${placed ? '已在排行榜；右键切换外观' : `点击加入「${targetLabel}」 / 拖动到排行榜；右键切换外观`}`}
                      style={{ contentVisibility: 'auto', containIntrinsicSize: 'auto 88px' }}
                      className={`w-full flex flex-col items-center gap-1 p-1 rounded-lg border transition-colors
                        ${placed ? 'opacity-60 hover:opacity-100' : ''}
                        ${draggingKey === item.key ? 'opacity-40' : ''}
                        border-white/10 bg-white/5 hover:bg-white/10 hover:border-white/20`}
                    >
                      <div className={`relative w-11 h-11 rounded-md overflow-hidden border ${rarityBorder(item.rarity)} bg-black/25 p-0.5`}>
                        <ItemVisual
                          item={item}
                          appearance={data.appearance?.[item.key]}
                          weaponImageMode={data.weaponImageMode}
                          maxWidth={96}
                          className="w-full h-full"
                          compact
                        />
                        {placed && (
                          <span className="absolute top-0.5 right-0.5 w-3.5 h-3.5 rounded-full bg-green-500 border border-green-300 text-white flex items-center justify-center">
                            <Check className="w-2 h-2" aria-hidden="true" />
                          </span>
                        )}
                      </div>
                      <span className="text-[10px] leading-tight text-center line-clamp-2 w-full break-words text-surface-300">
                        {item.name}
                      </span>
                    </button>
                  </div>
                )
              })}
            </div>
          )}
        </ShenquImageRoot>
      </div>

      <div className="shrink-0 px-3 py-1.5 border-t border-white/10 text-[10px] text-surface-500 leading-relaxed">
        点击或拖动加入；右键切换外观。
      </div>
    </aside>
  )
}
