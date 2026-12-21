#!/usr/bin/env node
import assert from 'node:assert/strict'
import {
  accountConfigForOwner, comboBelongsToCharacter, comboConfigForEngine, comboSummary,
  combosForCharacter, createPackageInstance, currentPackageOwner, diffPackageBuffs,
  flattenPackageBuffs, groupPackagesBySeries, inferPackageOwner, packageOwnerFromSource,
  packagePanel, packageSourceOptions, samePackageOwner, standardVariantFor,
  summarizePackageSeries, switchInstanceVariant, variantLabel,
} from '../src/utils/combatPackages.mjs'

let passed = 0
const failures = []
function test(name, fn) {
  try { fn(); passed++ } catch (e) { failures.push({ name, error: e.message }) }
}

function pkg(overrides = {}) {
  return {
    id: overrides.id || 'p1',
    seriesId: overrides.seriesId || 's1',
    name: overrides.name || '钟离',
    ownerType: overrides.ownerType || 'character',
    ownerKey: overrides.ownerKey || '10000030',
    ownerName: overrides.ownerName || '钟离',
    ownerImage: overrides.ownerImage || 'zhongli.png',
    config: overrides.config || { constellation: 0 },
    baseVariant: overrides.baseVariant ?? true,
    storage: overrides.storage || 'user',
    data: overrides.data || {
      version: 2,
      panel: { atk: 1000, hp: 30000, def: 800, em: 100, critRate: 60, critDMG: 120, er: 130 },
      buffs: [
        { id: 'b1', label: '护盾减抗', stats: { resShred: 20 }, scope: { elements: ['all'] }, source: { type: 'character', name: '钟离', image: 'zhongli.png', tag: 'A4' } },
        { id: 'b2', label: '岩伤', stats: { geo_dmg: 15 }, feather: { basis: 'source', stat: 'atk', ratio: 10, flat: 0, hits: 1 } },
      ],
    },
  }
}

test('variantLabel：角色/武器/圣遗物/其他', () => {
  assert.equal(variantLabel({ ownerType: 'character', config: { constellation: 2 } }), 'C2')
  assert.equal(variantLabel({ ownerType: 'weapon', config: { refinement: 3 } }), 'R3')
  assert.equal(variantLabel({ ownerType: 'artifact', config: { condition: '满辉' } }), '满辉')
  assert.equal(variantLabel({ ownerType: 'other', config: { label: '活动' } }), '活动')
  assert.equal(variantLabel({ ownerType: 'character', config: { constellation: 2, tag: '满辉' } }), 'C2 · 满辉')
  assert.equal(variantLabel({ ownerType: 'weapon', config: { refinement: 3, tag: '充能' } }), 'R3 · 充能')
  assert.equal(variantLabel({ ownerType: 'character', config: { constellation: 1, tag: '  ' } }), 'C1')
})

test('groupPackagesBySeries：按系列聚合、base 优先', () => {
  const c0 = pkg({ id: 'c0', config: { constellation: 0 }, baseVariant: true })
  const c2 = pkg({ id: 'c2', config: { constellation: 2 }, baseVariant: false })
  const groups = groupPackagesBySeries([c2, c0])
  assert.equal(groups.length, 1)
  assert.equal(groups[0].variants.length, 2)
  assert.equal(groups[0].variants[0].id, 'c0')
  assert.equal(groups[0].base.id, 'c0')
})

test('standardVariantFor：角色精确命座 > 最低 C；武器精确精炼 > 最低 R', () => {
  const c0 = pkg({ id: 'c0', config: { constellation: 0 }, baseVariant: true })
  const c2 = pkg({ id: 'c2', config: { constellation: 2 }, baseVariant: false })
  const charSeries = { ownerType: 'character', variants: [c2, c0] }
  assert.equal(standardVariantFor(charSeries, 2).id, 'c2')
  const taggedA = pkg({ id: 'tag-a', config: { constellation: 2, tag: 'A' }, baseVariant: false })
  const taggedBase = pkg({ id: 'tag-base', config: { constellation: 2, tag: '标准' }, baseVariant: true })
  assert.equal(standardVariantFor({ ownerType: 'character', variants: [taggedA, taggedBase] }, 2).id, 'tag-base')
  assert.equal(standardVariantFor(charSeries, 6).id, 'c0')
  assert.equal(standardVariantFor(charSeries, null).id, 'c0')

  const r1 = pkg({ id: 'r1', ownerType: 'weapon', config: { refinement: 1 }, baseVariant: true })
  const r3 = pkg({ id: 'r3', ownerType: 'weapon', config: { refinement: 3 }, baseVariant: false })
  const weaponSeries = { ownerType: 'weapon', variants: [r3, r1] }
  assert.equal(standardVariantFor(weaponSeries, 3).id, 'r3')
  assert.equal(standardVariantFor(weaponSeries, 5).id, 'r1')
})

