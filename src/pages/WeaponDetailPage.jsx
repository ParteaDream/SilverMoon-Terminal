import { useState, useEffect, useRef } from 'react'
import { useParams, useNavigate, useLocation } from 'react-router-dom'
import { useDb } from '../context/DbContext'
import { useNav } from '../context/NavContext'
import { useTerminal } from '../context/TerminalContext'
import { PageMemoryProvider, usePageMemory } from '../context/PageMemoryContext'
import { useDetailScroll } from '../hooks/useDetailState'
import { useImageDrag } from '../hooks/useImageDrag'
import { Edit3, Sword, Info, Star, ChevronDown, Plus, Upload, Trash2, Image, FlaskConical, Package, Calculator } from 'lucide-react'
import AutoGrid from '../components/AutoGrid'
import EditModal, { FormInput, FormSelect, ImagePicker, SearchSelect } from '../components/EditModal'
import ColoredText from '../components/ColoredText'
import Lightbox from '../components/Lightbox'
import GalleryDropConfirm from '../components/GalleryDropConfirm'
import MaterialPhaseInfo from '../components/MaterialPhaseInfo'
import { ShareButton, useShareCard } from '../components/ShareCard'
import { buildWeaponShareSpec } from '../utils/shareCardSpecs.mjs'
import { buildWeaponMatIndex, computeWeaponTotals } from '../utils/trainCalcMath.js'
import { buildWeaponMaterialGroups, weaponPhaseRows, weaponSeriesFor } from '../utils/materialPhases.js'

const RARITY_STARS = { 1: '★', 2: '★★', 3: '★★★', 4: '★★★★', 5: '★★★★★' }
const CATEGORY_OPTIONS = [
  { value: '武器', label: '武器' },
  { value: '武器装扮', label: '武器装扮' },
  { value: 'TPS', label: 'TPS' },
]
const MATERIAL_TYPE_ZH = {
  character_ascension: '角色突破', weapon_ascension: '武器突破', talent: '天赋书',
  cooking: '食材', local_specialty: '地区特产', common: '通用掉落',
  boss_drop: 'Boss掉落', weekly_boss_drop: '周本掉落', event: '活动材料',
  valuable: '贵重物品',
}

/**
 * 解析精炼文本：将 [v1/v2/v3/v4/v5] 替换为当前精炼等级对应的值
 * 也支持 [v1% / v2% / ...] 格式
 */
function applyRefinement(text, rank) {
  if (!text) return text
  return text.replace(/\[([^\]]+)\]/g, (match, inner) => {
    const parts = inner.split('/').map(s => s.trim())
    if (parts.length === 5) {
      return parts[rank - 1] || parts[0]
    }
    return match
  })
}

/**
 * 武器详情 —— 现为「武器」板块右侧详情栏的内容，不再是独立页面。
 * 仍保留默认导出，供 /weapons/:id 这种深链直接渲染（见 App.jsx 路由）。
 */
export default function WeaponDetailPage() {
  const { id } = useParams()
  return <WeaponDetailPanel id={id} />
}

/**
 * @param {object} props
 * @param {string|number} props.id 武器 id（详情栏当前选中项）
 */
export function WeaponDetailPanel({ id }) {
  return (
    <PageMemoryProvider pageKey={`weapon_${id}`}>
      <WeaponDetailContent id={id} />
    </PageMemoryProvider>
  )
}

