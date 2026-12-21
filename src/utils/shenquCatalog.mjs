// ═════════════════════════════════════════════════════════════════
// shenquCatalog.mjs — 「神区话鉴」目录构建（纯函数，node 可单测）
//
// 输入是数据库原始行，输出统一的 item 形状：
//   { key, section, id, name, sublabel, rarity, image, imageKind,
//     splashImage?, altImage?, variants?[], defaultVariantLabel? }
//
// imageKind: 'db'   图片来自图包（readImage）
//            'user' 图片来自 user_images（readUserImage）
// ═════════════════════════════════════════════════════════════════
import { dedupePerilousBosses, SECTION_DEFS } from './shenqu.mjs'

const MATERIAL_TYPE_LABELS = {
  character_ascension: '角色突破',
  weapon_ascension: '武器突破',
  talent: '天赋书',
  cooking: '食材',
  local_specialty: '地区特产',
  common: '通用掉落',
  boss_drop: 'Boss掉落',
  weekly_boss_drop: '周本掉落',
  event: '活动材料',
  valuable: '贵重物品',
  // 数据库里存在中英文混用的值
  天赋书: '天赋书',
  Boss掉落: 'Boss掉落',
  周本掉落: '周本掉落',
  通用掉落: '通用掉落',
  角色突破素材: '角色突破',
  武器突破: '武器突破',
  至冬区域特产: '地区特产',
}

const DATA_CATEGORY_LABELS = {
  damage_formula: '计算公式',
  reaction: '元素反应',
  stat: '游戏机制',
  gacha: '祈愿',
  resin: '树脂',
  other: '其他',
}

const FOOD_TYPE_LABELS = {
  dish: '料理',
  food: '食物',
  ingredient: '食材',
  drink: '饮品',
  potion: '药剂',
}

export function materialTypeLabel(type) {
  return MATERIAL_TYPE_LABELS[type] || (type ? String(type) : '材料')
}

export function dataCategoryLabel(category) {
  return DATA_CATEGORY_LABELS[category] || (category ? String(category) : '数据')
}

export function foodTypeLabel(type) {
  return FOOD_TYPE_LABELS[type] || (type ? String(type) : '食物')
}

function numOrNull(value) {
  if (value == null || value === '') return null
  const n = Number(value)
  return Number.isFinite(n) ? n : null
}

function safeHost(url) {
  const s = String(url || '')
  const m = /^[a-z]+:\/\/([^/]+)/i.exec(s)
  return m ? m[1].replace(/^www\./, '') : s
}

// ── 角色 ────────────────────────────────────────────────────────
export function buildCharacterItems(rows, outfitRows) {
  const outfitsByChar = new Map()
  for (const o of outfitRows || []) {
    const cid = o?.character_id
    if (cid == null) continue
    if (!outfitsByChar.has(cid)) outfitsByChar.set(cid, [])
    outfitsByChar.get(cid).push(o)
  }

  const items = []
  for (const row of rows || []) {
    if (!row) continue
    const outfits = (outfitsByChar.get(row.id) || []).slice().sort((a, b) => {
      const da = a.is_default ? 0 : 1
      const db = b.is_default ? 0 : 1
      return da - db || (Number(a.id) || 0) - (Number(b.id) || 0)
    })
    const active = outfits.find(o => String(o.id) === String(row.active_outfit_id)) || null
    // 与角色页一致：当前活动时装的配套头像优先，否则用角色默认头像
    const defaultImage = active?.avatar_image || row.card_art || null
    const variants = []
    const seen = new Set()
    for (const o of outfits) {
      const img = o.avatar_image || (o.is_default ? row.card_art : o.image) || row.card_art || null
      if (!img) continue
      const label = o.name_zh || '时装'
      const dedupeKey = `${label}::${img}`
      if (seen.has(dedupeKey)) continue
      seen.add(dedupeKey)
      variants.push({
        id: o.id,
        label,
        image: img,
        imageKind: 'db',
        isDefault: !!o.is_default,
      })
    }
    items.push({
      key: `char:${row.id}`,
      section: 'characters',
      id: row.id,
      name: row.name_zh || `角色 ${row.id}`,
      sublabel: row.rarity ? `${row.rarity}★` : '角色',
      rarity: numOrNull(row.rarity),
      image: defaultImage,
      imageKind: 'db',
      splashImage: row.splash_art || null,
      variants,
      defaultVariantLabel: active?.name_zh ? `头像 · ${active.name_zh}` : '头像',
      activeOutfitId: active?.id ?? null,
    })
  }
  return items
}

// ── 武器 ────────────────────────────────────────────────────────
export function buildWeaponItems(rows) {
  const items = []
  for (const row of rows || []) {
    if (!row) continue
    const equip = row.simple_art || row.image || null
    const icon = row.image && row.image !== equip ? row.image : null
    const category = row.category && row.category !== '武器' ? row.category : '武器'
    items.push({
      key: `weapon:${row.id}`,
      section: 'weapons',
      id: row.id,
      name: row.name_zh || `武器 ${row.id}`,
      sublabel: category,
      rarity: numOrNull(row.rarity),
      image: equip,
      imageKind: 'db',
      altImage: icon,
      defaultVariantLabel: '装备图',
    })
  }
  return items
}

