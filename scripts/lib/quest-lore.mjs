// ── 旅记认知层：任务一手台词的整理管线（纯逻辑，可单测）──
// 关键约束：旅记是「角色说的话」，不是客观事实。每条 claim 必须
// 带 stepKey / 说话人 / 台词或旁白的 perspective；引文必须来自该 step。

import { loreSourceKind, matchLoreQuote, normalizeLoreText } from '../../src/utils/loreIndex.mjs'

export const QUEST_SYSTEM_PROMPT = `你是「银月终端」的剧情考据整理员。你的任务是把《原神》旅记里的任务一手台词，整理成可复核的「剧情主张 + 原文台词 + 步骤定位 + 置信度」索引。

只输出一个 JSON 对象，不要 Markdown 代码块，不要解释过程。

旅记的特殊性（必须遵守）：
1. 这是任务一手台词，不是旁白设定集。角色说的话只代表该角色的说法，可能是猜测、谎言、误解或立场；不能直接写成客观事实。
2. 每条 claim 的 text 必须写清「谁说的 / 任务描述称」：
   - 好：「迪卢克认为深渊教团在向各处投放兵力。」
   - 坏：「深渊教团正在向各处投放兵力。」
   如果引文是旁白或任务描述，写「旁白/任务描述称…」。
2b. 一条 claim 只允许一个说话人。不要把「A 说…；B 说…」拼进同一条 claim；quote 只能取自同一个 step 中同一个角色的连续台词。需要写两个角色就拆成两条 claim。
3. 每条 claim 的 quote 必须从给定某个 step 的台词中逐字复制，不能跨 step 拼接；同一 step 内可以用省略号跳过中间台词。
4. source 必须给 stepKey、speaker（台词角色；旁白留空）、perspective：
   - dialogue：角色台词
   - narration：旁白/系统叙述
   - options：旅行者选项
   - description：任务或步骤描述
5. confidence 只能是：
   - stated：引文直接这样写（仍须保留说话人）；
   - corroborated：两个不同 step 的独立说法互相印证（本批次内）；
   - inferred：由多条台词推出，原文没有直接下这个结论，必须在 note 说明推断链；
   - speculative：角色自己就在猜，或原文用「可能/也许/似乎/据说」；
   - contested：不同角色/文本说法冲突，必须在 note 并列，不得选边。
6. 禁止「必然 / 一定 / 唯一 / 所有 / 从未 / 永远 / 根本 / 彻底 / 完全 / 绝对 / 证明了 / 就是因为」等激进措辞，除非引文原话如此。
7. 不得引入任务之外的原神知识；任务没说的不要补。
8. 一个 dossier 聚焦一个章节/一个事件链；优先输出 1 个「本章事件」条目，必要时再输出 1 个「关键揭示/人物立场」条目。每个 dossier 6-14 条 claim。
9. status 一律写 "draft"。

JSON 结构：
{
  "dossiers": [
    {
      "id": "aq-1003-main",
      "title": "主线章节标题：事件概括",
      "category": "history | characters | factions | nations | concepts | cosmology",
      "status": "draft",
      "aliases": [],
      "keywords": [],
      "summary": "12-260 字；写清本章发生了什么、谁说了什么，保留角色立场。",
      "claims": [
        {
          "id": "kebab-case",
          "text": "谁说的/任务描述称……",
          "quote": "逐字台词",
          "confidence": "stated | corroborated | inferred | speculative | contested",
          "source": { "stepKey": "1003:397:1", "speaker": "迪卢克", "perspective": "dialogue" },
          "note": "可选：推断链 / 角色立场 / 冲突说明"
        }
      ],
      "openQuestions": [],
      "related": []
    }
  ]
}`

const PERSPECTIVES = new Set(['dialogue', 'narration', 'options', 'description'])
const CONFIDENCES = new Set(['stated', 'corroborated', 'inferred', 'speculative', 'contested'])

