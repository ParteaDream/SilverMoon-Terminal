#!/usr/bin/env node
/**
 * 分享卡 spec 构建器回归测试（纯数据，不碰 canvas / DOM）
 *
 * 覆盖九个板块：
 *   角色 / 武器 / 圣遗物 / 背包 / 食物 / 书籍 / 祈愿 / 挑战 / 数据
 * 只校验「能生成、关键字段在、正文勾选生效、不会把 undefined 塞进文案」，
 * 版式与像素由 scripts/test-share-ui.cjs 的真实 UI 截图脚本单独核验。
 *
 * Run: node scripts/test-share-card.mjs
 */
import assert from 'node:assert/strict'
import {
  buildCharacterShareSpec,
  buildWeaponShareSpec,
  buildArtifactShareSpec,
  buildMaterialShareSpec,
  buildFoodShareSpec,
  buildBookShareSpec,
  buildWishShareSpec,
  buildChallengeShareSpec,
  buildGameDataShareSpec,
  SHARE_SPEC_BUILDERS,
} from '../src/utils/shareCardSpecs.mjs'
import { buildEnemyIndex } from '../src/utils/challengeEnemies.mjs'

let passed = 0
function test(name, fn) {
  try {
    fn()
    passed++
    console.log(`  ok  ${name}`)
  } catch (e) {
    console.error(`FAIL  ${name}`)
    throw e
  }
}

function assertModel(spec) {
  const texts = [spec.title, spec.subtitle, spec.lead, spec.footnote]
  for (const chip of spec.chips || []) texts.push(typeof chip === 'string' ? chip : chip?.text)
  for (const section of spec.sections || []) {
    texts.push(section.title, section.text)
    for (const item of section.items || []) texts.push(item.title, item.meta, item.text)
    for (const row of section.table?.rows || []) texts.push(...row)
  }
  for (const value of texts) {
    if (typeof value !== 'string') continue
    assert.ok(!value.includes('undefined'), `文案里不应出现 undefined：${value}`)
  }
}

// ── 角色 ──
test('角色：标题/元素/星级/天赋命座齐全', () => {
  const spec = buildCharacterShareSpec({
    character: {
      id: 1, name_zh: '胡桃', name_en: 'Hu Tao', title_zh: '雪霁梅香', rarity: 5,
      element_id: 1, weapon_type_id: 8, region_id: 2, birthday: '07-15', affiliation: '往生堂',
      release_date: '2021-03-02', constellation_zh: '引蝶座', description_zh: '「往生堂」第七十七代堂主。',
      hp_90: 15552, atk_90: 106, def_90: 876, hp_100: 17000, atk_100: 115, def_100: 950,
      ascension_stat: '暴击伤害', ascension_stats: '+38.4%', story: '[b]璃月[/b]往生堂的堂主。',
      dish_name: '幽幽大行军', dish_effect: '复苏队友', card_art: 'hutao.png',
    },
    elements: [{ id: 1, name_zh: '火' }],
    weaponTypes: [{ id: 8, name_zh: '长柄武器' }],
    regions: [{ id: 2, name_zh: '璃月' }],
    talents: [
      { id: 1, type: 'normal_attack', name_zh: '往生秘传枪法', description_zh: '普通攻击。', sort_order: 1 },
      { id: 2, type: 'elemental_skill', name_zh: '蝶引来生', description_zh: '[color=#f00]彼岸蝶舞[/color]', icon: 'talent-2.png', sort_order: 2, skill_table: JSON.stringify({ rows: [{ label: '技能伤害', values: ['1%', '2%', '3%', '4%', '5%', '6%', '7%', '8%', '9%', '10%', '11%'] }] }) },
    ],
    constellations: [{ level: 1, name_zh: '赤团开时斜飞去', description_zh: '处于彼岸蝶舞状态下时，胡桃的暴击率提高。' }],
    ascMats: [{ material_name: '霓裳花', material_type: 'local_specialty', quantity: '168' }],
    talentMats: [{ material_name: '「勤劳」的教导', material_type: 'talent', quantities: '["9","63","114"]' }],
  })
  assert.equal(spec.title, '胡桃')
  assert.equal(spec.eyebrow, '角色档案 · 5★')
  assert.equal(spec.accent, '#ff6b5e')
  assert.ok(spec.facts.some(f => f.label === '元素' && f.value === '火'))
  assert.ok(spec.sections.some(s => s.title === '天赋技能' && s.items.length === 2))
  assert.ok(spec.sections.find(s => s.title === '天赋技能').items.some(i => i.text.includes('[color=#f00]')))
  assert.ok(spec.sections.find(s => s.title === '天赋技能').items.some(i => i.image === 'talent-2.png'))
  assert.equal(spec.sections.find(s => s.title === '天赋技能').items.find(i => i.title === '蝶引来生').skillTable.rows[0][1], '10%')
  assert.equal(spec.sections.find(s => s.title === '培养素材').kind, 'materials')
  assert.ok(spec.sections.find(s => s.title === '培养素材').items.every(i => !i.meta))
  assert.ok(spec.sections.some(s => s.title === '命之座'))
  assertModel(spec)
})

