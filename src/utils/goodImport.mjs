/**
 * GOOD v3 数据解析与本地映射（纯函数，Node / 浏览器通用）
 *
 * 数据来源：GGScanner / yas 的抓包或 OCR 导出（format=GOOD, version=3）。
 * 本模块只负责「读懂 + 映射到本地参考库」，不碰数据库、不碰 React。
 *
 * 设计原则：
 *   - 未知 key 不丢弃：进 unknown 清单，交给 UI 提示；
 *   - 原始文档永远由调用方保存（快照），映射只是派生视图；
 *   - 字段缺失/类型异常都降级处理，不因单条坏数据放弃整份文件。
 */

export const GOOD_FORMAT = 'GOOD'
export const GOOD_VERSION = 3

export const SLOT_NAMES = {
  flower: '生之花',
  plume: '死之羽',
  sands: '时之沙',
  goblet: '空之杯',
  circlet: '理之冠',
}

export const STAT_NAMES = {
  hp: '生命值',
  hp_: '生命值%',
  atk: '攻击力',
  atk_: '攻击力%',
  def: '防御力',
  def_: '防御力%',
  eleMas: '元素精通',
  enerRech_: '元素充能效率',
  critRate_: '暴击率',
  critDMG_: '暴击伤害',
  heal_: '治疗加成',
  physical_: '物理伤害加成',
  physical_dmg_: '物理伤害加成',
  anemo_dmg_: '风元素伤害加成',
  geo_dmg_: '岩元素伤害加成',
  electro_dmg_: '雷元素伤害加成',
  hydro_dmg_: '水元素伤害加成',
  pyro_dmg_: '火元素伤害加成',
  cryo_dmg_: '冰元素伤害加成',
  dendro_dmg_: '草元素伤害加成',
}

/** 把任意名字归一化成可比较的 key：去变音/空格/标点，转小写。 */
export function normalizeLookupKey(value) {
  return String(value ?? '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '')
}

/** GOOD key → 本地显示名；未知时原样返回。 */
export function statLabel(key) {
  return STAT_NAMES[key] || key || '未知词条'
}

export function slotLabel(key) {
  return SLOT_NAMES[key] || key || '未知部位'
}

function asArray(value) {
  return Array.isArray(value) ? value : []
}

function asInt(value, fallback = 0) {
  const n = Number(value)
  return Number.isFinite(n) ? Math.trunc(n) : fallback
}

function asString(value) {
  return typeof value === 'string' ? value : ''
}

/**
 * 解析并校验一份 GOOD 文档。
 * @param {string|object} input JSON 文本或已解析对象
 * @returns {{ok:true,data:object}|{ok:false,error:string}}
 */
export function parseGoodDocument(input) {
  let data = input
  if (typeof input === 'string') {
    try {
      data = JSON.parse(input)
    } catch (error) {
      return { ok: false, error: `JSON 解析失败：${error.message}` }
    }
  }
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    return { ok: false, error: '不是有效的 GOOD 对象' }
  }

  // ggcapture 的 result.json 把 GOOD 包在 { schema, engine, data } 里；
  // GGScanner 的原始导出则是顶层 GOOD。两种都接受。
  let envelope = null
  if (data.data && typeof data.data === 'object' && (data.data.format === GOOD_FORMAT || data.format === undefined)) {
    envelope = {
      schema: data.schema ?? null,
      engine: data.engine ?? null,
      captureStartedAtUnix: data.captureStartedAtUnix ?? null,
      captureEndedAtUnix: data.captureEndedAtUnix ?? null,
      capturedAtUnix: data.capturedAtUnix ?? null,
      elapsedMs: data.elapsedMs ?? null,
      uid: data.uid ?? null,
    }
    data = data.data
  }
  if (data.format !== GOOD_FORMAT) {
    return { ok: false, error: `format 应为 "GOOD"，实际是 ${JSON.stringify(data.format)}` }
  }
  if (asInt(data.version, -1) !== GOOD_VERSION) {
    return { ok: false, error: `只支持 GOOD v${GOOD_VERSION}，实际是 v${data.version}` }
  }
  for (const field of ['characters', 'weapons', 'artifacts']) {
    if (data[field] != null && !Array.isArray(data[field])) {
      return { ok: false, error: `${field} 应为数组` }
    }
  }
  if (data.achievements != null && !Array.isArray(data.achievements)) {
    return { ok: false, error: 'achievements 应为数组' }
  }
  if (data.materials != null && !Array.isArray(data.materials)) {
    return { ok: false, error: 'materials 应为数组' }
  }
  if (data.currencies != null && (typeof data.currencies !== 'object' || Array.isArray(data.currencies))) {
    return { ok: false, error: 'currencies 应为对象' }
  }

  return {
    ok: true,
    data: {
      format: GOOD_FORMAT,
      version: GOOD_VERSION,
      source: asString(data.source),
      characters: asArray(data.characters).filter((item) => item && typeof item === 'object'),
      weapons: asArray(data.weapons).filter((item) => item && typeof item === 'object'),
      artifacts: asArray(data.artifacts).filter((item) => item && typeof item === 'object'),
      achievements: data.achievements == null
        ? null
        : asArray(data.achievements).map((id) => asInt(id, 0)).filter((id) => id > 0),
      materials: data.materials == null
        ? null
        : asArray(data.materials)
          .filter((item) => item && typeof item === 'object')
          .map((item) => ({ id: asInt(item.id), count: asInt(item.count) }))
          .filter((item) => item.id > 0 && item.count > 0),
      currencies: data.currencies && typeof data.currencies === 'object'
        // null 表示「本次没抓到」，不能当成 0；否则调用方会拿它覆盖用户已填的数值。
        ? Object.fromEntries(Object.entries(data.currencies)
          .filter(([, value]) => value != null)
          .map(([key, value]) => [key, asInt(value)]))
        : null,
    },
    envelope,
  }
}

