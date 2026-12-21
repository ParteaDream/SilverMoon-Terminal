/**
 * 世界树 · 实战伤害分析（纯函数，不碰 React / 数据库）
 *
 * 目标：把「面板 + 技能倍率 + 队伍增益 + 敌人参数」量化成期望伤害，
 * 并给出每个有效副词条的边际收益，作为圣遗物评分权重的"成长性"参考。
 *
 * 约定：
 *   - 所有百分比统一用「百分数」表示（15.5 表示 +15.5%），不是 0.155；
 *   - 面板来自米游社当前角色详情；换装推荐只做「词条差值 + 套装差值」，
 *     保留武器/角色突破/武器被动等当前面板的既有部分；
 *   - 双暴收益按期望计算：1 + min(暴击率,100%) × 暴击伤害；
 *   - 队伍增益是结构化对象，每条可单独开关，无法自动识别的角色可手填。
 */

import { apiArtifactTotals, goodArtifactTotals } from './characterPanel.mjs'
import { mainStatNumber } from './artifactStats.mjs'

export const ELEMENTS = ['pyro', 'hydro', 'cryo', 'electro', 'anemo', 'geo', 'dendro', 'physical']
export const ELEMENT_LABEL = {
  pyro: '火', hydro: '水', cryo: '冰', electro: '雷', anemo: '风', geo: '岩', dendro: '草', physical: '物理',
}
export const ELEMENT_BY_NAME = {
  Pyro: 'pyro', Hydro: 'hydro', Cryo: 'cryo', Electro: 'electro', Anemo: 'anemo', Geo: 'geo', Dendro: 'dendro',
  火: 'pyro', 水: 'hydro', 冰: 'cryo', 雷: 'electro', 风: 'anemo', 岩: 'geo', 草: 'dendro',
}

export const BASE_CRIT_RATE = 5
export const BASE_CRIT_DMG = 50

/** 5★ 一次强化的平均值（不给成长性一个虚高权重：取四档中值，实际极品会更高）。 */
export const AVG_ROLL = {
  atk: 16.5, atk_: 5.0, hp: 254, hp_: 5.0, def: 19.7, def_: 6.2,
  eleMas: 20, critRate_: 3.3, critDMG_: 6.6, enerRech_: 5.5,
}

const STAT_KEY_ALIASES = {
  hp: 'hp', hp_: 'hp_', atk: 'atk', atk_: 'atk_', def: 'def', def_: 'def_',
  eleMas: 'eleMas', critRate_: 'critRate_', critDMG_: 'critDMG_',
  enerRech_: 'enerRech_', heal_: 'heal_', physical_dmg_: 'physical_dmg_',
  pyro_dmg_: 'pyro_dmg_', hydro_dmg_: 'hydro_dmg_', cryo_dmg_: 'cryo_dmg_',
  electro_dmg_: 'electro_dmg_', anemo_dmg_: 'anemo_dmg_', geo_dmg_: 'geo_dmg_', dendro_dmg_: 'dendro_dmg_',
  physical_: 'physical_dmg_',
}

export function normalizeKey(value) {
  return String(value ?? '').toLowerCase().replace(/[^a-z0-9\u4e00-\u9fa5_]/g, '')
}

export function parseNumber(value) {
  if (typeof value === 'number') return Number.isFinite(value) ? value : 0
  const text = String(value ?? '').replace(/,/g, '').trim()
  const match = text.match(/-?\d+(?:\.\d+)?/)
  return match ? Number(match[0]) : 0
}

export function clampPercent(value) {
  const n = Number(value) || 0
  return Math.max(0, Math.min(100, n))
}

export function elementKey(value) {
  return ELEMENT_BY_NAME[value] || String(value || '').toLowerCase()
}

export function emptyPanel(level = 90) {
  return {
    level,
    baseHp: 0, baseAtk: 0, baseDef: 0,
    hp: 0, atk: 0, def: 0,
    em: 0, critRate: BASE_CRIT_RATE, critDMG: BASE_CRIT_DMG, er: 100, heal: 0,
    dmgBonus: Object.fromEntries(ELEMENTS.map((key) => [key, 0])),
    normalDmg: 0, chargedDmg: 0, skillDmg: 0, burstDmg: 0, plungeDmg: 0,
    reactionBonus: 0,
  }
}

function propPanelMap(charDetail) {
  const map = new Map()
  for (const prop of charDetail?.selected_properties || []) {
    map.set(Number(prop.property_type), prop)
  }
  return map
}

const ELEM_PROP_TYPE = {
  pyro: 40, electro: 41, hydro: 42, dendro: 43, anemo: 44, geo: 45, cryo: 46,
}

function propFinal(map, type) {
  return parseNumber(map.get(type)?.final)
}

function propBase(map, type) {
  return parseNumber(map.get(type)?.base)
}

/** 米游社角色详情 → 数值面板（当前实战面板）。 */
export function panelFromApi(charDetail, element = 'pyro') {
  const panel = emptyPanel(Number(charDetail?.base?.level) || 90)
  if (!charDetail) return panel
  const map = propPanelMap(charDetail)
  panel.hp = propFinal(map, 2000)
  panel.atk = propFinal(map, 2001)
  panel.def = propFinal(map, 2002)
  panel.baseHp = propBase(map, 2000) || panel.hp
  panel.baseAtk = propBase(map, 2001) || panel.atk
  panel.baseDef = propBase(map, 2002) || panel.def
  panel.em = propFinal(map, 28)
  panel.critRate = propFinal(map, 20) || BASE_CRIT_RATE
  panel.critDMG = propFinal(map, 22) || BASE_CRIT_DMG
  panel.er = propFinal(map, 23) || 100
  panel.heal = propFinal(map, 26)
  panel.dmgBonus.physical = propFinal(map, 30)
  for (const [key, type] of Object.entries(ELEM_PROP_TYPE)) panel.dmgBonus[key] = propFinal(map, type)
  panel.element = element
  return panel
}

/** 把 GOOD/API 圣遗物合计换算成「词条差值」。 */
export function totalsToDelta(totals = {}) {
  const out = {
    hpFlat: 0, hpPct: 0, atkFlat: 0, atkPct: 0, defFlat: 0, defPct: 0,
    em: 0, critRate: 0, critDMG: 0, er: 0, heal: 0, dmgBonus: {}, reactionBonus: 0,
  }
  for (const [rawKey, value] of Object.entries(totals || {})) {
    const key = STAT_KEY_ALIASES[rawKey] || rawKey
    const n = Number(value) || 0
    if (key === 'hp') out.hpFlat += n
    else if (key === 'hp_') out.hpPct += n
    else if (key === 'atk') out.atkFlat += n
    else if (key === 'atk_') out.atkPct += n
    else if (key === 'def') out.defFlat += n
    else if (key === 'def_') out.defPct += n
    else if (key === 'eleMas') out.em += n
    else if (key === 'critRate_') out.critRate += n
    else if (key === 'critDMG_') out.critDMG += n
    else if (key === 'enerRech_') out.er += n
    else if (key === 'heal_') out.heal += n
    else if (key === 'physical_dmg_' || key === 'physical_') out.dmgBonus.physical = (out.dmgBonus.physical || 0) + n
    else if (key.endsWith('_dmg_')) out.dmgBonus[key.slice(0, -5)] = (out.dmgBonus[key.slice(0, -5)] || 0) + n
  }
  return out
}

function mergeDelta(a, b) {
  const out = { ...a, dmgBonus: { ...(a.dmgBonus || {}) } }
  for (const [key, value] of Object.entries(b || {})) {
    if (key === 'dmgBonus') {
      for (const [elem, amount] of Object.entries(value || {})) out.dmgBonus[elem] = (out.dmgBonus[elem] || 0) + Number(amount || 0)
    } else {
      out[key] = (out[key] || 0) + Number(value || 0)
    }
  }
  return out
}

/** 应用一组词条差值到面板（百分比按角色基础值放大）。 */
export function applyStatDelta(panel, delta = {}) {
  const baseHp = Number(panel.baseHp) || Number(panel.hp) || 0
  let baseAtk = Number(panel.baseAtk) || Number(panel.atk) || 0
  const baseDef = Number(panel.baseDef) || Number(panel.def) || 0
  // 基础攻击力是白值：先增加 baseAtk，再让已有的攻击力%按新的白值放大。
  // 当前面板没有单独保存攻击力%合计，这里用 atk/baseAtk 近似；普通 atkFlat 不吃这个比例。
  const baseAtkFlat = Number(delta.baseAtkFlat || 0)
  if (baseAtkFlat) {
    const atkRatio = baseAtk > 0 ? Math.max(1, Number(panel.atk || 0) / baseAtk) : 1
    panel.atk += baseAtkFlat * atkRatio
    baseAtk += baseAtkFlat
    panel.baseAtk = baseAtk
  }
  panel.hp += Number(delta.hpFlat || 0) + baseHp * Number(delta.hpPct || 0) / 100
  panel.atk += Number(delta.atkFlat || 0) + baseAtk * Number(delta.atkPct || 0) / 100
  panel.def += Number(delta.defFlat || 0) + baseDef * Number(delta.defPct || 0) / 100
  panel.em += Number(delta.em || 0)
  panel.critRate += Number(delta.critRate || 0)
  panel.critDMG += Number(delta.critDMG || 0)
  panel.er += Number(delta.er || 0)
  panel.heal += Number(delta.heal || 0)
  panel.normalDmg += Number(delta.normalDmg || 0)
  panel.chargedDmg += Number(delta.chargedDmg || 0)
  panel.skillDmg += Number(delta.skillDmg || 0)
  panel.burstDmg += Number(delta.burstDmg || 0)
  panel.plungeDmg += Number(delta.plungeDmg || 0)
  panel.reactionBonus += Number(delta.reactionBonus || 0)
  for (const [elem, amount] of Object.entries(delta.dmgBonus || {})) {
    if (elem in panel.dmgBonus) panel.dmgBonus[elem] += Number(amount) || 0
  }
  return panel
}

export function artifactSetCounts(artifacts = []) {
  const counts = {}
  for (const artifact of artifacts || []) {
    const key = artifact?.setKey || artifact?.setName || artifact?.set?.name
    if (key) counts[key] = (counts[key] || 0) + 1
  }
  return counts
}

/**
 * 圣遗物套装「自身面板」效果。只收录能稳定转成数值的套装；
 * 未收录的套装不假装有收益，UI 会提示可手动补。
 */
