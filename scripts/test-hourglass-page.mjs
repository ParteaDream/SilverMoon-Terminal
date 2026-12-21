// 时之沙「页面视图」的页面模型单测（无需 Electron）：
//   npm run test:hourglass:page
//
// 覆盖：内容锚点配对（同字段 / 同序号 / 同 BOSS）、单侧缺失占位、技能表逐格
// 对比、差异锚点顺序与去重、幽境危战难度排序、{n} 元素标记解析。
import assert from 'node:assert/strict'
import {
  buildPagePair, collectDiffAnchors, parseElementMarkup, sortBosses,
} from '../src/utils/hourglassPage.mjs'

const clone = v => JSON.parse(JSON.stringify(v))
const table = rows => JSON.stringify({ rows })

function characterData() {
  return {
    characters: [{
      id: 'c1', name_zh: '甲', name_en: 'Alpha', title_zh: '称号', rarity: 5,
      element_id: 2, weapon_type_id: 1, region_id: 1, birthday: '0101',
      affiliation: '西风', release_date: '1.0', constellation_zh: '命座',
      description_zh: '旧描述', card_art: 'card.png', splash_art: null,
      namecard_art: null, namecard_name: '名片', namecard_description: '名片描述',
      dish_name: '料理', dish_description: '菜', dish_effect: '效果', dish_image: null,
      hp_80: 100, hp_90: 200, hp_95: 210, hp_100: 220,
      atk_80: 10, atk_90: 20, atk_95: 21, atk_100: 22,
      def_80: 5, def_90: 10, def_95: 11, def_100: 12,
      ascension_stat: '暴击率', ascension_stat_value: '5%', ascension_stats: null,
      gallery_images: JSON.stringify([{ label: '立绘', filename: 'g1.png' }]),
    }],
    character_talents: [
      {
        id: 1, character_id: 'c1', type: 'normal_attack', name_zh: '普通攻击',
        description_zh: 'a', sort_order: 0,
        skill_table: table([
          { label: '一段伤害', values: ['10%', '20%'] },
          { label: '二段伤害', values: ['30%', '40%'] },
        ]),
      },
      {
        id: 2, character_id: 'c1', type: 'elemental_skill', name_zh: '战技',
        description_zh: 'b', sort_order: 1,
        skill_table: table([{ label: '伤害', values: ['50%', '60%'] }]),
      },
    ],
    character_constellations: [
      { id: 11, character_id: 'c1', level: 1, name_zh: '一命', description_zh: 'd1' },
    ],
    character_related_effects: [
      { id: 21, character_id: 'c1', name: '效果', content: '内容', sort_order: 1 },
    ],
    character_outfits: [{
      id: 31, character_id: 'c1', name_zh: '衣装', description_zh: '外观',
      story_zh: null, image: 'outfit.png', avatar_image: null, is_default: 0,
    }],
    weapons: [], artifacts: [], challenges: [], perilous_trail_bosses: [],
  }
}

function findRow(page, key) {
  for (const s of page.sections) {
    const row = s.rows.find(r => r.key === key)
    if (row) return row
  }
  return null
}

function section(page, key) {
  return page.sections.find(s => s.key === key)
}

