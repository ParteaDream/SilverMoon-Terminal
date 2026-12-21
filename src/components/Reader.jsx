/**
 * Reader.jsx — 通用全屏阅读器（书籍卷章 / 角色故事共用）
 *
 * 原本是 CharacterDetailPage.jsx 里的 StoryReader，只能读角色故事（固定主题 +
 * 章节/滚动双模式）。书籍的正文是多卷结构，与角色故事的需求完全一致，因此抽到这里
 * 共用，并顺带补了三件原来没有的事：
 *   · 阅读进度记忆：按 progressKey 记住上次读到第几章，再次打开直接续读
 *   · 字号调节：小 / 中 / 大 / 特大，与主题、模式一起存进 user.json
 *   · 目录带序号，长目录（《白之公主与六侏儒》七卷）一眼能看出读到哪
 *
 * 快捷键：Esc 关闭，F 切换滚动/章节模式，章节模式下 A/D 或 ←/→ 翻章。
 * 章节内容交给 BookContent 渲染：段落文字（[color=…]/[b] 标记由 ColoredSpan 解析，
 * 不用 ColoredText 是因为后者强制 text-white、会盖掉各套主题的正文色）与
 * `[img:文件名]` 插图块混排，插图点击后交给通用图片观看器（Lightbox）。
 */
import { useState, useEffect, useCallback, useMemo, useRef } from 'react'
import { createPortal } from 'react-dom'
import { X, BookOpen, FileText, Type, List } from 'lucide-react'
import BookContent, { ContentImageCount } from './BookContent'
import Lightbox from './Lightbox'

// ═══════════════════════════════════════════════
// 主题
// ═══════════════════════════════════════════════
/**
 * 阅读器配色。五套由暗到亮，正文对比度按 WCAG AAA 校准（暗色主题正文 ≈ 10.7:1，
 * 仿古/柔光 ≈ 8~10:1），页眉/侧栏都用同一色系，避免「正文暖、控件冷」的割裂。
 *
 *   brand   墨金：取软件当前主题（开拓金，黑金）的 #23222B 底 + #E4CBB0 香槟色，
 *                 作为默认第一套；和侧栏、按钮的金色属于同一族
 *   dark    暖夜：低蓝光的暖炭灰，替代原来的冷紫暗色，暗光下更耐看
 *   sepiaDark 暗米：暗光版的米色（深棕底 + 米黄字），原仿古的低照度版本
 *   sepia   仿古：保留米色纸感，只把底色调深一档、文字加深，降低亮光下的刺眼感
 *   light   柔光：暖灰白纸面，替代近纯白的亮色
 *
 * 键名沿用原来的 dark / sepia / light，已保存的 readerTheme 不会失效；
 * brand / sepiaDark 是新键。主题顺序即色块顺序，第一项是默认。
 */
