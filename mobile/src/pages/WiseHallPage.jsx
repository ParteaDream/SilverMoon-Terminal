import { useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useData, useQuery } from '../lib/DataProvider'
import { Empty, Loading, PageHeader, SearchField, Segmented, Sheet } from '../components/ui'
import MarkdownView from '../components/MarkdownView'
import { parseJson } from '../lib/format'
import { LORE_DOSSIERS } from '@shared/utils/loreData.mjs'
import { LORE_CATEGORY_META } from '@shared/utils/loreIndex.mjs'

const MODULES = [
  { key: 'library', label: '北陆图书馆' },
  { key: 'history', label: '日月全事' },
  { key: 'lore', label: '认知层' },
]

const LORE_CATEGORY = Object.fromEntries(LORE_CATEGORY_META.map(item => [item.key, item]))
const CONFIDENCE = {
  stated: { label: '原文直述', tone: '#8ee6b0' },
  implied: { label: '原文暗示', tone: '#9ed8ff' },
  inference: { label: '合理推断', tone: '#ffd479' },
  disputed: { label: '存在争议', tone: '#ff9d9d' },
  draft: { label: '待复核', tone: '#b8b8c8' },
}

function Reader({ entry, onClose }) {
  return (
    <Sheet open={Boolean(entry)} onClose={onClose} tall title={entry?.title || '阅读'}>
      {entry ? (
        <article className="reader-body">
          {entry.subtitle ? <p className="reader-subtitle">{entry.subtitle}</p> : null}
          <MarkdownView content={entry.content || entry.summary || '（暂无正文）'} />
        </article>
      ) : null}
    </Sheet>
  )
}

function LibraryModule() {
  const [q, setQ] = useState('')
  const [root, setRoot] = useState('')
  const [entry, setEntry] = useState(null)
  const { data } = useQuery('SELECT entry_key,parent_key,level,title,subtitle,path,content,summary FROM northland_entries ORDER BY sort_order, entry_key', [])
  const entries = data || []

  const roots = useMemo(() => entries.filter(item => Number(item.level) === 1), [entries])
  const children = useMemo(() => {
    const map = new Map()
    for (const item of entries) {
      if (!item.parent_key) continue
      if (!map.has(item.parent_key)) map.set(item.parent_key, [])
      map.get(item.parent_key).push(item)
    }
    return map
  }, [entries])

  const filtered = useMemo(() => {
    const term = q.trim().toLowerCase()
    if (!term) return null
    return entries.filter(item => `${item.title} ${item.subtitle || ''} ${item.path} ${item.summary || ''}`.toLowerCase().includes(term)).slice(0, 80)
  }, [entries, q])

  return (
    <>
      <SearchField value={q} onChange={setQ} placeholder="搜索北陆图书馆条目" />
      {filtered ? (
        <div className="stack-sm mt-3">
          {filtered.map(item => (
            <button key={item.entry_key} type="button" className="library-row glass" onClick={() => setEntry(item)}>
              <span className="library-level">L{item.level}</span>
              <div><strong>{item.title}</strong><p className="muted tiny clamp-1">{item.path}</p></div>
              <span className="chevron">›</span>
            </button>
          ))}
          {!filtered.length ? <Empty title="没有找到条目" /> : null}
        </div>
      ) : (
        <>
          <div className="library-roots mt-3">
            {roots.map(item => (
              <button key={item.entry_key} type="button" className={`library-root glass ${root === item.entry_key ? 'active' : ''}`} onClick={() => setRoot(root === item.entry_key ? '' : item.entry_key)}>
                <div className="row-between"><strong>{item.title}</strong><span className="muted tiny">{(children.get(item.entry_key) || []).length} 条</span></div>
                {item.subtitle ? <span className="muted small">{item.subtitle}</span> : null}
              </button>
            ))}
          </div>
          {root ? (
            <section className="mt-4">
              <h2 className="section-title">{root} · 条目</h2>
              <div className="stack-sm">
                {(children.get(root) || []).map(item => (
                  <button key={item.entry_key} type="button" className="library-row glass" onClick={() => setEntry(item)}>
                    <span className="library-level">L{item.level}</span>
                    <div><strong>{item.title}</strong>{item.subtitle ? <p className="muted tiny clamp-1">{item.subtitle}</p> : null}</div>
                    <span className="chevron">›</span>
                  </button>
                ))}
                {(children.get(root) || []).length === 0 ? <p className="muted small">这一卷暂时没有拆分条目。</p> : null}
              </div>
            </section>
          ) : null}
        </>
      )}
      <Reader entry={entry} onClose={() => setEntry(null)} />
    </>
  )
}

