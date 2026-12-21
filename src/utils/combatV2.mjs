/**
 * 世界树 · 实战伤害分析 v2（纯函数，不碰 React / 数据库）
 *
 * 设计口径（与数据版块的公式一致）：
 *   常规伤害：
 *     基础区 = Σ(面板属性 × 倍率) + 羽毛 + 激化基础值
 *     最终   = 基础区 × 增伤区 × 反应区 × 防御区 × 抗性区 × 双暴区 × 擢升区
 *   月曜 / 星烁直伤：
 *     直伤基础 = 系数 × 面板属性 × 倍率 × (1 + 基础增福)
 *                × (1 + 6×元素精通/(元素精通+2000) + 专属伤害加成)
 *     最终     = (直伤基础 + 羽毛) × 抗性区 × 双暴区 × 擢升区
 *   剧变反应：单独一条伤害，使用 剧变基础×等级系数×(1+16×精通/(精通+2000)+反应增伤)，
 *            只乘抗性区，不乘防御/增伤/双暴。
 *   激化反应：按等级系数与 5×精通/(精通+1200) 得到固定值，加到基础区后再走常规乘区。
 *
 * 约定：
 *   - 百分比统一用「百分数」表示（46.6 表示 46.6%），不是 0.466；
 *   - 面板、增益、减益都是普通对象，可直接 JSON 序列化；
 *   - 本文件不读取数据库，自动识别/包仓库在 UI 层处理。
 */

export const ELEMENTS = ['pyro', 'hydro', 'cryo', 'electro', 'anemo', 'geo', 'dendro', 'physical']
export const ELEMENT_LABELS = {
  pyro: '火', hydro: '水', cryo: '冰', electro: '雷', anemo: '风', geo: '岩', dendro: '草', physical: '物理',
}
export const ELEMENT_FULL_LABELS = {
  pyro: '火元素', hydro: '水元素', cryo: '冰元素', electro: '雷元素', anemo: '风元素',
  geo: '岩元素', dendro: '草元素', physical: '物理',
}

export const BASE_CRIT_RATE = 5
export const BASE_CRIT_DMG = 50
export const BASE_ER = 100

const ELEMENT_BY_NAME = {
  Pyro: 'pyro', Hydro: 'hydro', Cryo: 'cryo', Electro: 'electro',
  Anemo: 'anemo', Geo: 'geo', Dendro: 'dendro',
  火: 'pyro', 水: 'hydro', 冰: 'cryo', 雷: 'electro', 风: 'anemo', 岩: 'geo', 草: 'dendro',
}
export function elementKey(value) {
  return ELEMENT_BY_NAME[value] || String(value || '').toLowerCase()
}

// ── 伤害类型 ────────────────────────────────────────────────────────
// kind: normal（七元素/物理）| lunar（月曜直伤）| star（星烁直伤）
// coefficient: 直伤公式里的固定系数；星超导由用户填写，默认 1.6
export const DAMAGE_TYPES = {
  pyro: { key: 'pyro', label: '火元素', short: '火', kind: 'normal', element: 'pyro' },
  hydro: { key: 'hydro', label: '水元素', short: '水', kind: 'normal', element: 'hydro' },
  cryo: { key: 'cryo', label: '冰元素', short: '冰', kind: 'normal', element: 'cryo' },
  electro: { key: 'electro', label: '雷元素', short: '雷', kind: 'normal', element: 'electro' },
  anemo: { key: 'anemo', label: '风元素', short: '风', kind: 'normal', element: 'anemo' },
  geo: { key: 'geo', label: '岩元素', short: '岩', kind: 'normal', element: 'geo' },
  dendro: { key: 'dendro', label: '草元素', short: '草', kind: 'normal', element: 'dendro' },
  physical: { key: 'physical', label: '物理伤害', short: '物理', kind: 'normal', element: 'physical' },
  starSuperconduct: {
    key: 'starSuperconduct', label: '星超导直伤', short: '星超导', kind: 'star',
    family: 'star', element: 'cryo', coefficient: null, coefficientDefault: 1.6, coefficientEditable: true,
  },
  starSwirl: {
    key: 'starSwirl', label: '星扩散直伤', short: '星扩散', kind: 'star',
    family: 'star', element: 'anemo', coefficient: 1, coefficientDefault: 1,
  },
  lunarElectro: {
    key: 'lunarElectro', label: '月感电直伤', short: '月感电', kind: 'lunar',
    family: 'lunar', element: 'electro', coefficient: 3, coefficientDefault: 3,
  },
  lunarBloom: {
    key: 'lunarBloom', label: '月绽放直伤', short: '月绽放', kind: 'lunar',
    family: 'lunar', element: 'dendro', coefficient: 1, coefficientDefault: 1,
  },
  lunarCrystal: {
    key: 'lunarCrystal', label: '月结晶直伤', short: '月结晶', kind: 'lunar',
    family: 'lunar', element: 'geo', coefficient: 1.6, coefficientDefault: 1.6,
  },
}
export const DAMAGE_TYPE_LIST = Object.values(DAMAGE_TYPES)

export function damageTypeMeta(key) {
  return DAMAGE_TYPES[key] || DAMAGE_TYPES.pyro
}

// ── 反应 ────────────────────────────────────────────────────────────
export const REACTIONS = {
  none: { key: 'none', label: '不触发反应', category: 'none', short: '无反应' },
  vaporizeStrong: {
    key: 'vaporizeStrong', label: '蒸发（火打水）2.0×', short: '蒸发 2.0×',
    category: 'amplify', base: 2, element: 'pyro', elements: ['pyro'],
  },
  vaporizeWeak: {
    key: 'vaporizeWeak', label: '蒸发（水打火）1.5×', short: '蒸发 1.5×',
    category: 'amplify', base: 1.5, element: 'hydro', elements: ['hydro'],
  },
  meltStrong: {
    key: 'meltStrong', label: '融化（火打冰）2.0×', short: '融化 2.0×',
    category: 'amplify', base: 2, element: 'pyro', elements: ['pyro'],
  },
  meltWeak: {
    key: 'meltWeak', label: '融化（冰打火）1.5×', short: '融化 1.5×',
    category: 'amplify', base: 1.5, element: 'cryo', elements: ['cryo'],
  },
  overload: {
    key: 'overload', label: '超载', short: '超载', category: 'transform', base: 2.75,
    element: 'pyro', elements: ['pyro', 'electro'],
  },
  electroCharged: {
    key: 'electroCharged', label: '感电', short: '感电', category: 'transform', base: 2,
    element: 'electro', elements: ['hydro', 'electro'],
  },
  superconduct: {
    key: 'superconduct', label: '超导', short: '超导', category: 'transform', base: 1.5,
    element: 'cryo', elements: ['cryo', 'electro'],
  },
  shatter: {
    key: 'shatter', label: '碎冰', short: '碎冰', category: 'transform', base: 3,
    element: 'physical', elements: ['physical'],
  },
  swirl: {
    key: 'swirl', label: '扩散', short: '扩散', category: 'transform', base: 0.6,
    element: 'anemo', variableElement: true, elements: ['anemo'],
  },
  burning: {
    key: 'burning', label: '燃烧', short: '燃烧', category: 'transform', base: 0.25,
    element: 'pyro', elements: ['pyro', 'dendro'],
  },
  bloom: {
    key: 'bloom', label: '绽放', short: '绽放', category: 'transform', base: 2,
    element: 'dendro', elements: ['hydro', 'dendro'],
  },
  hyperbloom: {
    key: 'hyperbloom', label: '超绽放', short: '超绽放', category: 'transform', base: 3,
    element: 'dendro', elements: ['electro'],
  },
  burgeon: {
    key: 'burgeon', label: '烈绽放', short: '烈绽放', category: 'transform', base: 3,
    element: 'dendro', elements: ['pyro'],
  },
  aggravate: {
    key: 'aggravate', label: '超激化', short: '超激化', category: 'catalyze', base: 1.15,
    element: 'electro', elements: ['electro'],
  },
  spread: {
    key: 'spread', label: '蔓激化', short: '蔓激化', category: 'catalyze', base: 1.25,
    element: 'dendro', elements: ['dendro'],
  },
}
export const REACTION_LIST = Object.values(REACTIONS)

export function reactionMeta(key) {
  return REACTIONS[key] || REACTIONS.none
}

