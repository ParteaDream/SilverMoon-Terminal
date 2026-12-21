// ═════════════════════════════════════════════════════════════════
// GlobalSearch.jsx — Spotlight 全局搜索内容区
//
// 2026-11-29 重建：此文件曾被 /tmp 里同名（大小写不敏感）的
// globalSearch.mjs 备份覆盖；按已编译产物 + src/utils/globalSearch.mjs
// 的导出接口重建，保留索引缓存 / 拼音 / 旅记正文 / 内容定位 / 键盘导航。
// ═════════════════════════════════════════════════════════════════
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import {
  ArrowUpDown, BookOpen, BookOpenText, CalendarClock, ChevronRight, Compass,
  Database, FlaskConical, Gem, Globe, Info, LayoutGrid, LibraryBig, List,
  Loader2, MapPin, Monitor, Package, Palette, RefreshCw, ScrollText, Search,
  Settings, Star, Sword, Trophy, UserRound, Utensils, Wrench, X,
} from 'lucide-react'
import { APPS, SYS_TOOLS } from './appRegistry'
import { useDb } from '../context/DbContext'
import { useTerminal } from '../context/TerminalContext'
import useRovingFocus from '../hooks/useRovingFocus'
import {
  APP_KEYWORDS, CATEGORY_BY_KEY, CONTENT_LOCATE_CATEGORIES, SEARCH_CATEGORIES,
  SEARCH_SORTS, SEARCH_SOURCES, buildSearchIndex, buildStaticSearchItems,
  categoryLabel, countByCategory, groupByCategory, normalizeQuery,
  resolveLocateRoute, searchResults,
} from '../utils/globalSearch.mjs'
import { isPinyinReady, loadPinyinTable } from '../utils/pinyin.mjs'
import {
  getSearchUiState, patchSearchUiState, SEARCH_UI_DEFAULT_LIMIT,
} from '../utils/globalSearchUiState.mjs'
import {
  isSearchIndexStale, loadSearchIndexCache, saveSearchIndexCache, searchIndexAgeDays,
} from '../utils/searchIndexCache.mjs'
import { buildQuestBodySearchItems } from '../utils/questBodySearch.mjs'
import { buildQuestSpeakerSearchItems } from '../utils/questSearch.mjs'
import { clearSearchHighlight, setSearchHighlight } from '../utils/searchHighlight.mjs'

const PAGE_SIZE = SEARCH_UI_DEFAULT_LIMIT

const CATEGORY_ICONS = {
  pages: Compass,
  apps: LayoutGrid,
  changelog: ScrollText,
  characters: UserRound,
  weapons: Sword,
  artifacts: Gem,
  materials: Package,
  foods: Utensils,
  books: BookOpen,
  quests: BookOpenText,
  northland: LibraryBig,
  wisehall: LibraryBig,
  wishes: Star,
  challenges: Trophy,
  gameData: Database,
  websites: Globe,
  markers: MapPin,
  settings: Settings,
}

const ITEM_ICONS = {
  ...CATEGORY_ICONS,
  'calendar-clock': CalendarClock,
  'user-round': UserRound,
  sword: Sword,
  gem: Gem,
  package: Package,
  utensils: Utensils,
  'book-open': BookOpen,
  'book-open-text': BookOpenText,
  'library-big': LibraryBig,
  star: Star,
  trophy: Trophy,
  database: Database,
  globe: Globe,
  monitor: Monitor,
  settings: Settings,
  'scroll-text': ScrollText,
  palette: Palette,
  info: Info,
  wrench: Wrench,
  'flask-conical': FlaskConical,
}

function formatSavedAt(value) {
  if (!value) return ''
  try {
    return new Date(value).toLocaleString('zh-CN', {
      month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
    })
  } catch {
    return ''
  }
}

async function buildDbSearchItems(queryDb, onProgress) {
  const items = []
  for (let index = 0; index < SEARCH_SOURCES.length; index += 1) {
    const source = SEARCH_SOURCES[index]
    try {
      const result = source.api === 'mapQuery'
        ? await window.electronAPI?.mapQuery?.(source.sql)
        : await queryDb(source.sql)
      for (const row of result?.data || []) {
        const item = source.map(row)
        if (item) items.push(item)
      }
    } catch (_) {
      // 单个数据源失败不影响其余来源
    }
    onProgress?.(index + 1, SEARCH_SOURCES.length)
    await new Promise(resolve => setTimeout(resolve, 0))
  }
  return items
}