export const READER_THEMES = {
  brand: {
    name: '墨金', isLight: false, accent: '#c8ac7d',
    bg: 'bg-[#23222b]', card: 'bg-[#2c2b36]',
    text: 'text-[#ded4c6]', textMuted: 'text-[#a49a8d]', heading: 'text-[#f0e5d5]',
    chapterText: 'text-[#ded4c6]/75', chapterHover: 'hover:text-[#f0e5d5] hover:bg-[#e4cbb0]/10',
    buttonBg: 'bg-[#e4cbb0]/10', buttonHover: 'hover:bg-[#e4cbb0]/15', buttonText: 'text-[#ded4c6]/70',
    buttonActive: 'bg-[#e4cbb0]/20 text-[#f0e5d5]',
    border: 'border-[#3a3844]', borderSubtle: 'border-[#e4cbb0]/10',
    chapterActive: 'bg-[#c8ac7d]/15 text-[#e4cbb0] border-l-2 border-[#c8ac7d]',
    chapterInactive: 'text-[#ded4c6]/75 border-l-2 border-transparent',
    toggleBg: 'bg-[#e4cbb0]/10', toggleActive: 'bg-[#e4cbb0]/20 text-[#f0e5d5]',
    toggleInactive: 'text-[#ded4c6]/40 hover:text-[#ded4c6]/60',
    hint: 'rgba(228,203,176,0.28)',
  },
  dark: {
    name: '暖夜', isLight: false, accent: '#c0a06b',
    bg: 'bg-[#1d1a17]', card: 'bg-[#26221e]',
    text: 'text-[#d6cabb]', textMuted: 'text-[#9c8f80]', heading: 'text-[#eadcc9]',
    chapterText: 'text-[#d6cabb]/75', chapterHover: 'hover:text-[#eadcc9] hover:bg-[#c0a06b]/10',
    buttonBg: 'bg-[#c0a06b]/10', buttonHover: 'hover:bg-[#c0a06b]/15', buttonText: 'text-[#d6cabb]/70',
    buttonActive: 'bg-[#c0a06b]/20 text-[#eadcc9]',
    border: 'border-[#332d27]', borderSubtle: 'border-[#c0a06b]/10',
    chapterActive: 'bg-[#c0a06b]/15 text-[#dcc08f] border-l-2 border-[#c0a06b]',
    chapterInactive: 'text-[#d6cabb]/75 border-l-2 border-transparent',
    toggleBg: 'bg-[#c0a06b]/10', toggleActive: 'bg-[#c0a06b]/20 text-[#eadcc9]',
    toggleInactive: 'text-[#d6cabb]/40 hover:text-[#d6cabb]/60',
    hint: 'rgba(214,202,187,0.28)',
  },
  sepiaDark: {
    name: '暗米', isLight: false, accent: '#c9a468',
    bg: 'bg-[#2a231b]', card: 'bg-[#342c22]',
    text: 'text-[#e5d6c0]', textMuted: 'text-[#b3a189]', heading: 'text-[#f3e5cf]',
    chapterText: 'text-[#e5d6c0]/75', chapterHover: 'hover:text-[#f3e5cf] hover:bg-[#c9a468]/15',
    buttonBg: 'bg-[#c9a468]/10', buttonHover: 'hover:bg-[#c9a468]/15', buttonText: 'text-[#e5d6c0]/70',
    buttonActive: 'bg-[#c9a468]/20 text-[#f3e5cf]',
    border: 'border-[#45392b]', borderSubtle: 'border-[#c9a468]/10',
    chapterActive: 'bg-[#c9a468]/15 text-[#e2c084] border-l-2 border-[#c9a468]',
    chapterInactive: 'text-[#e5d6c0]/75 border-l-2 border-transparent',
    toggleBg: 'bg-[#c9a468]/10', toggleActive: 'bg-[#c9a468]/20 text-[#f3e5cf]',
    toggleInactive: 'text-[#e5d6c0]/40 hover:text-[#e5d6c0]/60',
    hint: 'rgba(229,214,192,0.28)',
  },
  sepia: {
    name: '仿古', isLight: true, accent: '#a9773d',
    bg: 'bg-[#f1e6d1]', card: 'bg-[#e9dcc4]',
    text: 'text-[#4f3e2d]', textMuted: 'text-[#75614a]', heading: 'text-[#37281a]',
    chapterText: 'text-[#37281a]/75', chapterHover: 'hover:text-[#2a1a0c] hover:bg-[#d4c4a8]/45',
    buttonBg: 'bg-[#d4c4a8]/60', buttonHover: 'hover:bg-[#c8b490]/70', buttonText: 'text-[#4f3e2d]/70',
    buttonActive: 'bg-[#c8b490]/75 text-[#37281a]',
    border: 'border-[#d7c5a9]', borderSubtle: 'border-[#4f3e2d]/10',
    chapterActive: 'bg-[#b5854a]/20 text-[#7a5722] border-l-2 border-[#a9773d]',
    chapterInactive: 'text-[#37281a]/75 border-l-2 border-transparent',
    toggleBg: 'bg-[#d4c4a8]/55', toggleActive: 'bg-[#c8b490]/75 text-[#37281a]',
    toggleInactive: 'text-[#4f3e2d]/40 hover:text-[#4f3e2d]/60',
    hint: 'rgba(55,40,26,0.35)',
  },
  light: {
    name: '柔光', isLight: true, accent: '#806538',
    bg: 'bg-[#e9e6e0]', card: 'bg-[#e0dcd4]',
    text: 'text-[#35312c]', textMuted: 'text-[#686258]', heading: 'text-[#201d19]',
    chapterText: 'text-[#201d19]/75', chapterHover: 'hover:text-[#201d19] hover:bg-[#d2ccc2]/70',
    buttonBg: 'bg-[#d2ccc2]/70', buttonHover: 'hover:bg-[#c7c0b5]/80', buttonText: 'text-[#35312c]/70',
    buttonActive: 'bg-[#c7c0b5] text-[#201d19]',
    border: 'border-[#d2ccc2]', borderSubtle: 'border-[#35312c]/10',
    chapterActive: 'bg-[#806538]/10 text-[#785f36] border-l-2 border-[#806538]',
    chapterInactive: 'text-[#201d19]/75 border-l-2 border-transparent',
    toggleBg: 'bg-[#d2ccc2]/80', toggleActive: 'bg-[#c7c0b5] text-[#201d19]',
    toggleInactive: 'text-[#35312c]/35 hover:text-[#35312c]/55',
    hint: 'rgba(32,29,25,0.32)',
  },
}