// ── 1. 角色页：锚点配对、单侧缺失、技能表逐格 ──
{
  const cur = characterData()
  const ext = clone(cur)
  ext.characters[0].description_zh = '新描述'
  ext.characters[0].namecard_name = '新名片'
  ext.character_talents[0].skill_table = table([
    { label: '一段伤害', values: ['10%', '25%'] },
    { label: '二段伤害', values: ['30%', '40%'] },
  ])
  ext.character_constellations.push({ id: 12, character_id: 'c1', level: 2, name_zh: '二命', description_zh: 'd2' })
  ext.characters[0].gallery_images = JSON.stringify([
    { label: '立绘', filename: 'g1.png' },
    { label: '额外', filename: 'g2.png' },
  ])

  const page = buildPagePair({ table: 'characters', id: 'c1', name: '甲', extData: ext, curData: cur })
  assert.deepEqual(page.sections.map(s => s.key), ['hero', 'info', 'stats', 'talents', 'constellations', 'effects', 'outfits', 'dish', 'namecard', 'gallery'])

  const desc = findRow(page, 'info.description')
  assert.ok(desc && desc.diff, 'info.description 应标为差异')
  assert.equal(desc.left.text, '新描述')
  assert.equal(desc.right.text, '旧描述')

  // 技能表：一段伤害第 2 列 20% → 25%，只该格被标差异
  const st = findRow(page, 'talents.0.table')
  assert.ok(st, '应有 talents.0.table 行')
  assert.equal(st.kind, 'skillTable')
  assert.ok(st.compare.changedCells.has('0-1'), `changedCells=${[...st.compare.changedCells]}`)
  assert.ok(!st.compare.changedCells.has('0-0'))
  assert.equal(st.left.rows[0].values[1], '25%')
  assert.equal(st.right.rows[0].values[1], '20%')

  // 命座按等级配对：只有旧侧（导入库）多出的二命 → 当前库一侧留空
  const c2head = findRow(page, 'constellations.1.head')
  assert.ok(c2head && c2head.left, '二命标题应在导入库一侧')
  assert.equal(c2head.right, null, '当前库没有二命，右侧应为空占位')
  assert.equal(c2head.left.badge, 'Lv.2')

  // 图库按序号配对：多出的第二张也在旧侧、右空
  const g2 = findRow(page, 'gallery.1')
  assert.ok(g2 && g2.left && g2.left.file === 'g2.png')
  assert.equal(g2.right, null)

  // 差异锚点：顺序为文档顺序、去重、且就是所有 diff 行
  const anchors = collectDiffAnchors(page)
  assert.deepEqual(anchors, [...new Set(anchors)])
  const expectedDiffKeys = page.sections.flatMap(s => s.rows.filter(r => r.diff).map(r => r.key))
  assert.deepEqual(anchors, expectedDiffKeys)
  for (const key of ['info.description', 'talents.0.table', 'gallery.1', 'namecard.name']) {
    assert.ok(anchors.includes(key), `锚点缺少 ${key}: ${anchors.join(',')}`)
  }
}

// ── 2. 同一份库：零差异、零锚点 ──
{
  const cur = characterData()
  const page = buildPagePair({ table: 'characters', id: 'c1', name: '甲', extData: clone(cur), curData: cur })
  assert.equal(collectDiffAnchors(page).length, 0)
  assert.ok(page.sections.every(s => s.rows.every(r => !r.diff)))
}

