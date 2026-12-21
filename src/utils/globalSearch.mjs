// ═════════════════════════════════════════════════════════════════
// globalSearch.mjs — Dock「全局搜索」的数据源、索引与排序（纯逻辑）
//
// 设计口径：
//   · **一张索引吃整台终端**：板块 / 小程序 / 设置模块是静态条目，角色、武器、
//     圣遗物、材料、食物、书籍、祈愿、挑战、游戏数据、网站、地图标点来自数据库。
//   · 检索在**内存**里做：数据量对本地 SQLite 来说很小（几千条），但换来的是
//     每次敲字都能立刻出结果，不用给十几个表各写一遍 LIKE。
//   · 数据库查询只负责「把行取出来」，字段拼接 / 去标记 / 打分 / 排序全在这里，
//     所以 Node 单测可以直接喂假行，不需要 Electron。
//
// 排序：
//   relevance（默认）→ 名称命中 > 副标题命中 > 描述命中，然后按分类顺序；
//   category        → 先按分类分组，组内按相关度；
//   name            → 中文按拼音（Intl.Collator）。
// 「分类筛选」与「排序」是两件事：筛选回答"只看角色"，排序回答"怎么排"。
// ═════════════════════════════════════════════════════════════════

import { buildPinyinFields, isPinyinQuery } from './pinyin.mjs'

/** 分类元数据：顺序即「按分类排序」的分组顺序 */
export const SEARCH_CATEGORIES = [
  { key: 'pages', label: '板块', icon: 'compass', tone: 'text-sky-300 bg-sky-500/10 border-sky-500/20' },
  { key: 'apps', label: '小程序', icon: 'layout-grid', tone: 'text-violet-300 bg-violet-500/10 border-violet-500/20' },
  { key: 'changelog', label: 'Changelog', icon: 'scroll-text', tone: 'text-purple-300 bg-purple-500/10 border-purple-500/20' },
  { key: 'characters', label: '角色', icon: 'user-round', tone: 'text-amber-300 bg-amber-500/10 border-amber-500/20' },
  { key: 'weapons', label: '武器', icon: 'sword', tone: 'text-orange-300 bg-orange-500/10 border-orange-500/20' },
  { key: 'artifacts', label: '圣遗物', icon: 'gem', tone: 'text-emerald-300 bg-emerald-500/10 border-emerald-500/20' },
  { key: 'materials', label: '材料', icon: 'package', tone: 'text-cyan-300 bg-cyan-500/10 border-cyan-500/20' },
  { key: 'foods', label: '食物', icon: 'utensils', tone: 'text-rose-300 bg-rose-500/10 border-rose-500/20' },
  { key: 'books', label: '书籍', icon: 'book-open', tone: 'text-indigo-300 bg-indigo-500/10 border-indigo-500/20' },
  { key: 'quests', label: '旅记', icon: 'book-open-text', tone: 'text-amber-200 bg-amber-500/10 border-amber-500/20' },
  { key: 'northland', label: '北陆图书馆', icon: 'library-big', tone: 'text-amber-200 bg-amber-500/10 border-amber-500/20' },
  { key: 'wisehall', label: '日月全事', icon: 'landmark', tone: 'text-amber-200 bg-amber-500/10 border-amber-500/20' },
  { key: 'wishes', label: '祈愿', icon: 'star', tone: 'text-blue-300 bg-blue-500/10 border-blue-500/20' },
  { key: 'challenges', label: '挑战', icon: 'trophy', tone: 'text-red-300 bg-red-500/10 border-red-500/20' },
  { key: 'enemies', label: '敌情', icon: 'skull', tone: 'text-orange-300 bg-orange-500/10 border-orange-500/20' },
  { key: 'gameData', label: '游戏数据', icon: 'database', tone: 'text-teal-300 bg-teal-500/10 border-teal-500/20' },
  { key: 'websites', label: '网站', icon: 'globe', tone: 'text-lime-300 bg-lime-500/10 border-lime-500/20' },
  { key: 'markers', label: '地图标点', icon: 'map-pin', tone: 'text-fuchsia-300 bg-fuchsia-500/10 border-fuchsia-500/20' },
  { key: 'settings', label: '设置', icon: 'settings', tone: 'text-surface-300 bg-surface-700/40 border-surface-600/40' },
]

export const CATEGORY_BY_KEY = Object.fromEntries(SEARCH_CATEGORIES.map(c => [c.key, c]))
export const CATEGORY_ORDER = Object.fromEntries(SEARCH_CATEGORIES.map((c, i) => [c.key, i]))

/** 排序方式（设置页 / 工具栏共用） */
export const SEARCH_SORTS = [
  { value: 'relevance', label: '相关度' },
  { value: 'category', label: '分类' },
  { value: 'name', label: '名称' },
]

// ── 静态条目：板块与设置模块 ─────────────────────────────────────────

/** 侧栏板块（含终端本身），搜索时也能当启动器用 */
export const STATIC_PAGES = [
  { id: 'page:characters', title: '角色', subtitle: '角色资料、天赋、命之座与图鉴', route: '/characters', icon: 'user-round', keywords: ['人物', '角色卡', 'character', 'characters'] },
  { id: 'page:weapons', title: '武器', subtitle: '武器图鉴、属性与突破材料', route: '/weapons', icon: 'sword', keywords: ['装备', 'weapon', 'weapons'] },
  { id: 'page:artifacts', title: '圣遗物', subtitle: '套装效果、部位与背景故事', route: '/artifacts', icon: 'gem', keywords: ['遗物', 'artifact', 'artifacts'] },
  { id: 'page:materials', title: '材料', subtitle: '突破、天赋、烹饪与特产素材', route: '/materials', icon: 'package', keywords: ['素材', '掉落', 'material', 'materials'] },
  { id: 'page:foods', title: '食物', subtitle: '料理、食材与三形态食谱', route: '/foods', icon: 'utensils', keywords: ['料理', '食谱', 'food', 'foods'] },
  { id: 'page:books', title: '书籍', subtitle: '书籍、卷册与正文阅读器', route: '/books', icon: 'book-open', keywords: ['书', '阅读', 'book', 'books'] },
  { id: 'page:quests', title: '旅记', subtitle: '魔神、传说、活动、世界任务与委托档案', route: '/quests', icon: 'book-open-text', keywords: ['任务', '剧情', '对话', '考据', 'quest', 'quests', '魔神任务', '传说任务', '世界任务'] },
  { id: 'page:wishes', title: '祈愿', subtitle: '卡池历史、角色与武器排期', route: '/wishes', icon: 'star', keywords: ['卡池', '抽卡', 'wish', 'wishes'] },
  { id: 'page:challenges', title: '挑战', subtitle: '深境螺旋、幻想真境剧诗与幽境危战', route: '/challenges', icon: 'trophy', keywords: ['深渊', '剧诗', '危战', 'challenge', 'challenges'] },
  { id: 'page:enemies', title: '敌情', subtitle: '大世界敌人、强敌机制与挑战出场档案', route: '/enemies', icon: 'skull', keywords: ['怪物', '敌人', 'boss', '强敌', '地方传奇', '夜魂试炼', 'enemy', 'enemies'] },
  { id: 'page:data', title: '游戏数据', subtitle: '伤害公式、元素反应与机制资料', route: '/data', icon: 'database', keywords: ['公式', '机制', 'gamedata', 'data'] },
  { id: 'page:websites', title: '网站收藏', subtitle: '常用网站与工具入口', route: '/websites', icon: 'globe', keywords: ['网站', '收藏', 'website', 'websites'] },
  { id: 'page:terminal', title: '终端', subtitle: '桌面、Dock 与全部小程序', route: '/terminal', icon: 'monitor', keywords: ['桌面', '操作系统', 'desktop', 'terminal'] },
  { id: 'page:settings', title: '设置', subtitle: '主题、颜色、数据库与备份', route: '/settings', icon: 'settings', keywords: ['偏好', '配置', 'setting', 'settings'] },
  { id: 'page:changelog', title: '更新日志', subtitle: '版本记录与改动说明', route: '/changelog', icon: 'scroll-text', keywords: ['版本', '更新', 'changelog'] },
]

