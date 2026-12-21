-- ============================================================================
-- 银月终端数据库 Schema
-- 自动生成，与项目数据库完全匹配
-- ============================================================================

CREATE TABLE IF NOT EXISTS artifacts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name_zh TEXT NOT NULL UNIQUE,
  name_en TEXT,
  max_rarity INTEGER NOT NULL DEFAULT 5, -- 最高稀有度
  description_zh TEXT,
  flower_description_zh TEXT,         -- 生之花描述
  plume_description_zh TEXT,          -- 死之羽描述
  sands_description_zh TEXT,          -- 时之沙描述
  goblet_description_zh TEXT,         -- 空之杯描述
  circlet_description_zh TEXT,        -- 理之冠描述
  flower_name_zh TEXT,                -- 生之花
  plume_name_zh TEXT,                 -- 死之羽
  sands_name_zh TEXT,                 -- 时之沙
  goblet_name_zh TEXT,                -- 空之杯
  circlet_name_zh TEXT,               -- 理之冠
  two_piece_bonus TEXT,               -- 2件套效果
  four_piece_bonus TEXT,              -- 4件套效果
  story_zh TEXT,                      -- 背景故事
  flower_story_zh TEXT,               -- 生之花故事
  plume_story_zh TEXT,                -- 死之羽故事
  sands_story_zh TEXT,                -- 时之沙故事
  goblet_story_zh TEXT,               -- 空之杯故事
  circlet_story_zh TEXT,              -- 理之冠故事
  image TEXT,                         -- 圣遗物套装图片（生之花）
  plume_image TEXT,                   -- 死之羽图片
  sands_image TEXT,                   -- 时之沙图片
  goblet_image TEXT,                  -- 空之杯图片
  circlet_image TEXT,                 -- 理之冠图片
  sort_order INTEGER DEFAULT 0
, flower_image TEXT, source TEXT);

CREATE TABLE IF NOT EXISTS challenges (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  version TEXT NOT NULL,
  type TEXT NOT NULL,                 -- 'spiral_abyss' / 'imaginarium_theater' / 'perilous_trail'
  name_zh TEXT,
  start_date TEXT,
  end_date TEXT,
  description_zh TEXT,
  upper_buff TEXT,                    -- 深境螺旋上半Buff
  lower_buff TEXT,                    -- 深境螺旋下半Buff
  moon_blessing TEXT,                 -- 深境螺旋渊月祝福
  sort_order INTEGER DEFAULT 0
);

CREATE TABLE IF NOT EXISTS character_ascension_materials (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  character_id INTEGER NOT NULL REFERENCES characters(id) ON DELETE CASCADE,
  material_id INTEGER NOT NULL REFERENCES materials(id) ON DELETE CASCADE ON UPDATE CASCADE,
  quantity TEXT, element_id INTEGER,                      -- JSON: {ascension_level: quantity}
  UNIQUE(character_id, material_id)
);

CREATE TABLE IF NOT EXISTS character_constellations (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  character_id INTEGER NOT NULL REFERENCES characters(id) ON DELETE CASCADE,
  level INTEGER NOT NULL,             -- 1-6
  name_zh TEXT NOT NULL,
  description_zh TEXT,
  icon TEXT,
  element_id INTEGER
);

CREATE TABLE IF NOT EXISTS character_outfits (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  character_id INTEGER NOT NULL REFERENCES characters(id) ON DELETE CASCADE,
  name_zh TEXT NOT NULL,
  description_zh TEXT,
  image TEXT,                         -- 时装图片文件名
  avatar_image TEXT,                  -- 时装头像文件名（用于替换角色默认头像）
  is_default INTEGER DEFAULT 0,
  story_zh TEXT                        -- 时装故事文本
);

CREATE TABLE IF NOT EXISTS character_stories (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  character_id INTEGER NOT NULL REFERENCES characters(id) ON DELETE CASCADE,
  title_zh TEXT NOT NULL,
  content TEXT,
  sort_order INTEGER DEFAULT 0
);

CREATE TABLE IF NOT EXISTS character_talent_materials (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  character_id INTEGER NOT NULL REFERENCES characters(id) ON DELETE CASCADE,
  material_id INTEGER NOT NULL REFERENCES materials(id) ON DELETE CASCADE ON UPDATE CASCADE,
  material_type TEXT,                 -- 'book', 'boss_drop', 'common', 'weekly_boss'
  quantities TEXT, element_id INTEGER,                    -- JSON: {level_range: quantity}
  UNIQUE(character_id, material_id, material_type)
);

CREATE TABLE IF NOT EXISTS character_related_effects (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  character_id INTEGER NOT NULL REFERENCES characters(id) ON DELETE CASCADE,
  name TEXT NOT NULL,                  -- 效果名称（用于引用: [effect:名称]）
  content TEXT NOT NULL DEFAULT '',    -- 效果正文（支持 [color=...] [b] [i] 标记）
  sort_order INTEGER DEFAULT 0
);

CREATE TABLE IF NOT EXISTS character_talents (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  character_id INTEGER NOT NULL REFERENCES characters(id) ON DELETE CASCADE,
  type TEXT NOT NULL DEFAULT 'active', -- active(技能) / passive(固有天赋)
  name_zh TEXT NOT NULL,
  description_zh TEXT,
  icon TEXT,
  sort_order INTEGER DEFAULT 0,
  skill_table TEXT,
  element_id INTEGER
);

