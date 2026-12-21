#!/usr/bin/env node
/**
 * 实战伤害分析纯函数单测：
 *   - 倍率解析（+ / / / *N）
 *   - 暴击期望 1 + CR×CD
 *   - 攻击/增伤/减抗/防御/反应乘区
 *   - 换装词条差值 + 套装差值
 *   - 队友结构化增益（班尼特 / 万叶 / 风套等）
 *   - 每词条边际收益（成长性权重来源）
 */
import assert from 'node:assert/strict'
import {
  parseMultiplier, panelFromApi, computeDamage, reactionMultiplier,
  buildRecommendedPanel, setSelfStats, collectTeammateBuffs, collectTeamBuffs,
  marginalStatGains, buildTeammatePanel, talentRows, skillOptionsForTalent, setDamageForPanel, buildSelfBuffs, buffAppliesToSkill,
  detectCharacterParameters, buildStackBuffs, elementalResonanceBuffs,
} from '../src/utils/combatAnalysis.mjs'

let passed = 0
const failures = []
function test(name, fn) {
  try { fn(); passed++ } catch (e) { failures.push({ name, error: e.message }) }
}

const prop = (type, final, base = '') => ({ property_type: type, final, base })
const detail = {
  base: { level: 90 },
  selected_properties: [
    prop(2000, '30000', '15000'), prop(2001, '2000', '800'), prop(2002, '1000', '800'),
    prop(28, '100'), prop(20, '70'), prop(22, '150'), prop(23, '120'), prop(26, '0'),
    prop(30, '0'), prop(40, '46.6'),
  ],
  relics: [],
}
const panel = panelFromApi(detail, 'pyro')
const skill = { multiplier: 200, scalingStat: 'atk', element: 'pyro', damageType: 'elemental', tags: ['skill'], hits: 1 }

test('parseMultiplier：单段 / 多段 / 斜杠 / 星号', () => {
  assert.equal(parseMultiplier('46.9%').value, 46.9)
  assert.equal(parseMultiplier('33.3%+35.2%').value, 68.5)
  assert.equal(parseMultiplier('130.8%/163.4%').value, 130.8)
  assert.equal(parseMultiplier('8.77%*3').value, 26.31)
  assert.equal(parseMultiplier('130.8%/163.4%').variants.length, 2)
})

test('panelFromApi：基础值、双暴、元素增伤', () => {
  assert.equal(panel.atk, 2000)
  assert.equal(panel.baseAtk, 800)
  assert.equal(panel.critRate, 70)
  assert.equal(panel.critDMG, 150)
  assert.equal(panel.dmgBonus.pyro, 46.6)
})

test('computeDamage：攻击、增伤、减抗、防御、暴击期望', () => {
  const r = computeDamage(panel, skill, [
    { stats: { atkPct: 20, dmgBonus: 40, critRate: 20, critDMG: 50 }, appliesTo: ['all'] },
    { enemy: { resShred: 20 }, appliesTo: ['all'] },
  ], { enemyLevel: 90, enemyRes: 10 })
  // atk 2000 + 800×20% = 2160；base = 4320；增伤 86.6%；暴击 90%/200%
  assert.ok(Math.abs(r.base - 4320) < 0.001)
  assert.ok(Math.abs(r.dmgBonus - 86.6) < 0.001)
  assert.ok(Math.abs(r.critMultiplier - (1 + 0.9 * 2)) < 0.0001)
  assert.ok(r.expected > r.nonCrit)
  assert.ok(r.crit > r.expected)
})

test('暴击期望：1 + CR×CD，暴击率封顶 100%', () => {
  const low = computeDamage({ ...panel, critRate: 0, critDMG: 0 }, skill, [{ stats: { critRate: 40, critDMG: 100 } }], {})
  const capped = computeDamage({ ...panel, critRate: 130 }, skill, [], {})
  assert.ok(Math.abs(low.critMultiplier - 1.4) < 0.0001)
  assert.ok(Math.abs(capped.critMultiplier - 2.5) < 0.0001)
})

