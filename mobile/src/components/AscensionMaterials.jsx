import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { useData, useQuery } from '../lib/DataProvider'
import { loadCharacterMats, loadWeaponMats } from '@shared/utils/trainCalcRepo.js'
import { computeCharacterTotals, computeWeaponTotals } from '@shared/utils/trainCalcMath.js'
import { LEVEL_NODES, TALENT_NODES } from '@shared/utils/trainCalcData.js'
import { Img } from './ui'
import { ChevronDown } from 'lucide-react'

const TYPE_LABEL = {
  '角色突破素材': '角色突破',
  character_ascension: '角色突破',
  '天赋培养': '天赋培养',
  '天赋书': '天赋培养',
  character_talent: '天赋培养',
  '武器突破': '武器突破',
  weapon_ascension: '武器突破',
  '通用掉落': '通用掉落',
  common: '通用掉落',
  'Boss掉落': '首领掉落',
  boss_drop: '首领掉落',
  '周本掉落': '周本掉落',
  weekly_boss_drop: '周本掉落',
  local_specialty: '地方特产',
  '至冬区域特产': '地方特产',
  cooking: '烹饪食材',
  event: '活动素材',
  valuable: '其他素材',
}

const TYPE_ORDER = [
  '角色突破素材', 'character_ascension',
  '天赋培养', '天赋书', 'character_talent',
  '武器突破', 'weapon_ascension',
  'Boss掉落', 'boss_drop',
  '周本掉落', 'weekly_boss_drop',
  '通用掉落', 'common',
  'local_specialty', '至冬区域特产',
  'cooking', 'event', 'valuable',
]

export default function AscensionMaterials({ kind, id, elementId = null, character = null, weapon = null }) {
  const isCharacter = kind === 'character'
  const { ready, query } = useData()
  const sql = isCharacter
    ? `SELECT m.id, m.name_zh, m.type, m.rarity, m.image
       FROM (
         SELECT material_id FROM character_ascension_materials WHERE character_id = ?
         UNION ALL
         SELECT material_id FROM character_talent_materials
         WHERE character_id = ? AND (? IS NULL OR element_id IS NULL OR element_id = ?)
       ) x
       JOIN materials m ON m.id = x.material_id
       GROUP BY m.id
       ORDER BY m.type, m.rarity DESC, m.id`
    : `SELECT m.id, m.name_zh, m.type, m.rarity, m.image
       FROM weapon_ascension_materials wm
       JOIN materials m ON m.id = wm.material_id
       WHERE wm.weapon_id = ?
       GROUP BY m.id
       ORDER BY m.type, m.rarity DESC, m.id`
  const params = isCharacter ? [id, id, elementId, elementId] : [id]
  const { data, loading } = useQuery(sql, params, { enabled: Boolean(id) })
  const [expanded, setExpanded] = useState({})
  const [open, setOpen] = useState(false)
  const [totals, setTotals] = useState({})

  useEffect(() => {
    if (!ready || !id) return undefined
    let alive = true
    const q = async (text, values = []) => ({ data: query(text, values) })
    ;(async () => {
      try {
        let rows = []
        if (isCharacter && character) {
          const elemId = character.character_type === 'traveler' ? elementId : null
          const loaded = await loadCharacterMats(q, () => null, character, elemId)
          const res = loaded && !loaded.isEmpty
            ? computeCharacterTotals(loaded.mats, {
                level: [0, LEVEL_NODES.length - 1],
                normal: [0, TALENT_NODES.length - 1],
                skill: [0, TALENT_NODES.length - 1],
                burst: [0, TALENT_NODES.length - 1],
              }, character)
            : null
          rows = res?.rows || []
        } else if (!isCharacter && weapon) {
          const loaded = await loadWeaponMats(q, () => null, weapon)
          const res = loaded ? computeWeaponTotals(weapon, loaded.mats) : null
          rows = res?.rows || []
        }
        if (!alive) return
        const next = {}
        for (const row of rows) {
          if (row.id != null) next[row.id] = row.count
        }
        setTotals(next)
      } catch (_) {
        if (alive) setTotals({})
      }
    })()
    return () => { alive = false }
  }, [ready, id, isCharacter, character, weapon, elementId, query])

  if (loading || !data?.length) return null

  const groups = new Map()
  for (const item of data) {
    const type = item.type || '其他'
    if (!groups.has(type)) groups.set(type, [])
    groups.get(type).push(item)
  }
  const ordered = [...groups.entries()].sort(
    (a, b) => (TYPE_ORDER.indexOf(a[0]) + 99) - (TYPE_ORDER.indexOf(b[0]) + 99),
  )

  return (
    <section className="glass card mt-3 ascension-materials">
      <button
        type="button"
        className={`ascension-toggle ${open ? 'open' : ''}`}
        onClick={() => setOpen(value => !value)}
        aria-expanded={open}
      >
        <h3>{isCharacter ? '培养素材' : '突破素材'}</h3>
        <span className="muted tiny ascension-toggle-meta">
          {data.length} 种
          <ChevronDown size={14} className="ascension-caret" />
        </span>
      </button>
      {open ? <div className="ascension-groups">
        {ordered.map(([type, items]) => (
          <div key={type} className="ascension-group">
            <div className="ascension-group-head">
              <span>{TYPE_LABEL[type] || type}</span>
              <span>{items.length}</span>
            </div>
            <div className="ascension-grid">
              {(expanded[type] ? items : items.slice(0, 12)).map(item => (
                <Link key={item.id} to={`/materials/${item.id}`} className="ascension-item">
                  <Img name={item.image} alt={item.name_zh} rounded={10} className="ascension-icon" />
                  <span className="ascension-name">{item.name_zh}</span>
                  {totals[item.id] != null ? <span className="ascension-qty">×{totals[item.id]}</span> : null}
                </Link>
              ))}
            </div>
            {items.length > 12 ? (
              <button
                type="button"
                className="ascension-expand"
                onClick={() => setExpanded(current => ({ ...current, [type]: !current[type] }))}
              >
                {expanded[type] ? '收起' : `展开全部 ${items.length} 种`}
              </button>
            ) : null}
          </div>
        ))}
      </div> : null}
    </section>
  )
}
