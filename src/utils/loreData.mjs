// ── 世界观认知层：数据装载与查询入口 ─────────────────────────────
// 数据在 src/data/lore/：dossiers.json 是「主张 + 原文引文 + 来源 + 置信度」条目，
// skeleton.json 是每次请求都会注入的世界观骨架。两者都由 scripts/build-lore-index.mjs
// 生成/校验；这里只做装载与面向 AI 的轻量封装。

import dossierData from '../data/lore/dossiers.json' with { type: 'json' }
import skeletonData from '../data/lore/skeleton.json' with { type: 'json' }
import {
  LORE_TOOL_NAMES,
  buildLorePromptBlock,
  buildLoreQuestionHint,
  formatLoreDossier,
  formatLoreSearchResults,
  searchLoreDossiers,
  sortLoreDossiers,
  summarizeLoreData,
  validateLoreData,
} from './loreIndex.mjs'

export const LORE_DATA = dossierData
export const LORE_SKELETON = skeletonData
// 目录顺序在装载时统一成「旅记章节 → 任务 → 步骤，日月全事随后」，
// 界面、AI 提示块与工具列表共用同一份顺序，不在各组件里各排一次。
export const LORE_DOSSIERS = sortLoreDossiers(Array.isArray(dossierData?.dossiers) ? dossierData.dossiers : [])
export const LORE_STATS = summarizeLoreData(dossierData)
export const LORE_VALIDATION = validateLoreData(dossierData, { checkQuote: false })
export const LORE_PROMPT_BLOCK = buildLorePromptBlock(LORE_DOSSIERS, LORE_SKELETON, { maxChars: 16000 })
export const LORE_PROMPT_CHARS = LORE_PROMPT_BLOCK.length
export { LORE_TOOL_NAMES }

const DOSSIER_BY_ID = new Map(LORE_DOSSIERS.map(dossier => [dossier.id, dossier]))

if (import.meta.env?.DEV && !LORE_VALIDATION.ok) {
  console.warn('[lore] 认知层数据未通过校验：', LORE_VALIDATION.errors)
}

export function getLoreDossier(id) {
  return DOSSIER_BY_ID.get(String(id || '').trim()) || null
}

export function listLoreDossiers(options = {}) {
  const category = String(options.category || '').trim()
  const list = category ? LORE_DOSSIERS.filter(item => item.category === category) : LORE_DOSSIERS
  return list.map(item => ({
    id: item.id,
    title: item.title,
    category: item.category,
    status: item.status,
    summary: item.summary,
    claimCount: (item.claims || []).length,
  }))
}

/** 检索：只返回目录级结果，正文交给 readLoreDossier */
export function searchLore(query, options = {}) {
  const limit = Math.max(1, Math.min(40, Number(options.limit) || 6))
  const category = String(options.category || '').trim() || undefined
  const results = searchLoreDossiers(LORE_DOSSIERS, query, { limit, category })
  return formatLoreSearchResults(results)
}

/** 读取单条目完整证据链；id 不存在时返回 null */
export function readLoreDossier(id, options = {}) {
  const dossier = getLoreDossier(id)
  if (!dossier) return null
  return formatLoreDossier(dossier, { maxQuoteChars: Math.max(120, Number(options.maxQuoteChars) || 420) })
}

/** 首轮预检索提示：只给 id 与一句话概述，不替代 read */
export function buildLoreTurnHint(question) {
  return buildLoreQuestionHint(LORE_DOSSIERS, question, 3)
}
