/**
 * trainCalcMath.js — 养成计算器的纯逻辑层（无 React、无 IO，node 可直接单测）
 *
 * 职责：
 *   1. 把「等级区间 / 账号数据」换算成材料需求清单
 *      （computeCharacterTotals / computeWeaponTotals）
 *   2. 结合用户「已有数量」算出还需获取多少（computePlan），
 *      含 3:1 合成折算与固有天赋「合成加成」
 *   3. 合成加成描述解析（parseCraftBonus）与武器材料系列归类（buildWeaponMatIndex）
 *
 * 需求行（row）统一形状：
 *   { key, name, count, kind, rarity?, series?, tier?, virtual?, optional? }
 *   · key      —— 唯一键（DB 材料为数字 id 的字符串形式；虚拟行为 'exp'）
 *   · series   —— 可 3:1 合成的系列标识；null 表示不参与折算（摩拉/特产/Boss/周本等）
 *   · tier     —— 系列内阶数（从 1 起，1 = 最低阶）
 *   · optional —— 只用于「已有」输入、本身不是需求（如武器精锻矿）
 *
 * ⚠️ 折算数值为「期望值」：合成加成按概率折算（返还 p → 每次合成期望消耗 3-p 个低阶），
 *    因此「还需获取」可能是小数，UI 展示时向上取整。
 */

import {
  MORA, CROWN, WANDERER, ADVENTURER, HERO, EXP_VALUE, WEAPON_ORES,
  LEVEL_COSTS, TALENT_COSTS, TRAVELER_LEVEL_COSTS, TRAVELER_TALENT_COSTS,
  LEVEL_NODES, TALENT_NODES, TRAVELER_SHARED, TRAVELER_MATS_BY_ELEM, TRAVELER_ELEMENTS,
  WEAPON_NODES, WEAPON_MAX_LEVEL, WEAPON_EXP_BY_RARITY, WEAPON_ASCENSION_TABLE,
  WEAPON_MORA_PER_EXP, CRAFT_RATIO, CRAFT_BONUS_EFFECT, CRAFT_BONUS_CATEGORY,
  DOMAIN_SOURCES, LEYLINE_SOURCES, BOSS_SOURCES, RESIN_MINUTES_PER_POINT,
} from './trainCalcData.js'

// 账号数据中的元素英文名 → 元素ID（用于旅行者元素变体匹配）
export const ACCOUNT_ELEM_TO_ID = { Pyro: 1, Hydro: 2, Anemo: 3, Electro: 4, Dendro: 5, Cryo: 6, Geo: 7 }

// 固有天赋使普通攻击等级 +1 的角色（目前仅达达利亚「永无谢幕」）
export const NORMAL_ATK_PLUS_ONE_CHARS = ['达达利亚']

// ═══════════════════════════════════════
// 基础换算
// ═══════════════════════════════════════

/** 等级映射到进度条节点索引（取不超过实际等级的最大节点） */
export function nodeIndexForLevel(nodes, level) {
  for (let i = nodes.length - 1; i >= 0; i--) {
    if (level >= nodes[i]) return i
  }
  return 0
}

/**
 * 基础技能等级 = 账号显示等级 - 命座加成(-3) - 固有天赋加成(-1)
 * slotIdx: 0=普攻 1=战技 2=爆发
 */
export function baseSkillLevel(level, slotIdx, constellation, normalPassiveBonus) {
  let lv = Number(level) || 1
  if (slotIdx === 0 && normalPassiveBonus) lv -= 1
  if (slotIdx === 1 && constellation >= 3) lv -= 3
  if (slotIdx === 2 && constellation >= 5) lv -= 3
  return Math.max(1, Math.min(10, lv))
}

/** 武器等级节点（按稀有度截断：1★/2★ 上限 70） */
export function weaponNodesFor(rarity) {
  const max = WEAPON_MAX_LEVEL[rarity] || 90
  return WEAPON_NODES.filter(n => n <= max)
}

/** 武器从 fromLevel 升到 toLevel 所需经验 */
export function weaponExpBetween(rarity, fromLevel, toLevel) {
  const table = WEAPON_EXP_BY_RARITY[rarity]
  if (!table) return 0
  const max = WEAPON_MAX_LEVEL[rarity] || 90
  const a = Math.max(1, Math.min(fromLevel, max))
  const b = Math.max(1, Math.min(toLevel, max))
  let sum = 0
  for (let l = a; l < b; l++) sum += table[l - 1] || 0
  return sum
}

/** 在账号数据中查找与当前角色匹配的角色（旅行者按元素变体匹配） */
export function findAccountChar(accountData, selectedChar, travelerElement) {
  const list = accountData?.characters?.data?.list || []
  if (!list.length) return null
  const name = selectedChar?.name_zh || ''
  const isTraveler = selectedChar?.character_type === 'traveler' || name.startsWith('旅行者')
  if (isTraveler) {
    const travelers = list.filter(c => (c.name || '').includes('旅行者') || c.name === '空' || c.name === '荧')
    if (!travelers.length) return null
    const preferred = travelers.find(c => ACCOUNT_ELEM_TO_ID[c.element] === travelerElement)
    return preferred || travelers[0]
  }
  return list.find(c => (c.name || '') === name) || null
}

