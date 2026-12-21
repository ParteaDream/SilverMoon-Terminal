// ═════════════════════════════════════════════════════════════════
// hourglassPage.mjs — 时之沙「页面视图」的数据模型（纯逻辑）
//
// 输入：两份数据库快照（{ 表名: 行数组 }）+ 条目类型 / id
// 输出：{ table, id, name, sections: [{ key, label, icon, rows }] }
//
// 每一行都同时带左（导入库）/ 右（当前基准库）两侧内容：
//   - 两侧都有 → 按内容锚点一一对应（同名字段 / 同一序号 / 同一个 BOSS）
//   - 只有一侧有 → 另一侧为 null，界面补空占位
// 行上的 diff 标记用于差异高亮、锚点跳转与「上一处 / 下一处」。
//
// 注意：skill_table / gallery_images 这类 JSON 字符串在这里先解析成结构化数据，
// 不经过 stripFormatTags；其余文本统一去格式标记后比较与展示。
// ═════════════════════════════════════════════════════════════════

import { stripFormatTags } from './hourglassDiff.mjs'
import { wordDiff, compareSkillRows, safeParse } from './hourglassText.mjs'
import { parseResistances, summarizeResistances } from './perilousResist.js'

// ── 查找表（与 seed.sql 的 id 对应；未知 id 回退 #id）──

const ELEMENT_NAMES = { 1: '火', 2: '水', 3: '风', 4: '雷', 5: '草', 6: '冰', 7: '岩' }
const ELEMENT_COLORS = {
  1: '#ef4444', 2: '#3b82f6', 3: '#22d3ee', 4: '#a855f7',
  5: '#22c55e', 6: '#67e8f9', 7: '#eab308',
}
const WEAPON_TYPE_NAMES = { 1: '单手剑', 2: '双手剑', 3: '长柄武器', 4: '弓', 5: '法器' }
const REGION_NAMES = {
  1: '蒙德', 2: '璃月', 3: '稻妻', 4: '须弥', 5: '枫丹',
  6: '纳塔', 7: '至冬', 8: '其他', 9: '挪德卡莱',
}
const CHARACTER_TYPE_LABELS = { normal: '普通角色', traveler: '旅行者' }

const TALENT_TYPE_LABELS = {
  normal_attack: '普通攻击',
  elemental_skill: '元素战技',
  passive_special: '固有天赋·特殊',
  elemental_burst: '元素爆发',
  passive: '固有天赋',
}

const DIFFICULTY_LABELS = {
  treacherous: '险恶', fearless: '无畏', desperate: '绝境',
  normal: '险恶', hard: '无畏', // 兼容旧 fixture
}

const DIFFICULTY_ORDER = {
  treacherous: 0, normal: 0, fearless: 1, hard: 1, desperate: 2,
}

const ARTIFACT_PIECES = [
  { key: 'flower', label: '生之花' },
  { key: 'plume', label: '死之羽' },
  { key: 'sands', label: '时之沙' },
  { key: 'goblet', label: '空之杯' },
  { key: 'circlet', label: '理之冠' },
]

// ── 基础工具 ──

const has = (v) => v !== null && v !== undefined && v !== ''
const sameIds = (a, b) => String(a) === String(b)

function toText(v) {
  if (v === null || v === undefined) return ''
  if (typeof v === 'string') return stripFormatTags(v).replace(/\r\n?/g, '\n').trim()
  if (typeof v === 'number') return String(v)
  if (typeof v === 'boolean') return v ? '是' : '否'
  if (Array.isArray(v)) return v.map(toText).filter(Boolean).join(' / ')
  try { return JSON.stringify(v, null, 2) } catch { return String(v) }
}

function bySortOrder(a, b) {
  const da = Number(a?.sort_order) || 0
  const db = Number(b?.sort_order) || 0
  if (da !== db) return da - db
  return (Number(a?.id) || 0) - (Number(b?.id) || 0)
}

function rowsOf(data, table) {
  return Array.isArray(data?.[table]) ? data[table] : []
}

function findById(rows, id, predicate) {
  return rows.find(r => sameIds(r.id, id) && (!predicate || predicate(r))) || null
}

function childrenOf(data, table, fk, id, predicate) {
  return rowsOf(data, table)
    .filter(r => sameIds(r[fk], id) && (!predicate || predicate(r)))
    .slice()
    .sort(bySortOrder)
}

