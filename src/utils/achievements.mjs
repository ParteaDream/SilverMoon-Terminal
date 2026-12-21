/**
 * 成就参考数据 + 完成度计算（纯函数）。
 *
 * 参考数据由 scripts/gen-achievements-amos.mjs 从 YuehaiTeam/amos-data 生成并随包内置：
 *   src/data/achievements-zh.json
 * 运行时主进程会后台检查上游更新并写入 userData，界面通过
 * src/hooks/useAchievementCatalog.js 读取最新目录。
 *
 * GOOD 只提供已完成成就 ID；本模块负责把 ID 映射成名称/描述/分组/阶段/原石。
 */

export function normalizeIds(ids) {
  return new Set((Array.isArray(ids) ? ids : []).map((id) => Number(id)).filter((id) => Number.isFinite(id)))
}

/**
 * 米游社原神区搜索 URL（与 Cocogoat 成就页的「搜索」链接同一口径）。
 * 成就名里的引号、间隔号、省略号都交给 encodeURIComponent。
 * @param {string} name 成就名称
 * @returns {string} 可空字符串（没有名称时）
 */
export function miyousheSearchUrl(name) {
  const text = String(name ?? '').trim()
  return text ? `https://www.miyoushe.com/ys/search?keyword=${encodeURIComponent(text)}` : ''
}

function stageReward(stage) {
  const value = Number(stage?.reward)
  return Number.isFinite(value) && stage?.rewardName === '原石' ? value : 0
}

/**
 * 计算每个成就的完成状态。
 * @param {object} data src/data/achievements-zh.json
 * @param {number[]} completedIds GOOD achievements 数组
 */
export function summarizeAchievements(data, completedIds) {
  const completed = normalizeIds(completedIds)
  const achievements = []
  const groups = new Map()
  const knownIds = new Set()

  for (const item of data?.achievements || []) {
    const stages = Array.isArray(item.stages) ? item.stages : []
    for (const id of item.ids || []) {
      const value = Number(id)
      if (Number.isFinite(value)) knownIds.add(value)
    }
    const stageIds = stages.map((stage) => Number(stage.id)).filter((id) => Number.isFinite(id))
    for (const id of stageIds) knownIds.add(id)
    const lastId = stageIds[stageIds.length - 1]
    const completedStageCount = stageIds.filter((id) => completed.has(id)).length
    const isComplete = lastId != null
      ? completed.has(lastId)
      : completedStageCount === stages.length && stages.length > 0
    const totalReward = stages.reduce((sum, stage) => sum + stageReward(stage), 0)
    const partial = !isComplete && completedStageCount > 0
    const earned = isComplete
      ? totalReward
      : stages.reduce((sum, stage) => sum + (completed.has(Number(stage.id)) ? stageReward(stage) : 0), 0)

    const entry = {
      ...item,
      stageCount: stages.length,
      completedStageCount: isComplete ? stages.length : completedStageCount,
      completed: isComplete,
      partial,
      earnedPrimogems: earned,
      totalPrimogems: totalReward,
    }
    achievements.push(entry)

    if (!groups.has(item.groupId)) {
      groups.set(item.groupId, {
        id: item.groupId,
        name: item.group,
        total: 0,
        completed: 0,
        partial: 0,
        stageTotal: 0,
        stageCompleted: 0,
        earnedPrimogems: 0,
        totalPrimogems: 0,
      })
    }
    const group = groups.get(item.groupId)
    group.total += 1
    group.completed += isComplete ? 1 : 0
    group.partial += partial ? 1 : 0
    group.stageTotal += stages.length
    group.stageCompleted += isComplete ? stages.length : completedStageCount
    group.earnedPrimogems += earned
    group.totalPrimogems += totalReward
  }

  const totals = achievements.reduce((acc, item) => {
    acc.total += 1
    acc.completed += item.completed ? 1 : 0
    acc.partial += item.partial ? 1 : 0
    acc.hidden += item.hidden ? 1 : 0
    acc.hiddenCompleted += item.hidden && item.completed ? 1 : 0
    acc.stageTotal += item.stageCount
    acc.stageCompleted += item.completedStageCount
    acc.earnedPrimogems += item.earnedPrimogems
    acc.totalPrimogems += item.totalPrimogems
    return acc
  }, {
    total: 0,
    completed: 0,
    partial: 0,
    hidden: 0,
    hiddenCompleted: 0,
    stageTotal: 0,
    stageCompleted: 0,
    earnedPrimogems: 0,
    totalPrimogems: 0,
  })
  totals.remaining = totals.total - totals.completed
  totals.percent = totals.total ? Math.round((totals.completed / totals.total) * 1000) / 10 : 0
  totals.stagePercent = totals.stageTotal ? Math.round((totals.stageCompleted / totals.stageTotal) * 1000) / 10 : 0
  for (const group of groups.values()) {
    group.percent = group.stageTotal ? Math.round((group.stageCompleted / group.stageTotal) * 1000) / 10 : 0
  }
  totals.unmatchedIds = [...completed].filter((id) => !knownIds.has(id)).sort((a, b) => a - b)

  return {
    achievements,
    groups: [...groups.values()],
    totals,
  }
}

export function filterAchievements(items, filters = {}) {
  const status = filters.status || 'all'
  const groupId = filters.groupId === '' || filters.groupId == null ? null : Number(filters.groupId)
  const search = String(filters.search || '').trim().toLowerCase()

  return items.filter((item) => {
    if (groupId != null && Number(item.groupId) !== groupId) return false
    if (status === 'completed' && !item.completed) return false
    if (status === 'incomplete' && item.completed) return false
    if (status === 'partial' && !item.partial) return false
    if (status === 'hidden' && !item.hidden) return false
    if (status === 'unhidden' && item.hidden) return false
    if (search) {
      const haystack = [
        item.name,
        item.group,
        ...(item.ids || []).map(String),
        ...(item.stages || []).flatMap((stage) => [String(stage.id ?? ''), stage.title, stage.description]),
      ].join('\n').toLowerCase()
      if (!haystack.includes(search)) return false
    }
    return true
  })
}
