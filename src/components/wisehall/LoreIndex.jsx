import { useMemo, useState } from 'react'
import {
  AlertTriangle,
  ArrowLeft,
  Brain,
  ChevronRight,
  CircleHelp,
  FileText,
  Quote,
  Search,
  Sparkles,
  X,
} from 'lucide-react'
import {
  LORE_CATEGORY_META,
  LORE_CONFIDENCE_META,
  LORE_STATUS_META,
  categoryLabel,
  confidenceLabel,
  describeLoreSource,
  loreSourceKind,
  sortLoreDossiers,
} from '../../utils/loreIndex.mjs'
import {
  LORE_DATA,
  LORE_DOSSIERS,
  LORE_STATS,
  getLoreDossier,
  searchLore,
} from '../../utils/loreData.mjs'

const CONFIDENCE_TONE = {
  stated: 'border-emerald-400/30 bg-emerald-400/10 text-emerald-200',
  corroborated: 'border-sky-400/30 bg-sky-400/10 text-sky-200',
  inferred: 'border-amber-400/30 bg-amber-400/10 text-amber-200',
  speculative: 'border-violet-400/30 bg-violet-400/10 text-violet-200',
  contested: 'border-rose-400/30 bg-rose-400/10 text-rose-200',
}

const STATUS_TONE = {
  reviewed: 'border-emerald-400/25 bg-emerald-400/5 text-emerald-300/90',
  draft: 'border-amber-400/25 bg-amber-400/5 text-amber-300/90',
}

const SOURCE_TABS = [
  { key: '', label: '全部来源' },
  { key: 'quest', label: '旅记' },
  { key: 'wisehall', label: '日月全事' },
]

function dossierHasSource(dossier, kind) {
  return (dossier.claims || []).some(claim => loreSourceKind(claim.source) === kind)
}

function ClaimSource({ claim }) {
  const source = describeLoreSource(claim.source)
  if (source.kind === 'quest') {
    return (
      <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-[9.5px] text-surface-500">
        <span className="rounded border border-amber-400/20 bg-amber-400/5 px-1 py-0.5 text-[9px] text-amber-200/80">旅记</span>
        <span>{source.chapterTitle}</span>
        <span className="text-surface-700">·</span>
        <span>{source.questTitle}</span>
        <span className="text-surface-700">·</span>
        <span>{source.stepTitle}</span>
        {source.speaker ? <span className="text-surface-400">说话人：{source.speaker}</span> : null}
        <span className="rounded bg-surface-950/80 px-1 py-0.5 font-mono text-[9px] text-surface-600">{source.key}</span>
      </div>
    )
  }
  return (
    <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-[9.5px] text-surface-500">
      <span className="rounded border border-sky-400/20 bg-sky-400/5 px-1 py-0.5 text-[9px] text-sky-200/80">日月全事</span>
      <span>{source.pageTitle}</span>
      <span className="text-surface-700">·</span>
      <span>{source.sectionTitle}</span>
      <span className="rounded bg-surface-950/80 px-1 py-0.5 font-mono text-[9px] text-surface-600">{source.key}</span>
    </div>
  )
}

function ConfidenceBadge({ value }) {
  const meta = LORE_CONFIDENCE_META[value]
  return (
    <span className={`inline-flex shrink-0 items-center rounded border px-1.5 py-0.5 text-[9.5px] font-medium ${CONFIDENCE_TONE[value] || 'border-surface-700 bg-surface-900 text-surface-300'}`}>
      {meta?.label || value}
    </span>
  )
}

function StatusBadge({ value }) {
  return (
    <span className={`inline-flex items-center rounded border px-1.5 py-0.5 text-[9.5px] ${STATUS_TONE[value] || 'border-surface-700 bg-surface-900 text-surface-300'}`}>
      {LORE_STATUS_META[value]?.label || value}
    </span>
  )
}

