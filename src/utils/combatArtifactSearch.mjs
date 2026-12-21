/**
 * 圣遗物配装的「实战伤害」搜索。
 *
 * 与 artifactOptimizer.mjs 的词条数 × 权重评分不同，这里用调用方传入的
 * evaluate(5 件圣遗物) 直接计算当前实战配置下的期望伤害，并在满足
 * 主词条 / 套装 / 暴击率 / 穿戴范围约束的组合里做局部搜索。
 *
 * 搜索策略（不保证全局最优，但比单一权重排序更贴近实战结果）：
 *   1. 按多组权重画像，为每个部位取候选池（评分最高的一批 + 暴击最高的一批）；
 *   2. 对每个套装 pattern 生成若干初始组合（各权重画像的最优、暴击最高、调用方给的种子）；
 *   3. 各 pattern 先按初始组合的实战伤害排序，只对前几个 pattern 做逐部位替换的坐标上升；
 *   4. 全程用 evaluate 的实际伤害决定取舍，评分只用于挑候选。
 */

import {
  SLOTS, artifactCritRate, artifactScore, buildSetPatterns,
} from './artifactOptimizer.mjs'
import { normalizeLookupKey } from './goodImport.mjs'

const DEFAULTS = {
  perProfile: 6,
  maxPerSlot: 36,
  patternLimit: 3,
  passes: 2,
  randomSeeds: 24,
}

function critBounds(requirements = {}) {
  const offset = Number(requirements.critOffset) || 0
  const min = (Number(requirements.critMin) || 0) - offset
  const max = (Number.isFinite(Number(requirements.critMax)) ? Number(requirements.critMax) : 100) - offset
  return { min, max }
}

function allowedArtifact(artifact, requirements = {}) {
  if (requirements.scope === 'unequipped' && artifact.location) {
    const target = normalizeLookupKey(requirements.targetKey || '')
    if (!target || normalizeLookupKey(artifact.location) !== target) return false
  }
  const allowedMain = requirements.mainStats?.[artifact.slotKey]
  if (Array.isArray(allowedMain) && allowedMain.length && !allowedMain.includes(artifact.mainStatKey)) return false
  return true
}

function orderBySlot(artifacts) {
  const bySlot = new Map((Array.isArray(artifacts) ? artifacts : []).map((artifact) => [artifact.slotKey, artifact]))
  return SLOTS.map((slot) => bySlot.get(slot)).filter(Boolean)
}

function matchesPattern(build, pattern) {
  if (!build || build.length !== SLOTS.length) return false
  for (let index = 0; index < SLOTS.length; index += 1) {
    const slot = SLOTS[index]
    if (build[index]?.slotKey !== slot) return false
    const requiredSet = pattern?.[slot]
    if (requiredSet && build[index]?.setKey !== requiredSet) return false
  }
  return true
}

