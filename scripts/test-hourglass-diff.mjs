// 时之沙（基准库对比）差异算法的回归测试
// 运行：node scripts/test-hourglass-diff.mjs
//
// 覆盖两条真实需求路径：
//   1) 原有三类（角色 / 武器 / 圣遗物）的口径不能被改坏：
//      只比两库共有的 id、元数据字段不算差异、纯格式标记差异不算差异、
//      子表按位置配对并挂在 .skills[N] 这类前缀下；
//   2) 新增的第四类「幽境危战」要真的按数据配对：
//      只取 challenges 里 type='perilous_trail' 的期次、BOSS 子表按「难度 + 序号」排序后
//      位置配对（与行在数组里的顺序无关）、期次名带版本号、列表图取第一个有图的 BOSS。
//
// 断言只针对「用户能在界面上看到的东西」：差异条数、路径文本、名称、图片字段。
import assert from 'node:assert/strict'
import {
  compareDatabases, firstTabWithDiff, formatPath, stripFormatTags, TABLE_SPECS,
} from '../src/utils/hourglassDiff.mjs'

let passed = 0
function check(name, fn) {
  fn()
  passed++
  console.log(`  ✓ ${name}`)
}

/** 两份库共用的最小快照（表名 → 行数组），每个用例只改自己关心的那部分 */
function snapshot(over = {}) {
  return {
    characters: [], weapons: [], artifacts: [],
    character_talents: [], character_constellations: [],
    character_related_effects: [], character_outfits: [],
    challenges: [], perilous_trail_bosses: [],
    map_marker_placements: [], map_markers: [],
    ...over,
  }
}

/** 取某分类的条目（按 id） */
function itemOf(result, table, id) {
  return result[table].items.find(i => String(i.id) === String(id)) || null
}

/** 取某条目里匹配 path 片段的第一条差异 */
function diffLike(result, table, id, pathPart) {
  const item = itemOf(result, table, id)
  if (!item) return null
  return item.diffs.find(d => d.path.includes(pathPart)) || null
}

console.log('hourglassDiff:')

// ── 文本与路径 ──
check('stripFormatTags 只去白名单格式标记，数据型方括号原样保留', () => {
  assert.equal(stripFormatTags('[color=#ffd780]金色[/color]普通'), '金色普通')
  assert.equal(stripFormatTags('[note="抗性\\n{6} 70%"]名称[/note]'), '名称')
  // 精炼数值 / effect 引用属于数据，不能被当格式标记吃掉
  assert.equal(stripFormatTags('[52/65/78/91/104]'), '[52/65/78/91/104]')
  assert.equal(stripFormatTags('[effect:月华的余晖]'), '[effect:月华的余晖]')
})

check('formatPath 把字段与子表索引都翻成中文', () => {
  assert.equal(formatPath('.skills[0].skill_table.rows[2].values[1]'), '技能1 > 技能倍率表 > rows[2] > 数值列表[1]')
  assert.equal(formatPath('.bosses[3].boss_name'), 'BOSS4 > BOSS 名称')
  assert.equal(formatPath('.resistances'), '抗性')
  assert.equal(formatPath('.constellations[1].effect'), '命之座2 > 效果')
})

check('对比范围含四类：角色 / 武器 / 圣遗物 / 幽境危战', () => {
  assert.deepEqual(TABLE_SPECS.map(s => s.key), ['characters', 'weapons', 'artifacts', 'perilous_trail'])
  assert.equal(TABLE_SPECS.find(s => s.key === 'perilous_trail').sourceTable, 'challenges')
})

// ── 原有口径：角色（主表 + 子表）──
const charsBase = {
  characters: [{ id: 1, name_zh: '安柏', rarity: 4, description_zh: '[color=#fff]侦察骑士[/color]' }],
  character_talents: [
    { id: 11, character_id: 1, sort_order: 0, name_zh: '神射手', skill_table: '{"rows":[{"label":"瞄准射击","values":["32%"]}]}' },
    { id: 12, character_id: 1, sort_order: 1, name_zh: '爆弹玩偶' },
  ],
}

