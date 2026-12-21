import { useEffect, useMemo, useState } from 'react'
import { MapPin, Plus, RotateCcw, Search, Trash2 } from 'lucide-react'
import EditModal, { FormField, FormInput, FormSelect } from './EditModal'

const CATEGORIES = ['元素生命', '丘丘部族', '深渊', '愚人众', '自律机关', '其他人类势力', '异种魔兽', '值得铭记的强敌', '地方传奇', '其他']
const ELEMENTS = [
  { value: '', label: '无元素' },
  { value: 'Fire', label: '火' },
  { value: 'Water', label: '水' },
  { value: 'Wind', label: '风' },
  { value: 'Elec', label: '雷' },
  { value: 'Grass', label: '草' },
  { value: 'Ice', label: '冰' },
  { value: 'Rock', label: '岩' },
]
const MAP_KINDS = [
  { value: '', label: '无' },
  { value: 'world_boss', label: '世界 Boss' },
  { value: 'nightsoul_trial', label: '夜魂试炼' },
  { value: 'local_legend', label: '地方传奇' },
]
const RES = [
  { key: 'phys', cn: '物理' },
  { key: 'fire', cn: '火' },
  { key: 'water', cn: '水' },
  { key: 'elec', cn: '雷' },
  { key: 'ice', cn: '冰' },
  { key: 'wind', cn: '风' },
  { key: 'rock', cn: '岩' },
  { key: 'grass', cn: '草' },
]

function num(value, fallback = '') {
  return Number.isFinite(Number(value)) ? Number(value) : fallback
}

function resToMap(resBase) {
  const map = {}
  for (const item of Array.isArray(resBase) ? resBase : []) {
    map[String(item.key).toLowerCase()] = Math.round(Number(item.value) * 1000) / 10
  }
  for (const item of RES) if (!(item.key in map)) map[item.key] = 10
  return map
}

function TextArea({ label, value, onChange, rows = 3, placeholder = '', field }) {
  return (
    <FormField label={label}>
      <textarea
        data-enemy-field={field}
        value={value || ''}
        onChange={e => onChange(e.target.value)}
        rows={rows}
        placeholder={placeholder}
        className="w-full resize-y rounded-lg border border-surface-600 bg-surface-800 px-3 py-2 text-sm text-white placeholder-surface-500 focus:border-primary-500 focus:outline-none"
      />
    </FormField>
  )
}

