'use strict'

/**
 * 成就参考数据：上游 amos-data → 本应用目录格式的转换与校验。
 *
 * 纯函数、无 Electron / 网络依赖，生成脚本（scripts/gen-achievements-amos.mjs）
 * 和主进程的运行时同步共用这一份逻辑，避免两边规则漂移。
 */

const REPO = 'YuehaiTeam/amos-data'
const LICENSE = 'BSD-3-Clause'
const FORMAT = 'genshin-achievements-zh'
const VERSION = 1
const UPSTREAM_PATHS = Object.freeze({
  index: 'json/achievements/index.json',
  text: 'json/TextMap/TextMap-CHS.json',
})

// 下限只防「上游解析出错导致空数据覆盖本地」，不是版本上限；
// 新版本只会比这些值多，运行时同步还会额外要求不少于当前本地数量。
const MIN_ACHIEVEMENTS = 1500
const MIN_GROUPS = 70
const MIN_STAGES = 1800

function countStats(data) {
  const achievements = Array.isArray(data?.achievements) ? data.achievements : []
  const groups = Array.isArray(data?.groups) ? data.groups : []
  let stages = 0
  for (const item of achievements) {
    if (Array.isArray(item?.stages)) stages += item.stages.length
  }
  return { achievements: achievements.length, groups: groups.length, stages }
}

/**
 * 校验成就目录结构。返回 { ok, error?, stats }。
 * @param {unknown} data
 * @param {{ minAchievements?: number, minGroups?: number, minStages?: number, requireCommit?: boolean }} options
 */
function validateAchievementData(data, options = {}) {
  const fail = (error) => ({ ok: false, error, stats: { achievements: 0, groups: 0, stages: 0 } })
  const minAchievements = options.minAchievements ?? MIN_ACHIEVEMENTS
  const minGroups = options.minGroups ?? MIN_GROUPS
  const minStages = options.minStages ?? MIN_STAGES

  if (!data || typeof data !== 'object' || Array.isArray(data)) return fail('成就数据不是对象')
  if (data.format !== FORMAT) return fail(`format 应为 ${FORMAT}，实际是 ${String(data.format)}`)
  if (Number(data.version) !== VERSION) return fail(`version 应为 ${VERSION}，实际是 ${String(data.version)}`)
  if (!Array.isArray(data.groups) || !Array.isArray(data.achievements)) return fail('缺少 groups / achievements 数组')
  if (options.requireCommit && !String(data.sourceCommit || '').trim()) return fail('缺少上游提交号 sourceCommit')

  const stats = countStats(data)
  if (stats.achievements < minAchievements) return fail(`成就数量异常：${stats.achievements} < ${minAchievements}`)
  if (stats.groups < minGroups) return fail(`成就组数量异常：${stats.groups} < ${minGroups}`)
  if (stats.stages < minStages) return fail(`成就阶段数量异常：${stats.stages} < ${minStages}`)

  const groupIds = new Set()
  for (const group of data.groups) {
    const id = Number(group?.id)
    if (!Number.isFinite(id)) return fail('成就组 ID 无效')
    if (groupIds.has(id)) return fail(`重复的成就组 ID: ${id}`)
    groupIds.add(id)
    if (!String(group?.name || '').trim()) return fail(`成就组 ${id} 缺少名称`)
  }

  const stageIds = new Set()
  for (const item of data.achievements) {
    if (!item || typeof item !== 'object') return fail('成就条目无效')
    if (!Array.isArray(item.stages) || !item.stages.length) return fail(`成就 ${String(item.name || '')} 缺少阶段`)
    if (!String(item.name || '').trim()) return fail(`成就 ${String(item.stages[0]?.id ?? '')} 缺少名称`)
    if (!groupIds.has(Number(item.groupId))) return fail(`成就 ${item.name} 引用了不存在的成就组 ${String(item.groupId)}`)
    for (const stage of item.stages) {
      const id = Number(stage?.id)
      if (!Number.isFinite(id)) return fail(`成就 ${item.name} 的阶段 ID 无效`)
      if (stageIds.has(id)) return fail(`重复的成就阶段 ID: ${id}`)
      stageIds.add(id)
    }
  }

  return { ok: true, stats }
}

