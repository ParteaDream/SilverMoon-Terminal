// 游逸奇缘关系抽取的纯逻辑测试。
// 运行：node scripts/test-character-relations.mjs
import assert from 'node:assert/strict'
import {
  extractAboutTarget,
  resolveCharacterName,
  classifyRelation,
  buildCharacterRelationGraph,
  getCharacterRelations,
  relationTypeOf,
  DEFAULT_RELATION_TYPE,
} from '../src/utils/characterRelations.mjs'

// 1. 标题对象抽取：省略号（含 NFKC 后的 ASCII ...）、引号、· 注释、自己后缀
assert.equal(extractAboutTarget('关于托马…'), '托马')
assert.equal(extractAboutTarget('关于「公子」…'), '公子')
assert.equal(extractAboutTarget('关于雷电将军·猜测'), '雷电将军')
assert.equal(extractAboutTarget('关于纳西妲自己…'), '纳西妲')
assert.equal(extractAboutTarget('关于神里绫华...'), '神里绫华')
assert.equal(extractAboutTarget('关于我们…'), '我们')
assert.equal(extractAboutTarget('不是关于标题'), '')

// 2. 别名与噪声过滤
const known = new Set(['纳西妲', '达达利亚', '钟离', '雷电将军'])
assert.equal(resolveCharacterName('公子', known), '达达利亚')
assert.equal(resolveCharacterName('小吉祥草王', known), '纳西妲')
assert.equal(resolveCharacterName('摩拉克斯', known), '钟离')
assert.equal(resolveCharacterName('我们', known), '')
assert.equal(resolveCharacterName('神之眼', known), '')
assert.equal(resolveCharacterName('不存在的角色', known), '')

// 3. 关键词分类与回落
assert.equal(classifyRelation([{ title: '关于甲', content: '她是我的好朋友' }]).key, 'friend')
assert.equal(classifyRelation([{ title: '关于甲', content: '今天天气不错' }]).key, DEFAULT_RELATION_TYPE.key)
// 单个「父亲 / 老师」常是第三方叙述，不能直接判成两人关系
assert.equal(classifyRelation([{ title: '关于甲', content: '父亲跟着他一起出门了' }]).key, DEFAULT_RELATION_TYPE.key)
assert.equal(classifyRelation([{ title: '关于甲', content: '父亲和母亲都很好' }]).key, 'family')
assert.equal(classifyRelation([{ title: '关于甲', content: '提纳里是我的老师' }]).key, DEFAULT_RELATION_TYPE.key)
assert.equal(classifyRelation([{ title: '关于甲', content: '老师也是我的师父' }]).key, 'mentor')
assert.equal(relationTypeOf('friend').label, '挚友')
assert.equal(relationTypeOf('unknown').key, 'mention')

// 4. 图构建：双向合并、重复语音 occurrence、孤立节点、关系类型
const characters = [
  { id: 1, name_zh: '甲', element: '火', element_color: '#ef4444' },
  { id: 2, name_zh: '乙', element: '水', element_color: '#3b82f6' },
  { id: 3, name_zh: '丙', element: '风', element_color: '#22d3ee' },
  { id: 4, name_zh: '丁', element: '岩', element_color: '#eab308' },
]
const voices = [
  { id: 10, character_id: 1, title: '关于乙…', content: '今天天气不错', sort_order: 1 },
  { id: 11, character_id: 1, title: '关于乙…', content: '改天再聊', sort_order: 2 },
  { id: 12, character_id: 2, title: '关于甲…', content: '今天天气不错', sort_order: 1 },
  { id: 13, character_id: 1, title: '关于丙…', content: '她是我的好朋友', sort_order: 3 },
  { id: 14, character_id: 3, title: '关于我们…', content: '不算关系', sort_order: 1 },
]
const graph = buildCharacterRelationGraph({ characters, voices })

assert.equal(graph.nodes.length, 4)
assert.equal(graph.edges.length, 2)
assert.equal(graph.stats.edges, 2)
assert.equal(graph.stats.mutualEdges, 1)
assert.equal(graph.stats.voices, 4)
assert.equal(graph.stats.isolated, 1)

const mutualEdge = graph.edges.find(edge => edge.mutual)
assert.ok(mutualEdge)
assert.equal(mutualEdge.a, 1)
assert.equal(mutualEdge.b, 2)
assert.equal(mutualEdge.voiceCount, 3)
assert.deepEqual(mutualEdge.sides[1].map(voice => voice.occurrence), [0, 1])
assert.equal(mutualEdge.sides[2][0].targetName, '甲')

const friendEdge = graph.edges.find(edge => !edge.mutual)
assert.equal(friendEdge.relationType, 'friend')
assert.equal(friendEdge.relationTypes[0].key, 'friend')

const relationsOfA = getCharacterRelations(graph, 1)
assert.equal(relationsOfA.length, 2)
assert.equal(relationsOfA[0].edge.mutual, true)
assert.equal(relationsOfA[0].other.name, '乙')

console.log('character relations: all assertions passed')
