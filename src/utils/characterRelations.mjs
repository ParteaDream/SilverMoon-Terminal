// 游逸奇缘：从角色语音的「关于 XXX」标题里抽出角色关系。
// 纯逻辑，不依赖 React / Electron；主界面与测试脚本共用。
//
// 口径：
// - 只认「关于…」标题，标题里的对象必须能落到本地角色表（含别名）。
// - 关系是双向合并的：A 关于 B、B 关于 A 会合成同一条边，两侧语音都保留。
// - 关系类型由标题 + 正文关键词推断，只作为「快速概览」的线索，
//   详情面板始终展示原文，不把推断写成设定。

import { normalizeVoiceTitle } from './voiceAudio.mjs'

export const RELATION_TYPES = [
  // 家人 / 师承最容易把「父亲跟着他出门」「提纳里是我的老师」这类
  // 第三方叙述误判成两人关系，所以要求至少两个关键词命中（或标题命中一次）。
  { key: 'family', label: '家人', color: '#f472b6', priority: 90, minScore: 2.4, keywords: ['父亲', '母亲', '家人', '亲人', '祖父', '祖母', '外公', '外婆', '儿子', '女儿', '血亲', '养育', '收养', '义父', '义母', '养父', '养母'] },
  { key: 'mentor', label: '师承', color: '#fbbf24', priority: 80, minScore: 2.4, keywords: ['师父', '师傅', '老师', '导师', '弟子', '徒弟', '教导', '传授', '授业', '学徒', '门下'] },
  { key: 'friend', label: '挚友', color: '#34d399', priority: 70, minScore: 1.8, keywords: ['朋友', '挚友', '好友', '好朋友', '伙伴', '同伴', '青梅竹马', '交情', '友情', '知己'] },
  { key: 'rival', label: '对手', color: '#f87171', priority: 60, minScore: 2, keywords: ['对手', '敌人', '宿敌', '决斗', '较量', '死对头', '劲敌'] },
  { key: 'contract', label: '契约', color: '#facc15', priority: 50, minScore: 2.2, keywords: ['契约', '交易', '雇佣', '委托', '债务', '报酬', '买卖', '生意', '合作'] },
  { key: 'admire', label: '敬慕', color: '#c084fc', priority: 40, minScore: 1.8, keywords: ['崇拜', '敬仰', '憧憬', '仰慕', '偶像', '榜样', '佩服', '尊敬', '仰仗'] },
  { key: 'complex', label: '故人', color: '#94a3b8', priority: 30, minScore: 2.5, keywords: ['背叛', '遗憾', '愧疚', '仇恨', '误会', '重逢', '故人', '旧识'] },
  { key: 'colleague', label: '同僚', color: '#60a5fa', priority: 20, minScore: 3, keywords: ['同事', '同僚', '上司', '下属', '部下', '骑士团', '西风骑士', '奉行', '社奉行', '教令院', '商会', '船队', '剧团', '小队'] },
]

export const RELATION_TYPE_MAP = Object.fromEntries(RELATION_TYPES.map(t => [t.key, t]))
export const DEFAULT_RELATION_TYPE = { key: 'mention', label: '提及', color: '#64748b', priority: 0 }

/** 语音标题里的常用称呼 → 本地角色名。只收能确定指向的别名。 */
export const CHARACTER_ALIASES = {
  小吉祥草王: '纳西妲',
  小草神: '纳西妲',
  草神: '纳西妲',
  草之王: '纳西妲',
  布耶尔: '纳西妲',
  公子: '达达利亚',
  摩拉克斯: '钟离',
  岩王帝君: '钟离',
  岩王爷: '钟离',
  岩神: '钟离',
  散兵: '流浪者',
  雷电国崩: '流浪者',
  国崩: '流浪者',
  巴尔: '雷电将军',
  巴尔泽布: '雷电将军',
  雷神: '雷电将军',
  将军: '雷电将军',
  风之神: '温迪',
  风神: '温迪',
  巴巴托斯: '温迪',
  白马仙人: '闲云',
  留云借风真君: '闲云',
  仆人: '阿蕾奇诺',
  少女: '哥伦比娅',
  神子: '八重神子',
  心海: '珊瑚宫心海',
  绫华: '神里绫华',
  绫人: '神里绫人',
  万叶: '枫原万叶',
  一斗: '荒泷一斗',
  水神: '芙宁娜',
  火神: '玛薇卡',
}