test('reactionMultiplier：蒸发/融化吃精通与反应加成', () => {
  assert.ok(Math.abs(reactionMultiplier('none', 1000) - 1) < 1e-9)
  assert.ok(reactionMultiplier('vaporize', 100) > 1.5)
  assert.ok(reactionMultiplier('vaporize', 1000) > reactionMultiplier('vaporize', 100))
  assert.ok(reactionMultiplier('overload', 1000) > reactionMultiplier('overload', 100))
})

test('黑曜秘典：2件套全伤 15%，4件套暴击率 40%（不是爆伤）', () => {
  const stats = setSelfStats({ ObsidianCodex: 4 }, { element: 'pyro' })
  assert.equal(stats.panelStats.critRate, 40)
  assert.equal(stats.panelStats.elementalDmg, 15)
  assert.equal(stats.panelStats.critDMG, undefined)
  assert.equal(stats.fourPanelStats.critRate, 40)
  assert.equal(stats.twoPanelStats.elementalDmg, 15)
  const withSet = computeDamage({ ...panel, critRate: 5 }, { ...skill, tags: ['normal'], element: 'pyro', reaction: 'none' }, [{
    id: 'test-obsidian-four', source: '黑曜秘典', label: '4件套', stats: stats.fourPanelStats,
    appliesTo: ['all'], enabled: true, selfBuff: true, kind: 'set',
  }], {})
  const withoutSet = computeDamage({ ...panel, critRate: 5 }, { ...skill, tags: ['normal'], element: 'pyro', reaction: 'none' }, [], {})
  assert.ok(withSet.expected > withoutSet.expected)
})

test('换装面板：词条差值 + 套装差值', () => {
  const next = buildRecommendedPanel({
    charDetail: detail,
    currentArtifacts: [],
    nextArtifacts: [],
    currentSetCounts: {},
    nextSetCounts: { GladiatorsFinale: 4 },
    element: 'pyro',
    currentTotals: { atk_: 0, critRate_: 0 },
    mainStatTable: {},
  })
  // 角斗士 2 件套攻击 +18%，4 件套普攻 +35%（普攻不进入当前 E 技能）
  assert.ok(Math.abs(next.panel.atk - (2000 + 800 * 0.18)) < 0.01)
  assert.ok(next.setDelta.atkPct === 18 || next.setDelta.atkPct === 20)
  assert.ok(next.unmodeled.length === 0)
})

test('套装伤害类效果不混进面板，单独作为伤害增益返回', () => {
  const next = buildRecommendedPanel({
    charDetail: detail, currentArtifacts: [], nextArtifacts: [],
    currentSetCounts: { GladiatorsFinale: 4 }, nextSetCounts: { ShimenawasReminiscence: 4 },
    element: 'pyro',
    currentTotals: {}, mainStatTable: {},
  })
  assert.ok(next.currentSetDamage.normalDmg >= 35)
  assert.ok(next.nextSetDamage.normalDmg >= 50)
  assert.ok(!next.panel.normalDmg)
  const emblem = setSelfStats({ EmblemOfSeveredFate: 4 }, { element: 'pyro' })
  assert.ok(emblem.damageStats.burstDmgFromEr > 0)
  const converted = setDamageForPanel(emblem.damageStats, 200)
  assert.ok(converted.burstDmg > 0)
  assert.equal(converted.burstDmgFromEr, undefined)
})

test('套装效果：2/4 件套与未收录套装标记', () => {
  const known = setSelfStats({ EmblemOfSeveredFate: 4 }, { element: 'pyro' })
  assert.ok(known.stats.er >= 20)
  assert.ok(known.stats.burstDmgFromEr > 0)
  const unknown = setSelfStats({ SomeUnknownSet: 4 }, { element: 'pyro' })
  assert.deepEqual(unknown.unmodeled, ['SomeUnknownSet'])
})

