/**
 * 全仓库圣遗物配装搜索。
 *
 * 纯函数；输入是 GOOD 映射后的 artifacts（含 mainStatKey/substats/rollCount/location）
 * 和用户配装需求，输出满足条件的最优 5 件组合。
 */
import { mainStatNumber } from './artifactStats.mjs'
import { normalizeLookupKey } from './goodImport.mjs'

export const SLOTS = ['flower', 'plume', 'sands', 'goblet', 'circlet']
export const EFFECTIVE_STATS = [
  'critRate_', 'critDMG_', 'atk_', 'hp_', 'def_', 'eleMas', 'enerRech_', 'atk', 'hp', 'def',
]

// 5★ 单次强化档位（百分比为百分数，flat 为数值）
const SUBSTAT_TIERS = {
  hp: [209.13, 239.0, 268.88, 298.75],
  atk: [13.62, 15.56, 17.51, 19.45],
  def: [16.2, 18.52, 20.83, 23.15],
  hp_: [4.08, 4.66, 5.25, 5.83],
  atk_: [4.08, 4.66, 5.25, 5.83],
  def_: [5.1, 5.83, 6.56, 7.29],
  eleMas: [16.32, 18.65, 20.98, 23.31],
  enerRech_: [4.53, 5.18, 5.83, 6.48],
  critRate_: [2.72, 3.11, 3.5, 3.89],
  critDMG_: [5.44, 6.22, 6.99, 7.77],
}

function tierScale(rarity) {
  return rarity >= 5 ? 1 : rarity === 4 ? 0.8 : 0.6
}

/** 没有 rolls 元数据时，按档位反推大致的强化命中次数。 */
export function estimateRolls(stat, rarity) {
  if (stat?.rollCount != null && Number(stat.rollCount) > 0) return Number(stat.rollCount)
  const tiers = SUBSTAT_TIERS[stat?.key]
  const target = Math.abs(Number(stat?.value))
  if (!tiers || !Number.isFinite(target)) return 1
  const scaled = tiers.map((value) => value * tierScale(rarity))
  let best = 1
  let bestDiff = Infinity
  const search = (count, index, sum) => {
    if (index === count) {
      const diff = Math.abs(sum - target)
      if (diff < bestDiff) { bestDiff = diff; best = count }
      return
    }
    for (const value of scaled) search(count, index + 1, sum + value)
  }
  for (let count = 1; count <= 6; count += 1) search(count, 0, 0)
  return best
}

export function artifactScore(artifact, weights = {}) {
  let score = 0
  let hits = 0
  for (const stat of artifact?.substats || []) {
    const weight = Number(weights[stat.key] || 0)
    if (weight <= 0) continue
    const rolls = estimateRolls(stat, artifact.rarity)
    score += rolls * weight
    hits += rolls
  }
  return { score, hits }
}

export function artifactCritRate(artifact, mainStatTable) {
  let crit = Number((artifact?.substats || []).find((stat) => stat.key === 'critRate_')?.value || 0)
  if (artifact?.mainStatKey === 'critRate_') {
    crit += Number(mainStatNumber(mainStatTable, artifact.rarity, artifact.level, 'critRate_') || 0)
  }
  return crit
}

function uniqueSets(sets) {
  return [...new Set((Array.isArray(sets) ? sets : []).filter(Boolean))].slice(0, 2)
}

export function buildSetPatterns(sets) {
  const selected = uniqueSets(sets)
  if (!selected.length) return [{}]
  if (selected.length === 1) {
    return SLOTS.map((freeSlot) => ({
      [freeSlot]: null,
      ...Object.fromEntries(SLOTS.filter((slot) => slot !== freeSlot).map((slot) => [slot, selected[0]])),
    }))
  }
  const patterns = []
  for (const freeSlot of SLOTS) {
    const rest = SLOTS.filter((slot) => slot !== freeSlot)
    for (let i = 0; i < rest.length; i += 1) {
      for (let j = i + 1; j < rest.length; j += 1) {
        const required = { [freeSlot]: null }
        for (const slot of rest) required[slot] = (slot === rest[i] || slot === rest[j]) ? selected[0] : selected[1]
        patterns.push(required)
      }
    }
  }
  return patterns
}

function slotAllowedMain(requirements, slot) {
  const keys = requirements?.mainStats?.[slot]
  return Array.isArray(keys) && keys.length ? new Set(keys) : null
}

function scopeAllowed(artifact, requirements) {
  if (requirements?.scope !== 'unequipped') return true
  if (!artifact.location) return true
  const target = normalizeLookupKey(requirements?.targetKey || '')
  return Boolean(target && normalizeLookupKey(artifact.location) === target)
}

function candidateList(artifacts, slot, requirements, requiredSet, mainStatTable) {
  const allowedMain = slotAllowedMain(requirements, slot)
  const targetSet = requiredSet || null
  return artifacts
    .filter((artifact) => artifact.slotKey === slot)
    .filter((artifact) => scopeAllowed(artifact, requirements))
    .filter((artifact) => !targetSet || artifact.setKey === targetSet)
    .filter((artifact) => !allowedMain || allowedMain.has(artifact.mainStatKey))
    .map((artifact) => {
      const { score, hits } = artifactScore(artifact, requirements.weights)
      return { artifact, score, hits, crit: artifactCritRate(artifact, mainStatTable) }
    })
}

