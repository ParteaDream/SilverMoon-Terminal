import JSZip from 'jszip'
import { marked } from 'marked'
import DOMPurify from 'dompurify'

export const READER_DOC_EXTS = ['epub', 'pdf', 'txt', 'md', 'markdown']

export const READER_FORMAT_META = {
  epub: { label: 'EPUB', tone: 'text-emerald-300 border-emerald-400/30 bg-emerald-400/10' },
  pdf: { label: 'PDF', tone: 'text-rose-300 border-rose-400/30 bg-rose-400/10' },
  txt: { label: 'TXT', tone: 'text-sky-300 border-sky-400/30 bg-sky-400/10' },
  md: { label: 'MD', tone: 'text-violet-300 border-violet-400/30 bg-violet-400/10' },
  markdown: { label: 'MD', tone: 'text-violet-300 border-violet-400/30 bg-violet-400/10' },
}

export function readerDocFormat(name) {
  const ext = String(name || '').split('.').pop()?.toLowerCase()
  return READER_DOC_EXTS.includes(ext) ? ext : ''
}

export function isReaderDocName(name) {
  return Boolean(readerDocFormat(name))
}

export function readerDocTitle(name) {
  const base = String(name || '').split('/').pop() || ''
  return base.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').trim() || '未命名书籍'
}