check('角色主表差异按字段路径报出', () => {
  const cur = snapshot({
    ...charsBase,
    characters: [{ ...charsBase.characters[0], rarity: 5 }],
  })
  const result = compareDatabases(snapshot(charsBase), cur)
  assert.equal(result.characters.total, 1)
  const d = diffLike(result, 'characters', 1, '.rarity')
  assert.ok(d, '应报出稀有度差异')
  assert.equal(d.oldVal, 4)
  assert.equal(d.newVal, 5)
})

check('角色天赋：子表差异挂在 .skills[N] 前缀下，按 sort_order 配对', () => {
  const cur = snapshot({
    ...charsBase,
    character_talents: [
      { ...charsBase.character_talents[0] },
      { ...charsBase.character_talents[1], name_zh: '爆弹玩偶·改' },
    ],
  })
  const result = compareDatabases(snapshot(charsBase), cur)
  const d = diffLike(result, 'characters', 1, '.skills[1]')
  assert.ok(d, '应报出第二个天赋的差异')
  assert.equal(formatPath(d.path), '技能2 > 中文名')
  assert.equal(d.newVal, '爆弹玩偶·改')
})

check('纯格式标记差异不算差异，skill_table 走原始值比较', () => {
  const cur = snapshot({
    ...charsBase,
    characters: [{ ...charsBase.characters[0], description_zh: '[b]侦察骑士[/b]' }],
  })
  // description_zh 只是标记不同 → 不报
  assert.equal(compareDatabases(snapshot(charsBase), cur).characters.total, 0)

  // skill_table 是 JSON 字符串：数值变了必须报（不能被 stripFormatTags 抹平）
  const cur2 = snapshot({
    ...charsBase,
    character_talents: [
      { ...charsBase.character_talents[0], skill_table: '{"rows":[{"label":"瞄准射击","values":["33%"]}]}' },
      { ...charsBase.character_talents[1] },
    ],
  })
  const d = diffLike(compareDatabases(snapshot(charsBase), cur2), 'characters', 1, 'skill_table')
  assert.ok(d, 'skill_table 数值变化必须报出')
})

check('元数据字段（id / sort_order / character_id）不算差异', () => {
  const cur = snapshot({
    ...charsBase,
    character_talents: charsBase.character_talents.map(t => ({
      ...t, character_id: 1, sort_order: (t.sort_order || 0) + 10,
    })),
  })
  // 排序键整体平移、外键照旧 → 配对顺序不变，内容一致 → 不报差异
  const result = compareDatabases(snapshot(charsBase), cur)
  assert.equal(result.characters.total, 0)
})

check('只比两库共有的条目：单侧新增/删除不报差异', () => {
  const cur = snapshot({
    characters: [...charsBase.characters, { id: 2, name_zh: '凯亚' }],
    character_talents: charsBase.character_talents,
  })
  const result = compareDatabases(snapshot(charsBase), cur)
  assert.equal(result.characters.total, 0)
  assert.equal(itemOf(result, 'characters', 2), null)
})

// ── 武器 / 圣遗物 ──
check('武器差异与列表图取值（simple_art）', () => {
  const ext = snapshot({ weapons: [{ id: 5, name_zh: '风鹰剑', base_atk: 48, simple_art: 'a.png' }] })
  const cur = snapshot({ weapons: [{ id: 5, name_zh: '风鹰剑', base_atk: 46, simple_art: 'a.png' }] })
  const result = compareDatabases(ext, cur)
  assert.equal(result.weapons.total, 1)
  const item = itemOf(result, 'weapons', 5)
  assert.equal(item.imageFile, 'a.png')
  assert.equal(item.count, 1)
})

