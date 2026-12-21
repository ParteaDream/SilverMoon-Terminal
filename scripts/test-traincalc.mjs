// 养成计算器纯逻辑回归测试
// 运行：node scripts/test-traincalc.mjs
//
// 覆盖三处最容易算错的地方：
//   1) 武器突破/经验的数值口径（阶段数、1★2★上限、每阶段 3 种材料、经验÷10 摩拉）
//   2) 武器「通用掉落」两套系列（普通 1★~3★ / 精英 2★~4★）的归类
//   3) 已有材料 → 还需获取 的 3:1 合成折算与合成加成（返还 / 双倍 / 随机书不减负）
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  WEAPON_ASCENSION_TABLE, WEAPON_EXP_BY_RARITY, WEAPON_MAX_LEVEL, WEAPON_ORES,
} from '../src/utils/trainCalcData.js'
import {
  weaponNodesFor, weaponExpBetween, buildWeaponMatIndex, computeWeaponTotals,
  computeCharacterTotals, computePlan, countMissing, parseCraftBonus, bonusFactor,
  lowTierCost, expToOre, expToOres, nodeIndexForLevel, baseSkillLevel, weaponNodesFor as nodes4,
  commonNamePrefix, groupRowsBySeries, stripSeriesPrefix,
} from '../src/utils/trainCalcMath.js'
import { computeResinPlan, resinSourceForRow } from '../src/utils/trainCalcResin.js'
import { aggregateTotals, createArchive, normalizeArchive, memberKey, comboBonusCategories } from '../src/utils/trainCalcCombo.js'
import { entityImage, loadWeapons } from '../src/utils/trainCalcRepo.js'
import { parseGoodDocument } from '../src/utils/goodImport.mjs'
import { buildGoodOwned } from '../src/utils/goodAccounts.mjs'
import {
  buildCharacterMaterialGroups, buildWeaponMaterialGroups,
} from '../src/utils/materialPhases.js'

let passed = 0
const PROJECT_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
function check(name, fn) {
  try {
    fn()
    passed++
    console.log(`  ✓ ${name}`)
  } catch (e) {
    console.error(`  ✗ ${name}\n    ${e.message}`)
    process.exitCode = 1
  }
}
const near = (a, b, eps = 1e-6) => Math.abs(a - b) < eps

// ═══════════════════════════════════════
// 真实数据夹具（取自 seed.sql / 游戏原数据）
// ═══════════════════════════════════════

const MATS_STAFF_OF_HOMA = [ // 5★ 护摩之杖
  { material_id: 112002, name_zh: '史莱姆凝液', type: '通用掉落', rarity: 1 },
  { material_id: 112003, name_zh: '史莱姆清', type: '通用掉落', rarity: 2 },
  { material_id: 112004, name_zh: '史莱姆原浆', type: '通用掉落', rarity: 3 },
  { material_id: 112020, name_zh: '地脉的旧枝', type: '通用掉落', rarity: 2 },
  { material_id: 112021, name_zh: '地脉的枯叶', type: '通用掉落', rarity: 3 },
  { material_id: 112022, name_zh: '地脉的新芽', type: '通用掉落', rarity: 4 },
  { material_id: 114021, name_zh: '漆黑陨铁的一粒', type: '武器突破', rarity: 2 },
  { material_id: 114022, name_zh: '漆黑陨铁的一片', type: '武器突破', rarity: 3 },
  { material_id: 114023, name_zh: '漆黑陨铁的一角', type: '武器突破', rarity: 4 },
  { material_id: 114024, name_zh: '漆黑陨铁的一块', type: '武器突破', rarity: 5 },
]

const MATS_DULL_BLADE = [ // 1★ 无锋剑（系列 id 相邻，用于验证不靠"连续 id"分块）
  { material_id: 112011, name_zh: '牢固的箭簇', type: '通用掉落', rarity: 1 },
  { material_id: 112012, name_zh: '锐利的箭簇', type: '通用掉落', rarity: 2 },
  { material_id: 112014, name_zh: '沉重号角', type: '通用掉落', rarity: 2 },
  { material_id: 112015, name_zh: '黑铜号角', type: '通用掉落', rarity: 3 },
  { material_id: 114001, name_zh: '高塔孤王的破瓦', type: '武器突破', rarity: 2 },
  { material_id: 114002, name_zh: '高塔孤王的残垣', type: '武器突破', rarity: 3 },
  { material_id: 114003, name_zh: '高塔孤王的断片', type: '武器突破', rarity: 4 },
]

const MATS_FAVONIUS = [ // 4★ 西风剑（两套系列 id 紧邻：箭簇 112011-13 + 号角 112014-16）
  { material_id: 112011, name_zh: '牢固的箭簇', type: '通用掉落', rarity: 1 },
  { material_id: 112012, name_zh: '锐利的箭簇', type: '通用掉落', rarity: 2 },
  { material_id: 112013, name_zh: '历战的箭簇', type: '通用掉落', rarity: 3 },
  { material_id: 112014, name_zh: '沉重号角', type: '通用掉落', rarity: 2 },
  { material_id: 112015, name_zh: '黑铜号角', type: '通用掉落', rarity: 3 },
  { material_id: 112016, name_zh: '黑晶号角', type: '通用掉落', rarity: 4 },
  { material_id: 114001, name_zh: '高塔孤王的破瓦', type: '武器突破', rarity: 2 },
  { material_id: 114002, name_zh: '高塔孤王的残垣', type: '武器突破', rarity: 3 },
  { material_id: 114003, name_zh: '高塔孤王的断片', type: '武器突破', rarity: 4 },
  { material_id: 114004, name_zh: '高塔孤王的碎梦', type: '武器突破', rarity: 5 },
]

// 胡桃（10000046）的角色材料
const HUTAO = {
  specialty: { material_id: 100029, name_zh: '霓裳花', type: 'local_specialty', rarity: 1 },
  boss: { material_id: 113016, name_zh: '未熟之玉', type: 'Boss掉落', rarity: 4 },
  gems: [
    { material_id: 104111, name_zh: '燃愿玛瑙碎屑', type: 'character_ascension', rarity: 2 },
    { material_id: 104112, name_zh: '燃愿玛瑙断片', type: 'character_ascension', rarity: 3 },
    { material_id: 104113, name_zh: '燃愿玛瑙块', type: 'character_ascension', rarity: 4 },
    { material_id: 104114, name_zh: '燃愿玛瑙', type: 'character_ascension', rarity: 5 },
  ],
  commons: [
    { material_id: 112038, name_zh: '骗骗花蜜', type: '通用掉落', rarity: 1 },
    { material_id: 112039, name_zh: '微光花蜜', type: '通用掉落', rarity: 2 },
    { material_id: 112040, name_zh: '原素花蜜', type: '通用掉落', rarity: 3 },
  ],
  talentBooks: [
    { material_id: 104313, name_zh: '「勤劳」的教导', type: '天赋书', rarity: 2 },
    { material_id: 104314, name_zh: '「勤劳」的指引', type: '天赋书', rarity: 3 },
    { material_id: 104315, name_zh: '「勤劳」的哲学', type: '天赋书', rarity: 4 },
  ],
  weeklyBoss: { material_id: 113014, name_zh: '魔王之刃·残片', type: '周本掉落', rarity: 5 },
  talentCommons: [
    { material_id: 112038, name_zh: '骗骗花蜜', type: '通用掉落', rarity: 1 },
    { material_id: 112039, name_zh: '微光花蜜', type: '通用掉落', rarity: 2 },
    { material_id: 112040, name_zh: '原素花蜜', type: '通用掉落', rarity: 3 },
  ],
  isTraveler: false,
}

// ═══════════════════════════════════════
// 1. 武器突破表数值口径
// ═══════════════════════════════════════

function totalsForRarity(rarity) {
  const t = { coin: 0, asc: {}, elite: {}, common: {} }
  for (const p of WEAPON_ASCENSION_TABLE[rarity]) {
    t.coin += p.coin
    t.asc[p.asc[0]] = (t.asc[p.asc[0]] || 0) + p.asc[1]
    t.elite[p.elite[0]] = (t.elite[p.elite[0]] || 0) + p.elite[1]
    t.common[p.common[0]] = (t.common[p.common[0]] || 0) + p.common[1]
  }
  return t
}