function starsOf(rarity) {
  const n = Number(rarity)
  return n > 0 ? n : 0
}

function elementName(id) {
  return ELEMENT_NAMES[id] || (has(id) ? `#${id}` : '')
}

function elementColor(id) {
  return ELEMENT_COLORS[id] || '#94a3b8'
}

function weaponTypeName(id) {
  return WEAPON_TYPE_NAMES[id] || (has(id) ? `#${id}` : '')
}

function regionName(id) {
  return REGION_NAMES[id] || (has(id) ? `#${id}` : '')
}

// ── 行构造 ──

function textRow(prefix, key, label, leftVal, rightVal, kind = 'text') {
  const a = toText(leftVal)
  const b = toText(rightVal)
  if (!a && !b) return null
  const changed = a !== b
  return {
    key: `${prefix}.${key}`,
    kind,
    label,
    left: a ? { text: a } : null,
    right: b ? { text: b } : null,
    diff: changed,
    inline: changed && a && b ? wordDiff(a, b) : null,
  }
}

function imageRow(prefix, key, label, leftFile, rightFile, height = 140) {
  const a = has(leftFile) ? String(leftFile) : ''
  const b = has(rightFile) ? String(rightFile) : ''
  if (!a && !b) return null
  return {
    key: `${prefix}.${key}`,
    kind: 'image',
    label,
    height,
    left: a ? { file: a } : null,
    right: b ? { file: b } : null,
    diff: a !== b,
  }
}

function headingRow(prefix, key, leftObj, rightObj) {
  const a = leftObj || null
  const b = rightObj || null
  if (!a && !b) return null
  const changed = JSON.stringify(a) !== JSON.stringify(b)
  return {
    key: `${prefix}.${key}`,
    kind: 'heading',
    label: '',
    left: a,
    right: b,
    diff: changed,
  }
}

function subheadRow(prefix, key, leftObj, rightObj) {
  const a = leftObj || null
  const b = rightObj || null
  if (!a && !b) return null
  return {
    key: `${prefix}.${key}`,
    kind: 'subhead',
    label: '',
    left: a,
    right: b,
    diff: JSON.stringify(a) !== JSON.stringify(b),
  }
}

function markupRow(prefix, key, label, leftVal, rightVal) {
  const a = toText(leftVal)
  const b = toText(rightVal)
  if (!a && !b) return null
  const changed = a !== b
  return {
    key: `${prefix}.${key}`,
    kind: 'markup',
    label,
    left: a ? { parts: parseElementMarkup(a) } : null,
    right: b ? { parts: parseElementMarkup(b) } : null,
    diff: changed,
  }
}

function statsRow(prefix, key, label, leftRow, rightRow) {
  const levels = [80, 90, 95, 100]
  const build = (row) => {
    if (!row) return null
    return [
      { label: '生命值', values: levels.map(l => row[`hp_${l}`]) },
      { label: '攻击力', values: levels.map(l => row[`atk_${l}`]) },
      { label: '防御力', values: levels.map(l => row[`def_${l}`]) },
    ]
  }
  const left = build(leftRow)
  const right = build(rightRow)
  if (!left && !right) return null
  const changed = []
  if (left && right) {
    left.forEach((r, ri) => {
      r.values.forEach((v, ci) => {
        if (String(v ?? '') !== String(right[ri]?.values?.[ci] ?? '')) changed.push(`${ri}-${ci}`)
      })
    })
  }
  const diff = (!left !== !right) || changed.length > 0
  return {
    key: `${prefix}.${key}`,
    kind: 'stats',
    label,
    levels,
    left: left ? { rows: left } : null,
    right: right ? { rows: right } : null,
    diff,
    changed,
  }
}

function skillTableRow(prefix, key, label, leftTalent, rightTalent) {
  const aObj = safeParse(leftTalent?.skill_table)
  const bObj = safeParse(rightTalent?.skill_table)
  const aRows = Array.isArray(aObj?.rows) ? aObj.rows : []
  const bRows = Array.isArray(bObj?.rows) ? bObj.rows : []
  if (!aRows.length && !bRows.length) return null
  const compare = compareSkillRows(aRows, bRows)
  const changed = compare.changedCells.size > 0 || compare.labelChanged.size > 0
    || aRows.length !== bRows.length
  return {
    key: `${prefix}.${key}`,
    kind: 'skillTable',
    label,
    left: aRows.length ? { rows: aRows } : null,
    right: bRows.length ? { rows: bRows } : null,
    compare,
    diff: (!aRows.length !== !bRows.length) || changed,
  }
}

