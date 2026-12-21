#!/usr/bin/env node
/**
 * Beta 备忘录 · 数据分析纯逻辑回归
 *
 * 覆盖用户实际使用到的口径：
 *   · 版本按数字段排序（7.2 < 7.10），同名按创建时间稳定
 *   · 估计收入 = 测试任务 + Bug反馈 + 已完成追加任务（未完成不计）
 *   · 实收原石 / 实收人民币分开取；人民币可以带小数
 *   · 只有「最新版本」缺实收时才用估计值收尾；中间版本缺实收不补
 *   · 无任何收入数据的版本不进入图表
 *   · 折线刻度（0 起点、1/2/2.5/5 步长）
 *
 * Run: node scripts/test-betamemo-analysis.mjs
 */
import assert from 'node:assert/strict'
import {
  numValue, parseVersion, compareTasksByVersion, incomeBreakdown, buildEarningsSeries,
} from '../src/utils/betamemoAnalysis.mjs'
import {
  niceStep, niceScale, formatAxisValue, truncateLabel, pickLabelIndices,
  toDayNumber, medianSpacing, nearestIndexByPosition, pickLabelIndicesByGap,
} from '../src/utils/chartScale.mjs'

let passed = 0
function check(name, fn) {
  fn()
  passed++
  console.log(`  ✓ ${name}`)
}

const task = (name, createdAt, income = {}, additionalTasks = []) => ({
  id: name, name, createdAt, income, additionalTasks,
})

console.log('betamemoAnalysis:')

// ── 数值与版本名 ──
check('numValue 把空串 / 非法 / 负数都当作 0', () => {
  assert.equal(numValue(''), 0)
  assert.equal(numValue('abc'), 0)
  assert.equal(numValue('-12'), 0)
  assert.equal(numValue('12.5'), 12.5)
})

check('parseVersion 只认名字前缀，支持 v 前缀与多段版本', () => {
  assert.deepEqual(parseVersion('7.2'), [7, 2])
  assert.deepEqual(parseVersion('v6.10 测试'), [6, 10])
  assert.deepEqual(parseVersion('7.2.1'), [7, 2, 1])
  assert.equal(parseVersion('测试7.2'), null)
  assert.equal(parseVersion(''), null)
})

check('版本排序按数字段：5.8 < 6.6 < 6.7 < 7.0 < 7.1 < 7.2', () => {
  const list = ['7.2', '6.7', '7.0', '5.8', '6.6', '7.1'].map(n => task(n, '2026-01-01T00:00:00Z'))
  list.sort(compareTasksByVersion)
  assert.deepEqual(list.map(t => t.name), ['5.8', '6.6', '6.7', '7.0', '7.1', '7.2'])
})

check('7.2 排在 7.10 前（数字比较，不是字符串比较）', () => {
  const a = task('7.2', '2026-01-01T00:00:00Z')
  const b = task('7.10', '2026-01-01T00:00:00Z')
  assert.ok(compareTasksByVersion(a, b) < 0)
})

check('版本号相同按创建时间；非版本名按创建时间穿插', () => {
  const a = task('7.0', '2026-01-01T00:00:00Z')
  const b = task('7.0', '2026-02-01T00:00:00Z')
  const c = task('补测', '2026-01-15T00:00:00Z')
  assert.ok(compareTasksByVersion(a, b) < 0)
  assert.ok(compareTasksByVersion(a, c) < 0)
  assert.ok(compareTasksByVersion(c, b) < 0)
})

// ── 收入拆解 ──
check('估计收入 = 测试 + Bug + 已完成追加任务；未完成不计', () => {
  const t = task('7.0', '2026-01-01T00:00:00Z', {
    testTypes: { summary: '5250', constellation: '800', questionnaire: '1100', custom_x: '1700' },
    bug: '300',
  }, [
    { reward: '100', done: true },
    { reward: '300', done: true },
    { reward: '999', done: false },
  ])
  assert.deepEqual(incomeBreakdown(t), {
    testTotal: 8850, bug: 300, addTotal: 400, estimated: 9550,
  })
})

check('传入 typeKeys 时只统计当前仍存在的测试类型', () => {
  const t = task('7.0', '2026-01-01T00:00:00Z', {
    testTypes: { summary: '1000', deleted_custom: '5000' },
  })
  assert.equal(incomeBreakdown(t, ['summary']).testTotal, 1000)
})

