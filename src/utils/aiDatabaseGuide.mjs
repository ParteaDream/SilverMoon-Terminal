/**
 * AI 数据库导览（本地侧知识层）
 *
 * 目标：AI 拿到任何数据任务时，先知道「去哪个领域、哪张表、怎么连表」，
 * 再用 search_database_schema / describe_database_table 精确确认，最后才写 SQL。
 * 这份导览会作为系统提示词的「导航简报」注入，并可通过 get_database_guide 工具取全文。
 *
 * 维护约定：
 *   · 新增表 / 改表时，同步补 TABLE_NOTES 与 TASK_ROUTING；
 *   · 只写稳定语义与关联，不复制整份 DDL（实际列以 ai-get-schema 的 metadata 为准）；
 *   · 面向使用者描述「这张表能回答什么问题」，不要写实现细节。
 */

export const DOMAIN_ORDER = [
  '角色与养成',
  '武器',
  '圣遗物与实战',
  '材料',
  '食物',
  '书籍',
  '祈愿',
  '挑战与版本',
  '世界与机制',
  '地图',
  '世界树',
  '提瓦特实战分析局',
  '北陆图书馆',
  '日月全事',
  '旅记',
  '养成计算器',
  '其他本地数据',
  '数据库底层',
]

/** 任务 → 表的路由表；brief 与全文共用 */
export const TASK_ROUTING = [
  { label: '角色基础 / 属性 / 突破', tables: ['characters', 'elements', 'weapon_types', 'regions'], hint: 'characters 一行一个角色，hp_90/atk_90/def_90 等为白值，ascension_* 为突破属性。' },
  { label: '角色天赋 / 技能倍率', tables: ['character_talents', 'talent_levels'], hint: 'skill_table 是 JSON；talent_levels.talent_id 关联 character_talents.id。' },
  { label: '命座 / 故事 / 语音 / 时装 / 角色相关效果', tables: ['character_constellations', 'character_stories', 'character_voices', 'character_outfits', 'character_related_effects'], hint: '都用 character_id 关联 characters.id。' },
  { label: '角色 / 武器培养材料', tables: ['character_ascension_materials', 'character_talent_materials', 'weapon_ascension_materials', 'materials'], hint: 'quantity/quantities 是 JSON，键为阶段；material_id 关联 materials.id。' },
  { label: '武器 / 武器类型 / 被动', tables: ['weapons', 'weapon_types'], hint: 'secondary_stat / max_secondary_stat_value 可能是 "11%" 字符串；category 为武器/武器装扮/TPS。' },
  { label: '圣遗物套装 / 部位 / 故事', tables: ['artifacts'], hint: '两件套/四件套在 two_piece_bonus / four_piece_bonus；主词条数值不在库内，在 src/data/artifact-main-stats.json。' },
  { label: '材料来源 / 用途', tables: ['materials'], hint: 'type / rarity / source / usage；与其他表的 material_id 关联。' },
  { label: '食物 / 食谱 / 变体 / 食材', tables: ['foods', 'food_variants', 'food_materials'], hint: 'food_variants.food_id、food_materials.food_id 关联 foods.id。' },
  { label: '书籍 / 卷 / 正文', tables: ['books', 'book_volumes'], hint: 'book_volumes.book_id 关联 books.id；正文在 content，可能很长。' },
  { label: '祈愿卡池 / UP / 历史记录', tables: ['wishes', 'wish_banners', 'wish_banner_items', 'wish_rate_ups', 'gacha_archives', 'gacha_items', 'wish_analysis_plans', 'wish_sim_archives'], hint: 'wishes 是卡池主表；gacha_items 是用户抽卡记录；archive/plan 是本地存档 JSON。' },
  { label: '挑战 / 深渊 / 剧诗 / 危战', tables: ['challenges', 'spiral_abyss_floors', 'imaginarium_theater_seasons', 'perilous_trail_bosses'], hint: 'challenge_id 关联 challenges.id；危战 resistances/details 是 JSON。' },
  { label: '版本 / 新增内容', tables: ['version_tags', 'version_additions', 'version_meta'], hint: 'version 为 TEXT（注意 7.2 < 7.10）；item_type/item_id 指向角色/武器等。' },
  { label: '游戏机制 / 元素反应 / 敌人', tables: ['game_data', 'element_reactions', 'enemies'], hint: 'game_data 是分类条目；element_reactions.elements 是 JSON；敌人独立表。' },
  { label: '网站 / 关联链接', tables: ['websites', 'related_links'], hint: 'related_links 是 source_type/source_id → target_type/target_id 的多态关联。' },
  { label: '地图 / 标点 / 文本框', tables: ['map_maps', 'map_markers', 'map_marker_placements', 'map_textboxes', 'map_global_defaults', 'map_user_config'], hint: 'map_maps.id 是文本主键；marker_id 关联 map_markers.id；layer_id 对 config.layers[].id（JSON，不是外键）。' },
  { label: '世界树账号 / GOOD / 配装方案', tables: ['genshin_accounts', 'good_snapshots', 'worldtree_build_configs', 'worldtree_artifact_plans'], hint: 'genshin_accounts.data_json 是米游社完整响应；good_snapshots.text 是原始 GOOD JSON；配装方案在 plans_json。' },
  { label: '实战分析局 / 增减益包 / 测试组合', tables: ['combat_lab_loadouts', 'combat_buff_packages', 'combat_test_combinations'], hint: 'loadout.data_json 含角色基础值/武器/圣遗物/面板/分析配置；包和组合的 data_json 是配置。' },
  { label: '北陆图书馆词条', tables: ['northland_entries', 'northland_meta'], hint: 'entry_key 是路径主键；parent_key 组树；content 是 Markdown 风格正文。' },
  { label: '日月全事篇目 / 章节', tables: ['wisehall_pages', 'wisehall_sections', 'wisehall_meta'], hint: 'page_key 关联篇目；sections.section_key 形如 page_key#i；parent_key 保留层级；content 是 Markdown 风格正文。' },
  { label: '日月全事时间线', tables: ['wisehall_timeline', 'wisehall_meta'], hint: 'row_index 是原站行号；col_start/colspan 对齐九国矩阵；items_json 是该格事件列表。' },
  { label: '日月全事脚注 / 引用', tables: ['wisehall_footnotes', 'wisehall_sections'], hint: 'wisehall_footnotes.(page_key,n) 对应正文 ^[n]。' },
  { label: '旅记目录 / 章节统计', tables: ['quest_catalog'], hint: '章节元信息常驻基准库：type=aq/lq/eq/wq/iq，chapter_num/title/icon，quest_count/line_count 为已同步统计。' },
  { label: '旅记任务与对话正文', tables: ['quest_chapters', 'quests', 'quest_steps'], hint: '正文在独立的 quest.db，必须用 query_quest_database 查询，不能与基准库 JOIN；台词在 quest_steps.lines_json（JSON：role/text/black/alt/kind）。' },
  { label: '旅记正文库状态', tables: ['quest_meta'], hint: 'quest.db 的同步时间与总量；未装载时 query_quest_database 会返回提示。' },
  { label: '养成计算器进度', tables: ['traincalc_states'], hint: 'entity_key 形如 char_10000046 / weapon_13501 / ui；data_json 存区间与已有材料。' },
  { label: '银行 / 备忘录 / 神区 / 祈愿模拟 / AI 会话', tables: ['northlandbank_records', 'betamemo_tasks', 'shenqu_archives', 'shenqu_custom_items', 'wish_sim_archives', 'wish_analysis_plans', 'ai_conversations'], hint: '大多是 id + data_json 的本地存档；这些表在 user.db，query_database 会按表自动路由（user.db 不存在时会按需创建），不要因为基准库 schema 里没有就放弃查询。' },
]

