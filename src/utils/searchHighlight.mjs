// ═════════════════════════════════════════════════════════════════
// searchHighlight.mjs — 全局搜索「点结果 → 打开条目 → 定位正文」的跨页信号
//
// 为什么用模块级单例而不是 URL 参数：
//   · 目标页可能是 /books/:id 这种两栏详情，也可能是阅读器 portal；
//   · 高亮只是「一次性动作」，不需要写进历史记录，返回时也不该再次高亮；
//   · SearchHighlightHost 在 App 顶层订阅，页面/阅读器晚挂载也能收到。
//
// query 是用户这次搜索框里的原串；extractHighlightNeedles() 负责拆成
// 「整串优先、词项兜底」的匹配串，供 DOM 查找与书籍卷定位共用。
// ═════════════════════════════════════════════════════════════════
import { useSyncExternalStore } from 'react'

let current = null
let seq = 0
const listeners = new Set()

function emit() {
  for (const fn of listeners) {
    try { fn() } catch (_) {}
  }
}

/** 记录一次「内容命中」的跳转；route 用于防止手动切页后被旧信号误高亮 */
export function setSearchHighlight({ query, route, category, itemId } = {}) {
  const q = String(query ?? '').trim()
  if (!q) {
    clearSearchHighlight()
    return null
  }
  current = {
    token: ++seq,
    query: q,
    route: String(route || ''),
    category: String(category || ''),
    itemId: String(itemId || ''),
  }
  emit()
  return current
}

export function clearSearchHighlight() {
  if (!current) return
  current = null
  emit()
}

export function getSearchHighlight() {
  return current
}

export function subscribeSearchHighlight(fn) {
  listeners.add(fn)
  return () => listeners.delete(fn)
}

/** 页面里读当前高亮信号（书籍详情用它在卷加载完后自动打开阅读器） */
export function useSearchHighlightPending() {
  return useSyncExternalStore(subscribeSearchHighlight, getSearchHighlight, getSearchHighlight)
}

const CJK_RE = /[\u3400-\u9fff]/

function normalizeQuery(q) {
  return String(q ?? '').trim().toLowerCase().replace(/\s+/g, ' ')
}

/**
 * 返回 { primary, fallback }：
 *   primary  —— 用户输入的整串，优先在正文里找这句原话；
 *   fallback —— 多词查询时拆开的词项（中文 ≥1 字、英文 ≥3 字，避免 "hu" 这种
 *               遍地都是的短串把整页刷满）。
 *
 * 注意中文单字（如「亥」）是合法搜索词：之前要求整串 ≥2 字，单字查询会得到
 * 空的 needle 列表，书籍不会自动翻到命中卷、SearchHighlightHost 也会直接退出，
 * 表现就是「跳到了目标页但什么都不定位」。单字只在 CJK 时放行，英文单字母
 * 仍要求 ≥2 个字符。
 */
export function extractHighlightNeedles(query) {
  const q = normalizeQuery(query)
  if (!q) return { primary: [], fallback: [] }
  const primaryMin = CJK_RE.test(q) ? 1 : 2
  const primary = q.length >= primaryMin ? [q] : []
  const fallback = []
  for (const term of q.split(' ')) {
    if (!term || term === q) continue
    const min = CJK_RE.test(term) ? 1 : 3
    if (term.length >= min) fallback.push(term)
  }
  // 没有空格时整串就是唯一匹配串；仍把它放进 primary，fallback 留空
  return { primary, fallback: [...new Set(fallback)] }
}

/** 供书籍详情判断某一卷正文是否包含搜索串（会先由调用方 plainText 去标记） */
export function textMatchesHighlight(text, query) {
  const { primary, fallback } = extractHighlightNeedles(query)
  const hay = String(text ?? '').toLowerCase()
  if (!hay) return false
  return [...primary, ...fallback].some(n => n && hay.includes(n))
}

/** 路由 path 是否就是这次高亮要落到的页面（忽略 query/hash） */
export function routeMatchesHighlight(route, pathname) {
  const path = String(route || '').split(/[?#]/)[0]
  return !!path && path === pathname
}
