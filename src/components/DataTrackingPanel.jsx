import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useNavigate } from 'react-router-dom'
import {
  Users, MessageSquare, Swords, Gem, Utensils, Boxes, BookOpen, ScrollText,
  Landmark, Library, Sparkles, Trophy, ShieldCheck, Image, Package, Bug,
  X, Play, RefreshCw, CheckCircle2, AlertTriangle, ChevronDown, ChevronRight,
  ExternalLink, Loader2, MinusCircle, HelpCircle, ArrowUpCircle, Clock,
  CheckSquare, Square, Database,
} from 'lucide-react'
import useOverlay from '../hooks/useOverlay'
import { useDb } from '../context/DbContext'
import {
  evaluateTrackingSource, buildSnapshotEntry, summarizeTrackingResults,
  trackingStatusText, compareVersions,
  TRACKING_STATUSES,
} from '../utils/dataTracking.mjs'

const GROUPS = [
  { id: 'characters', label: '角色与养成', icon: Users },
  { id: 'story', label: '剧情与世界观', icon: BookOpen },
  { id: 'live', label: '卡池与挑战', icon: Sparkles },
  { id: 'tools', label: '世界树与工具', icon: ShieldCheck },
]

const SOURCES = [
  {
    id: 'characters', group: 'characters', label: '角色目录与详情', icon: Users,
    desc: 'nanoka 角色目录与详情；新角色、新属性/天赋/故事',
    kind: 'catalog', itemLabel: '名角色', sourceName: 'nanoka',
    action: { type: 'route', to: '/characters', label: '去角色页' },
  },
  {
    id: 'character-voices', group: 'characters', label: '角色语音', icon: MessageSquare,
    desc: 'bilibili wiki「<角色名>语音」页面；新角色语音页',
    kind: 'nameCatalog', itemLabel: '名角色', sourceName: 'bilibili wiki',
    action: { type: 'route', to: '/characters', label: '去角色页' },
  },
  {
    id: 'weapons', group: 'characters', label: '武器', icon: Swords,
    desc: 'nanoka weapon.json；新武器与详情',
    kind: 'catalog', itemLabel: '把武器', sourceName: 'nanoka',
    action: { type: 'route', to: '/weapons', label: '去武器页' },
  },
  {
    id: 'artifacts', group: 'characters', label: '圣遗物', icon: Gem,
    desc: 'nanoka artifact.json；新套装与详情',
    kind: 'catalog', itemLabel: '套圣遗物', sourceName: 'nanoka',
    action: { type: 'route', to: '/artifacts', label: '去圣遗物页' },
  },
  {
    id: 'foods', group: 'characters', label: '食物', icon: Utensils,
    desc: 'item_all 食物三形态 + wiki 配方；新料理/配方/形态',
    kind: 'catalog', itemLabel: '道料理', sourceName: 'nanoka + bilibili wiki',
    action: { type: 'route', to: '/foods', label: '去食物页' },
  },
  {
    id: 'materials', group: 'characters', label: '材料（深入检查）', icon: Boxes,
    desc: '材料没有独立目录源，由角色/武器/食物爬虫顺带补齐',
    kind: 'unsupported', optIn: true, itemLabel: '条材料', sourceName: 'item_all 引用',
    unsupportedReason: '材料没有独立在线目录；请在角色 / 武器 / 食物爬虫里补齐',
    action: { type: 'route', to: '/materials', label: '去背包' },
  },
  {
    id: 'books', group: 'story', label: '书籍目录与正文', icon: BookOpen,
    desc: 'bilibili wiki 书籍分类；新书、卷目、封面与正文',
    kind: 'nameCatalog', itemLabel: '本书籍', sourceName: 'bilibili wiki',
    action: { type: 'route', to: '/books', label: '去书籍页' },
  },
  {
    id: 'quests', group: 'story', label: '旅记章节与正文', icon: ScrollText,
    desc: 'yatta 任务目录 + quest.db；新章节与待补正文',
    kind: 'catalog', itemLabel: '个章节', sourceName: 'yatta',
    action: { type: 'route', to: '/quests', label: '去旅记页' },
  },
  {
    id: 'northland', group: 'story', label: '北陆图书馆', icon: Library,
    desc: 'bilibili wiki 北陆页面 revision；词条修订',
    kind: 'revision', itemLabel: '个词条', sourceName: 'bilibili wiki',
    action: { type: 'route', to: '/terminal', label: '打开终端' },
  },
  {
    id: 'wisehall', group: 'story', label: '日月全事', icon: Landmark,
    desc: 'makotowu sitemap 最新 lastmod；站点文章更新',
    kind: 'timestamp', itemLabel: '篇', sourceName: 'genshinlore.makotowu.cn',
    action: { type: 'route', to: '/terminal', label: '打开终端' },
  },
  {
    id: 'wishes', group: 'live', label: '祈愿卡池', icon: Sparkles,
    desc: 'bilibili 往期祈愿 wikitext；新一期卡池',
    kind: 'latest', itemLabel: '期卡池', sourceName: 'bilibili wiki',
    action: { type: 'route', to: '/wishes', label: '去祈愿页' },
  },
  {
    id: 'challenges', group: 'live', label: '挑战', icon: Trophy,
    desc: 'nanoka 深渊/幻想真境/幽境危战目录；新一期',
    kind: 'latest', itemLabel: '期挑战', sourceName: 'nanoka',
    action: { type: 'route', to: '/challenges', label: '去挑战页' },
  },
  {
    id: 'achievements', group: 'tools', label: '世界树成就目录', icon: ShieldCheck,
    desc: 'CoCoGoat / amos-data 成就提交；新成就与分组',
    kind: 'commit', itemLabel: '条成就', sourceName: 'YuehaiTeam/amos-data',
    action: { type: 'route', to: '/terminal', label: '打开世界树' },
  },
  {
    id: 'imagepack', group: 'tools', label: '图包（medium / lite）', icon: Image,
    desc: 'jsDelivr manifest 逐文件 hash；新增图片',
    kind: 'pack', itemLabel: '个文件', sourceName: 'jsDelivr',
    action: { type: 'route', to: '/settings?module=general', label: '去图包设置' },
  },
  {
    id: 'software', group: 'tools', label: '软件本体', icon: Package,
    desc: 'electron-updater 最新版本',
    kind: 'version', itemLabel: '个版本', sourceName: 'GitHub Releases',
    action: { type: 'route', to: '/settings?module=version', label: '去版本信息' },
  },
  {
    id: 'goodscanner', group: 'tools', label: 'GOODScanner', icon: Bug,
    desc: 'GitHub 最新 release；GGScanner 项目更新',
    kind: 'release', itemLabel: '个版本', sourceName: 'GitHub',
    action: { type: 'external', url: 'https://github.com/Anyrainel/GOODScanner/releases', label: '打开 Releases' },
  },
]