const SET_EFFECTS = [
  { keys: ['GladiatorsFinale'], names: ['角斗士的终幕礼'], two: { atkPct: 18 }, four: { normalDmg: 35 } },
  { keys: ['WanderersTroupe'], names: ['流浪大地的乐团'], two: { em: 80 }, four: { chargedDmg: 35 } },
  { keys: ['NoblesseOblige'], names: ['昔日宗室之仪'], two: { burstDmg: 20 }, four: { atkPct: 20 }, teamFour: { atkPct: 20 } },
  { keys: ['BloodstainedChivalry'], names: ['染血的骑士道'], two: { physicalDmg: 25 }, four: { chargedDmg: 50 } },
  { keys: ['MaidenBeloved'], names: ['被怜爱的少女'], two: { heal: 15 }, four: { heal: 20 } },
  { keys: ['ViridescentVenerer'], names: ['翠绿之影'], two: { anemo_dmg: 15 }, four: {}, teamFour: { resShred: 40, resElement: true } },
  { keys: ['ArchaicPetra'], names: ['悠古的磐岩'], two: { geo_dmg: 15 }, four: { elementalDmg: 35 }, teamFour: { elementalDmg: 35 } },
  { keys: ['RetracingBolide'], names: ['逆飞的流星'], two: { shield: 35 }, four: { normalDmg: 40, chargedDmg: 40 } },
  { keys: ['Thundersoother'], names: ['平息鸣雷的尊者'], two: {}, four: { elementalDmg: 35, element: 'electro' } },
  { keys: ['ThunderingFury'], names: ['如雷的盛怒'], two: { electro_dmg: 15 }, four: { reactionBonus: 20 } },
  { keys: ['Lavawalker'], names: ['渡过烈火的贤人'], two: {}, four: { elementalDmg: 35, element: 'pyro' } },
  { keys: ['CrimsonWitchOfFlames'], names: ['炽烈的炎之魔女'], two: { pyro_dmg: 15 }, four: { reactionBonus: 15 } },
  { keys: ['BlizzardStrayer'], names: ['冰风迷途的勇士'], two: { cryo_dmg: 15 }, four: { critRate: 20, cryoOnly: true } },
  { keys: ['HeartOfDepth'], names: ['沉沦之心'], two: { hydro_dmg: 15 }, four: { normalDmg: 30, chargedDmg: 30 } },
  { keys: ['TenacityOfTheMillelith'], names: ['千岩牢固'], two: { hpPct: 20 }, four: { atkPct: 20 }, teamFour: { atkPct: 20 } },
  { keys: ['PaleFlame'], names: ['苍白之火'], two: { physicalDmg: 25 }, four: { atkPct: 18, physicalDmg: 25 } },
  { keys: ['ShimenawasReminiscence'], names: ['追忆之注连'], two: { atkPct: 18 }, four: { normalDmg: 50, chargedDmg: 50, plungeDmg: 50 } },
  { keys: ['EmblemOfSeveredFate'], names: ['绝缘之旗印'], two: { er: 20 }, four: { burstDmgFromEr: 25 } },
  { keys: ['HuskOfOpulentDreams'], names: ['华馆梦醒形骸记'], two: { defPct: 30 }, four: { defPct: 24, geo_dmg: 24 } },
  { keys: ['OceanHuedClam'], names: ['海染砗磲'], two: { heal: 15 }, four: {} },
  { keys: ['VermillionHereafter'], names: ['辰砂往生录'], two: { atkPct: 18 }, four: { atkPct: 48 } },
  { keys: ['EchoesOfAnOffering'], names: ['来歆余响'], two: { atkPct: 18 }, four: { normalDmg: 70 } },
  { keys: ['DeepwoodMemories'], names: ['深林的记忆'], two: { dendro_dmg: 15 }, four: {}, teamFour: { resShred: 30, resElement: 'dendro' } },
  { keys: ['GildedDreams'], names: ['饰金之梦'], two: { em: 80 }, four: { em: 150 } },
  { keys: ['DesertPavilionChronicle'], names: ['沙上楼阁史话'], two: { anemo_dmg: 15 }, four: { normalDmg: 40, chargedDmg: 40, plungeDmg: 40 } },
  { keys: ['FlowerOfParadiseLost'], names: ['乐园遗落之花'], two: { em: 80 }, four: { reactionBonus: 40 } },
  { keys: ['NymphsDream'], names: ['水仙之梦'], two: { hydro_dmg: 15 }, four: { atkPct: 25, hydro_dmg: 15 } },
  { keys: ['VourukashasGlow'], names: ['花海甘露之光'], two: { hpPct: 20 }, four: { skillDmg: 10, burstDmg: 10 } },
  { keys: ['MarechausseeHunter'], names: ['逐影猎人'], two: { normalDmg: 15, chargedDmg: 15 }, four: { critRate: 36 } },
  { keys: ['GoldenTroupe'], names: ['黄金剧团'], two: { skillDmg: 20 }, four: { skillDmg: 25 } },
  { keys: ['SongOfDaysPast'], names: ['昔时之歌'], two: { heal: 15 }, four: {} },
  { keys: ['NighttimeWhispersInTheEchoingWoods'], names: ['回声之林夜话'], two: { atkPct: 18 }, four: { geo_dmg: 20 } },
  { keys: ['FragmentOfHarmonicWhimsy'], names: ['谐律异想断章'], two: { atkPct: 18 }, four: { dmgBonus: 54 } },
  { keys: ['UnfinishedReverie'], names: ['未竟的遐思'], two: { atkPct: 18 }, four: { dmgBonus: 40 } },
  { keys: ['ScrollOfTheHeroOfCinderCity'], names: ['烬城勇者绘卷'], two: {}, four: { elementalDmg: 12 }, fourWhenNightsoul: { elementalDmg: 28 }, teamFour: { elementalDmg: 12 }, teamFourWhenNightsoul: { elementalDmg: 28 } },
  // 黑曜秘典：2 件套夜魂加持且在场时全伤 +15%，4 件套消耗夜魂后暴击率 +40%
  { keys: ['ObsidianCodex'], names: ['黑曜秘典'], two: { dmgBonus: 15 }, four: { critRate: 40 } },
  { keys: ['LongNightsOath'], names: ['长夜之誓'], two: { plungeDmg: 25 }, four: { plungeDmg: 75 } },
  { keys: ['FinaleOfDeepGalleries'], names: ['深廊终曲'], two: { cryo_dmg: 15 }, four: { normalDmg: 60, burstDmg: 60 } },
  { keys: ['AubadeOfMorningstarAndMoon'], names: ['晨星与月的晓歌'], two: { em: 80 }, four: { reactionBonus: 20 }, fourWhenFullMoon: { reactionBonus: 40 } },
  { keys: ['NightOfTheSkysUnveiling', 'NightOfTheSkyward', 'NightOfTheSkywardRevelation'], names: ['穹境示现之夜'], two: { em: 80 }, four: { critRate: 15, reactionBonus: 10 }, fourWhenFullMoon: { critRate: 30, reactionBonus: 10 } },
  { keys: ['ADayCarvedFromRisingWinds', 'WindwardVerdict'], names: ['风起之日'], two: { atkPct: 18 }, four: { atkPct: 25, critRate: 20 } },
  { keys: ['CelestialGift', 'HeavenlyGift'], names: ['天之美赐'], two: { er: 20 }, four: { elementalDmg: 20 }, fourWhenMystic: { elementalDmg: 40 }, teamFour: { elementalDmg: 20 }, teamFourWhenMystic: { elementalDmg: 40 } },
  { keys: ['DisenchantmentInDeepShadow', 'VanishingFlame'], names: ['影中沉凝的幻灭'], two: { atkPct: 18 }, four: { critRate: 16, reactionBonus: 80 } },
  { keys: ['ScarletProof', 'BloodstainedCrimson'], names: ['血红之证'], two: { atkPct: 18 }, four: { critRate: 16, reactionBonus: 40 } },
  { keys: ['HeartOfTheFurnace', 'FurnaceOfFire'], names: ['炉火融炼之心'], two: { atkPct: 18 }, four: { atkPct: 12 }, teamFour: { reactionBonus: 50 } },
  { keys: ['SilkenMoonsSerenade'], names: ['纺月的夜歌', '月华弦歌'], two: { er: 20 }, four: { em: 60, reactionBonus: 10 }, fourWhenFullMoon: { em: 120, reactionBonus: 10 } },
  { keys: ['Berserker'], names: ['战狂'], two: { critRate: 12 } },
  { keys: ['MartialArtist'], names: ['武人'], two: { normalDmg: 15, chargedDmg: 15 }, four: { normalDmg: 25, chargedDmg: 25 } },
  { keys: ['Gamblers'], names: ['赌徒'], two: { skillDmg: 20 } },
  { keys: ['ResolutionOfSojourner'], names: ['行者之心'], two: { atkPct: 18 } },
  { keys: ['BraveHeart'], names: ['勇士之心'], two: { atkPct: 18 } },
  { keys: ['Scholar'], names: ['学士'], two: { er: 20 } },
  { keys: ['DefendersWill'], names: ['守护之心'], two: { defPct: 30 } },
  { keys: ['Instructor'], names: ['教官'], two: { em: 80 }, four: { em: 120 }, teamFour: { em: 120 } },
  { keys: ['TheExile'], names: ['流放者'], two: { er: 20 } },
  { keys: ['TinyMiracle'], names: ['奇迹'], two: {} },
]

/** 把套装中文名 / GOOD key / 本地库 id 归一成 SET_EFFECTS 里的规范 key。 */
export function canonicalSetKey(value) {
  const target = String(value || '').trim()
  if (!target) return ''
  const effect = SET_EFFECTS.find((entry) => (
    (entry.keys || []).some((key) => normalizeKey(key) === normalizeKey(target)) ||
    (entry.names || []).some((name) => normalizeKey(name) === normalizeKey(target))
  ))
  return effect ? effect.keys[0] : target
}

function effectMatch(effect, key, name) {
  const k = normalizeKey(key)
  const n = normalizeKey(name)
  return (effect.keys || []).some((candidate) => normalizeKey(candidate) === k)
    || (effect.names || []).some((candidate) => normalizeKey(candidate) === n)
    || (effect.names || []).some((candidate) => n && n.includes(normalizeKey(candidate)))
}

function effectStats(effect, tier = 4, srcOverride = null) {
  const src = srcOverride || (tier >= 4 ? effect.four : effect.two)
  if (!src) return {}
  const out = { dmgBonus: {} }
  for (const [key, value] of Object.entries(src)) {
    if (key === 'element' || key === 'cryoOnly') continue
    if (key === 'resShred' || key === 'resElement') continue
    if (key.endsWith('_dmg')) {
      const elem = key.slice(0, -4)
      out.dmgBonus[elem] = (out.dmgBonus[elem] || 0) + Number(value || 0)
    } else if (key === 'burstDmgFromEr') {
      out.burstDmgFromEr = Number(value || 0)
    } else if (key === 'elementalDmg') {
      out.elementalDmg = (out.elementalDmg || 0) + Number(value || 0)
    } else if (key === 'dmgBonus') {
      out.elementalDmg = (out.elementalDmg || 0) + Number(value || 0)
    } else if (key === 'physicalDmg') {
      out.dmgBonus.physical = (out.dmgBonus.physical || 0) + Number(value || 0)
    } else {
      out[key] = (out[key] || 0) + Number(value || 0)
    }
  }
  return out
}

/**
 * 当前/推荐套装的自身面板差值。
 * @returns {{ stats: object, unmodeled: string[] }}
 */
export function setSelfStats(setCounts = {}, context = {}) {
  const stats = { dmgBonus: {} }
  const tierStats = { 2: { dmgBonus: {} }, 4: { dmgBonus: {} } }
  const unmodeled = []
  const merge = (target, part) => {
    for (const [key, value] of Object.entries(part)) {
      if (key === 'dmgBonus') {
        for (const [elem, amount] of Object.entries(value || {})) target.dmgBonus[elem] = (target.dmgBonus[elem] || 0) + Number(amount || 0)
      } else {
        target[key] = (target[key] || 0) + Number(value || 0)
      }
    }
  }
  for (const [countKey, count] of Object.entries(setCounts || {})) {
    if (!count) continue
    const effect = SET_EFFECTS.find((entry) => effectMatch(entry, countKey, context.names?.[countKey] || countKey))
    if (!effect) { unmodeled.push(countKey); continue }
    for (const tier of [2, 4]) {
      if (count < tier) continue
      let src = tier === 4 ? effect.four : effect.two
      if (tier === 4) {
        const conditions = context.conditions || {}
        if (effect.fourWhenMystic && conditions.mystic) src = effect.fourWhenMystic
        else if (effect.fourWhenFullMoon && conditions.moonPhase === 'full') src = effect.fourWhenFullMoon
        else if (effect.fourWhenNightsoul && conditions.nightsoul) src = effect.fourWhenNightsoul
      }
      if (!src) continue
      if (src.cryoOnly && context.element !== 'cryo') continue
      if (src.element && src.element !== context.element) continue
      const part = effectStats(effect, tier, src)
      merge(stats, part)
      merge(tierStats[tier], part)
    }
  }
  const damageKeys = new Set(['normalDmg', 'chargedDmg', 'skillDmg', 'burstDmg', 'plungeDmg', 'reactionBonus', 'burstDmgFromEr'])
  const classify = (source) => {
    const panelStats = { dmgBonus: {} }
    const damageStats = {}
    for (const [key, value] of Object.entries(source)) {
      if (key === 'dmgBonus') {
        for (const [elem, amount] of Object.entries(value || {})) {
          panelStats.dmgBonus[elem] = (panelStats.dmgBonus[elem] || 0) + Number(amount || 0)
        }
      } else if (damageKeys.has(key)) {
        damageStats[key] = (damageStats[key] || 0) + Number(value || 0)
      } else {
        panelStats[key] = (panelStats[key] || 0) + Number(value || 0)
      }
    }
    return { panelStats, damageStats }
  }
  const two = classify(tierStats[2])
  const four = classify(tierStats[4])
  const all = classify(stats)
  return {
    stats,
    panelStats: all.panelStats,
    damageStats: all.damageStats,
    twoPanelStats: two.panelStats,
    fourPanelStats: four.panelStats,
    fourDamageStats: four.damageStats,
    unmodeled,
  }
}

export function setDamageForPanel(damageStats = {}, er = 0) {
  const out = { ...damageStats }
  if (out.burstDmgFromEr) {
    out.burstDmg = (out.burstDmg || 0) + Math.min(75, Math.max(0, Number(er) || 0) * Number(out.burstDmgFromEr) / 100)
    delete out.burstDmgFromEr
  }
  return out
}

