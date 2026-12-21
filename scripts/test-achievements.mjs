import assert from 'node:assert/strict'
import fs from 'node:fs'
import { filterAchievements, miyousheSearchUrl, summarizeAchievements } from '../src/utils/achievements.mjs'

const data = JSON.parse(fs.readFileSync(new URL('../src/data/achievements-zh.json', import.meta.url), 'utf8'))

console.log('achievements')
assert.ok(data.achievements.length > 1500, 'reference data should contain all achievements')
assert.ok(data.groups.length > 50, 'reference data should contain groups')
assert.ok(data.achievements.reduce((sum, item) => sum + item.stages.length, 0) >= 1800, 'reference data should contain all achievement stages')

const single = data.achievements.find((item) => item.stages.length === 1)
const multi = data.achievements.find((item) => item.stages.length > 1)
const other = data.achievements.find((item) => item.stages.length === 1 && item !== single)
assert.ok(single && multi && other)

let summary = summarizeAchievements(data, [single.stages[0].id])
assert.equal(summary.achievements.find((item) => item.name === single.name).completed, true)
assert.equal(summary.totals.completed, 1)
assert.equal(summary.totals.total, data.achievements.length)

// 多阶段：只给最后一段 ID，也应视为整项完成，并拿到全部阶段原石
summary = summarizeAchievements(data, [multi.stages[multi.stages.length - 1].id])
const multiEntry = summary.achievements.find((item) => item.name === multi.name)
assert.equal(multiEntry.completed, true)
assert.equal(multiEntry.completedStageCount, multi.stages.length)
assert.equal(multiEntry.earnedPrimogems, multiEntry.totalPrimogems)
assert.ok(summary.totals.earnedPrimogems >= multiEntry.totalPrimogems)

// 多阶段：只给第一段，显示进行中
summary = summarizeAchievements(data, [multi.stages[0].id])
const partialEntry = summary.achievements.find((item) => item.name === multi.name)
assert.equal(partialEntry.completed, false)
assert.equal(partialEntry.partial, true)
assert.equal(partialEntry.completedStageCount, 1)
assert.equal(partialEntry.earnedPrimogems, multi.stages[0].reward)

summary = summarizeAchievements(data, [single.stages[0].id, multi.stages[multi.stages.length - 1].id, 999999])
assert.equal(summary.totals.completed, 2)
assert.deepEqual(summary.totals.unmatchedIds, [999999])
assert.ok(summary.totals.percent > 0)
assert.ok(summary.groups.length > 0)

const completedOnly = filterAchievements(summary.achievements, { status: 'completed' })
assert.equal(completedOnly.length, 2)
const incomplete = filterAchievements(summary.achievements, { status: 'incomplete' })
assert.equal(incomplete.length, data.achievements.length - 2)
const groupId = Number(multi.groupId)
const byGroup = filterAchievements(summary.achievements, { groupId })
assert.ok(byGroup.length > 0 && byGroup.every((item) => Number(item.groupId) === groupId))
const searched = filterAchievements(summary.achievements, { search: multi.name })
assert.ok(searched.some((item) => item.name === multi.name))
const searchedById = filterAchievements(summary.achievements, { search: String(multi.ids[0]) })
assert.ok(searchedById.some((item) => item.name === multi.name))

// 米游社原神区搜索链接：与 Cocogoat 成就页同一口径
assert.equal(
  miyousheSearchUrl('妖鬼狂言百物语'),
  `https://www.miyoushe.com/ys/search?keyword=${encodeURIComponent('妖鬼狂言百物语')}`,
)
assert.ok(miyousheSearchUrl('「…」').endsWith(encodeURIComponent('「…」')))
assert.equal(miyousheSearchUrl('   '), '')
assert.equal(miyousheSearchUrl(null), '')

console.log(`  ok  totals=${summary.totals.completed}/${summary.totals.total}, groups=${summary.groups.length}, miyoushe search link`)
console.log('all passed')
