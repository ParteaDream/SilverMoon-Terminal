/**
 * trainCalcRepo.js — 养成计算器的数据装载层（DB → 计算所需的结构）
 *
 * 与 trainCalcMath.js 的分工：本模块只负责「取数与归类」，不含任何数值口径；
 * 纯计算一律在 trainCalcMath.js，便于 node 单测。
 *
 * 所有函数通过参数注入 query / readImage，因此可以在 node 里用假实现测试。
 */

import { TRAVELER_ELEMENTS, TRAVELER_SHARED, TRAVELER_MATS_BY_ELEM, CROWN, MORA, WANDERER, ADVENTURER, HERO, WEAPON_ORES } from './trainCalcData.js'
import { parseCraftBonus, buildWeaponMatIndex } from './trainCalcMath.js'

/** 奇偶角色（无培养材料） */
export const EMPTY_CHAR_IDS = [10000117, 10000118]

// ═══════════════════════════════════════
// 实体列表
// ═══════════════════════════════════════

export async function loadCharacters(query) {
  const r = await query('SELECT id, name_zh, element_id, card_art AS image, rarity, character_type FROM characters ORDER BY id')
  return r?.data || []
}

export async function loadWeapons(query) {
  const r = await query(`SELECT w.id, w.name_zh, w.rarity, w.image, w.simple_art, w.category,
                                t.name_zh AS weapon_type
                         FROM weapons w LEFT JOIN weapon_types t ON t.id = w.weapon_type_id
                         ORDER BY w.id`)
  return r?.data || []
}

/**
 * 形象图字段 —— 缩略图取图一律走这里，别在组件里现写 `simple_art || image`
 *
 * 口径：
 *   角色 → image（loadCharacters 里是 card_art，方图头像）
 *   武器 → simple_art 装备图（UI_EquipIcon_*，256×256 方图）；
 *          库里没有装备图时才回落到 image 抽卡大图（UI_Gacha_EquipIcon_*，512×1024 竖长条）
 *
 * 为什么武器不能直接用 image：缩略图都是固定方框 + object-cover，1:2 的竖图会被居中
 * 裁掉上下各一半，只剩武器中段一截（见 doc/开发约定.md 铁律 J）。
 */
export function entityImage(entity, mode) {
  if (!entity) return null
  return mode === 'weapon' ? (entity.simple_art || entity.image) : entity.image
}

// ═══════════════════════════════════════
// 图片
// ═══════════════════════════════════════

async function loadImages(readImage, items) {
  const out = {}
  await Promise.all((items || []).map(async m => {
    if (!m?.image) return
    const data = await readImage(m.image)
    if (data) out[String(m.material_id ?? m.id)] = data
  }))
  return out
}

// ═══════════════════════════════════════
// 角色材料
// ═══════════════════════════════════════

/**
 * 装载角色培养材料
 * @param {Function} query
 * @param {Function} readImage
 * @param {object} char 角色行（含 id / name_zh / character_type）
 * @param {number|null} elemId 旅行者元素ID
 */
