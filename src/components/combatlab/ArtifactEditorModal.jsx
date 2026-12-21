import { useEffect, useMemo, useState } from 'react'
import { Check, Gem, Layers, Plus, Save, Search, Trash2, X } from 'lucide-react'
import useOverlay from '../../hooks/useOverlay'
import { normalizeLookupKey, statLabel } from '../../utils/goodImport.mjs'
import { mainStatNumber } from '../../utils/artifactStats.mjs'
import { canonicalSetKey } from '../../utils/combatAnalysis.mjs'
import {
  DEFAULT_SUBSTAT_VALUES, SLOT_LABELS, SLOT_MAIN_STATS, SLOTS, SUBSTAT_KEYS,
  makeArtifact, parseStatNumber, slotFromPos,
} from '../../utils/combatLab.mjs'
import { Chip, LabImage, NumberField, SelectField } from './shared.jsx'

function setDraftFromArtifact(artifact, slot) {
  if (artifact) {
    return {
      setKey: artifact.setKey || '',
      setName: artifact.setName || artifact.setKey || '',
      slotKey: artifact.slotKey || slot,
      rarity: Number(artifact.rarity) || 5,
      level: Number(artifact.level) || 0,
      mainStatKey: artifact.mainStatKey || SLOT_MAIN_STATS[artifact.slotKey || slot]?.[0] || 'hp',
      mainStatValue: artifact.mainStatValue,
      substats: (artifact.substats || []).map((item) => ({ key: item.key, value: item.value })),
      image: artifact.image || '',
      id: artifact.id,
      source: artifact.source,
      sourceId: artifact.sourceId,
    }
  }
  const slotKey = slot || 'flower'
  return {
    setKey: '',
    setName: '',
    slotKey,
    rarity: 5,
    level: 0,
    mainStatKey: SLOT_MAIN_STATS[slotKey]?.[0] || 'hp',
    mainStatValue: null,
    substats: [],
    image: '',
    source: 'manual',
  }
}

function defaultSubstatsFor(mainStatKey) {
  const keys = ['critRate_', 'critDMG_', 'atk_', 'eleMas'].filter((key) => key !== mainStatKey)
  return keys.slice(0, 4).map((key) => ({ key, value: DEFAULT_SUBSTAT_VALUES[key] || 0 }))
}

