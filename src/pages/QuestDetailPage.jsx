import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { useDb } from '../context/DbContext'
import { useTerminal } from '../context/TerminalContext'
import { UiIcon } from '../components/UiIcon'
import { QuestIcon, QuestRewardIcon } from '../components/QuestIcon'
import {
  questType, formatNumber, parseLines, buildQuestFlow, groupQuestFlow, cleanQuestText, rewardName,
  roleTone, buildQuestCitation, buildQuestAiPrompt, questArchiveUrl,
} from '../utils/questMeta.mjs'
import { clearSearchHighlight, setSearchHighlight } from '../utils/searchHighlight.mjs'
import {
  ArrowLeft, ChevronRight, Sparkles, Copy, ExternalLink, Loader2, AlertTriangle,
  Database, RefreshCw, BookOpenText, Quote, CornerDownRight, User, Users,
  ListTree, ArrowUp, Search, X,
} from 'lucide-react'

const LAST_KEY = 'quest:last-chapter'

function parseJson(value, fallback) {
  if (Array.isArray(value)) return value
  try {
    const parsed = JSON.parse(value || '[]')
    return parsed == null ? fallback : parsed
  } catch (_) { return fallback }
}

function copyText(text) {
  if (navigator.clipboard?.writeText) return navigator.clipboard.writeText(text).catch(() => { })
  const area = document.createElement('textarea')
  area.value = text
  document.body.appendChild(area)
  area.select()
  try { document.execCommand('copy') } catch (_) {}
  document.body.removeChild(area)
  return Promise.resolve()
}

function RewardChip({ item }) {
  const name = rewardName(item)
  return (
    <span data-quest-reward={name} className="inline-flex items-center gap-1 rounded-full border border-white/10 bg-surface-800/60 py-0.5 pl-1 pr-2 text-[11px] text-surface-300" title={[name, item.type, item.rank ? `R${item.rank}` : ''].filter(Boolean).join(' · ')}>
      <QuestRewardIcon icon={item.icon} className="h-5 w-5 rounded-full object-contain" />
      {name}{item.count ? ` ×${item.count}` : ''}
    </span>
  )
}

function DialogueLine({ line, index }) {
  const narration = line.black || line.kind === 'narrator' || !line.role
  if (narration) {
    return (
      <div className="my-2 flex items-start justify-center gap-2 px-4 text-center text-[13px] italic leading-6 text-surface-400">
        <Quote size={12} className="mt-1.5 shrink-0 opacity-50" />
        <span className="max-w-3xl whitespace-pre-wrap">{line.text}</span>
      </div>
    )
  }
  return (
    <div className="grid grid-cols-[78px_minmax(0,1fr)] gap-2 text-[13px] leading-6">
      <div className={`pt-1 text-right text-[11px] ${roleTone(line.role).split(' ')[0]}`}>{line.role}</div>
      <div className={`rounded-lg border px-3 py-1.5 ${roleTone(line.role)}`}>
        <span className="whitespace-pre-wrap text-surface-100">{line.text}</span>
      </div>
    </div>
  )
}

function ChoiceBlock({ node, selected, onSelect }) {
  return (
    <div className="my-2 rounded-xl border border-amber-300/25 bg-amber-400/[0.06] p-2">
      <div className="mb-1.5 flex items-center gap-1.5 px-0.5 text-[10px] text-amber-200/70">
        <Sparkles size={10} />选择回应 · 会影响后续台词
      </div>
      <div className="flex flex-wrap gap-1.5">
        {node.options.map((option, index) => (
          <button
            key={index}
            type="button"
            onClick={() => onSelect(index)}
            className={`rounded-lg border px-2.5 py-1 text-left text-[12px] leading-5 transition ${
              index === selected
                ? 'border-amber-300/60 bg-amber-400/15 text-amber-100'
                : 'border-white/10 bg-surface-800/60 text-surface-300 hover:border-white/20 hover:text-surface-100'
            }`}
          >
            {option.text}
          </button>
        ))}
      </div>
    </div>
  )
}