check('圣遗物来源关联标点：模板改名 / 新增标点都能报出', () => {
  // key = map_id|marker_id|custom_name：自定义名为空时展示标点模板名，
  // 模板名改了走 'changed'，多放一个标点走 'added'
  const placement = (custom = '') => ({
    map_id: 1, marker_id: 'm1', custom_name: custom,
    special_function: JSON.stringify({ tooltip: { artifacts: [7] } }),
  })
  const ext = snapshot({
    artifacts: [{ id: 7, name_zh: '如雷的盛怒', flower_image: 'f.png' }],
    map_markers: [{ id: 'm1', name_zh: '炼武秘境' }],
    map_marker_placements: [placement()],
  })
  const cur = snapshot({
    artifacts: [{ id: 7, name_zh: '如雷的盛怒', flower_image: 'f.png' }],
    map_markers: [{ id: 'm1', name_zh: '炼武秘境·改' }],
    map_marker_placements: [placement(), placement('追加的秘境')],
  })
  const result = compareDatabases(ext, cur)
  const item = itemOf(result, 'artifacts', 7)
  assert.ok(item)
  assert.equal(item.count, 2)
  const vals = item.diffs.map(d => [d.type, d.oldVal, d.newVal])
  assert.deepEqual(vals.find(v => v[0] === 'changed'), ['changed', '炼武秘境', '炼武秘境·改'])
  assert.deepEqual(vals.find(v => v[0] === 'added'), ['added', undefined, '追加的秘境'])
  assert.ok(item.diffs.every(d => formatPath(d.path) === '来源关联（炼武秘境）'))
})

check('圣遗物来源关联：移除的标点报 removed', () => {
  const placement = (custom) => ({
    map_id: 1, marker_id: 'm1', custom_name: custom,
    special_function: JSON.stringify({ tooltip: { artifacts: [7] } }),
  })
  const ext = snapshot({
    artifacts: [{ id: 7, name_zh: '如雷的盛怒' }],
    map_marker_placements: [placement('甲'), placement('乙')],
  })
  const cur = snapshot({
    artifacts: [{ id: 7, name_zh: '如雷的盛怒' }],
    map_marker_placements: [placement('甲')],
  })
  const item = itemOf(compareDatabases(ext, cur), 'artifacts', 7)
  assert.equal(item.count, 1)
  assert.equal(item.diffs[0].type, 'removed')
  assert.equal(item.diffs[0].oldVal, '乙')
})

// ── 幽境危战（本次扩大的适用范围）──
const PERILOUS_BASE = {
  challenges: [
    { id: 81, version: '7.1', type: 'perilous_trail', name_zh: '烁煌之役', start_date: '2026-09-30', end_date: '2026-11-10' },
    { id: 32, version: '6.6', type: 'perilous_trail', name_zh: '啸卷之役', start_date: '2026-05-27', end_date: '2026-07-01' },
    // 同名表里的另外两类：时之沙的幽境危战分类不该把它们算进来
    { id: 1, version: '7.1', type: 'spiral_abyss', name_zh: '渊月螺旋', moon_blessing: '本期祝福' },
  ],
  perilous_trail_bosses: [
    { id: 901, challenge_id: 81, difficulty: 'normal', boss_index: 0, boss_name: '深邃之兽', boss_hp: '1000', boss_image: 'n.png', resistances: '{"base":10}' },
    { id: 902, challenge_id: 81, difficulty: 'desperate', boss_index: 0, boss_name: '深邃之兽·绝境', boss_hp: '3000', boss_image: 'd.png', resistances: '{"base":10,"6":70}' },
    { id: 903, challenge_id: 81, difficulty: 'normal', boss_index: 1, boss_name: '遗迹巨蛇', boss_hp: '800', boss_image: null, resistances: null },
  ],
}

check('幽境危战：期次差异 + BOSS 子表差异都能报出', () => {
  const cur = snapshot({
    ...PERILOUS_BASE,
    challenges: PERILOUS_BASE.challenges.map(c => c.id === 81 ? { ...c, name_zh: '烁煌之役·改' } : c),
    perilous_trail_bosses: PERILOUS_BASE.perilous_trail_bosses.map(b => b.id === 902 ? { ...b, boss_hp: '3600' } : b),
  })
  const result = compareDatabases(snapshot(PERILOUS_BASE), cur)
  assert.equal(result.perilous_trail.total, 1)
  const item = itemOf(result, 'perilous_trail', 81)
  assert.equal(item.name, '7.1 烁煌之役·改')      // 名称带版本号
  assert.equal(item.imageFile, 'n.png')            // 列表图取第一个有图的 BOSS
  assert.equal(item.count, 2)
  const nameDiff = diffLike(result, 'perilous_trail', 81, 'name_zh')
  assert.ok(nameDiff)
  assert.equal(formatPath(nameDiff.path), '中文名')
  const hpDiff = item.diffs.find(d => d.path.includes('bosses'))
  assert.ok(hpDiff, 'BOSS 血量差异应挂在 .bosses[N] 下')
  assert.match(formatPath(hpDiff.path), /^BOSS\d+ > 血量$/)
})