CREATE TABLE IF NOT EXISTS characters (
  id INTEGER PRIMARY KEY,
  name_zh TEXT NOT NULL UNIQUE,       -- 中文名
  name_en TEXT,                       -- 英文名 (如 Hu Tao)
  title_zh TEXT,                      -- 称号 (如「雪霁梅香」)
  rarity INTEGER NOT NULL DEFAULT 5,  -- 稀有度 (4/5)
  element_id INTEGER REFERENCES elements(id),
  weapon_type_id INTEGER REFERENCES weapon_types(id),
  region_id INTEGER REFERENCES regions(id),
  birthday TEXT,                      -- 生日 MM-DD
  affiliation TEXT,                   -- 所属 (如 往生堂)
  release_date TEXT,                  -- 上线日期 YYYY-MM-DD (如 2020-09-28)
  constellation_zh TEXT,              -- 命之座名称 (如 引蝶座)
  description_zh TEXT,                -- 角色简介
  story TEXT,                         -- 背景故事
  splash_art TEXT,                    -- 立绘文件名
  card_art TEXT,                      -- 头像文件名
  namecard_art TEXT,                  -- 名片文件名
  dish_name TEXT,                     -- 特殊料理名称
  dish_description TEXT,              -- 特殊料理描述
  dish_effect TEXT,                   -- 特殊料理效果
  dish_image TEXT,                    -- 特殊料理图片文件名
  -- 属性（由迁移自动添加，此处为文档说明）
  hp_80 INTEGER, hp_90 INTEGER, hp_95 INTEGER, hp_100 INTEGER,
  atk_80 INTEGER, atk_90 INTEGER, atk_95 INTEGER, atk_100 INTEGER,
  def_80 INTEGER, def_90 INTEGER, def_95 INTEGER, def_100 INTEGER,
  ascension_stat TEXT,                -- 突破属性名称（如 "暴击率"）
  ascension_stat_value REAL,          -- 突破属性数值
  ascension_stats TEXT,               -- 突破属性完整文本（如 "+19.2%"）
  character_type TEXT DEFAULT 'normal', -- 角色类型（normal / traveler）
  gallery_images TEXT,                -- 图库自定义图片 JSON: [{label, filename}]
  namecard_name TEXT,                 -- 名片名称
  namecard_description TEXT,          -- 名片简介（富文本标记）
  active_outfit_id INTEGER            -- 当前活动的时装 ID（用于切换头像显示）
);

CREATE TABLE IF NOT EXISTS element_reactions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name_zh TEXT NOT NULL,
  name_en TEXT,
  elements TEXT NOT NULL,             -- JSON: [element_id, element_id]
  type TEXT,                          -- transformative / amplifying / other
  base_damage_formula TEXT,
  description_zh TEXT,
  icon TEXT
);

CREATE TABLE IF NOT EXISTS elements (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name_zh TEXT NOT NULL UNIQUE,       -- 中文名 (火、水、风、雷、草、冰、岩)
  name_en TEXT NOT NULL UNIQUE,       -- 英文名 (Pyro, Hydro, Anemo, Electro, Dendro, Cryo, Geo)
  color TEXT NOT NULL,                -- 颜色 hex
  icon TEXT                           -- 元素图标文件名
);

CREATE TABLE IF NOT EXISTS enemies (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name_zh TEXT NOT NULL UNIQUE,
  name_en TEXT,
  type TEXT,                          -- 普通/精英/Boss/周本Boss
  description_zh TEXT,
  image TEXT,
  sort_order INTEGER DEFAULT 0
);

-- ── 敌情档案（大世界敌人为基准，挑战出场/地图标点另表关联）──
CREATE TABLE IF NOT EXISTS enemy_archive (
  id TEXT PRIMARY KEY,
  source TEXT DEFAULT 'alioth',          -- alioth / map（地图标点补录）
  alioth_id INTEGER,
  name_zh TEXT NOT NULL,
  name_en TEXT,
  title TEXT,                            -- 称号/别名，多段用 / 分隔
  category TEXT,                         -- 元素生命/丘丘部族/.../地方传奇/世界Boss
  subgroup TEXT,
  element TEXT,
  hp REAL,                               -- 生命成长系数（非最终面板）
  hp_curve INTEGER,
  atk REAL,
  atk_curve INTEGER,
  res_base TEXT,                         -- JSON [{key,value}]
  res_states TEXT,                       -- JSON [{state,all,values}]
  immune TEXT,                           -- JSON ["fire",...]
  icon TEXT,                             -- alioth 图标名
  codex TEXT,
  image_url TEXT,                        -- 远程图标兜底
  local_image TEXT,                      -- 图包 Monster/ 下的文件名（或地图图片名）
  description TEXT,
  guide TEXT,                            -- JSON {id,sections}
  tutorial TEXT,                         -- JSON [{images,text}]
  summon TEXT,                           -- JSON
  drops TEXT,                            -- JSON
  map_kind TEXT,                         -- world_boss/nightsoul_trial/local_legend
  base_id TEXT,                          -- 挑战变体指向大世界基础怪
  is_variant INTEGER DEFAULT 0,
  sort_order INTEGER DEFAULT 0,
  updated_at TEXT DEFAULT (datetime('now', 'localtime'))
);
CREATE INDEX IF NOT EXISTS idx_enemy_archive_category ON enemy_archive(category, sort_order);
CREATE INDEX IF NOT EXISTS idx_enemy_archive_name ON enemy_archive(name_zh);

