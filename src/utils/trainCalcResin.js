/**
 * trainCalcResin.js — 还需材料 → 体力 → 时间
 *
 * 依据「游戏数据 → 地脉掉率 / 地脉衍出」：
 *   · 材料本（天赋书 / 武器突破素材）20 体力一次，按掉率折算出「还需刷几次」
 *   · 地脉衍出：启示之花（经验）20 体力 = 1000 摩拉 + 130,000 经验；藏金之花（摩拉）20 体力 = 61,000 摩拉
 *   · 世界Boss 40 体力/次；周本Boss 30 体力/次（每周前 3 次，之后 60）
 *   · 通用掉落（怪物掉落）、地区特产、智识之冕、武器经验（精锻矿由锻造获得）与体力无关，不计入
 *   · 原粹树脂每 8 分钟恢复 1 点 → 时间 = 体力 × 8 分钟
 *
 * 支持只算「选中材料」：sources 为 Set 时只统计这些来源。
 */

import {
  DOMAIN_SOURCES, LEYLINE_SOURCES, BOSS_SOURCES, EXP_VALUE, RESIN_MINUTES_PER_POINT,
} from './trainCalcData.js'
import { resinToText } from './trainCalcMath.js'

/** 行的 kind → 体力来源 key（null = 与体力无关） */
export function resinSourceForRow(row) {
  if (!row || row.optional) return null
  switch (row.kind) {
    case 'talentBook': return 'talentBook'
    case 'weaponAsc': return 'weaponAsc'
    case 'mora': return 'mora'
    case 'expBook': return 'exp'   // 角色经验书：体力来源是启示之花
    case 'boss': return 'worldBoss'
    case 'weekly': return 'weeklyBoss'
    case 'gem': return 'gem'
    default: return null
  }
}

/** 与体力无关的材料类别（UI 用来提示「未计入」） */
const EXCLUDED_LABEL = {
  expBook: null, // 经验书本身由启示之花产出，已折算
  ore: '武器经验（精锻矿由锻造/挖矿获得）',
  specialty: '地区特产（大世界采集）',
  crown: '智识之冕（活动/纪行）',
  talentCommon: '通用掉落（怪物掉落）',
  weaponElite: '精英怪掉落（怪物掉落）',
  weaponCommon: '普通怪掉落（怪物掉落）',
  common: '通用掉落（怪物掉落）',
}

const gemValue = gems => Object.entries(gems).reduce((s, [rarity, n]) => s + n * Math.pow(3, Number(rarity) - 2), 0)
const WORLD_GEM_VALUE = gemValue(BOSS_SOURCES.worldBoss.gems)
const WEEKLY_GEM_VALUE = gemValue(BOSS_SOURCES.weeklyBoss.gems)

/**
 * @param {object} plan computePlan 的结果
 * @param {Set<string>|null} sources 只统计这些来源；null = 全部
 */