// ═══════════════════════════════════════
// 合成加成（固有天赋）
// ═══════════════════════════════════════

/**
 * 解析「合成加成」固有天赋描述
 * @returns {{ name:string, category:string, effect:string, rate:number, text:string }|null}
 */
export function parseCraftBonus(name, description) {
  const text = String(description || '').replace(/\[[^\]]*\]/g, '')
  if (!text.includes('合成')) return null
  let category = null
  if (text.includes('合成角色与武器培养素材')) category = CRAFT_BONUS_CATEGORY.COMMON
  else if (text.includes('合成武器突破素材')) category = CRAFT_BONUS_CATEGORY.WEAPON_ASC
  else if (text.includes('合成角色天赋素材')) category = CRAFT_BONUS_CATEGORY.TALENT
  if (!category) return null

  const m = text.match(/(\d+(?:\.\d+)?)\s*%/)
  const rate = m ? Number(m[1]) / 100 : 0
  if (!rate) return null

  let effect = null
  if (text.includes('返还部分合成材料')) effect = CRAFT_BONUS_EFFECT.REFUND
  else if (text.includes('2倍产出') || text.includes('两倍产出')) effect = CRAFT_BONUS_EFFECT.DOUBLE
  else if (text.includes('额外产生一份')) effect = CRAFT_BONUS_EFFECT.RANDOM
  if (!effect) return null

  return { name, category, effect, rate, text }
}

/**
 * 合成加成 → 折算系数
 *   craftsPerUnit  —— 产出 1 个高阶素材需要合成几次
 *   consumePerCraft—— 每次合成消耗几个低阶素材
 *   helps          —— 是否对「当前所需系列」真正减负
 *                     （额外随机天赋书给的是别的系列、且游戏内无法跨系列转换 → false）
 */
export function bonusFactor(bonus) {
  if (!bonus) return { craftsPerUnit: 1, consumePerCraft: CRAFT_RATIO, helps: false, effect: null, rate: 0 }
  if (bonus.effect === CRAFT_BONUS_EFFECT.REFUND) {
    return { craftsPerUnit: 1, consumePerCraft: CRAFT_RATIO - bonus.rate, helps: true, effect: bonus.effect, rate: bonus.rate }
  }
  if (bonus.effect === CRAFT_BONUS_EFFECT.DOUBLE) {
    return { craftsPerUnit: 1 / (1 + bonus.rate), consumePerCraft: CRAFT_RATIO, helps: true, effect: bonus.effect, rate: bonus.rate }
  }
  return { craftsPerUnit: 1, consumePerCraft: CRAFT_RATIO, helps: false, effect: bonus.effect, rate: bonus.rate }
}

/** 合成 n 个高阶素材「期望」消耗的低阶素材数量 */
export function lowTierCost(n, factor) {
  return n * (factor?.craftsPerUnit ?? 1) * (factor?.consumePerCraft ?? CRAFT_RATIO)
}

/** 素材类别 → 合成加成类别（null = 该类无加成角色，但仍可 3:1 合成） */
export function bonusCategoryForKind(kind) {
  switch (kind) {
    case 'talentBook': return CRAFT_BONUS_CATEGORY.TALENT
    case 'weaponAsc': return CRAFT_BONUS_CATEGORY.WEAPON_ASC
    case 'talentCommon':
    case 'weaponElite':
    case 'weaponCommon':
    case 'common': return CRAFT_BONUS_CATEGORY.COMMON
    default: return null
  }
}

// ═══════════════════════════════════════
// 需求清单：角色
// ═══════════════════════════════════════

function makeCollector() {
  const map = new Map()
  return {
    map,
    add(id, name, count, meta = {}) {
      if (!id || !count) return
      const key = String(id)
      const cur = map.get(key)
      if (cur) { cur.count += count; return }
      map.set(key, {
        key, id, name, count,
        rarity: meta.rarity ?? null,
        series: meta.series ?? null,
        tier: meta.tier ?? null,
        kind: meta.kind || 'material',
      })
    },
  }
}

/**
 * 角色材料需求
 * @param {object} mats   见 trainCalcRepo.loadCharacterMats
 * @param {{level:number[],normal:number[],skill:number[],burst:number[]}} ranges 节点索引区间
 * @param {object} selectedChar 角色行（用于旅行者判定）
 */
