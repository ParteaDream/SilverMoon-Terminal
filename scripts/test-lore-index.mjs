import assert from 'node:assert/strict'
import {
  LORE_CONFIDENCE_KEYS,
  auditLoreClaim,
  buildLorePromptBlock,
  buildLoreQuestionHint,
  formatLoreDossier,
  loreSourceKey,
  loreSourceKind,
  matchLoreQuote,
  searchLoreDossiers,
  sortLoreDossiers,
  summarizeLoreData,
  validateLoreData,
} from '../src/utils/loreIndex.mjs'
import {
  LORE_DATA,
  LORE_DOSSIERS,
  LORE_PROMPT_BLOCK,
  LORE_STATS,
  LORE_VALIDATION,
  getLoreDossier,
  readLoreDossier,
  searchLore,
} from '../src/utils/loreData.mjs'
import { AI_DB_TOOLS, QUICK_DB_TOOLS, buildApiMessages } from '../src/utils/aiMessages.js'

let failures = 0
function test(name, fn) {
  try {
    fn()
    console.log(`  ✓ ${name}`)
  } catch (error) {
    failures++
    console.log(`  ✗ ${name}\n      ${error.message}`)
  }
}

console.log('世界观认知层')

test('dossiers.json 通过结构与引文格式校验', () => {
  assert.equal(LORE_VALIDATION.ok, true, JSON.stringify(LORE_VALIDATION.errors))
  assert.equal(LORE_VALIDATION.errors.length, 0)
  assert.ok(LORE_STATS.dossiers >= 10)
  assert.ok(LORE_STATS.claims >= 80)
})

test('每个条目都有概述、主张与来源', () => {
  for (const dossier of LORE_DOSSIERS) {
    assert.ok(dossier.summary.length >= 12, `${dossier.id} 缺少概述`)
    assert.ok(dossier.claims.length > 0, `${dossier.id} 没有主张`)
    for (const claim of dossier.claims) {
      assert.ok(claim.quote.length >= 2, `${dossier.id}/${claim.id} 引文过短`)
      assert.ok(loreSourceKey(claim.source), `${dossier.id}/${claim.id} 缺少来源 key`)
      if (loreSourceKind(claim.source) === 'quest') {
        assert.ok(claim.source.chapterId && claim.source.questId, `${dossier.id}/${claim.id} 缺少旅记章节 / 任务`)
        assert.ok(claim.source.stepKey && claim.source.stepTitle, `${dossier.id}/${claim.id} 缺少旅记步骤`)
      } else {
        assert.ok(claim.source?.pageKey, `${dossier.id}/${claim.id} 缺少 pageKey`)
        assert.ok(claim.source?.sectionKey, `${dossier.id}/${claim.id} 缺少 sectionKey`)
      }
      assert.ok(LORE_CONFIDENCE_KEYS.includes(claim.confidence), `${dossier.id}/${claim.id} 置信度非法`)
    }
  }
})

test('统计与数据一致', () => {
  const stats = summarizeLoreData(LORE_DATA)
  assert.deepEqual(stats, LORE_STATS)
  assert.equal(stats.reviewed + stats.draft, stats.dossiers)
})

test('旅记条目按章节 / 任务 / 步骤排序，日月全事排在其后', () => {
  const quest = LORE_DOSSIERS.filter(item => (item.claims || []).some(claim => loreSourceKind(claim.source) === 'quest'))
  assert.ok(quest.length > 50, `旅记条目过少：${quest.length}`)
  const key = item => {
    const source = (item.claims || []).find(claim => loreSourceKind(claim.source) === 'quest')?.source || {}
    return [
      Number(source.chapterId) || 0,
      Number(source.questId) || 0,
      Number(String(source.stepKey || '').split(':')[2]) || 0,
    ]
  }
  for (let i = 1; i < quest.length; i += 1) {
    const prev = key(quest[i - 1])
    const next = key(quest[i])
    const order = prev[0] - next[0] || prev[1] - next[1] || prev[2] - next[2]
    assert.ok(order <= 0, `${quest[i - 1].id} 应排在 ${quest[i].id} 之前`)
  }
  assert.equal(key(quest[0])[0], 1001)
  const last = LORE_DOSSIERS[LORE_DOSSIERS.length - 1]
  assert.equal(loreSourceKind(last.claims[0].source), 'wisehall')
})