CREATE TABLE IF NOT EXISTS enemy_appearances (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  enemy_id TEXT NOT NULL,
  enemy_name TEXT,                       -- 原始出场名（含「历经百战的」等前缀）
  mode TEXT NOT NULL,                    -- spiral_abyss / imaginarium_theater / perilous_trail
  phase TEXT,
  version TEXT,
  period TEXT,
  location TEXT,
  hp TEXT,
  level TEXT,
  note TEXT,
  variant_json TEXT,                     -- 挑战版本差异（别名/倍率/抗性/增益/技能说明）
  challenge_id INTEGER,                  -- 关联本地 challenges.id（能对上时）
  sort_order INTEGER DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_enemy_appearances_enemy ON enemy_appearances(enemy_id, mode, sort_order);
CREATE INDEX IF NOT EXISTS idx_enemy_appearances_mode ON enemy_appearances(mode, version);
CREATE INDEX IF NOT EXISTS idx_enemy_appearances_challenge ON enemy_appearances(challenge_id);

CREATE TABLE IF NOT EXISTS enemy_locations (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  enemy_id TEXT NOT NULL,
  placement_id TEXT,
  map_id TEXT,
  map_name TEXT,
  world_x REAL,
  world_y REAL,
  kind TEXT,                             -- world_boss / nightsoul_trial / local_legend
  tooltip_title TEXT,
  tooltip_body TEXT,
  world_hp TEXT,                         -- JSON 数组：世界8/9 血量行
  res_note TEXT,
  achievements TEXT,                     -- JSON 数组
  image TEXT
);
CREATE INDEX IF NOT EXISTS idx_enemy_locations_enemy ON enemy_locations(enemy_id, kind);
CREATE INDEX IF NOT EXISTS idx_enemy_locations_placement ON enemy_locations(placement_id);

CREATE TABLE IF NOT EXISTS enemy_archive_meta (
  key TEXT PRIMARY KEY,
  value TEXT
);

-- 用户手动编辑的敌情详情（crawl-enemies / 内置档案重导都不会删除）
CREATE TABLE IF NOT EXISTS enemy_overrides (
  enemy_id TEXT PRIMARY KEY,
  patch_json TEXT NOT NULL DEFAULT '{}',
  updated_at TEXT DEFAULT (datetime('now', 'localtime'))
);

-- 用户手动把敌人关联到摹忆中枢标点（与自动 enemy_locations 分开保存）
CREATE TABLE IF NOT EXISTS enemy_manual_locations (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  enemy_id TEXT NOT NULL,
  placement_id TEXT NOT NULL,
  note TEXT,
  sort_order INTEGER DEFAULT 0,
  created_at TEXT DEFAULT (datetime('now', 'localtime')),
  UNIQUE(enemy_id, placement_id)
);
CREATE INDEX IF NOT EXISTS idx_enemy_manual_locations_enemy ON enemy_manual_locations(enemy_id, sort_order);
CREATE INDEX IF NOT EXISTS idx_enemy_manual_locations_placement ON enemy_manual_locations(placement_id);

CREATE TABLE IF NOT EXISTS game_data (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  category TEXT NOT NULL,             -- 'damage_formula' / 'reaction' / 'stat' / 'gacha' / 'resin' / 'other'
  title_zh TEXT NOT NULL,
  content TEXT NOT NULL,              -- Markdown 格式的内容
  tags TEXT,                          -- JSON: [tag1, tag2]
  images TEXT,                        -- JSON: ["filename1.png", "filename2.jpg"]
  tables TEXT,                        -- JSON: [{ title, headers: [], rows: [[]] }]
  sort_order INTEGER DEFAULT 0,
  created_at TEXT DEFAULT (datetime('now', 'localtime')),
  updated_at TEXT DEFAULT (datetime('now', 'localtime'))
);

-- ── 关联条目（数据/角色/武器/圣遗物/材料之间的任意关联）──
CREATE TABLE IF NOT EXISTS related_links (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  source_type TEXT NOT NULL,        -- 'game_data' | 'characters' | 'weapons' | 'artifacts' | 'materials'
  source_id INTEGER NOT NULL,
  target_type TEXT NOT NULL,
  target_id INTEGER NOT NULL,
  label TEXT,                       -- 显示名称（创建时从源表查询，避免每次联表查询）
  sort_order INTEGER DEFAULT 0,
  created_at TEXT DEFAULT (datetime('now', 'localtime'))
);
CREATE INDEX IF NOT EXISTS idx_related_source ON related_links(source_type, source_id);
CREATE INDEX IF NOT EXISTS idx_related_target ON related_links(target_type, target_id);

CREATE TABLE IF NOT EXISTS websites (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  title_zh TEXT NOT NULL,
  url TEXT NOT NULL,
  description_zh TEXT,
  icon TEXT,
  image TEXT,
  sort_order INTEGER DEFAULT 0,
  created_at TEXT DEFAULT (datetime('now', 'localtime')),
  updated_at TEXT DEFAULT (datetime('now', 'localtime'))
);

CREATE TABLE IF NOT EXISTS imaginarium_theater_seasons (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  challenge_id INTEGER NOT NULL REFERENCES challenges(id) ON DELETE CASCADE,
  recommended_elements TEXT,          -- JSON: [element_id, ...] (推荐元素, max 3)
  opening_characters TEXT,            -- JSON: [character_id, ...] (开幕角色, max 6)
  special_guests TEXT,                -- JSON: [character_id, ...] (特邀角色, max 4)
  enemy_config TEXT,                  -- JSON: {"round3":["enemy"],"round6":[],"round8":[],"round10":[],"card1":[],"card2":[]}
  sort_order INTEGER DEFAULT 0
);

CREATE TABLE IF NOT EXISTS materials (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name_zh TEXT NOT NULL UNIQUE,
  name_en TEXT,
  type TEXT NOT NULL,                 -- character_ascension, weapon_ascension, talent, cooking, local_specialty, common, boss_drop, weekly_boss_drop, event
  rarity INTEGER DEFAULT 1,
  description_zh TEXT,
  source TEXT,                        -- 获取来源
  usage TEXT,                         -- 用途
  image TEXT,
  sort_order INTEGER DEFAULT 0
);

-- ── 食物：一个条目 = 一道菜（三形态合并），或一份无法烹饪的食材/饮品 ──
CREATE TABLE IF NOT EXISTS foods (
  id INTEGER PRIMARY KEY,             -- 普通形态的 nanoka 物品 ID（无普通形态时取任意形态）
  name_zh TEXT NOT NULL,              -- 普通形态名称，也是三形态的分组基名
  name_en TEXT,
  rarity INTEGER DEFAULT 1,
  type TEXT DEFAULT 'dish',           -- dish 正常料理 / special 特殊料理 / drink 饮品 / event 活动料理 / ingredient 食材
  category TEXT,                      -- 功效类别，如「提升攻击、提升暴击」
  region TEXT,                        -- 所属国家/地区（取自 wiki）
  description_zh TEXT,                -- 普通形态简介
  effect TEXT,                        -- 普通形态效果
  source TEXT,                        -- 获取方式
  image TEXT,                         -- 普通形态图片（文件名）
  has_variants INTEGER DEFAULT 0,     -- 是否存在「奇怪的/美味的」两种派生形态
  recipe_source TEXT,                 -- 食谱获取方式
  recipe_price TEXT,                  -- 食谱价格
  special_char TEXT,                  -- 特殊料理对应角色
  specialty TEXT,                     -- 特殊料理效果说明
  wiki_title TEXT,                    -- bilibili wiki 页面标题（回爬时优先命中）
  sort_order INTEGER DEFAULT 0
);

-- ── 食物形态：同一道菜的「奇怪的」/「普通」/「美味的」三个版本 ──
-- 三者名称、简介、效果各不相同（图片在 nanoka 中共用普通形态图标，可单独覆盖）
CREATE TABLE IF NOT EXISTS food_variants (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  food_id INTEGER NOT NULL REFERENCES foods(id) ON DELETE CASCADE,
  kind TEXT NOT NULL,                 -- weird 奇怪的 / normal 普通 / tasty 美味的
  item_id INTEGER,                    -- 该形态在 nanoka 中的物品 ID
  name_zh TEXT,
  name_en TEXT,
  description_zh TEXT,
  effect TEXT,
  image TEXT,
  rarity INTEGER,
  UNIQUE(food_id, kind)
);

-- ── 食物 → 烹饪材料（与材料板块条目关联）──
CREATE TABLE IF NOT EXISTS food_materials (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  food_id INTEGER NOT NULL REFERENCES foods(id) ON DELETE CASCADE,
  material_id INTEGER NOT NULL REFERENCES materials(id) ON DELETE CASCADE ON UPDATE CASCADE,
  quantity TEXT,
  UNIQUE(food_id, material_id)
);

-- ── 书籍：一个条目 = 一部书（多卷合并），正文按卷存在 book_volumes ──
-- 元数据（稀有度/体裁/国家/实装版本/图鉴）以 bilibili wiki 的语义化属性为准，
-- 正文与作者优先取米游社观测枢（HTML 段落规整），缺失时回退 wiki 的卷N内容。
CREATE TABLE IF NOT EXISTS books (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name_zh TEXT NOT NULL UNIQUE,       -- 书名（系列名，非单卷名）
  name_en TEXT,
  rarity INTEGER DEFAULT 0,           -- 稀有度 0-4（游戏内书籍最高 4 星）
  genre TEXT,                         -- 体裁，多值用「、」分隔（小说/诗歌/史书…）
  country TEXT,                       -- 国家/地区，多值用「、」分隔（蒙德/璃月…）
  version TEXT,                       -- 实装版本，多值用「、」分隔（如「1.0、2.6」）
  source TEXT,                        -- 获取方式（汇总各卷获取地点）
  source_type TEXT,                   -- 获取方式分类（观测枢：地图探索/NPC购买/任务获取）
  description_zh TEXT,                -- 描述（各卷描述去重合并）
  author TEXT,                        -- 作者（观测枢）
  image TEXT,                         -- 封面图片（文件名）
  wiki_title TEXT,                    -- bilibili wiki 页面标题（回爬时优先命中）
  mihoyo_id INTEGER,                  -- 米游社观测枢 content_id
  related_chars TEXT,                 -- 相关角色（wiki）
  illustrated INTEGER DEFAULT 0,      -- 是否收录进游戏内「图鉴」
  volume_count INTEGER DEFAULT 0,     -- 卷数（由 book_volumes 同步）
  sort_order INTEGER DEFAULT 0
);

-- ── 书籍卷/章：正文的最小单位 ──
CREATE TABLE IF NOT EXISTS book_volumes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  book_id INTEGER NOT NULL REFERENCES books(id) ON DELETE CASCADE,
  volume_no INTEGER NOT NULL,         -- 卷序，从 1 开始（排版与排序的唯一依据）
  title_zh TEXT,                      -- 卷名（如「野猪公主·卷一」）
  description_zh TEXT,                -- 本卷描述
  content TEXT,                       -- 本卷正文
  source TEXT,                        -- 本卷获取地点
  author TEXT,                        -- 本卷作者
  content_source TEXT,                -- 正文来源：mihoyo / biligame（便于排查与重爬）
  UNIQUE(book_id, volume_no)
);

