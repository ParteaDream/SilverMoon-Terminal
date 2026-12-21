import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { useDb } from '../context/DbContext'
import { UiIcon } from '../components/UiIcon'
import {
  QUEST_TYPES, questType, questIconUrl, questIconRemoteUrl, formatNumber, parseLines,
} from '../utils/questMeta.mjs'
import { describeSpeakerHits, matchSpeakerChapters } from '../utils/questSearch.mjs'
import { QuestIcon } from '../components/QuestIcon'
import CrawlSourceBadge from '../components/CrawlSourceBadge'
import {
  Search, RefreshCw, RotateCcw, Trash2, ChevronRight, Database, AlertTriangle,
  Loader2, Sparkles, Clock3, X, BookOpenText, CircleHelp, Users,
} from 'lucide-react'

const LAST_KEY = 'quest:last-chapter'
const SOURCE_URL = 'https://gi.yatta.moe/chs/archive/quest'

function readLast() {
  try {
    const raw = localStorage.getItem(LAST_KEY)
    if (!raw) return null
    const value = JSON.parse(raw)
    return value && value.id ? value : null
  } catch (_) { return null }
}

const VIEW_KEY = 'quest:catalog:view'
const DEFAULT_VIEW_TYPE = 'aq'
const VIEW_TABS = new Set(QUEST_TYPES.map(type => type.key))

function readView() {
  try {
    const raw = sessionStorage.getItem(VIEW_KEY)
    if (!raw) return null
    const value = JSON.parse(raw)
    if (!value || typeof value !== 'object') return null
    return {
      typeFilter: VIEW_TABS.has(value.typeFilter) ? value.typeFilter : DEFAULT_VIEW_TYPE,
      search: typeof value.search === 'string' ? value.search.slice(0, 120) : '',
      scrollTop: Math.max(0, Number(value.scrollTop) || 0),
    }
  } catch (_) { return null }
}

function writeView(value) {
  try { sessionStorage.setItem(VIEW_KEY, JSON.stringify(value)) } catch (_) {}
}

function clearView() {
  try { sessionStorage.removeItem(VIEW_KEY) } catch (_) {}
}

