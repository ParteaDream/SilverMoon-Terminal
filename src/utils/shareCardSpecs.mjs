// ═════════════════════════════════════════════════════════════════
// shareCardSpecs.mjs — 各板块「条目 → 分享卡模型」
//
// 这里只做数据整理：把数据库行、详情面板里的关联行 / 图片文件名
// 拼成 ShareCardDocument 认识的模型。和上一版的关键区别：
//   · 文本不再 stripFormatting —— [color] [b] [i] [note] 原样保留，
//     由 DOM 渲染器交给 ColoredSpan 还原成真实排版；
//   · 图片 / 图标保留文件名（角色头像、天赋图标、材料图标、BOSS 立绘…），
//     由 ShareImage 通过 readImage 读成 data URL；
//   · Markdown 正文保留，由 ShareMarkdown 按标题 / 列表 / 代码块渲染。
// 这样导出的 PNG 用的是应用自己的字体、CSS、富文本和图片，而不是
// 另画一套纯文本。
//
// 每个 builder 都遵循同一约定：空字段整块省略；超长正文在 builder
// 里截断并写进 footnote，避免单张画布超过浏览器上限。
// ═════════════════════════════════════════════════════════════════
import { stripFormatting } from './stripMarkup.mjs'
import { parseResistances, summarizeResistances } from './perilousResist.js'
import { prepareEnemyRefs, resolveEnemy, enemyImageFile, formatEnemyHp } from './challengeEnemies.mjs'

// ── 常量 ────────────────────────────────────────────────────────
const ELEMENT_COLOR = {
  1: '#ff6b5e', 2: '#4da3ff', 3: '#52d6b0', 4: '#b66bff', 5: '#7bd44a', 6: '#6fd7ea', 7: '#e7b73c',
}
const RARITY_COLOR = {
  0: '#94a3b8', 1: '#94a3b8', 2: '#4ade80', 3: '#60a5fa', 4: '#a78bfa', 5: '#d9b45b',
}
const MATERIAL_TYPES = {
  character_ascension: '角色突破', weapon_ascension: '武器突破', talent: '天赋书',
  cooking: '食材', local_specialty: '地区特产', common: '通用掉落',
  boss_drop: 'Boss掉落', weekly_boss_drop: '周本掉落', event: '活动材料',
  valuable: '贵重物品',
}
const TYPE_CN_TO_EN = {
  天赋书: 'talent', Boss掉落: 'boss_drop', 周本掉落: 'weekly_boss_drop',
  通用掉落: 'common', 角色突破素材: 'character_ascension',
  武器突破: 'weapon_ascension', 至冬区域特产: 'local_specialty',
}
const TALENT_TYPE_LABEL = {
  normal_attack: '普通攻击',
  elemental_skill: '元素战技',
  elemental_burst: '元素爆发',
  passive: '固有天赋',
  passive_special: '固有天赋（特殊）',
}
const TALENT_TYPE_ORDER = ['normal_attack', 'elemental_skill', 'passive_special', 'elemental_burst', 'passive']
const FOOD_TYPES = {
  dish: '正常料理', special: '特殊料理', drink: '饮品', event: '活动料理',
  ingredient: '食材', other: '其他',
}
const FOOD_VARIANT_LABEL = { weird: '奇怪的', normal: '普通', tasty: '美味的' }
const BANNER_TYPE_LABEL = {
  'character-event': '角色活动祈愿',
  'weapon-event': '武器活动祈愿',
  chronicled: '集录祈愿',
  standard: '常驻祈愿',
}
const CHALLENGE_TYPE_LABEL = {
  spiral_abyss: '深境螺旋',
  imaginarium_theater: '幻想真境剧诗',
  perilous_trail: '幽境危战',
}
const GAME_DATA_CATEGORIES = {
  damage_formula: '计算公式',
  reaction: '元素反应',
  stat: '游戏机制',
}
const PERILOUS_DIFFICULTY_LABEL = { treacherous: '险恶', fearless: '无畏', desperate: '绝境' }