console.log('\n武器突破表（阶段数 / 摩拉 / 三类材料总量）')

check('5★：6 阶段，摩拉 225,000，突破 5·14·14·6，精英 23·27·41，普通 15·23·27', () => {
  assert.equal(WEAPON_ASCENSION_TABLE[5].length, 6)
  const t = totalsForRarity(5)
  assert.equal(t.coin, 225000)
  assert.deepEqual(t.asc, { 2: 5, 3: 14, 4: 14, 5: 6 })
  assert.deepEqual(t.elite, { 2: 23, 3: 27, 4: 41 })
  assert.deepEqual(t.common, { 1: 15, 2: 23, 3: 27 })
})

check('4★：摩拉 150,000，突破 3·9·9·4，精英 15·18·27，普通 10·15·18', () => {
  const t = totalsForRarity(4)
  assert.equal(t.coin, 150000)
  assert.deepEqual(t.asc, { 2: 3, 3: 9, 4: 9, 5: 4 })
  assert.deepEqual(t.elite, { 2: 15, 3: 18, 4: 27 })
  assert.deepEqual(t.common, { 1: 10, 2: 15, 3: 18 })
})

check('3★：摩拉 105,000，突破 2·6·6·3，精英 10·12·18，普通 6·10·12', () => {
  const t = totalsForRarity(3)
  assert.equal(t.coin, 105000)
  assert.deepEqual(t.asc, { 2: 2, 3: 6, 4: 6, 5: 3 })
  assert.deepEqual(t.elite, { 2: 10, 3: 12, 4: 18 })
  assert.deepEqual(t.common, { 1: 6, 2: 10, 3: 12 })
})

check('2★：上限 70 只有 4 阶段，摩拉 35,000，突破 1·4·1，精英 6·8，普通 5·7', () => {
  assert.equal(WEAPON_MAX_LEVEL[2], 70)
  assert.equal(WEAPON_ASCENSION_TABLE[2].length, 4)
  const t = totalsForRarity(2)
  assert.equal(t.coin, 35000)
  assert.deepEqual(t.asc, { 2: 1, 3: 4, 4: 1 })
  assert.deepEqual(t.elite, { 2: 6, 3: 8 })
  assert.deepEqual(t.common, { 1: 5, 2: 7 })
})

check('1★：首个突破阶段摩拉为 0，合计 20,000', () => {
  assert.equal(WEAPON_ASCENSION_TABLE[1][0].coin, 0)
  assert.equal(totalsForRarity(1).coin, 20000)
  assert.deepEqual(totalsForRarity(1).asc, { 2: 1, 3: 3, 4: 1 })
  assert.deepEqual(totalsForRarity(1).elite, { 2: 5, 3: 6 })
  assert.deepEqual(totalsForRarity(1).common, { 1: 3, 2: 5 })
})

check('等级节点：1★/2★ 到 70，3★ 及以上到 90', () => {
  assert.deepEqual(weaponNodesFor(1), [1, 20, 40, 50, 60, 70])
  assert.deepEqual(weaponNodesFor(2), [1, 20, 40, 50, 60, 70])
  assert.deepEqual(weaponNodesFor(3), [1, 20, 40, 50, 60, 70, 80, 90])
  assert.deepEqual(weaponNodesFor(5), [1, 20, 40, 50, 60, 70, 80, 90])
})

// ═══════════════════════════════════════
// 2. 武器经验 / 摩拉
// ═══════════════════════════════════════

console.log('\n武器经验与摩拉')

check('满级经验：5★ 9,064,450 / 4★ 6,042,650 / 3★ 3,988,200 / 2★ 1,079,675 / 1★ 719,875', () => {
  assert.equal(weaponExpBetween(5, 1, 90), 9064450)
  assert.equal(weaponExpBetween(4, 1, 90), 6042650)
  assert.equal(weaponExpBetween(3, 1, 90), 3988200)
  assert.equal(weaponExpBetween(2, 1, 70), 1079675)
  assert.equal(weaponExpBetween(1, 1, 70), 719875)
})

check('5★ 分段经验：1→20 = 121,550；20→40 = 622,800；80→90 = 3,714,775', () => {
  assert.equal(weaponExpBetween(5, 1, 20), 121550)
  assert.equal(weaponExpBetween(5, 20, 40), 622800)
  assert.equal(weaponExpBetween(5, 80, 90), 3714775)
})

check('经验表每档 89 项且单调递增', () => {
  for (let r = 1; r <= 5; r++) {
    const t = WEAPON_EXP_BY_RARITY[r]
    assert.equal(t.length, 89)
    for (let i = 1; i < t.length; i++) assert.ok(t[i] >= t[i - 1], `${r}★ 第 ${i} 项不单调`)
  }
})

// ═══════════════════════════════════════
// 3. 武器材料系列归类
// ═══════════════════════════════════════

console.log('\n武器材料系列归类（普通掉落 / 精英掉落）')

check('5★：普通=史莱姆(1/2/3★)，精英=地脉(2/3/4★)', () => {
  const b = buildWeaponMatIndex(MATS_STAFF_OF_HOMA)
  assert.deepEqual(Object.keys(b.asc).sort(), ['2', '3', '4', '5'])
  assert.equal(b.common[1].material_id, 112002)
  assert.equal(b.common[2].material_id, 112003)
  assert.equal(b.common[3].material_id, 112004)
  assert.equal(b.elite[2].material_id, 112020)
  assert.equal(b.elite[3].material_id, 112021)
  assert.equal(b.elite[4].material_id, 112022)
})

check('4★：两套系列 id 紧邻时也能正确拆开', () => {
  const b = buildWeaponMatIndex(MATS_FAVONIUS)
  assert.equal(b.common[1].material_id, 112011)
  assert.equal(b.common[2].material_id, 112012)
  assert.equal(b.common[3].material_id, 112013)
  assert.equal(b.elite[2].material_id, 112014)
  assert.equal(b.elite[3].material_id, 112015)
  assert.equal(b.elite[4].material_id, 112016)
})

check('1★：每套只有 2 阶（普通 1/2★，精英 2/3★）', () => {
  const b = buildWeaponMatIndex(MATS_DULL_BLADE)
  assert.deepEqual(Object.keys(b.common).sort(), ['1', '2'])
  assert.deepEqual(Object.keys(b.elite).sort(), ['2', '3'])
  assert.equal(b.common[1].material_id, 112011)
  assert.equal(b.elite[2].material_id, 112014)
})

check('无材料武器返回 isEmpty', () => {
  assert.equal(buildWeaponMatIndex([]).isEmpty, true)
})

// ═══════════════════════════════════════
// 4. 武器需求清单
// ═══════════════════════════════════════

console.log('\n武器需求清单')

const HOMA = { id: 13501, name_zh: '护摩之杖', rarity: 5 }
const DULL = { id: 11101, name_zh: '无锋剑', rarity: 1 }
const rowMap = res => Object.fromEntries(res.rows.filter(r => !r.optional).map(r => [r.key, r.count]))

check('5★ 1→90：摩拉 1,131,445，材料与经验齐全', () => {
  const res = computeWeaponTotals(HOMA, buildWeaponMatIndex(MATS_STAFF_OF_HOMA), [0, 7])
  const m = rowMap(res)
  assert.equal(m['202'], 1131445)      // 225,000 突破 + 906,445 升级
  assert.equal(m['114021'], 5)
  assert.equal(m['114022'], 14)
  assert.equal(m['114023'], 14)
  assert.equal(m['114024'], 6)
  assert.equal(m['112020'], 23)
  assert.equal(m['112021'], 27)
  assert.equal(m['112022'], 41)
  assert.equal(m['112002'], 15)
  assert.equal(m['112003'], 23)
  assert.equal(m['112004'], 27)
  assert.equal(res.exp, 9064450)
  assert.equal(m['104013'], 906)   // 精锻用魔矿
  assert.equal(res.ascCoin, 225000)
  assert.equal(res.levelMora, 906445)
  assert.equal(expToOre(res.exp), 907)
})

