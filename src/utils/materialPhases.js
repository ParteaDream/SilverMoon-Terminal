/**
 * materialPhases.js — 培养素材的「逐阶段」用量
 *
 * 武器 / 角色详情页只存了一份汇总数量，看不出每个突破阶段各要多少。
 * 这里把养成计算器的阶段表反查成「阶段 → 该材料数量」，供悬停信息框使用。
 * 所有数值都必须与 trainCalcData.js 保持同一口径，避免两处对不上。
 */

import {
  LEVEL_COSTS,
  TALENT_COSTS,
  TRAVELER_LEVEL_COSTS,
  TRAVELER_TALENT_COSTS,
  WEAPON_ASCENSION_TABLE,
  CROWN,
} from './trainCalcData.js'

export const WEAPON_PHASE_LEVELS = [20, 40, 50, 60, 70, 80]

// 面板里的节点顺序以阶段表为准；空节点（例如角色 30→40）由 buildPhaseNodes 过滤。
export const CHARACTER_ASCENSION_LABELS = LEVEL_COSTS
  .filter(cost => cost.from >= 20)
  .map(cost => `${cost.from} → ${cost.to}`)
export const CHARACTER_TALENT_LABELS = TALENT_COSTS.map(cost => `${cost.from} → ${cost.to}`)
export const WEAPON_ASCENSION_LABELS = WEAPON_PHASE_LEVELS.map(level => `Lv.${level}`)

/**
 * 武器材料属于哪一套：突破素材 / 精英怪掉落 / 普通怪掉落。
 * buildWeaponMatIndex 已经把两套「通用掉落」按 ID 分块，直接反查即可。
 */
export function weaponSeriesFor(material, index) {
  for (const series of ['asc', 'elite', 'common']) {
    const rows = Object.values(index?.[series] || {})
    if (rows.some(row => String(row.material_id ?? row.id) === String(material.material_id))) {
      return series
    }
  }
  return null
}

/** 武器某一件材料在各突破阶段的数量（1→20 不消耗突破材料，从 Lv.20 开始） */
export function weaponPhaseRows(material, weaponRarity, series) {
  if (!series) return []
  const table = WEAPON_ASCENSION_TABLE[weaponRarity] || []
  const rarity = Number(material.rarity) || 0
  return table
    .map((phase, i) => {
      const pair = phase?.[series]
      if (!pair || Number(pair[0]) !== rarity) return null
      const qty = Number(pair[1]) || 0
      return qty > 0 ? { label: `Lv.${WEAPON_PHASE_LEVELS[i]}`, qty } : null
    })
    .filter(Boolean)
}

function characterMaterialKey(material) {
  const type = material.material_type || material.type
  const rarity = Number(material.rarity) || 0
  if (type === 'local_specialty' || type === '至冬区域特产') return { key: 'specialty' }
  if (type === 'Boss掉落') return { key: 'boss' }
  if (type === '通用掉落') return { key: 'commons', index: rarity - 1 }
  if (type === 'character_ascension' || type === '角色突破素材') return { key: 'gems', index: rarity - 2 }
  return null
}

/** 角色突破材料在各等级阶段的数量（20→30 … 80→90） */
export function characterAscensionPhaseRows(material, isTraveler) {
  const spec = characterMaterialKey(material)
  if (!spec) return []
  const table = isTraveler ? TRAVELER_LEVEL_COSTS : LEVEL_COSTS
  return table
    .map(cost => {
      const raw = cost?.[spec.key]
      const qty = spec.index == null ? (Number(raw) || 0) : (Number(raw?.[spec.index]) || 0)
      return qty > 0 ? { label: `${cost.from} → ${cost.to}`, qty } : null
    })
    .filter(Boolean)
}

/** 角色天赋材料在单个天赋 1→10 各阶段的数量（三个天赋的合计见 DB quantities） */
export function characterTalentPhaseRows(material, isTraveler) {
  const type = material.material_type || material.type
  const rarity = Number(material.rarity) || 0
  const isCrown = String(material.material_id) === String(CROWN)
  if (!isCrown && !['天赋书', '通用掉落', '周本掉落'].includes(type)) return []

  const table = isTraveler ? TRAVELER_TALENT_COSTS : TALENT_COSTS
  return table
    .map(cost => {
      let qty = 0
      if (isCrown) {
        qty = cost.crown || 0
      } else if (type === '天赋书') {
        qty = isTraveler
          ? (cost.book?.[1] === rarity ? (cost.book[2] || 0) : 0)
          : (cost.books?.[rarity - 2] || 0)
      } else if (type === '通用掉落') {
        qty = cost.commons?.[rarity - 1] || 0
      } else if (type === '周本掉落') {
        qty = cost.weekly || 0
      }
      return qty > 0 ? { label: `${cost.from} → ${cost.to}`, qty } : null
    })
    .filter(Boolean)
}

/**
 * 把「每个材料在各阶段的用量」合并成「阶段 → 材料清单」。
 * @param {{ material: object, phases: {label: string, qty: number}[] }[]} entries
 * @param {string[]} labels 阶段顺序（与阶段表一致）
 * @returns {{ label: string, items: { materialId: any, name: string, image: string|null, rarity: number, qty: number }[] }[]}
 */
export function buildPhaseNodes(entries, labels) {
  const nodes = new Map(labels.map(label => [label, { label, items: [] }]))
  for (const entry of entries || []) {
    const material = entry?.material
    if (!material) continue
    for (const phase of entry.phases || []) {
      const node = nodes.get(phase.label)
      if (!node) continue
      node.items.push({
        materialId: material.material_id,
        name: material.material_name || material.name_zh || String(material.material_id ?? ''),
        image: material.image || null,
        rarity: Number(material.rarity) || 0,
        qty: Number(phase.qty) || 0,
      })
    }
  }
  return labels
    .map(label => nodes.get(label))
    .filter(node => node.items.length > 0)
}

/** 角色详情「培养素材」面板：角色突破 + 单个天赋升级，空分组不显示 */
export function buildCharacterMaterialGroups({ ascensionMats = [], talentMats = [], isTraveler = false } = {}) {
  const groups = [
    {
      key: 'ascension',
      title: '角色突破',
      nodes: buildPhaseNodes(
        ascensionMats.map(material => ({ material, phases: characterAscensionPhaseRows(material, isTraveler) })),
        CHARACTER_ASCENSION_LABELS,
      ),
    },
    {
      key: 'talent',
      title: '天赋升级',
      note: '单个天赋',
      nodes: buildPhaseNodes(
        talentMats.map(material => ({ material, phases: characterTalentPhaseRows(material, isTraveler) })),
        CHARACTER_TALENT_LABELS,
      ),
    },
  ]
  return groups.filter(group => group.nodes.length > 0)
}

/** 武器详情「培养素材」面板：使用详情页已算好的 material.phases */
export function buildWeaponMaterialGroups(materials = []) {
  const nodes = buildPhaseNodes(
    materials.map(material => ({ material, phases: material.phases })),
    WEAPON_ASCENSION_LABELS,
  )
  return nodes.length > 0 ? [{ key: 'weapon', title: '武器突破', nodes }] : []
}