export function slugify(value, fallback = 'item') {
  const slug = String(value || '')
    .normalize('NFKD')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48)
  return slug || fallback
}

export function parseQuestLines(linesJson) {
  if (Array.isArray(linesJson)) return linesJson
  try {
    const value = JSON.parse(linesJson || '[]')
    return Array.isArray(value) ? value : []
  } catch (_) {
    return []
  }
}

/** 一个 step 的纯文本（任务描述 + 所有台词 + 选项），用于引文精确匹配 */
export function stepPlainText(step = {}) {
  const plain = []
  const labeled = []
  if (step.description) {
    plain.push(String(step.description))
    labeled.push(`步骤描述：${step.description}`)
  }
  for (const line of parseQuestLines(step.lines_json)) {
    if (line?.text) {
      const role = line.kind === 'narrator' ? '旁白' : (line.role || '旁白')
      // 纯台词块与带说话人块分开：两种写法都能连续匹配，又不会互相打断
      plain.push(String(line.text))
      labeled.push(`${role}：${line.text}`)
    }
    for (const option of Array.isArray(line?.options) ? line.options : []) {
      if (option?.text) {
        plain.push(String(option.text))
        labeled.push(`旅行者选项：${option.text}`)
      }
    }
  }
  return [plain.join('\n'), labeled.join('\n')].filter(Boolean).join('\n')
}

/** 判断引文命中的是哪一句，并尽量还原说话人 / perspective */
export function locateQuestQuote(step = {}, quote = '') {
  const text = String(quote || '')
  for (const line of parseQuestLines(step.lines_json)) {
    if (line?.text && matchLoreQuote(line.text, text).ok) {
      return {
        matched: true,
        speaker: String(line.role || ''),
        perspective: line.kind === 'narrator' ? 'narration' : line.kind === 'choice' ? 'options' : 'dialogue',
        dialogKey: String(line.dialogKey || ''),
      }
    }
    for (const option of Array.isArray(line?.options) ? line.options : []) {
      if (option?.text && matchLoreQuote(option.text, text).ok) {
        return { matched: true, speaker: '旅行者', perspective: 'options', dialogKey: String(line.dialogKey || '') }
      }
    }
  }
  if (step.description && matchLoreQuote(step.description, text).ok) {
    return { matched: true, speaker: '', perspective: 'description', dialogKey: '' }
  }
  return { matched: false, speaker: '', perspective: 'dialogue', dialogKey: '' }
}

export function buildChapterTranscript({ chapter, quests, steps }) {
  const stepByQuest = new Map()
  for (const step of steps) {
    if (!stepByQuest.has(step.quest_id)) stepByQuest.set(step.quest_id, [])
    stepByQuest.get(step.quest_id).push(step)
  }
  const blocks = [`# ${chapter.chapter_num ? chapter.chapter_num + ' · ' : ''}${chapter.title}`]
  blocks.push(`chapterId: ${chapter.id} ｜ type: ${chapter.type} ｜ 章节：${chapter.chapter_num || '—'}`)
  for (const quest of [...quests].sort((a, b) => (a.sort_index || 0) - (b.sort_index || 0))) {
    blocks.push('', `## [questId: ${quest.id}] ${quest.title}`)
    if (quest.description) blocks.push(`任务描述：${quest.description}`)
    const questSteps = (stepByQuest.get(quest.id) || []).sort((a, b) => (a.step_index || 0) - (b.step_index || 0))
    for (const step of questSteps) {
      blocks.push('', `### [stepKey: ${step.step_key}] ${step.title || '（无标题）'}`)
      if (step.description) blocks.push(`步骤描述：${step.description}`)
      for (const line of parseQuestLines(step.lines_json)) {
        if (line?.kind === 'choice') {
          for (const option of Array.isArray(line.options) ? line.options : []) {
            if (option?.text) blocks.push(`旅行者选项：${option.text}`)
          }
        } else if (line?.text) {
          blocks.push(`${line.kind === 'narrator' ? '旁白' : (line.role || '旁白')}：${line.text}`)
        }
      }
    }
  }
  return blocks.join('\n')
}

