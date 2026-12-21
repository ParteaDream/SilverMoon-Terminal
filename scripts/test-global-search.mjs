// 全局搜索纯逻辑回归测试
// 运行：node scripts/test-global-search.mjs
//
// 这里不连数据库：SQL 只作为 source 的静态描述存在，映射函数直接喂假行。
// 重点断言：
//   1) 名称命中优先于描述命中，多关键词是 AND；
//   2) 分类筛选 / 排序 / 计数 / 分组互不串味；
//   3) 每个数据源的跳转路由与动作形状正确（详情页、挑战页签、地图标点、小程序）。
import assert from 'node:assert/strict'
import {
  APP_KEYWORDS, CATEGORY_ORDER, SEARCH_SOURCES,
  buildSearchIndex, buildStaticSearchItems, categoryLabel, clipText,
  countByCategory, groupByCategory, normalizeQuery, plainText,
  rarityStars, resolveLocateRoute, scoreSearchItem, searchAll, searchResults,
} from '../src/utils/globalSearch.mjs'
import { extractHighlightNeedles, textMatchesHighlight } from '../src/utils/searchHighlight.mjs'

let passed = 0
function check(name, fn) {
  fn()
  passed++
  console.log(`  ✓ ${name}`)
}

const source = (key) => {
  const s = SEARCH_SOURCES.find(x => x.key === key)
  assert.ok(s, `缺少数据源 ${key}`)
  return s
}
const mapped = (key, rows) => buildSearchIndex(rows.map(source(key).map).filter(Boolean))

const CHARS = mapped('characters', [
  { id: 1, name_zh: '胡桃', name_en: 'Hu Tao', title_zh: '雪霁梅香', rarity: 5, element_name: '火', affiliation: '往生堂', description_zh: '往生堂第七十七代堂主', card_art: 'hu_tao.png' },
  { id: 2, name_zh: '钟离', name_en: 'Zhongli', title_zh: '尘世闲游', rarity: 5, element_name: '岩', affiliation: '往生堂', description_zh: '往生堂客卿', card_art: 'zhongli.png' },
  { id: 3, name_zh: '行秋', name_en: 'Xingqiu', title_zh: '少年春衫薄', rarity: 4, element_name: '水', affiliation: '飞云商会', description_zh: '飞云商会二少爷', card_art: 'xingqiu.png' },
])

console.log('globalSearch:')

check('归一化：去首尾空白、折叠空白、转小写', () => {
  assert.equal(normalizeQuery('  Hu   TAO '), 'hu tao')
  assert.equal(normalizeQuery(''), '')
})

check('去标记 / 截断', () => {
  assert.equal(plainText('[color=#fff]胡桃[/color] 与 <b>钟离</b>'), '胡桃 与 钟离')
  assert.equal(clipText('一二三四五六', 4), '一二三…')
  assert.equal(rarityStars(5), '★★★★★')
  assert.equal(rarityStars(0), '')
})

check('角色数据源：标题 / 副标题 / 图 / 路由 / 星级', () => {
  const item = CHARS.find(x => x.title === '胡桃')
  assert.ok(item)
  assert.equal(item.category, 'characters')
  assert.equal(item.categoryLabel, '角色')
  assert.equal(item.subtitle, '雪霁梅香 · 火 · ★★★★★')
  assert.equal(item.image, 'hu_tao.png')
  assert.equal(item.route, '/characters/1')
  assert.equal(item.badge, '★★★★★')
})

check('名称完全命中 > 名称包含 > 仅描述命中', () => {
  const exact = scoreSearchItem(CHARS.find(x => x.title === '胡桃'), '胡桃')
  const partial = scoreSearchItem(CHARS.find(x => x.title === '胡桃'), '桃')
  const descOnly = scoreSearchItem(CHARS.find(x => x.title === '钟离'), '客卿')
  assert.ok(exact > partial)
  assert.ok(partial > descOnly)
  assert.equal(descOnly > 0, true)
})

check('多关键词是 AND：两个词都要在条目里', () => {
  const r = searchResults(CHARS, '往生堂 客卿')
  assert.equal(r.length, 1)
  assert.equal(r[0].title, '钟离')
  assert.equal(searchResults(CHARS, '往生堂 不存在的词').length, 0)
})

check('搜索「角色」能通过分类标签命中整个分类', () => {
  const r = searchResults(CHARS, '角色')
  assert.equal(r.length, 3)
})

