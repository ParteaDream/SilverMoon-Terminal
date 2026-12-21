import { useNavigate, useParams } from 'react-router-dom'
import { useData, useQueryOne } from '../lib/DataProvider'
import { Empty, Img, Loading, PageHeader, RichText, SectionTitle } from '../components/ui'
import { fmtNumber, parseJson } from '../lib/format'
import { ENEMY_LEVEL, enemyStats, guideSections } from '../lib/enemyStats'

function dropText(item) {
  if (typeof item === 'string') return item
  if (!item) return ''
  const name = item.name || item.item
  if (name) return name
  // alioth 的 drops 实际是元素能量掉落：hp 为触发血量百分比，amount 为能量数量。
  if (item.hp != null || item.amount != null) {
    const stage = item.hp == null ? '' : item.hp === 0 ? '击败时' : `${item.hp}% 血量`
    const amount = item.amount == null ? '' : `元素能量 +${item.amount}`
    return [stage, amount].filter(Boolean).join(' · ')
  }
  return ''
}

function ResistanceList({ value }) {
  const list = parseJson(value, [])
  if (!Array.isArray(list) || !list.length) return <span className="muted">—</span>
  return (
    <div className="res-list">
      {list.map((item, index) => {
        if (typeof item === 'string') return <span key={index} className="chip tiny">{item}</span>
        return (
          <span key={index} className="chip tiny">
            {item.element || item.type || item.name} {item.value != null ? `${item.value}` : ''}
          </span>
        )
      })}
    </div>
  )
}

export default function EnemyDetailPage() {
  const { id } = useParams()
  const navigate = useNavigate()
  const { ready } = useData()
  const { data: row, loading } = useQueryOne('SELECT * FROM enemy_archive WHERE id = ?', [Number(id)])

  if (!ready || loading) return <Loading progress={0.7} />
  if (!row) return <><PageHeader title="敌情" back onBack={() => navigate(-1)} /><Empty title="没有找到这个敌人" /></>

  const tutorial = parseJson(row.tutorial, [])
  const drops = parseJson(row.drops, [])
  const dropItems = Array.isArray(drops) ? drops.map(dropText).filter(Boolean) : []
  const isEnergyDrop = Array.isArray(drops) && drops.some(item => item && typeof item === 'object' && ('hp' in item || 'amount' in item))
  const immune = parseJson(row.immune, [])
  const stats = enemyStats(row)
  const guides = guideSections(row.guide)

  return (
    <div className="screen">
      <PageHeader title={row.name_zh} subtitle={row.name_en || 'Enemy'} back onBack={() => navigate(-1)} />
      <section className="enemy-hero glass">
        <Img name={row.local_image || row.icon} alt={row.name_zh} rounded={20} />
        <div>
          <span className="badge danger">{row.category}</span>
          <h1>{row.name_zh}</h1>
          {row.title ? <p className="muted">{row.title}</p> : null}
          <div className="row wrap mt-2">
            {row.element ? <span className="detail-tag">{row.element}</span> : null}
            <span className="detail-tag">Lv.{ENEMY_LEVEL}</span>
            {row.is_variant ? <span className="badge">变体</span> : null}
          </div>
        </div>
      </section>

      <div className="stat-grid mt-3">
        <div className="glass stat"><span>生命值 · Lv.{ENEMY_LEVEL}</span><strong>{fmtNumber(stats.hp)}</strong><em className="stat-note">系数 {row.hp ?? '—'}{row.category === '地方传奇' ? ' · 地方传奇×2' : ''}</em></div>
        <div className="glass stat"><span>攻击力 · Lv.{ENEMY_LEVEL}</span><strong>{fmtNumber(stats.atk)}</strong><em className="stat-note">系数 {row.atk ?? '—'}</em></div>
      </div>

      <section>
        <SectionTitle kicker="Resistance">抗性</SectionTitle>
        <div className="glass card card-tight">
          <div className="kv-row"><span>基础抗性</span><ResistanceList value={row.res_base} /></div>
          <div className="kv-row"><span>状态抗性</span><ResistanceList value={row.res_states} /></div>
          <div className="kv-row"><span>免疫</span>{immune.length ? <div className="res-list">{immune.map((item, index) => <span key={index} className="chip tiny">{typeof item === 'string' ? item : item.name || item.element}</span>)}</div> : <span className="muted">—</span>}</div>
        </div>
      </section>

      {row.description ? <section><SectionTitle kicker="Codex">图鉴描述</SectionTitle><div className="glass card"><RichText text={row.description} /></div></section> : null}
      {guides.length ? (
        <section>
          <SectionTitle kicker="Guide">攻略提示</SectionTitle>
          <div className="stack-sm">
            {guides.map((guide, index) => (
              <div key={`${guide.title}-${index}`} className="glass card card-tight">
                <strong>{guide.title}</strong>
                <RichText className="mt-2" text={guide.lines.join('\n')} />
              </div>
            ))}
          </div>
        </section>
      ) : null}
      {Array.isArray(tutorial) && tutorial.length ? (
        <section>
          <SectionTitle kicker="Tutorial">机制</SectionTitle>
          <div className="stack-sm">
            {tutorial.map((item, index) => (
              <div key={index} className="glass card card-tight">
                <strong>{item.title || `机制 ${index + 1}`}</strong>
                <RichText className="mt-2" text={item.content || item.text || ''} />
              </div>
            ))}
          </div>
        </section>
      ) : null}
      {dropItems.length ? (
        <section>
          <SectionTitle kicker={isEnergyDrop ? 'Energy Drops' : 'Drops'}>{isEnergyDrop ? '能量掉落' : '掉落'}</SectionTitle>
          <div className="chip-row">
            {dropItems.map((item, index) => <span key={index} className="chip">{item}</span>)}
          </div>
        </section>
      ) : null}
    </div>
  )
}
