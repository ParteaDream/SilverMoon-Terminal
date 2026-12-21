// 祈愿五星时间线与四星小图聚合的纯逻辑测试。
// 运行：node scripts/test-gacha-timeline.mjs
import assert from 'node:assert/strict'
import { aggregateFourStars, buildGachaTimeline } from '../src/utils/gachaTimeline.mjs'

const pull = (name, rank, itemId = name) => ({
  name,
  rank_type: rank,
  item_id: itemId,
  item_type: rank === 4 ? '角色' : '武器',
})

// 1. 空记录
assert.deepEqual(buildGachaTimeline([]), [])

// 2. 首条五星前的四星归入首条，重复项合并且保持首次出现顺序
{
  const items = [
    pull('四星甲', 4, 'a'),
    pull('三星', 3),
    pull('四星乙', 4, 'b'),
    pull('四星甲', 4, 'a'),
    pull('五星一', 5, 'five-1'),
    pull('四星丙', 4, 'c'),
    pull('五星二', 5, 'five-2'),
  ]
  const timeline = buildGachaTimeline(items)
  assert.equal(timeline.length, 2)
  assert.equal(timeline[0].pulls, 5)
  assert.deepEqual(timeline[0].fourStars.map(x => [x.name, x.count]), [['四星甲', 2], ['四星乙', 1]])
  assert.equal(timeline[1].pulls, 2)
  assert.deepEqual(timeline[1].fourStars.map(x => [x.name, x.count]), [['四星丙', 1]])
}

// 3. 最后一个五星后的四星进入待定虚记录
{
  const items = [
    pull('五星', 5, 'five'),
    pull('四星甲', 4, 'a'),
    pull('四星甲', 4, 'a'),
    pull('四星乙', 4, 'b'),
    pull('三星', 3),
  ]
  const timeline = buildGachaTimeline(items)
  assert.equal(timeline.length, 2)
  assert.equal(timeline[1].isPending, true)
  assert.equal(timeline[1].pulls, 4)
  assert.deepEqual(timeline[1].fourStars.map(x => [x.name, x.count]), [['四星甲', 2], ['四星乙', 1]])
}

// 4. 完全没有五星：一条待定记录，聚合全部四星
{
  const items = [pull('四星甲', 4, 'a'), pull('三星', 3), pull('四星甲', 4, 'a')]
  const timeline = buildGachaTimeline(items)
  assert.equal(timeline.length, 1)
  assert.equal(timeline[0].isPending, true)
  assert.equal(timeline[0].pulls, 3)
  assert.deepEqual(timeline[0].fourStars.map(x => [x.name, x.count]), [['四星甲', 2]])
}

// 5. 聚合函数只收四星；rank_type 为字符串时也能识别
{
  const fourStars = aggregateFourStars([
    { name: '甲', rank_type: '4', item_id: 1 },
    { name: '乙', rank_type: 5, item_id: 2 },
    { name: '甲', rank_type: 4, item_id: 1 },
  ])
  assert.deepEqual(fourStars.map(x => [x.name, x.count]), [['甲', 2]])
}

// 6. item_id 为空串时按名称聚合，不能把不同四星并成一项
{
  const fourStars = aggregateFourStars([
    { name: '甲', rank_type: 4, item_id: '' },
    { name: '乙', rank_type: 4, item_id: '' },
    { name: '甲', rank_type: 4, item_id: '' },
    { name: '丙', rank_type: 4, item_id: null },
  ])
  assert.deepEqual(fourStars.map(x => [x.name, x.count]), [['甲', 2], ['乙', 1], ['丙', 1]])
}

console.log('gacha timeline: all assertions passed')