export default function QuestCatalogPage() {
  const navigate = useNavigate()
  const [searchParams] = useSearchParams()
  // 全局搜索的「对话人」结果落到 /quests?q=<名字>：用它预填搜索框，
  // 目录页就能直接筛出这个人在说话的章节。
  const seededQuery = (searchParams.get('q') || '').trim()
  const { devMode } = useDb()
  const openSource = () => { window.electronAPI?.openExternal?.(SOURCE_URL) }
  const [chapters, setChapters] = useState([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [status, setStatus] = useState(null)
  const [initialView] = useState(readView)
  const [search, setSearch] = useState(seededQuery || initialView?.search || '')
  const [typeFilter, setTypeFilter] = useState(initialView?.typeFilter || DEFAULT_VIEW_TYPE)
  const scrollRef = useRef(null)
  const restoredRef = useRef(false)
  const [syncing, setSyncing] = useState(false)
  const [syncMode, setSyncMode] = useState('missing')
  const [progress, setProgress] = useState(null)
  const [message, setMessage] = useState('')
  const [last] = useState(readLast)
  const unsubscribeRef = useRef(null)
  // 对话人索引：quest.db 台词 JSON 的「章节 × 说话人」聚合（主进程按会话缓存）
  const [speakerRows, setSpeakerRows] = useState(null)
  const [speakerLoading, setSpeakerLoading] = useState(false)
  const speakerLoadingRef = useRef(false)

  const refreshStatus = async () => {
    try {
      const value = await window.electronAPI?.questDbStatus?.()
      setStatus(value || null)
    } catch (_) { setStatus(null) }
  }

  // 同步只回填 quest_catalog 的统计，目录列表要重读一次，否则刚补的章节仍显示「正文未同步」。
  const refreshCatalog = async () => {
    try {
      const result = await window.electronAPI?.questCatalogList?.()
      setChapters(Array.isArray(result?.chapters) ? result.chapters : [])
    } catch (_) {}
  }

  // 只在真正输入搜索词时加载：全量解析台词 JSON 约 200–300ms，不该拖慢目录首屏。
  const loadSpeakers = useCallback((force = false) => {
    if (speakerLoadingRef.current) return
    if (!force && !status?.installed) return
    speakerLoadingRef.current = true
    setSpeakerLoading(true)
    Promise.resolve(window.electronAPI?.questSpeakerIndex?.())
      .then(result => setSpeakerRows(Array.isArray(result?.rows) ? result.rows : []))
      .catch(() => setSpeakerRows([]))
      .finally(() => {
        speakerLoadingRef.current = false
        setSpeakerLoading(false)
      })
  }, [status?.installed])

  useEffect(() => {
    if (!seededQuery) return
    setSearch(previous => (previous === seededQuery ? previous : seededQuery))
  }, [seededQuery])

  const keyword = search.trim()

  useEffect(() => {
    if (!keyword) return
    loadSpeakers()
  }, [keyword, loadSpeakers])

  useEffect(() => {
    let alive = true
    ;(async () => {
      try {
        const result = await window.electronAPI?.questCatalogList?.()
        if (!alive) return
        setChapters(Array.isArray(result?.chapters) ? result.chapters : [])
      } catch (e) {
        if (alive) setError(e.message || '读取旅记目录失败')
      } finally {
        if (alive) setLoading(false)
      }
      refreshStatus()
    })()
    unsubscribeRef.current = window.electronAPI?.onQuestSyncProgress?.((value) => {
      setProgress(value)
    }) || null
    return () => {
      alive = false
      if (unsubscribeRef.current) unsubscribeRef.current()
    }
  }, [])

  useEffect(() => {
    if (loading || !initialView || restoredRef.current) return
    const el = scrollRef.current
    if (!el) return
    restoredRef.current = true
    const target = Math.max(0, Number(initialView.scrollTop) || 0)
    const raf = requestAnimationFrame(() => {
      el.scrollTop = Math.min(target, Math.max(0, el.scrollHeight - el.clientHeight))
      clearView()
    })
    return () => cancelAnimationFrame(raf)
  }, [loading, initialView])

  const counts = useMemo(() => {
    const result = Object.fromEntries(QUEST_TYPES.map(t => [t.key, 0]))
    let other = 0
    for (const chapter of chapters) {
      if (result[chapter.type] != null) result[chapter.type] += 1
      else other += 1
    }
    result.oq = other
    return result
  }, [chapters])

  // 说话人命中：搜索词落在 quest.db 的台词说话人名上时，把该章一并留下。
  // 只做子串匹配（中文人名不分词），结果按台词数降序，供卡片上的摘要使用。
  const speakerHits = useMemo(() => {
    if (!keyword || !Array.isArray(speakerRows) || speakerRows.length === 0) return null
    const hits = matchSpeakerChapters(speakerRows, keyword)
    return hits.size > 0 ? hits : null
  }, [speakerRows, keyword])

  const filtered = useMemo(() => {
    const needle = keyword.toLowerCase()
    return chapters.filter(chapter => {
      if (chapter.type !== typeFilter) return false
      if (!needle) return true
      if (speakerHits && speakerHits.has(String(chapter.id))) return true
      if (chapter.chapterTitle?.toLowerCase().includes(needle)) return true
      if (chapter.chapterNum?.toLowerCase().includes(needle)) return true
      if (chapter.route?.toLowerCase().includes(needle)) return true
      if (chapter.image_title?.toLowerCase().includes(needle)) return true
      try {
        const titles = JSON.parse(chapter.quest_titles_json || '[]')
        return Array.isArray(titles) && titles.some(title => String(title).toLowerCase().includes(needle))
      } catch (_) { return false }
    })
  }, [chapters, keyword, speakerHits, typeFilter])

  const grouped = useMemo(() => {
    const map = new Map()
    for (const chapter of filtered) {
      if (!map.has(chapter.type)) map.set(chapter.type, [])
      map.get(chapter.type).push(chapter)
    }
    const ordered = []
    for (const type of QUEST_TYPES) {
      if (map.has(type.key)) ordered.push({ type, chapters: map.get(type.key) })
    }
    if (map.has('oq')) ordered.push({ type: questType('oq'), chapters: map.get('oq') })
    return ordered
  }, [filtered])

  const startSync = async (mode = 'missing') => {
    if (syncing) return
    if (!devMode) { setMessage('同步仅开发者模式可用'); return }
    const full = mode === 'full'
    const missing = Number(status?.missingCount) || 0
    const catalogCount = Number(status?.catalogCount) || chapters.length
    if (full) {
      if (!window.confirm(`将重新抓取目录内全部 ${catalogCount} 章正文，并覆盖当前 quest.db；已同步的章节也会重新下载。可能持续数分钟，继续？`)) return
    } else if (!status?.installed) {
      if (!window.confirm(`正文库尚未建立，将先检查 gi.yatta.moe 目录，再抓取目录内全部章节正文，可能持续数分钟。继续？`)) return
    } else if (!missing) {
      if (!window.confirm('当前目录已全部同步；将从 gi.yatta.moe 检查目录是否有新增章节。继续？')) return
    } else if (!window.confirm(`将从 gi.yatta.moe 检查目录并抓取正文库缺失的 ${missing} 章；已同步的章节不会重新下载。继续？`)) return
    setSyncing(true)
    setSyncMode(full ? 'full' : 'missing')
    setMessage('')
    setProgress(null)
    try {
      const result = await window.electronAPI?.questSync?.({ full })
      if (result?.success) {
        const catalog = result.catalog || {}
        const added = Number(catalog.added) || 0
        const checkedTotal = Number(catalog.total) || catalogCount
        if (result.upToDate) {
          setMessage(catalog.error
            ? `正文库已是最新（${catalogCount} 章），但目录检查失败：${catalog.error}`
            : `目录已检查（${checkedTotal} 章${added ? `，新增 ${added} 章` : ''}）；正文库已是最新，无需同步`)
        } else {
          setMessage(`${added ? `目录新增 ${added} 章；` : ''}同步完成：${result.chapters} 章 / ${result.quests} 个任务 / ${formatNumber(result.lines)} 条台词（失败 ${result.failures || 0} 章）${catalog.error ? `；目录检查失败：${catalog.error}` : ''}`)
        }
        await refreshStatus()
        await refreshCatalog()
        // 正文换了，说话人索引必须重算（主进程已随 closeQuestDb 失效）
        speakerLoadingRef.current = false
        setSpeakerRows(null)
        if (keyword) loadSpeakers(true)
      } else {
        setMessage(result?.error || '同步失败')
      }
    } catch (e) {
      setMessage(e.message || '同步失败')
    } finally {
      setSyncing(false)
      setProgress(null)
    }
  }

  const removeDb = async () => {
    if (!devMode) return
    if (!window.confirm('移除 quest.db 只会删除任务正文库；目录与统计仍保留，随时可重新同步。继续？')) return
    try {
      const result = await window.electronAPI?.questDbRemove?.()
      if (result?.success) {
        setMessage('旅记正文库已移除')
        speakerLoadingRef.current = false
        setSpeakerRows(null)
        await refreshStatus()
      }
      else setMessage(result?.error || '移除失败')
    } catch (e) { setMessage(e.message || '移除失败') }
  }

  const rememberView = () => {
    writeView({
      typeFilter,
      search,
      scrollTop: scrollRef.current ? scrollRef.current.scrollTop : 0,
    })
  }

  const openChapter = (chapter) => {
    localStorage.setItem(LAST_KEY, JSON.stringify({ id: chapter.id, title: chapter.title, type: chapter.type, chapter_num: chapter.chapter_num }))
    rememberView()
    // 因「对话人」命中而打开：把搜索词带进阅读页，进来就自动标记这个人的台词。
    const matchedSpeaker = keyword && speakerHits?.has(String(chapter.id))
    if (matchedSpeaker) {
      navigate(`/quests/${chapter.id}?q=${encodeURIComponent(keyword)}`)
      return
    }
    navigate(`/quests/${chapter.id}`)
  }

  return (
    <div ref={scrollRef} className="h-full overflow-y-auto" data-quest-catalog>
      <div className="mx-auto max-w-7xl 2xl:max-w-[1600px] px-5 py-6 space-y-5 pb-24">
        <header className="rounded-2xl border border-white/10 bg-gradient-to-br from-surface-900/95 to-surface-800/70 p-5 shadow-xl">
          <div className="flex flex-wrap items-start gap-4">
            <div className="flex h-14 w-14 items-center justify-center rounded-2xl border border-amber-400/25 bg-amber-500/10">
              <UiIcon name="quests" size={30} className="text-amber-200" />
            </div>
            {/* 右侧「数据源 / 原站档案」按钮固定占宽；给文字列保底 18rem，
                窗口变窄时让按钮换行，而不是把说明文字挤成一条窄列。 */}
            <div className="min-w-[18rem] flex-1">
              <div className="flex flex-wrap items-baseline gap-3">
                <h1 className="text-2xl font-semibold tracking-wide text-surface-50">旅记</h1>
                <span className="text-[11px] uppercase tracking-[0.28em] text-surface-400">QUEST ARCHIVE</span>
              </div>
              <p className="mt-1 text-sm text-surface-300">
                提瓦特所有任务的文本档案：魔神任务、传说任务、活动任务、世界任务与委托。
              </p>
              <div className="mt-3 flex flex-wrap items-center gap-2 text-xs">
                <span className="rounded-full border border-white/10 bg-surface-800/60 px-2.5 py-1 text-surface-300">
                  {status?.installed
                    ? `正文库已装载 · ${status.chapterCount} 章 / ${formatNumber(status.questCount)} 个任务 / ${formatNumber(status.stepCount)} 步`
                    : '正文库未装载 · 目录可用，阅读时提示安装'}
                </span>
                {status?.installed && status.meta?.fetched_at && (
                  <span className="rounded-full border border-white/10 bg-surface-800/50 px-2.5 py-1 text-surface-400">
                    同步于 {String(status.meta.fetched_at).replace('T', ' ').slice(0, 16)}
                  </span>
                )}
                {status?.missingCount > 0 && (
                  <span className="rounded-full border border-amber-400/20 bg-amber-500/[0.06] px-2.5 py-1 text-amber-200/90">
                    {status.installed ? `待补 ${status.missingCount} 章` : `待抓取 ${status.missingCount} 章`}
                  </span>
                )}
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <CrawlSourceBadge sources="yatta" />
              {devMode && (
                <>
                  <button
                    type="button"
                    onClick={() => startSync('missing')}
                    disabled={syncing}
                    title={status?.installed
                      ? (status.missingCount ? `检查目录更新，并抓取正文库缺失的 ${status.missingCount} 章` : '检查 gi.yatta.moe 目录是否有新章节')
                      : '检查目录并抓取正文库尚未收录的章节'}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-sky-400/30 bg-sky-500/10 px-3 py-1.5 text-xs text-sky-100 hover:bg-sky-500/20 disabled:opacity-50"
                  >
                    {syncing && syncMode === 'missing' ? <Loader2 size={14} className="animate-spin" /> : <RefreshCw size={14} />}
                    {syncing && syncMode === 'missing' ? '同步中' : (status?.installed && !status?.missingCount ? '检查更新' : '同步缺失')}
                  </button>
                  <button
                    type="button"
                    onClick={() => startSync('full')}
                    disabled={syncing}
                    title="重新抓取全部章节正文，并覆盖 quest.db"
                    className="inline-flex items-center gap-1.5 rounded-lg border border-amber-400/25 bg-amber-500/10 px-3 py-1.5 text-xs text-amber-100 hover:bg-amber-500/20 disabled:opacity-50"
                  >
                    {syncing && syncMode === 'full' ? <Loader2 size={14} className="animate-spin" /> : <RotateCcw size={14} />}
                    {syncing && syncMode === 'full' ? '重爬中' : '全部重爬'}
                  </button>
                </>
              )}
              {devMode && status?.installed && (
                <button
                  type="button"
                  onClick={removeDb}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 bg-surface-800/60 px-3 py-1.5 text-xs text-surface-300 hover:bg-rose-500/10 hover:text-rose-200"
                >
                  <Trash2 size={14} /> 移除正文库
                </button>
              )}
              <button
                type="button"
                onClick={openSource}
                className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 bg-surface-800/60 px-3 py-1.5 text-xs text-surface-300 hover:text-surface-100"
              >
                原站档案
              </button>
            </div>
          </div>
          {syncing && progress && (
            <div className="mt-4">
              <div className="mb-1 flex items-center justify-between text-[11px] text-surface-400">
                <span>
                  {progress.phase === 'catalog' && !progress.done
                    ? '正在检查 gi.yatta.moe 目录…'
                    : `${progress.mode === 'full' ? '正在重爬全部章节…' : '正在同步缺失章节…'} ${progress.done}/${progress.total}`}
                </span>
                <span>{progress.phase === 'catalog' && !progress.done ? '查询新章节' : `已抓取 ${progress.fetched}${progress.failures ? ` · 失败 ${progress.failures}` : ''}`}</span>
              </div>
              <div className="h-1.5 overflow-hidden rounded-full bg-surface-800">
                <div
                  className={`h-full rounded-full bg-sky-400/80 transition-all ${progress.phase === 'catalog' && !progress.done ? 'animate-pulse' : ''}`}
                  style={{ width: progress.phase === 'catalog' && !progress.done ? '35%' : `${Math.round((progress.done / Math.max(1, progress.total)) * 100)}%` }}
                />
              </div>
            </div>
          )}
          {message && (
            <div className="mt-3 flex items-start gap-2 rounded-lg border border-white/10 bg-surface-800/50 px-3 py-2 text-xs text-surface-300">
              <CircleHelp size={14} className="mt-0.5 shrink-0 text-amber-200/80" />
              <span className="flex-1">{message}</span>
              <button type="button" onClick={() => setMessage('')} className="text-surface-500 hover:text-surface-200"><X size={13} /></button>
            </div>
          )}
        </header>

        {last && (
          <button
            type="button"
            onClick={() => { rememberView(); navigate(`/quests/${last.id}`) }}
            className="flex w-full items-center gap-3 rounded-xl border border-amber-400/20 bg-amber-500/[0.06] px-4 py-3 text-left hover:border-amber-400/40"
          >
            <Clock3 size={16} className="text-amber-200/80" />
            <span className="text-xs text-surface-400">继续阅读</span>
            <span className="min-w-0 flex-1 truncate text-sm text-surface-100">{last.chapter_num ? `${last.chapter_num} · ` : ''}{last.title}</span>
            <ChevronRight size={15} className="text-surface-500" />
          </button>
        )}

        <div className="space-y-1.5">
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative min-w-[220px] flex-1">
              <Search size={15} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-surface-500" />
              <input
                value={search}
                onChange={event => setSearch(event.target.value)}
                aria-label="搜索旅记章节或对话人"
                placeholder="搜索章节、任务名、地区、对话人…"
                className="w-full rounded-lg border border-white/10 bg-surface-900/70 py-2 pl-9 pr-8 text-sm text-surface-100 placeholder:text-surface-500 focus:border-amber-400/40 focus:outline-none"
              />
              {search && (
                <button type="button" aria-label="清空搜索" onClick={() => setSearch('')} className="absolute right-2 top-1/2 -translate-y-1/2 text-surface-500 hover:text-surface-200">
                  <X size={14} />
                </button>
              )}
            </div>
          </div>
          {/* 对话人命中：说话人名来自 quest.db 台词，标题里搜不到，这里单独给个反馈 */}
          {(speakerLoading || speakerHits || (keyword && status && !status.installed)) && (
            <div data-quest-speaker-hint className="flex items-center gap-1.5 px-1 text-[11px] text-surface-500">
              <Users size={11} className="shrink-0 text-amber-200/70" />
              {speakerLoading
                ? '正在索引旅记对话人…'
                : speakerHits
                  ? `对话人命中 ${speakerHits.size} 章 · 打开章节会自动在正文里标出`
                  : '正文库未装载，对话人暂不可搜'}
            </div>
          )}
        </div>

        <div className="flex flex-wrap gap-1.5">
          {QUEST_TYPES.map(type => (
            <button
              key={type.key}
              type="button"
              data-quest-tab={type.key}
              aria-pressed={typeFilter === type.key}
              onClick={() => setTypeFilter(type.key)}
              className={`rounded-full border px-3 py-1 text-xs transition ${typeFilter === type.key ? `${type.tone} text-opacity-100` : 'border-white/10 bg-surface-900/60 text-surface-400 hover:text-surface-200'}`}
            >
              {type.label} <span className="ml-1 tabular-nums opacity-70">{counts[type.key] || 0}</span>
            </button>
          ))}
        </div>

        {loading ? (
          <div className="flex items-center justify-center gap-2 py-20 text-sm text-surface-400">
            <Loader2 size={16} className="animate-spin" /> 正在读取旅记目录…
          </div>
        ) : error ? (
          <div className="flex items-center gap-2 rounded-xl border border-rose-400/20 bg-rose-500/5 px-4 py-3 text-sm text-rose-200">
            <AlertTriangle size={16} /> {error}
          </div>
        ) : filtered.length === 0 ? (
          <div className="py-20 text-center text-sm text-surface-500">没有匹配的章节。</div>
        ) : (
          <div className="space-y-6">
            {grouped.map(({ type, chapters: rows }) => {
              return (
                <section key={type.key}>
                  <div className="mb-2 flex items-center gap-2 px-1 py-1">
                    <h2 className={`text-sm font-medium ${type.tone.split(' ')[0]}`}>{type.label}</h2>
                    <span className="text-[11px] text-surface-500">{rows.length} 章</span>
                    <span className="h-px flex-1 bg-white/5" />
                  </div>
                  <div className="grid grid-cols-1 gap-2 md:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4" data-quest-grid>
                    {rows.map((chapter) => {
                      const speakerHit = speakerHits?.get(String(chapter.id)) || null
                      return (
                        <button
                          key={chapter.id}
                          type="button"
                          data-quest-chapter={chapter.id}
                          onClick={() => openChapter(chapter)}
                          className="group flex w-full items-center gap-3 rounded-lg border border-white/10 bg-surface-900/50 px-3 py-2.5 text-left transition hover:border-white/20 hover:bg-white/[0.04]"
                        >
                          <span className="flex h-9 w-9 shrink-0 items-center justify-center overflow-hidden rounded-lg border border-white/10 bg-surface-800/70">
                            <QuestIcon icon={chapter.icon} />
                          </span>
                          <span className="min-w-0 flex-1">
                            <span className="flex items-center gap-2">
                              {chapter.chapter_num && <span className="shrink-0 text-[11px] text-surface-500">{chapter.chapter_num}</span>}
                              <span className="truncate text-sm text-surface-100">{chapter.title}</span>
                            </span>
                            <span className="mt-0.5 flex items-center gap-2 truncate text-[11px] text-surface-500">
                              {chapter.image_title && <span>{chapter.image_title}</span>}
                              {chapter.quest_count > 0 && <span>{chapter.quest_count} 个任务</span>}
                              {chapter.line_count > 0 && <span>{formatNumber(chapter.line_count)} 条台词</span>}
                              {!chapter.quest_count && <span>正文未同步</span>}
                            </span>
                            {speakerHit && (
                              <span data-quest-speaker-hit className="mt-0.5 flex items-center gap-1 truncate text-[11px] text-amber-200/80">
                                <Users size={10} className="shrink-0" />
                                {describeSpeakerHits(speakerHit)}
                              </span>
                            )}
                          </span>
                          <ChevronRight size={15} className="shrink-0 text-surface-600 transition group-hover:text-surface-300" />
                        </button>
                      )
                    })}
                  </div>
                </section>
              )
            })}
          </div>
        )}

        <footer className="flex flex-wrap items-center gap-2 pt-1 text-[11px] text-surface-500">
          <Database size={12} />
          <span>目录来自基准库；正文保存在可选的 quest.db，删除后不影响目录与阅读框架。</span>
          <span className="text-surface-600">·</span>
          <button type="button" onClick={openSource} className="hover:text-surface-300">gi.yatta.moe</button>
        </footer>
      </div>
    </div>
  )
}
