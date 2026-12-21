import { useMemo, useState } from 'react'
import { usePersistedState } from '../lib/usePersistedState'
import { Link } from 'react-router-dom'
import { useData, useQuery } from '../lib/DataProvider'
import { Empty, Img, Loading, PageHeader, SearchField } from '../components/ui'
import { ENEMY_CATEGORIES, fmtNumber } from '../lib/format'
import { ENEMY_LEVEL, enemyStats } from '../lib/enemyStats'

export default function EnemiesPage() {
  const { ready } = useData()
  const { data } = useQuery(
    'SELECT id,name_zh,name_en,title,category,subgroup,element,hp,hp_curve,atk,atk_curve,icon,local_image,description FROM enemy_archive ORDER BY category, sort_order, id',
    [], { enabled: ready },
  )
  const [q, setQ] = useState('')
  const [category, setCategory] = usePersistedState('enemies.category', '')
  const [limit, setLimit] = usePersistedState('enemies.limit', 60)

  const categories = useMemo(() => {
    const counts = new Map()
    for (const row of data || []) counts.set(row.category, (counts.get(row.category) || 0) + 1)
    return [...counts.entries()].sort((a, b) => b[1] - a[1])
  }, [data])

  const list = useMemo(() => {
    const term = q.trim().toLowerCase()
    return (data || []).filter(row => {
      if (category && row.category !== category) return false
      if (!term) return true
      return `${row.name_zh} ${row.name_en || ''} ${row.title || ''}`.toLowerCase().includes(term)
    })
  }, [data, q, category])

  if (!ready) return <Loading progress={0.6} />

  return (
    <div className="screen">
      <PageHeader title="敌情" subtitle="Enemy Archive" right={<span className="topbar-count">{list.length} · Lv.{ENEMY_LEVEL}</span>} />
      <SearchField value={q} onChange={value => { setQ(value); setLimit(60) }} placeholder="搜索敌人名称 / 称号" />
      <div className="chip-row mt-3">
        <button type="button" className={`chip ${category === '' ? 'active' : ''}`} onClick={() => { setCategory(''); setLimit(60) }}>全部</button>
        {categories.map(([name, count]) => (
          <button key={name} type="button" className={`chip ${category === name ? 'active' : ''}`} onClick={() => { setCategory(name); setLimit(60) }}>
            {name}<span className="chip-count">{count}</span>
          </button>
        ))}
      </div>
      {!list.length ? <Empty title="没有找到敌人" hint="试试更短的关键词" /> : null}
      <div className="enemy-grid mt-3">
        {list.slice(0, limit).map(row => (
          <Link key={row.id} to={`/enemies/${row.id}`} className="enemy-card glass">
            <div className="enemy-art">
              <Img name={row.local_image || row.icon} alt={row.name_zh} rounded={0} fit="contain" />
            </div>
            <div className="enemy-card-body">
              <strong>{row.name_zh}</strong>
              <span className="enemy-title">{row.title || row.subgroup || ENEMY_CATEGORIES[row.category] || row.category}</span>
              <span className="enemy-stats">
                <span><em>HP</em> {fmtNumber(enemyStats(row).hp)}</span>
                <span><em>ATK</em> {fmtNumber(enemyStats(row).atk)}</span>
              </span>
            </div>
          </Link>
        ))}
      </div>
      {list.length > limit ? <button type="button" className="load-more glass" onClick={() => setLimit(value => value + 96)}>继续加载</button> : null}
    </div>
  )
}
