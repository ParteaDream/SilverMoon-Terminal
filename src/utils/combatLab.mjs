/**
 * 提瓦特实战分析局 — 配装数据模型与面板构建（纯函数，不碰 React / 数据库）
 *
 * 一套配装（loadout）保存：
 *   · 角色基础值：等级 / 基础生命·攻击·防御 / 突破属性 / 命座 / 天赋等级
 *   · 武器：等级 / 精炼 / 白值 / 副属性
 *   · 5 件圣遗物：套装 / 主词条 / 副词条 / 稀有度 / 等级
 *   · 面板微调：最终生命·攻击·防御、双暴、精通、充能、增伤
 *   · 分析配置：伤害类型 / 技能 / 反应 / 共鸣 / 增减益 / 测试组合所用快照
 *
 * 设计口径：
 *   · 能按「基础值 + 武器 + 圣遗物」算的，优先实时算；
 *   · 从米游社 / 世界树带进来的精确面板存成 snapshot，用户改配装后自动失效；
 *   · 任何字段都允许手动覆盖，保证「自定义分析角色的面板（包括基础值）」。
 */

import { apiArtifactTotals, goodArtifactTotals } from './characterPanel.mjs'
import {
  artifactSetCounts, buildRecommendedPanel, buildTeammatePanel, canonicalSetKey, panelFromApi,
} from './combatAnalysis.mjs'
import {
  ELEMENT_LABELS, elementKey, normalizePanel, panelFromFinals,
} from './combatV2.mjs'
import { mainStatNumber } from './artifactStats.mjs'
import { normalizeLookupKey, statLabel } from './goodImport.mjs'

export const LAB_VERSION = 1
export const SLOTS = ['flower', 'plume', 'sands', 'goblet', 'circlet']
export const SLOT_LABELS = {
  flower: '生之花', plume: '死之羽', sands: '时之沙', goblet: '空之杯', circlet: '理之冠',
}
export const SLOT_MAIN_STATS = {
  flower: ['hp'],
  plume: ['atk'],
  sands: ['hp_', 'atk_', 'def_', 'eleMas', 'enerRech_'],
  goblet: ['hp_', 'atk_', 'def_', 'eleMas', 'pyro_dmg_', 'hydro_dmg_', 'cryo_dmg_', 'electro_dmg_', 'anemo_dmg_', 'geo_dmg_', 'dendro_dmg_', 'physical_dmg_'],
  circlet: ['hp_', 'atk_', 'def_', 'eleMas', 'critRate_', 'critDMG_', 'heal_'],
}
export const SUBSTAT_KEYS = [
  'hp', 'hp_', 'atk', 'atk_', 'def', 'def_', 'eleMas', 'enerRech_',
  'critRate_', 'critDMG_', 'heal_',
]
export const DEFAULT_SUBSTAT_VALUES = {
  hp: 269, hp_: 5.3, atk: 18, atk_: 5.3, def: 21, def_: 6.6,
  eleMas: 21, enerRech_: 5.8, critRate_: 3.5, critDMG_: 7.0, heal_: 3.5,
}

const API_PROP_KEY = {
  2: 'hp', 3: 'hp_', 5: 'atk', 6: 'atk_', 8: 'def', 9: 'def_',
  20: 'critRate_', 22: 'critDMG_', 23: 'enerRech_', 26: 'heal_', 28: 'eleMas',
  30: 'physical_dmg_', 40: 'pyro_dmg_', 41: 'electro_dmg_', 42: 'hydro_dmg_',
  43: 'dendro_dmg_', 44: 'anemo_dmg_', 45: 'geo_dmg_', 46: 'cryo_dmg_',
}
const ASC_STAT_KEY = {
  生命值: 'hp_', 攻击力: 'atk_', 防御力: 'def_', 元素精通: 'eleMas',
  暴击率: 'critRate_', 暴击伤害: 'critDMG_', 元素充能效率: 'enerRech_',
  治疗加成: 'heal_', 物理伤害加成: 'physical_dmg_',
  火元素伤害加成: 'pyro_dmg_', 水元素伤害加成: 'hydro_dmg_', 冰元素伤害加成: 'cryo_dmg_',
  雷元素伤害加成: 'electro_dmg_', 风元素伤害加成: 'anemo_dmg_', 岩元素伤害加成: 'geo_dmg_',
  草元素伤害加成: 'dendro_dmg_',
}
const PARSE_NUMBER_RE = /-?\d+(?:\.\d+)?/