export function computeCharacterTotals(mats, ranges, selectedChar) {
  if (!mats) return null
  if (mats.isEmpty) return { rows: [], exp: 0, empty: true }

  const isTraveler = !!mats.isTraveler
  const { map, add } = makeCollector()
  let expTotal = 0

  function addBooks(cost) {
    if (cost.wanderer) { add(WANDERER, '流浪者的经验', cost.wanderer, { kind: 'expBook', rarity: 2 }); expTotal += cost.wanderer * EXP_VALUE[WANDERER] }
    if (cost.adventurer) { add(ADVENTURER, '冒险家的经验', cost.adventurer, { kind: 'expBook', rarity: 3 }); expTotal += cost.adventurer * EXP_VALUE[ADVENTURER] }
    if (cost.hero) { add(HERO, '大英雄的经验', cost.hero, { kind: 'expBook', rarity: 4 }); expTotal += cost.hero * EXP_VALUE[HERO] }
  }

  const levelTable = isTraveler ? TRAVELER_LEVEL_COSTS : LEVEL_COSTS
  const talentTable = isTraveler ? TRAVELER_TALENT_COSTS : TALENT_COSTS
  const [lMin, lMax] = ranges.level

  // ── 角色等级 ──
  const gemSeries = mats.gems?.[0] ? `gem:${mats.gems[0].material_id}` : null
  const ascCommonSeries = mats.commons?.[0] ? `cm:${mats.commons[0].material_id}` : null
  for (let i = lMin; i < lMax; i++) {
    const cost = levelTable[i]
    if (!cost) continue
    add(MORA, '摩拉', cost.mora, { kind: 'mora', rarity: 3 })
    addBooks(cost)
    if (cost.specialty && mats.specialty) add(mats.specialty.material_id, mats.specialty.name_zh, cost.specialty, { kind: 'specialty', rarity: mats.specialty.rarity })
    if (cost.boss && mats.boss) add(mats.boss.material_id, mats.boss.name_zh, cost.boss, { kind: 'boss', rarity: mats.boss.rarity })
    if (cost.gems) {
      cost.gems.forEach((qty, idx) => {
        const m = mats.gems?.[idx]
        if (qty && m) add(m.material_id, m.name_zh, qty, { kind: 'gem', rarity: m.rarity ?? 2 + idx, series: gemSeries, tier: idx + 1 })
      })
    }
    if (cost.commons) {
      cost.commons.forEach((qty, idx) => {
        const m = mats.commons?.[idx]
        if (qty && m) add(m.material_id, m.name_zh, qty, { kind: 'common', rarity: m.rarity ?? 1 + idx, series: ascCommonSeries, tier: idx + 1 })
      })
    }
  }

  // ── 三项技能 ──
  const bookSeriesBase = mats.talentBooks?.[0]?.material_id
  const talentCommonSeries = mats.talentCommons?.[0] ? `tc:${mats.talentCommons[0].material_id}` : null

  function addTalent(range, skillType) {
    for (let i = range[0]; i < range[1]; i++) {
      const cost = talentTable[i]
      if (!cost) continue
      add(MORA, '摩拉', cost.mora, { kind: 'mora', rarity: 3 })
      if (cost.book && isTraveler) {
        const [typeIdx, rarity, qty] = cost.book
        const bookMap = (skillType === 'normal' && mats.travelerNormalBookMap) ? mats.travelerNormalBookMap : mats.travelerBookMap
        const book = bookMap?.[typeIdx]?.[rarity]
        if (book && qty) {
          // 同一系列用「该系列 2★ 书的 id」作系列键，保证同名材料不会因来源不同被拆成两组
          const base = bookMap?.[typeIdx]?.[2]?.material_id ?? `t${typeIdx}`
          add(book.material_id, book.name_zh, qty, { kind: 'talentBook', rarity, series: `tb:${base}`, tier: rarity - 1 })
        }
      } else if (cost.books) {
        cost.books.forEach((qty, idx) => {
          const m = mats.talentBooks?.[idx]
          if (qty && m) add(m.material_id, m.name_zh, qty, { kind: 'talentBook', rarity: m.rarity ?? 2 + idx, series: `tb:${bookSeriesBase}`, tier: idx + 1 })
        })
      }
      if (cost.commons) {
        const commonsArr = (skillType === 'normal' && mats.travelerNormalCommons) ? mats.travelerNormalCommons : mats.talentCommons
        const seriesKey = (skillType === 'normal' && mats.travelerNormalCommons)
          ? (commonsArr[0] ? `tc:${commonsArr[0].material_id}` : null)
          : talentCommonSeries
        cost.commons.forEach((qty, idx) => {
          const m = commonsArr?.[idx]
          if (qty && m) add(m.material_id, m.name_zh, qty, { kind: 'talentCommon', rarity: m.rarity ?? 1 + idx, series: seriesKey, tier: idx + 1 })
        })
      }
      if (cost.weekly && mats.weeklyBoss) {
        let w = cost.weekly
        // 火元素旅行者：6~10级每级只用1个周本材料
        if (isTraveler && mats.travelerElement === 1 && i >= 6) w = 1
        const weeklyMat = (skillType === 'normal' && mats.travelerNormalWeekly) ? mats.travelerNormalWeekly : mats.weeklyBoss
        add(weeklyMat.material_id, weeklyMat.name_zh, w, { kind: 'weekly', rarity: weeklyMat.rarity })
      }
      if (cost.crown) add(CROWN, '智识之冕', cost.crown, { kind: 'crown', rarity: 5 })
    }
  }
  addTalent(ranges.normal, 'normal')
  addTalent(ranges.skill, 'skill')
  addTalent(ranges.burst, 'burst')

  // 不生成「经验值」需求行：经验已由三本经验书承载（与武器把经验折成精锻矿同一思路）
  const rows = [...map.values()]
  return { rows: sortRows(rows), exp: expTotal, empty: false }
}

