import { useEffect, useMemo, useRef, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { useData, useQuery } from '../lib/DataProvider'
import { Empty, Img, Loading, PageHeader } from '../components/ui'
import { elementOf } from '../lib/format'

const MONTHS = ['一月', '二月', '三月', '四月', '五月', '六月', '七月', '八月', '九月', '十月', '十一月', '十二月']
const WEEK = ['一', '二', '三', '四', '五', '六', '日']

function daysInMonth(year, month) {
  return new Date(year, month + 1, 0).getDate()
}

export default function BirthdayPage() {
  const navigate = useNavigate()
  const { ready } = useData()
  const { data } = useQuery(
    'SELECT id,name_zh,birthday,card_art,splash_art,element_id,rarity FROM characters WHERE birthday IS NOT NULL AND birthday <> "" ORDER BY birthday, id',
    [], { enabled: ready },
  )
  const now = new Date()
  const [month, setMonth] = useState(now.getMonth())
  const stripRef = useRef(null)
  const year = now.getFullYear()
  const todayKey = `${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`

  const byDay = useMemo(() => {
    const map = new Map()
    const prefix = String(month + 1).padStart(2, '0')
    for (const char of data || []) {
      if (!char.birthday?.startsWith(prefix)) continue
      const day = Number(char.birthday.slice(3, 5))
      if (!map.has(day)) map.set(day, [])
      map.get(day).push(char)
    }
    return map
  }, [data, month])

  const monthChars = useMemo(() => (data || []).filter(char => Number(char.birthday.slice(0, 2)) === month + 1), [data, month])

  useEffect(() => {
    const strip = stripRef.current
    const active = strip?.querySelector('.month-pill.active')
    if (!strip || !active) return
    strip.scrollLeft = active.offsetLeft - strip.clientWidth / 2 + active.clientWidth / 2
  }, [month, ready])

  if (!ready) return <Loading progress={0.6} />

  const firstWeekday = (new Date(year, month, 1).getDay() + 6) % 7
  const totalDays = daysInMonth(year, month)
  const cells = []
  for (let i = 0; i < firstWeekday; i += 1) cells.push(null)
  for (let day = 1; day <= totalDays; day += 1) cells.push(day)

  return (
    <div className="screen birthday-screen">
      <PageHeader title="生日日历" subtitle="Birthday Calendar" back onBack={() => navigate(-1)} />
      <section className="birthday-hero glass">
        <span className="hero-eyebrow">{year} · {MONTHS[month]}</span>
        <h1>{monthChars.length} 位角色在这个月过生日</h1>
        <p className="muted">点选日期或角色卡，查看角色详情。</p>
      </section>

      <div className="month-strip" ref={stripRef}>
        {MONTHS.map((name, index) => (
          <button key={name} type="button" className={`month-pill ${month === index ? 'active' : ''}`} onClick={() => setMonth(index)}>
            {name.replace('月', '')}
          </button>
        ))}
      </div>

      <div className="calendar glass">
        <div className="calendar-week">{WEEK.map(day => <span key={day}>{day}</span>)}</div>
        <div className="calendar-grid">
          {cells.map((day, index) => {
            if (day == null) return <span key={`empty-${index}`} className="calendar-empty" />
            const key = `${String(month + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`
            const chars = byDay.get(day) || []
            const isToday = key === todayKey
            return (
              <div key={day} className={`calendar-day ${isToday ? 'today' : ''} ${chars.length ? 'has-birthday' : ''}`}>
                <span className="calendar-number">{day}</span>
                <div className="calendar-avatars">
                  {chars.slice(0, 3).map(char => (
                    <Link key={char.id} to={`/characters/${char.id}`} title={char.name_zh}>
                      <Img name={char.card_art} alt={char.name_zh} rounded={999} />
                    </Link>
                  ))}
                  {chars.length > 3 ? <span className="calendar-more">+{chars.length - 3}</span> : null}
                </div>
              </div>
            )
          })}
        </div>
      </div>

      <section>
        <div className="row-between mt-4">
          <h2 className="section-title">本月生日</h2>
          <span className="muted tiny">{monthChars.length} 人</span>
        </div>
        {!monthChars.length ? <Empty title="这个月没有角色生日" /> : null}
        <div className="birthday-list">
          {monthChars.map(char => {
            const element = elementOf(char.element_id)
            const day = Number(char.birthday.slice(3, 5))
            const isToday = char.birthday === todayKey
            return (
              <Link key={char.id} to={`/characters/${char.id}`} className={`birthday-row glass ${isToday ? 'today' : ''}`}>
                <span className="birthday-date"><strong>{day}</strong><span>{MONTHS[month]}</span></span>
                <Img name={char.card_art} alt={char.name_zh} rounded={16} />
                <div className="birthday-info">
                  <strong>{char.name_zh}</strong>
                  <span className="muted tiny" style={{ color: element.color }}>{element.name}元素 · {char.rarity}★</span>
                </div>
                {isToday ? <span className="badge gold">今天</span> : <span className="chevron">›</span>}
              </Link>
            )
          })}
        </div>
      </section>
    </div>
  )
}
