import assert from 'node:assert/strict'

import {
  buildPlacementInventory,
  parseVisibilityLevels,
  pickLocateZoom,
} from '../src/utils/markerInstances.mjs'

// ── 可见性解析 ──
assert.deepEqual(parseVisibilityLevels('1,2,3'), [1, 2, 3])
assert.deepEqual(parseVisibilityLevels('3, 2, 2, 9, x'), [2, 3])
assert.deepEqual(parseVisibilityLevels(null), [])
assert.deepEqual(parseVisibilityLevels(''), [])
assert.deepEqual(parseVisibilityLevels([0, '1']), [0, 1])

// ── 定位缩放：必须落在该模板可见的区间内 ──
const t = { 1: 0.5, 2: 1.5, 3: 3 }

let z = pickLocateZoom('2,3', t, 1, 4)
assert.ok(z > 1.5 && z <= 3, `2,3 should focus inside (1.5, 3], got ${z}`)
assert.equal(z, 1.51)

z = pickLocateZoom('3', t, 1.2, 4.5)
assert.ok(z > 3 && z <= 4.5, `3 should focus above 3, got ${z}`)
assert.equal(z, 3.01)

assert.equal(pickLocateZoom('0', t, 2, 4), 0.5)
assert.equal(pickLocateZoom('1,2,3', t, 2, 4), 2)
assert.equal(pickLocateZoom('1', t, 0.2, 4), 0.51)
assert.equal(pickLocateZoom(null, t, 1.25, 4), 1.25)
assert.equal(pickLocateZoom(undefined, t, 2.5, 6), 2.5)

// 最大缩放低于可见阈值时，至少给到最大缩放，避免定位回默认的模糊视图。
assert.equal(pickLocateZoom('3', t, 1, 2), 2)

// 可见区间不连续时，选距离默认缩放最近的边界。
assert.equal(pickLocateZoom('0,3', t, 1, 4), 0.5)

// ── 实例盘点 ──
const templates = [{ id: 't1' }, { id: 't2' }]
const maps = [{ id: 'm1' }, { id: 'm2' }]
const placements = [
  { id: 'p1', marker_id: 't1', map_id: 'm1' },
  { id: 'p2', marker_id: 't1', map_id: 'm1' },
  { id: 'p3', marker_id: 't2', map_id: 'm3' },
  { id: 'p4', marker_id: 'gone', map_id: 'm1' },
  { id: 'p5', marker_id: 'gone', map_id: 'm3' },
]

const inventory = buildPlacementInventory({ placements, templates, maps })
assert.equal(inventory.total, 5)
assert.equal(inventory.byTemplate.get('t1').length, 2)
assert.equal(inventory.countByTemplate.get('t1'), 2)
assert.equal(inventory.countByTemplate.get('t2'), 1)
assert.equal(inventory.countByTemplate.get('gone'), undefined)
assert.equal(inventory.orphanCount, 2)
assert.equal(inventory.missingMapCount, 2)
assert.equal(inventory.anomalyCount, 3)

const byId = new Map(inventory.anomalies.map(item => [item.placement.id, item]))
assert.deepEqual(byId.get('p3').reasons, ['missing-map'])
assert.deepEqual(byId.get('p4').reasons, ['missing-template'])
assert.deepEqual(byId.get('p5').reasons, ['missing-template', 'missing-map'])

const empty = buildPlacementInventory()
assert.equal(empty.total, 0)
assert.equal(empty.anomalyCount, 0)
assert.equal(empty.byTemplate.size, 0)

console.log('marker instance inventory tests passed')