test('队伍增益：班尼特、万叶、风套、可单独关闭', () => {
  const bennett = {
    name: '班尼特', constellation: 1, panel: { baseAtk: 800, atk: 1200, def: 700, em: 0, hp: 20000 },
    talentLevels: { burst: 10 },
    talents: { elemental_burst: { skill_table: JSON.stringify({ rows: [{ label: '攻击力加成比例', values: Array(15).fill('100.8%') }] }) } },
    weapon: { name: '西风剑', refinement: 5 }, setCounts: { NoblesseOblige: 4 }, manualBuffs: [],
  }
  const buffs = collectTeammateBuffs(bennett)
  const atk = buffs.find((b) => b.id === 'bennett-atk')
  assert.ok(atk)
  assert.ok(Math.abs(atk.stats.atkFlat - 966.4) < 0.01)
  assert.ok(buffs.some((b) => b.id === 'set-NoblesseOblige-atk'))

  const kazuha = {
    name: '枫原万叶', constellation: 2, panel: { baseAtk: 800, atk: 1000, def: 700, em: 1000, hp: 20000 },
    talentLevels: {}, talents: {}, weapon: { name: '苍古自由之誓', refinement: 1 }, setCounts: { ViridescentVenerer: 4 },
  }
  const kb = collectTeammateBuffs(kazuha)
  assert.ok(kb.some((b) => b.id === 'kazuha-a4'))
  assert.ok(kb.some((b) => b.id === 'kazuha-c2'))
  assert.ok(kb.some((b) => b.id === 'set-ViridescentVenerer-res'))
  const active = collectTeamBuffs([bennett, { ...kazuha, manualBuffs: [] }], skill)
  assert.ok(active.length > 0)
  assert.equal(new Set(active.map((b) => b.id)).size, active.length)
})

test('羽毛：茜特菈莉 C1 按 200% 元素精通追加基础伤害', () => {
  const citlali = {
    name: '茜特菈莉', constellation: 1,
    panel: { baseAtk: 800, atk: 1000, def: 700, em: 1000, hp: 20000 },
    talentLevels: {}, talents: {}, weapon: {}, setCounts: {}, manualBuffs: [],
  }
  const buffs = collectTeammateBuffs(citlali)
  const quill = buffs.find((buff) => buff.id === 'citlali-c1')
  assert.ok(quill)
  assert.equal(quill.stats.flatDamage, 2000)
  assert.equal(quill.hits, 10)
  const withQuill = computeDamage(panel, { ...skill, hits: 1 }, [quill], {})
  const without = computeDamage(panel, { ...skill, hits: 1 }, [], {})
  assert.ok(withQuill.base - without.base === 2000)
})

test('月曜反应：菈乌玛苍色祷歌作为独立反应附加伤害，不享受增伤/暴击', () => {
  const table = (rows) => JSON.stringify({ rows })
  const lauma = {
    name: '菈乌玛', constellation: 0,
    panel: { baseAtk: 800, atk: 1000, def: 700, em: 1000, hp: 20000 },
    talentLevels: { skill: 10, burst: 10 },
    talents: {
      elemental_burst: { skill_table: table([
        { label: '绽放、超绽放、烈绽放反应伤害提升', values: Array(15).fill('500.0%元素精通') },
        { label: '月绽放反应伤害提升', values: Array(15).fill('400.0%元素精通') },
      ]) },
      elemental_skill: { skill_table: table([
        { label: '元素抗性降低', values: Array(15).fill('25.0%') },
      ]) },
    },
    weapon: {}, setCounts: {}, manualBuffs: [],
  }
  const buffs = collectTeammateBuffs(lauma)
  const bloom = buffs.find((buff) => buff.id === 'lauma-verse-bloom')
  const lunar = buffs.find((buff) => buff.id === 'lauma-verse-lunar')
  assert.equal(bloom.stats.reactionFlat, 5000)
  assert.equal(lunar.stats.reactionFlat, 4000)
  const bloomActive = collectTeamBuffs([lauma], { ...skill, reaction: 'bloom' })
  const lunarActive = collectTeamBuffs([lauma], { ...skill, reaction: 'lunarBloom' })
  assert.ok(bloomActive.some((buff) => buff.id.endsWith('lauma-verse-bloom')))
  assert.ok(!bloomActive.some((buff) => buff.id.endsWith('lauma-verse-lunar')))
  assert.ok(lunarActive.some((buff) => buff.id.endsWith('lauma-verse-lunar')))
  const d = computeDamage(panel, { ...skill, reaction: 'bloom' }, bloomActive, { enemyRes: 10, reaction: 'bloom' })
  assert.ok(Math.abs(d.reactionExtra - 5000 * 0.9) < 0.01)
  const noReaction = computeDamage(panel, { ...skill, reaction: 'none' }, bloomActive, { enemyRes: 10, reaction: 'none' })
  assert.equal(noReaction.reactionExtra, 0)
})