function parseElementMarkup(text) {
  const parts = []
  const regex = /\{(\d+)\}/g
  let lastIdx = 0
  let match
  let found = false
  while ((match = regex.exec(text)) !== null) {
    found = true
    if (match.index > lastIdx) parts.push({ type: 'text', text: text.slice(lastIdx, match.index) })
    const id = Number(match[1])
    parts.push({ type: 'element', id, name: elementName(id), color: elementColor(id) })
    lastIdx = match.index + match[0].length
  }
  if (!found) return [{ type: 'text', text }]
  if (lastIdx < text.length) parts.push({ type: 'text', text: text.slice(lastIdx) })
  return parts
}

function section(key, label, icon, rows) {
  return { key, label, icon, rows: rows.filter(Boolean) }
}

function makePage(table, id, name, sections) {
  return {
    table,
    id,
    name,
    sections: sections.filter(s => s.rows.length > 0),
  }
}

// ── 角色 ──

function characterHeading(row) {
  if (!row) return null
  return { name: toText(row.name_zh), rarity: starsOf(row.rarity), note: '' }
}

function characterPage({ id, name, extData, curData }) {
  const a = findById(rowsOf(extData, 'characters'), id)
  const b = findById(rowsOf(curData, 'characters'), id)
  const aTalents = childrenOf(extData, 'character_talents', 'character_id', id)
  const bTalents = childrenOf(curData, 'character_talents', 'character_id', id)
  const aCons = childrenOf(extData, 'character_constellations', 'character_id', id)
  const bCons = childrenOf(curData, 'character_constellations', 'character_id', id)
  const aEffects = childrenOf(extData, 'character_related_effects', 'character_id', id)
  const bEffects = childrenOf(curData, 'character_related_effects', 'character_id', id)
  const aOutfits = childrenOf(extData, 'character_outfits', 'character_id', id)
  const bOutfits = childrenOf(curData, 'character_outfits', 'character_id', id)

  const sections = []

  sections.push(section('hero', '角色概览', '🎭', [
    imageRow('hero', 'splash', '立绘', a?.splash_art, b?.splash_art, 200),
    imageRow('hero', 'card', '头像', a?.card_art, b?.card_art, 88),
    headingRow('hero', 'heading', characterHeading(a), characterHeading(b)),
    textRow('hero', 'title', '称号', a?.title_zh, b?.title_zh),
    textRow('hero', 'name_en', '英文名', a?.name_en, b?.name_en),
    textRow('hero', 'birthday', '生日', a?.birthday, b?.birthday),
    textRow('hero', 'affiliation', '所属', a?.affiliation, b?.affiliation),
    textRow('hero', 'release', '上线日期', a?.release_date, b?.release_date),
    textRow('hero', 'constellation', '命之座', a?.constellation_zh, b?.constellation_zh),
    textRow('hero', 'type', '角色类型',
      a ? (CHARACTER_TYPE_LABELS[a.character_type] || a.character_type || '') : '',
      b ? (CHARACTER_TYPE_LABELS[b.character_type] || b.character_type || '') : ''),
  ]))

  sections.push(section('info', '基本信息', '📋', [
    textRow('info', 'description', '简介', a?.description_zh, b?.description_zh),
    textRow('info', 'element', '元素', elementName(a?.element_id), elementName(b?.element_id), 'field'),
    textRow('info', 'weapon_type', '武器类型', weaponTypeName(a?.weapon_type_id), weaponTypeName(b?.weapon_type_id), 'field'),
    textRow('info', 'region', '地区', regionName(a?.region_id), regionName(b?.region_id), 'field'),
    textRow('info', 'ascension_stat', '突破属性', a?.ascension_stat, b?.ascension_stat, 'field'),
    textRow('info', 'ascension_value', '突破属性值', a?.ascension_stat_value, b?.ascension_stat_value, 'field'),
    textRow('info', 'ascension_text', '突破成长', a?.ascension_stats, b?.ascension_stats, 'field'),
  ]))

  sections.push(section('stats', '等级属性', '📈', [
    statsRow('stats', 'levels', '生命 / 攻击 / 防御', a, b),
  ]))

  const talentRows = []
  const maxTalents = Math.max(aTalents.length, bTalents.length)
  for (let i = 0; i < maxTalents; i++) {
    const ta = aTalents[i] || null
    const tb = bTalents[i] || null
    const prefix = `talents.${i}`
    talentRows.push(subheadRow(prefix, 'head',
      ta ? { badge: TALENT_TYPE_LABELS[ta.type] || ta.type || '天赋', title: toText(ta.name_zh) } : null,
      tb ? { badge: TALENT_TYPE_LABELS[tb.type] || tb.type || '天赋', title: toText(tb.name_zh) } : null))
    talentRows.push(textRow(prefix, 'desc', '描述', ta?.description_zh, tb?.description_zh))
    talentRows.push(skillTableRow(prefix, 'table', '倍率', ta, tb))
  }
  if (talentRows.length) sections.push(section('talents', '天赋技能', '✨', talentRows))

  const consRows = []
  const maxCons = Math.max(aCons.length, bCons.length)
  for (let i = 0; i < maxCons; i++) {
    const ca = aCons[i] || null
    const cb = bCons[i] || null
    const prefix = `constellations.${i}`
    consRows.push(subheadRow(prefix, 'head',
      ca ? { badge: has(ca.level) ? `Lv.${ca.level}` : '命之座', title: toText(ca.name_zh) } : null,
      cb ? { badge: has(cb.level) ? `Lv.${cb.level}` : '命之座', title: toText(cb.name_zh) } : null))
    consRows.push(textRow(prefix, 'desc', '描述', ca?.description_zh, cb?.description_zh))
  }
  if (consRows.length) sections.push(section('constellations', '命之座', '🌌', consRows))

  const effectRows = []
  const maxEffects = Math.max(aEffects.length, bEffects.length)
  for (let i = 0; i < maxEffects; i++) {
    const ea = aEffects[i] || null
    const eb = bEffects[i] || null
    const prefix = `effects.${i}`
    effectRows.push(subheadRow(prefix, 'head',
      ea ? { badge: '', title: toText(ea.name) } : null,
      eb ? { badge: '', title: toText(eb.name) } : null))
    effectRows.push(textRow(prefix, 'content', '效果', ea?.content, eb?.content))
  }
  if (effectRows.length) sections.push(section('effects', '相关效果', '🧩', effectRows))

  const outfitRows = []
  const maxOutfits = Math.max(aOutfits.length, bOutfits.length)
  for (let i = 0; i < maxOutfits; i++) {
    const oa = aOutfits[i] || null
    const ob = bOutfits[i] || null
    const prefix = `outfits.${i}`
    const badge = (o) => o ? (Number(o.is_default) ? '默认' : '时装') : ''
    outfitRows.push(subheadRow(prefix, 'head',
      oa ? { badge: badge(oa), title: toText(oa.name_zh) } : null,
      ob ? { badge: badge(ob), title: toText(ob.name_zh) } : null))
    outfitRows.push(imageRow(prefix, 'image', '外观', oa?.image, ob?.image, 150))
    outfitRows.push(imageRow(prefix, 'avatar', '头像', oa?.avatar_image, ob?.avatar_image, 72))
    outfitRows.push(textRow(prefix, 'desc', '描述', oa?.description_zh, ob?.description_zh))
    outfitRows.push(textRow(prefix, 'story', '故事', oa?.story_zh, ob?.story_zh))
  }
  if (outfitRows.length) sections.push(section('outfits', '衣装', '👗', outfitRows))

  sections.push(section('dish', '特殊料理', '🍲', [
    imageRow('dish', 'image', '料理图', a?.dish_image, b?.dish_image, 110),
    textRow('dish', 'name', '名称', a?.dish_name, b?.dish_name, 'field'),
    textRow('dish', 'description', '描述', a?.dish_description, b?.dish_description),
    textRow('dish', 'effect', '效果', a?.dish_effect, b?.dish_effect),
  ]))

  sections.push(section('namecard', '名片', '🎴', [
    imageRow('namecard', 'art', '名片图', a?.namecard_art, b?.namecard_art, 150),
    textRow('namecard', 'name', '名称', a?.namecard_name, b?.namecard_name, 'field'),
    textRow('namecard', 'description', '简介', a?.namecard_description, b?.namecard_description),
  ]))

  const galleryRows = []
  const aGallery = parseGallery(a)
  const bGallery = parseGallery(b)
  const maxGallery = Math.max(aGallery.length, bGallery.length)
  for (let i = 0; i < maxGallery; i++) {
    const ga = aGallery[i] || null
    const gb = bGallery[i] || null
    const row = imageRow('gallery', String(i), `图库 ${i + 1}`, ga?.filename, gb?.filename, 130)
    row.left = row.left ? { ...row.left, caption: toText(ga?.label) } : null
    row.right = row.right ? { ...row.right, caption: toText(gb?.label) } : null
    row.diff = (ga?.filename || '') !== (gb?.filename || '') || (ga?.label || '') !== (gb?.label || '')
    galleryRows.push(row)
  }
  if (galleryRows.length) sections.push(section('gallery', '图库', '🖼️', galleryRows))

  return makePage('characters', id, name, sections)
}