test('standardVariantFor：圣遗物用 base_variant', () => {
  const conditionA = pkg({ id: 'a', ownerType: 'artifact', config: { condition: '未触发', order: 1 }, baseVariant: false })
  const conditionB = pkg({ id: 'b', ownerType: 'artifact', config: { condition: '满辉', order: 2 }, baseVariant: true })
  const series = { ownerType: 'artifact', variants: [conditionA, conditionB] }
  assert.equal(standardVariantFor(series, null).id, 'b')
})

test('accountConfigForOwner：当前角色命座、GOOD 角色命座、武器精炼', () => {
  const good = {
    characters: [
      { id: 10000030, key: 'Zhongli', name: '钟离', constellation: 4 },
      { id: 10000002, key: 'KamisatoAyaka', name: '神里绫华', constellation: 1 },
    ],
    weapons: [{ id: 13501, key: 'StaffOfHoma', name: '护摩之杖', refinement: 3 }],
  }
  const context = { good, char: { id: 10000002, name_zh: '神里绫华' }, charDetail: { base: { actived_constellation_num: 2 } } }
  assert.equal(accountConfigForOwner('character', '10000002', '神里绫华', context), 2)
  assert.equal(accountConfigForOwner('character', '10000030', '钟离', context), 4)
  assert.equal(accountConfigForOwner('weapon', '13501', '护摩之杖', context), 3)
  assert.equal(accountConfigForOwner('artifact', '', '', context), null)
})

test('accountConfigForOwner：ownerKey 是数字 id 时不崩（分析局合成 GOOD 的 key 为空）', () => {
  const good = {
    characters: [
      { id: 10000007, key: '', name: '自定义角色', constellation: 6 },
      { id: 10000002, key: '', name: '神里绫华', constellation: 3 },
    ],
    weapons: [
      { id: 13501, key: '', name: '护摩之杖', refinement: 3 },
      { id: 11501, key: '', name: '天空之刃', refinement: 2 },
    ],
  }
  const context = { good, char: { id: 10000002, name_zh: '神里绫华' }, charDetail: { base: { actived_constellation_num: 1 } } }
  // 新建草稿会把 owner.key 回退成数字 id：不能抛 ownerKey.includes is not a function。
  assert.equal(accountConfigForOwner('character', 10000002, '神里绫华', context), 1)
  assert.equal(accountConfigForOwner('character', 10000007, '自定义角色', context), 6)
  assert.equal(accountConfigForOwner('weapon', 13501, '护摩之杖', context), 3)
  // 空 key 的 GOOD 条目不能被当成通配，否则会误配第一个角色/武器。
  assert.equal(accountConfigForOwner('character', 19999999, '不存在', context), null)
  assert.equal(accountConfigForOwner('weapon', 19999999, '不存在', context), null)
})

test('summarizePackageSeries：标准变体与账号匹配标记', () => {
  const c0 = pkg({ id: 'c0', config: { constellation: 0 }, baseVariant: true })
  const c2 = pkg({ id: 'c2', config: { constellation: 2 }, baseVariant: false })
  const series = groupPackagesBySeries([c0, c2])[0]
  const summary = summarizePackageSeries(series, 2)
  assert.equal(summary.standard.id, 'c2')
  assert.equal(summary.standardLabel, 'C2')
  assert.equal(summary.hasAccountMatch, true)
  assert.equal(summary.buffCount, 2)
})

test('createPackageInstance：复制包内条目与面板', () => {
  const instance = createPackageInstance(pkg({ id: 'v1' }))
  assert.ok(instance.instanceId)
  assert.equal(instance.seriesId, 's1')
  assert.equal(instance.variantId, 'v1')
  assert.equal(instance.panel.atk, 1000)
  assert.equal(instance.buffs.length, 2)
  assert.equal(instance.buffs[0].enabled, true)
})

