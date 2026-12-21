// ═════════════════════════════════════════════════════════════════
// loreIndex.mjs — 「认知层」：世界观 / 考据 / 剧情主张的证据化索引
//
// 这一层不是摘要，而是「主张 + 原文引文 + 来源 + 置信度」：
//   · 每条主张必须能指回一段原文（引文校验见 matchLoreQuote）；
//   · 不确定/冲突必须显式标出，禁止把「疑似」升级成「确定」；
//   · AI 先读骨架，再用 search/read 工具按需展开，避免一次性塞满上下文。
//
// 纯逻辑，不依赖 React / Electron，Node 单测可直接 import。
// ═════════════════════════════════════════════════════════════════

/** 条目分类：用于界面筛选与提示词中的索引分组 */
export const LORE_CATEGORY_META = [
  { key: 'cosmology', label: '世界底层', desc: '创世、三界、天理、元素与星空' },
  { key: 'history', label: '历史事件', desc: '葬火之战、魔神战争、坎瑞亚灾变等' },
  { key: 'nations', label: '国家与文明', desc: '七国、坎瑞亚、天空岛与远海' },
  { key: 'factions', label: '组织与势力', desc: '愚人众、深渊教团、魔女会等' },
  { key: 'characters', label: '人物', desc: '关键人物的身份、立场与已知经历' },
  { key: 'concepts', label: '概念与装置', desc: '神之心、神之眼、地脉、世界树等' },
]

export const LORE_CATEGORY_KEYS = LORE_CATEGORY_META.map(item => item.key)

/**
 * 置信度：从强到弱。界面与提示词共用同一套标签，
 * 避免出现「原文直述」被模型当成「推测」、或反过来把推测写成结论。
 */
export const LORE_CONFIDENCE_META = {
  stated: {
    label: '原文直述',
    short: '直述',
    tone: 'emerald',
    hint: '来源文本直接这样写，未加入推断。',
    rank: 5,
  },
  corroborated: {
    label: '多源一致',
    short: '多源',
    tone: 'cyan',
    hint: '两处及以上独立文本互相印证，但未必有单句直述。',
    rank: 4,
  },
  inferred: {
    label: '合理推断',
    short: '推断',
    tone: 'amber',
    hint: '由多条原文推出，原文没有直接下这个结论；引用时必须说明是推断。',
    rank: 3,
  },
  speculative: {
    label: '原文存疑',
    short: '存疑',
    tone: 'violet',
    hint: '来源本身使用「疑似 / 可能 / 推测 / 待发现」等措辞，不能当作定论。',
    rank: 2,
  },
  contested: {
    label: '文本冲突',
    short: '冲突',
    tone: 'rose',
    hint: '不同来源说法不一致，应并列呈现，不要替文本选边。',
    rank: 1,
  },
}

export const LORE_CONFIDENCE_KEYS = Object.keys(LORE_CONFIDENCE_META)

export const LORE_STATUS_META = {
  reviewed: { label: '已复核', tone: 'emerald' },
  draft: { label: '草稿', tone: 'amber' },
}

export const LORE_TOOL_NAMES = {
  search: 'search_lore_index',
  read: 'read_lore_dossier',
}

/** 认知层可以同时吃「日月全事」的整理文本和「旅记」的任务一手台词。 */
export const LORE_SOURCE_META = {
  wisehall: { label: '日月全事', short: '日月' },
  quest: { label: '旅记', short: '旅记' },
}

/** 兼容旧数据：没有 kind 且没有 stepKey/questId 的条目一律视为日月全事。 */
export function loreSourceKind(source) {
  if (!source || typeof source !== 'object') return 'wisehall'
  if (source.kind === 'quest' || source.stepKey || source.questId) return 'quest'
  return 'wisehall'
}

/** 引文校验 / 去重用的稳定来源 key：日月全事用 sectionKey，旅记用 stepKey。 */
export function loreSourceKey(source) {
  if (!source || typeof source !== 'object') return ''
  return loreSourceKind(source) === 'quest'
    ? String(source.stepKey || '')
    : String(source.sectionKey || '')
}

