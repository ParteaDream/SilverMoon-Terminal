#!/usr/bin/env node
/**
 * 实战分析 v2 纯函数单测：
 *   案例1 玛薇卡（含 600 固定攻击力修正）
 *   案例2 兹白月结晶（公式口径 + 期望双暴）
 *   双缩放、羽毛、基础增福、擢升、增幅/剧变/激化、星超导系数、范围筛选
 */
import assert from 'node:assert/strict'
import {
  computeCombat, normalizePanel, parseSkillTerms, defenseMultiplier, resistanceMultiplier,
  levelCoefficient, applyBuffs, DAMAGE_TYPES, RESONANCES, summarizeEntry,
  addSubstatRoll, panelWithoutSubstats, marginalCombatGains, holisticCombatGains,
} from '../src/utils/combatV2.mjs'

let passed = 0
const failures = []
function test(name, fn) {
  try { fn(); passed++ } catch (e) { failures.push({ name, error: e.message, stack: e.stack }) }
}
function close(actual, expected, tolerance = 0.01) {
  assert.ok(Math.abs(actual - expected) <= tolerance, `${actual} != ${expected} (±${tolerance})`)
}

const basePanel = {
  level: 90,
  baseAtk: 800, flatAtk: 0, atkPct: 0,
  baseHp: 15000, flatHp: 0, hpPct: 0,
  baseDef: 800, flatDef: 0, defPct: 0,
  em: 0, critRate: 5, critDMG: 50, er: 100,
  dmgBonus: {},
}

// ── 案例1：玛薇卡 ───────────────────────────────────────────────────
test('案例1 玛薇卡：600固定攻击 + 200基础攻击 + 双羽毛 + 融化', () => {
  const panel = {
    level: 90,
    baseAtk: 1099, flatAtk: 311, atkPct: 52.6,
    baseHp: 15000, flatHp: 0, hpPct: 0,
    baseDef: 800, flatDef: 0, defPct: 0,
    em: 133, critRate: 60.4, critDMG: 241.5, er: 100,
    dmgBonus: { pyro: 46.6 },
  }
  const buffs = [
    { id: 'base-atk', label: '200 基础攻击力', stats: { baseAtkFlat: 200 } },
    { id: 'flat-atk', label: '600 固定攻击力', stats: { atkFlat: 600 } },
    { id: 'atk-pct', label: '35% 攻击力', stats: { atkPct: 35 } },
    { id: 'em', label: '250 精通', stats: { em: 250 } },
    { id: 'pyro', label: '36% 火伤', stats: { pyro_dmg: 36 } },
    { id: 'cr', label: '40% 暴击率', stats: { critRate: 40 } },
    { id: 'dmg', label: '25% 增伤', stats: { dmgBonus: 25 } },
    { id: 'feather-a', label: '队友A羽毛（200% 精通）', feather: { stat: 'em', ratio: 200, basis: 'source', sourcePanel: { em: 1000 } } },
    { id: 'feather-b', label: '队友B羽毛（60% 攻击力）', feather: { stat: 'atk', ratio: 60, basis: 'panel' } },
    { id: 'def-shred', kind: 'debuff', label: '20% 减防', stats: { defShred: 20 } },
    { id: 'res-shred', kind: 'debuff', label: '80% 火抗', stats: { resShred: 80 }, scope: { elements: ['pyro'] } },
  ]
  const result = computeCombat(panel, {
    damageType: 'pyro', reaction: 'meltStrong',
    skill: { terms: [{ stat: 'atk', multiplier: 800.6 }], tags: ['burst'] },
    enemy: { level: 95, resistance: 10 },
    resonance: ['pyro'], buffs,
  })
  close(result.stats.atk, 3672.674, 0.001)
  close(result.stats.em, 383, 0.0001)
  close(result.base.termTotal, 29403.428, 0.01)
  close(result.featherTotal, 4203.6044, 0.001)
  close(result.base.value, 33607.032444, 0.01)
  close(result.dmg.panel + result.dmg.generic + result.dmg.skill + result.dmg.enemy, 107.6, 0.0001)
  close(result.amplify.multiplier, 3.1943241727, 1e-9)
  close(result.defense.multiplier, 0.549132948, 1e-9)
  close(result.resistance.multiplier, 1.35, 1e-9)
  close(result.crit.rate, 100, 1e-9)
  close(result.crit.expected, 3.415, 1e-9)
  close(result.total.expected, 564207.0143, 0.02)
  assert.equal(result.warnings.length, 0)
  assert.equal(result.transformativeDamage, null)
})