// ── 属性词条 ────────────────────────────────────────────────────────
// unit: number 表示整数（精通/固定值），percent 表示百分比。
// group 用于 UI 归类；zone 用于计算过程归类。
const STAT_DEFS = {
  baseAtkFlat: { label: '基础攻击力', unit: 'number', group: 'basic', zone: '面板' },
  atkFlat: { label: '固定攻击力', unit: 'number', group: 'basic', zone: '面板' },
  atkPct: { label: '攻击力', unit: 'percent', group: 'basic', zone: '面板' },
  hpFlat: { label: '固定生命值', unit: 'number', group: 'basic', zone: '面板' },
  hpPct: { label: '生命值', unit: 'percent', group: 'basic', zone: '面板' },
  defFlat: { label: '固定防御力', unit: 'number', group: 'basic', zone: '面板' },
  defPct: { label: '防御力', unit: 'percent', group: 'basic', zone: '面板' },
  em: { label: '元素精通', unit: 'number', group: 'basic', zone: '面板' },
  critRate: { label: '暴击率', unit: 'percent', group: 'basic', zone: '双暴' },
  critDMG: { label: '暴击伤害', unit: 'percent', group: 'basic', zone: '双暴' },
  er: { label: '元素充能效率', unit: 'percent', group: 'basic', zone: '面板' },
  heal: { label: '治疗加成', unit: 'percent', group: 'basic', zone: '面板' },

  dmgBonus: { label: '通用增伤', unit: 'percent', group: 'damage', zone: '增伤' },
  elementalDmg: { label: '元素伤害加成（全元素）', unit: 'percent', group: 'damage', zone: '增伤' },
  pyro_dmg: { label: '火元素伤害加成', unit: 'percent', group: 'damage', zone: '增伤' },
  hydro_dmg: { label: '水元素伤害加成', unit: 'percent', group: 'damage', zone: '增伤' },
  cryo_dmg: { label: '冰元素伤害加成', unit: 'percent', group: 'damage', zone: '增伤' },
  electro_dmg: { label: '雷元素伤害加成', unit: 'percent', group: 'damage', zone: '增伤' },
  anemo_dmg: { label: '风元素伤害加成', unit: 'percent', group: 'damage', zone: '增伤' },
  geo_dmg: { label: '岩元素伤害加成', unit: 'percent', group: 'damage', zone: '增伤' },
  dendro_dmg: { label: '草元素伤害加成', unit: 'percent', group: 'damage', zone: '增伤' },
  physical_dmg: { label: '物理伤害加成', unit: 'percent', group: 'damage', zone: '增伤' },
  normalDmg: { label: '普通攻击伤害', unit: 'percent', group: 'damage', zone: '增伤' },
  chargedDmg: { label: '重击伤害', unit: 'percent', group: 'damage', zone: '增伤' },
  plungeDmg: { label: '下落攻击伤害', unit: 'percent', group: 'damage', zone: '增伤' },
  skillDmg: { label: '元素战技伤害', unit: 'percent', group: 'damage', zone: '增伤' },
  burstDmg: { label: '元素爆发伤害', unit: 'percent', group: 'damage', zone: '增伤' },

  amplifyBonus: { label: '增幅反应增伤（蒸发/融化）', unit: 'percent', group: 'reaction', zone: '反应' },
  transformBonus: { label: '剧变反应增伤', unit: 'percent', group: 'reaction', zone: '反应' },
  catalyzeBonus: { label: '激化反应增伤（通用）', unit: 'percent', group: 'reaction', zone: '反应' },
  aggravateBonus: { label: '超激化增伤', unit: 'percent', group: 'reaction', zone: '反应' },
  spreadBonus: { label: '蔓激化增伤', unit: 'percent', group: 'reaction', zone: '反应' },
  reactionBonus: { label: '元素反应增伤（通用）', unit: 'percent', group: 'reaction', zone: '反应' },

  lunarDmg: { label: '月曜反应伤害加成', unit: 'percent', group: 'reaction', zone: '月/星基础' },
  starDmg: { label: '星烁反应伤害加成', unit: 'percent', group: 'reaction', zone: '月/星基础' },
  lunarElectroDmg: { label: '月感电伤害加成', unit: 'percent', group: 'reaction', zone: '月/星基础' },
  lunarBloomDmg: { label: '月绽放伤害加成', unit: 'percent', group: 'reaction', zone: '月/星基础' },
  lunarCrystalDmg: { label: '月结晶伤害加成', unit: 'percent', group: 'reaction', zone: '月/星基础' },
  starSuperconductDmg: { label: '星超导伤害加成', unit: 'percent', group: 'reaction', zone: '月/星基础' },
  starSwirlDmg: { label: '星扩散伤害加成', unit: 'percent', group: 'reaction', zone: '月/星基础' },

  baseBoost: { label: '基础增福', unit: 'percent', group: 'special', zone: '月/星基础' },
  ascension: { label: '擢升', unit: 'percent', group: 'special', zone: '擢升' },

  defShred: { label: '防御力降低', unit: 'percent', group: 'enemy', zone: '防御' },
  defIgnore: { label: '无视防御力', unit: 'percent', group: 'enemy', zone: '防御' },
  resShred: { label: '元素抗性降低', unit: 'percent', group: 'enemy', zone: '抗性' },
  enemyDmgBonus: { label: '受到伤害提高', unit: 'percent', group: 'enemy', zone: '增伤（敌方）' },
  enemyCritRate: { label: '受到暴击率提高', unit: 'percent', group: 'enemy', zone: '双暴（敌方）' },
  enemyCritDMG: { label: '受到暴击伤害提高', unit: 'percent', group: 'enemy', zone: '双暴（敌方）' },
}

export const STAT_KEYS = Object.keys(STAT_DEFS)
export const STAT_DEFINITIONS = STAT_DEFS
export const STAT_LABELS = Object.fromEntries(Object.entries(STAT_DEFS).map(([key, value]) => [key, value.label]))
export const STAT_GROUPS = [
  { key: 'basic', label: '面板属性', hint: '同名词条按加法叠加；攻击/生命/防御的百分比只作用于白值。' },
  { key: 'damage', label: '伤害加成', hint: '通用增伤 + 元素/物理增伤 + 技能类型增伤；月曜/星烁直伤不吃这些。' },
  { key: 'reaction', label: '反应与月/星', hint: '增幅、剧变、激化增伤；月曜/星烁专属加成与基础增福。' },
  { key: 'special', label: '稀有乘区', hint: '基础增福只作用于月曜/星烁；擢升在全部伤害之后独立相乘。' },
  { key: 'enemy', label: '敌方减益', hint: '减益与增益同区相加；原神没有独立易伤乘区。' },
]
export function statDef(key) {
  return STAT_DEFS[key] || { label: key, unit: 'number', group: 'other', zone: '其他' }
}

// ── 元素共鸣 ────────────────────────────────────────────────────────
export const RESONANCES = {
  pyro: {
    key: 'pyro', label: '热诚之火', element: 'pyro',
    stats: { atkPct: 25 }, note: '攻击力 +25%',
  },
  hydro: {
    key: 'hydro', label: '愈疗之水', element: 'hydro',
    stats: { hpPct: 25 }, note: '生命值上限 +25%',
  },
  dendro: {
    key: 'dendro', label: '蔓生之草', element: 'dendro',
    stats: { em: 50 }, note: '元素精通 +50（额外的反应触发加精通需另行填入）',
  },
  cryo: {
    key: 'cryo', label: '粉碎之冰', element: 'cryo',
    stats: { critRate: 15 }, note: '攻击冰元素影响/冻结目标时暴击率 +15%',
  },
  geo: {
    key: 'geo', label: '坚定之岩', element: 'geo',
    stats: { dmgBonus: 15, resShred: 20 },
    scope: { elements: ['geo'] },
    note: '护盾庇护下伤害 +15%；造成岩元素伤害时岩抗 -20%',
  },
  electro: {
    key: 'electro', label: '强能之雷', element: 'electro',
    stats: {}, note: '触发反应产雷元素微粒；无直伤收益',
  },
  anemo: {
    key: 'anemo', label: '迅捷之风', element: 'anemo',
    stats: {}, note: '体力/移速/冷却；无直伤收益',
  },
}
export const RESONANCE_LIST = Object.values(RESONANCES)

