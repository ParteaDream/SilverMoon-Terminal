// ── 旅记认知层管线测试：说话人、perspective、引文门禁、混合校验 ──
import assert from 'node:assert/strict'
import {
  auditQuestClaim,
  buildChapterTranscript,
  buildQuestPrompt,
  checkQuestQuotes,
  coveredQuestChapterIds,
  filterMissingQuestChapters,
  locateQuestQuote,
  normalizeQuestDossier,
  parseQuestJson,
  stepPlainText,
} from './lib/quest-lore.mjs'
import { formatLoreDossier, matchLoreQuote, validateLoreData } from '../src/utils/loreIndex.mjs'

const steps = [
  {
    step_key: '1003:397:1',
    chapter_id: 1003,
    quest_id: 397,
    step_index: 1,
    title: '与迪卢克对话',
    description: '',
    lines_json: JSON.stringify([
      { dialogKey: '3970201', role: '迪卢克', text: '深渊教团…这些与人类为敌的怪物，地下情报网也很少出现它们的消息。', kind: 'dialog' },
      { dialogKey: '3970202', role: '温迪', text: '这么快就有线索了吗？', kind: 'dialog' },
      { dialogKey: '3970203', role: '', text: '风从废墟深处吹来。', kind: 'narrator' },
      { dialogKey: '3970204', role: '旅人', text: '', kind: 'choice', options: [{ text: '我们分头找。' }, { text: '先回蒙德。' }] },
    ]),
  },
  {
    step_key: '1003:388:0',
    chapter_id: 1003,
    quest_id: 388,
    step_index: 0,
    title: '',
    description: '',
    lines_json: JSON.stringify([
      { dialogKey: '3880101', role: '派蒙', text: '是暴风的障壁！', kind: 'dialog' },
    ]),
  },
]
const chapter = { id: 1003, type: 'aq', chapter_num: '序章 第三幕', title: '巨龙与自由之歌' }
const quests = [
  { id: 397, title: '深渊法师', sort_index: 0, description: '你们追查深渊教团。' },
  { id: 388, title: '障壁', sort_index: 1, description: '' },
]
const stepById = new Map(steps.map(step => [step.step_key, step]))
const questById = new Map(quests.map(quest => [quest.id, quest]))

let passed = 0
function test(name, fn) {
  try { fn(); passed += 1; console.log('  ok  ' + name) } catch (error) { console.error('  FAIL ' + name); throw error }
}

test('stepPlainText 包含台词、选项与描述', () => {
  const text = stepPlainText(steps[0])
  assert.ok(text.includes('深渊教团…'))
  assert.ok(text.includes('我们分头找。'))
  assert.ok(!text.includes('任务描述'))
})

test('locateQuestQuote 能识别说话人 / 旁白 / 选项 / 描述', () => {
  assert.deepEqual(locateQuestQuote(steps[0], '深渊教团…这些与人类为敌的怪物'), { matched: true, speaker: '迪卢克', perspective: 'dialogue', dialogKey: '3970201' })
  assert.equal(locateQuestQuote(steps[0], '风从废墟深处吹来。').perspective, 'narration')
  assert.equal(locateQuestQuote(steps[0], '我们分头找。').perspective, 'options')
  const descStep = { ...steps[0], description: '迪卢克提供了线索。' }
  assert.equal(locateQuestQuote(descStep, '迪卢克提供了线索。').perspective, 'description')
})

test('buildQuestPrompt 带 chapter / stepKey / 一手台词规则', () => {
  const prompt = buildQuestPrompt({ chapter, quests, steps })
  assert.match(prompt.system, /一手台词/)
  assert.match(prompt.system, /谁说的/)
  assert.match(prompt.user, /stepKey: 1003:397:1/)
  assert.match(prompt.user, /迪卢克：深渊教团/)
  assert.match(prompt.user, /旅行者选项：我们分头找/)
  assert.equal(prompt.transcript, buildChapterTranscript({ chapter, quests, steps }))
})

test('parseQuestJson 容忍围栏与尾逗号', () => {
  assert.deepEqual(parseQuestJson('```json\n{"dossiers":[{"id":"a",},]}\n```'), { dossiers: [{ id: 'a' }] })
  assert.equal(parseQuestJson('抱歉'), null)
})

test('normalizeQuestDossier 补齐章节/任务/step 元数据并强制 draft', () => {
  const dossier = normalizeQuestDossier({
    id: 'aq-1003-main',
    title: '巨龙与自由之歌：深渊教团的阻挠',
    category: 'history',
    status: 'reviewed',
    summary: '这一章里，迪卢克提供了深渊教团的线索，温迪与众人追查风魔龙。',
    claims: [{
      id: 'diluc-lead',
      text: '迪卢克称，深渊教团很少出现在地下情报网的消息里。',
      quote: '深渊教团…这些与人类为敌的怪物，地下情报网也很少出现它们的消息。',
      confidence: 'stated',
      source: { stepKey: '1003:397:1', speaker: '迪卢克', perspective: 'dialogue' },
    }],
  }, { chapter, questById, stepById })
  assert.equal(dossier.status, 'draft')
  assert.equal(dossier.claims[0].source.kind, 'quest')
  assert.equal(dossier.claims[0].source.chapterTitle, '巨龙与自由之歌')
  assert.equal(dossier.claims[0].source.questTitle, '深渊法师')
  assert.equal(dossier.claims[0].source.stepKey, '1003:397:1')
  assert.equal(dossier.claims[0].source.speaker, '迪卢克')
  assert.equal(dossier.claims[0].source.perspective, 'dialogue')
})