// ── 案例2：兹白月结晶 ───────────────────────────────────────────────
test('案例2 兹白：月结晶直伤 + 基础增福 + 擢升 + 期望双暴', () => {
  const panel = {
    level: 90,
    baseAtk: 800, flatAtk: 0, atkPct: 0,
    baseHp: 15000, flatHp: 0, hpPct: 0,
    baseDef: 957, flatDef: 1665, defPct: 0,
    em: 124, critRate: 59.1, critDMG: 317.3, er: 100,
    dmgBonus: { geo: 24 },
  }
  const buffs = [
    { id: 'em', label: '100 精通', stats: { em: 100 } },
    { id: 'def-pct', label: '40% 防御力', stats: { defPct: 40 } },
    { id: 'def-flat', label: '200 防御力', stats: { defFlat: 200 } },
    { id: 'cr', label: '40% 暴击率', stats: { critRate: 40 } },
    { id: 'cd', label: '80% 暴伤', stats: { critDMG: 80 } },
    { id: 'feather', label: '550% 防御羽毛', feather: { stat: 'def', ratio: 550, basis: 'panel' } },
    { id: 'boost', label: '14% 基础增福', stats: { baseBoost: 14 } },
    { id: 'lunar', label: '30% 月结晶增伤', stats: { lunarCrystalDmg: 30 } },
    { id: 'ascension', label: '22% 擢升', stats: { ascension: 22 } },
    { id: 'res', kind: 'debuff', label: '30% 岩抗', stats: { resShred: 30 }, scope: { elements: ['geo'] } },
  ]
  const result = computeCombat(panel, {
    damageType: 'lunarCrystal', reaction: 'none',
    skill: { terms: [{ stat: 'def', multiplier: 400 }], tags: ['skill'] },
    enemy: { level: 95, resistance: 150 },
    resonance: ['geo'], buffs,
  })
  close(result.stats.def, 3204.8, 0.0001)
  close(result.stats.em, 224, 0.0001)
  close(result.dmg.emZone, 1.9043165468, 1e-9)
  close(result.base.baseBoostZone, 1.14, 1e-9)
  close(result.dmg.directBase, 44527.1499695, 0.001)
  close(result.featherTotal, 17626.4, 0.0001)
  close(result.resistance.raw, 100, 0.0001)
  close(result.resistance.multiplier, 0.2, 1e-9)
  close(result.crit.rate, 99.1, 0.0001)
  close(result.crit.damage, 397.3, 0.0001)
  close(result.crit.expected, 4.937243, 1e-9)
  close(result.ascension.multiplier, 1.22, 1e-9)
  close(result.total.nonCrit, 15165.4662, 0.01)
  close(result.total.crit, 75417.8634, 0.02)
  close(result.total.expected, 74875.5918, 0.02)
  // 月结晶不吃常规岩伤与岩共鸣 15% 增伤；主伤害不含擢升（擢升在 total 里）
  close(result.mainDamage.expected, (result.dmg.directBase + result.featherTotal) * 0.2 * 4.937243, 0.01)
})