/** 色块用「阅读背景色」表示；第一个墨金用黑金双色，和软件的香槟金按钮对应 */
export const READER_THEME_SWATCHES = {
  brand: 'linear-gradient(135deg, #23222b 0 58%, #c8ac7d 58% 100%)',
  dark: '#1d1a17',
  sepiaDark: '#2a231b',
  sepia: '#f1e6d1',
  light: '#e9e6e0',
}

/** 正文字号档位（px），与主题/模式一起记进 user.json */
export const READER_FONT_SIZES = [
  { key: 'sm', label: '小', px: 13 },
  { key: 'md', label: '中', px: 14 },
  { key: 'lg', label: '大', px: 16 },
  { key: 'xl', label: '特大', px: 18 },
]

// ═══════════════════════════════════════════════
// 阅读偏好（主题 / 模式 / 字号）—— 模块级缓存，全局共用一份
// ═══════════════════════════════════════════════
const DEFAULT_PREFS = { theme: 'brand', mode: 'scroll', fontSize: 'md' }
let _prefs = { ...DEFAULT_PREFS }
let _prefsLoaded = false
let _prefsPromise = null
const _prefsListeners = new Set()

function notifyPrefs() {
  for (const fn of _prefsListeners) { try { fn({ ..._prefs }) } catch (_) {} }
}

/** 首次使用时从 user.json 读一次，之后所有 Reader 实例共享 */
export function loadReaderPrefs() {
  if (_prefsPromise) return _prefsPromise
  _prefsPromise = (async () => {
    try {
      const res = await window.electronAPI?.getUserConfig?.()
      const cfg = (res && res.config) || {}
      if (cfg.readerTheme && READER_THEMES[cfg.readerTheme]) _prefs.theme = cfg.readerTheme
      if (cfg.readerMode === 'scroll' || cfg.readerMode === 'chapter') _prefs.mode = cfg.readerMode
      if (cfg.readerFontSize && READER_FONT_SIZES.some(f => f.key === cfg.readerFontSize)) _prefs.fontSize = cfg.readerFontSize
    } catch (_) { /* 用默认值 */ }
    _prefsLoaded = true
    notifyPrefs()
    return { ..._prefs }
  })()
  return _prefsPromise
}

export function setReaderPref(key, value) {
  if (_prefs[key] === value) return
  _prefs = { ..._prefs, [key]: value }
  notifyPrefs()
  const cfgKey = key === 'theme' ? 'readerTheme' : key === 'mode' ? 'readerMode' : 'readerFontSize'
  try { window.electronAPI?.setUserConfig(cfgKey, value) } catch (_) {}
}

