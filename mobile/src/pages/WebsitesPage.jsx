import { useData, useQuery } from '../lib/DataProvider'
import { Empty, Img, Loading, PageHeader } from '../components/ui'

export default function WebsitesPage() {
  const { ready } = useData()
  const { data } = useQuery('SELECT * FROM websites ORDER BY sort_order, id', [], { enabled: ready })

  if (!ready) return <Loading progress={0.6} />

  return (
    <div className="screen">
      <PageHeader title="站点" subtitle="Websites" right={<span className="topbar-count">{data?.length || 0}</span>} />
      <p className="page-lead">常用的原神资料站与工具站，点击用浏览器打开。</p>
      {!data?.length ? <Empty title="暂无站点" /> : null}
      <div className="site-list mt-3">
        {(data || []).map(row => (
          <a key={row.id} href={row.url} target="_blank" rel="noreferrer" className="site-card glass">
            <div className="site-icon"><Img name={row.icon || row.image} alt={row.title_zh} rounded={16} /></div>
            <div className="site-body">
              <strong>{row.title_zh}</strong>
              {row.description_zh ? <p className="muted small clamp-2">{row.description_zh}</p> : null}
              <span className="site-url">{row.url.replace(/^https?:\/\//, '')}</span>
            </div>
            <span className="chevron">↗</span>
          </a>
        ))}
      </div>
    </div>
  )
}