test('switchInstanceVariant：保留同 id 勾选状态，面板回到新变体', () => {
  const instance = createPackageInstance(pkg({ id: 'v1' }))
  instance.buffs[0].enabled = false
  const next = pkg({
    id: 'v2', baseVariant: false, config: { constellation: 2 },
    data: {
      panel: { atk: 2000, hp: 1, def: 2, em: 3, critRate: 4, critDMG: 5, er: 6 },
      buffs: [
        { id: 'b1', label: '护盾减抗', stats: { resShred: 25 } },
        { id: 'b3', label: '新条目', stats: { atkPct: 20 } },
      ],
    },
  })
  const switched = switchInstanceVariant(instance, next)
  assert.equal(switched.variantId, 'v2')
  assert.equal(switched.panel.atk, 2000)
  assert.equal(switched.buffs.find((b) => b.id === 'b1').enabled, false)
  assert.equal(switched.buffs.find((b) => b.id === 'b3').enabled, true)
})

test('flattenPackageBuffs：保留独立条目；包内 source 羽毛使用实例面板', () => {
  const instance = createPackageInstance(pkg({ id: 'v1' }))
  instance.panel = { ...instance.panel, atk: 1234 }
  const standalone = { id: 's', label: '独立', stats: { atkPct: 10 }, enabled: true }
  const disabled = { id: 'd', label: '停用', stats: { atkPct: 20 }, enabled: false }
  const flat = flattenPackageBuffs([standalone, disabled], [instance])
  assert.equal(flat.find((entry) => entry.id === 's'), standalone)
  assert.equal(flat.some((entry) => entry.id === 'd'), false)
  const feather = flat.find((entry) => entry.label === '岩伤')
  assert.equal(feather.id, `${instance.instanceId}::b2`)
  assert.equal(feather.feather.sourcePanel.atk, 1234)
  assert.equal(feather.source.name, '钟离')
})

test('flattenPackageBuffs：整个包停用 / 包内条目停用', () => {
  const instance = createPackageInstance(pkg({ id: 'v1' }))
  instance.buffs[0].enabled = false
  assert.equal(flattenPackageBuffs([], [instance]).length, 1)
  instance.enabled = false
  assert.equal(flattenPackageBuffs([], [instance]).length, 0)
})

test('diffPackageBuffs：新增/删除/相同计数', () => {
  const base = [{ id: 'a', label: 'A', stats: { atkPct: 10 } }, { id: 'b', label: 'B', stats: { atkPct: 20 } }]
  const variant = [{ id: 'a', label: 'A', stats: { atkPct: 10 } }, { id: 'c', label: 'C', stats: { atkPct: 30 } }]
  const diff = diffPackageBuffs(base, variant)
  assert.equal(diff.same, 1)
  assert.equal(diff.added, 1)
  assert.equal(diff.removed, 1)
  assert.equal(diff.total, 2)
})

test('comboConfigForEngine / comboSummary', () => {
  const instance = createPackageInstance(pkg({ id: 'v1' }))
  const data = {
    damageType: 'geo', reaction: 'none', resonance: ['geo'],
    buffs: [{ id: 's', label: '独立', stats: { atkPct: 10 } }],
    packages: [instance],
  }
  const engine = comboConfigForEngine(data)
  assert.equal(engine.buffs.length, 3)
  const summary = comboSummary(data)
  assert.equal(summary.packageCount, 1)
  assert.equal(summary.buffCount, 3)
  assert.equal(summary.damageType, 'geo')
})

test('测试组合按被分析角色绑定：其他角色的组合隐藏', () => {
  const hutao = { id: 'hutao', characterId: 10000046, characterName: '胡桃', name: '胡桃组合' }
  const mavuika = { id: 'mavuika', characterId: 10000106, characterName: '玛薇卡', name: '玛薇卡组合' }
  const legacy = { id: 'legacy', characterId: null, name: '旧版未绑定组合' }
  assert.equal(comboBelongsToCharacter(hutao, 10000046), true)
  assert.equal(comboBelongsToCharacter(hutao, '10000046'), true)
  assert.equal(comboBelongsToCharacter(hutao, 10000106), false)
  assert.equal(comboBelongsToCharacter(mavuika, 10000046), false)
  assert.equal(comboBelongsToCharacter(legacy, 10000046), true)
  assert.equal(comboBelongsToCharacter(hutao, null), false)
  assert.deepEqual(combosForCharacter([hutao, mavuika, legacy], 10000046).map((row) => row.id), ['hutao', 'legacy'])
  assert.deepEqual(combosForCharacter([hutao, mavuika, legacy], 10000106).map((row) => row.id), ['mavuika', 'legacy'])
  assert.deepEqual(combosForCharacter([hutao, mavuika], null).map((row) => row.id), [])
  assert.deepEqual(combosForCharacter(null, 10000046), [])
})

