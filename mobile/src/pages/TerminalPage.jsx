import { Link } from 'react-router-dom'
import { Cake, LibraryBig, Search, Sparkles, Waves } from 'lucide-react'
import { useData, useQuery } from '../lib/DataProvider'
import { Loading, PageHeader } from '../components/ui'

const APPS = [
  { to: '/terminal/birthday', name: '生日日历', en: 'Birthday', Icon: Cake, tone: '#ffd479', desc: '按月份查看全角色的生日，今天与临近生日一眼可见。' },
  { to: '/terminal/wisehall', name: '智慧宫', en: 'Wise Hall', Icon: LibraryBig, tone: '#bfa7ff', desc: '北陆图书馆、日月全事与认知层，原典与考据一起读。' },
  { to: '/terminal/wish', name: '祈愿捕捉站', en: 'Wish Archive', Icon: Sparkles, tone: '#9ed8ff', desc: '本地抽卡记录统计：出货、保底与欧非曲线。' },
  { to: '/terminal/simulanka', name: '希穆兰卡', en: 'Simulanka', Icon: Waves, tone: '#7ff0d2', desc: '把桌面端的祈愿模拟器带到手机上，横屏演出更佳。' },
  { to: '/search', name: '全局搜索', en: 'Search', Icon: Search, tone: '#d9e3ff', desc: '一次搜索角色、武器、食物、书籍、任务与智慧宫。' },
]

export default function TerminalPage() {
  const { ready } = useData()
  const birthday = useQuery('SELECT birthday FROM characters WHERE birthday IS NOT NULL AND birthday <> ""', [], { enabled: ready })
  const wishes = useQuery('SELECT COUNT(*) AS n FROM wishes', [], { enabled: ready })

  if (!ready) return <Loading progress={0.6} />

  const today = new Date()
  const monthDay = `${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`
  const todayCount = (birthday.data || []).filter(row => row.birthday === monthDay).length

  return (
    <div className="screen terminal-screen">
      <PageHeader title="终端" subtitle="Terminal" />
      <section className="terminal-hero glass">
        <div className="terminal-hero-glow" />
        <span className="hero-eyebrow">SilverMoon · Mobile Terminal</span>
        <h1>信息查询终端</h1>
        <p className="muted">保留最常用的查询工具，去掉与移动端无关的桌面能力。</p>
        <div className="terminal-metrics">
          <div><strong>{todayCount}</strong><span>今日生日</span></div>
          <div><strong>{wishes.data?.[0]?.n || 0}</strong><span>祈愿卡池</span></div>
          <div><strong>3</strong><span>知识库</span></div>
        </div>
      </section>

      <div className="terminal-grid">
        {APPS.map(app => (
          <Link key={app.to} to={app.to} className="terminal-app glass" style={{ '--app-tone': app.tone }}>
            <div className="terminal-icon">
              <app.Icon size={30} strokeWidth={1.5} />
              <i />
            </div>
            <div className="terminal-app-body">
              <div className="row-between"><strong>{app.name}</strong><span className="terminal-app-en">{app.en}</span></div>
              <p className="muted small">{app.desc}</p>
            </div>
            <span className="chevron">›</span>
          </Link>
        ))}
      </div>

      <p className="terminal-note">桌面端的计算器、备忘录、银行等工具未包含在移动版本中。</p>
    </div>
  )
}
