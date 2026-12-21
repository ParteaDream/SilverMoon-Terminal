// ═════════════════════════════════════════════════════════════════
// questMeta —— 旅记的前端元数据（纯逻辑，可 node 单测）
// -----------------------------------------------------------------
// 与 electron/quest-crawl.cjs 的 QUEST_TYPES 保持同名；这里不 import
// 主进程模块（Vite 不能打包 CJS），因此单独维护一份轻量映射。
// ═════════════════════════════════════════════════════════════════

export const QUEST_TYPES = [
  { key: 'aq', label: '魔神任务', short: '魔神', tone: 'text-amber-200 bg-amber-500/10 border-amber-500/25' },
  { key: 'lq', label: '传说任务', short: '传说', tone: 'text-violet-200 bg-violet-500/10 border-violet-500/25' },
  { key: 'eq', label: '活动任务', short: '活动', tone: 'text-emerald-200 bg-emerald-500/10 border-emerald-500/25' },
  { key: 'wq', label: '世界任务', short: '世界', tone: 'text-sky-200 bg-sky-500/10 border-sky-500/25' },
  { key: 'iq', label: '委托', short: '委托', tone: 'text-rose-200 bg-rose-500/10 border-rose-500/25' },
]
export const QUEST_TYPE_KEYS = QUEST_TYPES.map(t => t.key)
const TYPE_BY_KEY = Object.fromEntries(QUEST_TYPES.map(t => [t.key, t]))

export function questType(key) {
  return TYPE_BY_KEY[key] || { key: key || 'oq', label: '其他任务', short: '其他', tone: 'text-surface-300 bg-surface-700/30 border-white/10' }
}

/** 章节图标：优先从图包读取（local-media 按文件名递归定位，扩展名不限）。 */
export function questIconUrl(icon) {
  if (!icon || !/^UI_ChapterIcon_[A-Za-z0-9_]+$/.test(icon)) return null
  return `local-media://${icon}`
}

/** 内置图标缺失时的远程兜底（站点图标可能较大，只在失败后请求一次）。 */
export function questIconRemoteUrl(icon) {
  if (!icon || !/^UI_ChapterIcon_[A-Za-z0-9_]+$/.test(icon)) return ''
  return `https://gi.yatta.moe/assets/UI/chapter/${icon}.png`
}

export function formatNumber(n) {
  const value = Number(n) || 0
  return value >= 10000 ? `${(value / 10000).toFixed(1).replace(/\.0$/, '')} 万` : String(value)
}

export function questArchiveUrl(site, id) {
  const base = String(site || 'https://gi.yatta.moe').replace(/\/+$/, '')
  if (/\/archive\/quest$/.test(base)) return `${base}/${Number(id) || 0}`
  return `${base}/chs/archive/quest/${Number(id) || 0}`
}

/** 阅读页「复制引用」：标题 + 章节 + 链接。 */
export function buildQuestCitation({ chapter, site } = {}) {
  if (!chapter) return ''
  const type = questType(chapter.type).label
  const num = chapter.chapter_num ? `（${chapter.chapter_num}）` : ''
  return `「旅记」《${chapter.title || '未命名章节'}》${type}${num}\n${questArchiveUrl(site, chapter.id)}`
}

/** 阅读页「问 AI」：带上下文但不自动发送。 */
export function buildQuestAiPrompt({ chapter, quest, step, site } = {}) {
  if (!chapter) return ''
  const where = [chapter.chapter_num, chapter.title].filter(Boolean).join(' · ')
  const detail = [quest?.title, step?.title].filter(Boolean).join(' / ')
  return [
    `请结合「旅记」中《${chapter.title}》${where && where !== chapter.title ? `（${where}）` : ''}${detail ? `「${detail}」` : ''}的原文，`,
    '回答：',
    '',
    `（来源：${questArchiveUrl(site, chapter.id)}）`,
  ].join('')
}

/** 台词角色 → 稳定的气泡配色（同一角色同名同色）。 */
const ROLE_TONES = [
  'text-sky-200 border-sky-400/30 bg-sky-500/5',
  'text-amber-200 border-amber-400/30 bg-amber-500/5',
  'text-emerald-200 border-emerald-400/30 bg-emerald-500/5',
  'text-rose-200 border-rose-400/30 bg-rose-500/5',
  'text-violet-200 border-violet-400/30 bg-violet-500/5',
  'text-cyan-200 border-cyan-400/30 bg-cyan-500/5',
]
export function roleTone(role) {
  if (!role) return 'text-surface-400 border-white/5 bg-surface-800/30'
  let hash = 0
  for (let i = 0; i < role.length; i++) hash = (hash * 31 + role.charCodeAt(i)) >>> 0
  return ROLE_TONES[hash % ROLE_TONES.length]
}

/** 把 steps.lines_json 转回数组并容错。 */
/** 站点正文夹带的富文本标签（<color=#...> / <size=...>）在阅读与入库前统一剥离。 */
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

