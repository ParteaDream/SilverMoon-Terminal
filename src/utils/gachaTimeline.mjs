// 祈愿星级时间线：把「上一次五星之后到这一次五星之前」的四星物品
// 归到同一条记录下，供五星条下方的小图条使用。
// 纯函数，主界面与测试脚本共用。

const FOUR_STAR = 4
const FIVE_STAR = 5

function rankOf(item) {
  return Number(item?.rank_type)
}

/**
 * 聚合一段祈愿记录里的四星物品，保留首次出现顺序。
 * 同名 / 同 item_id 的重复抽取合并为一项，并记录 count。
 */
export function aggregateFourStars(items = []) {
  const result = []
  const byKey = new Map()
  for (const item of Array.isArray(items) ? items : []) {
    if (rankOf(item) !== FOUR_STAR) continue
    // 新角色/新武器的 item_id 可能为空串；空串不能当作有效 ID，
    // 否则同一区间内所有无名 ID 的四星会被错误合并成一项。
    const rawId = item?.item_id
    const hasId = rawId !== null && rawId !== undefined && String(rawId).trim() !== ''
    const key = hasId ? `id:${rawId}` : `name:${item?.name || '未知四星'}`
    let entry = byKey.get(key)
    if (!entry) {
      entry = {
        key,
        name: item?.name || '未知四星',
        itemType: item?.item_type || '',
        count: 0,
        item,
      }
      byKey.set(key, entry)
      result.push(entry)
    }
    entry.count += 1
  }
  return result
}

/**
 * 与祈愿捕捉站原逻辑保持一致：
 * - 每条五星的 pulls = 距离上一次五星的抽数（首条含从 1 开始的全部抽数）
 * - 最后一个五星之后若还有记录，追加一条待定虚记录
 * - 完全无五星时，整段记录合成一条待定虚记录
 * 额外为每条记录挂上 fourStars（该区间内所有四星，按出现顺序聚合）。
 */
export function buildGachaTimeline(items = []) {
  const list = Array.isArray(items) ? items : []
  const result = []
  let prev5Idx = -1

  for (let i = 0; i < list.length; i++) {
    if (rankOf(list[i]) !== FIVE_STAR) continue
    const pulls = prev5Idx === -1 ? i + 1 : i - prev5Idx
    result.push({
      item: list[i],
      pulls,
      index: i,
      fourStars: aggregateFourStars(list.slice(prev5Idx + 1, i)),
    })
    prev5Idx = i
  }

  if (prev5Idx !== -1 && prev5Idx < list.length - 1) {
    result.push({
      item: null,
      pulls: list.length - 1 - prev5Idx,
      index: list.length - 1,
      isPending: true,
      fourStars: aggregateFourStars(list.slice(prev5Idx + 1)),
    })
  }

  if (prev5Idx === -1 && list.length > 0) {
    result.push({
      item: null,
      pulls: list.length,
      index: list.length - 1,
      isPending: true,
      fourStars: aggregateFourStars(list),
    })
  }

  return result
}
