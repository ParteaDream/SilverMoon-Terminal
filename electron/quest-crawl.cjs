// ═════════════════════════════════════════════════════════════════
// quest-crawl —— 旅记（gi.yatta.moe 任务档案）纯解析器
// -----------------------------------------------------------------
// 这里只做「JSON → 结构化数据」的转换，不碰网络、不碰数据库，
// 因此可以直接用 node 单测。主进程的同步 IPC 与构建脚本共用这一层。
//
// 站点结构（2026-10 实测）：
//   /api/v2/chs/quest        → { data: { items: { [id]: chapter } } }
//   /api/v2/chs/quest/<id>   → { data: { info, storyList } }
// chapter 是「任务章节」（如 第一章 第一幕），storyList 里的每一项
// 才是游戏里的一个任务；每个任务下按 story 步骤组织对话。
// ═════════════════════════════════════════════════════════════════

'use strict'

const SITE = 'https://gi.yatta.moe'
const QUEST_TYPES = [
  { key: 'aq', label: '魔神任务', short: '魔神', order: 1 },
  { key: 'lq', label: '传说任务', short: '传说', order: 2 },
  { key: 'eq', label: '活动任务', short: '活动', order: 3 },
  { key: 'wq', label: '世界任务', short: '世界', order: 4 },
  { key: 'iq', label: '委托', short: '委托', order: 5 },
]
const QUEST_TYPE_KEYS = QUEST_TYPES.map(t => t.key)
const QUEST_TYPE_LABEL = Object.fromEntries(QUEST_TYPES.map(t => [t.key, t.label]))

function asObject(value) {
  return value && typeof value === 'object' ? value : {}
}

function toNumber(value, fallback = 0) {
  const n = Number(value)
  return Number.isFinite(n) ? n : fallback
}

/** 按对象 key 的数值顺序取出 [key, value]；非数字 key 排到最后。 */
function sortedEntries(obj) {
  const entries = Object.entries(asObject(obj))
  return entries.sort((a, b) => {
    const na = Number(a[0]), nb = Number(b[0])
    const fa = Number.isFinite(na), fb = Number.isFinite(nb)
    if (fa && fb) return na - nb || a[0].localeCompare(b[0])
    if (fa) return -1
    if (fb) return 1
    return String(a[0]).localeCompare(String(b[0]))
  })
}

/** 把 text（字符串 / 数组 / 单条对象）统一成台词数组。 */
function readTextEntries(raw) {
  if (typeof raw === 'string') return raw ? [{ text: raw }] : []
  if (Array.isArray(raw)) {
    const out = []
    for (const item of raw) {
      if (typeof item === 'string') { if (item) out.push({ text: item }) }
      else if (item && typeof item === 'object' && typeof item.text === 'string' && item.text) {
        out.push({ text: item.text })
      }
    }
    return out
  }
  if (raw && typeof raw === 'object' && typeof raw.text === 'string' && raw.text) {
    return [{ text: raw.text }]
  }
  return []
}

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