// ── 技能倍率解析 ───────────────────────────────────────────────────
test('parseSkillTerms：混合双缩放 / 多段 / 乘段 / 变体', () => {
  const dual = parseSkillTerms('103.2%攻击力+206.4%元素精通')
  assert.equal(dual.variants.length, 1)
  assert.equal(dual.terms.length, 2)
  assert.equal(dual.terms.find((t) => t.stat === 'atk').multiplier, 103.2)
  assert.equal(dual.terms.find((t) => t.stat === 'em').multiplier, 206.4)
  assert.equal(dual.hits, 1)

  const multi = parseSkillTerms('33.3%+35.2%')
  assert.equal(multi.terms.length, 1)
  assert.equal(multi.terms[0].stat, 'atk')
  assert.equal(multi.terms[0].multiplier, 68.5)
  assert.equal(multi.hits, 2)

  const times = parseSkillTerms('8.77%生命值上限*3')
  assert.equal(times.terms[0].stat, 'hp')
  assert.equal(times.terms[0].multiplier, 26.31)
  assert.equal(times.hits, 3)

  const variants = parseSkillTerms('130.8%/163.4%')
  assert.equal(variants.variants.length, 2)
  close(variants.variants[0].multiplier, 130.8, 1e-9)
  close(variants.variants[1].multiplier, 163.4, 1e-9)

  const zibai = parseSkillTerms('56.6%防御力')
  assert.equal(zibai.terms[0].stat, 'def')
})

test('双重缩放：攻击力与元素精通分别乘对应倍率后相加', () => {
  const panel = normalizePanel({ ...basePanel, baseAtk: 1000, atkPct: 100, em: 200 })
  const result = computeCombat(panel, {
    damageType: 'dendro', reaction: 'none',
    skill: { terms: [
      { stat: 'atk', multiplier: 103.2 },
      { stat: 'em', multiplier: 206.4 },
    ], tags: ['skill'] },
    enemy: { level: 90, resistance: 10 },
  })
  close(result.base.termTotal, 2000 * 1.032 + 200 * 2.064, 1e-9)
})

// ── 乘区与反应 ─────────────────────────────────────────────────────
test('基础攻击力增益：先加白值，再让所有攻击力%按新白值放大', () => {
  const panel = normalizePanel({ ...basePanel, baseAtk: 1000, flatAtk: 100, atkPct: 50 })
  const result = applyBuffs(panel, [
    { stats: { baseAtkFlat: 200 } },
    { stats: { atkPct: 25 } },
    { stats: { atkFlat: 50 } },
  ], { damageType: 'pyro', element: 'pyro', family: 'normal', skillTags: ['skill'], reaction: 'none' })
  close(result.stats.atk, (1000 + 200) * (1 + 0.75) + 100 + 50, 1e-9)
})

test('防御区：减防与无视防御相乘，且各自封顶', () => {
  close(defenseMultiplier(90, 95, 20, 0), 190 / (190 + 195 * 0.8), 1e-12)
  close(defenseMultiplier(90, 95, 120, 0), 190 / (190 + 195 * 0.1), 1e-12)
  close(defenseMultiplier(90, 95, 0, 120), 190 / (190 + 195 * 0), 1e-12)
})

test('抗性区：负抗、0-75、>75 三段', () => {
  close(resistanceMultiplier(-70), 1.35, 1e-12)
  close(resistanceMultiplier(10), 0.9, 1e-12)
  close(resistanceMultiplier(100), 0.2, 1e-12)
})

test('增幅反应：蒸发/融化基础倍率与精通加成', () => {
  const result = computeCombat({ ...basePanel, em: 200 }, {
    damageType: 'pyro', reaction: 'meltStrong',
    skill: { terms: [{ stat: 'atk', multiplier: 100 }], tags: ['skill'] },
    enemy: { level: 90, resistance: 10 },
  })
  close(result.amplify.multiplier, 2 * (1 + 2.78 * 200 / 1600), 1e-12)
  assert.equal(result.transformativeDamage, null)
})