function StepBlock({ step, index, questId }) {
  const lines = parseLines(step.lines_json)
  const [picks, setPicks] = useState({})
  const groups = useMemo(() => groupQuestFlow(buildQuestFlow(lines, picks)), [lines, picks])
  const anchor = `quest-step-${questId}-${index}`
  return (
    <div id={anchor} className="scroll-mt-24 rounded-xl border border-white/5 bg-surface-900/40 px-4 py-3">
      <div className="mb-2 flex items-start gap-2">
        <span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full border border-white/10 bg-surface-800 text-[10px] tabular-nums text-surface-400">{index + 1}</span>
        <div className="min-w-0 flex-1">
          <div className="text-sm text-surface-100">{cleanQuestText(step.title) || `第 ${index + 1} 步`}</div>
          {step.description && <div className="mt-0.5 text-xs text-surface-400">{cleanQuestText(step.description)}</div>}
        </div>
        {step.line_count > 0 && <span className="shrink-0 text-[10px] text-surface-600">{step.line_count} 行</span>}
      </div>
      <div className="space-y-1.5">
        {groups.map((group, groupIndex) => (
          group.type === 'choice' ? (
            <ChoiceBlock
              key={`choice-${groupIndex}`}
              node={group.node}
              selected={group.selected}
              onSelect={value => setPicks(previous => ({ ...previous, [group.node.dialogKey]: value }))}
            />
          ) : group.narration ? (
            group.items.map((line, lineIndex) => <DialogueLine key={lineIndex} line={{ ...line, black: true }} index={lineIndex} />)
          ) : (
            <div key={groupIndex} className="space-y-1">
              {group.items.map((line, lineIndex) => (
                <DialogueLine key={lineIndex} line={line} index={lineIndex} />
              ))}
            </div>
          )
        ))}
      </div>
    </div>
  )
}