/**
 * 把 amos-data 的平铺成就与 TextMap 转成应用使用的目录格式。
 * @param {Array} rawAchievements json/achievements/index.json
 * @param {Record<string, string>} textMap json/TextMap/TextMap-CHS.json
 * @param {{ source?: string, sourceCommit?: string, license?: string, generatedAt?: string,
 *           minAchievements?: number, minGroups?: number, minStages?: number }} options
 */
function transformAmosData(rawAchievements, textMap, options = {}) {
  if (!Array.isArray(rawAchievements)) throw new Error('amos-data 成就索引不是数组')
  if (!textMap || typeof textMap !== 'object' || Array.isArray(textMap)) throw new Error('amos-data TextMap 不是对象')

  const text = (id) => {
    if (id == null) return ''
    return String(textMap[String(id)] ?? textMap[id] ?? '')
  }

  const groups = rawAchievements
    .map((group, index) => ({
      id: Number(group.id),
      name: text(group.name) || group.key || `成就组 ${group.id}`,
      sortOrder: Number(group.order ?? index + 1),
    }))
    .sort((a, b) => (a.sortOrder - b.sortOrder) || (a.id - b.id))

  const groupNames = new Map(groups.map((group) => [group.id, group.name]))
  const byId = new Map()
  for (const group of rawAchievements) {
    for (const item of group.achievements || []) {
      byId.set(Number(item.id), {
        ...item,
        groupId: Number(group.id),
        group: groupNames.get(Number(group.id)) || '',
      })
    }
  }

  // amos-data 的成就按阶段平铺，用 preStage / postStage 串成一条。
  // 世界树的目录是「一条成就 + stages」，这里还原成同样的结构。
  const entries = []
  const visited = new Set()
  for (const group of rawAchievements) {
    for (const raw of group.achievements || []) {
      const node = byId.get(Number(raw.id))
      if (!node || visited.has(node.id)) continue

      let rootNode = node
      const backwards = new Set([node.id])
      while (rootNode.preStage != null) {
        const previousId = Number(rootNode.preStage)
        if (!byId.has(previousId) || backwards.has(previousId)) break
        backwards.add(previousId)
        rootNode = byId.get(previousId)
      }

      const chain = []
      const forwards = new Set()
      let cursor = rootNode
      while (cursor && !forwards.has(cursor.id)) {
        chain.push(cursor)
        forwards.add(cursor.id)
        cursor = cursor.postStage == null ? null : byId.get(Number(cursor.postStage))
      }
      for (const item of chain) visited.add(item.id)
      entries.push({ root: rootNode, chain })
    }
  }

  const groupOrder = new Map(groups.map((group, index) => [group.id, index]))
  const achievements = entries.map(({ root: entry, chain }) => ({
    ids: chain.map((item) => Number(item.id)),
    name: text(entry.name),
    groupId: entry.groupId,
    group: entry.group,
    hidden: Boolean(entry.hidden),
    order: Number(entry.order ?? 0),
    stages: chain.map((item) => ({
      id: Number(item.id),
      title: text(item.name) || text(entry.name),
      // amos-data 把阶段目标写在 total 里；旧目录的 {param0} 占位符直接换成该数值。
      description: item.total == null
        ? text(item.desc)
        : text(item.desc).replaceAll('{param0}', String(item.total)),
      progress: item.total ?? null,
      reward: item.reward ?? null,
      rewardName: '原石',
    })),
  }))

  achievements.sort((a, b) => {
    const ga = groupOrder.get(a.groupId) ?? 9999
    const gb = groupOrder.get(b.groupId) ?? 9999
    return (ga - gb) || (a.order - b.order) || a.name.localeCompare(b.name, 'zh')
  })

  const output = {
    format: FORMAT,
    version: VERSION,
    source: options.source || REPO,
    sourceCommit: options.sourceCommit || '',
    license: options.license || LICENSE,
    generatedAt: options.generatedAt || new Date().toISOString().slice(0, 10),
    groups,
    achievements,
  }
  const validation = validateAchievementData(output, {
    minAchievements: options.minAchievements ?? MIN_ACHIEVEMENTS,
    minGroups: options.minGroups ?? MIN_GROUPS,
    minStages: options.minStages ?? MIN_STAGES,
  })
  if (!validation.ok) throw new Error(validation.error)
  return output
}

module.exports = {
  REPO,
  LICENSE,
  FORMAT,
  VERSION,
  UPSTREAM_PATHS,
  MIN_ACHIEVEMENTS,
  MIN_GROUPS,
  MIN_STAGES,
  countStats,
  validateAchievementData,
  transformAmosData,
}