CREATE TABLE IF NOT EXISTS perilous_trail_bosses (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      challenge_id INTEGER NOT NULL REFERENCES challenges(id) ON DELETE CASCADE,
      difficulty TEXT NOT NULL,
      boss_index INTEGER NOT NULL,
      boss_name TEXT,
      boss_image TEXT,
      boss_level INTEGER,
      boss_hp TEXT,
      advantages TEXT,
      disadvantages TEXT,
      details TEXT,
      sort_order INTEGER DEFAULT 0,
      resistances TEXT,
      hidden_info TEXT);

CREATE TABLE IF NOT EXISTS regions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name_zh TEXT NOT NULL UNIQUE,
  name_en TEXT NOT NULL UNIQUE,
  icon TEXT,
  sort_order INTEGER DEFAULT 0
);

CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT);

CREATE TABLE IF NOT EXISTS spiral_abyss_floors (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      challenge_id INTEGER NOT NULL REFERENCES challenges(id) ON DELETE CASCADE,
      chamber_number INTEGER NOT NULL,
      half INTEGER NOT NULL DEFAULT 1,
      enemies_data TEXT,
      sort_order INTEGER DEFAULT 0
    );

CREATE TABLE IF NOT EXISTS talent_levels (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  talent_id INTEGER NOT NULL REFERENCES character_talents(id) ON DELETE CASCADE,
  level INTEGER NOT NULL,             -- 1-15
  params TEXT                         -- JSON: [param1, param2, ...] 倍率参数
);

