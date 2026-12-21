/**
 * 世界树「探索」面板的数据整形（纯函数，Node 可直接单测）。
 *
 * 米游社的 exploration_percentage 是「千分比」：1000 = 100%，540 = 54%。
 * 子区域可能因为地图扩建返回 1074 这类大于 1000 的值；按用户要求如实展示
 * （1074 → 107%），只把负数和非法值收敛到 0。进度条自身仍只画到 100%。
 */

/** 千分比 → 整数百分比（低于 0 / 非法值按 0；超过 100 如实保留）。 */
export function explorePercent(value) {
  const n = Number(value)
  if (!Number.isFinite(n) || n <= 0) return 0
  return Math.max(0, Math.round(n / 10))
}

/**
 * 把 world_explorations / world_exploration_display 合成可直接渲染的地区列表。
 * @param {{worlds?: object[], worldDisplay?: object[]}} input
 * @returns {Array<{parent: object, groups: object[], detailAreas: object[], pct: number}>}
 */
export function buildExploreRegions({ worlds = [], worldDisplay = [] } = {}) {
  const worldMap = new Map()
  for (const world of worlds || []) {
    if (world?.id != null) worldMap.set(world.id, world)
  }

  return (worldDisplay || [])
    .map((group) => {
      const parent = worldMap.get(group?.exploration_id)
      if (!parent) return null
      const groups = (group?.group?.items || []).map((item) => {
        const entries = (item?.area_ids || []).map((areaId) => worldMap.get(areaId)).filter(Boolean)
        return {
          areaIds: item?.area_ids || [],
          pct: explorePercent(item?.exploration_percentage),
          entries,
          groupName: entries[0]?.name || '区域',
          subDetail: entries.flatMap((entry) => entry.area_exploration_list || []),
        }
      })
      const detailAreas = (parent.area_exploration_list || []).map((area) => ({
        ...area,
        pct: explorePercent(area.exploration_percentage),
      }))
      return { parent, groups, detailAreas, pct: regionPercent(parent, groups, detailAreas) }
    })
    .filter(Boolean)
}

/** 一个地区的综合探索度：没有分组时以父地区为准，否则取子区域 / 分组的平均。 */
export function regionPercent(parent, groups = [], detailAreas = []) {
  if ((parent?.exploration_percentage || 0) > 0 && groups.length === 0) {
    return explorePercent(parent.exploration_percentage)
  }
  const values = [
    ...detailAreas.map((area) => area.pct ?? explorePercent(area.exploration_percentage)),
    ...groups.map((group) => group.pct ?? explorePercent(group.exploration_percentage)),
  ]
  if (!values.length) return explorePercent(parent?.exploration_percentage)
  return Math.round(values.reduce((sum, value) => sum + value, 0) / values.length)
}

/**
 * 收集地区的供奉 / 部族声望。
 * 挪德卡莱的供奉（聚所）在同一份数据里既出现在父地区、又出现在子区域，
 * 这里按名称去重，并把「只在展开区显示」与「标题行内联显示」拆开。
 */
export function collectRegionOfferings(parent, groups = []) {
  const isNordkalei = parent?.name === '挪德卡莱'
  const seen = new Set()
  const all = []
  const inline = []

  const push = (offering, inlineAllowed) => {
    if (!offering?.name || seen.has(offering.name)) return
    seen.add(offering.name)
    all.push(offering)
    if (inlineAllowed) inline.push(offering)
  }

  for (const offering of parent?.offerings || []) push(offering, !isNordkalei)
  for (const group of groups) {
    for (const entry of group.entries || []) {
      for (const offering of entry.offerings || []) push(offering, !isNordkalei)
    }
  }

  return {
    all,
    inline,
    // 挪德卡莱的聚所只放进展开区，避免标题行被挤爆
    hidden: isNordkalei ? all : [],
    tribes: parent?.natan_reputation?.tribal_list || [],
  }
}

/** 地区平均探索度（概览卡片用）。 */
export function averageRegionPercent(regions = []) {
  if (!regions.length) return 0
  return Math.round(regions.reduce((sum, region) => sum + (Number(region?.pct) || 0), 0) / regions.length)
}
