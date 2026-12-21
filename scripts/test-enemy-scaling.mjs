// 敌情真实面板换算单测：等级倍率、地方传奇 2× 生命、ATK 曲线。
import assert from 'node:assert/strict'
import { calcEnemyStats, hpMultiplier, atkMultiplier } from '../src/utils/monsterScaling.mjs'

let passed = 0
function test(name, fn) {
  try { fn(); passed++; console.log(`  ✓ ${name}`) }
  catch (e) { console.error(`  ✗ ${name}\n${e.stack}`); process.exitCode = 1 }
}

test('等级倍率锚点（93/100/103 级）', () => {
  assert.equal(hpMultiplier(93, 1), 26217.758)
  assert.equal(hpMultiplier(93, 2), 41617.236)
  assert.equal(hpMultiplier(100, 1), 36765.122)
  assert.equal(hpMultiplier(100, 2), 55460.018)
  assert.equal(atkMultiplier(93), 2059.441)
  assert.equal(atkMultiplier(100), 2462.209)
  assert.equal(hpMultiplier(103, 2), 60934.75)
  assert.equal(atkMultiplier(103), 2842.8)
})

test('地方传奇 HP = 系数 × Type2 × 2（世界 8/9 手写值校验）', () => {
  const qiu = calcEnemyStats({ hp: 40, atk: 11, hpCurve: 2, localLegend: true, level: 93 })
  assert.equal(qiu.hp, 3329379) // 332.93w
  assert.equal(qiu.atk, 22654)
  const serpent = calcEnemyStats({ hp: 26.5, atk: 0, hpCurve: 2, localLegend: true, level: 93 })
  assert.equal(serpent.hp, 2205714) // 220.57w
  const qiu9 = calcEnemyStats({ hp: 40, atk: 11, hpCurve: 2, localLegend: true, level: 103 })
  assert.equal(qiu9.hp, 4874780) // 487.48w
  const crab = calcEnemyStats({ hp: 52.6, atk: 0, hpCurve: 2, localLegend: true, level: 93 })
  assert.ok(Math.abs(crab.hp - 4378134) <= 1) // 437.81w
})

test('普通怪不乘地方传奇倍率，100 级随等级提升', () => {
  const slime93 = calcEnemyStats({ hp: 0.8, atk: 0.6, hpCurve: 1, level: 93 })
  const slime100 = calcEnemyStats({ hp: 0.8, atk: 0.6, hpCurve: 1, level: 100 })
  assert.equal(slime93.hp, 20974)
  assert.equal(slime93.atk, 1236)
  assert.ok(slime100.hp > slime93.hp)
  assert.ok(slime100.atk > slime93.atk)
})

test('缺失系数返回 null，不产生 NaN', () => {
  const r = calcEnemyStats({ hp: null, atk: undefined, hpCurve: 1, level: 93 })
  assert.equal(r.hp, null)
  assert.equal(r.atk, null)
})

console.log(`\n${passed} 项检查通过`)
