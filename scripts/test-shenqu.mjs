// ═════════════════════════════════════════════════════════════════
// test-shenqu.mjs — 「神区话鉴」纯逻辑回归测试
// 运行：npm run test:shenqu
// 覆盖：范围（整板块/逐件/排除）、排行板归一化与移动、幽境怪物去重、
//       外观解析、封面快照、目录构建、拖拽落点。
// ═════════════════════════════════════════════════════════════════
import assert from 'node:assert/strict'
import {
  SECTION_IDS, TIERS, GAPS, CONTAINER_SEQUENCE,
  createDefaultScope, normalizeScope, toggleScopeSection, toggleScopeItem,
  sectionSelectionState, selectedKeysForSection, resolveScopeItems, resolveScopeKeys,
  createEmptyBoard, normalizeBoard, countBoardItems, findBoardLocation,
  moveBoardItem, addBoardItem, removeBoardItem, reconcileBoard,
  stripGameMarkup, bossBaseName, dedupePerilousBosses,
  resolveItemImage, normalizeAppearance, normalizeArchiveData, buildCover,
  computeInsertionIndex, flowAxis, nextContainerId,
} from '../src/utils/shenqu.mjs'
import {
  buildCharacterItems, buildWeaponItems, buildArtifactItems, buildMaterialItems,
  buildCustomItems, buildCatalog, replaceCatalogSection,
} from '../src/utils/shenquCatalog.mjs'

let passed = 0
let failed = 0
function check(name, fn) {
  try {
    fn()
    passed++
    console.log(`  ✓ ${name}`)
  } catch (e) {
    failed++
    console.error(`  ✗ ${name}\n    ${e.message}`)
  }
}

console.log('shenqu: 基础结构')
check('五档与四个之间区按红→绿顺序交错', () => {
  assert.deepEqual(CONTAINER_SEQUENCE, [
    'hang', 'hang-top', 'top', 'top-human', 'human', 'human-npc', 'npc', 'npc-la', 'la',
  ])
  assert.equal(TIERS.length, 5)
  assert.equal(GAPS.length, 4)
  assert.equal(nextContainerId('hang', 1), 'hang-top')
  assert.equal(nextContainerId('la', 1), null)
})

console.log('shenqu: 可选范围')
const catalog = buildCatalog({
  characters: [
    { key: 'char:1', section: 'characters', name: '甲' },
    { key: 'char:1', section: 'characters', name: '重复' },
    { key: 'char:2', section: 'characters', name: '乙' },
  ],
  weapons: [
    { key: 'weapon:1', section: 'weapons', name: '剑' },
    { key: 'weapon:2', section: 'weapons', name: '弓' },
  ],
  artifacts: [],
  materials: [],
  books: [],
  foods: [],
  perilous: [],
  data: [],
  websites: [],
  custom: [{ key: 'custom:a', section: 'custom', name: '自定义' }],
})
check('默认范围只勾角色', () => {
  const scope = createDefaultScope()
  assert.equal(scope.sections.characters, true)
  assert.equal(scope.sections.weapons, false)
  assert.deepEqual(resolveScopeKeys(scope, catalog), ['char:1', 'char:2'])
})
check('关掉角色、手动勾两个板块的物品', () => {
  let scope = normalizeScope({ sections: { characters: true } })
  scope = toggleScopeSection(scope, 'characters', false)
  scope = toggleScopeItem(scope, 'char:2')
  scope = toggleScopeItem(scope, 'weapon:1')
  scope = toggleScopeItem(scope, 'custom:a')
  assert.deepEqual(resolveScopeKeys(scope, catalog), ['char:2', 'weapon:1', 'custom:a'])
  assert.equal(sectionSelectionState(scope, 'characters', ['char:1', 'char:2']), 'some')
  assert.equal(sectionSelectionState(scope, 'weapons', ['weapon:1', 'weapon:2']), 'some')
  assert.equal(sectionSelectionState(scope, 'books', []), 'none')
})
check('整板块开着时逐件排除', () => {
  let scope = createDefaultScope()
  scope = toggleScopeItem(scope, 'char:1')
  assert.equal(sectionSelectionState(scope, 'characters', ['char:1', 'char:2']), 'some')
  assert.deepEqual(selectedKeysForSection(scope, 'characters', ['char:1', 'char:2']), ['char:2'])
  scope = toggleScopeItem(scope, 'char:1')
  assert.equal(sectionSelectionState(scope, 'characters', ['char:1', 'char:2']), 'all')
})
check('整板块开关重置逐件状态', () => {
  let scope = createDefaultScope()
  scope = toggleScopeItem(scope, 'char:1') // excluded
  scope = toggleScopeSection(scope, 'characters', false)
  scope = toggleScopeSection(scope, 'characters', true)
  assert.deepEqual(resolveScopeKeys(scope, catalog), ['char:1', 'char:2'])
  assert.deepEqual(scope.excluded, [])
})
check('归一化清理未知 key / 重复 / 同时出现在 items/excluded', () => {
  const scope = normalizeScope({
    sections: { characters: true, weapons: false },
    items: ['char:1', 'weapon:1', 'weapon:1', 'bogus:1', 42],
    excluded: ['weapon:2', 'char:1', 'char:1'],
  })
  assert.deepEqual(scope.items, ['weapon:1'])
  assert.deepEqual(scope.excluded, ['char:1'])
})