// ── 序列构建 ──
const tasks = [
  task('7.2', '2026-09-24T04:57:54.400Z', {
    testTypes: { summary: '3400', constellation: '500', questionnaire: '700' },
    bug: '300',
  }, [
    { reward: '50', done: true },
    { reward: '100', done: true },
    { reward: '50', done: true },
  ]),
  task('7.1', '2026-08-18T10:52:27.243Z', {
    testTypes: { summary: '2125', constellation: '700', questionnaire: '350' },
    bug: '300',
    actualPrimogems: '3625',
    actualRmb: '400',
  }),
  task('7.0', '2026-07-14T11:51:05.402Z', {
    testTypes: { summary: '5250', constellation: '800', questionnaire: '1100', custom_mrz1e9ez: '1700' },
    bug: '300',
    actualPrimogems: '9950',
    actualRmb: '200',
  }),
  task('6.7', '2026-06-26T16:21:18.968Z', {
    testTypes: { summary: '4050', constellation: '850', questionnaire: '800' },
    bug: '300',
    actualPrimogems: '6750',
    actualRmb: '200',
  }),
  task('6.6', '2026-07-06T12:09:16.229Z', {
    testTypes: { summary: '2825', constellation: '850', questionnaire: '450' },
    bug: '300',
  }, [
    { reward: '100', done: true },
    { reward: '150', done: true },
    { reward: '50', done: true },
  ]),
  task('5.8', '2026-07-06T12:09:38.471Z'),
]
const series = buildEarningsSeries(tasks)

check('无收入数据的版本不进入图表（5.8）', () => {
  assert.deepEqual(series.points.map(p => p.name), ['6.6', '6.7', '7.0', '7.1', '7.2'])
})

check('估计值按各自类型与追加任务算', () => {
  const p = Object.fromEntries(series.points.map(x => [x.name, x]))
  assert.equal(p['7.2'].estimated, 5100)
  assert.equal(p['6.6'].estimated, 4725)
  assert.equal(p['7.0'].estimated, 9150)
})

check('实收线只取有实收的版本，人民币同样单独成线', () => {
  assert.deepEqual(series.actualPoints.map(p => p.name), ['6.7', '7.0', '7.1'])
  assert.deepEqual(series.rmbPoints.map(p => p.name), ['6.7', '7.0', '7.1'])
  assert.equal(series.actualPoints[1].actualPrimogems, 9950)
  assert.equal(series.rmbPoints[2].actualRmb, 400)
})

check('最新版本缺实收 → 唯一标记为估计；中间缺实收不补', () => {
  const p = Object.fromEntries(series.points.map(x => [x.name, x]))
  assert.equal(p['7.2'].isLatestEstimate, true)
  assert.equal(p['6.6'].isLatestEstimate, false)
  assert.equal(series.latestEstimate.name, '7.2')
  assert.equal(series.latestEstimate.estimated, 5100)
})

check('实收环比只跟上一条有实收的版本比', () => {
  const p = Object.fromEntries(series.actualPoints.map(x => [x.name, x]))
  assert.equal(p['6.7'].actualDelta, null)
  assert.equal(p['7.0'].actualDelta, 3200)
  assert.equal(p['7.0'].actualDeltaPct, 3200 / 6750)
  assert.equal(p['7.1'].actualDelta, -6325)
})

check('汇总：累计 / 平均 / 人民币合计 / 计数', () => {
  assert.equal(series.summary.actualTotal, 20325)
  assert.equal(series.summary.averageActual, 6775)
  assert.equal(series.summary.rmbTotal, 800)
  assert.equal(series.summary.actualCount, 3)
  assert.equal(series.summary.rmbCount, 3)
  assert.equal(series.summary.versionCount, 5)
})

check('最新版本已填实收时不再画估计段', () => {
  const done = buildEarningsSeries(tasks.map(t => t.name === '7.2'
    ? { ...t, income: { ...t.income, actualPrimogems: '5100' } }
    : t))
  assert.equal(done.latestEstimate, null)
  assert.equal(done.points.find(p => p.name === '7.2').isLatestEstimate, false)
  assert.equal(done.summary.actualTotal, 25425)
})

check('人民币支持小数；没有收入数据的空任务不报错', () => {
  const s = buildEarningsSeries([
    task('8.0', '2026-10-01T00:00:00Z', { actualPrimogems: '100', actualRmb: '6.5' }),
    null,
    {},
  ])
  assert.equal(s.points.length, 1)
  assert.equal(s.rmbPoints[0].actualRmb, 6.5)
  assert.equal(buildEarningsSeries([]).points.length, 0)
  assert.equal(buildEarningsSeries(null).latest, null)
})

// ── 折线刻度 ──
console.log('chartScale:')
check('niceStep 取 1/2/2.5/5/10 × 10^n', () => {
  assert.equal(niceStep(2487.5), 2500)
  assert.equal(niceStep(1275), 2000)
  assert.equal(niceStep(0.125), 0.2)
  assert.equal(niceStep(0), 1)
})

check('niceScale 从 0 开始、覆盖最大值、刻度均匀', () => {
  const s = niceScale(9950, { tickCount: 4 })
  assert.equal(s.max, 10000)
  assert.equal(s.step, 2500)
  assert.deepEqual(s.ticks, [0, 2500, 5000, 7500, 10000])
  assert.equal(niceScale(0).ticks[0], 0)
})

check('formatAxisValue / truncateLabel', () => {
  assert.equal(formatAxisValue(2500, 2500), '2,500')
  assert.equal(formatAxisValue(0.25, 0.25), '0.25')
  assert.equal(formatAxisValue(2.5, 2.5), '2.5')
  assert.equal(formatAxisValue(7.5, 2.5), '7.5')
  assert.equal(truncateLabel('1234567890', 6), '12345…')
  assert.equal(truncateLabel('7.2', 6), '7.2')
})