function parseGallery(row) {
  if (!row) return []
  const arr = safeParse(row.gallery_images)
  return Array.isArray(arr) ? arr.filter(x => x && typeof x === 'object') : []
}

// ── 武器 ──

function weaponHeading(row) {
  if (!row) return null
  return { name: toText(row.name_zh), rarity: starsOf(row.rarity), note: '' }
}

function weaponPage({ id, name, extData, curData }) {
  const a = findById(rowsOf(extData, 'weapons'), id)
  const b = findById(rowsOf(curData, 'weapons'), id)

  const sections = []
  sections.push(section('hero', '武器概览', '⚔️', [
    imageRow('hero', 'image', '武器图', a?.image, b?.image, 150),
    headingRow('hero', 'heading', weaponHeading(a), weaponHeading(b)),
    textRow('hero', 'name_en', '英文名', a?.name_en, b?.name_en),
    textRow('hero', 'type', '武器类型', weaponTypeName(a?.weapon_type_id), weaponTypeName(b?.weapon_type_id), 'field'),
    textRow('hero', 'category', '分类', a?.category, b?.category, 'field'),
  ]))

  sections.push(section('info', '基本信息', '📋', [
    textRow('info', 'description', '简介', a?.description_zh, b?.description_zh),
    textRow('info', 'base_atk', '基础攻击力', a?.base_atk, b?.base_atk, 'field'),
    textRow('info', 'max_base_atk', '满级攻击力', a?.max_base_atk, b?.max_base_atk, 'field'),
    textRow('info', 'secondary_stat', '副属性', a?.secondary_stat, b?.secondary_stat, 'field'),
    textRow('info', 'secondary_value', '副属性值', a?.secondary_stat_value, b?.secondary_stat_value, 'field'),
    textRow('info', 'max_secondary_value', '满级副属性值', a?.max_secondary_stat_value, b?.max_secondary_stat_value, 'field'),
  ]))

  sections.push(section('passive', '武器特效', '✨', [
    textRow('passive', 'name', '特效名称', a?.passive_name_zh, b?.passive_name_zh),
    textRow('passive', 'description', '特效描述', a?.passive_description_zh, b?.passive_description_zh),
  ]))

  sections.push(section('story', '背景故事', '📖', [
    textRow('story', 'story', '故事', a?.story_zh, b?.story_zh),
  ]))

  const galleryRows = [
    imageRow('gallery', 'simple', '装备图', a?.simple_art, b?.simple_art, 110),
  ]
  const aGallery = parseGallery(a)
  const bGallery = parseGallery(b)
  const maxGallery = Math.max(aGallery.length, bGallery.length)
  for (let i = 0; i < maxGallery; i++) {
    const ga = aGallery[i] || null
    const gb = bGallery[i] || null
    const row = imageRow('gallery', `item-${i}`, `图库 ${i + 1}`, ga?.filename, gb?.filename, 130)
    row.left = row.left ? { ...row.left, caption: toText(ga?.label) } : null
    row.right = row.right ? { ...row.right, caption: toText(gb?.label) } : null
    row.diff = (ga?.filename || '') !== (gb?.filename || '') || (ga?.label || '') !== (gb?.label || '')
    galleryRows.push(row)
  }
  sections.push(section('gallery', '图库', '🖼️', galleryRows))

  return makePage('weapons', id, name, sections)
}