test('剧变反应：独立伤害，不吃防御/增伤/双暴，只吃抗性', () => {
  const panel = { ...basePanel, atk: 2000, em: 1000, critRate: 100, critDMG: 100 }
  const result = computeCombat(panel, {
    damageType: 'pyro', reaction: 'overload',
    skill: { terms: [{ stat: 'atk', multiplier: 100 }], tags: ['skill'] },
    enemy: { level: 90, resistance: 10 },
    buffs: [{ id: 'dmg', stats: { dmgBonus: 100 } }],
    options: { transformativeTriggers: 2 },
  })
  const expectedTransform = 2.75 * levelCoefficient(90) * (1 + 16 * 1000 / 3000) * 2 * 0.9
  close(result.transform.damage, expectedTransform, 1e-6)
  assert.equal(result.transformativeDamage.expected, expectedTransform)
  // 主伤害仍然按常规乘区计算
  assert.ok(result.mainDamage.expected > 0)
  close(result.total.expected, (result.mainDamage.expected + expectedTransform) * 1, 1e-6)
})

test('激化反应：固定值加到基础区，再吃增伤/双暴/防御/抗性', () => {
  const panel = { ...basePanel, baseAtk: 1000, atkPct: 0, em: 200, critRate: 100, critDMG: 100 }
  const result = computeCombat(panel, {
    damageType: 'electro', reaction: 'aggravate',
    skill: { terms: [{ stat: 'atk', multiplier: 100 }], tags: ['skill'] },
    enemy: { level: 90, resistance: 10 },
    buffs: [{ id: 'dmg', stats: { dmgBonus: 50 } }],
  })
  const flat = levelCoefficient(90) * 1.15 * (1 + 5 * 200 / 1400)
  close(result.catalyze.flat, flat, 1e-9)
  close(result.base.value, 1000 + flat, 1e-9)
  close(result.total.expected, (1000 + flat) * 1.5 * 0.9 * 2 * 0.5, 1e-9)
})

test('星超导：系数由用户填写，默认 1.6', () => {
  const panel = { ...basePanel, atk: 2000, critRate: 0, critDMG: 0 }
  const base = computeCombat(panel, {
    damageType: 'starSuperconduct', reaction: 'none',
    skill: { terms: [{ stat: 'atk', multiplier: 100 }] },
    enemy: { level: 90, resistance: 0 },
  })
  close(base.coefficient, 1.6, 1e-9)
  const custom = computeCombat(panel, {
    damageType: 'starSuperconduct', reaction: 'none',
    skill: { terms: [{ stat: 'atk', multiplier: 100 }], coefficient: 1.8 },
    enemy: { level: 90, resistance: 0 },
  })
  close(custom.coefficient, 1.8, 1e-9)
  close(custom.base.value, base.base.value * 1.8 / 1.6, 1e-9)
})

test('月结晶：常规增伤无效，专属月结晶增伤与月曜增伤相加', () => {
  const panel = { ...basePanel, baseAtk: 1000, atkPct: 0, em: 0, critRate: 0, critDMG: 0 }
  const result = computeCombat(panel, {
    damageType: 'lunarCrystal', reaction: 'none',
    skill: { terms: [{ stat: 'atk', multiplier: 100 }] },
    enemy: { level: 90, resistance: 0 },
    buffs: [
      { id: 'generic', stats: { dmgBonus: 100 } },
      { id: 'geo', stats: { geo_dmg: 100 } },
      { id: 'lunar', stats: { lunarDmg: 20 } },
      { id: 'crystal', stats: { lunarCrystalDmg: 30 } },
    ],
  })
  close(result.dmg.exclusiveBonus, 50, 1e-9)
  close(result.base.value, 1.6 * 1000 * 1 * (1 + 0 + 0.5), 1e-9)
})