const SOURCE_MAP = Object.fromEntries(SOURCES.map(source => [source.id, source]))

const STATUS_STYLE = {
  new: 'bg-emerald-500/10 text-emerald-400 border-emerald-500/30',
  pending: 'bg-amber-500/10 text-amber-400 border-amber-500/30',
  revision: 'bg-blue-500/10 text-blue-400 border-blue-500/30',
  latest: 'bg-surface-800 text-surface-300 border-surface-700',
  baseline: 'bg-surface-800 text-surface-400 border-surface-700',
  unknown: 'bg-red-500/10 text-red-400 border-red-500/30',
  running: 'bg-primary-500/10 text-primary-300 border-primary-500/30',
  idle: 'bg-surface-800/60 text-surface-500 border-surface-700',
}

const STATUS_ICON = {
  new: ArrowUpCircle,
  pending: AlertTriangle,
  revision: RefreshCw,
  latest: CheckCircle2,
  baseline: MinusCircle,
  unknown: HelpCircle,
  running: Loader2,
  idle: Clock,
}

function formatTime(value) {
  if (!value) return '—'
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return String(value)
  return date.toLocaleString('zh-CN', {
    month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
  })
}

function latestWish(rows) {
  if (!rows.length) return null
  const sorted = [...rows].sort((a, b) => {
    const cmp = compareVersions(a.version, b.version)
    if (cmp !== 0) return cmp
    return (Number(a.phase) || 0) - (Number(b.phase) || 0)
  })
  const top = sorted[sorted.length - 1]
  return {
    version: top.version,
    phase: Number(top.phase) || 1,
    date: top.start_date || '',
    key: `${top.version}-${top.phase}`,
    label: `${top.version}·第${top.phase}期`,
  }
}