/**
 * 表级导览。
 * keys 写用户/模型最该先看的列；relations 写关联；keywords 用于本地 schema 搜索。
 */
export const TABLE_NOTES = {
  characters: {
    domain: '角色与养成',
    purpose: '角色主表：基础信息、80/90/95/100 级白值、突破属性、立绘/头像/名片、特殊料理、当前时装引用。',
    keys: 'id, name_zh, name_en, rarity, element_id, weapon_type_id, region_id, hp_90, atk_90, def_90, ascension_stat, ascension_stat_value, ascension_stats, active_outfit_id',
    relations: 'element_id→elements.id；weapon_type_id→weapon_types.id；region_id→regions.id；被 character_* 各表用 character_id 引用。',
    keywords: ['角色', '人物', '面板', '白值', '属性', '突破', '基础生命', '基础攻击', '基础防御', '头像', '立绘', '名片', '生日', '上线', '元素', '武器类型'],
    example: "SELECT id, name_zh, rarity, hp_90, atk_90, def_90, ascension_stats FROM characters WHERE name_zh LIKE '%胡桃%';",
  },
  elements: {
    domain: '角色与养成',
    purpose: '七元素字典：中文/英文名、配色、图标。',
    keys: 'id, name_zh, name_en, color, icon',
    relations: '被 characters.element_id、character_constellations.element_id、元素反应等引用。',
    keywords: ['元素', '火', '水', '冰', '雷', '风', '岩', '草', 'Pyro'],
    example: 'SELECT id, name_zh, name_en FROM elements ORDER BY id;',
  },
  weapon_types: {
    domain: '角色与养成',
    purpose: '武器类型字典：单手剑 / 双手剑 / 长柄武器 / 弓 / 法器。',
    keys: 'id, name_zh, name_en, icon',
    relations: '被 characters.weapon_type_id、weapons.weapon_type_id 引用。',
    keywords: ['武器类型', '单手剑', '双手剑', '长柄', '弓', '法器'],
    example: 'SELECT * FROM weapon_types;',
  },
  regions: {
    domain: '角色与养成',
    purpose: '地区字典：蒙德 / 璃月 / 稻妻 / 须弥 / 枫丹 / 纳塔 / 至冬等。',
    keys: 'id, name_zh, name_en',
    relations: '被 characters.region_id 引用。',
    keywords: ['地区', '国家', '蒙德', '璃月', '稻妻', '须弥', '枫丹', '纳塔', '至冬'],
    example: 'SELECT * FROM regions;',
  },
  character_talents: {
    domain: '角色与养成',
    purpose: '角色天赋 / 技能：普攻、战技、爆发、固有天赋、被动；skill_table 是倍率表 JSON。',
    keys: 'id, character_id, type, name_zh, description_zh, skill_table, sort_order',
    relations: 'character_id→characters.id；talent_levels.talent_id→本表 id。',
    keywords: ['天赋', '技能', '倍率', '普攻', '战技', '爆发', '被动', '固有天赋', 'skill_table'],
    example: "SELECT t.name_zh, t.type, t.skill_table FROM character_talents t JOIN characters c ON c.id=t.character_id WHERE c.name_zh='胡桃';",
  },
  talent_levels: {
    domain: '角色与养成',
    purpose: '天赋等级参数表：每级对应一组倍率参数（JSON 数组）。',
    keys: 'id, talent_id, level, params',
    relations: 'talent_id→character_talents.id。',
    keywords: ['天赋等级', '倍率参数', '等级', 'params'],
    example: 'SELECT level, params FROM talent_levels WHERE talent_id=? ORDER BY level;',
  },
  character_constellations: {
    domain: '角色与养成',
    purpose: '命之座 1–6 名称、描述与图标。',
    keys: 'id, character_id, level, name_zh, description_zh, icon',
    relations: 'character_id→characters.id。',
    keywords: ['命座', '命之座', 'C1', 'C6', 'constellation'],
    example: "SELECT level, name_zh, description_zh FROM character_constellations WHERE character_id=(SELECT id FROM characters WHERE name_zh='胡桃') ORDER BY level;",
  },
  character_stories: {
    domain: '角色与养成',
    purpose: '角色故事：标题 + 正文（背景故事分篇）。',
    keys: 'id, character_id, title_zh, content, sort_order',
    relations: 'character_id→characters.id。',
    keywords: ['角色故事', '背景故事', '故事', 'story'],
    example: 'SELECT title_zh, content FROM character_stories WHERE character_id=? ORDER BY sort_order;',
  },
  character_voices: {
    domain: '角色与养成',
    purpose: '角色语音：按页签分类的中文语音文字与 wiki 来源。',
    keys: 'id, character_id, category, title, content, sort_order, source_url',
    relations: 'character_id→characters.id。',
    keywords: ['语音', '台词', 'CV', '角色语音'],
    example: "SELECT category, title, content FROM character_voices WHERE character_id=(SELECT id FROM characters WHERE name_zh='胡桃') ORDER BY sort_order;",
  },
  character_outfits: {
    domain: '角色与养成',
    purpose: '角色时装：名称、描述、图片、是否默认、时装故事。',
    keys: 'id, character_id, name_zh, description_zh, image, avatar_image, is_default, story_zh',
    relations: 'character_id→characters.id；characters.active_outfit_id 指向本表 id（非声明外键）。',
    keywords: ['时装', '衣装', '皮肤', 'outfit'],
    example: 'SELECT name_zh, description_zh FROM character_outfits WHERE character_id=?;',
  },
  character_related_effects: {
    domain: '角色与养成',
    purpose: '角色相关效果 / 名词解释，正文里可用 [effect:名称] 引用。',
    keys: 'id, character_id, name, content, sort_order',
    relations: 'character_id→characters.id。',
    keywords: ['效果', '名词', '机制', '引用'],
    example: "SELECT name, content FROM character_related_effects WHERE character_id=(SELECT id FROM characters WHERE name_zh='胡桃');",
  },
  character_ascension_materials: {
    domain: '角色与养成',
    purpose: '角色突破材料：每个阶段的数量（quantity JSON）。',
    keys: 'id, character_id, material_id, quantity, element_id',
    relations: 'character_id→characters.id；material_id→materials.id。',
    keywords: ['突破材料', '角色材料', '养成', 'quantity'],
    example: 'SELECT m.name_zh, cam.quantity FROM character_ascension_materials cam JOIN materials m ON m.id=cam.material_id WHERE cam.character_id=?;',
  },
  character_talent_materials: {
    domain: '角色与养成',
    purpose: '角色天赋培养材料：书 / Boss / 周本 / 普通材料及阶段数量。',
    keys: 'id, character_id, material_id, material_type, quantities, element_id',
    relations: 'character_id→characters.id；material_id→materials.id。',
    keywords: ['天赋材料', '培养材料', '书', '周本', 'quantities'],
    example: 'SELECT m.name_zh, ctm.material_type, ctm.quantities FROM character_talent_materials ctm JOIN materials m ON m.id=ctm.material_id WHERE ctm.character_id=?;',
  },
  weapons: {
    domain: '武器',
    purpose: '武器主表：稀有度、类型、白值、副属性、被动、精炼、故事、图片。',
    keys: 'id, name_zh, name_en, rarity, weapon_type_id, base_atk, max_base_atk, secondary_stat, secondary_stat_value, max_secondary_stat_value, passive_description_zh, refinement, category',
    relations: 'weapon_type_id→weapon_types.id；weapon_ascension_materials.weapon_id→本表 id。',
    keywords: ['武器', '白值', '副属性', '被动', '精炼', '双手剑', '长柄', '法器'],
    example: "SELECT name_zh, rarity, base_atk, max_base_atk, secondary_stat, max_secondary_stat_value, passive_description_zh FROM weapons WHERE name_zh LIKE '%焚曜%';",
  },
  weapon_ascension_materials: {
    domain: '武器',
    purpose: '武器突破材料及每阶段数量。',
    keys: 'id, weapon_id, material_id, quantity',
    relations: 'weapon_id→weapons.id；material_id→materials.id。',
    keywords: ['武器突破', '武器材料', 'quantity'],
    example: 'SELECT m.name_zh, wam.quantity FROM weapon_ascension_materials wam JOIN materials m ON m.id=wam.material_id WHERE wam.weapon_id=?;',
  },
  artifacts: {
    domain: '圣遗物与实战',
    purpose: '圣遗物套装主表：套装名、最高稀有度、2/4 件套效果、各部位名称与故事、图片。',
    keys: 'id, name_zh, name_en, max_rarity, two_piece_bonus, four_piece_bonus, flower_name_zh, plume_name_zh, sands_name_zh, goblet_name_zh, circlet_name_zh, image',
    relations: '没有角色外键；与角色装备关系在 GOOD 快照 / 世界树配装方案 / 实战分析局 loadout 的 JSON 里。',
    keywords: ['圣遗物', '套装', '两件套', '四件套', '生之花', '死之羽', '时之沙', '空之杯', '理之冠'],
    example: "SELECT name_zh, two_piece_bonus, four_piece_bonus FROM artifacts WHERE name_zh LIKE '%黑曜%';",
  },
  materials: {
    domain: '材料',
    purpose: '材料主表：类型、稀有度、描述、来源、用途、图片。',
    keys: 'id, name_zh, name_en, type, rarity, description_zh, source, usage, image',
    relations: '被角色/武器/食物关联表用 material_id 引用。',
    keywords: ['材料', '掉落', '来源', '用途', '稀有度', '养成材料'],
    example: "SELECT name_zh, type, rarity, source, usage FROM materials WHERE name_zh LIKE '%树王圣体菇%';",
  },
  foods: {
    domain: '食物',
    purpose: '食物主表：类型、分类、地区、效果、来源、食谱价格、特殊角色 / 特色料理。',
    keys: 'id, name_zh, rarity, type, category, region, effect, source, recipe_source, recipe_price, special_char, specialty, has_variants',
    relations: 'food_variants.food_id、food_materials.food_id→本表 id。',
    keywords: ['食物', '料理', '食谱', '效果', '特色料理', 'food'],
    example: "SELECT name_zh, type, effect, recipe_source FROM foods WHERE name_zh LIKE '%腌笃鲜%';",
  },
  food_variants: {
    domain: '食物',
    purpose: '食物变体 / 特殊料理：与原食物的对应关系、独立效果与图片。',
    keys: 'id, food_id, kind, item_id, name_zh, description_zh, effect, image, rarity',
    relations: 'food_id→foods.id。',
    keywords: ['食物变体', '特殊料理', 'variant'],
    example: 'SELECT kind, name_zh, effect FROM food_variants WHERE food_id=?;',
  },
  food_materials: {
    domain: '食物',
    purpose: '食物所需食材及数量。',
    keys: 'id, food_id, material_id, quantity',
    relations: 'food_id→foods.id；material_id→materials.id。',
    keywords: ['食材', '配方', 'food material'],
    example: 'SELECT m.name_zh, fm.quantity FROM food_materials fm JOIN materials m ON m.id=fm.material_id WHERE fm.food_id=?;',
  },
  books: {
    domain: '书籍',
    purpose: '书籍主表：书名、稀有度、体裁、国家、版本、作者、封面、卷数、来源。',
    keys: 'id, name_zh, name_en, rarity, genre, country, version, author, image, volume_count, source',
    relations: 'book_volumes.book_id→本表 id。',
    keywords: ['书籍', '书', '小说', '诗集', '作者', '卷数'],
    example: "SELECT name_zh, genre, country, volume_count FROM books WHERE name_zh LIKE '%白夜国%';",
  },
  book_volumes: {
    domain: '书籍',
    purpose: '书籍卷 / 章节正文。',
    keys: 'id, book_id, volume_no, title_zh, description_zh, content, source',
    relations: 'book_id→books.id。',
    keywords: ['书卷', '章节', '正文', '卷'],
    example: 'SELECT volume_no, title_zh, content FROM book_volumes WHERE book_id=? ORDER BY volume_no;',
  },
  wishes: {
    domain: '祈愿',
    purpose: '卡池主表：版本、阶段、卡池类型、名称、起止日期、封面。',
    keys: 'id, version, phase, banner_type, name_zh, banner_image, start_date, end_date',
    relations: 'wish_banners.wish_id、wish_rate_ups.wish_id→本表 id。',
    keywords: ['卡池', '祈愿', 'UP', '版本', '角色池', '武器池', '常驻'],
    example: "SELECT version, phase, banner_type, name_zh FROM wishes WHERE version='5.0' ORDER BY phase;",
  },
  wish_banners: {
    domain: '祈愿',
    purpose: '卡池展示横幅：一个卡池可多张横幅图。',
    keys: 'id, wish_id, name_zh, banner_image, sort_order',
    relations: 'wish_id→wishes.id；wish_banner_items.banner_id→本表 id。',
    keywords: ['卡池横幅', 'banner'],
    example: 'SELECT name_zh, banner_image FROM wish_banners WHERE wish_id=?;',
  },
  wish_banner_items: {
    domain: '祈愿',
    purpose: '卡池展示物品：角色 / 武器及星级、排序。',
    keys: 'id, banner_id, item_type, item_id, rarity, sort_order',
    relations: 'banner_id→wish_banners.id；item_type=character/weapon 时 item_id 指向 characters.id / weapons.id。',
    keywords: ['卡池物品', 'UP物品', 'banner item'],
    example: 'SELECT item_type, item_id, rarity FROM wish_banner_items WHERE banner_id=? ORDER BY sort_order;',
  },
  wish_rate_ups: {
    domain: '祈愿',
    purpose: '卡池概率 UP：五星 / 四星角色或武器。',
    keys: 'id, wish_id, item_type, item_id, is_featured, rarity_boost',
    relations: 'wish_id→wishes.id；item_type=character/weapon 时 item_id 指向 characters.id / weapons.id。',
    keywords: ['概率UP', 'UP', '四星', '五星'],
    example: 'SELECT item_type, item_id, is_featured, rarity_boost FROM wish_rate_ups WHERE wish_id=?;',
  },
  gacha_archives: {
    domain: '祈愿',
    purpose: '祈愿捕捉站账号档案（按 UID）。',
    keys: 'uid, server, nickname, updated_at',
    relations: 'gacha_items.uid→本表 uid。',
    keywords: ['抽卡档案', '祈愿记录', 'UID', 'server'],
    example: 'SELECT uid, nickname, updated_at FROM gacha_archives;',
  },
  gacha_items: {
    domain: '祈愿',
    purpose: '用户真实抽卡记录（逐条）。',
    keys: 'id, uid, gacha_type, item_id, count, time, name, item_type, rank_type',
    relations: 'uid→gacha_archives.uid；item_type/name 可再关联角色 / 武器表。',
    keywords: ['抽卡记录', '十连', '出金', 'gacha'],
    example: "SELECT time, name, rank_type FROM gacha_items WHERE uid='188296354' ORDER BY time DESC LIMIT 20;",
  },
  wish_analysis_plans: {
    domain: '祈愿',
    purpose: '祈愿分析 · 卡池组合方案存档。',
    keys: 'id, data_json, created_at, updated_at',
    relations: 'data_json 内含卡池/资源/抽取顺序。',
    keywords: ['祈愿分析', '方案', '卡池组合'],
    example: 'SELECT id, data_json FROM wish_analysis_plans ORDER BY updated_at DESC;',
  },
  wish_sim_archives: {
    domain: '祈愿',
    purpose: '希穆兰卡祈愿模拟存档：方案 / 资源 / 历史 / 保底。',
    keys: 'id, name, data_json, created_at, updated_at',
    relations: '本地存档，无外键。',
    keywords: ['希穆兰卡', '祈愿模拟', '模拟存档', '保底'],
    example: 'SELECT id, name, data_json FROM wish_sim_archives ORDER BY updated_at DESC;',
  },
  challenges: {
    domain: '挑战与版本',
    purpose: '挑战主表：深渊 / 剧诗 / 危战，含版本、起止日期、Buff。',
    keys: 'id, version, type, name_zh, start_date, end_date, upper_buff, lower_buff, moon_blessing',
    relations: 'spiral_abyss_floors / imaginarium_theater_seasons / perilous_trail_bosses 的 challenge_id→本表 id。',
    keywords: ['挑战', '深渊', '剧诗', '危战', '幻想真境', '幽境危战'],
    example: "SELECT version, type, name_zh FROM challenges WHERE type='spiral_abyss' ORDER BY version;",
  },
  spiral_abyss_floors: {
    domain: '挑战与版本',
    purpose: '深境螺旋楼层 / 间 / 半场敌人配置。',
    keys: 'id, challenge_id, chamber_number, half, enemies_data, sort_order',
    relations: 'challenge_id→challenges.id；enemies_data 是 JSON。',
    keywords: ['深渊楼层', '间', '半场', '敌人'],
    example: 'SELECT chamber_number, half, enemies_data FROM spiral_abyss_floors WHERE challenge_id=?;',
  },
  imaginarium_theater_seasons: {
    domain: '挑战与版本',
    purpose: '幻想真境剧诗赛季：推荐元素、开幕角色、特邀、敌人配置。',
    keys: 'id, challenge_id, recommended_elements, opening_characters, special_guests, enemy_config',
    relations: 'challenge_id→challenges.id；角色字段是 JSON。',
    keywords: ['剧诗', '幻想真境', '开幕角色', '特邀'],
    example: 'SELECT * FROM imaginarium_theater_seasons WHERE challenge_id=?;',
  },
  perilous_trail_bosses: {
    domain: '挑战与版本',
    purpose: '幽境危战 BOSS：难度、血量、优势/劣势、详情、抗性。',
    keys: 'id, challenge_id, difficulty, boss_index, boss_name, boss_level, boss_hp, advantages, disadvantages, details, resistances',
    relations: 'challenge_id→challenges.id；details/resistances 是 JSON。',
    keywords: ['危战', 'BOSS', '抗性', '血量', '难度'],
    example: 'SELECT boss_name, difficulty, boss_hp, resistances FROM perilous_trail_bosses WHERE challenge_id=?;',
  },
  version_tags: {
    domain: '挑战与版本',
    purpose: '版本速览标签。',
    keys: 'id, version, tag, color, sort_order',
    relations: '按 version 与 wishes/challenges/version_additions 关联。',
    keywords: ['版本', '标签', '速览'],
    example: 'SELECT version, tag FROM version_tags ORDER BY version;',
  },
  version_additions: {
    domain: '挑战与版本',
    purpose: '每版本新增内容（角色 / 武器 / 圣遗物 / 食物等）。',
    keys: 'id, version, item_type, item_id, sort_order',
    relations: 'item_type 决定 item_id 指向 characters/weapons/artifacts 等。',
    keywords: ['版本新增', '新增角色', '新增武器'],
    example: "SELECT item_type, item_id FROM version_additions WHERE version='5.0';",
  },
  version_meta: {
    domain: '挑战与版本',
    purpose: '版本封面 / 图片等元数据。',
    keys: 'version, images',
    relations: 'version 与 wishes/challenges 对应。',
    keywords: ['版本封面', '版本图片'],
    example: 'SELECT version, images FROM version_meta ORDER BY version;',
  },
  game_data: {
    domain: '世界与机制',
    purpose: '游戏机制 / 数据条目：分类、标题、富文本正文、标签、图片、表格。',
    keys: 'id, category, title_zh, content, tags, images, tables, sort_order',
    relations: '独立表；related_links 可挂关联。',
    keywords: ['游戏机制', '数据', '公式', '元素反应', '伤害', '机制'],
    example: "SELECT title_zh, content FROM game_data WHERE category LIKE '%元素反应%' LIMIT 10;",
  },
  element_reactions: {
    domain: '世界与机制',
    purpose: '元素反应字典：参与元素、类型、基础公式、描述。',
    keys: 'id, name_zh, name_en, elements, type, base_damage_formula, description_zh',
    relations: 'elements 是 JSON 元素 ID 数组。',
    keywords: ['元素反应', '蒸发', '融化', '超载', '感电', '扩散', '激化'],
    example: "SELECT name_zh, type, base_damage_formula FROM element_reactions WHERE name_zh LIKE '%蒸发%';",
  },
  enemies: {
    domain: '世界与机制',
    purpose: '敌人 / 怪物图鉴：类型、描述、图片。',
    keys: 'id, name_zh, name_en, type, description_zh, image',
    relations: '独立表。',
    keywords: ['敌人', '怪物', 'BOSS', '魔物'],
    example: "SELECT name_zh, type FROM enemies WHERE name_zh LIKE '%丘丘%';",
  },
  websites: {
    domain: '世界与机制',
    purpose: '站点收藏：标题、URL、描述、图标。',
    keys: 'id, title_zh, url, description_zh, icon, image, sort_order',
    relations: '独立表；related_links 可挂。',
    keywords: ['网站', '站点', '链接', '收藏'],
    example: 'SELECT title_zh, url FROM websites ORDER BY sort_order;',
  },
  related_links: {
    domain: '世界与机制',
    purpose: '跨模块多态关联：源类型/ID → 目标类型/ID。',
    keys: 'id, source_type, source_id, target_type, target_id, label, sort_order',
    relations: 'source_type / target_type 为模块标识（character/weapon/artifact/material/book/wish 等），ID 指向对应表。',
    keywords: ['关联', '相关链接', '多态', 'related'],
    example: "SELECT * FROM related_links WHERE source_type='character' AND source_id=10000046;",
  },
  map_maps: {
    domain: '地图',
    purpose: '地图定义：ID、名称、瓦片/坐标/分层配置 JSON。',
    keys: 'id, name_zh, config, sort_order',
    relations: 'map_markers / map_marker_placements / map_textboxes 的 map_id→本表 id。',
    keywords: ['地图', '提瓦特', '分层', '瓦片', '坐标'],
    example: "SELECT id, name_zh, config FROM map_maps WHERE id='teyvat';",
  },
  map_markers: {
    domain: '地图',
    purpose: '标点模板：图标、分类、可见缩放、特殊功能、底盘配置。',
    keys: 'id, map_id, marker_type, image_filename, name_zh, category, visibility, special_function, base_config',
    relations: 'map_id→map_maps.id；map_marker_placements.marker_id→本表 id。',
    keywords: ['标点', '图标', '分类', '地图标记'],
    example: 'SELECT id, name_zh, category FROM map_markers WHERE map_id=? LIMIT 20;',
  },
  map_marker_placements: {
    domain: '地图',
    purpose: '用户/开发者放置的标点：世界坐标、图层、自定义名称。',
    keys: 'id, map_id, marker_id, world_x, world_y, custom_name, layer_id, created_by_dev',
    relations: 'map_id→map_maps.id；marker_id→map_markers.id；layer_id 对应 config.layers[].id（JSON，不是外键）。',
    keywords: ['地图标点', '放置', '坐标', '图层'],
    example: 'SELECT custom_name, world_x, world_y FROM map_marker_placements WHERE map_id=?;',
  },
  map_textboxes: {
    domain: '地图',
    purpose: '地图文本框：富文本、显示级别、世界坐标、图层。',
    keys: 'id, map_id, text, level, world_x, world_y, layer_id',
    relations: 'map_id→map_maps.id。',
    keywords: ['文本框', '地图文字', '标注'],
    example: 'SELECT text, level, world_x, world_y FROM map_textboxes WHERE map_id=?;',
  },
  map_global_defaults: {
    domain: '地图',
    purpose: '地图全局默认配置（key-value）。',
    keys: 'key, value, updated_at',
    relations: '独立键值表。',
    keywords: ['地图默认', '全局配置'],
    example: 'SELECT key, value FROM map_global_defaults;',
  },
  map_user_config: {
    domain: '地图',
    purpose: '用户 per-map 覆盖配置（user.db）。',
    keys: 'map_id, config, updated_at',
    relations: 'map_id→map_maps.id。',
    keywords: ['地图用户配置', '覆盖'],
    example: 'SELECT map_id, config FROM map_user_config;',
  },
  genshin_accounts: {
    domain: '世界树',
    purpose: '米游社扫码账号：UID、服务器、完整 data_json、昵称、等级、头像。',
    keys: 'uid, server, data_json, nickname, level, avatar_url, updated_at',
    relations: 'good_snapshots.uid、gacha_archives.uid 可对应；data_json 内含 dailyNote/characters/characterDetail/spiralAbyss 等。',
    keywords: ['世界树', '账号', '米游社', 'UID', '面板', '扫码'],
    example: "SELECT uid, nickname, level, updated_at FROM genshin_accounts;",
  },
  good_snapshots: {
    domain: '世界树',
    purpose: 'GOOD 快照：原始 JSON 文本 + 统计 + 抓取时间。',
    keys: 'id, uid, source, text, stats, captured_at, created_at',
    relations: 'uid→genshin_accounts.uid（GOOD-only 可无账号）。text 是完整 GOOD v3 文档。',
    keywords: ['GOOD', '快照', '圣遗物背包', 'GGScanner', 'ggcapture'],
    example: "SELECT id, uid, source, stats, created_at FROM good_snapshots WHERE uid='188296354' ORDER BY created_at DESC LIMIT 1;",
  },
  worldtree_build_configs: {
    domain: '世界树',
    purpose: '角色练度评析配置：有效副词条与权重。',
    keys: 'character_id, effective_subs, weights, updated_at',
    relations: 'character_id→characters.id。effective_subs/weights 是 JSON。',
    keywords: ['练度', '权重', '有效副词条'],
    example: 'SELECT character_id, effective_subs, weights FROM worldtree_build_configs;',
  },
  worldtree_artifact_plans: {
    domain: '世界树',
    purpose: '圣遗物分配方案：按账号 UID + 角色保存 plans_json。',
    keys: 'account_uid, character_id, plans_json, updated_at',
    relations: 'character_id→characters.id；plans_json 内含配装结果与实战配置。',
    keywords: ['圣遗物方案', '分配建议', '配装', '世界树'],
    example: 'SELECT account_uid, character_id, plans_json FROM worldtree_artifact_plans;',
  },
  combat_lab_loadouts: {
    domain: '提瓦特实战分析局',
    purpose: '实战分析局配装存档：角色基础值、武器、5 件圣遗物、面板微调、分析配置。',
    keys: 'id, character_id, character_name, name, data_json, created_at, updated_at',
    relations: 'character_id→characters.id；data_json 内含 character / weapon / artifacts / panelOverrides / snapshot / analysis。',
    keywords: ['实战分析局', '配装方案', '圣遗物', '面板', '分析配置'],
    example: 'SELECT name, character_name, data_json FROM combat_lab_loadouts ORDER BY updated_at DESC;',
  },
  combat_buff_packages: {
    domain: '提瓦特实战分析局',
    purpose: '增减益包 / 差分包：系列、所有者、配置、包内面板与词条。',
    keys: 'id, series_id, name, owner_type, owner_key, owner_name, config_json, base_variant, data_json',
    relations: 'owner_type/owner_key 指向角色 / 武器 / 圣遗物 / 敌人；系列用 series_id。',
    keywords: ['增减益包', '差分包', 'BUFF', '面板', '标签'],
    example: 'SELECT series_id, name, config_json, data_json FROM combat_buff_packages;',
  },
  combat_test_combinations: {
    domain: '提瓦特实战分析局',
    purpose: '测试组合：按被分析角色绑定的分析配置快照。',
    keys: 'id, character_id, character_name, name, data_json',
    relations: 'character_id→characters.id；data_json 为分析配置。',
    keywords: ['测试组合', '组合对比', '实战配置'],
    example: 'SELECT id, name, character_id, data_json FROM combat_test_combinations;',
  },
  quest_catalog: {
    domain: '旅记',
    purpose: '旅记目录：任务章节元信息与已同步统计（常驻基准库，quest.db 缺失也可查）。',
    keys: 'id, type, chapter_num, title, icon, image_title, route, sort_order, quest_titles_json, quest_count, step_count, line_count, char_count',
    relations: 'id ↔ quest.db.quest_chapters.id（跨库，不能直接 JOIN）；type 取 aq/lq/eq/wq/iq/oq。',
    keywords: ['旅记', '任务目录', '章节', '魔神任务', '传说任务', '活动任务', '世界任务', '委托', 'quest'],
    example: "SELECT id, chapter_num, title, quest_count FROM quest_catalog WHERE type='aq' ORDER BY sort_order LIMIT 20;",
  },
  quest_meta: {
    domain: '旅记',
    purpose: '旅记正文库 quest.db 的同步元数据（独立库，用 query_quest_database 查询）。',
    keys: 'id, source_url, fetched_at, chapter_count, quest_count, step_count, line_count, char_count',
    relations: '固定 id=1。',
    keywords: ['旅记同步', '正文库', 'quest.db', '元数据'],
    example: 'SELECT fetched_at, chapter_count, line_count FROM quest_meta WHERE id=1;',
  },
  quest_chapters: {
    domain: '旅记',
    purpose: '旅记正文库中的章节主表（独立 quest.db）。',
    keys: 'id, type, chapter_num, title, icon, route, quest_count, step_count, line_count, char_count, synced_at',
    relations: 'quests.chapter_id→quest_chapters.id；quest_steps.chapter_id 同。',
    keywords: ['旅记章节', '任务章节', '剧情'],
    example: 'SELECT id, title, line_count FROM quest_chapters ORDER BY line_count DESC LIMIT 10;',
  },
  quests: {
    domain: '旅记',
    purpose: '旅记正文库中的单个任务（如「海盗秘宝」），含描述、奖励与 NPC。',
    keys: 'id, chapter_id, title, description, reward_json, npc_json, line_count, char_count',
    relations: 'chapter_id→quest_chapters.id；quest_steps.quest_id→quests.id。',
    keywords: ['任务', '任务名', '奖励', 'NPC', 'quest'],
    example: "SELECT title, description FROM quests WHERE title LIKE '%海盗秘宝%';",
  },
  quest_steps: {
    domain: '旅记',
    purpose: '旅记正文库中的任务步骤与完整台词（最常用的正文表）。',
    keys: 'step_key, chapter_id, quest_id, step_index, title, description, hidden, lines_json, line_count, char_count',
    relations: 'step_key 形如 chapterId:questId:index；lines_json 是台词数组（role/text/black/alt/kind）。',
    keywords: ['台词', '对话', '剧情文本', '步骤', '旅记正文'],
    example: "SELECT s.title, s.lines_json FROM quest_steps s JOIN quests q ON q.id = s.quest_id WHERE q.title LIKE '%海盗秘宝%' LIMIT 3;",
  },
  northland_entries: {
    domain: '北陆图书馆',
    purpose: '北陆图书馆词条：路径树、正文、摘要、锚点、来源。',
    keys: 'entry_key, parent_key, level, title, subtitle, path, content, summary, sort_order, anchor, source_url',
    relations: 'parent_key→entry_key 自关联组树。',
    keywords: ['北陆图书馆', '词条', '考据', '原学', '设定'],
    example: "SELECT title, path, content FROM northland_entries WHERE path LIKE '%花神诞祭%';",
  },
  northland_meta: {
    domain: '北陆图书馆',
    purpose: '北陆图书馆同步元数据：来源页、revision、词条数、导语、种子版本。',
    keys: 'id, source_page, source_url, revision, entry_count, intro, last_synced_at, seed_version',
    relations: '固定 id=1。',
    keywords: ['北陆图书馆元数据', '同步', '版本'],
    example: 'SELECT source_page, revision, entry_count, seed_version FROM northland_meta WHERE id=1;',
  },
  wisehall_pages: {
    domain: '日月全事',
    purpose: '日月全事篇目总表：板块、标题、摘要、来源链接、字数/章节/脚注统计。',
    keys: 'page_key, module, kind, title, subtitle, nation, order_index, summary, source_url, word_count, section_count, footnote_count',
    relations: 'page_key 被 wisehall_sections / wisehall_footnotes 引用；module=basiclore/teyvathis/nations。',
    keywords: ['日月全事', '篇目', '提瓦特历史', '各国历史', '基本设定', '设定集', '考据'],
    example: "SELECT page_key, title, module, word_count FROM wisehall_pages WHERE module='nations' ORDER BY order_index;",
  },
  wisehall_sections: {
    domain: '日月全事',
    purpose: '日月全事章节正文：按篇目存 Markdown 风格内容与锚点，可直接检索原文。',
    keys: 'section_key, page_key, parent_key, level, title, anchor, content, summary, sort_order, word_count',
    relations: 'page_key→wisehall_pages.page_key；parent_key→section_key 自关联。',
    keywords: ['日月全事章节', '正文', '原文', '设定原文', '时间线章节'],
    example: "SELECT title, content FROM wisehall_sections WHERE page_key='his_Liyue' AND content LIKE '%若陀%' ORDER BY sort_order;",
  },
  wisehall_footnotes: {
    domain: '日月全事',
    purpose: '日月全事脚注：正文 ^[n] 对应的注释文本（含编者注、引用来源）。',
    keys: 'page_key, n, text',
    relations: 'page_key→wisehall_pages.page_key；(page_key,n) 与正文脚注编号对应。',
    keywords: ['日月全事脚注', '注释', '编者注', '引用来源'],
    example: "SELECT n, text FROM wisehall_footnotes WHERE page_key='his_Liyue' ORDER BY n;",
  },
  wisehall_timeline: {
    domain: '日月全事',
    purpose: '日月全事时间线矩阵：时期 / 子时期 × 九国，每格含标题与事件条目。',
    keys: 'row_index, col_start, colspan, nation, period, period_span, subperiod, heading, items_json, empty',
    relations: '与 wisehall_meta.timeline_columns_json / periods_json 搭配还原矩阵。',
    keywords: ['日月全事时间线', '时间线', '年表', '时期', '魔神战争', '葬火'],
    example: "SELECT period, subperiod, nation, heading, items_json FROM wisehall_timeline WHERE nation='璃月' ORDER BY row_index;",
  },
  wisehall_meta: {
    domain: '日月全事',
    purpose: '日月全事元数据：站点信息、抓取时间、种子版本、国家/专题/时间线列定义。',
    keys: 'id, site_title, source_url, canonical, fetched_at, seed_version, nations_json, topics_json, timeline_columns_json, periods_json, last_synced_at, page_count, section_count, source_kind',
    relations: '固定 id=1。',
    keywords: ['日月全事元数据', '站点', '同步', '专题列表'],
    example: 'SELECT site_title, fetched_at, page_count, section_count, source_kind FROM wisehall_meta WHERE id=1;',
  },
  traincalc_states: {
    domain: '养成计算器',
    purpose: '养成计算器进度：实体区间、已有材料、合成加成等。',
    keys: 'entity_key, data_json, updated_at',
    relations: 'entity_key=char_<角色ID> / weapon_<武器ID> / ui。',
    keywords: ['养成计算器', '计算进度', '已有材料', '体力'],
    example: "SELECT entity_key, data_json FROM traincalc_states WHERE entity_key LIKE 'char_%';",
  },
  northlandbank_records: {
    domain: '其他本地数据',
    purpose: '北国银行收支记录（data_json）。',
    keys: 'id, data_json, created_at, updated_at',
    relations: '本地存档。',
    keywords: ['北国银行', '收支', '原石', '记账'],
    example: 'SELECT id, data_json FROM northlandbank_records ORDER BY updated_at DESC;',
  },
  betamemo_tasks: {
    domain: '其他本地数据',
    purpose: 'Beta备忘录任务（data_json）。',
    keys: 'id, data_json, created_at, updated_at',
    relations: '本地存档。',
    keywords: ['Beta备忘录', '任务', '待办'],
    example: 'SELECT id, data_json FROM betamemo_tasks;',
  },
  shenqu_archives: {
    domain: '其他本地数据',
    purpose: '神区话鉴排行存档：可选范围 / 排行板 / 外观 / 版式 / 封面。',
    keys: 'id, name, data_json, cover_json, created_at, updated_at',
    relations: '本地存档。',
    keywords: ['神区话鉴', '排行', '存档'],
    example: 'SELECT id, name, data_json FROM shenqu_archives;',
  },
  shenqu_custom_items: {
    domain: '其他本地数据',
    purpose: '神区话鉴自定义物品。',
    keys: 'id, name, image, created_at, updated_at',
    relations: '本地存档；image 是 user_images 文件名。',
    keywords: ['神区话鉴', '自定义物品'],
    example: 'SELECT id, name, image FROM shenqu_custom_items;',
  },
  ai_conversations: {
    domain: '其他本地数据',
    purpose: 'AI 助手会话记录（messages JSON）。',
    keys: 'id, title, data_json, created_at, updated_at',
    relations: '本地存档。',
    keywords: ['AI会话', '对话', '聊天记录'],
    example: 'SELECT id, title, updated_at FROM ai_conversations ORDER BY updated_at DESC;',
  },
  settings: {
    domain: '数据库底层',
    purpose: '基准库的全局 key-value 设置（如画廊卡片默认尺寸）。',
    keys: 'key, value',
    relations: '用户字段级修改在 _user_delta；不要用 settings 代替业务数据。',
    keywords: ['设置', '偏好', 'settings'],
    example: "SELECT key, value FROM settings WHERE key LIKE '%gallery%';",
  },
  _user_delta: {
    domain: '数据库底层',
    purpose: 'user.db 的字段级增量：表名 + 行 ID + 列名 + 新值。',
    keys: 'table_name, row_id, column_name, new_value, op_type, updated_at',
    relations: '不是业务表；查询主表时主进程会自动合并。',
    keywords: ['用户修改', '增量', '覆盖', '底层'],
    example: "SELECT table_name, row_id, column_name FROM _user_delta WHERE table_name='characters';",
  },
  _app_identity: {
    domain: '数据库底层',
    purpose: '设备指纹 / device_id 等应用级键值。',
    keys: 'key, value',
    relations: '本地键值表。',
    keywords: ['设备', '指纹', 'identity'],
    example: 'SELECT key FROM _app_identity;',
  },
}

