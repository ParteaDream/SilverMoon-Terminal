import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import {
  ArrowLeft, BookOpen, Bookmark, BookmarkCheck, ChevronLeft, ChevronRight, FileText,
  FolderOpen, ListTree, Loader2, RotateCw, Search, Settings2, Trash2, Upload, X,
  ZoomIn, ZoomOut,
} from 'lucide-react'
import BookContent from '../BookContent'
import Lightbox from '../Lightbox'
import { useShortcut } from '../../context/ShortcutContext'
import {
  READER_FONT_SIZES, READER_THEMES, READER_THEME_SWATCHES,
  readReaderProgress, setReaderPref, useReaderPrefs, writeReaderProgress,
} from '../Reader'
import {
  READER_FORMAT_META, formatReaderBytes, formatReaderTime, htmlToReaderText,
  loadReaderDocument, readerDocFormat, readerDocTitle,
} from '../../utils/readerFormats.mjs'
import {
  getPdfOutline, getPdfPageText, openPdfDocument, renderPdfPage,
} from '../../utils/readerPdf.mjs'

const RECENT_KEY = 'reader_recent_v1'
const BOOKMARK_PREFIX = 'reader_bookmarks:'
const LINE_HEIGHT_KEY = 'reader_line_height'
const TEXT_WIDTH_KEY = 'reader_text_width'
const FORMAT_FILTERS = [
  { key: 'all', label: '全部' },
  { key: 'epub', label: 'EPUB' },
  { key: 'pdf', label: 'PDF' },
  { key: 'txt', label: 'TXT' },
  { key: 'md', label: 'Markdown' },
]
const PAGE_GAP = 28
const TEXT_WIDTHS = [
  { key: 'normal', label: '适中', className: 'max-w-3xl' },
  { key: 'wide', label: '较宽', className: 'max-w-5xl' },
  { key: 'full', label: '全宽', className: 'max-w-none' },
]

function readJson(key, fallback) {
  try {
    const raw = localStorage.getItem(key)
    return raw ? JSON.parse(raw) : fallback
  } catch (_) {
    return fallback
  }
}

function writeJson(key, value) {
  try { localStorage.setItem(key, JSON.stringify(value)) } catch (_) { /* 忽略配额错误 */ }
}

function stripReaderMarkup(text) {
  return String(text || '')
    .replace(/\[img:[^\]]*\]/gi, ' ')
    .replace(/\[color=[^\]]*\]/gi, '')
    .replace(/\[\/color\]/gi, '')
    .replace(/\[b\]/gi, '')
    .replace(/\[\/b\]/gi, '')
}

function snippetAround(text, index, length) {
  const start = Math.max(0, index - 42)
  const end = Math.min(text.length, index + length + 70)
  return `${start > 0 ? '…' : ''}${text.slice(start, end).replace(/\s+/g, ' ').trim()}${end < text.length ? '…' : ''}`
}

function chapterText(chapter) {
  if (!chapter) return ''
  if (chapter.content != null) return stripReaderMarkup(chapter.content)
  return htmlToReaderText(chapter.html || '')
}

