// 数据追踪纯逻辑单测：比对逻辑不依赖 Electron / React / 数据库。
import assert from 'node:assert/strict'
import {
  TRACKING_STATUSES as S,
  normalizeName,
  compareVersions,
  parseWishHeader,
  evaluateTrackingSource,
  summarizeTrackingResults,
} from '../src/utils/dataTracking.mjs'

let passed = 0
function test(name, fn) {
  fn()
  passed += 1
  console.log(`  ✓ ${name}`)
}

console.log('data tracking')

test('normalizeName 统一书名号、空格与标点', () => {
  assert.equal(normalizeName('《浮涌的阴影之地》'), normalizeName('浮涌的阴影之地'))
  assert.equal(normalizeName('「至冬·冰与苍星的圣都」'), normalizeName('至冬冰与苍星的圣都'))
})

test('compareVersions 处理 v 前缀与后缀', () => {
  assert.equal(compareVersions('v7.2.0', '7.1.9'), 1)
  assert.equal(compareVersions('3.0.0-beta', '3.0.0'), 0)
  assert.equal(compareVersions('7.10', '7.9'), 1)
})

test('parseWishHeader 支持版本号与月之版本', () => {
  assert.deepEqual(parseWishHeader('7.2·第2期'), { version: '7.2', phase: 2 })
  assert.deepEqual(parseWishHeader('月之八·第1期'), { version: '6.7', phase: 1 })
  assert.deepEqual(parseWishHeader('无关段落'), { version: '', phase: 0 })
})

const characterSource = { id: 'characters', kind: 'catalog', itemLabel: '名角色' }
const characterRemote = {
  checkedAt: '2026-11-07T00:00:00.000Z',
  items: [{ id: 1, name: '甲' }, { id: 2, name: '乙' }, { id: 3, name: '丙' }],
}

test('首次检测：有缺口为待补齐，无缺口为已建立基线', () => {
  const pending = evaluateTrackingSource(characterSource, { items: [{ id: 1 }, { id: 2 }] }, characterRemote, null)
  assert.equal(pending.status, S.PENDING)
  assert.equal(pending.pendingItems.length, 1)
  const baseline = evaluateTrackingSource(characterSource, { items: [{ id: 1 }, { id: 2 }, { id: 3 }] }, characterRemote, null)
  assert.equal(baseline.status, S.BASELINE)
})

test('有快照时优先报告本次新增', () => {
  const previous = { remoteKeys: ['1', '2'] }
  const result = evaluateTrackingSource(characterSource, { items: [{ id: 1 }, { id: 2 }] }, characterRemote, previous)
  assert.equal(result.status, S.NEW)
  assert.equal(result.newItems.length, 1)
  assert.equal(result.pendingItems.length, 1)
})

test('历史缺口只算待补齐，不冒充本次新增', () => {
  const previous = { remoteKeys: ['1', '2', '3'] }
  const result = evaluateTrackingSource(characterSource, { items: [{ id: 1 }] }, characterRemote, previous)
  assert.equal(result.status, S.PENDING)
  assert.equal(result.newItems.length, 0)
  assert.equal(result.pendingItems.length, 2)
})

test('空远程目录不覆盖为最新', () => {
  const result = evaluateTrackingSource(characterSource, { items: [{ id: 1 }] }, { checkedAt: 'x', items: [] }, null)
  assert.equal(result.status, S.UNKNOWN)
})

test('旅记正文缺口计入待补齐', () => {
  const source = { id: 'quests', kind: 'catalog', itemLabel: '章' }
  const remote = { checkedAt: 'x', items: [{ id: 1 }, { id: 2 }] }
  const local = { items: [{ id: 1 }, { id: 2 }], bodyMissing: 3 }
  const result = evaluateTrackingSource(source, local, remote, null)
  assert.equal(result.status, S.PENDING)
  assert.match(result.detail, /正文缺 3 章/)
})

test('祈愿最新一期比较版本与阶段', () => {
  const source = { id: 'wishes', kind: 'latest', itemLabel: '期' }
  const local = { latest: { version: '7.1', phase: 3 }, items: [] }
  const remote = { checkedAt: 'x', latest: { version: '7.2', phase: 1, label: '7.2·第1期' }, count: 230 }
  const result = evaluateTrackingSource(source, local, remote, null)
  assert.equal(result.status, S.NEW)
  assert.equal(result.newItems.length, 1)
})

test('北陆 revision 变化判定有修订', () => {
  const source = { id: 'northland', kind: 'revision' }
  const result = evaluateTrackingSource(source, { revision: '100' }, { checkedAt: 'x', revision: '101' }, null)
  assert.equal(result.status, S.REVISION)
})

test('日月全事 lastmod 新于本地同步时间判定有修订', () => {
  const source = { id: 'wisehall', kind: 'timestamp' }
  const result = evaluateTrackingSource(source,
    { lastSyncedAt: '2026-05-01T00:00:00Z' },
    { checkedAt: 'x', lastmod: '2026-05-19T00:00:00Z' }, null)
  assert.equal(result.status, S.REVISION)
})

test('成就 commit 变化判定有修订', () => {
  const source = { id: 'achievements', kind: 'commit' }
  const result = evaluateTrackingSource(source,
    { commit: 'aaaa' }, { checkedAt: 'x', commit: 'bbbb' }, null)
  assert.equal(result.status, S.REVISION)
})

test('GOODScanner 首轮基线、tag 变化为本次新增', () => {
  const source = { id: 'goodscanner', kind: 'release' }
  const first = evaluateTrackingSource(source, {}, { checkedAt: 'x', tag: 'v1' }, null)
  assert.equal(first.status, S.BASELINE)
  const next = evaluateTrackingSource(source, {}, { checkedAt: 'x', tag: 'v2' }, { tag: 'v1' })
  assert.equal(next.status, S.NEW)
})

test('图包按 newFiles 判定', () => {
  const source = { id: 'imagepack', kind: 'pack' }
  const result = evaluateTrackingSource(source, {}, { checkedAt: 'x', newFiles: [{ path: 'a.png' }], totalRemote: 10 }, null)
  assert.equal(result.status, S.NEW)
  assert.equal(result.remoteCount, 10)
})

test('汇总只统计需关注状态', () => {
  const summary = summarizeTrackingResults({
    a: { status: S.NEW }, b: { status: S.PENDING }, c: { status: S.LATEST }, d: { status: S.UNKNOWN },
  })
  assert.equal(summary.attention, 2)
  assert.equal(summary.total, 4)
})

console.log(`\n${passed} tests passed`)
