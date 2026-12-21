// ═════════════════════════════════════════════════════════════════
// questSearch —— 旅记「对话人」检索的纯逻辑（可 node 单测）
// -----------------------------------------------------------------
// 数据从主进程 `quest-speaker-index` 来：按「章节 × 说话人」聚合的台词数，
// 已由 main.js 解析 quest_steps.lines_json 算好，这里只做匹配与展示映射：
//   · 目录页：搜索框命中说话人名 → 过滤出「这个人在说话」的章节；
//   · 全局搜索：每个说话人一条聚合结果，点开落到 /quests?q=<名字>，
//     目录页用它预填搜索框，再由阅读页的「在本文中搜索」定位正文。
// 为什么不在全局搜索的持久化索引里塞台词文本：quest.db 有 28 万条台词，
// 索引会膨胀到几十 MB；说话人只有三千多个，聚合后是一张小表。
// ═════════════════════════════════════════════════════════════════
import { formatNumber } from './questMeta.mjs'

/** 搜索词归一：小写、折叠空白（中文按子串命中，不分词） */
export function normalizeQuestQuery(value) {
  return String(value ?? '').trim().toLowerCase().replace(/\s+/g, ' ')
}

/** 主进程行字段兼容 camelCase / snake_case，避免 IPC 字段一改就整片失效 */
function pick(row, ...keys) {
  if (!row) return undefined
  for (const key of keys) {
    if (row[key] !== undefined && row[key] !== null) return row[key]
  }
  return undefined
}

function rowRole(row) {
  return String(pick(row, 'role', 'speaker') || '').trim()
}

function rowChapterId(row) {
  return String(pick(row, 'chapterId', 'chapter_id') || '')
}

function rowLineCount(row) {
  return Number(pick(row, 'lineCount', 'line_count')) || 0
}

function rowQuestCount(row) {
  return Number(pick(row, 'questCount', 'quest_count')) || 0
}

function rowChapterTitle(row) {
  return String(pick(row, 'chapterTitle', 'chapter_title') || '')
}

function byLinesThenName(a, b) {
  return b.lineCount - a.lineCount || a.role.localeCompare(b.role, 'zh-Hans-CN')
}

/**
 * 按搜索词匹配说话人，并聚合到章节。
 * @param {Array} rows `quest-speaker-index` 返回的行
 * @param {string} query 搜索词
 * @returns {Map<string, Array<{role:string,lineCount:number,questCount:number}>>}
 *          chapterId → 该章命中的说话人（台词多者在前）
 */
export function matchSpeakerChapters(rows, query) {
  const keyword = normalizeQuestQuery(query)
  const hits = new Map()
  if (!keyword) return hits
  for (const row of Array.isArray(rows) ? rows : []) {
    const role = rowRole(row)
    const chapterId = rowChapterId(row)
    if (!role || !chapterId) continue
    if (!role.toLowerCase().includes(keyword)) continue
    const list = hits.get(chapterId) || []
    list.push({ role, lineCount: rowLineCount(row), questCount: rowQuestCount(row) })
    hits.set(chapterId, list)
  }
  for (const list of hits.values()) list.sort(byLinesThenName)
  return hits
}

/**
 * 目录卡片上的「对话人」摘要，例如「凯亚 ×12、派蒙 ×3 等 4 位」。
 * @param {Array} hits matchSpeakerChapters 的一章命中列表
 * @param {number} limit 最多列几个名字
 */
export function describeSpeakerHits(hits, limit = 2) {
  const list = Array.isArray(hits) ? hits : []
  if (list.length === 0) return ''
  const visible = list.slice(0, Math.max(1, limit))
  const shown = visible.map(hit => `${hit.role} ×${formatNumber(hit.lineCount)}`).join('、')
  return visible.length < list.length ? `${shown} 等 ${list.length} 位` : shown
}

/**
 * 全局搜索条目：每个说话人一条，跨章节聚合台词数与代表章节。
 * 点开落到旅记目录（`/quests?q=<名字>`），由目录页筛出对应章节。
 * @param {Array} rows `quest-speaker-index` 返回的行
 */
export function buildQuestSpeakerSearchItems(rows) {
  const roles = new Map()
  for (const row of Array.isArray(rows) ? rows : []) {
    const role = rowRole(row)
    // 没有章节归属的行无法跳转，直接丢弃（主进程正常不会产出这种行）
    const chapterId = rowChapterId(row)
    if (!role || !chapterId) continue
    let entry = roles.get(role)
    if (!entry) {
      entry = { role, lineCount: 0, chapters: [] }
      roles.set(role, entry)
    }
    const lineCount = rowLineCount(row)
    entry.lineCount += lineCount
    entry.chapters.push({ chapterId, title: rowChapterTitle(row), lineCount })
  }
  return [...roles.values()]
    .sort((a, b) => b.lineCount - a.lineCount || a.role.localeCompare(b.role, 'zh-Hans-CN'))
    .map(entry => {
      const chapters = entry.chapters.slice().sort((a, b) => b.lineCount - a.lineCount || a.chapterId.localeCompare(b.chapterId))
      const samples = chapters.map(chapter => chapter.title).filter(Boolean).slice(0, 3)
      return {
        id: `quest-speaker:${encodeURIComponent(entry.role)}`,
        category: 'quests',
        title: entry.role,
        subtitle: '旅记 · 对话人',
        description: `在 ${chapters.length} 个章节 · ${formatNumber(entry.lineCount)} 条台词中出现${samples.length ? `：${samples.join('、')}` : ''}`,
        badge: '对话人',
        keywords: [entry.role],
        route: `/quests?q=${encodeURIComponent(entry.role)}`,
      }
    })
}
