// 幽境危战抗性数据：旧附注解析 / 存储格式 / 展示摘要 的回归测试
// 运行：node scripts/test-perilous-resist.mjs
//
// 覆盖两条真实踩坑路径：
//   1) 历史数据把抗性写在怪物名称的下划线附注里，迁移必须完整抽出来且不破坏名称
//   2) "没录抗性" 与 "抗性就是默认 10%" 是两件事，不能在往返里被压成同一个值
import assert from 'node:assert/strict'
import {
  parseResistances, serializeResistances, hasResistances, emptyResistances,
  resistValue, isOverridden, formatResistValue, resistSegments, summarizeResistances,
  parseLegacyResistNote, extractLegacyResistNotes, pickLegacySpec,
  DEFAULT_RESIST, IMMUNE_VALUE, ALL_RESIST_KEYS,
} from '../src/utils/perilousResist.js'

let passed = 0
function check(name, fn) {
  fn()
  passed++
  console.log(`  ✓ ${name}`)
}

console.log('perilousResist:')

// ── 存储格式往返 ──
check('空值解析为 null（"没录"不等于"默认值"）', () => {
  assert.equal(parseResistances(''), null)
  assert.equal(parseResistances(null), null)
  assert.equal(parseResistances(undefined), null)
  assert.equal(parseResistances('  '), null)
  assert.equal(parseResistances('{bad json'), null)
  assert.equal(hasResistances(null), false)
})

check('显式 {base:10} 解析后仍然存在（录过默认值也要留下）', () => {
  const spec = parseResistances('{"base":10}')
  assert.deepEqual(spec, { base: 10, overrides: {} })
  assert.equal(hasResistances(spec), true)
  assert.equal(serializeResistances(spec), '{"base":10}')
  assert.equal(summarizeResistances(spec), '10%')
})

check('与基准相同的覆盖值会被折叠掉', () => {
  const spec = parseResistances(JSON.stringify({ base: 10, 1: 10, 2: 50 }))
  assert.deepEqual(spec, { base: 10, overrides: { 2: 50 } })
})

check('序列化顺序稳定（base 在前，其余按元素顺序）', () => {
  const a = serializeResistances({ base: 10, overrides: { phys: -20, 6: 70 } })
  const b = serializeResistances({ base: 10, overrides: { 6: 70, phys: -20 } })
  assert.equal(a, b)
  assert.deepEqual(JSON.parse(a), { base: 10, 6: 70, phys: -20 })
})

check('取值为空时回落到默认抗性', () => {
  assert.equal(resistValue(null, '1'), DEFAULT_RESIST)
  assert.equal(resistValue(emptyResistances(), 'phys'), DEFAULT_RESIST)
  assert.equal(resistValue({ base: 10, overrides: { 1: 60 } }, '1'), 60)
  assert.equal(resistValue({ base: 10, overrides: { 1: 60 } }, '2'), 10)
  assert.equal(isOverridden({ base: 10, overrides: { 1: 60 } }, '1'), true)
  assert.equal(isOverridden({ base: 10, overrides: { 1: 60 } }, '2'), false)
})

check('免疫显示为「免疫」而不是 100%', () => {
  assert.equal(formatResistValue(IMMUNE_VALUE), '免疫')
  assert.equal(formatResistValue(70), '70%')
  assert.equal(formatResistValue(-20), '-20%')
})

// ── 展示摘要 ──
check('全场同值只给一条', () => {
  assert.equal(summarizeResistances({ base: 90, overrides: {} }), '90%')
  assert.deepEqual(resistSegments({ base: 90, overrides: {} }).map(s => s.all), [true])
})

check('逐项覆盖 + 其他', () => {
  assert.equal(summarizeResistances({ base: 10, overrides: { 6: 70 } }), '冰70% 其他10%')
  assert.equal(summarizeResistances({ base: 10, overrides: { 3: 50, 4: 50 } }), '风50% 雷50% 其他10%')
  assert.equal(summarizeResistances({ base: 10, overrides: { phys: -20, 6: 70 } }), '冰70% 物理-20% 其他10%')
})

check('8 种全被覆盖时不再出现「其他」', () => {
  const spec = { base: 10, overrides: Object.fromEntries(ALL_RESIST_KEYS.map(k => [k, 0])) }
  assert.equal(summarizeResistances(spec).includes('其他'), false)
  assert.equal(resistSegments(spec).length, 8)
})

check('未录入时没有任何片段', () => {
  assert.deepEqual(resistSegments(null), [])
  assert.equal(summarizeResistances(null), '')
})