function entryFromRow(row) {
  return {
    id: row.id,
    name: row.name_zh || row.name_en || '',
    nameEn: row.name_en || '',
    rarity: row.rarity ?? row.max_rarity ?? null,
    raw: row,
  }
}

/**
 * 从本地参考库行构建 GOOD key 查找表。
 * @param {{characters?:object[],weapons?:object[],artifacts?:object[]}} tables
 */
export function buildGoodLookups(tables = {}) {
  const characters = new Map()
  const weapons = new Map()
  const artifacts = new Map()
  let traveler = null

  for (const row of asArray(tables.characters)) {
    if (!row) continue
    const entry = entryFromRow(row)
    for (const name of [row.name_en, row.name_zh]) {
      const key = normalizeLookupKey(name)
      if (key && !characters.has(key)) characters.set(key, entry)
    }
    if (!traveler && (row.character_type === 'traveler' || normalizeLookupKey(row.name_en) === 'traveler')) {
      traveler = entry
    }
  }
  for (const row of asArray(tables.weapons)) {
    if (!row) continue
    const entry = entryFromRow(row)
    for (const name of [row.name_en, row.name_zh]) {
      const key = normalizeLookupKey(name)
      if (key && !weapons.has(key)) weapons.set(key, entry)
    }
  }
  for (const row of asArray(tables.artifacts)) {
    if (!row) continue
    const entry = entryFromRow(row)
    for (const name of [row.name_en, row.name_zh]) {
      const key = normalizeLookupKey(name)
      if (key && !artifacts.has(key)) artifacts.set(key, entry)
    }
  }

  return { characters, weapons, artifacts, traveler }
}

function lookup(map, key, fallback = null) {
  const normalized = normalizeLookupKey(key)
  return (normalized && map.get(normalized)) || fallback || null
}

function resolveCharacter(lookups, key) {
  if (!key) return null
  return lookup(lookups.characters, key, normalizeLookupKey(key) === 'traveler' ? lookups.traveler : null)
}

function artifactSetImage(raw) {
  if (!raw) return null
  return raw.image || raw.flower_image || raw.plume_image || raw.sands_image || raw.goblet_image || raw.circlet_image || null
}

