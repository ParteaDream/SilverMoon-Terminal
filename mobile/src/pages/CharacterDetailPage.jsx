import { useMemo, useState } from 'react'
import { useParams } from 'react-router-dom'
import { ChevronDown, ChevronLeft, ChevronUp, Heart, Maximize2, Sparkles } from 'lucide-react'
import AscensionMaterials from '../components/AscensionMaterials'
import { useData, useQuery, useQueryOne } from '../lib/DataProvider'
import { Empty, Img, Loading, RichText, SectionTitle, Sheet, Stat } from '../components/ui'
import { ascensionStatLabel, birthdayText, elementOf, fmtDate, fmtExactNumber, parseJson, WEAPON_TYPES } from '../lib/format'
import { stripFormatting } from '@shared/utils/stripMarkup.mjs'
import { hdImageUrl, imageUrl } from '../lib/images'
import { useBack } from '../lib/useBack'
import StarRating from '../components/StarRating'
import PhotoViewer from '../components/PhotoViewer'

const TALENT_LABELS = {
  normal_attack: '普通攻击',
  elemental_skill: '元素战技',
  elemental_burst: '元素爆发',
  passive: '固有天赋',
  passive_special: '特殊天赋',
}

const TALENT_ORDER = ['normal_attack', 'elemental_skill', 'elemental_burst', 'passive', 'passive_special']