// ── 武器 ──
test('武器：精炼文本展开、素材去重', () => {
  const spec = buildWeaponShareSpec({
    weapon: {
      name_zh: '护摩之杖', rarity: 5, weapon_type_id: 8, base_atk: 46, max_base_atk: 608,
      secondary_stat: '暴击伤害', secondary_stat_value: '14.4%', max_secondary_stat_value: '66.2%',
      passive_name_zh: '无羁的朱赤之蝶', passive_description_zh: '生命值提升[20%/25%/30%/35%/40%]。',
      description_zh: '一柄长枪。', story_zh: '曾属于某位堂主。', simple_art: 'homa.png',
    },
    weaponTypes: [{ id: 8, name_zh: '长柄武器' }],
    ascMats: [{ material_name: '漆黑陨铁的一角', material_type: 'weapon_ascension', quantity: '6' }],
    refinement: 3,
  })
  assert.equal(spec.title, '护摩之杖')
  assert.ok(spec.sections[0].text.includes('30%'))
  assert.ok(!spec.sections[0].text.includes('[20%'))
  assertModel(spec)
})

// ── 圣遗物 ──
test('圣遗物：套装效果与五件套部件', () => {
  const spec = buildArtifactShareSpec({
    artifact: {
      name_zh: '炽烈的炎之魔女', max_rarity: 5, two_piece_bonus: '火元素伤害提高15%。',
      four_piece_bonus: '超载、燃烧、烈绽放反应造成的伤害提升40%。', source: '无妄引咎密宫',
      flower_name_zh: '魔女的炎之花', plume_name_zh: '魔女常燃之羽',
      sands_name_zh: '魔女破灭之时', goblet_name_zh: '魔女的心之火', circlet_name_zh: '焦灼的魔女帽',
      story_zh: '魔女的故事。', image: 'witch.png',
    },
  })
  assert.equal(spec.stars, 5)
  assert.ok(spec.sections.some(s => s.title === '套装效果' && s.items.length === 2))
  assert.equal(spec.sections.find(s => s.title === '套装部件').items.length, 5)
  assertModel(spec)
})

// ── 背包 ──
test('背包：关联料理与来源', () => {
  const spec = buildMaterialShareSpec({
    material: {
      name_zh: '霓裳花', rarity: 3, type: 'local_specialty', description_zh: '生长在璃月的花。',
      source: '璃月港周边采集', usage: '角色突破素材', image: 'flower.png',
    },
    usedByFoods: [{ name_zh: '莲花酥', type: 'dish', quantity: '2' }],
  })
  assert.equal(spec.title, '霓裳花')
  assert.ok(spec.sections.some(s => s.title === '用于烹饪' && s.items[0].title === '莲花酥'))
  assertModel(spec)
})

// ── 食物 ──
test('食物：三形态与烹饪材料', () => {
  const spec = buildFoodShareSpec({
    food: {
      name_zh: '莲花酥', rarity: 3, type: 'dish', category: '提升防御', region: '璃月',
      description_zh: '外观精美的点心。', effect: '防御力提升。', source: '烹饪获得',
      recipe_source: '璃月声望', recipe_price: '2500', special_char: '北斗', specialty: '特殊效果',
      image: 'lotus.png',
    },
    activeKind: 'tasty',
    activeVariant: { name_zh: '美味的莲花酥', description_zh: '更美味。', effect: '防御力大幅提升。', image: 'lotus-tasty.png' },
    variantByKind: {
      weird: { name_zh: '奇怪的莲花酥', description_zh: '不太美味。' },
      normal: { name_zh: '莲花酥', description_zh: '外观精美。' },
      tasty: { name_zh: '美味的莲花酥', description_zh: '更美味。' },
    },
    materials: [{ material_name: '面粉', material_type: 'cooking', quantity: '3' }],
    specialCharInfo: { name_zh: '北斗' },
    dishRelations: { prototype: null, derivatives: [] },
  })
  assert.equal(spec.subtitle.includes('美味的'), true)
  assert.ok(spec.sections.some(s => s.title === '三种形态' && s.items.length === 3))
  assert.ok(spec.sections.some(s => s.title === '烹饪材料'))
  assertModel(spec)
})

