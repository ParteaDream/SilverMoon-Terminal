import { useEffect, useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useData, useQuery } from '../lib/DataProvider'
import { Empty, Img, Loading, PageHeader, Segmented } from '../components/ui'
import { fmtNumber } from '../lib/format'

const GACHA_TYPES = {
  100: { label: '常驻', tone: '#9ed8ff' },
  200: { label: '角色活动', tone: '#ffd479' },
  300: { label: '武器活动', tone: '#ff9d9d' },
  400: { label: '集录', tone: '#c7b3ff' },
  500: { label: '新手', tone: '#8ee6b0' },
}

function loadGacha() {
  return fetch('./data/gacha.json').then(response => {
    if (!response.ok) throw new Error(`gacha.json ${response.status}`)
    return response.json()
  })
}

export default function WishViewerPage() {
  const navigate = useNavigate()
  const { ready } = useData()
  const { data: characterRows } = useQuery('SELECT name_zh, card_art FROM characters', [], { enabled: ready })
  const { data: weaponRows } = useQuery('SELECT name_zh, simple_art, image FROM weapons', [], { enabled: ready })
  const [gacha, setGacha] = useState(null)
  const [error, setError] = useState('')
  const [uid, setUid] = useState('')
  const [type, setType] = useState('')

  useEffect(() => {
    let alive = true
    loadGacha().then(data => {
      if (!alive) return
      setGacha(data)
      setUid(data.archives?.[0]?.uid || data.items?.[0]?.uid || '')
    }).catch(err => alive && setError(err.message))
    return () => { alive = false }
  }, [])

  const pulls = useMemo(() => {
    const list = (gacha?.items || []).filter(item => (!uid || item.uid === uid) && (!type || String(item.gacha_type) === type))
    return [...list].sort((a, b) => String(a.time).localeCompare(String(b.time)) || String(a.id).localeCompare(String(b.id)))
  }, [gacha, uid, type])

  const stats = useMemo(() => {
    let five = 0
    let four = 0
    let pity = 0
    const fiveStars = []
    const byRank = { 5: 0, 4: 0, 3: 0 }
    for (const item of pulls) {
      pity += 1
      const rank = Number(item.rank_type)
      byRank[rank] = (byRank[rank] || 0) + 1
      if (rank === 5) {
        five += 1
        fiveStars.push({ ...item, pity })
        pity = 0
      } else if (rank === 4) {
        four += 1
      }
    }
    const average = fiveStars.length ? (fiveStars.reduce((sum, item) => sum + item.pity, 0) / fiveStars.length) : 0
    const names = new Map()
    for (const item of fiveStars) names.set(item.name, (names.get(item.name) || 0) + 1)
    return { five, four, fiveStars: fiveStars.reverse(), byRank, average, names: [...names.entries()].sort((a, b) => b[1] - a[1]), total: pulls.length }
  }, [pulls])

  if (!ready) return <Loading progress={0.7} />
  if (error) return <><PageHeader title="祈愿捕捉站" back onBack={() => navigate(-1)} /><Empty title="抽卡数据读取失败" hint={error} /></>
  if (!gacha) return <Loading progress={0.8} label="正在读取本地抽卡记录…" />

  const artByName = new Map()
  for (const row of characterRows || []) artByName.set(row.name_zh, row.card_art)
  for (const row of weaponRows || []) artByName.set(row.name_zh, row.image || row.simple_art)
  const accounts = [...(gacha.archives || []), ...(gacha.accounts || [])].filter((item, index, list) => item.uid && list.findIndex(other => other.uid === item.uid) === index)

  return (
    <div className="screen wish-viewer-screen">
      <PageHeader title="祈愿捕捉站" subtitle="Local Wish Records" back onBack={() => navigate(-1)} />

      <div className="chip-row">
        {accounts.map(account => (
          <button key={account.uid} type="button" className={`chip ${uid === account.uid ? 'active' : ''}`} onClick={() => setUid(account.uid)}>
            {account.nickname || account.uid}
          </button>
        ))}
      </div>

      <section className="wish-summary glass">
        <div className="wish-summary-main">
          <span className="hero-eyebrow">总抽数</span>
          <strong>{fmtNumber(stats.total)}</strong>
          <span className="muted tiny">{accounts.find(item => item.uid === uid)?.nickname || uid}</span>
        </div>
        <div className="wish-summary-grid">
          <div><span>五星</span><strong className="gold-text">{stats.five}</strong></div>
          <div><span>四星</span><strong className="purple-text">{stats.four}</strong></div>
          <div><span>平均出金</span><strong>{stats.average ? stats.average.toFixed(1) : '—'}</strong></div>
        </div>
        <div className="rank-bar">
          <span style={{ width: `${stats.total ? (stats.byRank[5] / stats.total) * 100 : 0}%` }} className="rank-five" />
          <span style={{ width: `${stats.total ? (stats.byRank[4] / stats.total) * 100 : 0}%` }} className="rank-four" />
          <span className="rank-three" />
        </div>
      </section>

      <Segmented
        value={type}
        onChange={setType}
        options={[{ key: '', label: '全部' }, ...Object.entries(GACHA_TYPES).map(([key, value]) => ({ key, label: value.label }))]}
      />

      <section>
        <div className="row-between mt-4"><h2 className="section-title">五星记录</h2><span className="muted tiny">按时间倒序</span></div>
        {!stats.fiveStars.length ? <Empty title="还没有五星记录" /> : null}
        <div className="five-star-list">
          {stats.fiveStars.map(item => (
            <div key={item.id} className="five-star-row glass">
              <span className={`five-star-rank rank-${item.rank_type}`}>★5</span>
              <Img name={artByName.get(item.name)} alt={item.name} rounded={12} />
              <div><strong>{item.name}</strong><p className="muted tiny">{item.time} · {GACHA_TYPES[item.gacha_type]?.label || item.gacha_type}</p></div>
              <span className="pity-pill">{item.pity} 抽</span>
            </div>
          ))}
        </div>
      </section>

      {stats.names.length ? (
        <section>
          <h2 className="section-title">五星分布</h2>
          <div className="five-name-grid">
            {stats.names.map(([name, count]) => (
              <div key={name} className="five-name glass"><span>{name}</span><strong>×{count}</strong></div>
            ))}
          </div>
        </section>
      ) : null}

      {gacha.simArchives?.length ? (
        <section>
          <h2 className="section-title">模拟存档</h2>
          <div className="stack-sm">
            {gacha.simArchives.map(archive => (
              <div key={archive.id} className="glass card card-tight row-between">
                <div><strong>{archive.name}</strong><p className="muted tiny">{archive.updated_at}</p></div>
                <span className="badge">只读</span>
              </div>
            ))}
          </div>
        </section>
      ) : null}
    </div>
  )
}