check('5★ 1→20：不消耗突破材料，只有经验与摩拉', () => {
  const res = computeWeaponTotals(HOMA, buildWeaponMatIndex(MATS_STAFF_OF_HOMA), [0, 1])
  const m = rowMap(res)
  assert.equal(res.exp, 121550)
  assert.equal(m['104013'], 12)  // 120,000 经验
  assert.equal(m['104011'], 4)   // 余 1,550 → 4 个杂矿（1,600）
  assert.equal(m['202'], Math.round(12155)) // 无突破摩拉
  for (const k of ['114021', '114022', '112020', '112002']) assert.equal(m[k], undefined, `不该出现 ${k}`)
})

check('5★ Lv.20 突破（20→40 段）：2★突破×5 / 精英2★×5 / 普通1★×3，摩拉 72,280', () => {
  // 突破材料在 Lv.20/40/50/60/70/80 各付一次，故「20→40 段」付的是突破表第 1 项
  const res = computeWeaponTotals(HOMA, buildWeaponMatIndex(MATS_STAFF_OF_HOMA), [1, 2])
  const m = rowMap(res)
  assert.equal(m['114021'], 5)
  assert.equal(m['112020'], 5)
  assert.equal(m['112002'], 3)
  assert.equal(res.exp, 622800)
  assert.equal(m['202'], 10000 + Math.round(62280))
})

check('5★ Lv.40 突破（40→50 段）：3★突破×5 / 精英2★×18 / 普通1★×12', () => {
  const res = computeWeaponTotals(HOMA, buildWeaponMatIndex(MATS_STAFF_OF_HOMA), [2, 3])
  const m = rowMap(res)
  assert.equal(m['114022'], 5)
  assert.equal(m['112020'], 18)
  assert.equal(m['112002'], 12)
  assert.equal(res.exp, 628150)
})

check('1★ 1→70：摩拉 91,988（20,000 突破 + 71,987.5 升级四舍五入）', () => {
  const res = computeWeaponTotals(DULL, buildWeaponMatIndex(MATS_DULL_BLADE), [0, 5])
  const m = rowMap(res)
  assert.equal(res.exp, 719875)
  assert.equal(m['104013'], 71)  // 710,000 经验
  assert.equal(m['104012'], 4)   // 8,000
  assert.equal(m['104011'], 5)   // 余 1,875 → 5 个杂矿（2,000）
  assert.equal(res.ascCoin, 20000)
  assert.equal(m['202'], 91988)
  assert.equal(m['114001'], 1)
  assert.equal(m['114002'], 3)
  assert.equal(m['114003'], 1)
  assert.equal(m['112011'], 3)
  assert.equal(m['112012'], 5)
  assert.equal(m['112014'], 5)
  assert.equal(m['112015'], 6)
})

check('武器经验换算成精锻矿：9,064,450 → 魔矿 906 + 良矿 2 + 杂矿 2', () => {
  assert.deepEqual(expToOres(9064450), { 104011: 2, 104012: 2, 104013: 906 })
  assert.deepEqual(expToOres(121550), { 104011: 4, 104012: 0, 104013: 12 })   // 5★ 1→20
  assert.deepEqual(expToOres(64450), { 104011: 2, 104012: 2, 104013: 6 })
  assert.deepEqual(expToOres(0), { 104011: 0, 104012: 0, 104013: 0 })
  // 末位向上取整：450 经验 = 2 个杂矿（800）而不是 1 个（400，不够）
  assert.deepEqual(expToOres(450), { 104011: 2, 104012: 0, 104013: 0 })
})

check('武器需求行里不再有「武器经验」，三种矿带真实需求', () => {
  const res = computeWeaponTotals(HOMA, buildWeaponMatIndex(MATS_STAFF_OF_HOMA), [0, 7])
  assert.equal(res.rows.find(r => r.kind === 'exp'), undefined)
  const ores = Object.fromEntries(res.rows.filter(r => r.kind === 'ore').map(r => [r.key, r.count]))
  assert.deepEqual(ores, { 104011: 2, 104012: 2, 104013: 906 })
  const m = rowMap(res)
  assert.equal(m['104013'], 906)
})

check('已有精锻矿按经验值抵扣，剩余经验重新折算成矿', () => {
  const res = computeWeaponTotals(HOMA, buildWeaponMatIndex(MATS_STAFF_OF_HOMA), [0, 7])
  const plan = computePlan(res.rows, { 104013: 900 }, {})
  const byKey = Object.fromEntries(plan.rows.filter(r => r.kind === 'ore').map(r => [r.key, r]))
  assert.equal(byKey['104013'].count, 906)      // 需求不变
  assert.equal(byKey['104013'].owned, 900)
  // 剩余经验 9,064,450 − 9,000,000 = 64,450 → 魔矿 6 + 良矿 2 + 杂矿 2
  assert.equal(byKey['104013'].remaining, 6)
  assert.equal(byKey['104012'].remaining, 2)
  assert.equal(byKey['104011'].remaining, 2)
})

check('精锻矿全部备齐时无需再获取', () => {
  const res = computeWeaponTotals(HOMA, buildWeaponMatIndex(MATS_STAFF_OF_HOMA), [0, 7])
  const plan = computePlan(res.rows, { 104013: 907 }, {})
  for (const r of plan.rows.filter(x => x.kind === 'ore')) assert.equal(r.remaining, 0)
})

// ═══════════════════════════════════════
// 5. 角色需求清单
// ═══════════════════════════════════════

console.log('\n角色需求清单')

const FULL_CHAR_RANGES = { level: [0, 8], normal: [0, 9], skill: [0, 9], burst: [0, 9] }

check('胡桃满级满天赋：摩拉 7,070,205 / 元素石 1·9·9·6 / 特产 168 / Boss 46', () => {
  const res = computeCharacterTotals(HUTAO, FULL_CHAR_RANGES, null)
  const m = rowMap(res)
  assert.equal(m['202'], 7070205)
  assert.equal(m['104111'], 1)
  assert.equal(m['104112'], 9)
  assert.equal(m['104113'], 9)
  assert.equal(m['104114'], 6)
  assert.equal(m['100029'], 168)
  assert.equal(m['113016'], 46)
})

check('胡桃：天赋书 9·63·114，周本 18，智识之冕 3，经验 8,367,000', () => {
  const res = computeCharacterTotals(HUTAO, FULL_CHAR_RANGES, null)
  const m = rowMap(res)
  assert.equal(m['104313'], 9)
  assert.equal(m['104314'], 63)
  assert.equal(m['104315'], 114)
  assert.equal(m['113014'], 18)
  assert.equal(m['104319'], 3)
  assert.equal(res.exp, 8367000)
  assert.equal(m['exp'], undefined, '不应再有「经验值」需求行')
})

check('胡桃：通用掉落按材料合并（成长+天赋三线共用同一系列）', () => {
  const res = computeCharacterTotals(HUTAO, FULL_CHAR_RANGES, null)
  const m = rowMap(res)
  assert.equal(m['112038'], 36)  // 18 成长 + 18 天赋
  assert.equal(m['112039'], 96)
  assert.equal(m['112040'], 129)
  const rows = res.rows.filter(r => r.series && r.series.startsWith('cm:'))
  assert.equal(rows.length, 3, '成长与天赋共用系列应合成一组 3 阶')
  assert.deepEqual(rows.map(r => r.tier).sort(), [1, 2, 3])
})

check('区间只取一段时材料相应减少（1→20 等级段）', () => {
  const res = computeCharacterTotals(HUTAO, { level: [0, 1], normal: [0, 0], skill: [0, 0], burst: [0, 0] }, null)
  const m = rowMap(res)
  assert.equal(m['202'], 24035)
  assert.equal(m['104001'], 1)   // 流浪者的经验
  assert.equal(m['104003'], 6)   // 大英雄的经验
  assert.equal(res.exp, 121000)
})

check('无培养数据的角色返回 empty', () => {
  const res = computeCharacterTotals({ isEmpty: true }, FULL_CHAR_RANGES, null)
  assert.equal(res.empty, true)
  assert.equal(res.rows.length, 0)
})

// ═══════════════════════════════════════
// 6. 合成加成解析
// ═══════════════════════════════════════

console.log('\n合成加成（固有天赋）解析')

check('行秋：合成角色天赋素材 25% 返还', () => {
  const b = parseCraftBonus('行秋', '合成角色天赋素材时，有25%概率返还部分合成材料。')
  assert.equal(b.category, 'talent')
  assert.equal(b.effect, 'refund')
  assert.equal(b.rate, 0.25)
  assert.equal(bonusFactor(b).helps, true)
  assert.equal(lowTierCost(1, bonusFactor(b)), 2.75)
})

