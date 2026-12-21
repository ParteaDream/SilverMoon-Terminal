#!/usr/bin/env node
/**
 * 从 genshin-db 生成成就参考数据（中文）。
 *
 * 用法：
 *   node scripts/gen-achievements.mjs /path/to/genshin-db
 *   GENSHIN_DB=/path/to/genshin-db npm run gen:achievements
 *
 * genshin-db 需要已经 checkout 这两个目录：
 *   src/data/ChineseSimplified/achievements
 *   src/data/ChineseSimplified/achievementgroups
 *
 * 数据来源 MIT：https://github.com/theBowja/genshin-db
 */
import fs from 'node:fs'
import path from 'node:path'
import { execFileSync } from 'node:child_process'

const root = path.resolve(process.argv[2] || process.env.GENSHIN_DB || '/tmp/genshin-db')
const achievementsDir = path.join(root, 'src/data/ChineseSimplified/achievements')
const groupsDir = path.join(root, 'src/data/ChineseSimplified/achievementgroups')

if (!fs.existsSync(achievementsDir)) {
  console.error(`找不到 ${achievementsDir}`)
  console.error('先 clone 并 sparse-checkout genshin-db，或参考 README 的更新说明。')
  process.exit(1)
}

const readJson = (file) => JSON.parse(fs.readFileSync(file, 'utf8'))
const files = (dir) => fs.readdirSync(dir).filter((name) => name.endsWith('.json')).map((name) => path.join(dir, name))

const groups = {}
for (const file of files(groupsDir)) {
  const data = readJson(file)
  groups[data.id] = { id: data.id, name: data.name, sortOrder: data.sortOrder || 0 }
}
const groupList = Object.values(groups).sort((a, b) => (a.sortOrder - b.sortOrder) || (a.id - b.id))
const groupOrder = new Map(groupList.map((group, index) => [group.id, index]))

const achievements = []
for (const file of files(achievementsDir)) {
  const data = readJson(file)
  const stageCount = Number(data.stages) || 1
  const stages = []
  for (let index = 1; index <= stageCount; index += 1) {
    const stage = data[`stage${index}`]
    if (!stage) continue
    const reward = stage.reward || {}
    stages.push({
      id: data.id?.[index - 1] ?? null,
      title: stage.title || data.name,
      description: stage.description || '',
      progress: stage.progress ?? null,
      reward: reward.count ?? null,
      rewardName: reward.name ?? null,
    })
  }
  if (!stages.length) continue
  achievements.push({
    ids: Array.isArray(data.id) ? data.id : [],
    name: data.name || '',
    groupId: data.achievementGroupId ?? 0,
    group: data.achievementGroupName || '',
    hidden: Boolean(data.isHidden),
    order: data.sortOrder ?? 0,
    stages,
  })
}

achievements.sort((a, b) => {
  const ga = groupOrder.get(a.groupId) ?? 9999
  const gb = groupOrder.get(b.groupId) ?? 9999
  return (ga - gb) || (a.order - b.order) || a.name.localeCompare(b.name, 'zh')
})

let commit = ''
try {
  commit = execFileSync('git', ['-C', root, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim()
} catch (_) {}

const output = {
  format: 'genshin-achievements-zh',
  version: 1,
  source: 'theBowja/genshin-db',
  sourceCommit: commit,
  license: 'MIT',
  generatedAt: new Date().toISOString().slice(0, 10),
  groups: groupList,
  achievements,
}

const outPath = path.join(process.cwd(), 'src/data/achievements-zh.json')
fs.mkdirSync(path.dirname(outPath), { recursive: true })
fs.writeFileSync(outPath, JSON.stringify(output), 'utf8')

const stages = achievements.reduce((sum, item) => sum + item.stages.length, 0)
console.log(`wrote ${outPath}`)
console.log(`achievements=${achievements.length} groups=${groupList.length} stages=${stages}`)
console.log(`source=${output.source}@${commit.slice(0, 12)}`)