export function cleanQuestText(text) {
  let out = String(text ?? '')
    .replace(/^[#＃]+\s*/, '')
    .replace(/\s*\$HIDDEN\b/g, '')
    .replace(/\s*#HIDDEN\b/g, '')
    .replace(/<[^>]*>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, '&')
  // 站点占位符：{NICKNAME}、{MATEAVATAR#SEXPRO[哥哥|姐姐]} 等。
  out = out
    .replace(/\{([A-Z0-9_]+)#[A-Z0-9_]+\[([^|\]]*)\|([^\]]*)\]\}/g, (_m, _who, male, female) => resolvePronoun(male) || resolvePronoun(female))
    .replace(/\{([A-Z0-9_]+)#[A-Z0-9_]+\[([^\]]*)\]\}/g, (_m, _who, value) => resolvePronoun(String(value || '').split('|')[0]))
    .replace(/\{NICKNAME\}/g, '旅行者')
    .replace(/\{[A-Z0-9_]+#[A-Z0-9_]+\}/g, '')
    .replace(/\{[A-Z0-9_]+\}/g, '')
  return out.trim()
}

/** 奖励图标：优先从图包读取，缺失时由组件回退到远程。 */
export function rewardIconUrl(icon) {
  if (!icon || !/^UI_[A-Za-z0-9_]+$/.test(icon)) return ''
  return `local-media://${icon}`
}

/** 内置奖励图标缺失时的远程兜底。 */
export function rewardIconRemoteUrl(icon) {
  if (!icon || !/^UI_[A-Za-z0-9_]+$/.test(icon)) return ''
  return `https://gi.yatta.moe/assets/UI/${icon}.png`
}

const REWARD_NAMES = {
  101: '角色经验',
  102: '冒险阅历',
  201: '原石',
  202: '摩拉',
  104001: '流浪者的经验',
  104002: '冒险家的经验',
  104003: '大英雄的经验',
  104011: '精锻用杂矿',
  104012: '精锻用良矿',
  104013: '精锻用魔矿',
}

export function rewardName(item) {
  if (!item) return ''
  if (item.name) return item.name
  return REWARD_NAMES[Number(item.id)] || ''
}
export function parseLines(json) {
  if (Array.isArray(json)) return json
  if (!json) return []
  try {
    const value = JSON.parse(json)
    return Array.isArray(value)
      ? value.map(line => {
        if (!line || typeof line !== 'object') return line
        const next = { ...line, text: cleanQuestText(line.text) }
        if (Array.isArray(line.options)) {
          next.options = line.options.map(option => ({ ...option, text: cleanQuestText(option.text) }))
        }
        return next
      })
      : []
  } catch (_) { return [] }
}

/**
 * 对话行的展示分组：
 * 连续同一角色合并；黑屏/旁白单独成块；alt>0 的分支用 or 标记。
 */
export function groupDialogLines(lines) {
  const groups = []
  for (const line of lines || []) {
    if (!line || !line.text) continue
    const narration = !!line.black || line.kind === 'narrator' || !line.role
    const previous = groups[groups.length - 1]
    const merge = !narration && !line.alt && previous && !previous.narration &&
      previous.role === (line.role || '') && !previous.items.some(item => item.alt)
    if (merge) previous.items.push(line)
    else groups.push({ role: line.role || '', narration, items: [line] })
  }
  return groups
}


/**
 * 把 lines_json 组装成按 next 图行走的阅读流。
 * - 旧数据（没有 dialogKey/next）按原顺序平铺；
 * - 选项节点就地插入，默认选中第 0 项，可切换；
 * - 合流节点只出现一次。
 */
export function buildQuestFlow(lines, picks = {}) {
  const nodes = (Array.isArray(lines) ? lines : []).filter(line => line && typeof line === 'object')
  if (!nodes.length) return []
  const graph = nodes.some(line => line.dialogKey && (
    (line.next && String(line.next) !== String(line.dialogKey)) || (Array.isArray(line.options) && line.options.length)
  ))
  if (!graph) return nodes.filter(line => line.text || line.kind === 'choice').map(line => ({ kind: 'line', line }))

  const byKey = new Map()
  for (const line of nodes) if (line.dialogKey) byKey.set(String(line.dialogKey), line)
  const referenced = new Set()
  for (const line of nodes) {
    if (line.next) referenced.add(String(line.next))
    for (const option of line.options || []) if (option.next) referenced.add(String(option.next))
  }
  const entries = nodes.filter(line => line.dialogKey && !referenced.has(String(line.dialogKey)))
  const starts = entries.length ? entries : [nodes[0]]

  const flow = []
  const visited = new Set()
  const walk = (key, depth, skipEchoText) => {
    if (!key || depth > 4000) return
    const k = String(key)
    if (visited.has(k)) return
    const node = byKey.get(k)
    if (!node) return
    visited.add(k)
    // 站点数据里，选项之后常紧跟一条文字相同的旅人台词（选项的回显）；
    // 选项按钮已经承载了这句话，跳过回显避免重复。
    if (skipEchoText && node.text === skipEchoText && (node.role === '旅人' || node.role === '旅行者' || node.role === 'Traveler')) {
      walk(node.next, depth + 1, '')
      return
    }
    if (Array.isArray(node.options) && node.options.length) {
      const selected = Object.prototype.hasOwnProperty.call(picks, k) ? picks[k] : 0
      flow.push({ kind: 'choice', node, selected })
      const option = node.options[selected]
      // 选项按钮本身就承载了旅行者的那句话，不再重复渲染气泡。
      if (option) walk(option.next, depth + 1, option.text)
      return
    }
    flow.push({ kind: 'line', line: node })
    walk(node.next, depth + 1, '')
  }
  for (const start of starts) walk(start.dialogKey, 0)
  return flow
}

/** 阅读流分组：连续同角色合并；选项块单独成组。 */
export function groupQuestFlow(flow) {
  const groups = []
  for (const item of flow || []) {
    if (item.kind === 'choice') { groups.push({ type: 'choice', ...item }); continue }
    const line = item.line
    if (!line || !line.text) continue
    const narration = !!line.black || line.kind === 'narrator' || !line.role
    const previous = groups[groups.length - 1]
    if (!line.fromChoice && previous?.type === 'lines' && previous.narration === narration && previous.role === (line.role || '')) {
      previous.items.push(line)
    } else {
      groups.push({ type: 'lines', role: line.role || '', narration, items: [line] })
    }
  }
  return groups
}
