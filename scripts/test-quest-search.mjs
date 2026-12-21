// 旅记「对话人」检索的纯逻辑回归测试
// 运行：node scripts/test-quest-search.mjs
//
// 数据形状与主进程 quest-speaker-index 一致（每行 = 一个章节里的一位说话人）：
//   { chapterId, chapterTitle, chapterType, chapterNum, role, lineCount, questCount }
// 这里不连数据库，只验证匹配 / 聚合 / 展示文案与全局搜索条目。
import assert from 'node:assert/strict'
import {
  buildQuestSpeakerSearchItems, describeSpeakerHits, matchSpeakerChapters, normalizeQuestQuery,
} from '../src/utils/questSearch.mjs'

let passed = 0
function check(name, fn) {
  fn()
  passed++
  console.log(`  ✓ ${name}`)
}

const ROWS = [
  { chapterId: '2001', chapterTitle: '第一章·海盗秘宝', chapterType: 'lq', chapterNum: '第一章', role: '凯亚', lineCount: 12, questCount: 2 },
  { chapterId: '2001', chapterTitle: '第一章·海盗秘宝', chapterType: 'lq', chapterNum: '第一章', role: '派蒙', lineCount: 3, questCount: 1 },
  { chapterId: '2002', chapterTitle: '第二章·风起地', chapterType: 'aq', chapterNum: '第二章', role: '凯亚', lineCount: 40, questCount: 5 },
  { chapterId: '2002', chapterTitle: '第二章·风起地', chapterType: 'aq', chapterNum: '第二章', role: '温迪', lineCount: 9, questCount: 2 },
  { chapterId: '2003', chapterTitle: '第三章·雪葬之都', chapterType: 'aq', chapterNum: '第三章', role: 'Kaeya', lineCount: 6, questCount: 1 },
  { chapterId: '', role: '无章节', lineCount: 1, questCount: 1 },
  { chapterId: '2004', role: '', lineCount: 1, questCount: 1 },
]

console.log('questSearch:')

check('归一化：去空白、折叠空格、转小写', () => {
  assert.equal(normalizeQuestQuery('  凯亚  '), '凯亚')
  assert.equal(normalizeQuestQuery(' Kaeya  Alberich '), 'kaeya alberich')
  assert.equal(normalizeQuestQuery(null), '')
})

check('说话人按子串命中并聚合到章节', () => {
  const hits = matchSpeakerChapters(ROWS, '凯亚')
  assert.deepEqual([...hits.keys()].sort(), ['2001', '2002'])
  assert.deepEqual(hits.get('2001').map(hit => hit.role), ['凯亚'])
  assert.equal(hits.get('2002')[0].lineCount, 40)
})

check('同章多位说话人按台词数降序', () => {
  const hits = matchSpeakerChapters(ROWS, '蒙')
  assert.deepEqual(hits.get('2001').map(hit => hit.role), ['派蒙'])
  const both = matchSpeakerChapters(ROWS, 'a')
  // 'a' 命中 Kaeya（大小写不敏感），中文名不含英文 a
  assert.deepEqual([...both.keys()], ['2003'])
  assert.equal(both.get('2003')[0].role, 'Kaeya')
})

check('空搜索词不产生命中；缺章节 / 缺说话人的行被跳过', () => {
  assert.equal(matchSpeakerChapters(ROWS, '   ').size, 0)
  const hits = matchSpeakerChapters(ROWS, '无章节')
  assert.equal(hits.size, 0)
  assert.equal(matchSpeakerChapters(ROWS, '凯亚').has(''), false)
})

check('卡片摘要：最多列两位，其余折叠成「等 N 位」', () => {
  assert.equal(describeSpeakerHits([{ role: '凯亚', lineCount: 12 }]), '凯亚 ×12')
  assert.equal(
    describeSpeakerHits([
      { role: '凯亚', lineCount: 40 },
      { role: '派蒙', lineCount: 3 },
      { role: '温迪', lineCount: 2 },
    ]),
    '凯亚 ×40、派蒙 ×3 等 3 位',
  )
  assert.equal(describeSpeakerHits([]), '')
  assert.equal(describeSpeakerHits([{ role: '派蒙', lineCount: 12000 }]), '派蒙 ×1.2 万')
})

check('全局搜索条目：跨章节聚合、跳转到目录并预填搜索词', () => {
  const items = buildQuestSpeakerSearchItems(ROWS)
  const kaeya = items.find(item => item.title === '凯亚')
  assert.ok(kaeya)
  assert.equal(kaeya.category, 'quests')
  assert.equal(kaeya.badge, '对话人')
  assert.equal(kaeya.lineCount, undefined)
  assert.equal(kaeya.route, `/quests?q=${encodeURIComponent('凯亚')}`)
  assert.equal(kaeya.id, `quest-speaker:${encodeURIComponent('凯亚')}`)
  // 两个章节合计 52 条台词；描述里带章节数与代表章节（台词多的在前）
  assert.ok(kaeya.description.includes('2 个章节'))
  assert.ok(kaeya.description.includes('52 条台词'))
  assert.ok(kaeya.description.includes('第二章·风起地'))
  assert.deepEqual(kaeya.keywords, ['凯亚'])
})

check('全局搜索条目按总台词数降序，且只保留有名字的说话人', () => {
  const items = buildQuestSpeakerSearchItems(ROWS)
  assert.deepEqual(items.map(item => item.title), ['凯亚', '温迪', 'Kaeya', '派蒙'])
  assert.equal(items.some(item => item.title === ''), false)
})

check('主进程 snake_case 行也能读（IPC 字段改名不会静默失效）', () => {
  const items = buildQuestSpeakerSearchItems([
    { chapter_id: '3001', chapter_title: '第四章·旧日之海', role: '那维莱特', line_count: 88, quest_count: 4 },
  ])
  assert.equal(items.length, 1)
  assert.equal(items[0].title, '那维莱特')
  assert.ok(items[0].description.includes('88 条台词'))
  const hits = matchSpeakerChapters([
    { chapter_id: '3001', role: '那维莱特', line_count: 88, quest_count: 4 },
  ], '那维')
  assert.equal(hits.get('3001')[0].lineCount, 88)
})

check('没有正文库时不产生条目', () => {
  assert.deepEqual(buildQuestSpeakerSearchItems([]), [])
  assert.deepEqual(buildQuestSpeakerSearchItems(null), [])
  assert.equal(matchSpeakerChapters(undefined, '凯亚').size, 0)
})

console.log(`\n${passed} passed`)