// ── 剧变/激化等级系数 ───────────────────────────────────────────────
// 数据来自「元素反应 · 剧变反应」词条的等级系数总表；不同等级段存在突破跳变，
// 因此保留整表而不是做线性插值。UI 允许覆盖该系数。
export const LEVEL_COEFFICIENT = {
  1: 1, 2: 1.6, 3: 2.3, 4: 3.1, 5: 4, 6: 5, 7: 6.1, 8: 7.3, 9: 8.6, 10: 10,
  11: 12.3, 12: 14.8, 13: 17.5, 14: 20.4, 15: 23.5, 16: 26.8, 17: 30.3, 18: 34, 19: 37.9, 20: 40.3,
  21: 44.5, 22: 48.9, 23: 53.5, 24: 58.3, 25: 63.3, 26: 68.5, 27: 74, 28: 76.2, 29: 78.4, 30: 65,
  31: 68.6, 32: 73.4, 33: 77.8, 34: 82.2, 35: 88.5, 36: 95.2, 37: 102.3, 38: 109.8, 39: 117.7, 40: 103.5,
  41: 110.8, 42: 118.5, 43: 126.6, 44: 135.1, 45: 132, 46: 141.3, 47: 151, 48: 161.1, 49: 171.6, 50: 161.5,
  51: 172.3, 52: 183.6, 53: 195.3, 54: 207.5, 55: 220.1, 56: 233.2, 57: 246.8, 58: 260.8, 59: 275.3, 60: 245.5,
  61: 260.1, 62: 275.2, 63: 290.8, 64: 306.9, 65: 309.5, 66: 316.6, 67: 323.8, 68: 340.2, 69: 357.1, 70: 383,
  71: 400.3, 72: 418, 73: 436.1, 74: 448.5, 75: 461, 76: 486.7, 77: 513.7, 78: 541.9, 79: 571.4, 80: 1077.44,
  81: 1128.6, 82: 1181.9, 83: 1237.4, 84: 1295.1, 85: 1355, 86: 1385.4, 87: 1416.5, 88: 1427.2, 89: 1438, 90: 1446.85,
  91: 1478.5, 92: 1511, 93: 1544.3, 94: 1578.4, 95: 1561.46, 96: 1592.36, 97: 1623.27, 98: 1654.17, 99: 1685.08, 100: 1674.81,
}

export function levelCoefficient(level) {
  const lv = Math.max(1, Math.min(100, Math.round(Number(level) || 90)))
  if (LEVEL_COEFFICIENT[lv] != null) return LEVEL_COEFFICIENT[lv]
  // 数据词条只给到 95 与 100；96-99 用线性插值，UI 可覆盖。
  if (lv > 95 && lv < 100) {
    const low = LEVEL_COEFFICIENT[95]
    const high = LEVEL_COEFFICIENT[100]
    return low + (high - low) * (lv - 95) / 5
  }
  return LEVEL_COEFFICIENT[90]
}

// ── 通用工具 ────────────────────────────────────────────────────────
export function num(value, fallback = 0) {
  const n = Number(value)
  return Number.isFinite(n) ? n : fallback
}
export function clamp(value, min, max) {
  return Math.max(min, Math.min(max, num(value)))
}
export function round(value, digits = 3) {
  const factor = 10 ** digits
  return Math.round(num(value) * factor) / factor
}

const DMG_BONUS_KEYS = ['pyro', 'hydro', 'cryo', 'electro', 'anemo', 'geo', 'dendro', 'physical']
const DMG_KEY_ALIAS = {
  pyro_dmg: 'pyro', hydro_dmg: 'hydro', cryo_dmg: 'cryo', electro_dmg: 'electro',
  anemo_dmg: 'anemo', geo_dmg: 'geo', dendro_dmg: 'dendro', physical_dmg: 'physical',
  physical: 'physical',
}

function normalizeDmgBonus(input = {}) {
  const out = Object.fromEntries(DMG_BONUS_KEYS.map((key) => [key, 0]))
  for (const [rawKey, value] of Object.entries(input || {})) {
    const key = DMG_KEY_ALIAS[rawKey] || rawKey
    if (key in out) out[key] += num(value)
  }
  return out
}

/**
 * 把「面板最终值 + 可选圣遗物合计」整理成可计算的分量形式。
 * 若传入 flatAtk/atkPct 等分量则优先使用；否则把最终值拆成 base + 固定 + 百分比。
 * 这样 baseAtk 增益、百分比增益、固定值增益都能按正确顺序参与。
 */
export function normalizePanel(input = {}) {
  const level = Math.round(num(input.level, 90)) || 90
  const baseAtk = num(input.baseAtk) || num(input.base?.atk)
  const baseHp = num(input.baseHp) || num(input.base?.hp)
  const baseDef = num(input.baseDef) || num(input.base?.def)
  const finalAtk = num(input.atk)
  const finalHp = num(input.hp)
  const finalDef = num(input.def)

  const flatAtk = num(input.flatAtk)
  const flatHp = num(input.flatHp)
  const flatDef = num(input.flatDef)

  let atkPct = input.atkPct == null ? null : num(input.atkPct)
  let hpPct = input.hpPct == null ? null : num(input.hpPct)
  let defPct = input.defPct == null ? null : num(input.defPct)

  const safeBaseAtk = baseAtk > 0 ? baseAtk : finalAtk
  const safeBaseHp = baseHp > 0 ? baseHp : finalHp
  const safeBaseDef = baseDef > 0 ? baseDef : finalDef

  if (atkPct == null) {
    atkPct = safeBaseAtk > 0 && finalAtk > 0 ? (finalAtk - flatAtk) / safeBaseAtk * 100 - 100 : 0
  }
  if (hpPct == null) {
    hpPct = safeBaseHp > 0 && finalHp > 0 ? (finalHp - flatHp) / safeBaseHp * 100 - 100 : 0
  }
  if (defPct == null) {
    defPct = safeBaseDef > 0 && finalDef > 0 ? (finalDef - flatDef) / safeBaseDef * 100 - 100 : 0
  }

  const atk = safeBaseAtk * (1 + atkPct / 100) + flatAtk
  const hp = safeBaseHp * (1 + hpPct / 100) + flatHp
  const def = safeBaseDef * (1 + defPct / 100) + flatDef

  return {
    level,
    baseAtk: safeBaseAtk,
    flatAtk,
    atkPct,
    atk: finalAtk > 0 && input.atkPct == null && input.baseAtk == null ? finalAtk : atk,
    baseHp: safeBaseHp,
    flatHp,
    hpPct,
    hp: finalHp > 0 && input.hpPct == null && input.baseHp == null ? finalHp : hp,
    baseDef: safeBaseDef,
    flatDef,
    defPct,
    def: finalDef > 0 && input.defPct == null && input.baseDef == null ? finalDef : def,
    em: num(input.em ?? input.eleMas),
    critRate: num(input.critRate, BASE_CRIT_RATE),
    critDMG: num(input.critDMG, BASE_CRIT_DMG),
    er: num(input.er, BASE_ER),
    heal: num(input.heal),
    dmgBonus: normalizeDmgBonus(input.dmgBonus),
    // 面板里可能已经带上的伤害类字段（旧版套装效果兼容）
    normalDmg: num(input.normalDmg),
    chargedDmg: num(input.chargedDmg),
    plungeDmg: num(input.plungeDmg),
    skillDmg: num(input.skillDmg),
    burstDmg: num(input.burstDmg),
    amplifyBonus: num(input.amplifyBonus ?? input.reactionBonus),
    transformBonus: num(input.transformBonus ?? input.reactionBonus),
    catalyzeBonus: num(input.catalyzeBonus ?? input.reactionBonus),
    lunarDmg: num(input.lunarDmg),
    starDmg: num(input.starDmg),
    baseBoost: num(input.baseBoost),
    ascension: num(input.ascension),
  }
}

export function panelFromFinals(input = {}, artifactTotals = {}) {
  const totals = artifactTotals || {}
  return normalizePanel({
    ...input,
    flatAtk: num(input.flatAtk ?? totals.atk),
    flatHp: num(input.flatHp ?? totals.hp),
    flatDef: num(input.flatDef ?? totals.def),
    atkPct: input.atkPct != null ? input.atkPct : undefined,
    hpPct: input.hpPct != null ? input.hpPct : undefined,
    defPct: input.defPct != null ? input.defPct : undefined,
  })
}