function latestChallenge(rows) {
  if (!rows.length) return null
  const sorted = [...rows].filter(row => row.start_date).sort((a, b) => String(a.start_date).localeCompare(String(b.start_date)))
  const top = sorted[sorted.length - 1]
  if (!top) return null
  return {
    date: top.start_date,
    label: top.name_zh || top.type || '最新一期',
    key: `${top.type || ''}-${top.start_date}`,
  }
}

async function readLocalInventory(query, api) {
  const safeRows = async (sql) => {
    try { return (await query(sql)).data || [] } catch (_) { return [] }
  }
  const required = async (sql) => (await query(sql)).data || []

  const [characters, weapons, artifacts, foods, books, wishes, challenges, voices,
    northland, wisehall, questCatalog, appVersionRes, questStatus, achievementRes] = await Promise.all([
    required('SELECT id, name_zh FROM characters'),
    required('SELECT id, name_zh FROM weapons'),
    required('SELECT id, name_zh FROM artifacts'),
    required('SELECT id, name_zh FROM foods'),
    required('SELECT id, name_zh FROM books'),
    required('SELECT version, phase, start_date, name_zh FROM wishes'),
    required('SELECT id, version, type, name_zh, start_date FROM challenges'),
    safeRows(`SELECT DISTINCT c.name_zh AS name FROM character_voices v
      JOIN characters c ON c.id = v.character_id WHERE c.name_zh IS NOT NULL`),
    safeRows('SELECT revision, entry_count, last_synced_at FROM northland_meta WHERE id = 1'),
    safeRows('SELECT last_synced_at, page_count, section_count FROM wisehall_meta WHERE id = 1'),
    safeRows('SELECT id, title FROM quest_catalog'),
    api.getAppVersion ? api.getAppVersion() : null,
    api.questDbStatus ? api.questDbStatus() : null,
    api.achievementsLoad ? api.achievementsLoad() : null,
  ])

  const wishLatest = latestWish(wishes)
  const challengeLatest = latestChallenge(challenges)
  const northlandMeta = northland[0] || null
  const wisehallMeta = wisehall[0] || null
  const appVersion = appVersionRes && appVersionRes.success ? appVersionRes.version : ''
  const bodyMissing = Number(questStatus?.missingCount) || 0
  const achievementMeta = achievementRes && achievementRes.success && achievementRes.meta
    ? achievementRes.meta
    : null

  return {
    characters: { items: characters.map(row => ({ id: row.id, name: row.name_zh })) },
    'character-voices': { items: voices.map(row => ({ id: row.name, name: row.name })) },
    weapons: { items: weapons.map(row => ({ id: row.id, name: row.name_zh })) },
    artifacts: { items: artifacts.map(row => ({ id: row.id, name: row.name_zh })) },
    foods: { items: foods.map(row => ({ id: row.id, name: row.name_zh })) },
    books: { items: books.map(row => ({ id: row.name_zh, name: row.name_zh })) },
    wishes: {
      items: wishes,
      latest: wishLatest,
    },
    challenges: {
      items: challenges,
      latest: challengeLatest,
    },
    northland: northlandMeta ? {
      revision: northlandMeta.revision || '',
      count: Number(northlandMeta.entry_count) || 0,
      lastSyncedAt: northlandMeta.last_synced_at || '',
    } : { revision: '', count: 0, lastSyncedAt: '' },
    wisehall: wisehallMeta ? {
      lastSyncedAt: wisehallMeta.last_synced_at || '',
      count: Number(wisehallMeta.page_count) || 0,
      sectionCount: Number(wisehallMeta.section_count) || 0,
    } : { lastSyncedAt: '', count: 0, sectionCount: 0 },
    quests: {
      items: questCatalog.map(row => ({ id: row.id, name: row.title })),
      bodyMissing,
    },
    achievements: {
      count: achievementMeta ? Number(achievementMeta.achievements) || 0 : 0,
      groups: achievementMeta ? Number(achievementMeta.groups) || 0 : 0,
      commit: achievementMeta?.commit || '',
      generatedAt: achievementMeta?.generatedAt || '',
    },
    software: { version: appVersion },
    imagepack: {},
    goodscanner: {},
    materials: { count: 0 },
  }
}

function withTimeout(promise, ms, label) {
  let timer
  return Promise.race([
    promise,
    new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error(`${label}超时（${Math.round(ms / 1000)} 秒）`)), ms)
    }),
  ]).finally(() => clearTimeout(timer))
}