const TITLE_PREFIX = /^关于\s*/u
const TITLE_CUT = /[…·:：—–（(]|\.{2,}/u
const EDGE_QUOTES = /^[「『【[]+|[」』】\]]+$/gu
const SELF_SUFFIX = /自己$/u
const POSSESSIVE_SUFFIX = /的$/u

/**
 * 从「关于…」标题里抽出对象名（未做角色表校验）。
 * 处理：关于托马… / 关于「公子」… / 关于雷电将军·猜测 / 关于纳西妲自己…
 */
export function extractAboutTarget(title) {
  const raw = String(title ?? '').normalize('NFKC').trim()
  if (!TITLE_PREFIX.test(raw)) return ''
  let rest = raw.replace(TITLE_PREFIX, '').split(TITLE_CUT)[0].trim()
  rest = rest.replace(EDGE_QUOTES, '').trim()
  rest = rest.replace(SELF_SUFFIX, '').replace(POSSESSIVE_SUFFIX, '').trim()
  rest = rest.replace(EDGE_QUOTES, '').trim()
  return rest
}

/** 把标题对象解析成角色表里的名字；不是可收录角色时返回空字符串。 */
export function resolveCharacterName(rawTarget, knownNames) {
  const target = String(rawTarget ?? '').normalize('NFKC').trim()
  if (!target || target === '我们' || target === '自己' || target === '神之眼') return ''
  const names = knownNames instanceof Set ? knownNames : new Set(knownNames || [])
  const candidates = [
    target,
    target.replace(SELF_SUFFIX, ''),
    CHARACTER_ALIASES[target],
    CHARACTER_ALIASES[target.replace(SELF_SUFFIX, '')],
  ].filter(Boolean)
  for (const candidate of candidates) {
    if (names.has(candidate)) return candidate
  }
  return ''
}

function countOccurrences(text, keyword) {
  if (!text || !keyword) return 0
  let count = 0
  let from = 0
  while (count < 4) {
    const idx = text.indexOf(keyword, from)
    if (idx === -1) break
    count += 1
    from = idx + keyword.length
  }
  return count
}

/**
 * 按标题 + 正文关键词给一组语音打分，返回主类型与全部候选类型。
 * 没有明显线索时回落到「提及」。
 */
export function classifyRelation(voices = []) {
  const list = Array.isArray(voices) ? voices : []
  const scores = []
  for (const type of RELATION_TYPES) {
    let score = 0
    const matched = []
    for (const keyword of type.keywords) {
      let hit = 0
      for (const voice of list) {
        hit += countOccurrences(voice?.title, keyword) * 2
        hit += countOccurrences(voice?.content, keyword)
        if (hit > 8) break
      }
      if (hit > 0) {
        score += type.priority / 100 + Math.min(hit, 6)
        matched.push(keyword)
      }
    }
    if (score > 0) scores.push({ ...type, score, matched })
  }
  if (!scores.length) return { ...DEFAULT_RELATION_TYPE, scores: [] }
  const valid = scores.filter(item => item.score >= (item.minScore || 1.5))
  if (!valid.length) return { ...DEFAULT_RELATION_TYPE, scores }
  valid.sort((a, b) => b.score - a.score || b.priority - a.priority)
  const top = valid[0]
  const types = valid.filter(item => item.score >= Math.max(1.5, top.score * 0.55)).slice(0, 3)
  return {
    ...top,
    types: types.map(({ key, label, color }) => ({ key, label, color })),
    scores: scores.map(({ key, score, matched }) => ({ key, score, matched })),
  }
}

function edgeKey(a, b) {
  return a < b ? `${a}|${b}` : `${b}|${a}`
}

/**
 * 构建角色关系图。
 * @param {{characters: Array, voices: Array}} input
 * @returns {{nodes: Array, edges: Array, stats: object}}
 */
export function buildCharacterRelationGraph({ characters = [], voices = [] } = {}) {
  const charList = (Array.isArray(characters) ? characters : [])
    .filter(c => c && c.id != null && c.name_zh)
    .map(c => ({
      ...c,
      id: Number(c.id),
      name: c.name_zh,
    }))
  const byName = new Map(charList.map(c => [c.name, c]))
  const byId = new Map(charList.map(c => [c.id, c]))
  const knownNames = new Set(byName.keys())

  // 统一按 sort_order / id 排序，保证同标题 occurrence 与角色详情一致
  const voiceList = (Array.isArray(voices) ? voices : [])
    .filter(v => v && v.character_id != null)
    .slice()
    .sort((a, b) => (Number(a.sort_order) || 0) - (Number(b.sort_order) || 0) || (Number(a.id) || 0) - (Number(b.id) || 0))

  const occurrenceMap = new Map()
  const edgeMap = new Map()
  let matchedVoices = 0

  for (const voice of voiceList) {
    const speaker = byId.get(Number(voice.character_id))
    if (!speaker) continue
    const targetName = resolveCharacterName(extractAboutTarget(voice.title), knownNames)
    if (!targetName) continue
    const target = byName.get(targetName)
    if (!target || target.id === speaker.id) continue

    const titleKey = normalizeVoiceTitle(voice.title)
    const occKey = `${speaker.id}|${titleKey}`
    const occurrence = occurrenceMap.get(occKey) || 0
    occurrenceMap.set(occKey, occurrence + 1)

    const key = edgeKey(speaker.id, target.id)
    let edge = edgeMap.get(key)
    if (!edge) {
      edge = {
        id: key,
        a: Math.min(speaker.id, target.id),
        b: Math.max(speaker.id, target.id),
        sides: {},
        voices: [],
      }
      edgeMap.set(key, edge)
    }
    const entry = {
      ...voice,
      id: Number(voice.id),
      character_id: speaker.id,
      speakerName: speaker.name,
      targetId: target.id,
      targetName: target.name,
      occurrence,
    }
    if (!edge.sides[speaker.id]) edge.sides[speaker.id] = []
    edge.sides[speaker.id].push(entry)
    edge.voices.push(entry)
    matchedVoices += 1
  }

  const edges = [...edgeMap.values()].map(edge => {
    const relation = classifyRelation(edge.voices)
    const sideIds = Object.keys(edge.sides).map(Number)
    return {
      ...edge,
      sideIds,
      mutual: sideIds.length > 1,
      voiceCount: edge.voices.length,
      relationType: relation.key,
      relationLabel: relation.label,
      relationColor: relation.color,
      relationTypes: relation.types || [{ key: relation.key, label: relation.label, color: relation.color }],
    }
  })

  const degree = new Map()
  const voiceCount = new Map()
  const mutualCount = new Map()
  for (const edge of edges) {
    for (const id of [edge.a, edge.b]) {
      degree.set(id, (degree.get(id) || 0) + 1)
      voiceCount.set(id, (voiceCount.get(id) || 0) + (edge.sides[id]?.length || 0))
      if (edge.mutual) mutualCount.set(id, (mutualCount.get(id) || 0) + 1)
    }
  }

  const nodes = charList.map(c => ({
    ...c,
    degree: degree.get(c.id) || 0,
    voiceCount: voiceCount.get(c.id) || 0,
    mutualCount: mutualCount.get(c.id) || 0,
  }))

  const typeCounts = {}
  let mutualEdges = 0
  for (const edge of edges) {
    if (edge.mutual) mutualEdges += 1
    typeCounts[edge.relationType] = (typeCounts[edge.relationType] || 0) + 1
  }

  return {
    nodes,
    edges,
    stats: {
      characters: nodes.length,
      edges: edges.length,
      mutualEdges,
      voices: matchedVoices,
      isolated: nodes.filter(n => n.degree === 0).length,
      types: typeCounts,
    },
  }
}

export function relationTypeOf(key) {
  return RELATION_TYPE_MAP[key] || DEFAULT_RELATION_TYPE
}

/** 取某个角色相邻的关系，双向合并，按双向优先、语音数降序。 */
export function getCharacterRelations(graph, characterId) {
  const id = Number(characterId)
  return (graph?.edges || [])
    .filter(edge => edge.a === id || edge.b === id)
    .map(edge => {
      const otherId = edge.a === id ? edge.b : edge.a
      const other = graph.nodes.find(node => node.id === otherId)
      return { edge, other }
    })
    .filter(item => item.other)
    .sort((x, y) => Number(y.edge.mutual) - Number(x.edge.mutual) || y.edge.voiceCount - x.edge.voiceCount || x.other.name.localeCompare(y.other.name, 'zh-Hans-CN'))
}
