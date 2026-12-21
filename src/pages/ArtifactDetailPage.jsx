import { useState, useEffect, useRef } from 'react'
import { useParams } from 'react-router-dom'
import { useDb } from '../context/DbContext'
import { PageMemoryProvider } from '../context/PageMemoryContext'
import { useDetailScroll } from '../hooks/useDetailState'
import { useImageDrag } from '../hooks/useImageDrag'
import { Edit3, Gem, Info, Star, ChevronDown } from 'lucide-react'
import EditModal, { FormInput, ImagePicker } from '../components/EditModal'
import ColoredText from '../components/ColoredText'
import Lightbox from '../components/Lightbox'
import DomainSourceChips from '../components/DomainSourceChips'
import { useDomainSources } from '../utils/domainSources'
import { plainText } from '../utils/globalSearch.mjs'
import { textMatchesHighlight, useSearchHighlightPending } from '../utils/searchHighlight.mjs'

/** 五个部位。key 直接用字段前缀，搜索定位时也是按这个 key 切页签。 */
const ARTIFACT_PIECES = [
  { key: 'flower', label: '生之花', nameKey: 'flower_name_zh', imgKey: 'flower_image', descKey: 'flower_description_zh', storyKey: 'flower_story_zh' },
  { key: 'plume', label: '死之羽', nameKey: 'plume_name_zh', imgKey: 'plume_image', descKey: 'plume_description_zh', storyKey: 'plume_story_zh' },
  { key: 'sands', label: '时之沙', nameKey: 'sands_name_zh', imgKey: 'sands_image', descKey: 'sands_description_zh', storyKey: 'sands_story_zh' },
  { key: 'goblet', label: '空之杯', nameKey: 'goblet_name_zh', imgKey: 'goblet_image', descKey: 'goblet_description_zh', storyKey: 'goblet_story_zh' },
  { key: 'circlet', label: '理之冠', nameKey: 'circlet_name_zh', imgKey: 'circlet_image', descKey: 'circlet_description_zh', storyKey: 'circlet_story_zh' },
]
import { ShareButton, useShareCard } from '../components/ShareCard'
import { buildArtifactShareSpec } from '../utils/shareCardSpecs.mjs'

/**
 * 圣遗物详情 —— 现为「圣遗物」板块右侧详情栏的内容，不再是独立页面。
 * 仍保留默认导出，供 /artifacts/:id 这种深链直接渲染（见 App.jsx 路由）。
 */
export default function ArtifactDetailPage() {
  const { id } = useParams()
  return <ArtifactDetailPanel id={id} />
}

/**
 * @param {object} props
 * @param {string|number} props.id 圣遗物 id（详情栏当前选中项）
 */
export function ArtifactDetailPanel({ id }) {
  return (
    <PageMemoryProvider pageKey={`artifact_${id}`}>
      <ArtifactDetailContent id={id} />
    </PageMemoryProvider>
  )
}

