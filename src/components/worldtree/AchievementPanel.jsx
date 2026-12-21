import { useMemo, useState } from 'react'
import {
  AlertTriangle, Award, CheckCircle2, ChevronLeft, ChevronRight, Compass,
  ExternalLink, EyeOff, FileJson, Globe2, Hammer, Heart, Home, Layers, Map, Search,
  Shield, Sparkles, Swords, Trophy, RefreshCw,
} from 'lucide-react'
import { filterAchievements, miyousheSearchUrl, summarizeAchievements } from '../../utils/achievements.mjs'
import useAchievementCatalog from '../../hooks/useAchievementCatalog'

const PAGE_SIZE = 25
const ACCENTS = [
  'from-amber-500/15 to-yellow-700/5 border-amber-500/25',
  'from-sky-500/15 to-blue-700/5 border-sky-500/25',
  'from-emerald-500/15 to-green-700/5 border-emerald-500/25',
  'from-purple-500/15 to-fuchsia-700/5 border-purple-500/25',
  'from-rose-500/15 to-red-700/5 border-rose-500/25',
  'from-cyan-500/15 to-teal-700/5 border-cyan-500/25',
  'from-orange-500/15 to-amber-700/5 border-orange-500/25',
  'from-indigo-500/15 to-violet-700/5 border-indigo-500/25',
]

/** 外部浏览器打开；与 MarkdownText / NorthlandLibrary 的兜底一致。 */
function openExternal(url) {
  if (!url) return
  if (window.electronAPI?.openExternal) {
    window.electronAPI.openExternal(url)
    return
  }
  window.open(url, '_blank', 'noopener,noreferrer')
}

function GroupIcon({ name, className = 'w-4 h-4' }) {
  if (/天地|万象/.test(name)) return <Globe2 className={className} />
  if (/心跳/.test(name)) return <Heart className={className} />
  if (/巡游|旅途|游记|游记/.test(name)) return <Map className={className} />
  if (/冒险/.test(name)) return <Compass className={className} />
  if (/英雄/.test(name)) return <Shield className={className} />
  if (/对决|挑战/.test(name)) return <Swords className={className} />
  if (/深境|秘境|剧诗|危战/.test(name)) return <Trophy className={className} />
  if (/尘歌壶|洞天/.test(name)) return <Home className={className} />
  if (/七圣|打牌/.test(name)) return <Layers className={className} />
  if (/手艺|锻造|烹饪|钓鱼/.test(name)) return <Hammer className={className} />
  return <Award className={className} />
}

function EmptyGood({ onImportGood }) {
  return (
    <div className="flex flex-col items-center justify-center py-12 gap-2 text-center">
      <FileJson className="w-8 h-8 text-surface-600" />
      <div className="text-[11px] text-surface-300">还没有 GOOD 成就数据</div>
      <div className="text-[9px] text-surface-500 max-w-[340px]">
        扫码接口只返回成就数量；完整完成情况需要 GOOD 快照。抓包时勾选「成就」，并在游戏里打开成就界面。
      </div>
      <button onClick={onImportGood} className="mt-1 px-2.5 py-1 rounded bg-green-600 hover:bg-green-500 text-white text-[10px]">
        导入 GOOD 数据
      </button>
    </div>
  )
}

function Progress({ value, className = '' }) {
  return (
    <div className={`h-1.5 rounded-full bg-surface-900/80 overflow-hidden ${className}`}>
      <div className="h-full rounded-full bg-gradient-to-r from-amber-500 to-yellow-300" style={{ width: `${Math.max(0, Math.min(100, value))}%` }} />
    </div>
  )
}

function StatCard({ label, value, sub, accent }) {
  return (
    <div className="rounded-lg border border-surface-700/40 bg-surface-800/40 px-2 py-1.5">
      <div className="text-[8px] text-surface-500">{label}</div>
      <div className={`text-[15px] font-bold ${accent || 'text-surface-100'}`}>{value}</div>
      {sub && <div className="text-[8px] text-surface-500">{sub}</div>}
    </div>
  )
}

function IncompleteToggle({ value, count, onChange }) {
  return (
    <button onClick={onChange}
      className={`flex items-center gap-1.5 px-2 py-1 rounded-lg border text-[9px] transition-colors ${value ? 'bg-amber-500/15 border-amber-500/40 text-amber-200' : 'bg-surface-800/60 border-surface-700/40 text-surface-400 hover:text-surface-200'}`}>
      <span className={`w-7 h-3.5 rounded-full p-0.5 transition-colors ${value ? 'bg-amber-500' : 'bg-surface-700'}`}>
        <span className={`block w-2.5 h-2.5 rounded-full bg-white transition-transform ${value ? 'translate-x-3.5' : ''}`} />
      </span>
      <span>只看未完成</span>
      <span className={`px-1 py-0.5 rounded text-[7px] ${value ? 'bg-amber-500/20 text-amber-200' : 'bg-surface-800 text-surface-500'}`}>{count} 分类</span>
    </button>
  )
}