function normalizeLineText(text) {
  return String(text || '')
    .replace(/^[#＃]+\s*/, '')
    .replace(/\{([A-Z0-9_]+)#[A-Z0-9_]+\[([^|\]]*)\|([^\]]*)\]\}/g, (_m, _who, male, female) => resolvePronoun(male) || resolvePronoun(female))
    .replace(/\{([A-Z0-9_]+)#[A-Z0-9_]+\[([^\]]*)\]\}/g, (_m, _who, value) => resolvePronoun(String(value || '').split('|')[0]))
    .replace(/\{NICKNAME\}/g, '旅行者')
    .replace(/\{[A-Z0-9_]+#[A-Z0-9_]+\}/g, '')
    .replace(/\{[A-Z0-9_]+\}/g, '')
    .replace(/<[^>]*>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, '&')
    .replace(/\u00a0/g, ' ')
    .replace(/[ \t]+\n/g, '\n')
    .trim()
}

/** 把 text（含 next 的条目）统一成 [{ text, next }]，保留节点指向。 */
function readDialogEntries(raw) {
  const out = []
  const push = (item) => {
    if (typeof item === 'string') {
      if (item.trim()) out.push({ text: item, next: '' })
      return
    }
    if (item && typeof item === 'object' && typeof item.text === 'string' && item.text.trim()) {
      out.push({ text: item.text, next: item.next == null ? '' : String(item.next) })
    }
  }
  if (Array.isArray(raw)) raw.forEach(push)
  else if (typeof raw === 'string' || (raw && typeof raw === 'object')) push(raw)
  return out
}

const END_NODE = new Set(['', 'finish', 'finish()', 'null', 'undefined'])

function nodeNext(value) {
  const next = value == null ? '' : String(value)
  return END_NODE.has(next) ? '' : next
}

/**
 * 一个 taskData / narratorData 块 → 按 next 图遍历后的节点序列。
 * 站点把选项节点（MultiDialog）追加在 items 末尾、并按 next 跳转，
 * 因此不能按 key 顺序直接铺平；必须从「没有被任何节点指向」的入口开始走。
 */
function buildBlockNodes(block) {
  const items = asObject(block.items)
  const nodes = []
  const byKey = new Map()
  const add = (node) => { nodes.push(node); byKey.set(String(node.dialogKey), node) }
  for (const [key, item] of sortedEntries(items)) {
    if (!item || typeof item !== 'object') continue
    const role = normalizeLineText(item.role || '')
    const black = !!item.isBlackScreen
    const entries = readDialogEntries(item.text)
    if (!entries.length) continue
    const distinctNext = [...new Set(entries.map(e => nodeNext(e.next)).filter(Boolean))]
    const isChoice = item.type === 'MultiDialog' && entries.length > 1 && distinctNext.length > 1
    if (isChoice) {
      add({
        dialogKey: key,
        role: role || '旅人',
        text: '',
        black,
        next: '',
        options: entries.map(e => ({ text: normalizeLineText(e.text), next: nodeNext(e.next) })).filter(o => o.text),
        type: String(item.type || ''),
        kind: 'choice',
      })
      continue
    }
    entries.forEach((entry, index) => {
      const lineKey = entries.length > 1 ? `${key}#${index}` : key
      const next = index < entries.length - 1 ? `${key}#${index + 1}` : nodeNext(entry.next)
      add({
        dialogKey: lineKey,
        role,
        text: normalizeLineText(entry.text),
        black,
        next,
        options: [],
        type: String(item.type || ''),
        kind: 'dialog',
      })
    })
  }
  if (!nodes.length) return nodes

  const referenced = new Set()
  for (const node of nodes) {
    if (node.next) referenced.add(String(node.next))
    for (const option of node.options || []) if (option.next) referenced.add(String(option.next))
  }
  const entries = nodes.filter(node => !referenced.has(String(node.dialogKey)))
  const starts = entries.length ? entries : [nodes[0]]

  const ordered = []
  const visited = new Set()
  const visit = (key, depth) => {
    if (!key || depth > 4000) return
    const k = String(key)
    if (visited.has(k)) return
    const node = byKey.get(k)
    if (!node) return
    visited.add(k)
    ordered.push(node)
    if (node.options && node.options.length) {
      for (const option of node.options) visit(option.next, depth + 1)
      return
    }
    visit(node.next, depth + 1)
  }
  for (const start of starts) visit(start.dialogKey, 0)
  for (const node of nodes) if (!visited.has(String(node.dialogKey))) ordered.push(node)
  return ordered
}

/** 单个 taskData / narratorData 块内的对话（已按 next 图排序）。 */
function readBlockLines(block) {
  return buildBlockNodes(block)
}

/** 步骤：taskData 可能有多段，narratorData 是旁白/黑屏。 */
function readStepLines(step) {
  const lines = []
  const collect = (block, kind) => {
    if (!block || typeof block !== 'object') return
    for (const line of readBlockLines(block)) lines.push({ ...line, kind: line.kind === 'choice' ? 'choice' : kind })
  }
  if (Array.isArray(step.taskData)) for (const block of step.taskData) collect(block, 'dialog')
  if (Array.isArray(step.narratorData)) for (const block of step.narratorData) collect(block, 'narrator')
  return lines
}

function normalizeReward(reward) {
  const out = []
  for (const [, item] of sortedEntries(reward)) {
    if (!item || typeof item !== 'object') continue
    out.push({
      id: toNumber(item.id),
      icon: String(item.icon || ''),
      type: String(item.type || ''),
      rank: toNumber(item.rank),
      count: toNumber(item.count),
    })
  }
  return out
}

/** 任务章节索引（/api/v2/chs/quest）→ 目录行。 */
function parseQuestIndex(payload) {
  const data = asObject(payload && payload.data ? payload.data : payload)
  const items = asObject(data.items)
  const chapters = []
  for (const [, raw] of sortedEntries(items)) {
    if (!raw || typeof raw !== 'object') continue
    const id = toNumber(raw.id)
    if (!id) continue
    chapters.push({
      id,
      type: QUEST_TYPE_LABEL[raw.type] ? raw.type : 'oq',
      chapterNum: String(raw.chapterNum || ''),
      chapterTitle: String(raw.chapterTitle || ''),
      chapterIcon: String(raw.chapterIcon || ''),
      chapterImageTitle: String(raw.chapterImageTitle || ''),
      route: String(raw.route || ''),
      chapterCount: Math.max(1, toNumber(raw.chapterCount, 1)),
    })
  }
  const counts = {}
  for (const type of QUEST_TYPE_KEYS) counts[type] = chapters.filter(c => c.type === type).length
  counts.oq = chapters.filter(c => c.type === 'oq').length
  return { chapters, counts, total: chapters.length }
}

/**
 * 任务详情（/api/v2/chs/quest/<id>）→ 章节结构。
 * 返回 { info, quests, stats }，quests[i].steps[j].lines 可直接入库。
 */
function parseQuestDetail(payload, fallbackInfo) {
  const data = asObject(payload && payload.data ? payload.data : payload)
  const info = { ...asObject(fallbackInfo), ...asObject(data.info) }
  const quests = []
  let totalSteps = 0
  let totalLines = 0
  let totalChars = 0

  for (const [questOrder, [, rawQuest]] of sortedEntries(data.storyList).entries()) {
    if (!rawQuest || typeof rawQuest !== 'object') continue
    const questInfo = asObject(rawQuest.info)
    const questId = toNumber(rawQuest.id || questInfo.id)
    const steps = []
    for (const [stepOrder, [, rawStep]] of sortedEntries(rawQuest.story).entries()) {
      if (!rawStep || typeof rawStep !== 'object') continue
      const lines = readStepLines(rawStep)
      const chars = lines.reduce((sum, line) => sum + line.text.length, 0)
      totalLines += lines.length
      totalChars += chars
      steps.push({
        id: toNumber(rawStep.id),
        stepIndex: stepOrder,
        title: normalizeLineText(String(rawStep.title || '').replace(/\s*\$HIDDEN\b/gi, '').replace(/\s*#HIDDEN\b/gi, '')),
        description: normalizeLineText(rawStep.stepDescription || ''),
        hidden: !!rawStep.isHidden,
        lines,
        charCount: chars,
      })
      totalSteps += 1
    }
    quests.push({
      id: questId,
      sortIndex: questOrder,
      title: normalizeLineText(questInfo.title || ''),
      description: normalizeLineText(questInfo.description || ''),
      reward: normalizeReward(rawQuest.reward),
      npcList: Array.isArray(rawQuest.npcList) ? rawQuest.npcList : [],
      steps,
      lineCount: steps.reduce((sum, s) => sum + s.lines.length, 0),
      charCount: steps.reduce((sum, s) => sum + s.charCount, 0),
    })
  }

  return {
    id: toNumber(info.id),
    type: String(info.type || 'oq'),
    chapterNum: String(info.chapterNum || ''),
    chapterTitle: String(info.chapterTitle || ''),
    chapterIcon: String(info.chapterIcon || ''),
    chapterImageTitle: String(info.chapterImageTitle || ''),
    route: String(info.route || ''),
    quests,
    stats: {
      questCount: quests.length,
      stepCount: totalSteps,
      lineCount: totalLines,
      charCount: totalChars,
    },
  }
}

/** 章节标题的排序键：先类型顺序，再按站点 id。 */
function catalogSortOrder(chapter) {
  const type = QUEST_TYPES.find(t => t.key === chapter.type)
  return (type ? type.order : 99) * 1e7 + toNumber(chapter.id)
}

/** 生成稳定、可读的章节 slug（仅用于前端 state / 锚点）。 */
function chapterSlug(chapter) {
  return `${chapter.type || 'oq'}-${chapter.id}`
}

/** 章节图标资源名 → 是否是可内置的小图标。 */
function chapterIconFile(icon) {
  if (!icon || !/^UI_ChapterIcon_[A-Za-z0-9_]+$/.test(icon)) return ''
  return `${icon}.png`
}

/**
 * 选择本次要同步的章节。
 * 默认只补 quest.db 里还没有的章节；full 时才重爬全部。
 * 目录与正文库用同一套数字 id，这里统一转成 Number 再比较。
 */
function selectQuestSyncTargets(chapters, syncedIds, { full = false } = {}) {
  const list = Array.isArray(chapters) ? chapters : []
  if (full) return { targets: list, upToDate: false }
  const synced = new Set(Array.from(syncedIds || [], id => Number(id)))
  const targets = list.filter(chapter => !synced.has(Number(chapter.id)))
  return { targets, upToDate: targets.length === 0 }
}

/**
 * 线上目录索引里本地目录尚未收录的章节。
 * 只返回新增行，避免 INSERT OR REPLACE 把已同步章节的统计清零。
 */
function selectNewCatalogChapters(chapters, existingIds) {
  const list = Array.isArray(chapters) ? chapters : []
  const existing = new Set(Array.from(existingIds || [], id => Number(id)))
  return list
    .filter(chapter => chapter && !existing.has(Number(chapter.id)))
    .map(chapter => ({ ...chapter, sort_order: catalogSortOrder(chapter) }))
}

/**
 * 目录索引 URL。站点前端会给所有 API 带上 vh 版本参数；yatta 的 CDN
 * 对同一 URL 缓存 16 天，同步时用唯一值强制回源，否则会拿到旧目录。
 */
function questIndexUrl(version = Date.now()) {
  return `${SITE}/api/v2/chs/quest?vh=${encodeURIComponent(String(version))}`
}

module.exports = {
  SITE,
  QUEST_TYPES,
  QUEST_TYPE_KEYS,
  QUEST_TYPE_LABEL,
  parseQuestIndex,
  parseQuestDetail,
  catalogSortOrder,
  chapterSlug,
  chapterIconFile,
  selectQuestSyncTargets,
  selectNewCatalogChapters,
  questIndexUrl,
  _internal: { sortedEntries, readTextEntries, readDialogEntries, buildBlockNodes, readBlockLines, readStepLines, normalizeLineText },
}