function mapSubstats(substats) {
  return asArray(substats)
    .filter((stat) => stat && typeof stat === 'object')
    .map((stat) => ({
      key: asString(stat.key),
      name: statLabel(stat.key),
      value: Number(stat.value) || 0,
      initialValue: stat.initialValue == null ? null : Number(stat.initialValue) || 0,
      rollCount: Array.isArray(stat.rolls) ? stat.rolls.length : null,
      rolls: Array.isArray(stat.rolls) ? stat.rolls.map((value) => Number(value) || 0) : [],
    }))
}

/**
 * 把 GOOD 文档映射成 UI 可直接渲染的结构。
 * @param {object} data parseGoodDocument().data
 * @param {ReturnType<typeof buildGoodLookups>} lookups
 */
export function mapGoodDocument(data, lookups) {
  const characterKeys = []
  const weaponKeys = []
  const artifactSetKeys = []

  const characters = asArray(data.characters).filter((item) => item && typeof item === 'object').map((item) => {
    const key = asString(item.key)
    characterKeys.push(key)
    const fallback = normalizeLookupKey(key) === 'traveler' ? lookups.traveler : null
    const match = lookup(lookups.characters, key, fallback)
    return {
      key,
      id: match?.id ?? null,
      name: match?.name || null,
      nameEn: match?.nameEn || null,
      matched: Boolean(match),
      level: asInt(item.level),
      ascension: asInt(item.ascension),
      constellation: asInt(item.constellation),
      element: asString(item.element) || null,
      rarity: match?.raw?.rarity ?? null,
      cardArt: match?.raw?.card_art || null,
      splashArt: match?.raw?.splash_art || null,
      elementId: match?.raw?.element_id ?? null,
      weaponTypeId: match?.raw?.weapon_type_id ?? null,
      talent: {
        auto: asInt(item.talent?.auto),
        skill: asInt(item.talent?.skill),
        burst: asInt(item.talent?.burst),
      },
    }
  })

  const weapons = asArray(data.weapons).filter((item) => item && typeof item === 'object').map((item) => {
    const key = asString(item.key)
    weaponKeys.push(key)
    const match = lookup(lookups.weapons, key)
    const owner = resolveCharacter(lookups, item.location)
    return {
      key,
      id: match?.id ?? null,
      name: match?.name || null,
      nameEn: match?.nameEn || null,
      matched: Boolean(match),
      level: asInt(item.level),
      ascension: asInt(item.ascension),
      refinement: asInt(item.refinement),
      rarity: match?.raw?.rarity ?? null,
      image: match?.raw?.image || null,
      simpleArt: match?.raw?.simple_art || null,
      weaponTypeId: match?.raw?.weapon_type_id ?? null,
      maxBaseAtk: match?.raw?.max_base_atk ?? null,
      secondaryStat: match?.raw?.secondary_stat || null,
      maxSecondaryValue: match?.raw?.max_secondary_stat_value ?? null,
      passiveName: match?.raw?.passive_name_zh || null,
      passiveDescription: match?.raw?.passive_description_zh || null,
      refinementText: match?.raw?.refinement || null,
      location: asString(item.location) || null,
      locationName: owner?.name || null,
      locationId: owner?.id ?? null,
      locationImage: owner?.raw?.card_art || null,
      lock: Boolean(item.lock),
    }
  })

  const artifacts = asArray(data.artifacts).filter((item) => item && typeof item === 'object').map((item) => {
    const setKey = asString(item.setKey)
    artifactSetKeys.push(setKey)
    const match = lookup(lookups.artifacts, setKey)
    const owner = resolveCharacter(lookups, item.location)
    return {
      setKey,
      setName: match?.name || null,
      setId: match?.id ?? null,
      matched: Boolean(match),
      setImage: artifactSetImage(match?.raw),
      setMaxRarity: match?.raw?.max_rarity ?? null,
      iconImage: match?.raw?.[`${asString(item.slotKey)}_image`] || artifactSetImage(match?.raw),
      pieceName: match?.raw?.[`${asString(item.slotKey)}_name_zh`] || match?.name || null,
      pieceDescription: match?.raw?.[`${asString(item.slotKey)}_description_zh`] || null,
      twoPieceBonus: match?.raw?.two_piece_bonus || null,
      fourPieceBonus: match?.raw?.four_piece_bonus || null,
      slotKey: asString(item.slotKey),
      slotName: slotLabel(item.slotKey),
      rarity: asInt(item.rarity),
      level: asInt(item.level),
      mainStatKey: asString(item.mainStatKey),
      mainStatName: statLabel(item.mainStatKey),
      substats: mapSubstats(item.substats),
      location: asString(item.location) || null,
      locationName: owner?.name || null,
      locationId: owner?.id ?? null,
      locationImage: owner?.raw?.card_art || null,
      lock: Boolean(item.lock),
      astralMark: Boolean(item.astralMark),
      elixirCrafted: Boolean(item.elixirCrafted ?? item.elixerCrafted),
      totalRolls: item.totalRolls == null ? null : asInt(item.totalRolls),
      unactivatedSubstats: mapSubstats(item.unactivatedSubstats),
    }
  })

  const unknown = {
    characters: unique(characterKeys.filter((key, index) => !characters[index]?.matched)),
    weapons: unique(weaponKeys.filter((key, index) => !weapons[index]?.matched)),
    artifacts: unique(artifactSetKeys.filter((key, index) => !artifacts[index]?.matched)),
  }

  const achievements = data.achievements == null
    ? { exported: false, count: 0, ids: [] }
    : { exported: true, count: data.achievements.length, ids: data.achievements }

  const materials = Array.isArray(data.materials) ? data.materials : []
  const currencies = data.currencies && typeof data.currencies === 'object' ? data.currencies : null

  const counts = {
    characters: characters.length,
    weapons: weapons.length,
    artifacts: artifacts.length,
    achievements: achievements.count,
    fiveStarArtifacts: artifacts.filter((item) => item.rarity === 5).length,
    lockedArtifacts: artifacts.filter((item) => item.lock).length,
    materials: materials.length,
    currencies: currencies ? Object.keys(currencies).filter((key) => Number(currencies[key]) > 0).length : 0,
  }

  const matched = {
    characters: characters.filter((item) => item.matched).length,
    weapons: weapons.filter((item) => item.matched).length,
    artifacts: artifacts.filter((item) => item.matched).length,
  }

  return { characters, weapons, artifacts, achievements, materials, currencies, counts, matched, unknown }
}

