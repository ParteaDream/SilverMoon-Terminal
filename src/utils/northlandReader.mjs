// ═════════════════════════════════════════════════════════════════
// northlandReader.mjs — 北陆图书馆的正文解析（纯逻辑，可 node 单测）
//
// 存进 northland_entries.content 的是 Markdown 风格文本（见
// electron/northland-crawl.cjs 的 cleanWikiSection）：### 小节、- 列表、
// > 引用、--- 分隔线，以及 **粗体** / *斜体* / [文字](链接)。
//
// 这里把它切成渲染块，并提供行内 token 与搜索高亮切分；
// 组件只负责把 block/token 画出来，不再自己写正则。
// ═════════════════════════════════════════════════════════════════

const LIST_RE = /^(\s*)[-*+]\s+(.*)$/
const ORDERED_RE = /^(\s*)\d+[.)]\s+(.*)$/
const HEADING_RE = /^###\s+(.*)$/
const QUOTE_RE = /^>\s?(.*)$/
const HR_RE = /^---+$/
const TABLE_ROW_RE = /^\|.*\|$/

/** 正文 → 块序列 */
export function parseNorthlandContent(content) {
  const blocks = []
  const lines = String(content == null ? '' : content).replace(/\r\n?/g, '\n').split('\n')
  let paragraph = []
  let list = null

  const flushParagraph = () => {
    if (paragraph.length === 0) return
    blocks.push({ type: 'paragraph', lines: paragraph })
    paragraph = []
  }
  const flushList = () => {
    if (!list) return
    blocks.push(list)
    list = null
  }
  const flush = () => { flushParagraph(); flushList() }

  for (let lineIndex = 0; lineIndex < lines.length; lineIndex++) {
    const raw = lines[lineIndex]
    const line = raw.replace(/[ \t\u00a0]+$/g, '')
    if (!line.trim()) { flush(); continue }

    const heading = HEADING_RE.exec(line)
    if (heading) {
      flush()
      blocks.push({ type: 'heading', text: heading[1].trim() })
      continue
    }
    if (HR_RE.test(line.trim())) {
      flush()
      blocks.push({ type: 'hr' })
      continue
    }

    // Markdown 表格块：| a | b | / | --- | --- | / | c | d |
    if (TABLE_ROW_RE.test(line.trim())) {
      flush()
      const tableRows = []
      while (lineIndex < lines.length && TABLE_ROW_RE.test(lines[lineIndex].trim())) {
        const row = lines[lineIndex].trim().replace(/^\|/, '').replace(/\|$/, '')
        tableRows.push(row.split('|').map(cell => cell.trim()))
        lineIndex++
      }
      lineIndex-- // 补偿外层 for 的 ++
      const isSeparator = row => row.length > 0 && row.every(cell => !cell || /^:?-{3,}:?$/.test(cell))
      const headers = tableRows[0] || []
      const bodyRows = tableRows.slice(1).filter(row => !isSeparator(row))
      blocks.push({ type: 'table', headers, rows: bodyRows })
      continue
    }

    const ordered = ORDERED_RE.exec(line)
    const bullet = LIST_RE.exec(line)
    const listMatch = ordered || bullet
    if (listMatch) {
      flushParagraph()
      const isOrdered = !!ordered
      if (!list || list.ordered !== isOrdered) {
        flushList()
        list = { type: 'list', ordered: isOrdered, items: [] }
      }
      const indent = Math.floor(listMatch[1].replace(/\t/g, '  ').length / 2)
      list.items.push({ text: listMatch[2].trim(), depth: Math.max(0, indent) })
      continue
    }
    const quote = QUOTE_RE.exec(line)
    if (quote) {
      flush()
      blocks.push({ type: 'quote', text: quote[1].trim() })
      continue
    }

    flushList()
    paragraph.push(line.trim())
  }
  flush()
  return blocks
}

// ── 行内 token ──────────────────────────────────────────────────

const SAFE_URL_RE = /^(?:https?:\/\/|mailto:)/i
const INLINE_RE = /(\*\*[^*\n]+\*\*|\*[^*\n]+\*|\[[^\]\n]+\]\([^)\s]+\))/g

/**
 * 行内标记 → token 序列：
 *   { type: 'text' | 'bold' | 'italic' | 'link', text, url? }
 */
export function tokenizeInline(text) {
  const source = String(text == null ? '' : text)
  const out = []
  let last = 0
  let m
  INLINE_RE.lastIndex = 0
  while ((m = INLINE_RE.exec(source)) !== null) {
    if (m.index > last) out.push({ type: 'text', text: source.slice(last, m.index) })
    const raw = m[0]
    if (raw.startsWith('**')) {
      out.push({ type: 'bold', text: raw.slice(2, -2) })
    } else if (raw.startsWith('*')) {
      out.push({ type: 'italic', text: raw.slice(1, -1) })
    } else {
      const link = /^\[([^\]]+)\]\(([^)\s]+)\)$/.exec(raw)
      if (link && SAFE_URL_RE.test(link[2])) out.push({ type: 'link', text: link[1], url: link[2] })
      else out.push({ type: 'text', text: raw })
    }
    last = m.index + raw.length
  }
  if (last < source.length) out.push({ type: 'text', text: source.slice(last) })
  return out.length ? out : [{ type: 'text', text: '' }]
}

function escapeRegExp(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/**
 * 搜索高亮切分。query 里的整串与各词都参与匹配；
 * 返回 [{ text, hit }]，组件对 hit 片段套 <mark>。
 */
export function splitHighlight(text, query) {
  const source = String(text == null ? '' : text)
  const q = String(query == null ? '' : query).trim()
  if (!q || !source) return [{ text: source, hit: false }]

  const terms = [...new Set([
    q,
    ...q.split(/\s+/).filter(term => term.length >= 2),
  ])].filter(Boolean).sort((a, b) => b.length - a.length)
  if (terms.length === 0) return [{ text: source, hit: false }]

  const re = new RegExp(`(${terms.map(escapeRegExp).join('|')})`, 'gi')
  const out = []
  let last = 0
  let m
  while ((m = re.exec(source)) !== null) {
    if (!m[0]) { re.lastIndex++; continue }
    if (m.index > last) out.push({ text: source.slice(last, m.index), hit: false })
    out.push({ text: m[0], hit: true })
    last = m.index + m[0].length
  }
  if (last < source.length) out.push({ text: source.slice(last), hit: false })
  return out.length ? out : [{ text: source, hit: false }]
}

/** 摘要/搜索结果预览：去掉 Markdown 标记 */
export function plainNorthlandText(value) {
  return String(value == null ? '' : value)
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/^\s*[-*+]\s+/gm, '')
    .replace(/^\s*\d+[.)]\s+/gm, '')
    .replace(/^\s*>\s?/gm, '')
    .replace(/^---+$/gm, '')
    .replace(/\*\*|~~|\*/g, '')
    .replace(/\s+/g, ' ')
    .trim()
}

/** 从完整内容里取包含 query 的一小段，用于搜索结果 */
export function excerptAround(content, query, max = 160) {
  const source = plainNorthlandText(content)
  if (!source) return ''
  const q = String(query || '').trim()
  if (!q) return source.length > max ? `${source.slice(0, max - 1)}…` : source
  const index = source.toLowerCase().indexOf(q.toLowerCase())
  if (index < 0) return source.length > max ? `${source.slice(0, max - 1)}…` : source
  const start = Math.max(0, index - Math.floor(max * 0.35))
  const end = Math.min(source.length, start + max)
  return `${start > 0 ? '…' : ''}${source.slice(start, end)}${end < source.length ? '…' : ''}`
}