function ResultIcon({ item, size = 40, className = '' }) {
  const { readImage } = useDb()
  const [image, setImage] = useState(null)

  useEffect(() => {
    let alive = true
    setImage(null)
    if (!item.image) return undefined
    readImage(item.image, Math.max(96, size * 2))
      .then(src => { if (alive && src) setImage(src) })
      .catch(() => {})
    return () => { alive = false }
  }, [item.image, size, readImage])

  const FallbackIcon = ITEM_ICONS[item.icon] || CATEGORY_ICONS[item.category] || Search
  const AppIcon = item.app?.icon
  const gradient = item.app?.color || 'from-white/10 to-white/5'
  const baseClass = `rounded-lg shrink-0 ${className}`
  const style = { width: size, height: size }

  if (image) {
    return (
      <span className={`block overflow-hidden bg-surface-800/60 ${baseClass}`} style={style}>
        <img src={image} alt="" className="w-full h-full object-cover" draggable={false} />
      </span>
    )
  }
  if (AppIcon) {
    return (
      <span
        data-app-icon-tile
        data-app-icon-gradient="1"
        className={`bg-gradient-to-br ${gradient} border border-white/10 flex items-center justify-center ${baseClass}`}
        style={style}
      >
        <AppIcon
          className={`${item.app?.iconClass || 'text-white'} drop-shadow`}
          style={{ width: Math.round(size * 0.52), height: Math.round(size * 0.52) }}
        />
      </span>
    )
  }
  return (
    <span className={`bg-surface-800/60 border border-white/10 flex items-center justify-center text-surface-400 ${baseClass}`} style={style}>
      <FallbackIcon style={{ width: Math.round(size * 0.46), height: Math.round(size * 0.46) }} />
    </span>
  )
}

function CategoryBadge({ item, compact = false }) {
  const category = CATEGORY_BY_KEY[item.category]
  return (
    <span className={`inline-flex items-center rounded-md border text-[9px] px-1.5 py-0.5 leading-none ${category?.tone || 'text-surface-300 bg-surface-700/40 border-surface-600/40'} ${compact ? '' : 'shrink-0'}`}>
      {item.categoryLabel || category?.label || item.category}
    </span>
  )
}

function ItemBadge({ item }) {
  if (!item.badge || item.badge === item.categoryLabel) return null
  return (
    <span className="text-[9px] px-1.5 py-0.5 rounded-md bg-black/30 border border-white/10 text-surface-300 leading-none shrink-0">
      {item.badge}
    </span>
  )
}

function ContentBadge({ item }) {
  if (!item._contentHit) return null
  return (
    <span className="text-[9px] px-1.5 py-0.5 rounded-md bg-sky-500/10 border border-sky-400/20 text-sky-300 leading-none shrink-0">
      内容
    </span>
  )
}

