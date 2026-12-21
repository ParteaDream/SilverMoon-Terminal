/**
 * GOOD v3 解析/映射纯函数单测。
 * 运行：node scripts/test-good-import.mjs
 */
import assert from 'node:assert/strict'
import {
  attachApiArtifactOwners,
  buildGoodLookups,
  mapGoodDocument,
  parseGoodDocument,
  slotLabel,
  statLabel,
  summarizeMapped,
} from '../src/utils/goodImport.mjs'

let passed = 0
function test(name, fn) {
  try {
    fn()
    passed += 1
    console.log(`  ok  ${name}`)
  } catch (error) {
    console.error(`  FAIL ${name}`)
    console.error(error)
    process.exitCode = 1
  }
}

const lookups = buildGoodLookups({
  characters: [
    { id: 10000046, name_zh: '胡桃', name_en: 'Hu Tao', rarity: 5, card_art: 'UI_AvatarIcon_Hutao.png', element_id: 1 },
    { id: 10000002, name_zh: '旅行者', name_en: 'Traveler', rarity: 5, character_type: 'traveler' },
  ],
  weapons: [
    { id: 13501, name_zh: '护摩之杖', name_en: 'Staff of Homa', rarity: 5, image: 'UI_Gacha_EquipIcon_Pole_Homa.webp', simple_art: 'UI_EquipIcon_Pole_Homa.webp', max_base_atk: 608, secondary_stat: '暴击伤害', max_secondary_stat_value: 66.2, passive_name_zh: '无羁的朱赤之蝶', passive_description_zh: '生命值提升20%。', refinement: '[]' },
  ],
  artifacts: [
    { id: 15006, name_zh: '炽烈的炎之魔女', name_en: 'Crimson Witch of Flames', max_rarity: 5, image: 'UI_RelicIcon_15006_4.png', flower_image: 'UI_RelicIcon_15006_4.png', flower_name_zh: '魔女的炎之花', two_piece_bonus: '火元素伤害提高15%', four_piece_bonus: '超载、燃烧、烈焰之刃伤害提高40%' },
  ],
})

const good = {
  format: 'GOOD',
  version: 3,
  source: 'yas-GOODScanner',
  characters: [
    { key: 'HuTao', level: 90, ascension: 6, constellation: 1, talent: { auto: 10, skill: 10, burst: 10 } },
    { key: 'Traveler', level: 80, ascension: 6, constellation: 6, element: 'Dendro', talent: { auto: 6, skill: 8, burst: 8 } },
    { key: 'NotARealCharacter', level: 1, ascension: 0, constellation: 0, talent: {} },
  ],
  weapons: [
    { key: 'StaffOfHoma', level: 90, ascension: 6, refinement: 1, location: 'HuTao' },
    { key: 'UnknownWeapon', level: 1, ascension: 0, refinement: 1 },
  ],
  artifacts: [
    {
      setKey: 'CrimsonWitchOfFlames',
      slotKey: 'flower',
      rarity: 5,
      level: 20,
      mainStatKey: 'hp',
      substats: [
        { key: 'critRate_', value: 10.5, initialValue: 3.1, rolls: [3.1, 3.5, 3.9] },
        { key: 'critDMG_', value: 19.4 },
      ],
      location: 'HuTao',
      lock: true,
      astralMark: true,
      elixirCrafted: true,
      totalRolls: 8,
      unactivatedSubstats: [{ key: 'eleMas', value: 21 }],
    },
    {
      setKey: 'UnknownSet',
      slotKey: 'sands',
      rarity: 4,
      level: 16,
      mainStatKey: 'atk_',
      substats: [],
      lock: false,
    },
  ],
  achievements: [80001, 80002],
}

console.log('goodImport')

test('accepts a valid GOOD v3 document', () => {
  const result = parseGoodDocument(JSON.stringify(good))
  assert.equal(result.ok, true)
  assert.equal(result.data.characters.length, 3)
  assert.equal(result.data.achievements.length, 2)
})

test('accepts the ggcapture result.json envelope', () => {
  const envelope = {
    schema: 1,
    engine: { name: 'ggcapture', version: '0.1.0', backend: 'pcap' },
    captureStartedAtUnix: 1789999900,
    captureEndedAtUnix: 1790000000,
    capturedAtUnix: 1790000000,
    elapsedMs: 100000,
    uid: null,
    data: { ...good, materials: [{ id: 202, count: 1234567 }, { id: 201, count: 888 }], currencies: { primogems: 888, mora: 1234567 } },
  }
  const result = parseGoodDocument(envelope)
  assert.equal(result.ok, true)
  assert.equal(result.data.characters.length, 3)
  assert.equal(result.envelope.engine.name, 'ggcapture')
  assert.equal(result.envelope.schema, 1)
  assert.equal(result.envelope.captureStartedAtUnix, 1789999900)
  assert.equal(result.envelope.capturedAtUnix, 1790000000)
  const mapped = mapGoodDocument(result.data, lookups)
  assert.equal(mapped.materials.length, 2)
  assert.equal(mapped.materials[0].count, 1234567)
  assert.equal(mapped.currencies.primogems, 888)
  assert.equal(mapped.counts.materials, 2)
})