export function formatReaderBytes(bytes) {
  const n = Number(bytes) || 0
  if (n < 1024) return `${n} B`
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`
  return `${(n / 1024 / 1024).toFixed(1)} MB`
}

export function formatReaderTime(ts) {
  const t = Number(ts)
  if (!t) return ''
  const d = new Date(t)
  const now = new Date()
  const sameYear = d.getFullYear() === now.getFullYear()
  const pad = (v) => String(v).padStart(2, '0')
  return sameYear
    ? `${d.getMonth() + 1}月${d.getDate()}日`
    : `${d.getFullYear()}/${pad(d.getMonth() + 1)}/${pad(d.getDate())}`
}

export function escapeReaderHtml(text) {
  return String(text || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

export function decodeReaderText(buffer) {
  const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer)
  if (bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) {
    return new TextDecoder('utf-8').decode(bytes.subarray(3))
  }
  if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe) {
    return new TextDecoder('utf-16le').decode(bytes.subarray(2))
  }
  if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) {
    return new TextDecoder('utf-16be').decode(bytes.subarray(2))
  }
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  } catch (_) {
    // 中文旧书常见 GBK/GB18030 编码
    try { return new TextDecoder('gb18030').decode(bytes) } catch (_) { return new TextDecoder('utf-8').decode(bytes) }
  }
}

export function sanitizeReaderHtml(html) {
  return DOMPurify.sanitize(String(html || ''), {
    FORBID_TAGS: ['script', 'style', 'iframe', 'object', 'embed', 'form', 'input', 'button', 'link', 'meta'],
    FORBID_ATTR: ['onerror', 'onload', 'onclick', 'onmouseover', 'srcdoc'],
    ALLOW_DATA_ATTR: false,
  })
}

export function markdownToReaderHtml(markdown) {
  const raw = marked.parse(String(markdown || ''), { gfm: true, breaks: true })
  return sanitizeReaderHtml(raw)
}

export function htmlToReaderText(html) {
  if (!html) return ''
  const doc = new DOMParser().parseFromString(String(html), 'text/html')
  return (doc.body?.textContent || '').replace(/\s+/g, ' ').trim()
}

function makeChapter(index, title, html, extra = {}) {
  return {
    id: extra.id || `chapter-${index + 1}`,
    title: String(title || '').trim() || `第 ${index + 1} 章`,
    html,
    ...extra,
  }
}

function pushChapter(chapters, title, html, extra) {
  const clean = String(html || '').trim()
  if (!clean) return
  chapters.push(makeChapter(chapters.length, title, clean, extra))
}

function splitByHeading(text, headingRe, limit = 240) {
  const lines = String(text || '').replace(/\r\n?/g, '\n').split('\n')
  const sections = []
  let current = null
  for (const line of lines) {
    const m = line.match(headingRe)
    if (m) {
      if (current) sections.push(current)
      current = { title: line.trim(), lines: [] }
    } else {
      if (!current) current = { title: '', lines: [] }
      current.lines.push(line)
    }
  }
  if (current) sections.push(current)
  return sections.length > limit ? [] : sections
}

function splitByLength(text, target = 9000) {
  const clean = String(text || '').replace(/\r\n?/g, '\n').trim()
  if (clean.length <= target * 1.4) return [{ title: '正文', text: clean }]
  const out = []
  let start = 0
  while (start < clean.length) {
    let end = Math.min(clean.length, start + target)
    if (end < clean.length) {
      const window = clean.slice(Math.max(start, end - 1200), end)
      const cut = Math.max(window.lastIndexOf('\n\n'), window.lastIndexOf('\n'))
      if (cut > 0) end = Math.max(start, end - 1200) + cut
    }
    out.push({ title: `第 ${out.length + 1} 部分`, text: clean.slice(start, end).trim() })
    start = end
  }
  return out
}

function plainTextToHtml(text) {
  return `<div class="reader-plain">${escapeReaderHtml(text).replace(/\n/g, '<br/>')}</div>`
}

/** TXT：优先按「第 x 章 / Chapter N」切分，否则按长度切分。 */
export function textToChapters(text, filename = '') {
  const normalized = String(text || '').replace(/\r\n?/g, '\n')
  const headingRe = /^\s*(第[零一二三四五六七八九十百千万两\d]+[章节回卷篇部集幕][^\n]{0,60}|卷[零一二三四五六七八九十百千万两\d]+[^\n]{0,60}|Chapter\s+[\dIVXLC]+[^\n]{0,60})\s*$/i
  const sections = splitByHeading(normalized, headingRe)
  const chapters = []
  if (sections.length >= 2) {
    for (const section of sections) {
      const title = section.title || readerDocTitle(filename) || '正文'
      pushChapter(chapters, title, plainTextToHtml(section.lines.join('\n').trim()))
    }
  } else {
    for (const part of splitByLength(normalized)) {
      pushChapter(chapters, part.title, plainTextToHtml(part.text))
    }
  }
  if (!chapters.length) chapters.push(makeChapter(0, '正文', '<div class="reader-plain"></div>'))
  return chapters
}

/** Markdown：按 #/## 标题切章；没有标题时按长度切分。 */
export function markdownToChapters(markdown, filename = '') {
  const text = String(markdown || '').replace(/\r\n?/g, '\n')
  const sections = splitByHeading(text, /^#{1,3}\s+\S/)
  const chapters = []
  if (sections.length >= 2) {
    for (const section of sections) {
      const title = section.title.replace(/^#{1,3}\s+/, '').trim() || readerDocTitle(filename)
      pushChapter(chapters, title, markdownToReaderHtml(section.lines.join('\n').trim()))
    }
  } else {
    for (const part of splitByLength(text)) {
      pushChapter(chapters, part.title, markdownToReaderHtml(part.text))
    }
  }
  if (!chapters.length) chapters.push(makeChapter(0, '正文', markdownToReaderHtml(text)))
  return chapters
}

// ── EPUB ──
function dirOf(file) {
  const parts = String(file || '').split('/')
  parts.pop()
  return parts.join('/')
}

function resolveZipPath(baseFile, href) {
  const clean = decodeURIComponent(String(href || '').split('#')[0]).replace(/\\/g, '/')
  if (!clean) return ''
  const stack = clean.startsWith('/') ? [] : dirOf(baseFile).split('/').filter(Boolean)
  for (const seg of clean.replace(/^\/+/, '').split('/')) {
    if (seg === '..') stack.pop()
    else if (seg && seg !== '.') stack.push(seg)
  }
  return stack.join('/')
}

function xmlRoot(text, label) {
  const doc = new DOMParser().parseFromString(String(text || ''), 'application/xml')
  if (doc.querySelector('parsererror')) throw new Error(`${label} 解析失败`)
  return doc
}

function localTags(root, name) {
  return Array.from(root.getElementsByTagName('*')).filter((el) => el.localName === name)
}

function firstText(root, name) {
  const el = localTags(root, name)[0]
  return (el?.textContent || '').trim()
}

function mediaMime(pathname) {
  const ext = String(pathname || '').split('.').pop()?.toLowerCase()
  return {
    jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', gif: 'image/gif',
    webp: 'image/webp', svg: 'image/svg+xml', avif: 'image/avif',
  }[ext] || 'application/octet-stream'
}

async function zipImageDataUrl(zip, pathname, cache) {
  if (!pathname) return ''
  if (cache.has(pathname)) return cache.get(pathname)
  const file = zip.file(pathname)
  if (!file) { cache.set(pathname, ''); return '' }
  try {
    const data = await file.async('base64')
    if (!data || data.length > 7_000_000) { cache.set(pathname, ''); return '' }
    const url = `data:${mediaMime(pathname)};base64,${data}`
    cache.set(pathname, url)
    return url
  } catch (_) {
    cache.set(pathname, '')
    return ''
  }
}

function findNavToc(doc, navPath) {
  const map = new Map()
  const nav = localTags(doc, 'nav').find((el) => /toc|contents/i.test(el.getAttribute('epub:type') || el.getAttribute('type') || ''))
  const anchors = nav ? Array.from(nav.querySelectorAll('a[href]')) : []
  for (const a of anchors) {
    const href = a.getAttribute('href') || ''
    const label = (a.textContent || '').trim()
    if (!href || !label) continue
    const key = resolveZipPath(navPath, href)
    if (!map.has(key)) map.set(key, label)
  }
  return map
}

function findNcxToc(doc, ncxPath) {
  const map = new Map()
  for (const point of localTags(doc, 'navPoint')) {
    const label = firstText(point, 'text')
    const content = localTags(point, 'content')[0]
    const src = content?.getAttribute('src') || ''
    if (label && src) map.set(resolveZipPath(ncxPath, src), label)
  }
  return map
}

function chapterTitleFromDoc(doc, fallback) {
  const heading = ['h1', 'h2', 'h3'].map((tag) => doc.querySelector(tag)?.textContent?.trim()).find(Boolean)
  return heading || doc.querySelector('title')?.textContent?.trim() || fallback
}

export async function loadEpubDocument(buffer, filename = '') {
  const zip = await JSZip.loadAsync(buffer)
  const containerFile = zip.file('META-INF/container.xml')
  if (!containerFile) throw new Error('不是有效的 EPUB：缺少 META-INF/container.xml')
  const container = xmlRoot(await containerFile.async('text'), 'container.xml')
  const rootfile = localTags(container, 'rootfile')[0]
  const opfPath = rootfile?.getAttribute('full-path')
  if (!opfPath) throw new Error('不是有效的 EPUB：缺少 OPF 路径')
  const opfFile = zip.file(opfPath)
  if (!opfFile) throw new Error('不是有效的 EPUB：OPF 文件缺失')
  const opf = xmlRoot(await opfFile.async('text'), 'OPF')

  const metadata = localTags(opf, 'metadata')[0] || opf
  const title = firstText(metadata, 'title') || readerDocTitle(filename)
  const author = localTags(metadata, 'creator').map((el) => el.textContent.trim()).filter(Boolean).join('、')

  const manifest = new Map()
  for (const item of localTags(opf, 'item')) {
    const id = item.getAttribute('id')
    const href = item.getAttribute('href')
    if (!id || !href) continue
    manifest.set(id, {
      id,
      href,
      path: resolveZipPath(opfPath, href),
      type: item.getAttribute('media-type') || '',
      properties: item.getAttribute('properties') || '',
    })
  }

  let tocMap = new Map()
  const navItem = Array.from(manifest.values()).find((item) => /(^|\s)nav(\s|$)/.test(item.properties))
  if (navItem) {
    const navFile = zip.file(navItem.path)
    if (navFile) {
      try { tocMap = findNavToc(xmlRoot(await navFile.async('text'), '导航'), navItem.path) } catch (_) {}
    }
  }
  if (!tocMap.size) {
    const ncxItem = Array.from(manifest.values()).find((item) => /dtbncx/.test(item.type))
    if (ncxItem) {
      const ncxFile = zip.file(ncxItem.path)
      if (ncxFile) {
        try { tocMap = findNcxToc(xmlRoot(await ncxFile.async('text'), 'NCX'), ncxItem.path) } catch (_) {}
      }
    }
  }

  const imageCache = new Map()
  const resolveChapterImages = async (html, chapterPath) => {
    const doc = new DOMParser().parseFromString(String(html || ''), 'text/html')
    const nodes = Array.from(doc.querySelectorAll('img, image'))
    for (const node of nodes) {
      const raw = node.getAttribute('src') || node.getAttribute('xlink:href') || node.getAttribute('href') || ''
      const pathname = resolveZipPath(chapterPath, raw)
      const url = await zipImageDataUrl(zip, pathname, imageCache)
      if (!url) { node.remove(); continue }
      if (node.localName === 'image') {
        const img = doc.createElement('img')
        img.setAttribute('src', url)
        img.setAttribute('alt', node.getAttribute('alt') || '')
        node.replaceWith(img)
      } else {
        node.setAttribute('src', url)
      }
    }
    // 内部链接统一改成占位，避免点击后整个窗口跳转
    for (const a of Array.from(doc.querySelectorAll('a[href]'))) {
      a.setAttribute('data-reader-href', a.getAttribute('href') || '')
      a.removeAttribute('href')
    }
    return sanitizeReaderHtml(doc.body?.innerHTML || '')
  }

  const spine = localTags(opf, 'spine')[0]
  const spineRefs = spine
    ? localTags(spine, 'itemref').map((el) => el.getAttribute('idref')).filter(Boolean)
    : []
  const ordered = spineRefs.map((id) => manifest.get(id)).filter(Boolean)
  const fallback = Array.from(manifest.values()).filter((item) => /html|xhtml/.test(item.type) || /\.x?html?$/i.test(item.path))
  const docs = ordered.length ? ordered : fallback

  const chapters = []
  for (const item of docs) {
    if (!item || !/\.x?html?$/i.test(item.path)) continue
    const file = zip.file(item.path)
    if (!file) continue
    const raw = await file.async('text')
    const doc = new DOMParser().parseFromString(raw, 'text/html')
    const body = doc.body?.innerHTML || ''
    const title = tocMap.get(item.path) || chapterTitleFromDoc(doc, readerDocTitle(filename))
    const html = await resolveChapterImages(body, item.path)
    pushChapter(chapters, title, html, { sourcePath: item.path })
  }
  if (!chapters.length) throw new Error('这本 EPUB 没有可显示的正文')

  let cover = ''
  const coverItem = Array.from(manifest.values()).find((item) => /cover-image/.test(item.properties))
    || Array.from(manifest.values()).find((item) => /cover/i.test(item.id) && /image/.test(item.type))
  if (coverItem) cover = await zipImageDataUrl(zip, coverItem.path, imageCache)
  if (!cover) {
    const metaCover = localTags(metadata, 'meta').find((el) => (el.getAttribute('name') || '') === 'cover')
    const id = metaCover?.getAttribute('content')
    if (id && manifest.has(id)) cover = await zipImageDataUrl(zip, manifest.get(id).path, imageCache)
  }

  return { title: title || readerDocTitle(filename), author, cover, chapters, kind: 'epub' }
}

/** 按扩展名解析除 PDF 外的文档（PDF 需要 pdfjs 渲染，由 readerPdf 处理）。 */
export async function loadReaderDocument(buffer, filename) {
  const format = readerDocFormat(filename)
  if (format === 'epub') return loadEpubDocument(buffer, filename)
  const text = decodeReaderText(buffer)
  if (format === 'md' || format === 'markdown') {
    return { title: readerDocTitle(filename), author: '', cover: '', chapters: markdownToChapters(text, filename), kind: 'markdown' }
  }
  if (format === 'txt') {
    return { title: readerDocTitle(filename), author: '', cover: '', chapters: textToChapters(text, filename), kind: 'text' }
  }
  throw new Error(`暂不支持 ${format || '该'} 格式`)
}