const NOTE_LIST = Object.entries(TABLE_NOTES)

function routeList() {
  return TASK_ROUTING.map((item) => `- **${item.label}** → ${item.tables.join(', ')}${item.hint ? `；${item.hint}` : ''}`).join('\n')
}

export const QUICK_MODE_GUIDE = `## 当前模式：快速浏览

目标：在 1–3 次工具调用内给出可用答案，不追求全量检索。
- 优先直接查最相关的 1–2 张表；能用一条 SQL 回答就不要拆成多轮。
- 候选表已经给出时，先相信候选表；只有明显不匹配才调用 search_database_schema。
- 除非字段结构不清楚，否则跳过 describe_database_table / get_database_guide。
- 回答简洁：先给结论，再给 1–3 条关键数据与来源表；可以明确标注「快速查看，未做全量交叉验证」。
- 如果数据不足，直接说明缺什么，不要为了全面性继续展开。

`

export const DEEP_MODE_GUIDE = `## 当前模式：深度思考

目标：检索全面、口径清楚、回答可复核，不急于给结论。
- 先拆问题：需要哪些实体、主表、子表、字典表、用户存档字段。
- 至少用 search_database_schema + describe_database_table 确认 2–4 张关键表；JSON / 长文本字段必须先看样例。
- 跨表验证 / 交叉验证：角色要连带天赋 / 命座 / 材料 / 武器；圣遗物要连带套装效果、主副词条与用户方案；世界树 / 实战分析局要区分 API 面板、GOOD 快照与本地配装。
- 对关键数字分别查询并核对（至少两条独立查询或主表 + 子表交叉）；查不到就如实说明，不要补猜。
- 最终回答按「结论 → 关键数据 / 证据 → 口径与来源表 → 未覆盖 / 不确定」组织；引用表名与字段路径。
- 工具轮次上限较高，但不要无意义重复查询；每一轮都要缩小不确定性。

`