/** 米游社角色详情里的部位序号 → GOOD slotKey。 */
const API_SLOT_KEY = { 1: 'flower', 2: 'plume', 3: 'sands', 4: 'goblet', 5: 'circlet' }

/** 米游社角色详情里的 property_type → GOOD 词条 key（与 characterPanel 的 PROP_KEY 一致）。 */
const API_STAT_KEY = {
  2: 'hp', 3: 'hp_', 5: 'atk', 6: 'atk_', 8: 'def', 9: 'def_',
  20: 'critRate_', 22: 'critDMG_', 23: 'enerRech_', 26: 'heal_', 28: 'eleMas', 30: 'physical_dmg_',
  40: 'pyro_dmg_', 41: 'electro_dmg_', 42: 'hydro_dmg_', 43: 'dendro_dmg_',
  44: 'anemo_dmg_', 45: 'geo_dmg_', 46: 'cryo_dmg_',
}

function apiNumber(value) {
  const text = String(value ?? '').trim()
  if (!text) return 0
  const number = Number.parseFloat(text.replace('%', ''))
  return Number.isFinite(number) ? number : 0
}

/**
 * 圣遗物实例的匹配指纹：套装 + 部位 + 稀有度 + 等级 + 主词条 + 副词条数值。
 * GOOD 里的圣遗物没有游戏内实例 id，只能靠这组字段跟米游社角色详情对齐。
 */
