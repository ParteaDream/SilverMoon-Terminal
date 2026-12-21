#!/usr/bin/env node
/**
 * 北国银行 · 抽数折线纯逻辑回归
 *
 * 覆盖：
 *   · 期末折算口径：纠缠 + ⌊(原石+结晶)/160⌋ + ⌊星辉/5⌋
 *   · 每条记录取「当日最后一期」
 *   · 同日多期的日内区间：期初 / 最高 / 最低 / 期末（按 seq 排序）
 *   · 已垫抽数开关：开启后叠加垫抽、随勾选卡池变化；关闭时完全不计
 *   · 按日期升序、同日按创建时间，空记录跳过
 *   · 环比 / 区间变化 / 最高最低
 *
 * Run: node scripts/test-bank-analysis.mjs
 */
import assert from 'node:assert/strict'
import { periodToFates, sortBankRecords, buildBankSeries } from '../src/utils/bankAnalysis.mjs'

let passed = 0
function check(name, fn) {
  fn()
  passed++
  console.log(`  ✓ ${name}`)
}

const rec = (id, date, periods, createdAt = '2026-01-01T00:00:00Z') => ({
  id, date, periods, createdAt,
})
const period = (seq, primogems, intertwinedFates, genesisCrystals = 0, starglitter = 0) => ({
  seq, primogems, intertwinedFates, genesisCrystals, starglitter,
})

console.log('bankAnalysis:')

// ── 折算 ──
check('期末折算：纠缠 + 原石/160 + 结晶/160 + 星辉/5，余数保留', () => {
  const r = periodToFates(period(1, 35685, 9, 330, 34))
  // (35685 + 330) / 160 = 225 余 15；34 / 5 = 6 余 4
  assert.deepEqual(r, { fates: 9 + 225 + 6, leftoverPrimo: 15, leftoverGlitter: 4 })
})

check('空期 / 缺字段按 0 处理', () => {
  assert.deepEqual(periodToFates(null), { fates: 0, leftoverPrimo: 0, leftoverGlitter: 0 })
  assert.equal(periodToFates({ primogems: 159 }).fates, 0)
  assert.equal(periodToFates({ primogems: 160 }).fates, 1)
})

check('字符串数字也能正常折算', () => {
  const r = periodToFates({ primogems: '160', intertwinedFates: '1', genesisCrystals: '160', starglitter: '5' })
  assert.equal(r.fates, 4)
  assert.equal(r.leftoverPrimo, 0)
})

// ── 排序 ──
check('记录按日期升序、同日按创建时间；没有期的记录跳过', () => {
  const records = [
    rec('b', '2026-08-02', [period(1, 100, 0)], '2026-08-02T00:00:00Z'),
    rec('empty', '2026-07-01', []),
    rec('a', '2026-07-22', [period(1, 100, 0)], '2026-07-22T00:00:00Z'),
    rec('c', '2026-08-02', [period(1, 100, 0)], '2026-08-01T00:00:00Z'),
  ]
  assert.deepEqual(sortBankRecords(records).map(r => r.id), ['a', 'c', 'b'])
  assert.deepEqual(sortBankRecords(null), [])
})

// ── 序列 ──
const records = [
  rec('r1', '2026-07-22', [
    period(1, 35685, 9, 330, 34),
  ]),
  rec('r2', '2026-08-02', [
    period(1, 39100, 15, 630, 44),
    period(2, 40000, 10, 630, 44), // 取最后一期
  ]),
  rec('r3', '2026-08-07', [
    period(1, 40530, 15, 630, 44),
  ]),
]
const pityByRecordId = {
  r1: { start: { character: 10, weapon: 2, chronicled: 0 }, end: { character: 12, weapon: 3, chronicled: 0 } },
  r2: { start: { character: 12, weapon: 3, chronicled: 0 }, end: { character: 20, weapon: 0, chronicled: 1 } },
  r3: { start: { character: 20, weapon: 0, chronicled: 1 }, end: { character: 23, weapon: 4, chronicled: 1 } },
}

check('开关关闭：垫抽完全不计，合计 = 折算', () => {
  const s = buildBankSeries(records, { pityByRecordId, selectedKeys: ['character', 'weapon', 'chronicled'], includePity: false })
  assert.equal(s.points[0].pity, 0)
  assert.equal(s.points[0].pityBreakdown, null)
  assert.equal(s.points[0].total, s.points[0].fates)
  assert.equal(s.points[0].total, 240)
})