export function buildQuestPrompt({ chapter, quests, steps }) {
  const transcript = buildChapterTranscript({ chapter, quests, steps })
  return {
    system: QUEST_SYSTEM_PROMPT,
    user: [
      `章节：${chapter.chapter_num || ''}《${chapter.title}》（chapterId: ${chapter.id}，type: ${chapter.type}）`,
      '以下为旅记任务一手台词；stepKey 必须原样使用。',
      '',
      transcript,
      '',
      '现在输出 JSON。',
    ].join('\n'),
    transcript,
  }
}

function asArray(value) {
  if (Array.isArray(value)) return value.map(item => String(item || '').trim()).filter(Boolean)
  return []
}

/**
 * 把模型输出归一化为认知层 dossier。
 * ctx: { chapter, questById, stepById }
 */
export function normalizeQuestDossier(raw, ctx, index = 0) {
  if (!raw || typeof raw !== 'object') return null
  const { chapter, questById, stepById } = ctx
  const id = slugify(raw.id || raw.title, `quest-${chapter.id}-${index + 1}`)
  const claims = []
  const seen = new Set()
  for (const [claimIndex, item] of (Array.isArray(raw.claims) ? raw.claims : []).entries()) {
    if (!item || typeof item !== 'object') continue
    const stepKey = String(item.source?.stepKey || item.stepKey || '').trim()
    const step = stepById.get(stepKey)
    if (!step) continue
    const quest = questById.get(step.quest_id) || {}
    const quote = String(item.quote || '').trim()
    if (!quote) continue
    const located = locateQuestQuote(step, quote)
    const rawSource = item.source || {}
    const speaker = String((located.matched ? located.speaker : rawSource.speaker) || '').trim()
    const perspective = located.matched
      ? located.perspective
      : (PERSPECTIVES.has(rawSource.perspective) ? rawSource.perspective : 'dialogue')
    const claimId = slugify(item.id || item.text, `claim-${claimIndex + 1}`)
    let unique = claimId
    let n = 2
    while (seen.has(unique)) unique = `${claimId}-${n++}`
    seen.add(unique)
    claims.push({
      id: unique,
      text: String(item.text || '').trim(),
      quote,
      confidence: CONFIDENCES.has(item.confidence) ? item.confidence : 'inferred',
      source: {
        kind: 'quest',
        chapterId: chapter.id,
        chapterTitle: chapter.title,
        chapterType: chapter.type,
        chapterNum: chapter.chapter_num || '',
        questId: step.quest_id,
        questTitle: quest.title || '（未命名任务）',
        stepKey,
        stepTitle: step.title || '（未命名步骤）',
        ...(speaker ? { speaker } : {}),
        ...(located.dialogKey ? { dialogKey: located.dialogKey } : {}),
        perspective,
      },
      ...(item.note ? { note: String(item.note).trim() } : {}),
    })
  }
  if (!claims.length) return null
  const summary = String(raw.summary || '').trim()
  return {
    id,
    title: String(raw.title || id).trim(),
    category: ['history', 'characters', 'factions', 'nations', 'concepts', 'cosmology'].includes(raw.category) ? raw.category : 'history',
    status: 'draft',
    aliases: asArray(raw.aliases),
    keywords: asArray(raw.keywords),
    summary: summary.length >= 12 ? summary : `${String(raw.title || id).trim()}：由旅记任务台词整理的剧情条目。`,
    claims: claims.slice(0, 14),
    openQuestions: asArray(raw.openQuestions),
    related: asArray(raw.related).map(value => slugify(value)).filter(Boolean),
  }
}