function WeaponDetailContent({ id }) {
  const { query } = useDb()
  const location = useLocation()
  const { launchTrainCalc } = useTerminal()
  const share = useShareCard()
  const [weapon, setWeapon] = useState(null)
  const [weaponTypes, setWeaponTypes] = useState([])
  const [loading, setLoading] = useState(true)
  const [editOpen, setEditOpen] = useState(false)
  const [form, setForm] = useState({})
  const [saving, setSaving] = useState(false)
  const [refinement, setRefinement] = useState(1)
  const [gallery, setGallery] = useState([])
  const [galleryDragOver, setGalleryDragOver] = useState(false)
  const [pendingDrops, setPendingDrops] = useState(null)  // 拖拽待确认 [{ id, name, path, previewUrl }]
  const [importingDrops, setImportingDrops] = useState(false)
  const pendingDropIdRef = useRef(0)
  const [lightbox, setLightbox] = useState(null)
  const [ascMats, setAscMats] = useState([])
  const [allMaterials, setAllMaterials] = useState([])
  const [editAscMat, setEditAscMat] = useState(null)
  const fileInputRef = useRef(null)
  useDetailScroll('weapon', id)

  useEffect(() => { loadAll() }, [id])

  async function loadAll() {
    try {
      const [wps, wtypes, amRaw, matsRaw] = await Promise.all([
        query('SELECT * FROM weapons WHERE id = ?', [id]),
        query('SELECT * FROM weapon_types'),
        query(`SELECT wam.*, m.name_zh AS material_name, m.type AS material_type, m.rarity, m.image
               FROM weapon_ascension_materials wam
               JOIN materials m ON wam.material_id = m.id
               WHERE wam.weapon_id = ?`, [id]).catch(() => ({ data: [] })),
        query('SELECT * FROM materials').catch(() => ({ data: [] })),
      ])
      const w = wps.data?.[0] || null
      if (w) {
        setWeapon(w)
        setForm(w)
        if (w.gallery_images) {
          try { setGallery(JSON.parse(w.gallery_images)) } catch (_) { setGallery([]) }
        } else {
          setGallery([])
        }
      }
      setWeaponTypes(wtypes.data || [])
      // DB 里的 quantity 是单次突破最大数量；这里补一份满级累计需求，
      // 与养成计算器共用同一张阶段表，避免两处显示对不上。
      const am = amRaw.data || []
      if (w) {
        const index = buildWeaponMatIndex(am.map(m => ({
          material_id: m.material_id,
          name_zh: m.material_name,
          type: m.material_type,
          rarity: m.rarity,
          image: m.image,
        })))
        const totals = computeWeaponTotals(w, index)
        const totalById = new Map((totals?.rows || []).map(r => [String(r.id), r.count]))
        for (const m of am) {
          m.total = totalById.get(String(m.material_id)) ?? null
          m.phases = weaponPhaseRows(m, w.rarity, weaponSeriesFor(m, index))
        }
      }
      setAscMats(am)
      setAllMaterials(matsRaw.data || [])
    } catch (e) {
      console.error('Failed to load weapon:', e)
    } finally {
      setLoading(false)
    }
  }

  async function handleSave() {
    if (saving) return
    setSaving(true)
    try {
      const newId = Number(form.id)
      const oldId = weapon.id
      if (newId !== oldId) {
        const dup = await query('SELECT COUNT(*) as cnt FROM weapons WHERE id = ?', [newId])
        if (dup.data?.[0]?.cnt > 0) { alert(`ID ${newId} 已存在，请使用其他 ID`); setSaving(false); return }
        await query('PRAGMA foreign_keys = OFF')
        try {
          await query('UPDATE weapon_ascension_materials SET weapon_id = ? WHERE weapon_id = ?', [newId, oldId])
          await query('UPDATE wish_rate_ups SET item_id = ? WHERE item_id = ? AND item_type = ?', [newId, oldId, 'weapon'])
          await query('UPDATE wish_banner_items SET item_id = ? WHERE item_id = ? AND item_type = ?', [newId, oldId, 'weapon'])
        } finally {
          await query('PRAGMA foreign_keys = ON')
        }
      }
      const keys = Object.keys(form)
      const sets = keys.map(k => `${k} = ?`).join(', ')
      await query(`UPDATE weapons SET ${sets} WHERE id = ?`, [...keys.map(k => form[k]), oldId])
      setEditOpen(false)
      await loadAll()
    } catch (e) {
      console.error('Save weapon failed:', e)
      alert('保存失败: ' + (e.message || '未知错误'))
    } finally {
      setSaving(false)
    }
  }

  // ── Gallery ──
  async function saveGallery(updated) {
    const json = JSON.stringify(updated)
    await query('UPDATE weapons SET gallery_images = ? WHERE id = ?', [json, weapon.id])
    setGallery(updated)
    await loadAll()
  }

  async function addGalleryImage(filename) {
    const updated = [...gallery, { label: filename, filename }]
    await saveGallery(updated)
  }

  async function removeGalleryImage(index) {
    const updated = gallery.filter((_, i) => i !== index)
    await saveGallery(updated)
  }

  async function handleGalleryDrop(e) {
    e.preventDefault()
    setGalleryDragOver(false)
    // 拖入图片后仅暂存，等待用户点击「确定导入」才真正导入（避免误拖重复添加）
    const items = []
    const files = e.dataTransfer?.files
    if (files && files.length > 0) {
      for (const file of files) {
        if (!file.type.startsWith('image/')) continue
        items.push({ id: ++pendingDropIdRef.current, name: file.name || file.path, path: file.path, file })
      }
    } else {
      // fallback: 从 text/plain 获取文件路径（支持资源面板拖来的文件）
      const text = e.dataTransfer?.getData('text/plain')
      if (text) {
        const name = String(text).split(/[\\/]/).pop() || text
        items.push({ id: ++pendingDropIdRef.current, name, path: text })
      }
    }
    if (items.length === 0) return
    for (const it of items) {
      if (it.file) {
        try { it.previewUrl = URL.createObjectURL(it.file) } catch (_) {}
      }
    }
    releasePendingPreviews(pendingDrops)
    setPendingDrops(items)
  }

  function releasePendingPreviews(items) {
    for (const it of (items || [])) {
      if (it.previewUrl) { try { URL.revokeObjectURL(it.previewUrl) } catch (_) {} }
    }
  }

  function cancelPendingDrops() {
    releasePendingPreviews(pendingDrops)
    setPendingDrops(null)
  }

  // 确认后才执行导入并加入图库
  async function confirmPendingDrops() {
    if (!pendingDrops || importingDrops) return
    setImportingDrops(true)
    const newImages = []
    for (const it of pendingDrops) {
      try {
        const result = await window.electronAPI?.importImageFile(it.path)
        if (result?.conflict) { alert(result.message); continue }
        if (result?.filename) newImages.push({ label: result.filename, filename: result.filename })
      } catch (err) {
        console.error('Import failed:', err)
      }
    }
    cancelPendingDrops()
    setImportingDrops(false)
    if (newImages.length > 0) {
      const updated = [...gallery, ...newImages]
      await saveGallery(updated)
    }
  }

  async function handleFileSelect(e) {
    const files = e.target.files
    if (!files?.length) return
    for (const file of files) {
      try {
        const result = await window.electronAPI?.importImageFile(file.path)
        if (result?.filename) await addGalleryImage(result.filename)
      } catch (err) {
        console.error('Import failed:', err)
      }
    }
    e.target.value = ''
  }

  // ── Ascension Materials ──
  async function handleSaveAscMat() {
    if (!editAscMat) return
    const m = editAscMat
    const mid = Number(m.material_id)
    if (m.id) {
      await query('UPDATE weapon_ascension_materials SET material_id=?, quantity=? WHERE id=?',
        [mid, m.quantity || null, m.id])
    } else {
      // 检查是否已存在相同武器的相同材料
      const existing = await query(
        'SELECT id FROM weapon_ascension_materials WHERE weapon_id=? AND material_id=?',
        [weapon.id, mid]
      )
      if (existing.data?.length > 0) {
        await query('UPDATE weapon_ascension_materials SET quantity=? WHERE id=?',
          [m.quantity || null, existing.data[0].id])
      } else {
        await query('INSERT INTO weapon_ascension_materials (weapon_id, material_id, quantity) VALUES (?,?,?)',
          [weapon.id, mid, m.quantity || null])
      }
    }
    setEditAscMat(null)
    await loadAll()
  }

  async function handleDeleteAscMat(row) {
    if (!confirm('确定删除此培养素材？')) return
    await query('DELETE FROM weapon_ascension_materials WHERE id = ?', [row.id])
    await loadAll()
  }

  if (loading) {
    return (
      <div className="h-full flex items-center justify-center">
        <div className="w-8 h-8 rounded-full border-2 border-primary-500 border-t-transparent animate-spin" />
      </div>
    )
  }

  if (!weapon) {
    return (
      <div className="p-8 text-center text-surface-500">武器未找到</div>
    )
  }

  const wt = weaponTypes.find(w => w.id === weapon.weapon_type_id)
  const descriptionText = applyRefinement(weapon.passive_description_zh, refinement)
  const materialPhaseGroups = buildWeaponMaterialGroups(ascMats)

  function openShareWeapon() {
    share.open({
      title: '分享武器',
      subtitle: [weapon.name_zh, wt?.name_zh].filter(Boolean).join(' · '),
      buildSpec: () => buildWeaponShareSpec({ weapon, weaponTypes, ascMats, refinement }),
    })
  }

  return (
    <div className="animate-fade-in">
      {/* Banner */}
      <div className="relative px-5 py-6 border-b border-surface-800 overflow-hidden">
        <div className="absolute inset-0 bg-surface-900" />
        <div className="relative z-10 flex flex-wrap items-start justify-between gap-4">
          <div className="flex items-start gap-4 min-w-0">
            <div className="w-20 h-20 rounded-2xl bg-surface-800/50 border border-surface-600 flex items-center justify-center flex-shrink-0 overflow-hidden shadow-lg">
              {(weapon.simple_art || weapon.image) ? (
                <LocalImage filename={weapon.simple_art || weapon.image} className="w-full h-full object-cover" />
              ) : (
                <Sword className="w-10 h-10 text-surface-500" />
              )}
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 mb-1">
                <h1 className="text-xl font-bold tracking-tight"><ColoredText text={weapon.name_zh} /></h1>
                <span className="text-accent-gold text-sm">{RARITY_STARS[weapon.rarity] || '★★★★'}</span>
                {weapon.name_en && <span className="text-sm text-surface-500 font-mono break-all line-clamp-1">{weapon.name_en}</span>}
              </div>
              {wt && <p className="text-sm text-surface-400 mb-3">{wt.name_zh}{weapon.category && weapon.category !== '武器' ? <span className="ml-2 text-xs text-surface-500">· {weapon.category}</span> : ''}</p>}
              <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs text-surface-400">
                <span>基础攻击力: {weapon.max_base_atk || weapon.base_atk}</span>
                {weapon.secondary_stat && <span>副属性: {weapon.secondary_stat} {weapon.max_secondary_stat_value || weapon.secondary_stat_value}</span>}
              </div>
            </div>
          </div>
          <div className="flex items-center gap-2 flex-shrink-0">
            <ShareButton onClick={openShareWeapon} />
            <button onClick={() => launchTrainCalc({ weaponId: weapon.id }, location.pathname)} className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs whitespace-nowrap bg-white/10 hover:bg-white/20 text-surface-200 hover:scale-105 transition-all flex-shrink-0">
              <Calculator className="w-3.5 h-3.5" />养成计算
            </button>
          </div>
          <button onClick={() => setEditOpen(true)} className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs whitespace-nowrap bg-[rgb(var(--color-1))] text-[rgb(var(--btn-text-1)_/_0.8)] hover:bg-[rgb(var(--scrollbar-thumb))] hover:text-[rgb(var(--btn-text-4th))] hover:scale-105 transition-all flex-shrink-0">
            <Edit3 className="w-3.5 h-3.5" />编辑
          </button>
        </div>
      </div>

      <div className="px-5 py-5 space-y-6" data-ui-glass-read="">
        {/* Basic Info — 攻击力一行、副属性一行 */}
        <SectionCard icon={<Info className="w-4 h-4" />} title="基本信息">
          <div className="space-y-2 text-sm">
            <div className="flex items-center gap-2 bg-surface-800/40 rounded-lg px-4 py-2.5">
              <span className="text-surface-500 shrink-0">基础攻击力</span>
              <span className="text-white font-medium">{weapon.base_atk}</span>
              <span className="text-surface-600">→</span>
              <span className="text-white font-medium">{weapon.max_base_atk || '-'}</span>
              <span className="text-surface-500 text-xs ml-2">Lv1 → Lv{weapon.rarity <= 2 ? '70' : '90'}</span>
            </div>
            {weapon.secondary_stat && (
            <div className="flex items-center gap-2 bg-surface-800/40 rounded-lg px-4 py-2.5">
              <span className="text-surface-500 shrink-0">副属性</span>
              <span className="text-white font-medium">{weapon.secondary_stat || '-'}</span>
              {weapon.secondary_stat && (
                <>
                  <span className="text-white font-medium">{weapon.secondary_stat_value ?? '-'}</span>
                  <span className="text-surface-600">→</span>
                  <span className="text-white font-medium">{weapon.max_secondary_stat_value ?? '-'}</span>
                  <span className="text-surface-500 text-xs ml-2">Lv1 → Lv{weapon.rarity <= 2 ? '70' : '90'}</span>
                </>
              )}
            </div>
            )}
            {weapon.description_zh && (
              <div className="bg-surface-800/40 rounded-lg px-4 py-2.5">
                <p className="text-sm text-surface-300 leading-relaxed"><ColoredText text={weapon.description_zh} /></p>
              </div>
            )}
          </div>
        </SectionCard>

        {/* Passive + Refinement slider */}
        {weapon.passive_name_zh && (
          <SectionCard icon={<Star className="w-4 h-4" />} title={`武器特效 · ${weapon.passive_name_zh}`}>
            <div className="space-y-4">
              {/* 精炼滑块 */}
              <div className="flex items-center gap-3">
                <span className="text-xs text-surface-500 shrink-0">精炼等级</span>
                <input
                  type="range" min="1" max="5" value={refinement}
                  onChange={e => setRefinement(Number(e.target.value))}
                  className="flex-1 h-1.5 rounded-full appearance-none bg-surface-700 cursor-pointer
                             [&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:w-4 [&::-webkit-slider-thumb]:h-4
                             [&::-webkit-slider-thumb]:rounded-full [&::-webkit-slider-thumb]:bg-primary-500
                             [&::-webkit-slider-thumb]:cursor-pointer"
                />
                <span className="text-sm font-bold text-primary-400 w-4 text-center">{refinement}</span>
              </div>
              {/* 特效文本（根据精炼动态替换） */}
              {weapon.passive_description_zh && (
                <p className="text-sm text-surface-300 leading-relaxed"><ColoredText text={descriptionText} /></p>
              )}
            </div>
          </SectionCard>
        )}

        {/* Story */}
        {weapon.story_zh && (
          <SectionCard icon={<Info className="w-4 h-4" />} title="背景故事">
            <p className="text-sm text-surface-300 leading-relaxed whitespace-pre-wrap"><ColoredText text={weapon.story_zh} /></p>
          </SectionCard>
        )}

        {/* Ascension Materials */}
        <SectionCard
          icon={<FlaskConical className="w-4 h-4" />}
          title="培养素材"
          extra={<MaterialPhaseInfo groups={materialPhaseGroups} />}
          onAdd={() => setEditAscMat({ material_id: '', quantity: '' })}
        >
          {ascMats.length > 0 ? (
            <AutoGrid min={158} gap={8} minCols={2}>
              {ascMats.map(m => (
                <MaterialBadge key={m.id} material={m} onEdit={() => setEditAscMat({ ...m })} onDelete={() => handleDeleteAscMat(m)} />
              ))}
            </AutoGrid>
          ) : (
            <Empty text="暂无培养素材" />
          )}
        </SectionCard>

        {/* Gallery */}
        <SectionCard icon={<Image className="w-4 h-4" />} title="图库">
          <AutoGrid min={170} gap={12} minCols={2}>
            {weapon.image && (
              <GalleryTile filename={weapon.image} label="武器图片" onClick={() => setLightbox(weapon.image)} />
            )}
            {weapon.simple_art && (
              <GalleryTile filename={weapon.simple_art} label="装备图" onClick={() => setLightbox(weapon.simple_art)} />
            )}
            {gallery.map((item, i) => (
              <div key={i} className="group relative">
                <GalleryTile filename={item.filename} label={item.label} onClick={() => setLightbox(item.filename)} />
                <button
                  onClick={() => removeGalleryImage(i)}
                  className="absolute top-1 right-1 p-1 rounded bg-black/50 text-red-400 opacity-0 group-hover:opacity-100 transition-opacity"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            ))}
            {/* 拖拽导入区域 */}
            <button
              onDragOver={e => { e.preventDefault(); setGalleryDragOver(true) }}
              onDragLeave={() => setGalleryDragOver(false)}
              onDrop={handleGalleryDrop}
              onClick={() => fileInputRef.current?.click()}
              className={`aspect-square rounded-xl border-2 border-dashed flex flex-col items-center justify-center gap-1.5 transition-colors ${
                galleryDragOver
                  ? 'border-primary-500 bg-primary-500/10 text-primary-400'
                  : 'border-surface-600 text-surface-500 hover:border-surface-400 hover:text-surface-300'
              }`}
            >
              {galleryDragOver ? <Upload className="w-6 h-6" /> : <Plus className="w-6 h-6" />}
              <span className="text-[10px]">
                {galleryDragOver ? '松开导入' : '添加图片'}
              </span>
            </button>
            <input ref={fileInputRef} type="file" accept="image/*" multiple className="hidden" onChange={handleFileSelect} />
          </AutoGrid>
          {!weapon.image && !weapon.simple_art && gallery.length === 0 && (
            <p className="text-xs text-surface-500 py-2">暂无图片，点击或拖拽添加</p>
          )}
        </SectionCard>
      </div>

      {/* Edit Modal */}
      <EditModal isOpen={editOpen} onClose={() => setEditOpen(false)} onSave={handleSave} saving={saving} title={`编辑武器 - ${weapon.name_zh}`}>
        <FormInput label="ID" value={form.id ?? 0} onChange={v => setForm({ ...form, id: v === '' ? 0 : Number(v) })} type="number" />
        <div className="grid grid-cols-2 gap-x-6">
          <FormInput label="中文名" value={form.name_zh} onChange={v => setForm({ ...form, name_zh: v })} />
          <FormInput label="英文名" value={form.name_en} onChange={v => setForm({ ...form, name_en: v })} />
          <FormInput label="稀有度 (1-5)" value={form.rarity} onChange={v => setForm({ ...form, rarity: Number(v) })} type="number" />
          <FormSelect label="武器类型" value={form.weapon_type_id} onChange={v => setForm({ ...form, weapon_type_id: Number(v) })}
            options={weaponTypes.map(w => ({ value: w.id, label: w.name_zh }))} />
          <FormSelect label="分类" value={form.category || '武器'} onChange={v => setForm({ ...form, category: v })} options={CATEGORY_OPTIONS} />
          <FormInput label="基础攻击力" value={form.base_atk} onChange={v => setForm({ ...form, base_atk: v ? Number(v) : null })} type="number" />
          <FormInput label="满级攻击力" value={form.max_base_atk} onChange={v => setForm({ ...form, max_base_atk: v ? Number(v) : null })} type="number" />
          <FormInput label="副属性名称" value={form.secondary_stat} onChange={v => setForm({ ...form, secondary_stat: v })} />
          <FormInput label="副属性值(Lv1)" value={form.secondary_stat_value} onChange={v => setForm({ ...form, secondary_stat_value: v })} placeholder="例: 14.4%" />
          <FormInput label="满级副属性值" value={form.max_secondary_stat_value} onChange={v => setForm({ ...form, max_secondary_stat_value: v })} placeholder="例: 66.2%" />
        </div>
        <FormInput label="被动名称" value={form.passive_name_zh} onChange={v => setForm({ ...form, passive_name_zh: v })} />
        <FormInput label="被动描述" value={form.passive_description_zh} onChange={v => setForm({ ...form, passive_description_zh: v })} multiline />
        <FormInput label="简介" value={form.description_zh} onChange={v => setForm({ ...form, description_zh: v })} multiline />
        <FormInput label="背景故事" value={form.story_zh} onChange={v => setForm({ ...form, story_zh: v })} multiline />
        <div className="grid grid-cols-2 gap-x-6">
          <ImagePicker label="武器图片" currentImage={form.image} onSelect={v => setForm({ ...form, image: v })} onRemove={() => setForm({ ...form, image: null })} />
          <ImagePicker label="装备图" currentImage={form.simple_art} onSelect={v => setForm({ ...form, simple_art: v })} onRemove={() => setForm({ ...form, simple_art: null })} />
        </div>
      </EditModal>

      {/* Lightbox */}
      {lightbox && (
        <Lightbox filename={lightbox} onClose={() => setLightbox(null)} />
      )}

      {/* 图库拖拽导入确认浮条 */}
      <GalleryDropConfirm
        items={pendingDrops}
        importing={importingDrops}
        onConfirm={confirmPendingDrops}
        onCancel={cancelPendingDrops}
      />
      {/* Ascension Material edit modal */}
      {editAscMat && (
        <EditModal isOpen={!!editAscMat} onClose={() => setEditAscMat(null)} onSave={handleSaveAscMat} saving={saving}
          title={editAscMat.id ? '编辑培养素材' : '添加培养素材'}>
          <SearchSelect label="材料" value={editAscMat.material_id} onChange={v => setEditAscMat({ ...editAscMat, material_id: v ? Number(v) : '' })}
            options={allMaterials.map(m => ({ value: m.id, label: `${m.name_zh} (${MATERIAL_TYPE_ZH[m.type] || m.type})`, image: m.image }))} />
          <FormInput label="单次突破数量" value={editAscMat.quantity} onChange={v => setEditAscMat({ ...editAscMat, quantity: v })} placeholder="例: 18" />
        </EditModal>
      )}
    </div>
  )
}

// ── Sub-components ──

function MaterialBadge({ material, onEdit, onDelete }) {
  const navigate = useNavigate()
  const { savePage } = useNav()
  const { saveNow } = usePageMemory()
  const RARITY_COLORS = { 1: 'border-gray-500/30', 2: 'border-green-500/30', 3: 'border-blue-500/30', 4: 'border-purple-500/30', 5: 'border-amber-500/30' }
  const single = Number(material.quantity) || 0
  const total = Number(material.total) || 0
  const hasTotal = total > 0 && Number.isFinite(total)

  function handleClick() {
    if (material.material_id) {
      saveNow()
      savePage('materials')
      navigate(`/materials/${material.material_id}`)
    }
  }

  return (
    <div onClick={handleClick}
      className={`flex items-center gap-2 px-3 py-2 rounded-lg bg-surface-800/50 border ${RARITY_COLORS[material.rarity] || 'border-surface-700/50'} group relative cursor-pointer hover:border-primary-500/30 transition-colors`}>
      {material.image ? (
        <LocalImage filename={material.image} className="w-8 h-8 rounded object-cover flex-shrink-0" />
      ) : (
        <div className="w-8 h-8 rounded bg-surface-700 flex items-center justify-center flex-shrink-0">
          <FlaskConical className="w-4 h-4 text-surface-500" />
        </div>
      )}
      <div className="min-w-0 flex-1">
        <p className="text-xs font-medium text-surface-200 break-words leading-tight line-clamp-2">{material.material_name || material.material_id}</p>
        {hasTotal && (
          <p className="text-[10px] text-surface-500 leading-tight" title={`满级累计需要 ${total} 个`}>
            累计: {total}
          </p>
        )}
        {!hasTotal && single > 0 && (
          <p className="text-[10px] text-surface-500">数量: {single}</p>
        )}
      </div>
      {(onEdit || onDelete) && (
        <div className="flex items-center gap-0.5 opacity-0 group-hover:opacity-100 transition-opacity flex-shrink-0">
          {onEdit && <button onClick={e => { e.stopPropagation(); onEdit() }} className="p-0.5 text-surface-400 hover:text-primary-400"><Edit3 className="w-3 h-3" /></button>}
          {onDelete && <button onClick={e => { e.stopPropagation(); onDelete() }} className="p-0.5 text-surface-400 hover:text-red-400"><Trash2 className="w-3 h-3" /></button>}
        </div>
      )}
    </div>
  )
}

function Empty({ text }) {
  return <p className="text-xs text-surface-500 py-2">{text}</p>
}

function SectionCard({ icon, title, children, onAdd, extra }) {
  const [collapsed, setCollapsed] = useState(false)
  return (
    <div className="rounded-xl border border-surface-800 bg-surface-900/50 overflow-hidden">
      <div
        data-search-expandable
        data-collapsed={collapsed ? '1' : '0'}
        aria-expanded={!collapsed}
        className="flex items-center gap-2 px-5 py-3 border-b border-surface-800 cursor-pointer select-none hover:bg-surface-800/30 transition-colors"
        onClick={e => {
          if (e.target.closest('button, a, input, select, textarea')) return
          setCollapsed(!collapsed)
        }}
      >
        <ChevronDown className={`w-3.5 h-3.5 text-surface-500 transition-transform ${collapsed ? '-rotate-90' : ''}`} />
        <span className="text-primary-400">{icon}</span>
        <h2 className="text-sm font-semibold flex-1">{title}</h2>
        <div className="flex items-center gap-1">
          {extra}
          {onAdd && (
            <button
              onClick={onAdd}
              aria-label="添加培养素材"
              className="p-1 rounded hover:bg-surface-600 text-surface-400 hover:text-white transition-colors"
              title="添加"
            >
              <Plus className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      </div>
      {!collapsed && <div className="px-5 py-4">{children}</div>}
    </div>
  )
}

function GalleryTile({ filename, label, onClick }) {
  const [src, setSrc] = useState(null)
  const [natural, setNatural] = useState({ w: 0, h: 0 })
  const { readImage } = useDb()
  useEffect(() => {
    let cancelled = false
    setSrc(null)
    setNatural({ w: 0, h: 0 })
    if (!filename) return () => { cancelled = true }
    ;(async () => {
      const data = await readImage(filename)
      if (!cancelled && data) setSrc(data)
    })()
    return () => { cancelled = true }
  }, [filename, readImage])

  let imgStyle = {}
  if (natural.w > 0 && natural.h > 0) {
    const maxSide = 200
    const ratio = Math.min(maxSide / natural.w, maxSide / natural.h, 1)
    imgStyle = { width: natural.w * ratio, height: natural.h * ratio, maxWidth: '100%' }
  }

  return (
    <div onClick={onClick} className="cursor-pointer rounded-xl bg-surface-800/50 border border-surface-700 overflow-hidden hover:border-primary-500/50 transition-colors">
      <div className="bg-surface-700/50 flex items-center justify-center p-2 min-h-[80px]">
        {src ? (
          <img
            src={src} alt=""
            style={imgStyle}
            className="rounded object-contain max-h-[200px]"
            onLoad={(e) => {
              const img = e.target
              setNatural({ w: img.naturalWidth, h: img.naturalHeight })
            }}
          />
        ) : (
          <Sword className="w-8 h-8 text-surface-500" />
        )}
      </div>
      <div className="p-2">
        <p className="text-[10px] text-surface-400 text-center break-words leading-tight line-clamp-2">{label}</p>
      </div>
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

