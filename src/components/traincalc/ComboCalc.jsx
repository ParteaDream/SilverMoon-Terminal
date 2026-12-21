import { useCallback, useEffect, useMemo, useState } from 'react'
import { ChevronLeft, Plus, Trash2, Pencil, Check, X, Layers, Loader2, User, Swords } from 'lucide-react'
import { useDb } from '../../context/DbContext'
import useTrainCalcState from '../../hooks/useTrainCalcState'
import { loadAllStates, saveState, clearState, flushStates } from '../../utils/trainCalcStore'
import { loadCharacterMats, loadWeaponMats, entityImage } from '../../utils/trainCalcRepo'
import {
  computeCharacterTotals, computeWeaponTotals, computePlan, bonusFactor, weaponNodesFor,
  LEVEL_NODES, TALENT_NODES, TRAVELER_ELEMENTS, CRAFT_BONUS_CATEGORY,
} from '../../utils/trainCalcMath'
import {
  createArchive, normalizeArchive, aggregateTotals, comboBonusCategories, memberKey, sortArchives,
} from '../../utils/trainCalcCombo'
import useElementWidth from '../../hooks/useElementWidth'
import useTrainCalcSelection from '../../hooks/useTrainCalcSelection'
import { LazyImg, RarityPlate } from './shared'
import SliderBlock from './SliderBlock'
import CraftBonusPicker from './CraftBonusPicker'
import MaterialList from './MaterialList'
import GoodMaterialFill from './GoodMaterialFill'
import ResinSummary from './ResinSummary'
import EntityPicker from './EntityPicker'

const CHAR_DEFAULT_RANGES = {
  level: [0, LEVEL_NODES.length - 1],
  normal: [0, TALENT_NODES.length - 1],
  skill: [0, TALENT_NODES.length - 1],
  burst: [0, TALENT_NODES.length - 1],
}

const newArchiveId = () => `combo_${Date.now().toString(36)}${Math.floor(Math.random() * 1296).toString(36)}`

/**
 * 组合：可把任意数量角色/武器放进一份**存档**里合计材料需求，
 * 存档连同成员进度条、已有材料、合成加成选人一起保存，可命名、随时打开。
 */
