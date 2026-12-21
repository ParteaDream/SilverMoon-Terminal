#!/usr/bin/env node
import assert from 'node:assert/strict'
import {
  buildArtifactCandidateEntries, buildTeammateCandidateEntries, buildWeaponCandidateEntries,
  convertLegacyBuff, convertLegacyBuffs,
} from '../src/utils/combatCandidates.mjs'

let passed = 0
const failures = []
function test(name, fn) {
  try { fn(); passed++ } catch (e) { failures.push({ name, error: e.message }) }
}

test('convertLegacyBuff：buff stats / 来源 / appliesTo', () => {
  const entry = convertLegacyBuff({
    id: 'old', kind: 'buff', source: '班尼特', label: '攻击力 +20%',
    stats: { atkPct: 20, flatDamage: 300 }, appliesTo: ['pyro', 'skill'],
    condition: 'Q 领域内',
  }, { ownerName: '班尼特', ownerImage: 'bennett.png', enabled: true })
  assert.equal(entry.kind, 'buff')
  assert.equal(entry.label, '攻击力 +20%')
  assert.equal(entry.enabled, true)
  assert.equal(entry.candidate, true)
  assert.equal(entry.stats.atkPct, 20)
  assert.equal(entry.feather.flat, 300)
  assert.equal(entry.feather.basis, 'fixed')
  assert.deepEqual(entry.scope.elements, ['pyro'])
  assert.deepEqual(entry.scope.skillTags, ['skill'])
  assert.equal(entry.source.name, '班尼特')
  assert.equal(entry.source.image, 'bennett.png')
  assert.equal(entry.condition, 'Q 领域内')
})

test('convertLegacyBuff：debuff enemy → 减防/减抗/易伤', () => {
  const entry = convertLegacyBuff({
    id: 'old', kind: 'debuff', source: '钟离', label: '护盾减抗',
    enemy: { resShred: 20, defShred: 10, vulnerability: 15, element: 'geo' },
    appliesTo: ['geo'],
  }, { ownerName: '钟离', ownerImage: 'zhongli.png', enabled: false })
  assert.equal(entry.kind, 'debuff')
  assert.equal(entry.stats.resShred, 20)
  assert.equal(entry.stats.defShred, 10)
  assert.equal(entry.stats.enemyDmgBonus, 15)
  assert.deepEqual(entry.scope.elements, ['geo'])
  assert.equal(entry.enabled, false)
  assert.equal(entry.source.type, 'character')
})

test('convertLegacyBuff：physicalDmg → physical_dmg，reactionFlat → lunarDmg', () => {
  const entry = convertLegacyBuff({
    kind: 'buff', source: '测试', label: '旧字段',
    stats: { physicalDmg: 30, reactionFlat: 500, atkPct: 10 },
    appliesTo: ['all'],
  })
  assert.equal(entry.stats.physical_dmg, 30)
  assert.equal(entry.stats.reactionFlat, undefined)
  assert.equal(entry.stats.lunarDmg, 500)
  assert.deepEqual(entry.scope, {})
})

test('convertLegacyBuff：没有有效数值返回 null', () => {
  assert.equal(convertLegacyBuff({ kind: 'buff', stats: {}, appliesTo: ['all'] }), null)
  assert.equal(convertLegacyBuff(null), null)
})

test('convertLegacyBuffs：批量转换并跳过空条目', () => {
  const entries = convertLegacyBuffs([
    { kind: 'buff', source: 'A', label: 'A', stats: { atkPct: 10 }, appliesTo: ['all'] },
    { kind: 'buff', source: 'B', label: 'B', stats: {}, appliesTo: ['all'] },
    { kind: 'debuff', source: 'C', label: 'C', enemy: { resShred: 20 }, appliesTo: ['pyro'] },
  ], { ownerName: 'A', ownerImage: 'a.png', enabled: true })
  assert.equal(entries.length, 2)
  assert.equal(entries[0].label, 'A')
  assert.equal(entries[1].label, 'C')
  assert.equal(entries[1].stats.resShred, 20)
})

test('buildTeammateCandidateEntries：班尼特 Q + 宗室 4 件套', () => {
  const entries = buildTeammateCandidateEntries({
    name: '班尼特', constellation: 1,
    panel: { baseAtk: 800, atk: 1200, def: 700, em: 0, hp: 20000 },
    talentLevels: { burst: 10 },
    talents: { elemental_burst: { skill_table: JSON.stringify({ rows: [{ label: '攻击力加成比例', values: Array(15).fill('100.8%') }] }) } },
    weapon: { name: '西风剑', refinement: 5 },
    setCounts: { NoblesseOblige: 4 },
    manualBuffs: [],
  }, { ownerImage: 'bennett.png' })
  assert.ok(entries.length >= 2)
  const atk = entries.find((entry) => entry.stats?.atkFlat > 0)
  assert.ok(atk)
  assert.ok(Math.abs(atk.stats.atkFlat - 966.4) < 0.01)
  assert.equal(atk.source.type, 'character')
  assert.equal(atk.source.image, 'bennett.png')
  assert.equal(atk.candidate, true)
  assert.equal(atk.enabled, true)
  assert.ok(entries.some((entry) => entry.stats?.atkPct === 20))
})

test('buildWeaponCandidateEntries：只生成武器团队被动', () => {
  const entries = buildWeaponCandidateEntries({ name: '讨龙英杰谭', refinement: 1 })
  assert.equal(entries.length, 1)
  assert.equal(entries[0].stats.atkPct, 24)
  assert.equal(entries[0].source.type, 'weapon')
  assert.ok(entries[0].label.includes('讨龙'))
  assert.equal(entries[0].enabled, true)
})

test('buildArtifactCandidateEntries：只生成套装团队效果', () => {
  const artifacts = Array.from({ length: 4 }, () => ({ setKey: 'NoblesseOblige', setName: '昔日宗室之仪' }))
  const entries = buildArtifactCandidateEntries(artifacts, { ownerName: '昔日宗室之仪', ownerImage: 'noblesse.png' })
  assert.ok(entries.length >= 1)
  const atk = entries.find((entry) => entry.stats?.atkPct === 20)
  assert.ok(atk)
  assert.equal(atk.source.type, 'artifact')
  assert.equal(atk.source.image, 'noblesse.png')
  assert.equal(atk.candidate, true)
})

if (failures.length) {
  console.error(`\n✗ ${failures.length} 个失败 / ${passed + failures.length} 个测试\n`)
  for (const failure of failures) console.error(`- ${failure.name}\n  ${failure.error}`)
  process.exit(1)
} else {
  console.log(`✓ 自动识别候选适配：${passed} 个测试全部通过`)
}
