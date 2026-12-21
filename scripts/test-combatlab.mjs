#!/usr/bin/env node
/**
 * 提瓦特实战分析局 · 配装纯逻辑单测。
 *
 * 覆盖：
 *   · 米游社 set 对象 / GOOD setKey 的归一
 *   · 角色基础值 + 武器 + 圣遗物 → 面板
 *   · 面板微调覆盖最终值并反推百分比
 *   · 世界树 GOOD / API 武器导入
 *
 * Run: node scripts/test-combatlab.mjs
 */
import { createRequire } from 'node:module'
import { strict as assert } from 'node:assert'
import {
  applyPanelOverrides, buildLabPanel, buildRecommendedLabPanel, defaultAnalysisConfig, loadoutSetCounts,
  makeArtifact, makeLoadout, makeWeapon, loadoutSummary, weaponFromWorldTree,
} from '../src/utils/combatLab.mjs'

const require = createRequire(import.meta.url)
const mainStatTable = require('../src/data/artifact-main-stats.json')

let passed = 0
const failures = []
function test(name, fn) {
  try { fn(); passed++ } catch (e) { failures.push({ name, error: e.message }) }
}

const setLookup = new Map([
  ['黑曜秘典', { id: 1, name_zh: '黑曜秘典', name_en: 'ObsidianCodex', max_rarity: 5 }],
  ['角斗士的终幕礼', { id: 2, name_zh: '角斗士的终幕礼', name_en: 'GladiatorsFinale', max_rarity: 5 }],
])

test('圣遗物：米游社 set 对象归一', () => {
  const artifact = makeArtifact({
    pos: 1,
    rarity: 5,
    level: 20,
    set: { name: '黑曜秘典' },
    main_property: { property_type: 3, value: '46.6%' },
    sub_property_list: [{ property_type: 20, value: '10.5%' }, { property_type: 22, value: '21.0%' }],
  }, { mainStatTable, setLookup })
  assert.equal(artifact.setName, '黑曜秘典')
  assert.equal(artifact.setKey, 'ObsidianCodex')
  assert.equal(artifact.slotKey, 'flower')
  assert.equal(artifact.mainStatKey, 'hp_')
  assert.equal(artifact.mainStatValue, 46.6)
  assert.deepEqual(artifact.substats.map((item) => item.key), ['critRate_', 'critDMG_'])
})

test('圣遗物：GOOD setKey / 手动主词条值', () => {
  const artifact = makeArtifact({
    slotKey: 'sands', setKey: 'GladiatorsFinale', setName: '角斗士的终幕礼',
    rarity: 5, level: 12, mainStatKey: 'atk_', mainStatValue: 40,
    substats: [{ key: 'critRate_', value: 3.9 }],
  }, { mainStatTable, setLookup })
  assert.equal(artifact.setKey, 'GladiatorsFinale')
  assert.equal(artifact.mainStatValue, 40)
  assert.equal(artifact.level, 12)
})

const charRow = {
  id: 1,
  name_zh: '测试角色',
  name_en: 'Test',
  rarity: 5,
  element_name: 'Pyro',
  weapon_type_id: 1,
  hp_80: 12000, hp_90: 15000, hp_95: 15500, hp_100: 16000,
  atk_80: 240, atk_90: 300, atk_95: 310, atk_100: 320,
  def_80: 700, def_90: 900, def_95: 930, def_100: 960,
  ascension_stat: '暴击率',
  ascension_stats: '+19.2%',
}
const weaponRow = {
  id: 10, name_zh: '测试武器', name_en: 'Test Weapon', rarity: 5,
  base_atk: 100, max_base_atk: 500,
  secondary_stat: '暴击伤害', secondary_stat_value: 10, max_secondary_stat_value: 88.2,
}

test('配装：基础值 + 武器 + 圣遗物 → 面板', () => {
  const weapon = makeWeapon(weaponRow)
  const artifacts = [
    makeArtifact({ slotKey: 'flower', setKey: 'ObsidianCodex', setName: '黑曜秘典', rarity: 5, level: 20, mainStatKey: 'hp', mainStatValue: 4780, substats: [{ key: 'critRate_', value: 10 }] }, { mainStatTable, setLookup }),
    makeArtifact({ slotKey: 'plume', setKey: 'ObsidianCodex', setName: '黑曜秘典', rarity: 5, level: 20, mainStatKey: 'atk', mainStatValue: 311, substats: [{ key: 'critDMG_', value: 20 }] }, { mainStatTable, setLookup }),
  ]
  const loadout = makeLoadout({ dbCharacter: charRow, element: 'Pyro', weapon, artifacts })
  const panel = buildLabPanel(loadout, { mainStatTable })
  assert.equal(panel.baseHp, 15000)
  assert.equal(panel.baseAtk, 800)
  assert.equal(panel.critRate, 5 + 19.2 + 10)
  assert.equal(panel.critDMG, 50 + 88.2 + 20)
  assert.equal(panel.hp, 19780)
  assert.equal(loadoutSetCounts(loadout).ObsidianCodex, 2)
  // 黑曜秘典 2 件套：全伤 +15%
  assert.equal(panel.dmgBonus.pyro, 15)
})

