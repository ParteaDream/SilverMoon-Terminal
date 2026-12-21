import { useMemo } from 'react'
import { Link } from 'react-router-dom'
import { BookOpen, CakeSlice, ChevronRight, Sparkles } from 'lucide-react'
import { useData, useQuery } from '../lib/DataProvider'
import { Img, Loading, PageHeader, SectionTitle } from '../components/ui'
import { UiIcon } from '../components/UiIcon'
import { birthdayText, elementOf, parseJson, todayMonthDay, versionSort } from '../lib/format'

const QUICK = [
  { to: '/characters', label: '角色', icon: 'characters', tone: 'violet' },
  { to: '/weapons', label: '武器', icon: 'weapons', tone: 'gold' },
  { to: '/artifacts', label: '圣遗物', icon: 'artifacts', tone: 'teal' },
  { to: '/foods', label: '食物', icon: 'foods', tone: 'rose' },
  { to: '/books', label: '书籍', icon: 'books', tone: 'violet' },
  { to: '/wishes', label: '祈愿', icon: 'wishes', tone: 'gold' },
  { to: '/enemies', label: '敌情', icon: 'enemies', tone: 'teal' },
  { to: '/terminal', label: '终端', icon: 'terminal', tone: 'rose' },
]

function daysUntil(mmdd, today = new Date()) {
  const [month, day] = String(mmdd || '').split('-').map(Number)
  if (!month || !day) return 999
  const year = today.getFullYear()
  let next = new Date(year, month - 1, day)
  const base = new Date(year, today.getMonth(), today.getDate())
  if (next < base) next = new Date(year + 1, month - 1, day)
  return Math.round((next - base) / 86400000)
}