check('莫娜：合成武器突破素材 25% 返还', () => {
  const b = parseCraftBonus('莫娜', '合成武器突破素材时，有25%概率返还部分合成材料。')
  assert.equal(b.category, 'weaponAsc')
  assert.equal(lowTierCost(1, bonusFactor(b)), 2.75)
})

check('多莉：合成角色与武器培养素材 25% 返还（含「25%的」措辞）', () => {
  const b = parseCraftBonus('多莉', '合成角色与武器培养素材时，有25%的概率返还部分合成材料。')
  assert.equal(b.category, 'common')
  assert.equal(b.rate, 0.25)
})

check('优菈：合成角色天赋素材 10% 双倍产出', () => {
  const b = parseCraftBonus('优菈', '合成角色天赋素材时，有10%概率获得2倍产出。')
  assert.equal(b.category, 'talent')
  assert.equal(b.effect, 'double')
  assert.ok(near(lowTierCost(1, bonusFactor(b)), 3 / 1.1))
})

check('阿贝多：带颜色标记的描述也能解析', () => {
  const b = parseCraftBonus('阿贝多', '[color=#e2e8f0]合成武器突破素材时，有10%概率获得2倍产出。[/color]')
  assert.equal(b.category, 'weaponAsc')
  assert.equal(b.effect, 'double')
  assert.equal(b.rate, 0.1)
})

check('八重神子 / 布伦妮：额外随机天赋素材 → 不减负（helps=false）', () => {
  const yae = parseCraftBonus('八重神子', '合成角色天赋素材时，有25%概率额外产生一份地区相同的其他随机天赋素材，等阶与合成所消耗的素材相同。')
  const bru = parseCraftBonus('布伦妮', '合成角色天赋素材时，有10%概率额外产生一份地区相同的其他随机天赋素材，等阶与合成后获得的素材相同。')
  assert.equal(yae.effect, 'random')
  assert.equal(bru.effect, 'random')
  assert.equal(bonusFactor(yae).helps, false)
  assert.equal(bonusFactor(bru).helps, false)
  // 不减负 → 仍按 3:1 折算
  assert.equal(lowTierCost(1, bonusFactor(yae)), 3)
})

check('丽莎「合成药剂」不属于培养素材，返回 null', () => {
  assert.equal(parseCraftBonus('丽莎', '合成药剂时，有20%概率返还部分合成材料。'), null)
})

// ═══════════════════════════════════════
// 7. 已有材料 → 还需获取（材料本掉率 / 折算单位）
// ═══════════════════════════════════════

console.log('\n已有材料 → 还需获取（材料本掉率 + 折算单位）')

const bookRows = [
  { key: 'b2', name: '「勤劳」的教导', count: 9, kind: 'talentBook', series: 'tb:104313', tier: 1, rarity: 2 },
  { key: 'b3', name: '「勤劳」的指引', count: 63, kind: 'talentBook', series: 'tb:104313', tier: 2, rarity: 3 },
  { key: 'b4', name: '「勤劳」的哲学', count: 114, kind: 'talentBook', series: 'tb:104313', tier: 3, rarity: 4 },
]

const commonRows = [
  { key: 'c1', name: '骗骗花蜜', count: 36, kind: 'common', series: 'cm:112038', tier: 1, rarity: 1 },
  { key: 'c2', name: '微光花蜜', count: 96, kind: 'common', series: 'cm:112038', tier: 2, rarity: 2 },
  { key: 'c3', name: '原素花蜜', count: 129, kind: 'common', series: 'cm:112038', tier: 3, rarity: 3 },
]

const gemRows = [
  { key: 'g2', name: '燃愿玛瑙碎屑', count: 1, kind: 'gem', series: 'gem:104111', tier: 1, rarity: 2 },
  { key: 'g3', name: '燃愿玛瑙断片', count: 9, kind: 'gem', series: 'gem:104111', tier: 2, rarity: 3 },
  { key: 'g4', name: '燃愿玛瑙块', count: 9, kind: 'gem', series: 'gem:104111', tier: 3, rarity: 4 },
  { key: 'g5', name: '燃愿玛瑙', count: 6, kind: 'gem', series: 'gem:104111', tier: 4, rarity: 5 },
]

check('行的「还需」是同阶简单差额，不再一股脑折算到最低阶', () => {
  const plan = computePlan(bookRows, {}, {})
  assert.deepEqual(plan.rows.map(r => r.remaining), [9, 63, 114])
})

check('天赋书按材料本掉率算次数：9/63/114 → 121 次（10.12 个/次）', () => {
  const s = computePlan(bookRows, {}, {}).series[0]
  assert.equal(s.mode, 'domain')
  assert.ok(near(s.value, 1224))
  assert.equal(s.domain.runs, 121)
  assert.equal(s.domain.resinTotal, 2420)
  assert.ok(near(s.domain.yieldPerTier[0].count, 121 * 2.2))
  assert.ok(near(s.domain.yieldPerTier[1].count, 121 * 1.98))
  assert.ok(near(s.domain.yieldPerTier[2].count, 121 * 0.22))
  assert.equal(s.domain.missing, 0, '按掉率刷完应当刚好覆盖')
})

check('已有 3★×50 → 107 次（价值 1224−150=1074）', () => {
  const s = computePlan(bookRows, { b3: 50 }, {}).series[0]
  assert.ok(near(s.value, 1074))
  assert.equal(s.domain.runs, 107)
})

check('行秋 25% 返还：合成 1 个高阶只要 2.75 个低阶 → 113 次', () => {
  const f = bonusFactor(parseCraftBonus('行秋', '合成角色天赋素材时，有25%概率返还部分合成材料。'))
  const s = computePlan(bookRows, {}, { talent: f }).series[0]
  assert.ok(near(s.c, 2.75))
  assert.ok(near(s.value, 9 + 63 * 2.75 + 114 * 2.75 * 2.75), `实际 ${s.value}`)
  assert.equal(s.domain.runs, 113)
})

check('优菈 10% 双倍：跑得比返还更省（112 次）', () => {
  const f = bonusFactor(parseCraftBonus('优菈', '合成角色天赋素材时，有10%概率获得2倍产出。'))
  const s = computePlan(bookRows, {}, { talent: f }).series[0]
  assert.equal(s.domain.runs, 112)
  assert.ok(s.domain.runs < 113)
})

check('八重神子（随机书）：与无加成一致（121 次）', () => {
  const f = bonusFactor(parseCraftBonus('八重神子', '合成角色天赋素材时，有25%概率额外产生一份地区相同的其他随机天赋素材，等阶与合成所消耗的素材相同。'))
  const s = computePlan(bookRows, {}, { talent: f }).series[0]
  assert.equal(s.domain.runs, 121)
  assert.equal(s.helps, false)
})

check('武器突破素材（5★ 满级缺口 5/14/14/6）→ 20 次秘境', () => {
  const rows = [
    { key: 'a2', name: '漆黑陨铁的一粒', count: 5, kind: 'weaponAsc', series: 'weaponAsc', tier: 1, rarity: 2 },
    { key: 'a3', name: '漆黑陨铁的一片', count: 14, kind: 'weaponAsc', series: 'weaponAsc', tier: 2, rarity: 3 },
    { key: 'a4', name: '漆黑陨铁的一角', count: 14, kind: 'weaponAsc', series: 'weaponAsc', tier: 3, rarity: 4 },
    { key: 'a5', name: '漆黑陨铁的一块', count: 6, kind: 'weaponAsc', series: 'weaponAsc', tier: 4, rarity: 5 },
  ]
  const s = computePlan(rows, {}, {}).series[0]
  assert.ok(near(s.value, 335))
  assert.equal(s.domain.runs, Math.ceil(335 / 17.08))
  assert.equal(s.domain.runs, 20)
})

check('三级通用掉落：以中间阶为单位（1485 → 495 个 2★）', () => {
  const s = computePlan(commonRows, {}, {}).series[0]
  assert.equal(s.mode, 'unit')
  assert.equal(s.unit.tier, 2)
  assert.equal(s.unit.name, '微光花蜜')
  assert.ok(near(s.value, 1485))
  assert.equal(s.unit.amountCeil, 495)
})