// ── 书籍 ──
test('书籍：正文勾选生效且超长截断', () => {
  const book = {
    name_zh: '野猪公主', rarity: 4, genre: '寓言童话', country: '蒙德', version: '1.0、2.6',
    description_zh: '一本童话书。', author: '佚名', source: '蒙德城购买', source_type: 'NPC购买',
    volume_count: 2, illustrated: 1, image: 'book.png',
  }
  const volumes = [
    { volume_no: 1, title_zh: '卷一', content: '很久很久以前。'.repeat(1000), description_zh: '第一卷' },
    { volume_no: 2, title_zh: '卷二', content: '公主与野猪。'.repeat(1000), description_zh: '第二卷' },
  ]
  const without = buildBookShareSpec({ book, volumes, includeContent: false })
  const withContent = buildBookShareSpec({ book, volumes, includeContent: true })
  assert.ok(!without.sections.some(s => s.text && s.text.includes('很久很久以前')))
  assert.ok(withContent.sections.some(s => s.title === '卷一' && s.text.includes('很久很久以前')))
  assert.ok(withContent.footnote.includes('正文'))
  const huge = buildBookShareSpec({
    book: { ...book, name_zh: '超长书' },
    volumes: [{ volume_no: 1, title_zh: '卷一', content: '字'.repeat(50000) }],
    includeContent: true,
  })
  const body = huge.sections.find(s => s.title === '卷一').text
  assert.ok(body.length <= 4201, `单卷正文应截断到 4200 字上下，实际 ${body.length}`)
  assert.ok(huge.footnote.includes('截断'))
  assertModel(withContent)
})

// ── 祈愿 ──
test('祈愿：多个卡池与星级排序', () => {
  const spec = buildWishShareSpec({
    wish: {
      id: 1, version: '5.0', phase: 1, banner_type: 'character-event',
      start_date: '2024-08-28', end_date: '2024-09-17', description_zh: '新版本活动祈愿。',
    },
    banners: [
      { id: 11, wish_id: 1, name_zh: '「燔天之时」', banner_image: '["b1.png"]' },
      { id: 12, wish_id: 1, name_zh: '「神铸赋形」', banner_image: '["b2.png"]' },
    ],
    bannerItems: [
      { id: 1, banner_id: 11, item_type: 'character', item_id: 101, rarity: 4, sort_order: 2 },
      { id: 2, banner_id: 11, item_type: 'character', item_id: 100, rarity: 5, sort_order: 1 },
      { id: 3, banner_id: 12, item_type: 'weapon', item_id: 201, rarity: 5, sort_order: 1 },
    ],
    charMap: {
      100: { name_zh: '玛拉妮', rarity: 5, card_art: 'malani.png' },
      101: { name_zh: '卡齐娜', rarity: 4, card_art: 'kachina.png' },
    },
    weaponMap: { 201: { name_zh: '冲浪时光', rarity: 5, image: 'weapon.png' } },
  })
  assert.equal(spec.title, '5.0 · 第1期')
  assert.equal(spec.sections.filter(s => s.kind === 'grid').length, 2)
  assert.ok(spec.sections.some(s => s.kind === 'gallery'))
  assert.ok(spec.sections[0].items[0].title.includes('玛拉妮'))
  assert.ok(spec.sections[0].items[0].files[0] === 'malani.png')
  assert.equal(new Set(spec.chips.map(c => (typeof c === 'string' ? c : c.text))).size, spec.chips.length)
  assertModel(spec)
})