test('基础增福只作用于月/星基础，不作用于羽毛；擢升最后相乘', () => {
  const panel = { ...basePanel, baseAtk: 1000, atkPct: 0, critRate: 0, critDMG: 0 }
  const result = computeCombat(panel, {
    damageType: 'lunarBloom', reaction: 'none',
    skill: { terms: [{ stat: 'atk', multiplier: 100 }] },
    enemy: { level: 90, resistance: 0 },
    buffs: [
      { id: 'boost', stats: { baseBoost: 20 } },
      { id: 'feather', feather: { stat: 'atk', ratio: 50, basis: 'panel' } },
      { id: 'asc', stats: { ascension: 25 } },
    ],
  })
  close(result.dmg.directBase, 1 * 1000 * 1 * 1.2 * 1, 1e-9)
  close(result.featherTotal, 500, 1e-9)
  close(result.total.expected, (1200 + 500) * 1.25, 1e-9)
})

test('作用范围：元素/技能/伤害类型筛选，未命中进入 skipped', () => {
  const result = computeCombat({ ...basePanel, atk: 1000 }, {
    damageType: 'pyro', reaction: 'none',
    skill: { terms: [{ stat: 'atk', multiplier: 100 }], tags: ['skill'] },
    enemy: { level: 90, resistance: 10 },
    buffs: [
      { id: 'pyro-ok', stats: { pyro_dmg: 20 }, scope: { elements: ['pyro'] } },
      { id: 'cryo-no', stats: { cryo_dmg: 20 }, scope: { elements: ['cryo'] } },
      { id: 'normal-no', stats: { normalDmg: 30 }, scope: { skillTags: ['normal'] } },
      { id: 'skill-ok', stats: { skillDmg: 40 }, scope: { skillTags: ['skill'] } },
    ],
  })
  close(result.stats.dmgBonus.pyro, 20, 1e-9)
  close(result.dmg.generic, 0, 1e-9)
  close(result.dmg.skill, 40, 1e-9)
  assert.equal(result.skipped.length, 2)
})

test('normalizePanel：最终面板 + 圣遗物合计 → 正确的白值/固定/百分比拆分', () => {
  const panel = normalizePanel({
    level: 90, baseAtk: 1099, atk: 1988.074, baseHp: 15000, hp: 15000, baseDef: 957, def: 2622,
    flatAtk: 311, flatDef: 1665, em: 133, critRate: 60.4, critDMG: 241.5, dmgBonus: { pyro: 46.6 },
  })
  close(panel.atkPct, 52.6, 0.0001)
  close(panel.defPct, 0, 0.0001)
  close(panel.atk, 1988.074, 1e-9)
})

test('summarizeEntry：多数值条目与羽毛文案', () => {
  const text = summarizeEntry({
    stats: { atkPct: 35, critRate: 40, dmgBonus: 25 },
    feather: { stat: 'atk', ratio: 60, basis: 'panel', hits: 2 },
  })
  assert.match(text, /攻击力 \+35%/)
  assert.match(text, /暴击率 \+40%/)
  assert.match(text, /羽毛/)
  assert.match(text, /2段/)
})

test('元素共鸣：热诚之火 25% 攻击、坚定之岩 15% 增伤 + 20% 岩抗', () => {
  const pyro = computeCombat({ ...basePanel, atk: 1000 }, {
    damageType: 'pyro', reaction: 'none',
    skill: { terms: [{ stat: 'atk', multiplier: 0 }] },
    enemy: { level: 90, resistance: 10 }, resonance: ['pyro'],
  })
  close(pyro.stats.atkPct, 25, 1e-9)
  const geo = computeCombat({ ...basePanel, atk: 1000 }, {
    damageType: 'geo', reaction: 'none',
    skill: { terms: [{ stat: 'atk', multiplier: 100 }] },
    enemy: { level: 90, resistance: 10 }, resonance: ['geo'],
  })
  close(geo.dmg.generic, 15, 1e-9)
  close(geo.resistance.shred, 20, 1e-9)
  // 月结晶：15% 增伤无效，20% 岩抗仍然有效
  const lunar = computeCombat({ ...basePanel, atk: 1000 }, {
    damageType: 'lunarCrystal', reaction: 'none',
    skill: { terms: [{ stat: 'atk', multiplier: 100 }] },
    enemy: { level: 90, resistance: 10 }, resonance: ['geo'],
  })
  close(lunar.dmg.panel, 0, 1e-9)
  close(lunar.resistance.shred, 20, 1e-9)
})