// ── 圣遗物 ──

function artifactHeading(row) {
  if (!row) return null
  return { name: toText(row.name_zh), rarity: starsOf(row.max_rarity), note: toText(row.name_en || '') }
}

function artifactPage({ id, name, extData, curData }) {
  const a = findById(rowsOf(extData, 'artifacts'), id)
  const b = findById(rowsOf(curData, 'artifacts'), id)

  const sections = []
  sections.push(section('hero', '圣遗物概览', '💎', [
    imageRow('hero', 'image', '套装图', a?.image, b?.image, 150),
    headingRow('hero', 'heading', artifactHeading(a), artifactHeading(b)),
    textRow('hero', 'source', '来源', a?.source, b?.source, 'field'),
    textRow('hero', 'description', '简介', a?.description_zh, b?.description_zh),
  ]))

  sections.push(section('bonus', '套装效果', '✨', [
    textRow('bonus', 'two', '2 件套', a?.two_piece_bonus, b?.two_piece_bonus),
    textRow('bonus', 'four', '4 件套', a?.four_piece_bonus, b?.four_piece_bonus),
  ]))

  const pieceRows = []
  ARTIFACT_PIECES.forEach(({ key, label }) => {
    const nameKey = `${key}_name_zh`
    const descKey = `${key}_description_zh`
    const storyKey = `${key}_story_zh`
    const imgKey = `${key}_image`
    // 两侧同一部位都有内容才展示，避免整页空壳
    if (!has(a?.[nameKey]) && !has(b?.[nameKey]) && !has(a?.[descKey]) && !has(b?.[descKey])
      && !has(a?.[storyKey]) && !has(b?.[storyKey]) && !has(a?.[imgKey]) && !has(b?.[imgKey])) return
    pieceRows.push(subheadRow(`pieces.${key}`, 'head', { badge: label, title: '' }, { badge: label, title: '' }))
    pieceRows.push(imageRow(`pieces.${key}`, 'image', '部位图', a?.[imgKey], b?.[imgKey], 120))
    pieceRows.push(textRow(`pieces.${key}`, 'name', '名称', a?.[nameKey], b?.[nameKey], 'field'))
    pieceRows.push(textRow(`pieces.${key}`, 'desc', '介绍', a?.[descKey], b?.[descKey]))
    pieceRows.push(textRow(`pieces.${key}`, 'story', '故事', a?.[storyKey], b?.[storyKey]))
  })
  if (pieceRows.length) sections.push(section('pieces', '套装部位', '🧩', pieceRows))

  return makePage('artifacts', id, name, sections)
}