export default function CharacterDetailPage() {
  const { id } = useParams()
  const goBack = useBack('/characters')
  const { imageMeta, imageHdMeta } = useData()
  const char = useQueryOne('SELECT * FROM characters WHERE id = ?', [Number(id)])
  const talents = useQuery('SELECT * FROM character_talents WHERE character_id = ? ORDER BY sort_order, id', [Number(id)])
  const constellations = useQuery('SELECT * FROM character_constellations WHERE character_id = ? ORDER BY level', [Number(id)])
  const stories = useQuery('SELECT * FROM character_stories WHERE character_id = ? ORDER BY sort_order, id', [Number(id)])
  const outfits = useQuery('SELECT * FROM character_outfits WHERE character_id = ? ORDER BY is_default DESC, id', [Number(id)])
  const relatedEffects = useQuery('SELECT name, content FROM character_related_effects WHERE character_id = ?', [Number(id)])
  const [tab, setTab] = useState('talents')
  const [talentElement, setTalentElement] = useState(null)
  const [constellation, setConstellation] = useState(null)
  const [lightbox, setLightbox] = useState(null)
  const [heroView, setHeroView] = useState(false)
  const [openStories, setOpenStories] = useState(() => new Set())

  const row = char.data
  const isMultiElement = row?.character_type === 'traveler'
  const el = isMultiElement ? { name: '多元素', color: '#cbb8ff' } : elementOf(row?.element_id)
  const gallery = useMemo(() => parseJson(row?.gallery_images, []).filter(Boolean), [row?.gallery_images])
  const heroUrl = row ? (hdImageUrl(imageHdMeta, row.splash_art) || imageUrl(imageMeta, row.splash_art)) : ''
  const noteMap = useMemo(() => {
    const map = {}
    for (const effect of relatedEffects.data || []) {
      const key = stripFormatting(effect.name).trim()
      if (key) map[key] = effect.content
    }
    return map
  }, [relatedEffects.data])
  const multiElements = useMemo(() => {
    if (!isMultiElement) return []
    const ids = [...new Set(
      [...(talents.data || []), ...(constellations.data || [])]
        .map(item => item.element_id)
        .filter(Boolean),
    )]
    const order = [3, 1, 2, 4, 5, 6, 7]
    return ids.sort((a, b) => order.indexOf(a) - order.indexOf(b))
  }, [isMultiElement, talents.data, constellations.data])
  const activeElement = isMultiElement ? (talentElement ?? multiElements[0] ?? null) : null
  const visibleTalents = useMemo(() => {
    const list = talents.data || []
    if (!isMultiElement || !activeElement) return list
    return list.filter(item => !item.element_id || item.element_id === activeElement)
  }, [talents.data, isMultiElement, activeElement])
  const visibleConstellations = useMemo(() => {
    const list = constellations.data || []
    if (!isMultiElement || !activeElement) return list
    return list.filter(item => !item.element_id || item.element_id === activeElement)
  }, [constellations.data, isMultiElement, activeElement])
  const groupedTalents = useMemo(() => {
    return TALENT_ORDER
      .map(type => ({ type, label: TALENT_LABELS[type], items: visibleTalents.filter(item => item.type === type) }))
      .filter(group => group.items.length)
  }, [visibleTalents])

  if (!row && char.loading) return <Loading progress={0.7} label="正在展开角色档案…" />
  if (!row) {
    return (
      <div className="screen">
        <button type="button" className="icon-btn detail-back" onClick={goBack} aria-label="返回"><ChevronLeft size={22} /></button>
        <Empty title="没有找到这位角色" hint="角色档案可能尚未收录。" />
      </div>
    )
  }

  const toggleStory = index => {
    setOpenStories(current => {
      const next = new Set(current)
      if (next.has(index)) next.delete(index)
      else next.add(index)
      return next
    })
  }

  return (
    <div className="screen detail-page">
      <button type="button" className="icon-btn detail-back" onClick={goBack} aria-label="返回">
        <ChevronLeft size={22} />
      </button>

      <section
        className="detail-hero"
        style={{ '--tone': `${el.color}66` }}
      >
        {heroUrl ? <div className="detail-hero-bg" style={{ backgroundImage: `url("${heroUrl}")` }} /> : null}
        <button type="button" className="icon-btn detail-hero-zoom" onClick={() => setHeroView(true)} aria-label="放大查看立绘">
          <Maximize2 size={17} />
        </button>
        <div className="detail-title">
          <h1>{row.name_zh}</h1>
          <span className="detail-title-en">{row.name_en}</span>
        </div>
        <p className="detail-sub">{row.title_zh || '提瓦特居民'} · {WEAPON_TYPES[row.weapon_type_id]?.name || '未知武器'}</p>
        <div className="detail-meta">
          <StarRating value={row.rarity} className="detail-rarity" />
          <span className="detail-chip" style={{ color: el.color, borderColor: `${el.color}66`, background: `${el.color}22` }}>
            {isMultiElement ? '多元素' : `${el.name}元素`}
          </span>
        </div>
        <div className="detail-tags">
          <span className="detail-tag">{row.region_id ? ['', '蒙德', '璃月', '稻妻', '须弥', '枫丹', '纳塔', '至冬', '其他', '挪德卡莱'][row.region_id] : '未知地区'}</span>
          {row.birthday ? <span className="detail-tag">生日 {birthdayText(row.birthday)}</span> : null}
          {row.release_date ? <span className="detail-tag">实装 {fmtDate(row.release_date)}</span> : null}
        </div>
      </section>

      <div className="stat-grid hero-float">
        <Stat label="生命值 Lv.90" value={fmtExactNumber(row.hp_90)} />
        <Stat label="攻击力 Lv.90" value={fmtExactNumber(row.atk_90)} />
        <Stat label="防御力 Lv.90" value={fmtExactNumber(row.def_90)} />
      </div>

      <section className="glass card mt-3">
        <RichText text={row.description_zh} notes={noteMap} />
        <div className="divider" />
        <div className="kv-list">
          <div className="kv"><span>命之座</span><strong>{row.constellation_zh || '—'}</strong></div>
          <div className="kv"><span>所属</span><strong>{row.affiliation || '—'}</strong></div>
          <div className="kv"><span>突破属性</span><strong>{(() => {
            const label = ascensionStatLabel(row.ascension_stat).replace(/%$/, '')
            const value = row.ascension_stats || row.ascension_stat_value
            return `${label || '—'}${value ? ` +${value}` : ''}`
          })()}</strong></div>
          <div className="kv"><span>特色料理</span><strong>{row.dish_name || '—'}</strong></div>
        </div>
      </section>

      {isMultiElement && multiElements.length ? (
        <div className="multi-element-picker glass">
          <span>元素形态</span>
          <div className="row wrap">
            {multiElements.map(elementId => {
              const element = elementOf(elementId)
              return (
                <button
                  key={elementId}
                  type="button"
                  className={activeElement === elementId ? 'on' : ''}
                  onClick={() => setTalentElement(elementId)}
                >
                  {element.name}
                </button>
              )
            })}
          </div>
          <p className="muted tiny mt-2">多元素角色，切换查看对应天赋、命之座与培养素材。</p>
        </div>
      ) : null}

      <AscensionMaterials kind="character" id={row.id} elementId={activeElement} character={row} />

      <div className="segmented mt-4">
        {[
          { key: 'talents', label: '天赋', count: visibleTalents.length },
          { key: 'constellations', label: '命之座', count: visibleConstellations.length },
          { key: 'stories', label: '故事', count: stories.data?.length },
          ...(outfits.data?.length ? [{ key: 'outfits', label: '衣装', count: outfits.data.length }] : []),
          ...(gallery.length ? [{ key: 'gallery', label: '画廊', count: gallery.length }] : []),
        ].map(item => (
          <button key={item.key} type="button" className={tab === item.key ? 'on' : ''} onClick={() => setTab(item.key)}>
            {item.label}
            {item.count ? <span className="seg-count">{item.count}</span> : null}
          </button>
        ))}
      </div>

      <div className="mt-3">
        {tab === 'talents' ? (
          <div className="stack-sm">
            {!talents.data?.length ? <Empty title="暂无天赋资料" /> : null}
            {groupedTalents.map(group => (
              <div key={group.type} className="stack-sm">
                <SectionTitle kicker={TALENT_LABELS[group.type]}>{group.label}</SectionTitle>
                {group.items.map(item => (
                  <div key={item.id} className="skill-card glass">
                    <div className="skill-head">
                      <div className="skill-icon"><Img name={item.icon} alt={item.name_zh} rounded={11} /></div>
                      <div className="grow">
                        <div className="skill-name">{item.name_zh}</div>
                        <div className="skill-type">{TALENT_LABELS[item.type] || item.type}</div>
                      </div>
                    </div>
                    <RichText className="skill-desc" text={item.description_zh} notes={noteMap} />
                    {item.skill_table && item.type !== 'passive' ? <SkillTable value={item.skill_table} talentType={item.type} /> : null}
                  </div>
                ))}
              </div>
            ))}
          </div>
        ) : null}

        {tab === 'constellations' ? (
          <>
            <div className="constellation-grid">
              {visibleConstellations.map(item => (
                <button key={item.id} type="button" className="constellation-card glass press" onClick={() => setConstellation(item)}>
                  <Img name={item.icon} alt={item.name_zh} rounded="50%" />
                  <strong>{item.name_zh}</strong>
                  <span className="muted tiny">第 {item.level} 层</span>
                </button>
              ))}
            </div>
            {!visibleConstellations.length ? <Empty title="暂无命之座资料" /> : null}
          </>
        ) : null}

        {tab === 'stories' ? (
          <div className="stack-sm">
            {!stories.data?.length ? <Empty title="暂无角色故事" /> : null}
            {(stories.data || []).map((story, index) => {
              const open = openStories.has(index)
              return (
                <div key={story.id} className="story-card glass">
                  <button type="button" className="story-head" onClick={() => toggleStory(index)}>
                    <span className="story-index">{String(index + 1).padStart(2, '0')}</span>
                    <strong className="grow">{story.title_zh || `故事 ${index + 1}`}</strong>
                    {open ? <ChevronUp size={17} className="muted" /> : <ChevronDown size={17} className="muted" />}
                  </button>
                  {open ? <RichText className="story-body" text={story.content} notes={noteMap} /> : null}
                </div>
              )
            })}
          </div>
        ) : null}

        {tab === 'outfits' ? (
          <div className="stack-sm">
            {(outfits.data || []).map(item => (
              <div key={item.id} className="glass card outfit-card">
                <Img name={item.image || (item.is_default ? row.splash_art : null) || row.splash_art || item.avatar_image || row.card_art || row.namecard_art} alt={item.name_zh} rounded={20} className="outfit-art" eager />
                <div className="grow">
                  <div className="row-between">
                    <strong>{item.name_zh}</strong>
                    {item.is_default ? <span className="badge">默认</span> : <span className="badge gold">衣装</span>}
                  </div>
                  <p className="muted small mt-2">{item.description_zh}</p>
                  {item.story_zh ? <RichText className="mt-3" text={item.story_zh} notes={noteMap} /> : null}
                </div>
              </div>
            ))}
          </div>
        ) : null}

        {tab === 'gallery' ? (
          <div className="gallery-grid">
            {gallery.map(name => (
              <button key={name} type="button" className="gallery-item" onClick={() => setLightbox(name)}>
                <Img name={name} alt="角色画廊" rounded={16} />
              </button>
            ))}
          </div>
        ) : null}
      </div>

      <Sheet open={Boolean(constellation)} onClose={() => setConstellation(null)} title={constellation ? `第 ${constellation.level} 层 · ${constellation.name_zh}` : ''}>
        {constellation ? (
          <div className="stack-sm">
            <div className="row"><Img name={constellation.icon} rounded={14} style={{ width: 52, height: 52 }} /><span className="badge gold">命之座</span></div>
            <RichText text={constellation.description_zh} notes={noteMap} />
          </div>
        ) : null}
      </Sheet>

      <Sheet open={Boolean(lightbox)} onClose={() => setLightbox(null)} title="画廊" tall>
        {lightbox ? <Img name={lightbox} alt="角色画廊" rounded={20} /> : null}
      </Sheet>

      <PhotoViewer open={heroView} name={row.splash_art} title={`${row.name_zh} · 立绘`} onClose={() => setHeroView(false)} />
    </div>
  )
}

function SkillTable({ value, talentType }) {
  const table = parseJson(value, null)
  if (!table?.rows?.length) return null
  const maxLevels = talentType === 'passive_special' ? 1 : 15
  return (
    <div className="skill-table">
      <table>
        <thead>
          <tr>
            <th scope="col" />
            {Array.from({ length: maxLevels }, (_, index) => <th key={index} scope="col">Lv.{index + 1}</th>)}
          </tr>
        </thead>
        <tbody>
          {table.rows.map((row, index) => (
            <tr key={`${row.label}-${index}`}>
              <td>{row.label}</td>
              {Array.from({ length: maxLevels }, (_, cellIndex) => <td key={cellIndex}>{row.values?.[cellIndex] ?? ''}</td>)}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}