export function parseStatNumber(value) {
  if (typeof value === 'number') return Number.isFinite(value) ? value : 0
  const match = String(value ?? '').replace(/,/g, '').match(PARSE_NUMBER_RE)
  return match ? Number(match[0]) : 0
}

export function normalizeLabElement(value) {
  const key = elementKey(value)
  return ELEMENT_LABELS[key] ? key : 'pyro'
}

export function slotFromPos(pos) {
  if (typeof pos === 'string') {
    const key = pos.toLowerCase()
    if (SLOTS.includes(key)) return key
    const byName = Object.entries(SLOT_LABELS).find(([, label]) => label === pos)
    if (byName) return byName[0]
    if (pos.includes('花')) return 'flower'
    if (pos.includes('羽')) return 'plume'
    if (pos.includes('沙')) return 'sands'
    if (pos.includes('杯')) return 'goblet'
    if (pos.includes('冠')) return 'circlet'
    return ''
  }
  return SLOTS[Math.max(0, Number(pos) - 1)] || ''
}

export function secondaryKeyFromLabel(label) {
  const text = String(label || '')
  return Object.entries(ASC_STAT_KEY).find(([name]) => text.includes(name))?.[1] || ''
}

/** 角色等级 80 / 90 / 95 / 100 的基础值；80–90 之间线性插值，80 以下按比例缩。 */
export function characterBaseStats(row, level = 90) {
  const lv = Number(level) || 90
  const read = (stat, suffix) => Number(row?.[`${stat}_${suffix}`]) || 0
  const pick = (stat) => {
    const v80 = read(stat, 80) || read(stat, 90)
    const v90 = read(stat, 90) || v80
    const v95 = read(stat, 95) || v90
    const v100 = read(stat, 100) || v95
    if (lv >= 100) return v100
    if (lv >= 95) return v95 + (v100 - v95) * (lv - 95) / 5
    if (lv >= 90) return v90 + (v95 - v90) * (lv - 90) / 5
    if (lv >= 80) return v80 + (v90 - v80) * (lv - 80) / 10
    return v80 * Math.max(0.35, lv / 80)
  }
  return {
    hp: Math.round(pick('hp')),
    atk: Math.round(pick('atk')),
    def: Math.round(pick('def')),
  }
}

export function ascensionFromRow(row) {
  const label = String(row?.ascension_stat || '')
  const value = parseStatNumber(row?.ascension_stats) || Number(row?.ascension_stat_value) || 0
  if (!label || !value) return { key: '', label: '', value: 0 }
  const key = Object.entries(ASC_STAT_KEY).find(([name]) => label.includes(name))?.[1] || ''
  return { key, label, value }
}

export function weaponStatsForLevel(row, level = 90) {
  const lv = Math.max(1, Math.min(90, Number(level) || 90))
  // 数据库里 base_atk / secondary_stat_value 可能是数字，也可能是 "11%" 这样的字符串
  const base1 = parseStatNumber(row?.base_atk) || parseStatNumber(row?.max_base_atk)
  const base90 = parseStatNumber(row?.max_base_atk) || base1
  const sub1 = parseStatNumber(row?.secondary_stat_value) || parseStatNumber(row?.max_secondary_stat_value)
  const sub90 = parseStatNumber(row?.max_secondary_stat_value) || sub1
  const t = (lv - 1) / 89
  return {
    baseAtk: Math.round(base1 + (base90 - base1) * t),
    secondaryValue: Math.round((sub1 + (sub90 - sub1) * t) * 10) / 10,
  }
}

