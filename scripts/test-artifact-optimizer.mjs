import assert from 'node:assert/strict'
import { optimizeArtifacts, buildSetPatterns, artifactScore } from '../src/utils/artifactOptimizer.mjs'

// 5★ 主词条表：只需要暴击率（31.1%）即可，其余返回 null
const table = { 5: { critRate_: Array.from({ length: 21 }, (_, i) => i === 20 ? 0.311 : 0) } }

let seq = 0
function art(slotKey, setKey, mainStatKey, subs = [], extra = {}) {
  seq += 1
  return {
    setKey,
    setName: setKey,
    slotKey,
    mainStatKey,
    mainStatName: mainStatKey,
    level: 20,
    rarity: 5,
    location: '',
    substats: subs.map(([key, value, rollCount]) => ({ key, name: key, value, rollCount })),
    ...extra,
  }
}
const weaponSlots = [
  ['flower', 'hp'],
  ['plume', 'atk'],
]
function fill(setKey, main = {}) {
  return [
    art('flower', setKey, 'hp', [['critRate_', 10, 3]]),
    art('plume', setKey, 'atk', [['critDMG_', 20, 3]]),
    art('sands', setKey, main.sands || 'atk_', [['critRate_', 8, 2]]),
    art('goblet', setKey, main.goblet || 'atk_', [['critDMG_', 15, 2]]),
    art('circlet', setKey, main.circlet || 'critDMG_', [['critRate_', 6, 2]]),
  ]
}
const A = 'set-A'
const B = 'set-B'
const C = 'set-C'
const base = [...fill(A), ...fill(B, { circlet: 'critRate_' }), ...fill(C)]
// 让 A 的输出略高
base[0].substats[0].value = 12

let result = optimizeArtifacts(base, {
  weights: { critRate_: 1, critDMG_: 1 },
  mainStats: { sands: ['atk_', 'hp_'], goblet: ['atk_'], circlet: ['critDMG_', 'critRate_'] },
  sets: [],
  scope: 'all',
}, { mainStatTable: table })
assert.ok(result)
assert.equal(result.artifacts.length, 5)
assert.ok(result.score > 0)

// 4pc：必须 4 件 set-A
result = optimizeArtifacts(base, {
  weights: { critRate_: 1, critDMG_: 1 },
  mainStats: { sands: ['atk_'], goblet: ['atk_'], circlet: ['critDMG_', 'critRate_'] },
  sets: [A],
  scope: 'all',
}, { mainStatTable: table })
assert.ok(result)
assert.equal(result.artifacts.filter((item) => item.setKey === A).length, 4)

// 2+2：两套各 2 件
result = optimizeArtifacts(base, {
  weights: { critRate_: 1, critDMG_: 1 },
  mainStats: { sands: ['atk_'], goblet: ['atk_'], circlet: ['critDMG_', 'critRate_'] },
  sets: [A, B],
  scope: 'all',
}, { mainStatTable: table })
assert.ok(result)
assert.ok(result.artifacts.filter((item) => item.setKey === A).length >= 2)
assert.ok(result.artifacts.filter((item) => item.setKey === B).length >= 2)

// 主词条多选：只允许精通沙
const emSands = art('sands', A, 'eleMas', [['critRate_', 9, 2]])
const testMain = [...base.filter((item) => item.slotKey !== 'sands'), emSands]
result = optimizeArtifacts(testMain, {
  weights: { critRate_: 1 },
  mainStats: { sands: ['eleMas'] },
  sets: [],
  scope: 'all',
}, { mainStatTable: table })
assert.ok(result)
assert.equal(result.artifacts.find((item) => item.slotKey === 'sands').mainStatKey, 'eleMas')

// 暴击率下限：只能选高暴击组合
const highCrit = [
  ...fill(A).map((item) => ({ ...item, substats: item.substats.map((stat) => stat.key === 'critRate_' ? { ...stat, value: 20, rollCount: 5 } : stat) })),
  ...fill(B).map((item) => ({ ...item, substats: item.substats.map((stat) => stat.key === 'critRate_' ? { ...stat, value: 0, rollCount: 0 } : stat) })),
]
result = optimizeArtifacts(highCrit, {
  weights: { critRate_: 1, critDMG_: 1 },
  critMin: 40,
  mainStats: { sands: ['atk_'], goblet: ['atk_'], circlet: ['critDMG_'] },
  sets: [],
  scope: 'all',
}, { mainStatTable: table })
assert.ok(result)
assert.ok(result.critRate >= 40)

// 暴击率上限按角色总暴击率计算（含基础 5%）
result = optimizeArtifacts(base, {
  weights: { critRate_: 1, critDMG_: 1 },
  critMax: 30,
  critOffset: 5,
  mainStats: { sands: ['atk_'], goblet: ['atk_'], circlet: ['critDMG_', 'critRate_'] },
  sets: [],
  scope: 'all',
}, { mainStatTable: table })
assert.ok(result)
assert.ok(result.critRate <= 25.001)
assert.ok(result.totalCritRate <= 30.001)

// 暴击率上限过低：无解
result = optimizeArtifacts(highCrit.filter((item) => item.setKey === A), {
  weights: { critRate_: 1 },
  critMax: 1,
  mainStats: { sands: ['atk_'], goblet: ['atk_'], circlet: ['critDMG_'] },
  sets: [],
  scope: 'all',
}, { mainStatTable: table })
assert.equal(result, null)

// 仅未被其他人穿戴：目标角色自己的可以，别人身上的排除
const owned = fill(A)
owned[0].location = 'HuTao'
owned[1].location = 'Other'
owned.push(art('plume', C, 'atk', [['critDMG_', 1, 1]]))
result = optimizeArtifacts(owned, {
  weights: { critRate_: 1, critDMG_: 1 },
  mainStats: { sands: ['atk_'], goblet: ['atk_'], circlet: ['critDMG_'] },
  scope: 'unequipped',
  targetKey: 'HuTao',
}, { mainStatTable: table })
assert.ok(result)
assert.equal(result.artifacts.find((item) => item.slotKey === 'flower').location, 'HuTao')
assert.equal(result.artifacts.find((item) => item.slotKey === 'plume').location, '')

// 套装 pattern 数量
assert.equal(buildSetPatterns([]).length, 1)
assert.equal(buildSetPatterns([A]).length, 5)
assert.equal(buildSetPatterns([A, B]).length, 30)

// 评分命中数
const score = artifactScore({ rarity: 5, substats: [{ key: 'critRate_', value: 10.5, rollCount: 4 }] }, { critRate_: 0.5 })
assert.equal(score.hits, 4)
assert.equal(score.score, 2)

console.log('artifact optimizer ok')
