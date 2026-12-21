import { useNavigate, useParams } from 'react-router-dom'
import { useData, useQueryOne } from '../lib/DataProvider'
import { Empty, Img, Loading, PageHeader, RichText, Stat } from '../components/ui'
import { MATERIAL_TYPES } from '../lib/format'
import StarRating from '../components/StarRating'

export default function MaterialDetailPage() {
  const { id } = useParams()
  const navigate = useNavigate()
  const { ready } = useData()
  const { data: row, loading } = useQueryOne('SELECT * FROM materials WHERE id = ?', [Number(id)])

  if (!ready || loading) return <Loading progress={0.7} />
  if (!row) return <><PageHeader title="素材" back onBack={() => navigate(-1)} /><Empty title="没有找到这项素材" /></>

  return (
    <div className="screen">
      <PageHeader title={row.name_zh} subtitle="Material" back onBack={() => navigate(-1)} />
      <section className={`material-hero glass rarity-bg-${row.rarity}`}>
        <Img name={row.image} alt={row.name_zh} rounded={0} fit="contain" className="material-hero-art" eager />
        <StarRating value={row.rarity} className="pill-stars" />
        <h1>{row.name_zh}</h1>
        <p className="muted small">{row.name_en}</p>
      </section>

      <div className="stat-grid mt-3">
        <Stat label="类型" value={MATERIAL_TYPES[row.type] || row.type || '—'} />
        <Stat label="稀有度" value={`${row.rarity || '—'} 星`} />
        <Stat label="编号" value={row.id} />
      </div>

      <section className="glass card mt-3">
        <h3 className="mb-2">描述</h3>
        <RichText text={row.description_zh} />
      </section>

      {row.source ? (
        <section className="glass card mt-3">
          <h3 className="mb-2">获取方式</h3>
          <RichText text={row.source} />
        </section>
      ) : null}
      {row.usage ? (
        <section className="glass card mt-3">
          <h3 className="mb-2">用途</h3>
          <RichText text={row.usage} />
        </section>
      ) : null}
    </div>
  )
}