/** 订阅偏好变化（Reader / 角色语音页共用；偏好是模块级单例，跨实例同步） */
export function useReaderPrefs() {
  const [prefs, setPrefs] = useState({ ..._prefs })
  useEffect(() => {
    _prefsListeners.add(setPrefs)
    if (!_prefsLoaded) loadReaderPrefs()
    else setPrefs({ ..._prefs })
    return () => { _prefsListeners.delete(setPrefs) }
  }, [])
  return prefs
}

// ═══════════════════════════════════════════════
// 阅读进度（按 progressKey 记在 localStorage）
// ═══════════════════════════════════════════════
const PROGRESS_PREFIX = 'reader_progress:'

export function readReaderProgress(progressKey) {
  if (!progressKey) return 0
  try {
    const v = Number(localStorage.getItem(PROGRESS_PREFIX + progressKey))
    return Number.isFinite(v) && v > 0 ? v : 0
  } catch (_) { return 0 }
}

export function writeReaderProgress(progressKey, index) {
  if (!progressKey) return
  try { localStorage.setItem(PROGRESS_PREFIX + progressKey, String(index || 0)) } catch (_) {}
}

// ═══════════════════════════════════════════════
// 阅读器
// ═══════════════════════════════════════════════

/**
 * @param {object} props
 * @param {Array<{id?:any,title:string,content?:string,subtitle?:string}>} props.chapters 章节列表
 * @param {string} [props.title]     顶部标题（书名 / 角色名）
 * @param {string} [props.subtitle]  顶部副标题（默认「共 N 篇」）
 * @param {string} [props.progressKey] 进度记忆键（如 `book_12`）；不传则不记忆
 * @param {number} [props.initialChapter] 覆盖记忆的起始章
 * @param {string} [props.emptyText] 单章无正文时的占位文案
 */