export default function EnemyEditModal({ isOpen, enemy, locations, candidates, saving, onClose, onSave, onReset }) {
  const [form, setForm] = useState({})
  const [res, setRes] = useState({})
  const [immune, setImmune] = useState('')
  const [links, setLinks] = useState([])
  const [markerSearch, setMarkerSearch] = useState('')

  useEffect(() => {
    if (!isOpen || !enemy) return
    setForm({
      name_zh: enemy.name_zh || '',
      title: enemy.title || '',
      category: enemy.category || '',
      subgroup: enemy.subgroup || '',
      element: enemy.element || '',
      map_kind: enemy.map_kind || '',
      description: enemy.description || '',
      custom_notes: enemy.custom_notes || '',
      hp: enemy.hp ?? '',
      hp_curve: enemy.hp_curve ?? '',
      atk: enemy.atk ?? '',
      atk_curve: enemy.atk_curve ?? '',
    })
    setRes(resToMap(enemy.res_base))
    setImmune((enemy.immune || []).join(', '))
    setLinks((locations || []).filter(l => l.manual).map(l => ({
      placementId: String(l.placement_id),
      note: l.manual_note || '',
      name: l.tooltip_title || l.map_name || '标点',
    })))
    setMarkerSearch('')
  }, [isOpen, enemy?.id])

  const linkedIds = useMemo(() => new Set(links.map(l => l.placementId)), [links])
  const matches = useMemo(() => {
    const q = markerSearch.trim().toLowerCase()
    return (candidates || [])
      .filter(c => !linkedIds.has(String(c.placement_id)))
      .filter(c => !q || `${c.name} ${c.map_name || ''}`.toLowerCase().includes(q))
      .slice(0, 24)
  }, [candidates, linkedIds, markerSearch])

  const update = (key, value) => setForm(prev => ({ ...prev, [key]: value }))

  const handleSave = () => {
    if (!enemy) return
    const name = String(form.name_zh || '').trim()
    if (!name) return
    const resBase = RES.map(item => ({ key: item.key, value: num(res[item.key], 10) / 100 }))
    const immuneList = immune.split(/[,，\s]+/).map(s => s.trim()).filter(Boolean)
    onSave({
      patch: {
        name_zh: name,
        title: form.title,
        category: form.category,
        subgroup: form.subgroup,
        element: form.element,
        map_kind: form.map_kind,
        description: form.description,
        custom_notes: form.custom_notes,
        hp: form.hp === '' ? null : num(form.hp),
        hp_curve: form.hp_curve === '' ? null : num(form.hp_curve),
        atk: form.atk === '' ? null : num(form.atk),
        atk_curve: form.atk_curve === '' ? null : num(form.atk_curve),
        res_base: resBase,
        immune: immuneList,
      },
      locations: links.map(l => ({ placementId: l.placementId, note: l.note })),
    })
  }

  const addLink = (candidate) => {
    setLinks(prev => [...prev, {
      placementId: String(candidate.placement_id),
      note: '',
      name: candidate.name || '标点',
    }])
  }

  return (
    <EditModal
      isOpen={isOpen}
      onClose={onClose}
      onSave={handleSave}
      title={`编辑敌情 · ${enemy?.name_zh || ''}`}
      saving={saving}
      wide
    >
      <div className="mb-4 flex items-center gap-2 text-[11px] text-surface-500">
        <span>ID：{enemy?.id_num != null ? `#${enemy.id_num}` : '地图补录'}</span>
        {enemy?._edited && <span className="rounded border border-amber-500/30 bg-amber-500/10 px-1.5 py-0.5 text-amber-300">已手动编辑</span>}
        <button
          type="button"
          onClick={onReset}
          className="ml-auto inline-flex items-center gap-1 rounded border border-surface-700 px-2 py-1 text-[10px] text-surface-400 hover:text-white hover:border-rose-500/50"
        >
          <RotateCcw size={10} />恢复默认
        </button>
      </div>

      <div className="grid gap-x-4 md:grid-cols-2">
        <FormInput label="显示名称" data-enemy-field="name" value={form.name_zh} onChange={v => update('name_zh', v)} />
        <FormInput label="称号 / 别名" value={form.title} onChange={v => update('title', v)} />
        <FormSelect label="分类" value={form.category} onChange={v => update('category', v)}
          options={CATEGORIES.map(v => ({ value: v, label: v }))} placeholder="未分类" />
        <FormInput label="子类" value={form.subgroup} onChange={v => update('subgroup', v)} />
        <FormSelect label="元素" value={form.element} onChange={v => update('element', v)} options={ELEMENTS} />
        <FormSelect label="地图类型" value={form.map_kind} onChange={v => update('map_kind', v)} options={MAP_KINDS} />
      </div>

      <TextArea label="简介" field="description" value={form.description} onChange={v => update('description', v)} rows={3} />
      <TextArea label="补充说明（手动编辑）" field="custom_notes" value={form.custom_notes} onChange={v => update('custom_notes', v)} rows={3}
        placeholder="可以补充机制、版本差异、个人备注等；会显示在详情页「机制与特性」中。" />

      <div className="mb-2 mt-1 text-xs font-medium text-surface-300">基础数值（系数 / 曲线）</div>
      <div className="grid gap-x-4 sm:grid-cols-2 lg:grid-cols-4">
        <FormInput label="生命系数" type="number" value={form.hp} onChange={v => update('hp', v)} />
        <FormInput label="生命成长曲线" type="number" value={form.hp_curve} onChange={v => update('hp_curve', v)} />
        <FormInput label="攻击系数" type="number" value={form.atk} onChange={v => update('atk', v)} />
        <FormInput label="攻击成长曲线" type="number" value={form.atk_curve} onChange={v => update('atk_curve', v)} />
      </div>

      <div className="mb-2 text-xs font-medium text-surface-300">基础抗性（百分比；未单独标注按 10%）</div>
      <div className="mb-4 grid grid-cols-4 gap-2">
        {RES.map(item => (
          <label key={item.key} className="text-[10px] text-surface-500">
            {item.cn}
            <input
              type="number"
              value={res[item.key] ?? 10}
              onChange={e => setRes(prev => ({ ...prev, [item.key]: e.target.value }))}
              className="mt-1 w-full rounded border border-surface-700 bg-surface-800 px-2 py-1 text-xs text-white focus:border-primary-500 focus:outline-none"
            />
          </label>
        ))}
      </div>
      <FormInput label="免疫元素（逗号分隔，如 fire, grass）" value={immune} onChange={setImmune} />

      <div className="mb-2 mt-2 flex items-center gap-2 text-xs font-medium text-surface-300">
        <MapPin size={12} />手动关联摹忆中枢标点
        <span className="text-[10px] font-normal text-surface-600">已关联 {links.length} 处（自动关联的标点不在此处）</span>
      </div>
      {links.length > 0 && (
        <div className="mb-3 space-y-1.5">
          {links.map(link => (
            <div key={link.placementId} className="flex items-center gap-2 rounded-lg border border-surface-800 bg-surface-900/40 px-2.5 py-1.5">
              <span className="min-w-0 flex-1 truncate text-[11px] text-surface-200">{link.name}</span>
              <input
                value={link.note}
                onChange={e => setLinks(prev => prev.map(l => l.placementId === link.placementId ? { ...l, note: e.target.value } : l))}
                placeholder="备注（可选）"
                className="w-40 rounded border border-surface-700 bg-surface-800 px-2 py-1 text-[10px] text-white focus:border-primary-500 focus:outline-none"
              />
              <button type="button" onClick={() => setLinks(prev => prev.filter(l => l.placementId !== link.placementId))}
                className="rounded p-1 text-surface-500 hover:text-rose-300" aria-label="移除关联">
                <Trash2 size={12} />
              </button>
            </div>
          ))}
        </div>
      )}
      <div className="rounded-lg border border-dashed border-surface-700 p-2">
        <div className="mb-2 flex items-center gap-2">
          <Search size={12} className="text-surface-500" />
          <input
            value={markerSearch}
            data-enemy-field="marker-search"
            onChange={e => setMarkerSearch(e.target.value)}
            placeholder="搜索标点名或地图名…"
            className="min-w-0 flex-1 bg-transparent text-xs text-white placeholder-surface-600 focus:outline-none"
          />
        </div>
        <div className="grid max-h-40 gap-1 overflow-y-auto sm:grid-cols-2">
          {matches.map(c => (
            <button key={c.placement_id} type="button" data-marker-placement={c.placement_id} onClick={() => addLink(c)}
              className="flex items-center gap-2 rounded px-2 py-1 text-left text-[10px] text-surface-400 hover:bg-surface-800 hover:text-white">
              <Plus size={10} className="shrink-0" />
              <span className="min-w-0 flex-1 truncate">{c.name}</span>
              <span className="shrink-0 text-surface-600">{c.map_name || ''}</span>
            </button>
          ))}
          {matches.length === 0 && <div className="px-2 py-1 text-[10px] text-surface-600">没有可关联的标点</div>}
        </div>
      </div>
    </EditModal>
  )
}