export default function ComboCalc({ comboId, onOpenCombo, characters, weapons, ...rest }) {
  const [archives, setArchives] = useState(null)

  const refresh = useCallback(async () => {
    const states = await loadAllStates()
    const list = Object.entries(states || {})
      .filter(([k]) => k.startsWith('combo_'))
      .map(([id, v]) => ({ id, ...normalizeArchive(v) }))
    setArchives(sortArchives(list))
  }, [])

  useEffect(() => { refresh() }, [refresh])

  const createAndOpen = useCallback(async () => {
    const id = newArchiveId()
    saveState(id, createArchive(`组合 ${(archives?.length || 0) + 1}`))
    await flushStates()
    await refresh()
    onOpenCombo(id)
  }, [archives, refresh, onOpenCombo])

  const removeArchive = useCallback(async (id) => {
    clearState(id)
    await refresh()
    if (id === comboId) onOpenCombo(null)
  }, [refresh, comboId, onOpenCombo])

  if (comboId) {
    return (
      <ComboArchiveEditor
        key={comboId}
        comboId={comboId}
        archives={archives || []}
        onOpenCombo={onOpenCombo}
        onChanged={refresh}
        onRemoveArchive={removeArchive}
        onNewArchive={createAndOpen}
        characters={characters}
        weapons={weapons}
        {...rest}
      />
    )
  }

  return (
    <div className="flex-1 flex flex-col overflow-hidden">
      <div className="flex items-center gap-2 px-3 py-2 border-b border-white/5 bg-surface-800/30">
        <Layers className="w-3.5 h-3.5 text-primary-400 shrink-0" />
        <span className="text-[12px] text-surface-200 font-medium">组合存档</span>
        <span className="text-[10px] text-surface-500">任意数量角色 / 武器一起算总需求</span>
        <span className="flex-1" />
        <button type="button" data-tc="combo-new" onClick={createAndOpen}
          className="px-2 py-1 rounded-lg text-[10px] bg-primary-500/20 text-primary-300 border border-primary-500/30 hover:bg-primary-500/30 transition-colors flex items-center gap-1">
          <Plus className="w-3 h-3" />新建组合
        </button>
      </div>

      <div className="flex-1 overflow-auto p-3 space-y-1.5">
        {archives === null ? (
          <div className="flex items-center justify-center gap-2 py-10 text-surface-500">
            <Loader2 className="w-4 h-4 animate-spin" /><span className="text-[11px]">载入存档…</span>
          </div>
        ) : archives.length === 0 ? (
          <div className="rounded-xl bg-surface-800/30 border border-white/5 px-3 py-8 text-center space-y-2">
            <p className="text-[11px] text-surface-400">还没有组合存档</p>
            <p className="text-[10px] text-surface-600">建一个组合，把要养的角色和武器放进去，就能看到合计材料与总时间</p>
            <button type="button" data-tc="combo-new" onClick={createAndOpen}
              className="mx-auto px-3 py-1 rounded-lg text-[11px] bg-primary-500/20 text-primary-300 border border-primary-500/30 hover:bg-primary-500/30 transition-colors inline-flex items-center gap-1">
              <Plus className="w-3 h-3" />新建组合
            </button>
          </div>
        ) : (
          archives.map(a => (
            <div key={a.id}
              className="flex items-center gap-2 px-2.5 py-2 rounded-xl bg-surface-800/30 border border-white/5 hover:border-primary-500/30 transition-colors">
              <button type="button" onClick={() => onOpenCombo(a.id)} data-tc="combo-open" data-tc-id={a.id}
                className="flex-1 min-w-0 text-left">
                <p className="text-[12px] text-surface-200 truncate">{a.name}</p>
                <p className="text-[9px] text-surface-500">
                  {a.members.length} 个成员
                  {a.members.length > 0 && ` · ${a.members.filter(m => m.mode === 'weapon').length} 武器`}
                  {a.updatedAt ? ` · ${new Date(a.updatedAt).toLocaleString('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })}` : ''}
                </p>
              </button>
              <button type="button" onClick={() => removeArchive(a.id)}
                className="p-1 rounded-lg hover:bg-red-500/10 text-surface-500 hover:text-red-400 transition-colors"
                title={`删除「${a.name}」`} aria-label={`删除${a.name}`}>
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            </div>
          ))
        )}
      </div>
    </div>
  )
}

// ═══════════════════════════════════════
// 单个存档的编辑器
// ═══════════════════════════════════════