export function lorePerspectiveLabel(value) {
  return {
    dialogue: '角色台词',
    narration: '旁白',
    description: '任务描述',
    options: '旅行者选项',
  }[value] || ''
}

// ── 条目排序：旅记按「章节 → 任务 → 步骤」走，日月全事保留原顺序 ──
// 注意：chapterId 是旅记目录里的章节 id（例如 1001、1303），不是数组下标。
// 用 id 而不是标题排序，才能在章节标题改动后仍保持稳定。

function firstQuestSource(dossier) {
  for (const claim of dossier?.claims || []) {
    if (loreSourceKind(claim.source) === 'quest') return claim.source
  }
  return null
}

function stepIndexOf(source) {
  const step = Number(String(source?.stepKey || '').split(':')[2])
  return Number.isFinite(step) ? step : 0
}

/**
 * 认知层目录排序：
 * - 旅记在前，按章节 id / 任务 id / 步骤序号升序，和「旅记」目录的章节顺序一致；
 * - 日月全事在后，保留 dossiers.json 里的手工顺序，不被字母序打乱；
 * - 同一章节内的多个条目（事件 / 人物立场）再按标题兜底，保证结果稳定。
 */
export function compareLoreDossiers(a, b) {
  const aq = firstQuestSource(a)
  const bq = firstQuestSource(b)
  if (aq && !bq) return -1
  if (!aq && bq) return 1
  if (!aq && !bq) return 0
  return (Number(aq.chapterId) || 0) - (Number(bq.chapterId) || 0)
    || (Number(aq.questId) || 0) - (Number(bq.questId) || 0)
    || stepIndexOf(aq) - stepIndexOf(bq)
    || String(a?.title || '').localeCompare(String(b?.title || ''), 'zh')
}

export function sortLoreDossiers(dossiers = []) {
  return [...(Array.isArray(dossiers) ? dossiers : [])].sort(compareLoreDossiers)
}

/** UI 与提示词共用的来源描述；不要在组件里各自拼字段。 */
export function describeLoreSource(source) {
  const kind = loreSourceKind(source)
  if (kind === 'quest') {
    return {
      kind,
      kindLabel: LORE_SOURCE_META.quest.label,
      kindShort: LORE_SOURCE_META.quest.short,
      chapterTitle: String(source.chapterTitle || ''),
      chapterNum: String(source.chapterNum || ''),
      questTitle: String(source.questTitle || ''),
      stepTitle: String(source.stepTitle || ''),
      speaker: String(source.speaker || ''),
      perspective: String(source.perspective || ''),
      key: String(source.stepKey || ''),
    }
  }
  return {
    kind,
    kindLabel: LORE_SOURCE_META.wisehall.label,
    kindShort: LORE_SOURCE_META.wisehall.short,
    pageTitle: String(source.pageTitle || ''),
    sectionTitle: String(source.sectionTitle || ''),
    key: String(source.sectionKey || ''),
  }
}

// ── 文本规范化与引文校验 ─────────────────────────────────────────

/**
 * 展示 / 比较用的基础规范化：统一换行、引号、破折号与空白。
 * 不做「删标点」这种过度宽松的处理，避免把不同句子误判成同一句。
 */
export function normalizeLoreText(value) {
  return String(value ?? '')
    .normalize('NFC')
    .replace(/\r\n?/g, '\n')
    .replace(/[\u200b-\u200d\ufeff]/g, '')
    .replace(/[“”„‟]/g, '"')
    .replace(/[‘’‚‛]/g, "'")
    .replace(/[—–]/g, '-')
    .replace(/[ \t\f\v\u00a0]+/g, ' ')
    .replace(/ *\n */g, '\n')
    .trim()
}