export function subtractStats(a = {}, b = {}) {
  const out = { dmgBonus: {} }
  for (const key of new Set([...Object.keys(a), ...Object.keys(b)])) {
    if (key === 'dmgBonus') continue
    const diff = Number(a[key] || 0) - Number(b[key] || 0)
    if (Math.abs(diff) > 1e-9) out[key] = diff
  }
  for (const [elem, value] of Object.entries(a.dmgBonus || {})) {
    const diff = Number(value || 0) - Number(b.dmgBonus?.[elem] || 0)
    if (Math.abs(diff) > 1e-9) out.dmgBonus[elem] = diff
  }
  return out
}

/** 应用套装差值（当前面板里已经含当前套装，所以只加减差）。 */
export function applySetDelta(panel, delta = {}) {
  const copy = { ...delta, dmgBonus: { ...(delta.dmgBonus || {}) } }
  if (copy.burstDmgFromEr) {
    copy.burstDmg = (copy.burstDmg || 0) + Math.min(75, Math.max(0, panel.er) * copy.burstDmgFromEr / 100)
    delete copy.burstDmgFromEr
  }
  if (copy.elementalDmg) {
    copy.dmgBonus[panel.element] = (copy.dmgBonus[panel.element] || 0) + copy.elementalDmg
    delete copy.elementalDmg
  }
  return applyStatDelta(panel, copy)
}

/**
 * 推荐套装面板 = 当前米游社面板 + 圣遗物主副词条差值 + 套装差值。
 * 这样角色突破、武器、武器被动、当前圣遗物套装等已经包含在当前面板里的东西不会被重算。
 */
export function buildRecommendedPanel({
  charDetail, currentArtifacts, nextArtifacts, currentSetCounts, nextSetCounts,
  element = 'pyro', currentTotals = null, mainStatTable, basePanel = null, conditions = {}, setNames = {},
}) {
  const panel = basePanel
    ? { ...basePanel, dmgBonus: { ...(basePanel.dmgBonus || {}) } }
    : panelFromApi(charDetail, element)
  const curTotals = currentTotals || apiArtifactTotals(charDetail?.relics || [])
  const nextTotals = nextArtifacts
    ? goodArtifactTotals(nextArtifacts, (artifact) => mainStatNumber(mainStatTable, artifact.rarity, artifact.level, artifact.mainStatKey))
    : {}
  const artifactDelta = subtractStats(totalsToDelta(nextTotals), totalsToDelta(curTotals))
  applyStatDelta(panel, artifactDelta)

  let setDelta = { dmgBonus: {} }
  let unmodeled = []
  let currentSetDamage = null
  let nextSetDamage = null
  let nextSet = null
  if (currentSetCounts && nextSetCounts) {
    const curSet = setSelfStats(currentSetCounts, { element, conditions, names: setNames })
    nextSet = setSelfStats(nextSetCounts, { element, conditions, names: setNames })
    // 4 件套面板效果在 UI 里作为可关闭的套装增益逐件应用，避免当前 API 面板未含 4 件套时丢失；
    // 这里只做 2 件套这类通常已经包含在米游社面板里的差值。
    setDelta = subtractStats(nextSet.twoPanelStats, curSet.twoPanelStats)
    currentSetDamage = setDamageForPanel(curSet.damageStats, panel.er)
    unmodeled = [...new Set([...curSet.unmodeled, ...nextSet.unmodeled])]
  }
  applySetDelta(panel, setDelta)
  // 4 件套里按充能效率换算的爆发增伤（绝缘）要等 2 件套/圣遗物充能加完后再算
  if (nextSet) nextSetDamage = setDamageForPanel(nextSet.damageStats, panel.er)
  return { panel, artifactDelta, setDelta, unmodeled, currentSetDamage, nextSetDamage }
}

// ── 技能倍率 ────────────────────────────────────────────────────────

/**
 * 解析一行倍率。支持：
 *   46.9%
 *   33.3%+35.2%       → 68.5（多段合计）
 *   130.8%/163.4%     → 130.8（默认取第一段，variants 保留两段）
 *   8.77%生命值上限*3 → 26.31（按 3 次合计）
 *   10.8%生命值上限+1270 → 10.8（伤害行才用，定额治疗不会选中）
 */
export function parseMultiplier(value) {
  const text = String(value ?? '').trim()
  if (!text) return { value: 0, parts: [], variants: [], scale: '', hits: 1 }
  const scale = /生命值/.test(text) ? 'hp' : /防御力/.test(text) ? 'def' : /元素精通/.test(text) ? 'em' : /攻击力/.test(text) ? 'atk' : ''
  const variants = text.split('/').map((part) => {
    const plus = part.split('+')
    let total = 0
    let hits = 0
    for (const piece of plus) {
      const match = piece.match(/(\d+(?:\.\d+)?)\s*%/)
      if (!match) continue
      const times = piece.match(/\*\s*(\d+)/)
      const count = times ? Number(times[1]) : 1
      total += Number(match[1]) * count
      hits += count
    }
    return { value: total, hits, raw: part }
  }).filter((part) => part.value > 0)
  const first = variants[0] || { value: 0, hits: 1, raw: '' }
  return { value: first.value, parts: variants, variants, scale, hits: first.hits || 1 }
}

export function parseSkillTable(table) {
  if (!table) return { rows: [] }
  let parsed = table
  if (typeof table === 'string') {
    try { parsed = JSON.parse(table) } catch (_) { return { rows: [] } }
  }
  return { rows: Array.isArray(parsed?.rows) ? parsed.rows : [] }
}

export function talentRows(talent, level = 10) {
  const table = parseSkillTable(talent?.skill_table || talent?.table || talent)
  const index = Math.max(0, Math.min(14, Number(level || 10) - 1))
  return table.rows.map((row, indexRow) => {
    const raw = row?.values?.[index] ?? ''
    const parsed = parseMultiplier(raw)
    return {
      index: indexRow,
      label: row?.label || `第 ${indexRow + 1} 段`,
      raw,
      ...parsed,
    }
  }).filter((row) => row.value > 0)
}

function inferScale(text) {
  const t = String(text || '')
  if (/生命值/.test(t)) return 'hp'
  if (/防御力/.test(t)) return 'def'
  if (/元素精通/.test(t)) return 'em'
  if (/攻击力/.test(t)) return 'atk'
  return ''
}

function inferTags(talentType, label = '') {
  const tags = []
  if (talentType === 'elemental_skill') tags.push('skill')
  else if (talentType === 'elemental_burst') tags.push('burst')
  else if (/重击/.test(label)) tags.push('charged')
  else if (/下坠|落地/.test(label)) tags.push('plunge')
  else tags.push('normal')
  return tags
}

/** 从一条天赋表生成 UI 可选的分段。 */
const NON_DAMAGE_ROW = /消耗|持续|冷却|治疗|回复|次数|时间|能量|上限|加成|提升|抗性|间隔|比例|护盾|附着|产球/
export function skillOptionsForTalent(talent, element, level = 10) {
  const type = talent?.type || 'normal_attack'
  return talentRows(talent, level).filter((row) => (
    /伤害|倍率/.test(row.label) && !NON_DAMAGE_ROW.test(row.label)
  )).map((row) => {
    const scale = row.scale || 'atk'
    return {
      id: `${type}:${row.index}`,
      index: row.index,
      talentType: type,
      talentName: talent?.name_zh || '',
      label: row.label,
      multiplier: Math.round(row.value * 1000) / 1000,
      variants: row.variants,
      hits: row.hits,
      scalingStat: scale || 'atk',
      tags: inferTags(type, row.label),
      element: type === 'normal_attack' ? (talent?.element || element) : (talent?.element || element),
      raw: row.raw,
    }
  })
}

// ── 队伍增益 ────────────────────────────────────────────────────────

function talentValue(teammate, type, labelPart, level) {
  const talent = teammate?.talents?.[type]
  if (!talent) return 0
  const rows = talentRows(talent, level)
  const row = rows.find((item) => item.label.includes(labelPart))
  return row?.value || 0
}

/** 取技能表里的非百分比数值（如「攻击力加成上限 600点」）。 */
function talentRawValue(teammate, type, labelPart, level) {
  const talent = teammate?.talents?.[type]
  if (!talent) return 0
  const table = parseSkillTable(talent.skill_table || talent.table || talent)
  const index = Math.max(0, Math.min(14, Number(level || 10) - 1))
  const row = table.rows.find((item) => String(item.label || '').includes(labelPart))
  return row ? parseNumber(row.values?.[index]) : 0
}

/**
 * 通用文本启发式：从被动 / 命座 / 技能描述中提取“队伍中附近角色”的
 * 攻击力、精通、双暴、增伤、抗性降低等显式数值。
 *
 * 这不是游戏规则解析器：只处理带明确数字和队伍目标词的句子，且每条都可关闭；
 * 未收录角色至少不会完全空白，具体条件仍以增益列表里的原文为准。
 */
const ELEM_WORDS = {
  火: 'pyro', 水: 'hydro', 冰: 'cryo', 雷: 'electro', 风: 'anemo', 岩: 'geo', 草: 'dendro',
}
function plainText(text) {
  return String(text || '')
    .replace(/\[note="[\s\S]*?"\]/g, '')
    .replace(/\[\/?(?:color|b|i|u|note)[^\]]*\]/gi, '')
    .replace(/\[[^\]]+\]/g, '')
    .replace(/<[^>]+>/g, '')
    .replace(/\s+/g, ' ')
}
function textTags(text) {
  const tags = []
  if (/普通攻击|普攻/.test(text)) tags.push('normal')
  if (/重击/.test(text)) tags.push('charged')
  if (/下落攻击/.test(text)) tags.push('plunge')
  if (/元素战技|战技/.test(text)) tags.push('skill')
  if (/元素爆发|爆发/.test(text)) tags.push('burst')
  const elems = Object.entries(ELEM_WORDS).filter(([word, key]) => text.includes(`${word}元素`) || (tags.length === 0 && text.includes(word))).map(([, key]) => key)
  return { tags, elements: [...new Set(elems)] }
}
function genericSupportBuffs(team) {
  const texts = Array.isArray(team?.supportTexts) ? team.supportTexts : []
  const buffs = []
  const panel = team?.panel || {}
  let index = 0
  const addBuff = (label, stats, appliesTo, condition, extra = {}) => {
    const buff = makeBuff(`auto-${team?.name || 'team'}-${index++}`, `自动识别 · ${team?.name || '队友'}`, label, stats, appliesTo, condition)
    buff.kind = extra.kind || 'auto'
    if (extra.hits) buff.hits = extra.hits
    if (extra.reactionTypes) buff.reactionTypes = extra.reactionTypes
    buffs.push(buff)
  }
  const addDebuff = (label, enemy, appliesTo, condition) => {
    buffs.push(makeDebuff(`auto-${team?.name || 'team'}-${index++}`, `自动识别 · ${team?.name || '队友'}`, label, enemy, appliesTo, condition))
  }

  for (const entry of texts) {
    const raw = plainText(entry?.description)
    if (!raw) continue
    // 只处理明确指向队伍/当前场上角色的句子，避免把角色自身提升算成队友增益
    const sentences = raw.split(/[。；\n]/).map((item) => item.trim()).filter(Boolean)
    for (const sentence of sentences) {
      const partyTarget = /队伍中附近|附近的当前场上角色|队伍中的角色|附近的所有角色|当前场上角色/.test(sentence)
      const enemyTarget = /敌人|敌方/.test(sentence) && /抗性|防御/.test(sentence)
      if (!partyTarget && !enemyTarget) continue
      if (/尼可自己|该角色自己|装备者自己/.test(sentence)) continue
      if (/每点|每层/.test(sentence)) continue
      const condition = `${entry?.name || '技能'}：${sentence.slice(0, 72)}`
      const { tags, elements } = textTags(sentence)
      const appliesTo = elements.length ? elements : (tags.length ? tags : ['all'])

      let m
      if ((m = sentence.match(/攻击力(?:提升|提高)(?:了)?\s*(\d+(?:\.\d+)?)\s*%/))) {
        addBuff(`攻击力 +${m[1]}%`, { atkPct: Number(m[1]) }, appliesTo, condition)
      }
      if ((m = sentence.match(/攻击力(?:提升|提高)(?:了)?\s*(\d+(?:\.\d+)?)\s*点/))) {
        addBuff(`攻击力 +${m[1]}`, { atkFlat: Number(m[1]) }, appliesTo, condition)
      }
      if ((m = sentence.match(/元素精通(?:提升|提高)(?:了)?\s*(\d+(?:\.\d+)?)/))) {
        addBuff(`元素精通 +${m[1]}`, { em: Number(m[1]) }, appliesTo, condition)
      }
      if ((m = sentence.match(/暴击率(?:提升|提高)(?:了)?\s*(\d+(?:\.\d+)?)\s*%/))) {
        addBuff(`暴击率 +${m[1]}%`, { critRate: Number(m[1]) }, appliesTo, condition)
      }
      if ((m = sentence.match(/暴击伤害(?:提升|提高)(?:了)?\s*(\d+(?:\.\d+)?)\s*%/))) {
        addBuff(`暴击伤害 +${m[1]}%`, { critDMG: Number(m[1]) }, appliesTo, condition)
      }
      if ((m = sentence.match(/元素充能效率(?:提升|提高)(?:了)?\s*(\d+(?:\.\d+)?)\s*%/))) {
        addBuff(`元素充能效率 +${m[1]}%`, { er: Number(m[1]) }, appliesTo, condition)
      }
      if ((m = sentence.match(/(?:造成的伤害|伤害)(?:提升|提高)(?:了)?\s*(\d+(?:\.\d+)?)\s*%/))) {
        addBuff(`伤害 +${m[1]}%`, { dmgBonus: Number(m[1]) }, appliesTo, condition)
      }
      if ((m = sentence.match(/元素伤害加成(?:提升|提高)(?:了)?\s*(\d+(?:\.\d+)?)\s*%/))) {
        addBuff(`元素伤害 +${m[1]}%`, { elementalDmg: Number(m[1]) }, elements.length ? elements : ['elemental'], condition)
      }
      if ((m = sentence.match(/对应元素抗性降低\s*(\d+(?:\.\d+)?)\s*%/))) {
        addDebuff(`对应元素抗性 -${m[1]}%`, { resShred: Number(m[1]) }, elements.length ? elements : ['all'], condition)
      } else if ((m = sentence.match(/元素抗性降低\s*(\d+(?:\.\d+)?)\s*%/))) {
        addDebuff(`元素抗性 -${m[1]}%`, { resShred: Number(m[1]), element: elements[0] || undefined }, elements.length ? elements : ['all'], condition)
      } else if ((m = sentence.match(/抗性降低\s*(\d+(?:\.\d+)?)\s*%/))) {
        addDebuff(`抗性 -${m[1]}%`, { resShred: Number(m[1]), element: elements[0] || undefined }, elements.length ? elements : ['all'], condition)
      }
      if ((m = sentence.match(/防御力?\s*(?:降低|下降|无视)\s*(\d+(?:\.\d+)?)\s*%/))) {
        addDebuff(`防御 -${m[1]}%`, { defShred: Number(m[1]) }, appliesTo, condition)
      }
      if ((m = sentence.match(/提升值相当于[^。；]{0,24}?(\d+(?:\.\d+)?)\s*%\s*(?:的)?攻击力/))) {
        const value = Number(panel.atk || 0) * Number(m[1]) / 100
        if (value > 0) addBuff(`基础伤害附加 +${Math.round(value)}（${m[1]}% 攻击力）`, { flatDamage: value }, ['all'], condition, { kind: 'quill', hits: 8 })
      }
    }
  }
  return buffs
}