function AchievementCatalogBar({ meta, syncing, error, notice, onSync }) {
  const commit = String(meta?.commit || '').slice(0, 8)
  const stamp = String(meta?.lastUpdatedAt || meta?.generatedAt || '').slice(0, 10)
  return (
    <div className="rounded-lg border border-surface-700/40 bg-surface-800/30 px-2.5 py-1.5">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[8px] text-surface-400">
        <span className="inline-flex items-center gap-1 text-surface-300">
          <Award className="w-2.5 h-2.5" />成就数据
        </span>
        <span>{meta?.achievements ?? 0} 项 · {meta?.groups ?? 0} 类</span>
        {commit && <span>上游 {commit}</span>}
        {stamp && <span>{meta?.source === 'user' ? '已同步' : '内置'} {stamp}</span>}
        <button onClick={onSync} disabled={syncing}
          className="ml-auto inline-flex items-center gap-1 px-1.5 py-0.5 rounded border border-surface-700/40 bg-surface-800/60 text-[8px] text-surface-300 hover:text-amber-200 hover:border-amber-500/40 hover:bg-amber-500/10 disabled:opacity-50">
          <RefreshCw className={`w-2.5 h-2.5 ${syncing ? 'animate-spin' : ''}`} />
          {syncing ? '更新中…' : '更新成就数据'}
        </button>
      </div>
      {(error || notice) && (
        <div className={`mt-1 text-[8px] ${error ? 'text-red-400' : 'text-surface-500'}`}>
          {error ? `更新失败：${error}` : notice}
        </div>
      )}
    </div>
  )
}