function ConfidenceSummary({ claims }) {
  const counts = {}
  for (const claim of claims || []) counts[claim.confidence] = (counts[claim.confidence] || 0) + 1
  return (
    <span className="flex flex-wrap items-center gap-1">
      {Object.entries(counts).map(([key, count]) => (
        <span key={key} className={`inline-flex items-center gap-0.5 rounded px-1 py-0.5 text-[9px] ${CONFIDENCE_TONE[key] || 'text-surface-400'}`}>
          {LORE_CONFIDENCE_META[key]?.short || key} {count}
        </span>
      ))}
    </span>
  )
}

function StatChip({ label, value, hint }) {
  return (
    <div className="rounded-lg border border-surface-800/70 bg-surface-900/50 px-3 py-2" title={hint}>
      <div className="text-[15px] font-semibold tabular-nums text-surface-100">{value}</div>
      <div className="mt-0.5 text-[9.5px] uppercase tracking-[0.12em] text-surface-500">{label}</div>
    </div>
  )
}

function DossierCard({ dossier, onOpen }) {
  return (
    <button
      type="button"
      data-lore-id={dossier.id}
      onClick={() => onOpen(dossier.id)}
      className="group flex h-full flex-col rounded-xl border border-surface-800/70 bg-surface-900/40 p-3.5 text-left transition-colors hover:border-amber-500/40 hover:bg-surface-900/70"
    >
      <div className="flex items-start gap-2">
        <span className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-surface-950/70 text-amber-200/80">
          <FileText size={13} />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block break-words text-[12.5px] font-medium leading-snug text-surface-100 group-hover:text-amber-100" title={dossier.title}>{dossier.title}</span>
          <span className="mt-0.5 flex flex-wrap items-center gap-1">
            <span className="text-[9.5px] text-surface-500">{categoryLabel(dossier.category)}</span>
            <StatusBadge value={dossier.status} />
            <span className="text-[9.5px] text-surface-500">{(dossier.claims || []).length} 条主张</span>
            {dossierHasSource(dossier, 'quest') ? <span className="rounded border border-amber-400/20 bg-amber-400/5 px-1 py-0.5 text-[9px] text-amber-200/80">旅记</span> : null}
            {!dossierHasSource(dossier, 'quest') && dossierHasSource(dossier, 'wisehall') ? <span className="rounded border border-sky-400/20 bg-sky-400/5 px-1 py-0.5 text-[9px] text-sky-200/80">日月</span> : null}
          </span>
        </span>
        <ChevronRight size={13} className="mt-1 shrink-0 text-surface-600 group-hover:text-amber-200/70" />
      </div>
      <p className="mt-2 line-clamp-3 text-[11px] leading-relaxed text-surface-400">{dossier.summary}</p>
      <div className="mt-auto pt-2">
        <ConfidenceSummary claims={dossier.claims} />
      </div>
    </button>
  )
}