// ── 生效范围 ────────────────────────────────────────────────────────
export function entryScope(entry) {
  return entry?.scope && typeof entry.scope === 'object' ? entry.scope : {}
}

export function scopeMatches(entry, context) {
  const scope = entryScope(entry)
  const damageTypes = Array.isArray(scope.damageTypes) ? scope.damageTypes.filter(Boolean) : []
  if (damageTypes.length && !damageTypes.includes('all') && !damageTypes.includes(context.damageType)) return false

  const families = Array.isArray(scope.families) ? scope.families.filter(Boolean) : []
  if (families.length && !families.includes('all') && !families.includes(context.family)) return false

  const elements = Array.isArray(scope.elements) ? scope.elements.filter(Boolean) : []
  if (elements.length && !elements.includes('all') && !elements.includes(context.element)) return false

  const skillTags = Array.isArray(scope.skillTags) ? scope.skillTags.filter(Boolean) : []
  if (skillTags.length && !skillTags.includes('all') && !skillTags.some((tag) => (context.skillTags || []).includes(tag))) return false

  const reactions = Array.isArray(scope.reactions) ? scope.reactions.filter(Boolean) : []
  if (reactions.length && !reactions.includes('all') && !reactions.includes(context.reaction)) return false

  return true
}

export function typeCompatibleReaction(damageTypeKey, reactionKey) {
  const type = damageTypeMeta(damageTypeKey)
  if (type.kind !== 'normal') return reactionKey === 'none'
  const reaction = reactionMeta(reactionKey)
  if (reaction.category === 'none') return true
  const elements = reaction.elements || []
  return elements.includes(type.element)
}

// ── 增益/减益汇总 ──────────────────────────────────────────────────
const EMPTY_SUMS = {
  baseAtkFlat: 0, atkFlat: 0, atkPct: 0,
  hpFlat: 0, hpPct: 0, defFlat: 0, defPct: 0,
  em: 0, critRate: 0, critDMG: 0, er: 0, heal: 0,
  dmgBonus: 0, elementalDmg: 0, physicalDmg: 0,
  elementDmg: Object.fromEntries(DMG_BONUS_KEYS.map((key) => [key, 0])),
  normalDmg: 0, chargedDmg: 0, plungeDmg: 0, skillDmg: 0, burstDmg: 0,
  amplifyBonus: 0, transformBonus: 0, catalyzeBonus: 0, aggravateBonus: 0, spreadBonus: 0, reactionBonus: 0,
  lunarDmg: 0, starDmg: 0,
  lunarElectroDmg: 0, lunarBloomDmg: 0, lunarCrystalDmg: 0, starSuperconductDmg: 0, starSwirlDmg: 0,
  baseBoost: 0, ascension: 0,
  defShred: 0, defIgnore: 0, resShred: 0,
  enemyDmgBonus: 0, enemyCritRate: 0, enemyCritDMG: 0,
}

function cloneSums() {
  return { ...EMPTY_SUMS, elementDmg: { ...EMPTY_SUMS.elementDmg } }
}

function addStatToSums(sums, key, value) {
  const n = num(value)
  if (!n) return false
  if (key === 'elementalDmg') { sums.elementalDmg += n; return true }
  if (key === 'dmgBonus') { sums.dmgBonus += n; return true }
  if (key === 'physical_dmg') { sums.elementDmg.physical += n; return true }
  if (DMG_KEY_ALIAS[key]) { sums.elementDmg[DMG_KEY_ALIAS[key]] += n; return true }
  if (key in sums && key !== 'elementDmg') { sums[key] += n; return true }
  return false
}

/**
 * 展开一条增益/减益为「属性 -> 数值」。羽毛单独由 feather 字段描述。
 * 返回的 stats 里包含条目里的每一项，供 UI 展示；计算时使用 sums。
 */
export function entryStatItems(entry) {
  const items = []
  for (const [key, value] of Object.entries(entry?.stats || {})) {
    if (!num(value)) continue
    items.push({ key, value: num(value), def: statDef(key) })
  }
  return items
}

export function featherSpec(entry) {
  if (!entry) return null
  if (entry.feather && typeof entry.feather === 'object') {
    const feather = entry.feather
    return {
      stat: feather.stat || 'atk',
      ratio: num(feather.ratio),
      flat: num(feather.flat),
      hits: Math.max(1, num(feather.hits, 1)),
      basis: feather.basis || 'panel',
      label: feather.label || '',
      sourcePanel: feather.sourcePanel || entry.sourcePanel || null,
    }
  }
  const fixed = num(entry?.stats?.flatDamage)
  if (fixed) {
    return {
      stat: 'flat', ratio: 0, flat: fixed, hits: Math.max(1, num(entry.hits, 1)),
      basis: 'fixed', label: entry.label || '羽毛', sourcePanel: entry.sourcePanel || null,
    }
  }
  return null
}

function featherValueFor(feather, stats) {
  if (!feather) return 0
  let baseValue = 0
  if (feather.basis === 'source' || feather.basis === 'owner' || feather.basis === 'package') {
    const sourcePanel = feather.sourcePanel || {}
    baseValue = num(sourcePanel[feather.stat])
  } else if (feather.basis === 'fixed') {
    baseValue = 0
  } else {
    baseValue = num(stats?.[feather.stat])
  }
  return (baseValue * num(feather.ratio) / 100 + num(feather.flat)) * Math.max(1, num(feather.hits, 1))
}

function zoneForKey(key) {
  return statDef(key).zone
}

/**
 * 汇总一组增益/减益到面板与敌方参数。
 * @param {object} panelInput 面板（最终值或分量）
 * @param {object[]} entries 增益/减益条目
 * @param {object} context { damageType, family, element, skillTags, reaction }
 */
