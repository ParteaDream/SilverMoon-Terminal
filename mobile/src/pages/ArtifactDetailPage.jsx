import { useMemo, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { ChevronDown, ChevronUp } from 'lucide-react'
import { useData, useQueryOne } from '../lib/DataProvider'
import { Empty, Img, Loading, PageHeader, RichText, SectionTitle, Sheet } from '../components/ui'
import StarRating from '../components/StarRating'

const SLOTS = [
  { key: 'flower', label: '生之花', image: 'flower_image', name: 'flower_name_zh', desc: 'flower_description_zh', story: 'flower_story_zh' },
  { key: 'plume', label: '死之羽', image: 'plume_image', name: 'plume_name_zh', desc: 'plume_description_zh', story: 'plume_story_zh' },
  { key: 'sands', label: '时之沙', image: 'sands_image', name: 'sands_name_zh', desc: 'sands_description_zh', story: 'sands_story_zh' },
  { key: 'goblet', label: '空之杯', image: 'goblet_image', name: 'goblet_name_zh', desc: 'goblet_description_zh', story: 'goblet_story_zh' },
  { key: 'circlet', label: '理之冠', image: 'circlet_image', name: 'circlet_name_zh', desc: 'circlet_description_zh', story: 'circlet_story_zh' },
]

export default function ArtifactDetailPage() {
  const { id } = useParams()
  const navigate = useNavigate()
  const { ready } = useData()
  const { data: row, loading } = useQueryOne('SELECT * FROM artifacts WHERE id = ?', [Number(id)])
  const [slotKey, setSlotKey] = useState('flower')
  const [storyOpen, setStoryOpen] = useState(false)
  const [preview, setPreview] = useState(null)

  const slot = useMemo(() => SLOTS.find(item => item.key === slotKey) || SLOTS[0], [slotKey])

  if (!ready || loading) return <Loading progress={0.7} label="正在查阅圣遗物…" />
  if (!row) return <><PageHeader title="圣遗物" back onBack={() => navigate(-1)} /><Empty title="没有找到这套圣遗物" /></>

  return (
    <div className="screen">
      <PageHeader title={row.name_zh} subtitle="Artifact Set" back onBack={() => navigate(-1)} />
      <section className="artifact-hero glass">
        <button type="button" className="artifact-hero-art" onClick={() => setPreview(slot.image ? row[slot.image] : row.image)}>
          <Img name={slot.image ? row[slot.image] : row.image} alt={row.name_zh} rounded={0} fit="contain" eager />
        </button>
        <div className="row-between mt-3">
          <div>
            <h1>{row.name_zh}</h1>
            <p className="muted small">{row.name_en}</p>
          </div>
          <StarRating value={row.max_rarity} className="pill-stars" />
        </div>
        <div className="segmented mt-3">
          {SLOTS.map(item => (
            <button key={item.key} type="button" className={slotKey === item.key ? 'on' : ''} onClick={() => { setSlotKey(item.key); setStoryOpen(false) }}>
              {item.label}
            </button>
          ))}
        </div>
      </section>

      <section className="glass card mt-3">
        <div className="row-between">
          <h3>{row[slot.name] || slot.label}</h3>
          <span className="badge gold">{slot.label}</span>
        </div>
        <RichText className="mt-3" text={row[slot.desc]} />
      </section>

      <div className="stack-sm mt-3">
        <div className="glass card bonus-card">
          <span className="badge">2 件套</span>
          <RichText className="mt-2" text={row.two_piece_bonus} />
        </div>
        <div className="glass card bonus-card">
          <span className="badge gold">4 件套</span>
          <RichText className="mt-2" text={row.four_piece_bonus} />
        </div>
      </div>

      {row[slot.story] ? (
        <section className="glass card mt-3">
          <button type="button" className="row-between full" onClick={() => setStoryOpen(value => !value)}>
            <h3>{slot.label}故事</h3>
            {storyOpen ? <ChevronUp size={18} /> : <ChevronDown size={18} />}
          </button>
          {storyOpen ? <RichText className="mt-3" text={row[slot.story]} /> : null}
        </section>
      ) : null}

      {row.story_zh ? (
        <section className="glass card mt-3">
          <SectionTitle kicker="Lore">套装故事</SectionTitle>
          <RichText text={row.story_zh} />
        </section>
      ) : null}

      {row.source ? <p className="muted small mt-3">获取方式 · {row.source}</p> : null}

      <Sheet open={Boolean(preview)} onClose={() => setPreview(null)} title={slot.label} tall>
        {preview ? <Img name={preview} alt={slot.label} rounded={20} fit="contain" /> : null}
      </Sheet>
    </div>
  )
}
