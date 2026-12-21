#!/usr/bin/env node
/**
 * 实战圣遗物搜索单测：
 *   - 按实际伤害而不是词条权重选组合
 *   - 主词条 / 套装 / 暴击率约束
 *   - 无解返回 null
 */
import assert from 'node:assert/strict'
import { searchCombatArtifacts } from '../src/utils/combatArtifactSearch.mjs'

const table = { 5: { critRate_: Array.from({ length: 21 }, (_, i) => i === 20 ? 0.311 : 0) } }
const slots = ['flower', 'plume', 'sands', 'goblet', 'circlet']

let seq = 0
function art(slotKey, setKey, mainStatKey, substats = [], power = 10) {
  seq += 1
  return {
    id: seq,
    setKey,
    setName: setKey,
    slotKey,
    mainStatKey,
    mainStatName: mainStatKey,
    rarity: 5,
    level: 20,
    power,
    location: '',
    substats: substats.map(([key, value]) => ({ key, name: key, value, rollCount: 1 })),
  }
}

// 每个部位都有：低权重但实战收益高 / 高权重但实战收益低 / 暴击高
const pool = []
for (const slot of slots) {
  pool.push(art(slot, 'A', 'atk_', [['critDMG_', 10]], 100))
  pool.push(art(slot, 'B', 'atk_', [['critRate_', 10]], 1))
  pool.push(art(slot, 'C', 'atk_', [['critRate_', 20]], 2))
}

const evaluatePower = (build) => build.reduce((sum, artifact) => sum + artifact.power, 0)
const result = searchCombatArtifacts({
  artifacts: pool,
  requirements: {},
  weightProfiles: [{ weights: { critRate_: 1 } }, { weights: { critDMG_: 1 } }],
  evaluate: evaluatePower,
  options: { perProfile: 3, maxPerSlot: 9, patternLimit: 2, passes: 2, mainStatTable: table },
})
assert.ok(result)
assert.equal(result.damage, 500)
assert.ok(result.artifacts.every((artifact) => artifact.power === 100), '实战搜索应选每个部位的高收益件')

// 主词条限制：只允许精通沙
const emSands = art('sands', 'A', 'eleMas', [['critDMG_', 10]], 100)
const mainPool = [...pool.filter((artifact) => artifact.slotKey !== 'sands'), emSands]
const mainResult = searchCombatArtifacts({
  artifacts: mainPool,
  requirements: { mainStats: { sands: ['eleMas'] } },
  weightProfiles: [{ weights: { critDMG_: 1 } }],
  evaluate: evaluatePower,
  options: { perProfile: 4, maxPerSlot: 12, patternLimit: 2, passes: 1, mainStatTable: table },
})
assert.ok(mainResult)
assert.equal(mainResult.artifacts.find((artifact) => artifact.slotKey === 'sands').mainStatKey, 'eleMas')

// 套装限制：4 件套 A
const setPool = []
for (const slot of slots) {
  setPool.push(art(slot, 'A', 'atk_', [['critDMG_', 10]], 1))
  setPool.push(art(slot, 'B', 'atk_', [['critDMG_', 10]], 100))
  setPool.push(art(slot, 'C', 'atk_', [['critDMG_', 10]], 100))
}
const setResult = searchCombatArtifacts({
  artifacts: setPool,
  requirements: { sets: ['A'], mainStats: { sands: ['atk_'], goblet: ['atk_'], circlet: ['atk_'] } },
  weightProfiles: [{ weights: { critDMG_: 1 } }],
  evaluate: evaluatePower,
  options: { perProfile: 3, maxPerSlot: 9, patternLimit: 2, passes: 1, mainStatTable: table },
})
assert.ok(setResult)
assert.ok(setResult.artifacts.filter((artifact) => artifact.setKey === 'A').length >= 4, '4 件套限制应被保留')

// 暴击率上下限
const critPool = []
for (const slot of slots) {
  for (const value of [0, 10, 20]) {
    critPool.push(art(slot, 'A', 'atk_', [['critRate_', value]], value === 10 ? 100 : 1))
  }
}
const critResult = searchCombatArtifacts({
  artifacts: critPool,
  requirements: { critMin: 20, critMax: 40, mainStats: { sands: ['atk_'], goblet: ['atk_'], circlet: ['atk_'] } },
  weightProfiles: [{ weights: { critRate_: 1 } }],
  evaluate: evaluatePower,
  options: { perProfile: 3, maxPerSlot: 9, patternLimit: 2, passes: 2, mainStatTable: table },
})
assert.ok(critResult)
const crit = critResult.artifacts.reduce((sum, artifact) => sum + (artifact.substats.find((stat) => stat.key === 'critRate_')?.value || 0), 0)
assert.ok(crit >= 20 && crit <= 40, `暴击率 ${crit} 应在 20~40 内`)

// 暴击率上限无解
const impossible = searchCombatArtifacts({
  artifacts: critPool,
  requirements: { critMin: 200, mainStats: { sands: ['atk_'], goblet: ['atk_'], circlet: ['atk_'] } },
  weightProfiles: [{ weights: { critRate_: 1 } }],
  evaluate: evaluatePower,
  options: { perProfile: 3, maxPerSlot: 9, patternLimit: 2, passes: 1, mainStatTable: table },
})
assert.equal(impossible, null)

// 缺部位无解
assert.equal(searchCombatArtifacts({
  artifacts: pool.filter((artifact) => artifact.slotKey !== 'circlet'),
  requirements: {},
  weightProfiles: [{ weights: { critRate_: 1 } }],
  evaluate: evaluatePower,
  options: { mainStatTable: table },
}), null)

console.log('combat artifact search ok')
