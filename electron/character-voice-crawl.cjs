/**
 * character-voice-crawl.cjs — 角色语音页的解析规则（纯逻辑，可单测）
 *
 * 数据源：bilibili wiki 的「<角色名>语音」页面（如 胡桃语音）。
 * 页面结构是 10 个左右的 resp-tab 页签（角色语音 / 元素战技 / 元素爆发 / …），
 * 每个页签里是一串 `{{角色/语音1|语音类型=…|语音内容=…|语音内容日语=…}}`。
 *
 * 本应用「只要语音的文字」：日语/英语/韩语、语音文件、CV 表头都不落库。
 * 解析器只保留「分类 + 标题（语音类型） + 中文正文」。
 */

const { cleanInline } = require('./northland-crawl.cjs');

function splitTemplateArgs(body) {
  const parts = [];
  let depth = 0
  let linkDepth = 0
  let start = 0
  for (let i = 0; i < body.length; i++) {
    const ch = body[i]
    if (ch === '{' && body[i + 1] === '{') { depth++; i++; continue }
    if (ch === '}' && body[i + 1] === '}') { depth--; i++; continue }
    if (ch === '[' && body[i + 1] === '[') { linkDepth++; i++; continue }
    if (ch === ']' && body[i + 1] === ']') { linkDepth--; i++; continue }
    if (ch === '|' && depth === 0 && linkDepth === 0) {
      parts.push(body.slice(start, i))
      start = i + 1
    }
  }
  parts.push(body.slice(start))
  return parts
}

function findTemplateEnd(text, start) {
  let depth = 0
  let i = start
  while (i < text.length - 1) {
    if (text[i] === '{' && text[i + 1] === '{') { depth++; i += 2; continue }
    if (text[i] === '}' && text[i + 1] === '}') {
      depth--
      i += 2
      if (depth === 0) return i
      continue
    }
    i++
  }
  return -1
}

/** 从一段 wikitext 中提取全部 {{角色/语音1}} 条目 */
function parseVoiceTemplates(text, category) {
  const out = []
  const source = String(text || '')
  let i = 0
  while (i < source.length) {
    const start = source.indexOf('{{', i)
    if (start < 0) break
    const end = findTemplateEnd(source, start)
    if (end < 0) break
    const body = source.slice(start + 2, end - 2)
    const args = splitTemplateArgs(body)
    const name = String(args.shift() || '').trim()
    if (!/^角色\s*\/\s*语音/.test(name)) { i = end; continue }
    const fields = new Map()
    for (const raw of args) {
      const eq = raw.indexOf('=')
      if (eq <= 0) continue
      fields.set(raw.slice(0, eq).trim(), raw.slice(eq + 1))
    }
    const title = cleanInline(fields.get('语音类型') || '')
    const content = cleanInline(fields.get('语音内容') || '')
    if (content) out.push({ category, title, content })
    i = end
  }
  return out
}

/** 页签名列表 */
function parseVoiceTabs(wikitext) {
  return [...String(wikitext || '').matchAll(/<span[^>]*class="tab-panel"[^>]*>([\s\S]*?)<\/span>/gi)]
    .map(m => cleanInline(m[1]))
    .filter(Boolean)
}

/** 按 <div class="resp-tab-content"> 切块；块序号即页签序号 */
function splitVoiceBlocks(wikitext) {
  const source = String(wikitext || '')
  const starts = []
  const re = /<div[^>]*class="[^"]*resp-tab-content[^"]*"[^>]*>/gi
  let m
  while ((m = re.exec(source)) !== null) starts.push(m.index + m[0].length)
  const blocks = []
  for (let i = 0; i < starts.length; i++) {
    blocks.push(source.slice(starts[i], i + 1 < starts.length ? starts[i + 1] : source.length))
  }
  return blocks
}

/**
 * 解析「角色语音」页面。
 * @param {string} wikitext
 * @param {string} characterName
 * @param {string} sourceUrl
 * @returns {{voices:Array, categories:Array, source_url:string, has_voice_page:boolean}}
 */
function parseCharacterVoicePage(wikitext, characterName, sourceUrl = '') {
  const source = String(wikitext || '')
  // 旅行者等角色没有直接列出模板，而是给出「旅行者语音/荧」等子页面链接
  if (!/角色\s*\/\s*语音/.test(source)) {
    return { voices: [], categories: [], source_url: sourceUrl, has_voice_page: false, subtitles: [] }
  }

  const tabs = parseVoiceTabs(source)
  const blocks = splitVoiceBlocks(source)
  const categories = tabs.length ? tabs : ['角色语音']
  const voices = []
  const seen = new Set()

  for (let i = 0; i < blocks.length; i++) {
    const category = categories[i] || categories[categories.length - 1] || '角色语音'
    for (const item of parseVoiceTemplates(blocks[i], category)) {
      const key = `${item.category}\u0000${item.title}\u0000${item.content}`
      if (seen.has(key)) continue
      seen.add(key)
      voices.push({
        category: item.category,
        title: item.title || '未命名',
        content: item.content,
        sort_order: voices.length,
      })
    }
  }

  return {
    voices,
    categories: [...new Set(voices.map(v => v.category))],
    source_url: sourceUrl,
    has_voice_page: voices.length > 0,
    character_name: characterName,
  }
}

module.exports = { parseCharacterVoicePage, parseVoiceTabs, parseVoiceTemplates }