export function applyBuffs(panelInput, entries = [], context = {}) {
  const panel = normalizePanel(panelInput)
  const sums = cloneSums()
  const contributions = []
  const skipped = []
  const feathers = []

  // 面板自带、旧版套装效果等隐式字段，也计入，但不重复列条目
  for (const [key, value] of Object.entries({
    normalDmg: panel.normalDmg, chargedDmg: panel.chargedDmg, plungeDmg: panel.plungeDmg,
    skillDmg: panel.skillDmg, burstDmg: panel.burstDmg,
    amplifyBonus: panel.amplifyBonus, transformBonus: panel.transformBonus, catalyzeBonus: panel.catalyzeBonus,
    lunarDmg: panel.lunarDmg, starDmg: panel.starDmg, baseBoost: panel.baseBoost,
    ascension: panel.ascension,
  })) {
    if (num(value)) addStatToSums(sums, key, value)
  }

  const activeEntries = (Array.isArray(entries) ? entries : []).filter((entry) => entry && entry.enabled !== false)
  for (const entry of activeEntries) {
    if (!scopeMatches(entry, context)) {
      skipped.push({
        entry,
        reason: num(entry.stats?.resShred)
          ? '主伤害的元素/范围不匹配；剧变伤害会按自己的元素与范围重新筛选'
          : '作用范围与当前伤害类型/元素/技能不符',
      })
      continue
    }
    const source = entry.source || { type: entry.kind === 'debuff' ? 'enemy' : 'manual', name: entry.kind === 'debuff' ? '敌方减益' : '手动增益' }
    const label = entry.label || entry.name || '未命名条目'
    const isDebuff = entry.kind === 'debuff' || ['defShred', 'defIgnore', 'resShred', 'enemyDmgBonus', 'enemyCritRate', 'enemyCritDMG'].includes(Object.keys(entry.stats || {})[0])

    // 羽毛 / 额外基础伤害
    const feather = featherSpec(entry)
    if (feather) {
      const value = featherValueFor(feather, panel)
      feathers.push({
        entryId: entry.id,
        source,
        ...feather,
        label: feather.label || label,
        value,
        total: value,
        panelValue: feather.basis === 'source' || feather.basis === 'owner' || feather.basis === 'package'
          ? num((feather.sourcePanel || {})[feather.stat])
          : num(panel[feather.stat]),
      })
      contributions.push({
        entryId: entry.id, label, source, key: 'feather', value,
        zone: '基础区', isDebuff: false, detail: feather,
      })
    }

    let applied = false
    for (const [key, rawValue] of Object.entries(entry.stats || {})) {
      const value = num(rawValue)
      if (!value) continue
      if (key === 'flatDamage') continue
      applied = addStatToSums(sums, key, value) || applied
      contributions.push({
        entryId: entry.id, label, source, key, value,
        zone: zoneForKey(key), isDebuff, detail: entry.detail || null,
      })
    }
    if (!applied) {
      // 没有可计算数值的条目（例如纯说明/无直伤共鸣）保留在过程里
      contributions.push({
        entryId: entry.id, label, source, key: 'note', value: 0,
        zone: '说明', isDebuff, detail: entry.note || entry.condition || '',
      })
    }
  }

  const finalDmgBonus = { ...panel.dmgBonus }
  for (const key of DMG_BONUS_KEYS) {
    finalDmgBonus[key] += num(sums.elementDmg[key])
    if (key !== 'physical') finalDmgBonus[key] += num(sums.elementalDmg)
  }

  const baseAtk = panel.baseAtk + num(sums.baseAtkFlat)
  const atk = baseAtk * (1 + (panel.atkPct + num(sums.atkPct)) / 100) + panel.flatAtk + num(sums.atkFlat)
  const hp = panel.baseHp * (1 + (panel.hpPct + num(sums.hpPct)) / 100) + panel.flatHp + num(sums.hpFlat)
  const def = panel.baseDef * (1 + (panel.defPct + num(sums.defPct)) / 100) + panel.flatDef + num(sums.defFlat)

  const stats = {
    ...panel,
    baseAtk,
    atk,
    hp,
    def,
    atkPct: panel.atkPct + sums.atkPct,
    hpPct: panel.hpPct + sums.hpPct,
    defPct: panel.defPct + sums.defPct,
    flatAtk: panel.flatAtk + sums.atkFlat,
    flatHp: panel.flatHp + sums.hpFlat,
    flatDef: panel.flatDef + sums.defFlat,
    em: panel.em + sums.em,
    critRate: panel.critRate + sums.critRate,
    critDMG: panel.critDMG + sums.critDMG,
    er: panel.er + sums.er,
    heal: panel.heal + sums.heal,
    dmgBonus: finalDmgBonus,
    genericDmgBonus: num(sums.dmgBonus),
    elementalDmg: num(sums.elementalDmg),
    skillDmgBonus: {
      normal: panel.normalDmg + sums.normalDmg,
      charged: panel.chargedDmg + sums.chargedDmg,
      plunge: panel.plungeDmg + sums.plungeDmg,
      skill: panel.skillDmg + sums.skillDmg,
      burst: panel.burstDmg + sums.burstDmg,
    },
    amplifyBonus: panel.amplifyBonus + sums.amplifyBonus + sums.reactionBonus,
    transformBonus: panel.transformBonus + sums.transformBonus + sums.reactionBonus,
    catalyzeBonus: panel.catalyzeBonus + sums.catalyzeBonus + sums.reactionBonus,
    aggravateBonus: sums.aggravateBonus,
    spreadBonus: sums.spreadBonus,
    lunarDmg: panel.lunarDmg + sums.lunarDmg,
    starDmg: panel.starDmg + sums.starDmg,
    lunarElectroDmg: sums.lunarElectroDmg,
    lunarBloomDmg: sums.lunarBloomDmg,
    lunarCrystalDmg: sums.lunarCrystalDmg,
    starSuperconductDmg: sums.starSuperconductDmg,
    starSwirlDmg: sums.starSwirlDmg,
    baseBoost: panel.baseBoost + sums.baseBoost,
    ascension: panel.ascension + sums.ascension,
    defShred: sums.defShred,
    defIgnore: sums.defIgnore,
    resShred: sums.resShred,
    enemyDmgBonus: sums.enemyDmgBonus,
    enemyCritRate: sums.enemyCritRate,
    enemyCritDMG: sums.enemyCritDMG,
  }

  // 羽毛依赖最终面板，汇总完再重算一次（上面用原始面板算过值，这里覆盖）
  for (const feather of feathers) {
    const value = featherValueFor(feather, stats)
    feather.value = value
    feather.total = value
    feather.panelValue = feather.basis === 'source' || feather.basis === 'owner' || feather.basis === 'package'
      ? num((feather.sourcePanel || {})[feather.stat])
      : num(stats[feather.stat])
    const contribution = contributions.find((item) => item.entryId === feather.entryId && item.key === 'feather')
    if (contribution) contribution.value = value
  }

  return {
    panel,
    stats,
    sums,
    contributions,
    skipped,
    feathers,
  }
}

// ── 乘区 ────────────────────────────────────────────────────────────
export function defenseMultiplier(charLevel, enemyLevel, defShred = 0, defIgnore = 0) {
  const level = Math.max(1, num(charLevel, 90))
  const enemy = Math.max(1, num(enemyLevel, 90))
  const shred = clamp(defShred, 0, 90) / 100
  const ignore = clamp(defIgnore, 0, 100) / 100
  const denominator = (level + 100) + (enemy + 100) * (1 - shred) * (1 - ignore)
  return denominator > 0 ? (level + 100) / denominator : 0
}

export function resistanceMultiplier(resistance = 0) {
  const res = num(resistance)
  if (res < 0) return 1 - res / 200
  if (res <= 75) return 1 - res / 100
  return 1 / (1 + res / 100 * 4)
}

export function amplifyMultiplier(reactionKey, em = 0, bonus = 0) {
  const reaction = reactionMeta(reactionKey)
  if (reaction.category !== 'amplify') return 1
  const emBonus = 2.78 * num(em) / (num(em) + 1400)
  return reaction.base * (1 + emBonus + num(bonus) / 100)
}

export function transformBase(reactionKey, level = 90, em = 0, bonus = 0, coefficientOverride = null) {
  const reaction = reactionMeta(reactionKey)
  if (reaction.category !== 'transform') return 0
  const emBonus = 16 * num(em) / (num(em) + 2000)
  const levelCoef = coefficientOverride != null ? num(coefficientOverride) : levelCoefficient(level)
  return reaction.base * levelCoef * (1 + emBonus + num(bonus) / 100)
}

export function catalyzeFlat(reactionKey, level = 90, em = 0, bonus = 0, coefficientOverride = null) {
  const reaction = reactionMeta(reactionKey)
  if (reaction.category !== 'catalyze') return 0
  const emBonus = 5 * num(em) / (num(em) + 1200)
  const levelCoef = coefficientOverride != null ? num(coefficientOverride) : levelCoefficient(level)
  return levelCoef * reaction.base * (1 + emBonus + num(bonus) / 100)
}

// ── 技能倍率解析 ────────────────────────────────────────────────────
const SCALE_WORDS = [
  [/生命值(?:上限)?/, 'hp'],
  [/防御力/, 'def'],
  [/元素精通/, 'em'],
  [/攻击力/, 'atk'],
]
const SCALE_LABELS = { atk: '攻击力', hp: '生命值', def: '防御力', em: '元素精通' }

export function scaleLabel(scale) {
  return SCALE_LABELS[scale] || scale
}

/**
 * 解析一行倍率为「按属性分组的项」。
 * 支持：
 *   800.6%
 *   103.2%攻击力+206.4%元素精通  → 两个项
 *   33.3%+35.2%                  → 同属性合计 68.5%，2 段
 *   8.77%生命值上限*3            → 26.31%，3 段
 *   130.8%/163.4%                → 两个变体
 * 倍率使用「合计值」：base = 面板属性 × multiplier / 100；
 * hits 仅用于羽毛默认段数与展示，不重复乘入 base。
 */
