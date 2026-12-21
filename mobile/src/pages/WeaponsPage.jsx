import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { useData, useQuery } from '../lib/DataProvider'
import { Chip, Empty, Img, Loading, PageHeader, SearchField } from '../components/ui'
import { WEAPON_TYPES, versionSort } from '../lib/format'
import { usePersistedState } from '../lib/usePersistedState'
import StarRating from '../components/StarRating'

export default function WeaponsPage() {
  const { ready } = useData()
  const { data, loading } = useQuery('SELECT id,name_zh,name_en,rarity,weapon_type_id,base_atk,max_base_atk,secondary_stat,secondary_stat_value,image,simple_art FROM weapons', [], { enabled: ready })
  // 武器表没有 release_date，用版本新增表补出「当前最新版本」的武器 id。
  const { data: additions } = useQuery("SELECT item_id,version FROM version_additions WHERE item_type='weapon'", [], { enabled: ready })
  const [query, setQuery] = useState('')
  const [type, setType] = usePersistedState('weapons.type', 0)
  const [rarity, setRarity] = usePersistedState('weapons.rarity', 0)
  const [limit, setLimit] = usePersistedState('weapons.limit', 80)

  const latestWeaponIds = useMemo(() => {
    const rows = additions || []
    if (!rows.length) return new Set()
    let latest = ''
    for (const row of rows) {
      if (!latest || versionSort(row.version, latest) < 0) latest = row.version
    }
    return new Set(rows.filter(row => row.version === latest).map(row => row.item_id))
  }, [additions])

  const list = useMemo(() => {
    const keyword = query.trim().toLowerCase()
    return [...(data || [])]
      .filter(row => (type ? row.weapon_type_id === type : true))
      .filter(row => (rarity ? row.rarity === rarity : true))
      .filter(row => !keyword || String(row.name_zh || '').toLowerCase().includes(keyword) || String(row.name_en || '').toLowerCase().includes(keyword))
      .sort((a, b) => (latestWeaponIds.has(b.id) ? 1 : 0) - (latestWeaponIds.has(a.id) ? 1 : 0)
        || b.rarity - a.rarity || a.weapon_type_id - b.weapon_type_id || a.id - b.id)
  }, [data, query, type, rarity, latestWeaponIds])

  useEffect(() => { setLimit(80) }, [query, type, rarity])

  if (!ready || loading) return <Loading progress={0.6} />

  return (
    <div className="screen">
      <PageHeader title="武器" subtitle="Weapons" right={<span className="topbar-count">{list.length}</span>} />
      <SearchField value={query} onChange={setQuery} placeholder="搜索武器名称" />
      <div className="chip-row mt-3">
        <Chip active={!type} onClick={() => setType(0)}>全部类型</Chip>
        {Object.entries(WEAPON_TYPES).map(([id, value]) => (
          <Chip key={id} active={type === Number(id)} onClick={() => setType(type === Number(id) ? 0 : Number(id))}>{value.name}</Chip>
        ))}
      </div>
      <div className="chip-row">
        {[5, 4, 3, 2, 1].map(value => (
          <Chip key={value} active={rarity === value} onClick={() => setRarity(rarity === value ? 0 : value)} color="#f2ce8a">{value} 星</Chip>
        ))}
      </div>
      {!list.length ? <Empty title="没有找到武器" hint="试试更换筛选条件。" /> : null}
      <div className="weapon-grid mt-2">
        {list.slice(0, limit).map(row => (
          <Link key={row.id} to={`/weapons/${row.id}`} className={`weapon-card rarity-bg-${row.rarity}`}>
            <div className="weapon-art-wrap">
              <Img name={row.simple_art || row.image} alt={row.name_zh} rounded={0} fit="contain" className="weapon-art" />
              <StarRating value={row.rarity} className="codex-star" />
            </div>
            <div className="weapon-body">
              <strong>{row.name_zh}</strong>
            </div>
          </Link>
        ))}
      </div>
      {list.length > limit ? (
        <button type="button" className="load-more mt-3" onClick={() => setLimit(value => value + 80)}>
          加载更多武器 · 还有 {list.length - limit} 件
        </button>
      ) : null}
    </div>
  )
}