function makeBuff(id, source, label, stats, appliesTo = ['all'], condition = '') {
  return { id, source, label, stats, appliesTo, condition, enabled: true, kind: 'buff' }
}

function makeDebuff(id, source, label, enemy, appliesTo = ['all'], condition = '') {
  return { id, source, label, enemy, appliesTo, condition, enabled: true, kind: 'debuff' }
}

const weaponRefine = (weapon) => Math.max(1, Math.min(5, Number(weapon?.refinement) || 1))

/** 队伍里常见的武器增益（只收团队型；自身武器已计入面板）。 */
function weaponTeamBuffs(teammate) {
  const name = String(teammate?.weapon?.name || '')
  const r = weaponRefine(teammate?.weapon)
  const buffs = []
  if (/讨龙英杰谭/.test(name)) {
    buffs.push(makeBuff('weapon-ttds', name, `攻击力 +${24 + 6 * (r - 1)}%（讨龙）`, { atkPct: 24 + 6 * (r - 1) }, ['all'], '切换角色后生效'))
  }
  if (/苍古自由之誓/.test(name)) {
    buffs.push(makeBuff('weapon-freedom', name, `伤害 +${10 + 2.5 * (r - 1)}% / 攻击力 +${20 + 5 * (r - 1)}%（苍古）`, { dmgBonus: 10 + 2.5 * (r - 1), atkPct: 20 + 5 * (r - 1) }, ['all'], '触发元素反应后'))
  }
  if (/终末嗟叹之诗/.test(name)) {
    buffs.push(makeBuff('weapon-elegy', name, `元素精通 +100 / 攻击力 +20%（终末）`, { em: 100, atkPct: 20 }, ['all'], '触发元素反应后'))
  }
  if (/原木刀/.test(name)) {
    buffs.push(makeBuff('weapon-sapwood', name, `元素精通 +${60 + 15 * (r - 1)}（原木刀）`, { em: 60 + 15 * (r - 1) }, ['all'], '拾取种识之叶后'))
  }
  if (/千夜浮梦/.test(name)) {
    buffs.push(makeBuff('weapon-thousand-dreams', name, '元素精通 +40（千夜浮梦）', { em: 40 }, ['all'], '队伍中其他角色获得'))
  }
  return buffs
}

function teamSetBuffs(teammate) {
  const counts = teammate?.setCounts || artifactSetCounts(teammate?.artifacts)
  const buffs = []
  for (const [countKey, count] of Object.entries(counts)) {
    if (count < 4) continue
    const effect = SET_EFFECTS.find((entry) => effectMatch(entry, countKey, teammate?.setNames?.[countKey] || countKey))
    let team = effect?.teamFour
    const conditions = teammate?.setConditions || {}
    if (effect?.teamFourWhenMystic && conditions.mystic) team = effect.teamFourWhenMystic
    else if (effect?.teamFourWhenNightsoul && conditions.nightsoul) team = effect.teamFourWhenNightsoul
    if (!team) continue
    if (team.atkPct) buffs.push(makeBuff(`set-${countKey}-atk`, effect.names?.[0] || countKey, `攻击力 +${team.atkPct}%`, { atkPct: team.atkPct }, ['all'], '4件套'))
    if (team.em) buffs.push(makeBuff(`set-${countKey}-em`, effect.names?.[0] || countKey, `元素精通 +${team.em}`, { em: team.em }, ['all'], '4件套'))
    if (team.elementalDmg) buffs.push(makeBuff(`set-${countKey}-dmg`, effect.names?.[0] || countKey, `元素伤害 +${team.elementalDmg}%`, { elementalDmg: team.elementalDmg }, ['elemental'], '4件套'))
    if (team.resShred) {
      // 风套/翠绿是扩散对应元素减抗，不限定队友自身元素；按目标元素全量处理
      const elem = team.resElement === true ? 'all' : team.resElement
      buffs.push(makeDebuff(`set-${countKey}-res`, effect.names?.[0] || countKey, `抗性降低 ${team.resShred}%`, { resShred: team.resShred, element: elem }, ['all'], '4件套'))
    }
  }
  return buffs
}

/**
 * 结构化辅助增益目录。
 * 每个函数只负责「这个角色能提供什么」，不负责伤害乘区；
 * 条件不满足时返回空数组，返回的每条都可被 UI 单独关闭。
 */
