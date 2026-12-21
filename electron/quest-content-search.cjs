'use strict'

// ═════════════════════════════════════════════════════════════════
// quest-content-search.cjs — 旅记正文的按需检索（主进程侧纯逻辑）
//
// quest.db 里有 28 万条台词 / 640 万字正文，不能像角色、书籍那样把全文
// 塞进 IndexedDB 的持久化索引；全局搜索每次敲字时由主进程直接 LIKE 扫
// quest.db，只把命中的「章节 / 任务 / 步骤」小结果集交给渲染进程。
//
// 设计口径：
//   · 台词、选项、步骤标题/描述、任务简介都属于「正文」，统一可搜；
//   · 同一章节只出一条台词结果（指向第一处命中），避免几十条同章结果刷屏；
//   · 对话人仍走 quest-speaker-index 的聚合小表，这里不重复产出；
//   · 中文按子串匹配，英文按 SQLite LIKE 的 ASCII 大小写不敏感匹配；
//   · LIKE 的通配符用 `!` 转义，用户输入 `%` / `_` 不会被当成模式。
// 本文件不 require sql.js，方便 node 单测。
// ═════════════════════════════════════════════════════════════════

const DIALOGUE_ROW_LIMIT = 600
const STEP_ROW_LIMIT = 120
const QUEST_ROW_LIMIT = 40
const MAX_TERMS = 6
const MAX_QUERY_CHARS = 120

const QUEST_PRONOUNS = {
  INFO_MALE_PRONOUN_BROTHER: '哥哥',
  INFO_FEMALE_PRONOUN_SISTER: '姐姐',
  INFO_MALE_PRONOUN_HE: '他',
  INFO_FEMALE_PRONOUN_SHE: '她',
  INFO_MALE_PRONOUN_BOY: '少年',
  INFO_FEMALE_PRONOUN_GIRL: '少女',
  INFO_MALE_PRONOUN_BOYA: '少年',
  INFO_FEMALE_PRONOUN_GIRLA: '少女',
}

function resolvePronoun(value) {
  const key = String(value || '').trim()
  if (!key) return ''
  if (QUEST_PRONOUNS[key]) return QUEST_PRONOUNS[key]
  if (key.startsWith('INFO_MALE_')) return '他'
  if (key.startsWith('INFO_FEMALE_')) return '她'
  return ''
}

/**
 * 与 src/utils/questMeta.mjs 的 cleanQuestText 保持同一口径：
 * 搜索结果展示的是玩家在阅读页真正看到的文字，而不是站点占位符 / 富文本标签。
 * 这里不 import 前端 .mjs（Electron 主进程是 CJS），所以单独维护一份。
 */