export default function Reader({
  chapters,
  title,
  subtitle,
  progressKey,
  initialChapter,
  emptyText = '暂无内容',
  onClose,
  icon,
}) {
  const list = useMemo(() => (chapters || []).filter(Boolean), [chapters])
  const prefs = useReaderPrefs()
  const theme = READER_THEMES[prefs.theme] ? prefs.theme : 'dark'
  const mode = prefs.mode
  const t = READER_THEMES[theme]
  const fontPx = (READER_FONT_SIZES.find(f => f.key === prefs.fontSize) || READER_FONT_SIZES[1]).px

  const [activeIdx, setActiveIdx] = useState(() => {
    if (initialChapter != null) return Math.min(initialChapter, Math.max(0, list.length - 1))
    const saved = readReaderProgress(progressKey)
    return Math.min(saved, Math.max(0, list.length - 1))
  })
  const [animating, setAnimating] = useState(false)
  const [animDir, setAnimDir] = useState(1)
  // 插图观看器：**必须挂在阅读器顶层**。正文外面套着带 transform 的容器（章节切换
  // 动画的 translate-x-0），在里面渲染会让 Lightbox 的 `fixed inset-0` 变成相对那个
  // 容器定位、遮罩只盖住正文一栏。挂在顶层同时也让"观看器开着时让出 Esc/F/A/D"
  // 变成一个普通的状态判断。
  const [viewingImage, setViewingImage] = useState(null)
  const viewerOpen = !!viewingImage
  const contentRef = useRef(null)
  const scrollJumping = useRef(false)  // 侧栏点击跳转中，暂停 Observer 更新
  const ioFrame = useRef(null)         // Observer → setActiveIdx 的合帧句柄
  const pendingIdx = useRef(null)

  const chapter = list[activeIdx]
  const hasPrev = activeIdx > 0
  const hasNext = activeIdx < list.length - 1

  // 章节变化即记进度：滚动模式下换章可能一帧内连着触发，写盘会卡在滚动帧里，
  // 所以延后 300ms 合批；关闭阅读器 / 换书时再补写一次最新进度。
  const progressRef = useRef({ key: progressKey, idx: activeIdx })
  useEffect(() => {
    progressRef.current = { key: progressKey, idx: activeIdx }
  }, [progressKey, activeIdx])
  useEffect(() => {
    if (list.length === 0) return undefined
    const timer = setTimeout(() => writeReaderProgress(progressKey, activeIdx), 300)
    return () => clearTimeout(timer)
  }, [activeIdx, progressKey, list.length])
  useEffect(() => () => {
    const { key, idx } = progressRef.current
    writeReaderProgress(key, idx)
  }, [])

  const goToChapter = useCallback((idx) => {
    if (idx < 0 || idx >= list.length || animating) return
    setAnimDir(idx > activeIdx ? 1 : -1)
    setAnimating(true)
    setTimeout(() => { setActiveIdx(idx); setAnimating(false) }, 250)
  }, [activeIdx, list.length, animating])

  // ── 滚动模式：IntersectionObserver 自动高亮当前章 ──
  useEffect(() => {
    if (mode !== 'scroll' || !contentRef.current) return
    const visible = new Map()
    const observer = new IntersectionObserver(
      (entries) => {
        if (scrollJumping.current) return
        for (const entry of entries) {
          const idx = parseInt(entry.target.dataset.chapterIdx, 10)
          if (isNaN(idx)) continue
          if (entry.isIntersecting) visible.set(idx, Math.max(visible.get(idx) || 0, entry.intersectionRatio))
          else visible.delete(idx)
        }
        if (visible.size > 0) {
          let best = Infinity
          for (const idx of visible.keys()) if (idx < best) best = idx
          // 滚动中 observer 会连着触发；合到下一帧只提交一次，避免整本重渲占住滚动帧。
          if (pendingIdx.current !== best) {
            pendingIdx.current = best
            if (ioFrame.current == null) {
              ioFrame.current = requestAnimationFrame(() => {
                ioFrame.current = null
                const next = pendingIdx.current
                if (next != null) setActiveIdx(next)
              })
            }
          }
        }
      },
      { root: contentRef.current, threshold: [0, 0.1, 0.3, 0.5, 0.7] }
    )
    contentRef.current.querySelectorAll('[data-chapter-idx]').forEach(el => observer.observe(el))
    return () => {
      observer.disconnect()
      if (ioFrame.current != null) { cancelAnimationFrame(ioFrame.current); ioFrame.current = null }
      pendingIdx.current = null
    }
  }, [mode, list])

  // ── 滚动模式：点击目录 → 滚到该章 ──
  const scrollToChapter = useCallback((idx) => {
    setActiveIdx(idx)
    if (mode === 'scroll' && contentRef.current) {
      scrollJumping.current = true
      const el = contentRef.current.querySelector('[data-chapter-idx="' + idx + '"]')
      if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' })
      clearTimeout(scrollToChapter._timer)
      scrollToChapter._timer = setTimeout(() => { scrollJumping.current = false }, 800)
    } else {
      goToChapter(idx)
    }
  }, [mode, goToChapter])

  // ── 快捷键 ──
  useEffect(() => {
    const onKey = (e) => {
      if (viewerOpen) return          // 图片观看器在顶层，键位归它（它自己处理 Esc / +/-）
      if (e.key === 'Escape') { onClose?.(); return }
      if (e.key === 'f' || e.key === 'F') {
        e.preventDefault()
        setReaderPref('mode', mode === 'scroll' ? 'chapter' : 'scroll')
        return
      }
      if (mode === 'chapter' && ['a', 'A', 'd', 'D', 'ArrowLeft', 'ArrowRight'].includes(e.key)) {
        e.preventDefault()
        if (e.key === 'a' || e.key === 'A' || e.key === 'ArrowLeft') goToChapter(activeIdx - 1)
        else goToChapter(activeIdx + 1)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [mode, activeIdx, onClose, goToChapter, viewerOpen])

  // 章节模式切换时回到顶部（滚动模式不重置，由用户自由滚动）
  useEffect(() => {
    if (mode !== 'scroll' && contentRef.current) contentRef.current.scrollTop = 0
  }, [activeIdx, mode])

  // 切到滚动模式时定位到当前章，继承章节模式的阅读进度
  const prevMode = useRef(mode)
  useEffect(() => {
    if (mode === 'scroll' && prevMode.current !== 'scroll' && contentRef.current) {
      const el = contentRef.current.querySelector(`[data-chapter-idx="${activeIdx}"]`)
      if (el) el.scrollIntoView({ block: 'start' })
    }
    prevMode.current = mode
  }, [mode, activeIdx])

  if (list.length === 0) return null

  const total = list.length

  // 阅读器必须是**真正的全屏浮层**。
  // 书籍板块把它渲染在 SplitDetail 的详情栏里，而详情栏带 `backdrop-filter`
  // （液态玻璃）和入场 `transform`：这两者都会给 fixed 后代造一个新的包含块，
  // 于是 `fixed inset-0` 只盖住详情栏那一块。统一 portal 到 body，任何容器里打开
  // 都是整屏；标题栏 / 正文 / 插图的层级关系不变。
  if (typeof document === 'undefined') return null

  return createPortal(
    <div className="fixed inset-0 z-[250] flex no-drag" data-active-theme={theme} data-help-target="reader">
      {/* 背景只做压暗，不加 backdrop-blur：整屏滤镜会让每一帧滚动都重算背后内容，
          是滚动模式「文字迟迟才出来」的主要开销之一。 */}
      <div className="fixed inset-0 bg-black/60" />
      <div className={`relative z-10 flex flex-1 m-3 sm:m-6 rounded-2xl overflow-hidden shadow-2xl border ${t.border} ${t.bg} animate-fade-in transition-colors duration-500`}>
        {/* ── 左侧目录 ── */}
        <div className={`w-52 lg:w-60 flex-shrink-0 border-r ${t.border} flex flex-col ${t.card} transition-colors duration-500`}>
          <div className={`px-4 py-3 border-b ${t.borderSubtle}`}>
            <h3 className={`text-sm font-semibold ${t.heading} truncate`} title={title}>{title || ''}</h3>
            <p className={`text-[10px] ${t.textMuted} mt-0.5`}>{subtitle || `共 ${total} 篇`}</p>
          </div>
          <div className="flex-1 overflow-y-auto py-2">
            {list.map((c, i) => (
              <button key={c.id != null ? c.id : i} tabIndex={-1} onMouseDown={e => e.preventDefault()} onClick={() => scrollToChapter(i)}
                className={`w-full text-left px-3 py-2.5 text-xs transition-colors duration-200 flex items-center gap-2 ${
                  i === activeIdx ? t.chapterActive : `${t.chapterText} ${t.chapterHover} border-l-2 border-transparent`
                }`}>
                <span className={`w-5 flex-shrink-0 text-[10px] tabular-nums ${i === activeIdx ? '' : t.textMuted}`}>{i + 1}</span>
                <FileText className="w-3 h-3 flex-shrink-0" />
                <span className="truncate flex-1">{c.title}</span>
              </button>
            ))}
          </div>
          <div className={`border-t ${t.borderSubtle} px-4 py-3 space-y-2.5 transition-colors duration-500`}>
            <div className="flex items-center gap-1.5">
              {Object.entries(READER_THEMES).map(([th, thm]) => {
                // 浅色主题的色块放在浅色面板上，白色描边会看不见，改用深色细边
                const idleBorder = thm.isLight ? 'rgba(84,71,52,0.28)' : 'rgba(255,255,255,0.16)'
                const label = th === 'brand' ? `${thm.name}（默认）` : thm.name
                return (
                  <div key={th} data-reader-theme={th} role="button" tabIndex={-1}
                    aria-label={`切换到${label}主题`} title={label}
                    onClick={() => setReaderPref('theme', th)}
                    className="w-6 h-6 rounded-full border-2 transition-[border-color,box-shadow] duration-300 cursor-pointer"
                    style={{
                      background: READER_THEME_SWATCHES[th],
                      borderColor: theme === th ? thm.accent : idleBorder,
                      boxShadow: theme === th ? `0 0 0 2px ${thm.accent}33` : undefined,
                    }}
                    onMouseEnter={e => { if (theme !== th) e.currentTarget.style.borderColor = thm.accent }}
                    onMouseLeave={e => { if (theme !== th) e.currentTarget.style.borderColor = idleBorder }} />
                )
              })}
            </div>
            <div className={`flex items-center rounded-lg ${t.toggleBg} p-0.5 transition-colors duration-300`}>
              <button onMouseDown={e => e.preventDefault()} onClick={() => setReaderPref('mode', 'scroll')}
                className={`flex-1 py-1 rounded-md text-[10px] transition-colors duration-200 ${mode === 'scroll' ? t.toggleActive : t.toggleInactive}`}>滚动</button>
              <button onMouseDown={e => e.preventDefault()} onClick={() => setReaderPref('mode', 'chapter')}
                className={`flex-1 py-1 rounded-md text-[10px] transition-colors duration-200 ${mode === 'chapter' ? t.toggleActive : t.toggleInactive}`}>章节</button>
            </div>
            <div className={`flex items-center gap-1 rounded-lg ${t.toggleBg} p-0.5 transition-colors duration-300`}>
              <Type className={`w-3 h-3 mx-1 flex-shrink-0 ${t.textMuted}`} />
              {READER_FONT_SIZES.map(f => (
                <button key={f.key} onMouseDown={e => e.preventDefault()} onClick={() => setReaderPref('fontSize', f.key)}
                  className={`flex-1 py-1 rounded-md text-[10px] transition-colors duration-200 ${prefs.fontSize === f.key ? t.toggleActive : t.toggleInactive}`}>{f.label}</button>
              ))}
            </div>
            <div className="text-center text-[8px] pointer-events-none" style={{ color: t.hint }}>
              F 切换模式 · {list.length > 1 ? 'A/D 翻页 · ' : ''}Esc 关闭
            </div>
          </div>
        </div>

        {/* ── 正文 ── */}
        <div className="flex-1 flex flex-col min-w-0">
          <div className={`flex items-center justify-between px-5 py-3 border-b ${t.border} flex-shrink-0 transition-colors duration-500 drag-region`}>
            <div className="flex items-center gap-2 min-w-0 no-drag">
              {icon || <BookOpen className="w-4 h-4 text-primary-400 flex-shrink-0" />}
              <span className={`text-sm font-medium ${t.heading} truncate`}>{chapter?.title || ''}</span>
              {chapter?.subtitle && <span className={`text-[11px] ${t.textMuted} truncate flex-shrink-0`}>{chapter.subtitle}</span>}
              {chapter?.content && <ContentImageCount text={chapter.content} />}
            </div>
            <div className="flex items-center gap-2 flex-shrink-0 ml-2 no-drag">
              {total > 1 && <span className={`text-[11px] ${t.textMuted} tabular-nums`}>{activeIdx + 1} / {total}</span>}
              <button onClick={onClose} className={`p-1.5 rounded-lg ${t.textMuted} ${t.buttonBg} ${t.buttonHover} transition-colors`} title="关闭 (Esc)">
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>

          {mode === 'scroll' ? (
            <div ref={contentRef} data-search-highlight-scope className={`flex-1 overflow-y-auto px-6 sm:px-12 lg:px-20 py-8 ${t.text} leading-relaxed transition-colors duration-500`}
              style={{ fontSize: `${fontPx}px` }}>
              <div className="max-w-2xl mx-auto space-y-12">
                {list.map((c, i) => (
                  <div key={c.id != null ? c.id : i} data-chapter-idx={i} className="pt-4">
                    <h2 className={`font-bold mb-4 ${t.heading}`} style={{ fontSize: `${fontPx + 4}px`, scrollMarginTop: '1rem' }}>{c.title}</h2>
                    {c.subtitle && <p className={`text-[11px] ${t.textMuted} mb-3 -mt-2`}>{c.subtitle}</p>}
                    <BookContent text={c.content} emptyText={c.content ? '' : emptyText} className={t.textMuted}
                      onImageClick={setViewingImage} />
                    {i < list.length - 1 && <div className={`mt-8 pt-4 border-t ${t.border} text-center text-[10px] ${t.textMuted}`}>— 第 {i + 1} 篇完 —</div>}
                  </div>
                ))}
                <div className="h-[40vh]" />
              </div>
            </div>
          ) : (
            <div className="flex-1 flex flex-col min-h-0 overflow-hidden">
              <div ref={contentRef} data-search-highlight-scope className={`flex-1 overflow-y-auto px-6 sm:px-12 lg:px-20 py-8 ${t.text} leading-relaxed transition-colors duration-500`}
                style={{ fontSize: `${fontPx}px` }}>
                <div className={`max-w-2xl mx-auto transition-all duration-300 ${animating ? (animDir > 0 ? 'opacity-0 translate-x-8' : 'opacity-0 -translate-x-8') : 'opacity-100 translate-x-0'}`}>
                  <h2 className={`font-bold mb-2 ${t.heading}`} style={{ fontSize: `${fontPx + 4}px` }}>{chapter?.title}</h2>
                  {chapter?.subtitle && <p className={`text-[11px] ${t.textMuted} mb-4`}>{chapter.subtitle}</p>}
                  <div className={chapter?.subtitle ? '' : 'mt-4'}>
                    <BookContent text={chapter?.content} emptyText={emptyText} className={t.textMuted}
                      onImageClick={setViewingImage} />
                  </div>
                </div>
              </div>
              <div className={`flex items-center justify-between px-6 py-4 border-t ${t.border} flex-shrink-0 transition-colors duration-500`}>
                <div className="relative">
                  <button onClick={() => goToChapter(activeIdx - 1)} disabled={!hasPrev}
                    className={`px-4 py-2 rounded-lg text-xs ${t.buttonBg} ${t.buttonHover} ${t.buttonText} disabled:opacity-25 transition-colors`}>
                    ← 上一{total > 1 ? '章' : '页'}
                  </button>
                  <span className="absolute -bottom-0.5 -right-0.5 text-[8px] font-mono pointer-events-none" style={{ color: t.hint }}>A</span>
                </div>
                <span className={`text-xs ${t.textMuted} tabular-nums`}>{activeIdx + 1} / {total}</span>
                <div className="relative">
                  <button onClick={() => goToChapter(activeIdx + 1)} disabled={!hasNext}
                    className={`px-4 py-2 rounded-lg text-xs ${t.buttonBg} ${t.buttonHover} ${t.buttonText} disabled:opacity-25 transition-colors`}>
                    下一章 →
                  </button>
                  <span className="absolute -bottom-0.5 left-0.5 text-[8px] font-mono pointer-events-none" style={{ color: t.hint }}>D</span>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* 图片观看器：挂在这一层才不会被困在正文的 transform 容器里 */}
      {viewingImage && (
        <Lightbox
          filename={viewingImage}
          label={chapter?.title || title}
          zIndex={300}
          onClose={() => setViewingImage(null)}
        />
      )}
    </div>,
    document.body
  )
}

/** 阅读按钮（列表页 / 详情页共用的小图标按钮） */
export function ReaderButton({ onClick, label = '阅读', className = '' }) {
  return (
    <button onClick={onClick}
      className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs bg-[rgb(var(--color-1))] text-[rgb(var(--btn-text-1)_/_0.8)] hover:bg-[rgb(var(--scrollbar-thumb))] hover:text-[rgb(var(--btn-text-4th))] hover:scale-105 transition-all ${className}`}>
      <List className="w-3.5 h-3.5" />{label}
    </button>
  )
}