const SUPPORT_BUFFS = {
  班尼特(team) {
    const qLevel = team.talentLevels?.burst || 10
    const ratio = talentValue(team, 'elemental_burst', '攻击力加成比例', qLevel)
    const bonus = ratio + (team.constellation >= 1 ? 20 : 0)
    const buffs = []
    if (bonus > 0) buffs.push(makeBuff('bennett-atk', '班尼特', `鼓舞领域攻击力 +${Math.round(team.panel.baseAtk * bonus / 100)}`, { atkFlat: team.panel.baseAtk * bonus / 100 }, ['all'], `Q${qLevel} / C${team.constellation}`))
    if (team.constellation >= 6) buffs.push(makeBuff('bennett-c6', '班尼特', '火元素伤害 +15%', { elementalDmg: 15 }, ['pyro'], 'C6，领域内火附魔'))
    return buffs
  },
  枫原万叶(team) {
    const em = Number(team.panel.em) || 0
    const buffs = []
    const bonus = em * 0.04
    if (bonus > 0) buffs.push(makeBuff('kazuha-a4', '枫原万叶', `元素伤害 +${(Math.round(bonus * 10) / 10)}%（${Math.round(em)} 精通）`, { elementalDmg: bonus }, ['elemental'], 'A4，扩散对应元素'))
    if (team.constellation >= 2) buffs.push(makeBuff('kazuha-c2', '枫原万叶', '元素精通 +200', { em: 200 }, ['all'], 'C2，场上有万叶'))
    return buffs
  },
  砂糖(team) {
    const em = Number(team.panel.em) || 0
    const buffs = [makeBuff('sucrose-a4', '砂糖', `元素精通 +${Math.round(em * 0.2)}`, { em: em * 0.2 }, ['all'], 'A4，扩散后')]
    buffs.push(makeBuff('sucrose-a1', '砂糖', '元素精通 +50', { em: 50 }, ['all'], 'A1，触媒置换术'))
    return buffs
  },
  莫娜(team) {
    const qLevel = team.talentLevels?.burst || 10
    const value = talentValue(team, 'elemental_burst', '伤害加成', qLevel)
    return value > 0 ? [makeBuff('mona-omen', '莫娜', `星异伤害 +${value}%`, { dmgBonus: value }, ['all'], 'Q 星异')] : []
  },
  申鹤(team) {
    const eLevel = team.talentLevels?.skill || 10
    const atk = Number(team.panel.atk) || 0
    const value = talentValue(team, 'elemental_skill', '伤害值提升', eLevel) * atk / 100
    const qRes = talentValue(team, 'elemental_burst', '抗性降低', team.talentLevels?.burst || 10)
    const buffs = []
    if (value > 0) buffs.push(makeBuff('shenhe-quill', '申鹤', `冰伤基础伤害 +${Math.round(value)}`, { flatDamage: value }, ['cryo'], `E${eLevel}，冰翎`))
    if (qRes > 0) buffs.push(makeDebuff('shenhe-q-res', '申鹤', `冰抗 -${qRes}%`, { resShred: qRes, element: 'cryo' }, ['cryo'], 'Q'))
    return buffs
  },
  云堇(team) {
    const qLevel = team.talentLevels?.burst || 10
    const value = talentValue(team, 'elemental_burst', '伤害值提升', qLevel) * (Number(team.panel.def) || 0) / 100
    return value > 0 ? [makeBuff('yunjin-q', '云堇', `普攻基础伤害 +${Math.round(value)}`, { flatDamage: value }, ['normal', 'charged'], 'Q 飞云旗阵')] : []
  },
  五郎(team) {
    const eLevel = team.talentLevels?.skill || 10
    const def = talentValue(team, 'elemental_skill', '防御力提升', eLevel)
    const geo = talentValue(team, 'elemental_skill', '岩元素伤害加成', eLevel)
    const buffs = []
    if (def > 0) buffs.push(makeBuff('gorou-def', '五郎', `防御力 +${Math.round(def)}`, { defFlat: def }, ['all'], 'E 犬坂吠吠方圆阵'))
    if (geo > 0) buffs.push(makeBuff('gorou-geo', '五郎', `岩元素伤害 +${geo}%`, { elementalDmg: geo }, ['geo'], 'E，需岩元素'))
    if (team.constellation >= 6) buffs.push(makeBuff('gorou-c6', '五郎', '岩元素暴击伤害 +40%', { critDMG: 40 }, ['geo'], 'C6'))
    return buffs
  },
  珐露珊(team) {
    const qLevel = team.talentLevels?.burst || 10
    const anemo = talentValue(team, 'elemental_burst', '风元素伤害加成', qLevel)
    const res = talentValue(team, 'elemental_burst', '风元素抗性降低', qLevel)
    const buffs = []
    if (anemo > 0) buffs.push(makeBuff('faruzan-anemo', '珐露珊', `风元素伤害 +${anemo}%`, { elementalDmg: anemo }, ['anemo'], 'Q 祈风之赐'))
    if (res > 0) buffs.push(makeDebuff('faruzan-res', '珐露珊', `风抗 -${res}%`, { resShred: res, element: 'anemo' }, ['anemo'], 'Q 诡风之祸'))
    if (team.constellation >= 6) buffs.push(makeBuff('faruzan-c6', '珐露珊', '风元素暴击伤害 +40%', { critDMG: 40 }, ['anemo'], 'C6'))
    return buffs
  },
  九条裟罗(team) {
    const eLevel = team.talentLevels?.skill || 10
    const ratio = talentValue(team, 'elemental_skill', '攻击力加成比例', eLevel)
    const base = Number(team.panel.baseAtk) || 0
    const buffs = []
    if (ratio > 0) buffs.push(makeBuff('sara-atk', '九条裟罗', `攻击力 +${Math.round(base * ratio / 100)}`, { atkFlat: base * ratio / 100 }, ['all'], `E${eLevel}`))
    if (team.constellation >= 6) buffs.push(makeBuff('sara-c6', '九条裟罗', '雷元素暴击伤害 +60%', { critDMG: 60 }, ['electro'], 'C6'))
    return buffs
  },
  钟离(team) {
    return [makeDebuff('zhongli-res', '钟离', '全抗 -20%', { resShred: 20 }, ['all'], '玉璋护盾附近')]
  },
  珊瑚宫心海() { return [] },
  芙宁娜(team) {
    const qLevel = team.talentLevels?.burst || 10
    const per = talentValue(team, 'elemental_burst', '气氛值转化提升伤害比例', qLevel)
    const stacks = Math.max(0, Math.min(300, Number(team.options?.fanfare ?? 300)))
    const value = per * stacks
    return value > 0 ? [makeBuff('furina-q', '芙宁娜', `伤害 +${(Math.round(value * 10) / 10)}%（${stacks} 气氛值）`, { dmgBonus: value }, ['all'], 'Q 万众狂欢')] : []
  },
  纳西妲(team) {
    const qLevel = team.talentLevels?.burst || 10
    // 简化：取队伍最高精通 25% 的共享，默认给 200；可在“手动增益”里调整
    const value = Math.min(250, Math.max(0, Number(team.options?.nadiaEm ?? 200)))
    return value > 0 ? [makeBuff('nahida-em', '纳西妲', `元素精通 +${Math.round(value)}`, { em: value }, ['all'], `Q${qLevel}，净善摄受明论`)] : []
  },
  夜兰(team) {
    const bonus = Math.min(30, Math.max(0, Number(team.panel.hp) / 1000))
    return bonus > 0 ? [makeBuff('yelan-a4', '夜兰', `伤害 +${Math.round(bonus)}%`, { dmgBonus: bonus }, ['all'], 'A4，按生命值上限')] : []
  },
  尼可(team) {
    const eLevel = team.talentLevels?.skill || 10
    const ratio = talentValue(team, 'elemental_skill', '虚己之赐攻击力加成比例', eLevel)
    const cap = talentRawValue(team, 'elemental_skill', '虚己之赐攻击力加成上限', eLevel) || 600
    const atkBonus = Math.min(cap, (Number(team.panel.atk) || 0) * ratio / 100)
    const buffs = []
    if (atkBonus > 0) {
      buffs.push(makeBuff('nico-e-atk', '尼可', `虚己之赐攻击力 +${Math.round(atkBonus)}`, { atkFlat: atkBonus }, ['all'], `E${eLevel}，${ratio}% 尼可攻击力，上限 ${cap}`))
    }
    // 「圣祝之引」升变：额外 300 攻击力
    buffs.push(makeBuff('nico-passive-atk', '尼可', '圣祝之引攻击力 +300', { atkFlat: 300 }, ['all'], '被动「分有」，站场 3 秒后'))
    if (team.constellation >= 2) {
      buffs.push(makeBuff('nico-c2-atk', '尼可', '虚己之赐额外攻击力 +300', { atkFlat: 300 }, ['all'], 'C2，不计入上限'))
      buffs.push(makeDebuff('nico-c2-res', '尼可', '对应元素抗性 -25%', { resShred: 25 }, ['all'], 'C2，圣祝之引'))
    }
    if (team.constellation >= 4) {
      const value = (Number(team.panel.atk) || 0) * 0.7
      const buff = makeBuff('nico-c4-quill', '尼可', `先导之佑基础伤害 +${Math.round(value)}（70% 攻击力）`, { flatDamage: value }, ['all'], 'C4，生效 8 次')
      buff.hits = 8
      buff.kind = 'quill'
      buffs.push(buff)
    }
    if (team.constellation >= 6) {
      buffs.push(makeDebuff('nico-c6-def', '尼可', '无视 40% 防御力', { defShred: 40 }, ['all'], 'C6，圣祝之引'))
    }
    return buffs
  },
  茜特菈莉(team) {
    const em = Number(team.panel.em) || 0
    const buffs = []
    if (team.constellation >= 1) {
      const value = em * 2
      const buff = makeBuff('citlali-c1', '茜特菈莉', `星刃基础伤害 +${Math.round(value)}（200% 精通）`, { flatDamage: value }, ['all'], 'C1，10 层星刃')
      buff.hits = 10
      buff.kind = 'quill'
      buffs.push(buff)
    }
    if (team.constellation >= 2) {
      buffs.push(makeBuff('citlali-c2-em', '茜特菈莉', '元素精通 +250', { em: 250 }, ['all'], 'C2，白曜护盾庇护'))
    }
    if (team.constellation >= 6) {
      buffs.push(makeBuff('citlali-c6', '茜特菈莉', '火/水元素伤害 +60%', { elementalDmg: 60 }, ['pyro', 'hydro'], 'C6，40 层秘律之数'))
    }
    return buffs
  },
  菈乌玛(team) {
    const em = Number(team.panel.em) || 0
    const burst = team.talentLevels?.burst || 10
    const bloomRatio = talentValue(team, 'elemental_burst', '绽放、超绽放、烈绽放反应伤害提升', burst)
    const lunarRatio = talentValue(team, 'elemental_burst', '月绽放反应伤害提升', burst)
    const buffs = []
    const addVerse = (id, label, ratio, reactionTypes, condition) => {
      if (ratio <= 0 || em <= 0) return
      const buff = makeBuff(id, '菈乌玛', `${label} +${Math.round(em * ratio / 100)}（${ratio}% 精通）`, { reactionFlat: em * ratio / 100 }, ['all'], condition)
      buff.reactionTypes = reactionTypes
      buff.kind = 'reaction'
      buffs.push(buff)
    }
    addVerse('lauma-verse-bloom', '苍色祷歌·绽放附加', bloomRatio, ['bloom', 'hyperbloom', 'burgeon'], `Q${burst}`)
    addVerse('lauma-verse-lunar', '苍色祷歌·月绽放附加', lunarRatio, ['lunarBloom'], `Q${burst}`)
    if (team.constellation >= 2) {
      addVerse('lauma-c2-bloom', '苍色祷歌 C2·绽放附加', bloomRatio, ['bloom', 'hyperbloom', 'burgeon'], 'C2')
      addVerse('lauma-c2-lunar', '苍色祷歌 C2·月绽放附加', lunarRatio, ['lunarBloom'], 'C2')
    }
    const res = talentValue(team, 'elemental_skill', '元素抗性降低', team.talentLevels?.skill || 10)
    if (res > 0) {
      buffs.push(makeDebuff('lauma-res-dendro', '菈乌玛', `草抗 -${res}%`, { resShred: res, element: 'dendro' }, ['dendro'], `E${team.talentLevels?.skill || 10}`))
      buffs.push(makeDebuff('lauma-res-hydro', '菈乌玛', `水抗 -${res}%`, { resShred: res, element: 'hydro' }, ['hydro'], `E${team.talentLevels?.skill || 10}`))
    }
    const moonBonus = Math.min(14, em * 0.0175)
    if (moonBonus > 0) {
      const buff = makeBuff('lauma-passive', '菈乌玛', `月绽放基础伤害 +${(Math.round(moonBonus * 10) / 10)}%`, { reactionBonus: moonBonus }, ['all'], 'A4，月兆祝赐')
      buff.reactionTypes = ['lunarBloom']
      buffs.push(buff)
    }
    return buffs
  },
  行秋(team) {
    return team.constellation >= 2 ? [makeDebuff('xingqiu-c2', '行秋', '水抗 -15%', { resShred: 15, element: 'hydro' }, ['hydro'], 'C2')] : []
  },
  香菱(team) {
    return team.constellation >= 1 ? [makeDebuff('xiangling-c1', '香菱', '火抗 -15%', { resShred: 15, element: 'pyro' }, ['pyro'], 'C1')] : []
  },
  夏沃蕾(team) {
    return team.options?.overload ? [makeDebuff('chevreuse-res', '夏沃蕾', '超载相关抗性 -40%', { resShred: 40 }, ['all'], '超载触发后')] : []
  },
  希诺宁(team) {
    const eLevel = team.talentLevels?.skill || 10
    const res = talentValue(team, 'elemental_skill', '元素抗性降低', eLevel)
    return res > 0 ? [makeDebuff('xilonen-res', '希诺宁', `抗性 -${res}%`, { resShred: res }, ['all'], `E${eLevel}，源音采样`)] : []
  },
}

/** 生成某个队友的全部自动增益（角色 + 武器 + 套装）。 */
export function collectTeammateBuffs(teammate) {
  const key = String(teammate?.name || '')
  const fn = SUPPORT_BUFFS[key]
  const list = []
  if (typeof fn === 'function') {
    try { list.push(...(fn(teammate) || [])) } catch (_) {}
  }
  // 所有角色都再跑一遍文本启发式，尽量补上目录没覆盖的被动/命座/技能队伍增益；
  // 与目录完全相同的数值去重，避免班尼特这类常见辅助被算两遍。
  const curated = list.slice()
  for (const buff of genericSupportBuffs(teammate)) {
    if (!curated.some((existing) => sameBuffEffect(existing, buff))) list.push(buff)
  }
  list.push(...weaponTeamBuffs(teammate))
  list.push(...teamSetBuffs(teammate))
  return list
}

/**
 * 主角色自身增益：从被动 / 已激活命座 / 战技爆发描述与倍率表提取。
 * 与队伍增益分开，因为很多自身增益按「当前面板」换算（如胡桃 E 按生命值上限），
 * 当前穿戴与配装方案必须各自用自己的面板重新算。
 */