export const DB_GUIDE_BRIEF = `## 数据库导航（先定位，再查询）

本机使用「基准库 + user.db」双库：查询主表时主进程会自动把 user.db 的字段级修改合并进来，**直接查主表即可**，不需要手动 UNION。

收到任何数据任务，按这个顺序：
1. \`search_database_schema({ query })\`：用任务关键词找候选表，返回用途、关键列、关联、示例。
2. \`describe_database_table({ table })\`：看完整列 / 外键 / 索引 / 样例；不确定 JSON 字段结构时必须做。
3. \`query_database({ sql, max_cell_chars? })\`：只读 SQL。长字段默认截断 500 字符，读 \`skill_table\` / \`story\` / \`content\` 等时设 5000–20000。
4. 仍不确定时调用 \`get_database_guide\` 读取完整导览；**不要问用户该读哪张表，也不要凭表名猜**。

领域路由：
${routeList()}

关键约定：
- \`characters.id\` / \`weapons.id\` 是游戏 ID；\`artifacts.id\` 是本地自增 ID；跨表用 \`*_id\`。
- \`quantity\` / \`quantities\` / \`skill_table\` / \`params\` / \`enemies_data\` / \`resistance\` / \`config_json\` / \`data_json\` 等是 JSON 文本，可用 \`json_extract\` 或原样读取。
- 版本号是 TEXT（注意 7.2 < 7.10）；日期是本地时间字符串。
- \`_user_delta\` 是底层增量表，不要直接拿它回答业务问题；查主表。
- 书 / 食物 / 地图等表在 user.db 也有同名覆盖表，主进程会合并，直接按表名查询。
- 设定类问题优先查「北陆图书馆」(northland_*) 与「日月全事」(wisehall_*)：前者是 wiki 词条树，后者是日月全事四板块的结构化原文与时间线。
- 任务剧情查「旅记」：目录在基准库 quest_catalog；正文在独立 quest.db，必须用 query_quest_database（不能与主库 JOIN），台词在 quest_steps.lines_json。
`