check('去空白命中：hutao 能找到 Hu Tao', () => {
  const r = searchResults(CHARS, 'hutao')
  assert.ok(r.some(x => x.title === '胡桃'))
  const spaced = searchResults(CHARS, 'hu tao')
  assert.ok(spaced.some(x => x.title === '胡桃'))
})

check('分类筛选：只看角色 / 只看武器（空）', () => {
  const chars = searchResults(CHARS, '往生堂', { category: 'characters' })
  assert.equal(chars.length, 2)
  assert.equal(searchResults(CHARS, '往生堂', { category: 'weapons' }).length, 0)
})

check('排序：按分类时分到同一组，组内仍有相关度；按名称时名字序稳定', () => {
  const r = searchResults(CHARS, '', { sort: 'category' })
  assert.ok(r.every(x => x.category === 'characters'))
  const byName = searchResults(CHARS, '', { sort: 'name' })
  assert.equal(byName.length, 3)
  // 至少保证结果集合一致，具体中文排序交给 Intl.Collator
  assert.deepEqual(new Set(byName.map(x => x.id)), new Set(CHARS.map(x => x.id)))
})

check('空查询返回全部（按分类 + 名称）；UI 空态不再展示快捷入口', () => {
  const r = searchAll(CHARS, '')
  assert.equal(r.length, 3)
  assert.ok(r.every(x => x._score === 0))
})

check('计数与分组：all + 每分类数量', () => {
  const counts = countByCategory(CHARS)
  assert.equal(counts.all, 3)
  assert.equal(counts.characters, 3)
  const groups = groupByCategory(CHARS)
  assert.equal(groups.length, 1)
  assert.equal(groups[0].key, 'characters')
  assert.equal(groups[0].label, '角色')
  assert.equal(categoryLabel('characters'), '角色')
  assert.equal(categoryLabel('unknown'), 'unknown')
  assert.ok(CATEGORY_ORDER.characters < CATEGORY_ORDER.weapons)
})

check('武器数据源：类型 / 星级 / 路由', () => {
  const r = mapped('weapons', [{ id: 7, name_zh: '护摩之杖', name_en: 'Staff of Homa', rarity: 5, weapon_type_name: '长柄武器', passive_name_zh: '无羁的朱赤之蝶', image: 'homa.png', simple_art: 'homa_simple.png' }])[0]
  assert.equal(r.subtitle, '长柄武器 · ★★★★★')
  assert.equal(r.image, 'homa_simple.png')
  assert.equal(r.route, '/weapons/7')
})

check('圣遗物 / 材料 / 食物 / 书籍的映射字段', () => {
  const art = mapped('artifacts', [{ id: 2, name_zh: '炽烈的炎之魔女', max_rarity: 5, two_piece_bonus: '获得15%火元素伤害加成', flower_image: 'witch_flower.png' }])[0]
  assert.equal(art.route, '/artifacts/2')
  assert.equal(art.image, 'witch_flower.png')

  const mat = mapped('materials', [{ id: 3, name_zh: '燃愿玛瑙', type: 'character_ascension', rarity: 5, source: '无相之火', image: 'mat.png' }])[0]
  assert.equal(mat.subtitle, '角色突破 · ★★★★★')
  assert.equal(mat.route, '/materials/3')

  const food = mapped('foods', [{ id: 4, name_zh: '提瓦特煎蛋', type: 'dish', rarity: 1, effect: '复活', image: 'food.png', variant_text: '奇怪的提瓦特煎蛋 美味的提瓦特煎蛋' }])[0]
  assert.equal(food.subtitle, '正常料理 · ★')
  assert.ok(food.searchText.includes('美味的提瓦特煎蛋'), '三形态名称应可被搜到')
  assert.equal(food.route, '/foods/4')

  const book = mapped('books', [{ id: 5, name_zh: '野猪公主', genre: '寓言童话', country: '蒙德', version: '1.0', author: '未知', image: 'book.png', volume_text: '野猪公主·卷一 在月光下……' }])[0]
  assert.equal(book.route, '/books/5')
  assert.ok(book.searchText.includes('野猪公主·卷一'))
})

check('网站 / 游戏数据：详情 query 路由与首图', () => {
  const site = mapped('websites', [{ id: 9, title_zh: '观测枢', url: 'https://example.com', description_zh: '攻略站', icon: 'icon.png' }])[0]
  assert.equal(site.route, '/websites?detail=9')
  assert.equal(site.image, 'icon.png')

  const gd = mapped('gameData', [{ id: 11, category: 'damage_formula', title_zh: '伤害公式', content: '最终伤害 = ...', tags: '["公式"]', images: '["gd1.png","gd2.png"]' }])[0]
  assert.equal(gd.route, '/data?detail=11')
  assert.equal(gd.image, 'gd1.png')
  assert.equal(gd.subtitle, '计算公式')
})