function localToday() {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

export default function HomePage() {
  const { ready } = useData()
  const counts = useQuery(
    `SELECT (SELECT count(*) FROM characters) AS characters,
            (SELECT count(*) FROM weapons) AS weapons,
            (SELECT count(*) FROM artifacts) AS artifacts,
            (SELECT count(*) FROM foods) AS foods,
            (SELECT count(*) FROM books) AS books,
            (SELECT count(*) FROM enemy_archive) AS enemies,
            (SELECT count(*) FROM wish_banner_items) AS wish_items,
            (SELECT count(*) FROM game_data) AS articles`,
    [], { enabled: ready },
  )
  const characters = useQuery('SELECT id,name_zh,title_zh,birthday,card_art,splash_art,element_id,rarity,release_date FROM characters', [], { enabled: ready })
  const versions = useQuery(
    `SELECT version, MAX(images) AS images, MAX(has_meta) AS has_meta
     FROM (
       SELECT version, images, 1 AS has_meta FROM version_meta
       UNION ALL
       SELECT DISTINCT version, NULL, 0 FROM version_additions
     ) GROUP BY version`,
    [], { enabled: ready },
  )
  const banners = useQuery(
    `SELECT w.id,w.version,w.phase,w.banner_type,w.start_date,w.end_date,
       COALESCE((SELECT b.name_zh FROM wish_banners b WHERE b.wish_id = w.id ORDER BY b.sort_order, b.id LIMIT 1), w.name_zh) AS display_name,
       COALESCE((SELECT b.banner_image FROM wish_banners b WHERE b.wish_id = w.id ORDER BY b.sort_order, b.id LIMIT 1), w.banner_image) AS banner_image
     FROM wishes w WHERE w.start_date <= ? AND (w.end_date IS NULL OR w.end_date >= ?)
     ORDER BY CASE w.banner_type WHEN 'character-event' THEN 0 WHEN 'weapon-event' THEN 1 ELSE 2 END,
       w.start_date DESC, w.id DESC LIMIT 3`,
    [localToday(), localToday()],
    { enabled: ready },
  )

  const latest = useMemo(() => {
    const list = [...(versions.data || [])].sort((a, b) => versionSort(a.version, b.version))
    return list[0] || null
  }, [versions.data])

  const official = useMemo(() => {
    const list = [...(versions.data || [])]
      .filter(item => Number(item.has_meta) === 1)
      .sort((a, b) => versionSort(a.version, b.version))
    return list[0] || null
  }, [versions.data])

  const heroWallpaper = useMemo(() => {
    const images = parseJson(official?.images, [])
    return Array.isArray(images) ? (images[0] || '') : ''
  }, [official])

  const versionTags = useQuery(
    'SELECT tag,color FROM version_tags WHERE version = ? ORDER BY sort_order',
    [latest?.version || ''],
    { enabled: ready && Boolean(latest?.version) },
  )

  const additions = useQuery(
    `SELECT a.item_type, a.item_id, a.sort_order,
       c.name_zh AS character_name, c.card_art, c.rarity AS character_rarity,
       w.name_zh AS weapon_name, w.simple_art, w.image AS weapon_image, w.rarity AS weapon_rarity
     FROM version_additions a
     LEFT JOIN characters c ON a.item_type = 'character' AND c.id = a.item_id
     LEFT JOIN weapons w ON a.item_type = 'weapon' AND w.id = a.item_id
     WHERE a.version = ? ORDER BY a.sort_order, a.id`,
    [latest?.version || ''],
    { enabled: ready && Boolean(latest?.version) },
  )
  const schedule = useQuery(
    'SELECT MIN(start_date) AS start FROM wishes WHERE version = ?',
    [latest?.version || ''],
    { enabled: ready && Boolean(latest?.version) },
  )
  const isPreview = Boolean(latest && !Number(latest.has_meta))
  const changeGroups = useMemo(() => {
    const rows = additions.data || []
    return {
      characters: rows.filter(row => row.item_type === 'character').slice(0, 2),
      weapons: rows.filter(row => row.item_type === 'weapon').slice(0, 3),
    }
  }, [additions.data])
  const changeCounts = useMemo(() => {
    const labels = { character: '角色', weapon: '武器', artifact: '圣遗物', outfit: '衣装', material: '物品', game_data: '数据', wish: '祈愿' }
    const counts = {}
    for (const row of additions.data || []) counts[row.item_type] = (counts[row.item_type] || 0) + 1
    return Object.entries(labels)
      .filter(([type]) => counts[type])
      .map(([type, label]) => ({ label, count: counts[type] }))
  }, [additions.data])

  const today = todayMonthDay()
  const upcoming = useMemo(() => {
    return [...(characters.data || [])]
      .filter(row => row.birthday)
      .map(row => ({ ...row, days: daysUntil(row.birthday) }))
      .sort((a, b) => a.days - b.days)
      .slice(0, 4)
  }, [characters.data])
  const todayList = upcoming.filter(row => row.birthday === today || row.days === 0)
  const currentBanner = (banners.data || [])[0]
  const bannerImage = (() => {
    const raw = currentBanner?.banner_image
    const parsed = parseJson(raw, null)
    if (Array.isArray(parsed)) return parsed[0] || ''
    if (typeof parsed === 'string') return parsed
    return typeof raw === 'string' && !raw.startsWith('[') ? raw : ''
  })()
  const c = counts.data?.[0] || {}
  const now = new Date()
  const dateLabel = `${now.getMonth() + 1} 月 ${now.getDate()} 日`
  const weekday = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'][now.getDay()]

  if (!ready) return <Loading progress={0.4} />

  return (
    <div className="screen">
      <PageHeader title="银月终端" subtitle="SilverMoon · Teyvat Archive" />
      <section className={`hero ${heroWallpaper ? 'has-art' : ''}`}>
        {heroWallpaper ? (
          <Img name={heroWallpaper} alt={`版本 ${official?.version || ''} 壁纸`} className="hero-art" rounded={0} eager />
        ) : (
          <span className="hero-moon" />
        )}
        <span className="hero-eyebrow">A quiet moon over Teyvat</span>
        <h1 className="hero-title">
          提瓦特
          <small>随身资料库</small>
        </h1>
        <div className="hero-meta">
          <span className="hero-stat">{dateLabel} · {weekday}</span>
          <span className="hero-stat">{latest ? `版本 ${latest.version}` : '资料已载入'}</span>
          <span className="hero-stat">{Number(c.characters || 0)} 位角色</span>
        </div>
      </section>

      <div className="quick-grid mt-4">
        {QUICK.map(item => {
          return (
            <Link key={item.to} to={item.to} className="quick-item press">
              <span className={`quick-icon tone-${item.tone}`}><UiIcon name={item.icon} size={21} /></span>
              <span>{item.label}</span>
            </Link>
          )
        })}
      </div>

      {latest ? (
        <>
          <SectionTitle
            kicker="Changelog"
            action={<Link to={`/versions/${latest.version}`} className="changelog-version">版本 {latest.version}{isPreview ? ' · 测试' : ''}</Link>}
          >
            最新游戏版本
          </SectionTitle>
          <section className="changelog-feature glass">
            <div className="changelog-feature-head">
              <div className="changelog-feature-title">
                <span className="hero-eyebrow">Version Archive</span>
                <strong>{latest.version}</strong>
                <span className="muted small">
                  {schedule.data?.[0]?.start ? `${schedule.data[0].start} 起` : isPreview ? '测试服' : '最新版本'} · 新增 {additions.data?.length || 0} 项
                </span>
              </div>
              <span className={`badge ${isPreview ? 'test' : 'gold'}`}>{isPreview ? '测试服' : '最新'}</span>
            </div>
            {(versionTags.data || []).length ? (
              <div className="changelog-tags">
                {(versionTags.data || []).slice(0, 3).map(tag => (
                  <span key={tag.tag} className="version-tag" style={tag.color ? { color: tag.color, borderColor: `${tag.color}55` } : undefined}>{tag.tag}</span>
                ))}
                {isPreview ? <span className="version-tag test">测试服</span> : null}
              </div>
            ) : isPreview ? (
              <div className="changelog-tags"><span className="version-tag test">测试服 · 最终以正式服为准</span></div>
            ) : null}
            <div className="changelog-additions">
              {changeGroups.characters.map(row => (
                <Link key={`character-${row.item_id}`} to={`/characters/${row.item_id}`} className="changelog-addition press">
                  <Img name={row.card_art} alt={row.character_name} rounded={12} />
                  <div>
                    <span>角色</span>
                    <strong>{row.character_name}</strong>
                  </div>
                </Link>
              ))}
              {changeGroups.weapons.map(row => (
                <Link key={`weapon-${row.item_id}`} to={`/weapons/${row.item_id}`} className="changelog-addition press">
                  <Img name={row.simple_art || row.weapon_image} alt={row.weapon_name} rounded={12} />
                  <div>
                    <span>武器</span>
                    <strong>{row.weapon_name}</strong>
                  </div>
                </Link>
              ))}
            </div>
            <div className="changelog-counts">
              {changeCounts.map(item => (
                <span key={item.label}><b>{item.count}</b>{item.label}</span>
              ))}
            </div>
            <Link to={`/versions/${latest.version}`} className="changelog-more">
              查看版本详情
              <ChevronRight size={15} />
            </Link>
          </section>
        </>
      ) : null}

      <SectionTitle
        kicker="Today"
        action={<Link to="/terminal/birthday" className="link">生日日历 <ChevronRight size={13} /></Link>}
      >
        今天与即将到来的生日
      </SectionTitle>
      {todayList.length ? (
        <div className="birthday-feature glass">
          {todayList.slice(0, 3).map(row => (
            <Link key={row.id} to={`/characters/${row.id}`} className="birthday-person press">
              <Img name={row.card_art} alt={row.name_zh} rounded={18} className="birthday-avatar" />
              <div className="grow">
                <strong>{row.name_zh}</strong>
                <span className="muted small">今天生日 · {elementOf(row.element_id).name}元素</span>
              </div>
              <CakeSlice size={18} className="muted" />
            </Link>
          ))}
        </div>
      ) : (
        <div className="birthday-feature glass">
          <div className="birthday-empty">
            <CakeSlice size={20} />
            <span>今天没有角色过生日</span>
          </div>
          {upcoming.slice(0, 3).map(row => (
            <Link key={row.id} to={`/characters/${row.id}`} className="birthday-person press">
              <Img name={row.card_art} alt={row.name_zh} rounded={18} className="birthday-avatar" />
              <div className="grow">
                <strong>{row.name_zh}</strong>
                <span className="muted small">{birthdayText(row.birthday)} · {row.days === 1 ? '明天' : `${row.days} 天后`}</span>
              </div>
              <span className="badge">{row.days === 1 ? '明天' : `${row.days}天`}</span>
            </Link>
          ))}
        </div>
      )}

      <SectionTitle kicker="Wishes" action={<Link to="/wishes" className="link">全部祈愿 <ChevronRight size={13} /></Link>}>
        正在进行
      </SectionTitle>
      {currentBanner ? (
        <Link to={`/wishes/${currentBanner.id}`} className="wish-feature press">
          <Img name={bannerImage} alt={currentBanner.display_name} rounded={24} className="wish-feature-img" />
          <div className="wish-feature-shade" />
          <div className="wish-feature-body">
            <span className="hero-eyebrow">Version {currentBanner.version} · Phase {currentBanner.phase}</span>
            <h3>{currentBanner.display_name || '祈愿卡池'}</h3>
            <span className="small">{currentBanner.end_date ? `至 ${currentBanner.end_date}` : '长期开放'}</span>
          </div>
        </Link>
      ) : (
        <div className="glass card"><span className="muted">当前没有正在进行的祈愿卡池。</span></div>
      )}

      <SectionTitle kicker="Study">静心阅读</SectionTitle>
      <div className="feature-duo">
        <Link to="/terminal/wisehall" className="feature-card glass press wisehall-card">
          <span className="feature-icon"><BookOpen size={20} /></span>
          <strong>智慧宫</strong>
          <p>北陆图书馆、日月全事与认知层，收录提瓦特的历史与传说。</p>
          <span className="badge gold">16 篇章</span>
        </Link>
        <Link to="/data" className="feature-card glass press">
          <span className="feature-icon"><Sparkles size={20} /></span>
          <strong>游戏机制</strong>
          <p>{Number(c.articles || 0)} 篇机制与计算笔记，从伤害公式到元素反应。</p>
          <span className="badge">{Number(c.articles || 0)} 篇</span>
        </Link>
      </div>

      <footer className="home-foot">
        <span className="moon-dot" />
        <span>{Number(c.characters || 0)} 角色 · {Number(c.weapons || 0)} 武器 · {Number(c.foods || 0)} 食物 · {Number(c.enemies || 0)} 敌情</span>
      </footer>
    </div>
  )
}
