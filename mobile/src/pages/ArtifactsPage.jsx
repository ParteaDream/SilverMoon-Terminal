import { useMemo, useState } from 'react'
import { usePersistedState } from '../lib/usePersistedState'
import { Link } from 'react-router-dom'
import { useData, useQuery } from '../lib/DataProvider'
import { Chip, Empty, Img, Loading, PageHeader, SearchField } from '../components/ui'
import StarRating from '../components/StarRating'

export default function ArtifactsPage() {
  const { ready } = useData()
  const { data } = useQuery('SELECT id,name_zh,name_en,max_rarity,image,flower_image,plume_image,sands_image,goblet_image,circlet_image,source FROM artifacts', [], { enabled: ready })
  const [query, setQuery] = useState('')
  const [rarity, setRarity] = usePersistedState('artifacts.rarity', 0)

  const list = useMemo(() => {
    const keyword = query.trim().toLowerCase()
    return [...(data || [])]
      .filter(row => (rarity ? row.max_rarity === rarity : true))
      .filter(row => !keyword || String(row.name_zh || '').toLowerCase().includes(keyword) || String(row.name_en || '').toLowerCase().includes(keyword))
      .sort((a, b) => b.max_rarity - a.max_rarity || a.id - b.id)
  }, [data, query, rarity])

  if (!ready) return <Loading progress={0.6} />

  return (
    <div className="screen">
      <PageHeader title="圣遗物" subtitle="Artifacts" right={<span className="topbar-count">{list.length}</span>} />
      <SearchField value={query} onChange={setQuery} placeholder="搜索圣遗物套装" />
      <div className="chip-row mt-3">
        <Chip active={!rarity} onClick={() => setRarity(0)}>全部</Chip>
        {[5, 4, 3, 2, 1].map(value => (
          <Chip key={value} active={rarity === value} onClick={() => setRarity(rarity === value ? 0 : value)} color="#f2ce8a">{value} 星</Chip>
        ))}
      </div>
      {!list.length ? <Empty title="没有找到圣遗物" /> : null}
      <div className="artifact-grid mt-2">
        {list.map(row => (
          <Link key={row.id} to={`/artifacts/${row.id}`} className="artifact-card glass">
            <div className="artifact-art">
              <Img name={row.flower_image || row.image} alt={row.name_zh} rounded={0} fit="contain" />
            </div>
            <div className="artifact-body">
              <strong>{row.name_zh}</strong>
              <StarRating value={row.max_rarity} className="pill-stars" />
            </div>
          </Link>
        ))}
      </div>
    </div>
  )
}