// ── 幽境危战 ──

function sortBosses(rows) {
  return rows.slice().sort((a, b) => {
    const da = DIFFICULTY_ORDER[a?.difficulty] ?? 99
    const db = DIFFICULTY_ORDER[b?.difficulty] ?? 99
    if (da !== db) return da - db
    return (Number(a?.boss_index) || 0) - (Number(b?.boss_index) || 0)
  })
}

function firstBossImage(data, id) {
  const rows = sortBosses(rowsOf(data, 'perilous_trail_bosses')
    .filter(r => sameIds(r.challenge_id, id)))
  return rows.find(r => has(r.boss_image))?.boss_image || null
}

function bossHeading(boss) {
  if (!boss) return null
  const label = DIFFICULTY_LABELS[boss.difficulty] || boss.difficulty || 'BOSS'
  return { badge: label, title: toText(boss.boss_name) }
}

function resistanceText(raw) {
  if (!has(raw)) return ''
  try {
    const summary = summarizeResistances(parseResistances(raw))
    return summary || toText(raw)
  } catch {
    return toText(raw)
  }
}

function perilousPage({ id, name, extData, curData }) {
  const a = findById(rowsOf(extData, 'challenges'), id, r => r.type === 'perilous_trail')
  const b = findById(rowsOf(curData, 'challenges'), id, r => r.type === 'perilous_trail')

  const sections = []
  sections.push(section('hero', '幽境危战概览', '⚡', [
    imageRow('hero', 'image', '期次图', firstBossImage(extData, id), firstBossImage(curData, id), 160),
    headingRow('hero', 'heading',
      a ? { name: toText(a.name_zh), rarity: 0, note: toText(a.version) } : null,
      b ? { name: toText(b.name_zh), rarity: 0, note: toText(b.version) } : null),
    textRow('hero', 'version', '版本', a?.version, b?.version, 'field'),
    textRow('hero', 'start', '开始日期', a?.start_date, b?.start_date, 'field'),
    textRow('hero', 'end', '结束日期', a?.end_date, b?.end_date, 'field'),
    textRow('hero', 'description', '简介', a?.description_zh, b?.description_zh),
  ]))

  sections.push(section('buffs', '增益与祝福', '✨', [
    textRow('buffs', 'upper', '上半增益', a?.upper_buff, b?.upper_buff),
    textRow('buffs', 'lower', '下半增益', a?.lower_buff, b?.lower_buff),
    textRow('buffs', 'moon', '渊月祝福', a?.moon_blessing, b?.moon_blessing),
  ]))

  const aBosses = sortBosses(rowsOf(extData, 'perilous_trail_bosses').filter(r => sameIds(r.challenge_id, id)))
  const bBosses = sortBosses(rowsOf(curData, 'perilous_trail_bosses').filter(r => sameIds(r.challenge_id, id)))

  // 按「难度 + BOSS 序号」配对，而不是按排好序的位置：某一档整体缺失时，
  // 后面档位的 BOSS 不能错位相配，缺的那一档在另一侧留空占位。
  const bucketKey = (row) => {
    const d = row?.difficulty ?? ''
    const idx = Number(row?.boss_index) || 0
    return `${d}:${idx}`
  }
  const indexBosses = (list) => {
    const map = new Map()
    const seen = new Map()
    for (const row of list) {
      const base = bucketKey(row)
      const n = seen.get(base) || 0
      seen.set(base, n + 1)
      map.set(`${base}#${n}`, row)
    }
    return map
  }
  const aMap = indexBosses(aBosses)
  const bMap = indexBosses(bBosses)
  const sortKey = (key) => {
    const [base, ordinal = '0'] = key.split('#')
    const [difficulty, index = '0'] = base.split(':')
    return [
      DIFFICULTY_ORDER[difficulty] ?? 99,
      Number(index) || 0,
      Number(ordinal) || 0,
    ]
  }
  const bossKeys = [...new Set([...aMap.keys(), ...bMap.keys()])]
    .sort((x, y) => {
      const a = sortKey(x)
      const b = sortKey(y)
      for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return a[i] - b[i]
      return 0
    })

  const bossRows = []
  for (let i = 0; i < bossKeys.length; i++) {
    const ba = aMap.get(bossKeys[i]) || null
    const bb = bMap.get(bossKeys[i]) || null
    const prefix = `bosses.${i}`
    bossRows.push(subheadRow(prefix, 'head', bossHeading(ba), bossHeading(bb)))
    bossRows.push(imageRow(prefix, 'image', '图片', ba?.boss_image, bb?.boss_image, 150))
    bossRows.push(textRow(prefix, 'level', '等级', ba?.boss_level, bb?.boss_level, 'field'))
    bossRows.push(textRow(prefix, 'hp', '血量', ba?.boss_hp, bb?.boss_hp, 'field'))
    bossRows.push(markupRow(prefix, 'advantages', '优势', ba?.advantages, bb?.advantages))
    bossRows.push(markupRow(prefix, 'disadvantages', '劣势', ba?.disadvantages, bb?.disadvantages))
    bossRows.push(textRow(prefix, 'details', '详情', ba?.details, bb?.details))
    bossRows.push(textRow(prefix, 'resistances', '抗性',
      resistanceText(ba?.resistances), resistanceText(bb?.resistances), 'field'))
    bossRows.push(textRow(prefix, 'hidden', '隐藏信息', ba?.hidden_info, bb?.hidden_info))
  }
  if (bossRows.length) sections.push(section('bosses', 'BOSS 信息', '👹', bossRows))

  return makePage('perilous_trail', id, name, sections)
}

// ── 对外入口 ──

/**
 * 构建某个条目的双版本页面模型。
 * @param {{table:string, id:string|number, name?:string, extData:object, curData:object}} params
 */
export function buildPagePair({ table, id, name, extData, curData }) {
  const displayName = name || ''
  if (table === 'characters') return characterPage({ id, name: displayName, extData, curData })
  if (table === 'weapons') return weaponPage({ id, name: displayName, extData, curData })
  if (table === 'artifacts') return artifactPage({ id, name: displayName, extData, curData })
  if (table === 'perilous_trail') return perilousPage({ id, name: displayName, extData, curData })
  return makePage(table, id, displayName, [])
}

/** 页面模型里所有有差异的行 key（按页面顺序） */
export function collectDiffAnchors(page) {
  const anchors = []
  for (const s of page?.sections || []) {
    for (const r of s.rows) if (r.diff) anchors.push(r.key)
  }
  return anchors
}

export { sortBosses, parseElementMarkup }