export function makeWeapon(row, { level = 90, refinement = 1, source = 'database' } = {}) {
  if (!row) return null
  const stats = weaponStatsForLevel(row, level)
  return {
    id: row.id ?? null,
    name: row.name_zh || row.name_en || '',
    nameEn: row.name_en || '',
    rarity: Number(row.rarity) || 5,
    weaponTypeId: row.weapon_type_id ?? row.weaponTypeId ?? null,
    image: row.image || '',
    level: Math.max(1, Math.min(90, Number(level) || 90)),
    refinement: Math.max(1, Math.min(5, Number(refinement) || 1)),
    baseAtk: stats.baseAtk,
    secondaryKey: secondaryKeyFromLabel(row.secondary_stat),
    secondaryLabel: row.secondary_stat || '',
    secondaryValue: stats.secondaryValue,
    passiveName: row.passive_name_zh || '',
    passiveDesc: row.passive_description_zh || '',
    source,
  }
}

export function refreshWeaponStats(weapon) {
  if (!weapon) return null
  const row = {
    base_atk: weapon.baseAtk,
    max_base_atk: weapon.baseAtk,
    secondary_stat: weapon.secondaryLabel,
    secondary_stat_value: weapon.secondaryValue,
    max_secondary_stat_value: weapon.secondaryValue,
  }
  return { ...weapon, ...weaponStatsForLevel(row, weapon.level) }
}