// ═══════════════════════════════════════
// 需求清单：武器
// ═══════════════════════════════════════

/**
 * 武器突破材料归类
 *
 * 每把武器有两套「通用掉落」系列（各 3 阶）：
 *   · 普通怪掉落：1★/2★/3★
 *   · 精英怪掉落：2★/3★/4★
 * 二者在 DB 里 type 都是「通用掉落」，靠星级无法完全区分（2★/3★ 各有一件）。
 * 游戏给每个 3 件套系列分配了连续的 3 个物品 id（且按 3 对齐），因此用 id//3 分块，
 * 含 1★ 的那一块是普通掉落，另一块是精英掉落。
 * 该规则已对 DB 内全部 253 把武器 × 2500 行数据回归验证（见 scripts/test-traincalc.mjs）。
 *
 * @param {Array} rows weapon_ascension_materials JOIN materials 的结果
 * @returns {{ asc:Object, elite:Object, common:Object, isEmpty?:boolean }}
 */
export function buildWeaponMatIndex(rows) {
  const list = rows || []
  const byRarity = { asc: {}, elite: {}, common: {} }
  if (!list.length) return { ...byRarity, isEmpty: true }

  const commons = list.filter(r => r.type === '通用掉落')
  const blocks = new Map()
  for (const r of commons) {
    const b = Math.floor((Number(r.material_id) || 0) / 3)
    if (!blocks.has(b)) blocks.set(b, [])
    blocks.get(b).push(r)
  }
  let commonBlock = null
  let eliteBlock = null
  for (const [, members] of blocks) {
    const minRarity = Math.min(...members.map(m => Number(m.rarity) || 99))
    if (minRarity <= 1) commonBlock = members
    else eliteBlock = members
  }
  // 兜底：只有一块时按星级拆分（1★/2★ 为普通，3★ 以上为精英）
  if (!commonBlock && !eliteBlock) return { ...byRarity, isEmpty: true }
  if (!eliteBlock && commons.length > 3) {
    const sorted = [...commons].sort((a, b) => a.rarity - b.rarity)
    commonBlock = sorted.slice(0, 3)
    eliteBlock = sorted.slice(3)
  }

  for (const r of list) {
    const rarity = Number(r.rarity) || 0
    if (r.type === '武器突破') byRarity.asc[rarity] = r
  }
  for (const r of commonBlock || []) byRarity.common[Number(r.rarity)] = r
  for (const r of eliteBlock || []) byRarity.elite[Number(r.rarity)] = r
  return byRarity
}

/**
 * 武器材料需求
 * @param {object} weapon { id, name_zh, rarity }
 * @param {object} mats   { asc:{}, elite:{}, common:{} }（buildWeaponMatIndex 结果）
 * @param {number[]} range 节点索引区间 [min, max]
 */
export function computeWeaponTotals(weapon, mats, range) {
  if (!weapon) return null
  if (mats?.isEmpty) return { rows: [], exp: 0, empty: true }

  const rarity = weapon.rarity || 4
  const nodes = weaponNodesFor(rarity)
  const table = WEAPON_ASCENSION_TABLE[rarity] || []
  const [iMinRaw, iMaxRaw] = range || [0, nodes.length - 1]
  const iMin = Math.max(0, Math.min(iMinRaw, nodes.length - 1))
  const iMax = Math.max(iMin, Math.min(iMaxRaw, nodes.length - 1))

  const fromLevel = nodes[iMin]
  const toLevel = nodes[iMax]
  const exp = weaponExpBetween(rarity, fromLevel, toLevel)
  const levelMora = Math.round(exp * WEAPON_MORA_PER_EXP)

  const { map, add } = makeCollector()
  const pick = (seriesKey, tier) => mats?.[seriesKey]?.[tier] || null

  let ascCoin = 0
  for (let t = iMin; t < iMax; t++) {
    // t = 0 是 Lv.1→20（不消耗突破材料）；t >= 1 对应突破表第 t-1 项
    const phase = t >= 1 ? table[t - 1] : null
    if (!phase) continue
    ascCoin += phase.coin || 0
    const ascMat = pick('asc', phase.asc[0])
    if (ascMat) add(ascMat.material_id, ascMat.name_zh, phase.asc[1], { kind: 'weaponAsc', rarity: phase.asc[0], series: 'weaponAsc', tier: phase.asc[0] - 1 })
    const eliteMat = pick('elite', phase.elite[0])
    if (eliteMat) add(eliteMat.material_id, eliteMat.name_zh, phase.elite[1], { kind: 'weaponElite', rarity: phase.elite[0], series: 'weaponElite', tier: phase.elite[0] - 1 })
    const commonMat = pick('common', phase.common[0])
    if (commonMat) add(commonMat.material_id, commonMat.name_zh, phase.common[1], { kind: 'weaponCommon', rarity: phase.common[0], series: 'weaponCommon', tier: phase.common[0] })
  }

  const moraInfo = mats?.mora
  const totalMora = ascCoin + levelMora
  if (totalMora) add(MORA, moraInfo?.name_zh || '摩拉', totalMora, { kind: 'mora', rarity: moraInfo?.rarity ?? 3 })

  const rows = [...map.values()]
  // 武器经验不单列需求行，而是换算成三种精锻矿（基准 精锻用魔矿 10,000）
  const ores = mats?.ores?.length ? mats.ores : WEAPON_ORES
  const oreCounts = expToOres(exp, ores)
  for (const ore of ores) {
    rows.push({
      key: String(ore.id), id: ore.id, name: ore.name, count: oreCounts[String(ore.id)] || 0,
      rarity: ore.rarity, image: ore.image || null, series: null, tier: null, kind: 'ore', oreExp: ore.exp,
    })
  }

  return { rows: sortRows(rows), exp, oreCounts, mora: totalMora, ascCoin, levelMora, empty: false, fromLevel, toLevel, nodes }
}