console.log('shenqu: 排行板')
check('归一化去重并保持容器顺序', () => {
  const board = normalizeBoard({
    la: ['a', 'b'],
    hang: ['b', 'c'],
    unknown: ['x'],
  })
  assert.deepEqual(board.hang, ['b', 'c'])
  assert.deepEqual(board.la, ['a'])
  assert.equal(countBoardItems(board), 3)
  assert.deepEqual(findBoardLocation(board, 'a'), { container: 'la', index: 0 })
})
check('移动物品到队尾不受 off-by-one 影响', () => {
  let board = createEmptyBoard()
  board = addBoardItem(board, 'a', 'hang', 0)
  board = addBoardItem(board, 'b', 'hang', 1)
  board = addBoardItem(board, 'c', 'hang', 2)
  const moved = moveBoardItem(board, 'a', 'hang', 3)
  assert.deepEqual(moved.hang, ['b', 'c', 'a'])
})
check('移动物品到同位置不变', () => {
  let board = createEmptyBoard()
  board = addBoardItem(board, 'a', 'hang', 0)
  board = addBoardItem(board, 'b', 'hang', 1)
  assert.deepEqual(moveBoardItem(board, 'b', 'hang', 1).hang, ['a', 'b'])
  assert.deepEqual(moveBoardItem(board, 'a', 'hang', 0).hang, ['a', 'b'])
})
check('跨容器移动 / 档间区', () => {
  let board = createEmptyBoard()
  board = addBoardItem(board, 'a', 'hang', 0)
  board = moveBoardItem(board, 'a', 'hang-top', 0)
  assert.deepEqual(board.hang, [])
  assert.deepEqual(board['hang-top'], ['a'])
  board = moveBoardItem(board, 'a', 'la', 0)
  assert.deepEqual(board.la, ['a'])
})
check('加入已存在的物品不会重复（而是移动）', () => {
  let board = createEmptyBoard()
  board = addBoardItem(board, 'a', 'hang', 0)
  board = addBoardItem(board, 'a', 'la', 0)
  assert.deepEqual(board.hang, [])
  assert.deepEqual(board.la, ['a'])
  assert.equal(countBoardItems(board), 1)
})
check('reconcileBoard 移出不在范围里的物品', () => {
  let board = createEmptyBoard()
  board = addBoardItem(board, 'a', 'hang', 0)
  board = addBoardItem(board, 'b', 'top', 0)
  const { board: next, removed } = reconcileBoard(board, new Set(['b']))
  assert.equal(removed, 1)
  assert.deepEqual(next.hang, [])
  assert.deepEqual(next.top, ['b'])
})
check('removeBoardItem 只移除一件', () => {
  let board = createEmptyBoard()
  board = addBoardItem(board, 'a', 'hang', 0)
  board = addBoardItem(board, 'b', 'hang', 1)
  assert.deepEqual(removeBoardItem(board, 'a').hang, ['b'])
})