test('尼可：虚己之赐 + 圣祝之引 + C2/C4/C6', () => {
  const nico = {
    name: '尼可', constellation: 6,
    panel: { baseAtk: 900, atk: 3000, def: 600, em: 0, hp: 15000 },
    talentLevels: { skill: 10, burst: 10 },
    talents: {
      elemental_skill: { skill_table: JSON.stringify({ rows: [
        { label: '虚己之赐攻击力加成比例', values: Array(15).fill('15.00%攻击力') },
        { label: '虚己之赐攻击力加成上限', values: Array(15).fill('600.0点') },
      ] }) },
    },
    weapon: {}, setCounts: {}, manualBuffs: [], supportTexts: [],
  }
  const buffs = collectTeammateBuffs(nico)
  const eAtk = buffs.find((buff) => buff.id === 'nico-e-atk')
  assert.ok(eAtk)
  assert.equal(eAtk.stats.atkFlat, 450) // min(600, 3000×15%)
  assert.ok(buffs.some((buff) => buff.id === 'nico-passive-atk'))
  assert.ok(buffs.some((buff) => buff.id === 'nico-c2-atk'))
  assert.ok(buffs.some((buff) => buff.id === 'nico-c2-res'))
  assert.ok(buffs.some((buff) => buff.id === 'nico-c4-quill' && buff.stats.flatDamage === 2100 && buff.hits === 8))
  assert.ok(buffs.some((buff) => buff.id === 'nico-c6-def' && buff.enemy.defShred === 40))
  assert.ok(!buffs.some((buff) => buff.id.startsWith('auto-')))
})

test('通用文本启发式：未收录角色也能识别显式队伍增益', () => {
  const teammate = {
    name: '测试辅助', constellation: 0, panel: { atk: 2000, baseAtk: 800, def: 600, em: 500, hp: 15000 },
    talentLevels: {}, talents: {}, weapon: {}, setCounts: {}, manualBuffs: [],
    supportTexts: [
      { name: '测试被动', kind: 'passive', description: '队伍中附近的当前场上角色的攻击力提升20%。' },
      { name: '测试命座', kind: 'constellation', description: '队伍中附近的角色暴击伤害提升40%，元素精通提升100点。' },
      { name: '测试减益', kind: 'constellation', description: '附近的敌人火元素抗性降低25%。' },
    ],
  }
  const buffs = collectTeammateBuffs(teammate)
  assert.ok(buffs.some((buff) => buff.stats?.atkPct === 20))
  assert.ok(buffs.some((buff) => buff.stats?.critDMG === 40))
  assert.ok(buffs.some((buff) => buff.stats?.em === 100))
  assert.ok(buffs.some((buff) => buff.enemy?.resShred === 25))
  assert.ok(buffs.every((buff) => buff.source.includes('自动识别')))
})