check('挑战：跳到对应页签', () => {
  const r = mapped('challenges', [{ id: 1, version: '5.7', type: 'spiral_abyss', name_zh: '裁断之月', description_zh: '渊月祝福', moon_blessing: '裁断之月' }])[0]
  assert.equal(r.route, '/challenges?type=spiral_abyss&focus=1')
  assert.equal(r.badge, 'v5.7')
  assert.ok(r.subtitle.includes('深境螺旋'))
})

check('祈愿：focus 深链 + 卡池名', () => {
  const r = mapped('wishes', [{ id: 2, version: '5.7', phase: 2, banner_type: 'character-event', name_zh: '', banner_names: '裁断之月 / 尘世闲游' }])[0]
  assert.equal(r.route, '/wishes?focus=2')
  assert.ok(r.title.includes('第2期'))
  assert.ok(r.searchText.includes('裁断之月'))
})

check('日月全事：章节映射为带 pageKey / sectionKey 的阅读深链', () => {
  const r = mapped('wisehall', [{
    section_key: 'his/Liyue#3', page_key: 'his/Liyue', title: '若陀龙王', level: 2,
    anchor: '若陀龙王', summary: '岩龙之王', content: '若陀龙王被摩拉克斯封印', page_title: '第一章：璃月·辞行久远之躯',
    page_subtitle: '辞行久远之躯', module: 'nations', nation: '璃月', source_url: 'https://genshinlore.makotowu.cn/his/Liyue/base.html',
  }])[0]
  assert.equal(r.category, 'wisehall')
  assert.equal(r.action.type, 'wisehall')
  assert.deepEqual(r.action.data, { pageKey: 'his/Liyue', sectionKey: 'his/Liyue#3' })
  assert.ok(r.subtitle.includes('璃月'))
  assert.ok(r.searchText.includes('若陀'))
})

check('地图标点：动作带 mapId / 坐标，点击后召唤摹忆中枢', () => {
  const r = mapped('markers', [{ placement_id: 'p1', map_id: 'teyvat', world_x: 120.5, world_y: -30, custom_name: '宝箱', name_zh: '普通宝箱', category: '宝箱', image_filename: 'chest.png', map_name: '提瓦特' }])[0]
  assert.equal(r.action.type, 'marker')
  assert.equal(r.action.data.mapId, 'teyvat')
  assert.equal(r.action.data.worldX, 120.5)
  assert.equal(r.action.data.worldY, -30)
  assert.equal(r.image, 'chest.png')
  assert.equal(r.title, '宝箱')
})

check('Changelog 数据源：版本号是标题，新增条目名反过来也能搜到版本', () => {
  const r = mapped('changelog', [{
    version: '5.2', tag_text: '「罪人的终幕」', addition_count: 3,
    character_names: '芙宁娜 夏洛蒂', weapon_names: '静水流涌之辉',
  }])[0]
  assert.equal(r.title, '5.2')
  assert.equal(r.category, 'changelog')
  assert.equal(r.categoryLabel, 'Changelog')
  assert.equal(r.route, '/changelog?version=5.2')
  assert.ok(r.subtitle.includes('3 项新增'))
  assert.ok(r.subtitle.includes('芙宁娜'))
  // 名字进了副标题 → 不算「内容命中」，点开直接按 version 参数定位
  assert.equal(searchResults([r], '芙宁娜')[0]._contentHit, false)
  assert.equal(searchResults([r], '5.2版本').length, 1)
  assert.equal(searchResults([r], '版本 5.2').length, 1)
})

check('地图地名：文本坐标走和地图标点一样的飞行动作', () => {
  const r = mapped('mapText', [{
    id: 't1', map_id: 'teyvat', text: '风起地', world_x: 220, world_y: -142, map_name: '提瓦特v7.0',
  }])[0]
  assert.equal(r.category, 'markers')
  assert.equal(r.title, '风起地')
  assert.equal(r.subtitle, '提瓦特v7.0 · 地名')
  assert.equal(r.action.type, 'marker')
  assert.equal(r.action.data.mapId, 'teyvat')
  assert.equal(r.action.data.worldX, 220)
  assert.equal(r.action.data.worldY, -142)
  assert.equal(r.action.data.markerName, '风起地')
  assert.equal(r.action.data.placementId, undefined)
})