console.log('shenqu: 幽境危战')
check('去色标 / 取本体名', () => {
  assert.equal(stripGameMarkup('[color=#ef4444][b]水形幻人·强浪[/b][/color]'), '水形幻人·强浪')
  assert.equal(bossBaseName('[color=#ef4444][b]水形幻人·强浪[/b][/color]'), '水形幻人')
  assert.equal(bossBaseName('历经百战的凛狼·极寒冰魄'), '历经百战的凛狼')
  assert.equal(bossBaseName('无后缀怪物'), '无后缀怪物')
})
check('三种难度去重，默认 N5 头像 + N6 立绘', () => {
  const items = dedupePerilousBosses([
    { difficulty: 'treacherous', boss_name: '水形幻人·强浪', boss_image: 'N4.webp' },
    { difficulty: 'fearless', boss_name: '水形幻人·极旋湍流', boss_image: 'N5.webp' },
    { difficulty: 'desperate', boss_name: '[color=#ef4444]水形幻人·极旋湍流[/color]', boss_image: 'N6.png' },
    { difficulty: 'treacherous', boss_name: '开眼者·蔑视', boss_image: 'eyeN4.webp' },
    { difficulty: 'fearless', boss_name: '开眼者·傲然睥睨', boss_image: 'eyeN5.webp' },
    { difficulty: 'desperate', boss_name: '开眼者·傲然睥睨', boss_image: 'eyeN6.png' },
  ])
  assert.equal(items.length, 2)
  assert.equal(items[0].name, '水形幻人')
  assert.equal(items[0].image, 'N5.webp')
  assert.equal(items[0].splashImage, 'N6.png')
  assert.equal(items[0].variants[0].id, 'splash')
  assert.equal(items[1].name, '开眼者')
})

console.log('shenqu: 目录构建')
const charItems = buildCharacterItems([
  {
    id: 1, name_zh: '神里绫华', rarity: 5, card_art: 'card.webp', splash_art: 'splash.webp',
    active_outfit_id: 2,
  },
], [
  { id: 1, character_id: 1, name_zh: '莹辉流华', image: '', avatar_image: '', is_default: 1 },
  { id: 2, character_id: 1, name_zh: '花时来信', image: 'costume.webp', avatar_image: 'avatar2.webp', is_default: 0 },
])
check('角色默认用活动时装头像，菜单含时装与立绘', () => {
  const c = charItems[0]
  assert.equal(c.image, 'avatar2.webp')
  assert.equal(c.splashImage, 'splash.webp')
  assert.equal(c.variants.length, 2)
  assert.equal(c.variants.find(v => v.id === 1).image, 'card.webp')
})
const weaponItems = buildWeaponItems([
  { id: 1, name_zh: '雾切之回光', rarity: 5, image: 'icon.webp', simple_art: 'equip.webp', category: '武器' },
])
check('武器装备图 / 武器图两种图片', () => {
  assert.equal(weaponItems[0].image, 'equip.webp')
  assert.equal(weaponItems[0].altImage, 'icon.webp')
})
const artifactItems = buildArtifactItems([
  { id: 1, name_zh: '冰风迷途的勇士', max_rarity: 5, image: 'set.png', flower_image: 'flower.png', circlet_image: 'circlet.png' },
  { id: 2, name_zh: '祭火之人', max_rarity: 4, image: null, flower_image: null, circlet_image: 'circlet2.png' },
])
check('圣遗物默认生之花，没有生之花用理之冠', () => {
  assert.equal(artifactItems[0].image, 'flower.png')
  assert.equal(artifactItems[0].altImage, 'circlet.png')
  assert.equal(artifactItems[1].image, 'circlet2.png')
  assert.equal(artifactItems[1].altImage, null)
  assert.equal(artifactItems[1].defaultVariantLabel, '理之冠')
})
check('自定义物品图片来源为 user', () => {
  const items = buildCustomItems([{ id: 'c1', name: '提瓦特煎蛋', image: 'egg.png' }])
  assert.equal(items[0].key, 'custom:c1')
  assert.equal(items[0].imageKind, 'user')
})
check('replaceCatalogSection 用新自定义列表重建 byKey', () => {
  const base = buildCatalog({
    characters: [{ key: 'char:1', section: 'characters', name: '甲' }],
    custom: [{ key: 'custom:old', section: 'custom', name: '旧' }],
  })
  const next = replaceCatalogSection(base, 'custom', buildCustomItems([
    { id: 'new', name: '新', image: 'new.png' },
  ]))
  assert.equal(next.byKey.has('custom:old'), false)
  assert.equal(next.byKey.get('custom:new').name, '新')
  assert.equal(next.sections.custom.length, 1)
  assert.equal(next.byKey.has('char:1'), true)
})