check('四级系列（元素石）仍以最低阶为单位', () => {
  const s = computePlan(gemRows, {}, {}).series[0]
  assert.equal(s.unit.tier, 1)
  assert.equal(s.unit.name, '燃愿玛瑙碎屑')
  assert.ok(near(s.value, 1 + 9 * 3 + 9 * 9 + 6 * 27))
  assert.equal(s.unit.amountCeil, 271)
})

check('已有低阶盈余可折算上去，减少价值缺口', () => {
  const s = computePlan(commonRows, { c1: 300 }, {}).series[0]
  // 总价值 36 + 96×3 + 129×9 = 1485；已有 300 个 1★ = 300 价值 → 缺口 1185
  assert.ok(near(s.value, 1485 - 300), `实际 ${s.value}`)
})

check('低阶盈余可折上填补高阶需求（已有 2★×500 → 4★ 还需 81）', () => {
  const plan = computePlan(bookRows, { b2: 500 }, {})
  const m = Object.fromEntries(plan.rows.map(r => [r.key, r.remaining]))
  assert.equal(m.b2, 0)   // 500 本压过自身需求 9
  assert.equal(m.b3, 0)   // 盈余折上后 3★ 也够了
  assert.equal(m.b4, 81)  // 高阶缺口仍留在本阶，不会被"压回"低阶
  // 剩余价值 = 81×9 = 729，小于未折上时的 1026
  assert.equal(plan.series[0].value, 724)
})

check('低阶盈余只够填一部分时按比例填（已有 2★×20 → 3★ 还需 60）', () => {
  const plan = computePlan(bookRows, { b2: 20 }, {})
  const m = Object.fromEntries(plan.rows.map(r => [r.key, r.remaining]))
  assert.equal(m.b2, 0)
  assert.equal(m.b3, 60)   // 20 本覆盖 9 本自身需求后余 11 → 折 3 本 3★（消耗 9）→ 63−3
  assert.equal(m.b4, 114)
})

check('通用掉落同样享受低阶折上（已有 1★×300）', () => {
  const plan = computePlan(commonRows, { c1: 300 }, {})
  const m = Object.fromEntries(plan.rows.map(r => [r.key, r.remaining]))
  assert.equal(m.c1, 0)
  assert.equal(m.c2, 8)     // 300 个 1★ 覆盖自身 36 后余 264 → 折 88 个 2★，仍差 96−88 = 8
  assert.equal(m.c3, 129)   // 2★ 折上后仍不足，3★ 缺口不变
})

check('组合：多个成员的需求按材料合并（同材料相加，不同系列各自成组）', () => {
  const a = computeCharacterTotals(HUTAO, FULL_CHAR_RANGES, null)
  const b = computeCharacterTotals(HUTAO, { level: [0, 1], normal: [0, 0], skill: [0, 0], burst: [0, 0] }, null)
  const agg = aggregateTotals([{ result: a }, { result: b }])
  const m = Object.fromEntries(agg.rows.map(r => [r.key, r.count]))
  assert.equal(m['202'], 7070205 + 24035)     // 摩拉相加
  assert.equal(m['104313'], 9)                // 天赋书只来自第一个成员
  assert.equal(m['104001'], 22 + 1)           // 经验书相加
  assert.equal(agg.exp, 8367000 + 121000)
  assert.equal(agg.rows.find(r => r.key === '104313').series, 'tb:104313')
})

check('组合：不同角色/武器的材料系列各自保留', () => {
  const hutao = computeCharacterTotals(HUTAO, FULL_CHAR_RANGES, null)
  const homa = computeWeaponTotals(HOMA, buildWeaponMatIndex(MATS_STAFF_OF_HOMA), [0, 7])
  const agg = aggregateTotals([{ result: hutao }, { result: homa }])
  const m = Object.fromEntries(agg.rows.map(r => [r.key, r.count]))
  assert.equal(m['202'], 7070205 + 1131445)
  assert.equal(m['114021'], 5)                 // 武器突破素材
  assert.equal(m['104315'], 114)               // 角色天赋书
  const oreRows = agg.rows.filter(r => r.kind === 'ore')
  assert.equal(oreRows.length, 3, '精锻矿只保留一组')
  // 组合里矿按「经验合计 → 重新分解」算：护摩之杖 9,064,450 → 906 / 2 / 2
  assert.equal(oreRows.find(r => r.key === '104013').count, 906)
  assert.equal(oreRows.find(r => r.key === '104012').count, 2)
  assert.deepEqual(comboBonusCategories(agg.rows), ['talent', 'weaponAsc', 'common'])
})

check('组合：经验/矿两组各自独立换算（角色书按面额抵、武器矿按分解）', () => {
  const hutao = computeCharacterTotals(HUTAO, FULL_CHAR_RANGES, null)
  const homa = computeWeaponTotals(HOMA, buildWeaponMatIndex(MATS_STAFF_OF_HOMA), [0, 7])
  const agg = aggregateTotals([{ result: hutao }, { result: homa }])
  const plan = computePlan(agg.rows, { 104003: 600, 104013: 100 }, {})
  assert.equal(plan.exp.character.remaining, 0)          // 600 本大英雄（12,000,000）足够
  // 武器经验在组合里按「矿的需求」记（9,064,450 → 906/2/2 = 9,064,800，末位向上取整多 350）
  assert.equal(plan.exp.weapon.need, 9064800)
  assert.equal(plan.exp.weapon.remaining, 9064800 - 1000000)
  // 8,064,450 → 魔矿 806（8,060,000）+ 良矿 2（4,000）+ 杂矿 2（800）
  assert.equal(plan.rows.find(r => r.key === '104013').remaining, 806)
})

check('组合存档：规范化会补齐字段、去重成员、修正名字', () => {
  const a = normalizeArchive({ name: '  ', members: [
    { mode: 'character', id: 1 }, { mode: 'character', id: 1 }, { mode: 'weapon', id: 2 }, null,
  ] })
  assert.equal(a.name, '未命名组合')
  assert.equal(a.members.length, 2)
  assert.equal(a.members[0].key, memberKey('character', 1))
  assert.deepEqual(a.owned, {})
  const fresh = createArchive('深渊队')
  assert.equal(fresh.name, '深渊队')
  assert.deepEqual(fresh.members, [])
})

check('不可折算行（摩拉/特产）按同稀有度简单相减', () => {
  const rows = [
    { key: '202', name: '摩拉', count: 1000, kind: 'mora', series: null, tier: null },
    { key: '100029', name: '霓裳花', count: 168, kind: 'specialty', series: null, tier: null },
  ]
  const plan = computePlan(rows, { 202: 400, 100029: 200 }, {})
  assert.equal(plan.rows[0].remaining, 600)
  assert.equal(plan.rows[1].remaining, 0)
  assert.equal(countMissing(plan), 1)
})

check('GOOD 快照没有摩拉时：填入已有材料保留原值，不从 0 开始', () => {
  const res = computeCharacterTotals(HUTAO, FULL_CHAR_RANGES, null)
  const parsed = parseGoodDocument({
    format: 'GOOD', version: 3,
    materials: [{ id: 104003, count: 5 }, { id: 100029, count: 10 }],
    currencies: { primogems: 888 },
  })
  assert.equal(parsed.ok, true)
  // 旧行为：所有行都按 count||0 写入，摩拉被清零。现在只覆盖快照里有的材料。
  const good = buildGoodOwned(parsed, res.rows, { 202: 123456 })
  assert.equal(good.moraMissing, true)
  assert.equal(good.owned['202'], 123456)
  assert.equal(good.owned['104003'], 5)
  assert.equal(good.owned['100029'], 10)
  assert.equal(good.owned['113016'], 0) // 快照没抓到的普通材料仍按 0 覆盖
  const plan = computePlan(res.rows, good.owned, {})
  const mora = plan.rows.find(r => r.kind === 'mora')
  assert.equal(mora.owned, 123456)
  assert.equal(mora.remaining, 7070205 - 123456)
})

check('经验书按经验值互通：只有 600 本大英雄时，三类书都无需再获取', () => {
  const res = computeCharacterTotals(HUTAO, FULL_CHAR_RANGES, null)
  const plan = computePlan(res.rows, { 104003: 600 }, {})
  const byKey = Object.fromEntries(plan.rows.filter(r => r.kind === 'expBook').map(r => [r.key, r]))
  assert.equal(plan.exp.character.need, 8367000)
  assert.equal(plan.exp.character.owned, 12000000)
  assert.equal(plan.exp.character.remaining, 0)
  assert.equal(byKey['104003'].remaining, 0)
  assert.equal(byKey['104002'].remaining, 0)
  assert.equal(byKey['104001'].remaining, 0)
})