// ═══════════════════════════════════════
// 已有材料 → 还需获取
// ═══════════════════════════════════════

const toQty = v => (Number.isFinite(Number(v)) ? Math.max(0, Math.floor(Number(v))) : 0)

/** 各阶数量 → 最低阶口径的「价值」（3:1 或带加成时的 c:1） */
function valueOf(byTier, tiers, c) {
  let v = 0
  tiers.forEach((t, i) => { v += (byTier[t] || 0) * Math.pow(c, i) })
  return v
}

/**
 * 两遍折算：
 *   ① 自低阶向高阶 —— 低阶盈余按 c:1 折算上去
 *   ② 自高阶向低阶 —— 缺口逐阶级联，落到最低阶即为「还需价值」
 * @returns {{ value:number, crafts:Array, leftover:Object }}
 */
function cascade(need, pool, tiers, c) {
  const poolMap = new Map(tiers.map(t => [t, pool[t] || 0]))
  const needMap = new Map(tiers.map(t => [t, need[t] || 0]))
  const crafts = []
  const leftover = {}

  // ① 低阶盈余向上折算
  for (let i = 0; i < tiers.length - 1; i++) {
    const t = tiers[i]
    const next = tiers[i + 1]
    const surplus = Math.max(0, (poolMap.get(t) || 0) - (needMap.get(t) || 0))
    if (surplus <= 0) continue
    const canMake = Math.floor(surplus / c)
    if (canMake <= 0) continue
    poolMap.set(t, (poolMap.get(t) || 0) - canMake * c)
    poolMap.set(next, (poolMap.get(next) || 0) + canMake)
    crafts.push({ fromTier: t, toTier: next, count: canMake, lowCost: canMake * c })
  }

  // ② 高阶缺口向下级联
  let carry = 0
  let value = 0
  for (let i = tiers.length - 1; i >= 0; i--) {
    const t = tiers[i]
    const needHere = (needMap.get(t) || 0) + carry
    const haveHere = poolMap.get(t) || 0
    const diff = needHere - haveHere
    if (diff > 0) {
      if (i === 0) { value = diff; carry = 0 }
      else carry = diff * c
    } else {
      leftover[t] = haveHere - needHere
      carry = 0
    }
  }
  return { value, crafts, leftover }
}

/** 该系列该用哪种体力来源（材料本 / 无） */
function domainSourceForKind(kind) {
  if (kind === 'talentBook') return DOMAIN_SOURCES.talentBook
  if (kind === 'weaponAsc') return DOMAIN_SOURCES.weaponAsc
  return null
}

/**
 * 已有材料 → 还需获取
 *
 * 行的「还需」= 同阶简单差额（需求 − 已有）；跨阶的合算放在系列汇总里：
 *   · 材料本系列（天赋书 / 武器突破素材）：按「地脉掉率」算出还需刷几次秘境，
 *     并给出打完之后的合成建议（不再是"一股脑折算成最低阶"）
 *   · 其它可折算系列：三级通用掉落用中间阶为单位，其余用最低阶为单位
 *
 * @param {Array} rows 需求行
 * @param {Object} owned 已有数量 { [key]: number }
 * @param {Object} factors 合成加成类别 → bonusFactor 结果（缺省表示无加成）
 */