export function parseSkillTerms(rawInput) {
  const text = String(rawInput ?? '').trim()
  if (!text) return { variants: [], terms: [], hits: 1, raw: '' }
  const variants = text.split('/').map((rawVariant) => {
    const variant = String(rawVariant || '').trim()
    if (!variant) return null
    const statWords = SCALE_WORDS.filter(([re]) => re.test(variant)).map(([, key]) => key)
    const defaultScale = statWords.length === 1 ? statWords[0] : 'atk'
    const groups = new Map()
    const pieces = variant.split('+')
    for (const piece of pieces) {
      const percent = piece.match(/(\d+(?:\.\d+)?)\s*%/)
      if (!percent) continue
      const scaleWord = SCALE_WORDS.find(([re]) => re.test(piece))
      const scale = scaleWord ? scaleWord[1] : defaultScale
      const times = piece.match(/\*\s*(\d+)/)
      const count = times ? Math.max(1, Number(times[1]) || 1) : 1
      const current = groups.get(scale) || { stat: scale, multiplier: 0, hits: 0 }
      current.multiplier += Number(percent[1]) * count
      current.hits += count
      groups.set(scale, current)
    }
    const terms = [...groups.values()].filter((term) => term.multiplier > 0)
    if (!terms.length) return null
    return {
      raw: variant,
      terms,
      hits: Math.max(...terms.map((term) => term.hits || 1)),
      multiplier: terms.reduce((sum, term) => sum + term.multiplier, 0),
      scales: [...new Set(terms.map((term) => term.stat))],
    }
  }).filter(Boolean)
  const first = variants[0] || { terms: [], hits: 1, raw: '' }
  return { variants, terms: first.terms, hits: first.hits, raw: first.raw }
}

// ── 主体计算 ────────────────────────────────────────────────────────
function normalizeTerms(config = {}) {
  const skill = config.skill || {}
  const terms = Array.isArray(skill.terms) && skill.terms.length
    ? skill.terms
    : [{
        stat: skill.scalingStat || 'atk',
        multiplier: num(skill.multiplier),
        hits: Math.max(1, num(skill.hits, 1)),
      }]
  return terms
    .map((term) => ({
      stat: term.scale || term.stat || 'atk',
      multiplier: num(term.multiplier ?? term.value),
      hits: Math.max(1, num(term.hits, 1)),
    }))
    .filter((term) => term.multiplier !== 0)
}

function skillTagBonus(stats, tags = []) {
  const set = new Set(tags)
  let value = 0
  if (set.has('normal')) value += num(stats.skillDmgBonus?.normal)
  if (set.has('charged')) value += num(stats.skillDmgBonus?.charged)
  if (set.has('plunge')) value += num(stats.skillDmgBonus?.plunge)
  if (set.has('skill')) value += num(stats.skillDmgBonus?.skill)
  if (set.has('burst')) value += num(stats.skillDmgBonus?.burst)
  return value
}

function resonanceEntries(resonanceKeys = []) {
  const keys = Array.isArray(resonanceKeys) ? resonanceKeys.filter((key) => RESONANCES[key]).slice(0, 2) : []
  return keys.map((key) => {
    const resonance = RESONANCES[key]
    return {
      id: `resonance:${key}`,
      kind: 'buff',
      label: `${resonance.label}（${resonance.note}）`,
      note: resonance.note,
      enabled: true,
      stats: { ...(resonance.stats || {}) },
      scope: resonance.scope || {},
      source: { type: 'resonance', name: '元素共鸣', tag: resonance.label, image: '' },
      resonanceKey: key,
    }
  })
}

function exclusiveBonusFor(stats, damageType) {
  const meta = damageTypeMeta(damageType)
  if (meta.kind === 'lunar') {
    let value = num(stats.lunarDmg)
    if (meta.key === 'lunarElectro') value += num(stats.lunarElectroDmg)
    if (meta.key === 'lunarBloom') value += num(stats.lunarBloomDmg)
    if (meta.key === 'lunarCrystal') value += num(stats.lunarCrystalDmg)
    return value
  }
  if (meta.kind === 'star') {
    let value = num(stats.starDmg)
    if (meta.key === 'starSuperconduct') value += num(stats.starSuperconductDmg)
    if (meta.key === 'starSwirl') value += num(stats.starSwirlDmg)
    return value
  }
  return 0
}

/**
 * 计算一次伤害。
 * @param {object} panelInput 当前面板（最终值或分量）
 * @param {object} config {
 *   damageType, reaction, resistanceElement, skill: { terms, tags, hits, coefficient, name },
 *   enemy: { level, resistance }, resonance: [], buffs: [], options: {}
 * }
 * @returns 完整乘区与过程
 */
