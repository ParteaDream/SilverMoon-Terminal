import { useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { useData, useQuery } from '../lib/DataProvider'
import { Chip, Empty, Img, Loading, PageHeader, SearchField } from '../components/ui'
import { usePersistedState } from '../lib/usePersistedState'

const TYPES = [
  { key: 'aq', label: '魔神任务' },
  { key: 'lq', label: '传说任务' },
  { key: 'iq', label: '邀约事件' },
  { key: 'wq', label: '世界任务' },
  { key: 'eq', label: '活动任务' },
  { key: 'oq', label: '其他' },
]

export default function QuestsPage() {
  const { ready } = useData()
  const { data } = useQuery('SELECT id,type,chapter_num,title,icon,image_title,quest_count,step_count,line_count FROM quest_catalog WHERE title NOT LIKE \'%$HIDDEN%\' ORDER BY id', [], { enabled: ready })
  const [query, setQuery] = useState('')
  const [type, setType] = usePersistedState('quests.type', 'aq')
  const [limit, setLimit] = usePersistedState('quests.limit', 80)

  const counts = useMemo(() => {
    const map = {}
    for (const row of data || []) map[row.type] = (map[row.type] || 0) + 1
    return map
  }, [data])

  const list = useMemo(() => {
    const keyword = query.trim().toLowerCase()
    return (data || [])
      .filter(row => !type || row.type === type)
      .filter(row => !keyword || String(row.title || '').toLowerCase().includes(keyword) || String(row.chapter_num || '').toLowerCase().includes(keyword))
  }, [data, query, type])

  if (!ready) return <Loading progress={0.6} />

  return (
    <div className="screen">
      <PageHeader title="旅记" subtitle="Quest Archive" right={<span className="topbar-count">{list.length}</span>} />
      <p className="page-lead">按章节翻阅提瓦特的旅途。任务文本以章节为单位按需载入，不占用首屏流量。</p>
      <div className="mt-3"><SearchField value={query} onChange={value => { setQuery(value); setLimit(80) }} placeholder="搜索任务章节" /></div>
      <div className="chip-row mt-3">
        {TYPES.map(item => (
          <Chip key={item.key} active={type === item.key} onClick={() => { setType(item.key); setLimit(80) }}>
            {item.label}{counts[item.key] ? <span className="seg-count">{counts[item.key]}</span> : null}
          </Chip>
        ))}
      </div>

      {!list.length ? <Empty title="没有找到任务章节" /> : null}
      <div className="quest-list mt-2">
        {list.slice(0, limit).map(row => (
          <Link key={row.id} to={`/quests/${row.id}`} className="quest-row glass">
            <div className="quest-index">{String(row.chapter_num || '').replace(/^第?[零一二三四五六七八九十百千0-9]+[章幕]?\s*/, '').slice(0, 2) || '旅'}</div>
            <div className="grow">
              <strong>{row.title}</strong>
              <p>{row.chapter_num || TYPES.find(item => item.key === row.type)?.label}</p>
              <span className="quest-stats">{row.quest_count || 0} 任务 · {row.step_count || 0} 步骤 · {row.line_count || 0} 句</span>
            </div>
            {row.icon ? <Img name={row.icon} rounded={12} style={{ width: 48, height: 48 }} /> : null}
          </Link>
        ))}
      </div>
      {list.length > limit ? (
        <button type="button" className="load-more glass" onClick={() => setLimit(value => value + 100)}>
          继续展开 · 还有 {list.length - limit} 章
        </button>
      ) : null}
    </div>
  )
}
