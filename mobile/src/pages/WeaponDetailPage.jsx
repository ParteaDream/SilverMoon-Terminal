import { useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import AscensionMaterials from '../components/AscensionMaterials'
import { useData, useQueryOne } from '../lib/DataProvider'
import { Empty, Img, Loading, PageHeader, RichText, Stat } from '../components/ui'
import { WEAPON_TYPES, fmtNumber, parseJson } from '../lib/format'
import StarRating from '../components/StarRating'
import PhotoViewer from '../components/PhotoViewer'
import { Maximize2 } from 'lucide-react'

export default function WeaponDetailPage() {
  const { id } = useParams()
  const navigate = useNavigate()
  const { ready } = useData()
  const { data: row, loading } = useQueryOne('SELECT * FROM weapons WHERE id = ?', [Number(id)])
  const [viewer, setViewer] = useState(false)

  if (!ready || loading) return <Loading progress={0.7} label="正在查阅武器档案…" />
  if (!row) return <><PageHeader title="武器" back onBack={() => navigate(-1)} /><Empty title="没有找到这件武器" /></>

  const gallery = parseJson(row.gallery_images, []).filter(Boolean)

  return (
    <div className="screen">
      <PageHeader title={row.name_zh} subtitle="Weapon" back onBack={() => navigate(-1)} />
      <section className={`weapon-hero glass rarity-bg-${row.rarity}`}>
        <button type="button" className="weapon-art-button" onClick={() => setViewer(true)} aria-label={`放大查看 ${row.name_zh}`}>
          <span className="weapon-glow" />
          <Img name={row.image || row.simple_art} alt={row.name_zh} rounded={0} fit="contain" className="weapon-hero-art" style={{ background: 'transparent' }} eager />
          <span className="weapon-zoom"><Maximize2 size={13} /></span>
        </button>
        <div className="weapon-hero-meta">
          <StarRating value={row.rarity} className="pill-stars" />
          <span className="detail-tag">{WEAPON_TYPES[row.weapon_type_id]?.name || '武器'}</span>
        </div>
        <h1>{row.name_zh}</h1>
        <p className="muted small">{row.name_en}</p>
      </section>

      <div className="stat-grid mt-3">
        <Stat label="基础攻击" value={fmtNumber(row.base_atk)} />
        <Stat label="满级攻击" value={fmtNumber(row.max_base_atk)} />
        <Stat label="副属性" value={row.max_secondary_stat_value || row.secondary_stat_value || '—'} hint={row.secondary_stat && row.secondary_stat !== 'FIGHT_PROP_NONE' ? row.secondary_stat : ''} />
      </div>

      <AscensionMaterials kind="weapon" id={row.id} weapon={row} />

      <section className="glass card mt-3">
        <div className="row-between">
          <h3>{row.passive_name_zh || '武器效果'}</h3>
          <span className="badge gold">精炼 1–5</span>
        </div>
        <RichText className="mt-3" text={row.passive_description_zh} />
      </section>

      {row.description_zh ? (
        <section className="glass card mt-3">
          <h3 className="mb-2">武器描述</h3>
          <RichText text={row.description_zh} />
        </section>
      ) : null}

      {row.story_zh ? (
        <section className="glass card mt-3">
          <h3 className="mb-2">背景故事</h3>
          <RichText text={row.story_zh} />
        </section>
      ) : null}

      {gallery.length ? (
        <div className="image-strip mt-3">
          {gallery.map(name => <Img key={name} name={name} rounded={14} className="image-strip-img" style={{ width: 78, height: 78 }} />)}
        </div>
      ) : null}

      <PhotoViewer open={viewer} name={row.image || row.simple_art} title={`${row.name_zh} · 武器`} onClose={() => setViewer(false)} />
    </div>
  )
}