test('配装：面板微调覆盖最终值并反推百分比', () => {
  const loadout = makeLoadout({ dbCharacter: charRow, element: 'Pyro' })
  const panel = buildLabPanel(loadout, { mainStatTable })
  const next = applyPanelOverrides(panel, {
    finalAtk: 2000,
    critRate: 80,
    critDMG: 160,
    dmgBonus: { pyro: 61.6 },
  })
  assert.equal(next.atk, 2000)
  assert.equal(next.critRate, 80)
  assert.equal(next.critDMG, 160)
  assert.equal(next.dmgBonus.pyro, 61.6)
  assert.ok(Math.abs(next.atkPct - ((2000 - 300) / 300 * 100)) < 0.001)
})

test('配装：导入世界树武器', () => {
  const weapon = weaponFromWorldTree(
    { name: '测试武器', level: 90, refinement: 3 },
    weaponRow,
  )
  assert.equal(weapon.name, '测试武器')
  assert.equal(weapon.refinement, 3)
  assert.equal(weapon.baseAtk, 500)
  assert.equal(weapon.secondaryLabel, '暴击伤害')
  assert.equal(weapon.secondaryValue, 88.2)
})

test('配装：米游社武器 main/sub_property 兜底', () => {
  const weapon = weaponFromWorldTree({
    id: 999,
    name: '接口武器',
    type: 11,
    rarity: 5,
    level: 90,
    affix_level: 1,
    main_property: { property_type: 4, final: '741' },
    sub_property: { property_type: 20, final: '11.0%' },
  }, null)
  assert.equal(weapon.baseAtk, 741)
  assert.equal(weapon.secondaryLabel, '暴击率')
  assert.equal(weapon.secondaryKey, 'critRate_')
  assert.equal(weapon.secondaryValue, 11)
  assert.equal(weapon.refinement, 1)
})

test('推荐面板：复用当前面板 + 圣遗物差值（与世界树估算同口径，未计套装）', () => {
  const weapon = makeWeapon(weaponRow)
  const currentArtifacts = [
    makeArtifact({ slotKey: 'flower', setKey: 'ObsidianCodex', setName: '黑曜秘典', rarity: 5, level: 20, mainStatKey: 'hp', mainStatValue: 4780, substats: [{ key: 'critRate_', value: 10 }] }, { mainStatTable, setLookup }),
    makeArtifact({ slotKey: 'plume', setKey: 'ObsidianCodex', setName: '黑曜秘典', rarity: 5, level: 20, mainStatKey: 'atk', mainStatValue: 311, substats: [{ key: 'critDMG_', value: 20 }] }, { mainStatTable, setLookup }),
  ]
  const nextArtifacts = [
    makeArtifact({ slotKey: 'flower', setKey: 'GladiatorsFinale', setName: '角斗士的终幕礼', rarity: 5, level: 20, mainStatKey: 'hp', mainStatValue: 4780, substats: [{ key: 'critRate_', value: 6 }] }, { mainStatTable, setLookup }),
    makeArtifact({ slotKey: 'plume', setKey: 'GladiatorsFinale', setName: '角斗士的终幕礼', rarity: 5, level: 20, mainStatKey: 'atk', mainStatValue: 311, substats: [{ key: 'critDMG_', value: 14 }] }, { mainStatTable, setLookup }),
  ]
  const current = makeLoadout({ dbCharacter: charRow, element: 'Pyro', weapon, artifacts: currentArtifacts })
  const currentPanel = buildLabPanel(current, { mainStatTable })
  const recommended = buildRecommendedLabPanel({
    currentArtifacts,
    nextArtifacts,
    currentPanel,
    currentFromApi: false,
    element: 'pyro',
    mainStatTable,
    setNames: {
      ObsidianCodex: '黑曜秘典',
      GladiatorsFinale: '角斗士的终幕礼',
    },
  })
  assert.ok(recommended, '推荐面板没有生成')
  assert.ok(recommended.atk > 0)
  assert.notEqual(recommended.critRate, currentPanel.critRate)
  // 世界树结果页的换装估算不计新套装效果：攻击力保持不变，暴击率按圣遗物差值变化
  assert.ok(Math.abs(recommended.atk - currentPanel.atk) < 0.001)
  assert.ok(recommended.critRate < currentPanel.critRate)
})

test('配装：摘要与默认分析配置', () => {
  const weapon = makeWeapon(weaponRow)
  const loadout = makeLoadout({ dbCharacter: charRow, element: 'Pyro', weapon })
  const summary = loadoutSummary(loadout, { mainStatTable })
  assert.equal(summary.weaponName, '测试武器')
  assert.equal(summary.artifacts.length, 0)
  const config = defaultAnalysisConfig('Pyro')
  assert.equal(config.version, 2)
  assert.equal(config.damageType, 'pyro')
  assert.equal(config.skill.terms[0].stat, 'atk')
})

if (failures.length) {
  console.error(`\n✗ 提瓦特实战分析局单测：${passed} 通过，${failures.length} 失败`)
  for (const failure of failures) console.error(`  · ${failure.name}: ${failure.error}`)
  process.exit(1)
}
console.log(`✓ 提瓦特实战分析局纯逻辑：${passed} 项全部通过`)