check('日月全事时间线：单元格入索引，动作带 cellKey', () => {
  const r = mapped('wisehallTimeline', [{
    row_index: 0, col_start: 0, colspan: 1, nation: '提瓦特', period: '龙时期', subperiod: '龙的统治',
    heading: '龙王时代', items_json: '["尼伯龙根和初代七龙王统治提瓦特","星海旅人和尼伯龙根立下誓言"]',
  }])[0]
  assert.equal(r.category, 'wisehall')
  assert.equal(r.title, '龙王时代')
  assert.equal(r.subtitle, '提瓦特 · 龙时期 · 龙的统治')
  assert.equal(r.badge, '时间线')
  assert.equal(r.action.type, 'wisehall')
  assert.equal(r.action.data.pageKey, 'timeline')
  assert.equal(r.action.data.cellKey, '0:0')
  assert.equal(searchResults([r], '尼伯龙根').length, 1)
  assert.equal(searchResults([r], '尼伯龙根')[0]._contentHit, true)
})

check('日月全事页尾注释：注释文字入索引，点开要求定位到注释', () => {
  const r = mapped('wisehallFootnotes', [{
    page_key: 'his/Liyue', n: 15, page_title: '璃月',
    text: '编者注：出自闲云角色故事。另外，辨别某个璃月自机角色是否具有仙人血脉的方法是……',
  }])[0]
  assert.equal(r.category, 'wisehall')
  assert.equal(r.badge, '注释')
  assert.equal(r.subtitle, '璃月 · 页尾注释 15')
  assert.equal(r.locate, true)
  assert.equal(r.action.data.pageKey, 'his/Liyue')
  assert.equal(searchResults([r], '闲云角色故事').length, 1)
  // 注释文字本身就是标题，不算「内容命中」，靠 locate 标记照样定位
  assert.equal(searchResults([r], '闲云角色故事')[0]._contentHit, false)
})

check('内容全文：故事 / 天赋 / 武器故事 / 书卷正文 / 数据正文 / BOSS 详情 / 卡池角色名都能被搜到', () => {
  const items = [
    ...mapped('characters', [{
      id: 31, name_zh: '纳西妲', title_zh: '白草净华', rarity: 5, element_name: '草',
      description_zh: '小吉祥草王', stories_text: '她曾梦见虚空中的另一种答案', talents_text: '所闻遍计 智慧',
    }]),
    ...mapped('weapons', [{
      id: 32, name_zh: '某武器', rarity: 5, story_zh: '锻造者把誓言刻进剑脊', passive_description_zh: '无羁的朱赤之蝶',
    }]),
    ...mapped('artifacts', [{
      id: 33, name_zh: '某圣遗物', max_rarity: 5, four_piece_bonus: '施放元素战技后攻击力提升',
      flower_story_zh: '烈焰中诞生的一朵花',
    }]),
    ...mapped('books', [{
      id: 34, name_zh: '某书', volume_text: '卷一 月光下的约定 在旧城墙上刻着名字',
    }]),
    ...mapped('gameData', [{
      id: 35, category: 'damage_formula', title_zh: '某公式', content: '最终伤害 = 基础伤害 × 倍率 × 增伤区',
      tables: '[{"title":"倍率表","headers":["等级"],"rows":[["10"]]}]',
    }]),
    ...mapped('challenges', [{
      id: 36, version: '5.7', type: 'perilous_trail', name_zh: '某期危战',
      bosses_text: '霜夜巡礼 优势角色 火元素 岩元素',
    }]),
    ...mapped('wishes', [{
      id: 37, version: '5.7', phase: 2, banner_type: 'character-event', name_zh: '',
      featured_names: '胡桃 夜兰 行秋 凝光', banner_names: '裁断之月',
    }]),
  ]
  for (const [query, title] of [
    ['虚空', '纳西妲'],
    ['刻进剑脊', '某武器'],
    ['烈焰中诞生', '某圣遗物'],
    ['月光下的约定', '某书'],
    ['增伤区', '某公式'],
    ['霜夜巡礼', '某期危战'],
    ['夜兰', '5.7 · 第2期'],
  ]) {
    const hit = searchResults(items, query)
    assert.ok(hit.some(x => x.title === title), `${query} 应命中 ${title}`)
  }
  // 表格 JSON 只搜文字值，不搜 headers / rows 这类结构键
  assert.equal(searchResults(items, 'headers').some(x => x.title === '某公式'), false)
  assert.ok(searchResults(items, '倍率表').some(x => x.title === '某公式'))
  // 长文本检索也要能命中标题本身（名称命中优先于内容）
  const exact = searchResults(items, '纳西妲')[0]
  assert.equal(exact.title, '纳西妲')
  assert.equal(exact._contentHit, false)
  // 只在正文里命中时打上「内容」标记
  const story = searchResults(items, '虚空').find(x => x.title === '纳西妲')
  assert.equal(story._contentHit, true)
})