check('经验书部分够用时按面额从大到小抵扣（300 本大英雄 → 只差大英雄）', () => {
  const res = computeCharacterTotals(HUTAO, FULL_CHAR_RANGES, null)
  const plan = computePlan(res.rows, { 104003: 300 }, {})
  const byKey = Object.fromEntries(plan.rows.filter(r => r.kind === 'expBook').map(r => [r.key, r]))
  // 需求 流浪者 22 / 冒险家 13 / 大英雄 414；6,000,000 经验先抵大英雄 300 本 = 6,000,000 → 余 2,367,000
  assert.equal(plan.exp.character.remaining, 2367000)
  assert.equal(byKey['104003'].remaining, 114)
  assert.equal(byKey['104002'].remaining, 13)
  assert.equal(byKey['104001'].remaining, 22)
})

check('低阶经验书盈余也按面额折算（600 本流浪者 = 600,000 经验 → 顶掉 30 本大英雄）', () => {
  const res = computeCharacterTotals(HUTAO, FULL_CHAR_RANGES, null)
  const plan = computePlan(res.rows, { 104001: 600 }, {})
  const byKey = Object.fromEntries(plan.rows.filter(r => r.kind === 'expBook').map(r => [r.key, r]))
  assert.equal(plan.exp.character.remaining, 8367000 - 600000)
  assert.equal(byKey['104003'].remaining, 414 - 30)  // 600,000 先抵大英雄（面额最大）
  assert.equal(byKey['104002'].remaining, 13)
  assert.equal(byKey['104001'].remaining, 22)
  // 三行「还需」的经验值之和恰好等于剩余经验
  const leftValue = 384 * 20000 + 13 * 5000 + 22 * 1000
  assert.equal(leftValue, plan.exp.character.remaining)
})

check('经验书是一个整体：本次配方没有的书型也计入已有经验（1→20 只带冒险家的经验）', () => {
  const res = computeCharacterTotals(HUTAO, {
    level: [0, 1], normal: [0, 0], skill: [0, 0], burst: [0, 0],
  }, null)
  const needRows = Object.fromEntries(res.rows.filter(r => r.kind === 'expBook').map(r => [r.key, r]))
  assert.equal(needRows['104001'].count, 1)   // 流浪者的经验
  assert.equal(needRows['104003'].count, 6)   // 大英雄的经验
  assert.equal(needRows['104002'], undefined) // 1→20 配方里没有冒险家的经验
  // 25 本冒险家的经验 = 125,000 ≥ 1→20 的 121,000；旧实现只统计需求行，会把这 125,000 经验漏掉
  const plan = computePlan(res.rows, { 104002: 25 }, {})
  const byKey = Object.fromEntries(plan.rows.filter(r => r.kind === 'expBook').map(r => [r.key, r]))
  assert.equal(plan.exp.character.need, 121000)
  assert.equal(plan.exp.character.owned, 125000)
  assert.equal(plan.exp.character.remaining, 0)
  assert.equal(byKey['104003'].remaining, 0)
  assert.equal(byKey['104001'].remaining, 0)
})

check('expToOre 仍可用于「等效魔矿个数」展示', () => {
  assert.equal(expToOre(9064450), 907)
  assert.equal(expToOre(64450), 7)
})

// ═══════════════════════════════════════
// 7b. 体力与时间（地脉掉率 / 地脉衍出）
// ═══════════════════════════════════════

console.log('\n体力与时间换算')

const charRowsForResin = [
  { key: '202', name: '摩拉', count: 7070205, kind: 'mora', series: null, tier: null },
  { key: '104001', id: 104001, name: '流浪者的经验', count: 22, kind: 'expBook', series: null, tier: null },
  { key: '104002', id: 104002, name: '冒险家的经验', count: 13, kind: 'expBook', series: null, tier: null },
  { key: '104003', id: 104003, name: '大英雄的经验', count: 414, kind: 'expBook', series: null, tier: null },
  { key: '113016', name: '未熟之玉', count: 46, kind: 'boss', series: null, tier: null },
  { key: '113014', name: '魔王之刃·残片', count: 18, kind: 'weekly', series: null, tier: null },
  ...gemRows,
  ...bookRows,
]

check('经验 → 启示之花：8,367,000 经验 = 65 次（1,300 体力）', () => {
  const plan = computePlan(charRowsForResin, {}, {})
  const r = computeResinPlan(plan, new Set(['exp']))
  const e = r.entries.find(x => x.key === 'exp')
  assert.equal(e.runs, 65)
  assert.equal(e.resin, 1300)
  assert.equal(r.totalResin, 1300)
})

check('摩拉 → 藏金之花，并抵扣启示之花的产出', () => {
  const plan = computePlan(charRowsForResin, {}, {})
  const r = computeResinPlan(plan, new Set(['exp', 'mora']))
  const mora = r.entries.find(x => x.key === 'mora')
  // 7,070,205 − 65×1000 = 7,005,205 → /61,000 → 115 次
  assert.equal(mora.runs, 115)
  assert.equal(r.totalResin, 1300 + 2300)
})

check('世界Boss：46 个素材 → 15 次；算上元素石（周本副产抵扣后）共 17 次', () => {
  const plan = computePlan(charRowsForResin, {}, {})
  // 只要世界Boss：元素石缺口全靠世界Boss补 → 15 + 17 = 32 次
  const onlyBoss = computeResinPlan(plan, new Set(['worldBoss', 'gem']))
  assert.equal(onlyBoss.entries.find(x => x.key === 'worldBoss').runs, 32)
  assert.equal(onlyBoss.extraBossRuns, 17)
  // 世界Boss + 周本一起算：周本也会掉元素石，只需补 2 次
  const both = computeResinPlan(plan, new Set(['worldBoss', 'weeklyBoss', 'gem']))
  assert.equal(both.entries.find(x => x.key === 'worldBoss').runs, 17)
  assert.equal(both.extraBossRuns, 2)
})

check('周本：18 个素材 → 9 次，前 3 次 30 体力、其余 60', () => {
  const plan = computePlan(charRowsForResin, {}, {})
  const r = computeResinPlan(plan, new Set(['weeklyBoss']))
  const e = r.entries.find(x => x.key === 'weeklyBoss')
  assert.equal(e.runs, 9)
  assert.equal(e.resin, 3 * 30 + 6 * 60)
  assert.equal(e.warn, true)
})

check('天赋书 → 121 次秘境；合计与时间文案一致', () => {
  const plan = computePlan(charRowsForResin, {}, {})
  const r = computeResinPlan(plan, null)
  const book = r.entries.find(x => x.sourceKey === 'talentBook')
  assert.equal(book.runs, 121)
  assert.equal(book.resin, 2420)
  assert.equal(r.totalResin, 1300 + 2300 + 680 + 450 + 2420)
  assert.equal(r.minutes, r.totalResin * 8)
  assert.match(r.text, /天/)
})

check('体力条目 key 唯一：组合里两套天赋书系列不能撞 key（曾导致 React 重复 key 告警）', () => {
  const twoSeries = [
    ...bookRows.map(r => ({ ...r })),
    ...bookRows.map(r => ({ ...r, key: r.key + 'x', name: r.name.replace('勤劳', '黄金'), series: 'tb:104320' })),
  ]
  const r = computeResinPlan(computePlan(twoSeries, {}, {}), null)
  const keys = r.entries.map(e => e.key)
  assert.equal(keys.length, 2)
  assert.equal(new Set(keys).size, keys.length, `key 重复：${keys.join(', ')}`)
  // 但勾选仍然按「类别」生效：选中 talentBook 会把两套系列都算上
  const sel = computeResinPlan(computePlan(twoSeries, {}, {}), new Set(['talentBook']))
  assert.equal(sel.entries.length, 2)
  assert.equal(sel.totalResin, 2 * 2420)
})

check('只算所选：选中项之间不会互相带入未选的来源', () => {
  const plan = computePlan(charRowsForResin, {}, {})
  const r = computeResinPlan(plan, new Set(['talentBook']))
  assert.deepEqual(r.entries.map(e => e.sourceKey), ['talentBook'])
  assert.equal(r.totalResin, 2420)
})

