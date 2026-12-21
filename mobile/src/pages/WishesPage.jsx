import { useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { useData, useQuery } from '../lib/DataProvider'
import { Empty, Img, Loading, PageHeader, SectionTitle, Segmented } from '../components/ui'
import { parseJson, versionSort } from '../lib/format'

const TYPE_LABELS = {
  'character-event': '角色活动祈愿',
  'weapon-event': '武器活动祈愿',
  standard: '常驻祈愿',
  beginner: '新手祈愿',
  chronicled: '集录祈愿',
}

function firstBannerImage(value) {
  const list = parseJson(value, [])
  return Array.isArray(list) ? list[0] : ''
}

export default function WishesPage() {
  const { ready } = useData()
  const { data } = useQuery(
    `SELECT w.*,
      (SELECT b.name_zh FROM wish_banners b WHERE b.wish_id = w.id ORDER BY b.sort_order LIMIT 1) AS banner_name,
      (SELECT b.banner_image FROM wish_banners b WHERE b.wish_id = w.id ORDER BY b.sort_order LIMIT 1) AS banner_images
     FROM wishes w ORDER BY w.start_date DESC, w.id DESC`,
    [], { enabled: ready },
  )
  const [type, setType] = useState('')
  const [limit, setLimit] = useState(9)

  const groups = useMemo(() => {
    const filtered = (data || []).filter(row => (type ? row.banner_type === type : true))
    const map = new Map()
    for (const row of filtered) {
      if (!map.has(row.version)) map.set(row.version, [])
      map.get(row.version).push(row)
    }
    return [...map.entries()]
      .sort((a, b) => versionSort(a[0], b[0]))
      .slice(0, limit)
  }, [data, type, limit])

  if (!ready) return <Loading progress={0.6} />

  return (
    <div className="screen">
      <PageHeader title="祈愿" subtitle="Wish Archive" right={<span className="topbar-count">{data?.length || 0}</span>} />
      <p className="page-lead">历次祈愿卡池与 UP 记录，按版本整理。</p>
      <div className="mt-3">
        <Segmented
          value={type}
          onChange={value => { setType(value); setLimit(9) }}
          options={[
            { key: '', label: '全部' },
            { key: 'character-event', label: '角色' },
            { key: 'weapon-event', label: '武器' },
            { key: 'chronicled', label: '集录' },
            { key: 'standard', label: '常驻' },
          ]}
        />
      </div>

      {!groups.length ? <Empty title="没有找到祈愿记录" /> : null}
      {groups.map(([version, rows]) => (
        <section key={version}>
          <SectionTitle kicker="Version" action={<Link to={`/versions/${version}`} className="link">版本详情 →</Link>}>版本 {version}</SectionTitle>
          <div className="wish-grid">
            {rows.map(row => {
              const image = firstBannerImage(row.banner_images) || row.banner_image
              return (
                <Link key={row.id} to={`/wishes/${row.id}`} className="wish-card glass">
                  <div className="wish-card-art">
                    {image ? <Img name={image} alt={row.banner_name || row.name_zh || '祈愿'} rounded={0} /> : <span className="wish-card-fallback"><span /></span>}
                    <span className="wish-phase">第 {row.phase} 期</span>
                  </div>
                  <div className="wish-card-body">
                    <strong>{row.banner_name || row.name_zh || `${TYPE_LABELS[row.banner_type] || '祈愿'} · ${row.phase}`}</strong>
                    <span className="muted tiny">{TYPE_LABELS[row.banner_type] || row.banner_type}</span>
                    <span className="wish-date">{row.start_date} → {row.end_date}</span>
                  </div>
                </Link>
              )
            })}
          </div>
        </section>
      ))}
      {data && groups.length < new Set(data.filter(row => !type || row.banner_type === type).map(row => row.version)).size ? (
        <button type="button" className="load-more glass" onClick={() => setLimit(value => value + 8)}>展开更早版本</button>
      ) : null}
    </div>
  )
}
