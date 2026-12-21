import { useMemo } from 'react'
import {
  ArrowRight, Crosshair, Database, Gem, Layers, RotateCcw, Save, Sparkles, Swords, Trash2, UserRound, Wand2,
} from 'lucide-react'
import { normalizeLookupKey, statLabel } from '../../utils/goodImport.mjs'
import { canonicalSetKey, setSelfStats } from '../../utils/combatAnalysis.mjs'
import {
  SLOT_LABELS, SLOTS, ascensionFromRow, buildLabPanel,
  characterBaseStats, loadoutSetCounts, makeWeapon, normalizeLabElement,
  secondaryKeyFromLabel,
} from '../../utils/combatLab.mjs'
import { ELEMENT_LABELS } from '../../utils/combatV2.mjs'
import {
  ElementBadge, EmptyState, LabImage, NumberField, SectionCard, SelectField,
  fmtNumber, fmtPct,
} from './shared.jsx'

const ASCENSION_LABELS = [
  '生命值', '攻击力', '防御力', '元素精通', '暴击率', '暴击伤害', '元素充能效率', '治疗加成',
  '物理伤害加成', '火元素伤害加成', '水元素伤害加成', '冰元素伤害加成', '雷元素伤害加成',
  '风元素伤害加成', '岩元素伤害加成', '草元素伤害加成',
]
const WEAPON_SECONDARY_LABELS = [
  '攻击力', '生命值', '防御力', '元素精通', '暴击率', '暴击伤害', '元素充能效率',
  '物理伤害加成', '火元素伤害加成', '水元素伤害加成', '冰元素伤害加成', '雷元素伤害加成',
  '风元素伤害加成', '岩元素伤害加成', '草元素伤害加成', '治疗加成',
]
const DAMAGE_ELEMENTS = ['pyro', 'hydro', 'cryo', 'electro', 'anemo', 'geo', 'dendro', 'physical']

function clearOverride(overrides, key) {
  const next = { ...(overrides || {}) }
  delete next[key]
  return next
}

function setOverride(overrides, key, value) {
  const next = { ...(overrides || {}) }
  if (value === '' || value == null) delete next[key]
  else next[key] = Number(value)
  return next
}

function invalidateSnapshot(loadout) {
  if (!loadout?.snapshot) return loadout
  return { ...loadout, snapshot: { ...loadout.snapshot, active: false } }
}