async function fetchRemoteSource(sourceId, local, api) {
  if (sourceId === 'software') {
    const current = local?.software?.version || ''
    const result = await withTimeout(api.checkForUpdate(), 30000, '软件更新检查')
    if (!result?.success) throw new Error(result?.error || '软件更新检查失败')
    return {
      version: result.version || current,
      currentVersion: current,
      checkedAt: new Date().toISOString(),
    }
  }
  if (sourceId === 'imagepack') {
    const packsResult = await withTimeout(api.listImagePacks(), 20000, '读取图包')
    if (!packsResult?.success) throw new Error(packsResult?.error || '读取图包失败')
    const packs = Array.isArray(packsResult.packs) ? packsResult.packs : []
    const active = packsResult.active
    const pack = packs.find(item => item.name === active) || packs.find(item => item.officialType)
    if (!pack) throw new Error('未检测到已启用的图包')
    const type = pack.officialType
      || (pack.name.match(/^images-(?:.+-)?(extreme|medium|lite)$/i) || [])[1]?.toLowerCase()
    if (!type) throw new Error('无法识别图包类型（需 extreme / medium / lite）')
    const result = await withTimeout(api.checkPackUpdate(pack.path, type), 45000, '图包检查')
    if (!result?.success) throw new Error(result?.error || '图包检查失败')
    return {
      newFiles: result.newFiles || [],
      totalRemote: result.totalRemote || 0,
      packName: pack.name,
      packType: type,
      checkedAt: new Date().toISOString(),
    }
  }
  if (sourceId === 'goodscanner') {
    const result = await withTimeout(api.checkGoodscannerRelease(), 25000, 'GOODScanner 检查')
    if (!result?.success) throw new Error(result?.error || 'GOODScanner 检查失败')
    return { ...result, checkedAt: new Date().toISOString() }
  }
  const result = await withTimeout(api.dataTrackingCheck(sourceId), 60000, '远程检查')
  if (!result?.success) throw new Error(result?.error || '远程检查失败')
  return { ...(result.data || {}), checkedAt: result.checkedAt || new Date().toISOString() }
}

function statusFor(source, results) {
  return results[source.id]?.status || 'idle'
}

function itemLabel(item) {
  return item?.name || item?.label || item?.key || item?.path || String(item?.id ?? '')
}

function ItemList({ title, items, tone }) {
  if (!items?.length) return null
  const shown = items.slice(0, 30)
  return (
    <div className="mt-2">
      <p className={`text-[11px] font-medium ${tone}`}>{title}（{items.length}）</p>
      <div className="mt-1 flex flex-wrap gap-1.5">
        {shown.map((item, index) => (
          <span key={`${itemLabel(item)}-${index}`} className="px-2 py-0.5 rounded-md bg-surface-800/80 border border-surface-700 text-[11px] text-surface-300">
            {itemLabel(item)}
          </span>
        ))}
        {items.length > shown.length && (
          <span className="px-2 py-0.5 text-[11px] text-surface-500">…另有 {items.length - shown.length} 条</span>
        )}
      </div>
    </div>
  )
}