// ── 文本 / 数据小工具 ──────────────────────────────────────────
/** 原样保留富文本标记，只统一换行和首尾空白 */
function raw(value) {
  return String(value ?? '').replace(/\r\n?/g, '\n').trim()
}
function plainLength(value) {
  return stripFormatting(raw(value)).length
}
/** 按纯文本长度截断，保留 [color]/[b]/[i]/[note] 标记并补齐未闭合标签 */
function clipRich(value, maxPlain) {
  const s = raw(value)
  if (!s || maxPlain <= 0) return ''
  if (plainLength(s) <= maxPlain) return s
  const isOpen = tag => /^\[(?:color(?:=[^\]]*)?|b|i|note(?:="[^"]*")?)\]$/.test(tag)
  const isClose = tag => /^\[\/(?:color|b|i|note)\]$/.test(tag)
  const tagName = tag => /^\[([a-z]+)/.exec(tag)?.[1] || ''
  let out = ''
  let plain = 0
  let i = 0
  const stack = []
  while (i < s.length && plain < maxPlain) {
    if (s[i] === '[') {
      const close = s.indexOf(']', i + 1)
      if (close !== -1) {
        const tag = s.slice(i, close + 1)
        if (isOpen(tag)) {
          out += tag
          stack.push(tagName(tag))
          i = close + 1
          continue
        }
        if (isClose(tag)) {
          out += tag
          stack.pop()
          i = close + 1
          continue
        }
      }
    }
    out += s[i]
    plain++
    i++
  }
  while (stack.length) out += `[/${stack.pop()}]`
  return out.trimEnd() + '…'
}
function empty(value) {
  return value == null || String(value).trim() === ''
}
function joinNonEmpty(parts, sep = ' · ') {
  return parts.filter(v => !empty(v)).join(sep)
}
function num(value) {
  const n = Number(value)
  return Number.isFinite(n) && value !== '' && value != null ? n.toLocaleString('zh-CN') : ''
}
function stars(n) {
  const v = Math.max(0, Math.min(5, Number(n) || 0))
  return v ? '★'.repeat(v) : ''
}
function fmtDate(value) {
  return value ? String(value).slice(0, 10) : ''
}
function splitMulti(value) {
  return String(value || '').split(/[、,，/]/).map(s => s.trim()).filter(Boolean)
}
function parseJsonArray(rawValue) {
  if (rawValue == null || rawValue === '') return []
  if (Array.isArray(rawValue)) return rawValue
  try {
    const v = JSON.parse(rawValue)
    return Array.isArray(v) ? v : []
  } catch (_) { return [] }
}
function parseJsonObject(rawValue) {
  if (rawValue && typeof rawValue === 'object') return rawValue
  if (!rawValue) return {}
  try {
    const v = JSON.parse(rawValue)
    return v && typeof v === 'object' && !Array.isArray(v) ? v : {}
  } catch (_) { return {} }
}
function parseBannerImages(rawValue) {
  if (!rawValue) return []
  if (rawValue === 'null') return []
  if (Array.isArray(rawValue)) return rawValue.filter(Boolean)
  if (typeof rawValue === 'string' && rawValue.trim().startsWith('[')) {
    try {
      const arr = JSON.parse(rawValue)
      return Array.isArray(arr) ? arr.filter(Boolean) : []
    } catch (_) { return [] }
  }
  return [rawValue]
}
function uniqueFiles(list) {
  return [...new Set((list || []).filter(Boolean))]
}
function foodTypeLabel(type) {
  return FOOD_TYPES[type] || raw(type) || '食物'
}
function materialTypeLabel(type) {
  const key = TYPE_CN_TO_EN[type] || type
  return MATERIAL_TYPES[key] || raw(type) || '物品'
}
function rarityAccent(rarity) {
  return RARITY_COLOR[Number(rarity)] || '#94a3b8'
}
function elementAccent(elementId) {
  return ELEMENT_COLOR[Number(elementId)] || '#7c8cff'
}
function hexA(hex, a) {
  const h = String(hex || '').replace('#', '')
  const v = h.length === 3 ? h.split('').map(c => c + c).join('') : h
  const n = parseInt(v, 16)
  if (!Number.isFinite(n)) return `rgba(124,140,255,${a})`
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`
}
/** 培养素材数量：ascension 用 quantity，talent 用 quantities（可能是 JSON 档位表） */
function fmtQuantity(row) {
  const value = row?.quantities ?? row?.quantity
  if (value == null || value === '') return ''
  if (typeof value === 'object') {
    const vals = Object.values(value).map(v => String(v ?? '').trim()).filter(Boolean)
    return vals.length ? vals.join(' / ') : ''
  }
  const s = String(value).trim()
  if (s.startsWith('{') || s.startsWith('[')) {
    try {
      const parsed = JSON.parse(s)
      const vals = (Array.isArray(parsed) ? parsed : Object.values(parsed || {}))
        .map(v => String(v ?? '').trim()).filter(Boolean)
      if (vals.length) return vals.join(' / ')
    } catch (_) { /* 原样展示 */ }
  }
  return s
}
const JUNK_STAT_RE = /^(?:FIGHT_PROP_[A-Z0-9_]+|NONE|null|undefined|0|-)$/i
function cleanStatName(value) {
  const s = raw(value)
  return !s || JUNK_STAT_RE.test(s) ? '' : s
}
function statRangeValue(a, b) {
  const sa = raw(a)
  const sb = raw(b)
  const na = Number.parseFloat(sa)
  const nb = Number.parseFloat(sb)
  const hasA = !!sa && !(Number.isFinite(na) && na === 0)
  const hasB = !!sb && !(Number.isFinite(nb) && nb === 0)
  if (!hasA && !hasB) return ''
  if (hasA && hasB && sa !== sb) return `${sa} → ${sb}`
  return hasA ? sa : sb
}
/** 挑战敌人：兼容字符串、{name} 对象和 JSON 数组 */
function enemyText(value) {
  if (value && typeof value === 'object') {
    return raw(value.name || value.enemy_name || '')
  }
  return raw(value)
}
/** 深境螺旋 enemies_data：兼容 JSON 数组与逗号分隔文本 */
function parseEnemyList(value) {
  if (value == null || value === '') return []
  if (Array.isArray(value)) return value.map(enemyText).filter(Boolean)
  const s = String(value).trim()
  if (s.startsWith('[')) {
    try {
      const arr = JSON.parse(s)
      if (Array.isArray(arr)) return arr.map(enemyText).filter(Boolean)
    } catch (_) { /* 退化为分隔文本 */ }
  }
  return s.split(/[,，、\n\r]+/).map(raw).filter(Boolean)
}
/** 把挑战里的敌人字段补全成带图标 / Lv. / HP 的引用（与挑战页 MonsterMini 同一套解析） */
function enemyRefsOf(value, context, p = {}) {
  const structured = parseJsonArray(value)
  const refs = prepareEnemyRefs(
    structured.length ? structured : parseEnemyList(value),
    context,
    p.enemyIndex || null,
    p.appearanceRows || [],
  )
  return refs
}
function enemyMeta(ref) {
  return joinNonEmpty([
    ref.level ? `Lv.${ref.level}` : '',
    ref.hp ? `HP ${formatEnemyHp(ref.hp)}` : '',
  ], ' · ')
}
function enemyImageCandidates(enemy) {
  if (!enemy) return []
  return uniqueFiles([
    enemy.local_image,
    enemy.icon ? `${enemy.icon}.webp` : '',
  ])
}
function enemyListItem(ref, prefix = '') {
  if (ref.note !== undefined) {
    return { title: joinNonEmpty([prefix, raw(ref.note)], ' · ') }
  }
  const name = raw(ref.name) || '未知敌人'
  return {
    title: joinNonEmpty([prefix, name], ' · '),
    meta: enemyMeta(ref),
    image: enemyImageFile(ref.enemy),
    files: enemyImageCandidates(ref.enemy),
    imageSize: 44,
    imageFit: 'contain',
  }
}
/** 挑战文本里的 {2} 表示元素：转成内联图标 token，没有图标时退回【元素名】 */
function elementTokens(value, elemMap) {
  return raw(value).replace(/\{(\d+)\}/g, (match, id) => {
    const el = elemMap?.[Number(id)]
    if (!el) return ''
    return el.icon ? `[icon:${el.icon}]` : (el.name_zh ? `【${el.name_zh}】` : '')
  })
}
function bossBaseName(name) {
  return stripFormatting(raw(name)).split('·')[0].trim()
}

function chip(text, icon) {
  const s = raw(text)
  return s ? { text: s, icon: icon || '' } : null
}
function buildEffectMap(effects) {
  const map = {}
  for (const ef of effects || []) {
    if (!ef?.name) continue
    const key = stripFormatting(raw(ef.name))
    map[key] = { rawName: ef.name, content: ef.content || '' }
  }
  return map
}

/** 天赋倍率表只取 10 级一列（15 级表的第 10 项） */
function skillTableLevel10(value) {
  const parsed = parseJsonObject(value)
  const rows = Array.isArray(parsed.rows) ? parsed.rows : []
  const out = []
  for (const row of rows) {
    const label = raw(row?.label)
    const values = Array.isArray(row?.values) ? row.values : []
    const level10 = values.length > 9 ? values[9] : values[values.length - 1]
    const cell = raw(level10)
    if (label && cell) out.push([label, cell])
  }
  return out.length ? { headers: ['项目', '10级'], rows: out } : null
}

// ── 角色 ───────────────────────────────────────────────────────
export function buildCharacterShareSpec(p = {}) {
  const c = p.character || {}
  const elem = (p.elements || []).find(e => e.id === c.element_id)
  const wt = (p.weaponTypes || []).find(w => w.id === c.weapon_type_id)
  const reg = (p.regions || []).find(r => r.id === c.region_id)
  const accent = elementAccent(c.element_id)
  const effectMap = p.effectMap || buildEffectMap(p.relatedEffects)

  const facts = [
    { label: '元素', value: raw(elem?.name_zh) },
    { label: '武器类型', value: raw(wt?.name_zh) },
    { label: '地区', value: raw(reg?.name_zh) },
    { label: '生日', value: raw(c.birthday) },
    { label: '所属', value: raw(c.affiliation) },
    { label: '上线日期', value: fmtDate(c.release_date) },
    { label: '命之座', value: raw(c.constellation_zh) },
    { label: '突破属性', value: joinNonEmpty([raw(c.ascension_stat), raw(c.ascension_stats)], ' ') },
  ]

  const statFacts = [
    { label: '90级生命值', value: num(c.hp_90) },
    { label: '90级攻击力', value: num(c.atk_90) },
    { label: '90级防御力', value: num(c.def_90) },
    { label: '100级生命值', value: num(c.hp_100) },
    { label: '100级攻击力', value: num(c.atk_100) },
    { label: '100级防御力', value: num(c.def_100) },
  ]

  const sections = []
  if (statFacts.some(f => f.value)) {
    sections.push({ title: '角色属性', kind: 'facts', icon: 'bar-chart', items: statFacts.filter(f => f.value) })
  }

  const talentItems = (p.talents || [])
    .slice()
    .sort((a, b) => {
      const ai = TALENT_TYPE_ORDER.indexOf(a.type)
      const bi = TALENT_TYPE_ORDER.indexOf(b.type)
      return (ai < 0 ? 99 : ai) - (bi < 0 ? 99 : bi) || (a.sort_order || 0) - (b.sort_order || 0)
    })
    .map(t => ({
      title: raw(t.name_zh),
      meta: TALENT_TYPE_LABEL[t.type] || raw(t.type),
      text: raw(t.description_zh),
      image: t.icon || '',
      skillTable: skillTableLevel10(t.skill_table),
    }))
    .filter(item => item.title)
  if (talentItems.length) sections.push({ title: '天赋技能', kind: 'list', icon: 'book-open', items: talentItems })

  const conItems = (p.constellations || [])
    .slice()
    .sort((a, b) => (a.level || 0) - (b.level || 0))
    .map((con, i) => ({
      title: `${con.level || i + 1}. ${raw(con.name_zh) || '未命名命座'}`,
      text: raw(con.description_zh),
      image: con.icon || '',
    }))
  if (conItems.length) sections.push({ title: '命之座', icon: 'crown', kind: 'list', items: conItems, compact: true })

  if (c.dish_name) {
    sections.push({
      title: '特殊料理',
      icon: 'chef-hat',
      kind: 'quote',
      image: c.dish_image || '',
      text: joinNonEmpty([raw(c.dish_name), raw(c.dish_effect)], ' · '),
    })
  }

  if (c.story) sections.push({ title: '背景故事', icon: 'scroll', kind: 'text', text: raw(c.story) })

  const materialMap = new Map()
  for (const m of [...(p.ascMats || []), ...(p.talentMats || [])]) {
    const key = m.material_id ?? m.material_name
    if (key == null || empty(key)) continue
    if (!materialMap.has(key)) {
      materialMap.set(key, { title: raw(m.material_name) || '未命名素材', image: m.image || '' })
    }
  }
  if (materialMap.size) {
    sections.push({ title: '培养素材', kind: 'materials', icon: 'flask', items: [...materialMap.values()] })
  }

  if (c.namecard_description || c.namecard_name) {
    sections.push({
      title: '名片',
      icon: 'image',
      kind: 'text',
      text: joinNonEmpty([raw(c.namecard_name), raw(c.namecard_description)], '\n'),
    })
  }

  const galleryFiles = uniqueFiles([
    ...parseJsonArray(c.gallery_images).map(x => x && x.filename),
    c.namecard_art, c.splash_art, c.card_art, c.dish_image,
    ...(p.outfits || []).flatMap(o => [o.image, o.avatar_image]),
  ])
  if (galleryFiles.length) {
    sections.push({
      title: '图库',
      icon: 'image',
      kind: 'gallery',
      files: galleryFiles,
      columns: Math.min(3, galleryFiles.length),
      height: 240,
      fit: 'contain',
    })
  }

  return {
    kind: 'character',
    eyebrow: `角色档案 · ${c.rarity ? `${c.rarity}★` : '角色'}`,
    filePrefix: '角色',
    accent,
    accent2: '#f3c96b',
    title: raw(c.name_zh) || '未命名角色',
    subtitle: raw(c.title_zh),
    stars: c.rarity,
    hero: { files: [c.card_art, c.splash_art].filter(Boolean), fit: 'contain', background: c.namecard_art || '', position: 'bottom' },
    chips: [
      chip(elem?.name_zh, elem?.icon),
      chip(wt?.name_zh, wt?.icon),
      chip(reg?.name_zh, reg?.icon),
      chip(c.birthday ? `生日 ${c.birthday}` : ''),
      chip(c.affiliation),
    ].filter(Boolean),
    lead: raw(c.description_zh),
    facts,
    effectMap,
    sections,
    footnote: raw(c.name_en) ? `英文名：${raw(c.name_en)}` : '',
  }
}

// ── 武器 ───────────────────────────────────────────────────────
function applyRefinement(value, rank) {
  return raw(value).replace(/\[([^\]]+)\]/g, (match, inner) => {
    const parts = String(inner).split('/').map(s => s.trim())
    if (parts.length === 5) return parts[rank - 1] || parts[0]
    return match
  })
}

export function buildWeaponShareSpec(p = {}) {
  const w = p.weapon || {}
  const wt = (p.weaponTypes || []).find(t => t.id === w.weapon_type_id)
  const accent = rarityAccent(w.rarity)
  const passive = applyRefinement(w.passive_description_zh, p.refinement || 1)
  const secondaryName = cleanStatName(w.secondary_stat)
  const secondaryValue = statRangeValue(w.secondary_stat_value, w.max_secondary_stat_value)

  const facts = [
    { label: '类型', value: raw(wt?.name_zh) },
    { label: '分类', value: raw(w.category) },
    { label: '基础攻击力', value: joinNonEmpty([num(w.base_atk), num(w.max_base_atk)], ' → ') },
    { label: '副属性', value: secondaryName ? joinNonEmpty([secondaryName, secondaryValue], ' ') : '' },
  ]

  const sections = []
  if (w.passive_name_zh || passive) {
    sections.push({
      title: `武器特效 · ${raw(w.passive_name_zh) || '特效'}`,
      icon: 'star',
      kind: 'text',
      text: passive,
    })
  }
  if (w.story_zh) sections.push({ title: '背景故事', icon: 'scroll', kind: 'text', text: raw(w.story_zh) })

  const matMap = new Map()
  for (const m of (p.ascMats || [])) {
    const key = m.material_id ?? m.material_name
    if (key == null || empty(key)) continue
    if (!matMap.has(key)) matMap.set(key, { title: raw(m.material_name) || '未命名素材', image: m.image || '' })
  }
  if (matMap.size) sections.push({ title: '培养素材', icon: 'flask', kind: 'materials', items: [...matMap.values()] })

  const galleryFiles = uniqueFiles([
    ...parseJsonArray(w.gallery_images).map(x => x && x.filename),
    w.image, w.simple_art,
  ])
  if (galleryFiles.length) {
    sections.push({
      title: '图库',
      icon: 'image',
      kind: 'gallery',
      files: galleryFiles,
      columns: Math.min(3, galleryFiles.length),
      height: 220,
      fit: 'contain',
    })
  }

  return {
    kind: 'weapon',
    eyebrow: `武器图鉴 · ${w.rarity ? `${w.rarity}★` : '武器'}`,
    filePrefix: '武器',
    accent,
    accent2: '#8fb7ff',
    title: raw(w.name_zh) || '未命名武器',
    subtitle: joinNonEmpty([raw(wt?.name_zh), w.category && w.category !== '武器' ? raw(w.category) : ''], ' · '),
    stars: w.rarity,
    hero: { files: [w.simple_art, w.image].filter(Boolean), fit: 'contain' },
    chips: [chip(wt?.name_zh, wt?.icon), chip(secondaryName)].filter(Boolean),
    lead: raw(w.description_zh),
    facts,
    sections,
    footnote: raw(w.name_en) ? `英文名：${raw(w.name_en)}` : '',
  }
}

// ── 圣遗物 ─────────────────────────────────────────────────────
export function buildArtifactShareSpec(p = {}) {
  const a = p.artifact || {}
  const accent = rarityAccent(a.max_rarity)
  const pieces = [
    { label: '生之花', imgKey: 'flower_image', name: a.flower_name_zh, desc: a.flower_description_zh },
    { label: '死之羽', imgKey: 'plume_image', name: a.plume_name_zh, desc: a.plume_description_zh },
    { label: '时之沙', imgKey: 'sands_image', name: a.sands_name_zh, desc: a.sands_description_zh },
    { label: '空之杯', imgKey: 'goblet_image', name: a.goblet_name_zh, desc: a.goblet_description_zh },
    { label: '理之冠', imgKey: 'circlet_image', name: a.circlet_name_zh, desc: a.circlet_description_zh },
  ].filter(x => x.name || x.desc)

  const sections = []
  const bonusItems = [
    a.two_piece_bonus ? { title: '2 件套', text: raw(a.two_piece_bonus) } : null,
    a.four_piece_bonus ? { title: '4 件套', text: raw(a.four_piece_bonus) } : null,
  ].filter(Boolean)
  if (bonusItems.length) sections.push({ title: '套装效果', icon: 'star', kind: 'list', items: bonusItems })
  if (pieces.length) {
    sections.push({
      title: '套装部件',
      icon: 'gem',
      kind: 'list',
      compact: true,
      items: pieces.map(x => ({
        title: joinNonEmpty([x.label, raw(x.name)], ' · '),
        text: raw(x.desc),
        image: a[x.imgKey] || '',
      })),
    })
  }
  const pieceImages = pieces.map(x => a[x.imgKey]).filter(Boolean)
  if (pieceImages.length >= 2) {
    sections.push({
      title: '套装部件图',
      icon: 'image',
      kind: 'gallery',
      files: pieceImages,
      columns: Math.min(5, pieceImages.length),
      height: 150,
    })
  }
  if (a.story_zh) sections.push({ title: '背景故事', icon: 'scroll', kind: 'text', text: raw(a.story_zh) })

  return {
    kind: 'artifact',
    eyebrow: `圣遗物图鉴 · ${a.max_rarity ? `${a.max_rarity}★` : '圣遗物'}`,
    filePrefix: '圣遗物',
    accent,
    accent2: '#8fb7ff',
    title: raw(a.name_zh) || '未命名圣遗物',
    subtitle: raw(a.name_en),
    stars: a.max_rarity,
    hero: { files: [a.image, a.flower_image, a.circlet_image].filter(Boolean), fit: 'contain' },
    chips: [chip(a.source ? `来源 · ${a.source}` : '')].filter(Boolean),
    lead: raw(a.description_zh),
    facts: [
      { label: '最高稀有度', value: stars(a.max_rarity) },
      { label: '套装部件', value: pieces.length ? `${pieces.length} 件` : '' },
      { label: '获取来源', value: raw(a.source) },
    ],
    sections,
    footnote: raw(a.name_en) ? `英文名：${raw(a.name_en)}` : '',
  }
}

// ── 背包（材料） ───────────────────────────────────────────────
export function buildMaterialShareSpec(p = {}) {
  const m = p.material || {}
  const accent = rarityAccent(m.rarity)
  const foods = (p.usedByFoods || []).slice(0, 24)
  const sections = []
  if (foods.length) {
    sections.push({
      title: '用于烹饪',
      icon: 'utensils',
      kind: 'materials',
      items: foods.map(f => ({
        title: raw(f.name_zh) || '未命名料理',
        meta: f.quantity ? `用量 ${raw(f.quantity)}` : '',
        image: f.image || '',
      })),
    })
  }
  if (m.source) sections.push({ title: '获取来源', icon: 'map-pin', kind: 'text', text: raw(m.source) })
  if (m.usage) sections.push({ title: '用途', icon: 'package', kind: 'text', text: raw(m.usage) })

  return {
    kind: 'material',
    eyebrow: `背包图鉴 · ${m.rarity ? `${m.rarity}★` : '材料'}`,
    filePrefix: '背包',
    accent,
    accent2: '#7dd3fc',
    title: raw(m.name_zh) || '未命名物品',
    subtitle: materialTypeLabel(m.type),
    stars: m.rarity,
    hero: { files: [m.image].filter(Boolean), fit: 'contain' },
    chips: [chip(materialTypeLabel(m.type)), chip(m.rarity ? `${m.rarity}★` : '')].filter(Boolean),
    lead: raw(m.description_zh),
    facts: [
      { label: '类型', value: materialTypeLabel(m.type) },
      { label: '稀有度', value: stars(m.rarity) },
      { label: '获取来源', value: raw(m.source) },
      { label: '用途', value: raw(m.usage) },
    ],
    sections,
    footnote: raw(m.name_en) ? `英文名：${raw(m.name_en)}` : '',
  }
}

// ── 食物 ───────────────────────────────────────────────────────
export function buildFoodShareSpec(p = {}) {
  const food = p.food || {}
  const variant = p.activeVariant || null
  const variants = p.variantByKind || {}
  const materials = p.materials || []
  const accent = '#f4a259'
  const variantCount = ['weird', 'normal', 'tasty'].filter(k => variants[k]).length
  const hasVariants = variantCount >= 2
  const activeLabel = hasVariants ? (FOOD_VARIANT_LABEL[p.activeKind] || '') : ''

  const facts = [
    { label: '类型', value: foodTypeLabel(food.type) },
    { label: '稀有度', value: stars(food.rarity) },
    { label: '功效类别', value: raw(food.category) },
    { label: '地区', value: raw(food.region) },
    { label: '获取方式', value: raw(food.source) },
    { label: '食谱获取', value: raw(food.recipe_source) },
    { label: '食谱价格', value: raw(food.recipe_price) },
    { label: '特殊料理角色', value: raw(p.specialCharInfo?.name_zh) || raw(food.special_char) },
  ]

  const sections = []
  const effectText = variant?.effect || food.effect
  if (effectText) sections.push({ title: '效果', icon: 'sparkles', kind: 'quote', text: raw(effectText) })
  if (food.specialty) sections.push({ title: '特殊料理效果', icon: 'chef-hat', kind: 'text', text: raw(food.specialty) })

  const variantItems = ['weird', 'normal', 'tasty']
    .filter(k => variants[k])
    .map(k => {
      const v = variants[k]
      return {
        title: `${FOOD_VARIANT_LABEL[k] || k} · ${raw(v.name_zh) || raw(food.name_zh)}`,
        text: joinNonEmpty([raw(v.description_zh), raw(v.effect)], '\n'),
        image: v.image || '',
      }
    })
  if (variantItems.length >= 2) sections.push({ title: '三种形态', icon: 'layers', kind: 'list', items: variantItems, compact: true })

  if (materials.length) {
    sections.push({
      title: '烹饪材料',
      icon: 'chef-hat',
      kind: 'list',
      compact: true,
      items: materials.map(m => ({
        title: raw(m.material_name) || '未命名材料',
        meta: joinNonEmpty([materialTypeLabel(m.material_type), m.quantity ? `用量 ${raw(m.quantity)}` : ''], ' · '),
        image: m.image || '',
      })),
    })
  }

  const relationTexts = []
  if (p.dishRelations?.prototype?.name_zh) relationTexts.push(`料理原型：${raw(p.dishRelations.prototype.name_zh)}`)
  for (const d of (p.dishRelations?.derivatives || []).slice(0, 8)) {
    if (d.name_zh) relationTexts.push(`衍生特殊料理：${raw(d.name_zh)}`)
  }
  if (relationTexts.length) {
    sections.push({ title: '料理关系', icon: 'link', kind: 'text', text: relationTexts.join('\n') })
  }

  const variantImages = uniqueFiles(['weird', 'normal', 'tasty'].map(k => variants[k]?.image).filter(Boolean))
  if (variantImages.length >= 2) {
    sections.push({
      title: '形态图片',
      icon: 'image',
      kind: 'gallery',
      files: variantImages,
      columns: Math.min(3, variantImages.length),
      height: 170,
      fit: 'contain',
    })
  }

  return {
    kind: 'food',
    eyebrow: `食谱图鉴 · ${food.rarity ? `${food.rarity}★` : '食物'}`,
    filePrefix: '食物',
    accent,
    accent2: '#f7d174',
    title: raw(food.name_zh) || '未命名料理',
    subtitle: joinNonEmpty([activeLabel || foodTypeLabel(food.type), raw(food.region), food.special_char ? `${raw(food.special_char)}的特殊料理` : ''], ' · '),
    stars: food.rarity,
    hero: { files: [variant?.image, food.image].filter(Boolean), fit: 'contain' },
    chips: [chip(foodTypeLabel(food.type)), chip(food.category), chip(food.region), chip(p.specialCharInfo?.name_zh || food.special_char)].filter(Boolean),
    lead: raw(variant?.description_zh || food.description_zh),
    facts,
    sections,
    footnote: raw(food.name_en) ? `英文名：${raw(food.name_en)}` : '',
  }
}

// ── 书籍 ───────────────────────────────────────────────────────
export function buildBookShareSpec(p = {}) {
  const book = p.book || {}
  const volumes = (p.volumes || []).slice()
  const includeContent = !!p.includeContent
  const accent = book.rarity ? rarityAccent(book.rarity) : '#c9b47a'
  const genres = splitMulti(book.genre)
  const countries = splitMulti(book.country)
  const versions = splitMulti(book.version)
  const bodyCount = volumes.filter(v => String(v.content || '').trim()).length

  const facts = [
    { label: '体裁', value: genres.join('、') },
    { label: '国家', value: countries.join('、') },
    { label: '实装版本', value: versions.join('、') },
    { label: '作者', value: raw(book.author) },
    { label: '收录图鉴', value: book.illustrated ? '是' : '否' },
    { label: '卷数', value: volumes.length ? `${volumes.length} 卷` : '' },
    { label: '有正文卷数', value: volumes.length ? `${bodyCount} / ${volumes.length}` : '' },
    { label: '获取方式', value: raw(book.source_type) },
  ]

  const sections = []
  if (volumes.length) {
    sections.push({
      title: '卷目',
      icon: 'layers',
      kind: 'list',
      compact: true,
      items: volumes.map((v, i) => ({
        title: raw(v.title_zh) || `卷${v.volume_no || i + 1}`,
        meta: joinNonEmpty([
          v.source ? `获取：${raw(v.source)}` : '',
          v.author ? `作者：${raw(v.author)}` : '',
          v.content_source === 'mihoyo' ? '观测枢' : v.content_source === 'biligame' ? 'wiki' : '',
        ], ' · '),
        text: raw(v.description_zh),
      })),
    })
  }
  if (book.source) sections.push({ title: '获取方式', icon: 'map-pin', kind: 'text', text: raw(book.source) })

  let contentTruncated = false
  let totalChars = 0
  if (includeContent) {
    const bodyVolumes = volumes.filter(v => String(v.content || '').trim())
    for (const v of bodyVolumes) {
      const content = String(v.content || '')
      const plain = plainLength(content)
      if (plain <= 0) continue
      if (totalChars >= 30000) { contentTruncated = true; break }
      const room = Math.min(4200, 30000 - totalChars)
      const clipped = plain > room
      const body = clipped ? clipRich(content, room) : raw(content)
      if (clipped) contentTruncated = true
      totalChars += Math.min(plain, room)
      sections.push({
        title: raw(v.title_zh) || `卷${v.volume_no}`,
        icon: 'book-open',
        kind: 'text',
        text: body,
      })
      if (totalChars >= 30000) break
    }
  }

  return {
    kind: 'book',
    eyebrow: `书籍 · ${book.rarity ? `${book.rarity}★` : '藏书'}`,
    filePrefix: '书籍',
    accent,
    accent2: '#8fd3c2',
    title: raw(book.name_zh) || '未命名书籍',
    subtitle: joinNonEmpty([genres.slice(0, 2).join('、'), countries.slice(0, 2).join('、')], ' · '),
    stars: book.rarity,
    hero: { files: [book.image].filter(Boolean), fit: 'contain' },
    chips: [
      chip(genres[0]), chip(countries[0]),
      ...versions.slice(0, 2).map(v => chip(`版本 ${v}`)),
      chip(book.illustrated ? '收录图鉴' : ''),
      chip(volumes.length ? `${volumes.length} 卷` : ''),
    ].filter(Boolean),
    lead: raw(book.description_zh),
    facts,
    sections,
    footnote: joinNonEmpty([
      raw(book.name_en) ? `英文名：${raw(book.name_en)}` : '',
      includeContent ? '已按勾选附上正文' : '',
      contentTruncated ? '正文过长，分享图已截断' : '',
    ], '  ·  '),
  }
}

// ── 祈愿 ───────────────────────────────────────────────────────
export function buildWishShareSpec(p = {}) {
  const wish = p.wish || {}
  const banners = p.banners || []
  const bannerItems = p.bannerItems || []
  const charMap = p.charMap || {}
  const weaponMap = p.weaponMap || {}
  const typeLabel = BANNER_TYPE_LABEL[wish.banner_type] || raw(wish.banner_type) || '祈愿'
  const accent = '#818cf8'
  const today = new Date().toISOString().slice(0, 10)
  const active = (!wish.start_date || wish.start_date <= today) && (!wish.end_date || wish.end_date >= today)

  const allBannerImages = uniqueFiles(banners.flatMap(b => parseBannerImages(b.banner_image)))
  const firstImages = allBannerImages.slice(0, 1)
  const sections = []
  for (const banner of banners) {
    const items = bannerItems
      .filter(i => i.banner_id === banner.id)
      .slice()
      .sort((a, b) => (b.rarity || 0) - (a.rarity || 0) || (a.sort_order || 0) - (b.sort_order || 0))
    const itemRows = items.map(item => {
      const isChar = item.item_type === 'character'
      const source = isChar ? charMap[item.item_id] : weaponMap[item.item_id]
      const name = raw(source?.name_zh) || `#${item.item_id}`
      const files = isChar
        ? [source?.card_art, source?.splash_art].filter(Boolean)
        : [source?.simple_art, source?.image].filter(Boolean)
      return {
        title: name,
        meta: `${isChar ? '角色' : '武器'}${source?.rarity && source.rarity !== item.rarity ? ` · 实装 ${source.rarity}★` : ''}`,
        rarity: item.rarity,
        files: files.slice(0, 1),
        fit: isChar ? 'cover' : 'contain',
      }
    })
    const bannerTitle = raw(banner.name_zh) || `卡池 ${sections.length + 1}`
    if (itemRows.length) {
      sections.push({
        title: bannerTitle,
        icon: 'star',
        kind: 'grid',
        columns: 4,
        hint: `${items.length} 项`,
        items: itemRows,
      })
    } else {
      sections.push({ title: bannerTitle, icon: 'star', kind: 'text', text: '暂无卡池内容。' })
    }
  }

  if (allBannerImages.length > 1) {
    sections.push({
      title: '更多卡池图',
      icon: 'image',
      kind: 'gallery',
      files: allBannerImages.slice(1, 5),
      columns: 2,
      height: 220,
      fit: 'contain',
    })
  }

  const allItems = bannerItems.map(i => {
    const isChar = i.item_type === 'character'
    return raw((isChar ? charMap[i.item_id] : weaponMap[i.item_id])?.name_zh)
  }).filter(Boolean)

  return {
    kind: 'wish',
    eyebrow: `祈愿 · ${typeLabel}`,
    filePrefix: '祈愿',
    accent,
    accent2: '#c084fc',
    title: `${raw(wish.version) || '未知版本'} · 第${wish.phase || 1}期`,
    subtitle: typeLabel,
    chips: [
      chip(joinNonEmpty([wish.start_date || '?', wish.end_date || '?'], ' ~ ')),
      chip(`${banners.length} 个卡池`),
      chip(active ? '进行中' : '已结束'),
      ...[...new Set(allItems)].slice(0, 5).map(n => chip(n)),
    ].filter(Boolean),
    hero: { files: firstImages, fit: 'cover', width: 318, height: 240 },
    lead: raw(wish.description_zh),
    facts: [
      { label: '版本', value: raw(wish.version) },
      { label: '阶段', value: `第 ${wish.phase || 1} 期` },
      { label: '卡池类型', value: typeLabel },
      { label: '开始日期', value: raw(wish.start_date) },
      { label: '结束日期', value: raw(wish.end_date) },
      { label: '卡池数量', value: `${banners.length} 个` },
    ],
    sections,
    footnote: '卡池内容与时间为数据库记录，具体以游戏内公告为准',
  }
}