export async function loadCharacterMats(query, readImage, char, elemId) {
  if (!char) return null
  if (EMPTY_CHAR_IDS.includes(char.id)) return { isEmpty: true }
  const isTraveler = char.character_type === 'traveler'
  if (isTraveler && !elemId) return null

  const elemFilter = elemId ? ` AND cam.element_id = ${Number(elemId)}` : ''
  const talElemFilter = elemId ? ` AND ctm.element_id = ${Number(elemId)}` : ''
  const [ascRes, talRes, fixedRes] = await Promise.all([
    query(`SELECT cam.material_id, m.name_zh, m.type, m.rarity, m.image
           FROM character_ascension_materials cam JOIN materials m ON cam.material_id = m.id
           WHERE cam.character_id = ?${elemFilter}`, [char.id]),
    query(`SELECT ctm.material_id, m.name_zh, m.type, m.rarity, m.image
           FROM character_talent_materials ctm JOIN materials m ON ctm.material_id = m.id
           WHERE ctm.character_id = ?${talElemFilter}`, [char.id]),
    query(`SELECT id AS material_id, name_zh, rarity, image FROM materials WHERE id IN (?,?,?,?,?)`,
      [MORA, WANDERER, ADVENTURER, HERO, CROWN]),
  ])
  let ascMats = ascRes?.data || []
  let talMats = talRes?.data || []

  // 旅行者 DB 无数据 → 硬编码表
  if (isTraveler && ascMats.length === 0 && TRAVELER_MATS_BY_ELEM[elemId]) {
    const te = TRAVELER_MATS_BY_ELEM[elemId]
    const tm = { ...TRAVELER_SHARED, ...te }
    const normalIds = te.normalTalentBooks
      ? [...te.normalTalentBooks.flat(), ...(te.normalCommons || []), te.normalWeekly].filter(Boolean)
      : []
    const allIds = [...new Set([tm.specialty, tm.boss, ...tm.gems, ...tm.commons, tm.weekly, ...tm.talentCommons, ...tm.talentBooks.flat(), ...normalIds].filter(Boolean))]
    const matRes = await query(`SELECT id AS material_id, name_zh, type, rarity, image FROM materials WHERE id IN (${allIds.join(',')})`)
    const matMap = {}
    for (const m of (matRes?.data || [])) matMap[m.material_id] = m
    ascMats = []
    if (matMap[tm.specialty]) ascMats.push({ ...matMap[tm.specialty] })
    if (matMap[tm.boss]) ascMats.push({ ...matMap[tm.boss] })
    tm.gems.forEach((id, i) => { if (matMap[id]) ascMats.push({ ...matMap[id], rarity: 2 + i }) })
    tm.commons.forEach((id, i) => { if (matMap[id]) ascMats.push({ ...matMap[id], rarity: 1 + i }) })
    talMats = []
    if (matMap[tm.weekly]) talMats.push({ ...matMap[tm.weekly] })
    tm.talentCommons.forEach((id, i) => { if (matMap[id]) talMats.push({ ...matMap[id], rarity: 1 + i }) })
    tm.talentBooks.forEach(ids => ids.forEach((id, ri) => { if (matMap[id]) talMats.push({ ...matMap[id], rarity: 2 + ri }) }))
    if (te.normalTalentBooks) {
      te.normalTalentBooks.forEach(ids => ids.forEach((id, ri) => { if (matMap[id]) talMats.push({ ...matMap[id], rarity: 2 + ri }) }))
      if (matMap[te.normalWeekly]) talMats.push({ ...matMap[te.normalWeekly] })
      te.normalCommons?.forEach((id, i) => { if (matMap[id]) talMats.push({ ...matMap[id], rarity: 1 + i }) })
    }
  }

  // 分类
  const isGem = type => type === 'character_ascension' || type === '角色突破素材'
  const result = {
    specialty: ascMats.find(m => m.type === 'local_specialty'),
    boss: ascMats.find(m => m.type === 'Boss掉落' || m.type === 'boss_drop'),
    gems: ascMats.filter(m => isGem(m.type)).sort((a, b) => a.rarity - b.rarity),
    commons: ascMats.filter(m => m.type === '通用掉落' || m.type === 'common').sort((a, b) => a.rarity - b.rarity),
    talentBooks: [], weeklyBoss: null, talentCommons: [],
  }
  // 材料表 type 存在中英文混用（'天赋书'/'talent'、'周本掉落'/'weekly_boss_drop'）；
  // 火旅行者的周本材料「星与火的基石」type='event'，统一视为周本掉落。
  const isTalentBook = type => type === '天赋书' || type === 'talent'
  const isWeeklyBoss = type => type === '周本掉落' || type === 'weekly_boss_drop' || type === 'event'
  // 排除智识之冕（104319），避免混入天赋书数组导致下标偏移
  const teClassifier = isTraveler ? TRAVELER_MATS_BY_ELEM[elemId] : null
  const normalMatIds = teClassifier?.normalTalentBooks
    ? new Set([...teClassifier.normalTalentBooks.flat(), ...(teClassifier.normalCommons || []), teClassifier.normalWeekly].filter(Boolean))
    : null
  for (const m of talMats) {
    if (m.material_id === CROWN) continue
    if (normalMatIds && normalMatIds.has(m.material_id)) continue
    if (isTalentBook(m.type)) result.talentBooks.push(m)
    else if (isWeeklyBoss(m.type)) result.weeklyBoss = m
    else result.talentCommons.push(m)
  }
  result.talentBooks.sort((a, b) => a.material_id - b.material_id)
  result.talentCommons.sort((a, b) => a.rarity - b.rarity)

  // 旅行者：按配置构建天赋书映射（支持普攻使用不同元素材料）
  if (isTraveler && TRAVELER_MATS_BY_ELEM[elemId]) {
    const te = TRAVELER_MATS_BY_ELEM[elemId]
    const find = id => ascMats.find(m => m.material_id === id) || talMats.find(m => m.material_id === id)
    const bookMap = {}
    te.talentBooks.forEach((ids, typeIdx) => {
      bookMap[typeIdx] = {}
      ids.forEach((id, ri) => { const f = find(id); if (f) bookMap[typeIdx][2 + ri] = f })
    })
    result.travelerBookMap = bookMap
    if (te.normalTalentBooks) {
      const normalBookMap = {}
      te.normalTalentBooks.forEach((ids, typeIdx) => {
        normalBookMap[typeIdx] = {}
        ids.forEach((id, ri) => { const f = find(id); if (f) normalBookMap[typeIdx][2 + ri] = f })
      })
      result.travelerNormalBookMap = normalBookMap
      if (te.normalCommons) result.travelerNormalCommons = te.normalCommons.map(find).filter(Boolean)
      if (te.normalWeekly) result.travelerNormalWeekly = find(te.normalWeekly) || null
    }
  }

  result.isTraveler = isTraveler
  result.travelerElement = elemId

  const fixedMats = fixedRes?.data || []
  const images = await loadImages(readImage, [...ascMats, ...talMats, ...fixedMats.map(m => ({ ...m }))])
  return { mats: result, images }
}