CREATE TABLE IF NOT EXISTS weapon_ascension_materials (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  weapon_id INTEGER NOT NULL REFERENCES weapons(id) ON DELETE CASCADE,
  material_id INTEGER NOT NULL REFERENCES materials(id) ON DELETE CASCADE ON UPDATE CASCADE,
  quantity TEXT,
  UNIQUE(weapon_id, material_id)
);

CREATE TABLE IF NOT EXISTS weapon_types (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name_zh TEXT NOT NULL UNIQUE,       -- 单手剑、双手剑、长柄武器、弓、法器
  name_en TEXT NOT NULL UNIQUE,
  icon TEXT
);

CREATE TABLE IF NOT EXISTS weapons (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name_zh TEXT NOT NULL UNIQUE,
  name_en TEXT,
  rarity INTEGER NOT NULL DEFAULT 4,  -- 1-5
  weapon_type_id INTEGER REFERENCES weapon_types(id),
  base_atk INTEGER NOT NULL,          -- 基础攻击力 (Lv1)
  max_base_atk INTEGER,               -- 基础攻击力 (Lv90)
  secondary_stat TEXT,                -- 副属性名称 (如 暴击伤害)
  secondary_stat_value REAL,          -- 副属性值 (Lv1)
  max_secondary_stat_value REAL,      -- 副属性值 (Lv90)
  passive_name_zh TEXT,               -- 被动/特效名
  passive_description_zh TEXT,        -- 被动描述
  refinement TEXT,                    -- 精炼等级描述 JSON
  story_zh TEXT,                      -- 背景故事
  description_zh TEXT,                -- 简介
  image TEXT,                         -- 武器图片文件名
  simple_art TEXT,                    -- 装备图文件名（用于头像）
  gallery_images TEXT,                -- JSON: [{label, filename}] 图库
  category TEXT DEFAULT '武器',       -- 分类：武器/武器装扮/TPS
  sort_order INTEGER DEFAULT 0
);

