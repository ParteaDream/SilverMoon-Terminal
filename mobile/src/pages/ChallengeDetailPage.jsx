import { useMemo, useState } from 'react'
import { useParams } from 'react-router-dom'
import { useData, useQuery, useQueryOne } from '../lib/DataProvider'
import { Empty, Img, Loading, PageHeader, RichText, SectionTitle } from '../components/ui'
import { elementOf, parseJson } from '../lib/format'
import { useBack } from '../lib/useBack'
import { ChevronDown, ChevronUp } from 'lucide-react'
import { parseResistances, resistSegments } from '@shared/utils/perilousResist.js'
import { buildEnemyIndex, formatEnemyHp, prepareEnemyRefs } from '@shared/utils/challengeEnemies.mjs'

const TYPE_LABELS = {
  spiral_abyss: '深境螺旋',
  imaginarium_theater: '幻想真境剧诗',
  perilous_trail: '幽境危战',
}

const DIFFICULTY_LABELS = {
  treacherous: '险恶',
  fearless: '无畏',
  desperate: '绝境',
}

const DIFFICULTY_ORDER = ['desperate', 'fearless', 'treacherous']
const DIFFICULTY_N = { desperate: 'N6', fearless: 'N5', treacherous: 'N4' }

function elementRefs(text) {
  if (!text) return text
  return String(text).replace(/\{(\d+)\}/g, (_, id) => {
    const el = elementOf(Number(id))
    return `[color=${el.color}]${el.name}元素[/color]`
  })
}