export function computeResinPlan(plan, sources = null) {
  if (!plan) return null
  const has = key => !sources || sources.size === 0 || sources.has(key)
  const entries = []
  const rows = plan.rows || []

  // ── 经验（角色）：地脉衍出·启示之花 ──
  let moraCredit = 0
  const expInfo = plan.exp?.character || null
  if (expInfo && has('exp') && expInfo.remaining > 0) {
    const src = LEYLINE_SOURCES.exp
    const runs = Math.ceil(expInfo.remaining / src.exp)
    moraCredit = runs * src.mora
    entries.push({
      key: 'exp', name: src.name, runs, resinPerRun: src.resin, resin: runs * src.resin,
      detail: `每次 ${src.desc}（${src.exp.toLocaleString()} 经验），还需 ${Math.round(expInfo.remaining).toLocaleString()} 经验`,
    })
  }

  // ── 摩拉：地脉衍出·藏金之花（先抵扣启示之花带来的摩拉） ──
  const moraRow = rows.find(r => r.kind === 'mora')
  if (moraRow && has('mora')) {
    const src = LEYLINE_SOURCES.mora
    const need = Math.max(0, moraRow.remaining - moraCredit)
    if (need > 0) {
      const runs = Math.ceil(need / src.mora)
      entries.push({
        key: 'mora', name: src.name, runs, resinPerRun: src.resin, resin: runs * src.resin,
        detail: `每次 ${src.desc}${moraCredit > 0 ? `（已扣除启示之花的 ${moraCredit.toLocaleString()} 摩拉）` : ''}`,
      })
    }
  }

  // ── 世界Boss / 周本 ──
  const bossRow = rows.find(r => r.kind === 'boss')
  const weeklyRow = rows.find(r => r.kind === 'weekly')
  const gemRows = rows.filter(r => r.kind === 'gem')

  let bossRuns = 0
  if (bossRow && has('worldBoss') && bossRow.remaining > 0) {
    const src = BOSS_SOURCES.worldBoss
    bossRuns = Math.ceil(bossRow.remaining / src.drops)
  }
  let weeklyRuns = 0
  if (weeklyRow && has('weeklyBoss') && weeklyRow.remaining > 0) {
    const src = BOSS_SOURCES.weeklyBoss
    weeklyRuns = Math.ceil(weeklyRow.remaining / src.drops)
  }

  // ── 元素石：先由上面两种 Boss 的副产物抵扣，不足再补刷世界Boss ──
  let extraBossRuns = 0
  let gemNeedValue = 0
  let gemCreditValue = 0
  if (has('gem') && gemRows.length) {
    gemNeedValue = gemRows.reduce((s, r) => s + Math.max(0, r.remaining) * Math.pow(3, (r.tier || 1) - 1), 0)
    gemCreditValue = bossRuns * WORLD_GEM_VALUE + weeklyRuns * WEEKLY_GEM_VALUE
    const rest = gemNeedValue - gemCreditValue
    if (rest > 0) extraBossRuns = Math.ceil(rest / WORLD_GEM_VALUE)
  }
  bossRuns += extraBossRuns

  if (bossRuns > 0) {
    const src = BOSS_SOURCES.worldBoss
    entries.push({
      key: 'worldBoss', name: src.name, runs: bossRuns, resinPerRun: src.resin, resin: bossRuns * src.resin,
      detail: extraBossRuns > 0
        ? `每次约 ${src.drops.toFixed(1)} 个 Boss 素材；其中 ${extraBossRuns} 次为补元素石`
        : `每次约 ${src.drops.toFixed(1)} 个 Boss 素材（并产出元素石）`,
    })
  }
  if (weeklyRuns > 0) {
    const src = BOSS_SOURCES.weeklyBoss
    const cheap = Math.min(weeklyRuns, 3)
    const resin = cheap * src.resin + Math.max(0, weeklyRuns - cheap) * src.resinAfter3
    entries.push({
      key: 'weeklyBoss', name: src.name, runs: weeklyRuns, resinPerRun: src.resin, resin,
      detail: `每次约 ${src.drops.toFixed(1)} 个周本掉落（+33% 概率异梦溶媒）；前 3 次 30 体力，之后 60 体力，且受每周领取次数限制`,
      warn: weeklyRuns > 3,
    })
  }

  // ── 材料本（天赋书 / 武器突破素材）──
  for (const s of (plan.series || [])) {
    if (s.mode !== 'domain' || !s.domain || s.domain.runs <= 0) continue
    if (!has(s.kind)) continue
    entries.push({
      // 组合里同一类别可能有多套系列（如两个角色各用一套天赋书）→ key 必须带系列，否则 React 会警告重复 key
      key: `${s.kind}:${s.series}`,
      sourceKey: s.kind,
      name: s.domain.name,
      runs: s.domain.runs,
      resinPerRun: s.domain.resin,
      resin: s.domain.resinTotal,
      detail: `预计产出 ${s.domain.yieldPerTier
        .filter(y => y.count > 0.5)
        .map(y => `${y.rarity} 星×${Math.round(y.count)}`)
        .join(' / ')}`,
    })
  }

  const totalResin = entries.reduce((s, e) => s + e.resin, 0)
  const minutes = totalResin * RESIN_MINUTES_PER_POINT

  // 未计入体力的材料（提示用）
  const excluded = []
  const seen = new Set()
  for (const r of rows) {
    if (r.optional && r.kind !== 'ore') continue // 精锻矿是可选输入行，但要提示"未计入"
    if (!r.optional && resinSourceForRow(r)) continue
    const label = EXCLUDED_LABEL[r.kind]
    if (!label || seen.has(r.kind)) continue
    seen.add(r.kind)
    excluded.push(label)
  }

  return {
    entries,
    totalResin,
    minutes,
    text: resinToText(totalResin),
    excluded,
    gemNeedValue,
    gemCreditValue,
    extraBossRuns,
  }
}

export { DOMAIN_SOURCES, LEYLINE_SOURCES, BOSS_SOURCES, RESIN_MINUTES_PER_POINT }