CREATE TABLE IF NOT EXISTS wish_banner_items (id INTEGER PRIMARY KEY AUTOINCREMENT, banner_id INTEGER NOT NULL REFERENCES wish_banners(id) ON DELETE CASCADE, item_type TEXT NOT NULL, item_id INTEGER NOT NULL, rarity INTEGER NOT NULL DEFAULT 5, sort_order INTEGER DEFAULT 0);

CREATE TABLE IF NOT EXISTS wish_banners (id INTEGER PRIMARY KEY AUTOINCREMENT, wish_id INTEGER NOT NULL REFERENCES wishes(id) ON DELETE CASCADE, name_zh TEXT, banner_image TEXT, sort_order INTEGER DEFAULT 0);

CREATE TABLE IF NOT EXISTS wish_rate_ups (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  wish_id INTEGER NOT NULL REFERENCES wishes(id) ON DELETE CASCADE,
  item_type TEXT NOT NULL,            -- 'character' or 'weapon'
  item_id INTEGER NOT NULL,           -- references characters.id or weapons.id
  is_featured INTEGER DEFAULT 1,      -- 5★ featured
  rarity_boost INTEGER DEFAULT 0,     -- for 4★ rate-up
  UNIQUE(wish_id, item_type, item_id)
);

CREATE TABLE IF NOT EXISTS wishes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  version TEXT NOT NULL,              -- 版本号 (如 5.0)
  phase INTEGER NOT NULL DEFAULT 1,   -- 阶段 (1/2)
  banner_type TEXT NOT NULL,          -- character-event / weapon-event / standard / beginner
  name_zh TEXT,
  banner_image TEXT,
  start_date TEXT,
  end_date TEXT,
  description_zh TEXT
);

CREATE TABLE IF NOT EXISTS version_tags (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  version TEXT NOT NULL,              -- 版本号 (如 5.7)
  tag TEXT NOT NULL,                  -- 标签文字
  color TEXT DEFAULT '#6366f1',       -- 标签颜色 hex
  sort_order INTEGER DEFAULT 0
);

CREATE TABLE IF NOT EXISTS version_additions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  version TEXT NOT NULL,              -- 版本号 (如 5.7)
  item_type TEXT NOT NULL,            -- 'character' / 'weapon' / 'artifact' / 'material' / 'wish'
  item_id INTEGER NOT NULL,           -- 对应表的 ID
  sort_order INTEGER DEFAULT 0,
  UNIQUE(version, item_type, item_id)
);

CREATE TABLE IF NOT EXISTS version_meta (
  version TEXT PRIMARY KEY,
  images TEXT DEFAULT '[]'
);

-- ═══════════════════════════════════════════════════
-- 摹忆中枢 — 原神大地图模块
-- ═══════════════════════════════════════════════════

-- 地图定义
CREATE TABLE IF NOT EXISTS map_maps (
  id TEXT PRIMARY KEY,                     -- 唯一标识如 'teyvat'
  name_zh TEXT NOT NULL,                   -- 显示名称如 '提瓦特'
  config TEXT NOT NULL DEFAULT '{}',       -- JSON: { tileSize(世界单位/片), srcPxPerTile, maxNativeZoom, tileFormat, anchorA[x,y], anchorB[x,y], distance, scale, mapW, mapH, tileRange, fullImage }
  sort_order INTEGER DEFAULT 0,
  created_at TEXT DEFAULT (datetime('now','localtime')),
  updated_at TEXT DEFAULT (datetime('now','localtime'))
);

-- 标点定义（开发者模式创建的标点模板）
CREATE TABLE IF NOT EXISTS map_markers (
  id TEXT PRIMARY KEY,                     -- uuid
  map_id TEXT NOT NULL REFERENCES map_maps(id) ON DELETE CASCADE,
  marker_type TEXT NOT NULL DEFAULT 'normal',  -- 'normal' | 'circle'
  image_filename TEXT,                     -- 图包中的图标文件名
  name_zh TEXT DEFAULT '',                 -- 标点名称
  category TEXT DEFAULT '',                -- 分类
  sort_order INTEGER DEFAULT 0,            -- 排序
  visibility TEXT DEFAULT '1,2,3',         -- 可见缩放级别
  special_function TEXT DEFAULT NULL,      -- JSON: null | { type:'switch_map', map_id } | { type:'tooltip', title, body, image } | { type:'both', switch_map, tooltip }
  base_config TEXT DEFAULT NULL,           -- JSON: 底盘配置
  is_favorite INTEGER DEFAULT 0,           -- 是否收藏
  created_by_dev INTEGER DEFAULT 1,        -- 1=开发者创建, 0=用户创建
  created_at TEXT DEFAULT (datetime('now','localtime')),
  updated_at TEXT DEFAULT (datetime('now','localtime'))
);

-- 已放置的标点（运行时记录）
CREATE TABLE IF NOT EXISTS map_marker_placements (
  id TEXT PRIMARY KEY,                     -- uuid
  map_id TEXT NOT NULL REFERENCES map_maps(id) ON DELETE CASCADE,
  marker_id TEXT NOT NULL REFERENCES map_markers(id) ON DELETE CASCADE,
  world_x REAL NOT NULL,                   -- 世界坐标 X
  world_y REAL NOT NULL,                   -- 世界坐标 Y
  custom_name TEXT DEFAULT '',             -- 自定义名称
  special_function TEXT DEFAULT NULL,      -- JSON: 特殊功能配置
  subscript TEXT DEFAULT '0',              -- '1'=显示右下角下标标记
  layer_id TEXT DEFAULT NULL,              -- 所属分层地图 ID（NULL=G层），关联 config.layers[].id
  sort_order INTEGER DEFAULT 0,            -- 图层排序（越大越靠上）
  created_by_dev INTEGER DEFAULT 1,        -- 1=开发者放置, 0=用户放置
  created_at TEXT DEFAULT (datetime('now','localtime'))
);