export function parseQuestJson(text) {
  const source = String(text || '').replace(/^\uFEFF/, '').trim()
  const fenced = source.match(/```(?:json)?\s*([\s\S]*?)```/i)
  const body = fenced ? fenced[1].trim() : source
  const start = body.indexOf('{')
  const end = body.lastIndexOf('}')
  if (start < 0 || end <= start) return null
  const candidate = body.slice(start, end + 1)
  for (const attempt of [candidate, candidate.replace(/,\s*([}\]])/g, '$1')]) {
    try {
      const parsed = JSON.parse(attempt)
      if (parsed && Array.isArray(parsed.dossiers)) return parsed
    } catch (_) {}
  }
  return null
}

const GENERIC_SPEAKERS = new Set(['任务描述', '旁白', '旅行者', '主角', '众人', '有人', '一位发言者', '发言者', '对方', '他们', '我们', '所有人'])
const SPEAKER_PATTERN = /([\u4e00-\u9fa5「」『』·A-Za-z0-9]{1,12})(?:称|说|问|回答|表示|认为|指出|补充|提到|解释|反问|自称)/g

/**
 * 旅记归因审计：claim 里把某个角色当说话人，但引文里没有这个角色，
 * 通常意味着模型把不同 step 的人物拼进了一条 claim。宁可丢弃，不替它背书。
 */
export function auditQuestClaim(claim, step) {
  const warnings = []
  const text = String(claim.text || '')
  const quote = String(claim.quote || '')
  if (/\{REALNAME|HOSTONLY|\{ID\(/.test(quote)) warnings.push('引文含占位符，无法作为原文引用')
  if (/\{REALNAME|HOSTONLY|\{ID\(/.test(String(claim.source?.speaker || ''))) warnings.push('说话人是占位符，无法确认角色')
  const speaker = String(claim.source?.speaker || '').replace(/[「」『』]/g, '')
  const names = new Set()
  for (const match of text.matchAll(SPEAKER_PATTERN)) {
    const name = String(match[1] || '').replace(/^[「『]|[」』]$/g, '')
    if (!name || GENERIC_SPEAKERS.has(name)) continue
    names.add(name)
  }
  for (const name of names) {
    if (speaker && name === speaker) continue
    if (quote.includes(name)) continue
    warnings.push(`主张把「${name}」作为说话人，但引文里没有该角色`)
  }
  return warnings
}

export function checkQuestQuotes(dossiers, stepById) {
  const fails = []
  for (const dossier of dossiers) {
    for (const claim of dossier.claims || []) {
      const step = stepById.get(claim.source?.stepKey)
      if (!step) {
        fails.push({ dossierId: dossier.id, claimId: claim.id, reason: 'stepKey 不存在' })
        continue
      }
      const result = matchLoreQuote(stepPlainText(step), claim.quote)
      if (!result.ok) fails.push({ dossierId: dossier.id, claimId: claim.id, reason: result.reason, quote: claim.quote })
    }
  }
  return fails
}

export function sourceKindFromClaim(claim) {
  return claim?.source?.kind === 'quest' ? 'quest' : 'wisehall'
}

/**
 * 已有认知层覆盖的旅记章节 id。
 * 更新剧情时用它只生成新章节，避免把已有 AQ 全量重跑一遍。
 */
export function coveredQuestChapterIds(data = {}) {
  const ids = new Set()
  for (const dossier of Array.isArray(data?.dossiers) ? data.dossiers : []) {
    for (const claim of Array.isArray(dossier?.claims) ? dossier.claims : []) {
      if (loreSourceKind(claim?.source) !== 'quest') continue
      const id = Number(claim.source.chapterId)
      if (Number.isFinite(id) && id > 0) ids.add(id)
    }
  }
  return ids
}

/** 从旅记章节列表中筛出认知层还没覆盖的章节（不修改入参）。 */
export function filterMissingQuestChapters(chapters = [], data = {}) {
  const covered = coveredQuestChapterIds(data)
  return (Array.isArray(chapters) ? chapters : []).filter(chapter => !covered.has(Number(chapter?.id)))
}

export function normalizeForSearch(text) {
  return normalizeLoreText(text)
}