export function buildSelfBuffs({
  panel, texts = [], talents = [], element = 'pyro', constellation = 0, talentLevels = {},
}) {
  const buffs = []
  let index = 0
  const addBuff = (source, label, stats, appliesTo, condition, extra = {}) => {
    const buff = makeBuff(`self-${source}-${index++}`, source, label, stats, appliesTo, condition)
    buff.kind = extra.kind || 'self'
    buff.selfBuff = true
    if (extra.hits) buff.hits = extra.hits
    buffs.push(buff)
  }
  const addDebuff = (source, label, enemy, appliesTo, condition) => {
    const buff = makeDebuff(`self-${source}-${index++}`, source, label, enemy, appliesTo, condition)
    buff.selfBuff = true
    buffs.push(buff)
  }
  const activeTexts = (texts || []).filter((entry) => (
    entry?.kind !== 'constellation' || Number(entry.level || 0) <= Number(constellation || 0)
  ))

  for (const entry of activeTexts) {
    const raw = plainText(entry?.description)
    if (!raw) continue
    const source = entry.kind === 'constellation'
      ? `${entry.name || '命座'}（C${entry.level || '?'}）`
      : (entry.name || '自身天赋')
    const sentences = raw.split(/[。；\n]/).map((item) => item.trim()).filter(Boolean)
    for (const sentence of sentences) {
      if (/每点|每层/.test(sentence)) continue
      if (/其他角色|除[^。；]{0,8}外/.test(sentence) && !/所有角色|队伍中的角色/.test(sentence)) continue
      const condition = `${source}：${sentence.slice(0, 80)}`
      const { tags, elements } = textTags(sentence)
      // 文本里出现某个技能表的段名时（例如「血梅香」），把这条自身增益限定到对应技能类型
      for (const talent of talents || []) {
        if (!['elemental_skill', 'elemental_burst'].includes(talent.type)) continue
        const table = parseSkillTable(talent.skill_table || talent.table || talent)
        for (const row of table.rows || []) {
          const token = String(row.label || '').replace(/伤害|治疗|持续|时间|次数|上限|冷却/g, '').trim()
          if (token.length >= 2 && sentence.includes(token)) {
            tags.push(talent.type === 'elemental_skill' ? 'skill' : 'burst')
          }
        }
      }
      const appliesTo = elements.length ? elements : (tags.length ? tags : ['all'])
      let m
      if ((m = sentence.match(/基础攻击力(?:提升|提高)(?:了)?\s*(\d+(?:\.\d+)?)\s*点/))) addBuff(source, `基础攻击力 +${m[1]}`, { baseAtkFlat: Number(m[1]) }, appliesTo, condition)
      if ((m = sentence.match(/(?<!基础)攻击力(?:提升|提高)(?:了)?\s*(\d+(?:\.\d+)?)\s*%/))) addBuff(source, `攻击力 +${m[1]}%`, { atkPct: Number(m[1]) }, appliesTo, condition)
      if ((m = sentence.match(/(?<!基础)攻击力(?:提升|提高)(?:了)?\s*(\d+(?:\.\d+)?)\s*点/))) addBuff(source, `攻击力 +${m[1]}`, { atkFlat: Number(m[1]) }, appliesTo, condition)
      if ((m = sentence.match(/生命值上限(?:提升|提高)(?:了)?\s*(\d+(?:\.\d+)?)\s*%/))) addBuff(source, `生命值上限 +${m[1]}%`, { hpPct: Number(m[1]) }, appliesTo, condition)
      if ((m = sentence.match(/防御力(?:提升|提高)(?:了)?\s*(\d+(?:\.\d+)?)\s*%/))) addBuff(source, `防御力 +${m[1]}%`, { defPct: Number(m[1]) }, appliesTo, condition)
      if ((m = sentence.match(/防御力(?:提升|提高)(?:了)?\s*(\d+(?:\.\d+)?)\s*点/))) addBuff(source, `防御力 +${m[1]}`, { defFlat: Number(m[1]) }, appliesTo, condition)
      if ((m = sentence.match(/元素精通(?:提升|提高)(?:了)?\s*(\d+(?:\.\d+)?)/))) addBuff(source, `元素精通 +${m[1]}`, { em: Number(m[1]) }, appliesTo, condition)
      if ((m = sentence.match(/暴击率(?:提升|提高)(?:了)?\s*(\d+(?:\.\d+)?)\s*%/))) addBuff(source, `暴击率 +${m[1]}%`, { critRate: Number(m[1]) }, appliesTo, condition)
      if ((m = sentence.match(/暴击伤害(?:提升|提高)(?:了)?\s*(\d+(?:\.\d+)?)\s*%/))) addBuff(source, `暴击伤害 +${m[1]}%`, { critDMG: Number(m[1]) }, appliesTo, condition)
      if ((m = sentence.match(/元素充能效率(?:提升|提高)(?:了)?\s*(\d+(?:\.\d+)?)\s*%/))) addBuff(source, `元素充能效率 +${m[1]}%`, { er: Number(m[1]) }, appliesTo, condition)
      if ((m = sentence.match(/(?:造成的伤害|伤害)(?:提升|提高)(?:了)?\s*(\d+(?:\.\d+)?)\s*%/))) addBuff(source, `伤害 +${m[1]}%`, { dmgBonus: Number(m[1]) }, appliesTo, condition)
      if ((m = sentence.match(/伤害[^。；]{0,30}?提升值?相当于[^。；]{0,24}?(生命值上限|攻击力|防御力|元素精通)的?(\d+(?:\.\d+)?)\s*%/))) {
        const stat = { 生命值上限: 'hp', 攻击力: 'atk', 防御力: 'def', 元素精通: 'em' }[m[1]]
        const ratio = Number(m[2])
        const value = Number(panel?.[stat] || 0) * ratio / 100
        if (value > 0) addBuff(source, `基础伤害附加 +${Math.round(value)}（${m[2]}% ${m[1]}）`, { flatDamage: value }, ['all'], condition, { kind: 'quill' })
      }
      if ((m = sentence.match(/获得\s*(\d+(?:\.\d+)?)\s*%\s*(火|水|冰|雷|风|岩|草)?元素伤害加成/))) {
        const elem = m[2] ? ELEM_WORDS[m[2]] : elements[0]
        addBuff(source, `${m[2] || ''}元素伤害加成 +${m[1]}%`, { elementalDmg: Number(m[1]) }, elem ? [elem] : ['elemental'], condition)
      }
      if ((m = sentence.match(/抗性降低\s*(\d+(?:\.\d+)?)\s*%/))) addDebuff(source, `抗性 -${m[1]}%`, { resShred: Number(m[1]), element: elements[0] || undefined }, elements.length ? elements : ['all'], condition)
      if ((m = sentence.match(/防御力(?:降低|下降)\s*(\d+(?:\.\d+)?)\s*%/))) addDebuff(source, `防御力 -${m[1]}%`, { defShred: Number(m[1]) }, appliesTo, condition)
      if ((m = sentence.match(/(?:无视|无视?敌人)\s*(\d+(?:\.\d+)?)\s*%\s*防御力/))) addDebuff(source, `无视 ${m[1]}% 防御力`, { defShred: Number(m[1]) }, appliesTo, condition)
    }
  }

  // 技能倍率表里的自身增益行（如胡桃 E 攻击力提高 6.26% 生命值上限）
  const levels = { elemental_skill: Number(talentLevels?.skill) || 10, elemental_burst: Number(talentLevels?.burst) || 10 }
  for (const talent of talents || []) {
    if (!['elemental_skill', 'elemental_burst'].includes(talent.type)) continue
    const table = parseSkillTable(talent.skill_table || talent.table || talent)
    const level = levels[talent.type] || 10
    const indexLevel = Math.max(0, Math.min(14, level - 1))
    const rows = table.rows || []
    const capMap = {}
    for (const row of rows) {
      if (/上限/.test(row.label)) {
        const rawCap = String(row.values?.[indexLevel] || '')
        const capRatio = parseMultiplier(rawCap).value
        const capValue = /基础攻击力/.test(rawCap)
          ? Number(panel?.baseAtk || 0) * capRatio / 100
          : (/生命值/.test(rawCap) ? Number(panel?.hp || 0) * capRatio / 100 : parseNumber(rawCap))
        if (/攻击力/.test(row.label)) capMap.atk = capValue
        if (/防御力/.test(row.label)) capMap.def = capValue
      }
    }
    for (const row of rows) {
      const label = String(row.label || '')
      if (!/攻击力|生命值|防御力|元素精通|暴击率|暴击伤害|元素充能效率|伤害提升|抗性降低/.test(label)) continue
      if (/持续|冷却|次数|时间|能量|消耗|间隔|上限|治疗|护盾|附着|产球|转化|每点|每层|气氛值|月咏|草露|1名角色|2名角色/.test(label)) continue
      const raw = row.values?.[indexLevel] || ''
      if (/每点|每层/.test(raw)) continue
      const ratio = parseMultiplier(raw).value
      if (!ratio) continue
      const condition = `${talent.name_zh || '天赋'}：${label} ${raw}`
      const isPct = /%/.test(raw)
      const points = isPct ? 0 : parseNumber(raw)
      let stat = ''
      if (/攻击力/.test(label)) stat = 'atk'
      else if (/生命值/.test(label)) stat = 'hp'
      else if (/防御力/.test(label)) stat = 'def'
      else if (/元素精通/.test(label)) stat = 'em'
      else if (/暴击率/.test(label)) stat = 'critRate'
      else if (/暴击伤害/.test(label)) stat = 'critDMG'
      else if (/元素充能效率/.test(label)) stat = 'er'
      else if (/伤害提升/.test(label)) stat = 'dmg'
      if (!stat) continue
      const source = talent.name_zh || '自身天赋'
      if (stat === 'atk') {
        if (/比例/.test(label)) {
          let value = Number(panel?.baseAtk || 0) * ratio / 100
          if (capMap.atk) value = Math.min(value, capMap.atk)
          if (value > 0) addBuff(source, `攻击力 +${Math.round(value)}（${ratio}% 基础攻击力）`, { atkFlat: value }, ['all'], condition)
        } else if (/生命值上限/.test(raw)) {
          let value = Number(panel?.hp || 0) * ratio / 100
          if (capMap.atk) value = Math.min(value, capMap.atk)
          if (value > 0) addBuff(source, `攻击力 +${Math.round(value)}（${ratio}% 生命值上限）`, { atkFlat: value }, ['all'], condition)
        } else if (/防御力/.test(raw)) {
          let value = Number(panel?.def || 0) * ratio / 100
          if (capMap.atk) value = Math.min(value, capMap.atk)
          if (value > 0) addBuff(source, `攻击力 +${Math.round(value)}（${ratio}% 防御力）`, { atkFlat: value }, ['all'], condition)
        } else if (isPct) {
          addBuff(source, `攻击力 +${ratio}%`, { atkPct: ratio }, ['all'], condition)
        } else if (points) {
          addBuff(source, `攻击力 +${points}`, { atkFlat: points }, ['all'], condition)
        }
      } else if (stat === 'hp') {
        if (isPct) addBuff(source, `生命值上限 +${ratio}%`, { hpPct: ratio }, ['all'], condition)
        else if (points) addBuff(source, `生命值 +${points}`, { hpFlat: points }, ['all'], condition)
      } else if (stat === 'def') {
        if (isPct) addBuff(source, `防御力 +${ratio}%`, { defPct: ratio }, ['all'], condition)
        else if (points) addBuff(source, `防御力 +${points}`, { defFlat: points }, ['all'], condition)
      } else if (stat === 'em') {
        addBuff(source, `元素精通 +${points || ratio}`, { em: points || ratio }, ['all'], condition)
      } else if (stat === 'critRate') {
        addBuff(source, `暴击率 +${ratio}%`, { critRate: ratio }, ['all'], condition)
      } else if (stat === 'critDMG') {
        addBuff(source, `暴击伤害 +${ratio}%`, { critDMG: ratio }, ['all'], condition)
      } else if (stat === 'er') {
        addBuff(source, `元素充能效率 +${ratio}%`, { er: ratio }, ['all'], condition)
      } else if (stat === 'dmg') {
        addBuff(source, `伤害 +${ratio}%`, { dmgBonus: ratio }, ['all'], condition)
      }
    }
  }
  // 同一来源的相同数值去重（描述与技能表经常重复写一遍）
  const seen = new Set()
  return buffs.filter((buff) => {
    const sig = `${buff.source}|${JSON.stringify(buff.stats || buff.enemy || {})}`
    if (seen.has(sig)) return false
    seen.add(sig)
    return true
  })
}

const STACK_SKILL_TAGS = [
  [/普通攻击|普攻/, 'normal'],
  [/重击/, 'charged'],
  [/下落攻击/, 'plunge'],
  [/元素战技|战技/, 'skill'],
  [/元素爆发|爆发|坠日斩|燔天之时/, 'burst'],
]

function stackSkillTags(text) {
  return [...new Set(STACK_SKILL_TAGS.filter(([re]) => re.test(text)).map(([, tag]) => tag))]
}

function stackUnitStat(unit) {
  if (/生命值/.test(unit)) return 'hp'
  if (/防御力/.test(unit)) return 'def'
  if (/元素精通/.test(unit)) return 'em'
  if (/攻击力/.test(unit)) return 'atk'
  return ''
}

/**
 * 识别角色技能里的「每点/每层」参数，例如玛薇卡 Q 的「每点战意/2.9%攻击力」。
 * 只负责把参数、每点系数、上限和效果找出来；层数由玩家填写。
 */