test('主角色自身增益：胡桃 E 按生命值上限、命座暴击与 A4 火伤', () => {
  const huTaoPanel = { ...panel, baseAtk: 800, hp: 30000, atk: 1500, element: 'pyro' }
  const texts = [
    { kind: 'passive', name: '血之灶火', description: '生命值低于50%时，获得33%火元素伤害加成。' },
    { kind: 'constellation', level: 4, name: '四命', description: '血梅香造成的伤害暴击率提升12%。' },
    { kind: 'constellation', level: 6, name: '六命', description: '暴击率提升100%。' },
  ]
  const talents = [{ type: 'elemental_skill', name_zh: '蝶引来生', skill_table: JSON.stringify({ rows: [
    { label: '攻击力提高', values: Array(15).fill('6.26%生命值上限') },
    { label: '攻击力提高上限', values: Array(15).fill('400%基础攻击力') },
  ] }) }]
  const buffs = buildSelfBuffs({ panel: huTaoPanel, texts, talents, constellation: 4, talentLevels: { skill: 10 } })
  const atk = buffs.find((buff) => buff.stats?.atkFlat)
  assert.ok(atk)
  assert.ok(Math.abs(atk.stats.atkFlat - 30000 * 0.0626) < 0.01)
  assert.ok(buffs.some((buff) => buff.stats?.elementalDmg === 33))
  assert.ok(buffs.some((buff) => buff.stats?.critRate === 12))
  assert.ok(!buffs.some((buff) => buff.stats?.critRate === 100))
  const d = computeDamage(huTaoPanel, { ...skill, reaction: 'none' }, buffs, {})
  const noSelf = computeDamage(huTaoPanel, { ...skill, reaction: 'none' }, [], {})
  assert.ok(d.expected > noSelf.expected)
})

test('自身/自动识别增益默认生效，不因技能标签被机器排除（玛薇卡 C1）', () => {
  const texts = [{ kind: 'constellation', level: 1, name: '夜主的授记', description: '获取战意后，玛薇卡的攻击力提升40%，持续8秒。' }]
  const buffs = buildSelfBuffs({
    panel: { ...panel, atk: 1500, element: 'pyro' }, texts, talents: [], element: 'pyro', constellation: 1, talentLevels: {},
  })
  const atk = buffs.find((buff) => buff.stats?.atkPct === 40)
  assert.ok(atk)
  assert.ok(buffAppliesToSkill(atk, { element: 'pyro', tags: ['charged'], reaction: 'none' }))
  const d = computeDamage({ ...panel, element: 'pyro' }, { ...skill, tags: ['charged'], element: 'pyro', reaction: 'none' }, buffs, {})
  const no = computeDamage({ ...panel, element: 'pyro' }, { ...skill, tags: ['charged'], element: 'pyro', reaction: 'none' }, [], {})
  assert.ok(d.expected > no.expected)
})

