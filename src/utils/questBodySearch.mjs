// ═════════════════════════════════════════════════════════════════
// questBodySearch —— 把主进程的旅记正文命中映射成全局搜索结果
// -----------------------------------------------------------------
// 主进程（electron/quest-content-search.cjs）只返回命中位置与一小段正文，
// 这里负责：
//   · 生成可读的标题 / 副标题（台词带说话人，步骤/任务简介带上下文）；
//   · 生成 /quests/<章节>?q=<词>&step=<锚点> 的定位路由；
//   · 打上 locate + locateId，交给 SearchHighlightHost 只高亮命中的步骤/任务块。
// 纯逻辑，可 node 单测。
// ═════════════════════════════════════════════════════════════════

import { cleanQuestText } from './questMeta.mjs'

const KIND_LABEL = {
  line: '台词',
  step: '步骤',
  quest: '任务简介',
}

function normalize(text) {
  return cleanQuestText(text).replace(/\s+/g, ' ').trim()
}

/** 截出包含检索词的窗口，避免整段几百字把结果行撑爆。 */
export function questBodySnippet(text, query, radius = 34) {
  const source = normalize(text)
  if (!source) return ''
  const needle = String(query || '').trim().toLowerCase()
  const lower = source.toLowerCase()
  // 多词查询里，命中词之间可能隔着别的文字；用最早出现的词定位窗口，
  // 否则英文 `kaeya treasure` 会退化成开头截断、结果里看不到检索词。
  const needles = [needle, ...needle.split(/\s+/)]
    .map(term => term.trim())
    .filter(Boolean)
  let at = -1
  let matchedLength = 0
  for (const term of needles) {
    const index = lower.indexOf(term)
    if (index >= 0 && (at < 0 || index < at)) {
      at = index
      matchedLength = term.length
    }
  }
  if (at < 0) return source.length > radius * 2 ? `${source.slice(0, radius * 2)}…` : source
  const start = Math.max(0, at - radius)
  const end = Math.min(source.length, at + Math.max(matchedLength, 1) + radius)
  return `${start > 0 ? '…' : ''}${source.slice(start, end)}${end < source.length ? '…' : ''}`
}

function lineTitle(hit, query) {
  const role = normalize(hit.role)
  const text = questBodySnippet(hit.text, query, 30)
  if (!text) return role
  return role ? `${role}：${text}` : text
}

function stepTitle(hit, query) {
  const title = normalize(hit.stepTitle)
  if (title) return title
  return questBodySnippet(hit.text, query, 30)
}

function questTitle(hit, query) {
  const title = normalize(hit.questTitle)
  if (title) return title
  return questBodySnippet(hit.text, query, 30)
}

function subtitleFor(hit) {
  const chapter = normalize(hit.chapterTitle)
  const quest = normalize(hit.questTitle)
  // 任务简介条目的标题就是任务名，副标题不再重复它
  const where = hit.kind === 'quest'
    ? chapter
    : [chapter, quest].filter(Boolean).join(' · ')
  const kind = KIND_LABEL[hit.kind] || KIND_LABEL.line
  const text = normalize(hit.text)
  const detail = hit.kind === 'line' ? '' : questBodySnippet(text, '', 24)
  return [where || '旅记', kind, detail].filter(Boolean).join(' · ')
}

/**
 * @param {Array} hits 主进程 quest-content-search 返回的 hits
 * @param {string} query 当前搜索词
 * @returns {Array} 可直接并入 buildSearchIndex 的条目
 */
export function buildQuestBodySearchItems(hits, query = '') {
  const q = String(query || '').trim()
  if (!q || !Array.isArray(hits)) return []
  const seen = new Set()
  const items = []
  for (const hit of hits) {
    if (!hit || !hit.chapterId || !hit.anchorId) continue
    if (seen.has(hit.anchorId)) continue
    const kind = hit.kind === 'step' || hit.kind === 'quest' ? hit.kind : 'line'
    const title = kind === 'quest'
      ? questTitle(hit, q)
      : kind === 'step' ? stepTitle(hit, q) : lineTitle(hit, q)
    if (!title) continue
    seen.add(hit.anchorId)
    const chapterTitle = normalize(hit.chapterTitle)
    const questTitleText = normalize(hit.questTitle)
    const stepTitleText = normalize(hit.stepTitle)
    const text = normalize(hit.text)
    const route = `/quests/${encodeURIComponent(hit.chapterId)}?q=${encodeURIComponent(q)}&step=${encodeURIComponent(hit.anchorId)}`
    items.push({
      id: `quest-body:${kind}:${hit.anchorId}`,
      category: 'quests',
      title,
      subtitle: subtitleFor(hit),
      description: kind === 'line' ? '' : text,
      keywords: [text, stepTitleText, questTitleText, chapterTitle, q].filter(Boolean),
      badge: '正文',
      icon: 'book-open-text',
      route,
      locate: true,
      locateId: hit.anchorId,
      meta: {
        kind,
        chapterId: String(hit.chapterId),
        questId: String(hit.questId || ''),
        stepIndex: Number.isFinite(Number(hit.stepIndex)) ? Number(hit.stepIndex) : -1,
        matchCount: Number(hit.matchCount) || 0,
      },
    })
  }
  return items
}

export { KIND_LABEL }
