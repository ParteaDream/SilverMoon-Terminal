// ── 认知层生成管线：纯逻辑（可单测，不直接碰网络 / 文件）──
// CLI 在 scripts/build-lore-index.mjs；这里只负责 prompt、JSON 解析、归一化与引文门禁。

import {
  LORE_CATEGORY_KEYS,
  LORE_CONFIDENCE_KEYS,
  matchLoreQuote,
  sortLoreDossiers,
} from '../../src/utils/loreIndex.mjs'

export const GENERATION_SYSTEM_PROMPT = `你是「银月终端」的世界观考据整理员。你的任务不是写设定集，而是把给定的原神文本整理成可核对的「主张 + 原文引文 + 来源 + 置信度」索引。

只输出一个 JSON 对象，不要 Markdown 代码块，不要解释过程。

硬规则：
1. 每条 claim 的 quote 必须从给定章节 content 中逐字复制，不得改写、拼接不存在的句子、或用省略号掩盖关键差异。quote 要尽量短，但必须完整到能独立支持这条主张。
2. 不得引入给定章节之外的原神知识；不得用常识补写。给定文本没有说的，不要写。
3. 严格保留原文的存疑措辞：「疑似 / 可能 / 据说 / 推测 / 待发现 / ？」不能删，也不能改写成确定结论。
4. confidence 只能是：
   - stated：引文直接这样写；
   - corroborated：至少两处独立文本互相印证（本批次内必须是两个不同 sectionKey）；
   - inferred：由多条引文推出，原文没有直接下这个结论；必须在 note 说明推断链；
   - speculative：原文本身存疑；
   - contested：不同来源说法冲突；必须在 note 并列两种说法，不得选边。
5. 主张 text 控制在 220 字内，只写引文能直接支持的内容。禁止「必然 / 一定 / 唯一 / 所有 / 从未 / 永远 / 根本 / 彻底 / 完全 / 绝对 / 证明了 / 就是因为」等激进措辞，除非引文原话如此。
6. 来源必须使用给定章节的 sectionKey 原样值；不要自造 key，不要引用未提供的章节。
7. 一个 dossier 聚焦一个主题；同一主题的引文放在一起。不同说法冲突时保留为同一 dossier 的 contested claim，不要拆成两个互相矛盾的确定结论。
8. status 一律写 "draft"；不要写 "reviewed"。

JSON 结构：
{
  "dossiers": [
    {
      "id": "kebab-case-english-id",
      "title": "中文标题",
      "category": "cosmology | history | nations | factions | characters | concepts",
      "status": "draft",
      "aliases": ["别名"],
      "keywords": ["检索词"],
      "summary": "12-260 字概述，保留不确定性",
      "claims": [
        {
          "id": "kebab-case-claim-id",
          "text": "主张",
          "quote": "逐字引文",
          "confidence": "stated | corroborated | inferred | speculative | contested",
          "source": { "sectionKey": "给定的 sectionKey" },
          "note": "可选：推断链 / 冲突说明 / 为什么存疑"
        }
      ],
      "openQuestions": ["尚未确定的问题"],
      "related": ["其他 dossier id"]
    }
  ]
}

输出 2-5 个 dossier；如果给定文本只够一个主题，就输出 1 个。宁可少写，也不要为了凑数把不同主题硬合并。`

const CATEGORY_SET = new Set(LORE_CATEGORY_KEYS)
const CONFIDENCE_SET = new Set(LORE_CONFIDENCE_KEYS)

export function slugify(value, fallback = 'item') {
  const slug = String(value || '')
    .normalize('NFKD')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48)
  return slug || fallback
}

function asArray(value) {
  if (Array.isArray(value)) return value.map(item => String(item || '').trim()).filter(Boolean)
  return []
}

/** 把模型返回的原始对象归一化成可校验的 dossier；缺失/非法字段做保守降级 */
export function normalizeDossier(raw, sourceIndex = {}, index = 0) {
  if (!raw || typeof raw !== 'object') return null
  const id = slugify(raw.id || raw.title, `dossier-${index + 1}`)
  const category = CATEGORY_SET.has(raw.category) ? raw.category : 'concepts'
  const claims = []
  const seenClaimIds = new Set()
  for (const [claimIndex, item] of (Array.isArray(raw.claims) ? raw.claims : []).entries()) {
    if (!item || typeof item !== 'object') continue
    const sectionKey = String(item.source?.sectionKey || item.sectionKey || '').trim()
    const section = sourceIndex[sectionKey]
    if (!section) continue
    const claimId = slugify(item.id || item.text, `claim-${claimIndex + 1}`)
    let uniqueId = claimId
    let n = 2
    while (seenClaimIds.has(uniqueId)) uniqueId = `${claimId}-${n++}`
    seenClaimIds.add(uniqueId)
    const quote = String(item.quote || '').trim()
    if (!quote) continue
    const confidence = CONFIDENCE_SET.has(item.confidence) ? item.confidence : 'inferred'
    claims.push({
      id: uniqueId,
      text: String(item.text || '').trim(),
      quote,
      confidence,
      source: {
        pageKey: section.pageKey,
        sectionKey,
        pageTitle: section.pageTitle,
        sectionTitle: section.sectionTitle,
      },
      ...(item.note ? { note: String(item.note).trim() } : {}),
    })
  }
  if (!claims.length) return null
  const summary = String(raw.summary || '').trim()
  return {
    id,
    title: String(raw.title || id).trim(),
    category,
    status: 'draft',
    aliases: asArray(raw.aliases),
    keywords: asArray(raw.keywords),
    summary: summary.length >= 12 ? summary : `${String(raw.title || id).trim()}：由原文片段整理的认知层条目。`,
    claims: claims.slice(0, 14),
    openQuestions: asArray(raw.openQuestions),
    related: asArray(raw.related).map(value => slugify(value)).filter(Boolean),
  }
}