/** 设置板块的模块（与 SettingsPage.MODULES 对齐） */
export const STATIC_SETTINGS = [
  { id: 'setting:general', title: '通用设置', subtitle: '数据库位置、基准数据更新与图包管理', route: '/settings?module=general', icon: 'settings', keywords: ['数据库', '图包', '备份', 'general'] },
  { id: 'setting:appearance', title: '外观设置', subtitle: '主题、配色、角色卡液态玻璃、卡片打开动画与默认视图模式', route: '/settings?module=appearance', icon: 'palette', keywords: ['主题', '颜色', '外观', '液态玻璃', '卡片动画', '打开动画', '默认视图', '幽境危战', 'appearance'] },
  { id: 'setting:color-presets', title: '颜色设置', subtitle: '元素颜色、字体颜色忽略与预设管理', route: '/settings?module=color-presets', icon: 'palette', keywords: ['元素色', '字体颜色', 'color'] },
  { id: 'setting:version', title: '版本信息', subtitle: '软件版本、数据版本与检查更新', route: '/settings?module=version', icon: 'info', keywords: ['更新', '版本', 'version'] },
  { id: 'setting:advanced', title: '高级设置', subtitle: '开发者模式、备份导入与种子数据', route: '/settings?module=advanced', icon: 'wrench', keywords: ['开发者', '备份', 'advanced'] },
]

/**
 * 小程序 / 系统工具的补充关键词 —— 只影响搜索命中，不改变 Dock 显示。
 * 例：搜「液态玻璃」应该能找到「自定义」。
 */
export const APP_KEYWORDS = {
  ai: ['AI', '人工智能', '对话', '助手', '模型'],
  resources: ['文件', '文件夹', '浏览', '资源管理器'],
  customize: ['壁纸', '快捷键', '液态玻璃', '玻璃', '外观', '桌面'],
  library: ['应用', '程序', '全部程序', '资源库'],
  traincalc: ['养成', '计算器', '材料计算', '体力'],
  betamemo: ['备忘录', '笔记', '便签', 'todo'],
  dragonsnake: ['贪吃蛇', '游戏', '非完备证明'],
  nightsoulrace: ['归火', '圣夜', '巡礼', '跑酷'],
  worldtree: ['世界树', '账号', '面板', '探索度'],
  combatlab: ['实战分析', '配装', '圣遗物', '面板', '提瓦特', '分析局'],
  album: ['相册', '图片', '切片', '鸽子'],
  ratefetcher: ['汇率', '价格', 'rate'],
  northlandbank: ['记账', '原石', '银行', '收支'],
  gachastation: ['抽卡', '祈愿记录', '捕捉站'],
  memoryhub: ['地图', '标点', '摹忆中枢'],
  hourglass: ['时之沙', '对比', '差异'],
  simulanka: ['希穆兰卡', '祈愿模拟', '抽卡模拟'],
  xigouwanli: ['析构', '解包', '万理'],
  shenquhuajian: ['神区', '话鉴', '排行'],
  wisehall: ['智慧宫', '日月全事', '日月前事', '时间线', '提瓦特历史', '各国历史', '基本设定', '考据', 'lore'],
}

// ── 文本工具 ────────────────────────────────────────────────────────