// ═══════════════════════════════════════
// 武器材料
// ═══════════════════════════════════════

/**
 * 装载武器突破材料
 * @returns {{ mats: object, images: object }} mats 为 buildWeaponMatIndex 结果
 */
export async function loadWeaponMats(query, readImage, weapon) {
  if (!weapon) return null
  const [matRes, fixedRes] = await Promise.all([
    query(`SELECT wam.material_id, m.name_zh, m.type, m.rarity, m.image
           FROM weapon_ascension_materials wam JOIN materials m ON wam.material_id = m.id
           WHERE wam.weapon_id = ?`, [weapon.id]),
    query(`SELECT id AS material_id, name_zh, rarity, image FROM materials WHERE id IN (?,?,?,?)`,
      [MORA, ...WEAPON_ORES.map(o => o.id)]),
  ])
  const rows = matRes?.data || []
  const fixed = fixedRes?.data || []
  const mats = buildWeaponMatIndex(rows)
  // 精锻矿 / 摩拉的名称与星级以库里词条为准（用户可在「材料」里改），缺失时回落到常量
  const byId = new Map(fixed.map(m => [String(m.material_id), m]))
  mats.ores = WEAPON_ORES.map(o => {
    const db = byId.get(String(o.id))
    return { id: o.id, exp: o.exp, name: db?.name_zh || o.name, rarity: db?.rarity ?? o.rarity, image: db?.image || o.image }
  })
  mats.mora = byId.get(String(MORA)) || null
  const images = await loadImages(readImage, [...rows, ...fixed])
  return { mats, images, raw: rows }
}

// ═══════════════════════════════════════
// 合成加成角色
// ═══════════════════════════════════════

/**
 * 从固有天赋描述里解析出所有「合成加成」角色
 * 数据驱动：新增角色/新描述无需改代码（游戏内每次合成只能享受一名角色，故按类别单选）
 */
export async function loadCraftBonusRoles(query) {
  const res = await query(`SELECT c.name_zh AS char_name, t.name_zh AS talent_name, t.description_zh
                           FROM character_talents t JOIN characters c ON c.id = t.character_id
                           WHERE t.type = 'passive' AND t.description_zh LIKE '%合成%'`)
  const list = []
  for (const row of (res?.data || [])) {
    const parsed = parseCraftBonus(row.char_name, row.description_zh)
    if (!parsed) continue
    list.push({ ...parsed, talentName: row.talent_name })
  }
  // 同名角色只保留一条
  const seen = new Set()
  return list.filter(r => (seen.has(r.name) ? false : (seen.add(r.name), true)))
}

/** 按类别分组，供 UI 下拉使用 */
export function groupCraftBonusRoles(roles) {
  const groups = { talent: [], weaponAsc: [], common: [] }
  for (const r of roles || []) {
    if (groups[r.category]) groups[r.category].push(r)
  }
  for (const k of Object.keys(groups)) {
    groups[k].sort((a, b) => b.rate - a.rate || a.name.localeCompare(b.name, 'zh'))
  }
  return groups
}

export { TRAVELER_ELEMENTS }