function nextArtifactId() {
  return `art-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
}

function statKeyFromApi(propertyType) {
  return API_PROP_KEY[Number(propertyType)] || ''
}

/**
 * 把 GOOD / 米游社 / 手动输入统一成配装里的圣遗物。
 * @param {object} input
 * @param {{mainStatTable?:object,setLookup?:Map<string,object>}} options
 */
export function makeArtifact(input, { mainStatTable = null, setLookup = null } = {}) {
  if (!input || typeof input !== 'object') return null
  const slotKey = slotFromPos(input.slotKey || input.slot_key || input.pos || input.position)
  if (!SLOTS.includes(slotKey)) return null

  // 米游社圣遗物的 set 可能是字符串，也可能是 { name } 对象；GOOD 则是 setName 字符串
  const rawSetValue = typeof input.set === 'string' ? input.set : (input.set?.name || input.set?.name_zh || '')
  const rawSetName = input.setName || input.set_name || rawSetValue || input.setKey || ''
  const dbSet = setLookup?.get(normalizeLookupKey(rawSetName))
    || setLookup?.get(normalizeLookupKey(input.setKey))
    || setLookup?.get(normalizeLookupKey(input.set_name))
    || null
  const setName = dbSet?.name_zh || input.setName || input.set_name || rawSetValue || rawSetName || '散件'
  const setKey = canonicalSetKey(dbSet?.name_en || input.setKey || rawSetValue || setName) || setName
  const rarity = Math.max(1, Math.min(5, Number(input.rarity) || dbSet?.max_rarity || 5))
  const level = Math.max(0, Math.min(20, Number(input.level) || 0))
  const mainStatKey = input.mainStatKey || input.main_stat_key || statKeyFromApi(input.main_property?.property_type || input.mainProperty?.property_type)
  if (!mainStatKey) return null
  let mainStatValue = input.mainStatValue ?? input.main_stat_value
  if (mainStatValue == null && input.main_property?.value != null) mainStatValue = parseStatNumber(input.main_property.value)
  if (mainStatValue == null && input.mainProperty?.value != null) mainStatValue = parseStatNumber(input.mainProperty.value)
  if (mainStatValue == null) mainStatValue = mainStatNumber(mainStatTable, rarity, level, mainStatKey)
  if (mainStatValue == null) mainStatValue = 0

  const rawSubs = Array.isArray(input.substats) ? input.substats
    : Array.isArray(input.sub_property_list) ? input.sub_property_list
      : []
  const substats = rawSubs.map((sub) => {
    const key = sub?.key || sub?.statKey || statKeyFromApi(sub?.property_type)
    if (!key) return null
    const value = sub?.value != null ? parseStatNumber(sub.value) : parseStatNumber(sub?.stat_value)
    return { key, value }
  }).filter(Boolean).slice(0, 4)

  return {
    id: input.id || nextArtifactId(),
    slotKey,
    setKey,
    setName,
    setId: dbSet?.id ?? input.setId ?? null,
    image: input.image || dbSet?.image || dbSet?.[`${slotKey}_image`] || '',
    rarity,
    level,
    mainStatKey,
    mainStatValue: Math.round(Number(mainStatValue) * 10) / 10,
    substats,
    source: input.source || 'manual',
    sourceId: input.sourceId ?? input.id ?? null,
  }
}

export function artifactMainValue(artifact, mainStatTable) {
  const override = artifact?.mainStatValue
  if (override != null && Number.isFinite(Number(override))) return Number(override)
  return mainStatNumber(mainStatTable, artifact?.rarity, artifact?.level, artifact?.mainStatKey)
}

export function artifactTotals(artifacts, mainStatTable) {
  return goodArtifactTotals(artifacts || [], (artifact) => artifactMainValue(artifact, mainStatTable))
}

export function defaultAnalysisConfig(element = 'pyro') {
  const type = normalizeLabElement(element)
  return {
    version: 2,
    damageType: type,
    reaction: 'none',
    resistanceElement: '',
    reactionElement: '',
    skill: {
      terms: [{ stat: 'atk', multiplier: 0, hits: 1 }],
      tags: ['skill'],
      hits: 1,
      name: '',
      manual: false,
      level: 10,
    },
    enemy: { level: 95, resistance: 10 },
    resonance: [],
    buffs: [],
    packages: [],
    options: { transformativeTriggers: 1, catalyzeTriggers: 1 },
    talentId: null,
    level: 10,
    rowIndex: 0,
    variant: 0,
  }
}

export function makeLoadout({
  id = `lab-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
  name = '新配装',
  dbCharacter = null,
  element = 'pyro',
  level = 90,
  weapon = null,
  artifacts = [],
  snapshot = null,
  analysis = null,
  auto = false,
  sourceKey = '',
  sourceLabel = '',
} = {}) {
  const base = dbCharacter ? characterBaseStats(dbCharacter, level) : { hp: 0, atk: 0, def: 0 }
  const ascension = dbCharacter ? ascensionFromRow(dbCharacter) : { key: '', label: '', value: 0 }
  const type = normalizeLabElement(element || dbCharacter?.element || dbCharacter?.element_name)
  return {
    version: LAB_VERSION,
    id,
    name,
    auto: Boolean(auto),
    sourceKey,
    sourceLabel,
    character: {
      id: dbCharacter?.id ?? null,
      name: dbCharacter?.name_zh || dbCharacter?.name || '自定义角色',
      nameEn: dbCharacter?.name_en || '',
      element: type,
      rarity: Number(dbCharacter?.rarity) || 5,
      weaponTypeId: dbCharacter?.weapon_type_id ?? null,
      cardArt: dbCharacter?.card_art || '',
      level: Number(level) || 90,
      baseHp: base.hp,
      baseAtk: base.atk,
      baseDef: base.def,
      ascensionKey: ascension.key,
      ascensionLabel: ascension.label,
      ascensionValue: ascension.value,
      constellation: 0,
      talentLevels: { auto: 10, skill: 10, burst: 10 },
    },
    weapon: weapon || null,
    artifacts: artifacts || [],
    panelOverrides: {},
    snapshot: snapshot || null,
    analysis: analysis || defaultAnalysisConfig(type),
  }
}