test('叠层参数：玛薇卡战意由玩家填写，按每点 2.9% 攻击力等系数换算', () => {
  const rows = [
    { label: '坠日斩伤害提升', values: Array(15).fill('每点战意/2.9%攻击力') },
    { label: '驰轮车普通攻击伤害提升', values: Array(15).fill('每点战意/0.51%攻击力') },
    { label: '驰轮车重击伤害提升', values: Array(15).fill('每点战意/1.02%攻击力') },
    { label: '战意上限', values: Array(15).fill('200') },
  ]
  const texts = [{ kind: 'passive', name: '基扬戈兹', description: '每点战意都将使当前场上角色造成的伤害提升0.2%，通过这种方式至多使队伍中的当前场上角色造成的伤害提升40%。' }]
  const talents = [{ type: 'elemental_burst', name_zh: '燔天之时', skill_table: JSON.stringify({ rows }) }]
  const params = detectCharacterParameters({ texts, talents })
  assert.equal(params.length, 1)
  assert.equal(params[0].key, '战意')
  assert.equal(params[0].max, 200)
  assert.equal(params[0].effects.length, 4)
  const buffs = buildStackBuffs({ parameters: params, values: { 战意: 200 }, panel: { atk: 2000 } })
  const burst = buffs.find((buff) => buff.label.includes('坠日斩'))
  assert.ok(burst)
  assert.ok(Math.abs(burst.stats.flatDamage - 2000 * 0.029 * 200) < 0.01)
  assert.ok(buffs.some((buff) => Math.abs(buff.stats.flatDamage - 2000 * 0.0051 * 200) < 0.01))
  assert.ok(buffs.some((buff) => Math.abs(buff.stats.flatDamage - 2000 * 0.0102 * 200) < 0.01))
  assert.ok(buffs.some((buff) => buff.stats.dmgBonus === 40))
  assert.equal(buildStackBuffs({ parameters: params, values: { 战意: 0 }, panel: { atk: 2000 } }).length, 0)
  // A4 的每点 0.2% 只能由叠层计算，不能被自身文本解析成固定 0.2%
  const selfBuffs = buildSelfBuffs({
    panel: { ...panel, atk: 2000, element: 'pyro' }, texts, talents: [],
    element: 'pyro', constellation: 0, talentLevels: {},
  })
  assert.ok(!selfBuffs.some((buff) => buff.stats?.dmgBonus === 0.2))
})

test('元素共鸣：四人队伍中双火/双水/双草/双冰分别触发伤害类共鸣', () => {
  const pyro = elementalResonanceBuffs(['pyro', 'pyro', 'hydro', 'hydro'])
  assert.deepEqual(pyro.map((buff) => buff.id).sort(), ['resonance-hydro', 'resonance-pyro'])
  assert.equal(pyro.find((buff) => buff.id === 'resonance-pyro').stats.atkPct, 25)
  assert.equal(pyro.find((buff) => buff.id === 'resonance-hydro').stats.hpPct, 25)
  const dendro = elementalResonanceBuffs(['dendro', 'dendro', 'pyro', 'pyro'])
  assert.equal(dendro.find((buff) => buff.id === 'resonance-dendro').stats.em, 50)
  const cryo = elementalResonanceBuffs(['cryo', 'cryo', 'hydro', 'hydro'])
  assert.equal(cryo.find((buff) => buff.id === 'resonance-cryo').stats.critRate, 15)
  assert.equal(elementalResonanceBuffs(['pyro', 'hydro', 'cryo', 'dendro']).length, 0)
})

test('基础攻击力：玛薇卡 C2 的 200 点走 baseAtkFlat，不是普通攻击力', () => {
  const texts = [{
    kind: 'constellation', level: 2, name: '灰烬的代价',
    description: '处于夜魂加持状态下时，玛薇卡的基础攻击力提升200点，并根据诸火武装的形态获得对应效果。',
  }]
  const panel3000 = { ...panel, baseAtk: 1000, atk: 2000, element: 'pyro' }
  const buffs = buildSelfBuffs({ panel: panel3000, texts, talents: [], element: 'pyro', constellation: 2, talentLevels: {} })
  const base = buffs.find((buff) => buff.stats?.baseAtkFlat === 200)
  assert.ok(base)
  assert.ok(!buffs.some((buff) => buff.stats?.atkFlat === 200))
  const d = computeDamage(panel3000, { ...skill, scalingStat: 'atk', multiplier: 100, reaction: 'none' }, buffs, {})
  assert.equal(d.stats.baseAtk, 1200)
  assert.equal(d.stats.atk, 2400)
})