export default function DataTrackingPanel({ isOpen, onClose }) {
  const navigate = useNavigate()
  const { query, dataTrackingCheck } = useDb()
  const overlay = useOverlay({ open: isOpen, onClose, label: '数据追踪' })

  const [selected, setSelected] = useState(() => new Set(SOURCES.filter(source => !source.optIn).map(source => source.id)))
  const [results, setResults] = useState({})
  const [snapshot, setSnapshot] = useState(null)
  const [snapshotLoaded, setSnapshotLoaded] = useState(false)
  const [snapshotError, setSnapshotError] = useState('')
  const [running, setRunning] = useState(false)
  const [phase, setPhase] = useState('')
  const [progress, setProgress] = useState({ done: 0, total: 0 })
  const [runError, setRunError] = useState('')
  const [filter, setFilter] = useState('all')
  const [expanded, setExpanded] = useState(() => new Set())
  const [lastRunAt, setLastRunAt] = useState('')
  const [baselineCreated, setBaselineCreated] = useState(false)
  const mountedRef = useRef(true)

  useEffect(() => () => { mountedRef.current = false }, [])

  useEffect(() => {
    if (!isOpen) {
      setBaselineCreated(false)
      return
    }
    let alive = true
    setSnapshotLoaded(false)
    setSnapshotError('')
    const loadSnapshot = window.electronAPI?.dataTrackingLoad
    if (!loadSnapshot) {
      setSnapshotLoaded(true)
      return
    }
    loadSnapshot().then(result => {
      if (!alive) return
      if (result?.success && result.snapshot) {
        setSnapshot(result.snapshot)
        setLastRunAt(result.snapshot.updatedAt || '')
      } else if (!result?.success) {
        setSnapshotError(result?.error || '读取快照失败')
      }
    }).catch(error => {
      if (alive) setSnapshotError(error.message)
    }).finally(() => {
      if (alive) setSnapshotLoaded(true)
    })
    return () => { alive = false }
  }, [isOpen])

  const selectedSources = useMemo(
    () => SOURCES.filter(source => selected.has(source.id)),
    [selected],
  )

  const summary = useMemo(() => summarizeTrackingResults(results), [results])
  const hasRun = Object.keys(results).length > 0

  const toggleSelected = useCallback((id) => {
    setSelected(prev => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }, [])

  const selectAll = () => setSelected(new Set(SOURCES.map(source => source.id)))
  const selectContent = () => setSelected(new Set(SOURCES
    .filter(source => !source.optIn && source.id !== 'software' && source.id !== 'goodscanner')
    .map(source => source.id)))
  const clearAll = () => setSelected(new Set())

  const toggleExpanded = useCallback((id) => {
    setExpanded(prev => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }, [])

  const handleAction = (source) => {
    if (!source.action) return
    if (source.action.type === 'external') {
      window.electronAPI?.openExternal?.(source.action.url)
      return
    }
    onClose()
    navigate(source.action.to)
  }

  async function runChecks() {
    if (running || !selectedSources.length || !snapshotLoaded) return
    setRunning(true)
    setRunError('')
    setFilter('all')
    setBaselineCreated(false)
    setPhase('正在读取本地清单…')
    setProgress({ done: 0, total: selectedSources.length })

    const api = {
      dataTrackingCheck,
      checkForUpdate: () => window.electronAPI?.checkForUpdate?.(),
      listImagePacks: () => window.electronAPI?.listImagePacks?.(),
      checkPackUpdate: (packPath, type) => window.electronAPI?.checkPackUpdate?.(packPath, type),
      checkGoodscannerRelease: () => window.electronAPI?.checkGoodscannerRelease?.(),
      getAppVersion: () => window.electronAPI?.getAppVersion?.(),
      questDbStatus: () => window.electronAPI?.questDbStatus?.(),
      achievementsLoad: () => window.electronAPI?.achievementsLoad?.(),
    }

    let local
    try {
      local = await readLocalInventory(query, api)
    } catch (error) {
      setRunError(`读取本地清单失败：${error.message}`)
      setRunning(false)
      setPhase('')
      return
    }

    setPhase('正在检查远程数据源…')
    const ids = selectedSources.map(source => source.id)
    setResults(prev => {
      const next = { ...prev }
      for (const id of ids) next[id] = { status: TRACKING_STATUSES.RUNNING }
      return next
    })

    let done = 0
    let successCount = 0
    const wasFirstRun = !snapshot
    const nextSources = { ...(snapshot?.sources || {}) }
    const queue = [...ids]
    const now = new Date().toISOString()

    const worker = async () => {
      while (queue.length) {
        const id = queue.shift()
        const source = SOURCE_MAP[id]
        if (!source) continue
        try {
          if (source.kind === 'unsupported') {
            const result = evaluateTrackingSource(source, local[id], { checkedAt: now })
            setResults(prev => ({ ...prev, [id]: result }))
            continue
          }
          const remote = await fetchRemoteSource(id, local, api)
          const result = evaluateTrackingSource(source, local[id], remote, snapshot?.sources?.[id])
          nextSources[id] = buildSnapshotEntry(source, remote)
          successCount += 1
          setResults(prev => ({ ...prev, [id]: result }))
        } catch (error) {
          setResults(prev => ({
            ...prev,
            [id]: {
              status: TRACKING_STATUSES.UNKNOWN,
              newItems: [],
              pendingItems: [],
              localCount: 0,
              remoteCount: 0,
              detail: '',
              error: error.message || '检查失败',
              checkedAt: now,
            },
          }))
        } finally {
          done += 1
          if (mountedRef.current) setProgress({ done, total: ids.length })
        }
      }
    }

    try {
      await Promise.all(Array.from({ length: Math.min(3, ids.length) }, worker))
      if (successCount > 0 || snapshot) {
        const nextSnapshot = {
          version: 1,
          updatedAt: now,
          sources: nextSources,
        }
        const saveResult = await window.electronAPI?.dataTrackingSave?.(nextSnapshot)
        if (!saveResult?.success) {
          setRunError(`检测完成，但快照保存失败：${saveResult?.error || '未知错误'}`)
        } else {
          setSnapshot(nextSnapshot)
          if (wasFirstRun && successCount > 0) setBaselineCreated(true)
        }
      }
      setLastRunAt(now)
    } catch (error) {
      setRunError(`检测失败：${error.message}`)
    } finally {
      if (mountedRef.current) {
        setRunning(false)
        setPhase('')
      }
    }
  }

  const attention = summary.attention
  const visibleGroups = GROUPS.map(group => ({
    ...group,
    sources: SOURCES.filter(source => source.group === group.id && matchesFilter(source, results, filter)),
  })).filter(group => group.sources.length > 0)

  if (!isOpen) return null

  return createPortal(
    <div
      className="fixed inset-0 z-[9999] flex items-center justify-center p-3 sm:p-6 bg-black/70 backdrop-blur-sm"
      ref={overlay.overlayRef}
      {...overlay.overlayProps}
    >
      <div className="w-full max-w-6xl h-[90vh] bg-surface-900 border border-surface-700 rounded-2xl shadow-2xl flex flex-col overflow-hidden">
        <div className="flex items-start gap-3 px-5 py-4 border-b border-surface-800">
          <div className="w-9 h-9 rounded-lg bg-primary-500/10 border border-primary-500/20 flex items-center justify-center flex-shrink-0">
            <Database className="w-4 h-4 text-primary-400" />
          </div>
          <div className="min-w-0">
            <h2 className="text-base font-semibold text-white">数据追踪</h2>
            <p className="text-xs text-surface-400 mt-0.5">
              汇总所有爬虫 / 同步源的最新情况；只读检测，不会修改业务数据。
            </p>
          </div>
          <div className="ml-auto flex items-center gap-2 flex-shrink-0">
            <span className="hidden sm:inline text-[11px] text-surface-500">
              {lastRunAt ? `上次检测 ${formatTime(lastRunAt)}` : '尚未检测'}
            </span>
            <button
              type="button"
              onClick={onClose}
              className="p-2 rounded-lg text-surface-400 hover:text-white hover:bg-surface-800 transition-colors"
              aria-label="关闭数据追踪"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        <div className="px-5 py-3 border-b border-surface-800 flex flex-wrap items-center gap-2">
          <button type="button" onClick={selectAll} disabled={running}
            className="px-2.5 py-1.5 rounded-lg text-xs bg-surface-800 border border-surface-700 text-surface-300 hover:text-white hover:border-surface-500 disabled:opacity-50 transition-colors">
            全选
          </button>
          <button type="button" onClick={selectContent} disabled={running}
            className="px-2.5 py-1.5 rounded-lg text-xs bg-surface-800 border border-surface-700 text-surface-300 hover:text-white hover:border-surface-500 disabled:opacity-50 transition-colors">
            仅内容
          </button>
          <button type="button" onClick={clearAll} disabled={running}
            className="px-2.5 py-1.5 rounded-lg text-xs bg-surface-800 border border-surface-700 text-surface-300 hover:text-white hover:border-surface-500 disabled:opacity-50 transition-colors">
            清空
          </button>
          <span className="text-[11px] text-surface-500">
            已选 {selected.size} / {SOURCES.length}
          </span>
          {!snapshotLoaded && (
            <span className="text-[11px] text-surface-500 inline-flex items-center gap-1">
              <Loader2 className="w-3 h-3 animate-spin" /> 读取快照…
            </span>
          )}
          <button
            type="button"
            onClick={runChecks}
            disabled={running || !selectedSources.length || !snapshotLoaded}
            className="ml-auto inline-flex items-center gap-2 px-4 py-2 rounded-lg text-xs font-medium
              bg-primary-600 hover:bg-primary-500 text-white disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
          >
            {running ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Play className="w-3.5 h-3.5" />}
            {running ? `检测中 ${progress.done}/${progress.total}` : '开始检测'}
          </button>
        </div>

        {snapshotError && (
          <div className="mx-5 mt-3 px-3 py-2 rounded-lg text-xs bg-red-500/10 border border-red-500/30 text-red-300">
            {snapshotError}
          </div>
        )}
        {runError && (
          <div className="mx-5 mt-3 px-3 py-2 rounded-lg text-xs bg-red-500/10 border border-red-500/30 text-red-300 flex items-start gap-2">
            <AlertTriangle className="w-3.5 h-3.5 flex-shrink-0 mt-0.5" />
            <span>{runError}</span>
          </div>
        )}

        {hasRun && (
          <div className="px-5 py-3 border-b border-surface-800 flex flex-wrap items-center gap-2">
            <span className={`inline-flex items-center gap-1 px-2 py-1 rounded-md border text-[11px] ${attention ? 'bg-amber-500/10 text-amber-300 border-amber-500/30' : 'bg-emerald-500/10 text-emerald-300 border-emerald-500/30'}`}>
              {attention ? <AlertTriangle className="w-3 h-3" /> : <CheckCircle2 className="w-3 h-3" />}
              {attention ? `${attention} 项需要关注` : '没有发现待更新项'}
            </span>
            <span className="text-[11px] text-surface-400">新增 {summary.counts.new}</span>
            <span className="text-[11px] text-surface-400">待补 {summary.counts.pending}</span>
            <span className="text-[11px] text-surface-400">修订 {summary.counts.revision}</span>
            <span className="text-[11px] text-surface-400">最新 {summary.counts.latest + summary.counts.baseline}</span>
            <span className="text-[11px] text-surface-400">无法确认 {summary.counts.unknown}</span>
            <div className="ml-auto flex items-center gap-1">
              {[
                ['all', '全部'], ['attention', '需关注'], ['latest', '已最新'], ['unknown', '无法确认'],
              ].map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setFilter(key)}
                  className={`px-2 py-1 rounded-md text-[11px] transition-colors ${filter === key ? 'bg-surface-700 text-white' : 'text-surface-400 hover:text-white hover:bg-surface-800'}`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>
        )}

        {baselineCreated && hasRun && (
          <div className="mx-5 mt-3 px-3 py-2 rounded-lg text-xs bg-blue-500/10 border border-blue-500/25 text-blue-300">
            首次检测已建立基线；下次检测才会把“相对本次新增”的内容标为「本次新增」，历史缺口只显示为「待补齐」。
          </div>
        )}

        <div className="flex-1 overflow-y-auto px-5 py-4 space-y-5">
          {!hasRun && (
            <div className="rounded-xl border border-surface-800 bg-surface-900/60 p-4 text-xs text-surface-400 leading-relaxed">
              <p className="text-surface-300 font-medium mb-1">检测范围</p>
              <p>默认勾选 15 个内容/工具源；材料没有独立在线目录，默认不勾选。检测会读取本地数据库与远程目录，只写入本机快照，不会改动角色、武器、书籍等业务数据。</p>
              {phase && <p className="mt-2 text-primary-300">{phase}</p>}
            </div>
          )}

          {visibleGroups.map(group => {
            const GroupIcon = group.icon
            return (
              <section key={group.id}>
                <div className="flex items-center gap-2 mb-2">
                  <GroupIcon className="w-3.5 h-3.5 text-surface-500" />
                  <h3 className="text-[11px] font-semibold uppercase tracking-wider text-surface-500">{group.label}</h3>
                  <span className="text-[10px] text-surface-600">{group.sources.length}</span>
                </div>
                <div className="space-y-2">
                  {group.sources.map(source => {
                    const result = results[source.id]
                    const status = statusFor(source, results)
                    const isExpanded = expanded.has(source.id)
                    const StatusIcon = STATUS_ICON[status] || HelpCircle
                    const canExpand = !!(result && (result.error || result.newItems?.length || result.pendingItems?.length || result.detail))
                    return (
                      <div key={source.id} className="rounded-xl border border-surface-800 bg-surface-900/50 overflow-hidden">
                        <div className="flex items-start gap-3 px-3 py-3">
                          <button
                            type="button"
                            onClick={() => toggleSelected(source.id)}
                            disabled={running}
                            className="mt-0.5 text-surface-500 hover:text-primary-400 disabled:opacity-50 transition-colors"
                            aria-label={`${selected.has(source.id) ? '取消选择' : '选择'}${source.label}`}
                            aria-pressed={selected.has(source.id)}
                          >
                            {selected.has(source.id)
                              ? <CheckSquare className="w-4 h-4 text-primary-400" />
                              : <Square className="w-4 h-4" />}
                          </button>
                          <source.icon className="w-4 h-4 mt-0.5 text-surface-400 flex-shrink-0" />
                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                              <span className="text-sm text-surface-200 font-medium">{source.label}</span>
                              <span className="px-1.5 py-0.5 rounded bg-surface-800 border border-surface-700 text-[10px] text-surface-500">{source.sourceName}</span>
                              <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md border text-[10px] ${STATUS_STYLE[status] || STATUS_STYLE.idle}`}>
                                <StatusIcon className={`w-3 h-3 ${status === 'running' ? 'animate-spin' : ''}`} />
                                {status === 'idle' ? '未检测' : trackingStatusText(source, status)}
                              </span>
                            </div>
                            <p className="text-[11px] text-surface-500 mt-0.5">{source.desc}</p>
                            {result?.detail && (
                              <p className="text-[11px] text-surface-400 mt-1">{result.detail}</p>
                            )}
                            {result?.error && !isExpanded && (
                              <p className="text-[11px] text-red-400/80 mt-1 line-clamp-1">{result.error}</p>
                            )}
                          </div>
                          <div className="flex items-center gap-1 flex-shrink-0">
                            {canExpand && (
                              <button
                                type="button"
                                onClick={() => toggleExpanded(source.id)}
                                className="p-1.5 rounded-md text-surface-500 hover:text-white hover:bg-surface-800 transition-colors"
                                aria-label={isExpanded ? '收起详情' : '展开详情'}
                                aria-expanded={isExpanded}
                              >
                                {isExpanded ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />}
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => handleAction(source)}
                              className="inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px] text-surface-400 hover:text-primary-300 hover:bg-surface-800 transition-colors"
                            >
                              {source.action.type === 'external' ? <ExternalLink className="w-3 h-3" /> : <ChevronRight className="w-3 h-3" />}
                              {source.action.label}
                            </button>
                          </div>
                        </div>
                        {isExpanded && (
                          <div className="px-3 pb-3 pl-12 border-t border-surface-800/70 pt-2">
                            {result?.error && (
                              <p className="text-[11px] text-red-400">{result.error}</p>
                            )}
                            {result?.status === 'baseline' && (
                              <p className="text-[11px] text-surface-500">已记录 {result.remoteCount || 0} 个线上条目作为基线。</p>
                            )}
                            <ItemList title="本次新增" items={result?.newItems} tone="text-emerald-400" />
                            <ItemList title="待补齐" items={result?.pendingItems} tone="text-amber-400" />
                            {source.id === 'quests' && Number(result?.pendingItems?.length) === 0 && result?.detail && (
                              <p className="text-[11px] text-surface-500 mt-2">{result.detail}</p>
                            )}
                            {!result?.error && !result?.newItems?.length && !result?.pendingItems?.length && result?.status !== 'baseline' && (
                              <p className="text-[11px] text-surface-500">{result?.detail || '没有可展开的明细。'}</p>
                            )}
                          </div>
                        )}
                      </div>
                    )
                  })}
                </div>
              </section>
            )
          })}

          {visibleGroups.length === 0 && (
            <div className="py-12 text-center text-xs text-surface-500">
              当前筛选下没有数据源。
            </div>
          )}
        </div>

        <div className="px-5 py-3 border-t border-surface-800 flex flex-wrap items-center gap-2 text-[10px] text-surface-500">
          <Clock className="w-3 h-3" />
          <span>快照保存在本机 userData/data-tracking.json；检测结果不代表已下载或已写入业务库。</span>
          <span className="ml-auto">检测只读 · 更新请使用各行跳转后的现有入口</span>
        </div>
      </div>
    </div>,
    document.body,
  )
}

function matchesFilter(source, results, filter) {
  if (filter === 'all') return true
  const status = statusFor(source, results)
  if (filter === 'attention') return status === 'new' || status === 'pending' || status === 'revision' || status === 'unknown'
  if (filter === 'latest') return status === 'latest' || status === 'baseline'
  if (filter === 'unknown') return status === 'unknown'
  return true
}