// ── 3. 幽境危战：难度排序 + 同难度按序号配对，缺的一侧占位 ──
{
  const cur = {
    characters: [], character_talents: [], character_constellations: [],
    character_related_effects: [], character_outfits: [], weapons: [], artifacts: [],
    challenges: [{
      id: 'ch1', type: 'perilous_trail', version: '5.8', name_zh: '烁煌之役',
      start_date: '2025-07-01', end_date: '2025-07-15', description_zh: '期次说明',
      upper_buff: null, lower_buff: null, moon_blessing: null,
    }],
    perilous_trail_bosses: [
      // 故意乱序，且序号交错：排序口径必须是 难度 → boss_index
      { id: 1, challenge_id: 'ch1', difficulty: 'desperate', boss_index: 0, boss_name: '绝境一', boss_hp: '9.999.999' },
      { id: 2, challenge_id: 'ch1', difficulty: 'treacherous', boss_index: 1, boss_name: '险恶二', boss_hp: '1' },
      { id: 3, challenge_id: 'ch1', difficulty: 'treacherous', boss_index: 0, boss_name: '险恶一', boss_hp: '2' },
      { id: 4, challenge_id: 'ch1', difficulty: 'fearless', boss_index: 0, boss_name: '无畏一', boss_hp: '3' },
    ],
  }
  const ext = clone(cur)
  // 险恶一改血量；无畏整档缺失（旧库还没这一档）
  ext.perilous_trail_bosses = ext.perilous_trail_bosses.filter(b => b.difficulty !== 'fearless')
  ext.perilous_trail_bosses.find(b => b.boss_name === '险恶一').boss_hp = '2.000.000'

  const sorted = sortBosses(clone(cur).perilous_trail_bosses)
  assert.deepEqual(sorted.map(b => b.boss_name), ['险恶一', '险恶二', '无畏一', '绝境一'])

  const page = buildPagePair({ table: 'perilous_trail', id: 'ch1', name: '烁煌之役', extData: ext, curData: cur })
  const headRows = section(page, 'bosses').rows.filter(r => r.kind === 'subhead')
  assert.deepEqual(headRows.map(r => r.left?.badge || r.right?.badge), ['险恶', '险恶', '无畏', '绝境'])
  assert.deepEqual(headRows.map(r => r.right?.title || r.left?.title), ['险恶一', '险恶二', '无畏一', '绝境一'])

  // 无畏只存在于当前库：右侧有、左侧空
  const fearless = section(page, 'bosses').rows.find(r => r.kind === 'subhead' && (r.right?.title === '无畏一'))
  assert.ok(fearless, '应有无畏一的标题行')
  assert.equal(fearless.left, null)
  assert.ok(fearless.diff)

  // 血量差异按「同难度 + 同序号」对齐，而不是按位置乱配
  const fearlessHp = section(page, 'bosses').rows.find(r => r.kind === 'field' && r.right?.text === '3' && !r.left)
  assert.ok(fearlessHp, '无畏一血量应在右侧、左侧空占位')
  const treacherousHp = section(page, 'bosses').rows.find(r => r.kind === 'field' &&
    (r.right?.text === '2.000.000' || r.left?.text === '2.000.000'))
  assert.ok(treacherousHp, '险恶一血量改过，应有对应差异行')
  assert.equal(treacherousHp.left.text, '2.000.000')
  assert.equal(treacherousHp.right.text, '2')

  const anchors = collectDiffAnchors(page)
  assert.ok(anchors.includes(fearlessHp.key), `BOSS 血量锚点缺失: ${anchors.join(',')}`)
}

// ── 4. {n} 元素标记解析 ──
{
  const parts = parseElementMarkup('{1}{3} & {4}{3}反应优势')
  assert.deepEqual(parts.filter(p => p.type === 'element').map(p => p.name), ['火', '风', '雷', '风'])
  assert.equal(parts.filter(p => p.type === 'text').map(p => p.text).join(''), ' & 反应优势')
  assert.equal(parseElementMarkup('无标记')[0].text, '无标记')
}

// ── 5. 武器 / 圣遗物页面不抛错，且生成可导航的差异行 ──
{
  const cur = {
    characters: [], character_talents: [], character_constellations: [],
    character_related_effects: [], character_outfits: [], challenges: [], perilous_trail_bosses: [],
    weapons: [{
      id: 'w1', name_zh: '剑', name_en: 'Sword', rarity: 5, weapon_type_id: 1,
      base_atk: 46, max_base_atk: 608, secondary_stat: '暴击率', secondary_stat_value: '5%',
      max_secondary_stat_value: '50%', passive_name_zh: '特效', passive_description_zh: '描述',
      refinement: '1', description_zh: '简介', story_zh: '故事', image: 'w.png',
      simple_art: null, gallery_images: null, category: '单手剑',
    }],
    artifacts: [{
      id: 'a1', name_zh: '套装', name_en: 'Set', max_rarity: 5, description_zh: '简介',
      two_piece_bonus: '2件套效果', four_piece_bonus: '4件套效果', source: '秘境',
      flower_name_zh: '生之花', flower_description_zh: '花', flower_story_zh: '故事',
      flower_image: 'f.png',
    }],
  }
  const ext = clone(cur)
  ext.weapons[0].passive_description_zh = '改了描述'
  ext.artifacts[0].four_piece_bonus = '改了四件套'

  const wPage = buildPagePair({ table: 'weapons', id: 'w1', name: '剑', extData: ext, curData: cur })
  assert.ok(collectDiffAnchors(wPage).includes('passive.description'))
  const aPage = buildPagePair({ table: 'artifacts', id: 'a1', name: '套装', extData: ext, curData: cur })
  assert.ok(collectDiffAnchors(aPage).includes('bonus.four'))
  // 生之花只有一侧图片：不抛错即可
  assert.ok(aPage.sections.map(s => s.key).includes('pieces'))
}

console.log('hourglass page model: all checks passed')