function artifactOwnerFingerprint({ setId, slotKey, rarity, level, mainStatKey, substats }) {
  const signature = (substats || [])
    .filter((item) => item?.key)
    .map((item) => `${item.key}:${Math.round(apiNumber(item.value) * 10) / 10}`)
    .sort()
    .join(',')
  return `${setId ?? ''}|${slotKey || ''}|${Number(rarity) || 0}|${Number(level) || 0}|${mainStatKey || ''}|${signature}`
}

/**
 * 用米游社角色详情的「当前装备」补回 GOOD 里缺失的装备者。
 *
 * GOOD 快照不一定带齐 `location`（旧快照、新角色、只导出了背包的导出器都会留空），
 * 这时圣遗物分配建议会把角色本人正在穿的件显示成「未装备」。
 * 角色详情里有每个角色 5 个部位的实际圣遗物，按指纹反查即可补上归属：
 * 命中后写入 location / locationName / locationId / locationImage，其余字段不动。
 *
 * @param {object} mapped mapGoodDocument() 的结果
 * @param {object[]} detailList 米游社 characterDetail.data.list
 * @param {ReturnType<typeof buildGoodLookups>} lookups
 * @param {Record<string|number, object>} charRows 本地 characters 行（id → 行），用来取 name_en / card_art
 */
export function attachApiArtifactOwners(mapped, detailList, lookups, charRows = {}) {
  if (!mapped?.artifacts?.length || !Array.isArray(detailList) || !detailList.length) return mapped

  const pending = new Map()
  // buildGoodLookups 的 key 是去掉非字母数字后的英文名（中文名会被 normalize 成空串），
  // 所以这里按本地参考库的 name_zh 另建一张表来解析角色详情里的中文套装名。
  const setByName = new Map()
  for (const entry of lookups?.artifacts?.values?.() || []) {
    const name = asString(entry?.raw?.name_zh).trim()
    if (name && !setByName.has(name)) setByName.set(name, entry)
  }
  if (!setByName.size) return mapped
  for (const detail of detailList) {
    const base = detail?.base || {}
    const charId = asInt(base.id)
    if (!charId) continue
    const row = charRows?.[charId] || charRows?.[String(charId)] || null
    const nameZh = asString(row?.name_zh) || asString(base.name)
    const nameEn = asString(row?.name_en) || asString(base.name)
    if (!nameZh && !nameEn) continue
    for (const relic of detail?.relics || []) {
      const slotKey = API_SLOT_KEY[Number(relic?.pos)]
      const mainStatKey = API_STAT_KEY[Number(relic?.main_property?.property_type)]
      const setEntry = setByName.get(asString(relic?.set?.name).trim())
      if (!slotKey || !mainStatKey || !setEntry?.id) continue
      const fingerprint = artifactOwnerFingerprint({
        setId: setEntry.id,
        slotKey,
        rarity: relic.rarity,
        level: relic.level,
        mainStatKey,
        substats: (relic?.sub_property_list || []).map((item) => ({
          key: API_STAT_KEY[Number(item.property_type)],
          value: item.value,
        })),
      })
      if (!pending.has(fingerprint)) pending.set(fingerprint, [])
      pending.get(fingerprint).push({
        location: nameEn || null,
        locationName: nameZh || null,
        locationId: charId,
        locationImage: row?.card_art || null,
      })
    }
  }
  if (!pending.size) return mapped

  let changed = false
  const artifacts = mapped.artifacts.map((artifact) => {
    if (artifact.location) return artifact
    const queue = pending.get(artifactOwnerFingerprint(artifact))
    if (!queue?.length) return artifact
    changed = true
    return { ...artifact, ...queue.shift() }
  })

  return changed ? { ...mapped, artifacts } : mapped
}

function unique(values) {
  return [...new Set(values.filter(Boolean))]
}

/** 供列表/快照展示的一行摘要。 */
export function summarizeMapped(mapped) {
  const unknownTotal = mapped.unknown.characters.length + mapped.unknown.weapons.length + mapped.unknown.artifacts.length
  return {
    ...mapped.counts,
    matched: mapped.matched,
    unknownTotal,
    exportedAchievements: mapped.achievements.exported,
  }
}
