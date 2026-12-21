import { Link } from 'react-router-dom'
import { CakeSlice, ChevronRight, Search, Sparkles } from 'lucide-react'
import { useData, useQuery } from '../lib/DataProvider'
import { Loading, PageHeader, SectionTitle } from '../components/ui'
import { UiIcon } from '../components/UiIcon'

const GROUPS = [
  {
    kicker: 'Characters & Equipment',
    title: '角色与装备',
    items: [
      { to: '/characters', label: '角色', desc: '属性、天赋、命之座与故事', ui: 'characters', key: 'characters', tone: 'violet' },
      { to: '/weapons', label: '武器', desc: '突破属性、精炼与背景故事', ui: 'weapons', key: 'weapons', tone: 'gold' },
      { to: '/artifacts', label: '圣遗物', desc: '套装效果、部位与故事', ui: 'artifacts', key: 'artifacts', tone: 'teal' },
      { to: '/materials', label: '素材', desc: '突破、天赋与烹饪材料', ui: 'inventory', key: 'materials', tone: 'rose' },
    ],
  },
  {
    kicker: 'World & Records',
    title: '世界与记录',
    items: [
      { to: '/foods', label: '食物', desc: '食谱、效果与特色料理', ui: 'foods', key: 'foods', tone: 'rose' },
      { to: '/books', label: '书籍', desc: '书页、作者与全文', ui: 'books', key: 'books', tone: 'gold' },
      { to: '/enemies', label: '敌情', desc: '属性、抗性与掉落', ui: 'enemies', key: 'enemies', tone: 'teal' },
      { to: '/challenges', label: '挑战', desc: '深境螺旋、幻想真境与幽境', ui: 'challenges', key: 'challenges', tone: 'violet' },
    ],
  },
  {
    kicker: 'Archive',
    title: '档案与速览',
    items: [
      { to: '/quests', label: '旅记', desc: '任务章节与剧情步骤', ui: 'quests', key: 'quests', tone: 'gold' },
      { to: '/wishes', label: '祈愿', desc: '历史卡池与 UP 记录', ui: 'wishes', key: 'wishes', tone: 'violet' },
      { to: '/versions', label: '版本', desc: '版本标签与新增内容', ui: 'changelog', key: 'versions', tone: 'teal' },
      { to: '/data', label: '数据', desc: '机制、公式与游戏笔记', ui: 'data', key: 'data', tone: 'rose' },
      { to: '/websites', label: '站点', desc: '常用工具与资料站', ui: 'websites', key: 'websites', tone: 'gold' },
    ],
  },
  {
    kicker: 'Terminal Apps',
    title: '终端应用',
    items: [
      { to: '/terminal/birthday', label: '生日日历', desc: '全年角色生日一览', icon: CakeSlice, key: 'birthday', tone: 'rose' },
      { to: '/terminal/wisehall', label: '智慧宫', desc: '北陆图书馆与日月全事', ui: 'books', key: 'wisehall', tone: 'gold' },
      { to: '/terminal/wish', label: '祈愿捕捉站', desc: '本地祈愿记录与统计', ui: 'wishes', key: 'wishlog', tone: 'violet' },
      { to: '/terminal/simulanka', label: '希穆兰卡', desc: '桌面上的小小箱庭', icon: Sparkles, key: 'simulanka', tone: 'teal' },
    ],
  },
]

const COUNT_SQL = `SELECT
  (SELECT count(*) FROM characters) AS characters,
  (SELECT count(*) FROM weapons) AS weapons,
  (SELECT count(*) FROM artifacts) AS artifacts,
  (SELECT count(*) FROM materials) AS materials,
  (SELECT count(*) FROM foods) AS foods,
  (SELECT count(*) FROM books) AS books,
  (SELECT count(*) FROM enemy_archive) AS enemies,
  (SELECT count(*) FROM challenges) AS challenges,
  (SELECT count(*) FROM quest_catalog WHERE title NOT LIKE '%$HIDDEN%') AS quests,
  (SELECT count(*) FROM wishes) AS wishes,
  (SELECT count(*) FROM version_meta) AS versions,
  (SELECT count(*) FROM game_data) AS data,
  (SELECT count(*) FROM websites) AS websites,
  (SELECT count(*) FROM characters WHERE birthday IS NOT NULL) AS birthday,
  (SELECT count(*) FROM wisehall_pages) AS wisehall`

export default function LibraryPage() {
  const { ready } = useData()
  const { data } = useQuery(COUNT_SQL, [], { enabled: ready })
  const counts = data?.[0] || {}
  if (!ready) return <Loading progress={0.6} />

  return (
    <div className="screen">
      <PageHeader title="资料库" subtitle="Library" right={<Link to="/search" className="icon-btn" aria-label="搜索"><Search size={18} /></Link>} />
      <p className="page-lead">
        提瓦特的角色、装备与世界记录，已整理为可离线翻阅的随身档案。
      </p>

      <Link to="/search" className="search-field glass mt-4" style={{ display: 'flex' }}>
        <Search size={17} />
        <span className="muted grow">搜索角色、武器、书籍、敌情…</span>
      </Link>

      {GROUPS.map(group => (
        <section key={group.title}>
          <SectionTitle kicker={group.kicker}>{group.title}</SectionTitle>
          <div className="library-group glass">
            {group.items.map(item => {
              const Icon = item.icon
              const count = counts[item.key]
              return (
                <Link key={item.to} to={item.to} className="library-row">
                  <span className={`library-icon tone-${item.tone}`}>
                    {item.ui ? <UiIcon name={item.ui} size={20} /> : <Icon size={19} strokeWidth={1.85} />}
                  </span>
                  <span className="grow">
                    <strong>{item.label}</strong>
                    <small>{item.desc}</small>
                  </span>
                  {count != null ? <span className="library-count">{count}</span> : null}
                  <ChevronRight size={16} className="muted" />
                </Link>
              )
            })}
          </div>
        </section>
      ))}

      <div className="library-note glass">
        <Sparkles size={17} />
        <p>所有资料均保存在设备本地，无网络时也能查阅。图片来自游戏内素材，仅用于个人研究与整理。</p>
      </div>
    </div>
  )
}
