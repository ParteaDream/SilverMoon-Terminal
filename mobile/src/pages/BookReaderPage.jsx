import { useEffect, useMemo, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { ChevronLeft, ChevronRight, List } from 'lucide-react'
import { useData, useQuery, useQueryOne } from '../lib/DataProvider'
import { Empty, Loading, Sheet } from '../components/ui'
import MarkdownView from '../components/MarkdownView'

export default function BookReaderPage() {
  const { id, volumeId } = useParams()
  const navigate = useNavigate()
  const { ready } = useData()
  const [tocOpen, setTocOpen] = useState(false)
  const { data: book, loading: bookLoading } = useQueryOne('SELECT id,name_zh,author FROM books WHERE id = ?', [Number(id)])
  const toc = useQuery('SELECT id,volume_no,title_zh FROM book_volumes WHERE book_id = ? ORDER BY volume_no, id', [Number(id)])
  const { data: volume, loading } = useQueryOne('SELECT * FROM book_volumes WHERE id = ? AND book_id = ?', [Number(volumeId), Number(id)])

  const chapters = toc.data || []
  const currentIndex = chapters.findIndex(chapter => chapter.id === Number(volumeId))
  const previous = currentIndex > 0 ? chapters[currentIndex - 1] : null
  const next = currentIndex >= 0 && currentIndex < chapters.length - 1 ? chapters[currentIndex + 1] : null

  useEffect(() => {
    if (!ready || loading || volume) return
    if (chapters.length) navigate(`/books/${id}/read/${chapters[0].id}`, { replace: true })
  }, [ready, loading, volume, chapters, id, navigate])

  useEffect(() => {
    if (!volume?.id) return
    try { localStorage.setItem(`silvermoon.book.last.${id}`, String(volume.id)) } catch (_) { /* private mode */ }
  }, [volume?.id, id])

  useEffect(() => {
    window.scrollTo(0, 0)
  }, [volumeId])

  const goChapter = chapter => {
    setTocOpen(false)
    // 章节切换沿用阅读器这一个历史记录：侧滑返回应退出阅读器，而不是
    // 逐章倒退。
    navigate(`/books/${id}/read/${chapter.id}`, { replace: true })
  }

  const exitReader = () => {
    if (window.history.state?.idx > 0) navigate(-1)
    else navigate(`/books/${id}`, { replace: true })
  }

  const progress = useMemo(() => {
    if (!chapters.length || currentIndex < 0) return ''
    return `第 ${currentIndex + 1} / ${chapters.length} 章`
  }, [chapters.length, currentIndex])

  if (!ready || loading || bookLoading) return <Loading progress={0.7} />
  if (!book) return <div className="screen"><Empty title="没有找到这本书" /></div>
  if (!volume) return chapters.length ? <Loading progress={0.8} /> : <div className="screen"><Empty title="这本书还没有章节" /></div>

  return (
    <div className="reader-screen">
      <header className="reader-topbar">
        <button type="button" className="icon-btn" onClick={exitReader} aria-label="返回书籍详情">
          <ChevronLeft size={22} />
        </button>
        <div className="reader-heading">
          <span>{book.name_zh}</span>
          <strong>{volume.title_zh || `第 ${volume.volume_no} 卷`}</strong>
          <small>{progress}</small>
        </div>
        <button type="button" className="icon-btn" onClick={() => setTocOpen(true)} aria-label="目录">
          <List size={20} />
        </button>
      </header>

      <article className="reader-article">
        {volume.content ? <MarkdownView text={volume.content} /> : <Empty title="本章暂无内容" />}
      </article>

      <nav className="reader-pager" aria-label="章节导航">
        <button type="button" disabled={!previous} onClick={() => previous && goChapter(previous)}>
          <ChevronLeft size={18} />
          <span>上一章</span>
        </button>
        <button type="button" className="reader-toc-btn" onClick={() => setTocOpen(true)}>
          <List size={18} />
          <span>目录</span>
        </button>
        <button type="button" disabled={!next} onClick={() => next && goChapter(next)}>
          <span>下一章</span>
          <ChevronRight size={18} />
        </button>
      </nav>

      <Sheet open={tocOpen} onClose={() => setTocOpen(false)} title="目录" tall>
        <div className="reader-toc">
          {chapters.map((chapter, index) => (
            <button
              key={chapter.id}
              type="button"
              className={chapter.id === Number(volumeId) ? 'active' : ''}
              onClick={() => goChapter(chapter)}
            >
              <span>{String(index + 1).padStart(2, '0')}</span>
              <strong>{chapter.title_zh || `第 ${chapter.volume_no} 卷`}</strong>
            </button>
          ))}
        </div>
      </Sheet>
    </div>
  )
}