export function computeCombat(panelInput, config = {}) {
  const damageType = damageTypeMeta(config.damageType)
  const reaction = reactionMeta(config.reaction)
  const reactionKey = reaction.key
  const isNormal = damageType.kind === 'normal'
  const element = config.resistanceElement || damageType.element || 'physical'
  const skill = config.skill || {}
  const skillTags = Array.isArray(skill.tags) ? skill.tags : []
  const enemy = {
    level: Math.max(1, num(config.enemy?.level, 90)),
    resistance: num(config.enemy?.resistance, 10),
  }
  const options = config.options || {}
  const warnings = []

  if (!isNormal && reactionKey !== 'none') {
    warnings.push('月曜/星烁直伤本身是反应伤害，不再叠加常规元素反应；已按无反应计算。')
  }
  if (isNormal && reactionKey !== 'none' && !typeCompatibleReaction(damageType.key, reactionKey)) {
    warnings.push(`${reaction.label} 与 ${damageType.label} 的元素不匹配，结果仅供对照。`)
  }

  const context = {
    damageType: damageType.key,
    family: damageType.family || 'normal',
    kind: damageType.kind,
    element,
    skillTags,
    reaction: reactionKey,
  }

  const entries = [...resonanceEntries(config.resonance), ...(Array.isArray(config.buffs) ? config.buffs : [])]
  if (entries.length > 0 && (config.resonance || []).length > 2) warnings.push('元素共鸣最多选择 2 个，多余的已忽略。')
  const applied = applyBuffs(panelInput, entries, context)
  const stats = applied.stats

  // 共鸣的减抗条目需要按元素生效；applyBuffs 已按 scope 过滤
  const terms = normalizeTerms(config)
  if (!terms.length) warnings.push('没有有效的技能倍率项。')

  const coefficient = damageType.kind === 'normal'
    ? 1
    : (damageType.coefficientEditable && skill.coefficient != null
      ? num(skill.coefficient, damageType.coefficientDefault || 1)
      : (damageType.coefficient ?? damageType.coefficientDefault ?? 1))

  const featherItems = applied.feathers || []
  const featherTotal = featherItems.reduce((sum, item) => sum + num(item.value), 0)

  // 等级系数允许玩家覆盖（数据词条里不同等级段存在跳变）
  const levelCoef = options.levelCoefficient != null
    ? num(options.levelCoefficient, levelCoefficient(stats.level))
    : levelCoefficient(stats.level)

  const termDetails = terms.map((term) => ({
    ...term,
    statValue: num(stats[term.stat]),
    termBase: num(stats[term.stat]) * term.multiplier / 100,
    label: `${scaleLabel(term.stat)} × ${round(term.multiplier, 4)}%`,
  }))
  const termTotal = termDetails.reduce((sum, term) => sum + term.termBase, 0)

  // 激化：固定值加到基础区
  let catalyze = null
  if (isNormal && reaction.category === 'catalyze') {
    const specificBonus = reaction.key === 'aggravate' ? num(stats.aggravateBonus) : num(stats.spreadBonus)
    const flat = catalyzeFlat(reaction.key, stats.level, stats.em, num(stats.catalyzeBonus) + specificBonus, levelCoef)
    const triggers = Math.max(0, num(options.catalyzeTriggers, 1))
    catalyze = {
      reaction: reaction.key,
      label: reaction.label,
      reactionBase: reaction.base,
      flat,
      triggers,
      total: flat * triggers,
      em: stats.em,
      emBonus: 5 * stats.em / (stats.em + 1200),
      bonus: num(stats.catalyzeBonus) + specificBonus,
      levelCoefficient: levelCoef,
    }
  }

  // 增幅：主伤害乘区
  let amplify = null
  if (isNormal && reaction.category === 'amplify') {
    const emBonus = 2.78 * stats.em / (stats.em + 1400)
    amplify = {
      reaction: reaction.key,
      label: reaction.label,
      base: reaction.base,
      em: stats.em,
      emBonus,
      bonus: num(stats.amplifyBonus),
      multiplier: reaction.base * (1 + emBonus + num(stats.amplifyBonus) / 100),
    }
  }

  // 剧变：独立一条伤害
  let transform = null
  if (isNormal && reaction.category === 'transform') {
    const transformElement = config.reactionElement || reaction.element || element
    const emBonus = 16 * stats.em / (stats.em + 2000)
    const base = transformBase(reaction.key, stats.level, stats.em, stats.transformBonus, levelCoef)
    const triggers = Math.max(0, num(options.transformativeTriggers, 1))
    transform = {
      reaction: reaction.key,
      label: reaction.label,
      reactionBase: reaction.base,
      element: transformElement,
      base,
      em: stats.em,
      emBonus,
      bonus: num(stats.transformBonus),
      levelCoefficient: levelCoef,
      triggers,
      total: base * triggers,
    }
  }

  // 抗性
  const resShredFor = (targetElement) => {
    // 已按 context.element 过滤的条目里，resShred 的 scope.elements 会与当前 element 匹配；
    // 若剧变反应元素与主伤害元素不同，这里需要按该元素重新筛选一次。
    let value = num(applied.sums.resShred)
    if (targetElement && targetElement !== element) {
      const targetContext = { ...context, element: targetElement }
      value = 0
      for (const entry of entries) {
        if (!entry || entry.enabled === false) continue
        if (!num(entry.stats?.resShred)) continue
        if (!scopeMatches(entry, targetContext)) continue
        value += num(entry.stats.resShred)
      }
    }
    return value
  }
  const resistanceOf = (targetElement) => {
    const shred = resShredFor(targetElement)
    const raw = enemy.resistance - shred
    return { element: targetElement, base: enemy.resistance, shred, raw, multiplier: resistanceMultiplier(raw) }
  }

  const defShred = clamp(stats.defShred, 0, 90)
  const defIgnore = clamp(stats.defIgnore, 0, 100)
  if (num(stats.defShred) > 90) warnings.push('防御力降低超过 90%，已按 90% 封顶。')
  if (num(stats.defIgnore) > 100) warnings.push('无视防御超过 100%，已按 100% 封顶。')

  const critRate = clamp(stats.critRate + stats.enemyCritRate, 0, 100)
  const critDMG = Math.max(0, stats.critDMG + stats.enemyCritDMG)
  const critExpected = 1 + critRate / 100 * critDMG / 100
  const critHit = 1 + critDMG / 100
  const crit = { rate: critRate, damage: critDMG, expected: critExpected, hit: critHit, nonCrit: 1 }

  const ascensionMultiplier = 1 + num(stats.ascension) / 100
  const mainResistance = resistanceOf(element)
  const defense = isNormal
    ? { applies: true, multiplier: defenseMultiplier(stats.level, enemy.level, defShred, defIgnore), defShred, defIgnore }
    : { applies: false, multiplier: 1, defShred: 0, defIgnore: 0, note: '月曜/星烁直伤无视防御' }

  let base = 0
  let dmg = null
  let emZone = null
  let baseBoostZone = 1
  let mainNonCrit = 0
  let mainCrit = 0
  let mainExpected = 0

  if (isNormal) {
    base = termTotal + featherTotal + (catalyze?.total || 0)
    const panelDmg = num(stats.dmgBonus[element])
    const genericDmg = num(stats.genericDmgBonus)
    const skillDmg = skillTagBonus(stats, skillTags)
    const enemyDmg = num(stats.enemyDmgBonus)
    const totalDmgBonus = panelDmg + genericDmg + skillDmg + enemyDmg
    const dmgMultiplier = 1 + totalDmgBonus / 100
    const reactionMultiplier = amplify?.multiplier || 1
    const nonCrit = base * dmgMultiplier * reactionMultiplier * defense.multiplier * mainResistance.multiplier
    mainNonCrit = nonCrit
    mainCrit = nonCrit * critHit
    mainExpected = nonCrit * critExpected
    dmg = {
      panel: panelDmg,
      generic: genericDmg,
      skill: skillDmg,
      enemy: enemyDmg,
      percent: totalDmgBonus,
      multiplier: dmgMultiplier,
      items: applied.contributions.filter((item) => ['增伤', '增伤（敌方）'].includes(item.zone)),
    }
  } else {
    emZone = 1 + 6 * stats.em / (stats.em + 2000) + exclusiveBonusFor(stats, damageType.key) / 100
    baseBoostZone = 1 + num(stats.baseBoost) / 100
    const termParts = termDetails.map((term) => ({
      ...term,
      lunarBase: coefficient * term.statValue * term.multiplier / 100 * baseBoostZone * emZone,
    }))
    const directBase = termParts.reduce((sum, term) => sum + term.lunarBase, 0)
    base = directBase + featherTotal
    const nonCrit = base * mainResistance.multiplier
    mainNonCrit = nonCrit
    mainCrit = nonCrit * critHit
    mainExpected = nonCrit * critExpected
    dmg = {
      panel: 0, generic: 0, skill: 0, enemy: 0, percent: 0, multiplier: 1,
      items: applied.contributions.filter((item) => item.zone === '月/星基础'),
      directBase,
      termParts,
      coefficient,
      emZone,
      baseBoostZone,
      exclusiveBonus: exclusiveBonusFor(stats, damageType.key),
      note: '月曜/星烁直伤不吃常规增伤，专属加成与精通已包含在基础区。',
    }
  }

  // 剧变伤害：只乘抗性，不乘防御/增伤/双暴
  if (transform) {
    const transformResistance = resistanceOf(transform.element)
    const damage = transform.base * transformResistance.multiplier * transform.triggers
    transform = { ...transform, resistance: transformResistance, damage }
  }

  const transformDamage = transform?.damage || 0
  const totalNonCrit = (mainNonCrit + transformDamage) * ascensionMultiplier
  const totalCrit = (mainCrit + transformDamage) * ascensionMultiplier
  const totalExpected = (mainExpected + transformDamage) * ascensionMultiplier

  const ascensionItems = applied.contributions.filter((item) => item.zone === '擢升')

  return {
    damageType: damageType.key,
    damageTypeMeta: damageType,
    reaction: reactionKey,
    reactionMeta: reaction,
    element,
    level: stats.level,
    enemy,
    coefficient,
    skill: { ...skill, tags: skillTags, terms },
    stats,
    panel: applied.panel,
    sums: applied.sums,
    contributions: applied.contributions,
    skipped: applied.skipped,
    feathers: featherItems,
    termDetails: isNormal ? termDetails : (dmg.termParts || []),
    termTotal,
    featherTotal,
    catalyze,
    amplify,
    transform,
    base: { value: base, termTotal, featherTotal, catalyze: catalyze?.total || 0, baseBoostZone, note: isNormal ? '' : '基础区已含系数、基础增福与精通/专属增伤' },
    dmg,
    defense,
    resistance: mainResistance,
    crit,
    ascension: { percent: num(stats.ascension), multiplier: ascensionMultiplier, items: ascensionItems },
    mainDamage: { nonCrit: mainNonCrit, crit: mainCrit, expected: mainExpected },
    transformativeDamage: transform ? { nonCrit: transform.damage, crit: transform.damage, expected: transform.damage } : null,
    total: { nonCrit: totalNonCrit, crit: totalCrit, expected: totalExpected },
    warnings,
    applied,
  }
}

// ── 边际收益（配装权重） ────────────────────────────────────────────
export const AVG_ROLL = {
  atkPct: 5, atkFlat: 16.5, hpPct: 5, hpFlat: 254, defPct: 6.2, defFlat: 19.7,
  em: 20, critRate: 3.3, critDMG: 6.6, er: 5.5,
}

// 圣遗物副词条合计键 → 面板分量键；反向用于把面板还原成零词条基线。
const SUBSTAT_TOTAL_TO_PANEL = {
  hp: 'flatHp', hp_: 'hpPct', atk: 'flatAtk', atk_: 'atkPct',
  def: 'flatDef', def_: 'defPct', eleMas: 'em',
  critRate_: 'critRate', critDMG_: 'critDMG', enerRech_: 'er',
}
const PANEL_KEY_TO_SUBSTAT_TOTAL = Object.fromEntries(
  Object.entries(SUBSTAT_TOTAL_TO_PANEL).map(([totalKey, panelKey]) => [panelKey, totalKey]),
)

function recomputePanelFinals(panel) {
  panel.atk = num(panel.baseAtk) * (1 + num(panel.atkPct) / 100) + num(panel.flatAtk)
  panel.hp = num(panel.baseHp) * (1 + num(panel.hpPct) / 100) + num(panel.flatHp)
  panel.def = num(panel.baseDef) * (1 + num(panel.defPct) / 100) + num(panel.flatDef)
  return panel
}