// ── 旧附注解析（真实数据里出现过的全部写法）──
const LEGACY = [
  ['抗性 10%', { base: 10, overrides: {} }],
  ['抗性 90%', { base: 90, overrides: {} }],
  ['抗性\n{2} 免疫\n其他 10%', { base: 10, overrides: { 2: 100 } }],
  ['抗性\n{1} 60%\n其他 10%', { base: 10, overrides: { 1: 60 } }],
  ['抗性\n{6} 70%\n其他 10%', { base: 10, overrides: { 6: 70 } }],
  ['抗性\n{7} 70%\n其他 10%', { base: 10, overrides: { 7: 70 } }],
  ['抗性\n{5} 135%\n其他 10%', { base: 10, overrides: { 5: 135 } }],
  ['抗性\n{3} 50%\n{4} 50%\n其他 10%', { base: 10, overrides: { 3: 50, 4: 50 } }],
  ['抗性\n物理 -20%\n其他 10%', { base: 10, overrides: { phys: -20 } }],
  ['抗性\n物理 50%\n其他 10%', { base: 10, overrides: { phys: 50 } }],
  ['抗性\n物理 70%\n其他 10%', { base: 10, overrides: { phys: 70 } }],
  ['抗性\n物理 -20%\n{6} 70%\n其他 10%', { base: 10, overrides: { 6: 70, phys: -20 } }],
  ['抗性\n{3} 50%\n物理 -20%\n其他 10%', { base: 10, overrides: { 3: 50, phys: -20 } }],
]
for (const [body, want] of LEGACY) {
  check(`旧附注解析：${JSON.stringify(body)}`, () => {
    assert.deepEqual(parseLegacyResistNote(body), want)
  })
}

check('非抗性附注返回 null（迁移时不能误删）', () => {
  assert.equal(parseLegacyResistNote('这只是一段说明'), null)
  assert.equal(parseLegacyResistNote(''), null)
  assert.equal(parseLegacyResistNote(null), null)
})

// ── 抽离附注 ──
check('抽掉附注、保留名称与其它标记', () => {
  const r = extractLegacyResistNotes('[note="抗性 10%"]开眼者·蔑视[/note]')
  assert.equal(r.text, '开眼者·蔑视')
  assert.deepEqual(r.specs, [{ base: 10, overrides: {} }])
})

check('颜色/粗体包裹的附注只脱掉附注本身', () => {
  const r = extractLegacyResistNotes('[color=#ef4444][b][note="抗性\n{6} 70%\n其他 10%"]历经百战的凛狼·极寒冰魄[/note][/b][/color]')
  assert.equal(r.text, '[color=#ef4444][b]历经百战的凛狼·极寒冰魄[/b][/color]')
  assert.deepEqual(r.specs, [{ base: 10, overrides: { 6: 70 } }])
})

check('非抗性附注原样保留', () => {
  const src = '[note="别的说明"]名字[/note]'
  const r = extractLegacyResistNotes(src)
  assert.equal(r.text, src)
  assert.deepEqual(r.specs, [])
})

check('正文里混着抗性附注与非抗性附注时只动前者', () => {
  const src = '前缀[note="抗性 10%"]名字[/note]中缀[note="机制说明"]尾[/note]'
  const r = extractLegacyResistNotes(src)
  assert.equal(r.text, '前缀名字中缀[note="机制说明"]尾[/note]')
  assert.equal(r.specs.length, 1)
})

check('名称里带换行也能抽干净', () => {
  const r = extractLegacyResistNotes('[note="抗性 10%"]深邃摹结株·诡速\n[/note]')
  assert.equal(r.text, '深邃摹结株·诡速\n')
})

check('无 note 的文本原样返回', () => {
  assert.deepEqual(extractLegacyResistNotes('普通名称'), { text: '普通名称', specs: [] })
  assert.deepEqual(extractLegacyResistNotes(''), { text: '', specs: [] })
})

check('pickLegacySpec 从多个字段里取第一条', () => {
  assert.deepEqual(pickLegacySpec([null, '名字', '[note="抗性 90%"]x[/note]']), { base: 90, overrides: {} })
  assert.equal(pickLegacySpec(['名字', null]), null)
})

// ── 迁移后的展示必须与旧附注语义一致 ──
check('14 种旧写法迁移后摘要都能说清抗性', () => {
  for (const [body] of LEGACY) {
    const spec = parseLegacyResistNote(body)
    const back = parseResistances(serializeResistances(spec))
    assert.deepEqual(back, spec, `往返丢失：${body}`)
    assert.ok(summarizeResistances(back).length > 0, `摘要为空：${body}`)
  }
})

console.log(`\n${passed} passed`)
