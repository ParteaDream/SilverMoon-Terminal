// 旅记正文命中 → 全局搜索条目的纯逻辑回归测试
// 运行：node scripts/test-quest-body-search.mjs
import assert from 'node:assert/strict'
import { buildQuestBodySearchItems, questBodySnippet } from '../src/utils/questBodySearch.mjs'

let passed = 0
function check(name, fn) {
  fn()
  passed++
  console.log(`  ✓ ${name}`)
}

const HITS = [
  {
    kind: 'line', chapterId: '2001', chapterTitle: '海盗秘宝',
    questId: '61', questTitle: '凯亚的难题', stepIndex: 0, stepTitle: '与凯亚对话',
    role: '凯亚', text: '哦，感谢千风。旅行者，你的出现一定是神对我的恩赐。',
    anchorId: 'quest-step-61-0', matchCount: 1,
  },
  {
    kind: 'step', chapterId: '2001', chapterTitle: '海盗秘宝',
    questId: '61', questTitle: '凯亚的难题', stepIndex: 2, stepTitle: '寻找线索',
    role: '', text: '去码头问问凯亚。',
    anchorId: 'quest-step-61-2', matchCount: 1,
  },
  {
    kind: 'quest', chapterId: '2001', chapterTitle: '海盗秘宝',
    questId: '61', questTitle: '凯亚的难题', stepIndex: -1, stepTitle: '',
    role: '', text: '凯亚似乎有事相求。',
    anchorId: 'quest-block-61', matchCount: 1,
  },
]

console.log('questBodySearch:')

check('片段：命中词居中，前后加省略号', () => {
  const snippet = questBodySnippet('abcdefghij凯亚klmnopqrstuvwxyz', '凯亚', 3)
  assert.ok(snippet.startsWith('…'))
  assert.ok(snippet.endsWith('…'))
  assert.ok(snippet.includes('凯亚'))
})

check('片段：没有命中词时退化为开头截断', () => {
  const snippet = questBodySnippet('a'.repeat(200), '凯亚', 10)
  assert.equal(snippet.length, 21)
  assert.ok(snippet.endsWith('…'))
})

check('片段：多词查询用最早出现的词定位', () => {
  const text = '前面的内容。kaeya 走了很远，终于找到 treasure。后面的内容。'
  const snippet = questBodySnippet(text, 'kaeya treasure', 6)
  assert.ok(snippet.includes('kaeya'))
  assert.ok(snippet.length < text.length)
})

check('台词条目：标题带说话人，副标题带章节与任务', () => {
  const item = buildQuestBodySearchItems(HITS, '凯亚')[0]
  assert.equal(item.category, 'quests')
  assert.equal(item.badge, '正文')
  assert.equal(item.title, '凯亚：哦，感谢千风。旅行者，你的出现一定是神对我的恩赐。')
  assert.equal(item.subtitle, '海盗秘宝 · 凯亚的难题 · 台词')
  assert.equal(item.locate, true)
  assert.equal(item.locateId, 'quest-step-61-0')
  assert.equal(item.meta.kind, 'line')
  assert.equal(item.meta.stepIndex, 0)
})

check('路由：章节 + 检索词 + 步骤锚点全部编码', () => {
  const item = buildQuestBodySearchItems(HITS, '凯亚')[0]
  assert.equal(
    item.route,
    '/quests/2001?q=%E5%87%AF%E4%BA%9A&step=quest-step-61-0',
  )
})

check('步骤 / 任务简介条目：锚点与副标题正确', () => {
  const items = buildQuestBodySearchItems(HITS, '凯亚')
  const step = items.find(item => item.meta.kind === 'step')
  assert.equal(step.locateId, 'quest-step-61-2')
  assert.equal(step.title, '寻找线索')
  assert.equal(step.subtitle, '海盗秘宝 · 凯亚的难题 · 步骤 · 去码头问问凯亚。')

  const quest = items.find(item => item.meta.kind === 'quest')
  assert.equal(quest.locateId, 'quest-block-61')
  assert.equal(quest.title, '凯亚的难题')
  assert.equal(quest.subtitle, '海盗秘宝 · 任务简介 · 凯亚似乎有事相求。')
  assert.equal(quest.subtitle.includes('凯亚的难题'), false)
})

check('按锚点去重；缺章节 / 锚点的行跳过', () => {
  const items = buildQuestBodySearchItems([...HITS, HITS[0], { chapterId: '1' }], '凯亚')
  assert.equal(items.length, 3)
  assert.deepEqual(items.map(item => item.id).sort(), [
    'quest-body:line:quest-step-61-0',
    'quest-body:quest:quest-block-61',
    'quest-body:step:quest-step-61-2',
  ])
})

check('空查询 / 空命中不产生条目', () => {
  assert.deepEqual(buildQuestBodySearchItems(HITS, ''), [])
  assert.deepEqual(buildQuestBodySearchItems(null, '凯亚'), [])
})

console.log(`\n${passed} passed`)
