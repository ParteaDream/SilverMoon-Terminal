import { useEffect, useMemo, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { ChevronDown, ChevronUp, MessageCircle } from 'lucide-react'
import { Empty, Loading, PageHeader } from '../components/ui'
import { parseJson } from '../lib/format'

async function loadChapter(id) {
  const url = new URL(`data/quests/${id}.json.gz`, document.baseURI).href
  const response = await fetch(url)
  if (!response.ok) throw new Error(`章节载入失败 (${response.status})`)
  const buffer = new Uint8Array(await response.arrayBuffer())
  // Vite / iOS may already decode Content-Encoding: gzip; only inflate real gzip bytes.
  if (buffer[0] === 0x1f && buffer[1] === 0x8b) {
    if (typeof DecompressionStream === 'undefined') throw new Error('当前系统不支持解压任务文本')
    const stream = new Blob([buffer]).stream().pipeThrough(new DecompressionStream('gzip'))
    return new Response(stream).json()
  }
  return JSON.parse(new TextDecoder().decode(buffer))
}

export default function QuestDetailPage() {
  const { id } = useParams()
  const navigate = useNavigate()
  const [chapter, setChapter] = useState(null)
  const [error, setError] = useState('')
  const [openQuest, setOpenQuest] = useState(0)
  const [openStep, setOpenStep] = useState(null)

  useEffect(() => {
    let alive = true
    setChapter(null)
    setError('')
    loadChapter(id)
      .then(data => { if (alive) setChapter(data) })
      .catch(err => { if (alive) setError(err.message) })
    return () => { alive = false }
  }, [id])

  const quests = chapter?.quests || []
  const totals = useMemo(() => ({
    steps: quests.reduce((sum, quest) => sum + (quest.steps?.length || 0), 0),
    lines: quests.reduce((sum, quest) => sum + (quest.line_count || 0), 0),
    chars: quests.reduce((sum, quest) => sum + (quest.char_count || 0), 0),
  }), [quests])

  if (error) return <><PageHeader title="旅记" subtitle="Quest" back onBack={() => navigate(-1)} /><Empty title="章节载入失败" hint={error} /></>
  if (!chapter) return <Loading label="正在展开旅途记录…" />

  const info = chapter.chapter || {}
  return (
    <div className="screen">
      <PageHeader title={info.title || '旅记'} subtitle={info.chapter_num || 'Quest Archive'} back onBack={() => navigate(-1)} />
      <section className="quest-hero glass">
        <span className="hero-eyebrow">Chapter</span>
        <h1>{info.title}</h1>
        <p className="muted small">{info.chapter_num}</p>
        <div className="row wrap mt-3">
          <span className="badge">{quests.length} 任务</span>
          <span className="badge">{totals.steps} 步骤</span>
          <span className="badge gold">{totals.lines} 句对话</span>
        </div>
      </section>

      <div className="stack-sm mt-3">
        {quests.map((quest, index) => {
          const open = openQuest === index
          return (
            <div key={quest.id || index} className="quest-card glass">
              <button type="button" className="quest-head" onClick={() => setOpenQuest(open ? -1 : index)}>
                <span className="quest-no">{String(index + 1).padStart(2, '0')}</span>
                <span className="grow">
                  <strong>{String(quest.title || '').replace(/\$UNRELEASED/g, '')}</strong>
                  <small>{quest.steps?.length || 0} 步骤 · {quest.line_count || 0} 句</small>
                </span>
                {open ? <ChevronUp size={17} className="muted" /> : <ChevronDown size={17} className="muted" />}
              </button>
              {open ? (
                <div className="quest-body">
                  {quest.description ? <p className="quest-desc">{String(quest.description).replace(/\$UNRELEASED/g, '')}</p> : null}
                  {(quest.steps || []).map((step, stepIndex) => {
                    const key = `${quest.id}-${stepIndex}`
                    const stepOpen = openStep === key
                    const lines = parseJson(step.lines_json, [])
                    return (
                      <div key={key} className="step-card">
                        <button type="button" className="step-head" onClick={() => setOpenStep(stepOpen ? null : key)}>
                          <span className="step-dot" />
                          <span className="grow">{String(step.title || '').replace(/\$UNRELEASED/g, '') || `步骤 ${stepIndex + 1}`}</span>
                          {lines.length ? <span className="step-count">{lines.length} 句</span> : null}
                          {stepOpen ? <ChevronUp size={15} className="muted" /> : <ChevronDown size={15} className="muted" />}
                        </button>
                        {stepOpen ? (
                          <div className="dialog-list">
                            {step.description ? <p className="muted small">{step.description}</p> : null}
                            {lines.map((line, lineIndex) => (
                              <div key={line.dialogKey || lineIndex} className={`dialog-line ${line.role ? '' : 'narration'}`}>
                                {line.role ? <span className="dialog-role">{line.role}</span> : null}
                                <p>{line.text}</p>
                                {line.options?.length ? (
                                  <div className="dialog-options">
                                    {line.options.map((option, optionIndex) => <span key={optionIndex}>{option.text || option}</span>)}
                                  </div>
                                ) : null}
                              </div>
                            ))}
                            {!lines.length ? <div className="step-empty"><MessageCircle size={14} /> 这一步没有可展示的对话文本</div> : null}
                          </div>
                        ) : null}
                      </div>
                    )
                  })}
                </div>
              ) : null}
            </div>
          )
        })}
      </div>
    </div>
  )
}
