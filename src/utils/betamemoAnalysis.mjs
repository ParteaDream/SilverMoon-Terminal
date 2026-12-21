// ═════════════════════════════════════════════════════════════════
// Beta 备忘录 · 数据分析
//
// 纯逻辑：把本地测试任务整理成「历代版本收益」序列。
//    · 版本名按数字段自然排序（7.2 < 7.10），同名时按创建时间稳定排序；
//    · 估计收入 = 测试任务 + Bug反馈 + 已完成追加任务；
//    · 实收原石 / 实收人民币来自任务「文字信息 → 实收」；
//    · 最新一个版本若还没填实收，标记为「估计」——图表据此画虚线段；
//      中间版本缺实收不补估计（没有记录就是没有记录）。
//
// 这个模块不依赖 React，Node 可直接 import 做回归测试。
// ═════════════════════════════════════════════════════════════════

/** 数字输入 → 非负数字（空串 / 非法 / 负数都算 0） */
export function numValue(v) {
  const n = parseFloat(v)
  return isNaN(n) || n <= 0 ? 0 : n
}

/**
 * 解析版本名前缀里的数字段：'7.2' → [7,2]，'v6.10 测试' → [6,10]。
 * 不能解析时返回 null（这类任务按创建时间排序）。
 */
export function parseVersion(name) {
  const text = String(name ?? '').trim()
  const m = text.match(/^[vV]?\s*(\d+(?:[._]\d+)*)/)
  if (!m) return null
  const parts = m[1].split(/[._]/).map(Number)
  return parts.every(n => Number.isFinite(n)) ? parts : null
}

function createdAtMs(task) {
  const t = Date.parse(task?.createdAt || '')
  return Number.isFinite(t) ? t : 0
}

function compareStable(a, b) {
  const ta = createdAtMs(a)
  const tb = createdAtMs(b)
  if (ta !== tb) return ta - tb
  const na = String(a?.name ?? '')
  const nb = String(b?.name ?? '')
  if (na === nb) return 0
  return na < nb ? -1 : 1
}

/**
 * 版本排序比较器：数字段逐段比较，短的在前（7.2 < 7.2.1）。
 * 任一任务不是版本名、或数字段完全相同时，退回创建时间；都相同再看名称。
 */
export function compareTasksByVersion(a, b) {
  const va = parseVersion(a?.name)
  const vb = parseVersion(b?.name)
  if (va && vb) {
    const n = Math.min(va.length, vb.length)
    for (let i = 0; i < n; i++) {
      if (va[i] !== vb[i]) return va[i] - vb[i]
    }
    if (va.length !== vb.length) return va.length - vb.length
  }
  return compareStable(a, b)
}

/**
 * 一条任务的收入拆解。
 * @param {object} task
 * @param {string[]} [typeKeys] 只统计这些测试类型的原石；不传时统计 income.testTypes 的全部键
 * @returns {{testTotal:number, bug:number, addTotal:number, estimated:number}}
 */
export function incomeBreakdown(task, typeKeys) {
  const income = task?.income || {}
  const testTypes = income.testTypes || {}
  const keys = Array.isArray(typeKeys) ? typeKeys : Object.keys(testTypes)
  let testTotal = 0
  for (const key of keys) testTotal += numValue(testTypes[key])
  const bug = numValue(income.bug)
  const addTotal = (task?.additionalTasks || [])
    .filter(item => item?.done)
    .reduce((sum, item) => sum + numValue(item.reward), 0)
  return { testTotal, bug, addTotal, estimated: testTotal + bug + addTotal }
}

/**
 * 构建「历代版本收益」序列。
 *
 * @param {Array<object>} tasks 本地测试任务
 * @returns {{
 *   points: Array<object>,
 *   actualPoints: Array<object>,
 *   rmbPoints: Array<object>,
 *   latest: object|null,
 *   latestEstimate: object|null,
 *   summary: object,
 * }}
 */
export function buildEarningsSeries(tasks) {
  const list = Array.isArray(tasks) ? tasks : []
  const points = []

  for (const task of list) {
    if (!task || typeof task !== 'object') continue
    const breakdown = incomeBreakdown(task)
    const income = task.income || {}
    const actualPrimogems = numValue(income.actualPrimogems)
    const actualRmb = numValue(income.actualRmb)
    const hasAny = breakdown.estimated > 0 || actualPrimogems > 0 || actualRmb > 0
    if (!hasAny) continue

    points.push({
      id: task.id || '',
      name: String(task.name || '未命名任务'),
      createdAt: task.createdAt || '',
      actualPrimogems,
      actualRmb,
      estimated: breakdown.estimated,
      testTotal: breakdown.testTotal,
      bug: breakdown.bug,
      addTotal: breakdown.addTotal,
      hasActual: actualPrimogems > 0,
      hasRmb: actualRmb > 0,
      isLatestEstimate: false,
      actualDelta: null,
      actualDeltaPct: null,
    })
  }

  points.sort(compareTasksByVersion)

  // 实收环比：只跟「上一条有实收的版本」比，中间缺记录的版本不参与
  let prevActual = null
  for (const point of points) {
    if (!point.hasActual) continue
    if (prevActual) {
      point.actualDelta = point.actualPrimogems - prevActual.actualPrimogems
      point.actualDeltaPct = prevActual.actualPrimogems > 0
        ? point.actualDelta / prevActual.actualPrimogems
        : null
    }
    prevActual = point
  }

  // 最新版本还没实收 → 用估计值收尾（图表画虚线）
  const latest = points.length ? points[points.length - 1] : null
  if (latest && !latest.hasActual && latest.estimated > 0) {
    latest.isLatestEstimate = true
  }

  const actualPoints = points.filter(p => p.hasActual)
  const rmbPoints = points.filter(p => p.hasRmb)
  const actualTotal = actualPoints.reduce((sum, p) => sum + p.actualPrimogems, 0)
  const rmbTotal = rmbPoints.reduce((sum, p) => sum + p.actualRmb, 0)
  const averageActual = actualPoints.length ? actualTotal / actualPoints.length : 0

  return {
    points,
    actualPoints,
    rmbPoints,
    latest,
    latestEstimate: latest && latest.isLatestEstimate ? latest : null,
    summary: {
      versionCount: points.length,
      actualCount: actualPoints.length,
      rmbCount: rmbPoints.length,
      actualTotal,
      rmbTotal,
      averageActual,
      latest,
    },
  }
}
