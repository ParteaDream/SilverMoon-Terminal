import { useMemo } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { useData, useQuery, useQueryOne } from '../lib/DataProvider'
import { Empty, Img, Loading, PageHeader, SectionTitle } from '../components/ui'
import { parseJson } from '../lib/format'

const TYPE_LABELS = {
  'character-event': '角色活动祈愿',
  'weapon-event': '武器活动祈愿',
  standard: '常驻祈愿',
  beginner: '新手祈愿',
  chronicled: '集录祈愿',
}

export default function WishDetailPage() {
  const { id } = useParams()
  const navigate = useNavigate()
  const { ready } = useData()
  const { data: row, loading } = useQueryOne('SELECT * FROM wishes WHERE id = ?', [Number(id)])
  const banners = useQuery('SELECT * FROM wish_banners WHERE wish_id = ? ORDER BY sort_order, id', [Number(id)])

  const bannerIds = useMemo(() => (banners.data || []).map(banner => banner.id), [banners.data])
  const items = useQuery(
    `SELECT i.banner_id, i.item_type, i.rarity, i.sort_order,
       c.name_zh AS character_name, c.card_art, c.splash_art,
       w.name_zh AS weapon_name, w.simple_art, w.image AS weapon_image
     FROM wish_banner_items i
     LEFT JOIN characters c ON i.item_type = 'character' AND c.id = i.item_id
     LEFT JOIN weapons w ON i.item_type = 'weapon' AND w.id = i.item_id
     WHERE i.banner_id IN (${bannerIds.length ? bannerIds.map(() => '?').join(',') : 'NULL'})
     ORDER BY i.sort_order, i.id`,
    bannerIds,
    { enabled: ready && bannerIds.length > 0 },
  )

  if (!ready || loading) return <Loading progress={0.7} />
  if (!row) return <><PageHeader title="祈愿" back onBack={() => navigate(-1)} /><Empty title="没有找到这次祈愿" /></>

  const groupedItems = bannerId => (items.data || []).filter(item => item.banner_id === bannerId)

  return (
    <div className="screen">
      <PageHeader title={row.name_zh || `版本 ${row.version} 祈愿`} subtitle="Wish" back onBack={() => navigate(-1)} />
      <section className="wish-detail-hero glass">
        <span className="hero-eyebrow">Version {row.version} · Phase {row.phase}</span>
        <h1>{row.name_zh || TYPE_LABELS[row.banner_type]}</h1>
        <p className="muted small">{row.start_date} → {row.end_date}</p>
        <span className="badge gold mt-2">{TYPE_LABELS[row.banner_type] || row.banner_type}</span>
      </section>

      {(banners.data || []).map((banner, index) => {
        const images = parseJson(banner.banner_image, [])
        const image = Array.isArray(images) ? images[0] : banner.banner_image
        const list = groupedItems(banner.id)
        return (
          <section key={banner.id} className="mt-4">
            <SectionTitle kicker={`Banner ${index + 1}`}>{banner.name_zh || `第 ${index + 1} 期卡池`}</SectionTitle>
            {image ? <Img name={image} alt={banner.name_zh} rounded={20} className="wish-banner-img" /> : null}
            <div className="wish-item-grid mt-3">
              {list.map(item => (
                <div key={`${item.banner_id}-${item.sort_order}-${item.character_name || item.weapon_name}`} className={`wish-item glass rarity-frame-${item.rarity}`}>
                  <Img name={item.card_art || item.splash_art || item.simple_art || item.weapon_image} alt={item.character_name || item.weapon_name} rounded={0} />
                  <span>{item.character_name || item.weapon_name || '未知'}</span>
                </div>
              ))}
              {!list.length ? <p className="muted small">暂无 UP 记录。</p> : null}
            </div>
          </section>
        )
      })}

      {!banners.data?.length ? <Empty title="这次祈愿暂无卡池数据" /> : null}
      <Link to="/wishes" className="load-more glass">返回祈愿档案</Link>
    </div>
  )
}
