import { useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { BookOpen, ChevronDown, ChevronUp } from 'lucide-react'
import { useData, useQuery, useQueryOne } from '../lib/DataProvider'
import { Empty, Img, Loading, PageHeader, RichText } from '../components/ui'
import StarRating from '../components/StarRating'
import MarkdownView from '../components/MarkdownView'

export default function BookDetailPage() {
  const { id } = useParams()
  const navigate = useNavigate()
  const { ready } = useData()
  const { data: row, loading } = useQueryOne('SELECT * FROM books WHERE id = ?', [Number(id)])
  const volumes = useQuery('SELECT * FROM book_volumes WHERE book_id = ? ORDER BY volume_no, id', [Number(id)])
  const [openId, setOpenId] = useState(null)
  const cardRefs = useRef(new Map())

  useEffect(() => {
    if (!openId) return undefined
    const frame = requestAnimationFrame(() => {
      cardRefs.current.get(openId)?.scrollIntoView({ behavior: 'smooth', block: 'start' })
    })
    return () => cancelAnimationFrame(frame)
  }, [openId])

  const startVolume = useMemo(() => {
    if (!volumes.data?.length) return null
    try {
      const saved = Number(localStorage.getItem(`silvermoon.book.last.${id}`))
      return volumes.data.find(volume => volume.id === saved) || volumes.data[0]
    } catch (_) {
      return volumes.data[0]
    }
  }, [volumes.data, id])

  if (!ready || loading) return <Loading progress={0.7} />
  if (!row) return <><PageHeader title="书籍" back onBack={() => navigate(-1)} /><Empty title="没有找到这本书" /></>

  return (
    <div className="screen">
      <PageHeader title={row.name_zh} subtitle="Book" back onBack={() => navigate(-1)} />
      <section className="book-hero glass">
        <div className="book-hero-cover"><Img name={row.image} alt={row.name_zh} rounded={14} /></div>
        <div className="grow">
          <h1>{row.name_zh}</h1>
          <p className="muted small">{row.name_en}</p>
          <div className="row wrap mt-2">
            <StarRating value={row.rarity} className="badge" />
            {row.genre ? <span className="badge">{row.genre}</span> : null}
            <span className="badge">{row.volume_count || volumes.data?.length || 1} 卷</span>
          </div>
        </div>
      </section>

      {startVolume ? (
        <button type="button" className="book-read-cta" onClick={() => navigate(`/books/${id}/read/${startVolume.id}`)}>
          <BookOpen size={18} />
          <span>{startVolume.id === volumes.data?.[0]?.id ? '开始阅读' : '继续阅读'}</span>
          <small>{startVolume.title_zh || `第 ${startVolume.volume_no} 卷`}</small>
        </button>
      ) : null}

      <section className="glass card mt-3">
        <div className="kv-list">
          <div className="kv"><span>作者</span><strong>{row.author || '佚名'}</strong></div>
          <div className="kv"><span>国家</span><strong>{row.country || '—'}</strong></div>
          <div className="kv"><span>版本</span><strong>{row.version || '—'}</strong></div>
          <div className="kv"><span>来源</span><strong>{row.source || '—'}</strong></div>
        </div>
        {row.description_zh ? <RichText className="mt-3" text={row.description_zh} /> : null}
      </section>

      <div className="row-between mt-4 mb-2">
        <h3>目录</h3>
        <span className="muted small">{volumes.data?.length || 0} 章</span>
      </div>
      <div className="stack-sm">
        {(volumes.data || []).map(volume => {
          const open = openId === volume.id
          return (
            <div key={volume.id} className="volume-card glass" ref={node => { if (node) cardRefs.current.set(volume.id, node); else cardRefs.current.delete(volume.id) }}>
              <div className="volume-head" role="button" tabIndex={0} onClick={() => setOpenId(open ? null : volume.id)} onKeyDown={event => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); setOpenId(open ? null : volume.id) } }}>
                <span className="volume-no">{String(volume.volume_no || 1).padStart(2, '0')}</span>
                <strong className="grow">{volume.title_zh || `第 ${volume.volume_no} 卷`}</strong>
                <button type="button" className="volume-read" onClick={event => { event.stopPropagation(); navigate(`/books/${id}/read/${volume.id}`) }} aria-label="阅读">
                  <BookOpen size={15} />
                </button>
                {open ? <ChevronUp size={16} className="muted" /> : <ChevronDown size={16} className="muted" />}
              </div>
              {open ? (
                <div className="volume-body">
                  {volume.description_zh ? <p className="muted small mb-2">{volume.description_zh}</p> : null}
                  <div className="volume-text"><MarkdownView text={volume.content} /></div>
                </div>
              ) : null}
            </div>
          )
        })}
      </div>
    </div>
  )
}