export default function BuildEditor({
  loadout, chars = [], weapons = [], artifactSets = [], mainStatTable = null,
  onChange, onOpenArtifact, onClearArtifact, onStartAnalysis, onOpenWorldTree,
  onDuplicate, onDelete, onSave, savedLabel,
}) {
  const character = loadout?.character || {}
  const panel = useMemo(() => buildLabPanel(loadout, { mainStatTable }), [loadout, mainStatTable])
  const setCounts = useMemo(() => loadoutSetCounts(loadout), [loadout])
  const setByKey = useMemo(() => {
    const map = new Map()
    for (const row of artifactSets || []) {
      for (const value of [row.name_zh, row.name_en, canonicalSetKey(row.name_en || row.name_zh)]) {
        const key = normalizeLookupKey(value)
        if (key) map.set(key, row)
      }
    }
    return map
  }, [artifactSets])
  const setEffects = useMemo(() => {
    try { return setSelfStats(setCounts, { element: character.element || 'pyro' }) } catch (_) { return { stats: {}, unmodeled: [] } }
  }, [setCounts, character.element])
  const weaponOptions = useMemo(() => {
    const list = weapons || []
    const matching = character.weaponTypeId == null
      ? list
      : list.filter((row) => Number(row.weapon_type_id) === Number(character.weaponTypeId))
    return (matching.length ? matching : list).slice().sort((a, b) => (
      (Number(b.rarity) || 0) - (Number(a.rarity) || 0) || String(a.name_zh).localeCompare(String(b.name_zh), 'zh')
    ))
  }, [weapons, character.weaponTypeId])
  const dbCharacter = chars.find((row) => Number(row.id) === Number(character.id)) || null
  const overrides = loadout?.panelOverrides || {}

  const updateCharacter = (patch, { invalidate = false } = {}) => {
    const next = {
      ...loadout,
      character: { ...character, ...patch },
      ...(invalidate ? { snapshot: loadout.snapshot ? { ...loadout.snapshot, active: false } : null } : {}),
    }
    onChange?.(next)
  }

  const updateWeapon = (patch, { invalidate = false } = {}) => {
    const next = {
      ...loadout,
      weapon: loadout.weapon ? { ...loadout.weapon, ...patch } : null,
      ...(invalidate ? { snapshot: loadout.snapshot ? { ...loadout.snapshot, active: false } : null } : {}),
    }
    onChange?.(next)
  }

  const resetBaseFromDb = () => {
    if (!dbCharacter) return
    const base = characterBaseStats(dbCharacter, character.level)
    const ascension = ascensionFromRow(dbCharacter)
    updateCharacter({
      baseHp: base.hp,
      baseAtk: base.atk,
      baseDef: base.def,
      ascensionKey: ascension.key,
      ascensionLabel: ascension.label,
      ascensionValue: ascension.value,
    }, { invalidate: true })
  }

  const selectWeapon = (id) => {
    if (!id) {
      onChange?.({ ...loadout, weapon: null, snapshot: loadout.snapshot ? { ...loadout.snapshot, active: false } : null })
      return
    }
    const row = weapons.find((item) => String(item.id) === String(id))
    if (!row) return
    const next = makeWeapon(row, { level: 90, refinement: 1 })
    onChange?.({ ...loadout, weapon: next, snapshot: loadout.snapshot ? { ...loadout.snapshot, active: false } : null })
  }

  const changeWeaponLevel = (value) => {
    const level = Math.max(1, Math.min(90, Number(value) || 90))
    const dbRow = weapons.find((item) => String(item.id) === String(loadout.weapon?.id))
    if (dbRow) {
      const next = makeWeapon(dbRow, { level, refinement: loadout.weapon?.refinement || 1 })
      updateWeapon(next, { invalidate: true })
    } else {
      updateWeapon({ level }, { invalidate: true })
    }
  }

  const changeWeaponRefinement = (value) => {
    const refinement = Math.max(1, Math.min(5, Number(value) || 1))
    const dbRow = weapons.find((item) => String(item.id) === String(loadout.weapon?.id))
    if (dbRow) {
      const next = makeWeapon(dbRow, { level: loadout.weapon?.level || 90, refinement })
      updateWeapon(next, { invalidate: true })
    } else {
      updateWeapon({ refinement }, { invalidate: true })
    }
  }

  const updateOverride = (scope, key, value) => {
    const nextOverrides = scope === 'dmgBonus'
      ? { ...overrides, dmgBonus: setOverride(overrides.dmgBonus || {}, key, value) }
      : setOverride(overrides, key, value)
    onChange?.({ ...loadout, panelOverrides: nextOverrides })
  }

  const resetPanelOverrides = () => {
    onChange?.({
      ...loadout,
      panelOverrides: {},
      snapshot: loadout.snapshot ? { ...loadout.snapshot, active: false } : null,
    })
  }

  const useSnapshot = () => {
    if (!loadout?.snapshot?.panel) return
    onChange?.({
      ...loadout,
      panelOverrides: {},
      snapshot: { ...loadout.snapshot, active: true },
    })
  }

  if (!loadout) {
    return <EmptyState title="还没有配装" hint="从左侧选择角色后新建一套配装。" />
  }

  return (
    <div className="space-y-2.5">
      <div className="flex flex-wrap items-center gap-2 rounded-xl border border-surface-700/45 bg-surface-900/40 px-3 py-2">
        <LabImage
          file={character.cardArt}
          alt={character.name}
          className="h-11 w-11 shrink-0 rounded-lg"
          fallback={<span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg bg-surface-800 text-base font-bold text-surface-400">{(character.name || '?').slice(0, 1)}</span>}
        />
        <div className="min-w-0">
          <div className="flex items-center gap-1.5">
            <span className="truncate text-[14px] font-semibold text-surface-100">{character.name}</span>
            <ElementBadge element={character.element} />
            <span className="text-[9px] text-surface-500">Lv.{character.level} · C{character.constellation}</span>
          </div>
          <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[9px] text-surface-500">
            <span>{loadout.weapon?.name || '无武器'}{loadout.weapon ? ` · 精${loadout.weapon.refinement}` : ''}</span>
            <span>·</span>
            <span>{loadout.artifacts.length}/5 件圣遗物</span>
            {savedLabel && <><span>·</span><span className="text-green-400/80">{savedLabel}</span></>}
            {loadout.snapshot?.active && <span className="rounded bg-sky-500/15 px-1.5 py-0.5 text-sky-300">导入面板快照生效中</span>}
            {loadout.auto && <span className="rounded bg-amber-500/15 px-1.5 py-0.5 text-amber-300">自动带入</span>}
          </div>
        </div>
        <div className="ml-auto flex flex-wrap items-center gap-1">
          <input
            value={loadout.name}
            onChange={(event) => onChange?.({ ...loadout, name: event.target.value })}
            aria-label="配装名称"
            className="h-7 w-36 rounded-md border border-surface-700/60 bg-surface-800/70 px-2 text-[11px] text-surface-100 focus:border-amber-400/50 focus:outline-none"
          />
          <button type="button" onClick={onSave} className="inline-flex items-center gap-1 rounded-md bg-green-600 px-2 py-1 text-[10px] font-semibold text-white hover:bg-green-500">
            <Save className="h-3 w-3" />保存
          </button>
          <button type="button" onClick={onDuplicate} className="inline-flex items-center gap-1 rounded-md border border-surface-700/60 px-2 py-1 text-[10px] text-surface-300 hover:border-surface-500 hover:text-white">
            <Layers className="h-3 w-3" />复制
          </button>
          <button type="button" onClick={onDelete} aria-label="删除配装" className="rounded-md border border-red-500/30 p-1 text-red-300/80 hover:bg-red-500/10" title="删除配装">
            <Trash2 className="h-3 w-3" />
          </button>
          <button type="button" onClick={onStartAnalysis} className="inline-flex items-center gap-1 rounded-md bg-amber-500/15 px-2 py-1 text-[10px] text-amber-200 hover:bg-amber-500/25">
            <Crosshair className="h-3 w-3" />开始分析
          </button>
        </div>
      </div>

      <div className="grid gap-2.5 lg:grid-cols-[1.05fr_.95fr]">
        <div className="min-w-0 space-y-2.5">
          <SectionCard
            title="角色基础值"
            icon={UserRound}
            hint="可直接改白值 / 突破属性；改完会按「基础值 + 武器 + 圣遗物」重算"
            actions={(
              <>
                <button type="button" onClick={resetBaseFromDb} className="inline-flex items-center gap-1 rounded border border-surface-700/60 px-1.5 py-0.5 text-[9px] text-surface-300 hover:border-amber-400/50">
                  <RotateCcw className="h-2.5 w-2.5" />按数据库重算
                </button>
              </>
            )}
          >
            <div className="grid gap-2 sm:grid-cols-3">
              <NumberField label="等级" value={character.level} min={1} max={100} onChange={(value) => updateCharacter({ level: Number(value) || 90 }, { invalidate: true })} />
              <NumberField label="基础生命值" value={character.baseHp} min={0} onChange={(value) => updateCharacter({ baseHp: Number(value) || 0 }, { invalidate: true })} />
              <NumberField label="基础攻击力" value={character.baseAtk} min={0} onChange={(value) => updateCharacter({ baseAtk: Number(value) || 0 }, { invalidate: true })} />
            </div>
            <div className="grid gap-2 sm:grid-cols-3">
              <NumberField label="基础防御力" value={character.baseDef} min={0} onChange={(value) => updateCharacter({ baseDef: Number(value) || 0 }, { invalidate: true })} />
              <SelectField label="突破属性" value={character.ascensionLabel} onChange={(value) => updateCharacter({ ascensionLabel: value, ascensionKey: secondaryKeyFromLabel(value) }, { invalidate: true })}>
                <option value="">无 / 不计算</option>
                {ASCENSION_LABELS.map((label) => <option key={label} value={label}>{label}</option>)}
              </SelectField>
              <NumberField label="突破数值" value={character.ascensionValue} step={0.1} onChange={(value) => updateCharacter({ ascensionValue: Number(value) || 0 }, { invalidate: true })} />
            </div>
            <div className="grid gap-2 sm:grid-cols-4">
              <SelectField label="元素" value={character.element} onChange={(value) => updateCharacter({ element: normalizeLabElement(value) }, { invalidate: true })}>
                {DAMAGE_ELEMENTS.map((key) => <option key={key} value={key}>{ELEMENT_LABELS[key]}</option>)}
              </SelectField>
              <NumberField label="命之座" value={character.constellation} min={0} max={6} onChange={(value) => updateCharacter({ constellation: Math.max(0, Math.min(6, Number(value) || 0)) })} />
              <NumberField label="普攻等级" value={character.talentLevels?.auto ?? 10} min={1} max={15} onChange={(value) => updateCharacter({ talentLevels: { ...(character.talentLevels || {}), auto: Number(value) || 10 } })} />
              <NumberField label="战技等级" value={character.talentLevels?.skill ?? 10} min={1} max={15} onChange={(value) => updateCharacter({ talentLevels: { ...(character.talentLevels || {}), skill: Number(value) || 10 } })} />
            </div>
            <div className="grid gap-2 sm:grid-cols-4">
              <NumberField label="爆发等级" value={character.talentLevels?.burst ?? 10} min={1} max={15} onChange={(value) => updateCharacter({ talentLevels: { ...(character.talentLevels || {}), burst: Number(value) || 10 } })} />
              <div className="sm:col-span-3 flex items-end text-[9px] leading-relaxed text-surface-500">
                天赋等级仅用于技能伤害记录与自身候选；技能倍率在分析页单独选。基础值按本地库 80/90/95/100 级数据插值。
              </div>
            </div>
          </SectionCard>

          <SectionCard
            title="武器"
            icon={Swords}
            hint="白值与副属性可继续手改；换武器后自动重算"
            actions={(
              <button type="button" onClick={() => selectWeapon('')} className="rounded border border-surface-700/60 px-1.5 py-0.5 text-[9px] text-surface-400 hover:border-red-400/40 hover:text-red-300">
                卸下
              </button>
            )}
          >
            <div className="grid gap-2 sm:grid-cols-[1.3fr_.7fr_.7fr]">
              <SelectField label="武器" value={loadout.weapon?.id ?? ''} onChange={selectWeapon}>
                <option value="">无武器 / 仅角色基础值</option>
                {weaponOptions.map((row) => <option key={row.id} value={row.id}>{row.name_zh} · {row.rarity}★</option>)}
              </SelectField>
              <NumberField label="武器等级" value={loadout.weapon?.level ?? 90} min={1} max={90} onChange={changeWeaponLevel} disabled={!loadout.weapon} />
              <NumberField label="精炼" value={loadout.weapon?.refinement ?? 1} min={1} max={5} onChange={changeWeaponRefinement} disabled={!loadout.weapon} />
            </div>
            {loadout.weapon ? (
              <>
                <div className="grid gap-2 sm:grid-cols-3">
                  <NumberField label="基础攻击力（白值）" value={loadout.weapon.baseAtk} min={0} onChange={(value) => updateWeapon({ baseAtk: Number(value) || 0 }, { invalidate: true })} />
                  <SelectField label="副属性" value={loadout.weapon.secondaryLabel} onChange={(value) => updateWeapon({ secondaryLabel: value, secondaryKey: secondaryKeyFromLabel(value) }, { invalidate: true })}>
                    <option value="">无副属性</option>
                    {WEAPON_SECONDARY_LABELS.map((label) => <option key={label} value={label}>{label}</option>)}
                  </SelectField>
                  <NumberField label="副属性数值" value={loadout.weapon.secondaryValue} step={0.1} onChange={(value) => updateWeapon({ secondaryValue: Number(value) || 0 }, { invalidate: true })} />
                </div>
                {loadout.weapon.passiveDesc && (
                  <details className="rounded-md border border-surface-700/40 bg-surface-900/40 px-2 py-1 text-[9px] text-surface-400">
                    <summary className="cursor-pointer text-surface-300">{loadout.weapon.passiveName || '武器被动'}（点击展开）</summary>
                    <p className="mt-1 whitespace-pre-wrap leading-relaxed">{loadout.weapon.passiveDesc}</p>
                  </details>
                )}
              </>
            ) : (
              <div className="rounded-md border border-dashed border-surface-700/50 px-2 py-3 text-center text-[9px] text-surface-500">
                没有武器：只按角色基础值 + 圣遗物计算。也可以直接从下方「手动值」改基础攻击。
              </div>
            )}
          </SectionCard>

          <SectionCard
            title="圣遗物"
            icon={Gem}
            hint="5 个部位可自由装配 / 导入 / 手改；套装按 2 / 4 件自动计算"
            actions={<span className="text-[9px] text-surface-500">{loadout.artifacts.length}/5</span>}
          >
            <div className="grid gap-1.5 sm:grid-cols-2">
              {SLOTS.map((slot) => {
                const artifact = (loadout.artifacts || []).find((item) => item.slotKey === slot)
                return (
                  <div key={slot} className={`rounded-lg border p-2 ${artifact ? 'border-surface-700/50 bg-surface-900/50' : 'border-dashed border-surface-700/50 bg-surface-900/20'}`}>
                    <div className="flex items-center gap-2">
                      <LabImage
                        file={artifact?.image}
                        alt={artifact?.setName || SLOT_LABELS[slot]}
                        className="h-9 w-9 shrink-0 rounded"
                        contain
                        fallback={<span className="flex h-9 w-9 shrink-0 items-center justify-center rounded bg-surface-800"><Gem className="h-4 w-4 text-surface-500" /></span>}
                      />
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1">
                          <span className="truncate text-[10px] font-medium text-surface-200">{artifact ? artifact.setName : SLOT_LABELS[slot]}</span>
                          {artifact && <span className="shrink-0 text-[8px] text-amber-400">+{artifact.level}</span>}
                        </div>
                        <div className="truncate text-[9px] text-surface-500">
                          {artifact ? `${statLabel(artifact.mainStatKey)} ${artifact.mainStatValue}${String(artifact.mainStatKey).endsWith('_') ? '%' : ''}` : '未装配'}
                        </div>
                      </div>
                      <div className="flex shrink-0 items-center gap-1">
                        <button type="button" onClick={() => onOpenArtifact?.(slot, artifact || null)}
                          className="rounded border border-amber-500/30 bg-amber-500/10 px-1.5 py-0.5 text-[8px] text-amber-200 hover:bg-amber-500/20">
                          {artifact ? '编辑' : '装配'}
                        </button>
                        {artifact && (
                          <button type="button" onClick={() => onClearArtifact?.(slot)} aria-label={`卸下${SLOT_LABELS[slot]}`} className="rounded p-1 text-surface-500 hover:bg-red-500/10 hover:text-red-300" title="卸下">
                            <Trash2 className="h-3 w-3" />
                          </button>
                        )}
                      </div>
                    </div>
                    {artifact && (
                      <div className="mt-1 flex flex-wrap gap-x-2 gap-y-0.5 text-[8px] text-surface-500">
                        {artifact.substats.length === 0 && <span>无副词条</span>}
                        {artifact.substats.map((sub, index) => (
                          <span key={`${sub.key}-${index}`} className="whitespace-nowrap">
                            {statLabel(sub.key)} <span className="text-surface-300">{sub.value}</span>
                          </span>
                        ))}
                      </div>
                    )}
                  </div>
                )
              })}
            </div>

            {(Object.keys(setCounts).length > 0 || setEffects.unmodeled.length > 0) && (
              <div className="rounded-lg border border-surface-700/40 bg-surface-900/40 px-2 py-1.5">
                <div className="flex flex-wrap items-center gap-1">
                  <span className="text-[9px] text-surface-500">套装</span>
                  {Object.entries(setCounts).map(([key, count]) => {
                    const row = setByKey.get(normalizeLookupKey(key))
                    return (
                      <span key={key} className={`rounded border px-1.5 py-0.5 text-[8px] ${count >= 4 ? 'border-amber-400/40 bg-amber-500/10 text-amber-200' : count >= 2 ? 'border-sky-400/30 bg-sky-500/10 text-sky-200' : 'border-surface-700/50 text-surface-400'}`}>
                        {row?.name_zh || key} ×{count}
                      </span>
                    )
                  })}
                </div>
                {(Object.entries(setCounts)).map(([key, count]) => {
                  const row = setByKey.get(normalizeLookupKey(key))
                  if (!row) return null
                  return (
                    <div key={`${key}-text`} className="mt-1 text-[8px] leading-relaxed text-surface-500">
                      {count >= 2 && row.two_piece_bonus && <div>2 件套：{row.two_piece_bonus}</div>}
                      {count >= 4 && row.four_piece_bonus && <div>4 件套：{row.four_piece_bonus}</div>}
                    </div>
                  )
                })}
                {setEffects.unmodeled.length > 0 && (
                  <div className="mt-1 text-[8px] text-amber-200/70">
                    以下套装没有内置面板效果，请用增减益条目补入：{setEffects.unmodeled.join('、')}
                  </div>
                )}
              </div>
            )}
          </SectionCard>
        </div>

        <div className="min-w-0 space-y-2.5">
          <SectionCard
            title="当前面板"
            icon={Sparkles}
            hint={loadout.snapshot?.active ? '导入快照：已含武器白值/副属性与圣遗物；改配装后自动改为按配装重算' : '按基础值 + 武器 + 圣遗物实时计算'}
            actions={(
              <>
                {loadout.snapshot?.panel && (
                  <button type="button" onClick={useSnapshot} className={`rounded border px-1.5 py-0.5 text-[9px] ${loadout.snapshot.active ? 'border-sky-400/50 bg-sky-500/10 text-sky-200' : 'border-surface-700/60 text-surface-300 hover:border-sky-400/50'}`}>
                    使用导入快照
                  </button>
                )}
                <button type="button" onClick={resetPanelOverrides} className="rounded border border-surface-700/60 px-1.5 py-0.5 text-[9px] text-surface-300 hover:border-amber-400/50">
                  重置微调
                </button>
              </>
            )}
          >
            <div className="grid grid-cols-3 gap-1.5">
              {[
                ['生命值', fmtNumber(panel.hp)],
                ['攻击力', fmtNumber(panel.atk)],
                ['防御力', fmtNumber(panel.def)],
                ['元素精通', fmtNumber(panel.em)],
                ['暴击率', fmtPct(panel.critRate)],
                ['暴击伤害', fmtPct(panel.critDMG)],
                ['充能效率', fmtPct(panel.er)],
                ['治疗加成', fmtPct(panel.heal)],
                [`${ELEMENT_LABELS[character.element] || ''}增伤`, fmtPct(panel.dmgBonus?.[character.element] || 0)],
              ].map(([label, value]) => (
                <div key={label} className="rounded-md border border-surface-700/40 bg-surface-900/40 px-2 py-1.5">
                  <div className="text-[8px] text-surface-500">{label}</div>
                  <div className="mt-0.5 font-mono text-[12px] font-semibold text-surface-100 tabular-nums">{value}</div>
                </div>
              ))}
            </div>
            {loadout.snapshot?.active && (
              <div className="rounded border border-sky-500/25 bg-sky-500/10 px-2 py-1 text-[8px] leading-relaxed text-sky-100">
                {loadout.snapshot.note || '当前显示的是导入快照，武器白值/副属性与圣遗物已经包含在内'}。下方武器、圣遗物只作为之后重算的依据，不会重复叠加；改任一项后快照自动失效。
              </div>
            )}
            <div className="text-[8px] leading-relaxed text-surface-500">
              白值 = 角色基础 + 武器白值；固定攻击 / 生命 / 防御来自圣遗物主副词条。套装 2 / 4 件效果按内置可量化部分计入，条件效果请用分析页增减益补入。
            </div>
          </SectionCard>

          <SectionCard title="面板微调（可选）" icon={Wand2} hint="想复刻某个具体面板时，直接覆盖最终值；留空 = 用计算值">
            <div className="grid grid-cols-3 gap-1.5">
              <NumberField label="最终生命值" value={overrides.finalHp ?? ''} onChange={(value) => updateOverride('panel', 'finalHp', value)} placeholder={fmtNumber(panel.hp)} />
              <NumberField label="最终攻击力" value={overrides.finalAtk ?? ''} onChange={(value) => updateOverride('panel', 'finalAtk', value)} placeholder={fmtNumber(panel.atk)} />
              <NumberField label="最终防御力" value={overrides.finalDef ?? ''} onChange={(value) => updateOverride('panel', 'finalDef', value)} placeholder={fmtNumber(panel.def)} />
              <NumberField label="元素精通" value={overrides.em ?? ''} onChange={(value) => updateOverride('panel', 'em', value)} placeholder={fmtNumber(panel.em)} />
              <NumberField label="暴击率 %" value={overrides.critRate ?? ''} step={0.1} onChange={(value) => updateOverride('panel', 'critRate', value)} placeholder={fmtPct(panel.critRate)} />
              <NumberField label="暴击伤害 %" value={overrides.critDMG ?? ''} step={0.1} onChange={(value) => updateOverride('panel', 'critDMG', value)} placeholder={fmtPct(panel.critDMG)} />
              <NumberField label="充能效率 %" value={overrides.er ?? ''} step={0.1} onChange={(value) => updateOverride('panel', 'er', value)} placeholder={fmtPct(panel.er)} />
              <NumberField label="治疗加成 %" value={overrides.heal ?? ''} step={0.1} onChange={(value) => updateOverride('panel', 'heal', value)} placeholder={fmtPct(panel.heal)} />
            </div>
            <div className="mt-1 grid grid-cols-4 gap-1.5">
              {DAMAGE_ELEMENTS.map((key) => (
                <NumberField
                  key={key}
                  label={`${ELEMENT_LABELS[key]}增伤 %`}
                  value={overrides.dmgBonus?.[key] ?? ''}
                  step={0.1}
                  onChange={(value) => updateOverride('dmgBonus', key, value)}
                  placeholder={fmtPct(panel.dmgBonus?.[key] || 0)}
                />
              ))}
            </div>
            <div className="grid grid-cols-5 gap-1.5">
              {[
                ['normalDmg', '普攻增伤'], ['chargedDmg', '重击增伤'], ['plungeDmg', '下落增伤'], ['skillDmg', '战技增伤'], ['burstDmg', '爆发增伤'],
              ].map(([key, label]) => (
                <NumberField key={key} label={`${label} %`} value={overrides[key] ?? ''} step={0.1} onChange={(value) => updateOverride('panel', key, value)} placeholder={fmtPct(panel[key] || 0)} />
              ))}
            </div>
            <div className="text-[8px] text-surface-500">
              覆盖最终值会反推攻击 / 生命 / 防御百分比，后续增益仍按白值放大；想回到纯配装计算，点上方「重置微调」。
            </div>
          </SectionCard>

          <SectionCard title="下一步" icon={ArrowRight} hint="配装保存后，到分析页选择 2–4 套并排比较">
            <div className="flex flex-wrap items-center gap-2">
              <button type="button" onClick={onStartAnalysis} className="inline-flex items-center gap-1 rounded-md bg-amber-500 px-3 py-1.5 text-[11px] font-semibold text-surface-950 hover:bg-amber-400">
                <Crosshair className="h-3.5 w-3.5" />开始实战分析
              </button>
              <button type="button" onClick={onOpenWorldTree} className="inline-flex items-center gap-1 rounded-md border border-emerald-500/35 bg-emerald-500/10 px-2.5 py-1.5 text-[10px] text-emerald-200 hover:bg-emerald-500/20">
                <Database className="h-3 w-3" />去世界树找圣遗物
              </button>
              <span className="text-[9px] text-surface-500">
                世界树保留圣遗物分配建议与实战最佳搭配搜索；会把当前角色和配置带过去。
              </span>
            </div>
          </SectionCard>
        </div>
      </div>
    </div>
  )
}