test('normalizeQuestDossier 丢弃不存在的 stepKey', () => {
  const dossier = normalizeQuestDossier({
    id: 'x', title: 'X', category: 'history', summary: '这是一段足够长的测试概述。',
    claims: [{ id: 'a', text: '错误来源。', quote: '是暴风的障壁！', confidence: 'stated', source: { stepKey: 'not-real' } }],
  }, { chapter, questById, stepById })
  assert.equal(dossier, null)
})

test('checkQuestQuotes 精确引文通过、改写失败', () => {
  const dossier = normalizeQuestDossier({
    id: 'aq-1003-main', title: 'X', category: 'history', summary: '这是一段足够长的测试概述。',
    claims: [{ id: 'a', text: '派蒙惊叫。', quote: '是暴风的障壁！', confidence: 'stated', source: { stepKey: '1003:388:0' } }],
  }, { chapter, questById, stepById })
  assert.deepEqual(checkQuestQuotes([dossier], stepById), [])
  dossier.claims[0].quote = '是暴风的屏障！'
  assert.equal(checkQuestQuotes([dossier], stepById).length, 1)
})

test('auditQuestClaim 抓住把其他角色当说话人的归因', () => {
  const dossier = normalizeQuestDossier({
    id: 'aq-1003-main', title: 'X', category: 'history', summary: '这是一段足够长的测试概述。',
    claims: [
      { id: 'mixed-speaker', text: '柯莱称自己做了梦；尼可建议她告诉草神。', quote: '这么快就有线索了吗？', confidence: 'stated', source: { stepKey: '1003:397:1' } },
      { id: 'placeholder', text: '一位发言者称新的数据分析完了。', quote: '{REALNAME[ID(1)|HOSTONLY(true)]}：新的数据分析完了。', confidence: 'stated', source: { stepKey: '1003:397:1' } },
    ],
  }, { chapter, questById, stepById })
  const mixed = dossier.claims.find(c => c.id === 'mixed-speaker')
  assert.ok(auditQuestClaim(mixed, steps[0]).some(item => item.includes('柯莱')))
  const placeholder = dossier.claims.find(c => c.id === 'placeholder')
  assert.ok(auditQuestClaim(placeholder, steps[0]).some(item => item.includes('占位符')))
})

test('formatLoreDossier 展示旅记来源、说话人与 stepKey', () => {
  const dossier = normalizeQuestDossier({
    id: 'aq-1003-main', title: 'X', category: 'history', summary: '这是一段足够长的测试概述。',
    claims: [{ id: 'diluc-speaks', text: '迪卢克称，深渊教团很少出现在地下情报网的消息里。', quote: '深渊教团…这些与人类为敌的怪物', confidence: 'stated', source: { stepKey: '1003:397:1' } }],
  }, { chapter, questById, stepById })
  const text = formatLoreDossier(dossier)
  assert.match(text, /旅记|巨龙与自由之歌/)
  assert.match(text, /迪卢克/)
  assert.match(text, /1003:397:1/)
})

test('validateLoreData 接受旅记 source，缺失 stepKey 会报错', () => {
  const dossier = normalizeQuestDossier({
    id: 'aq-1003-main', title: 'X', category: 'history', summary: '这是一段足够长的测试概述。',
    claims: [{ id: 'diluc-speaks', text: '迪卢克称，深渊教团很少出现在地下情报网的消息里。', quote: '深渊教团…这些与人类为敌的怪物', confidence: 'stated', source: { stepKey: '1003:397:1' } }],
  }, { chapter, questById, stepById })
  const data = { version: 1, dossiers: [dossier] }
  const ok = validateLoreData(data, { checkQuote: (key, quote) => key === '1003:397:1' && matchLoreQuote(stepPlainText(steps[0]), quote).ok })
  assert.equal(ok.ok, true, JSON.stringify(ok.errors))
  delete dossier.claims[0].source.stepKey
  const bad = validateLoreData(data)
  assert.equal(bad.ok, false)
  assert.ok(bad.errors.some(item => item.includes('stepKey')))
})

test('coveredQuestChapterIds / filterMissingQuestChapters 只挑未覆盖章节', () => {
  const data = {
    dossiers: [
      { claims: [{ source: { kind: 'quest', chapterId: 1003, stepKey: '1003:397:1' } }] },
      { claims: [{ source: { pageKey: 'basiclore/test', sectionKey: 'basiclore/test#0' } }] },
    ],
  }
  assert.deepEqual([...coveredQuestChapterIds(data)], [1003])
  assert.deepEqual(
    filterMissingQuestChapters([{ id: 1001 }, { id: 1003 }, { id: 1102 }], data).map(chapter => chapter.id),
    [1001, 1102],
  )
  assert.deepEqual(filterMissingQuestChapters([{ id: 1003 }], data), [])
})

console.log(`\n旅记认知层管线测试：${passed} 项通过`)