check('武器经验不计入体力（精锻矿靠锻造），会被列进「未计入」', () => {
  const res = computeWeaponTotals(HOMA, buildWeaponMatIndex(MATS_STAFF_OF_HOMA), [0, 7])
  const plan = computePlan(res.rows, {}, {})
  const r = computeResinPlan(plan, null)
  assert.equal(r.entries.find(x => x.key === 'exp'), undefined)
  assert.ok(r.excluded.some(t => t.includes('精锻矿')), `未计入里应提到精锻矿：${r.excluded.join('/')}`)
  // 5★ 摩拉 1,131,445 → 藏金之花 19 次
  assert.equal(r.entries.find(x => x.key === 'mora').runs, Math.ceil(1131445 / 61000))
})

// ═══════════════════════════════════════
// 8. 账号数据填入用的辅助函数
// ═══════════════════════════════════════

console.log('\n辅助换算')

check('nodeIndexForLevel 取不超过实际等级的最大节点', () => {
  const nodes = [1, 20, 30, 40, 50, 60, 70, 80, 90]
  assert.equal(nodeIndexForLevel(nodes, 1), 0)
  assert.equal(nodeIndexForLevel(nodes, 20), 1)
  assert.equal(nodeIndexForLevel(nodes, 25), 1)
  assert.equal(nodeIndexForLevel(nodes, 90), 8)
  assert.equal(nodeIndexForLevel(nodes, 95), 8)
})

check('baseSkillLevel 扣除命座与固有天赋加成', () => {
  assert.equal(baseSkillLevel(10, 1, 3, false), 7)
  assert.equal(baseSkillLevel(10, 2, 5, false), 7)
  assert.equal(baseSkillLevel(10, 0, 0, true), 9)
  assert.equal(baseSkillLevel(1, 1, 6, true), 1)
})

check('weaponNodesFor 与 WEAPON_MAX_LEVEL 一致', () => {
  assert.equal(nodes4(1).at(-1), WEAPON_MAX_LEVEL[1])
  assert.equal(nodes4(5).at(-1), WEAPON_MAX_LEVEL[5])
})

// ═══════════════════════════════════════
// 9. 缩略图取图口径（角色头像 / 武器装备图）
// ═══════════════════════════════════════

console.log('\n缩略图取图（角色头像 / 武器装备图）')

check('武器取装备图 simple_art，而不是 1:2 的抽卡大图 image', () => {
  assert.equal(
    entityImage({ simple_art: 'UI_EquipIcon_Sword_Blunt.webp', image: 'UI_Gacha_EquipIcon_Sword_Blunt.webp' }, 'weapon'),
    'UI_EquipIcon_Sword_Blunt.webp',
  )
})

check('库里没有装备图时武器回落到抽卡大图（宁可裁切也不要空白）', () => {
  assert.equal(
    entityImage({ simple_art: null, image: 'UI_Gacha_EquipIcon_Sword_Blunt.webp' }, 'weapon'),
    'UI_Gacha_EquipIcon_Sword_Blunt.webp',
  )
})

check('角色取 image（loadCharacters 里是 card_art 方图），与武器口径互不串味', () => {
  assert.equal(entityImage({ image: 'UI_AvatarIcon_Hutao.png' }, 'character'), 'UI_AvatarIcon_Hutao.png')
  // 角色表没有 simple_art 列：即使字段意外出现，也不能把武器口径套到角色上
  assert.equal(
    entityImage({ simple_art: 'UI_EquipIcon_Sword_Blunt.webp', image: 'UI_AvatarIcon_Qin.png' }, 'character'),
    'UI_AvatarIcon_Qin.png',
  )
})

check('空实体返回 null（列表未载入时 LazyImg 走占位）', () => {
  assert.equal(entityImage(null, 'weapon'), null)
  assert.equal(entityImage(null, 'character'), null)
  assert.equal(entityImage(undefined, 'weapon'), null)
})

check('loadWeapons 的 SELECT 必须带 simple_art（缩略图的装备图来源）', () => {
  // query 在第一个 await 之前同步调用，所以这里能同步拿到 SQL 文本
  let sql = ''
  loadWeapons(q => { sql = q; return Promise.resolve({ data: [] }) })
  assert.match(sql, /w\.simple_art/)
  assert.match(sql, /w\.image/)
})

// ═══════════════════════════════════════
// 10. 材料系列名（合成折算汇总里的标题）
// ═══════════════════════════════════════

console.log('\n材料系列名提取')

check('系列名去掉只用于区分阶数的末字（漆黑陨铁的一粒/一片/一角/一块）', () => {
  assert.equal(commonNamePrefix(['漆黑陨铁的一粒', '漆黑陨铁的一片', '漆黑陨铁的一角', '漆黑陨铁的一块']), '漆黑陨铁')
  assert.equal(commonNamePrefix(['高塔孤王的破瓦', '高塔孤王的残垣', '高塔孤王的断片', '高塔孤王的碎梦']), '高塔孤王')
})

check('系列名保留书名号配对（「勤劳」的教导/指引/哲学）', () => {
  assert.equal(commonNamePrefix(['「勤劳」的教导', '「勤劳」的指引', '「勤劳」的哲学']), '「勤劳」')
  assert.equal(commonNamePrefix(['「繁荣」的教导', '「繁荣」的指引', '「繁荣」的哲学']), '「繁荣」')
})

check('原本就没有公共前缀的系列返回空（回落到类别名）', () => {
  assert.equal(commonNamePrefix(['骗骗花蜜', '微光花蜜', '原素花蜜']), '')
  assert.equal(commonNamePrefix(['牢固的箭簇', '锐利的箭簇', '历战的箭簇']), '')
  assert.equal(commonNamePrefix(['沉重号角', '黑铜号角', '黑晶号角']), '')
})

check('正常系列名不受影响', () => {
  assert.equal(commonNamePrefix(['史莱姆凝液', '史莱姆清', '史莱姆原浆']), '史莱姆')
  assert.equal(commonNamePrefix(['地脉的旧枝', '地脉的枯叶', '地脉的新芽']), '地脉')
  assert.equal(commonNamePrefix(['燃愿玛瑙碎屑', '燃愿玛瑙断片', '燃愿玛瑙块', '燃愿玛瑙']), '燃愿玛瑙')
})

// ═══════════════════════════════════════
// 11. 需求行的系列聚拢（列表分块渲染）
// ═══════════════════════════════════════

console.log('\n需求行按系列聚拢（groupRowsBySeries）')

check('同系列不同稀有度被凑到一起，且整体顺序仍按「首次出现」的位置', () => {
  const rows = [
    { key: '202', name: '摩拉', kind: 'mora', series: null, tier: null },
    { key: '112011', name: '牢固的箭簇', kind: 'common', series: 'cm:112011', tier: 1 },
    { key: '112014', name: '沉重号角', kind: 'common', series: 'cm:112014', tier: 1 },
    { key: '112012', name: '锐利的箭簇', kind: 'common', series: 'cm:112011', tier: 2 },
    { key: '112015', name: '黑铜号角', kind: 'common', series: 'cm:112014', tier: 2 },
    { key: '112016', name: '黑晶号角', kind: 'common', series: 'cm:112014', tier: 3 },
  ]
  const blocks = groupRowsBySeries(rows)
  assert.deepEqual(blocks.map(b => b.rows.map(r => r.name)), [
    ['摩拉'],
    ['牢固的箭簇', '锐利的箭簇'],       // 同系列聚拢，阶数升序
    ['沉重号角', '黑铜号角', '黑晶号角'],
  ])
  assert.deepEqual(blocks.map(b => b.multi), [false, true, true])
  assert.equal(blocks[0].series, null)
  assert.equal(blocks[1].series, 'cm:112011')
})