export default function AchievementPanel({ good, onImportGood }) {
  const {
    catalog: achievementData,
    meta: catalogMeta,
    syncing: catalogSyncing,
    error: catalogError,
    notice: catalogNotice,
    sync: syncCatalog,
  } = useAchievementCatalog()
  const [view, setView] = useState('categories')
  const [groupId, setGroupId] = useState(null)
  const [search, setSearch] = useState('')
  const [incompleteOnly, setIncompleteOnly] = useState(() => {
    try { return localStorage.getItem('worldtree.achievements.incompleteOnly') === '1' } catch (_) { return false }
  })
  const [page, setPage] = useState(0)

  const ids = good?.achievements?.ids || []
  const exported = Boolean(good?.achievements?.exported)
  const summary = useMemo(
    () => good?.achievementSummary || summarizeAchievements(achievementData, ids),
    [good, ids, achievementData],
  )
  const groups = summary.groups
  const incompleteGroups = useMemo(
    () => groups.filter((group) => group.stageCompleted < group.stageTotal),
    [groups],
  )
  const visibleGroups = incompleteOnly ? incompleteGroups : groups
  const activeGroup = groups.find((group) => String(group.id) === String(groupId)) || groups[0]

  const filtered = useMemo(() => {
    if (!activeGroup) return []
    const base = filterAchievements(summary.achievements, { groupId: activeGroup.id, search })
    return incompleteOnly ? base.filter((item) => !item.completed) : base
  }, [summary.achievements, activeGroup, search, incompleteOnly])

  const pageCount = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE))
  const current = Math.min(page, pageCount - 1)
  const rows = filtered.slice(current * PAGE_SIZE, current * PAGE_SIZE + PAGE_SIZE)
  const catalogBar = (
    <AchievementCatalogBar
      meta={catalogMeta}
      syncing={catalogSyncing}
      error={catalogError}
      notice={catalogNotice}
      onSync={syncCatalog}
    />
  )

  if (!good) {
    return (
      <div className="space-y-2.5">
        {catalogBar}
        <EmptyGood onImportGood={onImportGood} />
      </div>
    )
  }

  if (!exported) {
    return (
      <div className="space-y-2.5">
        {catalogBar}
        <div className="flex flex-col items-center justify-center py-12 gap-2 text-center">
          <AlertTriangle className="w-8 h-8 text-amber-400/80" />
          <div className="text-[11px] text-surface-300">这份 GOOD 快照没有导出成就</div>
          <div className="text-[9px] text-surface-500 max-w-[360px]">
            重新抓包时勾选「成就」，并在游戏里打开成就界面；或使用 GGScanner 的「成就抓包」。
            导入后这里会按分类显示完成情况。
          </div>
          <button onClick={onImportGood} className="mt-1 px-2.5 py-1 rounded bg-green-600 hover:bg-green-500 text-white text-[10px]">
            导入新的 GOOD 数据
          </button>
        </div>
      </div>
    )
  }

  const totals = summary.totals
  const reset = (setter) => (value) => { setter(value); setPage(0) }
  const toggleIncomplete = () => {
    const next = !incompleteOnly
    setIncompleteOnly(next)
    try { localStorage.setItem('worldtree.achievements.incompleteOnly', next ? '1' : '0') } catch (_) {}
    setPage(0)
    if (next && activeGroup && activeGroup.stageCompleted >= activeGroup.stageTotal) {
      const first = groups.find((group) => group.stageCompleted < group.stageTotal)
      if (first) setGroupId(first.id)
      else setView('categories')
    }
  }
  const openGroup = (group) => {
    setGroupId(group.id)
    setSearch('')
    setPage(0)
    setView('detail')
  }

  if (view === 'categories') {
    return (
      <div className="space-y-2.5">
        {catalogBar}
        <div className="grid grid-cols-4 gap-1.5">
          <StatCard label="成就进度" value={`${totals.stageCompleted} / ${totals.stageTotal}`} sub={`${totals.stagePercent}%（按阶段）`} accent="text-amber-300" />
          <StatCard label="未完成成就" value={totals.remaining} sub={`整项完成 ${totals.completed}/${totals.total} · 进行中 ${totals.partial}`} accent="text-green-400" />
          <StatCard label="原石" value={totals.earnedPrimogems} sub={`可获得 ${totals.totalPrimogems}`} accent="text-sky-300" />
          <StatCard label="隐藏成就" value={`${totals.hiddenCompleted} / ${totals.hidden}`} sub="已完成 / 总数" />
        </div>

        <div className="rounded-lg border border-surface-700/40 bg-surface-800/30 px-2.5 py-2">
          <div className="flex items-center justify-between text-[9px]">
            <span className="text-surface-400">总进度</span>
            <span className="text-amber-300">{totals.stageCompleted} / {totals.stageTotal} · {totals.stagePercent}%</span>
          </div>
          <Progress value={totals.stagePercent} className="mt-1 h-2" />
          <div className="mt-1 flex gap-3 text-[8px] text-surface-500">
            <span>已完成 {totals.stageCompleted}</span>
            <span>进行中 {totals.partial}</span>
            <span>分类 {groups.length}</span>
            <span>隐藏 {totals.hidden}</span>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <IncompleteToggle value={incompleteOnly} count={incompleteGroups.length} onChange={toggleIncomplete} />
          <span className="text-[8px] text-surface-500">{incompleteOnly ? '仅显示还有未完成阶段的分类' : '开启后跨分类保持未完成筛选'}</span>
        </div>

        {totals.unmatchedIds?.length > 0 && (
          <div className="rounded-lg border border-amber-500/25 bg-amber-500/5 px-2.5 py-1.5 text-[8px] text-amber-300">
            有 {totals.unmatchedIds.length} 个已完成 ID 不在本地成就数据中（可点上方「更新成就数据」重试）：
            {totals.unmatchedIds.slice(0, 8).join(', ')}{totals.unmatchedIds.length > 8 ? ' …' : ''}
          </div>
        )}

        <div className="flex items-center justify-between text-[9px] text-surface-500">
          <span>{incompleteOnly ? `未完成分类（${visibleGroups.length}）` : '按分类查看成就'}</span>
          <span>点击卡片进入分类</span>
        </div>
        {!visibleGroups.length && (
          <div className="text-center text-[9px] text-surface-600 py-8">所有分类都已完成</div>
        )}
        <div className="grid grid-cols-2 sm:grid-cols-3 gap-1.5">
          {visibleGroups.map((group, index) => {
            const accent = ACCENTS[index % ACCENTS.length]
            const done = group.stageCompleted >= group.stageTotal
            return (
              <button key={group.id} onClick={() => openGroup(group)}
                className={`relative text-left rounded-xl border bg-gradient-to-br p-2 transition-transform hover:-translate-y-0.5 hover:brightness-110 ${accent}`}>
                <div className="flex items-start gap-1.5">
                  <div className="w-7 h-7 rounded-lg bg-surface-900/50 border border-white/10 flex items-center justify-center shrink-0 text-amber-200">
                    <GroupIcon name={group.name} className="w-3.5 h-3.5" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="text-[10px] font-medium text-surface-100 leading-tight line-clamp-2">{group.name}</div>
                    <div className="text-[8px] text-surface-400 mt-0.5">{group.stageCompleted}/{group.stageTotal} · {group.percent}%</div>
                  </div>
                  {done && <CheckCircle2 className="w-3.5 h-3.5 text-green-400 shrink-0" />}
                </div>
                <Progress value={group.percent} className="mt-1.5" />
                <div className="mt-1 flex items-center justify-between text-[7px] text-surface-400">
                  <span>原石 {group.earnedPrimogems}/{group.totalPrimogems}</span>
                  <span>{done ? '已完成' : group.partial ? `进行中 ${group.partial}` : ''}</span>
                </div>
              </button>
            )
          })}
        </div>

        <div className="flex items-center gap-1 text-[8px] text-surface-600">
          <Award className="w-2.5 h-2.5" />分类进度按成就阶段计数；分类口径对齐 cocogoat，名称/描述来自成就参考数据（随软件内置，可联网更新）。
        </div>
      </div>
    )
  }

  const accent = ACCENTS[Math.max(0, groups.findIndex((group) => group.id === activeGroup.id)) % ACCENTS.length]
  return (
    <div className="flex gap-2 items-start">
      <aside className="w-[136px] shrink-0 sticky top-0 max-h-[560px] overflow-y-auto rounded-lg border border-surface-700/40 bg-surface-800/30 p-1">
        <button onClick={() => setView('categories')} className="w-full flex items-center gap-1 px-1.5 py-1 rounded text-[9px] text-surface-400 hover:text-surface-200 hover:bg-surface-700/40">
          <ChevronLeft className="w-3 h-3" />所有分类
        </button>
        <div className="mt-0.5 space-y-0.5">
          {visibleGroups.map((group) => {
            const active = String(group.id) === String(activeGroup.id)
            return (
              <button key={group.id} onClick={() => { setGroupId(group.id); setSearch(''); setPage(0) }}
                className={`w-full text-left px-1.5 py-1 rounded transition-colors ${active ? 'bg-surface-700/70 text-white' : 'text-surface-400 hover:bg-surface-800/60 hover:text-surface-200'}`}>
                <div className="flex items-center gap-1">
                  <GroupIcon name={group.name} className="w-2.5 h-2.5 shrink-0" />
                  <span className="text-[8px] truncate flex-1">{group.name}</span>
                  <span className="text-[7px] text-surface-500">{group.percent}%</span>
                </div>
                <Progress value={group.percent} className="mt-0.5 h-0.5" />
              </button>
            )
          })}
        </div>
      </aside>

      <div className="flex-1 min-w-0 space-y-2">
        {catalogBar}
        <div className={`rounded-lg border bg-gradient-to-br p-2 ${accent}`}>
          <div className="flex items-center gap-2">
            <div className="w-8 h-8 rounded-lg bg-surface-900/50 border border-white/10 flex items-center justify-center text-amber-200 shrink-0">
              <GroupIcon name={activeGroup.name} className="w-4 h-4" />
            </div>
            <div className="min-w-0 flex-1">
              <div className="text-[11px] font-semibold text-surface-100 truncate">{activeGroup.name}</div>
              <div className="text-[8px] text-surface-400">{activeGroup.stageCompleted}/{activeGroup.stageTotal} · {activeGroup.percent}% · 原石 {activeGroup.earnedPrimogems}/{activeGroup.totalPrimogems}</div>
            </div>
            <span className="text-[13px] font-bold text-amber-200">{activeGroup.percent}%</span>
          </div>
          <Progress value={activeGroup.percent} className="mt-1.5" />
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <div className="flex items-center gap-1 px-1.5 py-1 rounded-lg bg-surface-800/60 border border-surface-700/40 flex-1 min-w-[140px]">
            <Search className="w-3 h-3 text-surface-500 shrink-0" />
            <input value={search} onChange={(event) => reset(setSearch)(event.target.value)}
              placeholder="搜索本分类的成就 / 描述 / ID"
              className="w-full bg-transparent text-[9px] text-surface-200 placeholder:text-surface-600 focus:outline-none" />
          </div>
          <IncompleteToggle value={incompleteOnly} count={incompleteGroups.length} onChange={toggleIncomplete} />
          <span className="text-[8px] text-surface-500">{filtered.length} 项</span>
        </div>

        <div className="space-y-1">
          {!rows.length && <div className="text-center text-[9px] text-surface-600 py-8">没有符合条件的成就</div>}
          {rows.map((item) => {
            const stage = item.completed ? item.stages[item.stages.length - 1] : item.stages[Math.max(0, item.completedStageCount)]
            const searchUrl = miyousheSearchUrl(item.name)
            return (
              <div key={`${item.groupId}-${item.ids[0] || item.name}`}
                className={`rounded-lg border px-2 py-1.5 ${item.completed ? 'border-green-500/25 bg-green-500/5' : 'border-surface-700/30 bg-surface-800/25'}`}>
                <div className="flex items-start gap-1.5">
                  {item.completed
                    ? <CheckCircle2 className="w-3.5 h-3.5 text-green-400 shrink-0 mt-0.5" />
                    : <span className={`w-3.5 h-3.5 rounded-full border shrink-0 mt-0.5 ${item.partial ? 'border-amber-400/70' : 'border-surface-600'}`} />}
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1 flex-wrap">
                      <span className={`text-[10px] font-medium ${item.completed ? 'text-green-300' : 'text-surface-200'}`}>{item.name}</span>
                      {item.hidden && <span className="px-1 py-0.5 rounded bg-purple-500/10 border border-purple-500/25 text-[7px] text-purple-300 flex items-center gap-0.5"><EyeOff className="w-2.5 h-2.5" />隐藏</span>}
                      {item.stageCount > 1 && <span className="px-1 py-0.5 rounded bg-surface-800 border border-surface-700/40 text-[7px] text-surface-400">阶段 {item.completedStageCount}/{item.stageCount}</span>}
                    </div>
                    <div className="mt-0.5 text-[9px] text-surface-400 line-clamp-2">{stage?.description || item.stages[0]?.description || ''}</div>
                    <div className="mt-1 flex flex-wrap items-center gap-2 text-[8px] text-surface-500">
                      {item.totalPrimogems > 0 && <span className="flex items-center gap-0.5"><Sparkles className="w-2.5 h-2.5 text-sky-400/80" />原石 {item.earnedPrimogems}/{item.totalPrimogems}</span>}
                      {item.completed && <span className="text-green-400/80">已获得</span>}
                      {item.partial && <span className="text-amber-400/80">进行中</span>}
                    </div>
                  </div>
                  <div className="shrink-0 flex flex-col items-end gap-1">
                    {searchUrl && (
                      <a href={searchUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        data-tc="achievement-miyoushe"
                        data-tc-name={item.name}
                        onClick={(event) => { event.preventDefault(); openExternal(searchUrl) }}
                        title={`在米游社搜索「${item.name}」`}
                        aria-label={`在米游社搜索「${item.name}」`}
                        className="inline-flex items-center gap-0.5 px-1 py-0.5 rounded border border-surface-700/40 bg-surface-800/60 text-[7px] text-surface-400 hover:text-amber-200 hover:border-amber-500/40 hover:bg-amber-500/10 transition-colors">
                        <ExternalLink className="w-2.5 h-2.5" />搜索
                      </a>
                    )}
                    {item.completed ? (
                      <span className="inline-flex items-center gap-0.5 px-1 py-0.5 rounded border border-green-500/30 bg-green-500/10 text-[7px] text-green-300"><Award className="w-2.5 h-2.5" />已达成</span>
                    ) : (
                      <span className="text-[7px] text-surface-600">{item.partial ? '进行中' : '未完成'}</span>
                    )}
                  </div>
                </div>
              </div>
            )
          })}
        </div>

        <div className="flex items-center justify-between text-[9px] text-surface-500">
          <span>共 {filtered.length} 项（分类共 {activeGroup.stageTotal} 个阶段）</span>
          <div className="flex items-center gap-1">
            <button onClick={() => setPage(Math.max(0, current - 1))} disabled={current === 0}
              className="p-1 rounded bg-surface-800 border border-surface-700/40 disabled:opacity-30"><ChevronLeft className="w-3 h-3" /></button>
            <span>{current + 1} / {pageCount}</span>
            <button onClick={() => setPage(Math.min(pageCount - 1, current + 1))} disabled={current >= pageCount - 1}
              className="p-1 rounded bg-surface-800 border border-surface-700/40 disabled:opacity-30"><ChevronRight className="w-3 h-3" /></button>
          </div>
        </div>

        <div className="flex items-center gap-1 text-[8px] text-surface-600">
          <Award className="w-2.5 h-2.5" />只看未完成是全局开关，切换分类/返回分类总览后保持。完成状态来自 GOOD；分类口径对齐 cocogoat，点每条右侧的「搜索」可在米游社搜索成就。
        </div>
      </div>
    </div>
  )
}