test('天之美赐/穹境示现之夜：GOOD key 可识别，且按魔导秘仪/月兆条件切换', () => {
  const celestialBase = setSelfStats({ CelestialGift: 4 }, { element: 'pyro', conditions: { mystic: false } })
  const celestialMystic = setSelfStats({ CelestialGift: 4 }, { element: 'pyro', conditions: { mystic: true } })
  assert.equal(celestialBase.fourPanelStats.elementalDmg, 20)
  assert.equal(celestialMystic.fourPanelStats.elementalDmg, 40)
  const byName = setSelfStats({ UnknownGoodKey: 4 }, { element: 'pyro', names: { UnknownGoodKey: '天之美赐' }, conditions: { mystic: true } })
  assert.equal(byName.fourPanelStats.elementalDmg, 40)
  const nightInitial = setSelfStats({ NightOfTheSkysUnveiling: 4 }, { element: 'dendro', conditions: { moonPhase: 'initial' } })
  const nightFull = setSelfStats({ NightOfTheSkysUnveiling: 4 }, { element: 'dendro', conditions: { moonPhase: 'full' } })
  assert.equal(nightInitial.fourPanelStats.critRate, 15)
  assert.equal(nightFull.fourPanelStats.critRate, 30)
  const scrollBase = setSelfStats({ ScrollOfTheHeroOfCinderCity: 4 }, { element: 'pyro', conditions: { nightsoul: false } })
  const scrollNs = setSelfStats({ ScrollOfTheHeroOfCinderCity: 4 }, { element: 'pyro', conditions: { nightsoul: true } })
  assert.equal(scrollBase.fourPanelStats.elementalDmg, 12)
  assert.equal(scrollNs.fourPanelStats.elementalDmg, 28)
})

test('技能表：胡桃 E 血梅香 10 级 = 115.2%，选项带技能标签', () => {
  const table = JSON.stringify({ rows: [{ label: '血梅香伤害', values: ['64.0%', '68.8%', '73.6%', '80.0%', '84.8%', '89.6%', '96.0%', '102.4%', '108.8%', '115.2%'] }] })
  const talent = { type: 'elemental_skill', name_zh: '蝶引来生', skill_table: table, description_zh: '基于生命值上限' }
  const rows = talentRows(talent, 10)
  assert.equal(rows[0].value, 115.2)
  const options = skillOptionsForTalent(talent, 'pyro', 10)
  assert.equal(options[0].tags[0], 'skill')
  assert.equal(options[0].scalingStat, 'atk')
  assert.ok(options.every((option) => Number.isInteger(option.index)))
  assert.equal(new Set(options.map((option) => option.index)).size, options.length)
})

test('边际收益：暴击/爆伤/攻击都应有正的成长性权重', () => {
  const rows = marginalStatGains(panel, skill, [], { enemyLevel: 90, enemyRes: 10 })
  const cr = rows.find((r) => r.key === 'critRate_')
  const cd = rows.find((r) => r.key === 'critDMG_')
  const atk = rows.find((r) => r.key === 'atk_')
  assert.ok(cr.gain > 0 && cd.gain > 0 && atk.gain > 0)
  assert.ok(cr.weight >= 0 && cr.weight <= 1)
  assert.ok(rows[0].weight >= rows[rows.length - 1].weight)
})

test('队友面板：等级/武器/圣遗物与套装', () => {
  const p = buildTeammatePanel({
    charRow: { hp_90: 12000, atk_90: 200, def_90: 700, ascension_stat: '元素充能效率', ascension_stats: '26.7%' },
    weapon: { name: '西风剑', maxBaseAtk: 454, secondaryStat: '元素充能效率', maxSecondaryValue: 61.3 },
    artifacts: [{ rarity: 5, level: 20, mainStatKey: 'atk_', substats: [{ key: 'critRate_', value: 10 }] }],
    level: 90, element: 'pyro', setOverride: { NoblesseOblige: 4 }, mainStatTable: {},
  })
  assert.ok(p.baseAtk > 200)
  assert.ok(p.er > 100)
  assert.ok(p.critRate >= 5 + 10)
})

console.log('\n实战伤害分析')
if (failures.length === 0) {
  console.log(`  ✓ 全部 ${passed} 项通过`)
  process.exit(0)
}
for (const f of failures) console.log(`  ✗ ${f.name}\n      ${f.error}`)
console.log(`\n${passed} passed, ${failures.length} failed`)
process.exit(1)