export function detectCharacterParameters({ texts = [], talents = [] } = {}) {
  const params = new Map()
  const rows = []
  const ensure = (key, source) => {
    if (!params.has(key)) params.set(key, { key, label: key, max: 0, effects: [], sources: [] })
    const param = params.get(key)
    if (source && !param.sources.includes(source)) param.sources.push(source)
    return param
  }
  const pushEffect = (key, source, effect) => {
    const param = ensure(key, source)
    const signature = `${effect.label}|${effect.coefficient}|${effect.stat}|${effect.skillTags.join(',')}|${effect.cap || 0}`
    if (!param.effects.some((item) => item.signature === signature)) {
      param.effects.push({ ...effect, id: `${key}-${param.effects.length}`, signature, source })
    }
  }

  for (const talent of talents || []) {
    if (!['elemental_skill', 'elemental_burst'].includes(talent.type)) continue
    const table = parseSkillTable(talent.skill_table || talent.table || talent)
    for (const row of table.rows || []) {
      const label = String(row.label || '')
      const raw = String(row.values?.find((value) => String(value || '').trim()) || '')
      rows.push({ label, raw, source: talent.name_zh || '技能' })
      const m = raw.match(/每点\s*([^/／\s，。;；]{1,10})\s*[/／]\s*([\d.]+)\s*%\s*(攻击力|生命值上限|防御力|元素精通)?/)
      if (!m) continue
      const key = m[1].trim()
      const coefficient = Number(m[2])
      const unit = m[3] || ''
      const stat = stackUnitStat(unit)
      let effect
      if (stat) {
        effect = {
          label, coefficient, stat: 'flatDamage', sourceStat: stat,
          skillTags: stackSkillTags(`${label} ${talent.name_zh || ''}`),
          cap: 0, kind: 'flat',
        }
      } else if (/伤害/.test(label)) {
        effect = {
          label, coefficient, stat: 'dmgBonus',
          skillTags: stackSkillTags(`${label} ${talent.name_zh || ''}`),
          cap: 0, kind: 'bonus',
        }
      } else if (/攻击力/.test(label)) {
        effect = { label, coefficient, stat: 'atkPct', skillTags: stackSkillTags(label), cap: 0, kind: 'bonus' }
      } else if (/防御力/.test(label)) {
        effect = { label, coefficient, stat: 'defPct', skillTags: stackSkillTags(label), cap: 0, kind: 'bonus' }
      } else if (/暴击率/.test(label)) {
        effect = { label, coefficient, stat: 'critRate', skillTags: stackSkillTags(label), cap: 0, kind: 'bonus' }
      } else if (/暴击伤害/.test(label)) {
        effect = { label, coefficient, stat: 'critDMG', skillTags: stackSkillTags(label), cap: 0, kind: 'bonus' }
      }
      if (effect) pushEffect(key, talent.name_zh || '技能', effect)
    }
  }

  // 被动/命座里也可能写「每点…伤害提升 X%…至多 Y%」
  for (const entry of texts || []) {
    if (entry?.kind === 'talent') continue
    const raw = plainText(entry?.description)
    for (const sentence of raw.split(/[。；\n]/).map((item) => item.trim()).filter(Boolean)) {
      if (!/每点|每层/.test(sentence)) continue
      const knownKey = [...params.keys()].find((key) => sentence.includes(`每点${key}`) || sentence.includes(`每层${key}`))
      const keyMatch = sentence.match(/(?:每点|每层)\s*([^，。；\s]{1,10}?)(?=都|将|会|使|的|造成|提升|提高|，|。|；|\s|$)/)
      const pctMatch = sentence.match(/([\d.]+)\s*%/)
      if (!knownKey && !keyMatch) continue
      if (!pctMatch) continue
      const key = knownKey || keyMatch[1].trim()
      const coefficient = Number(pctMatch[1])
      if (!coefficient) continue
      let stat = ''
      if (/暴击伤害/.test(sentence)) stat = 'critDMG'
      else if (/暴击率/.test(sentence)) stat = 'critRate'
      else if (/攻击力/.test(sentence)) stat = 'atkPct'
      else if (/防御力/.test(sentence) && /降低|下降/.test(sentence)) stat = 'defShred'
      else if (/伤害/.test(sentence)) stat = 'dmgBonus'
      if (!stat) continue
      const capMatch = sentence.match(/至多[^。；]{0,30}?([\d.]+)\s*%/)
      const label = /暴击伤害/.test(sentence) ? '暴击伤害提升'
        : /暴击率/.test(sentence) ? '暴击率提升'
          : /防御力/.test(sentence) && /降低|下降/.test(sentence) ? '防御力降低'
            : /攻击力/.test(sentence) ? '攻击力提升' : '伤害提升'
      const effect = {
        label, coefficient, stat,
        skillTags: stackSkillTags(sentence), cap: capMatch ? Number(capMatch[1]) : 0,
        kind: stat === 'defShred' ? 'debuff' : 'bonus',
      }
      pushEffect(key, entry.name || '被动/命座', effect)
    }
  }

  for (const param of params.values()) {
    for (const row of rows) {
      if (!row.label.includes(`${param.key}上限`)) continue
      const max = parseNumber(row.raw)
      if (max > 0) param.max = max
    }
    // 文本里明确写「战意上限 200」的情况
    if (!param.max) {
      for (const entry of texts || []) {
        const text = plainText(entry?.description)
        const m = text.match(new RegExp(`${param.key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}上限[^0-9]{0,6}(\\d+)`))
        if (m) { param.max = Number(m[1]); break }
      }
    }
  }
  return [...params.values()].filter((param) => param.effects.length > 0)
}

/** 按玩家填写的层数生成实际增益；当前/推荐面板分别调用。 */
export function buildStackBuffs({ parameters = [], values = {}, panel = {}, disabled = [] } = {}) {
  const buffs = []
  for (const param of parameters || []) {
    const stacks = Math.max(0, Math.min(Number(param.max) || Infinity, Number(values?.[param.key]) || 0))
    if (!stacks) continue
    for (const effect of param.effects || []) {
      if (disabled.includes(effect.id)) continue
      const coefficient = Number(effect.coefficient) || 0
      if (!coefficient) continue
      const condition = `${param.key} ${stacks}${param.max ? `/${param.max}` : ''} 层 · ${effect.label}`
      if (effect.stat === 'flatDamage') {
        const value = Number(panel?.[effect.sourceStat] || 0) * coefficient / 100 * stacks
        if (value <= 0) continue
        const buff = makeBuff(`stack-${param.key}-${effect.id}`, `叠层 · ${param.key}`, `${effect.label} +${Math.round(value)}（每点 ${coefficient}%）`, { flatDamage: value }, ['all'], condition)
        buff.kind = 'stack'
        buff.selfBuff = true
        buffs.push(buff)
      } else if (effect.stat === 'defShred') {
        const buff = makeDebuff(`stack-${param.key}-${effect.id}`, `叠层 · ${param.key}`, `${effect.label} -${Math.min(effect.cap || Infinity, coefficient * stacks)}%`, { defShred: Math.min(effect.cap || Infinity, coefficient * stacks) }, ['all'], condition)
        buff.kind = 'stack'
        buff.selfBuff = true
        buffs.push(buff)
      } else {
        let value = coefficient * stacks
        if (effect.cap) value = Math.min(effect.cap, value)
        if (value <= 0) continue
        const buff = makeBuff(`stack-${param.key}-${effect.id}`, `叠层 · ${param.key}`, `${effect.label} +${Math.round(value * 100) / 100}%`, { [effect.stat]: value }, ['all'], condition)
        buff.kind = 'stack'
        buff.selfBuff = true
        buffs.push(buff)
      }
    }
  }
  return buffs
}

function sameBuffEffect(a, b) {
  if (a?.enemy || b?.enemy) {
    const ea = a?.enemy || {}
    const eb = b?.enemy || {}
    return Number(ea.resShred || 0) === Number(eb.resShred || 0)
      && Number(ea.defShred || 0) === Number(eb.defShred || 0)
      && Number(ea.vulnerability || 0) === Number(eb.vulnerability || 0)
      && (ea.element || 'all') === (eb.element || 'all')
  }
  const sa = a?.stats || {}
  const sb = b?.stats || {}
  const keys = new Set([...Object.keys(sa), ...Object.keys(sb)])
  if (keys.size === 0) return false
  for (const key of keys) {
    if (Math.abs(Number(sa[key] || 0) - Number(sb[key] || 0)) > 0.001) return false
  }
  return true
}

export const ELEMENTAL_RESONANCES = {
  pyro: { name: '热诚之火', label: '攻击力 +25%', stats: { atkPct: 25 } },
  hydro: { name: '愈疗之水', label: '生命值上限 +25%', stats: { hpPct: 25 } },
  dendro: { name: '蔓生之草', label: '元素精通 +50', stats: { em: 50 } },
  cryo: { name: '粉碎之冰', label: '暴击率 +15%（对冰元素影响/冻结目标）', stats: { critRate: 15 }, condition: '敌人处于冰元素影响或冻结状态' },
}

/**
 * 元素共鸣：只处理有伤害收益的四种。需要调用方确认队伍已满四人；
 * 同元素两人即可触发，两队组合可同时生效。
 */
export function elementalResonanceBuffs(elements = []) {
  const counts = new Map()
  for (const elem of elements || []) {
    if (!elem) continue
    counts.set(elem, (counts.get(elem) || 0) + 1)
  }
  const buffs = []
  for (const [elem, entry] of Object.entries(ELEMENTAL_RESONANCES)) {
    if ((counts.get(elem) || 0) < 2) continue
    buffs.push({
      id: `resonance-${elem}`,
      source: '元素共鸣',
      ownerUid: 'resonance',
      ownerName: '元素共鸣',
      label: `${entry.name}：${entry.label}`,
      stats: entry.stats,
      appliesTo: ['all'],
      enabled: true,
      kind: 'buff',
      condition: entry.condition || '队伍中有 2 名同元素角色',
    })
  }
  return buffs
}

export function buffAppliesToSkill(buff, skill) {
  if (buff.enabled === false) return false
  // 玩家判断优先：自身增益与文本自动识别项默认全部生效，不再由机器按技能标签排除。
  if (buff.selfBuff || buff.kind === 'auto') return true
  if (Array.isArray(buff.reactionTypes) && buff.reactionTypes.length > 0) {
    const reaction = skill.reaction || 'none'
    if (!buff.reactionTypes.includes(reaction)) return false
  }
  const tags = Array.isArray(buff.appliesTo) && buff.appliesTo.length ? buff.appliesTo : ['all']
  if (tags.includes('all')) return true
  const skillTags = new Set([...(skill.tags || []), skill.element, skill.damageType].filter(Boolean))
  return tags.some((tag) => skillTags.has(tag))
}

export function debuffAppliesToSkill(debuff, skill) {
  // 自动识别 / 自身减益同样交给玩家判断，不按元素再排除
  if (debuff.selfBuff || debuff.kind === 'auto') return true
  if (debuff.enemy?.element && debuff.enemy.element !== 'all') return debuff.enemy.element === skill.element
  return true
}

/** 汇总队伍增益；自身增益与文本自动识别项默认保留，由玩家在界面逐条取消。 */
export function collectTeamBuffs(teammates = [], skill) {
  const active = []
  for (const [index, teammate] of (teammates || []).entries()) {
    for (const entry of collectTeammateBuffs(teammate)) {
      if (!buffAppliesToSkill(entry, skill)) continue
      if (entry.kind === 'debuff' && !debuffAppliesToSkill(entry, skill)) continue
      active.push({ ...entry, id: `${teammate?.uid || index}:${entry.id}`, ownerUid: teammate?.uid || String(index), ownerName: teammate?.name || '' })
    }
    for (const manual of teammate?.manualBuffs || []) {
      if (buffAppliesToSkill(manual, skill)) active.push({ ...manual, id: `${teammate?.uid || index}:${manual.id}`, ownerUid: teammate?.uid || String(index), ownerName: teammate?.name || '' })
    }
  }
  return active
}

// ── 伤害计算 ────────────────────────────────────────────────────────

const AMPLIFYING = { vaporize: 1.5, vaporizeStrong: 2, melt: 1.5, meltStrong: 2 }
const TRANSFORMATIVE = {
  overload: 2.75, electroCharged: 2.0, bloom: 2.0, hyperbloom: 3.0, burgeon: 3.0, swirl: 1.2, lunarBloom: 1.0,
}

export function reactionMultiplier(reaction, em = 0, bonus = 0) {
  if (!reaction || reaction === 'none') return 1
  const base = AMPLIFYING[reaction] || TRANSFORMATIVE[reaction] || 1
  if (base === 1) return 1
  const isAmplifying = reaction in AMPLIFYING
  const emBonus = isAmplifying
    ? 2.78 * em / (em + 1400)
    : 16 * em / (em + 2000)
  return base * (1 + emBonus + Number(bonus || 0) / 100)
}

function sumBuffs(buffs, skill) {
  const panelDelta = { dmgBonus: {} }
  const enemy = { resShred: 0, defShred: 0, vulnerability: 0 }
  let flatDamage = 0
  let reactionFlat = 0
  for (const buff of buffs) {
    if (buff.enabled === false) continue
    if (!buffAppliesToSkill(buff, skill)) continue
    if (buff.enemy && !debuffAppliesToSkill(buff, skill)) continue
    if (buff.enemy) {
      enemy.resShred += Number(buff.enemy.resShred || 0)
      enemy.defShred += Number(buff.enemy.defShred || 0)
      enemy.vulnerability += Number(buff.enemy.vulnerability || 0)
      continue
    }
    const stats = buff.stats || {}
    for (const [key, value] of Object.entries(stats)) {
      if (key === 'flatDamage') {
        const hits = Math.min(Number(skill.hits) || 1, Number(buff.hits) || Number(skill.hits) || 1)
        flatDamage += Number(value || 0) * hits
      } else if (key === 'reactionFlat') {
        reactionFlat += Number(value || 0)
      } else if (key === 'dmgBonus') {
        panelDelta.dmgBonus[skill.element] = (panelDelta.dmgBonus[skill.element] || 0) + Number(value || 0)
      } else if (key === 'elementalDmg') {
        panelDelta.dmgBonus[skill.element] = (panelDelta.dmgBonus[skill.element] || 0) + Number(value || 0)
      } else if (key === 'physicalDmg') {
        panelDelta.dmgBonus.physical = (panelDelta.dmgBonus.physical || 0) + Number(value || 0)
      } else {
        panelDelta[key] = (panelDelta[key] || 0) + Number(value || 0)
      }
    }
  }
  return { panelDelta, enemy, flatDamage, reactionFlat }
}

