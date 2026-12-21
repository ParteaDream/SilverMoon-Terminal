// 敌情档案纯解析层单测：分类、详情、挑战出场、地图标点与未匹配补录。
// 只跑 electron/enemy-crawl.cjs，不联网、不启动 Electron。
const assert = require('node:assert/strict')
const crawl = require('../electron/enemy-crawl.cjs')

let passed = 0
function test(name, fn) {
  try { fn(); passed++; console.log(`  ✓ ${name}`) }
  catch (e) { console.error(`  ✗ ${name}\n${e.stack}`); process.exitCode = 1 }
}

const index = {
  Kingdoms: [
    { _id: 10, label: '地方传奇', slabel: 'Local Legends' },
    { _id: 12, label: '历经百战', slabel: 'Battle Hardened' },
    { _id: 63, label: '异种魔兽·7.0+', slabel: 'Beasts' },
  ],
  KingdomMons: {
    10: [{ Name: '地方传奇', Monsters: [9001] }],
    12: [{ Name: '', Monsters: [9003] }],
    63: [{ Name: '异种魔兽', Monsters: [9002] }],
  },
  Templates: {
    9001: { _id: 9001, Name: '测试勇士', Color: 'Fire', HP: 1.2, HPCurve: 2, Icon: 'Icon_Test' },
    9002: { _id: 9002, Name: '测试魔兽', Color: 'Grass', HP: 2.4, HPCurve: 1, Icon: 'Icon_Beast' },
    9003: { _id: 9003, Name: '历经百战的测试勇士', Color: 'Fire', HP: 10, HPCurve: 2, Icon: 'Icon_Test' },
  },
}

const details = {
  9001: {
    Main: {
      Name: "<color style='color:var(--alioth-gi-element-fire);'>测试</color>勇士", Title: ['地方传奇', '测试用'], Desc: '一个用于单测的敌人。',
      Color: 'Fire', HP: 1.2, HPCurve: 2, ATK: 0.8, ATKCurve: 3,
      RESBase: { Phys: 0.2, Fire: 0.7, Water: 0.1 },
      RESState: [{ State: '护盾', All: -0.2, Fire: -0.5 }],
      Immune: ['Fire'],
      Icon: 'Icon_Test',
      Tutorial: [{ I: ['Tut_01'], D: '不要站在火里。' }],
      Guide: { ID: '1', Content: [{ Title: '烈焰护盾', DescList: ['护盾存在时@火抗提升#。'] }] },
      Summon: [{ ID: 1, Count: 2, Icon: 'Icon_Summon', HP: 0.2, HPCurve: 1 }],
    },
  },
  9002: { Main: { Name: '测试魔兽', Title: [], Desc: '', Color: 'Grass', HP: 2.4, HPCurve: 1, RESBase: {} } },
  9003: { Main: { Name: '历经百战的测试勇士', Title: [], Desc: '', Color: 'Fire', HP: 10, HPCurve: 2, RESBase: {} } },
}

const phaseIndexes = {
  abyss: { Phases: [{ _id: '60', Ver: '7.2', Time: '2025/01/01 - 2025/02/01' }] },
  theater: { Phases: [{ _id: 't1', Ver: '7.2', Time: '2025/01/01 - 2025/02/01' }] },
  stygian: { Phases: [] },
}
const phaseData = {
  abyss: {
    60: {
      Floors: [{ Index: 12, Chambers: [{ Index: 1, Half: 1, Level: 95, Waves: [{ Wave: '第 1 波', Monsters: [{ ID: 9001, HP: 123456, Num: 2, Shield: { HP: 999 } }] }] }] }],
      Monsters: { 9001: { Name: '测试勇士' } },
    },
  },
  theater: {
    t1: { Boss: [{ Time: '', Monsters: [{ ID: 9003, HP: 5000, Icon: 'Icon_Test' }] }] },
  },
  stygian: {},
}

const placements = [
  {
    placement_id: 'p-1', map_id: 'teyvat', map_name: '提瓦特v7.2', world_x: 100, world_y: -20,
    name_zh: '测试勇士', image_filename: 'Icon_Test.webp',
    special_function: JSON.stringify({
      type: 'tooltip',
      tooltip: {
        title: '「测试勇士」',
        body: '地方传奇\n• 阶段1：击败它；\n• 阶段2：无伤击败它；\n世界8（93级）：100.00w\n世界9（103级）：200.00W\n全抗正常；护盾期间火抗提升。',
      },
    }),
  },
  {
    placement_id: 'p-2', map_id: 'teyvat', map_name: '提瓦特v7.2', world_x: 10, world_y: 20,
    name_zh: '未收录的幻影', image_filename: 'Ghost.png',
    special_function: JSON.stringify({ type: 'tooltip', tooltip: { title: '未收录的幻影', body: '世界 Boss\n世界8（93级）：50.00w\n物理抗性为负。' } }),
  },
]