export function characterFromWorldTree(char, charRow, charDetail = null, goodCharacter = null) {
  const level = Number(charDetail?.base?.level ?? char?.avatar_level ?? char?.level ?? 90) || 90
  const base = charRow ? characterBaseStats(charRow, level) : { hp: 0, atk: 0, def: 0 }
  const props = charDetail?.selected_properties || []
  const findProp = (type) => props.find((item) => Number(item.property_type) === Number(type))
  const fallbackBase = (type) => parseStatNumber(findProp(type)?.base)
  const ascension = charRow ? ascensionFromRow(charRow) : { key: '', label: '', value: 0 }
  return {
    id: char?.id ?? charRow?.id ?? null,
    name: charRow?.name_zh || char?.name_zh || char?.name || '自定义角色',
    nameEn: charRow?.name_en || '',
    element: normalizeLabElement(char?.element || charDetail?.base?.element || charRow?.element),
    rarity: Number(charRow?.rarity || char?.rarity) || 5,
    weaponTypeId: charRow?.weapon_type_id ?? null,
    cardArt: charRow?.card_art || char?.card_art || goodCharacter?.cardArt || '',
    level,
    baseHp: base.hp || fallbackBase(2000),
    baseAtk: base.atk || fallbackBase(2001),
    baseDef: base.def || fallbackBase(2002),
    ascensionKey: ascension.key,
    ascensionLabel: ascension.label,
    ascensionValue: ascension.value,
    constellation: Number(
      charDetail?.base?.actived_constellation_num
      ?? goodCharacter?.constellation
      ?? char?.actived_constellation_num
      ?? 0,
    ) || 0,
    talentLevels: {
      auto: Number(goodCharacter?.talent?.auto) || 10,
      skill: Number(goodCharacter?.talent?.skill) || 10,
      burst: Number(goodCharacter?.talent?.burst) || 10,
    },
  }
}

// 米游社 weapon.sub_property.property_type → 可读副属性名（DB 武器缺失时兜底）
const API_WEAPON_PROP_LABEL = {
  2: '生命值', 3: '攻击力', 4: '攻击力', 5: '攻击力', 6: '攻击力',
  8: '防御力', 9: '防御力', 20: '暴击率', 22: '暴击伤害',
  23: '元素充能效率', 26: '治疗加成', 28: '元素精通',
  30: '物理伤害加成', 40: '火元素伤害加成', 41: '雷元素伤害加成',
  42: '水元素伤害加成', 43: '草元素伤害加成', 44: '风元素伤害加成',
  45: '岩元素伤害加成', 46: '冰元素伤害加成',
}

export function weaponFromWorldTree(weapon, dbWeapon = null) {
  if (!weapon) return null
  if (dbWeapon) {
    return makeWeapon(dbWeapon, {
      level: Number(weapon.level) || 90,
      refinement: Number(weapon.refinement ?? weapon.affix_level) || 1,
      source: weapon.key ? 'good' : 'api',
    })
  }
  // DB 里找不到武器时，至少从米游社 main_property / sub_property 取白值和副属性
  const apiBase = weapon.main_property?.final ?? weapon.main_property?.base ?? weapon.mainProperty?.final
  const apiSub = weapon.sub_property || weapon.subProperty || null
  const apiSubLabel = API_WEAPON_PROP_LABEL[Number(apiSub?.property_type)] || ''
  const secondaryLabel = weapon.secondaryStat || weapon.secondary_stat || apiSubLabel
  return {
    id: weapon.id ?? null,
    name: weapon.name || weapon.name_zh || '',
    nameEn: weapon.nameEn || weapon.name_en || '',
    rarity: Number(weapon.rarity) || 5,
    weaponTypeId: weapon.weaponTypeId ?? weapon.type ?? null,
    image: weapon.image || weapon.icon || '',
    level: Number(weapon.level) || 90,
    refinement: Number(weapon.refinement ?? weapon.affix_level ?? weapon.affixLevel) || 1,
    baseAtk: Number(weapon.baseAtk ?? weapon.base_atk ?? weapon.maxBaseAtk ?? weapon.max_base_atk ?? parseStatNumber(apiBase)) || 0,
    secondaryKey: secondaryKeyFromLabel(secondaryLabel) || '',
    secondaryLabel,
    secondaryValue: Number(
      weapon.maxSecondaryValue ?? weapon.secondaryStatValue ?? weapon.max_secondary_stat_value
      ?? weapon.secondary_stat_value ?? parseStatNumber(apiSub?.final),
    ) || 0,
    passiveName: weapon.passiveName || weapon.passive_name_zh || '',
    passiveDesc: weapon.passiveDesc || weapon.passive_description_zh || '',
    source: 'manual',
  }
}

