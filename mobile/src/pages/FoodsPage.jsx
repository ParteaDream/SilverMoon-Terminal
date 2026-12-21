import { useMemo, useState } from 'react'
import { usePersistedState } from '../lib/usePersistedState'
import { Link } from 'react-router-dom'
import { useData, useQuery } from '../lib/DataProvider'
import { Chip, Empty, Img, Loading, PageHeader, SearchField } from '../components/ui'
import StarRating from '../components/StarRating'

const TYPES = [
  { key: 'dish', label: '料理' },
  { key: 'special', label: '特色料理' },
  { key: 'drink', label: '饮品' },
  { key: 'ingredient', label: '食材' },
  { key: 'event', label: '活动' },
]

export default function FoodsPage() {
  const { ready } = useData()
  const { data } = useQuery('SELECT id,name_zh,name_en,rarity,type,category,region,effect,image,special_char FROM foods', [], { enabled: ready })
  const [query, setQuery] = useState('')
  const [type, setType] = usePersistedState('foods.type', '')
  const [rarity, setRarity] = usePersistedState('foods.rarity', 0)
  const [limit, setLimit] = usePersistedState('foods.limit', 80)

  const list = useMemo(() => {
    const keyword = query.trim().toLowerCase()
    return [...(data || [])]
      .filter(row => (type ? row.type === type : true))
      .filter(row => (rarity ? row.rarity === rarity : true))
      .filter(row => !keyword || String(row.name_zh || '').toLowerCase().includes(keyword) || String(row.name_en || '').toLowerCase().includes(keyword))
      .sort((a, b) => b.rarity - a.rarity || a.id - b.id)
  }, [data, query, type, rarity])

  if (!ready) return <Loading progress={0.6} />

  return (
    <div className="screen">
      <PageHeader title="食物" subtitle="Foods" right={<span className="topbar-count">{list.length}</span>} />
      <SearchField value={query} onChange={setQuery} placeholder="搜索食物或料理" />
      <div className="chip-row mt-3">
        <Chip active={!type} onClick={() => setType('')}>全部</Chip>
        {TYPES.map(item => <Chip key={item.key} active={type === item.key} onClick={() => setType(type === item.key ? '' : item.key)}>{item.label}</Chip>)}
      </div>
      <div className="chip-row">
        {[5, 4, 3, 2, 1].map(value => <Chip key={value} active={rarity === value} onClick={() => setRarity(rarity === value ? 0 : value)} color="#f2ce8a">{value} 星</Chip>)}
      </div>
      {!list.length ? <Empty title="没有找到食物" /> : null}
      <div className="food-grid mt-2">
        {list.slice(0, limit).map(row => (
          <Link key={row.id} to={`/foods/${row.id}`} className="food-card">
            <div className="food-art"><Img name={row.image} alt={row.name_zh} rounded={0} fit="contain" /></div>
            <div className="food-body">
              <strong>{row.name_zh}</strong>
              <StarRating value={row.rarity} className="pill-stars" />
              <small>{row.special_char ? '角色特色料理' : row.type === 'ingredient' ? '食材' : '料理'}</small>
            </div>
          </Link>
        ))}
      </div>
      {list.length > limit ? (
        <button type="button" className="load-more" onClick={() => setLimit(limit + 80)}>
          加载更多食物 · 还有 {list.length - limit} 件
        </button>
      ) : null}
    </div>
  )
}