export function computePlan(rows, owned = {}, factors = {}) {
  const result = (rows || []).map(r => ({
    ...r,
    owned: r.kind === 'exp' ? 0 : toQty(owned[r.key]),
    remaining: 0,
  }))

  // ── 经验道具按「经验值」互通（经验书 / 精锻矿）──
  //   武器精锻矿：需求列本身就是经验的规范分解 → 剩余经验重新做同样分解
  //   角色经验书：三种书经验值互通、没有 3:1 转化，高级书可以完全替代低级书
  //              （只在每个上限节点多溢出一点）→ 已有经验统一按面额从大到小逐行抵扣。
  //              即使某种书没出现在本次区间的配方里（如 1→20 不需要冒险家的经验），
  //              玩家已有的这种书也照样计入总经验（600 本大英雄足以覆盖全部三类书）。
  const oreRows = result.filter(r => r.kind === 'ore' && r.oreExp)
  const bookRows = result.filter(r => r.kind === 'expBook' && EXP_VALUE[r.id])
  let expInfo = null

  if (oreRows.length) {
    const need = oreRows.reduce((sum, r) => sum + (r.count || 0) * r.oreExp, 0)
    const ownedVal = oreRows.reduce((sum, r) => sum + r.owned * r.oreExp, 0)
    const left = Math.max(0, need - ownedVal)
    const comb = expToOres(left, oreRows.map(r => ({ id: r.key, exp: r.oreExp })))
    for (const r of oreRows) r.remaining = comb[r.key] || 0
    expInfo = { ...(expInfo || {}), weapon: { need, owned: ownedVal, remaining: left } }
  }
  if (bookRows.length) {
    const valOf = r => EXP_VALUE[r.id] || 0
    const need = bookRows.reduce((sum, r) => sum + (r.count || 0) * valOf(r), 0)
    // 三种经验书是一个整体：按全部持有量计总经验，而不是只统计本区间需求行里出现的书型。
    // 否则切到 1→20 这类不含冒险家配方的区间时，已填的冒险家的经验会被静默忽略。
    const ownedVal = [WANDERER, ADVENTURER, HERO].reduce(
      (sum, id) => sum + toQty(owned[id]) * (EXP_VALUE[id] || 0), 0,
    )
    const left = Math.max(0, need - ownedVal)
    // 已有经验按面额从大到小逐行抵扣；抵扣不完的剩余价值继续顶掉其它书的需求
    let rest = ownedVal
    for (const r of bookRows.slice().sort((a, b) => valOf(b) - valOf(a))) {
      const v = valOf(r)
      const covered = v > 0 ? Math.min(r.count, Math.floor(rest / v)) : 0
      r.remaining = Math.max(0, r.count - covered)
      rest -= covered * v
    }
    expInfo = { ...(expInfo || {}), character: { need, owned: ownedVal, remaining: left } }
  }

  // 非折算行：同阶简单相减（可选行只作输入用，不产生「还需」）
  for (const r of result) {
    if (r.series && r.tier != null) continue
    if (r.kind === 'ore' && r.oreExp) continue
    if (r.kind === 'expBook' && EXP_VALUE[r.id]) continue
    r.remaining = r.optional ? 0 : Math.max(0, r.count - r.owned)
  }

  // ── 按系列汇总 ──
  const groups = new Map()
  for (const r of result) {
    if (!r.series || r.tier == null) continue
    if (!groups.has(r.series)) groups.set(r.series, [])
    groups.get(r.series).push(r)
  }

  const seriesPlans = []
  for (const [seriesKey, entries] of groups) {
    const sorted = entries.slice().sort((a, b) => a.tier - b.tier)
    if (sorted.length < 2) {
      for (const e of sorted) e.remaining = Math.max(0, e.count - e.owned)
      continue
    }

    const kind = sorted[0].kind
    const category = bonusCategoryForKind(kind)
    const factor = factors[category] || bonusFactor(null)
    const c = lowTierCost(1, factor) // 合成 1 个高阶需要多少个低阶
    const tiers = sorted.map(e => e.tier)
    const need = Object.fromEntries(sorted.map(e => [e.tier, e.count]))
    const own = Object.fromEntries(sorted.map(e => [e.tier, e.owned]))
    const rarityOf = Object.fromEntries(sorted.map(e => [e.tier, e.rarity || (e.tier + 1)]))
    const nameOf = Object.fromEntries(sorted.map(e => [e.tier, e.name]))

    // 低阶盈余可单向折算成高阶 → 先把盈余折上去，再算每行真正还缺多少
    // （高阶缺口不会被压回低阶：那不是玩家要刷的东西，刷什么由下面的秘境/Boss 汇总给出）
    const pool = new Map(tiers.map(t => [t, own[t] || 0]))
    for (let i = 0; i < tiers.length - 1; i++) {
      const t = tiers[i]
      const surplus = Math.max(0, (pool.get(t) || 0) - (need[t] || 0))
      const canMake = surplus > 0 ? Math.floor(surplus / c) : 0
      if (canMake <= 0) continue
      pool.set(t, (pool.get(t) || 0) - canMake * c)
      pool.set(tiers[i + 1], (pool.get(tiers[i + 1]) || 0) + canMake)
    }
    for (const e of sorted) e.remaining = Math.max(0, e.count - (pool.get(e.tier) || 0))

    const base = cascade(need, own, tiers, c)
    const domain = domainSourceForKind(kind)

    if (domain) {
      // 每次秘境产出的期望价值（与本系列同口径）
      const yieldOnTier = {}
      for (const t of tiers) {
        const rarity = rarityOf[t]
        yieldOnTier[t] = domain.yields[rarity] || 0
      }
      const perRun = valueOf(yieldOnTier, tiers, c)
      const runs = base.value > 0 && perRun > 0 ? Math.ceil(base.value / perRun) : 0
      const yieldTotal = Object.fromEntries(tiers.map(t => [t, runs * yieldOnTier[t]]))
      // 打完秘境后（已有 + 产出）的合成建议
      const withYield = Object.fromEntries(tiers.map(t => [t, (own[t] || 0) + yieldTotal[t]]))
      const after = cascade(need, withYield, tiers, c)
      seriesPlans.push({
        series: seriesKey, kind, category, factor, helps: factor.helps,
        mode: 'domain', value: base.value, c,
        domain: {
          key: domain.key,
          name: domain.name,
          resin: domain.resin,
          runs,
          resinTotal: runs * domain.resin,
          yieldPerTier: tiers.map(t => ({ tier: t, rarity: rarityOf[t], name: nameOf[t], count: yieldTotal[t] })),
          crafts: after.crafts,
          leftover: after.leftover,
          missing: after.value,
        },
        tiers: sorted.map(e => ({ tier: e.tier, key: e.key, name: e.name, rarity: e.rarity, kind: e.kind, need: e.count, owned: e.owned, remaining: e.remaining })),
      })
      continue
    }

    // 非材料本系列：三级通用掉落用中间阶为单位，其余用最低阶
    const unitTier = tiers.length === 3 ? tiers[1] : tiers[0]
    const unitValue = base.value / Math.pow(c, tiers.indexOf(unitTier))
    seriesPlans.push({
      series: seriesKey, kind, category, factor, helps: factor.helps,
      mode: 'unit', value: base.value, c,
      unit: {
        tier: unitTier,
        name: nameOf[unitTier],
        rarity: rarityOf[unitTier],
        amount: unitValue,
        amountCeil: Math.ceil(unitValue),
      },
      crafts: base.crafts,
      leftover: base.leftover,
      tiers: sorted.map(e => ({ tier: e.tier, key: e.key, name: e.name, rarity: e.rarity, kind: e.kind, need: e.count, owned: e.owned, remaining: e.remaining })),
    })
  }

  return { rows: result, series: seriesPlans, exp: expInfo }
}