-- 文本框（开发者模式）
CREATE TABLE IF NOT EXISTS map_textboxes (
  id TEXT PRIMARY KEY,                     -- uuid
  map_id TEXT NOT NULL REFERENCES map_maps(id) ON DELETE CASCADE,
  text TEXT NOT NULL,
  level INTEGER NOT NULL DEFAULT 1,        -- 1/2/3 显示级别
  world_x REAL NOT NULL,                   -- 中心点世界坐标 X
  world_y REAL NOT NULL,                   -- 中心点世界坐标 Y
  layer_id TEXT DEFAULT NULL,              -- 所属分层地图 ID（NULL=G层），关联 config.layers[].id
  created_at TEXT DEFAULT (datetime('now','localtime')),
  updated_at TEXT DEFAULT (datetime('now','localtime'))
);

-- 全局默认配置（key-value 存储）
CREATE TABLE IF NOT EXISTS map_global_defaults (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at TEXT DEFAULT (datetime('now','localtime'))
);


-- 实战分析 v2：增减益包（基准库分发内容；user.db 同名表保存用户包）
CREATE TABLE IF NOT EXISTS combat_buff_packages (
  id TEXT PRIMARY KEY,
  series_id TEXT NOT NULL,
  name TEXT NOT NULL,
  owner_type TEXT NOT NULL DEFAULT 'other',
  owner_key TEXT,
  owner_name TEXT,
  owner_image TEXT,
  config_json TEXT NOT NULL DEFAULT '{}',
  base_variant INTEGER DEFAULT 0,
  data_json TEXT NOT NULL,
  created_at TEXT DEFAULT (datetime('now','localtime')),
  updated_at TEXT DEFAULT (datetime('now','localtime'))
);
CREATE INDEX IF NOT EXISTS idx_combat_pkg_series ON combat_buff_packages(series_id);

-- 实战分析 v2：测试组合（按被分析角色绑定；保存在 user.db；基准库表仅用于开发者分发/兼容）
CREATE TABLE IF NOT EXISTS combat_test_combinations (
  id TEXT PRIMARY KEY,
  character_id INTEGER,
  character_name TEXT,
  name TEXT NOT NULL,
  data_json TEXT NOT NULL,
  created_at TEXT DEFAULT (datetime('now','localtime')),
  updated_at TEXT DEFAULT (datetime('now','localtime'))
);
CREATE INDEX IF NOT EXISTS idx_combat_combo_char ON combat_test_combinations(character_id);

-- 提瓦特实战分析局：同角色多套配装（角色基础值 / 武器 / 圣遗物 / 面板微调 / 分析配置）
CREATE TABLE IF NOT EXISTS combat_lab_loadouts (
  id TEXT PRIMARY KEY,
  character_id INTEGER,
  character_name TEXT,
  name TEXT NOT NULL,
  data_json TEXT NOT NULL,
  created_at TEXT DEFAULT (datetime('now','localtime')),
  updated_at TEXT DEFAULT (datetime('now','localtime'))
);
CREATE INDEX IF NOT EXISTS idx_combat_lab_loadouts_char ON combat_lab_loadouts(character_id);

-- ═══════════════════════════════════════════════════
-- 角色语音 — 只保存中文语音文字（不保存音频/CV）
-- ═══════════════════════════════════════════════════
-- ── 智慧宫 · 日月全事（内置快照 / 开发者模式同步） ──
CREATE TABLE IF NOT EXISTS wisehall_pages (
  page_key TEXT PRIMARY KEY,
  module TEXT NOT NULL DEFAULT '',
  kind TEXT DEFAULT '',
  title TEXT NOT NULL,
  subtitle TEXT,
  nation TEXT,
  icon TEXT,
  order_index INTEGER NOT NULL DEFAULT 0,
  summary TEXT,
  source_url TEXT,
  word_count INTEGER NOT NULL DEFAULT 0,
  section_count INTEGER NOT NULL DEFAULT 0,
  footnote_count INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT DEFAULT (datetime('now', 'localtime'))
);
CREATE INDEX IF NOT EXISTS idx_wisehall_pages_module ON wisehall_pages(module, order_index);