function cleanQuestDisplayText(text) {
  let out = String(text == null ? '' : text)
    .replace(/^[#＃]+\s*/, '')
    .replace(/\s*\$HIDDEN\b/g, '')
    .replace(/\s*#HIDDEN\b/g, '')
    .replace(/<[^>]*>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, '&')
  out = out
    .replace(/\{([A-Z0-9_]+)#[A-Z0-9_]+\[([^|\]]*)\|([^\]]*)\]\}/g,
      (_m, _who, male, female) => resolvePronoun(male) || resolvePronoun(female))
    .replace(/\{([A-Z0-9_]+)#[A-Z0-9_]+\[([^\]]*)\]\}/g,
      (_m, _who, value) => resolvePronoun(String(value || '').split('|')[0]))
    .replace(/\{NICKNAME\}/g, '旅行者')
    .replace(/\{[A-Z0-9_]+#[A-Z0-9_]+\}/g, '')
    .replace(/\{[A-Z0-9_]+\}/g, '')
  return out.replace(/\s+/g, ' ').trim()
}

function normalizeQuery(value) {
  return String(value == null ? '' : value).trim().slice(0, MAX_QUERY_CHARS).toLowerCase()
}

/** 去重后的检索词；英文按空格分词，中文整串也作为一个词。 */
function splitTerms(value) {
  const q = normalizeQuery(value)
  if (!q) return []
  const terms = q.split(/\s+/).map(term => term.trim()).filter(Boolean)
  return [...new Set(terms)].slice(0, MAX_TERMS)
}

/** SQLite LIKE 的 `!` 转义：`!`、`%`、`_` 都要写成 `!!`、`!%`、`!_`。 */
function escapeLike(value) {
  return String(value == null ? '' : value).replace(/[!%_]/g, ch => `!${ch}`)
}

function likePattern(term) {
  return `%${escapeLike(term)}%`
}

function normalizeText(value) {
  return String(value == null ? '' : value).replace(/\s+/g, ' ').trim()
}

function lineTexts(line) {
  if (!line || typeof line !== 'object') return []
  const out = []
  if (typeof line.text === 'string' && line.text.trim()) out.push(cleanQuestDisplayText(line.text))
  if (Array.isArray(line.options)) {
    for (const option of line.options) {
      if (option && typeof option.text === 'string' && option.text.trim()) {
        out.push(cleanQuestDisplayText(option.text))
      }
    }
  }
  return out.filter(Boolean)
}

/** 在一段正文里截出包含检索词的窗口；没有命中词时保留开头。 */
function snippetAround(text, terms, radius = 44) {
  const source = normalizeText(text)
  if (!source) return ''
  const lower = source.toLowerCase()
  let at = -1
  for (const term of terms) {
    const index = lower.indexOf(term)
    if (index >= 0 && (at < 0 || index < at)) at = index
  }
  if (at < 0) return source.length > radius * 2 ? `${source.slice(0, radius * 2)}…` : source
  const start = Math.max(0, at - radius)
  const end = Math.min(source.length, at + radius)
  return `${start > 0 ? '…' : ''}${source.slice(start, end)}${end < source.length ? '…' : ''}`
}

/**
 * 在一条台词（含选项）里找最合适的一处：
 *   · 命中词最多的行优先；
 *   · 同一行里优先展示直接含检索词的那段文字。
 */
function findLineMatch(lines, terms) {
  let best = null
  let bestScore = 0
  let matchCount = 0
  for (let index = 0; index < lines.length; index++) {
    const texts = lineTexts(lines[index])
    if (!texts.length) continue
    const combined = texts.join(' ').toLowerCase()
    let score = 0
    for (const term of terms) if (combined.includes(term)) score += 1
    if (score === 0) continue
    matchCount += 1
    if (score <= bestScore) continue
    bestScore = score
    const text = texts.find(candidate => terms.some(term => candidate.toLowerCase().includes(term))) || texts[0]
    best = {
      role: normalizeText(lines[index].role) || (lines[index].black ? '旁白' : ''),
      text,
      lineIndex: index,
    }
  }
  if (!best) return null
  return { ...best, matchCount }
}

function stepAnchor(questId, stepIndex) {
  return `quest-step-${questId}-${Number(stepIndex) || 0}`
}

function questAnchor(questId) {
  return `quest-block-${questId}`
}

function baseHit(row) {
  return {
    chapterId: String(row.chapterId == null ? '' : row.chapterId),
    chapterTitle: normalizeText(row.chapterTitle),
    chapterType: normalizeText(row.chapterType),
    chapterNum: normalizeText(row.chapterNum),
    questId: String(row.questId == null ? '' : row.questId),
    questTitle: normalizeText(row.questTitle),
  }
}

/** 台词命中：每个章节只保留第一处，章节内命中步骤数累计到 chapterHitCount。 */
function extractDialogueHits(rows, terms, options = {}) {
  const limit = Math.max(1, Number(options.limit) || 60)
  const list = Array.isArray(rows) ? rows : []
  const byChapter = new Map()
  let rowLimitReached = false
  for (const row of list) {
    let lines
    try { lines = JSON.parse(row.linesJson || '[]') } catch (_) { continue }
    if (!Array.isArray(lines) || lines.length === 0) continue
    const match = findLineMatch(lines, terms)
    if (!match) continue
    const chapterId = String(row.chapterId == null ? '' : row.chapterId)
    if (!chapterId) continue
    const existing = byChapter.get(chapterId)
    if (existing) {
      existing.chapterHitCount += 1
      continue
    }
    if (byChapter.size >= limit) { rowLimitReached = true; break }
    const hit = {
      kind: 'line',
      ...baseHit(row),
      stepKey: normalizeText(row.stepKey),
      stepIndex: Number(row.stepIndex) || 0,
      stepTitle: normalizeText(row.stepTitle),
      role: match.role,
      text: match.text,
      lineIndex: match.lineIndex,
      matchCount: match.matchCount,
      chapterHitCount: 1,
      anchorId: stepAnchor(row.questId, row.stepIndex),
    }
    byChapter.set(chapterId, hit)
  }
  return { hits: [...byChapter.values()], truncated: rowLimitReached || list.length >= DIALOGUE_ROW_LIMIT }
}

/** 步骤标题 / 步骤描述命中；若同一步骤已有台词命中，只补标题信息，不重复出一条。 */
function extractStepHits(rows, terms, options = {}) {
  const limit = Math.max(1, Number(options.limit) || 60)
  const existingAnchors = options.existingAnchors instanceof Set ? options.existingAnchors : new Set()
  const hits = []
  const seen = new Set(existingAnchors)
  for (const row of (Array.isArray(rows) ? rows : [])) {
    const title = cleanQuestDisplayText(row.stepTitle)
    const description = cleanQuestDisplayText(row.stepDescription)
    const combined = `${title} ${description}`.trim()
    if (!combined) continue
    const lower = combined.toLowerCase()
    if (!terms.every(term => lower.includes(term))) continue
    const anchorId = stepAnchor(row.questId, row.stepIndex)
    if (seen.has(anchorId)) {
      // 同一步骤的标题也命中了，给台词结果补上步骤标题即可
      const existing = (options.existingHits || []).find(hit => hit.anchorId === anchorId)
      if (existing && title) existing.stepTitle = title
      continue
    }
    if (hits.length >= limit) break
    seen.add(anchorId)
    hits.push({
      kind: 'step',
      ...baseHit(row),
      stepKey: normalizeText(row.stepKey),
      stepIndex: Number(row.stepIndex) || 0,
      stepTitle: title,
      role: '',
      text: snippetAround(description || title, terms),
      lineIndex: -1,
      matchCount: 1,
      chapterHitCount: 1,
      anchorId,
    })
  }
  return hits
}

/** 任务简介命中；指向任务块本身。 */
function extractQuestHits(rows, terms, options = {}) {
  const limit = Math.max(1, Number(options.limit) || 40)
  const existingAnchors = options.existingAnchors instanceof Set ? options.existingAnchors : new Set()
  const hits = []
  const seen = new Set(existingAnchors)
  for (const row of (Array.isArray(rows) ? rows : [])) {
    const description = cleanQuestDisplayText(row.questDescription)
    if (!description) continue
    const lower = description.toLowerCase()
    if (!terms.every(term => lower.includes(term))) continue
    const anchorId = questAnchor(row.questId)
    if (seen.has(anchorId)) continue
    if (hits.length >= limit) break
    seen.add(anchorId)
    hits.push({
      kind: 'quest',
      ...baseHit(row),
      stepKey: '',
      stepIndex: -1,
      stepTitle: '',
      role: '',
      text: snippetAround(description, terms),
      lineIndex: -1,
      matchCount: 1,
      chapterHitCount: 1,
      anchorId,
    })
  }
  return hits
}

function dialogueSql(termCount) {
  const where = Array.from({ length: termCount }, () => "s.lines_json LIKE ? ESCAPE '!'").join(' AND ')
  return `SELECT
      s.step_key AS stepKey, s.chapter_id AS chapterId, s.quest_id AS questId,
      s.step_index AS stepIndex, s.title AS stepTitle, s.description AS stepDescription,
      s.lines_json AS linesJson, c.title AS chapterTitle, c.type AS chapterType,
      c.chapter_num AS chapterNum, q.title AS questTitle
    FROM quest_steps s
    JOIN quest_chapters c ON c.id = s.chapter_id
    LEFT JOIN quests q ON q.id = s.quest_id
    WHERE ${where}
    LIMIT ${DIALOGUE_ROW_LIMIT}`
}

function stepSql(termCount) {
  const text = "(COALESCE(s.title, '') || ' ' || COALESCE(s.description, ''))"
  const where = Array.from({ length: termCount }, () => `${text} LIKE ? ESCAPE '!'`).join(' AND ')
  return `SELECT
      s.step_key AS stepKey, s.chapter_id AS chapterId, s.quest_id AS questId,
      s.step_index AS stepIndex, s.title AS stepTitle, s.description AS stepDescription,
      c.title AS chapterTitle, c.type AS chapterType, c.chapter_num AS chapterNum,
      q.title AS questTitle
    FROM quest_steps s
    JOIN quest_chapters c ON c.id = s.chapter_id
    LEFT JOIN quests q ON q.id = s.quest_id
    WHERE ${where}
    LIMIT ${STEP_ROW_LIMIT}`
}

function questSql(termCount) {
  const where = Array.from({ length: termCount }, () => "COALESCE(q.description, '') LIKE ? ESCAPE '!'").join(' AND ')
  return `SELECT
      q.id AS questId, q.chapter_id AS chapterId, q.title AS questTitle,
      q.description AS questDescription, c.title AS chapterTitle,
      c.type AS chapterType, c.chapter_num AS chapterNum
    FROM quests q
    JOIN quest_chapters c ON c.id = q.chapter_id
    WHERE ${where}
    LIMIT ${QUEST_ROW_LIMIT}`
}

/**
 * 主入口。dbAll(sql, params) 由调用方注入（主进程是 questDbAll），
 * 这样纯逻辑可以脱离 sql.js 单测。
 * 返回 { installed, query, terms, hits, truncated }；hits 已按章节/步骤去重。
 */
function searchQuestContent(dbAll, rawQuery, options = {}) {
  const terms = splitTerms(rawQuery)
  const query = String(rawQuery == null ? '' : rawQuery).trim().slice(0, MAX_QUERY_CHARS)
  if (!terms.length) return { installed: true, query, terms: [], hits: [], truncated: false }
  const limit = Math.max(1, Math.min(Number(options.limit) || 80, 120))
  const patterns = terms.map(likePattern)

  const dialogueRows = dbAll(dialogueSql(terms.length), patterns)
  const dialogue = extractDialogueHits(dialogueRows, terms, { limit })

  const usedAnchors = new Set(dialogue.hits.map(hit => hit.anchorId))
  const stepRows = dbAll(stepSql(terms.length), patterns)
  const stepHits = extractStepHits(stepRows, terms, {
    limit: Math.max(1, limit - dialogue.hits.length),
    existingAnchors: usedAnchors,
    existingHits: dialogue.hits,
  })

  const questRows = dbAll(questSql(terms.length), patterns)
  const questHits = extractQuestHits(questRows, terms, {
    limit: Math.max(1, Math.min(QUEST_ROW_LIMIT, limit)),
    existingAnchors: new Set([...usedAnchors, ...stepHits.map(hit => hit.anchorId)]),
  })

  const merged = [...dialogue.hits, ...stepHits, ...questHits]
  return {
    installed: true,
    query,
    terms,
    hits: merged.slice(0, limit),
    truncated: dialogue.truncated
      || merged.length > limit
      || dialogueRows.length >= DIALOGUE_ROW_LIMIT,
  }
}

module.exports = {
  DIALOGUE_ROW_LIMIT,
  STEP_ROW_LIMIT,
  QUEST_ROW_LIMIT,
  MAX_TERMS,
  cleanQuestDisplayText,
  splitTerms,
  escapeLike,
  likePattern,
  snippetAround,
  findLineMatch,
  extractDialogueHits,
  extractStepHits,
  extractQuestHits,
  dialogueSql,
  stepSql,
  questSql,
  searchQuestContent,
  // main.js 里的调用别名
  search: searchQuestContent,
}
