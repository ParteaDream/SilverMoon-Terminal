// ── 认知层生成管线纯逻辑测试 ──────────────────────────────────────────
import assert from 'node:assert/strict'
import {
  GENERATION_SYSTEM_PROMPT,
  buildGenerationPrompt,
  checkDossierQuotes,
  mergeDossiers,
  normalizeDossier,
  packSections,
  parseJsonObject,
  slugify,
} from './lib/lore-pipeline.mjs'

let passed = 0
function test(name, fn) {
  try {
    fn()
    passed += 1
    console.log('  ok  ' + name)
  } catch (error) {
    console.error('  FAIL ' + name)
    throw error
  }
}

const sourceIndex = {
  'basiclore/test#0': {
    pageKey: 'basiclore/test',
    pageTitle: '测试页',
    sectionTitle: '测试节',
    content: '法涅斯与一位影子造出了人。天空是虚假的，星空是一层帷幕。三月女神留下了苍白的尸身。',
  },
}

test('slugify 生成稳定 kebab id', () => {
  assert.equal(slugify('Three Moons'), 'three-moons')
  assert.equal(slugify('三月'), 'item')
  assert.equal(slugify('', 'dossier-2'), 'dossier-2')
})

test('normalizeDossier 补全来源并强制 draft', () => {
  const dossier = normalizeDossier({
    id: 'test-dossier',
    title: '测试条目',
    category: 'not-a-category',
    status: 'reviewed',
    summary: '这是一段足够长的测试概述。',
    claims: [{
      id: 'test-claim',
      text: '法涅斯造人。',
      quote: '法涅斯与一位影子造出了人。',
      confidence: 'stated',
      source: { sectionKey: 'basiclore/test#0' },
    }],
  }, sourceIndex)
  assert.equal(dossier.category, 'concepts')
  assert.equal(dossier.status, 'draft')
  assert.equal(dossier.claims[0].source.pageTitle, '测试页')
  assert.equal(dossier.claims[0].source.sectionTitle, '测试节')
})

test('normalizeDossier 丢弃无来源 / 无引文的 claim', () => {
  const dossier = normalizeDossier({
    id: 'test-dossier',
    title: '测试条目',
    summary: '这是一段足够长的测试概述。',
    claims: [
      { text: '没有来源', quote: '法涅斯', confidence: 'stated', source: { sectionKey: 'missing' } },
      { text: '没有引文', quote: '', confidence: 'stated', source: { sectionKey: 'basiclore/test#0' } },
    ],
  }, sourceIndex)
  assert.equal(dossier, null)
})

test('normalizeDossier 非法置信度降级为 inferred', () => {
  const dossier = normalizeDossier({
    id: 'test-dossier',
    title: '测试条目',
    summary: '这是一段足够长的测试概述。',
    claims: [{
      id: 'c1', text: '法涅斯造人。', quote: '法涅斯与一位影子造出了人。',
      confidence: 'certain', source: { sectionKey: 'basiclore/test#0' },
    }],
  }, sourceIndex)
  assert.equal(dossier.claims[0].confidence, 'inferred')
})

test('parseJsonObject 容忍围栏、前后解释与尾逗号', () => {
  const parsed = parseJsonObject('说明\n```json\n{"dossiers":[{"id":"a",},]}\n```\n结束')
  assert.deepEqual(parsed, { dossiers: [{ id: 'a' }] })
})

test('parseJsonObject 对非 JSON 返回 null', () => {
  assert.equal(parseJsonObject('抱歉，我不能这样做。'), null)
})

test('checkDossierQuotes 精确匹配通过、改写失败', () => {
  const ok = normalizeDossier({
    id: 'ok', title: 'OK', summary: '这是一段足够长的测试概述。',
    claims: [{ id: 'c1', text: '法涅斯造人。', quote: '法涅斯与一位影子造出了人。', confidence: 'stated', source: { sectionKey: 'basiclore/test#0' } }],
  }, sourceIndex)
  assert.deepEqual(checkDossierQuotes([ok], sourceIndex), [])
  ok.claims[0].quote = '法涅斯独自造出了人。'
  const fails = checkDossierQuotes([ok], sourceIndex)
  assert.equal(fails.length, 1)
  assert.match(fails[0].reason, /未在来源中找到/)
})

test('mergeDossiers 同 id 保留已有条目、清理无效 related', () => {
  const existing = [{ id: 'keep', title: '旧', claims: [], related: [] }]
  const generated = [
    { id: 'keep', title: '新', claims: [], related: [] },
    { id: 'new', title: '新条目', claims: [], related: ['keep', 'missing', 'new'] },
  ]
  const { merged, added, skipped } = mergeDossiers(existing, generated)
  assert.equal(merged.find(item => item.id === 'keep').title, '旧')
  assert.deepEqual(merged.find(item => item.id === 'new').related, ['keep'])
  assert.deepEqual(added.map(item => item.id), ['new'])
  assert.deepEqual(skipped, ['keep'])
})

test('packSections 按字符装箱，不拆单节', () => {
  const sections = [
    { content: 'a'.repeat(60) },
    { content: 'b'.repeat(60) },
    { content: 'c'.repeat(60) },
  ]
  const chunks = packSections(sections, 100)
  assert.equal(chunks.length, 3)
  assert.equal(chunks[0].sections.length, 1)
})

test('buildGenerationPrompt 包含 sectionKey 与逐字引文规则', () => {
  const prompt = buildGenerationPrompt({
    pageTitle: '测试页',
    pageKey: 'basiclore/test',
    sections: [{ sectionKey: 'basiclore/test#0', title: '测试节', content: sourceIndex['basiclore/test#0'].content }],
  })
  assert.match(prompt.system, /逐字复制/)
  assert.match(prompt.system, /status 一律写 "draft"/)
  assert.match(prompt.user, /sectionKey: basiclore\/test#0/)
  assert.equal(GENERATION_SYSTEM_PROMPT, prompt.system)
})

console.log(`\n认知层管线测试：${passed} 项通过`)