test('rejects wrong format/version and non-arrays', () => {
  assert.equal(parseGoodDocument('{"format":"UIGF","version":3}').ok, false)
  assert.equal(parseGoodDocument('{"format":"GOOD","version":2}').ok, false)
  assert.equal(parseGoodDocument('{"format":"GOOD","version":3,"weapons":{}}').ok, false)
  assert.equal(parseGoodDocument('not json').ok, false)
})

test('maps known characters/weapons/artifact sets', () => {
  const { data } = parseGoodDocument(good)
  const mapped = mapGoodDocument(data, lookups)
  assert.equal(mapped.matched.characters, 2)
  assert.equal(mapped.matched.weapons, 1)
  assert.equal(mapped.matched.artifacts, 1)
  assert.equal(mapped.characters[0].name, '胡桃')
  assert.equal(mapped.characters[1].name, '旅行者') // Traveler fallback
  assert.equal(mapped.weapons[0].name, '护摩之杖')
  assert.equal(mapped.weapons[0].locationName, '胡桃')
  assert.equal(mapped.weapons[0].maxBaseAtk, 608)
  assert.equal(mapped.weapons[0].secondaryStat, '暴击伤害')
  assert.equal(mapped.characters[0].cardArt, 'UI_AvatarIcon_Hutao.png')
  assert.equal(mapped.artifacts[0].setName, '炽烈的炎之魔女')
  assert.equal(mapped.artifacts[0].setImage, 'UI_RelicIcon_15006_4.png')
  assert.equal(mapped.artifacts[0].iconImage, 'UI_RelicIcon_15006_4.png')
  assert.equal(mapped.artifacts[0].pieceName, '魔女的炎之花')
  assert.equal(mapped.artifacts[0].locationName, '胡桃')
  assert.equal(mapped.artifacts[0].locationImage, 'UI_AvatarIcon_Hutao.png')
  assert.equal(mapped.artifacts[0].totalRolls, 8)
  assert.equal(mapped.artifacts[0].elixirCrafted, true)
  assert.equal(mapped.artifacts[0].unactivatedSubstats[0].name, '元素精通')
  assert.equal(mapped.artifacts[0].substats[0].rollCount, 3)
})

test('keeps unknown keys instead of dropping them', () => {
  const { data } = parseGoodDocument(good)
  const mapped = mapGoodDocument(data, lookups)
  assert.deepEqual(mapped.unknown.characters, ['NotARealCharacter'])
  assert.deepEqual(mapped.unknown.weapons, ['UnknownWeapon'])
  assert.deepEqual(mapped.unknown.artifacts, ['UnknownSet'])
})

test('labels slots/stats and summarizes', () => {
  const { data } = parseGoodDocument(good)
  const mapped = mapGoodDocument(data, lookups)
  assert.equal(mapped.artifacts[0].slotName, '生之花')
  assert.equal(mapped.artifacts[0].mainStatName, '生命值')
  assert.equal(mapped.artifacts[0].substats[0].name, '暴击率')
  assert.equal(mapped.achievements.count, 2)
  assert.deepEqual(mapped.achievements.ids, [80001, 80002])
  assert.equal(mapped.counts.lockedArtifacts, 1)
  assert.equal(mapped.counts.fiveStarArtifacts, 1)
  const summary = summarizeMapped(mapped)
  assert.equal(summary.unknownTotal, 3)
  assert.equal(summary.exportedAchievements, true)
  assert.equal(slotLabel('circlet'), '理之冠')
  assert.equal(statLabel('enerRech_'), '元素充能效率')
})

test('tolerates malformed entries and missing achievements', () => {
  const { data } = parseGoodDocument({
    format: 'GOOD',
    version: 3,
    characters: [null, {}, 'x'],
    weapons: [{ key: 'StaffOfHoma' }],
    artifacts: [{ setKey: 'CrimsonWitchOfFlames' }, null],
  })
  const mapped = mapGoodDocument(data, lookups)
  assert.equal(mapped.achievements.exported, false)
  assert.equal(mapped.characters.length, 1) // 只有 {} 是对象，null/'x' 被过滤
  assert.equal(mapped.weapons.length, 1)
  assert.equal(mapped.artifacts.length, 1)
  assert.equal(mapped.characters[0].level, 0)
})