export function panelFromApiCharacter(charDetail, element = 'pyro') {
  if (!charDetail) return null
  try {
    return panelFromFinals(
      panelFromApi(charDetail, normalizeLabElement(element)),
      apiArtifactTotals(charDetail.relics || []),
    )
  } catch (_) {
    return null
  }
}

/**
 * 配装 → 可计算面板。
 * snapshot 未失效时直接用精确面板；否则按「基础值 + 武器 + 圣遗物」实时算。
 */
export function buildLabPanel(loadout, { mainStatTable = null } = {}) {
  const character = loadout?.character || {}
  const type = normalizeLabElement(character.element)
  let panel = null
  if (loadout?.snapshot?.panel && loadout.snapshot.active !== false) {
    panel = normalizePanel({ ...loadout.snapshot.panel, element: type })
  } else {
    const charRow = {
      hp_80: character.baseHp,
      hp_90: character.baseHp,
      hp_95: character.baseHp,
      hp_100: character.baseHp,
      atk_80: character.baseAtk,
      atk_90: character.baseAtk,
      atk_95: character.baseAtk,
      atk_100: character.baseAtk,
      def_80: character.baseDef,
      def_90: character.baseDef,
      def_95: character.baseDef,
      def_100: character.baseDef,
      ascension_stat: character.ascensionLabel,
      ascension_stats: character.ascensionValue ? `${character.ascensionValue}%` : '',
    }
    const weapon = loadout?.weapon
    // buildTeammatePanel 读的是 GOOD / API 的 camelCase 字段
    const weaponRow = weapon ? {
      baseAtk: weapon.baseAtk,
      maxBaseAtk: weapon.baseAtk,
      secondaryStat: weapon.secondaryLabel,
      secondaryStatValue: weapon.secondaryValue,
      maxSecondaryValue: weapon.secondaryValue,
    } : null
    try {
      const raw = buildTeammatePanel({
        charRow,
        weapon: weaponRow,
        artifacts: loadout?.artifacts || [],
        level: Number(character.level) || 90,
        element: type,
        mainStatTable,
      })
      panel = panelFromFinals(raw, artifactTotals(loadout?.artifacts || [], mainStatTable))
    } catch (_) {
      panel = normalizePanel({
        level: Number(character.level) || 90,
        baseHp: character.baseHp,
        baseAtk: character.baseAtk,
        baseDef: character.baseDef,
        hp: character.baseHp,
        atk: character.baseAtk,
        def: character.baseDef,
        critRate: 5,
        critDMG: 50,
        er: 100,
      })
    }
  }
  panel = applyPanelOverrides(panel, loadout?.panelOverrides || {})
  panel.element = type
  return panel
}

/**
 * 世界树推荐配装的面板：与圣遗物分配建议结果页的「换装后面板估算」同口径
 * （当前面板 + 圣遗物主副词条差值；结果页明确「未计套装效果」）。
 * 不在这里额外叠加新套装 2/4 件效果，避免和结果页数字对不上；
 * 条件触发的套装/武器效果仍由增减益包补入。
 */
