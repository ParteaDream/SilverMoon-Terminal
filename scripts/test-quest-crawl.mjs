// 旅记解析器单测：node scripts/test-quest-crawl.mjs
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const crawl = require('../electron/quest-crawl.cjs')
const { parseQuestIndex, parseQuestDetail, catalogSortOrder, chapterIconFile, selectQuestSyncTargets, selectNewCatalogChapters, questIndexUrl } = crawl

let passed = 0
function test(name, fn) {
  try { fn(); passed += 1; console.log('  ✓ ' + name) }
  catch (e) { console.error('  ✗ ' + name); console.error('    ' + e.message); process.exitCode = 1 }
}

console.log('quest-crawl:')

test('索引：按类型统计、保留章节字段', () => {
  const payload = { data: { items: {
    1001: { id: 1001, type: 'aq', chapterNum: '序章 第一幕', chapterTitle: '捕风的异乡人', chapterIcon: 'UI_ChapterIcon_Mengde', chapterImageTitle: '蒙德', route: 'The Outlander', chapterCount: 13 },
    10001: { id: 10001, type: 'eq', chapterNum: '海灯节 第一天', chapterTitle: '海灯节 第一天', chapterIcon: null, chapterImageTitle: '', route: 'Lantern Rite', chapterCount: 1 },
    1105: { id: 1105, type: 'wq', chapterNum: '', chapterTitle: '戴因斯雷布', route: 'Dainsleif' },
    9001: { id: 9001, type: 'zz', chapterTitle: '未知类型' },
  } } }
  const out = parseQuestIndex(payload)
  assert.equal(out.total, 4)
  assert.equal(out.counts.aq, 1)
  assert.equal(out.counts.eq, 1)
  assert.equal(out.counts.wq, 1)
  assert.equal(out.counts.oq, 1, '未知类型归入 oq')
  const first = out.chapters.find(c => c.id === 1001)
  assert.equal(first.chapterTitle, '捕风的异乡人')
  assert.equal(first.chapterCount, 13)
  assert.equal(first.chapterIcon, 'UI_ChapterIcon_Mengde')
  assert.equal(out.chapters.find(c => c.id === 1105).chapterCount, 1, '缺省章节数按 1')
})

test('详情：任务 / 步骤 / 对话 / 黑屏 / 旁白 / 选项', () => {
  const payload = { data: {
    info: { id: 1001, type: 'aq', chapterNum: '序章 第一幕', chapterTitle: '捕风的异乡人', chapterIcon: 'UI_ChapterIcon_Mengde' },
    storyList: {
      1: {
        id: 35200,
        info: { title: '鸟瞰风物', description: '从坠星山谷启程。' },
        reward: { 101: { id: 101, icon: 'UI_ItemIcon_101', type: 'item', rank: 3, count: 500 } },
        npcList: [{ id: 10000002, name: '派蒙' }],
        story: {
          1: {
            id: 35200, title: '继续前进',
            taskData: [{ initDialog: 1, items: {
              2: { type: 'SingleDialog', role: '派蒙', isBlackScreen: false, text: [{ text: '前面的路要小心。' }] },
              1: { type: 'SingleDialog', role: '派蒙', isBlackScreen: true, text: [{ text: '——' }] },
            } }],
          },
          2: {
            id: 35201, title: '到派蒙附近', stepDescription: '跟着派蒙走。',
            narratorData: [{ items: { 3: { type: 'SingleDialog', role: '', text: '风从山谷吹过。' } } }],
            taskData: [{ initDialog: 4, items: {
              4: { type: 'MultiDialog', role: '旅人', text: [
                { text: '走吧。', next: 5 },
                { text: '再等等。', next: 6 },
              ] },
              5: { type: 'SingleDialog', role: '派蒙', text: [{ text: '那就出发吧。', next: 7 }] },
              6: { type: 'SingleDialog', role: '派蒙', text: [{ text: '再歇一会儿。', next: 7 }] },
              7: { type: 'SingleDialog', role: '派蒙', text: [{ text: '风起了。' }] },
            } }],
          },
        },
      },
    },
  } }
  const out = parseQuestDetail(payload)
  assert.equal(out.chapterTitle, '捕风的异乡人')
  assert.equal(out.stats.questCount, 1)
  assert.equal(out.stats.stepCount, 2)
  const q = out.quests[0]
  assert.equal(q.title, '鸟瞰风物')
  assert.equal(q.description, '从坠星山谷启程。')
  assert.equal(q.reward[0].count, 500)
  assert.equal(q.steps[0].lines.length, 2)
  assert.equal(out.quests[0].sortIndex, 0, '任务保留站点顺序索引')
  assert.equal(q.steps[0].lines[0].text, '——', '节点按 id 数值排序')
  assert.equal(q.steps[0].lines[0].black, true)
  assert.equal(q.steps[0].lines[1].text, '前面的路要小心。')
  assert.ok(q.steps[1].lines.some(l => l.kind === 'narrator' && l.text === '风从山谷吹过。'))
  const choice = q.steps[1].lines.find(l => l.kind === 'choice')
  assert.ok(choice, '选项节点保留为 choice')
  assert.deepEqual(choice.options.map(o => o.text), ['走吧。', '再等等。'])
  assert.ok(q.steps[1].lines.some(l => l.text === '那就出发吧。'))
  assert.ok(q.steps[1].lines.some(l => l.text === '再歇一会儿。'))
  assert.equal(q.steps[1].lines.filter(l => l.text === '风起了。').length, 1, '合流节点只出现一次')
  assert.ok(out.stats.charCount > 0)
})