/** 还需获取的条目数（不含仅作输入的可选行） */
export function countMissing(plan) {
  if (!plan) return 0
  return plan.rows.filter(r => !r.optional && r.remaining > 0).length
}

/** 体力 → 时间文案 */
export function resinToText(resin) {
  const minutes = Math.max(0, Math.round((resin || 0) * RESIN_MINUTES_PER_POINT))
  const d = Math.floor(minutes / 1440)
  const h = Math.floor((minutes % 1440) / 60)
  const m = minutes % 60
  if (d > 0) return `${d} 天 ${h} 小时`
  if (h > 0) return `${h} 小时 ${m} 分`
  return `${m} 分`
}

/**
 * 经验 → 精锻矿组合：基准是精锻用魔矿（10,000），不足 10,000 的部分依次用良矿（2,000）、
 * 杂矿（400），末位向上取整保证总量足够。
 *   9,064,450 → 魔矿 906 + 良矿 2 + 杂矿 2
 * @param {number} exp
 * @param {Array<{id:number, exp:number}>} ores 由大到小的矿种
 * @returns {Record<string, number>} key 为 String(矿 id)
 */
export function expToOres(exp, ores = WEAPON_ORES) {
  const list = [...ores].sort((a, b) => b.exp - a.exp)
  const out = {}
  let rest = Math.max(0, Number(exp) || 0)
  list.forEach((o, i) => {
    const isLast = i === list.length - 1
    const n = rest <= 0 ? 0 : (isLast ? Math.ceil(rest / o.exp) : Math.floor(rest / o.exp))
    out[String(o.id)] = n
    rest -= n * o.exp
  })
  return out
}

/** 经验 → 精锻用魔矿等效个数（向上取整） */
export function expToOre(exp, oreExp = 10000) {
  return Math.ceil((exp || 0) / oreExp)
}

/** 去掉结尾空白与「不配对」的右括号（公共前缀常把左括号留下、右括号截掉） */
function trimEdge(str) {
  const pairs = { '」': '「', '』': '『', '】': '【', '）': '（', ')': '(' }
  let out = str.replace(/[\s\]]+$/, '')
  while (out.length && pairs[out[out.length - 1]]) {
    const close = out[out.length - 1]
    const open = pairs[close]
    const opens = out.split(open).length - 1
    const closes = out.split(close).length - 1
    if (opens >= closes) break // 括号配对完整，属于名字本身
    out = out.slice(0, -1)
  }
  return out
}