// ── 挑战 ──
test('挑战：深境螺旋 / 剧诗 / 幽境危战三种类型', () => {
  const spiral = buildChallengeShareSpec({
    challenge: {
      id: 1, type: 'spiral_abyss', version: '5.0', name_zh: '', start_date: '2024-08-16',
      end_date: '2024-09-16', moon_blessing: '渊月祝福文本', upper_buff: '上半', lower_buff: '下半',
    },
    childData: [
      { chamber_number: 1, half: 1, enemies_data: '["遗迹守卫","丘丘人"]' },
      { chamber_number: 1, half: 2, enemies_data: '["深渊法师"]' },
    ],
    enemyIndex: buildEnemyIndex([
      { id: 'ruin', name_zh: '遗迹守卫', icon: 'UI_MonsterIcon_RuinGuard', is_variant: 0 },
      { id: 'mage', name_zh: '深渊法师', icon: 'UI_MonsterIcon_AbyssMage', is_variant: 0 },
    ]),
    elemMap: {},
  })
  assert.ok(spiral.sections.some(s => s.title === '第 1 间' && s.items.some(i => i.title.includes('遗迹守卫') && i.meta.includes('Lv.95') && i.image === 'UI_MonsterIcon_RuinGuard.webp')))
  assertModel(spiral)

  const theater = buildChallengeShareSpec({
    challenge: { id: 2, type: 'imaginarium_theater', version: '5.1', start_date: '2024-10-01', end_date: '2024-11-01' },
    childData: {
      recommended_elements: '[1,2]', opening_characters: '[10,11]', special_guests: '[12]',
      enemy_config: '{"round3":["丘丘人"],"round6":[],"round8":[],"round10":[],"card1":[],"card2":[]}',
    },
    charMap: { 10: { name_zh: '迪卢克', card_art: 'diluc.png' }, 11: { name_zh: '行秋', card_art: 'xingqiu.png' }, 12: { name_zh: '纳西妲', card_art: 'nahida.png' } },
    elemMap: { 1: { name_zh: '火' }, 2: { name_zh: '水' } },
  })
  assert.ok(theater.sections.some(s => s.title === '开幕角色' && s.items.some(i => i.text === '迪卢克' && i.icon === 'diluc.png')))
  assert.ok(theater.chips.some(c => (typeof c === 'string' ? c : c.text) === '推荐元素 火、水'))
  assertModel(theater)

  const perilous = buildChallengeShareSpec({
    challenge: { id: 3, type: 'perilous_trail', version: '5.2', name_zh: '幽境危战', start_date: '2024-11-20', end_date: '2024-12-31' },
    childData: [
      {
        id: 1, difficulty: 'desperate', boss_index: 1, boss_name: '历经百战的凛狼·韧魂',
        boss_image: 'wolf.png', boss_level: 100, boss_hp: '216.7%', resistances: '{"base":10,"6":70}',
        advantages: '抗打断能力较强；{1}元素伤害较高', disadvantages: '受到{6}元素伤害时易被冻结',
        details: '[b]技能[/b]：扑击', hidden_info: '',
      },
    ],
    elemMap: { 1: { name_zh: '火' }, 6: { name_zh: '冰' } },
  })
  assert.equal(perilous.hero.files[0], 'wolf.png')
  assert.ok(perilous.hero.collage.length >= 1)
  assert.ok(!perilous.sections.some(s => s.title === '无畏'))
  const boss = perilous.sections.find(s => s.title === '绝境').items[0]
  assert.ok(boss.meta.includes('Lv.100'))
  assert.ok(boss.text.includes('【火】元素'))
  assertModel(perilous)
})

test('挑战：幽境 N6 缺立绘时回退到敌情图标', () => {
  const enemyIndex = buildEnemyIndex([
    { id: 'e1', name_zh: '浪涛锚定者', icon: 'UI_MonsterIcon_Volkodlak_Whale', is_variant: 0 },
  ])
  const spec = buildChallengeShareSpec({
    challenge: { id: 4, type: 'perilous_trail', version: '7.2', name_zh: '鲸波之役', start_date: '2026-11-18', end_date: '2026-12-22' },
    childData: [
      { id: 41, difficulty: 'desperate', boss_index: 1, boss_name: '[color=#ef4444][b]浪涛锚定者·狂飙突噬[/b][/color]', boss_image: '', boss_level: 110, boss_hp: '33517377' },
    ],
    enemyIndex,
    elemMap: {},
  })
  const boss = spec.sections.find(s => s.title === '绝境').items[0]
  assert.equal(boss.image, 'UI_MonsterIcon_Volkodlak_Whale.webp')
  assert.deepEqual(boss.files, ['UI_MonsterIcon_Volkodlak_Whale.webp'])
  assert.equal(spec.hero.files[0], 'UI_MonsterIcon_Volkodlak_Whale.webp')
  assertModel(spec)
})

// ── 数据 ──
test('数据：Markdown 标题拆 section、表格与图片', () => {
  const spec = buildGameDataShareSpec({
    row: {
      id: 1, category: 'damage_formula', title_zh: '蒸发反应', content: '# 蒸发\n\n火 + 水 = 1.5 倍。\n\n## 注意\n\n顺序影响倍率。',
      tags: '["反应","增幅"]', images: '["a.png","b.png"]',
      tables: '[{"title":"倍率","headers":["类型","倍率"],"rows":[["火打水",1.5],["水打火",2]]}]',
      updated_at: '2025-09-30 12:00:00', created_at: '2025-09-01 08:00:00',
    },
  })
  assert.equal(spec.title, '蒸发反应')
  assert.ok(spec.sections.some(s => s.title === '蒸发' && s.kind === 'text'))
  assert.ok(spec.sections.some(s => s.title === '注意'))
  assert.ok(spec.sections.some(s => s.kind === 'table' && s.table.rows.length === 2))
  assert.ok(spec.sections.some(s => s.kind === 'gallery' && s.files.length === 2))
  assertModel(spec)
})

test('注册表：九个板块都有 builder', () => {
  const keys = Object.keys(SHARE_SPEC_BUILDERS)
  assert.deepEqual(keys.sort(), ['artifact', 'book', 'challenge', 'character', 'data', 'food', 'material', 'weapon', 'wish'])
})

console.log(`\n分享卡 spec 测试全部通过（${passed} 项）`)