function ArtifactDetailContent({ id }) {
  const { query } = useDb()
  const share = useShareCard()
  const [artifact, setArtifact] = useState(null)
  const [loading, setLoading] = useState(true)
  const [editOpen, setEditOpen] = useState(false)
  const [form, setForm] = useState({})
  const [saving, setSaving] = useState(false)
  const [lightbox, setLightbox] = useState(null)
  const [selectedPiece, setSelectedPiece] = useState('flower')
  // 炼武秘境关联标点（摹忆中枢变更时自动刷新）
  const domainIndex = useDomainSources()
  const highlightPending = useSearchHighlightPending()
  const highlightPieceRef = useRef(null)
  useDetailScroll('artifact', id)

  useEffect(() => { loadAll() }, [id])

  // 全局搜索命中「死之羽故事」这类不在当前部位页签里的正文：先把部位切过去，
  // 否则 SearchHighlightHost 在页面上根本找不到这段文字。
  useEffect(() => {
    if (!artifact || !highlightPending || highlightPending.category !== 'artifacts') return
    if (highlightPending.route.split(/[?#]/)[0] !== `/artifacts/${id}`) return
    if (highlightPieceRef.current === highlightPending.token) return
    const hit = ARTIFACT_PIECES.find(p => [artifact[p.descKey], artifact[p.storyKey]]
      .some(text => textMatchesHighlight(plainText(text), highlightPending.query)))
    if (!hit) return
    highlightPieceRef.current = highlightPending.token
    setSelectedPiece(hit.key)
  }, [artifact, highlightPending, id])

  async function loadAll() {
    try {
      const result = await query('SELECT * FROM artifacts WHERE id = ?', [id])
      if (result.data?.length > 0) {
        setArtifact(result.data[0])
        setForm(result.data[0])
      }
    } catch (e) {
      console.error('Failed to load artifact:', e)
    } finally {
      setLoading(false)
    }
  }

  async function handleSave() {
    if (saving) return
    setSaving(true)
    try {
      const newId = Number(form.id)
      const oldId = artifact.id
      if (newId !== oldId) {
        const dup = await query('SELECT COUNT(*) as cnt FROM artifacts WHERE id = ?', [newId])
        if (dup.data?.[0]?.cnt > 0) { alert(`ID ${newId} 已存在，请使用其他 ID`); setSaving(false); return }
      }
      const keys = Object.keys(form)
      const sets = keys.map(k => `${k} = ?`).join(', ')
      await query(`UPDATE artifacts SET ${sets} WHERE id = ?`, [...keys.map(k => form[k]), oldId])
      setEditOpen(false)
      await loadAll()
    } catch (e) {
      console.error('Save artifact failed:', e)
      alert('保存失败: ' + (e.message || '未知错误'))
    } finally {
      setSaving(false)
    }
  }

  if (loading) {
    return (
      <div className="h-full flex items-center justify-center">
        <div className="w-8 h-8 rounded-full border-2 border-primary-500 border-t-transparent animate-spin" />
      </div>
    )
  }

  if (!artifact) {
    return (
      <div className="p-8 text-center text-surface-500">圣遗物未找到</div>
    )
  }

  const pieces = ARTIFACT_PIECES
  const selectedPieceData = pieces.find(p => p.key === selectedPiece) || pieces[0]

  function openShareArtifact() {
    share.open({
      title: '分享圣遗物',
      subtitle: artifact.name_zh,
      buildSpec: () => buildArtifactShareSpec({ artifact }),
    })
  }

  return (
    <div className="animate-fade-in">
      {/* Banner */}
      <div className="relative px-5 py-6 border-b border-surface-800 overflow-hidden">
        <div className="absolute inset-0 bg-surface-900" />
        <div className="relative z-10 flex flex-wrap items-start justify-between gap-4">
          <div className="flex items-start gap-4 min-w-0">
            <div
              className="w-28 h-28 rounded-2xl bg-surface-800/50 border border-surface-600 flex items-center justify-center flex-shrink-0 overflow-hidden shadow-lg cursor-pointer hover:scale-105 transition-transform"
              onClick={() => (artifact.image || artifact.flower_image || artifact.circlet_image) && setLightbox({ filename: artifact.image || artifact.flower_image || artifact.circlet_image, label: artifact.name_zh })}
            >
              {artifact.image || artifact.flower_image ? (
                <LocalImage filename={artifact.image || artifact.flower_image} className="w-full h-full object-cover" />
              ) : artifact.circlet_image ? (
                <LocalImage filename={artifact.circlet_image} className="w-full h-full object-cover" />
              ) : (
                <Gem className="w-10 h-10 text-surface-500" />
              )}
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 mb-1">
                <h1 className="text-xl font-bold tracking-tight"><ColoredText text={artifact.name_zh} /></h1>
                <span className="text-amber-400 text-sm">{'★'.repeat(artifact.max_rarity || 5)}</span>
              </div>
              {artifact.name_en && <p className="text-sm text-surface-400">{artifact.name_en}</p>}
              {/* 简要信息栏：获取来源（文字 + 关联炼武秘境标点，点击打开摹忆中枢定位） */}
              {(artifact.source || domainIndex.artifacts.get(artifact.id)?.length > 0) && (
                <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1.5">
                  {artifact.source && (
                    <span className="text-xs text-surface-400">获取来源：{artifact.source}</span>
                  )}
                  <DomainSourceChips domains={domainIndex.artifacts.get(artifact.id)} />
                </div>
              )}
            </div>
          </div>
          <div className="flex items-center gap-2 flex-shrink-0">
            <ShareButton onClick={openShareArtifact} />
            <button onClick={() => setEditOpen(true)} className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs whitespace-nowrap bg-[rgb(var(--color-1))] text-[rgb(var(--btn-text-1)_/_0.8)] hover:bg-[rgb(var(--scrollbar-thumb))] hover:text-[rgb(var(--btn-text-4th))] hover:scale-105 transition-all">
              <Edit3 className="w-3.5 h-3.5" />编辑
            </button>
          </div>
        </div>
      </div>

      <div className="px-5 py-5 space-y-6" data-ui-glass-read="">
        {/* Set Bonuses */}
        {(artifact.two_piece_bonus || artifact.four_piece_bonus) && (
          <SectionCard icon={<Star className="w-4 h-4" />} title="套装效果">
            <div className="space-y-3">
              {artifact.two_piece_bonus && (
                <div className="bg-surface-800/50 rounded-lg p-4">
                  <p className="text-xs text-primary-400 font-medium mb-1">2件套</p>
                  <p className="text-sm text-surface-300"><ColoredText text={artifact.two_piece_bonus} /></p>
                </div>
              )}
              {artifact.four_piece_bonus && (
                <div className="bg-surface-800/50 rounded-lg p-4">
                  <p className="text-xs text-primary-400 font-medium mb-1">4件套</p>
                  <p className="text-sm text-surface-300"><ColoredText text={artifact.four_piece_bonus} /></p>
                </div>
              )}
            </div>
          </SectionCard>
        )}

        {/* Set Pieces */}
        <SectionCard icon={<Gem className="w-4 h-4" />} title="套装部件">
          <div className="grid grid-cols-2 md:grid-cols-5 gap-3 mb-4">
            {pieces.map(p => (
              <div key={p.key} className="text-center">
                <div
                  className={`aspect-square bg-surface-800/50 rounded-xl border flex items-center justify-center mb-2 overflow-hidden cursor-pointer transition-colors ${
                    selectedPiece === p.key ? 'border-primary-500 ring-1 ring-primary-500/30' : 'border-surface-700 hover:border-primary-500/50'
                  }`}
                  onClick={() => {
                    setSelectedPiece(p.key)
                    artifact[p.imgKey] && setLightbox({ filename: artifact[p.imgKey], label: artifact.name_zh + ' · ' + p.label })
                  }}
                >
                  {artifact[p.imgKey] ? (
                    <LocalImage filename={artifact[p.imgKey]} className="w-full h-full object-cover" />
                  ) : (
                    <Gem className="w-8 h-8 text-surface-500" />
                  )}
                </div>
                <p className="text-xs text-surface-400">{p.label}</p>
                <p className="text-[11px] text-surface-300 font-medium mt-0.5">{artifact[p.nameKey] || '-'}</p>
              </div>
            ))}
          </div>
          {/* 部件选择 Tab */}
          <div className="flex gap-1 bg-surface-800/50 rounded-lg p-0.5">
            {pieces.map(p => {
              const pieceKey = p.key
              return (
                <button
                  key={pieceKey}
                  onClick={() => setSelectedPiece(pieceKey)}
                  className={`flex-1 px-3 py-1.5 rounded-md text-xs font-medium transition-colors ${
                    selectedPiece === pieceKey
                      ? 'bg-primary-600 text-white'
                      : 'text-surface-400 hover:text-surface-200'
                  }`}
                >
                  {p.label}
                </button>
              )
            })}
          </div>
        </SectionCard>

        {/* Piece Description */}
        {artifact[selectedPieceData.descKey] && (
          <SectionCard icon={<Info className="w-4 h-4" />} title={`${selectedPieceData.label} · 介绍`}>
            <p className="text-sm text-surface-300 leading-relaxed"><ColoredText text={artifact[selectedPieceData.descKey]} /></p>
          </SectionCard>
        )}

        {/* Piece Story */}
        {artifact[selectedPieceData.storyKey] && (
          <SectionCard icon={<Info className="w-4 h-4" />} title={`${selectedPieceData.label} · 故事`}>
            <p className="text-sm text-surface-300 leading-relaxed whitespace-pre-wrap"><ColoredText text={artifact[selectedPieceData.storyKey]} /></p>
          </SectionCard>
        )}
      </div>

      {/* Edit Modal */}
      <EditModal isOpen={editOpen} onClose={() => setEditOpen(false)} onSave={handleSave} saving={saving} title={`编辑圣遗物 - ${artifact.name_zh}`}>
        <FormInput label="ID" value={form.id ?? 0} onChange={v => setForm({ ...form, id: v === '' ? 0 : Number(v) })} type="number" />
        <div className="grid grid-cols-2 gap-x-6">
          <FormInput label="中文名" value={form.name_zh} onChange={v => setForm({ ...form, name_zh: v })} />
          <FormInput label="英文名" value={form.name_en} onChange={v => setForm({ ...form, name_en: v })} />
          <FormInput label="最高稀有度" value={form.max_rarity} onChange={v => setForm({ ...form, max_rarity: Number(v) })} type="number" />
        </div>
        <FormInput label="获取来源" value={form.source ?? ''} onChange={v => setForm({ ...form, source: v })} placeholder="例：通关炼武秘境获得" />
        <FormInput label="简介（生之花）" value={form.flower_description_zh} onChange={v => setForm({ ...form, flower_description_zh: v })} multiline />
        <FormInput label="介绍（死之羽）" value={form.plume_description_zh} onChange={v => setForm({ ...form, plume_description_zh: v })} multiline />
        <FormInput label="介绍（时之沙）" value={form.sands_description_zh} onChange={v => setForm({ ...form, sands_description_zh: v })} multiline />
        <FormInput label="介绍（空之杯）" value={form.goblet_description_zh} onChange={v => setForm({ ...form, goblet_description_zh: v })} multiline />
        <FormInput label="介绍（理之冠）" value={form.circlet_description_zh} onChange={v => setForm({ ...form, circlet_description_zh: v })} multiline />
        <div className="grid grid-cols-2 gap-x-6">
          <FormInput label="生之花" value={form.flower_name_zh} onChange={v => setForm({ ...form, flower_name_zh: v })} />
          <FormInput label="死之羽" value={form.plume_name_zh} onChange={v => setForm({ ...form, plume_name_zh: v })} />
          <FormInput label="时之沙" value={form.sands_name_zh} onChange={v => setForm({ ...form, sands_name_zh: v })} />
          <FormInput label="空之杯" value={form.goblet_name_zh} onChange={v => setForm({ ...form, goblet_name_zh: v })} />
          <FormInput label="理之冠" value={form.circlet_name_zh} onChange={v => setForm({ ...form, circlet_name_zh: v })} />
        </div>
        <FormInput label="2件套效果" value={form.two_piece_bonus} onChange={v => setForm({ ...form, two_piece_bonus: v })} multiline />
        <FormInput label="4件套效果" value={form.four_piece_bonus} onChange={v => setForm({ ...form, four_piece_bonus: v })} multiline />
        <FormInput label="故事（生之花）" value={form.flower_story_zh} onChange={v => setForm({ ...form, flower_story_zh: v })} multiline />
        <FormInput label="故事（死之羽）" value={form.plume_story_zh} onChange={v => setForm({ ...form, plume_story_zh: v })} multiline />
        <FormInput label="故事（时之沙）" value={form.sands_story_zh} onChange={v => setForm({ ...form, sands_story_zh: v })} multiline />
        <FormInput label="故事（空之杯）" value={form.goblet_story_zh} onChange={v => setForm({ ...form, goblet_story_zh: v })} multiline />
        <FormInput label="故事（理之冠）" value={form.circlet_story_zh} onChange={v => setForm({ ...form, circlet_story_zh: v })} multiline />
        <div className="grid grid-cols-2 md:grid-cols-3 gap-x-6">
          <ImagePicker label="生之花图片" currentImage={form.flower_image} onSelect={v => setForm({ ...form, flower_image: v })} onRemove={() => setForm({ ...form, flower_image: null })} />
          <ImagePicker label="死之羽图片" currentImage={form.plume_image} onSelect={v => setForm({ ...form, plume_image: v })} onRemove={() => setForm({ ...form, plume_image: null })} />
          <ImagePicker label="时之沙图片" currentImage={form.sands_image} onSelect={v => setForm({ ...form, sands_image: v })} onRemove={() => setForm({ ...form, sands_image: null })} />
          <ImagePicker label="空之杯图片" currentImage={form.goblet_image} onSelect={v => setForm({ ...form, goblet_image: v })} onRemove={() => setForm({ ...form, goblet_image: null })} />
          <ImagePicker label="理之冠图片" currentImage={form.circlet_image} onSelect={v => setForm({ ...form, circlet_image: v })} onRemove={() => setForm({ ...form, circlet_image: null })} />
        </div>
      </EditModal>

      {lightbox && (
        <Lightbox filename={lightbox.filename} label={lightbox.label} onClose={() => setLightbox(null)} />
      )}
    </div>
  )
}

function SectionCard({ icon, title, children }) {
  const [collapsed, setCollapsed] = useState(false)
  return (
    <div className="rounded-xl border border-surface-800 bg-surface-900/50 overflow-hidden">
      <div
        data-search-expandable
        data-collapsed={collapsed ? '1' : '0'}
        aria-expanded={!collapsed}
        className="flex items-center gap-2 px-5 py-3 border-b border-surface-800 cursor-pointer select-none hover:bg-surface-800/30 transition-colors"
        onClick={() => setCollapsed(!collapsed)}
      >
        <ChevronDown className={`w-3.5 h-3.5 text-surface-500 transition-transform ${collapsed ? '-rotate-90' : ''}`} />
        <span className="text-primary-400">{icon}</span>
        <h2 className="text-sm font-semibold">{title}</h2>
      </div>
      {!collapsed && <div className="px-5 py-4">{children}</div>}
    </div>
  )
}

function LocalImage({ filename, className = '' }) {
  const [src, setSrc] = useState(null)
  const { readImage } = useDb()
  const handleDrag = useImageDrag(filename)
  useEffect(() => {
    let cancelled = false
    // 切换条目时先清掉旧图；否则新条目没有图片（或读取失败）会继续显示上一条的图。
    setSrc(null)
    if (!filename) return () => { cancelled = true }
    ;(async () => {
      const data = await readImage(filename)
      if (!cancelled && data) setSrc(data)
    })()
    return () => { cancelled = true }
  }, [filename, readImage])
  if (!src) return <span className="text-surface-500 text-xs">-</span>
  return <img src={src} alt="" className={className} draggable onDragStart={handleDrag} />
}