export function getTableNote(table) {
  return TABLE_NOTES[String(table || '').trim()] || null
}

export function buildDatabaseGuideMarkdown() {
  return `# 银月终端 · 数据库导览

> 这是给 AI 用的本地数据库地图，也是用户可查看的「AI 知道什么」清单。
> 实际列 / 外键 / 索引以 \`ai-get-schema\` 与 \`describe_database_table\` 返回的实时 metadata 为准。

## 0. 双库与合并

- **基准库**：角色、武器、圣遗物、材料、书籍、食物、祈愿、挑战等官方内容。
- **user.db**：用户修改（字段级 \`_user_delta\`）+ 世界树账号 / GOOD / 养成计算 / 配装 / 地图 / 银行 / 备忘录等本地数据。
- 查询主表时主进程会自动合并 user.db 的覆盖，**直接查主表**；不要手动 UNION \`_user_delta\`。
- 用户可改的表（foods / books / websites / map_* / version_* 等）在 user.db 也有同名表，主进程会按字段合并。

## 1. 先定位再查询

1. \`search_database_schema({ query })\` 按任务关键词找表。
2. \`describe_database_table({ table })\` 看实时列 / 外键 / 样例。
3. \`query_database({ sql })\` 执行只读 SQL；长字段用 \`max_cell_chars\`。
4. \`get_database_guide({ section? })\` 取本导览全文或某个领域。

## 2. 领域路由

${TASK_ROUTING.map((item) => `### ${item.label}\n\n- 表：${item.tables.map((table) => `\`${table}\``).join('、')}\n${item.hint ? `- 提示：${item.hint}\n` : ''}`).join('\n')}

## 3. 表目录

${DOMAIN_ORDER.map((domain) => {
  const tables = NOTE_LIST.filter(([, note]) => note.domain === domain)
  if (!tables.length) return ''
  return `### ${domain}\n\n${tables.map(([name, note]) => [
    `#### \`${name}\``,
    note.purpose,
    `- 关键列：${note.keys}`,
    `- 关联：${note.relations}`,
    note.example ? `- 示例：\`${note.example}\`` : '',
  ].filter(Boolean).join('\n')).join('\n\n')}`
}).filter(Boolean).join('\n\n')}

## 4. 常用查询配方

### 角色全貌

\`\`\`sql
SELECT c.id, c.name_zh, c.rarity, e.name_zh AS element, wt.name_zh AS weapon_type,
       c.hp_90, c.atk_90, c.def_90, c.ascension_stat, c.ascension_stats
FROM characters c
LEFT JOIN elements e ON e.id = c.element_id
LEFT JOIN weapon_types wt ON wt.id = c.weapon_type_id
WHERE c.name_zh LIKE '%胡桃%';
\`\`\`

### 角色天赋倍率

\`\`\`sql
SELECT t.type, t.name_zh, t.skill_table
FROM character_talents t
JOIN characters c ON c.id = t.character_id
WHERE c.name_zh = '胡桃';
\`\`\`

### 角色培养材料

\`\`\`sql
SELECT m.name_zh, cam.quantity
FROM character_ascension_materials cam
JOIN materials m ON m.id = cam.material_id
WHERE cam.character_id = (SELECT id FROM characters WHERE name_zh = '胡桃');
\`\`\`

### 武器 + 突破材料

\`\`\`sql
SELECT w.name_zh, w.rarity, w.base_atk, w.max_base_atk,
       w.secondary_stat, w.max_secondary_stat_value, w.passive_description_zh
FROM weapons w WHERE w.name_zh LIKE '%焚曜%';
\`\`\`

### 圣遗物套装

\`\`\`sql
SELECT name_zh, two_piece_bonus, four_piece_bonus
FROM artifacts WHERE name_zh LIKE '%黑曜%';
\`\`\`

### 书籍正文

\`\`\`sql
SELECT b.name_zh, v.volume_no, v.title_zh, v.content
FROM books b JOIN book_volumes v ON v.book_id = b.id
WHERE b.name_zh LIKE '%白夜国%' ORDER BY v.volume_no;
\`\`\`

### 卡池 + UP

\`\`\`sql
SELECT w.version, w.phase, w.banner_type, w.name_zh,
       r.item_type, r.item_id, r.is_featured
FROM wishes w LEFT JOIN wish_rate_ups r ON r.wish_id = w.id
WHERE w.version = '5.0';
\`\`\`

### 世界树账号与 GOOD

\`\`\`sql
SELECT uid, nickname, level, updated_at FROM genshin_accounts;
SELECT uid, source, stats, created_at FROM good_snapshots ORDER BY created_at DESC LIMIT 5;
\`\`\`

### 实战分析局配装

\`\`\`sql
SELECT name, character_name, data_json
FROM combat_lab_loadouts ORDER BY updated_at DESC;
\`\`\`

## 5. 容易踩的坑

- **JSON 字段**：\`character_talents.skill_table\`、\`talent_levels.params\`、\`character_*_materials.quantity/quantities\`、\`spiral_abyss_floors.enemies_data\`、\`perilous_trail_bosses.details/resistances\`、\`good_snapshots.text\`、各存档表的 \`data_json\`。先用 \`describe_database_table\` 看样例。
- **长文本**：故事 / 书卷 / 语音 / 词条正文默认单格截断 500 字符；需要完整内容时 \`max_cell_chars\` 设 5000–20000。
- **ID 体系**：角色 / 武器是游戏 ID；圣遗物套装是本地自增 ID；不要拿 \`artifacts.id\` 当游戏 ID。
- **版本排序**：\`version\` 是 TEXT，按自然版本排序时注意 7.2 < 7.10。
- **多态关联**：\`related_links\` 与 \`wish_banner_items\` / \`wish_rate_ups\` 的 \`item_type\` 决定 \`item_id\` 指向哪张表。
- **地图**：\`layer_id\` 对应 \`map_maps.config.layers[].id\`，不是外键。
- **user 覆盖**：直接查主表，主进程会合并；不要重复计算 user.db 的同名行。`
}