/** 引文匹配用：再去掉全部空白与 Markdown 强调标记 */
export function compactLoreText(value) {
  return normalizeLoreText(value)
    .replace(/\s+/g, '')
    .replace(/\*\*|__|`/g, '')
}

/** 引文允许用「… / ...」省略中间内容；返回按顺序匹配的片段 */
export function splitLoreQuote(quote) {
  return normalizeLoreText(quote)
    .split(/(?:…+|\.{3,})/)
    .map(compactLoreText)
    .filter(Boolean)
}

/**
 * 校验一条引文是否真的出自原文。
 * 片段必须按顺序出现（允许省略号跳过中间内容），且每段至少 2 个字，
 * 防止用「的」「是」这种超短片段蒙混过关。
 */
export function matchLoreQuote(sourceText, quote) {
  const parts = splitLoreQuote(quote)
  if (!parts.length) return { ok: false, reason: '引文为空', parts: 0 }
  if (parts.some(part => part.length < 2)) {
    return { ok: false, reason: '引文片段过短，无法确认出处', parts: parts.length }
  }
  const haystack = compactLoreText(sourceText)
  if (!haystack) return { ok: false, reason: '来源文本为空', parts: parts.length }
  let cursor = 0
  for (const part of parts) {
    const index = haystack.indexOf(part, cursor)
    if (index < 0) {
      return {
        ok: false,
        reason: `引文片段未在来源中找到：${part.slice(0, 24)}${part.length > 24 ? '…' : ''}`,
        parts: parts.length,
      }
    }
    cursor = index + part.length
  }
  return { ok: true, parts: parts.length }
}

// ── 主张审计：把「激进结论」在入库前挡住 ─────────────────────────

const HEDGE_WORDS = ['疑似', '可能', '或许', '也许', '推测', '推断', '大概', '尚不确定', '待发现', '未知', '存疑', '有说法', '被认为']
const ABSOLUTE_WORDS = ['必然', '一定', '唯一', '所有', '全部', '从未', '永远', '根本', '彻底', '完全', '绝对', '毫无疑问', '可以确定', '证明了', '就是因为']
const CAUSAL_WORDS = ['因此', '所以', '导致', '从而', '正因为', '由此可见', '说明', '意味着']
const NUMBER_RE = /\d+(?:\.\d+)?/g

export function hasLoreHedge(text) {
  const value = String(text ?? '')
  return HEDGE_WORDS.some(word => value.includes(word))
}

/**
 * 规则审计：只报「文本本身支持不了」的可疑点，不判断观点对错。
 * 生成管线用它筛掉把推测写成定论、或无据添加因果/数字的条目。
 */
export function auditLoreClaim(claim = {}) {
  const warnings = []
  const text = normalizeLoreText(claim.text)
  const quote = normalizeLoreText(claim.quote)
  const confidence = claim.confidence

  if (!text) warnings.push('主张为空')
  if (!quote) warnings.push('引文为空')
  if (text.length > 180) warnings.push(`主张过长（${text.length} 字），应拆成原子陈述`)
  if (quote.length < 8) warnings.push('引文过短，无法支撑主张')
  if (quote.length > 600) warnings.push('引文过长，建议只保留支撑该主张的句子')

  if (quote && text) {
    const quoteHedge = hasLoreHedge(quote)
    const textHedge = hasLoreHedge(text)
    if (quoteHedge && !textHedge) {
      warnings.push('引文含存疑措辞，主张却写成了确定表述')
    }
    if (confidence === 'speculative' && !textHedge && !quoteHedge) {
      warnings.push('标为「原文存疑」，但主张与引文都没有存疑措辞')
    }
    if (confidence === 'stated' && quoteHedge) {
      warnings.push('标为「原文直述」，但引文本身含存疑措辞')
    }

    for (const word of ABSOLUTE_WORDS) {
      if (text.includes(word) && !quote.includes(word)) {
        warnings.push(`主张使用了绝对化表述「${word}」，引文没有对应说法`)
      }
    }
    for (const word of CAUSAL_WORDS) {
      if (text.includes(word) && !quote.includes(word)) {
        warnings.push(`主张添加了因果/推论词「${word}」，引文没有对应表述`)
      }
    }
    const numbers = text.match(NUMBER_RE) || []
    for (const number of new Set(numbers)) {
      if (!quote.includes(number)) warnings.push(`主张中的数字「${number}」未出现在引文里`)
    }
    // 主张比引文长太多，通常意味着在引文之外补写了剧情/评价
    if (quote.length >= 8 && text.length > quote.length * 2 + 40) {
      warnings.push('主张明显长于引文，可能混入了引文之外的推断')
    }
  }
  return warnings
}

// ── 数据校验 ───────────────────────────────────────────────────

function isPlainObject(value) {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}

/**
 * @param {object} data { version, updatedAt, dossiers: [] }
 * @param {object} [options]
 * @param {boolean} [options.strict] 把审计警告也视为错误
 * @param {(sourceKey:string, quote:string)=>boolean} [options.checkQuote]
 *        可选：用真实来源文本校验引文（生成管线会传）
 */
export function validateLoreData(data, options = {}) {
  const errors = []
  const warnings = []
  const strict = !!options.strict
  const checkQuote = typeof options.checkQuote === 'function' ? options.checkQuote : null

  if (!isPlainObject(data)) {
    return { ok: false, errors: ['数据不是对象'], warnings, stats: emptyStats() }
  }
  if (!Array.isArray(data.dossiers) || data.dossiers.length === 0) {
    errors.push('dossiers 必须是非空数组')
  }
  const dossiers = Array.isArray(data.dossiers) ? data.dossiers : []
  const ids = new Set()
  const claimIds = new Set()
  let claimCount = 0
  const confidenceCount = Object.fromEntries(LORE_CONFIDENCE_KEYS.map(key => [key, 0]))

  for (const [index, dossier] of dossiers.entries()) {
    const at = `dossiers[${index}]`
    if (!isPlainObject(dossier)) { errors.push(`${at} 不是对象`); continue }
    const id = String(dossier.id || '')
    if (!/^[a-z0-9][a-z0-9-]{1,48}$/.test(id)) errors.push(`${at}.id 非法：${id || '(空)'}`)
    if (ids.has(id)) errors.push(`重复的条目 id：${id}`)
    ids.add(id)
    if (!String(dossier.title || '').trim()) errors.push(`${at}.title 为空`)
    if (!LORE_CATEGORY_KEYS.includes(dossier.category)) errors.push(`${at}.category 非法：${dossier.category}`)
    if (!LORE_STATUS_META[dossier.status]) errors.push(`${at}.status 非法：${dossier.status}`)
    if (!Array.isArray(dossier.aliases)) errors.push(`${at}.aliases 必须是数组`)
    if (!Array.isArray(dossier.keywords)) errors.push(`${at}.keywords 必须是数组`)
    if (!Array.isArray(dossier.openQuestions)) errors.push(`${at}.openQuestions 必须是数组`)
    if (!Array.isArray(dossier.related)) errors.push(`${at}.related 必须是数组`)

    const summary = String(dossier.summary || '')
    if (summary.length < 12) errors.push(`${at}.summary 过短`)
    if (summary.length > 260) warnings.push(`${at}.summary 超过 260 字，建议压缩`)

    if (!Array.isArray(dossier.claims) || dossier.claims.length === 0) {
      errors.push(`${at}.claims 必须是非空数组`)
      continue
    }
    if (dossier.claims.length > 14) warnings.push(`${at}.claims 超过 14 条，建议拆分条目`)

    for (const [claimIndex, claim] of dossier.claims.entries()) {
      const cat = `${at}.claims[${claimIndex}]`
      claimCount += 1
      if (!isPlainObject(claim)) { errors.push(`${cat} 不是对象`); continue }
      const claimId = String(claim.id || '')
      if (!/^[a-z0-9][a-z0-9-]{1,60}$/.test(claimId)) errors.push(`${cat}.id 非法：${claimId || '(空)'}`)
      const fullClaimId = `${id}/${claimId}`
      if (claimIds.has(fullClaimId)) errors.push(`重复的主张 id：${fullClaimId}`)
      claimIds.add(fullClaimId)

      const text = String(claim.text || '').trim()
      if (text.length < 6) errors.push(`${cat}.text 过短`)
      if (text.length > 220) errors.push(`${cat}.text 超过 220 字`)
      if (!LORE_CONFIDENCE_KEYS.includes(claim.confidence)) {
        errors.push(`${cat}.confidence 非法：${claim.confidence}`)
      } else {
        confidenceCount[claim.confidence] += 1
      }

      const source = claim.source
      if (!isPlainObject(source)) {
        errors.push(`${cat}.source 缺失`)
      } else if (loreSourceKind(source) === 'quest') {
        for (const key of ['chapterId', 'chapterTitle', 'questId', 'questTitle', 'stepKey', 'stepTitle']) {
          if (!String(source[key] || '').trim()) errors.push(`${cat}.source.${key} 为空`)
        }
        if (source.perspective && !lorePerspectiveLabel(source.perspective)) {
          errors.push(`${cat}.source.perspective 非法：${source.perspective}`)
        }
      } else {
        for (const key of ['pageKey', 'sectionKey', 'pageTitle', 'sectionTitle']) {
          if (!String(source[key] || '').trim()) errors.push(`${cat}.source.${key} 为空`)
        }
      }

      const quoteWarnings = auditLoreClaim(claim)
      for (const warning of quoteWarnings) {
        if (strict) errors.push(`${cat}: ${warning}`)
        else warnings.push(`${cat}: ${warning}`)
      }

      if (checkQuote && isPlainObject(source)) {
        // 日月全事用 sectionKey，旅记用 stepKey；两种来源共用同一个校验入口
        const key = loreSourceKey(source)
        const ok = checkQuote(key, String(claim.quote || ''))
        if (!ok) errors.push(`${cat}.quote 未能在来源 ${key} 中匹配`)
      }
    }
  }

  for (const dossier of dossiers) {
    for (const relatedId of dossier.related || []) {
      if (!ids.has(relatedId)) errors.push(`${dossier.id}.related 指向不存在的条目：${relatedId}`)
      if (relatedId === dossier.id) errors.push(`${dossier.id}.related 不能指向自己`)
    }
  }

  const bySource = { wisehall: 0, quest: 0 }
  for (const dossier of dossiers) {
    const kinds = new Set((dossier.claims || []).map(claim => loreSourceKind(claim.source)))
    if (kinds.has('wisehall')) bySource.wisehall += 1
    if (kinds.has('quest')) bySource.quest += 1
  }
  const stats = {
    dossiers: dossiers.length,
    claims: claimCount,
    reviewed: dossiers.filter(d => d.status === 'reviewed').length,
    draft: dossiers.filter(d => d.status === 'draft').length,
    byConfidence: confidenceCount,
    bySource,
    warnings: warnings.length,
    errors: errors.length,
  }
  return { ok: errors.length === 0, errors, warnings, stats }
}

function emptyStats() {
  return { dossiers: 0, claims: 0, reviewed: 0, draft: 0, byConfidence: {}, bySource: { wisehall: 0, quest: 0 }, warnings: 0, errors: 0 }
}

/** 数据文件级别的统计（界面顶部 / 提示词共用） */
export function summarizeLoreData(data) {
  const dossiers = Array.isArray(data?.dossiers) ? data.dossiers : []
  let claims = 0
  const byConfidence = Object.fromEntries(LORE_CONFIDENCE_KEYS.map(key => [key, 0]))
  for (const dossier of dossiers) {
    for (const claim of dossier.claims || []) {
      claims += 1
      if (byConfidence[claim.confidence] != null) byConfidence[claim.confidence] += 1
    }
  }
  const bySource = { wisehall: 0, quest: 0 }
  for (const dossier of dossiers) {
    const kinds = new Set((dossier.claims || []).map(claim => loreSourceKind(claim.source)))
    if (kinds.has('wisehall')) bySource.wisehall += 1
    if (kinds.has('quest')) bySource.quest += 1
  }
  return {
    dossiers: dossiers.length,
    claims,
    reviewed: dossiers.filter(d => d.status === 'reviewed').length,
    draft: dossiers.filter(d => d.status === 'draft').length,
    byConfidence,
    bySource,
  }
}

// ── 检索 ───────────────────────────────────────────────────────

const QUERY_STOP_WORDS = new Set([
  '的', '了', '是', '在', '和', '与', '有', '什么', '如何', '为什么', '哪些', '这个', '那个',
  '请问', '介绍', '一下', '是谁', '多少', '怎么', '是否', '以及', '关于', '原神', '剧情',
])

function queryTerms(query) {
  const raw = normalizeLoreText(query).toLowerCase()
  const chunks = raw.split(/[\s,，。；;、/\\|？！!?：:（）()《》【】\[\]"']+/).filter(Boolean)
  const terms = new Set()
  for (const chunk of chunks) {
    if (chunk.length <= 6 && !QUERY_STOP_WORDS.has(chunk)) terms.add(chunk)
    for (let i = 0; i < chunk.length - 1; i++) {
      const bigram = chunk.slice(i, i + 2)
      if (!QUERY_STOP_WORDS.has(bigram) && !/^\d+$/.test(bigram)) terms.add(bigram)
    }
  }
  return [...terms]
}

/**
 * 本地检索条目：标题 / 别名 / 关键词权重最高，其次是概述与主张。
 * 不接向量库，靠「短查询 n-gram + 人工关键词」保证可解释、可离线。
 */
export function searchLoreDossiers(dossiers = [], query = '', options = {}) {
  const limit = Math.max(1, Math.min(50, Number(options.limit) || 8))
  const category = options.category || ''
  const text = normalizeLoreText(query).toLowerCase()
  if (!text) {
    return (Array.isArray(dossiers) ? dossiers : [])
      .filter(d => !category || d.category === category)
      .slice(0, limit)
      .map(dossier => ({ ...dossier, score: 0 }))
  }
  const terms = queryTerms(text)
  const results = []
  for (const dossier of Array.isArray(dossiers) ? dossiers : []) {
    if (category && dossier.category !== category) continue
    if (!dossier || !dossier.id) continue
    const title = `${dossier.title || ''} ${(dossier.aliases || []).join(' ')}`.toLowerCase()
    const keywords = (dossier.keywords || []).join(' ').toLowerCase()
    const summary = String(dossier.summary || '').toLowerCase()
    const claims = (dossier.claims || []).map(claim => String(claim.text || '')).join(' ').toLowerCase()
    let score = 0
    if (title.includes(text)) score += 80
    for (const term of terms) {
      if (dossier.id.includes(term)) score += 4
      if (title.includes(term)) score += 14
      if (keywords.includes(term)) score += 9
      if (summary.includes(term)) score += 3
      if (claims.includes(term)) score += 1.5
    }
    if (score > 0) results.push({ ...dossier, score: Number(score.toFixed(1)) })
  }
  results.sort((a, b) => b.score - a.score || (a.title || '').localeCompare(b.title || '', 'zh'))
  return results.slice(0, limit)
}

/** 给 AI 的检索结果：只回目录级信息，正文由 read_lore_dossier 展开 */
export function formatLoreSearchResults(results = []) {
  return results.map(item => ({
    id: item.id,
    title: item.title,
    category: item.category,
    categoryLabel: categoryLabel(item.category),
    summary: item.summary,
    claimCount: (item.claims || []).length,
    status: item.status,
    score: item.score,
  }))
}

export function categoryLabel(key) {
  return LORE_CATEGORY_META.find(item => item.key === key)?.label || key || '未分类'
}

export function confidenceLabel(key) {
  return LORE_CONFIDENCE_META[key]?.label || key || '未标注'
}

// ── 给模型看的文本 ─────────────────────────────────────────────

function sourceLine(claim) {
  const source = claim.source || {}
  const described = describeLoreSource(source)
  const citation = String(claim.citation || '').trim()
  if (described.kind === 'quest') {
    const where = [described.chapterNum, described.chapterTitle, described.questTitle, described.stepTitle].filter(Boolean).join(' · ')
    const meta = [
      described.speaker,
      lorePerspectiveLabel(described.perspective),
      described.key,
      citation ? `脚注：${citation}` : '',
    ].filter(Boolean).join('；')
    return `${where}${meta ? `（${meta}）` : ''}`
  }
  const where = [source.pageTitle, source.sectionTitle].filter(Boolean).join(' · ')
  const keys = [source.pageKey, source.sectionKey].filter(Boolean).join(' · ')
  const suffix = [keys, citation ? `脚注：${citation}` : ''].filter(Boolean).join('；')
  return `${where}${suffix ? `（${suffix}）` : ''}`
}

/**
 * 单条目的完整文本（含引文）。引文是这一层最有价值的部分：
 * 模型可以据此复核，而不是只看到一句被压扁的结论。
 */
export function formatLoreDossier(dossier, options = {}) {
  if (!dossier) return ''
  const maxQuote = Math.max(40, Number(options.maxQuoteChars) || 320)
  const lines = []
  lines.push(`# ${dossier.title}（id: ${dossier.id}）`)
  lines.push(`分类：${categoryLabel(dossier.category)} ｜ 状态：${LORE_STATUS_META[dossier.status]?.label || dossier.status}`)
  if (dossier.aliases?.length) lines.push(`别名：${dossier.aliases.join(' / ')}`)
  if (dossier.summary) lines.push(`概述（编辑性摘要，事实以主张与引文为准）：${dossier.summary}`)
  lines.push('', '## 主张与证据')
  for (const [index, claim] of (dossier.claims || []).entries()) {
    lines.push(`${index + 1}. [${confidenceLabel(claim.confidence)}] ${claim.text}`)
    const quote = String(claim.quote || '')
    lines.push(`   引文：「${quote.length > maxQuote ? quote.slice(0, maxQuote) + '…' : quote}」`)
    lines.push(`   来源：${sourceLine(claim)}`)
    if (claim.note) lines.push(`   备注：${claim.note}`)
  }
  if (dossier.openQuestions?.length) {
    lines.push('', '## 尚未确定 / 需要继续核对')
    for (const question of dossier.openQuestions) lines.push(`- ${question}`)
  }
  if (dossier.related?.length) {
    lines.push('', `相关条目：${dossier.related.map(id => `\`${id}\``).join('、')}`)
  }
  return lines.join('\n')
}

/**
 * 每次请求都注入的系统提示块：世界观骨架 + 条目目录 + 使用纪律。
 * 控制在 maxChars 内（默认 12000 字，约 6k token），避免挤占正文检索预算。
 */
export function buildLorePromptBlock(dossiers = [], skeleton = null, options = {}) {
  const maxChars = Math.max(2000, Number(options.maxChars) || 12000)
  const stats = summarizeLoreData({ dossiers })
  const lines = []
  lines.push('## 世界观认知层（本地预整理，先读骨架，再按需展开）')
  lines.push('')
  lines.push('这一层是用户预先整理的「主张 + 原文引文 + 来源 + 置信度」，用来防止世界观 / 考据 / 剧情问题上的组织性误解。它不是官方设定集，也不能替代原文。')
  lines.push('')
  lines.push('置信度含义（回答时必须保留，不能升级）：')
  for (const key of LORE_CONFIDENCE_KEYS) {
    const meta = LORE_CONFIDENCE_META[key]
    lines.push(`- ${meta.label}：${meta.hint}`)
  }
  lines.push('')
  lines.push('来源类型：')
  lines.push('- 日月全事：站点整理文本，适合世界设定与历史叙事；仍要区分社区归纳与官方原文。')
  lines.push('- 旅记：任务一手台词，按 `stepKey` 定位到「章节 → 任务 → 步骤」。角色说的话不等于客观事实；引用时必须写明说话人，把「角色声称/认为」与「任务描述/旁白」分开，不要替角色台词背书。')
  lines.push('')
  lines.push('使用规则：')
  lines.push(`1. 问题涉及世界观、设定、考据、剧情因果、人物身份时，先调用 \`${LORE_TOOL_NAMES.search}\` 检索条目；需要细节再调用 \`${LORE_TOOL_NAMES.read}\` 读全文。`)
  lines.push('2. 回答时区分「原文直述」「合理推断」「原文存疑」「文本冲突」；不要把存疑内容写成确定结论，也不要替文本在冲突说法中选边。')
  lines.push('3. 条目只是索引，关键结论仍应回到原文核对（日月全事 / 旅记；旅记用 `query_quest_database` 按 stepKey 回查）；两者冲突时以原文为准，并指出冲突。')
  lines.push('4. 旅记来源的条目必须保留说话人与「角色台词 / 旁白 / 任务描述」的区别；角色台词只能作为该角色的说法，不能直接升级为客观事实。dossier 的「概述」是编辑性摘要，事实以 claims 的引文为准；概述与 claim 冲突时以 claim / 原文为准。')
  lines.push('5. 条目状态「草稿」表示仍在复核，尤其历史叙事；引用草稿时保留不确定性，不要把它当成定论。')
  lines.push('6. 条目没有覆盖的问题，明确说「认知层暂未覆盖」，再走数据库 / 原文检索；不要用常识补写原神设定。')
  lines.push('')
  if (stats.dossiers) {
    lines.push(`当前覆盖：${stats.dossiers} 个条目 / ${stats.claims} 条主张（旅记 ${stats.bySource?.quest || 0} 条、日月全事 ${stats.bySource?.wisehall || 0} 条；已复核 ${stats.reviewed}，草稿 ${stats.draft}）。`)
    lines.push('')
  }

  if (skeleton && Array.isArray(skeleton.sections)) {
    lines.push('### 世界观骨架')
    if (skeleton.asOf) lines.push(`> 版本：${skeleton.asOf}${skeleton.updatedAt ? `（整理于 ${skeleton.updatedAt}）` : ''}`)
    for (const section of skeleton.sections) {
      if (!section || !Array.isArray(section.items) || !section.items.length) continue
      lines.push('', `【${section.title}】`)
      for (const item of section.items) {
        const confidence = item.confidence && LORE_CONFIDENCE_META[item.confidence]
          ? (item.confidence === 'stated' ? '' : `（${LORE_CONFIDENCE_META[item.confidence].short}）`)
          : ''
        const see = item.see ? ` → ${item.see}` : ''
        lines.push(`- ${item.name}：${item.text}${confidence}${see}`)
      }
    }
    lines.push('')
  }

  if (stats.dossiers) {
    lines.push('### 已整理条目（需要原文引文时读取全文）')
    const grouped = new Map()
    for (const dossier of dossiers) {
      if (!grouped.has(dossier.category)) grouped.set(dossier.category, [])
      grouped.get(dossier.category).push(dossier)
    }
    for (const category of LORE_CATEGORY_KEYS) {
      const items = grouped.get(category)
      if (!items?.length) continue
      lines.push(`【${categoryLabel(category)}】`)
      for (const dossier of items) {
        const summary = String(dossier.summary || '').replace(/\s+/g, ' ').slice(0, 90)
        lines.push(`- \`${dossier.id}\` ${dossier.title}：${summary}`)
      }
    }
  }

  let text = lines.join('\n').trim()
  if (text.length > maxChars) {
    text = text.slice(0, maxChars - 40).replace(/\n[^\n]*$/, '') + '\n\n（认知层提示已截断，请用检索工具查看完整条目。）'
  }
  return text
}

/** 首轮「预检索」：把最相关的条目压缩成一两句，减少模型漏用工具 */
export function buildLoreQuestionHint(dossiers = [], question = '', limit = 3) {
  const results = searchLoreDossiers(dossiers, question, { limit })
  if (!results.length) return ''
  return `\n\n## 本轮问题可能相关的认知层条目（本地预检索）\n${results.map(item => `- \`${item.id}\` ${item.title}：${String(item.summary || '').slice(0, 120)}`).join('\n')}\n先调用 \`${LORE_TOOL_NAMES.read}\` 读取命中条目的主张与引文；不要只凭概述回答。`
}