function HistoryModule() {
  const { data: pages } = useQuery('SELECT page_key,module,kind,title,subtitle,nation,icon,summary FROM wisehall_pages ORDER BY order_index, page_key', [])
  const [pageKey, setPageKey] = useState('')
  const [entry, setEntry] = useState(null)
  const active = pages?.find(page => page.page_key === pageKey) || pages?.[0]
  const sections = useQuery('SELECT * FROM wisehall_sections WHERE page_key = ? ORDER BY sort_order, section_key', [active?.page_key], { enabled: Boolean(active?.page_key) })
  const timeline = useQuery('SELECT * FROM wisehall_timeline ORDER BY row_index, col_start', [], { enabled: !active || active.page_key === 'teyvathis' })

  const groupedSections = useMemo(() => {
    const map = new Map()
    for (const section of sections.data || []) {
      const key = section.parent_key || '__root__'
      if (!map.has(key)) map.set(key, [])
      map.get(key).push(section)
    }
    return map
  }, [sections.data])

  const timelineGroups = useMemo(() => {
    const map = new Map()
    for (const cell of timeline.data || []) {
      if (!map.has(cell.period)) map.set(cell.period, [])
      map.get(cell.period).push(cell)
    }
    return [...map.entries()]
  }, [timeline.data])

  return (
    <>
      <div className="chip-row">
        {(pages || []).map(page => (
          <button key={page.page_key} type="button" className={`chip ${active?.page_key === page.page_key ? 'active' : ''}`} onClick={() => setPageKey(page.page_key)}>
            {page.icon} {page.title}
          </button>
        ))}
      </div>
      {active ? (
        <div className="glass card mt-3">
          <span className="hero-eyebrow">{active.module === 'nations' ? active.nation : '日月全事'}</span>
          <h2>{active.title}</h2>
          {active.summary ? <p className="muted small mt-2">{active.summary}</p> : null}
        </div>
      ) : null}
      {active?.page_key === 'teyvathis' ? (
        <section>
          <h2 className="section-title">时间线</h2>
          <div className="timeline-groups">
            {timelineGroups.map(([period, cells]) => (
              <div key={period} className="timeline-group glass">
                <span className="timeline-period">{period}</span>
                {cells.map(cell => {
                  const items = parseJson(cell.items_json, [])
                  return (
                    <div key={cell.id} className="timeline-cell">
                      {cell.subperiod ? <span className="timeline-sub">{cell.subperiod}</span> : null}
                      {cell.heading ? <strong>{cell.heading}</strong> : null}
                      {Array.isArray(items) && items.length ? (
                        <ul>{items.map((item, index) => <li key={index}>{typeof item === 'string' ? item : item.text}</li>)}</ul>
                      ) : null}
                    </div>
                  )
                })}
              </div>
            ))}
          </div>
        </section>
      ) : null}
      <div className="stack-sm mt-3">
        {(sections.data || []).map(section => (
          <button key={section.section_key} type="button" className="library-row glass" onClick={() => setEntry(section)}>
            <span className="library-level">§</span>
            <div><strong>{section.title || '小节'}</strong><p className="muted tiny clamp-1">{section.summary || ''}</p></div>
            <span className="chevron">›</span>
          </button>
        ))}
        {active && !sections.loading && !(sections.data || []).length ? <Empty title="这一章还没有拆出小节" /> : null}
      </div>
      <Reader entry={entry} onClose={() => setEntry(null)} />
      {groupedSections.size ? null : null}
    </>
  )
}

