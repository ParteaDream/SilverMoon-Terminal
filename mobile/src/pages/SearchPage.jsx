import { useEffect, useMemo, useRef, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { useData, useQuery } from '../lib/DataProvider'
import { Empty, Img, Loading, PageHeader, SearchField, useDebounced } from '../components/ui'

const SEARCH_SQL = `
  SELECT *, CASE
    WHEN lower(COALESCE(title, '')) = lower(?) THEN 0
    WHEN lower(COALESCE(title, '')) LIKE lower(?) || '%' THEN 1
    WHEN instr(lower(COALESCE(title, '')), lower(?)) > 0 THEN 2
    ELSE 3
  END AS rank
  FROM (
  SELECT 'character' AS kind, id, title, subtitle, image, search_text FROM (
    SELECT c.id AS id, c.name_zh AS title,
           COALESCE(c.title_zh, c.affiliation, '角色') AS subtitle,
           c.card_art AS image,
           TRIM(
             COALESCE(c.name_zh,'') || ' ' || COALESCE(c.name_en,'') || ' ' ||
             COALESCE(c.title_zh,'') || ' ' || COALESCE(c.affiliation,'') || ' ' ||
             COALESCE(c.description_zh,'') || ' ' || COALESCE(c.story,'') || ' ' ||
             COALESCE(c.constellation_zh,'') || ' ' ||
             COALESCE(c.dish_name,'') || ' ' || COALESCE(c.dish_description,'') || ' ' || COALESCE(c.dish_effect,'') || ' ' ||
             COALESCE(c.namecard_name,'') || ' ' || COALESCE(c.namecard_description,'') || ' ' ||
             COALESCE((SELECT name_zh FROM elements WHERE id = c.element_id),'') || ' ' ||
             COALESCE((SELECT name_zh FROM regions WHERE id = c.region_id),'') || ' ' ||
             COALESCE((SELECT GROUP_CONCAT(st.title_zh || ' ' || COALESCE(st.content,''), ' ') FROM character_stories st WHERE st.character_id = c.id),'') || ' ' ||
             COALESCE((SELECT GROUP_CONCAT(t.name_zh || ' ' || COALESCE(t.description_zh,''), ' ') FROM character_talents t WHERE t.character_id = c.id),'') || ' ' ||
             COALESCE((SELECT GROUP_CONCAT(k.name_zh || ' ' || COALESCE(k.description_zh,''), ' ') FROM character_constellations k WHERE k.character_id = c.id),'') || ' ' ||
             COALESCE((SELECT GROUP_CONCAT(o.name_zh || ' ' || COALESCE(o.description_zh,'') || ' ' || COALESCE(o.story_zh,''), ' ') FROM character_outfits o WHERE o.character_id = c.id),'') || ' ' ||
             COALESCE((SELECT GROUP_CONCAT(e.name || ' ' || COALESCE(e.content,''), ' ') FROM character_related_effects e WHERE e.character_id = c.id),'') || ' ' ||
             COALESCE((SELECT GROUP_CONCAT(v.category || ' ' || v.title || ' ' || COALESCE(v.content,''), ' ') FROM character_voices v WHERE v.character_id = c.id),'')
           ) AS search_text
    FROM characters c
  ) q WHERE q.search_text LIKE ?
  UNION ALL
  SELECT 'weapon', id, title, subtitle, image, search_text FROM (
    SELECT w.id AS id, w.name_zh AS title,
           COALESCE(w.category, '武器') AS subtitle,
           w.simple_art AS image,
           TRIM(
             COALESCE(w.name_zh,'') || ' ' || COALESCE(w.name_en,'') || ' ' ||
             COALESCE(w.category,'') || ' ' || COALESCE(w.passive_name_zh,'') || ' ' ||
             COALESCE(w.passive_description_zh,'') || ' ' || COALESCE(w.description_zh,'') || ' ' ||
             COALESCE(w.story_zh,'') || ' ' || COALESCE(w.refinement,'') || ' ' ||
             COALESCE(w.secondary_stat,'') || ' ' ||
             COALESCE((SELECT name_zh FROM weapon_types WHERE id = w.weapon_type_id),'')
           ) AS search_text
    FROM weapons w
  ) q WHERE q.search_text LIKE ?
  UNION ALL
  SELECT 'artifact', id, title, subtitle, image, search_text FROM (
    SELECT a.id AS id, a.name_zh AS title, '圣遗物' AS subtitle, a.flower_image AS image,
           TRIM(
             COALESCE(a.name_zh,'') || ' ' || COALESCE(a.name_en,'') || ' ' ||
             COALESCE(a.description_zh,'') || ' ' || COALESCE(a.story_zh,'') || ' ' ||
             COALESCE(a.source,'') || ' ' || COALESCE(a.two_piece_bonus,'') || ' ' || COALESCE(a.four_piece_bonus,'') || ' ' ||
             COALESCE(a.flower_name_zh,'') || ' ' || COALESCE(a.plume_name_zh,'') || ' ' || COALESCE(a.sands_name_zh,'') || ' ' || COALESCE(a.goblet_name_zh,'') || ' ' || COALESCE(a.circlet_name_zh,'') || ' ' ||
             COALESCE(a.flower_description_zh,'') || ' ' || COALESCE(a.plume_description_zh,'') || ' ' || COALESCE(a.sands_description_zh,'') || ' ' || COALESCE(a.goblet_description_zh,'') || ' ' || COALESCE(a.circlet_description_zh,'') || ' ' ||
             COALESCE(a.flower_story_zh,'') || ' ' || COALESCE(a.plume_story_zh,'') || ' ' || COALESCE(a.sands_story_zh,'') || ' ' || COALESCE(a.goblet_story_zh,'') || ' ' || COALESCE(a.circlet_story_zh,'')
           ) AS search_text
    FROM artifacts a
  ) q WHERE q.search_text LIKE ?
  UNION ALL
  SELECT 'material', id, title, subtitle, image, search_text FROM (
    SELECT m.id AS id, m.name_zh AS title,
           CASE m.type WHEN 'character_ascension' THEN '角色突破' WHEN 'weapon_ascension' THEN '武器突破'
                WHEN 'talent' THEN '天赋培养' WHEN 'cooking' THEN '烹饪食材' WHEN 'local_specialty' THEN '地方特产'
                WHEN 'common' THEN '通用素材' WHEN 'boss_drop' THEN '首领掉落' WHEN 'weekly_boss_drop' THEN '周本掉落'
                WHEN 'event' THEN '活动素材' ELSE COALESCE(m.type,'材料') END AS subtitle,
           m.image AS image,
           TRIM(COALESCE(m.name_zh,'') || ' ' || COALESCE(m.name_en,'') || ' ' ||
                CASE m.type WHEN 'character_ascension' THEN '角色突破' WHEN 'weapon_ascension' THEN '武器突破'
                     WHEN 'talent' THEN '天赋培养' WHEN 'cooking' THEN '烹饪食材' WHEN 'local_specialty' THEN '地方特产'
                     WHEN 'common' THEN '通用素材' WHEN 'boss_drop' THEN '首领掉落' WHEN 'weekly_boss_drop' THEN '周本掉落'
                     WHEN 'event' THEN '活动素材' ELSE COALESCE(m.type,'') END || ' ' ||
                COALESCE(m.description_zh,'') || ' ' || COALESCE(m.source,'') || ' ' || COALESCE(m.usage,'')) AS search_text
    FROM materials m
  ) q WHERE q.search_text LIKE ?
  UNION ALL
  SELECT 'food', id, title, subtitle, image, search_text FROM (
    SELECT f.id AS id, f.name_zh AS title, COALESCE(f.category, f.type, '食物') AS subtitle, f.image AS image,
           TRIM(
             COALESCE(f.name_zh,'') || ' ' || COALESCE(f.name_en,'') || ' ' ||
             CASE f.type WHEN 'dish' THEN '料理' WHEN 'special' THEN '特色料理' WHEN 'drink' THEN '饮品'
                  WHEN 'event' THEN '活动料理' WHEN 'ingredient' THEN '食材' ELSE COALESCE(f.type,'') END || ' ' ||
             COALESCE(f.category,'') || ' ' || COALESCE(f.description_zh,'') || ' ' || COALESCE(f.effect,'') || ' ' ||
             COALESCE(f.source,'') || ' ' || COALESCE(f.specialty,'') || ' ' || COALESCE(f.recipe_source,'') || ' ' ||
             COALESCE(f.special_char,'') || ' ' || COALESCE(f.wiki_title,'') || ' ' ||
             COALESCE((SELECT GROUP_CONCAT(v.name_zh || ' ' || COALESCE(v.description_zh,'') || ' ' || COALESCE(v.effect,''), ' ') FROM food_variants v WHERE v.food_id = f.id),'')
           ) AS search_text
    FROM foods f
  ) q WHERE q.search_text LIKE ?
  UNION ALL
  SELECT 'book', id, title, subtitle, image, search_text FROM (
    SELECT b.id AS id, b.name_zh AS title, COALESCE(b.genre, '书籍') AS subtitle, b.image AS image,
           TRIM(
             COALESCE(b.name_zh,'') || ' ' || COALESCE(b.name_en,'') || ' ' || COALESCE(b.genre,'') || ' ' ||
             COALESCE(b.country,'') || ' ' || COALESCE(b.version,'') || ' ' || COALESCE(b.author,'') || ' ' ||
             COALESCE(b.description_zh,'') || ' ' || COALESCE(b.source,'') || ' ' || COALESCE(b.source_type,'') || ' ' ||
             COALESCE(b.related_chars,'') || ' ' || COALESCE(b.wiki_title,'') || ' ' ||
             COALESCE((SELECT GROUP_CONCAT(v.title_zh || ' ' || COALESCE(v.description_zh,'') || ' ' || COALESCE(v.content,'') || ' ' || COALESCE(v.author,''), ' ') FROM book_volumes v WHERE v.book_id = b.id),'')
           ) AS search_text
    FROM books b
  ) q WHERE q.search_text LIKE ?
  UNION ALL
  SELECT 'enemy', id, title, subtitle, image, search_text FROM (
    SELECT e.id AS id, e.name_zh AS title, COALESCE(e.category, '敌人') AS subtitle,
           COALESCE(e.local_image, e.icon) AS image,
           TRIM(
             COALESCE(e.name_zh,'') || ' ' || COALESCE(e.name_en,'') || ' ' || COALESCE(e.title,'') || ' ' ||
             COALESCE(e.category,'') || ' ' || COALESCE(e.subgroup,'') || ' ' || COALESCE(e.description,'') || ' ' ||
             COALESCE(e.guide,'') || ' ' || COALESCE(e.tutorial,'') || ' ' || COALESCE(e.drops,'') || ' ' || COALESCE(e.element,'')
           ) AS search_text
    FROM enemy_archive e
  ) q WHERE q.search_text LIKE ?
  UNION ALL
  SELECT 'gamedata', id, title, subtitle, image, search_text FROM (
    SELECT g.id AS id, g.title_zh AS title, COALESCE(g.category, '机制') AS subtitle, NULL AS image,
           TRIM(COALESCE(g.title_zh,'') || ' ' || COALESCE(g.category,'') || ' ' || COALESCE(g.content,'') || ' ' ||
                COALESCE(g.tags,'') || ' ' || COALESCE(g.tables,'')) AS search_text
    FROM game_data g
  ) q WHERE q.search_text LIKE ?
  UNION ALL
  SELECT 'northland', rowid, title, COALESCE(path, '北陆图书馆'), NULL, search_text FROM (
    SELECT n.rowid AS rowid, n.title AS title, n.path AS path,
           TRIM(COALESCE(n.title,'') || ' ' || COALESCE(n.subtitle,'') || ' ' || COALESCE(n.path,'') || ' ' ||
                COALESCE(n.summary,'') || ' ' || COALESCE(n.content,'') || ' ' || COALESCE(n.source_url,'')) AS search_text
    FROM northland_entries n
  ) q WHERE q.search_text LIKE ?
  UNION ALL
  SELECT 'wisehall', id, title, subtitle, image, search_text FROM (
    SELECT s.section_key AS id,
           COALESCE(NULLIF(s.title,''), p.title) AS title,
           COALESCE(p.nation, p.module, '智慧宫') AS subtitle,
           p.icon AS image,
           TRIM('智慧宫 北陆图书馆 日月全事 认知层 ' || COALESCE(p.title,'') || ' ' || COALESCE(p.subtitle,'') || ' ' ||
                COALESCE(p.nation,'') || ' ' || COALESCE(s.title,'') || ' ' || COALESCE(s.summary,'') || ' ' || COALESCE(s.content,'')) AS search_text
    FROM wisehall_sections s
    JOIN wisehall_pages p ON p.page_key = s.page_key
  ) q WHERE q.search_text LIKE ?
  UNION ALL
  SELECT 'quest', id, title, subtitle, image, search_text FROM (
    SELECT q.id AS id, q.title AS title, '任务' AS subtitle, q.image_title AS image,
           TRIM(COALESCE(q.title,'') || ' ' || COALESCE(q.type,'') || ' ' || COALESCE(q.chapter_num,'') || ' ' ||
                COALESCE(q.image_title,'') || ' ' || COALESCE(q.quest_titles_json,'') || ' ' || COALESCE(q.route,'')) AS search_text
    FROM quest_catalog q
    WHERE q.title NOT LIKE '%$HIDDEN%'
  ) q WHERE q.search_text LIKE ?
  UNION ALL
  SELECT 'challenge', id, title, subtitle, image, search_text FROM (
    SELECT ch.id AS id, ch.name_zh AS title,
           CASE ch.type WHEN 'spiral_abyss' THEN '深境螺旋' WHEN 'imaginarium_theater' THEN '幻想真境剧诗' WHEN 'perilous_trail' THEN '幽境危战' ELSE '挑战' END AS subtitle,
           NULL AS image,
           TRIM(COALESCE(ch.name_zh,'') || ' ' || COALESCE(ch.description_zh,'') || ' ' || COALESCE(ch.upper_buff,'') || ' ' ||
                COALESCE(ch.lower_buff,'') || ' ' || COALESCE(ch.moon_blessing,'') || ' 深境螺旋 深渊 幻想真境剧诗 幽境危战 挑战') AS search_text
    FROM challenges ch
  ) q WHERE q.search_text LIKE ?
  UNION ALL
  SELECT 'wish', id, title, subtitle, image, search_text FROM (
    SELECT w.id AS id,
           COALESCE(NULLIF(w.name_zh,''), (SELECT b.name_zh FROM wish_banners b WHERE b.wish_id = w.id ORDER BY b.sort_order, b.id LIMIT 1)) AS title,
           CASE w.banner_type WHEN 'character-event' THEN '角色活动祈愿' WHEN 'weapon-event' THEN '武器活动祈愿' WHEN 'standard' THEN '常驻祈愿' WHEN 'chronicled' THEN '集录祈愿' ELSE '祈愿' END AS subtitle,
           NULL AS image,
           TRIM(COALESCE(w.name_zh,'') || ' ' || COALESCE(w.description_zh,'') || ' ' || COALESCE(w.version,'') || ' ' ||
                CASE w.banner_type WHEN 'character-event' THEN '角色活动祈愿' WHEN 'weapon-event' THEN '武器活动祈愿'
                     WHEN 'standard' THEN '常驻祈愿' WHEN 'chronicled' THEN '集录祈愿' ELSE '祈愿' END || ' ' ||
                COALESCE((SELECT GROUP_CONCAT(b.name_zh || ' ' || COALESCE(b.banner_image,''), ' ') FROM wish_banners b WHERE b.wish_id = w.id),'') || ' 角色活动祈愿 武器活动祈愿 常驻祈愿 集录祈愿') AS search_text
    FROM wishes w
  ) q WHERE q.search_text LIKE ?
  UNION ALL
  SELECT 'website', id, title, subtitle, image, search_text FROM (
    SELECT s.id AS id, s.title_zh AS title, '站点' AS subtitle, s.icon AS image,
           TRIM(COALESCE(s.title_zh,'') || ' ' || COALESCE(s.description_zh,'') || ' ' || COALESCE(s.url,'')) AS search_text
    FROM websites s
  ) q WHERE q.search_text LIKE ?
  )
  ORDER BY rank, length(title), title COLLATE NOCASE
  LIMIT 80
`


function cleanSearchText(value) {
  return String(value || '')
    .replace(/\[[^\]]*\]/g, ' ')
    .replace(/<[^>]*>/g, ' ')
    .replace(/[{}"\\`]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

function makeSnippet(text, term) {
  const source = cleanSearchText(text)
  const query = String(term || '').trim()
  if (!source || !query) return ''
  const index = source.toLowerCase().indexOf(query.toLowerCase())
  if (index < 0) return ''
  const start = Math.max(0, index - 28)
  const end = Math.min(source.length, index + query.length + 64)
  return `${start > 0 ? '…' : ''}${source.slice(start, end)}${end < source.length ? '…' : ''}`
}

const KIND_META = {
  character: { label: '角色', to: row => `/characters/${row.id}` },
  weapon: { label: '武器', to: row => `/weapons/${row.id}` },
  artifact: { label: '圣遗物', to: row => `/artifacts/${row.id}` },
  material: { label: '材料', to: row => `/materials/${row.id}` },
  food: { label: '食物', to: row => `/foods/${row.id}` },
  book: { label: '书籍', to: row => `/books/${row.id}` },
  enemy: { label: '敌人', to: row => `/enemies/${row.id}` },
  gamedata: { label: '机制', to: row => `/data/${row.id}` },
  northland: { label: '智慧宫', to: () => '/terminal/wisehall' },
  wisehall: { label: '智慧宫', to: () => '/terminal/wisehall' },
  quest: { label: '任务', to: row => `/quests/${row.id}` },
  challenge: { label: '挑战', to: row => `/challenges/${row.id}` },
  wish: { label: '祈愿', to: row => `/wishes/${row.id}` },
  website: { label: '站点', to: () => '/websites' },
}

function ResultRow({ row, query, showKind = false }) {
  const meta = KIND_META[row.kind] || { label: row.kind, to: () => '/library' }
  return (
    <Link to={meta.to(row)} className="search-row glass">
      <Img name={row.image} alt={row.title} rounded={12} />
      <div>
        <div className="search-row-head">
          <strong>{row.title}</strong>
          {showKind ? <span className="search-kind">{meta.label}</span> : null}
        </div>
        <p className="muted tiny clamp-1">{makeSnippet(row.search_text, query) || row.subtitle}</p>
      </div>
      <span className="chevron">›</span>
    </Link>
  )
}

function ResultRows({ rows, query, showKind = false }) {
  return (
    <div className="search-results">
      {rows.map(row => <ResultRow key={`${row.kind}-${row.id}`} row={row} query={query} showKind={showKind} />)}
    </div>
  )
}

export default function SearchPage() {
  const { ready } = useData()
  const [params, setParams] = useSearchParams()
  const initial = params.get('q') || ''
  const [term, setTerm] = useState(initial)
  const debounced = useDebounced(term, 280)
  const inputRef = useRef(null)

  useEffect(() => {
    inputRef.current?.focus()
  }, [])

  useEffect(() => {
    if (debounced) setParams({ q: debounced }, { replace: true })
    else setParams({}, { replace: true })
  }, [debounced, setParams])

  const query = debounced.trim()
  const like = `%${query}%`
  const paramsList = useMemo(() => {
    const n = (SEARCH_SQL.match(/\?/g) || []).length
    const list = Array(n).fill(like)
    // The first three placeholders are the outer title rank; all inner
    // branches use the surrounding LIKE pattern.
    list[0] = query
    list[1] = query
    list[2] = query
    return list
  }, [like, query])

  const { data, loading } = useQuery(SEARCH_SQL, paramsList, { enabled: ready && query.length > 0 })

  const { nameRows, groups } = useMemo(() => {
    const names = []
    const map = new Map()
    for (const row of data || []) {
      if (row.rank <= 2) {
        names.push(row)
        continue
      }
      if (!map.has(row.kind)) map.set(row.kind, [])
      map.get(row.kind).push(row)
    }
    return { nameRows: names, groups: [...map.entries()] }
  }, [data])

  if (!ready) return <Loading progress={0.6} />

  return (
    <div className="screen search-screen">
      <PageHeader title="搜索" subtitle="Everything" />
      <div ref={inputRef}>
        <SearchField value={term} onChange={setTerm} placeholder="角色、食物介绍、书籍正文…" autoFocus />
      </div>
      {!debounced.trim() ? (
        <div className="search-idle glass">
          <span className="search-orbit">⌕</span>
          <p>输入关键词，一次搜索所有资料板块。</p>
          <div className="row wrap center">
            {['神里绫华', '雾切之回光', '生日', '坎瑞亚', '最胜紫晶'].map(word => (
              <button key={word} type="button" className="chip" onClick={() => setTerm(word)}>{word}</button>
            ))}
          </div>
        </div>
      ) : null}
      {loading ? <Loading progress={0.7} label="检索中…" /> : null}
      {!loading && debounced.trim() && !(data || []).length ? <Empty title="没有找到结果" hint="换一个关键词试试" /> : null}
      {nameRows.length ? (
        <section>
          <div className="row-between mt-4"><h2 className="section-title">名称匹配</h2><span className="muted tiny">{nameRows.length}</span></div>
          <ResultRows rows={nameRows} query={query} showKind />
        </section>
      ) : null}
      {groups.map(([kind, rows]) => {
        const meta = KIND_META[kind] || { label: kind, to: () => '/library' }
        return (
          <section key={kind}>
            <div className="row-between mt-4"><h2 className="section-title">{meta.label}</h2><span className="muted tiny">{rows.length}</span></div>
            <ResultRows rows={rows} query={query} />
          </section>
        )
      })}
    </div>
  )
}