/**
 * 取一组素材名的公共前缀作为系列名
 *   漆黑陨铁的一粒/一片/一角/一块 → 漆黑陨铁（末位「一」只是阶数修饰）
 *   高塔孤王的破瓦/残垣/断片/碎梦 → 高塔孤王
 *   「勤劳」的教导/指引/哲学      → 「勤劳」
 *   骗骗花蜜/微光花蜜/原素花蜜    → 无公共前缀（回落到类别名）
 */
export function commonNamePrefix(names) {
  if (!names.length) return ''
  let prefix = names.reduce((acc, n) => {
    let i = 0
    while (i < acc.length && i < n.length && acc[i] === n[i]) i++
    return acc.slice(0, i)
  }, names[0])
  prefix = trimEdge(prefix)
  if (!prefix) return ''
  // 所有名字都恰好只比公共前缀多一个字 → 前缀末字只是阶数/连接修饰
  if (names.every(n => n.length === prefix.length + 1)) prefix = trimEdge(prefix.slice(0, -1))
  if (prefix.endsWith('的')) prefix = trimEdge(prefix.slice(0, -1))
  return prefix.length >= 2 ? prefix : ''
}

/**
 * 去掉系列名前缀，留一个短标签
 *
 * 汇总区不能用「2★ / 3★」表示是哪种材料了（稀有度改由色块表达），所以直接用名字；
 * 但「「勤劳」的教导 / 指引 / 哲学」这种名字连排太长，去掉系列前缀更好读：
 *   「勤劳」的教导 + 「勤劳」 → 教导
 *   漆黑陨铁的一粒 + 漆黑陨铁 → 一粒
 *   骗骗花蜜 + ''（无公共前缀） → 骗骗花蜜
 */
export function stripSeriesPrefix(name, prefix) {
  const n = String(name || '')
  const p = String(prefix || '')
  if (!p || !n.startsWith(p)) return n
  return n.slice(p.length).replace(/^[的之·\s]+/, '') || n
}

function sortRows(rows) {
  const order = {
    mora: 0, exp: 1, expBook: 2, ore: 3, gem: 4, weaponAsc: 5, boss: 6, specialty: 7,
    talentBook: 8, weekly: 9, crown: 10, talentCommon: 11, weaponElite: 12, weaponCommon: 13, common: 14,
  }
  return rows.sort((a, b) => {
    const oa = order[a.kind] ?? 50
    const ob = order[b.kind] ?? 50
    if (oa !== ob) return oa - ob
    const ra = a.rarity || 0
    const rb = b.rarity || 0
    if (ra !== rb) return ra - rb
    return String(a.name).localeCompare(String(b.name), 'zh')
  })
}

/**
 * 把需求行按「系列」聚拢成渲染块
 *
 * 行本身已按类别排好（sortRows）；这里只做一件事：让同系列（可 3:1 合成的同族材料）
 * 前后相邻 —— 以该系列在排序中**首次出现**的位置为准，把该系列其余阶数插到那里（阶数升序）。
 * 于是「总体的类别顺序不变，但同系列不会被别的系列插花」。
 *
 * 为什么需要：一个角色可能同时挂着两套通用掉落（旅行者普攻与战技用不同系列），
 * 只按星级 + 名字排会把两套系列交叉排列，读起来像一堆零散材料。
 *
 * @returns {Array<{ key:string, series:string|null, kind:string, multi:boolean, rows:Array }>}
 *          series 为 null 的块只有一行（摩拉 / 特产 / 周本等不参与 3:1 合成的材料）；
 *          multi=false 表示该系列本次只用到一阶（UI 不必套框）
 */
export function groupRowsBySeries(rows) {
  const list = rows || []
  const bySeries = new Map()
  for (const r of list) {
    if (!r.series || r.tier == null) continue
    if (!bySeries.has(r.series)) bySeries.set(r.series, [])
    bySeries.get(r.series).push(r)
  }
  for (const members of bySeries.values()) members.sort((a, b) => a.tier - b.tier)

  const seen = new Set()
  const blocks = []
  for (const r of list) {
    const isSeries = !!(r.series && r.tier != null)
    const key = isSeries ? `s:${r.series}` : `r:${r.key}`
    if (seen.has(key)) continue
    seen.add(key)
    if (!isSeries) {
      blocks.push({ key, series: null, kind: r.kind, multi: false, rows: [r] })
      continue
    }
    const members = bySeries.get(r.series) || [r]
    blocks.push({ key, series: r.series, kind: r.kind, multi: members.length > 1, rows: members })
  }
  return blocks
}

export {
  WEAPON_ORES, EXP_VALUE, CRAFT_BONUS_CATEGORY, CRAFT_BONUS_EFFECT, CRAFT_RATIO,
  LEVEL_NODES, TALENT_NODES, WEAPON_NODES, WEAPON_MAX_LEVEL, WEAPON_ASCENSION_TABLE,
  TRAVELER_SHARED, TRAVELER_MATS_BY_ELEM, TRAVELER_ELEMENTS, MORA,
}