check('开关开启：叠加三类垫抽；每条记录按当日结束前一刻', () => {
  const s = buildBankSeries(records, { pityByRecordId, selectedKeys: ['character', 'weapon', 'chronicled'], includePity: true })
  assert.equal(s.points[0].pity, 15)
  assert.equal(s.points[0].total, 255)
  assert.deepEqual(s.points[0].pityBreakdown, { character: 12, weapon: 3, chronicled: 0 })
  assert.equal(s.points[1].pity, 21)
  assert.equal(s.points[2].pity, 28)
})

check('开关开启但只勾选角色池：只叠加角色垫抽', () => {
  const s = buildBankSeries(records, { pityByRecordId, selectedKeys: ['character'], includePity: true })
  assert.equal(s.points[0].pity, 12)
  assert.deepEqual(s.points[0].pityBreakdown, { character: 12 })
  assert.equal(s.points[1].pity, 20)
})

check('没有垫抽索引时开启开关仍按 0 计，不报错', () => {
  const s = buildBankSeries(records, { includePity: true })
  assert.equal(s.points[0].pity, 0)
  assert.equal(s.points[0].pityBreakdown, null)
})

check('环比 / 区间变化 / 最高最低', () => {
  const s = buildBankSeries(records, { pityByRecordId, selectedKeys: ['character', 'weapon', 'chronicled'], includePity: true })
  assert.deepEqual(s.points.map(p => p.totalDelta), [null, 37, 16])
  assert.equal(s.change, s.latest.total - s.first.total)
  assert.equal(s.change, 53)
  assert.equal(s.changePct, 53 / 255)
  assert.equal(s.maxPoint.id, 'r3')
  assert.equal(s.minPoint.id, 'r1')
})

check('空记录列表返回空序列与 0 变化', () => {
  const s = buildBankSeries([])
  assert.equal(s.points.length, 0)
  assert.equal(s.first, null)
  assert.equal(s.latest, null)
  assert.equal(s.change, 0)
})

// ── 日内区间 ──
check('同日多期的日内区间：期初 / 最高 / 最低 / 期末取各期折算', () => {
  const s = buildBankSeries([
    rec('d1', '2026-09-01', [
      period(1, 0, 100), // 100
      period(2, 0, 40), // 40
      period(3, 8000, 20), // 20 + 50 = 70
    ]),
    rec('d2', '2026-09-02', [
      period(1, 1600, 5), // 5 + 10 = 15
    ]),
  ])
  assert.equal(s.points[0].fates, 70)
  assert.equal(s.points[0].fatesOpen, 100)
  assert.equal(s.points[0].fatesHigh, 100)
  assert.equal(s.points[0].fatesLow, 40)
  assert.equal(s.points[0].intradayDelta, -30)
  assert.equal(s.points[1].fates, 15)
  assert.equal(s.points[1].fatesOpen, 15)
  assert.equal(s.points[1].fatesHigh, 15)
  assert.equal(s.points[1].fatesLow, 15)
  assert.equal(s.points[1].intradayDelta, 0)
})

check('日内区间按 seq 排序取期初，与 periods 数组顺序无关', () => {
  const s = buildBankSeries([
    rec('o1', '2026-09-03', [
      period(3, 0, 30),
      period(1, 0, 90),
      period(2, 0, 60),
    ]),
  ])
  assert.equal(s.points[0].fates, 30)
  assert.equal(s.points[0].fatesOpen, 90)
  assert.equal(s.points[0].fatesHigh, 90)
  assert.equal(s.points[0].fatesLow, 30)
  assert.equal(s.points[0].intradayDelta, -60)
})

check('日内区间只取折算口径，开启已垫后不把垫抽算进柱体', () => {
  const s = buildBankSeries(records, {
    pityByRecordId,
    selectedKeys: ['character', 'weapon', 'chronicled'],
    includePity: true,
  })
  assert.equal(s.points[1].fates, 271)
  assert.equal(s.points[1].fatesOpen, 271)
  assert.equal(s.points[1].fatesHigh, 271)
  assert.equal(s.points[1].fatesLow, 271)
  assert.equal(s.points[1].intradayDelta, 0)
  assert.equal(s.points[1].total, 292) // 271 + 21 已垫
})

console.log(`\n${passed} checks passed`)