check('行顺序不变（不重排类别），只把同系列成员拉到首次出现处', () => {
  const rows = [
    { key: '112020', name: '地脉的旧枝', kind: 'weaponElite', series: 'weaponElite', tier: 1 },
    { key: '114021', name: '漆黑陨铁的一粒', kind: 'weaponAsc', series: 'weaponAsc', tier: 1 },
    { key: '112021', name: '地脉的枯叶', kind: 'weaponElite', series: 'weaponElite', tier: 2 },
    { key: '114022', name: '漆黑陨铁的一片', kind: 'weaponAsc', series: 'weaponAsc', tier: 2 },
  ]
  const blocks = groupRowsBySeries(rows)
  assert.deepEqual(blocks.map(b => b.kind), ['weaponElite', 'weaponAsc'])
  assert.deepEqual(blocks[0].rows.map(r => r.name), ['地脉的旧枝', '地脉的枯叶'])
  assert.deepEqual(blocks[1].rows.map(r => r.name), ['漆黑陨铁的一粒', '漆黑陨铁的一片'])
})

check('单阶系列不套框（multi=false），无系列行各自成块', () => {
  const rows = [
    { key: '104319', name: '智识之冕', kind: 'crown', series: null, tier: null },
    { key: '104114', name: '燃愿玛瑙', kind: 'gem', series: 'gem:104111', tier: 4 },
  ]
  const blocks = groupRowsBySeries(rows)
  assert.equal(blocks.length, 2)
  assert.deepEqual(blocks.map(b => b.multi), [false, false])
  assert.deepEqual(blocks.map(b => b.key), ['r:104319', 's:gem:104111'])
})

check('空输入返回空数组', () => {
  assert.deepEqual(groupRowsBySeries([]), [])
  assert.deepEqual(groupRowsBySeries(null), [])
})

check('系列名前缀 → 汇总里的材料短名（代替「2★ / 3★」这种写法）', () => {
  assert.equal(stripSeriesPrefix('「勤劳」的教导', '「勤劳」'), '教导')
  assert.equal(stripSeriesPrefix('「勤劳」的哲学', '「勤劳」'), '哲学')
  assert.equal(stripSeriesPrefix('漆黑陨铁的一粒', '漆黑陨铁'), '一粒')
  assert.equal(stripSeriesPrefix('燃愿玛瑙碎屑', '燃愿玛瑙'), '碎屑')
  assert.equal(stripSeriesPrefix('史莱姆凝液', '史莱姆'), '凝液')
  // 没有公共前缀的系列（骗骗花蜜/微光花蜜/原素花蜜）只能整名显示
  assert.equal(stripSeriesPrefix('骗骗花蜜', ''), '骗骗花蜜')
  assert.equal(stripSeriesPrefix('微光花蜜', '骗骗'), '微光花蜜')
  // 前缀等于整名（单阶系列）时不能把自己削没
  assert.equal(stripSeriesPrefix('燃愿玛瑙', '燃愿玛瑙'), '燃愿玛瑙')
})

// ═══════════════════════════════════════
// 12. 静态兜底：Tailwind 不会生成的透明度
// ═══════════════════════════════════════

console.log('\n静态兜底（Tailwind 透明度 / 星星残留）')

check('透明度修饰符必须是 5 的倍数（否则 Tailwind 静默不生成该规则）', () => {
  // 事故：bg-primary-500/12 —— /12 不在 Tailwind 默认 opacity 刻度（0,5,10,…,100）里，
  // 类名写对了、CSS 里却没有这条规则 → 「还需」高亮没有底色，肉眼极难发现。
  const dir = path.join(PROJECT_ROOT, 'src/components/traincalc')
  const bad = []
  for (const f of fs.readdirSync(dir)) {
    if (!/\.jsx?$/.test(f)) continue
    const text = fs.readFileSync(path.join(dir, f), 'utf8')
    for (const m of text.matchAll(/(?:bg|border|text|ring|from|via|to|divide|outline|shadow)-[a-z]+(?:-\d{2,3})?\/(\d{1,3})/g)) {
      if (Number(m[1]) % 5 !== 0) bad.push(`${f}: ${m[0]}`)
    }
  }
  assert.deepEqual(bad, [], `以下类名不会生成：\n    ${bad.join('\n    ')}`)
})

check('稀有度只用「图标 + 名称」的填充框表达：不再有星数 / 独立色块', () => {
  const dir = path.join(PROJECT_ROOT, 'src/components/traincalc')
  const bad = []
  for (const f of fs.readdirSync(dir)) {
    if (!/\.jsx?$/.test(f)) continue
    const text = fs.readFileSync(path.join(dir, f), 'utf8')
    // 旧 API 回潮（上一版是「色块 + 星数」，这一版把稀有度压进图标+名称的底色）
    if (/RarityBox|RarityStars|rarity-box|RARITY_FILL/.test(text)) bad.push(`${f}: 仍引用旧的稀有度色块 API`)
    text.split('\n').forEach((line, i) => {
      // 允许注释里提「星星数量」这件事，只抓真的往界面写 ★ / 「N★」的字符串
      if (/^\s*(\/\/|\*|\/\*)/.test(line)) return
      if (line.includes('★')) bad.push(`${f}:${i + 1} 仍在界面上写星星：${line.trim().slice(0, 60)}`)
    })
  }
  assert.deepEqual(bad, [], `稀有度回退：\n    ${bad.join('\n    ')}`)
})

// ═══════════════════════════════════════
// 13. 培养素材「阶段明细」反查
// ═══════════════════════════════════════

console.log('\n培养素材阶段明细')

check('角色突破 / 天赋按阶段聚合，空节点（30→40）不出现', () => {
  const gem = { material_id: 1, material_name: '燃愿玛瑙', material_type: '角色突破素材', rarity: 5, image: null }
  const specialty = { material_id: 2, material_name: '慕风蘑菇', material_type: 'local_specialty', rarity: 1, image: null }
  const book = { material_id: 3, material_name: '「勤劳」的哲学', material_type: '天赋书', rarity: 4, image: null }
  const common = { material_id: 4, material_name: '史莱姆原浆', material_type: '通用掉落', rarity: 3, image: null }
  const groups = buildCharacterMaterialGroups({
    ascensionMats: [gem, specialty],
    talentMats: [book, common],
  })
  assert.deepEqual(groups.map(g => g.key), ['ascension', 'talent'])
  assert.equal(groups[1].note, '单个天赋')
  const ascLabels = groups[0].nodes.map(n => n.label)
  assert.deepEqual(ascLabels, ['20 → 30', '40 → 50', '50 → 60', '60 → 70', '70 → 80', '80 → 90'])
  assert.equal(groups[0].nodes[0].items.length, 1)
  assert.deepEqual(groups[0].nodes[0].items.map(i => [i.name, i.qty]), [['慕风蘑菇', 3]])
  assert.deepEqual(groups[0].nodes.at(-1).items.map(i => [i.name, i.qty]), [['燃愿玛瑙', 6], ['慕风蘑菇', 60]])

  const talentLabels = groups[1].nodes.map(n => n.label)
  assert.deepEqual(talentLabels, ['6 → 7', '7 → 8', '8 → 9', '9 → 10'])
  assert.deepEqual(groups[1].nodes.at(-1).items.map(i => [i.name, i.qty]), [['「勤劳」的哲学', 16], ['史莱姆原浆', 12]])
})

check('空材料 / 无法识别的类型不生成分组', () => {
  assert.deepEqual(buildCharacterMaterialGroups({}), [])
  assert.deepEqual(buildCharacterMaterialGroups({ ascensionMats: [{ material_id: 9, material_type: '食物' }] }), [])
  assert.deepEqual(buildWeaponMaterialGroups([]), [])
})

check('武器阶段明细使用详情页预计算的 phases，并按阶段标签排序', () => {
  const groups = buildWeaponMaterialGroups([
    {
      material_id: 10,
      material_name: '漆黑陨铁的一粒',
      rarity: 2,
      phases: [{ label: 'Lv.40', qty: 5 }, { label: 'Lv.20', qty: 5 }],
    },
    {
      material_id: 11,
      material_name: '史莱姆凝液',
      rarity: 1,
      phases: [{ label: 'Lv.20', qty: 3 }],
    },
  ])
  assert.equal(groups.length, 1)
  assert.equal(groups[0].title, '武器突破')
  assert.deepEqual(groups[0].nodes.map(n => n.label), ['Lv.20', 'Lv.40'])
  assert.deepEqual(groups[0].nodes[0].items.map(i => [i.name, i.qty]), [['漆黑陨铁的一粒', 5], ['史莱姆凝液', 3]])
})

console.log(`\n${passed} 项通过${process.exitCode ? '（存在失败）' : ''}\n`)