test('sortLoreDossiers 对乱序数据稳定排序', () => {
  const source = (chapterId, questId, step) => ({ kind: 'quest', chapterId, questId, stepKey: `${chapterId}:${questId}:${step}` })
  const list = [
    { id: 'wise', title: '日月', claims: [{ source: { pageKey: 'a', sectionKey: 'a#0' } }] },
    { id: 'q3', title: 'C', claims: [{ source: source(1303, 3016, 0) }] },
    { id: 'q1', title: 'A', claims: [{ source: source(1001, 352, 2) }] },
    { id: 'q2', title: 'B', claims: [{ source: source(1001, 352, 5) }] },
  ]
  assert.deepEqual(sortLoreDossiers(list).map(item => item.id), ['q1', 'q2', 'q3', 'wise'])
})

test('检索命中三月 / 神之心 / 葬火之战', () => {
  const moon = searchLore('三月女神', { limit: 3 }).map(item => item.id)
  assert.ok(moon.includes('three-moons'), moon.join(','))
  const gnosis = searchLore('神之心 神之眼', { limit: 3 }).map(item => item.id)
  assert.ok(gnosis.includes('divine-organs'), gnosis.join(','))
  const fire = searchLore('葬火之战 年代', { limit: 3 }).map(item => item.id)
  assert.ok(fire.includes('funeral-fire'), fire.join(','))
})

test('分类过滤只返回该分类', () => {
  const concepts = searchLoreDossiers(LORE_DOSSIERS, '世界', { category: 'concepts', limit: 10 })
  assert.ok(concepts.length > 0)
  assert.ok(concepts.every(item => item.category === 'concepts'))
})

test('readLoreDossier 返回证据链与来源 key', () => {
  const text = readLoreDossier('three-moons')
  assert.ok(text.includes('主张与证据'))
  assert.ok(text.includes('原文直述'))
  assert.ok(text.includes('basiclore/three-moons') || text.includes('basiclore/'))
  assert.ok(text.includes('来源：'))
  assert.equal(readLoreDossier('not-exist'), null)
  assert.ok(getLoreDossier('three-moons'))
})

test('未知条目不会伪造内容', () => {
  assert.equal(getLoreDossier('nope'), null)
  assert.equal(formatLoreDossier(null), '')
})

test('注入块包含骨架、工具名与使用纪律，且不超预算', () => {
  assert.ok(LORE_PROMPT_BLOCK.includes('世界观骨架'))
  assert.ok(LORE_PROMPT_BLOCK.includes('search_lore_index'))
  assert.ok(LORE_PROMPT_BLOCK.includes('read_lore_dossier'))
  assert.ok(LORE_PROMPT_BLOCK.includes('不能升级'))
  assert.ok(LORE_PROMPT_BLOCK.length <= 16000)
})

test('首轮预检索提示要求 read，而不是只凭概述', () => {
  const hint = buildLoreQuestionHint(LORE_DOSSIERS, '三月女神和葬火之战是什么关系', 3)
  assert.ok(hint.includes('read_lore_dossier'))
  assert.ok(hint.includes('three-moons') || hint.includes('funeral-fire'))
})

test('引文匹配支持省略号跳读，缺段则失败', () => {
  const source = '第一段原文。中间被省略的内容。最后一段原文。'
  assert.equal(matchLoreQuote(source, '第一段原文。…最后一段原文。').ok, true)
  assert.equal(matchLoreQuote(source, '第一段原文。不存在的段落。').ok, false)
})

test('激进措辞会被 audit 警告', () => {
  const warnings = auditLoreClaim({
    id: 'test',
    text: '这必然证明所有魔神都来自同一个源头。',
    quote: '魔神是神体碎片。',
    confidence: 'stated',
    source: { pageKey: 'x', sectionKey: 'x#1', pageTitle: 'X', sectionTitle: 'Y' },
  })
  assert.ok(warnings.some(item => item.includes('绝对') || item.includes('因果') || item.includes('引文')))
})

test('AI 工具在快速 / 深度模式都可用', () => {
  for (const tool of [...AI_DB_TOOLS, ...QUICK_DB_TOOLS]) {
    assert.ok(tool.function?.name)
  }
  const names = name => tools => tools.some(tool => tool.function.name === name)
  assert.ok(names('search_lore_index')(AI_DB_TOOLS))
  assert.ok(names('read_lore_dossier')(AI_DB_TOOLS))
  assert.ok(names('search_lore_index')(QUICK_DB_TOOLS))
  assert.ok(names('read_lore_dossier')(QUICK_DB_TOOLS))
})

test('系统消息会注入认知层，且不丢工具配对', () => {
  const messages = buildApiMessages([], '三月是什么', '', '', 'DEFAULT', LORE_PROMPT_BLOCK)
  assert.equal(messages[0].role, 'system')
  assert.ok(messages[0].content.includes('世界观骨架'))
  assert.equal(messages[1].content, '三月是什么')
})

if (failures) {
  console.error(`\n${failures} 个测试失败`)
  process.exit(1)
}
console.log('\n全部通过')