// ── 挑战 ───────────────────────────────────────────────────────
export function buildChallengeShareSpec(p = {}) {
  const c = p.challenge || {}
  const childData = p.childData
  const elemMap = p.elemMap || {}
  const typeLabel = CHALLENGE_TYPE_LABEL[c.type] || raw(c.type) || '挑战'
  const accent = c.type === 'perilous_trail' ? '#f87171' : c.type === 'imaginarium_theater' ? '#a78bfa' : '#60a5fa'
  const today = new Date().toISOString().slice(0, 10)
  const active = (!c.start_date || c.start_date <= today) && (!c.end_date || c.end_date >= today)
  const sections = []
  let heroFiles = []
  let heroCollage = []
  const chips = [chip(typeLabel), chip(joinNonEmpty([c.start_date || '?', c.end_date || '?'], ' ~ ')), chip(active ? '进行中' : '已结束')]

  if (c.type === 'spiral_abyss') {
    chips.push(chip('3 间 × 上下半'))
    if (c.moon_blessing) sections.push({ title: '渊月祝福', icon: 'sparkles', kind: 'quote', text: raw(c.moon_blessing) })
    const buffs = [
      c.upper_buff ? { label: '上半 Buff', value: raw(c.upper_buff) } : null,
      c.lower_buff ? { label: '下半 Buff', value: raw(c.lower_buff) } : null,
    ].filter(Boolean)
    if (buffs.length) sections.push({ title: 'Buff', icon: 'sparkles', kind: 'facts', items: buffs })
    const floors = Array.isArray(childData) ? childData : []
    for (const ci of [1, 2, 3]) {
      const upper = floors.find(f => f.chamber_number === ci && f.half === 1)
      const lower = floors.find(f => f.chamber_number === ci && f.half === 2)
      const items = [
        ...enemyRefsOf(upper?.enemies_data, { mode: 'spiral_abyss', chamber: ci, half: 1 }, p)
          .map(ref => enemyListItem(ref, '上半')),
        ...enemyRefsOf(lower?.enemies_data, { mode: 'spiral_abyss', chamber: ci, half: 2 }, p)
          .map(ref => enemyListItem(ref, '下半')),
      ]
      sections.push(items.length
        ? { title: `第 ${ci} 间`, icon: 'swords', kind: 'list', items }
        : { title: `第 ${ci} 间`, icon: 'swords', kind: 'text', text: '暂无敌人数据' })
    }
  } else if (c.type === 'imaginarium_theater') {
    const season = childData && !Array.isArray(childData) ? childData : (Array.isArray(childData) ? childData[0] : null)
    const recElementRows = parseJsonArray(season?.recommended_elements)
      .map(id => {
        const el = elemMap[Number(id)]
        const name = raw(el?.name_zh)
        return name
          ? { text: name, icon: el.icon || '', iconFit: 'contain', iconClass: 'h-5 w-5 rounded-[5px] object-contain' }
          : null
      })
      .filter(Boolean)
    const characterRows = (ids) => parseJsonArray(ids)
      .map(id => {
        const ch = p.charMap?.[id]
        const name = raw(ch?.name_zh)
        if (!name) return null
        return {
          text: name,
          icon: ch.card_art || ch.splash_art || '',
          iconFit: 'cover',
          iconClass: 'h-4 w-4 rounded-full object-cover',
        }
      })
      .filter(Boolean)
    const openingIds = parseJsonArray(season?.opening_characters)
    const openingRows = characterRows(openingIds)
    const guestRows = characterRows(season?.special_guests)
    const recElements = recElementRows.map(x => x.text)
    const opening = openingRows.map(x => x.text)
    const guests = guestRows.map(x => x.text)
    const enemyConfig = parseJsonObject(season?.enemy_config)
    if (recElements.length) chips.push(chip(`推荐元素 ${recElements.join('、')}`))
    if (opening.length) chips.push(chip(`开幕 ${opening.length} 人`))
    if (recElementRows.length) sections.push({ title: '推荐元素', icon: 'sparkles', kind: 'tags', items: recElementRows })
    if (openingRows.length) sections.push({ title: '开幕角色', icon: 'user', kind: 'characters', items: openingRows })
    if (guestRows.length) sections.push({ title: '特邀角色', icon: 'user', kind: 'characters', items: guestRows })
    const rounds = [
      ['round3', '回合 3'], ['round6', '回合 6'], ['round8', '回合 8'], ['round10', '回合 10'],
      ['card1', '圣牌 1'], ['card2', '圣牌 2'],
    ]
    const roundItems = []
    for (const [key, label] of rounds) {
      const refs = enemyRefsOf(enemyConfig[key], { mode: 'imaginarium_theater', key }, p)
      const hold = !!enemyConfig[`${key}_hold`] || refs.some(ref => /坚持战斗/.test(ref.name || ref.note || ''))
      if (hold) roundItems.push({ title: `${label} · 坚持战斗` })
      refs
        .filter(ref => !/坚持战斗/.test(ref.name || ref.note || ''))
        .forEach(ref => roundItems.push(enemyListItem(ref, label)))
    }
    if (roundItems.length) sections.push({ title: '敌人配置', icon: 'swords', kind: 'list', items: roundItems })
  } else {
    const allBosses = Array.isArray(childData) ? childData : []
    // 默认只展示 N6（绝境）；分享弹窗会传入选中的难度列表。
    const selected = Array.isArray(p.difficulties) ? p.difficulties : ['desperate']
    const selectedSet = new Set(selected)
    const bosses = allBosses.filter(b => selectedSet.has(b.difficulty))
    // N6 数据里偶尔缺 BOSS 立绘：按同名 BOSS 的其他难度找一张补上，
    // 否则三只怪的整期展示图会只剩两只。
    const imageFallback = new Map()
    for (const boss of allBosses) {
      if (!boss.boss_image) continue
      const base = bossBaseName(boss.boss_name)
      if (base && !imageFallback.has(base)) imageFallback.set(base, boss.boss_image)
    }
    // 旧数据里 N6 可能没有立绘；敌情档案里有图标时用它兜底，避免整行只剩文字。
    const enemyIconOf = boss => {
      const ref = resolveEnemy(bossBaseName(boss.boss_name), p.enemyIndex || null)
      return enemyImageFile(ref)
    }
    const imageCandidatesOf = boss => uniqueFiles([
      boss.boss_image,
      imageFallback.get(bossBaseName(boss.boss_name)),
      enemyIconOf(boss),
    ])
    const imageOf = boss => imageCandidatesOf(boss)[0] || ''
    const counts = {}
    for (const b of bosses) counts[b.difficulty] = (counts[b.difficulty] || 0) + 1
    for (const [key, label] of Object.entries(PERILOUS_DIFFICULTY_LABEL)) {
      if (counts[key]) chips.push(chip(`${label} ${counts[key]} BOSS`))
    }
    for (const key of ['treacherous', 'fearless', 'desperate']) {
      if (!selectedSet.has(key)) continue
      const group = bosses.filter(b => b.difficulty === key)
      if (!group.length) continue
      sections.push({
        title: PERILOUS_DIFFICULTY_LABEL[key] || key,
        icon: 'swords',
        kind: 'list',
        items: group.map(boss => {
          const resist = summarizeResistances(parseResistances(boss.resistances))
          const meta = joinNonEmpty([
            boss.boss_level ? `Lv.${boss.boss_level}` : '',
            boss.boss_hp ? `HP ${raw(boss.boss_hp)}` : '',
            resist ? `抗性 ${resist}` : '',
          ], ' · ')
          const adv = elementTokens(boss.advantages, elemMap)
          const disadv = elementTokens(boss.disadvantages, elemMap)
          const detail = raw(boss.details)
          const hidden = raw(boss.hidden_info)
          return {
            title: raw(boss.boss_name) || '未命名 BOSS',
            meta,
            text: joinNonEmpty([
              adv ? `优势：${adv}` : '',
              disadv ? `劣势：${disadv}` : '',
              detail,
              hidden ? `信息补充：${hidden}` : '',
            ], '\n'),
            image: imageOf(boss),
            files: imageCandidatesOf(boss),
            imageSize: 140,
            imageFit: 'contain',
          }
        }),
      })
    }
    // 整期展示图只取最高一档难度（默认 N6），避免勾选多档时把不同难度的怪混在一起
    const collageDifficulty = ['desperate', 'fearless', 'treacherous'].find(
      key => selectedSet.has(key) && bosses.some(b => b.difficulty === key)
    )
    const collageBosses = collageDifficulty ? bosses.filter(b => b.difficulty === collageDifficulty) : bosses
    const collage = uniqueFiles(collageBosses.map(imageOf)).slice(0, 3)
    heroFiles = collage.slice(0, 1)
    heroCollage = collage
    if (!selected.length) {
      sections.push({ title: '难度', icon: 'swords', kind: 'text', text: '没有勾选要加入分享图的难度。' })
    } else if (!bosses.length) {
      sections.push({ title: 'BOSS 数据', icon: 'swords', kind: 'text', text: '所选难度这一期还没有录入 BOSS 数据。' })
    }
  }

  return {
    kind: 'challenge',
    eyebrow: `挑战 · ${typeLabel}`,
    filePrefix: '挑战',
    accent,
    accent2: '#facc15',
    title: joinNonEmpty([raw(c.version), raw(c.name_zh)], ' · ') || '未命名挑战',
    subtitle: joinNonEmpty([c.start_date || '?', c.end_date || '?'], ' ~ '),
    chips: chips.filter(Boolean),
    hero: {
      files: heroFiles,
      collage: heroCollage,
      fit: 'contain',
      width: c.type === 'perilous_trail' ? 380 : 318,
      height: c.type === 'perilous_trail' ? 200 : 260,
    },
    lead: raw(c.description_zh),
    facts: [
      { label: '版本', value: raw(c.version) },
      { label: '类型', value: typeLabel },
      { label: '开始日期', value: raw(c.start_date) },
      { label: '结束日期', value: raw(c.end_date) },
    ],
    sections,
    footnote: '挑战内容为数据库记录，具体以游戏内公告为准',
  }
}