const challenges = [{ id: 42, type: 'spiral_abyss', version: '7.2' }]

test('normName 去掉书名号/间隔号并小写', () => {
  assert.equal(crawl.normName('「测试 • 勇士」'), '测试勇士')
})

test('分类优先级与 61/62/63 归并', () => {
  const map = crawl.buildCategoryMap(index)
  assert.deepEqual(map.get('9001'), { category: '地方传奇', subgroup: '地方传奇' })
  assert.deepEqual(map.get('9002'), { category: '异种魔兽', subgroup: '异种魔兽' })
  assert.deepEqual(map.get('9003'), { category: '地方传奇', subgroup: '历经百战' })
})

test('parseDetail 保留抗性、免疫、机制与攻略', () => {
  const mon = crawl.parseDetail('9001', details[9001], index.Templates[9001], { category: '地方传奇', subgroup: '地方传奇' })
  assert.equal(mon.name_zh, '测试勇士')
  assert.equal(mon.element, 'Fire')
  assert.deepEqual(mon.immune, ['fire'])
  assert.ok(mon.res_base.some(r => r.key === 'fire' && r.value === 0.7))
  assert.equal(mon.guide.sections[0].title, '烈焰护盾')
  assert.ok(mon.guide.sections[0].lines[0].includes('火抗提升'))
  assert.equal(mon.tutorial[0].text, '不要站在火里。')
  assert.equal(mon.image_url.includes('Icon_Test'), true)
})

test('buildArchive 生成主档案、挑战出场、地图标点与未匹配补录', () => {
  const a = crawl.buildArchive({ index, details, phaseIndexes, phaseData, placements, challenges, generatedAt: 'test' })
  assert.equal(a.monsters.length, 4)
  assert.equal(a.appearances.length, 2)
  assert.equal(a.locations.length, 2)
  assert.equal(a.appearances[0].challenge_id, 42)
  assert.equal(a.appearances[0].hp, '123,456')
  assert.equal(a.appearances[0].note, '×2 护盾 {\"HP\":999}')
  assert.equal(a.appearances[0].variant.num, 2)
  assert.equal(a.appearances[0].variant.shield.HP, 999)
  assert.equal(a.locations[0].kind, 'local_legend')
  assert.equal(a.locations[0].world_hp.length, 2)
  assert.ok(a.locations[0].res_note.includes('火抗'))
  assert.equal(a.locations[0].achievements.length, 2)
  const ghost = a.monsters.find(m => m.id === 'map:未收录的幻影')
  assert.ok(ghost)
  assert.equal(ghost.category, '其他')
  const hero = a.monsters.find(m => m.id === '9001')
  assert.equal(hero.map_kind, 'local_legend')
  // 「历经百战」按图标回挂到同图标的本地传奇，出场记录并过去
  const hardened = a.monsters.find(m => m.id === '9003')
  assert.equal(hardened.is_variant, 1)
  assert.equal(hardened.base_id, '9001')
  const theaterApp = a.appearances.find(x => x.mode === 'imaginarium_theater')
  assert.equal(theaterApp.enemy_id, '9001')
  assert.equal(theaterApp.variant_of, '9003')
  assert.equal(theaterApp.enemy_name, '测试勇士')
})

test('fmtHp 千分位', () => {
  assert.equal(crawl.fmtHp(1234567), '1,234,567')
  assert.equal(crawl.fmtHp(0), '0')
})

test('同版本两期深渊按起止日期匹配，日期对不上不猜', () => {
  const challenges = [
    { id: 91, type: 'spiral_abyss', version: '7.3', start_date: '2026-12-16', end_date: '2027-01-16' },
    { id: 92, type: 'spiral_abyss', version: '7.3', start_date: '2027-01-16', end_date: '2027-02-16' },
    { id: 87, type: 'imaginarium_theater', version: '7.2', start_date: '2026-12-01', end_date: '2027-01-01' },
  ]
  const match = crawl.buildChallengeMatcher(challenges)
  assert.equal(match('spiral_abyss', '7.3', '2026/12/16 - 2027/01/16'), 91)
  assert.equal(match('spiral_abyss', '7.3', '2027/01/16 - 2027/02/16'), 92)
  // 同版本多期且日期不在任何一期区间内：宁可不挂，也不把血量算到别的期
  assert.equal(match('spiral_abyss', '7.3', '2027/02/16 - 2027/03/16'), null)
  // 剧诗期次 Time 是月份，保持按版本匹配
  assert.equal(match('imaginarium_theater', '7.2', '2026/12'), 87)
})