test('整体成长性权重：零词条基线只扣副词条，保留主词条与套装面板', () => {
  const panel = {
    level: 90, baseAtk: 1000, flatAtk: 300, atkPct: 50,
    baseHp: 10000, flatHp: 1000, hpPct: 20,
    baseDef: 800, flatDef: 100, defPct: 10,
    em: 100, critRate: 50, critDMG: 100, er: 120,
    dmgBonus: { pyro: 46.6 },
  }
  const totals = {
    atk: 100, atk_: 20, hp: 500, hp_: 10, def: 50, def_: 5,
    eleMas: 40, critRate_: 15, critDMG_: 30, enerRech_: 10,
  }
  const baseline = panelWithoutSubstats(panel, totals)
  close(baseline.flatAtk, 200)
  close(baseline.atkPct, 30)
  close(baseline.flatHp, 500)
  close(baseline.hpPct, 10)
  close(baseline.flatDef, 50)
  close(baseline.defPct, 5)
  close(baseline.em, 60)
  close(baseline.critRate, 35)
  close(baseline.critDMG, 70)
  close(baseline.er, 110)
  close(baseline.dmgBonus.pyro, 46.6)
  // 加回一条攻击力%后按白值重新计算最终攻击力
  const rolled = addSubstatRoll(baseline, 'atkPct', 5)
  close(rolled.atkPct, 35)
  close(rolled.atk, 1000 * 1.35 + 200)
})

test('整体成长性权重：当前面板饱和时局部收益归零，从零平均仍保留权重', () => {
  const panel = {
    level: 90, baseAtk: 1000, flatAtk: 0, atkPct: 0,
    baseHp: 10000, flatHp: 0, hpPct: 0,
    baseDef: 800, flatDef: 0, defPct: 0,
    em: 0, critRate: 100, critDMG: 100, er: 100,
    dmgBonus: {},
  }
  const totals = { critRate_: 30, critDMG_: 40 }
  const config = {
    damageType: 'pyro', reaction: 'none',
    skill: { terms: [{ stat: 'atk', multiplier: 100 }], tags: ['skill'] },
    enemy: { level: 90, resistance: 10 },
  }
  const local = marginalCombatGains(panel, config).find((row) => row.key === 'critRate')
  const rows = holisticCombatGains(panel, config, { substatTotals: totals, samples: 16, seed: 7 })
  const cr = rows.find((row) => row.key === 'critRate')
  close(local.gain, 0, 1e-9)
  assert.ok(cr.gain > 0, '从零平均收益应保留暴击率前半段的价值')
  assert.ok(cr.weight > 0)
  assert.equal(cr.rolls, 9)
  assert.equal(Math.max(...rows.map((row) => row.weight)), 1)
  assert.ok(rows.every((row) => row.weight >= 0 && row.weight <= 1))
  const again = holisticCombatGains(panel, config, { substatTotals: totals, samples: 16, seed: 7 })
  assert.deepEqual(rows.map((row) => [row.key, row.weight]), again.map((row) => [row.key, row.weight]))
})

if (failures.length) {
  console.error(`\n✗ ${failures.length} 个失败 / ${passed + failures.length} 个测试\n`)
  for (const failure of failures) {
    console.error(`- ${failure.name}\n  ${failure.error}`)
  }
  process.exit(1)
} else {
  console.log(`✓ 实战分析 v2：${passed} 个测试全部通过`)
}