// ── 数据 ───────────────────────────────────────────────────────
/** Markdown → 若干 text section：标题行拆成 section 标题，正文保留 Markdown */
function markdownSections(content) {
  const text = String(content || '').replace(/\r\n?/g, '\n')
  if (!text.trim()) return []
  const result = []
  let current = { title: '', lines: [] }
  let inFence = false
  const flush = () => {
    const body = current.lines.join('\n').trim()
    if (body) result.push({ title: current.title, icon: 'file-text', kind: 'text', text: body })
    current = { title: '', lines: [] }
  }
  for (const line of text.split('\n')) {
    if (/^\s*(`{3,}|~{3,})/.test(line)) {
      inFence = !inFence
      current.lines.push(line)
      continue
    }
    if (!inFence) {
      const heading = /^\s{0,3}(#{1,6})\s+(.*)$/.exec(line)
      if (heading) {
        flush()
        current.title = raw(heading[2])
        continue
      }
    }
    current.lines.push(line)
  }
  flush()
  return result
}

export function buildGameDataShareSpec(p = {}) {
  const row = p.row || {}
  const accent = '#38bdf8'
  const images = parseJsonArray(row.images).filter(Boolean)
  const tags = parseJsonArray(row.tags).map(raw).filter(Boolean)
  const tables = parseJsonArray(row.tables)
  const sections = markdownSections(row.content)

  for (const table of tables) {
    if (!table || (!table.headers?.length && !table.rows?.length)) continue
    sections.push({
      title: raw(table.title) || '数据表格',
      icon: 'table',
      kind: 'table',
      table: {
        headers: (table.headers || []).map(raw),
        rows: (table.rows || []).map(r => (r || []).map(raw)),
      },
    })
  }
  if (images.length) {
    sections.push({
      title: '相关图片',
      icon: 'image',
      kind: 'gallery',
      files: images.slice(0, 9),
      columns: 3,
      height: 190,
      fit: 'contain',
    })
  }

  const categoryLabel = GAME_DATA_CATEGORIES[row.category] || raw(row.category) || '数据'
  return {
    kind: 'data',
    eyebrow: `游戏数据 · ${categoryLabel}`,
    filePrefix: '数据',
    accent,
    accent2: '#22d3ee',
    title: raw(row.title_zh) || '未命名条目',
    subtitle: categoryLabel,
    chips: tags.slice(0, 8).map(t => chip(t)).filter(Boolean),
    lead: '',
    facts: [
      { label: '分类', value: categoryLabel },
      { label: '更新时间', value: row.updated_at ? String(row.updated_at).slice(0, 16) : '' },
    ],
    sections,
    footnote: row.created_at ? `创建于 ${String(row.created_at).slice(0, 10)}` : '',
  }
}

export const SHARE_SPEC_BUILDERS = {
  character: buildCharacterShareSpec,
  weapon: buildWeaponShareSpec,
  artifact: buildArtifactShareSpec,
  material: buildMaterialShareSpec,
  food: buildFoodShareSpec,
  book: buildBookShareSpec,
  wish: buildWishShareSpec,
  challenge: buildChallengeShareSpec,
  data: buildGameDataShareSpec,
}