/** 解析模型输出：容忍 ```json 围栏、前后解释文字、尾逗号 */
export function parseJsonObject(text) {
  const source = String(text || '').replace(/^\uFEFF/, '').trim()
  if (!source) return null
  const fenced = source.match(/```(?:json)?\s*([\s\S]*?)```/i)
  const body = fenced ? fenced[1].trim() : source
  const start = body.indexOf('{')
  const end = body.lastIndexOf('}')
  if (start < 0 || end <= start) return null
  const candidate = body.slice(start, end + 1)
  const attempts = [candidate, candidate.replace(/,\s*([}\]])/g, '$1')]
  for (const attempt of attempts) {
    try {
      const parsed = JSON.parse(attempt)
      if (Array.isArray(parsed)) return { dossiers: parsed }
      if (parsed && Array.isArray(parsed.dossiers)) return parsed
      return null
    } catch (_) {}
  }
  return null
}

/** 引文门禁：逐条回到来源 content 精确匹配，返回失败清单 */
export function checkDossierQuotes(dossiers = [], sourceIndex = {}) {
  const fails = []
  for (const dossier of dossiers) {
    for (const claim of dossier.claims || []) {
      const section = sourceIndex[claim.source?.sectionKey]
      if (!section) {
        fails.push({ dossierId: dossier.id, claimId: claim.id, reason: '来源 sectionKey 不存在' })
        continue
      }
      const result = matchLoreQuote(section.content, claim.quote)
      if (!result.ok) fails.push({ dossierId: dossier.id, claimId: claim.id, reason: result.reason, quote: claim.quote })
    }
  }
  return fails
}

/** 合并：已有 reviewed 条目优先；生成的同 id 条目跳过，避免覆盖人工结论 */
export function mergeDossiers(existing = [], generated = [], options = {}) {
  const byId = new Map(existing.map(item => [item.id, item]))
  const added = []
  const skipped = []
  for (const dossier of generated) {
    if (byId.has(dossier.id)) {
      skipped.push(dossier.id)
      continue
    }
    byId.set(dossier.id, dossier)
    added.push(dossier)
  }
  const merged = sortLoreDossiers([...byId.values()])
  // 清掉指向不存在条目的 related，结构校验才不会因生成顺序失败
  const ids = new Set(merged.map(item => item.id))
  for (const dossier of merged) {
    dossier.related = (dossier.related || []).filter(id => ids.has(id) && id !== dossier.id)
  }
  return { merged, added, skipped, ...options }
}

export function buildGenerationPrompt({ pageTitle, pageKey, sections }) {
  const blocks = sections.map(section => [
    `### sectionKey: ${section.sectionKey}`,
    `标题：${section.title || '（无标题）'}`,
    'content:',
    section.content,
  ].join('\n'))
  const user = [
    `页面：${pageTitle || pageKey}（pageKey: ${pageKey}）`,
    '',
    '请只基于以下章节整理认知层条目。sectionKey 必须原样使用。',
    '',
    blocks.join('\n\n---\n\n'),
    '',
    '现在输出 JSON。',
  ].join('\n')
  return { system: GENERATION_SYSTEM_PROMPT, user }
}

/** 按字符数把 sections 装箱；单节超限时保留完整内容并给出警告 */
export function packSections(sections = [], maxChars = 24000) {
  const chunks = []
  let current = []
  let size = 0
  for (const section of sections) {
    const length = String(section.content || '').length
    if (current.length && size + length > maxChars) {
      chunks.push(current)
      current = []
      size = 0
    }
    current.push(section)
    size += length
  }
  if (current.length) chunks.push(current)
  return chunks.map(chunk => ({
    sections: chunk,
    oversized: chunk.some(section => String(section.content || '').length > maxChars),
  }))
}