check('2.5 步长的小数值刻度不能被四舍五入成整数', () => {
  const s = niceScale(10, { tickCount: 4 })
  assert.equal(s.step, 2.5)
  assert.deepEqual(s.ticks.map(v => formatAxisValue(v, s.step)), ['0', '2.5', '5', '7.5', '10'])
})

check('pickLabelIndices 必含首尾、按宽度控制数量、最后两个标签不挤在一起', () => {
  assert.deepEqual(pickLabelIndices(0, 600), [])
  assert.deepEqual(pickLabelIndices(1, 600), [0])
  assert.deepEqual(pickLabelIndices(5, 600), [0, 1, 2, 3, 4])
  const labels = pickLabelIndices(20, 600)
  assert.equal(labels[0], 0)
  assert.equal(labels[labels.length - 1], 19)
  assert.ok(labels.every((v, i) => i === 0 || v > labels[i - 1]))
  assert.ok(labels.length <= Math.max(2, Math.floor(600 / 62)))
  assert.ok(labels[labels.length - 1] - labels[labels.length - 2] >= 2)
})

check('toDayNumber 按 UTC 计天，解析失败返回 NaN', () => {
  const base = toDayNumber('2026-07-22')
  assert.ok(Number.isFinite(base))
  assert.equal(toDayNumber('2026-07-24') - base, 2)
  assert.equal(toDayNumber('2026-07-22T11:06:57.382Z'), base)
  assert.equal(toDayNumber('2026-03-01') - toDayNumber('2026-02-28'), 1)
  assert.equal(toDayNumber('2028-03-01') - toDayNumber('2028-02-28'), 2) // 闰年
  assert.ok(Number.isNaN(toDayNumber('')))
  assert.ok(Number.isNaN(toDayNumber(null)))
  assert.ok(Number.isNaN(toDayNumber('7月22日')))
})

check('medianSpacing 取相邻像素间距的中位数，少于两点返回 0', () => {
  assert.equal(medianSpacing([]), 0)
  assert.equal(medianSpacing([48]), 0)
  // 真实 19 条记录里常见的「两天挨着、下一段隔了两个月」
  assert.equal(medianSpacing([48, 99, 122, 219]), 51)
  assert.equal(medianSpacing([0, 10, 14, 40]), 10)
})

check('nearestIndexByPosition 二分找最近坐标，空数组返回 -1', () => {
  assert.equal(nearestIndexByPosition([], 5), -1)
  assert.equal(nearestIndexByPosition([7], 100), 0)
  assert.equal(nearestIndexByPosition([0, 10, 20], -5), 0)
  assert.equal(nearestIndexByPosition([0, 10, 20], 25), 2)
  assert.equal(nearestIndexByPosition([0, 10, 20], 4), 0)
  assert.equal(nearestIndexByPosition([0, 10, 20], 6), 1)
  assert.equal(nearestIndexByPosition([0, 10, 20], 15), 1)
  assert.equal(nearestIndexByPosition([0, 10, 20], 16), 2)
})

check('pickLabelIndicesByGap 首尾必标、相邻标签间距不小于 minGap', () => {
  assert.deepEqual(pickLabelIndicesByGap([]), [])
  assert.deepEqual(pickLabelIndicesByGap([48]), [0])
  assert.deepEqual(pickLabelIndicesByGap([48, 100, 160, 620]), [0, 1, 2, 3])
  const dense = Array.from({ length: 20 }, (_, i) => i * 10)
  const picked = pickLabelIndicesByGap(dense, 44)
  assert.equal(picked[0], 0)
  assert.equal(picked[picked.length - 1], 19)
  assert.ok(picked.every((v, i) => i === 0 || (v > picked[i - 1] && dense[v] - dense[picked[i - 1]] >= 44)))
})

check('时间轴：x 与天数差成正比，记录不等距时不再被均匀摊开', () => {
  const dates = ['2026-07-22', '2026-07-24', '2026-09-08', '2026-11-22']
  const days = dates.map(toDayNumber)
  const padL = 48
  const plotW = 572
  const first = days[0]
  const span = days[days.length - 1] - first
  assert.equal(span, 123)
  const xs = days.map(d => padL + ((d - first) / span) * plotW)
  assert.ok(xs.every((v, i) => i === 0 || v > xs[i - 1]))
  assert.equal(xs[0], padL)
  assert.equal(xs[xs.length - 1], padL + plotW)
  // 隔 2 天的那段像素间距，正好是整段跨度的 2/123
  assert.ok(Math.abs((xs[1] - xs[0]) - plotW * (2 / 123)) < 1e-9)
  // 隔 75 天的那段必须比隔 2 天的那段宽得多
  assert.ok(xs[2] - xs[1] > (xs[1] - xs[0]) * 20)
})

console.log(`\n${passed} checks passed`)