export default function GlobalSearch() {
  const { query, dbPath } = useDb()
  const {
    closeApp, summonApp, launchMemoryHub, launchWisehall, launchBirthday, launchReader,
  } = useTerminal()
  const navigate = useNavigate()
  const location = useLocation()

  const initialUi = useRef(null)
  if (initialUi.current === null) initialUi.current = getSearchUiState()
  const ui = initialUi.current

  const [text, setText] = useState(ui.text)
  const [dbItems, setDbItems] = useState([])
  const [status, setStatus] = useState('loading')
  const [progress, setProgress] = useState({ done: 0, total: SEARCH_SOURCES.length })
  const [savedAt, setSavedAt] = useState(0)
  const [pinyinReady, setPinyinReady] = useState(() => isPinyinReady())
  const [stale, setStale] = useState(false)
  const [ageDays, setAgeDays] = useState(0)
  const [category, setCategory] = useState(ui.category)
  const [sort, setSort] = useState(ui.sort)
  const [view, setView] = useState(ui.view)
  const [limit, setLimit] = useState(ui.limit)

  const inputRef = useRef(null)
  const scrollRef = useRef(null)
  const openingRef = useRef(false)
  const restoredScrollRef = useRef(false)
  const savedScrollRef = useRef(ui.scrollTop)
  const lastQueryKeyRef = useRef(null)
  const questRequestRef = useRef(0)

  // 打开后聚焦搜索框；再次触发 Spotlight 时也重新聚焦
  useEffect(() => {
    const focusInput = () => {
      const input = inputRef.current
      if (!input) return
      input.focus()
      input.select()
    }
    const timer = setTimeout(focusInput, 80)
    window.addEventListener('focus-global-search', focusInput)
    return () => {
      clearTimeout(timer)
      window.removeEventListener('focus-global-search', focusInput)
    }
  }, [])

  // 读取 IndexedDB 里的条目缓存
  useEffect(() => {
    let alive = true
    const key = dbPath || 'browser'
    setStatus('loading')
    loadSearchIndexCache(key)
      .then(cache => {
        if (!alive) return
        if (cache) {
          setDbItems(cache.items || [])
          setSavedAt(cache.savedAt || 0)
          setStale(isSearchIndexStale(cache.savedAt))
          setAgeDays(searchIndexAgeDays(cache.savedAt))
          setStatus('ready')
        } else {
          setStale(false)
          setAgeDays(0)
          setStatus('missing')
        }
      })
      .catch(() => { if (alive) setStatus('missing') })
    return () => { alive = false }
  }, [dbPath])

  const buildIndex = useCallback(async () => {
    if (status === 'building') return
    setStatus('building')
    setProgress({ done: 0, total: SEARCH_SOURCES.length })
    try {
      const items = await buildDbSearchItems(query, (done, total) => setProgress({ done, total }))
      const now = Date.now()
      setDbItems(items)
      setSavedAt(now)
      setStale(false)
      setAgeDays(0)
      setStatus('ready')
      saveSearchIndexCache(dbPath || 'browser', items, now).catch(() => {})
    } catch (error) {
      console.error('[GlobalSearch] build index failed', error)
      setStatus(prev => (prev === 'building' ? (dbItems.length ? 'ready' : 'missing') : prev))
    }
  }, [dbPath, dbItems.length, query, status])

  // 面板状态持久化
  useEffect(() => { patchSearchUiState({ text }) }, [text])
  useEffect(() => { patchSearchUiState({ category }) }, [category])
  useEffect(() => { patchSearchUiState({ sort }) }, [sort])
  useEffect(() => { patchSearchUiState({ view }) }, [view])
  useEffect(() => { patchSearchUiState({ limit }) }, [limit])

  // 静态条目（板块 / 小程序 / 设置）
  const staticItems = useMemo(
    () => buildStaticSearchItems([...APPS, ...SYS_TOOLS.filter(app => app.id !== 'search')], APP_KEYWORDS),
    [],
  )

  // 旅记对话人索引
  const [speakerItems, setSpeakerItems] = useState([])
  useEffect(() => {
    let alive = true
    Promise.resolve(window.electronAPI?.questSpeakerIndex?.())
      .then(result => {
        if (!alive || !Array.isArray(result?.rows) || result.rows.length === 0) return
        setSpeakerItems(buildQuestSpeakerSearchItems(result.rows))
      })
      .catch(() => {})
    return () => { alive = false }
  }, [])

  // 旅记正文检索（220ms 防抖）
  const [questBodyItems, setQuestBodyItems] = useState([])
  const [questBodyStatus, setQuestBodyStatus] = useState('idle')
  useEffect(() => {
    const trimmed = text.trim()
    const requestId = ++questRequestRef.current
    if (!trimmed) {
      setQuestBodyItems([])
      setQuestBodyStatus('idle')
      return undefined
    }
    const search = window.electronAPI?.questContentSearch
    if (!search) {
      setQuestBodyItems([])
      setQuestBodyStatus('unavailable')
      return undefined
    }
    setQuestBodyStatus('searching')
    const timer = setTimeout(() => {
      Promise.resolve(search({ query: trimmed, limit: 60 }))
        .then(result => {
          if (requestId !== questRequestRef.current) return
          if (result?.installed === false) {
            setQuestBodyItems([])
            setQuestBodyStatus('unavailable')
            return
          }
          if (result?.error) {
            setQuestBodyItems([])
            setQuestBodyStatus('error')
            return
          }
          setQuestBodyItems(buildQuestBodySearchItems(result?.hits || [], trimmed))
          setQuestBodyStatus(result?.truncated ? 'truncated' : 'ready')
        })
        .catch(() => {
          if (requestId === questRequestRef.current) {
            setQuestBodyItems([])
            setQuestBodyStatus('error')
          }
        })
    }, 220)
    return () => clearTimeout(timer)
  }, [text])

  // 拼音表按需加载；到齐后重建索引
  useEffect(() => {
    if (pinyinReady) return undefined
    let alive = true
    loadPinyinTable()
      .then(() => { if (alive) setPinyinReady(true) })
      .catch(() => {})
    return () => { alive = false }
  }, [pinyinReady])

  const index = useMemo(
    () => buildSearchIndex([...staticItems, ...speakerItems, ...questBodyItems, ...dbItems]),
    [staticItems, speakerItems, questBodyItems, dbItems, pinyinReady],
  )

  const normalizedQuery = normalizeQuery(text)
  const allResults = useMemo(
    () => (normalizedQuery ? searchResults(index, normalizedQuery, { category: 'all', sort }) : []),
    [index, normalizedQuery, sort],
  )
  const counts = useMemo(() => countByCategory(allResults), [allResults])
  const filteredResults = useMemo(
    () => (category === 'all' ? allResults : allResults.filter(item => item.category === category)),
    [allResults, category],
  )
  const visibleResults = useMemo(() => filteredResults.slice(0, limit), [filteredResults, limit])
  const resultIndexById = useMemo(
    () => new Map(visibleResults.map((item, indexById) => [item.id, indexById])),
    [visibleResults],
  )

  // 查询 / 分类 / 排序变化时回到顶部
  useEffect(() => {
    const key = `${normalizedQuery}|${category}|${sort}`
    if (lastQueryKeyRef.current === null) {
      lastQueryKeyRef.current = key
      return
    }
    if (lastQueryKeyRef.current !== key) {
      lastQueryKeyRef.current = key
      restoredScrollRef.current = true
      setLimit(PAGE_SIZE)
      if (scrollRef.current) scrollRef.current.scrollTop = 0
      patchSearchUiState({ limit: PAGE_SIZE, scrollTop: 0 })
    }
  }, [normalizedQuery, category, sort])

  // 首屏恢复上次滚动位置
  useEffect(() => {
    if (restoredScrollRef.current || status === 'loading' || status === 'building') return undefined
    const timer = setTimeout(() => {
      const node = scrollRef.current
      if (!node) return
      const target = savedScrollRef.current
      if (target > 0) node.scrollTop = target
      restoredScrollRef.current = true
    }, 80)
    return () => clearTimeout(timer)
  }, [status, visibleResults.length])

  const categoryEmpty = Boolean(normalizedQuery) && category !== 'all' && filteredResults.length === 0 && counts.all > 0

  const persistPanelState = useCallback(() => {
    patchSearchUiState({
      text,
      category,
      sort,
      view,
      limit,
      scrollTop: scrollRef.current?.scrollTop ?? 0,
    })
  }, [text, category, sort, view, limit])

  const closeSearch = useCallback(() => {
    persistPanelState()
    closeApp('search')
  }, [closeApp, persistPanelState])

  // 关闭时也记住滚动位置（包括点遮罩关闭）
  useEffect(() => () => {
    patchSearchUiState({ scrollTop: scrollRef.current?.scrollTop ?? 0 })
  }, [])

  const handleScroll = useCallback(event => {
    patchSearchUiState({ scrollTop: event.currentTarget.scrollTop })
  }, [])

  const clearSearch = useCallback(() => {
    setText('')
    setCategory('all')
    setLimit(PAGE_SIZE)
    inputRef.current?.focus()
  }, [])

  const openItem = useCallback(item => {
    if (!item || openingRef.current) return
    openingRef.current = true
    persistPanelState()
    closeApp('search')

    const route = resolveLocateRoute(item)
    if ((item._contentHit || item.locate) && route && CONTENT_LOCATE_CATEGORIES.has(item.category)) {
      setSearchHighlight({
        query: text,
        route,
        category: item.category,
        itemId: item.locateId || item.id,
      })
    } else {
      clearSearchHighlight()
    }

    const action = item.action
    if (action?.type === 'app') {
      if (action.app.id === 'birthday') {
        launchBirthday({}, location.pathname)
        return
      }
      if (action.app.id === 'reader') {
        launchReader({ view: 'library' }, location.pathname)
        return
      }
      navigate('/terminal')
      summonApp(action.app, '/terminal')
      return
    }
    if (action?.type === 'library') {
      window.dispatchEvent(new CustomEvent('open-app-library'))
      return
    }
    if (action?.type === 'marker') {
      navigate('/terminal')
      launchMemoryHub(action.data, '/terminal')
      return
    }
    if (action?.type === 'northland') {
      navigate('/terminal')
      launchWisehall({ module: 'northland', ...action.data, query: text }, '/terminal')
      return
    }
    if (action?.type === 'wisehall') {
      navigate('/terminal')
      const pageKey = action.data?.pageKey || ''
      const moonTab = pageKey === 'teyvathis'
        ? 'teyvathis'
        : pageKey.startsWith('his_')
          ? 'nations'
          : pageKey === 'timeline'
            ? 'timeline'
            : 'basiclore'
      launchWisehall({
        module: 'moon',
        moonTab,
        pageKey,
        sectionKey: action.data?.sectionKey,
        cellKey: action.data?.cellKey,
        query: text,
      }, '/terminal')
      return
    }
    if (route) navigate(route)
  }, [
    closeApp, launchBirthday, launchMemoryHub, launchReader, launchWisehall,
    location.pathname, navigate, persistPanelState, summonApp, text,
  ])

  const roving = useRovingFocus({
    count: visibleResults.length,
    columns: view === 'list' ? 1 : 0,
    wrap: false,
    pageSize: 10,
    onActivate: indexById => openItem(visibleResults[indexById]),
  })

  const handleRootKeyDown = useCallback(event => {
    if (event.nativeEvent?.isComposing || event.keyCode === 229) return
    if (event.key !== 'Escape' || event.defaultPrevented) return
    event.preventDefault()
    if (text) clearSearch()
    else closeSearch()
  }, [clearSearch, closeSearch, text])

  const handleInputKeyDown = useCallback(event => {
    if (event.nativeEvent?.isComposing || event.keyCode === 229) return
    if (event.key === 'Enter') {
      event.preventDefault()
      if (visibleResults[0]) openItem(visibleResults[0])
      return
    }
    if (event.key === 'ArrowDown') {
      event.preventDefault()
      roving.focusFirst()
      return
    }
    if (event.key === 'Escape') {
      event.preventDefault()
      if (text) clearSearch()
      else closeSearch()
    }
  }, [clearSearch, closeSearch, openItem, roving, text, visibleResults])

  function renderResult(item) {
    const indexById = resultIndexById.get(item.id) ?? 0
    if (view === 'gallery') {
      return (
        <button
          key={item.id}
          type="button"
          data-search-result
          {...roving.itemProps(indexById)}
          onClick={() => openItem(item)}
          className="group text-left rounded-xl overflow-hidden border border-white/10 bg-white/5 p-2.5 hover:bg-white/10 hover:border-white/20 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary-400/70 transition-colors"
        >
          <span className="flex justify-center">
            <ResultIcon item={item} size={54} className="transition-transform duration-150 group-hover:scale-105" />
          </span>
          <span className="block mt-2 text-[12px] font-medium text-surface-100 truncate group-hover:text-white">{item.title}</span>
          <span className="block text-[10px] text-surface-500 truncate mt-0.5">
            {item.subtitle || item.description || categoryLabel(item.category)}
          </span>
          <span className="flex flex-wrap items-center gap-1 min-w-0 mt-1.5">
            <CategoryBadge item={item} compact />
            <ContentBadge item={item} />
          </span>
        </button>
      )
    }
    return (
      <button
        key={item.id}
        type="button"
        data-search-result
        {...roving.itemProps(indexById)}
        onClick={() => openItem(item)}
        className="w-full flex items-center gap-3 px-2.5 py-2 rounded-xl text-left border border-transparent hover:bg-white/10 hover:border-white/10 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary-400/70 transition-colors"
      >
        <ResultIcon item={item} size={36} />
        <span className="flex-1 min-w-0">
          <span className="flex items-center gap-1.5 min-w-0">
            <span className="text-[13px] font-medium text-surface-100 truncate">{item.title}</span>
            <ContentBadge item={item} />
            <ItemBadge item={item} />
          </span>
          <span className="block text-[10px] text-surface-500 truncate mt-0.5">
            {item.subtitle || item.description || categoryLabel(item.category)}
          </span>
        </span>
        <CategoryBadge item={item} />
        <ChevronRight className="w-3.5 h-3.5 text-surface-600 shrink-0" aria-hidden="true" />
      </button>
    )
  }

  function renderResultList(items) {
    if (view === 'list') {
      return <div className="space-y-0.5">{items.map(renderResult)}</div>
    }
    return (
      <div className="grid gap-2.5" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(140px, 1fr))' }}>
        {items.map(renderResult)}
      </div>
    )
  }

  const grouped = sort === 'category'
    ? groupByCategory(visibleResults)
    : []

  return (
    <div
      className="max-h-full min-h-0 flex flex-col overflow-hidden"
      data-search-index-status={status}
      onKeyDown={handleRootKeyDown}
    >
      <div className="shrink-0 px-3 pt-3 pb-2">
        <div className="search-field flex items-center gap-2 h-11 px-3 rounded-xl border border-white/10 bg-surface-800/60 transition-colors">
          <Search className="w-4 h-4 text-surface-500 shrink-0" aria-hidden="true" />
          <input
            ref={inputRef}
            type="text"
            value={text}
            onChange={event => setText(event.target.value)}
            onBlur={() => patchSearchUiState({ text })}
            onKeyDown={handleInputKeyDown}
            spellCheck={false}
            autoComplete="off"
            aria-label="全局搜索"
            placeholder="搜索名称、故事正文、旅记台词、版本、书卷、对话人、网站、地图标点或小程序…"
            className="flex-1 min-w-0 bg-transparent text-[15px] text-surface-100 placeholder-surface-500 outline-none"
          />
          {text && (
            <button
              type="button"
              onClick={clearSearch}
              aria-label="清空搜索"
              className="p-1 rounded-md text-surface-500 hover:text-white hover:bg-white/10 transition-colors"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
          <span className="w-px h-4 bg-white/10 shrink-0" aria-hidden="true" />
          <label className="inline-flex items-center gap-0.5 text-[10px] text-surface-500 shrink-0" title="排序方式">
            <ArrowUpDown className="w-3 h-3" aria-hidden="true" />
            <span className="sr-only">排序方式</span>
            <select
              value={sort}
              onChange={event => setSort(event.target.value)}
              aria-label="排序方式"
              className="bg-transparent text-[10px] text-surface-300 px-0.5 py-1 outline-none cursor-pointer"
            >
              {SEARCH_SORTS.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}
            </select>
          </label>
          <div className="flex items-center rounded-md bg-surface-800/60 border border-white/10 p-0.5 shrink-0">
            <button
              type="button"
              onClick={() => setView('list')}
              aria-label="列表视图"
              aria-pressed={view === 'list'}
              title="列表视图"
              className={`p-1 rounded transition-colors ${view === 'list' ? 'bg-white/15 text-white' : 'text-surface-500 hover:text-surface-200'}`}
            >
              <List className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => setView('gallery')}
              aria-label="画廊视图"
              aria-pressed={view === 'gallery'}
              title="画廊视图"
              className={`p-1 rounded transition-colors ${view === 'gallery' ? 'bg-white/15 text-white' : 'text-surface-500 hover:text-surface-200'}`}
            >
              <LayoutGrid className="w-3.5 h-3.5" />
            </button>
          </div>
          {status === 'ready' && (
            <button
              type="button"
              data-search-rebuild-index
              onClick={buildIndex}
              title={`重新编制索引${savedAt ? `（上次：${formatSavedAt(savedAt)}）` : ''}`}
              aria-label="重新编制索引"
              className="p-1 rounded-md text-surface-500 hover:text-white hover:bg-white/10 transition-colors shrink-0"
            >
              <RefreshCw className="w-3.5 h-3.5" />
            </button>
          )}
          {(status === 'loading' || status === 'building') && (
            <Loader2 className="w-3.5 h-3.5 animate-spin text-surface-500 shrink-0" aria-label="正在读取索引" />
          )}
        </div>

        {status === 'missing' && (
          <div className="mt-2 flex items-center gap-2 px-2.5 py-2 rounded-lg border border-amber-400/20 bg-amber-500/10">
            <Database className="w-3.5 h-3.5 text-amber-300 shrink-0" aria-hidden="true" />
            <p className="flex-1 min-w-0 text-[10px] leading-relaxed text-amber-100/75">
              数据库索引尚未编制，当前可搜索板块 / 小程序 / 设置、旅记对话人与旅记正文。编制后可搜索全部条目与正文。
            </p>
            <button
              type="button"
              data-search-build-index
              onClick={buildIndex}
              className="shrink-0 px-2.5 py-1 rounded-md text-[10px] font-medium bg-amber-400/15 border border-amber-300/25 text-amber-100 hover:bg-amber-400/25 transition-colors"
            >
              编制索引
            </button>
          </div>
        )}

        {status === 'building' && (
          <div className="mt-2 flex items-center gap-2 px-2.5 py-2 rounded-lg border border-primary-400/20 bg-primary-500/10">
            <Loader2 className="w-3.5 h-3.5 animate-spin text-primary-300 shrink-0" aria-hidden="true" />
            <span className="text-[10px] text-primary-100/80 shrink-0">正在编制索引 {progress.done}/{progress.total}</span>
            <span className="flex-1 h-1 rounded-full bg-white/10 overflow-hidden" aria-hidden="true">
              <span
                className="block h-full rounded-full bg-primary-400 transition-[width] duration-200"
                style={{ width: `${progress.total ? Math.round(progress.done / progress.total * 100) : 0}%` }}
              />
            </span>
          </div>
        )}

        {status === 'ready' && stale && (
          <div data-search-index-stale className="mt-2 flex items-center gap-2 px-2.5 py-2 rounded-lg border border-amber-400/25 bg-amber-500/10">
            <CalendarClock className="w-3.5 h-3.5 text-amber-300 shrink-0" aria-hidden="true" />
            <p className="flex-1 min-w-0 text-[10px] leading-relaxed text-amber-100/80">
              数据库索引已 {ageDays} 天未更新{savedAt ? `（上次编制：${formatSavedAt(savedAt)}）` : ''}。新加入的角色、书籍或正文可能还搜不到，建议重新编制。
            </p>
            <button
              type="button"
              data-search-rebuild-stale
              onClick={buildIndex}
              className="shrink-0 px-2.5 py-1 rounded-md text-[10px] font-medium bg-amber-400/15 border border-amber-300/25 text-amber-100 hover:bg-amber-400/25 transition-colors"
            >
              重新编制
            </button>
          </div>
        )}

        {normalizedQuery && (
          <div className="flex items-center gap-2 mt-2 min-w-0">
            <div className="flex-1 min-w-0 flex items-center gap-1.5 overflow-x-auto pb-0.5 os-glass-noscroll">
              <button
                type="button"
                onClick={() => setCategory('all')}
                aria-pressed={category === 'all'}
                className={`shrink-0 px-2 py-0.5 rounded-md text-[10px] border transition-colors ${category === 'all' ? 'bg-primary-500/20 border-primary-400/40 text-primary-200' : 'bg-transparent border-transparent text-surface-400 hover:text-surface-100 hover:bg-white/5'}`}
              >
                全部 <span className="opacity-60 tabular-nums">{counts.all || 0}</span>
              </button>
              {SEARCH_CATEGORIES.map(item => {
                const count = counts[item.key] || 0
                if (count === 0 && category !== item.key) return null
                const active = category === item.key
                return (
                  <button
                    key={item.key}
                    type="button"
                    onClick={() => setCategory(item.key)}
                    aria-pressed={active}
                    className={`shrink-0 px-2 py-0.5 rounded-md text-[10px] border transition-colors ${active ? 'bg-primary-500/20 border-primary-400/40 text-primary-200' : 'bg-transparent border-transparent text-surface-400 hover:text-surface-100 hover:bg-white/5'}`}
                  >
                    {item.label} <span className="opacity-60 tabular-nums">{count}</span>
                  </button>
                )
              })}
            </div>
            <span className="shrink-0 text-[10px] text-surface-400 tabular-nums">{counts.all || 0} 个结果</span>
            {questBodyStatus === 'searching' && (
              <span className="shrink-0 text-[10px] text-surface-500" data-quest-body-status="searching">· 正文检索中…</span>
            )}
            {questBodyStatus === 'truncated' && (
              <span
                className="shrink-0 text-[10px] text-amber-300/70"
                data-quest-body-status="truncated"
                title="旅记正文命中较多，仅返回前 60 条"
              >
                · 正文已截断
              </span>
            )}
          </div>
        )}
      </div>

      <div
        ref={scrollRef}
        {...roving.containerProps}
        onScroll={handleScroll}
        data-search-results
        className="flex-1 min-h-0 overflow-y-auto px-3 pb-3"
      >
        {filteredResults.length === 0 ? (
          <div className="h-full min-h-[180px] flex items-center justify-center">
            <div className="text-center max-w-xs">
              <div className="w-12 h-12 mx-auto mb-3 rounded-2xl bg-white/5 border border-white/10 flex items-center justify-center">
                <Search className="w-5 h-5 text-surface-500" />
              </div>
              {normalizedQuery ? (
                status === 'loading' ? (
                  <p className="text-xs text-surface-400">正在读取索引…</p>
                ) : questBodyStatus === 'searching' ? (
                  <p className="text-xs text-surface-400">正在检索旅记正文…</p>
                ) : categoryEmpty ? (
                  <>
                    <p className="text-xs text-surface-300">这个分类下没有匹配项</p>
                    <button
                      type="button"
                      onClick={() => setCategory('all')}
                      className="mt-3 px-3 py-1.5 rounded-lg text-[11px] bg-white/10 border border-white/10 text-surface-200 hover:bg-white/15 transition-colors"
                    >
                      查看全部 {counts.all} 个结果
                    </button>
                  </>
                ) : (
                  <>
                    <p className="text-xs text-surface-300">没有找到与「{text.trim()}」相关的内容</p>
                    <p className="text-[10px] text-surface-500 mt-1.5">
                      {status === 'missing' ? '数据库索引尚未编制，先点上方的「编制索引」' : '试试角色名、武器名、书名、旅记台词、网站名或小程序名'}
                    </p>
                  </>
                )
              ) : (
                <>
                  <p className="text-xs text-surface-300">搜索整个银月终端</p>
                  <p className="text-[10px] text-surface-500 mt-1.5 leading-relaxed">
                    版本、角色、武器、圣遗物、材料、食物、书籍、旅记台词、祈愿、<br />
                    挑战、游戏数据、网站、地图标点/地名、小程序与板块…
                  </p>
                </>
              )}
            </div>
          </div>
        ) : sort === 'category' && category === 'all' ? (
          <div className="space-y-4">
            {grouped.map(group => (
              <section key={group.key}>
                <h3 className="flex items-center gap-2 mb-1.5 px-1 text-[10px] font-medium text-surface-500 uppercase tracking-wider">
                  {group.label}
                  <span className="text-surface-600 tabular-nums">{group.items.length}</span>
                </h3>
                {renderResultList(group.items)}
              </section>
            ))}
          </div>
        ) : (
          renderResultList(visibleResults)
        )}

        {filteredResults.length > visibleResults.length && (
          <div className="flex justify-center py-3">
            <button
              type="button"
              onClick={() => setLimit(value => value + PAGE_SIZE)}
              className="px-4 py-1.5 rounded-lg text-[11px] bg-white/5 border border-white/10 text-surface-300 hover:bg-white/10 transition-colors"
            >
              加载更多（还有 {filteredResults.length - visibleResults.length} 个）
            </button>
          </div>
        )}
      </div>
    </div>
  )
}