/**
 * 计算一次技能落点的期望伤害。
 * @param {object} panel 面板
 * @param {object} skill { multiplier, scalingStat, element, damageType, tags, hits }
 * @param {object[]} buffs 生效的增益/减益
 * @param {object} options { enemyLevel, enemyRes, reaction, defIgnore }
 */
export function computeDamage(panel, skill, buffs = [], options = {}) {
  const { panelDelta, enemy, flatDamage, reactionFlat } = sumBuffs(buffs, skill)
  const stats = { ...panel, dmgBonus: { ...panel.dmgBonus } }
  applyStatDelta(stats, panelDelta)
  const element = skill.element || 'physical'
  const damageType = skill.damageType || (element === 'physical' ? 'physical' : 'elemental')
  const dmgBonus = damageType === 'physical'
    ? Number(stats.dmgBonus.physical || 0) + Number(stats.normalDmg || 0) * (skill.tags?.includes('normal') ? 1 : 0)
      + Number(stats.chargedDmg || 0) * (skill.tags?.includes('charged') ? 1 : 0)
    : Number(stats.dmgBonus[element] || 0)
      + Number(stats.skillDmg || 0) * (skill.tags?.includes('skill') ? 1 : 0)
      + Number(stats.burstDmg || 0) * (skill.tags?.includes('burst') ? 1 : 0)
      + Number(stats.normalDmg || 0) * (skill.tags?.includes('normal') ? 1 : 0)
      + Number(stats.chargedDmg || 0) * (skill.tags?.includes('charged') ? 1 : 0)
      + Number(stats.plungeDmg || 0) * (skill.tags?.includes('plunge') ? 1 : 0)
  // 通用伤害加成与元素/物理加成分开；这里 dmgBonus 是「对该元素/类型」的合计
  const base = (Number(stats[skill.scalingStat] || 0) * Number(skill.multiplier || 0) / 100) + flatDamage
  const critRate = clampPercent(stats.critRate)
  const critDMG = Math.max(0, Number(stats.critDMG) || 0)
  const critMultiplier = 1 + (critRate / 100) * (critDMG / 100)
  const charLevel = Number(stats.level) || 90
  const enemyLevel = Math.max(1, Number(options.enemyLevel) || 90)
  const defShred = Math.max(0, Math.min(100, Number(enemy.defShred) || 0))
  const defIgnore = Math.max(0, Math.min(100, Number(options.defIgnore) || 0))
  const defMultiplier = (charLevel + 100) / ((charLevel + 100) + (enemyLevel + 100) * (1 - defShred / 100) * (1 - defIgnore / 100))
  const enemyRes = Number(options.enemyRes ?? 10)
  const res = enemyRes - enemy.resShred
  const resMultiplier = res >= 0 ? 1 - res / 100 : 1 - res / 200
  const reactionMult = reactionMultiplier(options.reaction, stats.em, stats.reactionBonus)
  const vulnerability = 1 + Math.max(0, enemy.vulnerability) / 100
  const common = (1 + dmgBonus / 100) * defMultiplier * Math.max(0, resMultiplier) * reactionMult * vulnerability
  // 月曜/绽放的「附加基础伤害」（苍色祷歌）不享受增伤与精通/反应增伤，单独加在反应伤害区
  const reactionExtra = (options.reaction && options.reaction !== 'none')
    ? reactionFlat * Math.max(0, resMultiplier) * vulnerability
    : 0
  const nonCrit = base * common + reactionExtra
  const crit = base * common * (1 + critDMG / 100) + reactionExtra
  const expected = base * common * critMultiplier + reactionExtra
  return {
    base,
    dmgBonus,
    critRate,
    critDMG,
    critMultiplier,
    defMultiplier,
    resMultiplier,
    reactionMultiplier: reactionMult,
    nonCrit,
    crit,
    expected,
    stats,
    enemy,
    flatDamage,
    reactionFlat,
    reactionExtra,
  }
}

/** 每一条有效副词条的边际期望收益（成长性权重的量化来源）。 */
export function marginalStatGains(panel, skill, buffs = [], options = {}) {
  const base = computeDamage(panel, skill, buffs, options).expected
  const rows = []
  for (const [key, roll] of Object.entries(AVG_ROLL)) {
    const next = { ...panel, dmgBonus: { ...panel.dmgBonus } }
    if (key === 'hp_' || key === 'hp') applyStatDelta(next, { hpPct: key.endsWith('_') ? roll : 0, hpFlat: key === 'hp' ? roll : 0 })
    else if (key === 'atk_' || key === 'atk') applyStatDelta(next, { atkPct: key.endsWith('_') ? roll : 0, atkFlat: key === 'atk' ? roll : 0 })
    else if (key === 'def_' || key === 'def') applyStatDelta(next, { defPct: key.endsWith('_') ? roll : 0, defFlat: key === 'def' ? roll : 0 })
    else if (key === 'eleMas') next.em += roll
    else if (key === 'critRate_') next.critRate += roll
    else if (key === 'critDMG_') next.critDMG += roll
    else if (key === 'enerRech_') next.er += roll
    const value = computeDamage(next, skill, buffs, options).expected
    rows.push({ key, roll, gain: value - base, gainPct: base ? (value - base) / base * 100 : 0 })
  }
  const max = Math.max(0.000001, ...rows.map((row) => row.gain))
  return rows.map((row) => ({ ...row, weight: Math.max(0, Math.min(1, row.gain / max)) })).sort((a, b) => b.gain - a.gain)
}

// ── 队友面板（按账号 GOOD 装备估算） ────────────────────────────────

const ASC_STAT_KEY = {
  生命值: 'hp_', 攻击力: 'atk_', 防御力: 'def_', 元素精通: 'eleMas',
  暴击率: 'critRate_', 暴击伤害: 'critDMG_', 元素充能效率: 'enerRech_',
  治疗加成: 'heal_', 物理伤害加成: 'physical_dmg_',
  火元素伤害加成: 'pyro_dmg_', 水元素伤害加成: 'hydro_dmg_', 冰元素伤害加成: 'cryo_dmg_',
  雷元素伤害加成: 'electro_dmg_', 风元素伤害加成: 'anemo_dmg_', 岩元素伤害加成: 'geo_dmg_', 草元素伤害加成: 'dendro_dmg_',
}

function parseAscension(row) {
  const text = String(row?.ascension_stats || '')
  const value = parseNumber(text)
  if (!value) return null
  const key = Object.entries(ASC_STAT_KEY).find(([label]) => String(row?.ascension_stat || '').includes(label))?.[1]
  return key ? { key, value } : null
}

function baseStatsAtLevel(row, level = 90) {
  const lv = Number(level) || 90
  const pick = lv >= 90 ? '90' : lv >= 80 ? '80' : '80'
  const scale = lv < 80 ? Math.max(0.35, lv / 80) : 1
  return {
    hp: Number(row?.[`hp_${pick}`] || 0) * scale,
    atk: Number(row?.[`atk_${pick}`] || 0) * scale,
    def: Number(row?.[`def_${pick}`] || 0) * scale,
  }
}

function weaponStatsAtLevel(weapon, level = 90) {
  const base = Number(weapon?.maxBaseAtk || weapon?.baseAtk || 0)
  const lvScale = Math.min(1, (Number(level) || 90) / 90)
  const baseAtk = Number(weapon?.maxBaseAtk || 0) > 0
    ? Number(weapon.maxBaseAtk) * (0.25 + 0.75 * lvScale)
    : Number(weapon?.baseAtk || 0)
  const label = String(weapon?.secondaryStat || '')
  const key = Object.entries(ASC_STAT_KEY).find(([name]) => label.includes(name))?.[1] || ''
  const value = parseNumber(weapon?.maxSecondaryValue ?? weapon?.secondaryStatValue) * (key.endsWith('_') ? 1 : 1)
  return { baseAtk, key, value, raw: base }
}

function applyArtifactTotalsToPanel(panel, totals) {
  const delta = totalsToDelta(totals)
  applyStatDelta(panel, delta)
  return panel
}

function selfSetStatsForTeammate(setCounts, element) {
  const { stats } = setSelfStats(setCounts, { element })
  return stats
}

/** 用本地角色/武器/圣遗物数据估算队友面板；没有 API 面板时也能得到合理的增益基数。 */
export function buildTeammatePanel({
  charRow, weapon, artifacts = [], level = 90, element = 'pyro', setOverride = null, talentLevels = {}, mainStatTable,
}) {
  const base = baseStatsAtLevel(charRow, level)
  const w = weaponStatsAtLevel(weapon, level)
  const panel = emptyPanel(level)
  panel.baseHp = base.hp
  panel.baseAtk = base.atk + w.baseAtk
  panel.baseDef = base.def
  panel.hp = base.hp
  panel.atk = panel.baseAtk
  panel.def = base.def
  panel.critRate = BASE_CRIT_RATE
  panel.critDMG = BASE_CRIT_DMG
  panel.er = 100
  panel.element = element
  const asc = parseAscension(charRow)
  if (asc) {
    if (asc.key === 'hp_') panel.hp += panel.baseHp * asc.value / 100
    else if (asc.key === 'atk_') panel.atk += panel.baseAtk * asc.value / 100
    else if (asc.key === 'def_') panel.def += panel.baseDef * asc.value / 100
    else if (asc.key === 'critRate_') panel.critRate += asc.value
    else if (asc.key === 'critDMG_') panel.critDMG += asc.value
    else if (asc.key === 'enerRech_') panel.er += asc.value
    else if (asc.key === 'eleMas') panel.em += asc.value
    else if (asc.key.endsWith('_dmg_')) panel.dmgBonus[asc.key.slice(0, -5)] += asc.value
    else if (asc.key === 'physical_dmg_') panel.dmgBonus.physical += asc.value
  }
  if (w.key === 'critRate_') panel.critRate += w.value
  else if (w.key === 'critDMG_') panel.critDMG += w.value
  else if (w.key === 'enerRech_') panel.er += w.value
  else if (w.key === 'eleMas') panel.em += w.value
  else if (w.key === 'atk_') panel.atk += panel.baseAtk * w.value / 100
  else if (w.key === 'hp_') panel.hp += panel.baseHp * w.value / 100
  else if (w.key === 'def_') panel.def += panel.baseDef * w.value / 100
  else if (w.key && panel.dmgBonus[w.key.slice(0, -5)] != null) panel.dmgBonus[w.key.slice(0, -5)] += w.value

  const totals = {}
  for (const artifact of artifacts || []) {
    const main = mainStatNumber(mainStatTable || artifact?.mainStatTable || {}, artifact?.rarity, artifact?.level, artifact?.mainStatKey)
    if (main != null && artifact?.mainStatKey) totals[artifact.mainStatKey] = (totals[artifact.mainStatKey] || 0) + main
    for (const sub of artifact?.substats || []) {
      if (sub?.key) totals[sub.key] = (totals[sub.key] || 0) + (Number(sub.value) || 0)
    }
  }
  applyArtifactTotalsToPanel(panel, totals)

  const counts = setOverride && Object.keys(setOverride).length ? setOverride : artifactSetCounts(artifacts)
  const setStats = selfSetStatsForTeammate(counts, element)
  applySetDelta(panel, setStats)
  panel.setCounts = counts
  panel.talentLevels = talentLevels
  return panel
}

/** UI 辅助：把一条技能选项变成计算输入，默认普通攻击/战技/爆发标签。 */
export function skillInput(option, overrides = {}) {
  const element = overrides.element || option.element || 'physical'
  const damageType = overrides.damageType || (element === 'physical' ? 'physical' : 'elemental')
  return {
    ...option,
    element,
    damageType,
    multiplier: Number(overrides.multiplier ?? option.multiplier) || 0,
    scalingStat: overrides.scalingStat || option.scalingStat || 'atk',
    tags: overrides.tags || option.tags || [],
    hits: Number(overrides.hits || option.hits || 1) || 1,
  }
}
