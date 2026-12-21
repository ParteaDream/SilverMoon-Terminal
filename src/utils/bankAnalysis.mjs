// ═════════════════════════════════════════════════════════════════
// 北国银行 · 抽数折线数据
//
// 把收支记录的「当日最后一期」折算成可抽数：
//   纠缠之缘 + ⌊(原石 + 创世结晶) / 160⌋ + ⌊星辉 / 5⌋
// 同时记录同一天各期的折算区间（期初 / 最高 / 最低 / 期末），
// 供折线图画出「日内区间」蜡烛。
// 已垫抽数联动开启时，再按当日结束前一刻的垫抽数叠加：
//   合计 = 折算抽数 + 已垫抽数
//
// 纯逻辑、不依赖 React；垫抽数由调用方按 pityAtDate 预先算好传入。
// ═════════════════════════════════════════════════════════════════
import { PITY_GROUPS, PITY_KEYS, sumPity } from './pityAtDate.js'

/** 一期快照 → 纠缠之缘等价（并给出不足 160 / 5 的余数） */
export function periodToFates(period) {
  const primogems = Number(period?.primogems) || 0
  const fates = Number(period?.intertwinedFates) || 0
  const genesisCrystals = Number(period?.genesisCrystals) || 0
  const starglitter = Number(period?.starglitter) || 0
  const totalPrimo = primogems + genesisCrystals // 创世结晶 → 原石 (1:1)
  const fatesFromPrimo = Math.floor(totalPrimo / 160) // 原石 → 纠缠之缘 (160:1)
  const leftoverPrimo = totalPrimo % 160
  const fatesFromGlitter = Math.floor(starglitter / 5) // 星辉 → 纠缠之缘 (5:1)
  const leftoverGlitter = starglitter % 5
  return {
    fates: fates + fatesFromPrimo + fatesFromGlitter,
    leftoverPrimo,
    leftoverGlitter,
  }
}

function compareCreatedAt(a, b) {
  const ta = Date.parse(a?.createdAt || '')
  const tb = Date.parse(b?.createdAt || '')
  const va = Number.isFinite(ta) ? ta : 0
  const vb = Number.isFinite(tb) ? tb : 0
  if (va !== vb) return va - vb
  return String(a?.id || '') < String(b?.id || '') ? -1 : String(a?.id || '') > String(b?.id || '') ? 1 : 0
}

/** 记录按日期升序（同日按创建时间），只保留至少有一期数据的记录 */
export function sortBankRecords(records) {
  return (Array.isArray(records) ? records : [])
    .filter(r => r && Array.isArray(r.periods) && r.periods.length > 0)
    .slice()
    .sort((a, b) => {
      const da = String(a.date || '')
      const db = String(b.date || '')
      if (da !== db) return da < db ? -1 : 1
      return compareCreatedAt(a, b)
    })
}

function sortedPeriodsOf(record) {
  return [...(Array.isArray(record?.periods) ? record.periods : [])]
    .sort((a, b) => (a?.seq || 0) - (b?.seq || 0))
}

/**
 * 构建抽数折线序列。
 *
 * @param {Array<object>} records 北国银行记录
 * @param {{
 *   pityByRecordId?: object,
 *   selectedKeys?: string[],
 *   includePity?: boolean,
 * }} [options]
 *   pityByRecordId: { [recordId]: { start, end } }，由 pityRangeAtDate 生成
 *   selectedKeys: 计入的祈愿分组（character / weapon / chronicled）
 *   includePity: 是否把已垫抽数计入折线（对应右上角开关 + 档案就绪）
 */
export function buildBankSeries(records, {
  pityByRecordId = null,
  selectedKeys = null,
  includePity = false,
} = {}) {
  const keys = Array.isArray(selectedKeys) ? selectedKeys : PITY_KEYS
  const points = sortBankRecords(records).map(record => {
    const periods = sortedPeriodsOf(record)
    const period = periods[periods.length - 1] || null
    const conv = periodToFates(period)
    const dayFates = periods.map(item => periodToFates(item).fates)
    const fatesOpen = dayFates.length ? dayFates[0] : conv.fates
    const fatesHigh = dayFates.length ? Math.max(conv.fates, ...dayFates) : conv.fates
    const fatesLow = dayFates.length ? Math.min(conv.fates, ...dayFates) : conv.fates
    const range = includePity ? (pityByRecordId?.[record.id] || null) : null
    const pity = range ? sumPity(range.end, keys) : 0
    const pityBreakdown = {}
    if (range) {
      for (const group of PITY_GROUPS) {
        if (keys.includes(group.key)) {
          pityBreakdown[group.key] = Number(range.end?.[group.key]) || 0
        }
      }
    }
    return {
      id: record.id,
      date: record.date,
      periodCount: record.periods.length,
      fates: conv.fates,
      fatesOpen,
      fatesHigh,
      fatesLow,
      // 日内变化只用折算口径（已垫抽数只有日界值，无法还原到每一期）
      intradayDelta: conv.fates - fatesOpen,
      leftoverPrimo: conv.leftoverPrimo,
      leftoverGlitter: conv.leftoverGlitter,
      pity,
      pityBreakdown: range ? pityBreakdown : null,
      total: conv.fates + pity,
      fatesDelta: null,
      pityDelta: null,
      totalDelta: null,
    }
  })

  for (let i = 1; i < points.length; i++) {
    points[i].fatesDelta = points[i].fates - points[i - 1].fates
    points[i].pityDelta = points[i].pity - points[i - 1].pity
    points[i].totalDelta = points[i].total - points[i - 1].total
  }

  const first = points[0] || null
  const latest = points[points.length - 1] || null
  let maxPoint = first
  let minPoint = first
  for (const p of points) {
    if (!maxPoint || p.total > maxPoint.total) maxPoint = p
    if (!minPoint || p.total < minPoint.total) minPoint = p
  }

  return {
    points,
    first,
    latest,
    maxPoint,
    minPoint,
    change: first && latest ? latest.total - first.total : 0,
    changePct: first && latest && first.total > 0 ? (latest.total - first.total) / first.total : null,
  }
}
