import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  ArrowLeft,
  BookOpen,
  Brain,
  ExternalLink,
  Globe2,
  Hourglass,
  Landmark,
  LibraryBig,
  Loader2,
  RefreshCw,
  Sparkles,
} from 'lucide-react'
import NorthlandLibrary from '../NorthlandLibrary'
import WiseHallReader from './WiseHallReader'
import WiseHallTimeline from './WiseHallTimeline'
import LoreIndex from './LoreIndex'
import { buildWisehallAiPrompt, wisehallAssetUrl } from '../../utils/wisehallContent'
import { useDb } from '../../context/DbContext'
import { useTerminal } from '../../context/TerminalContext'
import CrawlSourceBadge from '../CrawlSourceBadge'

const SITE = 'https://genshinlore.makotowu.cn'

const MOON_TABS = [
  { key: 'basiclore', label: '基本设定', icon: Sparkles },
  { key: 'teyvathis', label: '提瓦特历史', icon: Hourglass },
  { key: 'nations', label: '各国历史', icon: Globe2 },
  { key: 'timeline', label: '时间线', icon: BookOpen },
]

const MODULES = [
  { key: 'northland', label: '北陆图书馆', icon: LibraryBig },
  { key: 'moon', label: '日月全事', icon: Landmark },
  { key: 'lore', label: '认知层', icon: Brain },
]

function parseJson(raw, fallback) {
  if (raw == null) return fallback
  try {
    const value = JSON.parse(raw)
    return value == null ? fallback : value
  } catch (_) {
    return fallback
  }
}

