// ═════════════════════════════════════════════════════════════════
// wisehallContent.mjs — 「日月全事」正文的纯逻辑解析
//
// 抓取器（electron/wisehall-crawl.cjs）把文章转成一套受控的
// Markdown 风格文本，块与块之间空一行：
//
//   普通段落
//   > 引用（可多行，保留换行）
//   | 表头 | 表头 |
//   | --- | --- |
//   | 单元格 | 单元格 |
//   ![图注](url){{red:图片说明}}
//   **粗体** / ^[3] 脚注 / {{black:被涂黑}} / {{red:红字}} / {{mid:小标题}}
//
// 这里只做「文本 → 块 / 行内 token」的纯函数转换，React 渲染在
// components/wisehall/WiseHallContent.jsx。放到 .mjs 是为了能被
// Node 单测直接 import。
// ═════════════════════════════════════════════════════════════════

const TABLE_SEPARATOR = /^\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?$/

function splitTableRow(line) {
  return String(line)
    .trim()
    .replace(/^\|/, '')
    .replace(/\|$/, '')
    .split('|')
    .map(cell => cell.trim())
}

function parseImageLine(line) {
  const match = String(line).match(/^!\[([^\]]*)\]\(([^)\s]+)\)\s*(.*)$/)
  if (!match) return null
  const rest = match[3].trim()
  const captionMatch = rest.match(/^\{\{red:([^{}]*)\}\}$/)
  return {
    alt: match[1] || '',
    url: match[2] || '',
    caption: captionMatch ? captionMatch[1] : rest,
  }
}

/**
 * 正文 → 块数组。
 * 返回的块：{ type: 'paragraph' | 'quote' | 'table' | 'image', ... }
 */
export function parseWisehallBlocks(content) {
  const text = String(content ?? '').replace(/\r\n/g, '\n').trim()
  if (!text) return []

  const blocks = []
  for (const chunk of text.split(/\n{2,}/)) {
    const lines = chunk.split('\n')
    const first = lines[0].trim()

    // 图片：允许图注与 {{red:...}} 跟在同一行
    if (first.startsWith('![')) {
      const image = parseImageLine(chunk.replace(/\n+/g, ' ').trim())
      if (image) {
        blocks.push({ type: 'image', ...image })
        continue
      }
    }

    // 引用块
    if (lines.every(line => line.trim().startsWith('>'))) {
      const quote = lines
        .map(line => line.replace(/^\s*>\s?/, ''))
        .join('\n')
        .replace(/^\n+|\n+$/g, '')
      if (quote) blocks.push({ type: 'quote', text: quote })
      continue
    }

    // 表格：首行是表头，第二行是分隔行
    if (first.startsWith('|') && lines.length >= 2 && TABLE_SEPARATOR.test(lines[1].trim())) {
      const headers = splitTableRow(lines[0])
      const rows = []
      for (const line of lines.slice(2)) {
        if (!line.trim().startsWith('|')) continue
        rows.push(splitTableRow(line))
      }
      blocks.push({ type: 'table', headers, rows })
      continue
    }

    // 独立成块的小标题（正常情况下抓取器会把它拆成 section，这里兜底）
    const mid = chunk.trim().match(/^\{\{mid:([^{}]*)\}\}$/)
    if (mid) {
      blocks.push({ type: 'subheading', text: mid[1] })
      continue
    }

    blocks.push({ type: 'paragraph', text: lines.join('\n') })
  }
  return blocks
}

const INLINE_PATTERN = /\*\*([^*]+)\*\*|\^\[(\d+)\]|\{\{black:([^{}]*)\}\}|\{\{red:([^{}]*)\}\}|\{\{mid:([^{}]*)\}\}/g

/**
 * 行内文本 → token 数组。
 * token：{ type: 'text' | 'bold' | 'footnote' | 'black' | 'red' | 'mid', text?, n? }
 */