export default function ArtifactEditorModal({
  open, slot = 'flower', artifact = null, sets = [], mainStatTable = null,
  accountArtifacts = [], onClose, onSave, onDelete,
}) {
  const ov = useOverlay({ open, onClose, label: '编辑圣遗物' })
  const [tab, setTab] = useState(accountArtifacts.length ? 'account' : 'manual')
  const [search, setSearch] = useState('')
  const [draft, setDraft] = useState(() => setDraftFromArtifact(artifact, slot))
  const [mainAuto, setMainAuto] = useState(!artifact || artifact?.mainStatValue == null)

  useEffect(() => {
    if (!open) return
    setTab(accountArtifacts.length ? 'account' : 'manual')
    setSearch('')
    setDraft(setDraftFromArtifact(artifact, slot))
    setMainAuto(!artifact || artifact?.mainStatValue == null)
  }, [open, artifact, slot])

  const setLookup = useMemo(() => {
    const map = new Map()
    for (const row of sets || []) {
      for (const value of [row.name_zh, row.name_en, String(row.id)]) {
        const key = normalizeLookupKey(value)
        if (key && !map.has(key)) map.set(key, row)
      }
    }
    return map
  }, [sets])

  const setOptions = useMemo(() => [...(sets || [])].sort((a, b) => (
    (Number(a.id) || 0) - (Number(b.id) || 0) || String(a.name_zh).localeCompare(String(b.name_zh), 'zh')
  )), [sets])

  const filteredAccountArtifacts = useMemo(() => {
    const query = search.trim().toLowerCase()
    return (accountArtifacts || [])
      .filter((item) => (slotFromPos(item.slotKey || item.pos) || item.slotKey) === draft.slotKey)
      .filter((item) => !query || [
        item.setName, item.setKey, item.pieceName, item.name, statLabel(item.mainStatKey),
      ].some((value) => String(value || '').toLowerCase().includes(query)))
      .slice(0, 160)
  }, [accountArtifacts, search, draft.slotKey])

  const autoMainValue = useMemo(
    () => mainStatNumber(mainStatTable, draft.rarity, draft.level, draft.mainStatKey),
    [mainStatTable, draft.rarity, draft.level, draft.mainStatKey],
  )

  useEffect(() => {
    if (!mainAuto) return
    if (autoMainValue == null) return
    setDraft((current) => ({ ...current, mainStatValue: autoMainValue }))
  }, [autoMainValue, mainAuto])

  if (!open) return null

  const setSlot = (nextSlot) => {
    setDraft((current) => ({
      ...current,
      slotKey: nextSlot,
      mainStatKey: SLOT_MAIN_STATS[nextSlot]?.includes(current.mainStatKey)
        ? current.mainStatKey
        : SLOT_MAIN_STATS[nextSlot]?.[0] || 'hp',
      mainStatValue: null,
    }))
    setMainAuto(true)
  }

  const setSet = (name) => {
    const row = sets.find((item) => item.name_zh === name) || null
    setDraft((current) => ({
      ...current,
      setName: row?.name_zh || name,
      setKey: row ? canonicalSetKey(row.name_en || row.name_zh) : '',
      image: row?.image || current.image,
    }))
  }

  const updateSubstat = (index, patch) => {
    setDraft((current) => ({
      ...current,
      substats: current.substats.map((item, itemIndex) => (itemIndex === index ? { ...item, ...patch } : item)),
    }))
  }

  const addSubstat = () => {
    if (draft.substats.length >= 4) return
    const used = new Set(draft.substats.map((item) => item.key))
    const key = SUBSTAT_KEYS.find((item) => !used.has(item) && item !== draft.mainStatKey) || 'atk_'
    setDraft((current) => ({
      ...current,
      substats: [...current.substats, { key, value: DEFAULT_SUBSTAT_VALUES[key] || 0 }],
    }))
  }

  const saveManual = () => {
    const next = makeArtifact({
      ...draft,
      setKey: draft.setKey || draft.setName,
      mainStatValue: mainAuto ? autoMainValue : draft.mainStatValue,
    }, { mainStatTable, setLookup })
    if (!next) return
    onSave?.(next)
    onClose?.()
  }

  const importAccountArtifact = (item) => {
    const next = makeArtifact(item, { mainStatTable, setLookup })
    if (!next) return
    onSave?.(next)
    onClose?.()
  }

  const mainOptions = SLOT_MAIN_STATS[draft.slotKey] || ['hp']
  const substatOptions = SUBSTAT_KEYS.filter((key) => key !== draft.mainStatKey)

  return (
    <div
      ref={ov.overlayRef}
      {...ov.overlayProps}
      data-overlay
      data-artifact-editor=""
      className="absolute inset-0 z-[80] flex items-center justify-center bg-black/65 p-3"
      onMouseDown={(event) => event.stopPropagation()}
    >
      <section
        data-ui-glass-dialog=""
        className="flex h-[min(760px,92%)] w-[min(980px,96%)] flex-col overflow-hidden rounded-xl border border-surface-600/60 bg-surface-950 shadow-2xl"
        onClick={(event) => event.stopPropagation()}
      >
        <header className="flex shrink-0 items-center gap-2 border-b border-surface-700/50 px-3.5 py-2.5">
          <Gem className="h-4 w-4 text-amber-300" />
          <div className="min-w-0 flex-1">
            <h2 className="text-[12px] font-semibold text-surface-100">装配圣遗物 · {SLOT_LABELS[draft.slotKey] || draft.slotKey}</h2>
            <p className="text-[9px] text-surface-500">从账号圣遗物导入，或手动填写套装 / 主副词条；导入后仍可继续改。</p>
          </div>
          <button type="button" onClick={onClose} aria-label="关闭圣遗物编辑" className="rounded p-1 text-surface-400 hover:bg-surface-800 hover:text-white">
            <X className="h-4 w-4" />
          </button>
        </header>

        <div className="flex shrink-0 flex-wrap items-center gap-1 border-b border-surface-700/40 px-3 py-1.5">
          {accountArtifacts.length > 0 && (
            <Chip active={tab === 'account'} onClick={() => setTab('account')}>从账号导入</Chip>
          )}
          <Chip active={tab === 'manual'} onClick={() => setTab('manual')}>手动编辑</Chip>
          <span className="ml-auto text-[9px] text-surface-500">部位</span>
          <select
            value={draft.slotKey}
            onChange={(event) => setSlot(event.target.value)}
            className="h-6 rounded border border-surface-700/60 bg-surface-800 px-1 text-[9px] text-surface-200"
          >
            {SLOTS.map((item) => <option key={item} value={item}>{SLOT_LABELS[item]}</option>)}
          </select>
        </div>

        {tab === 'account' ? (
          <div className="flex min-h-0 flex-1 flex-col">
            <div className="flex shrink-0 items-center gap-2 border-b border-surface-800/60 px-3 py-2">
              <label className="flex h-7 min-w-0 flex-1 items-center gap-1.5 rounded-md border border-surface-700/60 bg-surface-800/60 px-2">
                <Search className="h-3 w-3 shrink-0 text-surface-500" />
                <input
                  value={search}
                  onChange={(event) => setSearch(event.target.value)}
                  placeholder="搜索套装 / 主词条"
                  className="min-w-0 flex-1 bg-transparent text-[10px] text-surface-100 placeholder:text-surface-600 focus:outline-none"
                />
              </label>
              <span className="shrink-0 text-[9px] text-surface-500">{filteredAccountArtifacts.length} 件</span>
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto p-2.5">
              {filteredAccountArtifacts.length === 0 ? (
                <div className="py-10 text-center text-[10px] text-surface-500">
                  当前账号没有这个部位的圣遗物。切到「手动编辑」新建一件。
                </div>
              ) : (
                <div className="grid gap-1.5 sm:grid-cols-2 lg:grid-cols-3">
                  {filteredAccountArtifacts.map((item, index) => {
                    const normalized = makeArtifact(item, { mainStatTable, setLookup })
                    if (!normalized) return null
                    return (
                      <button
                        key={`${item.sourceId || item.id || index}`}
                        type="button"
                        onClick={() => importAccountArtifact(item)}
                        className="flex min-w-0 items-start gap-2 rounded-lg border border-surface-700/45 bg-surface-900/50 p-2 text-left transition-colors hover:border-amber-400/50 hover:bg-amber-500/5"
                      >
                        <LabImage file={normalized.image} alt={normalized.setName} className="h-9 w-9 shrink-0 rounded" contain fallback={<span className="flex h-9 w-9 shrink-0 items-center justify-center rounded bg-surface-800"><Layers className="h-4 w-4 text-surface-500" /></span>} />
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-[10px] font-medium text-surface-100">{normalized.setName}</span>
                          <span className="block truncate text-[9px] text-surface-400">
                            +{normalized.level} · {statLabel(normalized.mainStatKey)} {normalized.mainStatValue}{String(normalized.mainStatKey).endsWith('_') ? '%' : ''}
                          </span>
                          <span className="mt-0.5 block truncate text-[8px] text-surface-500">
                            {normalized.substats.map((sub) => `${statLabel(sub.key)} ${sub.value}`).join(' · ') || '无副词条'}
                          </span>
                        </span>
                        <Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-300/70" />
                      </button>
                    )
                  })}
                </div>
              )}
            </div>
          </div>
        ) : (
          <div className="min-h-0 flex-1 overflow-y-auto p-3">
            <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
              <SelectField label="套装" value={draft.setName} onChange={setSet}>
                <option value="">散件 / 未指定</option>
                {setOptions.map((row) => <option key={row.id} value={row.name_zh}>{row.name_zh}</option>)}
              </SelectField>
              <SelectField label="稀有度" value={draft.rarity} onChange={(value) => { setDraft((current) => ({ ...current, rarity: Number(value) })); setMainAuto(true) }}>
                {[5, 4, 3, 2, 1].map((value) => <option key={value} value={value}>{value} ★</option>)}
              </SelectField>
              <NumberField label="等级" value={draft.level} min={0} max={20} onChange={(value) => { setDraft((current) => ({ ...current, level: Number(value) || 0 })); setMainAuto(true) }} suffix="+" />
              <SelectField label="主词条" value={draft.mainStatKey} onChange={(value) => { setDraft((current) => ({ ...current, mainStatKey: value })); setMainAuto(true) }}>
                {mainOptions.map((key) => <option key={key} value={key}>{statLabel(key)}</option>)}
              </SelectField>
            </div>

            <div className="mt-3 grid gap-2 sm:grid-cols-2">
              <div className="flex items-end gap-2">
                <NumberField
                  label="主词条数值"
                  value={mainAuto ? (autoMainValue ?? '') : draft.mainStatValue}
                  step={0.1}
                  onChange={(value) => { setMainAuto(false); setDraft((current) => ({ ...current, mainStatValue: value })) }}
                  suffix={String(draft.mainStatKey).endsWith('_') ? '%' : ''}
                  className="flex-1"
                />
                <button
                  type="button"
                  onClick={() => setMainAuto(true)}
                  className={`mb-0.5 rounded border px-2 py-1 text-[9px] ${mainAuto ? 'border-amber-400/40 bg-amber-500/10 text-amber-200' : 'border-surface-600 text-surface-400 hover:text-surface-200'}`}
                >
                  {mainAuto ? '按等级表计算' : '恢复自动'}
                </button>
              </div>
              <div className="text-[9px] leading-relaxed text-surface-500">
                主词条默认按稀有度 / 等级自动算；想复刻某个具体面板时可以直接改数值。
                副词条最多 4 条，数值按 wiki / GOOD 的显示口径填百分比。
              </div>
            </div>

            <div className="mt-3 rounded-lg border border-surface-700/45 bg-surface-900/40 p-2">
              <div className="mb-1.5 flex items-center justify-between">
                <span className="text-[10px] font-medium text-surface-200">副词条</span>
                <button type="button" onClick={addSubstat} disabled={draft.substats.length >= 4}
                  className="inline-flex items-center gap-0.5 rounded border border-surface-700/60 px-1.5 py-0.5 text-[9px] text-surface-300 hover:border-amber-400/50 disabled:opacity-40">
                  <Plus className="h-2.5 w-2.5" />加一条
                </button>
              </div>
              {draft.substats.length === 0 ? (
                <div className="py-4 text-center text-[9px] text-surface-500">还没有副词条。点「加一条」开始。</div>
              ) : (
                <div className="space-y-1">
                  {draft.substats.map((sub, index) => (
                    <div key={index} className="grid grid-cols-[1fr_110px_28px] items-center gap-1.5">
                      <select
                        value={sub.key}
                        onChange={(event) => updateSubstat(index, { key: event.target.value, value: DEFAULT_SUBSTAT_VALUES[event.target.value] ?? sub.value })}
                        className="h-7 rounded border border-surface-700/60 bg-surface-800 px-1.5 text-[10px] text-surface-200"
                      >
                        {substatOptions.map((key) => <option key={key} value={key}>{statLabel(key)}</option>)}
                      </select>
                      <input
                        type="number"
                        step={0.1}
                        value={sub.value ?? ''}
                        onChange={(event) => updateSubstat(index, { value: parseStatNumber(event.target.value) })}
                        className="h-7 rounded border border-surface-700/60 bg-surface-800 px-1.5 text-right text-[10px] text-surface-100 tabular-nums"
                      />
                      <button type="button" onClick={() => setDraft((current) => ({ ...current, substats: current.substats.filter((_, itemIndex) => itemIndex !== index) }))}
                        className="rounded p-1 text-surface-500 hover:bg-red-500/10 hover:text-red-300" aria-label="删除副词条">
                        <Trash2 className="h-3 w-3" />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="mt-3 flex flex-wrap items-center gap-2">
              <button type="button" onClick={saveManual}
                className="inline-flex items-center gap-1 rounded-md bg-green-600 px-3 py-1.5 text-[10px] font-semibold text-white hover:bg-green-500">
                <Save className="h-3 w-3" />保存并装配
              </button>
              {artifact && onDelete && (
                <button type="button" onClick={() => { onDelete?.(artifact); onClose?.() }}
                  className="inline-flex items-center gap-1 rounded-md border border-red-500/40 px-2 py-1.5 text-[10px] text-red-300 hover:bg-red-500/10">
                  <Trash2 className="h-3 w-3" />卸下
                </button>
              )}
              <span className="ml-auto text-[9px] text-surface-500">套装效果由配装页按 2 / 4 件套自动计算；未收录的套装不会假装有收益。</span>
            </div>
          </div>
        )}
      </section>
    </div>
  )
}