function QuestBlock({ quest, site, collapsed, onToggle }) {
  const reward = parseJson(quest.reward_json, [])
  const npcs = parseJson(quest.npc_json, [])
  const steps = Array.isArray(quest.steps) ? quest.steps : []
  return (
    <section id={`quest-block-${quest.id}`} className="scroll-mt-24 overflow-hidden rounded-2xl border border-white/10 bg-surface-900/55 shadow-lg">
      <button
        type="button"
        onClick={onToggle}
        className="flex w-full items-center gap-3 border-b border-white/5 px-4 py-3 text-left hover:bg-white/[0.03]"
      >
        <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-amber-400/20 bg-amber-500/10">
          <BookOpenText size={15} className="text-amber-200" />
        </div>
        <div className="min-w-0 flex-1">
          <h3 className="truncate text-sm font-medium text-surface-100">{quest.title || '未命名任务'}</h3>
          <div className="mt-0.5 flex flex-wrap items-center gap-2 text-[11px] text-surface-500">
            {steps.length > 0 && <span>{steps.length} 步</span>}
            {quest.line_count > 0 && <span>{formatNumber(quest.line_count)} 条台词</span>}
            {npcs.length > 0 && <span className="inline-flex items-center gap-1"><Users size={10} />{npcs.length} 位角色</span>}
          </div>
        </div>
        <ChevronRight size={15} className={`shrink-0 text-surface-500 transition ${collapsed ? '' : 'rotate-90'}`} />
      </button>
      {!collapsed && (
        <div className="space-y-3 px-4 py-3">
          {quest.description && <p className="text-xs leading-6 text-surface-300">{cleanQuestText(quest.description)}</p>}
          {(reward.length > 0 || npcs.length > 0) && (
            <div className="flex flex-wrap items-center gap-1.5">
              {reward.slice(0, 8).map((item, index) => <RewardChip key={index} item={item} />)}
              {npcs.slice(0, 8).map((npc, index) => (
                <span key={index} className="inline-flex items-center gap-1 rounded-full border border-white/10 bg-surface-800/60 px-2 py-0.5 text-[11px] text-surface-400">
                  <User size={10} />{npc.name || npc.id}
                </span>
              ))}
            </div>
          )}
          {steps.length > 1 && (
            <div data-quest-step-index className="flex items-center gap-1 overflow-x-auto rounded-lg border border-white/5 bg-surface-900/50 px-2 py-1.5 xl:hidden">
              <span className="mr-1 shrink-0 text-[10px] text-surface-500">步骤索引</span>
              {steps.map((step, index) => (
                <button
                  key={step.step_key || index}
                  type="button"
                  title={cleanQuestText(step.title) || `第 ${index + 1} 步`}
                  onClick={() => document.getElementById(`quest-step-${quest.id}-${index}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' })}
                  className="flex h-6 shrink-0 items-center gap-1 rounded-md border border-white/10 bg-surface-800/70 px-1.5 text-[10px] text-surface-400 transition hover:border-amber-300/40 hover:text-amber-100"
                >
                  <span className="tabular-nums text-surface-600">{index + 1}</span>
                  <span className="max-w-[8.5rem] truncate">{cleanQuestText(step.title) || `第 ${index + 1} 步`}</span>
                </button>
              ))}
            </div>
          )}
          {steps.map((step, index) => <StepBlock key={step.step_key || index} step={step} index={index} questId={quest.id} />)}
        </div>
      )}
    </section>
  )
}

export default function QuestDetailPage() {
  const { id } = useParams()
  const chapterId = Number(id) || 0
  const navigate = useNavigate()
  const { pathname } = useLocation()
  const [searchParams] = useSearchParams()
  const { devMode } = useDb()
  const { launchAi } = useTerminal()
  const [data, setData] = useState(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [copied, setCopied] = useState('')
  const [syncing, setSyncing] = useState(false)
  const [progress, setProgress] = useState(null)
  const [collapsedQuests, setCollapsedQuests] = useState({})
  const [activeStep, setActiveStep] = useState('')
  const [showTop, setShowTop] = useState(false)
  // 页内查找：复用全局搜索的正文定位层（SearchHighlightHost）。
  // 写入「搜索串 + 当前路由」后，那一层负责高亮所有命中、滚到第一处并画金色取景框，
  // 因此这里不需要自己遍历 DOM，和全局搜索「内容命中」的体验完全一致。
  const [findText, setFindText] = useState('')
  const [findActive, setFindActive] = useState('')
  const seededFindRef = useRef('')
  const findInputRef = useRef(null)
  const topRef = useRef(null)
  const rafRef = useRef(0)

  const runFind = useCallback((value, anchorId = '') => {
    const q = String(value ?? '').trim()
    setFindText(q)
    if (!q) {
      setFindActive('')
      clearSearchHighlight()
      return
    }
    setFindActive(q)
    // 折叠的任务块不会渲染台词，先全部展开，否则搜得到名字却定位不到正文
    setCollapsedQuests({})
    // anchorId 来自全局搜索的正文结果（quest-step-… / quest-block-…）：
    // 定位层只在这一个步骤 / 任务块里找，避免同章其他段落先命中。
    setSearchHighlight({ query: q, route: pathname, category: 'quests', itemId: anchorId || '' })
  }, [pathname])

  const load = async () => {
    setLoading(true)
    setError('')
    try {
      const result = await window.electronAPI?.questDetail?.(chapterId)
      setData(result || null)
    } catch (e) {
      setError(e.message || '读取章节失败')
    } finally { setLoading(false) }
  }

  useEffect(() => { load() }, [chapterId])
  useEffect(() => {
    setCollapsedQuests({}); setActiveStep(''); setShowTop(false)
    setFindText(''); setFindActive(''); seededFindRef.current = ''
  }, [chapterId])
  useEffect(() => {
    const unsubscribe = window.electronAPI?.onQuestSyncProgress?.(value => setProgress(value))
    return () => { if (unsubscribe) unsubscribe() }
  }, [])
  useEffect(() => {
    if (data?.chapter) {
      localStorage.setItem(LAST_KEY, JSON.stringify({ id: chapterId, title: data.chapter.title, type: data.chapter.type, chapter_num: data.chapter.chapter_num }))
      topRef.current?.scrollTo?.({ top: 0 })
    }
  }, [data, chapterId])

  // 从全局搜索 / 目录打开章节时带着 ?q=<词>（正文结果还会带 ?step=<锚点>）：
  // 正文到位后自动发起一次页内查找。没有 q 只有 step 时直接滚到锚点。
  useEffect(() => {
    if (!data?.chapter) return
    const seed = (searchParams.get('q') || '').trim()
    const step = (searchParams.get('step') || '').trim()
    if (!seed && !step) return
    const key = `${chapterId}:${seed}:${step}`
    if (seededFindRef.current === key) return
    seededFindRef.current = key
    if (seed) {
      runFind(seed, step)
      return
    }
    setCollapsedQuests({})
    requestAnimationFrame(() => {
      document.getElementById(step)?.scrollIntoView({ block: 'start' })
    })
  }, [data, chapterId, searchParams, runFind])

  const chapter = data?.chapter || null
  const type = questType(chapter?.type)
  const quests = data?.quests || []
  const totalSteps = useMemo(() => quests.reduce((sum, quest) => sum + (quest.steps?.length || 0), 0), [quests])
  const totalLines = useMemo(() => quests.reduce((sum, quest) => sum + (Number(quest.line_count) || 0), 0), [quests])
  const outline = useMemo(() => quests
    .filter(quest => !collapsedQuests[quest.id])
    .map(quest => ({ quest, steps: Array.isArray(quest.steps) ? quest.steps : [] })), [quests, collapsedQuests])

  const scrollToId = (targetId) => {
    const node = document.getElementById(targetId)
    if (node) node.scrollIntoView({ behavior: 'smooth', block: 'start' })
  }
  const scrollTop = () => topRef.current?.scrollTo?.({ top: 0, behavior: 'smooth' })
  const handleScroll = () => {
    if (rafRef.current) return
    rafRef.current = window.requestAnimationFrame(() => {
      rafRef.current = 0
      const box = topRef.current
      if (!box) return
      setShowTop(box.scrollTop > 480)
      let current = ''
      for (const node of box.querySelectorAll('[id^="quest-step-"]')) {
        if (node.getBoundingClientRect().top <= 140) current = node.id
        else break
      }
      setActiveStep(previous => (previous === current ? previous : current))
    })
  }

  const startSync = async () => {
    if (syncing) return
    setSyncing(true)
    try {
      const result = await window.electronAPI?.questSync?.()
      if (result?.success) { await load() }
      else setError(result?.error || '同步失败')
    } catch (e) { setError(e.message || '同步失败') }
    finally { setSyncing(false); setProgress(null) }
  }

  const copy = async (label, text) => {
    await copyText(text)
    setCopied(label)
    setTimeout(() => setCopied(''), 2000)
  }

  const askAi = () => {
    if (!chapter) return
    const prefill = buildQuestAiPrompt({ chapter, site: 'https://gi.yatta.moe' })
    launchAi?.({ prefill }, '/terminal')
    navigate('/terminal')
  }

  if (loading) {
    return (
      <div className="flex h-full items-center justify-center gap-2 text-sm text-surface-400">
        <Loader2 size={16} className="animate-spin" /> 正在读取章节…
      </div>
    )
  }

  if (error) {
    return (
      <div className="mx-auto max-w-3xl px-6 py-16">
        <div className="flex items-center gap-2 rounded-xl border border-rose-400/20 bg-rose-500/5 px-4 py-3 text-sm text-rose-200">
          <AlertTriangle size={16} /> {error}
        </div>
        <button type="button" onClick={() => navigate('/quests')} className="mt-4 text-xs text-surface-400 hover:text-surface-200">← 返回旅记</button>
      </div>
    )
  }

  if (!data?.installed) {
    return (
      <div className="mx-auto max-w-3xl px-6 py-16">
        <div className="rounded-2xl border border-white/10 bg-surface-900/60 p-8 text-center">
          <Database size={30} className="mx-auto text-surface-500" />
          <h1 className="mt-3 text-lg text-surface-100">旅记正文库尚未装载</h1>
          <p className="mx-auto mt-2 max-w-lg text-sm leading-6 text-surface-400">
            目录与章节信息保存在基准库；任务原文体量巨大，单独存放在可选的 quest.db 中。
            {devMode ? '开发者模式可在旅记目录页点击「同步缺失」抓取尚未同步的章节。' : '请让开发者同步正文后再阅读。'}
          </p>
          <div className="mt-5 flex items-center justify-center gap-2">
            <button type="button" onClick={() => navigate('/quests')} className="rounded-lg border border-white/10 bg-surface-800/60 px-4 py-1.5 text-xs text-surface-200 hover:bg-surface-700/60">返回旅记目录</button>
            {devMode && (
              <button type="button" onClick={startSync} disabled={syncing} title="从 gi.yatta.moe 同步缺失章节" className="inline-flex items-center gap-1.5 rounded-lg border border-sky-400/30 bg-sky-500/10 px-4 py-1.5 text-xs text-sky-100 hover:bg-sky-500/20 disabled:opacity-50">
                {syncing ? <Loader2 size={13} className="animate-spin" /> : <RefreshCw size={13} />}{syncing ? `同步中 ${progress ? `${progress.done}/${progress.total}` : ''}` : '同步缺失'}
              </button>
            )}
          </div>
        </div>
      </div>
    )
  }

  if (!chapter) {
    return (
      <div className="mx-auto max-w-3xl px-6 py-16">
        <div className="rounded-2xl border border-white/10 bg-surface-900/60 p-8 text-center">
          <BookOpenText size={30} className="mx-auto text-surface-500" />
          <h1 className="mt-3 text-lg text-surface-100">本章正文尚未同步</h1>
          <p className="mt-2 text-sm text-surface-400">章节已收录在目录中，但正文不在当前 quest.db。开发者可在旅记目录页同步缺失章节。</p>
          <div className="mt-5 flex items-center justify-center gap-2">
            <button type="button" onClick={() => navigate('/quests')} className="rounded-lg border border-white/10 bg-surface-800/60 px-4 py-1.5 text-xs text-surface-200 hover:bg-surface-700/60">返回旅记目录</button>
            {devMode && (
              <button type="button" onClick={startSync} disabled={syncing} title="从 gi.yatta.moe 同步缺失章节" className="inline-flex items-center gap-1.5 rounded-lg border border-sky-400/30 bg-sky-500/10 px-4 py-1.5 text-xs text-sky-100 hover:bg-sky-500/20 disabled:opacity-50">
                {syncing ? <Loader2 size={13} className="animate-spin" /> : <RefreshCw size={13} />}{syncing ? `同步中 ${progress ? `${progress.done}/${progress.total}` : ''}` : '同步缺失'}
              </button>
            )}
          </div>
        </div>
      </div>
    )
  }

  return (
    <div ref={topRef} onScroll={handleScroll} className="h-full overflow-y-auto" data-quest-detail>
      <div className="mx-auto max-w-5xl px-5 py-5 pb-24 xl:max-w-[1220px] xl:grid xl:grid-cols-[minmax(0,1fr)_252px] xl:items-start xl:gap-5">
        <div className="min-w-0">
        <div className="mb-3 flex items-center gap-2 text-xs text-surface-500">
          <button type="button" onClick={() => navigate('/quests')} className="inline-flex items-center gap-1 rounded-md px-1.5 py-1 hover:bg-white/5 hover:text-surface-200">
            <ArrowLeft size={13} /> 旅记
          </button>
          <ChevronRight size={12} />
          <span className={type.tone.split(' ')[0]}>{type.label}</span>
          {chapter.chapter_num && <><ChevronRight size={12} /><span>{chapter.chapter_num}</span></>}
        </div>

        <header className="rounded-2xl border border-white/10 bg-gradient-to-br from-surface-900/95 to-surface-800/60 p-5 shadow-xl">
          <div className="flex flex-wrap items-start gap-4">
            <div className="flex h-14 w-14 items-center justify-center overflow-hidden rounded-2xl border border-white/10 bg-surface-800/70">
              <QuestIcon icon={chapter.icon} className="h-12 w-12 object-contain" fallbackSize={24} />
            </div>
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2 text-[11px]">
                <span className={`rounded-full border px-2 py-0.5 ${type.tone}`}>{type.label}</span>
                {chapter.chapter_num && <span className="text-surface-400">{chapter.chapter_num}</span>}
                {chapter.route && <span className="text-surface-600">{chapter.route}</span>}
              </div>
              <h1 className="mt-1.5 text-2xl font-semibold tracking-wide text-surface-50">{chapter.title}</h1>
              <div className="mt-2 flex flex-wrap items-center gap-3 text-xs text-surface-400">
                <span>{quests.length} 个任务</span>
                <span>{totalSteps} 步</span>
                <span>{formatNumber(totalLines)} 条台词</span>
                {chapter.char_count > 0 && <span>{formatNumber(chapter.char_count)} 字</span>}
              </div>
            </div>
          </div>
          <div className="mt-4 flex flex-wrap items-center gap-2">
            <button type="button" onClick={askAi} className="inline-flex items-center gap-1.5 rounded-lg border border-amber-400/30 bg-amber-500/10 px-3 py-1.5 text-xs text-amber-100 hover:bg-amber-500/20">
              <Sparkles size={13} /> 问 AI
            </button>
            <button type="button" onClick={() => copy('引用', buildQuestCitation({ chapter, site: 'https://gi.yatta.moe' }))} className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 bg-surface-800/60 px-3 py-1.5 text-xs text-surface-300 hover:text-surface-100">
              <Copy size={13} /> {copied === '引用' ? '已复制' : '复制引用'}
            </button>
            <button
              type="button"
              onClick={() => { window.electronAPI?.openExternal?.(questArchiveUrl('https://gi.yatta.moe', chapter.id)) }}
              className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 bg-surface-800/60 px-3 py-1.5 text-xs text-surface-300 hover:text-surface-100"
            >
              <ExternalLink size={13} /> 查看原站
            </button>
            <span className="ml-auto text-[11px] text-surface-600">来源：gi.yatta.moe</span>
          </div>

          {/* 页内查找：定位并标记正文（对话、旁白、说话人都能搜） */}
          <div
            data-quest-findbar
            className="mt-3 flex items-center gap-2 rounded-xl border border-white/10 bg-surface-900/50 px-2.5 py-1.5 transition-colors focus-within:border-amber-400/35 focus-within:bg-surface-900/70"
          >
            <Search size={13} className="shrink-0 text-surface-500" />
            <input
              ref={findInputRef}
              value={findText}
              onChange={event => setFindText(event.target.value)}
              onKeyDown={event => {
                if (event.key === 'Enter') { event.preventDefault(); runFind(findText) }
                else if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); runFind('') }
              }}
              aria-label="在本文中搜索"
              placeholder="在本文中搜索对话、旁白或说话人…"
              spellCheck={false}
              autoComplete="off"
              data-plain-input
              className="min-w-0 flex-1 bg-transparent text-[13px] text-surface-100 placeholder:text-surface-500"
            />
            {findText && (
              <button
                type="button"
                aria-label="清除本文搜索"
                title="清除搜索"
                onClick={() => { runFind(''); findInputRef.current?.focus() }}
                className="shrink-0 rounded p-0.5 text-surface-500 transition hover:bg-white/10 hover:text-surface-100"
              >
                <X size={12} />
              </button>
            )}
            <button
              type="button"
              onClick={() => runFind(findText)}
              disabled={!findText.trim()}
              className="shrink-0 rounded-md border border-amber-400/30 bg-amber-500/10 px-2 py-0.5 text-[11px] text-amber-100 transition hover:bg-amber-500/20 disabled:cursor-not-allowed disabled:opacity-40"
            >
              定位
            </button>
            <span data-search-highlight-ignore className={`hidden shrink-0 text-[10px] sm:inline ${findActive ? 'text-amber-200/80' : 'text-surface-600'}`}>
              {findActive ? `已标记「${findActive}」` : '回车定位 · 命中处标黄'}
            </span>
          </div>
        </header>

        {quests.length === 0 ? (
          <div className="mt-6 rounded-xl border border-white/10 bg-surface-900/50 px-4 py-10 text-center text-sm text-surface-500">
            这个章节没有可阅读的任务正文。
          </div>
        ) : (
          <div className="mt-5 space-y-4">
            {quests.map(quest => (
              <QuestBlock
                key={quest.id}
                quest={quest}
                site="https://gi.yatta.moe"
                collapsed={!!collapsedQuests[quest.id]}
                onToggle={() => setCollapsedQuests(previous => ({ ...previous, [quest.id]: !previous[quest.id] }))}
              />
            ))}
          </div>
        )}

        <div className="mt-6 flex items-center justify-center gap-1.5 text-[11px] text-surface-600">
          <CornerDownRight size={12} /> 原文来自 gi.yatta.moe 任务档案，仅供本地考据与 AI 检索。
        </div>
        </div>

        <aside data-quest-aside className="sticky top-4 hidden max-h-[calc(100dvh-2rem)] flex-col overflow-hidden rounded-xl border border-white/10 bg-surface-900/60 shadow-lg xl:flex">
          <div className="flex items-center gap-1.5 border-b border-white/5 px-3 py-2 text-[11px] text-surface-400">
            <ListTree size={12} className="text-amber-200/70" />
            <span>步骤目录</span>
            <span className="ml-auto text-[10px] tabular-nums text-surface-600">{totalSteps} 步</span>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto px-2 py-2">
            {outline.length === 0 ? (
              <p className="px-2 py-8 text-center text-[11px] leading-5 text-surface-500">展开任务后<br />可在这里快速跳转步骤</p>
            ) : outline.map(({ quest: item, steps }) => (
              <div key={item.id} className="mb-2 last:mb-0">
                <button
                  type="button"
                  onClick={() => scrollToId(`quest-block-${item.id}`)}
                  className="flex w-full items-center gap-1 rounded-md px-1.5 py-1 text-left text-[11px] text-surface-300 transition hover:bg-white/5 hover:text-surface-100"
                >
                  <ChevronRight size={10} className="shrink-0 text-surface-600" />
                  <span className="truncate">{item.title || '未命名任务'}</span>
                </button>
                {steps.map((step, index) => {
                  const anchor = `quest-step-${item.id}-${index}`
                  const active = activeStep === anchor
                  return (
                    <button
                      key={step.step_key || index}
                      type="button"
                      onClick={() => scrollToId(anchor)}
                      className={`flex w-full items-center gap-1.5 rounded-md py-1 pl-4 pr-1.5 text-left text-[11px] transition ${active ? 'bg-amber-500/10 text-amber-100' : 'text-surface-400 hover:bg-white/5 hover:text-surface-200'}`}
                    >
                      <span className={`w-3 shrink-0 text-right tabular-nums ${active ? 'text-amber-300' : 'text-surface-600'}`}>{index + 1}</span>
                      <span className="truncate">{cleanQuestText(step.title) || `第 ${index + 1} 步`}</span>
                    </button>
                  )
                })}
              </div>
            ))}
          </div>
          <div className="border-t border-white/5 px-2 py-2">
            <button
              type="button"
              onClick={scrollTop}
              className="flex w-full items-center justify-center gap-1.5 rounded-md border border-white/10 bg-surface-800/60 py-1 text-[11px] text-surface-400 transition hover:text-surface-100"
            >
              <ArrowUp size={11} /> 回到顶部
            </button>
          </div>
        </aside>
      </div>

      <button
        type="button"
        onClick={scrollTop}
        aria-label="回到顶部"
        data-quest-backtop
        className={`fixed bottom-5 right-5 z-30 flex h-9 w-9 items-center justify-center rounded-full border border-white/15 bg-surface-800/90 text-surface-200 shadow-lg backdrop-blur transition xl:hidden ${showTop ? 'opacity-100' : 'pointer-events-none opacity-0'}`}
      >
        <ArrowUp size={16} />
      </button>
    </div>
  )
}