check('幽境危战：BOSS 按「难度 + 序号」配对，与数组顺序无关', () => {
  // 同一批数据，当前库把数组顺序打乱（按 id 倒序）→ 差异结论必须完全一致
  const shuffled = {
    ...PERILOUS_BASE,
    perilous_trail_bosses: PERILOUS_BASE.perilous_trail_bosses
      .map(b => b.id === 903 ? { ...b, boss_name: '遗迹巨蛇·改' } : b)
      .slice().reverse(),
  }
  const result = compareDatabases(snapshot(PERILOUS_BASE), snapshot(shuffled))
  const item = itemOf(result, 'perilous_trail', 81)
  assert.ok(item, '乱序不该导致漏报')
  assert.equal(item.count, 1)
  // 第三个 BOSS（normal / index 1）→ 排序后是 BOSS2
  assert.equal(formatPath(item.diffs[0].path), 'BOSS2 > BOSS 名称')
})

check('幽境危战：只取 type=perilous_trail 的期次，同表的另两类不算', () => {
  const cur = snapshot({
    ...PERILOUS_BASE,
    challenges: PERILOUS_BASE.challenges.map(c => c.id === 1 ? { ...c, moon_blessing: '改了祝福' } : c),
  })
  const result = compareDatabases(snapshot(PERILOUS_BASE), cur)
  assert.equal(result.perilous_trail.total, 0)
  assert.equal(itemOf(result, 'perilous_trail', 1), null)
})

check('幽境危战：抗性等新字段照常参与对比', () => {
  const cur = snapshot({
    ...PERILOUS_BASE,
    perilous_trail_bosses: PERILOUS_BASE.perilous_trail_bosses.map(b => b.id === 901 ? { ...b, resistances: '{"base":10,"1":50}' } : b),
  })
  const result = compareDatabases(snapshot(PERILOUS_BASE), cur)
  const d = itemOf(result, 'perilous_trail', 81).diffs[0]
  assert.equal(formatPath(d.path), 'BOSS1 > 抗性')
  assert.equal(d.newVal, '{"base":10,"1":50}')
})

check('幽境危战：一侧多出 BOSS 时按位置报出差异', () => {
  const cur = snapshot({
    ...PERILOUS_BASE,
    perilous_trail_bosses: [
      ...PERILOUS_BASE.perilous_trail_bosses,
      { id: 904, challenge_id: 81, difficulty: 'desperate', boss_index: 1, boss_name: '新 BOSS', boss_hp: '5000' },
    ],
  })
  const result = compareDatabases(snapshot(PERILOUS_BASE), cur)
  const item = itemOf(result, 'perilous_trail', 81)
  assert.ok(item)
  assert.match(formatPath(item.diffs[0].path), /^BOSS4 > /)
})

check('幽境危战：两库 BOSS 完全一致时期次不报差异', () => {
  const result = compareDatabases(snapshot(PERILOUS_BASE), snapshot(PERILOUS_BASE))
  assert.equal(result.perilous_trail.total, 0)
  assert.equal(result.characters.total, 0)
})

check('默认 Tab 取第一个有差异的分类', () => {
  const onlyPerilous = snapshot({
    ...PERILOUS_BASE,
    challenges: PERILOUS_BASE.challenges.map(c => c.id === 81 ? { ...c, description_zh: '新增说明' } : c),
  })
  const result = compareDatabases(snapshot(PERILOUS_BASE), onlyPerilous)
  assert.equal(firstTabWithDiff(result), 'perilous_trail')
  assert.equal(firstTabWithDiff(compareDatabases(snapshot(PERILOUS_BASE), snapshot(PERILOUS_BASE))), 'characters')
})

console.log(`\n${passed} passed`)