function LoreModule() {
  const [category, setCategory] = useState('')
  const [q, setQ] = useState('')
  const [entry, setEntry] = useState(null)

  const list = useMemo(() => {
    const term = q.trim().toLowerCase()
    return LORE_DOSSIERS.filter(item => {
      if (category && item.category !== category) return false
      if (!term) return true
      return `${item.title} ${(item.aliases || []).join(' ')} ${item.summary || ''} ${(item.keywords || []).join(' ')}`.toLowerCase().includes(term)
    })
  }, [category, q])

  return (
    <>
      <SearchField value={q} onChange={setQ} placeholder="搜索世界观主张" />
      <div className="chip-row mt-3">
        <button type="button" className={`chip ${category === '' ? 'active' : ''}`} onClick={() => setCategory('')}>全部</button>
        {LORE_CATEGORY_META.map(item => (
          <button key={item.key} type="button" className={`chip ${category === item.key ? 'active' : ''}`} onClick={() => setCategory(item.key)}>{item.label}</button>
        ))}
      </div>
      <p className="muted tiny mt-2">每条主张都附原文与来源，按置信度标注，不等于官方设定。</p>
      <div className="stack-sm mt-3">
        {list.map(item => {
          const meta = LORE_CATEGORY[item.category] || { label: item.category }
          const confidence = CONFIDENCE[item.status] || CONFIDENCE.draft
          return (
            <button key={item.id} type="button" className="lore-row glass" onClick={() => setEntry(item)}>
              <div className="row-between">
                <span className="badge" style={{ color: confidence.tone, borderColor: `${confidence.tone}55` }}>{confidence.label}</span>
                <span className="muted tiny">{meta.label}</span>
              </div>
              <strong>{item.title}</strong>
              <p className="muted small clamp-2">{item.summary}</p>
              <span className="muted tiny">{(item.claims || []).length} 条主张</span>
            </button>
          )
        })}
        {!list.length ? <Empty title="没有找到相关条目" /> : null}
      </div>
      <Sheet open={Boolean(entry)} onClose={() => setEntry(null)} tall title={entry?.title || '认知层'}>
        {entry ? (
          <article className="reader-body">
            <p className="reader-subtitle">{LORE_CATEGORY[entry.category]?.label} · {entry.status}</p>
            <p>{entry.summary}</p>
            {(entry.claims || []).map((claim, index) => (
              <div key={claim.id || index} className="claim glass">
                <div className="row-between"><strong>主张 {index + 1}</strong><span className="badge" style={{ color: (CONFIDENCE[claim.confidence] || CONFIDENCE.draft).tone }}>{(CONFIDENCE[claim.confidence] || CONFIDENCE.draft).label}</span></div>
                <p className="mt-2">{claim.text}</p>
                {claim.quote ? <blockquote>{claim.quote}</blockquote> : null}
                {claim.source ? (
                  <p className="muted tiny">
                    {claim.source.chapterTitle || claim.source.questTitle || claim.source.kind}
                    {claim.source.stepTitle ? ` · ${claim.source.stepTitle}` : ''}
                  </p>
                ) : null}
              </div>
            ))}
          </article>
        ) : null}
      </Sheet>
    </>
  )
}

export default function WiseHallPage() {
  const navigate = useNavigate()
  const { ready } = useData()
  const [module, setModule] = useState('library')
  if (!ready) return <Loading progress={0.7} />

  return (
    <div className="screen wisehall-screen">
      <PageHeader title="智慧宫" subtitle="Wise Hall" back onBack={() => navigate(-1)} />
      <div className="wisehall-banner glass">
        <span className="wisehall-star">✦</span>
        <div><h1>智慧宫</h1><p className="muted small">北陆图书馆 · 日月全事 · 认知层</p></div>
      </div>
      <div className="mt-3">
        <Segmented value={module} onChange={setModule} options={MODULES.map(item => ({ key: item.key, label: item.label }))} />
      </div>
      <div className="mt-4">
        {module === 'library' ? <LibraryModule /> : null}
        {module === 'history' ? <HistoryModule /> : null}
        {module === 'lore' ? <LoreModule /> : null}
      </div>
    </div>
  )
}
