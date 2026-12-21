import { useMemo } from 'react'
import { Link } from 'react-router-dom'
import { useData, useQuery } from '../lib/DataProvider'
import { Empty, Img, Loading, PageHeader, RichText, Segmented } from '../components/ui'
import { usePersistedState } from '../lib/usePersistedState'

const TYPES = {
  spiral_abyss: { label: '深境螺旋', tone: '#9db8ff' },
  imaginarium_theater: { label: '幻想真境剧诗', tone: '#c9a7ff' },
  perilous_trail: { label: '幽境危战', tone: '#ffb59d' },
}

function statusOf(row) {
  const now = new Date()
  const start = row.start_date ? new Date(`${row.start_date}T00:00:00`) : null
  const end = row.end_date ? new Date(`${row.end_date}T23:59:59`) : null
  if (start && now < start) return { cls: 'upcoming', label: '未开始' }
  if (end && now > end) return { cls: 'ended', label: '已结束' }
  if (start || end) return { cls: 'live', label: '进行中' }
  return { cls: '', label: '常驻' }
}

export default function ChallengesPage() {
  const { ready } = useData()
  const { data } = useQuery('SELECT id,version,type,name_zh,start_date,end_date,description_zh,upper_buff,lower_buff,moon_blessing FROM challenges ORDER BY start_date DESC, id DESC', [], { enabled: ready })
  const { data: bosses } = useQuery('SELECT challenge_id,boss_index,difficulty,boss_name,boss_image FROM perilous_trail_bosses ORDER BY challenge_id, boss_index, id', [], { enabled: ready })
  const [type, setType] = usePersistedState('challenges.type', '')

  const list = useMemo(() => (data || []).filter(row => (type ? row.type === type : true)), [data, type])

  const bossPreview = useMemo(() => {
    const byChallenge = new Map()
    for (const boss of bosses || []) {
      if (!byChallenge.has(boss.challenge_id)) byChallenge.set(boss.challenge_id, [])
      byChallenge.get(boss.challenge_id).push(boss)
    }
    const result = new Map()
    const difficulties = ['desperate', 'fearless', 'treacherous']
    for (const [challengeId, rows] of byChallenge) {
      const preview = []
      for (let index = 1; index <= 3; index += 1) {
        let found = null
        for (const difficulty of difficulties) {
          found = rows.find(boss => boss.boss_index === index && boss.difficulty === difficulty && boss.boss_image)
          if (found) break
        }
        if (!found) {
          for (const difficulty of difficulties) {
            found = rows.find(boss => boss.boss_index === index && boss.difficulty === difficulty)
            if (found) break
          }
        }
        if (found) preview.push(found)
      }
      result.set(String(challengeId), preview)
    }
    return result
  }, [bosses])

  if (!ready) return <Loading progress={0.6} />

  return (
    <div className="screen">
      <PageHeader title="挑战" subtitle="Challenges" right={<span className="topbar-count">{list.length}</span>} />
      <Segmented
        value={type}
        onChange={setType}
        options={[
          { key: '', label: '全部' },
          ...Object.entries(TYPES).map(([key, value]) => ({ key, label: value.label })),
        ]}
      />
      {!list.length ? <Empty title="暂无挑战记录" /> : null}
      <div className="challenge-list mt-3">
        {list.map(row => {
          const meta = TYPES[row.type] || { label: row.type, tone: '#9db8ff' }
          return (
            <Link key={row.id} to={`/challenges/${row.id}`} className="challenge-card glass" style={{ '--tone': meta.tone }}>
              <div className="challenge-accent" />
              <div className="row-between">
                <span className="badge" style={{ color: meta.tone, borderColor: `${meta.tone}55` }}>{meta.label}</span>
                <span className="row" style={{ gap: 6 }}>
                  <span className={`challenge-status ${statusOf(row).cls}`}>{statusOf(row).label}</span>
                  <span className="muted tiny">版本 {row.version}</span>
                </span>
              </div>
              <h3 className="mt-2">{row.name_zh || meta.label}</h3>
              <p className="muted small">{row.start_date} → {row.end_date}</p>
              {row.type === 'perilous_trail' && bossPreview.get(String(row.id))?.length ? (
                <div className="perilous-preview">
                  <div className="perilous-preview-avatars">
                    {bossPreview.get(String(row.id)).map(boss => (
                      <span key={boss.boss_index} className="perilous-preview-avatar">
                        <Img name={boss.boss_image} alt={boss.boss_name} rounded={10} />
                      </span>
                    ))}
                  </div>
                  <span className="muted tiny">N6 / N5 强敌预览</span>
                </div>
              ) : null}
              {row.description_zh || row.moon_blessing || row.upper_buff || row.lower_buff ? (
                <div className="challenge-desc clamp-3"><RichText text={row.description_zh || row.moon_blessing || row.upper_buff || row.lower_buff} /></div>
              ) : null}
            </Link>
          )
        })}
      </div>
    </div>
  )
}
