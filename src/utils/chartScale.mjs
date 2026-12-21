// ═════════════════════════════════════════════════════════════════
// 折线图公共刻度
//
// 给「原石 / 人民币 / 抽数」这类非负数值生成好看的 0 起点刻度：
//   niceScale(9950, { tickCount: 4 }) → step 2500, max 10000,
//   ticks [0, 2500, 5000, 7500, 10000]
// ═════════════════════════════════════════════════════════════════

/** 把任意步长向上取整到 1 / 2 / 2.5 / 5 / 10 × 10^n */
export function niceStep(raw) {
  const v = Number(raw)
  if (!Number.isFinite(v) || v <= 0) return 1
  const exp = Math.floor(Math.log10(v))
  const base = Math.pow(10, exp)
  const f = v / base
  const nice = f <= 1 ? 1 : f <= 2 ? 2 : f <= 2.5 ? 2.5 : f <= 5 ? 5 : 10
  return nice * base
}

/**
 * 非负数值的 0 起点刻度。
 * @param {number} max 数据最大值
 * @param {{tickCount?: number}} [opts] 期望的区间数（默认 4）
 * @returns {{min:number,max:number,step:number,ticks:number[]}}
 */
export function niceScale(max, { tickCount = 4 } = {}) {
  const safeMax = Number.isFinite(max) && max > 0 ? max : 0
  if (safeMax === 0) return { min: 0, max: 1, step: 1, ticks: [0, 1] }

  const count = Number.isFinite(tickCount) && tickCount > 0 ? tickCount : 4
  const step = niceStep(safeMax / count)
  const top = Math.ceil(safeMax / step) * step
  const ticks = []
  // 用索引乘步长，避免反复累加产生 0.30000000000000004 这类尾巴
  for (let i = 0; i * step <= top + step * 1e-9; i++) {
    ticks.push(Number((i * step).toFixed(6)))
  }
  return { min: 0, max: Number(top.toFixed(6)), step, ticks }
}

/** 刻度文本：整数不带小数；2.5 / 0.25 这类步长保留对应位数 */
export function formatAxisValue(value, step = 1) {
  const v = Number(value) || 0
  const s = Number(step) || 1
  let decimals
  if (s >= 1) {
    // 2.5、7.5 这类「大于 1 但带小数」的步长也必须显示小数，否则会被四舍五入成 3 / 8
    decimals = Number.isInteger(s) ? 0 : (String(s).split('.')[1] || '').length
  } else {
    decimals = Math.min(4, Math.ceil(-Math.log10(s)) + 1)
  }
  return v.toLocaleString('zh-CN', {
    minimumFractionDigits: 0,
    maximumFractionDigits: Math.max(0, decimals),
  })
}

/** 截断图表 x 轴标签（完整名称放 title / 明细表） */
export function truncateLabel(text, max = 10) {
  const s = String(text ?? '')
  return s.length > max ? s.slice(0, Math.max(1, max - 1)) + '…' : s
}

/**
 * 在 n 个等距数据点里挑选 x 轴标签下标：
 *   · 必含首尾；
 *   · 标签数量按可用宽度 / 最小间距控制，且均匀铺开，避免最后两个标签挤在一起；
 *   · n 很小时全部显示。
 *
 * @param {number} count 数据点数量
 * @param {number} width 绘图区宽度（px）
 * @param {number} [approxGap] 每个标签期望占用的最小宽度（px）
 * @returns {number[]} 升序下标
 */
export function pickLabelIndices(count, width, approxGap = 62) {
  const n = Math.max(0, Math.floor(Number(count) || 0))
  if (n === 0) return []
  if (n === 1) return [0]
  const usable = Math.max(1, Number(width) || 0)
  const slots = Math.max(2, Math.floor(usable / Math.max(1, approxGap)))
  if (slots >= n) return Array.from({ length: n }, (_, i) => i)
  const out = []
  for (let k = 0; k < slots; k++) {
    const idx = Math.round((k * (n - 1)) / (slots - 1))
    if (out[out.length - 1] !== idx) out.push(idx)
  }
  return out
}

// ═════════════════════════════════════════════════════════════════
// 时间轴（记录日期不等距）
//
// 记录不是每天都有，横轴按「天数差」铺开才能看出间隔长短：
// 相邻两天挨得近，隔了两个月就拉得很远。
// ═════════════════════════════════════════════════════════════════

/**
 * 'YYYY-MM-DD' → 自 1970-01-01 起的天数。
 * 用 UTC 计算，避免夏令时把某天算成 25 小时；解析失败返回 NaN。
 */
export function toDayNumber(dateText) {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(dateText ?? ''))
  if (!match) return NaN
  return Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])) / 86400000
}

/** 相邻坐标间距的中位数：时间轴不等距时用它定柱宽、命中容差 */
export function medianSpacing(positions) {
  const n = positions?.length || 0
  if (n < 2) return 0
  const gaps = []
  for (let i = 1; i < n; i += 1) gaps.push(positions[i] - positions[i - 1])
  gaps.sort((a, b) => a - b)
  return gaps[Math.floor((gaps.length - 1) / 2)]
}

/**
 * 二分找离 value 最近的坐标下标。
 * 时间轴不等距，「四舍五入到槽位」不再成立，悬停 / 点击都改走这里。
 * 空数组返回 -1。
 */
export function nearestIndexByPosition(positions, value) {
  const n = positions?.length || 0
  if (!n) return -1
  if (n === 1) return 0
  const v = Number(value) || 0
  if (v <= positions[0]) return 0
  if (v >= positions[n - 1]) return n - 1
  let lo = 0
  let hi = n - 1
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1
    if (positions[mid] <= v) lo = mid
    else hi = mid
  }
  return v - positions[lo] <= positions[hi] - v ? lo : hi
}

/**
 * 时间轴 x 轴标签：从右往左贪心挑出互不重叠的下标。
 *   · 首尾必标（首尾会撞在一起时，宁可不标紧挨着首位的那个）；
 *   · 任意两个标签的实际像素间距 ≥ minGap。
 *
 * @param {number[]} positions 每个点已算好的像素坐标（升序）
 * @param {number} [minGap] 标签之间至少留出的像素
 * @returns {number[]} 升序下标
 */
export function pickLabelIndicesByGap(positions, minGap = 44) {
  const n = positions?.length || 0
  if (n === 0) return []
  if (n === 1) return [0]
  const gap = Math.max(1, Number(minGap) || 0)
  const out = [n - 1]
  for (let i = n - 2; i >= 0; i -= 1) {
    if (positions[out[out.length - 1]] - positions[i] >= gap) out.push(i)
  }
  out.reverse()
  if (out[0] !== 0) {
    if (positions[out[0]] - positions[0] < gap) out.shift()
    out.unshift(0)
  }
  return out
}