function ModuleTabs({ module, onChange }) {
  return (
    <div className="flex items-center gap-1 rounded-lg border border-surface-800/80 bg-surface-950/50 p-0.5">
      {MODULES.map(item => {
        const Icon = item.icon
        const active = module === item.key
        return (
          <button
            key={item.key}
            type="button"
            onClick={() => onChange(item.key)}
            className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1 text-[12px] transition-colors ${
              active
                ? 'bg-surface-800 text-amber-100 shadow-sm'
                : 'text-surface-400 hover:bg-surface-800/50 hover:text-surface-200'
            }`}
          >
            <Icon size={13} />
            {item.label}
          </button>
        )
      })}
    </div>
  )
}

function TopicOverview({ topics, onOpen }) {
  return (
    <div className="h-full overflow-y-auto p-5">
      <div className="mx-auto max-w-[900px]">
        <div className="mb-4">
          <h2 className="text-[15px] font-semibold text-surface-100">基本设定</h2>
          <p className="mt-1 text-[12px] leading-relaxed text-surface-500">
            提瓦特世界的底层规则：光界与虚界、龙与龙蜥、降临者与魔神、星空与大地的装置。
          </p>
        </div>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {topics.map(topic => (
            <button
              key={topic.topic_key}
              type="button"
              onClick={() => onOpen(topic)}
              className="group flex items-start gap-3 rounded-xl border border-surface-800/70 bg-surface-900/40 p-3 text-left transition-colors hover:border-amber-500/40 hover:bg-surface-900/70"
            >
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-surface-950/70 text-[17px]">
                {topic.icon || '✦'}
              </span>
              <span className="min-w-0">
                <span className="block text-[12.5px] font-medium text-surface-100 group-hover:text-amber-100">{topic.title}</span>
                <span className="mt-1 line-clamp-3 block text-[11px] leading-relaxed text-surface-500">{topic.summary || '阅读该专题'}</span>
              </span>
            </button>
          ))}
        </div>
      </div>
    </div>
  )
}

function NationOverview({ nations, onOpen }) {
  return (
    <div className="h-full overflow-y-auto p-5">
      <div className="mx-auto max-w-[960px]">
        <div className="mb-4">
          <h2 className="text-[15px] font-semibold text-surface-100">各国历史</h2>
          <p className="mt-1 text-[12px] leading-relaxed text-surface-500">
            从蒙德到坎瑞亚，八个国度的编年史与人物。「人和怪物」专题会回到本页。
          </p>
        </div>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {nations.map(nation => (
            <button
              key={nation.page_key}
              type="button"
              onClick={() => onOpen(nation)}
              className="group relative overflow-hidden rounded-xl border border-surface-800/70 bg-surface-900/50 text-left transition-colors hover:border-amber-500/40"
            >
              <span
                className="absolute inset-0 bg-cover bg-center opacity-25 transition-opacity duration-300 group-hover:opacity-40"
                style={nation.bg_image ? { backgroundImage: `url("${wisehallAssetUrl(nation.bg_image)}")` } : undefined}
              />
              <span className="absolute inset-0 bg-gradient-to-t from-surface-950 via-surface-950/70 to-surface-950/20" />
              <span className="relative block p-3.5 pt-10">
                <span className="block text-[13px] font-semibold text-surface-100">{nation.name}</span>
                <span className="mt-1 line-clamp-2 block text-[10.5px] leading-relaxed text-surface-400">{nation.title}</span>
              </span>
            </button>
          ))}
        </div>
      </div>
    </div>
  )
}

export default function WiseHall({ initialData }) {
  const db = useDb()
  const query = db?.query
  const devMode = Boolean(db?.devMode)
  const { launchAi } = useTerminal()

  const [module, setModule] = useState(initialData?.module === 'moon' ? 'moon' : initialData?.module === 'lore' ? 'lore' : 'northland')
  const [moonTab, setMoonTab] = useState(initialData?.moonTab || (initialData?.pageKey === 'teyvathis' ? 'teyvathis' : initialData?.pageKey?.startsWith('his_') ? 'nations' : initialData?.pageKey === 'timeline' ? 'timeline' : 'basiclore'))
  const [pages, setPages] = useState([])
  const [meta, setMeta] = useState(null)
  const [libraryLoading, setLibraryLoading] = useState(true)
  const [libraryError, setLibraryError] = useState('')
  const [selectedPageKey, setSelectedPageKey] = useState(initialData?.pageKey && initialData.pageKey !== 'timeline' ? initialData.pageKey : '')
  const [detail, setDetail] = useState({})
  const [detailLoading, setDetailLoading] = useState(false)
  const [timelineRows, setTimelineRows] = useState([])
  const [timelineLoading, setTimelineLoading] = useState(false)
  const [timelineError, setTimelineError] = useState('')
  const [syncing, setSyncing] = useState(false)
  const [status, setStatus] = useState('')
  const [reloadToken, setReloadToken] = useState(0)
  const mountedRef = useRef(true)

  useEffect(() => {
    mountedRef.current = true
    return () => { mountedRef.current = false }
  }, [])

  const loadLibrary = useCallback(async () => {
    if (!query) return
    setLibraryLoading(true)
    setLibraryError('')
    try {
      const [pageRows, metaRows] = await Promise.all([
        query('SELECT page_key, module, kind, title, subtitle, nation, icon, order_index, summary, source_url, word_count, section_count, footnote_count FROM wisehall_pages ORDER BY order_index, page_key'),
        query('SELECT site_title, source_url, canonical, fetched_at, seed_version, nations_json, topics_json, timeline_columns_json, periods_json, last_synced_at, page_count, section_count FROM wisehall_meta WHERE id = 1'),
      ])
      if (!mountedRef.current) return
      setPages(pageRows?.data || [])
      setMeta(metaRows?.data?.[0] || null)
    } catch (error) {
      if (!mountedRef.current) return
      setLibraryError(error?.message || '读取智慧宫数据失败')
    } finally {
      if (mountedRef.current) setLibraryLoading(false)
    }
  }, [query])

  useEffect(() => {
    loadLibrary()
  }, [loadLibrary, reloadToken])

  // 复用已打开的窗口时，terminal 会更新 app.data；这里同步深链参数
  useEffect(() => {
    if (!initialData) return
    if (initialData.module) setModule(initialData.module)
    if (initialData.moonTab) setMoonTab(initialData.moonTab)
    if (initialData.pageKey) {
      if (initialData.pageKey === 'timeline') {
        setMoonTab('timeline')
        setSelectedPageKey('')
      } else {
        setSelectedPageKey(initialData.pageKey)
      }
    }
  }, [initialData])

  useEffect(() => {
    if (!selectedPageKey || !query) return
    if (detail[selectedPageKey]) return
    let alive = true
    setDetailLoading(true)
    ;(async () => {
      try {
        const [sectionRows, footnoteRows] = await Promise.all([
          query('SELECT section_key, page_key, parent_key, level, title, anchor, content, summary, sort_order, word_count FROM wisehall_sections WHERE page_key = ? ORDER BY sort_order, section_key', [selectedPageKey]),
          query('SELECT n, text FROM wisehall_footnotes WHERE page_key = ? ORDER BY n', [selectedPageKey]),
        ])
        if (!alive) return
        setDetail(prev => ({ ...prev, [selectedPageKey]: { sections: sectionRows?.data || [], footnotes: footnoteRows?.data || [] } }))
      } catch (_) {
        if (alive) setDetail(prev => ({ ...prev, [selectedPageKey]: { sections: [], footnotes: [] } }))
      } finally {
        if (alive) setDetailLoading(false)
      }
    })()
    return () => { alive = false }
  }, [selectedPageKey, detail, query])

  useEffect(() => {
    if (moonTab !== 'timeline' || timelineRows.length > 0 || !query) return
    let alive = true
    setTimelineLoading(true)
    setTimelineError('')
    ;(async () => {
      try {
        const rows = await query('SELECT row_index, col_start, colspan, nation, period, period_span, subperiod, heading, items_json, empty FROM wisehall_timeline ORDER BY row_index, col_start')
        if (alive) setTimelineRows(rows?.data || [])
      } catch (error) {
        if (alive) setTimelineError(error?.message || '读取时间线失败')
      } finally {
        if (alive) setTimelineLoading(false)
      }
    })()
    return () => { alive = false }
  }, [moonTab, timelineRows.length, query])

  const pagesByKey = useMemo(() => {
    const map = new Map()
    for (const page of pages) map.set(page.page_key, page)
    return map
  }, [pages])

  const topics = useMemo(() => parseJson(meta?.topics_json, []), [meta])
  const nations = useMemo(
    () => parseJson(meta?.nations_json, []).slice().sort((a, b) => (a.order_index || 0) - (b.order_index || 0)),
    [meta],
  )
  const timelineColumns = useMemo(() => parseJson(meta?.timeline_columns_json, []), [meta])
  const timelinePeriods = useMemo(() => parseJson(meta?.periods_json, []), [meta])

  const basicloreTopics = useMemo(
    () => topics.filter(topic => topic.page_key !== 'nations').map(topic => ({
      ...topic,
      summary: pagesByKey.get(topic.page_key)?.summary || '',
    })),
    [topics, pagesByKey],
  )

  const currentPage = selectedPageKey ? pagesByKey.get(selectedPageKey) : null
  const currentDetail = selectedPageKey ? detail[selectedPageKey] : null

  const nationNavItems = useMemo(
    () => nations.map(nation => ({
      pageKey: nation.page_key,
      title: nation.name,
      subtitle: nation.title,
      icon: nation.name.slice(0, 1),
    })),
    [nations],
  )

  const basicloreNavItems = useMemo(
    () => basicloreTopics.map(topic => ({
      pageKey: topic.page_key,
      title: topic.title,
      subtitle: pagesByKey.get(topic.page_key)?.title || '',
      icon: topic.icon || '✦',
    })),
    [basicloreTopics, pagesByKey],
  )

  const switchModule = key => {
    setModule(key)
    setStatus('')
  }

  const openPage = key => {
    if (!pagesByKey.has(key)) return
    setSelectedPageKey(key)
  }

  const switchMoonTab = key => {
    setMoonTab(key)
    setStatus('')
    if (key === 'teyvathis') {
      setSelectedPageKey('teyvathis')
    } else {
      setSelectedPageKey('')
    }
  }

  const openTopic = topic => {
    if (topic.page_key === 'nations') {
      switchMoonTab('nations')
      return
    }
    setMoonTab('basiclore')
    openPage(topic.page_key)
  }

  const openNation = nation => {
    setMoonTab('nations')
    openPage(nation.page_key)
  }

  const backToOverview = () => setSelectedPageKey('')

  const handleAskAi = section => {
    if (!currentPage) return
    const prefill = buildWisehallAiPrompt({ page: currentPage, section })
    launchAi?.({ prefill })
  }

  const handleSync = async () => {
    if (syncing || !devMode) return
    setSyncing(true)
    setStatus('')
    try {
      const result = await window.electronAPI?.wisehallSync?.()
      if (result?.success) {
        setStatus(result?.message || '同步完成')
        setDetail({})
        setTimelineRows([])
        setReloadToken(token => token + 1)
      } else {
        setStatus(result?.error || result?.message || '同步失败')
      }
    } catch (error) {
      setStatus(error?.message || '同步失败')
    } finally {
      setSyncing(false)
    }
  }

  const readerNav = moonTab === 'nations' ? nationNavItems : moonTab === 'basiclore' ? basicloreNavItems : []
  const readerBackLabel = moonTab === 'nations' ? '返回各国历史' : moonTab === 'basiclore' ? '返回基本设定' : '返回提瓦特历史'

  const renderMoonBody = () => {
    if (libraryLoading) {
      return (
        <div className="flex h-full items-center justify-center gap-2 text-[12px] text-surface-500">
          <Loader2 size={14} className="animate-spin" /> 正在打开智慧宫…
        </div>
      )
    }
    if (libraryError) {
      return (
        <div className="m-6 rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-[12.5px] text-rose-200">
          {libraryError}
        </div>
      )
    }
    if (moonTab === 'timeline') {
      return (
        <WiseHallTimeline
          rows={timelineRows}
          columns={timelineColumns}
          periods={timelinePeriods}
          loading={timelineLoading}
          error={timelineError}
          focusCellKey={initialData?.cellKey}
        />
      )
    }
    if (selectedPageKey && currentPage) {
      return (
        <WiseHallReader
          page={currentPage}
          sections={currentDetail?.sections || []}
          footnotes={currentDetail?.footnotes || []}
          loading={detailLoading && !currentDetail}
          moduleLabel={moonTab === 'nations' ? '各国历史' : moonTab === 'teyvathis' ? '提瓦特历史' : '基本设定'}
          backLabel={readerBackLabel}
          onBack={moonTab === 'teyvathis' ? null : backToOverview}
          navItems={readerNav}
          activePageKey={selectedPageKey}
          onSelectPage={openPage}
          onAskAi={handleAskAi}
          onOpenSource={url => window.electronAPI?.openExternal?.(url)}
          focusSectionKey={initialData?.sectionKey}
        />
      )
    }
    if (moonTab === 'teyvathis') {
      return (
        <div className="m-6 rounded-xl border border-surface-800/70 bg-surface-900/40 px-4 py-3 text-[12.5px] text-surface-400">
          未找到「提瓦特·日月前事」。请在开发者模式下同步一次，或检查内置快照是否完整。
        </div>
      )
    }
    if (moonTab === 'nations') {
      return <NationOverview nations={nations} onOpen={openNation} />
    }
    return <TopicOverview topics={basicloreTopics} onOpen={openTopic} />
  }

  return (
    <div className="flex h-full min-h-0 flex-col bg-surface-950 text-surface-100">
      <header className="flex h-11 shrink-0 items-center gap-3 border-b border-surface-800/80 bg-surface-900/70 px-3">
        <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-gradient-to-br from-indigo-900 to-amber-500 text-amber-100 shadow-sm">
          <LibraryBig size={15} />
        </div>
        <div className="min-w-0 leading-tight">
          <div className="truncate text-[12.5px] font-semibold tracking-wide text-surface-100">智慧宫</div>
          <div className="truncate text-[9px] uppercase tracking-[0.16em] text-surface-500">Wise Hall</div>
        </div>
        <ModuleTabs module={module} onChange={switchModule} />
        <div className="ml-auto flex items-center gap-1.5">
          {status ? <span className="max-w-[220px] truncate text-[10.5px] text-amber-200/80">{status}</span> : null}
          {devMode && module === 'moon' ? (
            <button
              type="button"
              onClick={handleSync}
              disabled={syncing}
              className="inline-flex items-center gap-1 rounded-md border border-surface-700 px-2 py-1 text-[10.5px] text-surface-300 transition-colors hover:border-amber-500/40 hover:text-amber-100 disabled:opacity-50"
              title="开发者模式：从 genshinlore.makotowu.cn 重新抓取"
            >
              {syncing ? <Loader2 size={11} className="animate-spin" /> : <RefreshCw size={11} />}
              同步
            </button>
          ) : null}
        </div>
      </header>

      {module === 'moon' ? (
        <div className="flex h-9 shrink-0 items-center gap-1 border-b border-surface-800/70 bg-surface-900/40 px-3">
          {MOON_TABS.map(tab => {
            const Icon = tab.icon
            const active = moonTab === tab.key
            return (
              <button
                key={tab.key}
                type="button"
                onClick={() => switchMoonTab(tab.key)}
                className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-[11.5px] transition-colors ${
                  active ? 'bg-amber-500/15 text-amber-100' : 'text-surface-400 hover:bg-surface-800/50 hover:text-surface-200'
                }`}
              >
                <Icon size={12} />
                {tab.label}
              </button>
            )
          })}
          <div className="ml-auto flex items-center gap-1.5">
            {selectedPageKey && moonTab !== 'teyvathis' ? (
              <button
                type="button"
                onClick={backToOverview}
                className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-[10.5px] text-surface-500 transition-colors hover:text-surface-200"
              >
                <ArrowLeft size={11} /> 收起阅读
              </button>
            ) : null}
            <CrawlSourceBadge sources="makotowu" variant="plain" prefix="源" />
            <button
              type="button"
              onClick={() => window.electronAPI?.openExternal?.(`${SITE}/home.html`)}
              className="inline-flex items-center gap-1 rounded-md border border-surface-700 px-2 py-1 text-[10.5px] text-surface-400 transition-colors hover:border-amber-500/40 hover:text-amber-100"
              title="打开日月全事原站"
            >
              <ExternalLink size={11} /> 原站
            </button>
          </div>
        </div>
      ) : null}

      <div className="min-h-0 flex-1">
        {module === 'northland' ? (
          <NorthlandLibrary initialData={initialData} />
        ) : module === 'lore' ? (
          <LoreIndex onAskAi={data => launchAi?.(data)} />
        ) : (
          renderMoonBody()
        )}
      </div>
    </div>
  )
}