function PagedChapter({ chapter, page, onPageCount, theme, renderBody }) {
  const viewportRef = useRef(null)
  const flowRef = useRef(null)
  const [size, setSize] = useState({ width: 0, height: 0 })

  useLayoutEffect(() => {
    const node = viewportRef.current
    if (!node) return undefined
    const measure = () => {
      const width = Math.floor(node.clientWidth)
      const height = Math.floor(node.clientHeight)
      if (!width || !height) return
      setSize((previous) => (
        previous.width === width && previous.height === height ? previous : { width, height }
      ))
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(node)
    return () => observer.disconnect()
  }, [])

  useLayoutEffect(() => {
    const node = flowRef.current
    if (!node || !size.width || !size.height) return undefined
    const measure = () => {
      // 以横向排版的列数作为页数；+gap 让最后一页也被完整计算。
      const total = Math.max(1, Math.round((node.scrollWidth + PAGE_GAP) / (size.width + PAGE_GAP)))
      onPageCount(total)
    }
    measure()
    // 插图是异步解码的，加载完成后列数与页数可能变化，需要重新量一次。
    const images = [...node.querySelectorAll('img')]
    const reload = () => measure()
    images.forEach((image) => {
      if (!image.complete) image.addEventListener('load', reload)
    })
    return () => images.forEach((image) => image.removeEventListener('load', reload))
  }, [chapter, size.width, size.height, onPageCount])

  return (
    <div className="flex h-full min-h-0 flex-col px-5 py-5 sm:px-8">
      <div ref={viewportRef} className="relative min-h-0 flex-1 overflow-hidden">
        <div
          ref={flowRef}
          className={`reader-page-flow ${theme.text}`}
          style={{
            width: size.width || '100%',
            height: size.height || '100%',
            columnWidth: size.width ? `${size.width}px` : undefined,
            columnGap: `${PAGE_GAP}px`,
            columnFill: 'auto',
            transform: `translate3d(${-page * (size.width + PAGE_GAP)}px, 0, 0)`,
            transition: 'transform 180ms ease',
          }}
        >
          <article id={`reader-ch-${chapter ? chapter.index : 0}`} data-reader-chapter={chapter ? chapter.index : 0}>
            <h1 className={`mb-1 text-xl font-bold leading-snug ${theme.heading}`}>{chapter?.title || '正文'}</h1>
            {chapter?.subtitle && <p className={`mb-5 text-[11px] ${theme.textMuted}`}>{chapter.subtitle}</p>}
            <div className={theme.text}>{renderBody(chapter)}</div>
          </article>
        </div>
      </div>
    </div>
  )
}

function IconButton({ theme, active, title, onClick, disabled, children, className = '' }) {
  return (
    <button
      type="button"
      title={title}
      aria-label={title}
      aria-pressed={active || undefined}
      disabled={disabled}
      onClick={onClick}
      className={`grid h-8 w-8 shrink-0 place-items-center rounded-lg transition-colors disabled:cursor-not-allowed disabled:opacity-30 ${
        active ? theme.buttonActive : `${theme.buttonBg} ${theme.buttonHover} ${theme.buttonText}`
      } ${className}`}
    >
      {children}
    </button>
  )
}

function PanelTitle({ theme, title, onClose, extra }) {
  return (
    <div className={`flex h-11 shrink-0 items-center gap-2 border-b px-3 ${theme.border}`}>
      <span className="text-xs font-semibold tracking-wide">{title}</span>
      {extra}
      <button
        type="button"
        onClick={onClose}
        title="收起侧栏"
        aria-label="收起侧栏"
        className={`ml-auto grid h-7 w-7 place-items-center rounded-md ${theme.buttonHover}`}
      >
        <X className="h-3.5 w-3.5" />
      </button>
    </div>
  )
}

export default function ReaderApp({ initialData }) {
  const prefs = useReaderPrefs()
  const theme = READER_THEMES[prefs.theme] || READER_THEMES.brand
  const fontSize = READER_FONT_SIZES.find((item) => item.key === prefs.fontSize)?.px || 14

  const [docs, setDocs] = useState([])
  const [loadingDocs, setLoadingDocs] = useState(true)
  const [docsError, setDocsError] = useState('')
  const [query, setQuery] = useState('')
  const [formatFilter, setFormatFilter] = useState('all')
  const [sortBy, setSortBy] = useState('recent')
  const [recent, setRecent] = useState(() => readJson(RECENT_KEY, []))

  const [view, setView] = useState('library')
  const [book, setBook] = useState(null)
  const [pdfDoc, setPdfDoc] = useState(null)
  const [pdfPageCount, setPdfPageCount] = useState(0)
  const [pdfPage, setPdfPage] = useState(1)
  const [pdfScale, setPdfScale] = useState(1.25)
  const [pdfRotation, setPdfRotation] = useState(0)
  const [pdfOutline, setPdfOutline] = useState([])
  const [pdfRendering, setPdfRendering] = useState(false)
  const [pageInput, setPageInput] = useState('1')
  const [chapterIdx, setChapterIdx] = useState(0)
  const [pagedPage, setPagedPage] = useState(0)
  const [pagedCount, setPagedCount] = useState(1)
  const [dragging, setDragging] = useState(false)
  const dragDepthRef = useRef(0)
  const pendingLastPageRef = useRef(false)

  const [panel, setPanel] = useState('toc')
  const [searchText, setSearchText] = useState('')
  const [searchResults, setSearchResults] = useState([])
  const [searching, setSearching] = useState(false)
  const [searchDone, setSearchDone] = useState(false)
  const [searchProgress, setSearchProgress] = useState('')
  const [bookmarks, setBookmarks] = useState([])
  const [notice, setNotice] = useState('')
  const [loadingDoc, setLoadingDoc] = useState(false)
  const [openError, setOpenError] = useState('')
  const [lightbox, setLightbox] = useState(null)
  const [lineHeight, setLineHeight] = useState(() => {
    const saved = Number(localStorage.getItem(LINE_HEIGHT_KEY))
    return Number.isFinite(saved) && saved >= 1.2 && saved <= 2.6 ? saved : 1.9
  })
  const [textWidth, setTextWidth] = useState(() => localStorage.getItem(TEXT_WIDTH_KEY) || 'normal')

  const rootRef = useRef(null)
  const contentRef = useRef(null)
  const pdfCanvasRef = useRef(null)
  const pdfRef = useRef(null)
  const searchInputRef = useRef(null)
  const noticeTimer = useRef(null)
  const renderSeq = useRef(0)
  const restoredRef = useRef(false)
  const chapterIdxRef = useRef(0)
  const initialTsRef = useRef(null)

  chapterIdxRef.current = chapterIdx

  const isPdf = book?.kind === 'pdf'
  const chapters = book?.chapters || []
  const totalUnits = isPdf ? pdfPageCount : chapters.length
  const currentUnit = isPdf ? pdfPage : Math.min(chapterIdx + 1, Math.max(totalUnits, 1))
  const progressPct = totalUnits > 1 ? Math.round(((currentUnit - 1) / (totalUnits - 1)) * 100) : 0
  const currentChapter = chapters[chapterIdx] || null
  const pageMode = !isPdf && prefs.mode === 'chapter'
  const atBookStart = isPdf
    ? pdfPage <= 1
    : pageMode
      ? chapterIdx <= 0 && pagedPage <= 0
      : chapterIdx <= 0
  const atBookEnd = isPdf
    ? pdfPage >= Math.max(1, pdfPageCount)
    : pageMode
      ? chapterIdx >= chapters.length - 1 && pagedPage >= pagedCount - 1
      : chapterIdx >= chapters.length - 1
  const widthClass = TEXT_WIDTHS.find((item) => item.key === textWidth)?.className || 'max-w-3xl'

  const flash = useCallback((message) => {
    setNotice(message)
    clearTimeout(noticeTimer.current)
    noticeTimer.current = setTimeout(() => setNotice(''), 2800)
  }, [])

  useEffect(() => () => clearTimeout(noticeTimer.current), [])

  const refreshDocs = useCallback(async () => {
    setLoadingDocs(true)
    setDocsError('')
    try {
      const result = await window.electronAPI?.listReaderDocs?.()
      if (!result) {
        setDocs([])
        return
      }
      if (result.error) throw new Error(result.error)
      setDocs(Array.isArray(result.docs) ? result.docs : [])
    } catch (error) {
      setDocsError(error.message || '读取本地书籍失败')
    } finally {
      setLoadingDocs(false)
    }
  }, [])

  useEffect(() => { refreshDocs() }, [refreshDocs])

  const rememberDoc = useCallback((entry) => {
    setRecent((prev) => {
      const next = [entry, ...prev.filter((item) => item.name !== entry.name)].slice(0, 12)
      writeJson(RECENT_KEY, next)
      return next
    })
  }, [])

  const closePdf = useCallback(() => {
    try { pdfRef.current?.destroy?.() } catch (_) { /* 已销毁 */ }
    pdfRef.current = null
    setPdfDoc(null)
  }, [])

  const openFile = useCallback(async (item) => {
    if (!item?.name) return
    setLoadingDoc(true)
    setOpenError('')
    setSearchResults([])
    setSearchDone(false)
    setSearchProgress('')
    try {
      const result = await window.electronAPI?.readReaderDoc?.(item.name)
      if (!result || result.error || result.success === false) {
        throw new Error(result?.error || '无法读取这个文件')
      }
      const bytes = result.data instanceof ArrayBuffer
        ? new Uint8Array(result.data)
        : new Uint8Array(result.data || [])
      const format = readerDocFormat(item.name)
      const key = `file:${item.name}`
      closePdf()
      setPdfOutline([])
      setLightbox(null)
      restoredRef.current = true

      if (format === 'pdf') {
        const pdf = await openPdfDocument(bytes)
        pdfRef.current = pdf
        setPdfDoc(pdf)
        const total = pdf.numPages
        const saved = Math.min(Math.max(readReaderProgress(key), 0), Math.max(0, total - 1))
        setPdfPageCount(total)
        setPdfPage(saved + 1)
        setPageInput(String(saved + 1))
        setBook({
          kind: 'pdf', key, title: readerDocTitle(item.name), author: '',
          cover: '', format: 'pdf', name: item.name, size: item.size, chapters: [],
        })
        setChapterIdx(0)
        rememberDoc({
          name: item.name, title: readerDocTitle(item.name), format: 'pdf',
          ts: Date.now(), progress: saved + 1, total, kind: 'pdf',
        })
        getPdfOutline(pdf).then((outline) => setPdfOutline(outline || [])).catch(() => setPdfOutline([]))
      } else {
        const parsed = await loadReaderDocument(bytes, item.name)
        const total = parsed.chapters.length
        const saved = Math.min(readReaderProgress(key), Math.max(0, total - 1))
        setBook({
          ...parsed, key, format, name: item.name, size: item.size,
          chapters: parsed.chapters,
        })
        setChapterIdx(saved)
        setPdfPageCount(0)
        setPdfPage(1)
        rememberDoc({
          name: item.name, title: parsed.title || readerDocTitle(item.name), format,
          ts: Date.now(), progress: saved + 1, total, kind: 'text',
        })
      }
      setView('reading')
      setPanel('toc')
    } catch (error) {
      setOpenError(error.message || '打开失败')
      flash(`打开失败：${error.message || '未知错误'}`)
    } finally {
      setLoadingDoc(false)
    }
  }, [closePdf, flash, rememberDoc])

  // 从书籍 / 角色详情 / 全局搜索传入内容或书架指令。
  useEffect(() => {
    if (!initialData) return
    const ts = initialData.__ts ?? null
    if (ts != null && initialTsRef.current === ts) return
    initialTsRef.current = ts ?? 'once'
    if (initialData.view === 'library') {
      setView('library')
      return
    }
    if (Array.isArray(initialData.chapters) && initialData.chapters.length) {
      const nextChapters = initialData.chapters.map((chapter, index) => ({
        id: chapter.id ?? index,
        title: chapter.title || `第 ${index + 1} 章`,
        subtitle: chapter.subtitle || '',
        content: chapter.content ?? '',
      }))
      const key = initialData.progressKey ? `ext:${initialData.progressKey}` : `ext:${initialData.title || '未命名'}`
      const fallbackProgressKey = initialData.progressKey || key
      const savedBase = Number.isInteger(initialData.initialChapter)
        ? initialData.initialChapter
        : readReaderProgress(fallbackProgressKey)
      const saved = Math.min(Math.max(Number(savedBase) || 0, 0), nextChapters.length - 1)
      closePdf()
      setPdfPageCount(0)
      setPdfOutline([])
      setLightbox(null)
      setBook({
        kind: 'internal',
        key,
        title: initialData.title || '未命名',
        author: initialData.subtitle || '',
        cover: '',
        format: 'internal',
        progressKey: initialData.progressKey || null,
        chapters: nextChapters,
        emptyText: initialData.emptyText || '这一章没有正文。',
        icon: initialData.icon || null,
      })
      setChapterIdx(saved)
      setView('reading')
      setPanel('toc')
      restoredRef.current = true
    }
  }, [initialData, closePdf])

  useEffect(() => {
    if (!book) return
    if (book.kind === 'pdf') writeReaderProgress(book.key, Math.max(0, pdfPage - 1))
    else writeReaderProgress(book.kind === 'internal' ? (book.progressKey || book.key) : book.key, chapterIdx)
  }, [book, chapterIdx, pdfPage])

  useEffect(() => {
    if (!book || book.kind === 'internal') return
    const total = book.kind === 'pdf' ? pdfPageCount : chapters.length
    const progress = book.kind === 'pdf' ? pdfPage : chapterIdx + 1
    if (!total) return
    rememberDoc({
      name: book.name, title: book.title, format: book.format,
      ts: Date.now(), progress, total, kind: book.kind === 'pdf' ? 'pdf' : 'text',
    })
    // chapters 只在打开新书时更换，这里只记录位置。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [book, chapterIdx, pdfPage, pdfPageCount, rememberDoc])

  useEffect(() => {
    setPagedPage(0)
    setPagedCount(1)
    pendingLastPageRef.current = false
  }, [book?.key])

  useEffect(() => {
    setBookmarks(book ? readJson(BOOKMARK_PREFIX + book.key, []) : [])
  }, [book])

  useEffect(() => {
    if (view !== 'reading') return
    const raf = requestAnimationFrame(() => rootRef.current?.focus({ preventScroll: true }))
    return () => cancelAnimationFrame(raf)
  }, [view, book?.key])

  useEffect(() => {
    if (panel === 'search') {
      const timer = setTimeout(() => searchInputRef.current?.focus(), 30)
      return () => clearTimeout(timer)
    }
    return undefined
  }, [panel])

  // 滚动模式：用 IntersectionObserver 跟着正文更新当前章。
  useEffect(() => {
    if (view !== 'reading' || !book || isPdf || prefs.mode !== 'scroll') return
    const root = contentRef.current
    if (!root) return
    const sections = root.querySelectorAll('[data-reader-chapter]')
    if (!sections.length) return
    const observer = new IntersectionObserver((entries) => {
      const visible = entries
        .filter((entry) => entry.isIntersecting)
        .sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top)[0]
      if (!visible) return
      const index = Number(visible.target.getAttribute('data-reader-chapter'))
      if (Number.isInteger(index) && index !== chapterIdxRef.current) setChapterIdx(index)
    }, { root, rootMargin: '-38% 0px -52% 0px', threshold: 0 })
    sections.forEach((section) => observer.observe(section))
    return () => observer.disconnect()
  }, [view, book, isPdf, prefs.mode, chapters.length])

  // 打开后恢复章节位置（滚动模式）。
  useEffect(() => {
    if (view !== 'reading' || !book || isPdf || prefs.mode !== 'scroll' || !restoredRef.current) return
    restoredRef.current = false
    const raf = requestAnimationFrame(() => {
      const target = contentRef.current?.querySelector(`#reader-ch-${chapterIdx}`)
      if (target) target.scrollIntoView({ block: 'start' })
    })
    return () => cancelAnimationFrame(raf)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [book?.key, view, isPdf, prefs.mode])

  // PDF 渲染：先画到离屏 canvas，避免快速翻页时旧任务覆盖新页。
  useEffect(() => {
    if (view !== 'reading' || !pdfDoc || !pdfCanvasRef.current) return
    const seq = ++renderSeq.current
    const offscreen = document.createElement('canvas')
    let alive = true
    setPdfRendering(true)
    renderPdfPage(pdfDoc, pdfPage, offscreen, { scale: pdfScale, rotation: pdfRotation })
      .then(() => {
        if (!alive || seq !== renderSeq.current) return
        const canvas = pdfCanvasRef.current
        if (!canvas) return
        canvas.width = offscreen.width
        canvas.height = offscreen.height
        canvas.style.width = offscreen.style.width
        canvas.style.height = offscreen.style.height
        const ctx = canvas.getContext('2d', { alpha: false })
        ctx.drawImage(offscreen, 0, 0)
      })
      .catch((error) => {
        if (alive && seq === renderSeq.current) setOpenError(error.message || 'PDF 渲染失败')
      })
      .finally(() => {
        if (alive && seq === renderSeq.current) setPdfRendering(false)
      })
    return () => { alive = false }
  }, [view, pdfDoc, pdfPage, pdfScale, pdfRotation])

  useEffect(() => () => { try { pdfRef.current?.destroy?.() } catch (_) { /* 忽略 */ } }, [])

  const filteredDocs = useMemo(() => {
    const q = query.trim().toLowerCase()
    const list = docs.filter((item) => {
      const format = readerDocFormat(item.name)
      if (formatFilter !== 'all' && format !== formatFilter) return false
      if (!q) return true
      return readerDocTitle(item.name).toLowerCase().includes(q) || item.name.toLowerCase().includes(q)
    })
    return list.sort((a, b) => (
      sortBy === 'name'
        ? readerDocTitle(a.name).localeCompare(readerDocTitle(b.name), 'zh-Hans-CN')
        : (b.mtimeMs || 0) - (a.mtimeMs || 0)
    ))
  }, [docs, query, formatFilter, sortBy])

  const recentEntries = useMemo(
    () => recent.filter((entry) => docs.some((item) => item.name === entry.name)).slice(0, 6),
    [recent, docs],
  )
  const recentByName = useMemo(
    () => Object.fromEntries(recent.map((entry) => [entry.name, entry])),
    [recent],
  )

  const finishImport = useCallback(async (imported) => {
    await refreshDocs()
    if (!imported?.length) {
      flash('没有可导入的文件，请选择 EPUB / PDF / TXT / Markdown')
      return
    }
    if (imported.length === 1) {
      flash('已导入，正在打开…')
      openFile(imported[0])
    } else {
      flash(`已导入 ${imported.length} 本`)
    }
  }, [flash, openFile, refreshDocs])

  const importDocs = useCallback(async () => {
    try {
      const result = await window.electronAPI?.importReaderDocs?.()
      if (!result || result.canceled) return
      if (result.error) throw new Error(result.error)
      await finishImport(result.imported || [])
    } catch (error) {
      flash(`导入失败：${error.message || '未知错误'}`)
    }
  }, [finishImport, flash])

  const importDroppedFiles = useCallback(async (files) => {
    const paths = (files || []).map((file) => file?.path).filter(Boolean)
    if (!paths.length) {
      flash('无法读取拖入文件的路径，请改用“导入书籍”按钮')
      return
    }
    try {
      const result = await window.electronAPI?.importReaderDocPaths?.(paths)
      if (!result) throw new Error('当前环境不支持拖拽导入')
      if (result.error) throw new Error(result.error)
      await finishImport(result.imported || [])
    } catch (error) {
      flash(`导入失败：${error.message || '未知错误'}`)
    }
  }, [finishImport, flash])

  const handleDragEnter = useCallback((event) => {
    if (!Array.from(event.dataTransfer?.types || []).includes('Files')) return
    event.preventDefault()
    dragDepthRef.current += 1
    setDragging(true)
  }, [])

  const handleDragOver = useCallback((event) => {
    if (!Array.from(event.dataTransfer?.types || []).includes('Files')) return
    event.preventDefault()
    event.dataTransfer.dropEffect = 'copy'
  }, [])

  const handleDragLeave = useCallback((event) => {
    if (!Array.from(event.dataTransfer?.types || []).includes('Files')) return
    dragDepthRef.current = Math.max(0, dragDepthRef.current - 1)
    if (dragDepthRef.current === 0) setDragging(false)
  }, [])

  const handleDrop = useCallback((event) => {
    event.preventDefault()
    dragDepthRef.current = 0
    setDragging(false)
    const files = Array.from(event.dataTransfer?.files || [])
    if (files.length) importDroppedFiles(files)
  }, [importDroppedFiles])

  const deleteDoc = useCallback(async (item) => {
    if (!item?.name) return
    if (!window.confirm(`从阅览中删除「${readerDocTitle(item.name)}」？\n源文件也会从本地书架目录移除。`)) return
    try {
      const result = await window.electronAPI?.deleteReaderDoc?.(item.name)
      if (result?.error) throw new Error(result.error)
      if (book?.name === item.name) {
        setView('library')
        setBook(null)
        closePdf()
      }
      setRecent((prev) => {
        const next = prev.filter((entry) => entry.name !== item.name)
        writeJson(RECENT_KEY, next)
        return next
      })
      await refreshDocs()
      flash('已从书架删除')
    } catch (error) {
      flash(`删除失败：${error.message || '未知错误'}`)
    }
  }, [book?.name, closePdf, flash, refreshDocs])

  const revealDoc = useCallback(async (item) => {
    try {
      const result = await window.electronAPI?.revealReaderDoc?.(item.name)
      if (result?.error) throw new Error(result.error)
    } catch (error) {
      flash(`无法定位文件：${error.message || '未知错误'}`)
    }
  }, [flash])

  const handlePageCount = useCallback((count) => {
    const safe = Math.max(1, Number(count) || 1)
    setPagedCount(safe)
    if (pendingLastPageRef.current) {
      pendingLastPageRef.current = false
      setPagedPage(safe - 1)
    } else {
      setPagedPage((previous) => Math.min(previous, safe - 1))
    }
  }, [])

  const jumpToChapter = useCallback((index, { smooth = true, atEnd = false } = {}) => {
    if (!book || book.kind === 'pdf') return
    const next = Math.max(0, Math.min(book.chapters.length - 1, index))
    setChapterIdx(next)
    setPagedPage(0)
    setPagedCount(1)
    pendingLastPageRef.current = Boolean(atEnd) && prefs.mode === 'chapter'
    if (prefs.mode === 'scroll') {
      const target = contentRef.current?.querySelector(`#reader-ch-${next}`)
      if (target) target.scrollIntoView({ behavior: smooth ? 'smooth' : 'auto', block: 'start' })
    } else if (contentRef.current) {
      contentRef.current.scrollTo({ top: 0, behavior: 'auto' })
    }
  }, [book, prefs.mode])

  const goPrev = useCallback(() => {
    if (!book || atBookStart) return
    if (book.kind === 'pdf') {
      setPdfPage((page) => Math.max(1, page - 1))
      return
    }
    if (prefs.mode === 'chapter' && pagedPage > 0) {
      setPagedPage((page) => Math.max(0, page - 1))
      return
    }
    jumpToChapter(chapterIdx - 1, { atEnd: prefs.mode === 'chapter' })
  }, [atBookStart, book, chapterIdx, jumpToChapter, pagedPage, prefs.mode])

  const goNext = useCallback(() => {
    if (!book || atBookEnd) return
    if (book.kind === 'pdf') {
      setPdfPage((page) => Math.min(pdfPageCount || 1, page + 1))
      return
    }
    if (prefs.mode === 'chapter' && pagedPage < pagedCount - 1) {
      setPagedPage((page) => Math.min(pagedCount - 1, page + 1))
      return
    }
    jumpToChapter(chapterIdx + 1)
  }, [atBookEnd, book, chapterIdx, jumpToChapter, pagedCount, pagedPage, pdfPageCount, prefs.mode])

  const commitPageInput = useCallback(() => {
    const value = Number(pageInput)
    if (!Number.isFinite(value)) {
      setPageInput(String(pdfPage))
      return
    }
    const next = Math.max(1, Math.min(pdfPageCount || 1, Math.round(value)))
    setPdfPage(next)
    setPageInput(String(next))
  }, [pageInput, pdfPage, pdfPageCount])

  useEffect(() => { setPageInput(String(pdfPage)) }, [pdfPage])

  const fitWidth = useCallback(async () => {
    if (!pdfDoc || !contentRef.current) return
    try {
      const page = await pdfDoc.getPage(Math.max(1, Math.min(pdfPageCount, pdfPage)))
      const viewport = page.getViewport({ scale: 1, rotation: pdfRotation })
      const available = Math.max(240, contentRef.current.clientWidth - 64)
      setPdfScale(Math.max(0.4, Math.min(3, available / viewport.width)))
    } catch (_) { /* 忽略 */ }
  }, [pdfDoc, pdfPage, pdfPageCount, pdfRotation])

  const toggleBookmark = useCallback(() => {
    if (!book) return
    const isPdfBook = book.kind === 'pdf'
    const position = isPdfBook ? { page: pdfPage } : { chapterIdx }
    const title = isPdfBook ? `第 ${pdfPage} 页` : (currentChapter?.title || `第 ${chapterIdx + 1} 章`)
    const exists = bookmarks.findIndex((item) => (
      isPdfBook ? item.page === position.page : item.chapterIdx === position.chapterIdx
    ))
    let next
    if (exists >= 0) {
      next = bookmarks.filter((_, index) => index !== exists)
      flash('已移除书签')
    } else {
      next = [{ ...position, title, createdAt: Date.now() }, ...bookmarks].slice(0, 80)
      flash('已加书签')
    }
    setBookmarks(next)
    writeJson(BOOKMARK_PREFIX + book.key, next)
  }, [book, bookmarks, chapterIdx, currentChapter, flash, pdfPage])

  const currentBookmarked = useMemo(() => bookmarks.some((item) => (
    book?.kind === 'pdf' ? item.page === pdfPage : item.chapterIdx === chapterIdx
  )), [bookmarks, book?.kind, chapterIdx, pdfPage])

  const removeBookmark = useCallback((target) => {
    if (!book) return
    const next = bookmarks.filter((item) => item !== target)
    setBookmarks(next)
    writeJson(BOOKMARK_PREFIX + book.key, next)
  }, [book, bookmarks])

  const runSearch = useCallback(async () => {
    const q = searchText.trim()
    if (!q || !book) return
    setSearching(true)
    setSearchDone(false)
    setSearchResults([])
    setSearchProgress('')
    try {
      const needle = q.toLowerCase()
      if (book.kind === 'pdf' && pdfDoc) {
        const results = []
        for (let page = 1; page <= pdfPageCount; page += 1) {
          const text = await getPdfPageText(pdfDoc, page)
          const index = text.toLowerCase().indexOf(needle)
          if (index >= 0) {
            results.push({ page, title: `第 ${page} 页`, snippet: snippetAround(text, index, q.length) })
          }
          if (page % 12 === 0) {
            setSearchProgress(`已检索 ${page} / ${pdfPageCount} 页`)
            await new Promise((resolve) => setTimeout(resolve, 0))
          }
          if (results.length >= 80) break
        }
        setSearchResults(results)
      } else {
        const results = []
        chapters.forEach((chapter, index) => {
          const text = chapterText(chapter)
          let from = 0
          while (results.length < 120) {
            const hit = text.toLowerCase().indexOf(needle, from)
            if (hit < 0) break
            results.push({
              chapterIdx: index,
              title: chapter.title || `第 ${index + 1} 章`,
              snippet: snippetAround(text, hit, q.length),
            })
            from = hit + Math.max(1, needle.length)
          }
        })
        setSearchResults(results)
      }
      setSearchDone(true)
    } catch (error) {
      flash(`检索失败：${error.message || '未知错误'}`)
      setSearchDone(true)
    } finally {
      setSearching(false)
      setSearchProgress('')
    }
  }, [book, chapters, flash, pdfDoc, pdfPageCount, searchText])

  const openSearchHit = useCallback((hit) => {
    if (hit.page) {
      setPdfPage(hit.page)
    } else {
      jumpToChapter(hit.chapterIdx)
    }
    setPanel(null)
  }, [jumpToChapter])

  const toggleMode = useCallback(() => {
    if (!book || book.kind === 'pdf') return
    const next = prefs.mode === 'scroll' ? 'chapter' : 'scroll'
    setReaderPref('mode', next)
    setPagedPage(0)
    if (next === 'scroll') {
      requestAnimationFrame(() => {
        const target = contentRef.current?.querySelector(`#reader-ch-${chapterIdx}`)
        if (target) target.scrollIntoView({ block: 'start' })
      })
    }
  }, [book, chapterIdx, prefs.mode])

  const changeLineHeight = useCallback((value) => {
    const next = Math.max(1.2, Math.min(2.6, Number(value) || 1.9))
    setLineHeight(next)
    try { localStorage.setItem(LINE_HEIGHT_KEY, String(next)) } catch (_) { /* 忽略 */ }
  }, [])

  const changeTextWidth = useCallback((value) => {
    setTextWidth(value)
    try { localStorage.setItem(TEXT_WIDTH_KEY, value) } catch (_) { /* 忽略 */ }
  }, [])

  const shortcutActive = useCallback(() => (
    view === 'reading' && Boolean(rootRef.current?.contains(document.activeElement))
  ), [view])

  useShortcut('reader.prev', {
    keys: ['k'], scope: 'app', when: shortcutActive,
    handler: (event) => { event.preventDefault(); goPrev() },
  })
  useShortcut('reader.next', {
    keys: ['j'], scope: 'app', when: shortcutActive,
    handler: (event) => { event.preventDefault(); goNext() },
  })
  useShortcut('reader.mode', {
    keys: ['f'], scope: 'app', when: () => shortcutActive() && !isPdf,
    handler: (event) => { event.preventDefault(); toggleMode() },
  })
  useShortcut('reader.toc', {
    keys: ['t'], scope: 'app', when: shortcutActive,
    handler: (event) => { event.preventDefault(); setPanel((prev) => (prev === 'toc' ? null : 'toc')) },
  })
  useShortcut('reader.search', {
    keys: ['ctrl+f'], scope: 'app', when: shortcutActive,
    handler: (event) => { event.preventDefault(); setPanel('search') },
  })
  useShortcut('reader.bookmark', {
    keys: ['b'], scope: 'app', when: shortcutActive,
    handler: (event) => { event.preventDefault(); toggleBookmark() },
  })
  useShortcut('reader.escape', {
    // Esc 在壳层还有「返回侧栏」；阅览打开时由本快捷键优先消费，属于有意重叠。
    keys: ['escape'], scope: 'app', when: shortcutActive, allowConflict: true,
    handler: (event) => {
      if (lightbox) { event.preventDefault(); setLightbox(null); return }
      if (panel) { event.preventDefault(); setPanel(null); return }
      event.preventDefault()
      setView('library')
    },
  })

  const handleHtmlClick = useCallback((event) => {
    const image = event.target.closest?.('img')
    if (image?.src) {
      setLightbox({ src: image.src, label: image.alt || '插图' })
      return
    }
    const link = event.target.closest?.('[data-reader-href]')
    if (!link) return
    const href = link.getAttribute('data-reader-href') || ''
    const path = href.split('#')[0]
    if (!path) return
    const target = chapters.findIndex((chapter) => {
      if (!chapter.sourcePath) return false
      return chapter.sourcePath === path
        || chapter.sourcePath.endsWith(`/${path}`)
        || path.endsWith(`/${chapter.sourcePath}`)
    })
    if (target >= 0) jumpToChapter(target)
  }, [chapters, jumpToChapter])

  const renderLibrary = () => (
    <div className="flex h-full min-h-0 flex-col">
      <div className={`relative shrink-0 overflow-hidden border-b px-5 py-4 ${theme.border} ${theme.card}`}>
        <div className="pointer-events-none absolute -right-12 -top-20 h-52 w-52 rounded-full bg-amber-400/10 blur-3xl" />
        <div className="relative flex items-center gap-3">
          <div className="grid h-11 w-11 shrink-0 place-items-center rounded-2xl bg-amber-400/15 text-amber-300">
            <BookOpen className="h-5 w-5" />
          </div>
          <div className="min-w-0 flex-1">
            <h1 className={`text-lg font-bold tracking-tight ${theme.heading}`}>阅览</h1>
            <p className={`truncate text-[11px] ${theme.textMuted}`}>
              {docs.length} 本本地书籍 · EPUB / PDF / TXT / Markdown
            </p>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <button
              type="button"
              onClick={() => window.electronAPI?.openReaderFolder?.()}
              className={`flex h-8 items-center gap-1.5 rounded-lg px-2.5 text-xs ${theme.buttonBg} ${theme.buttonHover} ${theme.buttonText}`}
              title="打开本地书架目录"
            >
              <FolderOpen className="h-3.5 w-3.5" /> <span className="hidden sm:inline">目录</span>
            </button>
            <button
              type="button"
              onClick={importDocs}
              className="flex h-8 items-center gap-1.5 rounded-lg bg-amber-400/15 px-2.5 text-xs font-medium text-amber-200 transition-colors hover:bg-amber-400/25"
            >
              <Upload className="h-3.5 w-3.5" /> 导入书籍
            </button>
          </div>
        </div>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto px-4 py-4 sm:px-5">
        {docsError && (
          <div className="mb-3 rounded-lg border border-rose-400/25 bg-rose-400/10 px-3 py-2 text-xs text-rose-200">
            {docsError}
          </div>
        )}

        <div className="mb-4 flex flex-wrap items-center gap-2">
          <div className={`flex h-9 min-w-[190px] flex-1 items-center gap-2 rounded-lg border px-2.5 ${theme.border} bg-black/10`}>
            <Search className={`h-3.5 w-3.5 shrink-0 ${theme.textMuted}`} />
            <input
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="搜索书名…"
              className="min-w-0 flex-1 bg-transparent text-sm outline-none placeholder:opacity-40"
            />
            {query && (
              <button type="button" onClick={() => setQuery('')} className="opacity-50 hover:opacity-100" title="清空" aria-label="清空搜索">
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
          <div className="flex items-center gap-1">
            {FORMAT_FILTERS.map((filter) => (
              <button
                key={filter.key}
                type="button"
                onClick={() => setFormatFilter(filter.key)}
                className={`h-8 rounded-lg px-2.5 text-[11px] transition-colors ${
                  formatFilter === filter.key ? theme.buttonActive : `${theme.buttonText} ${theme.buttonHover}`
                }`}
              >
                {filter.label}
              </button>
            ))}
          </div>
          <button
            type="button"
            onClick={() => setSortBy((prev) => (prev === 'recent' ? 'name' : 'recent'))}
            className={`h-8 rounded-lg px-2.5 text-[11px] ${theme.buttonBg} ${theme.buttonHover} ${theme.buttonText}`}
            title="切换排序"
          >
            {sortBy === 'recent' ? '最近更新' : '按名称'}
          </button>
          <button
            type="button"
            onClick={refreshDocs}
            className={`grid h-8 w-8 place-items-center rounded-lg ${theme.buttonBg} ${theme.buttonHover} ${theme.buttonText}`}
            title="刷新书架"
            aria-label="刷新书架"
          >
            <Loader2 className={`h-3.5 w-3.5 ${loadingDocs ? 'animate-spin' : ''}`} />
          </button>
        </div>

        {recentEntries.length > 0 && (
          <section className="mb-5">
            <div className="mb-2 flex items-center justify-between">
              <h2 className={`text-xs font-semibold tracking-wide ${theme.textMuted}`}>继续阅读</h2>
            </div>
            <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
              {recentEntries.map((entry) => {
                const format = READER_FORMAT_META[entry.format] || READER_FORMAT_META.txt
                const percent = entry.total > 1 ? Math.round(((entry.progress - 1) / (entry.total - 1)) * 100) : 0
                return (
                  <button
                    key={entry.name}
                    type="button"
                    onClick={() => openFile({ name: entry.name, size: entry.size })}
                    className={`group flex items-center gap-3 rounded-xl border p-3 text-left transition-colors ${theme.border} ${theme.card} hover:border-amber-400/30`}
                  >
                    <div className="grid h-10 w-8 shrink-0 place-items-center rounded-md bg-amber-400/10 text-amber-300">
                      <FileText className="h-4 w-4" />
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className={`truncate text-xs font-medium ${theme.heading}`}>{entry.title}</div>
                      <div className={`mt-0.5 flex items-center gap-1.5 truncate text-[10px] ${theme.textMuted}`}>
                        <span className={`rounded border px-1 ${format.tone}`}>{format.label}</span>
                        <span>{percent}%</span>
                        <span>{formatReaderTime(entry.ts)}</span>
                      </div>
                      <div className="mt-1.5 h-1 overflow-hidden rounded-full bg-white/10">
                        <div className="h-full rounded-full bg-amber-400/70" style={{ width: `${Math.max(2, percent)}%` }} />
                      </div>
                    </div>
                  </button>
                )
              })}
            </div>
          </section>
        )}

        <section>
          <div className="mb-2 flex items-center justify-between">
            <h2 className={`text-xs font-semibold tracking-wide ${theme.textMuted}`}>全部书籍</h2>
            <span className={`text-[10px] ${theme.textMuted}`}>{filteredDocs.length} 本</span>
          </div>

          {loadingDocs ? (
            <div className={`flex items-center justify-center gap-2 py-16 text-xs ${theme.textMuted}`}>
              <Loader2 className="h-4 w-4 animate-spin" /> 正在读取书架…
            </div>
          ) : filteredDocs.length === 0 ? (
            <div className={`flex flex-col items-center justify-center rounded-2xl border border-dashed px-6 py-14 text-center ${theme.border}`}>
              <div className="mb-3 grid h-12 w-12 place-items-center rounded-2xl bg-amber-400/10 text-amber-300">
                <BookOpen className="h-5 w-5" />
              </div>
              <p className={`text-sm font-medium ${theme.heading}`}>{docs.length ? '没有匹配的书籍' : '书架还是空的'}</p>
              <p className={`mt-1 max-w-sm text-xs leading-relaxed ${theme.textMuted}`}>
                {docs.length
                  ? '换个关键词或格式筛选试试。'
                  : '导入 EPUB、PDF、TXT 或 Markdown，文件会复制到本地书架，之后可以随时打开继续读。'}
              </p>
              {!docs.length && (
                <button
                  type="button"
                  onClick={importDocs}
                  className="mt-4 flex items-center gap-1.5 rounded-lg bg-amber-400/15 px-3 py-2 text-xs font-medium text-amber-200 transition-colors hover:bg-amber-400/25"
                >
                  <Upload className="h-3.5 w-3.5" /> 导入第一本书
                </button>
              )}
            </div>
          ) : (
            <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
              {filteredDocs.map((item) => {
                const formatKey = readerDocFormat(item.name)
                const format = READER_FORMAT_META[formatKey] || READER_FORMAT_META.txt
                const entry = recentByName[item.name]
                const percent = entry?.total > 1 ? Math.round(((entry.progress - 1) / (entry.total - 1)) * 100) : 0
                return (
                  <article
                    key={item.name}
                    role="button"
                    tabIndex={0}
                    onClick={() => openFile(item)}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); openFile(item) }
                    }}
                    className={`group relative flex cursor-pointer items-start gap-3 rounded-xl border p-3 transition-colors focus:outline-none focus-visible:ring-1 focus-visible:ring-amber-400/60 ${theme.border} ${theme.card} hover:border-amber-400/35`}
                  >
                    <div className="grid h-12 w-9 shrink-0 place-items-center rounded-md bg-gradient-to-br from-amber-400/20 to-rose-400/10 text-amber-200">
                      <FileText className="h-4 w-4" />
                    </div>
                    <div className="min-w-0 flex-1">
                      <h3 className={`truncate text-xs font-semibold ${theme.heading}`}>{readerDocTitle(item.name)}</h3>
                      <div className={`mt-1 flex flex-wrap items-center gap-1.5 text-[10px] ${theme.textMuted}`}>
                        <span className={`rounded border px-1 ${format.tone}`}>{format.label}</span>
                        <span>{formatReaderBytes(item.size)}</span>
                        <span>{formatReaderTime(item.mtimeMs)}</span>
                      </div>
                      <p className={`mt-1 truncate text-[10px] ${theme.textMuted}`}>{item.name}</p>
                      {entry && (
                        <div className="mt-2 h-1 overflow-hidden rounded-full bg-white/10">
                          <div className="h-full rounded-full bg-amber-400/70" style={{ width: `${Math.max(2, percent)}%` }} />
                        </div>
                      )}
                    </div>
                    <div className="absolute right-2 top-2 hidden items-center gap-1 rounded-lg bg-black/25 p-0.5 backdrop-blur group-hover:flex">
                      <button
                        type="button"
                        onClick={(event) => { event.stopPropagation(); revealDoc(item) }}
                        className={`grid h-6 w-6 place-items-center rounded ${theme.buttonHover} ${theme.buttonText}`}
                        title="在文件夹中显示"
                        aria-label="在文件夹中显示"
                      >
                        <FolderOpen className="h-3 w-3" />
                      </button>
                      <button
                        type="button"
                        onClick={(event) => { event.stopPropagation(); deleteDoc(item) }}
                        className="grid h-6 w-6 place-items-center rounded text-rose-300/70 hover:bg-rose-400/15 hover:text-rose-200"
                        title="删除"
                        aria-label="删除本地书籍"
                      >
                        <Trash2 className="h-3 w-3" />
                      </button>
                    </div>
                  </article>
                )
              })}
            </div>
          )}
        </section>

        <p className={`mt-6 pb-2 text-center text-[10px] ${theme.textMuted}`}>
          本地书架位于 user_images/reader，导入时会复制文件，不改动原文件。
        </p>
      </div>
    </div>
  )

  const renderTocPanel = () => (
    <aside className={`flex w-[264px] shrink-0 flex-col border-r ${theme.border} ${theme.card}`}>
      <PanelTitle
        theme={theme}
        title={isPdf ? '大纲' : '目录'}
        onClose={() => setPanel(null)}
        extra={<span className={`text-[10px] ${theme.textMuted}`}>{isPdf ? pdfPageCount : chapters.length}</span>}
      />
      {isPdf ? (
        <div className="min-h-0 flex-1 overflow-y-auto p-2">
          {pdfOutline.length > 0 ? pdfOutline.map((item, index) => (
            <button
              key={`${item.title}-${item.page}-${index}`}
              type="button"
              onClick={() => setPdfPage(item.page)}
              className={`flex w-full items-start gap-2 rounded-md py-1.5 pr-2 text-left text-[11px] transition-colors ${
                item.page === pdfPage ? theme.chapterActive : theme.chapterInactive
              }`}
              style={{ paddingLeft: `${8 + Math.min(item.depth || 0, 3) * 12}px` }}
            >
              <span className="min-w-0 flex-1 leading-snug">{item.title}</span>
              <span className={`shrink-0 tabular-nums ${theme.textMuted}`}>{item.page}</span>
            </button>
          )) : (
            <div className={`px-2 py-4 text-[11px] leading-relaxed ${theme.textMuted}`}>
              这份 PDF 没有可用大纲。可以在底部输入页码，或用缩放按钮调整视图。
            </div>
          )}
          <div className={`mt-3 border-t pt-3 ${theme.border}`}>
            <label className={`mb-1 block text-[10px] ${theme.textMuted}`}>跳转页码</label>
            <div className="flex items-center gap-1.5">
              <input
                type="number"
                min={1}
                max={pdfPageCount || 1}
                value={pageInput}
                onChange={(event) => setPageInput(event.target.value)}
                onBlur={commitPageInput}
                onKeyDown={(event) => { if (event.key === 'Enter') { event.preventDefault(); commitPageInput() } }}
                className={`h-8 w-full rounded-md border px-2 text-xs outline-none ${theme.border} bg-black/10`}
              />
              <span className={`shrink-0 text-[10px] ${theme.textMuted}`}>/ {pdfPageCount}</span>
            </div>
          </div>
        </div>
      ) : (
        <div className="min-h-0 flex-1 overflow-y-auto py-1">
          {chapters.map((chapter, index) => (
            <button
              key={`${chapter.id ?? index}`}
              type="button"
              onClick={() => jumpToChapter(index)}
              className={`flex w-full items-start gap-2 px-3 py-2 text-left text-[11px] leading-snug transition-colors ${
                index === chapterIdx ? theme.chapterActive : theme.chapterInactive
              }`}
            >
              <span className={`mt-0.5 w-5 shrink-0 text-right text-[9px] tabular-nums ${theme.textMuted}`}>{index + 1}</span>
              <span className="min-w-0 flex-1">{chapter.title || `第 ${index + 1} 章`}</span>
            </button>
          ))}
        </div>
      )}
    </aside>
  )

  const renderSearchPanel = () => (
    <aside className={`flex w-[310px] shrink-0 flex-col border-r ${theme.border} ${theme.card}`}>
      <PanelTitle theme={theme} title="全文检索" onClose={() => setPanel(null)} />
      <form
        className="shrink-0 p-2"
        onSubmit={(event) => { event.preventDefault(); runSearch() }}
      >
        <div className={`flex items-center gap-1.5 rounded-lg border px-2 ${theme.border} bg-black/10`}>
          <Search className={`h-3.5 w-3.5 shrink-0 ${theme.textMuted}`} />
          <input
            ref={searchInputRef}
            value={searchText}
            onChange={(event) => setSearchText(event.target.value)}
            placeholder={isPdf ? '搜索 PDF 文字…' : '搜索全书…'}
            className="h-9 min-w-0 flex-1 bg-transparent text-xs outline-none placeholder:opacity-40"
          />
          <button type="submit" className="text-[11px] font-medium text-amber-300/90 hover:text-amber-200" disabled={searching}>
            搜索
          </button>
        </div>
        <p className={`mt-1.5 text-[10px] ${theme.textMuted}`}>
          {searching ? (searchProgress || '正在检索…') : (searchDone ? `找到 ${searchResults.length} 处` : '按 Enter 检索当前书籍')}
        </p>
      </form>
      <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-2">
        {searching && (
          <div className={`flex items-center gap-2 px-2 py-4 text-[11px] ${theme.textMuted}`}>
            <Loader2 className="h-3.5 w-3.5 animate-spin" /> {searchProgress || '正在检索…'}
          </div>
        )}
        {!searching && searchDone && searchResults.length === 0 && (
          <p className={`px-2 py-4 text-[11px] ${theme.textMuted}`}>没有找到匹配内容。</p>
        )}
        {searchResults.map((hit, index) => (
          <button
            key={`${hit.page || hit.chapterIdx}-${index}`}
            type="button"
            onClick={() => openSearchHit(hit)}
            className={`mb-1 block w-full rounded-lg px-2 py-2 text-left transition-colors ${theme.chapterHover}`}
          >
            <div className="flex items-center gap-1.5">
              <span className="truncate text-[11px] font-medium text-amber-300/90">{hit.title}</span>
              <ChevronRight className={`ml-auto h-3 w-3 shrink-0 ${theme.textMuted}`} />
            </div>
            <p className={`mt-0.5 line-clamp-3 text-[10px] leading-relaxed ${theme.textMuted}`}>{hit.snippet}</p>
          </button>
        ))}
      </div>
    </aside>
  )

  const renderBookmarkPanel = () => (
    <aside className={`flex w-[280px] shrink-0 flex-col border-r ${theme.border} ${theme.card}`}>
      <PanelTitle theme={theme} title="书签" onClose={() => setPanel(null)} extra={<span className={`text-[10px] ${theme.textMuted}`}>{bookmarks.length}</span>} />
      <div className="shrink-0 p-2">
        <button
          type="button"
          onClick={toggleBookmark}
          className={`flex h-8 w-full items-center justify-center gap-1.5 rounded-lg text-[11px] ${theme.buttonBg} ${theme.buttonHover} ${theme.buttonText}`}
        >
          {currentBookmarked ? <BookmarkCheck className="h-3.5 w-3.5" /> : <Bookmark className="h-3.5 w-3.5" />}
          {currentBookmarked ? '移除当前位置书签' : '给当前位置加书签'}
        </button>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-2">
        {bookmarks.length === 0 ? (
          <p className={`px-2 py-4 text-[11px] leading-relaxed ${theme.textMuted}`}>
            还没有书签。读到想记住的地方，按 B 或点上面的按钮。
          </p>
        ) : bookmarks.map((item, index) => (
          <div key={`${item.title}-${item.createdAt}-${index}`} className={`group mb-1 flex items-center gap-1 rounded-lg ${theme.chapterHover}`}>
            <button
              type="button"
              onClick={() => {
                if (item.page) setPdfPage(item.page)
                else jumpToChapter(item.chapterIdx)
                setPanel(null)
              }}
              className="min-w-0 flex-1 px-2 py-2 text-left"
            >
              <div className="truncate text-[11px]">{item.title}</div>
              <div className={`mt-0.5 text-[10px] ${theme.textMuted}`}>{formatReaderTime(item.createdAt)}</div>
            </button>
            <button
              type="button"
              onClick={() => removeBookmark(item)}
              className="mr-1 grid h-7 w-7 shrink-0 place-items-center rounded text-rose-300/60 hover:bg-rose-400/10 hover:text-rose-200"
              title="删除书签"
              aria-label="删除书签"
            >
              <Trash2 className="h-3 w-3" />
            </button>
          </div>
        ))}
      </div>
    </aside>
  )

  const renderSettingsPanel = () => (
    <aside className={`flex w-[290px] shrink-0 flex-col border-r ${theme.border} ${theme.card}`}>
      <PanelTitle theme={theme} title="阅读设置" onClose={() => setPanel(null)} />
      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-3">
        <section>
          <h3 className={`mb-2 text-[10px] font-semibold tracking-wide ${theme.textMuted}`}>主题</h3>
          <div className="flex items-center gap-2">
            {Object.keys(READER_THEMES).map((key) => (
              <button
                key={key}
                type="button"
                data-reader-theme={key}
                onClick={() => setReaderPref('theme', key)}
                title={READER_THEMES[key].name}
                aria-label={READER_THEMES[key].name}
                className="h-7 w-7 rounded-full border-2 transition-transform hover:scale-105"
                style={{
                  background: READER_THEME_SWATCHES[key],
                  borderColor: prefs.theme === key ? READER_THEMES[key].accent : 'transparent',
                }}
              />
            ))}
          </div>
        </section>

        <section>
          <h3 className={`mb-2 text-[10px] font-semibold tracking-wide ${theme.textMuted}`}>字号</h3>
          <div className={`flex rounded-lg p-0.5 ${theme.toggleBg}`}>
            {READER_FONT_SIZES.map((item) => (
              <button
                key={item.key}
                type="button"
                onClick={() => setReaderPref('fontSize', item.key)}
                className={`flex-1 rounded-md py-1 text-[10px] transition-colors ${
                  prefs.fontSize === item.key ? theme.toggleActive : theme.toggleInactive
                }`}
              >
                {item.label}
              </button>
            ))}
          </div>
        </section>

        <section>
          <div className="mb-1 flex items-center justify-between">
            <h3 className={`text-[10px] font-semibold tracking-wide ${theme.textMuted}`}>行高</h3>
            <span className={`text-[10px] tabular-nums ${theme.textMuted}`}>{lineHeight.toFixed(1)}</span>
          </div>
          <input
            type="range" min="1.4" max="2.5" step="0.1" value={lineHeight}
            onChange={(event) => changeLineHeight(event.target.value)}
            className="w-full accent-amber-400"
          />
        </section>

        <section>
          <h3 className={`mb-2 text-[10px] font-semibold tracking-wide ${theme.textMuted}`}>正文宽度</h3>
          <div className={`flex rounded-lg p-0.5 ${theme.toggleBg}`}>
            {TEXT_WIDTHS.map((item) => (
              <button
                key={item.key}
                type="button"
                onClick={() => changeTextWidth(item.key)}
                className={`flex-1 rounded-md py-1 text-[10px] transition-colors ${
                  textWidth === item.key ? theme.toggleActive : theme.toggleInactive
                }`}
              >
                {item.label}
              </button>
            ))}
          </div>
        </section>

        {!isPdf && (
          <section>
            <h3 className={`mb-2 text-[10px] font-semibold tracking-wide ${theme.textMuted}`}>阅读模式</h3>
            <div className={`flex rounded-lg p-0.5 ${theme.toggleBg}`}>
              {[{ key: 'scroll', label: '滚动' }, { key: 'chapter', label: '翻页' }].map((item) => (
                <button
                  key={item.key}
                  type="button"
                  onClick={() => { setReaderPref('mode', item.key) }}
                  className={`flex-1 rounded-md py-1 text-[10px] transition-colors ${
                    prefs.mode === item.key ? theme.toggleActive : theme.toggleInactive
                  }`}
                >
                  {item.label}
                </button>
              ))}
            </div>
            <p className={`mt-1.5 text-[10px] leading-relaxed ${theme.textMuted}`}>按 F 也可切换滚动 / 翻页。</p>
          </section>
        )}

        {isPdf && (
          <section>
            <h3 className={`mb-2 text-[10px] font-semibold tracking-wide ${theme.textMuted}`}>PDF 视图</h3>
            <div className="flex items-center gap-1.5">
              <button type="button" onClick={() => setPdfScale((value) => Math.max(0.4, value - 0.1))} className={`grid h-8 flex-1 place-items-center rounded-lg ${theme.buttonBg} ${theme.buttonHover}`} title="缩小" aria-label="缩小">
                <ZoomOut className="h-3.5 w-3.5" />
              </button>
              <span className={`w-12 text-center text-[10px] tabular-nums ${theme.textMuted}`}>{Math.round(pdfScale * 100)}%</span>
              <button type="button" onClick={() => setPdfScale((value) => Math.min(3, value + 0.1))} className={`grid h-8 flex-1 place-items-center rounded-lg ${theme.buttonBg} ${theme.buttonHover}`} title="放大" aria-label="放大">
                <ZoomIn className="h-3.5 w-3.5" />
              </button>
              <button type="button" onClick={fitWidth} className={`h-8 rounded-lg px-2 text-[10px] ${theme.buttonBg} ${theme.buttonHover}`}>适宽</button>
            </div>
            <div className="mt-2 flex items-center gap-1.5">
              <button type="button" onClick={() => setPdfRotation((value) => (value + 90) % 360)} className={`flex h-8 flex-1 items-center justify-center gap-1 rounded-lg text-[10px] ${theme.buttonBg} ${theme.buttonHover}`}>
                <RotateCw className="h-3.5 w-3.5" /> 旋转
              </button>
              <button type="button" onClick={() => { setPdfRotation(0); setPdfScale(1.25) }} className={`h-8 flex-1 rounded-lg text-[10px] ${theme.buttonBg} ${theme.buttonHover}`}>重置</button>
            </div>
          </section>
        )}

        <p className={`border-t pt-3 text-[10px] leading-relaxed ${theme.border} ${theme.textMuted}`}>
          快捷键：J / K 前后翻，F 切模式，T 目录，Ctrl+F 搜索，B 书签，Esc 收起侧栏。
        </p>
      </div>
    </aside>
  )

  const renderChapterBody = (chapter) => {
    if (!chapter) return null
    const bodyStyle = { fontSize: `${fontSize}px`, lineHeight }
    if (chapter.content != null) {
      return (
        <div style={bodyStyle} className="reader-book-content">
          <BookContent
            text={chapter.content}
            emptyText={book?.emptyText || '这一章没有正文。'}
            onImageClick={(filename) => setLightbox({ filename, label: chapter.title || '插图' })}
          />
        </div>
      )
    }
    return (
      <div
        className="reader-html"
        style={bodyStyle}
        onClick={handleHtmlClick}
        dangerouslySetInnerHTML={{ __html: chapter.html || '' }}
      />
    )
  }

  const renderReading = () => (
    <div className="flex h-full min-h-0 flex-col">
      <header className={`flex h-12 shrink-0 items-center gap-1.5 border-b px-2 ${theme.border} ${theme.card}`}>
        <IconButton theme={theme} title="返回书架" onClick={() => setView('library')}>
          <ArrowLeft className="h-4 w-4" />
        </IconButton>
        <div className="mx-1 min-w-0 flex-1">
          <div className={`flex items-center gap-1.5 truncate text-xs font-semibold ${theme.heading}`}>
            {book?.icon || null}
            <span className="truncate">{book?.title || '未命名'}</span>
          </div>
          <div className={`truncate text-[10px] ${theme.textMuted}`}>
            {book?.author || (isPdf ? 'PDF 文档' : book?.format?.toUpperCase() || '')}
            {totalUnits > 0 ? ` · ${currentUnit} / ${totalUnits}` : ''}
            {` · ${progressPct}%`}
          </div>
        </div>
        <IconButton theme={theme} title="目录 (T)" active={panel === 'toc'} onClick={() => setPanel((prev) => (prev === 'toc' ? null : 'toc'))}>
          <ListTree className="h-4 w-4" />
        </IconButton>
        <IconButton theme={theme} title="全文检索 (Ctrl+F)" active={panel === 'search'} onClick={() => setPanel((prev) => (prev === 'search' ? null : 'search'))}>
          <Search className="h-4 w-4" />
        </IconButton>
        <IconButton theme={theme} title={currentBookmarked ? '移除书签 (B)' : '加书签 (B)'} active={currentBookmarked} onClick={toggleBookmark}>
          {currentBookmarked ? <BookmarkCheck className="h-4 w-4" /> : <Bookmark className="h-4 w-4" />}
        </IconButton>
        <IconButton theme={theme} title="阅读设置" active={panel === 'settings'} onClick={() => setPanel((prev) => (prev === 'settings' ? null : 'settings'))}>
          <Settings2 className="h-4 w-4" />
        </IconButton>
        <IconButton theme={theme} title="书签列表" active={panel === 'bookmarks'} onClick={() => setPanel((prev) => (prev === 'bookmarks' ? null : 'bookmarks'))}>
          <Bookmark className="h-4 w-4" />
        </IconButton>
      </header>

      <div className="flex min-h-0 flex-1">
        {panel === 'toc' && renderTocPanel()}
        {panel === 'search' && renderSearchPanel()}
        {panel === 'bookmarks' && renderBookmarkPanel()}
        {panel === 'settings' && renderSettingsPanel()}

        <main
          ref={contentRef}
          className={`relative min-w-0 flex-1 ${pageMode ? 'overflow-hidden' : 'overflow-y-auto'}`}
          data-search-highlight-scope={isPdf ? undefined : ''}
          data-reader-page-mode={pageMode ? 'true' : undefined}
        >
          {isPdf ? (
            <div className="flex min-h-full items-start justify-center p-4">
              <canvas ref={pdfCanvasRef} className="max-w-full rounded-sm bg-white shadow-2xl shadow-black/40" />
              {pdfRendering && (
                <div className="pointer-events-none absolute inset-0 grid place-items-center bg-black/10">
                  <div className={`flex items-center gap-2 rounded-lg px-3 py-2 text-[11px] ${theme.card} ${theme.text}`}>
                    <Loader2 className="h-3.5 w-3.5 animate-spin" /> 渲染中…
                  </div>
                </div>
              )}
            </div>
          ) : pageMode ? (
            <PagedChapter
              chapter={currentChapter ? { ...currentChapter, index: chapterIdx } : null}
              page={pagedPage}
              onPageCount={handlePageCount}
              theme={theme}
              renderBody={renderChapterBody}
            />
          ) : (
            <div className={`mx-auto ${widthClass} px-6 py-7 sm:px-9`}>
              {chapters.map((chapter, index) => (
                <article
                  key={`${chapter.id ?? index}`}
                  id={`reader-ch-${index}`}
                  data-reader-chapter={index}
                  className={index > 0 ? `mt-8 border-t pt-7 ${theme.borderSubtle}` : ''}
                >
                  <h2 className={`mb-1 text-lg font-bold leading-snug ${theme.heading}`}>{chapter.title || `第 ${index + 1} 章`}</h2>
                  {chapter.subtitle && <p className={`mb-4 text-[11px] ${theme.textMuted}`}>{chapter.subtitle}</p>}
                  <div className={theme.text}>{renderChapterBody(chapter)}</div>
                </article>
              ))}
            </div>
          )}
          {openError && (
            <div className="mx-4 mt-4 rounded-lg border border-rose-400/25 bg-rose-400/10 px-3 py-2 text-xs text-rose-200">
              {openError}
            </div>
          )}
        </main>
      </div>

      <footer className={`shrink-0 border-t px-2 py-1.5 ${theme.border} ${theme.card}`}>
        <div className="flex items-center gap-2">
          <IconButton theme={theme} title="上一页 (K)" onClick={goPrev} disabled={atBookStart}>
            <ChevronLeft className="h-4 w-4" />
          </IconButton>
          <div className="flex min-w-0 flex-1 items-center gap-2">
            <input
              type="range"
              min={1}
              max={Math.max(1, pageMode ? pagedCount : totalUnits)}
              value={pageMode ? Math.min(pagedPage + 1, Math.max(1, pagedCount)) : Math.min(currentUnit, Math.max(1, totalUnits))}
              onChange={(event) => {
                const value = Number(event.target.value)
                if (isPdf) setPdfPage(value)
                else if (pageMode) setPagedPage(Math.max(0, value - 1))
                else jumpToChapter(value - 1, { smooth: false })
              }}
              className="min-w-0 flex-1 accent-amber-400"
              aria-label="阅读进度"
            />
            {isPdf ? (
              <div className="flex shrink-0 items-center gap-1 text-[10px]">
                <input
                  type="number"
                  min={1}
                  max={pdfPageCount || 1}
                  value={pageInput}
                  onChange={(event) => setPageInput(event.target.value)}
                  onBlur={commitPageInput}
                  onKeyDown={(event) => { if (event.key === 'Enter') { event.preventDefault(); commitPageInput() } }}
                  className={`h-6 w-11 rounded border px-1 text-center tabular-nums outline-none ${theme.border} bg-black/10`}
                />
                <span className={theme.textMuted}>/ {pdfPageCount}</span>
              </div>
            ) : pageMode ? (
              <span className={`shrink-0 text-[10px] tabular-nums ${theme.textMuted}`}>
                {pagedPage + 1} / {pagedCount} 页 · 第 {currentUnit} / {totalUnits} 章
              </span>
            ) : (
              <span className={`shrink-0 text-[10px] tabular-nums ${theme.textMuted}`}>
                {currentUnit} / {totalUnits} 章
              </span>
            )}
          </div>
          <IconButton theme={theme} title="下一页 (J)" onClick={goNext} disabled={atBookEnd}>
            <ChevronRight className="h-4 w-4" />
          </IconButton>
        </div>
      </footer>
    </div>
  )

  return (
    <div
      ref={rootRef}
      data-reader-root
      data-reader-view={view}
      data-active-theme={prefs.theme}
      tabIndex={-1}
      onDragEnter={handleDragEnter}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
      onPointerDownCapture={() => {
        if (!rootRef.current?.contains(document.activeElement)) {
          rootRef.current?.focus({ preventScroll: true })
        }
      }}
      className={`relative flex h-full min-h-0 flex-col outline-none ${theme.bg} ${theme.text}`}
      style={{ '--reader-accent': theme.accent }}
    >
      {view === 'reading' && book ? renderReading() : renderLibrary()}

      {dragging && (
        <div className="pointer-events-none absolute inset-0 z-[45] grid place-items-center bg-black/55 p-6 backdrop-blur-[1px]">
          <div className="flex max-w-sm flex-col items-center gap-2 rounded-2xl border border-amber-300/40 bg-surface-900/90 px-8 py-6 text-center shadow-2xl">
            <Upload className="h-7 w-7 text-amber-300" />
            <p className="text-sm font-semibold text-white">松开导入到阅览</p>
            <p className="text-[11px] text-surface-400">支持 EPUB / PDF / TXT / Markdown，文件会复制到本地书架。</p>
          </div>
        </div>
      )}

      {notice && (
        <div className={`pointer-events-none absolute right-3 top-14 z-40 rounded-lg border px-3 py-2 text-[11px] shadow-xl ${theme.border} ${theme.card} ${theme.text}`}>
          {notice}
        </div>
      )}

      {loadingDoc && (
        <div className="absolute inset-0 z-50 grid place-items-center bg-black/30 backdrop-blur-[1px]">
          <div className={`flex items-center gap-2 rounded-xl px-4 py-3 text-xs shadow-2xl ${theme.card} ${theme.text}`}>
            <Loader2 className="h-4 w-4 animate-spin" /> 正在打开书籍…
          </div>
        </div>
      )}

      {lightbox?.filename && (
        <Lightbox
          filename={lightbox.filename}
          label={lightbox.label}
          onClose={() => setLightbox(null)}
          portalTo={rootRef.current}
          topOffset={0}
          zIndex={500}
        />
      )}
      {lightbox?.src && (
        <div
          className="absolute inset-0 z-50 flex cursor-zoom-out items-center justify-center bg-black/80 p-6 backdrop-blur-sm"
          onClick={() => setLightbox(null)}
          role="presentation"
        >
          <img src={lightbox.src} alt={lightbox.label || ''} className="max-h-full max-w-full rounded-lg object-contain shadow-2xl" />
        </div>
      )}
    </div>
  )
}