function DossierDetail({ dossier, onBack, onOpenRelated, onAskAi }) {
  if (!dossier) return null
  return (
    <div className="h-full overflow-y-auto">
      <div className="mx-auto max-w-[920px] px-5 pb-16 pt-5">
        <div className="flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={onBack}
            className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] text-surface-400 transition-colors hover:bg-surface-800/60 hover:text-surface-100"
          >
            <ArrowLeft size={12} /> 返回认知层
          </button>
          <button
            type="button"
            onClick={() => onAskAi?.(dossier)}
            className="inline-flex items-center gap-1 rounded-md border border-amber-500/30 bg-amber-500/10 px-2.5 py-1 text-[10.5px] text-amber-100 transition-colors hover:border-amber-400/50 hover:bg-amber-500/15"
          >
            <Sparkles size={11} /> 让 AI 基于此条目分析
          </button>
        </div>

        <div className="mt-4">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="min-w-0 break-words text-[20px] font-semibold leading-snug tracking-tight text-surface-50">{dossier.title}</h1>
            <StatusBadge value={dossier.status} />
            <span className="rounded border border-surface-700/70 bg-surface-900/60 px-1.5 py-0.5 text-[9.5px] text-surface-400">
              {categoryLabel(dossier.category)}
            </span>
          </div>
          {dossier.aliases?.length ? (
            <p className="mt-1 text-[10.5px] text-surface-500">别名：{dossier.aliases.join(' / ')}</p>
          ) : null}
          <p className="mt-3 max-w-[760px] text-[12.5px] leading-relaxed text-surface-300">{dossier.summary}</p>
        </div>

        <div className="mt-4 flex items-start gap-2 rounded-lg border border-amber-500/20 bg-amber-500/5 px-3 py-2 text-[10.5px] leading-relaxed text-amber-100/80">
          <AlertTriangle size={13} className="mt-0.5 shrink-0 text-amber-300/80" />
          <span>这是「主张 + 原文引文 + 来源 + 置信度」的索引，不是官方设定集。旅记来源会标出说话人与 stepKey；角色台词不等于客观事实。引用时请保留置信度，关键结论回原文核对。</span>
        </div>

        <div className="mt-6 flex items-center justify-between gap-2">
          <h2 className="text-[12px] font-semibold uppercase tracking-[0.14em] text-surface-500">主张与证据</h2>
          <ConfidenceSummary claims={dossier.claims} />
        </div>

        <div className="mt-3 space-y-3">
          {(dossier.claims || []).map((claim, index) => (
            <article key={claim.id || index} className="rounded-xl border border-surface-800/70 bg-surface-900/40 p-3.5">
              <div className="flex items-start gap-2.5">
                <span className="mt-0.5 w-5 shrink-0 text-right text-[10px] tabular-nums text-surface-600">{index + 1}</span>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-start gap-2">
                    <ConfidenceBadge value={claim.confidence} />
                    <p className="min-w-0 flex-1 text-[12px] leading-relaxed text-surface-200">{claim.text}</p>
                  </div>

                  <div className="mt-2 rounded-lg border border-surface-800/80 bg-surface-950/60 px-2.5 py-2">
                    <div className="flex items-center gap-1 text-[9px] uppercase tracking-[0.12em] text-surface-600">
                      <Quote size={9} /> 原文引文
                    </div>
                    <p className="mt-1 max-h-40 overflow-y-auto whitespace-pre-wrap break-words font-mono text-[10.5px] leading-relaxed text-surface-400">
                      {claim.quote}
                    </p>
                  </div>

                  <ClaimSource claim={claim} />

                  {claim.note ? (
                    <p className="mt-1.5 text-[10.5px] leading-relaxed text-surface-500">备注：{claim.note}</p>
                  ) : null}
                </div>
              </div>
            </article>
          ))}
        </div>

        {dossier.openQuestions?.length ? (
          <section className="mt-6">
            <h2 className="flex items-center gap-1.5 text-[12px] font-semibold uppercase tracking-[0.14em] text-surface-500">
              <CircleHelp size={11} /> 尚未确定 / 需要继续核对
            </h2>
            <ul className="mt-2 space-y-1.5">
              {dossier.openQuestions.map((question, index) => (
                <li key={index} className="flex items-start gap-1.5 text-[11px] leading-relaxed text-surface-400">
                  <span className="mt-1.5 h-1 w-1 shrink-0 rounded-full bg-amber-400/60" />
                  {question}
                </li>
              ))}
            </ul>
          </section>
        ) : null}

        {dossier.related?.length ? (
          <section className="mt-6">
            <h2 className="text-[12px] font-semibold uppercase tracking-[0.14em] text-surface-500">相关条目</h2>
            <div className="mt-2 flex flex-wrap gap-1.5">
              {dossier.related.map(id => {
                const related = getLoreDossier(id)
                return (
                  <button
                    key={id}
                    type="button"
                    onClick={() => onOpenRelated(id)}
                    className="inline-flex items-center gap-1 rounded-full border border-surface-700/80 bg-surface-900/60 px-2.5 py-1 text-[10.5px] text-surface-300 transition-colors hover:border-amber-500/40 hover:text-amber-100"
                  >
                    {related?.title || id}
                    <ChevronRight size={10} />
                  </button>
                )
              })}
            </div>
          </section>
        ) : null}
      </div>
    </div>
  )
}