test('packagePanel：只保留包面板需要的七项', () => {
  assert.deepEqual(packagePanel({ atk: 1000, hp: 2, def: 3, em: 4, critRate: 5, critDMG: 6, er: 7, extra: 99, baseAtk: 10 }), {
    atk: 1000, hp: 2, def: 3, em: 4, critRate: 5, critDMG: 6, er: 7,
  })
  assert.equal(packagePanel({ atk: 1414.8439999999995 }).atk, 1414.844)
})

test('包来源推断：从包内条目自动选择来源角色/武器/圣遗物', () => {
  const context = {
    char: { id: 1, name_zh: '分析角色', card_art: 'current.png' },
    good: {
      characters: [{ id: 2, key: 'bennett', name: 'Bennett', name_zh: '班尼特', cardArt: 'bennett.png' }],
      weapons: [{ id: 10, key: 'weapon-10', name: '讨龙英杰谭', simpleArt: 'ttds.png' }],
      artifacts: [{ id: 100, setId: 20, setKey: 'NoblesseOblige', setName: '昔日宗室之仪', setImage: 'noblesse.png' }],
    },
  }
  const entries = [
    { source: { type: 'character', id: 2, name: '班尼特', image: 'bennett.png', tag: 'Q' } },
    { source: { type: 'character', id: 2, name: '班尼特', image: 'bennett.png', tag: 'C1' } },
    { source: { type: 'weapon', id: 10, name: '讨龙英杰谭', image: 'ttds.png', tag: 'R1' } },
    { source: { type: 'enemy', name: '敌方' } },
  ]
  const owner = inferPackageOwner(entries, context)
  assert.equal(owner.type, 'character')
  assert.equal(owner.id, 2)
  assert.equal(owner.key, 'bennett')
  assert.equal(owner.name, '班尼特')
  assert.equal(owner.image, 'bennett.png')
  const options = packageSourceOptions(entries, context)
  assert.equal(options.length, 2)
  assert.equal(options[0].type, 'character')
  assert.equal(options[1].type, 'weapon')

  const artifact = packageOwnerFromSource({ type: 'artifact', id: 100, name: '宗室银瓮', image: 'piece.png' }, context)
  assert.equal(artifact.type, 'artifact')
  assert.equal(artifact.id, 20)
  assert.equal(artifact.key, 'NoblesseOblige')
  assert.equal(artifact.name, '昔日宗室之仪')

  const disabledCurrent = [
    { enabled: false, source: { type: 'character', name: '分析角色', image: 'current.png' } },
    { enabled: false, source: { type: 'character', name: '分析角色', image: 'current.png' } },
    { enabled: true, source: { type: 'weapon', id: 10, name: '讨龙英杰谭', image: 'ttds.png' } },
  ]
  const activeOwner = inferPackageOwner(disabledCurrent, context, { enabledOnly: true })
  assert.equal(activeOwner.type, 'weapon')
  assert.equal(activeOwner.id, 10)
  const enabledOptions = packageSourceOptions(disabledCurrent, context, { enabledOnly: true })
  assert.equal(enabledOptions.length, 1)

  const fallback = inferPackageOwner([{ source: { type: 'enemy', name: '敌方' } }], context)
  assert.equal(fallback.id, 1)
  assert.equal(fallback.name, '分析角色')
  assert.equal(currentPackageOwner(context).id, 1)
  assert.equal(samePackageOwner(owner, { ...owner, id: '2' }), true)
  assert.equal(samePackageOwner(owner, { ...owner, type: 'weapon' }), false)
})

if (failures.length) {
  console.error(`\n✗ ${failures.length} 个失败 / ${passed + failures.length} 个测试\n`)
  for (const failure of failures) console.error(`- ${failure.name}\n  ${failure.error}`)
  process.exit(1)
} else {
  console.log(`✓ 增减益包/测试组合：${passed} 个测试全部通过`)
}