CREATE TABLE IF NOT EXISTS wisehall_sections (
  section_key TEXT PRIMARY KEY,
  page_key TEXT NOT NULL,
  parent_key TEXT,
  level INTEGER NOT NULL DEFAULT 1,
  title TEXT,
  anchor TEXT,
  content TEXT,
  summary TEXT,
  sort_order INTEGER NOT NULL DEFAULT 0,
  word_count INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_wisehall_sections_page ON wisehall_sections(page_key, sort_order);

CREATE TABLE IF NOT EXISTS wisehall_footnotes (
  page_key TEXT NOT NULL,
  n INTEGER NOT NULL,
  text TEXT,
  PRIMARY KEY (page_key, n)
);

CREATE TABLE IF NOT EXISTS wisehall_timeline (
  row_index INTEGER NOT NULL,
  col_start INTEGER NOT NULL,
  colspan INTEGER NOT NULL DEFAULT 1,
  nation TEXT,
  period TEXT,
  period_span INTEGER NOT NULL DEFAULT 1,
  subperiod TEXT,
  heading TEXT,
  items_json TEXT DEFAULT '[]',
  empty INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (row_index, col_start)
);
CREATE INDEX IF NOT EXISTS idx_wisehall_timeline_nation ON wisehall_timeline(nation, row_index);

CREATE TABLE IF NOT EXISTS wisehall_meta (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  site_title TEXT,
  source_url TEXT,
  canonical TEXT,
  fetched_at TEXT,
  seed_version INTEGER NOT NULL DEFAULT 0,
  nations_json TEXT DEFAULT '[]',
  topics_json TEXT DEFAULT '[]',
  timeline_columns_json TEXT DEFAULT '[]',
  periods_json TEXT DEFAULT '[]',
  last_synced_at TEXT,
  page_count INTEGER NOT NULL DEFAULT 0,
  section_count INTEGER NOT NULL DEFAULT 0,
  source_kind TEXT NOT NULL DEFAULT 'seed'
);

-- ── 旅记 · 任务目录（只存章节元信息；正文在可选的 quest.db） ──
CREATE TABLE IF NOT EXISTS quest_catalog (
  id INTEGER PRIMARY KEY,
  type TEXT NOT NULL DEFAULT 'oq',
  chapter_num TEXT DEFAULT '',
  title TEXT NOT NULL DEFAULT '',
  icon TEXT DEFAULT '',
  image_title TEXT DEFAULT '',
  route TEXT DEFAULT '',
  sort_order INTEGER NOT NULL DEFAULT 0,
  quest_titles_json TEXT DEFAULT '[]',
  quest_count INTEGER NOT NULL DEFAULT 0,
  step_count INTEGER NOT NULL DEFAULT 0,
  line_count INTEGER NOT NULL DEFAULT 0,
  char_count INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT DEFAULT ''
);
CREATE INDEX IF NOT EXISTS idx_quest_catalog_type ON quest_catalog(type, sort_order);

CREATE TABLE IF NOT EXISTS character_voices (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  character_id INTEGER NOT NULL REFERENCES characters(id) ON DELETE CASCADE,
  category TEXT NOT NULL DEFAULT '角色语音', -- 页签分类：角色语音 / 元素战技 / 元素爆发 / …
  title TEXT NOT NULL,                        -- 语音类型（如「初次见面…」「闲聊·往生堂」）
  content TEXT NOT NULL,                      -- 中文语音正文（纯文字）
  sort_order INTEGER DEFAULT 0,
  source_url TEXT                             -- 语音页地址（用于标注来源）
);
CREATE INDEX IF NOT EXISTS idx_character_voices_char ON character_voices(character_id, sort_order);
CREATE INDEX IF NOT EXISTS idx_character_voices_category ON character_voices(character_id, category);

-- ═══════════════════════════════════════════════════
-- 北陆图书馆 — 原神考据智库（基准库）
-- 一页 wiki 的层级标题拆成词条；content 为清洗后的 Markdown 风格正文。
-- ═══════════════════════════════════════════════════
CREATE TABLE IF NOT EXISTS northland_entries (
  entry_key TEXT PRIMARY KEY,                 -- 稳定键：词条路径，如「提瓦特 / 龙 / 七龙王」
  parent_key TEXT,                            -- 上级词条键（顶级为空字符串）
  level INTEGER NOT NULL DEFAULT 1,           -- wiki 标题层级 1~6
  title TEXT NOT NULL,
  subtitle TEXT,                              -- 地区大标题的副标题（如「风与牧歌的城邦」）
  path TEXT NOT NULL,                         -- 完整路径（面包屑用）
  content TEXT,                               -- 本级正文（Markdown 风格；不含子词条）
  summary TEXT,                               -- 纯文字摘要（列表/搜索结果用）
  sort_order INTEGER NOT NULL DEFAULT 0,      -- 页面内顺序
  anchor TEXT,                                -- wiki 锚点
  source_url TEXT,                            -- 词条在 wiki 上的地址
  updated_at TEXT DEFAULT (datetime('now','localtime'))
);
CREATE INDEX IF NOT EXISTS idx_northland_parent ON northland_entries(parent_key, sort_order);
CREATE INDEX IF NOT EXISTS idx_northland_level ON northland_entries(level, sort_order);

CREATE TABLE IF NOT EXISTS northland_meta (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  source_page TEXT,
  source_url TEXT,
  revision TEXT,                              -- wiki revid（用于识别是否有更新）
  entry_count INTEGER DEFAULT 0,
  intro TEXT,                                 -- 页面导语（总览页展示）
  last_synced_at TEXT,
  seed_version INTEGER DEFAULT 0               -- 已应用的内置种子版本（用于修正旧数据）
);
