import { useMemo, useState } from 'react'
import { usePersistedState } from '../lib/usePersistedState'
import { Link } from 'react-router-dom'
import { useData, useQuery } from '../lib/DataProvider'
import { Chip, Empty, Img, Loading, PageHeader, SearchField } from '../components/ui'
import { MATERIAL_TYPES } from '../lib/format'
import StarRating from '../components/StarRating'

export default function MaterialsPage() {
  const { ready } = useData()
  const { data } = useQuery('SELECT id,name_zh,name_en,type,rarity,image,source FROM materials', [], { enabled: ready })
  const [query, setQuery] = useState('')
  const [type, setType] = usePersistedState('materials.type', '')

  const list = useMemo(() => {
    const keyword = query.trim().toLowerCase()
    return [...(data || [])]
      .filter(row => (type ? row.type === type : true))
      .filter(row => !keyword || String(row.name_zh || '').toLowerCase().includes(keyword) || String(row.name_en || '').toLowerCase().includes(keyword))
      .sort((a, b) => b.rarity - a.rarity || a.id - b.id)
  }, [data, query, type])

  if (!ready) return <Loading progress={0.6} />

  return (
    <div className="screen">
      <PageHeader title="素材" subtitle="Materials" right={<span className="topbar-count">{list.length}</span>} />
      <SearchField value={query} onChange={setQuery} placeholder="搜索素材名称" />
      <div className="chip-row mt-3">
        <Chip active={!type} onClick={() => setType('')}>全部</Chip>
        {Object.entries(MATERIAL_TYPES).map(([key, label]) => (
          <Chip key={key} active={type === key} onClick={() => setType(type === key ? '' : key)}>{label}</Chip>
        ))}
      </div>
      {!list.length ? <Empty title="没有找到素材" /> : null}
      <div className="material-grid mt-2">
        {list.map(row => (
          <Link key={row.id} to={`/materials/${row.id}`} className="material-card">
            <div className={`material-art rarity-frame-${row.rarity}`}>
              <Img name={row.image} alt={row.name_zh} rounded={14} fit="contain" />
            </div>
            <strong>{row.name_zh}</strong>
            <StarRating value={row.rarity} className="material-stars" />
          </Link>
        ))}
      </div>
    </div>
  )
}