test('linkMapGroups 把组合标点分给成员，并清理无属性的地图占位档案', () => {
  const synthetic = { id: 'map:测试寻岳府君', source: 'map', name_zh: '「测试寻岳府君」', category: '世界Boss', is_variant: 0 }
  const a = { id: '9301', source: 'alioth', name_zh: '测试巡岳府君·甲', category: '地方传奇', is_variant: 0 }
  const b = { id: '9302', source: 'alioth', name_zh: '测试巡岳府君·乙', category: '地方传奇', is_variant: 0 }
  const group = { id: '9400', source: 'alioth', name_zh: '喧闹测试', category: '地方传奇', is_variant: 0 }
  const m1 = { id: '9401', source: 'alioth', name_zh: '喧闹测试·甲', category: '地方传奇', is_variant: 0 }
  const monsters = [synthetic, a, b, group, m1]
  const locations = [
    { enemy_id: 'map:测试寻岳府君', placement_id: 'p1', kind: 'world_boss' },
    { enemy_id: '9400', placement_id: 'p2', kind: 'local_legend' },
  ]
  const r = crawl.linkMapGroups(monsters, locations)
  assert.equal(r.removed, 1)
  assert.equal(r.added, 3)
  assert.ok(!monsters.some(m => m.id === 'map:测试寻岳府君'))
  const ids = new Set(monsters.map(m => m.id))
  assert.ok(!locations.some(l => !ids.has(l.enemy_id)))
  for (const id of ['9301', '9302', '9401']) {
    assert.equal(locations.filter(l => l.enemy_id === id).length, 1, id)
  }
  assert.equal(locations.find(l => l.enemy_id === '9301').kind, 'local_legend')

  // 地图名是 title（守望者·堕天）或「A和B」组合名时，也要挂到真实档案
  const watcherMap = { id: 'map:守望者-堕天', source: 'map', name_zh: '守望者·堕天', category: '世界Boss', is_variant: 0 }
  const watcher = { id: '41111', source: 'alioth', name_zh: '开眼者', title: '守望者·堕天 / 世界望楼之守望', category: '自律机关', is_variant: 0 }
  const twinsMap = { id: 'map:战羊和铁爪', source: 'map', name_zh: '战羊和铁爪', category: '世界Boss', is_variant: 0 }
  const goat = { id: '28022801', source: 'alioth', name_zh: '「战羊」', category: '地方传奇', is_variant: 0 }
  const claw = { id: '28031001', source: 'alioth', name_zh: '「铁爪」', category: '地方传奇', is_variant: 0 }
  const ms2 = [watcherMap, watcher, twinsMap, goat, claw]
  const ls2 = [
    { enemy_id: 'map:守望者-堕天', placement_id: 'p3', kind: 'world_boss' },
    { enemy_id: 'map:战羊和铁爪', placement_id: 'p4', kind: 'local_legend' },
  ]
  const r2 = crawl.linkMapGroups(ms2, ls2)
  assert.equal(r2.removed, 2)
  assert.ok(!ms2.some(m => String(m.id).startsWith('map:')))
  assert.equal(ls2.filter(l => l.enemy_id === '41111' && l.placement_id === 'p3').length, 1)
  assert.equal(ls2.filter(l => l.enemy_id === '28022801' && l.placement_id === 'p4').length, 1)
  assert.equal(ls2.filter(l => l.enemy_id === '28031001' && l.placement_id === 'p4').length, 1)
  assert.equal(ls2.find(l => l.enemy_id === '28022801').kind, 'local_legend')

  const pureMap = { id: 'map:纯水精灵', source: 'map', name_zh: '纯水精灵', category: '世界Boss', is_variant: 0, sort_order: 9 }
  const ms3 = [pureMap]
  const ls3 = [{ enemy_id: 'map:纯水精灵', placement_id: 'p5', kind: 'world_boss' }]
  assert.equal(crawl.applyNanokaSupplements(ms3, ls3), 1)
  assert.equal(ms3[0].id, '20050101')
  assert.equal(ms3[0].source, 'nanoka')
  assert.equal(ms3[0].hp, 135.84)
  assert.equal(ms3[0].hp_curve, 1)
  assert.equal(ls3[0].enemy_id, '20050101')
})

console.log(`\n${passed} 项检查通过`)
