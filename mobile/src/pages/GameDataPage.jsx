import { useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { useData, useQuery } from '../lib/DataProvider'
import { Empty, Loading, PageHeader, SearchField, Segmented } from '../components/ui'
import { usePersistedState } from '../lib/usePersistedState'

const CATEGORY_ORDER = ['计算公式', '游戏机制', '元素反应', '其他']

export default function GameDataPage() {
  const { ready } = useData()
  const { data } = useQuery('SELECT id,category,title_zh,sort_order FROM game_data ORDER BY category, sort_order, id', [], { enabled: ready })
  const [category, setCategory] = usePersistedState('data.category', '')
  const [q, setQ] = useState('')

  const categories = useMemo(() => {
    const set = new Set((data || []).map(row => row.category))
    return [...set].sort((a, b) => (CATEGORY_ORDER.indexOf(a) + 99) - (CATEGORY_ORDER.indexOf(b) + 99))
  }, [data])

  const list = useMemo(() => {
    const term = q.trim().toLowerCase()
    return (data || []).filter(row => (category ? row.category === category : true) && (!term || row.title_zh.toLowerCase().includes(term)))
  }, [data, category, q])

  if (!ready) return <Loading progress={0.6} />

  return (
    <div className="screen">
      <PageHeader title="数据" subtitle="Game Mechanics" right={<span className="topbar-count">{list.length}</span>} />
      <SearchField value={q} onChange={setQ} placeholder="搜索机制 / 公式" />
      <div className="mt-3">
        <Segmented value={category} onChange={setCategory} options={[{ key: '', label: '全部' }, ...categories.map(item => ({ key: item, label: item }))]} />
      </div>
      {!list.length ? <Empty title="没有找到条目" /> : null}
      <div className="article-list mt-3">
        {list.map(row => (
          <Link key={row.id} to={`/data/${row.id}`} className="article-row glass">
            <span className="article-glyph">{row.category?.slice(0, 1) || '·'}</span>
            <div>
              <strong>{row.title_zh}</strong>
              <p className="muted tiny">{row.category}</p>
            </div>
            <span className="chevron">›</span>
          </Link>
        ))}
      </div>
    </div>
  )
}