export function buildRecommendedLabPanel({
  charDetail = null,
  currentArtifacts = [],
  nextArtifacts = [],
  currentPanel = null,
  currentFromApi = false,
  element = 'pyro',
  mainStatTable = null,
}) {
  if (!currentPanel || !nextArtifacts?.length) return null
  try {
    const type = normalizeLabElement(element)
    // 只有真的拿到了米游社 selected_properties 才从 API 面板起算；否则以当前配装面板为基底
    const useApiBase = Boolean(currentFromApi && charDetail?.selected_properties?.length)
    const currentTotals = useApiBase
      ? apiArtifactTotals(charDetail?.relics || [])
      : artifactTotals(currentArtifacts, mainStatTable)
    const basePanel = useApiBase ? null : {
      ...currentPanel,
      normalDmg: 0, chargedDmg: 0, plungeDmg: 0, skillDmg: 0, burstDmg: 0, reactionBonus: 0,
    }
    const raw = buildRecommendedPanel({
      charDetail,
      currentArtifacts,
      nextArtifacts,
      element: type,
      currentTotals,
      basePanel,
      mainStatTable,
      conditions: { mystic: false, moonPhase: 'initial', nightsoul: false },
    })
    return panelFromFinals(raw.panel, artifactTotals(nextArtifacts, mainStatTable))
  } catch (_) {
    return null
  }
}

export function applyPanelOverrides(panel, overrides = {}) {
  const next = {
    ...panel,
    dmgBonus: { ...(panel?.dmgBonus || {}) },
  }
  const setFinal = (key, pctKey, flatKey) => {
    const value = overrides[`final${key[0].toUpperCase()}${key.slice(1)}`]
    if (value == null || value === '') return
    next[key] = Number(value) || 0
    const base = Number(next[`base${key[0].toUpperCase()}${key.slice(1)}`]) || 0
    const flat = Number(next[flatKey]) || 0
    if (base > 0) next[pctKey] = (next[key] - flat) / base * 100 - 100
  }
  setFinal('hp', 'hpPct', 'flatHp')
  setFinal('atk', 'atkPct', 'flatAtk')
  setFinal('def', 'defPct', 'flatDef')

  for (const key of ['em', 'critRate', 'critDMG', 'er', 'heal']) {
    if (overrides[key] != null && overrides[key] !== '') next[key] = Number(overrides[key]) || 0
  }
  for (const [key, value] of Object.entries(overrides.dmgBonus || {})) {
    if (value == null || value === '') continue
    next.dmgBonus[key] = Number(value) || 0
  }
  for (const key of ['normalDmg', 'chargedDmg', 'plungeDmg', 'skillDmg', 'burstDmg']) {
    if (overrides[key] != null && overrides[key] !== '') next[key] = Number(overrides[key]) || 0
  }
  return next
}

export function loadoutArtifactTotals(loadout, mainStatTable) {
  return artifactTotals(loadout?.artifacts || [], mainStatTable)
}

export function loadoutSetCounts(loadout) {
  return artifactSetCounts(loadout?.artifacts || [])
}

export function loadoutSummary(loadout, { mainStatTable = null } = {}) {
  const panel = buildLabPanel(loadout, { mainStatTable })
  const setCounts = loadoutSetCounts(loadout)
  const sets = Object.entries(setCounts)
    .filter(([, count]) => count > 0)
    .sort((a, b) => b[1] - a[1])
    .map(([setKey, count]) => {
      const artifact = (loadout.artifacts || []).find((item) => item.setKey === setKey)
      return { setKey, count, setName: artifact?.setName || setKey }
    })
  return {
    panel,
    sets,
    artifacts: loadout?.artifacts || [],
    weaponName: loadout?.weapon?.name || '无武器',
    artifactCount: (loadout?.artifacts || []).length,
    mainStats: SLOTS.map((slot) => {
      const artifact = (loadout?.artifacts || []).find((item) => item.slotKey === slot)
      return artifact ? { slot, label: statLabel(artifact.mainStatKey), value: artifact.mainStatValue } : null
    }).filter(Boolean),
  }
}

export function loadoutHasContent(loadout) {
  return Boolean(loadout && (loadout.character?.name || loadout.weapon || (loadout.artifacts || []).length))
}

export function describeArtifact(artifact) {
  if (!artifact) return ''
  return `${artifact.setName || artifact.setKey} · ${SLOT_LABELS[artifact.slotKey] || artifact.slotKey} +${artifact.level} · ${statLabel(artifact.mainStatKey)}`
}