/**
 * 针对本轮问题做一次本地预检索，把最可能的 2–4 张表直接放进系统提示。
 * 这不是最终答案，只是让模型在第一次调用前就有方向；工具仍会做精确确认。
 */
export function buildQuestionRoutingHint(query = '', metadata = [], limit = 4) {
  const text = String(query || '').trim()
  if (text.length < 3) return ''
  const results = searchDatabaseTables(metadata, text, Math.max(1, Math.min(8, Number(limit) || 4))).filter((row) => row.score >= 4)
  if (!results.length) return ''
  return `\n\n## 本轮问题候选表（本地预检索，供参考）\n${results.map((row) => `- \`${row.table}\`（${row.domain}）：${String(row.purpose || '').slice(0, 180)}${row.relations ? ` 关联：${String(row.relations).slice(0, 160)}` : ''}`).join('\n')}\n先对这些候选表用 describe_database_table 确认列 / JSON / 关联；如果都不匹配，再用 search_database_schema 扩大范围。`
}

/**
 * 本地 schema 搜索：不依赖 LLM 猜表名。
 * @param {Array<{name:string, columns?:Array, rowCount?:number}>} metadata
 * @param {string} query
 * @param {number} limit
 */
export function searchDatabaseTables(metadata = [], query = '', limit = 8) {
  const raw = String(query || '').trim()
  const text = raw.toLowerCase()
  const terms = raw.split(/[\s,，。；;、/\\|]+/).map((term) => term.trim().toLowerCase()).filter((term) => term.length >= 2)
  const metaMap = new Map((metadata || []).map((item) => [item.name, item]))
  const results = []
  for (const [name, note] of NOTE_LIST) {
    let score = 0
    const hits = []
    if (text.includes(name.toLowerCase())) { score += 20; hits.push(name) }
    for (const keyword of note.keywords || []) {
      if (keyword && text.includes(String(keyword).toLowerCase())) { score += 4; hits.push(keyword) }
    }
    for (const term of terms) {
      if (!term || term === name.toLowerCase()) continue
      if (name.toLowerCase().includes(term)) { score += 3; hits.push(term) }
      else if (String(note.purpose || '').toLowerCase().includes(term)) { score += 2; hits.push(term) }
      else if (String(note.keys || '').toLowerCase().includes(term)) { score += 1; hits.push(term) }
    }
    const meta = metaMap.get(name)
    for (const column of meta?.columns || []) {
      const colName = String(column.name || column || '').toLowerCase()
      if (colName && terms.some((term) => colName.includes(term))) { score += 1; hits.push(colName) }
    }
    if (score <= 0) continue
    results.push({
      table: name,
      domain: note.domain,
      purpose: note.purpose,
      keyColumns: note.keys,
      relations: note.relations,
      example: note.example,
      columns: (meta?.columns || []).map((column) => column.name || column),
      rowCount: meta?.rowCount ?? null,
      matched: [...new Set(hits)].slice(0, 8),
      score,
    })
  }
  return results.sort((a, b) => b.score - a.score).slice(0, Math.max(1, Math.min(20, Number(limit) || 8)))
}

/** 取导览全文；section 为空返回全文，命中领域时只返回该领域 */
export function getDatabaseGuide(section = '') {
  const full = buildDatabaseGuideMarkdown()
  const key = String(section || '').trim()
  if (!key) return full
  const matchedDomain = DOMAIN_ORDER.find((domain) => domain.includes(key) || key.includes(domain))
  if (!matchedDomain) return full
  const tables = NOTE_LIST.filter(([, note]) => note.domain === matchedDomain)
  const routing = TASK_ROUTING.filter((item) => item.tables.some((table) => TABLE_NOTES[table]?.domain === matchedDomain))
  return `# 数据库导览 · ${matchedDomain}\n\n## 路由\n\n${routing.map((item) => `- **${item.label}** → ${item.tables.join(', ')}；${item.hint || ''}`).join('\n')}\n\n## 表目录\n\n${tables.map(([name, note]) => `### \`${name}\`\n\n${note.purpose}\n\n- 关键列：${note.keys}\n- 关联：${note.relations}\n- 示例：\`${note.example}\``).join('\n\n')}`
}