// ── 圣遗物 ──────────────────────────────────────────────────────
// 代表图默认生之花；没有生之花图时用理之冠（如「祭火之人」系列）。
export function buildArtifactItems(rows) {
  const items = []
  for (const row of rows || []) {
    if (!row) continue
    const flower = row.flower_image || row.image || null
    const circlet = row.circlet_image || null
    const image = flower || circlet
    const altImage = circlet && circlet !== image ? circlet : null
    items.push({
      key: `artifact:${row.id}`,
      section: 'artifacts',
      id: row.id,
      name: row.name_zh || `圣遗物 ${row.id}`,
      sublabel: '圣遗物',
      rarity: numOrNull(row.max_rarity),
      image,
      imageKind: 'db',
      altImage,
      defaultVariantLabel: flower ? '生之花' : '理之冠',
    })
  }
  return items
}

// ── 背包 ────────────────────────────────────────────────────────
export function buildMaterialItems(rows) {
  const items = []
  for (const row of rows || []) {
    if (!row) continue
    items.push({
      key: `material:${row.id}`,
      section: 'materials',
      id: row.id,
      name: row.name_zh || `材料 ${row.id}`,
      sublabel: materialTypeLabel(row.type),
      rarity: numOrNull(row.rarity),
      image: row.image || null,
      imageKind: 'db',
    })
  }
  return items
}

// ── 书籍 ────────────────────────────────────────────────────────
export function buildBookItems(rows) {
  const items = []
  for (const row of rows || []) {
    if (!row) continue
    items.push({
      key: `book:${row.id}`,
      section: 'books',
      id: row.id,
      name: row.name_zh || `书籍 ${row.id}`,
      sublabel: row.genre || '书籍',
      rarity: numOrNull(row.rarity),
      image: row.image || null,
      imageKind: 'db',
    })
  }
  return items
}

// ── 食物 ────────────────────────────────────────────────────────
export function buildFoodItems(rows) {
  const items = []
  for (const row of rows || []) {
    if (!row) continue
    items.push({
      key: `food:${row.id}`,
      section: 'foods',
      id: row.id,
      name: row.name_zh || `食物 ${row.id}`,
      sublabel: row.category || foodTypeLabel(row.type),
      rarity: numOrNull(row.rarity),
      image: row.image || null,
      imageKind: 'db',
    })
  }
  return items
}

// ── 幽境危战 ────────────────────────────────────────────────────
export function buildPerilousItems(rows) {
  return dedupePerilousBosses(rows)
}

// ── 数据 ────────────────────────────────────────────────────────
// 数据条目普遍没有图片：image = null，界面用文字卡。
export function buildDataItems(rows) {
  const items = []
  for (const row of rows || []) {
    if (!row) continue
    items.push({
      key: `data:${row.id}`,
      section: 'data',
      id: row.id,
      name: row.title_zh || `数据 ${row.id}`,
      sublabel: dataCategoryLabel(row.category),
      rarity: null,
      image: null,
      imageKind: 'db',
    })
  }
  return items
}

// ── 站点 ────────────────────────────────────────────────────────
export function buildWebsiteItems(rows) {
  const items = []
  for (const row of rows || []) {
    if (!row) continue
    items.push({
      key: `website:${row.id}`,
      section: 'websites',
      id: row.id,
      name: row.title_zh || `站点 ${row.id}`,
      sublabel: safeHost(row.url),
      rarity: null,
      image: row.icon || null,
      imageKind: 'db',
      url: row.url || '',
    })
  }
  return items
}

// ── 自定义 ──────────────────────────────────────────────────────
export function buildCustomItems(rows) {
  const items = []
  for (const row of rows || []) {
    if (!row) continue
    const id = String(row.id ?? row.custom_id ?? '')
    if (!id) continue
    items.push({
      key: `custom:${id}`,
      section: 'custom',
      id,
      name: row.name || '自定义物品',
      sublabel: '自定义',
      rarity: null,
      image: row.image || null,
      imageKind: 'user',
      custom: true,
    })
  }
  return items
}

// ── 汇总 ────────────────────────────────────────────────────────
export function buildCatalog(sectionItems) {
  const sections = {}
  const byKey = new Map()
  for (const def of SECTION_DEFS) {
    const list = []
    for (const item of sectionItems?.[def.id] || []) {
      if (!item || !item.key || byKey.has(item.key)) continue
      byKey.set(item.key, item)
      list.push(item)
    }
    sections[def.id] = list
  }
  const counts = Object.fromEntries(SECTION_DEFS.map(d => [d.id, sections[d.id].length]))
  return { sections, byKey, counts }
}

export function replaceCatalogSection(catalog, sectionId, items) {
  if (!catalog) return catalog
  const nextSections = { ...catalog.sections, [sectionId]: [] }
  const nextByKey = new Map()
  for (const def of SECTION_DEFS) {
    if (def.id === sectionId) continue
    const list = []
    for (const item of nextSections[def.id] || []) {
      if (!item || !item.key || nextByKey.has(item.key)) continue
      nextByKey.set(item.key, item)
      list.push(item)
    }
    nextSections[def.id] = list
  }
  // 用新列表替换目标板块，并重建 byKey（其余板块保持引用）
  const clean = []
  const seen = new Set()
  for (const item of items || []) {
    if (!item || !item.key || seen.has(item.key) || nextByKey.has(item.key)) continue
    seen.add(item.key)
    clean.push(item)
  }
  nextSections[sectionId] = clean
  for (const item of clean) nextByKey.set(item.key, item)
  const counts = Object.fromEntries(SECTION_DEFS.map(d => [d.id, nextSections[d.id].length]))
  return { sections: nextSections, byKey: nextByKey, counts }
}
