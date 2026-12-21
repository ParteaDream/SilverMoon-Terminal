import { useNavigate, useParams } from 'react-router-dom'
import { useData, useQuery, useQueryOne } from '../lib/DataProvider'
import { Empty, Img, Loading, PageHeader, RichText, Stat } from '../components/ui'
import StarRating from '../components/StarRating'

export default function FoodDetailPage() {
  const { id } = useParams()
  const navigate = useNavigate()
  const { ready } = useData()
  const { data: row, loading } = useQueryOne('SELECT * FROM foods WHERE id = ?', [Number(id)])
  const variants = useQuery('SELECT * FROM food_variants WHERE food_id = ? ORDER BY kind, id', [Number(id)])
  const materials = useQuery(
    `SELECT fm.quantity, m.name_zh, m.image
     FROM food_materials fm LEFT JOIN materials m ON m.id = fm.material_id
     WHERE fm.food_id = ? ORDER BY fm.id`,
    [Number(id)],
  )

  if (!ready || loading) return <Loading progress={0.7} />
  if (!row) return <><PageHeader title="食物" back onBack={() => navigate(-1)} /><Empty title="没有找到这道食物" /></>

  return (
    <div className="screen">
      <PageHeader title={row.name_zh} subtitle="Food" back onBack={() => navigate(-1)} />
      <section className={`food-hero glass rarity-bg-${row.rarity}`}>
        <Img name={row.image} alt={row.name_zh} rounded={0} fit="contain" className="food-hero-art" eager />
        <StarRating value={row.rarity} className="pill-stars" />
        <h1>{row.name_zh}</h1>
        <p className="muted small">{row.name_en}</p>
      </section>

      <div className="stat-grid mt-3">
        <Stat label="类型" value={row.type === 'ingredient' ? '食材' : row.type === 'special' ? '特色料理' : row.type === 'drink' ? '饮品' : '料理'} />
        <Stat label="地区" value={row.region || '—'} />
        <Stat label="类别" value={row.category || '—'} />
      </div>

      {row.effect ? (
        <section className="glass card mt-3">
          <h3 className="mb-2">效果</h3>
          <RichText text={row.effect} />
        </section>
      ) : null}

      {row.description_zh ? (
        <section className="glass card mt-3">
          <h3 className="mb-2">描述</h3>
          <RichText text={row.description_zh} />
        </section>
      ) : null}

      {materials.data?.length ? (
        <section className="glass card mt-3">
          <h3 className="mb-2">所需材料</h3>
          <div className="ingredient-list">
            {materials.data.map(item => (
              <div key={`${item.name_zh}-${item.quantity}`} className="ingredient-row">
                <Img name={item.image} alt={item.name_zh} rounded={10} style={{ width: 38, height: 38 }} />
                <span className="grow">{item.name_zh || '未知材料'}</span>
                <strong>×{item.quantity}</strong>
              </div>
            ))}
          </div>
          {row.recipe_source ? <p className="muted tiny mt-3">获取 · {row.recipe_source}{row.recipe_price ? ` · ${row.recipe_price} 摩拉` : ''}</p> : null}
        </section>
      ) : null}

      {variants.data?.length ? (
        <section className="mt-3">
          <h3 className="mb-2">料理变体</h3>
          <div className="stack-sm">
            {variants.data.map(item => (
              <div key={item.id} className="glass card media-row">
                <div className="media-thumb"><Img name={item.image} alt={item.name_zh} rounded={15} /></div>
                <div className="media-body">
                  <div className="media-title">{item.name_zh}</div>
                  <div className="media-sub">{item.kind === 'suspicious' ? '奇怪的' : item.kind === 'delicious' ? '美味的' : '普通'} · {item.effect || ''}</div>
                </div>
              </div>
            ))}
          </div>
        </section>
      ) : null}
    </div>
  )
}