/** 去掉颜色 / 加粗等站内标记与 HTML 标签，供展示与检索 */
export function plainText(value) {
  return String(value ?? '')
    .replace(/\[(?:\/)?(?:color|b|i|u|s|effect|item|char|weapon|artifact|material|food|book|title|note)[^\]]*\]/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/[#*_>`~]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

/** 截断到 n 个字符（不切英文单词也无所谓，供卡片副标题用） */
export function clipText(value, n = 90) {
  const text = plainText(value)
  return text.length > n ? `${text.slice(0, n - 1)}…` : text
}

const clean = (v) => String(v ?? '').trim()
const joinParts = (...parts) => parts.map(clean).filter(Boolean).join(' · ')

/** 5 → ★★★★★（最多 5 星） */
export function rarityStars(rarity) {
  const n = Math.max(0, Math.min(5, Math.round(Number(rarity) || 0)))
  return n > 0 ? '★'.repeat(n) : ''
}

function parseJsonArray(raw) {
  if (Array.isArray(raw)) return raw
  if (!raw) return []
  try {
    const parsed = JSON.parse(raw)
    return Array.isArray(parsed) ? parsed : []
  } catch (_) {
    return []
  }
}

/**
 * JSON 里的「文字」提取：只收字符串值，跳过键名与数字 id。
 * 游戏数据的 tables/tags 原来是整段 JSON 塞进检索串的，搜 "headers" / "rows"
 * 这类结构键会命中所有词条；这里只保留表格标题、表头与单元格文字。
 */
export function collectJsonText(raw) {
  if (raw == null) return ''
  let value = raw
  if (typeof raw === 'string') {
    try { value = JSON.parse(raw) } catch (_) { return raw }
  }
  const out = []
  const walk = (v, depth) => {
    if (v == null || depth > 8) return
    if (typeof v === 'string') { out.push(v); return }
    if (Array.isArray(v)) { for (const item of v) walk(item, depth + 1); return }
    if (typeof v === 'object') { for (const item of Object.values(v)) walk(item, depth + 1) }
  }
  walk(value, 0)
  return out.join(' ')
}

const MATERIAL_TYPES = {
  character_ascension: '角色突破',
  weapon_ascension: '武器突破',
  talent: '天赋书',
  cooking: '食材',
  local_specialty: '地区特产',
  common: '通用掉落',
  boss_drop: 'Boss 掉落',
  weekly_boss_drop: '周本掉落',
  event: '活动材料',
  valuable: '贵重物品',
}

const FOOD_TYPES = {
  dish: '正常料理',
  special: '特殊料理',
  drink: '饮品',
  event: '活动料理',
  ingredient: '食材',
  other: '其他',
}

const GAME_DATA_CATEGORIES = {
  damage_formula: '计算公式',
  reaction: '元素反应',
  stat: '游戏机制',
  gacha: '祈愿机制',
  resin: '体力机制',
  other: '其他',
}

const CHALLENGE_TYPES = {
  spiral_abyss: '深境螺旋',
  imaginarium_theater: '幻想真境剧诗',
  perilous_trail: '幽境危战',
}

const WISH_TYPES = {
  'character-event': '角色活动祈愿',
  'weapon-event': '武器活动祈愿',
  chronicled: '集录祈愿',
  standard: '常驻祈愿',
  beginner: '新手祈愿',
}

// ── 数据库数据源 ────────────────────────────────────────────────────
//
// 每条 source：
//   key     去重 / 调试用
//   category 归属分类
//   sql     只选需要的列（content 一律 substr，别把整本正文搬进内存）
//   map     行 → 搜索条目；返回 null 表示跳过
//
// 注意：老库可能缺表/缺列，加载方（GlobalSearch）逐条 try/catch，
// 一个数据源失败不影响其他分类。

export const SEARCH_SOURCES = [
  {
    key: 'characters',
    category: 'characters',
    sql: `SELECT id, name_zh, name_en, title_zh, rarity, affiliation, birthday, release_date,
                 description_zh, story, constellation_zh, dish_name, dish_description, dish_effect,
                 namecard_name, namecard_description, card_art, splash_art,
                 (SELECT name_zh FROM elements WHERE id = characters.element_id) AS element_name,
                 (SELECT GROUP_CONCAT(st.title_zh || ' ' || COALESCE(st.content, ''), ' ')
                    FROM character_stories st WHERE st.character_id = characters.id) AS stories_text,
                 (SELECT GROUP_CONCAT(t.name_zh || ' ' || COALESCE(t.description_zh, ''), ' ')
                    FROM character_talents t WHERE t.character_id = characters.id) AS talents_text,
                 (SELECT GROUP_CONCAT(c.name_zh || ' ' || COALESCE(c.description_zh, ''), ' ')
                    FROM character_constellations c WHERE c.character_id = characters.id) AS constellations_text,
                 (SELECT GROUP_CONCAT(o.name_zh || ' ' || COALESCE(o.description_zh, '') || ' ' || COALESCE(o.story_zh, ''), ' ')
                    FROM character_outfits o WHERE o.character_id = characters.id) AS outfits_text,
                 (SELECT GROUP_CONCAT(e.name || ' ' || COALESCE(e.content, ''), ' ')
                    FROM character_related_effects e WHERE e.character_id = characters.id) AS effects_text,
                 (SELECT GROUP_CONCAT(v.category || ' ' || v.title || ' ' || COALESCE(v.content, ''), ' ')
                    FROM character_voices v WHERE v.character_id = characters.id) AS voices_text
          FROM characters`,
    map: (row) => {
      if (!clean(row.name_zh)) return null
      const stars = rarityStars(row.rarity)
      return {
        id: `character:${row.id}`,
        category: 'characters',
        title: row.name_zh,
        subtitle: joinParts(row.title_zh, row.element_name, stars),
        description: clipText(row.description_zh, 100),
        image: row.card_art || row.splash_art || '',
        badge: stars,
        keywords: [
          row.name_en, row.title_zh, row.element_name, row.affiliation, row.birthday, row.release_date,
          row.description_zh, row.story, row.constellation_zh, row.dish_name, row.dish_description,
          row.dish_effect, row.namecard_name, row.namecard_description, row.stories_text,
          row.talents_text, row.constellations_text, row.outfits_text, row.effects_text, row.voices_text,
        ],
        route: `/characters/${row.id}`,
      }
    },
  },
  {
    key: 'weapons',
    category: 'weapons',
    sql: `SELECT id, name_zh, name_en, rarity, passive_name_zh, passive_description_zh,
                 refinement, story_zh, description_zh, secondary_stat, category, image, simple_art,
                 (SELECT name_zh FROM weapon_types WHERE id = weapons.weapon_type_id) AS weapon_type_name
          FROM weapons`,
    map: (row) => {
      if (!clean(row.name_zh)) return null
      const stars = rarityStars(row.rarity)
      return {
        id: `weapon:${row.id}`,
        category: 'weapons',
        title: row.name_zh,
        subtitle: joinParts(row.weapon_type_name, stars),
        description: clipText(row.passive_name_zh || row.description_zh, 100),
        image: row.simple_art || row.image || '',
        badge: stars,
        keywords: [
          row.name_en, row.weapon_type_name, row.passive_name_zh, row.passive_description_zh,
          row.description_zh, collectJsonText(row.refinement), row.story_zh, row.secondary_stat, row.category,
        ],
        route: `/weapons/${row.id}`,
      }
    },
  },
  {
    key: 'artifacts',
    category: 'artifacts',
    sql: `SELECT id, name_zh, name_en, max_rarity, description_zh, story_zh, source,
                 flower_description_zh, plume_description_zh, sands_description_zh,
                 goblet_description_zh, circlet_description_zh,
                 flower_name_zh, plume_name_zh, sands_name_zh, goblet_name_zh, circlet_name_zh,
                 flower_story_zh, plume_story_zh, sands_story_zh, goblet_story_zh, circlet_story_zh,
                 two_piece_bonus, four_piece_bonus, image, flower_image
          FROM artifacts`,
    map: (row) => {
      if (!clean(row.name_zh)) return null
      const stars = rarityStars(row.max_rarity)
      return {
        id: `artifact:${row.id}`,
        category: 'artifacts',
        title: row.name_zh,
        subtitle: stars ? `圣遗物套装 · ${stars}` : '圣遗物套装',
        description: clipText(row.two_piece_bonus || row.description_zh, 100),
        image: row.flower_image || row.image || '',
        badge: stars,
        keywords: [
          row.name_en, row.description_zh, row.story_zh, row.source, row.two_piece_bonus, row.four_piece_bonus,
          row.flower_description_zh, row.plume_description_zh, row.sands_description_zh,
          row.goblet_description_zh, row.circlet_description_zh,
          row.flower_name_zh, row.plume_name_zh, row.sands_name_zh, row.goblet_name_zh, row.circlet_name_zh,
          row.flower_story_zh, row.plume_story_zh, row.sands_story_zh, row.goblet_story_zh, row.circlet_story_zh,
        ],
        route: `/artifacts/${row.id}`,
      }
    },
  },
  {
    key: 'materials',
    category: 'materials',
    sql: `SELECT id, name_zh, name_en, type, rarity, description_zh, source, usage, image
          FROM materials`,
    map: (row) => {
      if (!clean(row.name_zh)) return null
      const type = MATERIAL_TYPES[row.type] || clean(row.type) || '材料'
      const stars = rarityStars(row.rarity)
      return {
        id: `material:${row.id}`,
        category: 'materials',
        title: row.name_zh,
        subtitle: joinParts(type, stars),
        description: clipText(row.description_zh || row.source, 100),
        image: row.image || '',
        badge: stars,
        keywords: [row.name_en, row.type, type, row.description_zh, row.source, row.usage],
        route: `/materials/${row.id}`,
      }
    },
  },
  {
    key: 'foods',
    category: 'foods',
    sql: `SELECT f.id, f.name_zh, f.name_en, f.type, f.rarity, f.category, f.description_zh,
                 f.effect, f.source, f.special_char, f.specialty, f.recipe_source, f.recipe_price,
                 f.wiki_title, f.image,
                 (SELECT GROUP_CONCAT(v.name_zh || ' ' || COALESCE(v.description_zh, '') || ' ' || COALESCE(v.effect, ''), ' ')
                    FROM food_variants v WHERE v.food_id = f.id) AS variant_text
          FROM foods f`,
    map: (row) => {
      if (!clean(row.name_zh)) return null
      const type = FOOD_TYPES[row.type] || clean(row.type) || '料理'
      const stars = rarityStars(row.rarity)
      return {
        id: `food:${row.id}`,
        category: 'foods',
        title: row.name_zh,
        subtitle: joinParts(type, row.category, stars),
        description: clipText(row.effect || row.description_zh, 100),
        image: row.image || '',
        badge: stars,
        keywords: [
          row.name_en, row.type, type, row.category, row.description_zh, row.effect, row.source,
          row.special_char, row.specialty, row.recipe_source, row.recipe_price, row.wiki_title,
          row.variant_text,
        ],
        route: `/foods/${row.id}`,
      }
    },
  },
  {
    key: 'books',
    category: 'books',
    sql: `SELECT b.id, b.name_zh, b.name_en, b.genre, b.country, b.version, b.author,
                 b.description_zh, b.source, b.source_type, b.related_chars, b.wiki_title, b.image,
                 (SELECT GROUP_CONCAT(v.title_zh || ' ' || COALESCE(v.description_zh, '') || ' ' ||
                                      COALESCE(v.content, '') || ' ' || COALESCE(v.author, ''), ' ')
                    FROM book_volumes v WHERE v.book_id = b.id) AS volume_text
          FROM books b`,
    map: (row) => {
      if (!clean(row.name_zh)) return null
      return {
        id: `book:${row.id}`,
        category: 'books',
        title: row.name_zh,
        subtitle: joinParts(row.genre, row.country, row.version, row.author),
        description: clipText(row.description_zh, 100),
        image: row.image || '',
        keywords: [
          row.name_en, row.genre, row.country, row.version, row.author, row.description_zh,
          row.source, row.source_type, row.related_chars, row.wiki_title, row.volume_text,
        ],
        route: `/books/${row.id}`,
      }
    },
  },
  {
    key: 'quests',
    category: 'quests',
    // 目录常驻基准库；正文在 quest.db，不参与内存索引（体量太大，改用阅读页 / 全局搜索按需检索）
    sql: `SELECT id, type, chapter_num, title, icon, image_title, route, quest_titles_json,
                 quest_count, line_count
          FROM quest_catalog`,
    map: (row) => {
      if (!clean(row.title)) return null
      const typeLabel = { aq: '魔神任务', lq: '传说任务', eq: '活动任务', wq: '世界任务', iq: '委托' }[row.type] || '任务'
      let titles = []
      try { titles = JSON.parse(row.quest_titles_json || '[]') } catch (_) {}
      return {
        id: `quest:${row.id}`,
        category: 'quests',
        title: row.title,
        subtitle: joinParts(typeLabel, row.chapter_num, row.image_title, row.route),
        description: row.quest_count > 0
          ? `${row.quest_count} 个任务 · ${row.line_count || 0} 条台词${titles.length ? `：${titles.slice(0, 3).join('、')}` : ''}`
          : '正文尚未同步',
        badge: typeLabel,
        keywords: [
          '旅记', '任务', '剧情', '对话', '考据', typeLabel, row.chapter_num, row.image_title, row.route,
          row.title, ...(Array.isArray(titles) ? titles : []),
        ],
        route: `/quests/${row.id}`,
      }
    },
  },
  {
    key: 'northland',
    category: 'northland',
    // 正文整体进入关键词：全局搜索要能命中任意一段考据，而不只是摘要
    // （全部词条正文合计约 30KB，放进内存索引没有压力）
    sql: `SELECT entry_key, parent_key, level, title, subtitle, path, summary, content, source_url
          FROM northland_entries`,
    map: (row) => {
      if (!clean(row.title)) return null
      const path = clean(row.path) || clean(row.title)
      const level = Number(row.level) || 1
      const kind = level === 1 ? '编' : level === 2 ? '章' : '节'
      return {
        id: `northland:${row.entry_key}`,
        category: 'northland',
        title: row.title,
        subtitle: path === row.title ? '北陆图书馆' : path,
        description: clipText(row.summary, 100),
        badge: kind,
        keywords: [
          '北陆图书馆', '原神考据', '提瓦特', row.path, row.subtitle,
          row.summary, row.content, row.source_url,
        ],
        action: { type: 'northland', data: { entryKey: row.entry_key } },
      }
    },
  },
  {
    key: 'wisehall',
    category: 'wisehall',
    // 按章节入索引：每节正文截 12000 字，既保留可检索的细节，又避免把整本书搬进内存
    sql: `SELECT s.section_key, s.page_key, s.title, s.level, s.anchor, s.summary,
                 substr(s.content, 1, 12000) AS content,
                 p.title AS page_title, p.subtitle AS page_subtitle, p.module, p.nation, p.source_url
          FROM wisehall_sections s
          JOIN wisehall_pages p ON p.page_key = s.page_key`,
    map: (row) => {
      const pageTitle = clean(row.page_title)
      if (!pageTitle) return null
      const level = Number(row.level) || 1
      const isIntro = level <= 1 || !clean(row.title)
      const title = isIntro ? pageTitle : clean(row.title)
      const badge = clean(row.nation) || (row.module === 'basiclore' ? '设定' : row.module === 'teyvathis' ? '通史' : '篇')
      return {
        id: `wisehall:${row.section_key}`,
        category: 'wisehall',
        title,
        subtitle: isIntro ? `日月全事 · 导语 · ${pageTitle}` : `《${pageTitle}》· ${clean(row.anchor) || '章节'}`,
        description: clipText(row.summary || row.content, 100),
        badge,
        keywords: [
          '智慧宫', '日月全事', pageTitle, row.page_subtitle, row.nation, row.module,
          row.anchor, row.summary, row.content, row.source_url,
        ],
        action: { type: 'wisehall', data: { pageKey: row.page_key, sectionKey: row.section_key } },
      }
    },
  },
  {
    // 日月全事的「时间线」是 17 行 × 22 列的矩阵，内容不在 wisehall_sections 里，
    // 单独列一个数据源：每个非空单元格一条，点开落到时间线并把该格滚到视野中央。
    key: 'wisehallTimeline',
    category: 'wisehall',
    sql: `SELECT row_index, col_start, colspan, nation, period, subperiod, heading, items_json
          FROM wisehall_timeline
          WHERE COALESCE(empty, 0) = 0
          ORDER BY row_index, col_start`,
    map: (row) => {
      const items = parseJsonArray(row.items_json).map(item => clean(item)).filter(Boolean)
      const heading = clean(row.heading)
      if (!heading && items.length === 0) return null
      const cellKey = `${Number(row.row_index)}:${Number(row.col_start)}`
      return {
        id: `wisehall-timeline:${cellKey}`,
        category: 'wisehall',
        title: heading || clipText(items[0], 40),
        subtitle: joinParts(row.nation, row.period, row.subperiod),
        description: clipText(items.join('；'), 110),
        badge: '时间线',
        keywords: [
          '时间线', '日月全事', '提瓦特历史', '各国历史',
          row.nation, row.period, row.subperiod, heading, items.join(' '),
        ],
        action: { type: 'wisehall', data: { pageKey: 'timeline', cellKey } },
      }
    },
  },
  {
    // 页尾注释是日月全事正文之外的一层内容（编者注、出处说明），
    // 只收不是纯链接的注释；点开落到该篇目，由定位高亮框出注释文字。
    key: 'wisehallFootnotes',
    category: 'wisehall',
    sql: `SELECT f.page_key, f.n, f.text, p.title AS page_title
          FROM wisehall_footnotes f
          LEFT JOIN wisehall_pages p ON p.page_key = f.page_key
          WHERE LENGTH(TRIM(COALESCE(f.text, ''))) > 0
            AND TRIM(f.text) NOT LIKE '[%'
            AND TRIM(f.text) NOT LIKE 'http%'
          ORDER BY f.page_key, f.n`,
    map: (row) => {
      const text = clean(row.text)
      if (!text) return null
      const pageTitle = clean(row.page_title)
      return {
        id: `wisehall-footnote:${row.page_key}:${row.n}`,
        category: 'wisehall',
        title: clipText(text, 54),
        subtitle: joinParts(pageTitle, `页尾注释 ${row.n}`),
        description: clipText(text, 160),
        badge: '注释',
        // 标题就是注释文字本身，命中时不会产生 _contentHit；
        // 但注释在页面末尾，必须定位过去，所以显式要求高亮。
        locate: true,
        keywords: ['注释', '脚注', '页尾注释', '日月全事', pageTitle, text],
        action: { type: 'wisehall', data: { pageKey: row.page_key } },
      }
    },
  },
  {
    key: 'websites',
    category: 'websites',
    sql: `SELECT id, title_zh, url, description_zh, icon, image FROM websites`,
    map: (row) => {
      if (!clean(row.title_zh)) return null
      return {
        id: `website:${row.id}`,
        category: 'websites',
        title: row.title_zh,
        subtitle: clean(row.url),
        description: clipText(row.description_zh, 100),
        image: row.icon || row.image || '',
        keywords: [row.url, row.description_zh],
        route: `/websites?detail=${row.id}`,
      }
    },
  },
  {
    key: 'gameData',
    category: 'gameData',
    sql: `SELECT id, category, title_zh, content, tags, images, tables
          FROM game_data`,
    map: (row) => {
      if (!clean(row.title_zh)) return null
      const images = parseJsonArray(row.images)
      const gallery = images.map(i => (typeof i === 'string' ? i : i?.filename)).filter(Boolean)
      const category = GAME_DATA_CATEGORIES[row.category] || clean(row.category) || '游戏数据'
      return {
        id: `gamedata:${row.id}`,
        category: 'gameData',
        title: row.title_zh,
        subtitle: category,
        description: clipText(row.content, 100),
        image: gallery[0] || '',
        badge: category,
        keywords: [
          row.category, category, row.content,
          collectJsonText(row.tags), collectJsonText(row.tables),
        ],
        route: `/data?detail=${row.id}`,
      }
    },
  },
  {
    key: 'challenges',
    category: 'challenges',
    sql: `SELECT id, version, type, name_zh, start_date, end_date, description_zh,
                 moon_blessing, upper_buff, lower_buff,
                 (SELECT GROUP_CONCAT(b.boss_name || ' ' || COALESCE(b.details, '') || ' ' ||
                                      COALESCE(b.advantages, '') || ' ' || COALESCE(b.disadvantages, '') || ' ' ||
                                      COALESCE(b.hidden_info, ''), ' ')
                    FROM perilous_trail_bosses b WHERE b.challenge_id = challenges.id) AS bosses_text,
                 (SELECT GROUP_CONCAT(COALESCE(f.enemies_data, ''), ' ')
                    FROM spiral_abyss_floors f WHERE f.challenge_id = challenges.id) AS floors_text,
                 (SELECT GROUP_CONCAT(COALESCE(s.enemy_config, '') || ' ' || COALESCE(s.recommended_elements, '') || ' ' ||
                                      COALESCE(s.opening_characters, '') || ' ' || COALESCE(s.special_guests, ''), ' ')
                    FROM imaginarium_theater_seasons s WHERE s.challenge_id = challenges.id) AS theater_text
          FROM challenges`,
    map: (row) => {
      const type = CHALLENGE_TYPES[row.type] || clean(row.type) || '挑战'
      const title = clean(row.name_zh) || `${row.version || ''} ${type}`.trim()
      if (!title) return null
      return {
        id: `challenge:${row.id}`,
        category: 'challenges',
        title,
        subtitle: joinParts(type, row.version && `v${row.version}`, row.start_date && `${row.start_date} ~ ${row.end_date || '?'}`),
        description: clipText(row.description_zh || row.moon_blessing, 100),
        badge: row.version ? `v${row.version}` : type,
        keywords: [
          row.version, row.type, type, row.description_zh, row.moon_blessing, row.upper_buff,
          row.lower_buff, row.start_date, row.end_date, row.bosses_text, row.floors_text, row.theater_text,
        ],
        // ?type= 切页签；?focus= 让目标期滚进视野（页内搜索/视图会被重置）
        route: `/challenges?type=${encodeURIComponent(row.type || 'perilous_trail')}&focus=${row.id}`,
      }
    },
  },
  {
    key: 'enemies',
    category: 'enemies',
    sql: `SELECT a.id, a.name_zh, a.title, a.category, a.element, a.description, a.local_image,
                 a.map_kind,
                 (SELECT COUNT(*) FROM enemy_appearances ap WHERE ap.enemy_id = a.id) AS app_count,
                 (SELECT GROUP_CONCAT(DISTINCT ap.version) FROM enemy_appearances ap WHERE ap.enemy_id = a.id) AS versions,
                 (SELECT GROUP_CONCAT(DISTINCT ap.mode) FROM enemy_appearances ap WHERE ap.enemy_id = a.id) AS modes,
                 (SELECT COUNT(*) FROM enemy_locations l WHERE l.enemy_id = a.id) AS loc_count
          FROM enemy_archive a`,
    map: (row) => {
      const name = clean(row.name_zh)
      if (!name) return null
      const modeLabel = String(row.modes || '').split(',').filter(Boolean)
        .map(m => CHALLENGE_TYPES[m] || m).join(' / ')
      const category = clean(row.category) || '敌人'
      return {
        id: `enemy:${row.id}`,
        category: 'enemies',
        title: name,
        subtitle: joinParts(category, row.title, modeLabel, row.loc_count ? `${row.loc_count} 处标点` : ''),
        description: clipText(row.description, 100),
        badge: row.element || category,
        image: row.local_image || '',
        keywords: [
          name, row.title, row.category, row.element, row.description, row.map_kind,
          row.versions, row.modes, modeLabel,
        ],
        route: `/enemies?detail=${encodeURIComponent(row.id)}`,
      }
    },
  },
  {
    key: 'wishes',
    category: 'wishes',
    sql: `SELECT w.id, w.version, w.phase, w.banner_type, w.name_zh, w.start_date, w.end_date,
                 w.description_zh,
                 (SELECT GROUP_CONCAT(b.name_zh, ' / ') FROM wish_banners b WHERE b.wish_id = w.id) AS banner_names,
                 (SELECT GROUP_CONCAT(CASE WHEN wbi.item_type = 'character'
                                            THEN (SELECT name_zh FROM characters WHERE id = wbi.item_id)
                                            ELSE (SELECT name_zh FROM weapons WHERE id = wbi.item_id) END, ' ')
                    FROM wish_banner_items wbi
                    WHERE wbi.banner_id IN (SELECT id FROM wish_banners WHERE wish_id = w.id)) AS featured_names,
                 (SELECT GROUP_CONCAT(CASE WHEN r.item_type = 'character'
                                            THEN (SELECT name_zh FROM characters WHERE id = r.item_id)
                                            ELSE (SELECT name_zh FROM weapons WHERE id = r.item_id) END, ' ')
                    FROM wish_rate_ups r WHERE r.wish_id = w.id) AS rateup_names
          FROM wishes w`,
    map: (row) => {
      const type = WISH_TYPES[row.banner_type] || clean(row.banner_type) || '祈愿'
      const title = clean(row.name_zh) || `${row.version || ''} · 第${row.phase || 1}期`.trim()
      if (!title) return null
      return {
        id: `wish:${row.id}`,
        category: 'wishes',
        title,
        subtitle: joinParts(type, row.version && `v${row.version}`, row.phase && `第${row.phase}期`),
        description: clipText(row.banner_names, 100),
        badge: row.version ? `v${row.version}` : type,
        keywords: [
          row.version, row.phase, row.banner_type, type, row.banner_names, row.featured_names,
          row.rateup_names, row.description_zh, row.start_date, row.end_date,
        ],
        route: `/wishes?focus=${row.id}`,
      }
    },
  },
  {
    // Changelog 板块：每个游戏版本一条，正文是「这个版本新增了谁 / 什么」。
    // 版本号本身是标题（搜 5.2 直接命中），新增条目名进 keywords，方便从
    // 角色 / 武器名反查「这件东西是哪个版本加的」。
    key: 'changelog',
    category: 'changelog',
    sql: `SELECT v.version,
                 (SELECT GROUP_CONCAT(t.tag, ' / ') FROM version_tags t WHERE t.version = v.version) AS tag_text,
                 (SELECT COUNT(*) FROM version_additions a WHERE a.version = v.version) AS addition_count,
                 (SELECT GROUP_CONCAT(c.name_zh, ' ') FROM version_additions a
                    JOIN characters c ON c.id = a.item_id
                   WHERE a.version = v.version AND a.item_type = 'character') AS character_names,
                 (SELECT GROUP_CONCAT(w.name_zh, ' ') FROM version_additions a
                    JOIN weapons w ON w.id = a.item_id
                   WHERE a.version = v.version AND a.item_type = 'weapon') AS weapon_names,
                 (SELECT GROUP_CONCAT(ar.name_zh, ' ') FROM version_additions a
                    JOIN artifacts ar ON ar.id = a.item_id
                   WHERE a.version = v.version AND a.item_type = 'artifact') AS artifact_names,
                 (SELECT GROUP_CONCAT(m.name_zh, ' ') FROM version_additions a
                    JOIN materials m ON m.id = a.item_id
                   WHERE a.version = v.version AND a.item_type = 'material') AS material_names,
                 (SELECT GROUP_CONCAT(o.name_zh, ' ') FROM version_additions a
                    JOIN character_outfits o ON o.id = a.item_id
                   WHERE a.version = v.version AND a.item_type = 'outfit') AS outfit_names,
                 (SELECT GROUP_CONCAT(g.title_zh, ' ') FROM version_additions a
                    JOIN game_data g ON g.id = a.item_id
                   WHERE a.version = v.version AND a.item_type = 'game_data') AS game_data_titles,
                 (SELECT GROUP_CONCAT(ws.name_zh, ' ') FROM version_additions a
                    JOIN wishes ws ON ws.id = a.item_id
                   WHERE a.version = v.version AND a.item_type = 'wish') AS wish_names
          FROM (SELECT version FROM version_tags
                UNION
                SELECT version FROM version_additions) v
          ORDER BY v.version`,
    map: (row) => {
      const version = clean(row.version)
      if (!version) return null
      const groups = [
        ['角色', row.character_names],
        ['武器', row.weapon_names],
        ['圣遗物', row.artifact_names],
        ['衣装', row.outfit_names],
        ['物品', row.material_names],
        ['数据', row.game_data_titles],
        ['祈愿', row.wish_names],
      ]
        .map(([label, text]) => [label, plainText(text)])
        .filter(([, text]) => text)
      const allNames = groups.map(([, text]) => text).join(' ')
      const count = Number(row.addition_count) || 0
      const subtitle = clipText(
        joinParts(count > 0 ? `${count} 项新增` : '', allNames),
        64,
      ) || '版本更新'
      const description = clipText(
        groups.map(([label, text]) => `${label}：${text}`).join('；'),
        180,
      )
      return {
        id: `changelog:${version}`,
        category: 'changelog',
        title: version,
        subtitle,
        description,
        // 版本号 + 版本号的各种常见写法：「5.2」「v5.2」「5.2版本」「版本5.2」
        keywords: [
          version, `v${version}`, `${version}版本`, `版本${version}`,
          row.tag_text, allNames,
          // 让「版本 5.2」这类带空格的自然查询也能命中
          '版本', '版本更新', '版本记录',
        ],
        route: `/changelog?version=${encodeURIComponent(version)}`,
      }
    },
  },
  {
    key: 'markers',
    category: 'markers',
    api: 'mapQuery',
    sql: `SELECT mp.id AS placement_id, mp.map_id, mp.world_x, mp.world_y, mp.custom_name,
                 m.name_zh, m.category, m.image_filename, mm.name_zh AS map_name
          FROM map_marker_placements mp
          LEFT JOIN map_markers m ON m.id = mp.marker_id
          LEFT JOIN map_maps mm ON mm.id = mp.map_id
          LIMIT 5000`,
    map: (row) => {
      const title = clean(row.custom_name) || clean(row.name_zh)
      if (!title) return null
      return {
        id: `marker:${row.placement_id}`,
        category: 'markers',
        title,
        subtitle: joinParts(row.map_name, row.category),
        description: '',
        image: row.image_filename || '',
        keywords: [row.name_zh, row.custom_name, row.category, row.map_name],
        action: {
          type: 'marker',
          data: {
            mapId: row.map_id,
            placementId: row.placement_id,
            // 坐标坏了就别硬飞：保留 mapId/placementId，让摹忆中枢按默认视图打开
            worldX: Number.isFinite(Number(row.world_x)) ? Number(row.world_x) : undefined,
            worldY: Number.isFinite(Number(row.world_y)) ? Number(row.world_y) : undefined,
            markerName: title,
          },
        },
      }
    },
  },
  {
    // 地图地名：摹忆中枢里标注在坐标上的地名文本（「风起地」「果酒湖」…）。
    // 它不是用户放的标点，但同样带世界坐标，点开照样飞过去，所以归进「地图标点」。
    key: 'mapText',
    category: 'markers',
    api: 'mapQuery',
    sql: `SELECT mt.id, mt.map_id, mt.text, mt.world_x, mt.world_y, mm.name_zh AS map_name
          FROM map_textboxes mt
          JOIN map_maps mm ON mm.id = mt.map_id
          ORDER BY mt.map_id, mt.text
          LIMIT 3000`,
    map: (row) => {
      const title = clean(row.text)
      if (!title) return null
      return {
        id: `maptext:${row.id}`,
        category: 'markers',
        title,
        subtitle: joinParts(row.map_name, '地名'),
        description: '',
        keywords: [row.map_name, '地名', '地图文本'],
        action: {
          type: 'marker',
          data: {
            mapId: row.map_id,
            worldX: Number.isFinite(Number(row.world_x)) ? Number(row.world_x) : undefined,
            worldY: Number.isFinite(Number(row.world_y)) ? Number(row.world_y) : undefined,
            markerName: title,
          },
        },
      }
    },
  },
]

// ── 索引构建 / 检索 / 排序 ──────────────────────────────────────────

/** 静态条目 → 搜索条目（apps 为 appRegistry 里的对象数组） */
export function buildStaticSearchItems(apps = [], appKeywords = APP_KEYWORDS) {
  const pages = STATIC_PAGES.map(p => ({
    ...p,
    category: 'pages',
    badge: '板块',
  }))
  const settings = STATIC_SETTINGS.map(s => ({
    ...s,
    category: 'settings',
    badge: '设置',
  }))
  const appItems = (apps || []).filter(Boolean).map(app => ({
    id: `app:${app.id}`,
    category: 'apps',
    title: app.name,
    subtitle: app.id === 'library' ? '全部程序 · 资源库' : app.system ? '系统工具 · Dock' : '小程序 · 终端',
    description: '',
    // 图标是 React 组件，这里原样带过去，由 UI 渲染；纯逻辑不碰它
    app,
    badge: app.system ? '系统' : '小程序',
    keywords: [app.id, ...(appKeywords?.[app.id] || [])],
    action: { type: app.id === 'library' ? 'library' : 'app', app },
  }))
  return [...pages, ...appItems, ...settings]
}

/**
 * 预计算检索字段。只做一次（索引加载后），之后每次敲字都复用。
 * @param {Array} items 原始搜索条目
 */
export function buildSearchIndex(items = []) {
  return (items || [])
    .filter(item => item && clean(item.title))
    .map(item => {
      const meta = CATEGORY_BY_KEY[item.category] || {}
      const subtitle = plainText(item.subtitle)
      const description = plainText(item.description)
      const keywords = (Array.isArray(item.keywords) ? item.keywords : [item.keywords])
        .map(plainText)
        .filter(Boolean)
      const title = clean(item.title)
      const searchText = [
        title, subtitle, description, ...keywords, meta.label, item.badge,
      ].filter(Boolean).join(' ').toLowerCase()
      // 拼音只索引标题。副标题 / 关键词也展开的话，7700 条索引的构建时间会从
      // 约 110ms 涨到 2s 以上（多音字笛卡尔积），打开搜索会明显卡顿；这些字段
      // 仍可走原文/英文匹配，核心的“输入拼音找名称”只需要标题。
      const pinyinSources = [title].filter(Boolean)
      const pinyinParts = pinyinSources.map(buildPinyinFields)
      const pinyinFields = {
        pinyin: pinyinParts.map(part => part.pinyin).filter(Boolean).join(' '),
        initials: pinyinParts.map(part => part.initials).filter(Boolean).join(' '),
      }
      const titlePinyin = buildPinyinFields(title)
      return {
        ...item,
        title,
        titleText: title.toLowerCase(),
        subtitle,
        description,
        categoryLabel: meta.label || item.category,
        searchText,
        // 去空白的检索串：让 "hutao" 也能命中 "Hu Tao"（英文名 / 拼音常见输入习惯）
        searchCompact: searchText.replace(/\s+/g, ''),
        // 拼音全拼 / 首字母：多音字已展开成多个候选串，用空格分隔
        searchPinyin: pinyinFields.pinyin,
        searchInitials: pinyinFields.initials,
        titlePinyin: titlePinyin.pinyin,
        titleInitials: titlePinyin.initials,
      }
    })
}

/** 查询归一化：小写、折叠空白（中文不需要分词，按子串命中） */
export function normalizeQuery(value) {
  return String(value ?? '').trim().toLowerCase().replace(/\s+/g, ' ')
}

/**
 * 单条打分。0 = 不命中（调用方直接丢掉）。
 * 名称命中权重远高于描述，避免「胡桃」搜出一堆正文里顺带提到她的资料。
 */
export function scoreSearchItem(item, query) {
  const q = normalizeQuery(query)
  if (!q) return 0
  const terms = q.split(' ').filter(Boolean)
  if (!item || !item.searchText) return 0
  const title = item.titleText || ''
  const subtitle = (item.subtitle || '').toLowerCase()
  const compactQuery = q.replace(/\s+/g, '')
  // 去空白命中：'hu tao' / 'hutao' 都能匹配同一条英文名
  const compactHit = !!(item.searchCompact && item.searchCompact.includes(compactQuery))
  const pinyinQuery = isPinyinQuery(compactQuery)
  const pinyinFullHit = !!(pinyinQuery && item.searchPinyin && item.searchPinyin.includes(compactQuery))
  const pinyinInitialHit = !!(pinyinQuery && compactQuery.length >= 2 && item.searchInitials && item.searchInitials.includes(compactQuery))
  const pinyinHit = pinyinFullHit || pinyinInitialHit
  let score = 0
  for (const term of terms) {
    if (!item.searchText.includes(term) && !compactHit && !pinyinHit) return 0
    if (title === term) score += 1000
    else if (title.startsWith(term)) score += 640
    else if (title.includes(term)) score += 460
    if (subtitle.includes(term)) score += 90
    score += 24
  }
  if (compactHit) score += 30
  if (pinyinFullHit) {
    // 全拼命中名称优先于只在别名 / 关键词里命中
    score += (item.titlePinyin || '').includes(compactQuery) ? 780 : 160
  }
  if (pinyinInitialHit) {
    score += (item.titleInitials || '').includes(compactQuery) ? 560 : 120
  }
  // 整串与名称完全一致再奖一次（多词查询时 name===q 不会命中上面那条）
  if (title === q) score += 420
  return score
}

const collator = (() => {
  try {
    return new Intl.Collator('zh-Hans-CN', { sensitivity: 'base', numeric: true })
  } catch (_) {
    return { compare: (a, b) => String(a).localeCompare(String(b)) }
  }
})()

function compareByCategoryThenName(a, b) {
  const ca = CATEGORY_ORDER[a.category] ?? 999
  const cb = CATEGORY_ORDER[b.category] ?? 999
  if (ca !== cb) return ca - cb
  return collator.compare(a.title, b.title)
}

/**
 * 检索（不含分类筛选）。
 * @returns {Array} 带 _score 的结果；空查询返回全部（按分类 + 名称），供快捷入口用
 */
export function searchAll(items, query) {
  const q = normalizeQuery(query)
  if (!q) {
    return [...items].sort(compareByCategoryThenName).map(item => ({ ...item, _score: 0 }))
  }
  const terms = q.split(' ').filter(Boolean)
  const out = []
  for (const item of items) {
    const score = scoreSearchItem(item, q)
    if (score <= 0) continue
    // 名称 / 副标题都没命中、只在长正文里命中时给 UI 一个「内容」提示，
    // 否则用户会疑惑「为什么搜这个词会出来这条」。
    const title = item.titleText || ''
    const subtitle = (item.subtitle || '').toLowerCase()
    const categoryText = String(item.categoryLabel || '').toLowerCase()
    const badgeText = String(item.badge || '').toLowerCase()
    const compactQuery = q.replace(/\s+/g, '')
    const pinyinDirect = isPinyinQuery(compactQuery) && (
      (item.searchPinyin || '').includes(compactQuery) ||
      (item.searchInitials || '').includes(compactQuery)
    )
    const directHit = pinyinDirect || terms.some(term =>
      title.includes(term) || subtitle.includes(term) ||
      categoryText.includes(term) || badgeText.includes(term))
    out.push({ ...item, _score: score, _contentHit: !directHit })
  }
  out.sort((a, b) => b._score - a._score || compareByCategoryThenName(a, b))
  return out
}

/** 分类筛选 + 排序。relevance 已经由 searchAll 排好；另外两种在这里重排。 */
export function searchResults(items, query, { category = 'all', sort = 'relevance' } = {}) {
  let results = searchAll(items, query)
  if (category && category !== 'all') {
    results = results.filter(item => item.category === category)
  }
  if (sort === 'category') {
    // 先按分类顺序成组，组内保持相关度；同分再按名称
    results.sort((a, b) => {
      const ca = CATEGORY_ORDER[a.category] ?? 999
      const cb = CATEGORY_ORDER[b.category] ?? 999
      return ca - cb || b._score - a._score || collator.compare(a.title, b.title)
    })
  } else if (sort === 'name') {
    results.sort((a, b) => collator.compare(a.title, b.title))
  }
  return results
}

/** 分类计数：用于筛选条上的数字 */
export function countByCategory(results) {
  const counts = { all: results.length }
  for (const item of results) {
    counts[item.category] = (counts[item.category] || 0) + 1
  }
  return counts
}

/** 分组：按分类排序视图 / 画廊分区用 */
export function groupByCategory(results) {
  const groups = new Map()
  for (const item of results) {
    if (!groups.has(item.category)) groups.set(item.category, [])
    groups.get(item.category).push(item)
  }
  return [...groups.entries()]
    .sort((a, b) => (CATEGORY_ORDER[a[0]] ?? 999) - (CATEGORY_ORDER[b[0]] ?? 999))
    .map(([key, items]) => ({
      key,
      label: CATEGORY_BY_KEY[key]?.label || key,
      items,
    }))
}

/** 分类展示文案（分类键未知时回退成原始值） */
export function categoryLabel(key) {
  return CATEGORY_BY_KEY[key]?.label || key || ''
}

// 哪些分类点开后要在目标页 / 阅读器里「定位正文」。
// 板块、小程序、设置没有可定位的正文；地图标点有自己的飞行动作。
export const CONTENT_LOCATE_CATEGORIES = new Set([
  'characters', 'weapons', 'artifacts', 'materials', 'foods', 'books',
  'wishes', 'challenges', 'gameData', 'websites',
  // 旅记正文命中：点开后落到 /quests/<章节>?q=<词>&step=<锚点>，由阅读页
  // 自动发起页内查找，并由 SearchHighlightHost 只高亮命中的步骤 / 任务块。
  'quests',
  // 智慧宫（日月全事 / 通史 / 设定）不是独立路由：它以窗口形式挂在 /terminal 上，
  // 阅读器正文带 [data-search-highlight-scope]，所以借用 /terminal 当定位宿主页。
  'wisehall',
])

/**
 * 内容命中时，这条结果应该把「定位信号」落到哪个路由上。
 *
 *   · 普通条目用它自己的 route；
 *   · 智慧宫这类窗口型条目没有 route，统一落到宿主页 /terminal；
 *   · 挑战页正文在右侧详情栏，多带 locate=1 让页面先把目标期次展开再定位。
 *
 * 返回空串表示这条结果没有可定位的宿主页（调用方就不该记录高亮信号）。
 */
export function resolveLocateRoute(item, hostRoute = '/terminal') {
  if (!item) return ''
  const route = item.route || (item.category === 'wisehall' ? hostRoute : '')
  if (!route) return ''
  if (item._contentHit && item.category === 'challenges') {
    return `${route}${route.includes('?') ? '&' : '?'}locate=1`
  }
  return route
}