/**
 * 从面板中扣除圣遗物副词条合计，得到「零词条」基线。
 * 主词条、套装、角色/武器面板与增益都保留，只去掉副词条的贡献。
 */
export function panelWithoutSubstats(panelInput, totals = {}) {
  const panel = normalizePanel(panelInput)
  for (const [totalKey, panelKey] of Object.entries(SUBSTAT_TOTAL_TO_PANEL)) {
    const value = num(totals[totalKey])
    if (value) panel[panelKey] = Math.max(0, num(panel[panelKey]) - value)
  }
  return recomputePanelFinals(panel)
}

/** 往面板加一条 5★ 平均档位副词条。 */
export function addSubstatRoll(panelInput, key, roll = AVG_ROLL[key]) {
  const panel = { ...panelInput, dmgBonus: { ...(panelInput.dmgBonus || {}) } }
  if (key === 'atkPct') panel.atkPct += roll
  else if (key === 'atkFlat') panel.flatAtk += roll
  else if (key === 'hpPct') panel.hpPct += roll
  else if (key === 'hpFlat') panel.flatHp += roll
  else if (key === 'defPct') panel.defPct += roll
  else if (key === 'defFlat') panel.flatDef += roll
  else if (key === 'em') panel.em += roll
  else if (key === 'critRate') panel.critRate += roll
  else if (key === 'critDMG') panel.critDMG += roll
  else if (key === 'er') panel.er += roll
  return recomputePanelFinals(panel)
}

/** 每一条有效副词条的局部边际期望收益：以当前面板为基准 +1 条。 */
export function marginalCombatGains(panelInput, config = {}) {
  const panel = normalizePanel(panelInput)
  const base = computeCombat(panel, config).total.expected
  const rows = []
  for (const [key, roll] of Object.entries(AVG_ROLL)) {
    const value = computeCombat(addSubstatRoll(panel, key, roll), config).total.expected
    rows.push({ key, roll, gain: value - base, gainPct: base ? (value - base) / base * 100 : 0 })
  }
  const max = Math.max(1e-9, ...rows.map((row) => Math.max(0, row.gain)))
  return rows
    .map((row) => ({ ...row, weight: clamp(Math.max(0, row.gain) / max, 0, 1) }))
    .sort((a, b) => b.gain - a.gain)
}

function makeRng(seed = 1) {
  let state = seed >>> 0
  return () => {
    state = (state + 0x6D2B79F5) | 0
    let t = Math.imul(state ^ (state >>> 15), 1 | state)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/**
 * 整体成长性权重（从零开始平均）。
 *
 * 与「当前面板 +1 条」的局部边际不同，这组权重回答的是：
 * 从零词条基线开始，把当前/配装圣遗物实际拥有的副词条逐条加回去，
 * 每条词条在整个成长过程中的平均期望伤害贡献是多少。
 *
 * 做法：
 *   1. 用 panelWithoutSubstats 还原零词条基线；
 *   2. 按实际副词条合计 / 5★ 平均档位估算各词条数量；
 *   3. 多次随机排列这些词条，逐条加回并记录本次加入的伤害增量；
 *   4. 按词条类型取平均，再除以最大平均值归一化到 0~1。
 *
 * 因此当前面板是否已经暴击率饱和，不会让这个词条的整体权重直接归零；
 * 饱和只会压低它靠后几次加入的边际，平均值仍保留前半段成长的价值。
 */
export function holisticCombatGains(panelInput, config = {}, options = {}) {
  const panel = normalizePanel(panelInput)
  const totals = options.substatTotals || {}
  const baseline = panelWithoutSubstats(panel, totals)
  const baselineDamage = computeCombat(baseline, config).total.expected
  const keys = Array.isArray(options.keys) && options.keys.length
    ? options.keys.filter((key) => key in AVG_ROLL)
    : Object.keys(AVG_ROLL)
  const counts = Object.fromEntries(keys.map((key) => {
    const total = num(totals[PANEL_KEY_TO_SUBSTAT_TOTAL[key]])
    return [key, total > 0 ? Math.max(1, Math.round(total / AVG_ROLL[key])) : 0]
  }))
  const rolls = []
  for (const key of keys) for (let i = 0; i < counts[key]; i++) rolls.push(key)
  const samples = Math.max(1, Math.min(128, Math.round(options.samples || 48)))
  const gains = Object.fromEntries(keys.map((key) => [key, 0]))
  const hits = Object.fromEntries(keys.map((key) => [key, 0]))
  const rng = makeRng(options.seed ?? 0x5eed)
  if (rolls.length) {
    for (let sample = 0; sample < samples; sample++) {
      const order = rolls.slice()
      for (let i = order.length - 1; i > 0; i--) {
        const j = Math.floor(rng() * (i + 1))
        const swap = order[i]
        order[i] = order[j]
        order[j] = swap
      }
      let current = baseline
      let currentDamage = baselineDamage
      for (const key of order) {
        const next = addSubstatRoll(current, key, AVG_ROLL[key])
        const nextDamage = computeCombat(next, config).total.expected
        gains[key] += nextDamage - currentDamage
        hits[key] += 1
        current = next
        currentDamage = nextDamage
      }
    }
  }
  // 没有实际副词条的词条：用「从零基线 + 第一条」兜底，避免权重表缺项。
  for (const key of keys) {
    if (hits[key]) continue
    const next = addSubstatRoll(baseline, key, AVG_ROLL[key])
    gains[key] = computeCombat(next, config).total.expected - baselineDamage
    hits[key] = 1
  }
  const rows = keys.map((key) => {
    const gain = hits[key] ? gains[key] / hits[key] : 0
    return {
      key,
      roll: AVG_ROLL[key],
      gain,
      gainPct: baselineDamage ? gain / baselineDamage * 100 : 0,
      rolls: counts[key],
      estimated: counts[key] === 0,
    }
  })
  const max = Math.max(1e-9, ...rows.map((row) => Math.max(0, row.gain)))
  return rows
    .map((row) => ({ ...row, weight: clamp(Math.max(0, row.gain) / max, 0, 1) }))
    .sort((a, b) => b.gain - a.gain)
}

// ── 展示辅助 ────────────────────────────────────────────────────────
const NO_PLUS_KEYS = new Set(['defShred', 'resShred', 'defIgnore', 'enemyDmgBonus', 'enemyCritRate', 'enemyCritDMG'])

export function formatStatValue(key, value) {
  const def = statDef(key)
  const n = round(num(value), 2)
  const signed = NO_PLUS_KEYS.has(key) ? `${n}` : `${n >= 0 ? '+' : ''}${n}`
  return `${def.label} ${signed}${def.unit === 'percent' ? '%' : ''}`
}

export function summarizeEntry(entry) {
  const parts = []
  for (const item of entryStatItems(entry)) {
    parts.push(`${formatStatValue(item.key, item.value)}`)
  }
  const feather = featherSpec(entry)
  if (feather) {
    const basisLabel = feather.basis === 'source' || feather.basis === 'owner' || feather.basis === 'package'
      ? '来源提供者面板'
      : feather.basis === 'fixed' ? '固定值' : '当前分析角色面板'
    parts.push(`羽毛：${basisLabel}${feather.stat === 'flat' ? '' : ` ${scaleLabel(feather.stat)}`} × ${feather.ratio}%${feather.flat ? ` + ${feather.flat}` : ''}${feather.hits > 1 ? ` × ${feather.hits}段` : ''}`)
  }
  return parts.join('，') || entry.note || entry.condition || '无数值'
}

export function scopeSummary(scope = {}) {
  const parts = []
  if (scope.damageTypes?.length) parts.push(scope.damageTypes.map((key) => damageTypeMeta(key).short || key).join('/'))
  if (scope.families?.length) parts.push(scope.families.map((key) => key === 'lunar' ? '月曜' : key === 'star' ? '星烁' : key).join('/'))
  if (scope.elements?.length) parts.push(scope.elements.map((key) => ELEMENT_LABELS[key] || key).join('/'))
  if (scope.skillTags?.length) parts.push(scope.skillTags.map((key) => ({ normal: '普攻', charged: '重击', plunge: '下落', skill: '战技', burst: '爆发' }[key] || key)).join('/'))
  if (scope.reactions?.length) parts.push(scope.reactions.map((key) => reactionMeta(key).short || key).join('/'))
  return parts.length ? parts.join(' · ') : '全部'
}