test('详情：空 storyList 不抛错', () => {
  const out = parseQuestDetail({ data: { info: { id: 1, type: 'wq' }, storyList: {} } })
  assert.equal(out.quests.length, 0)
  assert.equal(out.stats.lineCount, 0)
})

test('详情：字符串台词 / 缺字段兜底', () => {
  const out = parseQuestDetail({ data: { info: { id: 2 }, storyList: { 1: { id: 1, story: { 1: { id: 1, taskData: [{ items: { 1: { type: 'SingleDialog', role: '凯亚', text: '只有一句话' } } }] } } } } } })
  assert.equal(out.quests[0].steps[0].lines[0].text, '只有一句话')
  assert.equal(out.chapterNum, '')
  assert.equal(out.chapterTitle, '')
})

test('目录排序：类型顺序优先，其次 id', () => {
  const chapters = [
    { type: 'wq', id: 5 }, { type: 'aq', id: 99 }, { type: 'aq', id: 1 }, { type: 'iq', id: 2 },
  ].map(c => ({ ...c, sort: catalogSortOrder(c) }))
  chapters.sort((a, b) => a.sort - b.sort)
  assert.deepEqual(chapters.map(c => `${c.type}${c.id}`), ['aq1', 'aq99', 'wq5', 'iq2'])
})

test('章节图标：只接受官方命名', () => {
  assert.equal(chapterIconFile('UI_ChapterIcon_Mengde'), 'UI_ChapterIcon_Mengde.png')
  assert.equal(chapterIconFile('../../evil'), '')
  assert.equal(chapterIconFile(''), '')
})

test('同步目标：默认只补缺失，full 才全量重爬', () => {
  const rows = [{ id: 1 }, { id: 2 }, { id: 3 }]
  const missing = selectQuestSyncTargets(rows, new Set([1, 3]))
  assert.deepEqual(missing.targets.map(c => c.id), [2], '只留下正文库没有的章节')
  assert.equal(missing.upToDate, false)
  const none = selectQuestSyncTargets(rows, ['1', '2', '3'])
  assert.equal(none.upToDate, true, '字符串 id 也能命中')
  assert.equal(none.targets.length, 0)
  const full = selectQuestSyncTargets(rows, new Set([1, 2, 3]), { full: true })
  assert.deepEqual(full.targets.map(c => c.id), [1, 2, 3], 'full 不跳过已同步章节')
})

test('目录增量：只补线上索引里本地没有的章节', () => {
  const live = [
    { id: 1001, type: 'aq' },
    { id: 1002, type: 'aq' },
    { id: 2001, type: 'wq' },
  ]
  const added = selectNewCatalogChapters(live, [1001])
  assert.deepEqual(added.map(c => c.id), [1002, 2001], '已有的 1001 不重复插入')
  assert.equal(added[0].sort_order, 1e7 + 1002, '新增行补上目录排序键')
  assert.equal(added[1].sort_order, 4e7 + 2001)
  assert.equal(selectNewCatalogChapters(live, ['1001', '1002', '2001']).length, 0, '字符串 id 也能命中')
})

test('目录索引 URL：带版本参数绕过 CDN 旧缓存', () => {
  assert.equal(questIndexUrl(12345), 'https://gi.yatta.moe/api/v2/chs/quest?vh=12345')
  assert.notEqual(questIndexUrl(1), questIndexUrl(2))
})

if (passed === 9) console.log(`quest-crawl: ${passed}/9 passed`)