export default function LoreIndex({ onAskAi }) {
  const [query, setQuery] = useState('')
  const [category, setCategory] = useState('')
  const [sourceFilter, setSourceFilter] = useState('')
  const [activeId, setActiveId] = useState('')

  const activeDossier = activeId ? getLoreDossier(activeId) : null

  const results = useMemo(() => {
    const keyword = query.trim()
    if (keyword) {
      return searchLore(keyword, { limit: 40, category: category || undefined })
        .map(item => getLoreDossier(item.id))
        .filter(Boolean)
        .filter(item => !sourceFilter || dossierHasSource(item, sourceFilter))
    }
    const list = category ? LORE_DOSSIERS.filter(item => item.category === category) : LORE_DOSSIERS
    const filtered = sourceFilter ? list.filter(item => dossierHasSource(item, sourceFilter)) : list
    // 旅记在前，并按章节 / 任务 / 步骤排；日月全事保留数据里的手工顺序
    return sortLoreDossiers(filtered)
  }, [query, category, sourceFilter])

  const handleAskAi = dossier => {
    if (!dossier) return
    const prompt = [
      `请基于本地「世界观认知层」的条目《${dossier.title}》（id: ${dossier.id}）回答：`,
      '',
      '先调用 read_lore_dossier 读取这个条目的完整证据链，再解释其中最关键的三条结论。',
      '要求：引用时保留「原文直述 / 多源一致 / 合理推断 / 原文存疑 / 文本冲突」的区分；',
      '不要把存疑内容写成确定结论，也不要替文本在冲突说法中选边；关键结论请回到原文核对。',
    ].join('\n')
    onAskAi?.({ prefill: prompt })
  }

  if (activeDossier) {
    return (
      <DossierDetail
        dossier={activeDossier}
        onBack={() => setActiveId('')}
        onOpenRelated={id => setActiveId(id)}
        onAskAi={handleAskAi}
      />
    )
  }

  return (
    <div className="h-full overflow-y-auto">
      <div className="mx-auto max-w-[1100px] px-5 pb-16 pt-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <div className="flex items-center gap-2">
              <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-gradient-to-br from-violet-900/80 to-amber-600/80 text-amber-100">
                <Brain size={16} />
              </span>
              <div>
                <h1 className="text-[18px] font-semibold tracking-tight text-surface-50">认知层</h1>
                <p className="text-[9.5px] uppercase tracking-[0.16em] text-surface-500">Comprehension Layer</p>
              </div>
            </div>
            <p className="mt-3 max-w-[700px] text-[12px] leading-relaxed text-surface-400">
              把分散、琐碎、彼此矛盾的世界观文本，先整理成可核对的「主张 + 原文引文 + 来源 + 置信度」。
              它解决的是「组织难」，不是「信息获取」；读条目时请把它当索引，而不是官方设定集。
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <StatChip label="条目" value={LORE_STATS.dossiers} hint="已整理的 dossier 数量" />
            <StatChip label="主张" value={LORE_STATS.claims} hint="每条主张都绑定原文引文" />
            <StatChip label="旅记" value={LORE_STATS.bySource?.quest ?? 0} hint="来自任务一手台词的条目" />
            <StatChip label="已复核" value={LORE_STATS.reviewed} hint="经过人工/引文校验的条目" />
            <StatChip label="草稿" value={LORE_STATS.draft} hint="仍可能调整的条目" />
          </div>
        </div>

        <div className="mt-4 rounded-lg border border-surface-800/70 bg-surface-900/40 px-3 py-2 text-[10.5px] leading-relaxed text-surface-500">
          版本：{LORE_DATA.asOf}。当前 {LORE_STATS.claims} 条主张中，原文直述 {LORE_STATS.byConfidence.stated} 条、合理推断 {LORE_STATS.byConfidence.inferred} 条、
          原文存疑 {LORE_STATS.byConfidence.speculative} 条、文本冲突 {LORE_STATS.byConfidence.contested} 条。
        </div>

        <div className="mt-4 flex flex-wrap items-center gap-2">
          <div className="relative min-w-[220px] flex-1">
            <Search size={13} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-surface-500" />
            <input
              value={query}
              onChange={event => setQuery(event.target.value)}
              placeholder="搜条目、剧情、角色台词或问题，例如：风魔龙 / 钟离契约 / 三月女神"
              className="h-8 w-full rounded-lg border border-surface-700/80 bg-surface-950/70 pl-8 pr-8 text-[11.5px] text-surface-200 placeholder:text-surface-600 focus:border-amber-500/40 focus:outline-none"
            />
            {query ? (
              <button
                type="button"
                onClick={() => setQuery('')}
                className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-0.5 text-surface-500 hover:text-surface-200"
                aria-label="清除搜索"
              >
                <X size={12} />
              </button>
            ) : null}
          </div>
          <div className="flex flex-wrap items-center gap-1">
            <button
              type="button"
              onClick={() => setCategory('')}
              className={`rounded-full border px-2.5 py-1 text-[10.5px] transition-colors ${
                category ? 'border-surface-700/80 text-surface-400 hover:border-surface-600 hover:text-surface-200' : 'border-amber-500/40 bg-amber-500/10 text-amber-100'
              }`}
            >
              全部
            </button>
            {LORE_CATEGORY_META.map(item => (
              <button
                key={item.key}
                type="button"
                onClick={() => setCategory(prev => prev === item.key ? '' : item.key)}
                className={`rounded-full border px-2.5 py-1 text-[10.5px] transition-colors ${
                  category === item.key
                    ? 'border-amber-500/40 bg-amber-500/10 text-amber-100'
                    : 'border-surface-700/80 text-surface-400 hover:border-surface-600 hover:text-surface-200'
                }`}
              >
                {item.label}
              </button>
            ))}
          </div>
        </div>

        <div className="mt-2 flex flex-wrap items-center gap-1">
          <span className="mr-1 text-[9.5px] text-surface-600">来源</span>
          {SOURCE_TABS.map(item => (
            <button
              key={item.key || 'all'}
              type="button"
              onClick={() => setSourceFilter(item.key)}
              className={`rounded-full border px-2.5 py-1 text-[10.5px] transition-colors ${
                sourceFilter === item.key
                  ? 'border-amber-500/40 bg-amber-500/10 text-amber-100'
                  : 'border-surface-700/80 text-surface-400 hover:border-surface-600 hover:text-surface-200'
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>

        <div className="mt-3 flex items-center justify-between text-[10px] text-surface-500">
          <span>{query ? `「${query}」命中 ${results.length} 个条目` : `${results.length} 个条目`}</span>
          <span>置信度：{Object.values(LORE_CONFIDENCE_META).map(item => item.short).join(' / ')}</span>
        </div>

        {results.length ? (
          <div className="mt-3 grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
            {results.map(dossier => (
              <DossierCard key={dossier.id} dossier={dossier} onOpen={setActiveId} />
            ))}
          </div>
        ) : (
          <div className="mt-8 rounded-xl border border-dashed border-surface-700/70 bg-surface-900/30 px-5 py-10 text-center">
            <Search size={18} className="mx-auto text-surface-600" />
            <p className="mt-2 text-[12px] text-surface-400">没有命中条目。</p>
            <p className="mt-1 text-[10.5px] text-surface-600">换一个关键词，或直接问 AI；未覆盖的问题会回退到原文检索。</p>
          </div>
        )}

        <div className="mt-8 flex items-start gap-2 rounded-xl border border-surface-800/60 bg-surface-900/30 px-4 py-3 text-[10.5px] leading-relaxed text-surface-500">
          <CircleHelp size={13} className="mt-0.5 shrink-0 text-surface-600" />
          <span>
            认知层只覆盖已经整理过的主题；没被覆盖的问题不等于不存在。遇到冲突说法时，条目会并列呈现，不替文本选边。
            新增条目请用生成管线并经过引文校验，不要直接手写「确定结论」。
          </span>
        </div>
      </div>
    </div>
  )
}
