import assert from 'node:assert/strict'
import {
  averageRegionPercent,
  buildExploreRegions,
  collectRegionOfferings,
  explorePercent,
  regionPercent,
} from '../src/utils/worldtreeExplore.mjs'

// ── 千分比 → 0~100 ──
assert.equal(explorePercent(1000), 100)
assert.equal(explorePercent(540), 54)
assert.equal(explorePercent(1074), 107, '超过 100% 的子区域应如实展示')
assert.equal(explorePercent(1090), 109)
assert.equal(explorePercent(0), 0)
assert.equal(explorePercent(-10), 0)
assert.equal(explorePercent('abc'), 0)
assert.equal(explorePercent(null), 0)

// ── 地区合成：父地区无分组时以父地区为准 ──
const worlds = [
  { id: 1, name: '雪原', exploration_percentage: 540, area_exploration_list: [] },
  {
    id: 2,
    name: '风之国',
    exploration_percentage: 1000,
    area_exploration_list: [
      { name: '北境', exploration_percentage: 1000 },
      { name: '南境', exploration_percentage: 940 },
    ],
  },
  {
    id: 3,
    name: '火之国',
    exploration_percentage: 1000,
    area_exploration_list: [
      { name: '西岸', exploration_percentage: 1102 },
      { name: '东岸', exploration_percentage: 1078 },
    ],
    offerings: [{ name: '神樱', level: 10 }],
    natan_reputation: { tribal_list: [{ name: '部族甲', level: 4 }] },
  },
  {
    id: 4,
    name: '海之国',
    exploration_percentage: 1000,
    area_exploration_list: [
      { name: '港口', exploration_percentage: 1000 },
      { name: '群岛', exploration_percentage: 1000 },
    ],
  },
]
const worldDisplay = [
  { exploration_id: 1, group: { items: [] } },
  {
    exploration_id: 2,
    group: { items: [{ area_ids: [3], exploration_percentage: 900 }] },
  },
  { exploration_id: 3, group: { items: [{ area_ids: [], exploration_percentage: 1000 }] } },
  { exploration_id: 4, group: { items: [] } },
  { exploration_id: 999, group: { items: [] } },
]
const regions = buildExploreRegions({ worlds, worldDisplay })
assert.equal(regions.length, 4, '找不到父地区的 display 分组应被跳过')
assert.equal(regions[0].pct, 54)
assert.equal(regions[1].pct, 95, '无分组但有明细区域：取明细平均')
assert.equal(regions[2].pct, 106, '明细区域 107/110 + 分组 100 的平均值如实保留')
assert.equal(regions[3].pct, 100)
assert.equal(averageRegionPercent(regions), 89)

// ── regionPercent 边界 ──
assert.equal(regionPercent({ exploration_percentage: 0 }, [], []), 0)
assert.equal(regionPercent({ exploration_percentage: 1000 }, [], [{ exploration_percentage: 900 }]), 100, '无分组时以父地区为准')
assert.equal(regionPercent({ exploration_percentage: 1000 }, [{ pct: 80 }], [{ exploration_percentage: 900 }]), 85)

// ── 供奉：去重 + 挪德卡莱聚所只在展开区显示 ──
const offerings = collectRegionOfferings(
  { name: '纳塔', offerings: [{ name: '煅石之火', level: 5 }], natan_reputation: { tribal_list: [{ name: '回声之子', level: 3 }] } },
  [{ entries: [{ offerings: [{ name: '煅石之火', level: 5 }, { name: '圣火竞技场', level: 2 }] }] }],
)
assert.deepEqual(offerings.all.map((item) => item.name), ['煅石之火', '圣火竞技场'])
assert.deepEqual(offerings.inline.map((item) => item.name), ['煅石之火', '圣火竞技场'])
assert.deepEqual(offerings.tribes.map((item) => item.name), ['回声之子'])

const nordkalei = collectRegionOfferings(
  { name: '挪德卡莱', offerings: [{ name: '聚所一', level: 3 }] },
  [{ entries: [{ offerings: [{ name: '聚所一', level: 3 }, { name: '聚所二', level: 1 }] }] }],
)
assert.deepEqual(nordkalei.inline, [], '挪德卡莱的聚所不应挤在标题行')
assert.deepEqual(nordkalei.hidden.map((item) => item.name), ['聚所一', '聚所二'])
assert.deepEqual(nordkalei.all.map((item) => item.name), ['聚所一', '聚所二'])

console.log('✓ worldtreeExplore')