function ComboArchiveEditor({
  comboId, archives, onOpenCombo, onChanged, onRemoveArchive, onNewArchive,
  characters, weapons, compact, onToggleCompact, lean, onToggleLean, showHelp, bonusGroups, onOpenMaterial,
}) {
  const { query, readImage } = useDb()
  const [wrapRef, wrapWidth] = useElementWidth()
  const wide = wrapWidth >= 700
  const { selected, toggle: toggleSource, clear: clearSelection } = useTrainCalcSelection()
  const [archive, update] = useTrainCalcState(comboId, createArchive('未命名组合'))
  const [picking, setPicking] = useState(null)     // null | 'character' | 'weapon'
  const [search, setSearch] = useState('')
  const [editingName, setEditingName] = useState(false)
  const [nameDraft, setNameDraft] = useState(archive.name)
  const [memberData, setMemberData] = useState({})  // key → { entity, mats, images }
  const [loading, setLoading] = useState(true)

  const memberIds = archive.members.map(m => memberKey(m.mode, m.id)).join(',')

  // ── 装载每个成员的材料（只在成员集合变化时重新取数） ──
  useEffect(() => {
    let alive = true
    const members = archive.members
    if (!members.length) { setMemberData({}); setLoading(false); return () => { alive = false } }
    setLoading(true)
    Promise.all(members.map(async m => {
      const entity = (m.mode === 'weapon' ? weapons : characters).find(x => x.id === m.id)
      if (!entity) return null
      try {
        if (m.mode === 'weapon') {
          const r = await loadWeaponMats(query, readImage, entity)
          return [memberKey('weapon', m.id), { entity, mats: r?.mats, images: r?.images || {} }]
        }
        const isTraveler = entity.character_type === 'traveler'
        const elemId = isTraveler ? (m.travelerElement || TRAVELER_ELEMENTS[0].id) : null
        const r = await loadCharacterMats(query, readImage, entity, elemId)
        return [memberKey('character', m.id), { entity, mats: r?.mats, images: r?.images || {} }]
      } catch (_) { return null }
    })).then(list => {
      if (!alive) return
      const map = {}
      for (const item of list) if (item) map[item[0]] = item[1]
      setMemberData(map)
    }).finally(() => { if (alive) setLoading(false) })
    return () => { alive = false }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [memberIds, characters, weapons, query, readImage])

  // ── 合成加成系数 ──
  const factors = useMemo(() => {
    const pick = (cat, name) => bonusFactor((bonusGroups[cat] || []).find(r => r.name === name) || null)
    return {
      [CRAFT_BONUS_CATEGORY.TALENT]: pick('talent', archive.bonus?.talent),
      [CRAFT_BONUS_CATEGORY.WEAPON_ASC]: pick('weaponAsc', archive.bonus?.weaponAsc),
      [CRAFT_BONUS_CATEGORY.COMMON]: pick('common', archive.bonus?.common),
    }
  }, [bonusGroups, archive.bonus])

  // ── 合计需求（各成员按自己的进度条区间算，再按材料合并） ──
  const parts = useMemo(() => archive.members.map(m => {
    const key = memberKey(m.mode, m.id)
    const data = memberData[key]
    if (!data) return { key, result: null }
    const result = m.mode === 'weapon'
      ? computeWeaponTotals(data.entity, data.mats, m.range)
      : computeCharacterTotals(data.mats, m.ranges || CHAR_DEFAULT_RANGES, data.entity)
    return { key, result }
  }), [archive.members, memberData])

  const totals = useMemo(() => aggregateTotals(parts), [parts])
  const images = useMemo(() => Object.assign({}, ...Object.values(memberData).map(d => d.images || {})), [memberData])
  const plan = useMemo(() => (totals.rows.length ? computePlan(totals.rows, archive.owned, factors) : null), [totals, archive.owned, factors])
  const categories = useMemo(() => comboBonusCategories(totals.rows), [totals.rows])

  const setOwned = useCallback((key, value) => {
    update(prev => ({ ...prev, owned: { ...(prev.owned || {}), [key]: value } }))
  }, [update])

  const addMember = useCallback((entity, mode) => {
    update(prev => {
      const key = memberKey(mode, entity.id)
      if (prev.members.some(m => memberKey(m.mode, m.id) === key)) return prev
      const member = mode === 'weapon'
        ? { key, mode, id: entity.id, range: [0, weaponNodesFor(entity.rarity || 5).length - 1] }
        : { key, mode, id: entity.id, ranges: CHAR_DEFAULT_RANGES, travelerElement: entity.character_type === 'traveler' ? TRAVELER_ELEMENTS[0].id : undefined }
      return { ...prev, members: [...prev.members, member] }
    })
    setPicking(null)
    setSearch('')
    onChanged?.()
  }, [update, onChanged])

  const removeMember = useCallback((key) => {
    update(prev => ({ ...prev, members: prev.members.filter(m => memberKey(m.mode, m.id) !== key) }))
    onChanged?.()
  }, [update, onChanged])

  const patchMember = useCallback((key, patch) => {
    update(prev => ({ ...prev, members: prev.members.map(m => (memberKey(m.mode, m.id) === key ? { ...m, ...patch } : m)) }))
    onChanged?.()
  }, [update, onChanged])

  const saveName = useCallback(() => {
    const name = (nameDraft || '').trim() || '未命名组合'
    update({ name, updatedAt: Date.now() })
    setEditingName(false)
    onChanged?.()
  }, [nameDraft, update, onChanged])

  // ── 选择成员 ──
  if (picking) {
    return (
      <div className="flex-1 flex flex-col overflow-hidden">
        <div className="flex items-center gap-2 px-3 py-2 border-b border-white/5 bg-surface-800/30">
          <button type="button" onClick={() => { setPicking(null); setSearch('') }}
            className="p-1 rounded-lg hover:bg-white/10 text-surface-400 hover:text-white transition-colors"
            title="返回组合" aria-label="返回组合">
            <ChevronLeft className="w-4 h-4" />
          </button>
          <div className="flex items-center gap-0.5 p-0.5 rounded-lg bg-surface-800/70">
            {['character', 'weapon'].map(m => (
              <button key={m} type="button" data-tc={`combo-pick-${m}`} onClick={() => setPicking(m)}
                className={`px-2 py-0.5 rounded-md text-[11px] flex items-center gap-1 transition-colors ${
                  picking === m ? 'bg-primary-500/20 text-primary-300' : 'text-surface-400 hover:text-surface-200'}`}>
                {m === 'weapon' ? <Swords className="w-3 h-3" /> : <User className="w-3 h-3" />}
                {m === 'weapon' ? '武器' : '角色'}
              </button>
            ))}
          </div>
          <span className="text-[10px] text-surface-500">点击即可加入组合</span>
        </div>
        <EntityPicker
          mode={picking}
          items={(picking === 'weapon' ? weapons : characters).filter(it => !archive.members.some(m => memberKey(m.mode, m.id) === memberKey(picking, it.id)))}
          search={search}
          onSearch={setSearch}
          onPick={it => addMember(it, picking)}
        />
      </div>
    )
  }

  return (
    <div className="flex-1 flex flex-col overflow-hidden">
      {/* ── 存档头部 ── */}
      <div className="flex items-center gap-2 px-3 py-2 border-b border-white/5 bg-surface-800/30">
        <button type="button" data-tc="combo-back" onClick={() => onOpenCombo(null)}
          className="p-1 rounded-lg hover:bg-white/10 text-surface-400 hover:text-white transition-colors"
          title="返回存档列表" aria-label="返回存档列表">
          <ChevronLeft className="w-4 h-4" />
        </button>
        {editingName ? (
          <div className="flex-1 flex items-center gap-1 min-w-0">
            <input
              value={nameDraft}
              onChange={e => setNameDraft(e.target.value)}
              onKeyDown={e => { if (e.key === 'Enter') saveName(); if (e.key === 'Escape') { setNameDraft(archive.name); setEditingName(false) } }}
              autoFocus
              aria-label="组合名称"
              className="flex-1 min-w-0 px-1.5 py-0.5 rounded bg-surface-800 border border-primary-500/50 text-[12px] text-surface-100 outline-none"
            />
            <button type="button" onClick={saveName}
              className="p-1 rounded-lg hover:bg-white/10 text-green-400" title="保存名称" aria-label="保存名称">
              <Check className="w-3.5 h-3.5" />
            </button>
            <button type="button" onClick={() => { setNameDraft(archive.name); setEditingName(false) }}
              className="p-1 rounded-lg hover:bg-white/10 text-surface-500" title="取消" aria-label="取消改名">
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        ) : (
          <>
            <button type="button" data-tc="combo-name" onClick={() => { setNameDraft(archive.name); setEditingName(true) }}
              className="flex-1 min-w-0 text-left text-[12px] text-surface-100 truncate hover:text-white"
              title="点击改名">
              {archive.name}
            </button>
            <button type="button" onClick={() => { setNameDraft(archive.name); setEditingName(true) }}
              className="p-1 rounded-lg hover:bg-white/10 text-surface-500 hover:text-surface-200 transition-colors"
              title="重命名" aria-label="重命名组合">
              <Pencil className="w-3 h-3" />
            </button>
            <button type="button" onClick={onNewArchive}
              className="p-1 rounded-lg hover:bg-white/10 text-surface-500 hover:text-surface-200 transition-colors"
              title="新建组合" aria-label="新建组合">
              <Plus className="w-3.5 h-3.5" />
            </button>
            <button type="button" onClick={() => { if (window.confirm(`删除组合「${archive.name}」？`)) onRemoveArchive(comboId) }}
              className="p-1 rounded-lg hover:bg-red-500/10 text-surface-500 hover:text-red-400 transition-colors"
              title="删除此组合" aria-label="删除此组合">
              <Trash2 className="w-3.5 h-3.5" />
            </button>
          </>
        )}
      </div>

      <div ref={wrapRef} className="flex-1 overflow-auto p-3">
        {showHelp && (
          <div className="mb-3 p-2.5 rounded-xl bg-sky-500/10 border border-sky-500/20 text-[10px] text-surface-300 space-y-1 leading-relaxed">
            <p className="text-sky-400 font-medium">💡 组合用法</p>
            <p>• 一个组合 = 一份存档：成员（角色/武器）与进度条、已有材料、合成加成都会保存，可命名、随时打开。</p>
            <p>• 右侧是**所有成员合计**的材料需求；「已有」按整份库存填一次即可。</p>
            <p>• 同一角色可以出现在多个组合里，互不影响。</p>
          </div>
        )}

        <div data-tc-wide={wide ? '1' : '0'} data-tc-wrap={Math.round(wrapWidth)}
          className={`flex gap-3 ${wide ? 'flex-row items-start' : 'flex-col'}`}>
          {/* ── 左：成员 ── */}
          <div className={`space-y-2 ${wide ? 'w-[400px] shrink-0' : ''}`}>
            <div className="flex items-center gap-1.5">
              <span className="text-[11px] text-surface-400">成员（{archive.members.length}）</span>
              <span className="flex-1" />
              <button type="button" data-tc="combo-add" onClick={() => setPicking('character')}
                className="px-2 py-0.5 rounded-lg text-[10px] bg-white/10 hover:bg-white/20 text-surface-300 transition-colors flex items-center gap-1">
                <Plus className="w-3 h-3" />添加角色 / 武器
              </button>
              <GoodMaterialFill rows={plan?.rows || []} owned={archive.owned} onFill={(owned) => update(prev => ({ ...prev, owned }))} compact />
            </div>

            {archive.members.length === 0 ? (
              <div className="rounded-xl bg-surface-800/30 border border-white/5 px-3 py-6 text-center">
                <p className="text-[11px] text-surface-400">组合里还没有成员</p>
                <p className="text-[10px] text-surface-600">点右上角「添加角色 / 武器」开始</p>
              </div>
            ) : archive.members.map(m => {
              const key = memberKey(m.mode, m.id)
              const data = memberData[key]
              return (
                <MemberCard
                  key={key}
                  member={m}
                  entity={data?.entity}
                  compact={compact}
                  onRemove={() => removeMember(key)}
                  onPatch={patch => patchMember(key, patch)}
                />
              )
            })}

            {/* 合计的设置与结论都留在左列：右列整块留给材料表 */}
            {archive.members.length > 0 && !loading && (
              <>
                <div className="flex items-center gap-2 px-1 text-[10px] text-surface-500">
                  <span>合计需求 <span className="text-surface-300">{archive.members.length}</span> 个成员的培养材料</span>
                  {totals.exp > 0 && <span>· 经验合计 <span className="font-mono text-surface-300">{totals.exp.toLocaleString()}</span></span>}
                </div>
                {categories.length > 0 && (
                  <CraftBonusPicker
                    categories={categories}
                    groups={bonusGroups}
                    value={archive.bonus || {}}
                    onChange={v => { update({ bonus: v, updatedAt: Date.now() }); onChanged?.() }}
                  />
                )}
                <ResinSummary plan={plan} selected={selected} onClearSelection={clearSelection} lean={lean} />
              </>
            )}
          </div>

          {/* ── 右：材料合计（顶端开始，少滚动、多显示） ── */}
          <div className={`space-y-3 ${wide ? 'flex-1 min-w-0' : ''}`}>
            {loading && archive.members.length > 0 ? (
              <div className="flex items-center justify-center gap-2 py-10 text-surface-500">
                <Loader2 className="w-4 h-4 animate-spin" /><span className="text-[11px]">合计成员材料…</span>
              </div>
            ) : archive.members.length === 0 ? (
              <div className="rounded-xl bg-surface-800/30 border border-white/5 px-3 py-8 text-center">
                <p className="text-[11px] text-surface-500">加入成员后这里会显示合计需求</p>
              </div>
            ) : (
              <MaterialList wide={wide} plan={plan} images={images} owned={archive.owned || {}} onOwnedChange={setOwned}
                onOpenMaterial={onOpenMaterial} selected={selected} onToggleSource={toggleSource}
                lean={lean} onToggleLean={onToggleLean} />
            )}
          </div>
        </div>
      </div>
    </div>
  )
}

/** 成员卡片：名字 + 删除 + 该成员的进度条 */
function MemberCard({ member, entity, compact, onRemove, onPatch }) {
  const isWeapon = member.mode === 'weapon'
  const isTraveler = !isWeapon && entity?.character_type === 'traveler'
  const setRange = (field, v) => onPatch(isWeapon ? { range: v } : { ranges: { ...(member.ranges || CHAR_DEFAULT_RANGES), [field]: v } })
  const ranges = member.ranges || CHAR_DEFAULT_RANGES
  const wNodes = weaponNodesFor(entity?.rarity || 5)

  return (
    <div className="rounded-xl bg-surface-800/30 border border-white/5 p-2 space-y-1.5">
      <div className="flex items-center gap-2">
        <div className="w-7 h-7 rounded-lg bg-surface-700 overflow-hidden shrink-0" data-tc="member-thumb">
          <LazyImg name={entityImage(entity, member.mode)} className="w-full h-full object-cover"
            fallback={<span className="w-full h-full flex items-center justify-center text-[9px] text-surface-500">{entity?.name_zh?.[0] || '?'}</span>} />
        </div>
        <div className="flex-1 min-w-0">
          <RarityPlate rarity={entity?.rarity} className="max-w-full">
            <span className="text-[11px] text-surface-200 truncate">{entity?.name_zh || `#${member.id}`}</span>
          </RarityPlate>
          <p className="text-[9px] text-surface-500 pl-0.5 pt-[1px]">{isWeapon ? '武器' : '角色'}</p>
        </div>
        <button type="button" onClick={onRemove}
          className="p-1 rounded-lg hover:bg-red-500/10 text-surface-500 hover:text-red-400 transition-colors"
          title="移出组合" aria-label={`移出 ${entity?.name_zh || member.id}`}>
          <X className="w-3.5 h-3.5" />
        </button>
      </div>

      {isTraveler && (
        <div className="flex items-center gap-1 flex-wrap">
          <span className="text-[9px] text-surface-500">元素</span>
          {TRAVELER_ELEMENTS.map(el => (
            <button key={el.id} type="button" onClick={() => onPatch({ travelerElement: el.id })}
              className={`px-1.5 py-[1px] rounded text-[9px] transition-colors ${
                (member.travelerElement || TRAVELER_ELEMENTS[0].id) === el.id
                  ? 'bg-primary-500/20 text-primary-300' : 'text-surface-500 hover:text-surface-300'}`}>
              {el.name}
            </button>
          ))}
        </div>
      )}

      {isWeapon ? (
        <SliderBlock label="武器等级" nodes={wNodes}
          values={clampRange(member.range, wNodes.length)} onChange={v => setRange('range', v)} compact />
      ) : (
        <div className="space-y-1">
          <SliderBlock label="角色等级" nodes={LEVEL_NODES} values={clampRange(ranges.level, LEVEL_NODES.length)} onChange={v => setRange('level', v)} compact />
          <SliderBlock label="普通攻击" nodes={TALENT_NODES} values={clampRange(ranges.normal, TALENT_NODES.length)} onChange={v => setRange('normal', v)} compact />
          <SliderBlock label="元素战技" nodes={TALENT_NODES} values={clampRange(ranges.skill, TALENT_NODES.length)} onChange={v => setRange('skill', v)} compact />
          <SliderBlock label="元素爆发" nodes={TALENT_NODES} values={clampRange(ranges.burst, TALENT_NODES.length)} onChange={v => setRange('burst', v)} compact />
        </div>
      )}
    </div>
  )
}

function clampRange(value, len) {
  const max = len - 1
  const raw = Array.isArray(value) ? value : [0, max]
  const a = Math.max(0, Math.min(Number(raw[0]) || 0, max))
  const b = Math.max(a, Math.min(Number(raw[1]) ?? max, max))
  return [a, b]
}

export { ComboArchiveEditor }