function pickTop(candidates, topN, crTopN) {
  const byScore = [...candidates].sort((a, b) => b.score - a.score || b.crit - a.crit)
  const byCrit = [...candidates].sort((a, b) => b.crit - a.crit || b.score - a.score)
  const unique = new Map()
  for (const item of byScore.slice(0, topN)) unique.set(item.artifact, item)
  for (const item of byCrit.slice(0, crTopN)) unique.set(item.artifact, item)
  return [...unique.values()]
}

/** 把 5 件圣遗物整理成配装方案结果（评分 / 暴击率 / 套装 / 副词条 / 主词条）。 */
export function summarizeArtifacts(artifacts, { weights = {}, mainStatTable, critOffset = 0 } = {}) {
  const artifactsBySlot = Object.fromEntries(
    (Array.isArray(artifacts) ? artifacts : []).map((artifact) => [artifact.slotKey, artifact]),
  )
  const ordered = SLOTS.map((slot) => artifactsBySlot[slot]).filter(Boolean)
  const setCounts = {}
  const substats = {}
  let score = 0
  let hits = 0
  for (const artifact of ordered) {
    setCounts[artifact.setKey] = (setCounts[artifact.setKey] || 0) + 1
    const artifactStats = artifactScore(artifact, weights)
    score += artifactStats.score
    hits += artifactStats.hits
    for (const stat of artifact.substats || []) {
      if (!substats[stat.key]) substats[stat.key] = { key: stat.key, name: stat.name, value: 0, rolls: 0 }
      substats[stat.key].value += Number(stat.value) || 0
      substats[stat.key].rolls += estimateRolls(stat, artifact.rarity)
    }
  }
  const actualCrit = ordered.reduce((sum, artifact) => sum + artifactCritRate(artifact, mainStatTable), 0)
  const setBonuses = Object.entries(setCounts)
    .filter(([, count]) => count >= 2)
    .map(([setKey, count]) => {
      const artifact = ordered.find((item) => item.setKey === setKey)
      return {
        setKey,
        setName: artifact?.setName || setKey,
        count,
        twoPieceBonus: count >= 2 ? artifact?.twoPieceBonus || null : null,
        fourPieceBonus: count >= 4 ? artifact?.fourPieceBonus || null : null,
      }
    })

  return {
    score: Math.round(score * 100) / 100,
    hits: Math.round(hits * 10) / 10,
    critRate: Math.round(actualCrit * 10) / 10,
    totalCritRate: Math.round((actualCrit + Number(critOffset || 0)) * 10) / 10,
    artifacts: ordered,
    setCounts,
    setBonuses,
    substats: Object.values(substats).map((stat) => ({
      ...stat,
      value: Math.round(stat.value * 10) / 10,
    })),
    mainStats: ordered.map((artifact) => ({
      slotKey: artifact.slotKey,
      slotName: artifact.slotName,
      key: artifact.mainStatKey,
      name: artifact.mainStatName,
      value: mainStatNumber(mainStatTable, artifact.rarity, artifact.level, artifact.mainStatKey),
    })),
  }
}

export function optimizeArtifacts(artifacts, requirements = {}, options = {}) {
  const pool = (Array.isArray(artifacts) ? artifacts : []).filter((artifact) => SLOTS.includes(artifact.slotKey))
  if (!pool.length) return null
  const topN = options.topN ?? 8
  const crTopN = options.crTopN ?? 4
  const mainStatTable = options.mainStatTable
  const critOffset = Number(requirements.critOffset) || 0
  const critMin = (Number(requirements.critMin) || 0) - critOffset
  const critMax = (Number.isFinite(Number(requirements.critMax)) ? Number(requirements.critMax) : 100) - critOffset
  const artifactsCritMax = critMax
  const patterns = buildSetPatterns(requirements.sets)
  let best = null

  for (const pattern of patterns) {
    const lists = SLOTS.map((slot) => {
      const candidates = candidateList(pool, slot, requirements, pattern[slot], mainStatTable)
      return pickTop(candidates, topN, crTopN)
    })
    if (lists.some((list) => !list.length)) continue

    const suffixMaxCrit = new Array(SLOTS.length + 1).fill(0)
    for (let i = SLOTS.length - 1; i >= 0; i -= 1) {
      suffixMaxCrit[i] = suffixMaxCrit[i + 1] + Math.max(0, ...lists[i].map((item) => item.crit))
    }

    const chosen = []
    const search = (index, score, hits, crit) => {
      if (crit > artifactsCritMax + 0.001) return
      if (crit + suffixMaxCrit[index] < critMin - 0.001) return
      if (index === SLOTS.length) {
        const current = {
          score: Math.round(score * 100) / 100,
          hits: Math.round(hits * 10) / 10,
          critRate: Math.round(crit * 10) / 10,
          artifacts: chosen.map((item) => item.artifact),
        }
        if (!best || current.score > best.score || (current.score === best.score && current.critRate > best.critRate)) {
          best = current
        }
        return
      }
      for (const item of lists[index]) {
        chosen[index] = item
        search(index + 1, score + item.score, hits + item.hits, crit + item.crit)
      }
    }
    search(0, 0, 0, 0)
  }

  if (!best) return null
  const actualCrit = best.artifacts.reduce((sum, artifact) => sum + artifactCritRate(artifact, mainStatTable), 0)
  // 最终再按实际 5 件重算一次，任何搜索剪枝偏差都不允许越过上限
  if (actualCrit > artifactsCritMax + 0.001) return null
  return summarizeArtifacts(best.artifacts, { weights: requirements.weights, mainStatTable, critOffset })
}