check('静态条目：板块 / 小程序 / 设置，且「液态玻璃」能搜到「自定义」', () => {
  const apps = [
    { id: 'customize', name: '自定义', system: true, color: '', iconClass: '' },
    { id: 'traincalc', name: '养成计算器', system: false, color: '', iconClass: '' },
    { id: 'library', name: '资源库', system: true, color: '', iconClass: '' },
  ]
  const items = buildSearchIndex(buildStaticSearchItems(apps, APP_KEYWORDS))
  const glass = searchResults(items, '液态玻璃')
  const custom = glass.find(x => x.action?.type === 'app' && x.title === '自定义')
  assert.ok(custom, '搜「液态玻璃」应能找到「自定义」小程序')
  // 设置里的「外观」也提到液态玻璃，同样应命中（排序交给相关度）
  assert.ok(glass.some(x => x.route === '/settings?module=appearance'))

  const lib = searchResults(items, '资源库')
  assert.equal(lib[0].action.type, 'library')

  const page = searchResults(items, '终端')
  assert.ok(page.some(x => x.category === 'pages' && x.title === '终端'))
  assert.ok(page.some(x => x.category === 'apps'))

  const setting = searchResults(items, '卡片打开动画')
  assert.ok(setting.some(x => x.route === '/settings?module=appearance'))

  const app = searchResults(items, '计算器')
  assert.ok(app.some(x => x.action?.type === 'app' && x.title === '养成计算器'))
})

console.log('高亮 needle：')
check('中文单字查询也要有 needle（「亥」这类搜索必须能定位正文）', () => {
  const { primary, fallback } = extractHighlightNeedles('亥')
  assert.deepEqual(primary, ['亥'])
  assert.deepEqual(fallback, [])
  assert.equal(textMatchesHighlight('终北祷歌•上，亥时', '亥'), true)
})
check('英文单字母不当作 needle，避免刷满页面', () => {
  const { primary, fallback } = extractHighlightNeedles('a')
  assert.deepEqual(primary, [])
  assert.deepEqual(fallback, [])
})
check('多词查询整串优先、词项兜底', () => {
  const { primary, fallback } = extractHighlightNeedles('Hu Tao')
  assert.deepEqual(primary, ['hu tao'])
  assert.deepEqual(fallback, ['tao'])
})
check('中文单字出现在多词查询里也能兜底', () => {
  const { fallback } = extractHighlightNeedles('胡桃 亥')
  assert.ok(fallback.includes('亥'))
})


console.log('内容命中的定位路由：')
check('普通条目用自己的路由', () => {
  assert.equal(resolveLocateRoute({ category: 'books', route: '/books/517' }), '/books/517')
})
check('没有路由、也不是窗口型条目 → 不定位', () => {
  assert.equal(resolveLocateRoute({ category: 'apps' }), '')
  assert.equal(resolveLocateRoute(null), '')
})
check('智慧宫没有 route：落到窗口宿主页 /terminal', () => {
  const item = {
    id: 'wisehall:basiclore/descenders#3',
    category: 'wisehall',
    title: '降临之剑',
    action: { type: 'wisehall', data: { pageKey: 'basiclore/descenders', sectionKey: 'basiclore/descenders#3' } },
  }
  assert.equal(resolveLocateRoute(item), '/terminal')
})
check('挑战页内容命中多带 locate=1（先展开期次）', () => {
  assert.equal(
    resolveLocateRoute({ category: 'challenges', route: '/challenges?tab=abyss', _contentHit: true }),
    '/challenges?tab=abyss&locate=1',
  )
  assert.equal(
    resolveLocateRoute({ category: 'challenges', route: '/challenges', _contentHit: true }),
    '/challenges?locate=1',
  )
})
check('名称命中的挑战条目不追加 locate=1', () => {
  assert.equal(resolveLocateRoute({ category: 'challenges', route: '/challenges' }), '/challenges')
})

console.log(`\n${passed} passed`)