test('normalizes English names with spaces/apostrophes', () => {
  const local = buildGoodLookups({
    artifacts: [{ id: 1, name_zh: '角斗士的终幕礼', name_en: "Gladiator's Finale" }],
  })
  const { data } = parseGoodDocument({ format: 'GOOD', version: 3, artifacts: [{ setKey: 'GladiatorsFinale' }] })
  const mapped = mapGoodDocument(data, local)
  assert.equal(mapped.artifacts[0].matched, true)
})

test('backfills equip owner from Mihoyo character detail when GOOD location is empty', () => {
  const local = buildGoodLookups({
    artifacts: [{ id: 15006, name_zh: '炽烈的炎之魔女', name_en: 'CrimsonWitchOfFlames', max_rarity: 5 }],
  })
  const { data } = parseGoodDocument({
    format: 'GOOD',
    version: 3,
    artifacts: [{
      setKey: 'CrimsonWitchOfFlames', slotKey: 'flower', rarity: 5, level: 20, mainStatKey: 'hp',
      substats: [{ key: 'critRate_', value: 3.9 }, { key: 'critDMG_', value: 7.8 }],
    }],
  })
  const mapped = mapGoodDocument(data, local)
  assert.equal(mapped.artifacts[0].location, null)

  const details = [{
    base: { id: 10000046, name: '胡桃' },
    relics: [{
      pos: 1, rarity: 5, level: 20,
      set: { id: 2150061, name: '炽烈的炎之魔女' },
      main_property: { property_type: 2, value: '4780' },
      sub_property_list: [{ property_type: 22, value: '7.8%' }, { property_type: 20, value: '3.9%' }],
    }],
  }]
  const rows = { 10000046: { id: 10000046, name_zh: '胡桃', name_en: 'Hu Tao', card_art: 'UI_AvatarIcon_Hutao.png' } }
  const withOwners = attachApiArtifactOwners(mapped, details, local, rows)

  assert.equal(withOwners.artifacts[0].location, 'Hu Tao')
  assert.equal(withOwners.artifacts[0].locationName, '胡桃')
  assert.equal(withOwners.artifacts[0].locationId, 10000046)
  assert.equal(withOwners.artifacts[0].locationImage, 'UI_AvatarIcon_Hutao.png')
  assert.equal(withOwners.artifacts[0].setName, '炽烈的炎之魔女') // 其余字段原样保留
})

test('leaves the document untouched when no artifact fingerprint matches', () => {
  const local = buildGoodLookups({
    artifacts: [{ id: 15006, name_zh: '炽烈的炎之魔女', name_en: 'CrimsonWitchOfFlames' }],
  })
  const { data } = parseGoodDocument({
    format: 'GOOD',
    version: 3,
    artifacts: [{ setKey: 'CrimsonWitchOfFlames', slotKey: 'flower', rarity: 5, level: 20, mainStatKey: 'hp' }],
  })
  const mapped = mapGoodDocument(data, local)
  const details = [{
    base: { id: 10000046, name: '胡桃' },
    relics: [{
      pos: 1, rarity: 5, level: 16, // 等级不同 → 不该命中
      set: { name: '炽烈的炎之魔女' },
      main_property: { property_type: 2, value: '4000' },
      sub_property_list: [],
    }],
  }]
  assert.equal(attachApiArtifactOwners(mapped, details, local, {}), mapped)
})

test('never overwrites an owner that GOOD already reports', () => {
  const local = buildGoodLookups({
    characters: [{ id: 10000046, name_zh: '胡桃', name_en: 'Hu Tao' }],
    artifacts: [{ id: 15006, name_zh: '炽烈的炎之魔女', name_en: 'CrimsonWitchOfFlames' }],
  })
  const { data } = parseGoodDocument({
    format: 'GOOD',
    version: 3,
    artifacts: [{ setKey: 'CrimsonWitchOfFlames', slotKey: 'flower', rarity: 5, level: 20, mainStatKey: 'hp', location: 'HuTao' }],
  })
  const mapped = mapGoodDocument(data, local)
  const details = [{
    base: { id: 10000002, name: '旅行者' },
    relics: [{
      pos: 1, rarity: 5, level: 20,
      set: { name: '炽烈的炎之魔女' },
      main_property: { property_type: 2, value: '4780' },
      sub_property_list: [],
    }],
  }]
  assert.equal(attachApiArtifactOwners(mapped, details, local, {}), mapped)
  assert.equal(mapped.artifacts[0].location, 'HuTao')
})

if (process.exitCode) {
  console.error(`\n${passed} passed, failures above`)
} else {
  console.log(`\n${passed} passed`)
}
