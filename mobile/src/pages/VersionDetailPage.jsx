import { useMemo, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { useData, useQuery, useQueryOne } from '../lib/DataProvider'
import { Empty, Img, Loading, PageHeader, SectionTitle } from '../components/ui'
import PhotoViewer from '../components/PhotoViewer'
import { MATERIAL_TYPES, parseJson } from '../lib/format'
import StarRating from '../components/StarRating'
import { Maximize2 } from 'lucide-react'

export default function VersionDetailPage() {
  const { version } = useParams()
  const navigate = useNavigate()
  const { ready } = useData()
  const [lightbox, setLightbox] = useState(null)
  const { data: meta, loading } = useQueryOne('SELECT * FROM version_meta WHERE version = ?', [version])
  const tags = useQuery('SELECT * FROM version_tags WHERE version = ? ORDER BY sort_order, id', [version], { enabled: ready })
  const { data: additions, loading: additionsLoading } = useQuery(
    `SELECT a.item_type, a.item_id, a.sort_order,
       c.name_zh AS character_name, c.card_art, c.splash_art, c.rarity AS character_rarity, c.element_id,
       w.name_zh AS weapon_name, w.simple_art, w.image AS weapon_image, w.rarity AS weapon_rarity, w.weapon_type_id,
       ar.name_zh AS artifact_name, ar.flower_image, ar.max_rarity AS artifact_rarity,
       m.name_zh AS material_name, m.image AS material_image, m.rarity AS material_rarity, m.type AS material_type
     FROM version_additions a
     LEFT JOIN characters c ON a.item_type = 'character' AND c.id = a.item_id
     LEFT JOIN weapons w ON a.item_type = 'weapon' AND w.id = a.item_id
     LEFT JOIN artifacts ar ON a.item_type = 'artifact' AND ar.id = a.item_id
     LEFT JOIN materials m ON a.item_type = 'material' AND m.id = a.item_id
     WHERE a.version = ? ORDER BY a.sort_order, a.id`,
    [version], { enabled: ready },
  )
  const wishes = useQuery(
    `SELECT w.id, w.banner_type, w.phase, w.name_zh, w.start_date, w.end_date,
       (SELECT b.name_zh FROM wish_banners b WHERE b.wish_id = w.id ORDER BY b.sort_order LIMIT 1) AS banner_name,
       (SELECT b.banner_image FROM wish_banners b WHERE b.wish_id = w.id ORDER BY b.sort_order LIMIT 1) AS banner_image
     FROM wishes w WHERE w.version = ? ORDER BY w.phase, w.id DESC`,
    [version], { enabled: ready },
  )

  const rows = additions || []
  const chars = useMemo(() => rows.filter(row => row.item_type === 'character'), [rows])
  const weapons = useMemo(() => rows.filter(row => row.item_type === 'weapon'), [rows])
  const artifacts = useMemo(() => rows.filter(row => row.item_type === 'artifact'), [rows])
  const materials = useMemo(() => rows.filter(row => row.item_type === 'material'), [rows])
  const wallpapers = useMemo(() => parseJson(meta?.images, []), [meta])
  const isPreview = !meta

  if (!ready || loading || additionsLoading) return <Loading progress={0.7} />
  if (!meta && rows.length === 0) return <><PageHeader title="版本" back onBack={() => navigate(-1)} /><Empty title="没有找到这个版本" /></>

  return (
    <div className="screen">
      <PageHeader title={`版本 ${version}${isPreview ? ' · 测试服' : ''}`} subtitle="Version" back onBack={() => navigate(-1)} />
      {isPreview ? <p className="page-lead">测试服数据，最终内容以正式服上线为准。</p> : null}
      {wallpapers[0] ? (
        <button type="button" className="version-hero version-hero-open" onClick={() => setLightbox(wallpapers[0])} aria-label="放大查看版本壁纸">
          <Img name={wallpapers[0]} alt={`版本 ${version}`} rounded={24} />
          <span className="version-hero-number">{version}</span>
        </button>
      ) : null}
      <div className="row wrap mt-3">
        {isPreview ? <span className="version-tag test">测试服</span> : null}
        {(tags.data || []).map(tag => <span key={tag.id} className="version-tag" style={tag.color ? { color: tag.color, borderColor: `${tag.color}55` } : undefined}>{tag.tag}</span>)}
      </div>

      {chars.length ? (
        <section>
          <SectionTitle kicker="New Characters">新增角色</SectionTitle>
          <div className="version-char-grid">
            {chars.map(row => (
              <Link key={row.item_id} to={`/characters/${row.item_id}`} className="version-char glass">
                <Img name={row.card_art} alt={row.character_name} rounded={16} />
                <strong>{row.character_name}</strong>
                <StarRating value={row.character_rarity || 5} className="stars" />
              </Link>
            ))}
          </div>
        </section>
      ) : null}

      {weapons.length ? (
        <section>
          <SectionTitle kicker="New Weapons">新增武器</SectionTitle>
          <div className="version-weapon-grid">
            {weapons.map(row => (
              <Link key={row.item_id} to={`/weapons/${row.item_id}`} className="version-weapon glass">
                <Img name={row.simple_art || row.weapon_image} alt={row.weapon_name} rounded={14} />
                <div><strong>{row.weapon_name}</strong><StarRating value={row.weapon_rarity || 5} className="stars" /></div>
              </Link>
            ))}
          </div>
        </section>
      ) : null}

      {artifacts.length ? (
        <section>
          <SectionTitle kicker="New Artifacts">新增圣遗物</SectionTitle>
          <div className="version-char-grid">
            {artifacts.map(row => (
              <Link key={row.item_id} to={`/artifacts/${row.item_id}`} className="version-char glass">
                <Img name={row.flower_image} alt={row.artifact_name} rounded={16} />
                <strong>{row.artifact_name}</strong>
                <StarRating value={row.artifact_rarity || 5} className="stars" />
              </Link>
            ))}
          </div>
        </section>
      ) : null}

      {materials.length ? (
        <section>
          <SectionTitle kicker="New Items">新增物品</SectionTitle>
          <div className="version-weapon-grid">
            {materials.map(row => (
              <Link key={row.item_id} to={`/materials/${row.item_id}`} className="version-weapon glass">
                <Img name={row.material_image} alt={row.material_name} rounded={14} />
                <div><strong>{row.material_name}</strong><span className="muted tiny">{MATERIAL_TYPES[row.material_type] || row.material_type || '物品'}</span></div>
              </Link>
            ))}
          </div>
        </section>
      ) : null}

      {wishes.data?.length ? (
        <section>
          <SectionTitle kicker="Banners">版本祈愿</SectionTitle>
          <div className="stack-sm">
            {wishes.data.map(row => {
              const images = parseJson(row.banner_image, [])
              const image = Array.isArray(images) ? images[0] : row.banner_image
              return (
                <Link key={row.id} to={`/wishes/${row.id}`} className="banner-row glass">
                  {image ? <Img name={image} alt={row.banner_name || row.name_zh} rounded={14} /> : <div className="banner-row-fallback" />}
                  <div>
                    <strong>{row.banner_name || row.name_zh || `第 ${row.phase} 期祈愿`}</strong>
                    <p className="muted tiny">{row.start_date} → {row.end_date}</p>
                  </div>
                  <span className="chevron">›</span>
                </Link>
              )
            })}
          </div>
        </section>
      ) : null}

      {wallpapers.length ? (
        <section>
          <SectionTitle kicker="Wallpapers" action={<span className="muted tiny">点击放大</span>}>版本壁纸</SectionTitle>
          <div className="wallpaper-strip" data-no-swipe>
            {wallpapers.map(name => (
              <button key={name} type="button" className="wallpaper-item" onClick={() => setLightbox(name)} aria-label={`放大查看 ${name}`}>
                <Img name={name} alt={name} rounded={16} />
                <span className="wallpaper-zoom"><Maximize2 size={12} /></span>
              </button>
            ))}
          </div>
        </section>
      ) : null}

      <PhotoViewer open={Boolean(lightbox)} name={lightbox} title="版本壁纸" onClose={() => setLightbox(null)} />
    </div>
  )
}