function enemyNameHp(raw) {
  if (raw && typeof raw === 'object') {
    return {
      name: raw.name || '未知敌人',
      info: [raw.level ? `Lv.${raw.level}` : '', raw.hp ? `HP ${raw.hp}` : ''].filter(Boolean).join(' · '),
    }
  }
  let text = String(raw || '').trim()
  if (!text) return null
  if (/^[（(]?以下/.test(text) || /^[（(]?坚持战斗/.test(text)) return null
  const level = text.match(/(?:Lv\.?|LV\.?)\s*(\d+)/)?.[1] || ''
  let hp = text.match(/HP\s*[:：]?\s*([\d.,]+)/i)?.[1] || ''
  const trailingHp = text.match(/^(.*?)\s+([\d][\d.,]*)$/)
  if (!hp && trailingHp) {
    hp = trailingHp[2]
    text = trailingHp[1]
  }
  let name = text
    .replace(/\s*(?:Lv\.?|LV\.?)\s*\d*\s*/gi, ' ')
    .replace(/\s*HP\s*[:：]?\s*[\d.,]*\s*/gi, ' ')
    .replace(/\s*[/／]\s*$/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim()
  if (!name || /^[（(]?以下/.test(name)) return null
  name = name.replace(/[•・]/g, '·').replace(/\s*·\s*/g, '·').trim()
  return { name, info: [level ? `Lv.${level}` : '', hp ? `HP ${hp}` : ''].filter(Boolean).join(' · ') }
}

function normalizeEnemyText(value) {
  return String(value || '')
    .replace(/[•・]/g, '·')
    .replace(/^[（(][^）)]*[）)]/, '')
    .replace(/^历经百战的?/, '')
    .replace(/^百战兽众/, '')
    .replace(/\s+/g, '')
    .replace(/[·.\-—_:：()（）\[\]【】]/g, '')
    .trim()
}

const ENEMY_FALLBACK_ICONS = {
  '嵌合海盘兽': 'UI_MonsterIcon_Chimera_Starlutra',
  '匿叶龙': 'UI_MonsterIcon_Natsaurus_Hookwalker_Normal',
  '守望者堕天': 'UI_MonsterIcon_Watcher_Primo_01',
  '镀金旅团白日鸣留': 'UI_MonsterIcon_Eremite_Male_Standard_Polearm',
  '嵌合兽灵箭士': 'UI_MonsterIcon_Volkodlak_Greyhound_Furiosa',
}

function cleanEnemyName(name) {
  return normalizeEnemyText(name)
}

function MonsterMini({ name, info, icon }) {
  return (
    <div className="monster-mini">
      <div className="monster-mini-art">
        <Img name={icon} alt={name} rounded={12} eager />
      </div>
      <strong>{name}</strong>
      {info ? <span>{info}</span> : null}
    </div>
  )
}

function enemyLabel(raw) {
  if (raw && typeof raw === 'object') {
    return `${raw.name || '未知敌人'}${raw.level ? ` · Lv.${raw.level}` : ''}`
  }
  return String(raw || '')
}

function ChallengeStatus({ row }) {
  const now = new Date()
  const start = row.start_date ? new Date(`${row.start_date}T00:00:00`) : null
  const end = row.end_date ? new Date(`${row.end_date}T23:59:59`) : null
  if (start && now < start) return <span className="challenge-status upcoming">未开始</span>
  if (end && now > end) return <span className="challenge-status ended">已结束</span>
  if (start || end) return <span className="challenge-status live">进行中</span>
  return <span className="challenge-status">常驻</span>
}

export default function ChallengeDetailPage() {
  const { id } = useParams()
  const goBack = useBack('/challenges')
  const { ready } = useData()
  const [openGroups, setOpenGroups] = useState(() => new Set(['desperate']))
  const { data: row, loading } = useQueryOne('SELECT * FROM challenges WHERE id = ?', [Number(id)])
  const characters = useQuery('SELECT id,name_zh,card_art FROM characters', [], { enabled: ready })
  const floors = useQuery('SELECT * FROM spiral_abyss_floors WHERE challenge_id = ? ORDER BY chamber_number, half, sort_order', [Number(id)], { enabled: ready && row?.type === 'spiral_abyss' })
  const theater = useQueryOne('SELECT * FROM imaginarium_theater_seasons WHERE challenge_id = ? LIMIT 1', [Number(id)], { enabled: ready && row?.type === 'imaginarium_theater' })
  const bosses = useQuery('SELECT * FROM perilous_trail_bosses WHERE challenge_id = ? ORDER BY difficulty, boss_index, id', [Number(id)], { enabled: ready && row?.type === 'perilous_trail' })
  const enemyRows = useQuery('SELECT id,name_zh,icon,local_image,is_variant,base_id,sort_order FROM enemy_archive', [], { enabled: ready && (row?.type === 'spiral_abyss' || row?.type === 'imaginarium_theater') })
  const appearances = useQuery('SELECT challenge_id,enemy_id,enemy_name,mode,location,level,hp FROM enemy_appearances WHERE challenge_id = ?', [Number(id)], { enabled: ready && row?.type === 'imaginarium_theater' })

  const charMap = useMemo(() => {
    const map = new Map()
    for (const char of characters.data || []) map.set(char.id, char)
    return map
  }, [characters.data])

  const chambers = useMemo(() => {
    const map = new Map()
    for (const floor of floors.data || []) {
      const key = floor.chamber_number
      if (!map.has(key)) map.set(key, [])
      map.get(key).push(floor)
    }
    return [...map.entries()]
  }, [floors.data])

  const enemyIndex = useMemo(() => {
    const byId = new Map()
    const byName = new Map()
    const byClean = new Map()
    const candidates = []
    for (const enemy of enemyRows.data || []) {
      byId.set(String(enemy.id), enemy)
      byName.set(enemy.name_zh, enemy)
      const key = cleanEnemyName(enemy.name_zh)
      if (key) {
        byClean.set(key, enemy)
        candidates.push([key, enemy])
      }
    }
    return { byId, byName, byClean, candidates }
  }, [enemyRows.data])

  const sharedEnemyIndex = useMemo(() => buildEnemyIndex(enemyRows.data || []), [enemyRows.data])

  const resolveEnemy = (name, enemyId) => {
    if (enemyId != null && enemyIndex.byId.has(String(enemyId))) return enemyIndex.byId.get(String(enemyId))
    const exact = enemyIndex.byName.get(name)
    if (exact) return exact
    const clean = cleanEnemyName(name)
    if (clean) {
      const normalized = enemyIndex.byClean.get(clean)
      if (normalized) return normalized
      let best = null
      for (const [key, enemy] of enemyIndex.candidates) {
        if (key.length < 2) continue
        if (!key.includes(clean) && !clean.includes(key)) continue
        if (!best || key.length > best.key.length) best = { key, enemy }
      }
      if (best) return best.enemy
    }
    const alias = ENEMY_FALLBACK_ICONS[normalizeEnemyText(name)] || ENEMY_FALLBACK_ICONS[name] || ENEMY_FALLBACK_ICONS[name?.split('·')[0]]
    if (alias) return { icon: alias, name_zh: name }
    return null
  }

  const bossGroups = useMemo(() => {
    const groups = new Map()
    for (const boss of bosses.data || []) {
      if (!groups.has(boss.difficulty)) groups.set(boss.difficulty, [])
      groups.get(boss.difficulty).push(boss)
    }
    return [...groups.entries()].sort((a, b) => DIFFICULTY_ORDER.indexOf(a[0]) - DIFFICULTY_ORDER.indexOf(b[0]))
  }, [bosses.data])

  if (!ready || loading) return <Loading progress={0.7} />
  if (!row) return <><PageHeader title="挑战" back onBack={goBack} /><Empty title="没有找到这次挑战" /></>

  const theaterData = theater.data
  const recommended = parseJson(theaterData?.recommended_elements, [])
  const opening = parseJson(theaterData?.opening_characters, [])
  const guests = parseJson(theaterData?.special_guests, [])
  const theaterEnemies = parseJson(theaterData?.enemy_config, {})
  const enemyEntries = Object.entries(theaterEnemies)
    .filter(([key, value]) => Array.isArray(value) && !key.endsWith('_hold'))
    .sort((a, b) => Number(a[0].replace(/\D/g, '')) - Number(b[0].replace(/\D/g, '')))
  const theaterEntries = enemyEntries.map(([key, list]) => [
    key,
    prepareEnemyRefs(list, { mode: 'imaginarium_theater', key }, sharedEnemyIndex, appearances.data || []),
  ])

  return (
    <div className="screen">
      <PageHeader title={TYPE_LABELS[row.type] || '挑战'} subtitle={`版本 ${row.version}`} back onBack={goBack} />
      <section className="challenge-hero glass">
        <div className="row wrap">
          <span className="badge" style={{ color: '#ffd6a8', borderColor: 'rgba(255,214,168,.35)' }}>{TYPE_LABELS[row.type] || row.type}</span>
          <ChallengeStatus row={row} />
          <span className="muted tiny">版本 {row.version}</span>
        </div>
        <h1>{row.name_zh || TYPE_LABELS[row.type]}</h1>
        <p className="muted small">{row.start_date || '常驻'} → {row.end_date || '常驻'}</p>
        {row.description_zh ? <RichText className="mt-3" text={elementRefs(row.description_zh)} /> : null}
        {row.upper_buff || row.lower_buff ? (
          <div className="buff-grid mt-3">
            {row.upper_buff ? <div><span>上半 · 地脉异常</span><RichText text={elementRefs(row.upper_buff)} /></div> : null}
            {row.lower_buff ? <div><span>下半 · 地脉异常</span><RichText text={elementRefs(row.lower_buff)} /></div> : null}
          </div>
        ) : null}
        {row.moon_blessing ? <div className="moon-blessing"><span>渊月祝福</span><RichText text={elementRefs(row.moon_blessing)} /></div> : null}
      </section>

      {row.type === 'spiral_abyss' ? (
        <>
          {chambers.map(([chamber, halves]) => (
            <section key={chamber}>
              <SectionTitle kicker="Spiral Abyss" right={`${halves.length} 半场`}>第 {chamber} 层</SectionTitle>
              <div className="stack-sm">
                {halves.map(floor => {
                  const list = parseJson(floor.enemies_data, []).map(raw => {
                    const info = enemyNameHp(raw)
                    if (!info) return null
                    const enemy = resolveEnemy(info.name)
                    return { ...info, icon: enemy?.local_image || enemy?.icon }
                  }).filter(Boolean)
                  return (
                    <div key={floor.id} className="glass card card-tight">
                      <div className="row-between">
                        <strong>第 {floor.chamber_number} 间 · {floor.half === 2 ? '下半' : '上半'}</strong>
                        <span className="muted tiny">敌人 {list.length}</span>
                      </div>
                      <div className="monster-grid mt-2">
                        {list.map((enemy, index) => <MonsterMini key={index} {...enemy} />)}
                        {!list.length ? <span className="muted tiny">暂无敌人记录</span> : null}
                      </div>
                    </div>
                  )
                })}
              </div>
            </section>
          ))}
          {!chambers.length ? <Empty title="暂无深渊楼层数据" /> : null}
        </>
      ) : null}

      {row.type === 'imaginarium_theater' ? (
        <>
          {!theaterData ? <Empty title="暂无剧诗配置" /> : null}
          <section>
            <SectionTitle kicker="Theater" right={`${recommended.length} 种`}>推荐元素</SectionTitle>
            <div className="row wrap">
              {recommended.map(elementId => {
                const el = elementOf(Number(elementId))
                return <span key={elementId} className="detail-tag el" style={{ '--el': el.color }}>{el.name}元素</span>
              })}
              {!recommended.length ? <span className="muted small">暂无推荐元素</span> : null}
            </div>
          </section>
          <section>
            <SectionTitle kicker="Opening" right={`${opening.length} 位`}>开幕角色</SectionTitle>
            <div className="theater-characters">
              {opening.map(charId => {
                const char = charMap.get(charId)
                if (!char) return null
                return (
                  <div key={charId} className="theater-char">
                    <Img name={char.card_art} alt={char.name_zh} rounded={14} />
                    <span>{char.name_zh}</span>
                  </div>
                )
              })}
              {!opening.length ? <span className="muted small">暂无开幕角色</span> : null}
            </div>
          </section>
          <section>
            <SectionTitle kicker="Guests" right={`${guests.length} 位`}>特邀角色</SectionTitle>
            <div className="theater-characters">
              {guests.map(charId => {
                const char = charMap.get(charId)
                if (!char) return null
                return (
                  <div key={charId} className="theater-char">
                    <Img name={char.card_art} alt={char.name_zh} rounded={14} />
                    <span>{char.name_zh}</span>
                  </div>
                )
              })}
              {!guests.length ? <span className="muted small">暂无特邀角色</span> : null}
            </div>
          </section>
          <section>
            <SectionTitle kicker="Enemies" right={`${enemyEntries.length} 组`}>敌人配置</SectionTitle>
            <div className="stack-sm">
              {theaterEntries.map(([key, list]) => (
                <div key={key} className="glass card card-tight">
                  <div className="row-between">
                    <strong>{key.startsWith('round') ? `第 ${key.replace('round', '')} 轮` : key.startsWith('card') ? `卡片 ${key.replace('card', '')}` : key}</strong>
                    <span className="muted tiny">{list.filter(item => item.note === undefined).length} 个</span>
                  </div>
                  <div className="enemy-tags mt-2">
                    <div className="monster-grid">
                      {list.map((enemy, index) => {
                        if (enemy.note !== undefined) return <span key={index} className="badge">{enemy.note || '备注'}</span>
                        const name = enemy.name || enemy.enemy?.name_zh || '未知敌人'
                        const resolved = enemy.enemy || resolveEnemy(name, enemy.enemy_id)
                        const info = [
                          enemy.level ? `Lv.${enemy.level}` : '',
                          enemy.hp != null && enemy.hp !== '' ? `HP ${formatEnemyHp(enemy.hp)}` : '',
                        ].filter(Boolean).join(' · ')
                        return <MonsterMini key={index} name={name} info={info} icon={resolved?.local_image || resolved?.icon} />
                      })}
                    </div>
                  </div>
                </div>
              ))}
              {!theaterEntries.length ? <Empty title="暂无敌人配置" /> : null}
            </div>
          </section>
        </>
      ) : null}

      {row.type === 'perilous_trail' ? (
        <section>
          <SectionTitle kicker="Perilous Trail" right={`${bossGroups.length} 个难度`}>强敌</SectionTitle>
          <div className="stack-sm">
            {bossGroups.map(([difficulty, list]) => {
              const isOpen = openGroups.has(difficulty)
              return (
              <div key={difficulty} className="boss-difficulty">
                <button
                  type="button"
                  className="boss-difficulty-title"
                  aria-expanded={isOpen}
                  onClick={() => setOpenGroups(prev => {
                    const next = new Set(prev)
                    if (next.has(difficulty)) next.delete(difficulty)
                    else next.add(difficulty)
                    return next
                  })}
                >
                  <div>
                    <strong>{DIFFICULTY_LABELS[difficulty] || difficulty} <em>{DIFFICULTY_N[difficulty] || ''}</em></strong>
                    <span>{list.length} 只强敌 · {isOpen ? '收起' : '展开'}</span>
                  </div>
                  {isOpen ? <ChevronUp size={18} /> : <ChevronDown size={18} />}
                </button>
                {isOpen ? <div className="stack-sm">
                  {list.map(boss => {
                    const resist = resistSegments(parseResistances(boss.resistances))
                    const fallbackImage = (bosses.data || []).find(item => item.boss_index === boss.boss_index && item.boss_image)?.boss_image
                    const bossImage = boss.boss_image || fallbackImage
                    return (
                      <div key={boss.id} className="glass card boss-card">
                        <div className="row-between">
                          <div className="row">
                            <Img name={bossImage} alt={boss.boss_name} rounded={14} style={{ width: 56, height: 56 }} />
                            <div>
                              <div className="boss-name"><RichText text={boss.boss_name || '未知强敌'} /></div>
                              <p className="muted tiny">{DIFFICULTY_LABELS[boss.difficulty] || boss.difficulty} · Lv.{boss.boss_level || '—'} · HP {boss.boss_hp || '—'}</p>
                            </div>
                          </div>
                          <span className="badge danger">强敌 {boss.boss_index}</span>
                        </div>

                        {resist.length ? (
                          <div className="resist-chips mt-2">
                            {resist.map((item, index) => (
                              <span key={`${item.key}-${index}`} className={`resist-chip ${item.base ? 'base' : ''}`}>
                                {item.all ? '抗性 ' : `${item.name} `}{item.text}
                              </span>
                            ))}
                          </div>
                        ) : null}

                        {boss.advantages ? <div className="boss-trait good"><span>优势</span><RichText text={elementRefs(boss.advantages)} /></div> : null}
                        {boss.disadvantages ? <div className="boss-trait bad"><span>劣势</span><RichText text={elementRefs(boss.disadvantages)} /></div> : null}
                        {boss.details ? <RichText className="mt-2 boss-details" text={elementRefs(boss.details)} /> : null}
                        {boss.hidden_info ? (
                          <div className="boss-hidden mt-2">
                            <span>信息补充</span>
                            <RichText text={elementRefs(boss.hidden_info)} />
                          </div>
                        ) : null}
                      </div>
                    )
                  })}
                </div> : null}
              </div>
              )
            })}
            {!bossGroups.length ? <Empty title="暂无强敌数据" /> : null}
          </div>
        </section>
      ) : null}
    </div>
  )
}