function makeRng(seed = 1) {
  let state = seed >>> 0
  return () => {
    state = (state + 0x6D2B79F5) | 0
    let t = Math.imul(state ^ (state >>> 15), 1 | state)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

export function searchCombatArtifacts({
  artifacts = [],
  requirements = {},
  weightProfiles = [],
  evaluate,
  seedBuilds = [],
  options = {},
}) {
  if (typeof evaluate !== 'function') return null
  const pool = (Array.isArray(artifacts) ? artifacts : []).filter((artifact) => SLOTS.includes(artifact.slotKey))
  if (!pool.length) return null
  const opts = { ...DEFAULTS, ...options }
  const profiles = (Array.isArray(weightProfiles) && weightProfiles.length ? weightProfiles : [{ weights: requirements.weights || {} }])
    .map((profile) => (profile && typeof profile === 'object' && profile.weights ? profile : { weights: profile || {} }))
  const scoreMaps = profiles.map((profile) => (
    new Map(pool.map((artifact) => [artifact, artifactScore(artifact, profile.weights || {}).score]))
  ))
  const critMap = new Map(pool.map((artifact) => [artifact, artifactCritRate(artifact, options.mainStatTable)]))
  const indexOf = new Map(pool.map((artifact, index) => [artifact, index]))
  const cache = new Map()
  const { min: critMin, max: critMax } = critBounds(requirements)
  const rng = makeRng(options.seed ?? 0x5eed)

  function buildKey(build) {
    return build.map((artifact) => {
      const index = indexOf.get(artifact)
      return index == null
        ? `${artifact.slotKey}|${artifact.setKey}|${artifact.mainStatKey}`
        : index
    }).sort((a, b) => String(a).localeCompare(String(b))).join(',')
  }

  function validCrit(build) {
    const crit = build.reduce((sum, artifact) => sum + (critMap.get(artifact) || 0), 0)
    return crit >= critMin - 0.001 && crit <= critMax + 0.001
  }

  function evaluateBuild(build) {
    if (!build || build.length !== SLOTS.length) return -Infinity
    if (!validCrit(build)) return -Infinity
    const key = buildKey(build)
    if (cache.has(key)) return cache.get(key)
    let value
    try {
      value = Number(evaluate(build))
    } catch (_) {
      value = NaN
    }
    const damage = Number.isFinite(value) ? value : -Infinity
    cache.set(key, damage)
    return damage
  }

  function seedAllowed(build, pattern) {
    return matchesPattern(build, pattern) && build.every((artifact) => allowedArtifact(artifact, requirements))
  }

  function candidatesFor(pattern) {
    return SLOTS.map((slot) => {
      const requiredSet = pattern?.[slot]
      const base = pool.filter((artifact) => (
        artifact.slotKey === slot
        && allowedArtifact(artifact, requirements)
        && (!requiredSet || artifact.setKey === requiredSet)
      ))
      if (base.length <= opts.maxPerSlot) return base
      const picked = []
      const seen = new Set()
      const push = (artifact) => {
        if (!artifact || seen.has(artifact)) return
        seen.add(artifact)
        picked.push(artifact)
      }
      for (const scores of scoreMaps) {
        const sorted = base.slice().sort((a, b) => (scores.get(b) || 0) - (scores.get(a) || 0))
        for (const artifact of sorted.slice(0, opts.perProfile)) push(artifact)
      }
      const byCrit = base.slice().sort((a, b) => (critMap.get(b) || 0) - (critMap.get(a) || 0))
      for (const artifact of byCrit.slice(0, opts.perProfile)) push(artifact)
      if (picked.length <= opts.maxPerSlot) return picked
      // 超过上限时按「在多少组权重画像里排得靠前」做一次粗略去重，避免只剩单一画像。
      const rankSum = new Map(picked.map((artifact) => [artifact, 0]))
      for (const scores of scoreMaps) {
        const sorted = picked.slice().sort((a, b) => (scores.get(b) || 0) - (scores.get(a) || 0))
        sorted.forEach((artifact, index) => rankSum.set(artifact, (rankSum.get(artifact) || 0) + index))
      }
      return picked.sort((a, b) => (rankSum.get(a) || 0) - (rankSum.get(b) || 0)).slice(0, opts.maxPerSlot)
    })
  }

  function refine(seed, lists) {
    let current = seed.slice()
    let damage = evaluateBuild(current)
    if (!Number.isFinite(damage) || damage === -Infinity) return { artifacts: current, damage: -Infinity }
    for (let pass = 0; pass < opts.passes; pass += 1) {
      let improved = false
      for (let slot = 0; slot < SLOTS.length; slot += 1) {
        let bestArtifact = current[slot]
        let bestDamage = damage
        for (const candidate of lists[slot]) {
          if (candidate === current[slot]) continue
          const next = current.slice()
          next[slot] = candidate
          const nextDamage = evaluateBuild(next)
          if (nextDamage > bestDamage + 1e-9) {
            bestDamage = nextDamage
            bestArtifact = candidate
          }
        }
        if (bestArtifact !== current[slot]) {
          current[slot] = bestArtifact
          damage = bestDamage
          improved = true
        }
      }
      if (!improved) break
    }
    return { artifacts: current, damage }
  }

  const patterns = buildSetPatterns(requirements.sets)
  const prepared = []
  for (const pattern of patterns) {
    const lists = candidatesFor(pattern)
    if (lists.some((list) => !list.length)) continue
    const seeds = []
    for (const scores of scoreMaps) {
      seeds.push(lists.map((list) => (
        list.slice().sort((a, b) => (scores.get(b) || 0) - (scores.get(a) || 0))[0]
      )))
    }
    seeds.push(lists.map((list) => (
      list.slice().sort((a, b) => (critMap.get(b) || 0) - (critMap.get(a) || 0))[0]
    )))
    for (const seed of seedBuilds) {
      const ordered = orderBySlot(seed)
      if (ordered.length !== SLOTS.length) continue
      seeds.push(ordered)
      // 把调用方种子的件也塞进候选池，避免坐标上升把好件换走后再也换不回来。
      ordered.forEach((artifact, index) => {
        if (!artifact || !allowedArtifact(artifact, requirements)) return
        const requiredSet = pattern?.[SLOTS[index]]
        if (requiredSet && artifact.setKey !== requiredSet) return
        if (!lists[index].includes(artifact)) lists[index].push(artifact)
      })
    }
    let bestSeed = null
    const seenSeeds = new Set()
    for (const seed of seeds) {
      const key = buildKey(seed)
      if (seenSeeds.has(key) || !seedAllowed(seed, pattern)) continue
      seenSeeds.add(key)
      const damage = evaluateBuild(seed)
      if (damage > (bestSeed?.damage ?? -Infinity)) bestSeed = { artifacts: seed, damage }
    }
    // 约束（尤其是暴击率下限）可能让所有规则种子都无效，少量随机种子兜底。
    if (!bestSeed || !Number.isFinite(bestSeed.damage) || bestSeed.damage === -Infinity) {
      for (let attempt = 0; attempt < opts.randomSeeds; attempt += 1) {
        const seed = lists.map((list) => list[Math.floor(rng() * list.length)])
        const key = buildKey(seed)
        if (seenSeeds.has(key)) continue
        seenSeeds.add(key)
        const damage = evaluateBuild(seed)
        if (damage > (bestSeed?.damage ?? -Infinity)) bestSeed = { artifacts: seed, damage }
      }
    }
    if (!bestSeed || !Number.isFinite(bestSeed.damage) || bestSeed.damage === -Infinity) continue
    prepared.push({ pattern, lists, seed: bestSeed })
  }

  prepared.sort((a, b) => b.seed.damage - a.seed.damage)
  let best = null
  for (const entry of prepared.slice(0, opts.patternLimit)) {
    const refined = refine(entry.seed.artifacts, entry.lists)
    if (!refined || !Number.isFinite(refined.damage) || refined.damage === -Infinity) continue
    if (!best || refined.damage > best.damage + 1e-9) {
      best = { ...refined, pattern: entry.pattern }
    }
  }

  return best ? { ...best, evaluations: cache.size, patterns: patterns.length } : null
}
