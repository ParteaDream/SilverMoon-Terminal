// ═════════════════════════════════════════════════════════════════
// ShenquScope.jsx — 可选范围编辑器
//   · 左：板块列表（整板块 / 部分 / 未选）
//   · 右：逐件勾选 + 搜索；自定义板块可添加物品、打开全局库
//   · 与创建存档 / 编辑存档范围共用
// ═════════════════════════════════════════════════════════════════
import { useMemo, useRef, useState } from 'react'
import { Check, Plus, Search, Sparkles, X } from 'lucide-react'
import useRovingFocus from '../../hooks/useRovingFocus'
import {
  SECTION_DEFS, sectionSelectionState, selectedKeysForSection,
  toggleScopeSection, toggleScopeItem, resolveScopeItems,
} from '../../utils/shenqu.mjs'
import {
  EmptyState, ItemVisual, SECTION_ICONS, SectionIcon, ShenquButton, ShenquImageRoot,
} from './ShenquShared'
import { ShenquCustomItemDialog } from './ShenquCustom'

export default function ShenquScopeEditor({
  scope, onChange, catalog,
  appearance = null, weaponImageMode = 'equip',
  onSaveCustomItem, onOpenCustomLibrary,
}) {
  const [activeSection, setActiveSection] = useState('characters')
  const [search, setSearch] = useState('')
  const [addCustomOpen, setAddCustomOpen] = useState(false)
  const scrollRef = useRef(null)

  const allKeysBySection = useMemo(() => {
    const out = {}
    for (const def of SECTION_DEFS) out[def.id] = (catalog?.sections?.[def.id] || []).map(i => i.key)
    return out
  }, [catalog])

  const stats = useMemo(() => SECTION_DEFS.map(def => {
    const allKeys = allKeysBySection[def.id] || []
    const selected = selectedKeysForSection(scope, def.id, allKeys).length
    const state = sectionSelectionState(scope, def.id, allKeys)
    return { ...def, total: allKeys.length, selected, state }
  }), [scope, allKeysBySection])

  const selectedTotal = useMemo(() => resolveScopeItems(scope, catalog).length, [scope, catalog])
  const activeStat = stats.find(s => s.id === activeSection) || stats[0]
  const allItems = catalog?.sections?.[activeSection] || []
  const activeAllKeys = allKeysBySection[activeSection] || []
  const selectedSet = useMemo(
    () => new Set(selectedKeysForSection(scope, activeSection, activeAllKeys)),
    [scope, activeSection, activeAllKeys]
  )

  const q = search.trim().toLowerCase()
  const filtered = useMemo(() => {
    if (!q) return allItems
    return allItems.filter(item => `${item.name || ''} ${item.sublabel || ''}`.toLowerCase().includes(q))
  }, [allItems, q])

  function toggleItem(item) {
    if (!item?.key) return
    onChange(toggleScopeItem(scope, item.key))
  }

  // Enter / Space 交给原生 button click；roving 只负责方向键与 Shift+F10
  const roving = useRovingFocus({ count: filtered.length })

  function handleSectionToggle(checked) {
    onChange(toggleScopeSection(scope, activeSection, checked))
  }

  function selectAllSection() {
    onChange(toggleScopeSection(scope, activeSection, true))
  }

  function clearSection() {
    onChange(toggleScopeSection(scope, activeSection, false))
  }

  async function handleCreateCustom(payload) {
    if (!onSaveCustomItem) return { success: false, error: '当前环境不支持自定义物品' }
    const res = await onSaveCustomItem(payload)
    if (res?.success && res.item && !scope.sections.custom) {
      // 自定义板块关着时，新物品直接加进本存档；开着则自动包含
      onChange(toggleScopeItem(scope, `custom:${res.item.id}`))
    }
    return res
  }

  const isCustom = activeSection === 'custom'

  return (
    <div className="flex-1 min-h-0 flex">
      {/* 左侧板块列表 */}
      <div className="w-[172px] shrink-0 border-r border-white/10 flex flex-col min-h-0">
        <div className="px-3 py-2.5 border-b border-white/10">
          <div className="text-[10px] text-surface-500">已选</div>
          <div className="text-sm text-white font-medium tabular-nums">{selectedTotal} 件</div>
        </div>
        <div className="flex-1 overflow-y-auto p-2 space-y-0.5">
          {stats.map(s => {
            const active = s.id === activeSection
            return (
              <button
                key={s.id}
                type="button"
                onClick={() => { setActiveSection(s.id); setSearch('') }}
                className={`w-full flex items-center gap-2 px-2 py-1.5 rounded-lg text-left transition-colors border
                  ${active
                    ? 'bg-primary-500/10 border-primary-400/30 text-white'
                    : 'border-transparent text-surface-300 hover:bg-white/5 hover:text-white'}`}
              >
                <SectionIcon section={s.id} className="w-3.5 h-3.5 shrink-0" />
                <span className="flex-1 text-xs truncate">{s.label}</span>
                <span className={`text-[10px] tabular-nums shrink-0
                  ${s.state === 'all' ? 'text-primary-300' : s.state === 'some' ? 'text-amber-300' : 'text-surface-600'}`}>
                  {s.state === 'all' ? '全部' : s.state === 'some' ? `${s.selected}` : '—'}
                </span>
              </button>
            )
          })}
        </div>
        <div className="px-3 py-2 border-t border-white/10 text-[10px] text-surface-500 leading-relaxed">
          整板块勾选后，之后数据库新增的物品会自动进入范围。
        </div>
      </div>

      {/* 右侧物品网格 */}
      <div className="flex-1 min-w-0 flex flex-col min-h-0">
        <div className="px-3 py-2 border-b border-white/10 flex flex-wrap items-center gap-2">
          <SectionIcon section={activeSection} className="w-4 h-4 text-surface-300 shrink-0" />
          <span className="text-xs font-medium text-white">{activeStat?.label}</span>
          <span className="text-[10px] text-surface-500 tabular-nums">{activeStat?.selected}/{activeStat?.total}</span>
          <label className="inline-flex items-center gap-1.5 text-[11px] text-surface-300 cursor-pointer select-none ml-1">
            <input
              type="checkbox"
              checked={!!scope.sections[activeSection]}
              onChange={e => handleSectionToggle(e.target.checked)}
              className="w-3.5 h-3.5 accent-primary-500"
            />
            整板块
          </label>
          <div className="ml-auto flex items-center gap-1 flex-wrap">
            <ShenquButton size="sm" variant="ghost" onClick={selectAllSection}>全选</ShenquButton>
            <ShenquButton size="sm" variant="ghost" onClick={clearSection}>清空</ShenquButton>
            {isCustom && (
              <>
                <ShenquButton size="sm" variant="primary" onClick={() => setAddCustomOpen(true)}>
                  <Plus className="w-3 h-3" aria-hidden="true" />添加自定义
                </ShenquButton>
                {onOpenCustomLibrary && (
                  <ShenquButton size="sm" variant="default" onClick={onOpenCustomLibrary}>
                    <Sparkles className="w-3 h-3" aria-hidden="true" />全局库
                  </ShenquButton>
                )}
              </>
            )}
          </div>
        </div>

        <div className="px-3 py-2 border-b border-white/10">
          <div className="flex items-center gap-2 px-2.5 py-1.5 rounded-lg bg-black/25 border border-white/10">
            <Search className="w-3.5 h-3.5 text-surface-500 shrink-0" aria-hidden="true" />
            <input
              value={search}
              onChange={e => setSearch(e.target.value)}
              placeholder={`搜索${activeStat?.label || ''}物品…`}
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
                <X className="w-3 h-3" />
              </button>
            )}
          </div>
        </div>

        <div ref={scrollRef} className="flex-1 min-h-0 overflow-y-auto p-3">
          <ShenquImageRoot rootRef={scrollRef}>
            {allItems.length === 0 ? (
              <EmptyState
                icon={(isCustom ? Sparkles : SECTION_ICONS[activeSection]) || Sparkles}
                title={isCustom ? '还没有自定义物品' : '该板块暂无物品'}
                hint={isCustom
                  ? '自定义物品会进入小程序全局库；可以填名称、导入图片，图片也可以留空。'
                  : '数据库中这个板块还没有内容。'}
                action={isCustom ? (
                  <ShenquButton variant="primary" onClick={() => setAddCustomOpen(true)}>
                    <Plus className="w-3.5 h-3.5" aria-hidden="true" />添加自定义物品
                  </ShenquButton>
                ) : null}
              />
            ) : filtered.length === 0 ? (
              <EmptyState icon={Search} title="没有匹配的物品" hint="换个关键词试试。" />
            ) : (
              <div
                {...roving.containerProps}
                role="group"
                aria-label={`${activeStat?.label || ''}可选物品`}
                className="grid gap-1.5"
                style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(72px, 1fr))' }}
              >
                {filtered.map((item, index) => {
                  const selected = selectedSet.has(item.key)
                  return (
                    <button
                      key={item.key}
                      type="button"
                      {...roving.itemProps(index)}
                      onClick={() => toggleItem(item)}
                      aria-pressed={selected}
                      title={`${item.name}${item.sublabel ? ` · ${item.sublabel}` : ''}`}
                      style={{ contentVisibility: 'auto', containIntrinsicSize: 'auto 96px' }}
                      className={`flex flex-col items-center gap-1 p-1.5 rounded-lg border transition-colors
                        ${selected
                          ? 'border-primary-400/60 bg-primary-500/10'
                          : 'border-white/10 bg-white/5 hover:bg-white/10 hover:border-white/20'}`}
                    >
                      <div className="relative w-12 h-12 rounded-md overflow-hidden border border-white/10 bg-black/25 p-0.5">
                        <ItemVisual
                          item={item}
                          appearance={appearance?.[item.key]}
                          weaponImageMode={weaponImageMode}
                          maxWidth={96}
                          className="w-full h-full"
                          compact
                        />
                        <span className={`absolute right-0.5 bottom-0.5 w-4 h-4 rounded-full border flex items-center justify-center
                          ${selected ? 'bg-primary-500 border-primary-300 text-white' : 'bg-black/60 border-white/20 text-transparent'}`}>
                          <Check className="w-2.5 h-2.5" aria-hidden="true" />
                        </span>
                      </div>
                      <span className={`text-[10px] leading-tight text-center line-clamp-2 w-full break-words
                        ${selected ? 'text-white' : 'text-surface-300'}`}>{item.name}</span>
                    </button>
                  )
                })}
              </div>
            )}
          </ShenquImageRoot>
        </div>
      </div>

      {addCustomOpen && (
        <ShenquCustomItemDialog
          onClose={() => setAddCustomOpen(false)}
          onSubmit={handleCreateCustom}
        />
      )}
    </div>
  )
}
