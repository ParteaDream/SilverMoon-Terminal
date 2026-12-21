import { useMemo, useState } from 'react'
import { usePersistedState } from '../lib/usePersistedState'
import { Link } from 'react-router-dom'
import { Search } from 'lucide-react'
import { useData, useQuery } from '../lib/DataProvider'
import { Chip, Empty, Img, Loading, PageHeader, SearchField, Segmented } from '../components/ui'
import { ELEMENTS, WEAPON_TYPES, elementOf } from '../lib/format'
import StarRating from '../components/StarRating'

const ELEMENT_LIST = Object.entries(ELEMENTS).map(([id, value]) => ({ id: Number(id), ...value }))

export default function CharactersPage() {
  const { ready } = useData()
  const { data, loading } = useQuery(
    'SELECT id,name_zh,name_en,title_zh,rarity,element_id,weapon_type_id,region_id,birthday,card_art,splash_art,release_date,character_type FROM characters',
    [], { enabled: ready },
  )
  const [query, setQuery] = useState('')
  const [element, setElement] = usePersistedState('characters.element', 0)
  const [weapon, setWeapon] = usePersistedState('characters.weapon', 0)
  const [rarity, setRarity] = usePersistedState('characters.rarity', 0)
  const [artMode, setArtMode] = usePersistedState('characters.art', 'avatar')

  const list = useMemo(() => {
    const keyword = query.trim().toLowerCase()
    return [...(data || [])]
      .filter(row => (element ? row.element_id === element : true))
      .filter(row => (weapon ? row.weapon_type_id === weapon : true))
      .filter(row => (rarity ? row.rarity === rarity : true))
      .filter(row => {
        if (!keyword) return true
        return String(row.name_zh || '').toLowerCase().includes(keyword)
          || String(row.title_zh || '').toLowerCase().includes(keyword)
          || String(row.name_en || '').toLowerCase().includes(keyword)
      })
      .sort((a, b) => String(b.release_date || '9999-12-31').localeCompare(String(a.release_date || '9999-12-31')) || b.rarity - a.rarity || a.id - b.id)
  }, [data, query, element, weapon, rarity])

  if (!ready) return <Loading progress={0.6} />

  return (
    <div className="screen">
      <PageHeader title="角色" subtitle="Characters" right={<span className="topbar-count">{list.length}</span>} />
      <SearchField value={query} onChange={setQuery} placeholder="搜索角色名称或称号" />

      <div className="art-mode-row">
        <span className="muted tiny">角色形象</span>
        <Segmented value={artMode} onChange={setArtMode} options={[{ key: 'avatar', label: '头像' }, { key: 'splash', label: '立绘' }]} />
      </div>

      <div className="chip-row mt-3">
        <Chip active={!element} onClick={() => setElement(0)}>全部元素</Chip>
        {ELEMENT_LIST.map(item => (
          <Chip key={item.id} active={element === item.id} onClick={() => setElement(element === item.id ? 0 : item.id)} color={item.color}>
            <span className="element-dot" style={{ background: item.color }} />
            {item.name}
          </Chip>
        ))}
      </div>
      <div className="chip-row">
        <Chip active={!weapon} onClick={() => setWeapon(0)}>全部武器</Chip>
        {Object.entries(WEAPON_TYPES).map(([id, value]) => (
          <Chip key={id} active={weapon === Number(id)} onClick={() => setWeapon(weapon === Number(id) ? 0 : Number(id))}>{value.name}</Chip>
        ))}
        <span className="chip-sep" />
        {[5, 4].map(value => (
          <Chip key={value} active={rarity === value} onClick={() => setRarity(rarity === value ? 0 : value)} color="#f2ce8a">{value} 星</Chip>
        ))}
      </div>

      {loading && !data ? <Loading label="正在翻阅角色档案…" /> : null}
      {!loading && !list.length ? <Empty title="没有符合条件的角色" hint="试试清空筛选或换一个关键词。" /> : null}

      <div className={`codex-grid mt-2 art-${artMode}`}>
        {list.map(row => {
          const el = row.character_type === 'traveler'
            ? { name: '多元素', color: '#cbb8ff' }
            : elementOf(row.element_id)
          return (
            <Link key={row.id} to={`/characters/${row.id}`} className={`codex-card rarity-${row.rarity}`}>
              <div className="codex-art">
                <Img name={artMode === 'avatar' ? (row.card_art || row.splash_art) : (row.splash_art || row.card_art)} alt={row.name_zh} rounded={0} className="codex-art-img" />
                <span className="codex-badge">{row.rarity}</span>
                <StarRating value={row.rarity} className="codex-star" />
              </div>
              <div className="codex-body">
                <div className="codex-name">{row.name_zh}</div>
                <div className="codex-meta">
                <span className="codex-element" style={{ color: el.color }}>{el.name}</span>
                <span className="codex-sep">·</span>
                <span>{WEAPON_TYPES[row.weapon_type_id]?.name || '—'} · {row.birthday || '—'}</span>
              </div>
              </div>
            </Link>
          )
        })}
      </div>
    </div>
  )
}
