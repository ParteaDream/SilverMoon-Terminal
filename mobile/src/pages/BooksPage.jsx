import { useMemo, useState } from 'react'
import { usePersistedState } from '../lib/usePersistedState'
import { Link } from 'react-router-dom'
import { BookMarked } from 'lucide-react'
import { useData, useQuery } from '../lib/DataProvider'
import { Chip, Empty, Img, Loading, PageHeader, SearchField } from '../components/ui'
import StarRating from '../components/StarRating'

export default function BooksPage() {
  const { ready } = useData()
  const { data } = useQuery('SELECT id,name_zh,name_en,rarity,genre,country,version,image,author,volume_count FROM books', [], { enabled: ready })
  const [query, setQuery] = useState('')
  const [genre, setGenre] = usePersistedState('books.genre', '')

  const genres = useMemo(() => [...new Set((data || []).map(row => row.genre).filter(Boolean))].sort(), [data])
  const list = useMemo(() => {
    const keyword = query.trim().toLowerCase()
    return [...(data || [])]
      .filter(row => (genre ? row.genre === genre : true))
      .filter(row => !keyword || String(row.name_zh || '').toLowerCase().includes(keyword) || String(row.author || '').toLowerCase().includes(keyword))
      .sort((a, b) => b.rarity - a.rarity || a.id - b.id)
  }, [data, query, genre])

  if (!ready) return <Loading progress={0.6} />

  return (
    <div className="screen">
      <PageHeader title="书籍" subtitle="Books" right={<span className="topbar-count">{list.length}</span>} />
      <SearchField value={query} onChange={setQuery} placeholder="搜索书名或作者" />
      <div className="chip-row mt-3">
        <Chip active={!genre} onClick={() => setGenre('')}>全部</Chip>
        {genres.map(item => <Chip key={item} active={genre === item} onClick={() => setGenre(genre === item ? '' : item)}>{item}</Chip>)}
      </div>
      {!list.length ? <Empty title="没有找到书籍" /> : null}
      <div className="book-list mt-2">
        {list.map(row => (
          <Link key={row.id} to={`/books/${row.id}`} className="book-row glass">
            <div className="book-cover"><Img name={row.image} alt={row.name_zh} rounded={10} fit="cover" /></div>
            <div className="grow">
              <div className="row-between">
                <strong>{row.name_zh}</strong>
                <StarRating value={row.rarity} className="pill-stars" />
              </div>
              <p className="book-meta">{row.author || '佚名'} · {row.country || row.genre || '书籍'}</p>
              <span className="book-vol"><BookMarked size={12} /> {row.volume_count || 1} 卷</span>
            </div>
          </Link>
        ))}
      </div>
    </div>
  )
}