console.log('shenqu: 外观解析')
check('角色时装 / 立绘', () => {
  const c = charItems[0]
  assert.equal(resolveItemImage(c, null, 'equip').file, 'avatar2.webp')
  assert.equal(resolveItemImage(c, { type: 'outfit', outfitId: 1 }, 'equip').file, 'card.webp')
  assert.equal(resolveItemImage(c, { type: 'splash' }, 'equip').file, 'splash.webp')
})
check('武器全局装备图 / 武器图', () => {
  const w = weaponItems[0]
  assert.equal(resolveItemImage(w, null, 'equip').file, 'equip.webp')
  assert.equal(resolveItemImage(w, null, 'icon').file, 'icon.webp')
})
check('圣遗物生之花 / 理之冠', () => {
  const a = artifactItems[0]
  assert.equal(resolveItemImage(a, null, 'equip').file, 'flower.png')
  assert.equal(resolveItemImage(a, { type: 'circlet' }, 'equip').file, 'circlet.png')
})
check('幽境怪物头像 / N6 立绘', () => {
  const m = dedupePerilousBosses([
    { difficulty: 'fearless', boss_name: '水形幻人·强浪', boss_image: 'N5.webp' },
    { difficulty: 'desperate', boss_name: '水形幻人·强浪', boss_image: 'N6.png' },
  ])[0]
  assert.equal(resolveItemImage(m, null, 'equip').file, 'N5.webp')
  assert.equal(resolveItemImage(m, { type: 'splash' }, 'equip').file, 'N6.png')
})
check('normalizeAppearance 丢弃无效项', () => {
  const a = normalizeAppearance({
    'char:1': { type: 'outfit', outfitId: 2 },
    'char:2': { type: 'splash' },
    'char:3': { type: 'nope' },
    'char:4': { type: 'outfit' },
  })
  assert.deepEqual(Object.keys(a), ['char:1', 'char:2'])
})

console.log('shenqu: 存档与封面')
check('normalizeArchiveData 补全默认值', () => {
  const d = normalizeArchiveData(null)
  assert.equal(d.layout, 'vertical')
  assert.equal(d.weaponImageMode, 'equip')
  assert.equal(d.scope.sections.characters, true)
  assert.equal(countBoardItems(d.board), 0)
})
check('buildCover 每档最多 3 件，total 统计全部', () => {
  let board = createEmptyBoard()
  for (const key of ['char:1', 'char:2', 'char:3', 'char:4']) board = addBoardItem(board, key, 'hang', 99)
  const map = new Map([
    ['char:1', charItems[0]],
    ['char:2', charItems[0]],
    ['char:3', charItems[0]],
    ['char:4', charItems[0]],
  ])
  board = moveBoardItem(board, 'char:4', 'hang-top', 0)
  const cover = buildCover(board, map, {}, 'equip', 'vertical')
  assert.equal(cover.total, 4)
  assert.equal(cover.gapTotal, 1)
  assert.equal(cover.tiers.find(t => t.id === 'hang').count, 3)
  assert.equal(cover.tiers.find(t => t.id === 'hang').items.length, 3)
  assert.equal(cover.tiers.find(t => t.id === 'la').count, 0)
})

console.log('shenqu: 拖拽落点')
check('空容器落点为 0', () => {
  assert.equal(computeInsertionIndex([], 10, 10, 'x'), 0)
})
check('横向排列按 x 吸附到左右半边', () => {
  const rects = [
    { left: 0, top: 0, width: 80, height: 100 },
    { left: 100, top: 0, width: 80, height: 100 },
  ]
  assert.equal(computeInsertionIndex(rects, 10, 50, 'x'), 0)
  assert.equal(computeInsertionIndex(rects, 42, 50, 'x'), 1)
  assert.equal(computeInsertionIndex(rects, 150, 50, 'x'), 2)
})
check('纵向排列按 y 吸附到上下半边', () => {
  const rects = [
    { left: 0, top: 0, width: 100, height: 80 },
    { left: 0, top: 100, width: 100, height: 80 },
  ]
  assert.equal(computeInsertionIndex(rects, 50, 10, 'y'), 0)
  assert.equal(computeInsertionIndex(rects, 50, 45, 'y'), 1)
  assert.equal(computeInsertionIndex(rects, 50, 150, 'y'), 2)
})
check('flowAxis 与版式对应', () => {
  assert.equal(flowAxis('vertical'), 'x')
  assert.equal(flowAxis('horizontal'), 'y')
})

console.log('')
console.log(`结果：${passed} 通过，${failed} 失败`)
if (failed > 0) process.exitCode = 1