export function tokenizeWisehallInline(text) {
  const source = String(text ?? '')
  const tokens = []
  let cursor = 0
  INLINE_PATTERN.lastIndex = 0
  let match
  while ((match = INLINE_PATTERN.exec(source))) {
    if (match.index > cursor) {
      tokens.push({ type: 'text', text: source.slice(cursor, match.index) })
    }
    if (match[1] !== undefined) tokens.push({ type: 'bold', text: match[1] })
    else if (match[2] !== undefined) tokens.push({ type: 'footnote', n: Number(match[2]) })
    else if (match[3] !== undefined) tokens.push({ type: 'black', text: match[3] })
    else if (match[4] !== undefined) tokens.push({ type: 'red', text: match[4] })
    else if (match[5] !== undefined) tokens.push({ type: 'mid', text: match[5] })
    cursor = match.index + match[0].length
  }
  if (cursor < source.length) tokens.push({ type: 'text', text: source.slice(cursor) })
  return tokens
}

/** 去掉行内标记，保留可读文字（脚注只保留编号） */
export function stripWisehallInline(text) {
  return String(text ?? '')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/\^\[(\d+)\]/g, '[$1]')
    .replace(/\{\{black:([^{}]*)\}\}/g, '$1')
    .replace(/\{\{red:([^{}]*)\}\}/g, '$1')
    .replace(/\{\{mid:([^{}]*)\}\}/g, '$1')
}

/** 整段正文 → 纯文字（摘要 / AI 检索关键词 / 复制引用用） */
export function plainWisehallText(content) {
  return parseWisehallBlocks(content)
    .map(block => {
      if (block.type === 'quote' || block.type === 'paragraph') return stripWisehallInline(block.text)
      if (block.type === 'subheading') return block.text
      if (block.type === 'image') return [block.alt, block.caption].filter(Boolean).join(' ')
      if (block.type === 'table') {
        return [block.headers, ...block.rows]
          .map(row => row.map(cell => stripWisehallInline(cell)).join(' '))
          .join(' ')
      }
      return ''
    })
    .join(' ')
    .replace(/\s+/g, ' ')
    .trim()
}

/** 本页在日月全事站内的地址（章节有锚点时带锚点） */
export function wisehallSectionUrl(page, section) {
  const base = page?.source_url || 'https://genshinlore.makotowu.cn/home.html'
  if (!section?.anchor) return base
  return `${base}#${encodeURIComponent(section.anchor)}`
}

/**
 * 日月全事的图片地址（国家卡 bg_image / char_image 等）。
 *
 * 抓取器存库时已经把站内相对路径补成了绝对地址（见 wisehall-crawl.cjs 的
 * cssUrl），所以这里**先判断是否已是绝对地址**：再无条件拼一次站点前缀会得到
 * `https://站https//站/img/...`，浏览器会把它解析成 host=站https 的坏地址，
 * 控制台报 net::ERR_NAME_NOT_RESOLVED，国家卡背景图全丢。
 */
export function wisehallAssetUrl(value, site = 'https://genshinlore.makotowu.cn') {
  const raw = String(value ?? '').trim()
  if (!raw) return ''
  if (raw.startsWith('//')) return `https:${raw}`
  if (/^[a-z][a-z0-9+.-]*:/i.test(raw)) return raw
  return `${String(site).replace(/\/+$/, '')}/${raw.replace(/^\/+/, '')}`
}

/** 复制给外部使用的引用文本 */
export function buildWisehallCitation({ page, section } = {}) {
  if (!page) return '「日月全事」 https://genshinlore.makotowu.cn/home.html'
  const chapter = section?.title && section.level > 1 ? ` · ${section.title}` : ''
  return `「日月全事」《${page.title || page.page_key}》${chapter}\n来源：${wisehallSectionUrl(page, section)}`
}

/**
 * 阅读页「问 AI」的预填问题。
 * 只带篇目 / 章节线索，不替用户下结论；发送与否由用户决定。
 */
export function buildWisehallAiPrompt({ page, section } = {}) {
  if (!page) return '请结合「日月全事」的资料回答：\n\n'
  const where = section?.title && section.level > 1 ? `「${section.title}」一节` : '的正文'
  return `请结合「日月全事」中《${page.title}》${where}，回答：\n\n来源：${wisehallSectionUrl(page, section)}\n`
}

/** ISO 时间 → 「2026-10-27 20:39」 */
export function formatWisehallTime(value) {
  if (!value) return ''
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return String(value)
  const pad = n => String(n).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`
}
