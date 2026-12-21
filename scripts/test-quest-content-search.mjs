// 旅记正文检索（主进程 CJS）的纯逻辑回归测试
// 运行：node scripts/test-quest-content-search.mjs
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const {
  cleanQuestDisplayText, splitTerms, escapeLike, likePattern,
  findLineMatch, extractDialogueHits, extractStepHits, extractQuestHits,
  searchQuestContent,
} = require('../electron/quest-content-search.cjs')

let passed = 0
function check(name, fn) {
  fn()
  passed++
  console.log(`  ✓ ${name}`)
}

const LINE_ROWS = [
  {
    chapterId: '2001', chapterTitle: '海盗秘宝', chapterType: 'lq', chapterNum: '第一章',
    questId: '61', questTitle: '凯亚的难题', stepKey: 'a', stepIndex: 0, stepTitle: '与凯亚对话',
    linesJson: JSON.stringify([
      { role: '凯亚', text: '凯亚，你来了。旅行者，你的出现一定是神对我的恩赐。' },
      { role: '派蒙', text: '这里就是海盗藏宝的地方吗？' },
    ]),
  },
  {
    chapterId: '2001', chapterTitle: '海盗秘宝', chapterType: 'lq', chapterNum: '第一章',
    questId: '61', questTitle: '凯亚的难题', stepKey: 'b', stepIndex: 1, stepTitle: '寻找线索',
    linesJson: JSON.stringify([{ role: '凯亚', text: '凯亚，那就直接问问当地人。' }]),
  },
  {
    chapterId: '2002', chapterTitle: '风起地', chapterType: 'aq', chapterNum: '第二章',
    questId: '62', questTitle: '风的消息', stepKey: 'c', stepIndex: 0, stepTitle: '出发',
    linesJson: JSON.stringify([{ role: '温迪', text: '凯亚，风会指引你。' }]),
  },
]

const STEP_ROWS = [{
  chapterId: '2001', chapterTitle: '海盗秘宝', chapterType: 'lq', chapterNum: '第一章',
  questId: '61', questTitle: '凯亚的难题', stepKey: 'a', stepIndex: 0,
  stepTitle: '与凯亚对话', stepDescription: '去码头问问凯亚。',
}]

const QUEST_ROWS = [{
  chapterId: '2001', chapterTitle: '海盗秘宝', chapterType: 'lq', chapterNum: '第一章',
  questId: '61', questTitle: '凯亚的难题', questDescription: '凯亚似乎有事相求。',
}]

console.log('questContentSearch:')

check('清理展示文本：隐藏标记 / 标签 / 昵称占位符', () => {
  assert.equal(cleanQuestDisplayText('#凯亚$HIDDEN<br>{NICKNAME}'), '凯亚旅行者')
  assert.equal(cleanQuestDisplayText('&amp;&nbsp;风'), '& 风')
})

check('检索词：去重、最多 6 个', () => {
  assert.deepEqual(splitTerms('凯亚 凯亚 派蒙'), ['凯亚', '派蒙'])
  assert.equal(splitTerms('a b c d e f g h').length, 6)
})

check('LIKE 转义：! % _ 都加 ! 前缀', () => {
  assert.equal(escapeLike('50%_!'), '50!%!_!!')
  assert.equal(likePattern('凯亚'), '%凯亚%')
})

check('台词匹配：选项文本也能命中，返回说话人', () => {
  const lines = [
    { role: '凯亚', text: '跟我来。' },
    { role: '派蒙', text: '宝藏在哪里？', options: [{ text: '寻找宝藏' }, { text: '先休息' }] },
  ]
  const match = findLineMatch(lines, ['宝藏'])
  assert.equal(match.role, '派蒙')
  assert.equal(match.text, '宝藏在哪里？')
  assert.equal(match.lineIndex, 1)
})

check('台词命中：同章节只保留第一条，chapterHitCount 累计', () => {
  const result = extractDialogueHits(LINE_ROWS, ['凯亚'], { limit: 10 })
  assert.equal(result.hits.length, 2)
  const first = result.hits.find(hit => hit.chapterId === '2001')
  assert.equal(first.anchorId, 'quest-step-61-0')
  assert.equal(first.chapterHitCount, 2)
  assert.equal(first.kind, 'line')
})

check('步骤命中：同一步骤已有台词命中时不重复出条目，只补标题', () => {
  const dialogue = extractDialogueHits(LINE_ROWS, ['凯亚'], { limit: 10 }).hits
  const step = extractStepHits(STEP_ROWS, ['凯亚'], {
    limit: 10,
    existingAnchors: new Set(dialogue.map(hit => hit.anchorId)),
    existingHits: dialogue,
  })
  assert.equal(step.length, 0)
  assert.equal(dialogue[0].stepTitle, '与凯亚对话')
})

check('步骤命中：标题 + 描述同时含全部词才命中', () => {
  const step = extractStepHits(STEP_ROWS, ['码头', '凯亚'], { limit: 10 })
  assert.equal(step.length, 1)
  assert.equal(step[0].anchorId, 'quest-step-61-0')
  assert.equal(step[0].kind, 'step')
  assert.ok(step[0].text.includes('码头'))
})

check('任务简介命中：锚点指向任务块', () => {
  const quest = extractQuestHits(QUEST_ROWS, ['凯亚'], { limit: 10 })
  assert.equal(quest.length, 1)
  assert.equal(quest[0].anchorId, 'quest-block-61')
  assert.equal(quest[0].kind, 'quest')
})

check('主入口：合并三类命中并按 limit 截断', () => {
  const calls = []
  const dbAll = (sql, params) => {
    calls.push({ sql, params })
    if (sql.includes('s.lines_json')) return LINE_ROWS
    if (sql.includes('s.title')) return STEP_ROWS
    return QUEST_ROWS
  }
  const result = searchQuestContent(dbAll, '凯亚', { limit: 2 })
  assert.equal(result.installed, true)
  assert.equal(result.hits.length, 2)
  assert.equal(result.truncated, true)
  assert.equal(calls.length, 3)
  assert.deepEqual(calls[0].params, ['%凯亚%'])
})

check('主入口：空查询不查库', () => {
  let calls = 0
  const result = searchQuestContent(() => { calls++; return [] }, '   ', { limit: 10 })
  assert.deepEqual(result.hits, [])
  assert.equal(calls, 0)
})

console.log(`\n${passed} passed`)
