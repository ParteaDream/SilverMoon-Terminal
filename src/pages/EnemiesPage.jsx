// ═════════════════════════════════════════════════════════════════
// EnemiesPage.jsx — 敌情板块
//
// 数据分三块（electron/enemy-archive.json 落库）：
//   enemy_archive     大世界敌人主档案（alioth 全量 + 摹忆中枢地图补录）
//   enemy_appearances 深境螺旋 / 幻想真境剧诗 / 幽境危战 的出场记录
//   enemy_locations   摹忆中枢地图标点（世界 Boss / 夜魂试炼 / 地方传奇）
//
// 设计原则：主档案永远以「大世界常规版本」为准，挑战版本只作为出场记录
// 附在详情下方；不从挑战数据反向覆盖基础属性。
// ═════════════════════════════════════════════════════════════════
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import {
  Search, MapPin, Swords, ChevronDown, ChevronRight, Shield, Heart, Zap,
  RefreshCw, Database, BookOpen, Crosshair, ExternalLink, Sparkles,
  AlertTriangle, Loader2, CircleDot, Info, LayoutGrid, LayoutList, Rows3,
  SlidersHorizontal, Pencil,
} from 'lucide-react'
import { useDb } from '../context/DbContext'
import { useTerminal } from '../context/TerminalContext'
import useSplitDetail from '../hooks/useSplitDetail'
import { useLazyImage } from '../hooks/useLazyImage'
import SplitDetail from '../components/SplitDetail'
import AuxSourcePicker from '../components/AuxSourcePicker'
import EnemyEditModal from '../components/EnemyEditModal'
import Lightbox from '../components/Lightbox'
import { loadAuxSources, saveAuxSources, toggleAuxSource } from '../utils/auxSourcePrefs'
import { calcEnemyStats } from '../utils/monsterScaling.mjs'

const MODE_META = {
  spiral_abyss: { label: '深境螺旋', short: '深渊', cls: 'text-sky-300 bg-sky-500/10 border-sky-500/25' },
  imaginarium_theater: { label: '幻想真境剧诗', short: '剧诗', cls: 'text-violet-300 bg-violet-500/10 border-violet-500/25' },
  perilous_trail: { label: '幽境危战', short: '危战', cls: 'text-rose-300 bg-rose-500/10 border-rose-500/25' },
}

const MAP_KIND_META = {
  world_boss: { label: '世界 Boss', cls: 'text-amber-300 bg-amber-500/10 border-amber-500/25' },
  nightsoul_trial: { label: '夜魂试炼', cls: 'text-teal-300 bg-teal-500/10 border-teal-500/25' },
  local_legend: { label: '地方传奇', cls: 'text-fuchsia-300 bg-fuchsia-500/10 border-fuchsia-500/25' },
}

const ELEMENT_META = {
  Fire: { cn: '火', dot: 'bg-red-400', cls: 'text-red-300 bg-red-500/10 border-red-500/25' },
  Water: { cn: '水', dot: 'bg-blue-400', cls: 'text-blue-300 bg-blue-500/10 border-blue-500/25' },
  Wind: { cn: '风', dot: 'bg-teal-300', cls: 'text-teal-300 bg-teal-500/10 border-teal-500/25' },
  Elec: { cn: '雷', dot: 'bg-violet-400', cls: 'text-violet-300 bg-violet-500/10 border-violet-500/25' },
  Grass: { cn: '草', dot: 'bg-green-400', cls: 'text-green-300 bg-green-500/10 border-green-500/25' },
  Ice: { cn: '冰', dot: 'bg-cyan-300', cls: 'text-cyan-300 bg-cyan-500/10 border-cyan-500/25' },
  Rock: { cn: '岩', dot: 'bg-amber-400', cls: 'text-amber-300 bg-amber-500/10 border-amber-500/25' },
}

const RES_META = [
  { key: 'phys', cn: '物理' },
  { key: 'fire', cn: '火' },
  { key: 'water', cn: '水' },
  { key: 'elec', cn: '雷' },
  { key: 'ice', cn: '冰' },
  { key: 'wind', cn: '风' },
  { key: 'rock', cn: '岩' },
  { key: 'grass', cn: '草' },
]

const SOURCE_TABS = [
  { key: 'all', label: '全部敌人', short: '全部' },
  { key: 'spiral_abyss', label: '深境螺旋', short: '深渊' },
  { key: 'imaginarium_theater', label: '幻想真境剧诗', short: '剧诗' },
  { key: 'perilous_trail', label: '幽境危战', short: '危战' },
  { key: 'map', label: '摹忆中枢', short: '摹忆' },
]

const VIEWS = [
  { key: 'grid', label: '网格视图', icon: LayoutGrid },
  { key: 'compact', label: '紧凑列表', icon: Rows3 },
  { key: 'card', label: '卡片视图', icon: LayoutList },
]

const SORTS = [
  { key: 'id', label: '编号（默认）' },
  { key: 'appearances', label: '出场最多' },
  { key: 'name', label: '名称 A→Z' },
]

function parseJson(value, fallback) {
  if (!value) return fallback
  if (typeof value !== 'string') return value
  try { return JSON.parse(value) } catch { return fallback }
}

function norm(value) {
  return String(value || '').replace(/[「」『』\s·•・\-—_/（）()]/g, '').toLowerCase()
}

/** alioth 的 name/title 可能带 <color style="...">，展示与搜索都要去掉 */
function plainText(value) {
  return String(value == null ? '' : value)
    .replace(/<br\s*\/?>/gi, ' ')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .trim()
}

function textOfGuide(guide) {
  if (!guide || !Array.isArray(guide.sections)) return ''
  return guide.sections.map(s => `${s.title || ''} ${(s.lines || []).join(' ')}`).join(' ')
}

function tooltipFromSpecial(...values) {
  for (const value of values) {
    const data = parseJson(value, null)
    const tooltip = data?.tooltip
    if (tooltip && (tooltip.title || tooltip.body)) return tooltip
  }
  return null
}

function markerKind(row, tooltip) {
  const body = String(tooltip?.body || '')
  if (/夜魂[•·]?.*试炼/.test(body)) return 'nightsoul_trial'
  if (/地方传奇/.test(body) || row.marker_category === '地方传奇') return 'local_legend'
  return 'world_boss'
}

function parseMarkerCandidate(row) {
  const tooltip = tooltipFromSpecial(row.placement_special, row.marker_special)
  return {
    ...row,
    placement_id: String(row.placement_id || ''),
    name: plainText(row.custom_name || row.marker_name || tooltip?.title || '未命名标点'),
    tooltip_title: plainText(tooltip?.title || row.custom_name || row.marker_name || ''),
    tooltip_body: String(tooltip?.body || ''),
    kind: markerKind(row, tooltip),
  }
}

function manualLocation(row) {
  const candidate = parseMarkerCandidate(row)
  return {
    ...candidate,
    id: `manual:${row.manual_id}`,
    enemy_id: String(row.enemy_id || ''),
    manual: true,
    manual_note: row.manual_note || '',
    world_hp: [],
    achievements: [],
    res_note: '',
    image: row.marker_image || null,
  }
}

function parseEnemy(row) {
  const guide = parseJson(row.guide, null)
  const tutorial = parseJson(row.tutorial, [])
  const rawId = row.alioth_id != null ? Number(row.alioth_id) : (/^\d+$/.test(String(row.id)) ? Number(row.id) : null)
  return {
    ...row,
    name_zh: plainText(row.name_zh),
    title: plainText(row.title),
    custom_notes: plainText(row.custom_notes),
    id_num: Number.isFinite(rawId) ? rawId : null,
    _edited: Boolean(row._edited),
    res_base: parseJson(row.res_base, []),
    res_states: parseJson(row.res_states, []),
    immune: parseJson(row.immune, []),
    guide,
    tutorial: Array.isArray(tutorial) ? tutorial : [],
    summon: parseJson(row.summon, []),
    drops: parseJson(row.drops, []),
    base_id: row.base_id ? String(row.base_id) : null,
    is_variant: Number(row.is_variant) || 0,
    _guideText: textOfGuide(guide),
    _tutorialText: Array.isArray(tutorial) ? tutorial.map(t => t?.text || '').join(' ') : '',
  }
}

function imageFile(enemy) {
  if (enemy.local_image) return enemy.local_image
  return enemy.icon ? `${enemy.icon}.webp` : ''
}

function EnemyImage({ enemy, size = 48, className = '' }) {
  const file = imageFile(enemy)
  // 图标放在外置图包的 Monster/ 目录；这里统一走图包读取，不依赖 public/。
  const { ref, src } = useLazyImage(file || null, Math.max(64, size * 2))
  const remote = !file && enemy.image_url
  return (
    <div
      ref={ref}
      className={`flex items-center justify-center overflow-hidden rounded-lg bg-surface-800/60 border border-surface-700/70 text-surface-600 ${className}`}
      style={{ width: size, height: size }}
    >
      {src ? (
        <img src={src} alt={enemy.name_zh || '敌人'} width={size} height={size}
          draggable={false} className="h-full w-full object-contain" />
      ) : remote ? (
        <img src={enemy.image_url} alt={enemy.name_zh || '敌人'} width={size} height={size}
          draggable={false} loading="lazy" className="h-full w-full object-contain" />
      ) : (
        <Swords size={Math.round(size * 0.45)} />
      )}
    </div>
  )
}

function ElementBadge({ element }) {
  const meta = ELEMENT_META[element]
  if (!meta) return null
  return (
    <span className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded border text-[10px] ${meta.cls}`}>
      <span className={`w-1.5 h-1.5 rounded-full ${meta.dot}`} />
      {meta.cn}
    </span>
  )
}

function ModeBadge({ mode }) {
  const meta = MODE_META[mode]
  if (!meta) return null
  return <span className={`inline-flex px-1.5 py-0.5 rounded border text-[10px] ${meta.cls}`}>{meta.short}</span>
}

function pct(value) {
  const n = Number(value)
  if (!Number.isFinite(n)) return '—'
  return `${Math.round(n * 100)}%`
}

function fmtStat(value) {
  const n = Number(value)
  if (!Number.isFinite(n) || n <= 0) return '—'
  if (n >= 1e8) return `${(n / 1e8).toFixed(2)}亿`
  if (n >= 1e4) return `${(n / 1e4).toFixed(n >= 1e6 ? 1 : 2)}万`
  return Math.round(n).toLocaleString('zh-CN')
}

// 摹忆中枢标点的 tooltip 里有手写背景/目标/机制；去掉标题、等级血量与抗性行，
// 只留可读正文，供详情页与玉璃 Guide 合并展示。
function tooltipNotes(body, title = '') {
  const lines = String(body || '')
    .split('\n')
    .map(s => s.replace(/<[^>]*>/g, '').replace(/&nbsp;/g, ' ').trim())
    .filter(Boolean)
  const out = []
  for (const raw of lines) {
    const line = raw.replace(/^[•·]\s*/, '')
    if (!line) continue
    if (title && line === title) continue
    if (/^世界[89]/.test(line)) continue
    if (/^抗性[:：]/.test(line)) continue
    if (/^夜魂[•·]/.test(line)) continue
    if (/^(常态|蓄力|物抗|御空|瘫痪|免疫|护盾)/.test(line) && /抗/.test(line)) continue
    out.push(line)
  }
  return [...new Set(out)]
}

function ResistGrid({ enemy }) {
  const base = new Map((enemy.res_base || []).map(r => [String(r.key).toLowerCase(), r.value]))
  const immune = new Set((enemy.immune || []).map(k => String(k).toLowerCase()))
  return (
    <div className="grid grid-cols-4 gap-1.5">
      {RES_META.map(r => {
        const value = base.get(r.key)
        const isImmune = immune.has(r.key)
        return (
          <div key={r.key} className="rounded-lg border border-surface-700/70 bg-surface-800/50 px-2 py-1.5">
            <div className="text-[10px] text-surface-500">{r.cn}</div>
            <div className={`text-xs font-medium ${isImmune ? 'text-amber-300' : (Number(value) < 0 ? 'text-emerald-300' : 'text-surface-200')}`}>
              {isImmune ? '免疫' : (value == null ? '10%' : pct(value))}
            </div>
          </div>
        )
      })}
    </div>
  )
}

function VariantPanel({ variant }) {
  if (!variant) return null
  const res = Array.isArray(variant.res) ? variant.res : []
  const buffs = Array.isArray(variant.buffs) ? variant.buffs.filter(b => b && (b.name || b.desc)) : []
  const lines = (value) => (Array.isArray(value) ? value : (value ? [value] : [])).filter(Boolean)
  return (
    <div className="mx-2 mb-2 rounded-lg border border-primary-500/20 bg-primary-500/5 px-2.5 py-2 space-y-2">
      {(variant.name || variant.title?.length > 0) && (
        <div>
          <div className="text-[11px] font-medium text-primary-200">{variant.name}</div>
          {variant.title?.length > 0 && <div className="text-[10px] text-surface-500">{lines(variant.title).join(' · ')}</div>}
        </div>
      )}
      <div className="flex flex-wrap gap-1.5">
        {variant.hp_mult != null && <span className="px-1.5 py-0.5 rounded bg-surface-800 border border-surface-700 text-[10px] text-surface-300">生命 ×{variant.hp_mult}</span>}
        {variant.hp != null && <span className="px-1.5 py-0.5 rounded bg-surface-800 border border-surface-700 text-[10px] text-surface-300">HP {Number(variant.hp).toLocaleString()}</span>}
        {variant.level != null && <span className="px-1.5 py-0.5 rounded bg-surface-800 border border-surface-700 text-[10px] text-surface-300">Lv.{variant.level}</span>}
        {variant.shield != null && <span className="px-1.5 py-0.5 rounded bg-surface-800 border border-surface-700 text-[10px] text-surface-300">护盾</span>}
      </div>
      {variant.desc && <p className="text-[10px] text-surface-400 leading-relaxed whitespace-pre-wrap">{variant.desc}</p>}
      {res.length > 0 && (
        <div>
          <div className="text-[9px] text-surface-500 mb-1">版本抗性</div>
          <ResistGrid enemy={{ res_base: res, immune: [] }} />
        </div>
      )}
      {(variant.advantages || variant.disadvantages) && (
        <div className="flex flex-wrap gap-1.5">
          {variant.advantages && <span className="px-1.5 py-0.5 rounded bg-emerald-500/10 border border-emerald-500/20 text-[10px] text-emerald-300">优势：{variant.advantages}</span>}
          {variant.disadvantages && <span className="px-1.5 py-0.5 rounded bg-rose-500/10 border border-rose-500/20 text-[10px] text-rose-300">劣势：{variant.disadvantages}</span>}
        </div>
      )}
      {buffs.length > 0 && (
        <div className="space-y-1">
          <div className="text-[9px] text-surface-500">版本增益</div>
          {buffs.map((b, i) => (
            <div key={i} className="rounded bg-surface-900/60 border border-surface-800 px-2 py-1">
              {b.name && <div className="text-[10px] text-surface-200">{b.name}</div>}
              {b.desc && <div className="text-[10px] text-surface-500 leading-relaxed whitespace-pre-wrap">{b.desc}</div>}
            </div>
          ))}
        </div>
      )}
      {variant.tutorial && <p className="text-[10px] text-surface-400 leading-relaxed whitespace-pre-wrap">{variant.tutorial}</p>}
    </div>
  )
}

function Section({ title, icon: Icon, children, defaultOpen = false, count }) {
  return (
    <details open={defaultOpen} className="group border-t border-surface-800 first:border-t-0">
      <summary className="flex items-center gap-2 cursor-pointer select-none px-1 py-2.5 text-xs text-surface-300 hover:text-white">
        {Icon && <Icon size={13} className="text-surface-500" />}
        <span className="font-medium">{title}</span>
        {count != null && <span className="text-[10px] text-surface-600">{count}</span>}
        <ChevronDown size={13} className="ml-auto text-surface-600 transition-transform group-open:rotate-180" />
      </summary>
      <div className="pb-3">{children}</div>
    </details>
  )
}

function EnemyCard({ enemy, active, onSelect, appInfo, locCount }) {
  return (
    <button
      type="button"
      onClick={() => onSelect(enemy.id)}
      data-enemy-id={enemy.id}
      className={`w-full text-left rounded-xl border p-3 transition-colors
        ${active
          ? 'border-primary-500/70 bg-primary-500/10'
          : 'border-surface-800 bg-surface-900/40 hover:border-surface-600 hover:bg-surface-800/50'}`}
    >
      <div className="flex gap-3">
        <EnemyImage enemy={enemy} size={48} />
        <div className="min-w-0 flex-1">
          <div className="flex items-start gap-1.5">
            <span className="text-sm font-medium text-white truncate">{enemy.name_zh}</span>
            <ElementBadge element={enemy.element} />
          </div>
          {enemy.title && <div className="text-[11px] text-surface-500 truncate mt-0.5">{enemy.title}</div>}
          <div className="flex flex-wrap items-center gap-1 mt-1.5">
            <span className="px-1.5 py-0.5 rounded border border-surface-700 bg-surface-800/70 text-[10px] text-surface-400">
              {enemy.category || '敌人'}
            </span>
            {enemy.subgroup && <span className="text-[10px] text-surface-600 truncate">{enemy.subgroup}</span>}
          </div>
        </div>
      </div>
      {(appInfo?.total > 0 || locCount > 0) && (
        <div className="flex flex-wrap items-center gap-2 mt-2.5 text-[10px] text-surface-500">
          {appInfo?.total > 0 && (
            <span className="inline-flex items-center gap-1"><Swords size={10} />出场 {appInfo.total}</span>
          )}
          {appInfo?.modes?.size > 0 && (
            <span className="flex gap-1">{[...appInfo.modes].map(m => <ModeBadge key={m} mode={m} />)}</span>
          )}
          {locCount > 0 && <span className="inline-flex items-center gap-1"><MapPin size={10} />{locCount} 处标点</span>}
        </div>
      )}
    </button>
  )
}

function EnemyGridTile({ enemy, active, onSelect, appInfo, locCount }) {
  const meta = ELEMENT_META[enemy.element]
  return (
    <button
      type="button"
      onClick={() => onSelect(enemy.id)}
      data-enemy-id={enemy.id}
      title={`${enemy.name_zh}${enemy.title ? ` · ${enemy.title}` : ''}`}
      className={`group flex min-w-0 items-center gap-2 rounded-lg border px-2 py-1.5 text-left transition-colors
        ${active
          ? 'border-primary-500/70 bg-primary-500/10'
          : 'border-surface-800 bg-surface-900/40 hover:border-surface-600 hover:bg-surface-800/50'}`}
    >
      <EnemyImage enemy={enemy} size={30} className="shrink-0" />
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-1">
          <span className="truncate text-[12px] font-medium text-white">{enemy.name_zh}</span>
          {meta && <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${meta.dot}`} />}
        </div>
        <div className="mt-0.5 flex min-w-0 items-center gap-1 text-[9px] text-surface-500">
          <span className="truncate">{enemy.title || enemy.category || '敌人'}</span>
          {(appInfo?.total > 0 || locCount > 0) && (
            <span className="ml-auto flex shrink-0 items-center gap-1 text-surface-600">
              {appInfo?.total > 0 && <span>{appInfo.total} 场</span>}
              {locCount > 0 && <MapPin size={8} />}
            </span>
          )}
        </div>
      </div>
    </button>
  )
}

function EnemyCompactRow({ enemy, active, onSelect, appInfo, locCount }) {
  return (
    <button
      type="button"
      onClick={() => onSelect(enemy.id)}
      data-enemy-id={enemy.id}
      title={`${enemy.name_zh}${enemy.title ? ` · ${enemy.title}` : ''}`}
      className={`grid w-full grid-cols-[minmax(0,1fr)_84px_58px_64px] items-center gap-2 px-2 py-[5px] text-left
        border-b border-surface-800/70 last:border-b-0 transition-colors
        ${active ? 'bg-primary-500/10 text-white' : 'text-surface-300 hover:bg-surface-800/50 hover:text-white'}`}
    >
      <span className="flex min-w-0 items-center gap-2">
        <EnemyImage enemy={enemy} size={24} className="shrink-0" />
        <span className="min-w-0">
          <span className="block truncate text-[11.5px] font-medium">{enemy.name_zh}</span>
          {enemy.title && <span className="block truncate text-[9px] text-surface-600">{enemy.title}</span>}
        </span>
      </span>
      <span className="truncate text-[10px] text-surface-500">{enemy.category || '敌人'}</span>
      <span className="text-right text-[10px] text-surface-500">{appInfo?.total ? `${appInfo.total} 场` : '—'}</span>
      <span className="text-right text-[10px] text-surface-500">{locCount ? `${locCount} 标点` : '—'}</span>
    </button>
  )
}

export default function EnemiesPage() {
  const { query, devMode } = useDb()
  const { launchMemoryHub } = useTerminal()
  const { id: routeId } = useParams()
  const [searchParams] = useSearchParams()
  const location = useLocation()
  const navigate = useNavigate()

  const [monsters, setMonsters] = useState([])
  const [appearances, setAppearances] = useState([])
  const [locations, setLocations] = useState([])
  const [markerCandidates, setMarkerCandidates] = useState([])
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState('')
  const [editingId, setEditingId] = useState(null)
  const [savingEnemy, setSavingEnemy] = useState(false)

  const [search, setSearch] = useState('')
  const [source, setSource] = useState('all')
  const [category, setCategory] = useState('')
  const [element, setElement] = useState('')
  const [sort, setSort] = useState('id')
  const [crawl, setCrawl] = useState(null)
  const [expandedApp, setExpandedApp] = useState(null)
  const [view, setView] = useState(() => {
    try { return localStorage.getItem('enemies_view') || 'grid' } catch { return 'grid' }
  })
  const [showDevOptions, setShowDevOptions] = useState(false)
  useEffect(() => {
    try { localStorage.setItem('enemies_view', view) } catch { /* ignore */ }
  }, [view])
  const [auxSources, setAuxSources] = useState(loadAuxSources)
  useEffect(() => { saveAuxSources(auxSources) }, [auxSources])
  const toggleAux = (id) => setAuxSources(prev => toggleAuxSource(prev, id))
  // 玉璃本身就是敌情主源；这里只提供观测枢作为补充
  const obcEnabled = auxSources.includes('mihoyoWiki')

  const loadData = useCallback(async () => {
    setLoading(true)
    setLoadError('')
    try {
      const [monRes, appRes, locRes, ovRes, manualRes, candidateRes] = await Promise.all([
        query('SELECT * FROM enemy_archive ORDER BY sort_order, name_zh'),
        query('SELECT * FROM enemy_appearances ORDER BY sort_order, id'),
        query('SELECT * FROM enemy_locations ORDER BY kind, map_name, id'),
        query('SELECT * FROM enemy_overrides'),
        query(`SELECT ml.id AS manual_id, ml.enemy_id, ml.placement_id, ml.note AS manual_note,
                      ml.sort_order AS manual_sort, p.map_id, p.world_x, p.world_y, p.custom_name,
                      p.special_function AS placement_special,
                      mk.name_zh AS marker_name, mk.category AS marker_category,
                      mk.image_filename AS marker_image, mk.special_function AS marker_special,
                      mm.name_zh AS map_name
               FROM enemy_manual_locations ml
               LEFT JOIN map_marker_placements p ON p.id = ml.placement_id
               LEFT JOIN map_markers mk ON mk.id = p.marker_id
               LEFT JOIN map_maps mm ON mm.id = p.map_id
               ORDER BY ml.enemy_id, ml.sort_order, ml.id`),
        query(`SELECT p.id AS placement_id, p.map_id, p.world_x, p.world_y, p.custom_name,
                      p.special_function AS placement_special,
                      mk.name_zh AS marker_name, mk.category AS marker_category,
                      mk.image_filename AS marker_image, mk.special_function AS marker_special,
                      mm.name_zh AS map_name
               FROM map_marker_placements p
               JOIN map_markers mk ON mk.id = p.marker_id
               LEFT JOIN map_maps mm ON mm.id = p.map_id
               WHERE mk.marker_type = 'enemy'
               ORDER BY mm.sort_order, mk.sort_order, p.sort_order, p.id`),
      ])
      const rows = monRes?.data || []
      const apps = appRes?.data || []
      const locs = locRes?.data || []
      const overrides = new Map((ovRes?.data || []).map(row => [
        String(row.enemy_id), parseJson(row.patch_json, {}),
      ]))
      setMonsters((rows || []).map(row => {
        const patch = overrides.get(String(row.id))
        return parseEnemy(patch ? { ...row, ...patch, _edited: true } : row)
      }))
      setAppearances((apps || []).map(row => ({
        ...row,
        enemy_id: String(row.enemy_id || ''),
        variant: parseJson(row.variant_json, null),
        sort_order: Number(row.sort_order) || 0,
      })))
      const autoLocs = (locs || []).map(row => ({
        ...row,
        id: Number(row.id),
        enemy_id: String(row.enemy_id || ''),
        placement_id: row.placement_id ? String(row.placement_id) : '',
        world_hp: parseJson(row.world_hp, []),
        achievements: parseJson(row.achievements, []),
        manual: false,
      }))
      const manualLocs = (manualRes?.data || []).map(manualLocation)
      const locByKey = new Map()
      for (const loc of autoLocs) locByKey.set(`${loc.enemy_id}|${loc.placement_id || loc.id}`, loc)
      for (const loc of manualLocs) locByKey.set(`${loc.enemy_id}|${loc.placement_id}`, loc)
      setLocations([...locByKey.values()])
      setMarkerCandidates((candidateRes?.data || []).map(parseMarkerCandidate))
    } catch (e) {
      setLoadError(e.message || String(e))
    } finally {
      setLoading(false)
    }
  }, [query])

  useEffect(() => { loadData() }, [loadData])

  // 开发者更新档案：订阅主进程进度，结束后重新读库
  useEffect(() => {
    if (!window.electronAPI?.onEnemyCrawlProgress) return undefined
    return window.electronAPI.onEnemyCrawlProgress((progress) => {
      setCrawl(progress)
      if (progress?.stage === 'done') loadData()
    })
  }, [loadData])

  const appIndex = useMemo(() => {
    const map = new Map()
    for (const app of appearances) {
      if (!app.enemy_id) continue
      let hit = map.get(app.enemy_id)
      if (!hit) { hit = { total: 0, modes: new Set(), versions: new Set(), items: [] }; map.set(app.enemy_id, hit) }
      hit.total++
      if (app.mode) hit.modes.add(app.mode)
      if (app.version) hit.versions.add(app.version)
      hit.items.push(app)
    }
    return map
  }, [appearances])

  const locIndex = useMemo(() => {
    const map = new Map()
    for (const loc of locations) {
      if (!loc.enemy_id) continue
      const list = map.get(loc.enemy_id) || []
      list.push(loc)
      map.set(loc.enemy_id, list)
    }
    return map
  }, [locations])

  const byId = useMemo(() => new Map(monsters.map(m => [m.id, m])), [monsters])
  // 挑战变体（危战里的·常形/·奋进/·狂飙突噬）不单独占列表，信息挂在基础怪详情
  const baseMonsters = useMemo(() => monsters.filter(m => !m.is_variant), [monsters])
  const variantsByBase = useMemo(() => {
    const map = new Map()
    for (const m of monsters) {
      if (!m.base_id) continue
      const list = map.get(m.base_id) || []
      list.push(m)
      map.set(m.base_id, list)
    }
    return map
  }, [monsters])
  const variantNames = useMemo(() => {
    const map = new Map()
    for (const [baseId, list] of variantsByBase) map.set(baseId, list.map(m => m.name_zh).join(' '))
    return map
  }, [variantsByBase])

  const categoryCounts = useMemo(() => {
    const map = new Map()
    for (const m of baseMonsters) {
      const key = m.category || '其他'
      map.set(key, (map.get(key) || 0) + 1)
    }
    return [...map.entries()].sort((a, b) => b[1] - a[1])
  }, [baseMonsters])

  // 深链：/enemies/:id，或全局搜索的 /enemies?detail=id，或摹忆中枢的 ?name=...
  const initialId = useMemo(() => {
    // 变体 id 一律解析回大世界基础怪；变体信息在基础怪详情里展开
    const resolve = (id) => {
      const hit = byId.get(String(id))
      return hit?.base_id || id
    }
    if (routeId) return resolve(routeId)
    const detail = searchParams.get('detail')
    if (detail) return resolve(detail)
    const name = searchParams.get('name')
    if (name && monsters.length) {
      // 地图 tooltip 里的组合名与玉璃成员名可能有一字之差（如「寻/巡」）
      const alias = { '赤璋寻岳府君': '赤璋巡岳府君·移即' }[norm(name)]
      const n = norm(alias || name)
      const exact = baseMonsters.find(m => norm(m.name_zh) === n)
        || baseMonsters.find(m => norm(m.title || '').includes(n))
        || baseMonsters.find(m => norm(variantNames.get(m.id)).includes(n))
        || monsters.find(m => norm(m.name_zh) === n)
      if (exact) return exact.base_id || exact.id
      const hit = baseMonsters.find(m => norm(m.name_zh).includes(n) || n.includes(norm(m.name_zh)))
        || baseMonsters.find(m => norm(m.title || '').includes(n))
        || baseMonsters.find(m => norm(variantNames.get(m.id)).includes(n))
        || monsters.find(m => norm(m.name_zh).includes(n) || n.includes(norm(m.name_zh)))
      if (hit) return hit.base_id || hit.id
    }
    return null
  }, [routeId, searchParams, monsters, baseMonsters, byId, variantNames])

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase()
    const nq = norm(q)
    let list = baseMonsters
    if (source === 'map') {
      list = list.filter(m => (locIndex.get(m.id) || []).length > 0)
    } else if (source !== 'all') {
      list = list.filter(m => appIndex.get(m.id)?.modes?.has(source))
    }
    if (category) list = list.filter(m => (m.category || '其他') === category)
    if (element) list = list.filter(m => m.element === element)
    if (q) {
      list = list.filter(m => {
        const hay = [m.name_zh, m.title, m.category, m.subgroup, m.element, m.description, m.custom_notes, m._guideText, m._tutorialText, variantNames.get(m.id)]
          .filter(Boolean).join('\n').toLowerCase()
        return hay.includes(q) || (nq && norm(hay).includes(nq))
      })
    }
    const out = [...list]
    if (sort === 'name') out.sort((a, b) => String(a.name_zh).localeCompare(String(b.name_zh), 'zh-Hans-CN'))
    else if (sort === 'appearances') out.sort((a, b) => (appIndex.get(b.id)?.total || 0) - (appIndex.get(a.id)?.total || 0))
    else {
      // alioth ID 是数值；同一名称的多阶段 BOSS 取同名最小 ID 作为分组键，
      // 这样既保持整体编号顺序，也不会把「左道的胜义尊」拆到列表两端。
      const groupMin = new Map()
      for (const m of baseMonsters) {
        if (m.id_num == null) continue
        const key = m.name_zh || m.id
        const prev = groupMin.get(key)
        if (prev == null || m.id_num < prev) groupMin.set(key, m.id_num)
      }
      const MAX = Number.MAX_SAFE_INTEGER
      out.sort((a, b) => {
        const ga = groupMin.get(a.name_zh || a.id) ?? MAX
        const gb = groupMin.get(b.name_zh || b.id) ?? MAX
        if (ga !== gb) return ga - gb
        const ia = a.id_num ?? MAX
        const ib = b.id_num ?? MAX
        if (ia !== ib) return ia - ib
        return String(a.name_zh || '').localeCompare(String(b.name_zh || ''), 'zh-Hans-CN')
      })
    }
    return out
  }, [baseMonsters, source, category, element, search, sort, appIndex, locIndex, variantNames])

  // 深链（从摹忆中枢/全局搜索进入）优先于页内筛选：先清空筛选，保证目标一定在列表里
  const deepLinkRef = useRef('')
  useEffect(() => {
    if (!initialId || initialId === deepLinkRef.current) return
    deepLinkRef.current = initialId
    setSearch('')
    setSource('all')
    setCategory('')
    setElement('')
  }, [initialId])

  // 深链目标即使被当前筛选排除，也要先放进列表，让 useSplitDetail 能匹配到；
  // 下一帧筛选被清空后自然归一。
  const splitItems = useMemo(() => {
    if (!initialId) return filtered
    const hit = byId.get(String(initialId))
    if (!hit || filtered.some(m => m.id === hit.id)) return filtered
    return [hit, ...filtered]
  }, [filtered, initialId, byId])

  const split = useSplitDetail({
    storageKey: 'enemies',
    items: splitItems,
    getId: item => item.id,
    initialId,
    enabled: !loading && monsters.length > 0,
  })

  const activeRaw = byId.get(split.activeId) || (initialId ? byId.get(initialId) : null) || null
  const active = activeRaw?.base_id ? byId.get(activeRaw.base_id) : activeRaw
  const activeApps = active ? (appIndex.get(active.id)?.items || []) : []
  const activeLocs = active ? (locIndex.get(active.id) || []) : []
  const editingEnemy = editingId ? byId.get(String(editingId)) : null
  const editingLocs = editingEnemy ? (locIndex.get(editingEnemy.id) || []) : []

  const handleSaveEnemy = async ({ patch, locations: nextLocations }) => {
    if (!editingEnemy || !window.electronAPI?.saveEnemyProfile) return
    setSavingEnemy(true)
    try {
      const result = await window.electronAPI.saveEnemyProfile({
        enemyId: editingEnemy.id, patch, locations: nextLocations,
      })
      if (!result?.success) throw new Error(result?.error || '保存失败')
      setEditingId(null)
      await loadData()
    } catch (e) {
      window.alert(e.message || String(e))
    } finally {
      setSavingEnemy(false)
    }
  }

  const handleResetEnemy = async () => {
    if (!editingEnemy || !window.electronAPI?.resetEnemyProfile) return
    if (!window.confirm('恢复该敌人的默认详情，并清除手动关联的标点？此操作不会删除敌人。')) return
    setSavingEnemy(true)
    try {
      const result = await window.electronAPI.resetEnemyProfile(editingEnemy.id)
      if (!result?.success) throw new Error(result?.error || '恢复失败')
      setEditingId(null)
      await loadData()
    } catch (e) {
      window.alert(e.message || String(e))
    } finally {
      setSavingEnemy(false)
    }
  }

  const resetFilters = () => {
    setSearch('')
    setSource('all')
    setCategory('')
    setElement('')
    setSort('id')
  }

  const runCrawl = async () => {
    if (!window.electronAPI?.crawlEnemies) return
    const supplement = obcEnabled ? '，并用观测枢补充首领背景故事' : ''
    if (!window.confirm(`将从 alioth.wiki 与摹忆中枢地图重新抓取全部敌情档案${supplement}，约需 1–3 分钟。继续？`)) return
    setCrawl({ stage: 'start', label: '准备中', done: 0, total: 1 })
    try {
      const r = await window.electronAPI.crawlEnemies({ auxSources: obcEnabled ? ['mihoyoWiki'] : [] })
      if (!r?.success) {
        setCrawl({ stage: 'error', label: r?.error || '更新失败', done: 0, total: 1 })
      } else {
        setCrawl({ stage: 'done', label: '更新完成', done: 1, total: 1, meta: r.meta })
        await loadData()
      }
    } catch (e) {
      setCrawl({ stage: 'error', label: e.message || '更新失败', done: 0, total: 1 })
    }
  }

  const crawlBusy = crawl && !['done', 'error'].includes(crawl.stage)
  const crawlPct = crawl?.total ? Math.round((Number(crawl.done) || 0) / crawl.total * 100) : 0

  // 详情栏
  const detail = active ? (
    <EnemyDetail
      enemy={active}
      apps={activeApps}
      locs={activeLocs}
      expandedApp={expandedApp}
      onToggleApp={(id) => setExpandedApp(v => v === id ? null : id)}
      onEdit={() => setEditingId(active.id)}
      onOpenChallenge={(app) => {
        const type = app.mode || 'spiral_abyss'
        const focus = app.challenge_id ? `&focus=${app.challenge_id}` : ''
        navigate(`/challenges?type=${encodeURIComponent(type)}${focus}`)
      }}
      onLocate={(loc) => launchMemoryHub({
        mapId: loc.map_id,
        placementId: loc.placement_id,
        worldX: loc.world_x,
        worldY: loc.world_y,
        markerName: loc.tooltip_title || loc.enemy_id,
      }, location.pathname)}
    />
  ) : (
    <div className="flex flex-col items-center justify-center h-full min-h-[240px] text-center px-6">
      <Swords size={40} className="text-surface-700 mb-3" />
      <div className="text-sm text-surface-400">从左侧选择一个敌人</div>
      <div className="text-xs text-surface-600 mt-1">查看大世界属性、机制与挑战出场记录</div>
    </div>
  )

  return (
    <div className="flex flex-col h-full min-h-0">
      <div className="shrink-0 border-b border-surface-800/60 px-4 pb-2 pt-3">
        <div className="flex min-w-0 items-center gap-2">
          <h1 className="shrink-0 text-lg font-semibold text-white">敌情</h1>
          <span
            title="以大世界常规属性为基准，附挑战版本与摹忆中枢标点；列表只展示基础版，另收 69 个挑战/历经百战变体"
            className="shrink-0 rounded border border-surface-700 bg-surface-800/70 px-1.5 py-0.5 text-[10px] text-surface-400"
          >
            {baseMonsters.length} 份
          </span>
          <div className="relative ml-1 min-w-[140px] max-w-[360px] flex-1">
            <Search size={13} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-surface-500" />
            <input
              value={search}
              onChange={e => setSearch(e.target.value)}
              placeholder="搜索名称、称号、分类或机制…"
              data-help-target="page-search"
              className="w-full rounded-lg border border-surface-700 bg-surface-800 py-1.5 pl-8 pr-8 text-xs text-white
                         placeholder-surface-500 transition-colors focus:border-primary-500 focus:outline-none
                         focus:ring-1 focus:ring-primary-500/20"
            />
            {search && (
              <button type="button" onClick={() => setSearch('')} aria-label="清空搜索"
                className="absolute right-2 top-1/2 -translate-y-1/2 text-surface-500 hover:text-white">
                <CircleDot size={12} />
              </button>
            )}
          </div>

          <div className="ml-auto flex shrink-0 items-center gap-1.5">
            {crawl && (
              <div className={`hidden items-center gap-1.5 text-[10px] md:flex ${crawl.stage === 'error' ? 'text-red-300' : 'text-surface-400'}`}>
                {crawlBusy && <Loader2 size={11} className="animate-spin" />}
                <span className="max-w-[120px] truncate">{crawl.label}</span>
                {crawlBusy && crawl.total > 1 && <span className="text-surface-600">{crawlPct}%</span>}
              </div>
            )}
            {devMode && (
              <button
                type="button"
                onClick={() => setShowDevOptions(v => !v)}
                title="辅助数据源"
                aria-label="辅助数据源"
                className={`rounded-lg border p-1.5 transition-colors ${showDevOptions
                  ? 'border-primary-500/50 bg-primary-500/10 text-primary-200'
                  : 'border-surface-800 bg-surface-900/40 text-surface-500 hover:text-white hover:border-surface-600'}`}
              >
                <SlidersHorizontal size={13} />
              </button>
            )}
            {devMode && (
              <button
                type="button"
                onClick={runCrawl}
                disabled={crawlBusy}
                title="从 alioth.wiki 抓取敌情档案（可选观测枢补充首领描述），并读取摹忆中枢地图"
                className="inline-flex items-center gap-1 rounded-lg border border-surface-700 bg-surface-800/70 px-2 py-1.5
                           text-[11px] text-surface-300 transition-colors hover:border-primary-500/60 hover:text-white disabled:opacity-50"
              >
                <RefreshCw size={12} className={crawlBusy ? 'animate-spin' : ''} />
                更新
              </button>
            )}
            <div data-help-target="enemy-view" className="flex items-center rounded-lg border border-surface-800 bg-surface-900/50 p-0.5">
              {VIEWS.map(v => {
                const VIcon = v.icon
                return (
                  <button
                    key={v.key}
                    type="button"
                    onClick={() => setView(v.key)}
                    title={v.label}
                    aria-label={v.label}
                    aria-pressed={view === v.key}
                    className={`rounded-md p-1.5 transition-colors ${view === v.key
                      ? 'bg-surface-700 text-white'
                      : 'text-surface-500 hover:text-white'}`}
                  >
                    <VIcon size={13} />
                  </button>
                )
              })}
            </div>
          </div>
        </div>

        {devMode && showDevOptions && (
          <div className="mt-2 flex flex-wrap items-center gap-2 rounded-lg border border-surface-800 bg-surface-900/50 px-2 py-1.5">
            <AuxSourcePicker
              compact
              value={obcEnabled ? ['mihoyoWiki'] : []}
              onChange={toggleAux}
              disabled={crawlBusy}
              ids={['mihoyoWiki']}
              title="观测枢补充"
              hint="仅补首领背景故事"
            />
            <span className="text-[9px] text-surface-600">主源：玉璃 alioth.wiki</span>
          </div>
        )}

        <div data-help-target="enemy-source" className="mt-2 flex items-center gap-1.5 overflow-x-auto pb-0.5">
          {SOURCE_TABS.map(tab => {
            const count = tab.key === 'all'
              ? baseMonsters.length
              : tab.key === 'map'
                ? new Set(locations.map(l => l.enemy_id)).size
                : new Set(appearances.filter(a => a.mode === tab.key).map(a => a.enemy_id)).size
            return (
              <button
                key={tab.key}
                type="button"
                onClick={() => setSource(tab.key)}
                title={tab.label}
                className={`shrink-0 rounded-lg border px-2 py-1 text-[11px] transition-colors
                  ${source === tab.key
                    ? 'border-primary-500/60 bg-primary-500/15 text-primary-200'
                    : 'border-surface-800 bg-surface-900/40 text-surface-400 hover:border-surface-600 hover:text-white'}`}
              >
                {tab.short}<span className="ml-1 text-surface-600">{count}</span>
              </button>
            )
          })}
          <span className="mx-1 h-4 w-px shrink-0 bg-surface-800" />
          <select
            value={element}
            onChange={e => setElement(e.target.value)}
            title="按元素筛选"
            className="shrink-0 rounded-lg border border-surface-800 bg-surface-900/40 px-2 py-1 text-[11px] text-surface-300 focus:outline-none"
          >
            <option value="">全部元素</option>
            {Object.entries(ELEMENT_META).map(([key, meta]) => <option key={key} value={key}>{meta.cn}</option>)}
          </select>
          <select
            value={category}
            onChange={e => setCategory(e.target.value)}
            data-filter="category"
            title="按分类筛选"
            className="shrink-0 rounded-lg border border-surface-800 bg-surface-900/40 px-2 py-1 text-[11px] text-surface-300 focus:outline-none"
          >
            <option value="">全部分类</option>
            {categoryCounts.map(([name, count]) => <option key={name} value={name}>{name}（{count}）</option>)}
          </select>
          <select
            value={sort}
            onChange={e => setSort(e.target.value)}
            title="排序"
            className="shrink-0 rounded-lg border border-surface-800 bg-surface-900/40 px-2 py-1 text-[11px] text-surface-300 focus:outline-none"
          >
            {SORTS.map(s => <option key={s.key} value={s.key}>{s.label}</option>)}
          </select>
          {(search || source !== 'all' || category || element || sort !== 'id') && (
            <button type="button" onClick={resetFilters} className="ml-1 shrink-0 text-[10px] text-surface-500 hover:text-white">
              重置
            </button>
          )}
        </div>
      </div>

      {loadError && (
        <div className="mx-6 mb-3 flex items-start gap-2 rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-200">
          <AlertTriangle size={14} className="mt-0.5 shrink-0" />
          <div>
            <div>敌情档案读取失败：{loadError}</div>
            <button type="button" onClick={loadData} className="mt-1 underline hover:text-white">重试</button>
          </div>
        </div>
      )}

      <div className="flex-1 min-h-0">
        {loading ? (
          <div className="flex items-center justify-center h-full text-surface-500 text-sm gap-2">
            <Loader2 size={16} className="animate-spin" />正在读取敌情档案…
          </div>
        ) : filtered.length === 0 ? (
          <div className="flex flex-col items-center justify-center h-full text-center px-6">
            <Search size={32} className="text-surface-700 mb-3" />
            <div className="text-sm text-surface-400">没有匹配的敌人</div>
            <button type="button" onClick={resetFilters} className="mt-2 text-xs text-primary-300 hover:text-primary-200">清除筛选条件</button>
          </div>
        ) : (
          <SplitDetail
            state={split}
            storageKey="enemies"
            detailTitle={active?.name_zh || '敌情详情'}
            list={
              <div className="px-4 pb-4">
                <div className="mb-1.5 text-[10px] text-surface-600">共 {filtered.length} 个敌人</div>
                {view === 'grid' && (
                  <div className="grid grid-cols-[repeat(auto-fill,minmax(176px,1fr))] gap-1.5">
                    {filtered.map(enemy => (
                      <EnemyGridTile
                        key={enemy.id}
                        enemy={enemy}
                        active={split.activeId === enemy.id}
                        onSelect={split.setActiveId}
                        appInfo={appIndex.get(enemy.id)}
                        locCount={(locIndex.get(enemy.id) || []).length}
                      />
                    ))}
                  </div>
                )}
                {view === 'compact' && (
                  <div className="overflow-hidden rounded-lg border border-surface-800 bg-surface-900/30">
                    {filtered.map(enemy => (
                      <EnemyCompactRow
                        key={enemy.id}
                        enemy={enemy}
                        active={split.activeId === enemy.id}
                        onSelect={split.setActiveId}
                        appInfo={appIndex.get(enemy.id)}
                        locCount={(locIndex.get(enemy.id) || []).length}
                      />
                    ))}
                  </div>
                )}
                {view === 'card' && (
                  <div className="grid grid-cols-1 gap-2 xl:grid-cols-2">
                    {filtered.map(enemy => (
                      <EnemyCard
                        key={enemy.id}
                        enemy={enemy}
                        active={split.activeId === enemy.id}
                        onSelect={split.setActiveId}
                        appInfo={appIndex.get(enemy.id)}
                        locCount={(locIndex.get(enemy.id) || []).length}
                      />
                    ))}
                  </div>
                )}
              </div>
            }
            detail={<div data-help-target="enemy-detail" className="h-full">{detail}</div>}
            className="gap-0 px-0 pb-0 pt-0"
            listClassName="px-0"
          />
        )}
      </div>
      <EnemyEditModal
        isOpen={!!editingEnemy}
        enemy={editingEnemy}
        locations={editingLocs}
        candidates={markerCandidates}
        saving={savingEnemy}
        onClose={() => setEditingId(null)}
        onSave={handleSaveEnemy}
        onReset={handleResetEnemy}
      />
    </div>
  )
}

function EnemyDetail({ enemy, apps, locs, onOpenChallenge, onLocate, expandedApp, onToggleApp, onEdit }) {
  const [showAllApps, setShowAllApps] = useState(false)
  const [lightbox, setLightbox] = useState(null)
  const groupedApps = useMemo(() => {
    const groups = new Map()
    for (const app of apps) {
      const key = app.mode || 'other'
      const list = groups.get(key) || []
      list.push(app)
      groups.set(key, list)
    }
    for (const list of groups.values()) list.sort((a, b) => (b.sort_order || 0) - (a.sort_order || 0))
    return [...groups.entries()]
  }, [apps])

  const variantLabels = useMemo(() => [...new Set(apps
    .map(a => a.variant?.name)
    .filter(n => n && n !== enemy.name_zh))], [apps, enemy.name_zh])
  const locGroups = useMemo(() => {
    const groups = new Map()
    for (const loc of locs) {
      const list = groups.get(loc.kind) || []
      list.push(loc)
      groups.set(loc.kind, list)
    }
    return [...groups.entries()]
  }, [locs])

  // 地方传奇在基础 HP 系数之外还有 2× 生命倍率（世界 8/9 手写血量均已校验）。
  const localLegend = enemy.map_kind === 'local_legend' || enemy.category === '地方传奇' || enemy.subgroup === '历经百战'
  const statArgs = {
    hp: enemy.hp, atk: enemy.atk, hpCurve: enemy.hp_curve,
    localLegend,
  }
  const stats103 = calcEnemyStats({ ...statArgs, level: 103 })
  const stats93 = calcEnemyStats({ ...statArgs, level: 93 })
  const noteLines = useMemo(() => {
    const guideText = (enemy.guide?.sections || [])
      .flatMap(s => s.lines || [])
      .map(t => String(t).replace(/\s/g, ''))
      .filter(Boolean)
    const compact = (value) => String(value || '').replace(/[\s\p{P}\p{S}]/gu, '')
    const descKey = compact(enemy.description)
    const descHead = descKey.slice(0, 40)
    const seen = new Set()
    const out = []
    for (const loc of locs) {
      for (const line of tooltipNotes(loc.tooltip_body, enemy.title)) {
        const key = compact(line)
        if (!key || seen.has(key)) continue
        if (guideText.some(t => t === key || t.includes(key))) continue
        if (descKey && (descKey === key || descKey.includes(key)
          || (descHead && key.includes(descHead)))) continue
        seen.add(key)
        out.push(line)
      }
    }
    return out
  }, [locs, enemy.guide, enemy.title, enemy.description])

  return (
    <div className="h-full overflow-y-auto px-5 pb-8 pt-4">
      <div className="flex items-start gap-3">
        <button
          type="button"
          data-help-target="enemy-portrait"
          onClick={() => imageFile(enemy) && setLightbox({ filename: imageFile(enemy), label: enemy.name_zh })}
          className="shrink-0 rounded-lg cursor-zoom-in focus:outline-none focus-visible:ring-2 focus-visible:ring-primary-400"
          title="查看头像大图"
        >
          <EnemyImage enemy={enemy} size={72} />
        </button>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-1.5">
            <h2 className="text-lg font-semibold text-white">{enemy.name_zh}</h2>
            <ElementBadge element={enemy.element} />
            {enemy.map_kind && (
              <span className={`px-1.5 py-0.5 rounded border text-[10px] ${MAP_KIND_META[enemy.map_kind]?.cls || 'border-surface-700 text-surface-400'}`}>
                {MAP_KIND_META[enemy.map_kind]?.label || enemy.map_kind}
              </span>
            )}
          </div>
          {enemy.title && <div className="text-xs text-surface-400 mt-0.5">{enemy.title}</div>}
          <div className="flex flex-wrap items-center gap-1.5 mt-1.5">
            <span className="px-1.5 py-0.5 rounded border border-surface-700 bg-surface-800/70 text-[10px] text-surface-400">
              {enemy.category || '敌人'}
            </span>
            {enemy.subgroup && <span className="text-[10px] text-surface-500">{enemy.subgroup}</span>}
            <span className="text-[10px] text-surface-600" title={enemy.source === 'nanoka' ? 'nanoka 敌人 ID' : 'alioth 敌人 ID'}>
              {enemy.id_num != null ? `#${enemy.id_num}` : '地图补录'}
            </span>
            {enemy.source === 'nanoka' && (
              <span className="rounded border border-cyan-500/30 bg-cyan-500/10 px-1.5 py-0.5 text-[10px] text-cyan-300" title="玉璃索引缺少该敌人，使用 nanoka 基础面板补录">nanoka 补录</span>
            )}
            {enemy._edited && (
              <span className="rounded border border-amber-500/30 bg-amber-500/10 px-1.5 py-0.5 text-[10px] text-amber-300">已编辑</span>
            )}
          </div>
          {variantLabels.length > 0 && (
            <div className="mt-1.5 text-[10px] text-surface-500 leading-relaxed">
              挑战版本：{variantLabels.join(' / ')}
            </div>
          )}
        </div>
        <button
          type="button"
          onClick={onEdit}
          data-help-target="enemy-edit"
          className="shrink-0 inline-flex items-center gap-1 rounded-lg border border-surface-700 px-2 py-1 text-[10px] text-surface-300 hover:border-primary-500/60 hover:text-white"
          title="手动修改详情与关联标点"
        >
          <Pencil size={11} />编辑
        </button>
      </div>

      {enemy.description && (
        <p className="mt-3 text-xs leading-relaxed text-surface-400 whitespace-pre-line">{enemy.description}</p>
      )}

      <div className="mt-4 grid grid-cols-3 gap-2">
        <div className="rounded-lg border border-surface-800 bg-surface-900/40 px-2.5 py-2"
          title={`生命 = 系数 ${enemy.hp ?? '—'} × 等级倍率；地方传奇计入 2× 生命倍率`}>
          <div className="flex items-center gap-1 text-[10px] text-surface-500"><Heart size={10} />生命 <span className="text-surface-600">Lv.103</span></div>
          <div className="text-sm font-medium text-white mt-0.5">{fmtStat(stats103.hp)}</div>
          <div className="text-[10px] text-surface-600">Lv.93 {fmtStat(stats93.hp)}</div>
        </div>
        <div className="rounded-lg border border-surface-800 bg-surface-900/40 px-2.5 py-2"
          title={`攻击 = 系数 ${enemy.atk ?? '—'} × 等级倍率；不含挑战玩法倍率`}>
          <div className="flex items-center gap-1 text-[10px] text-surface-500"><Zap size={10} />攻击 <span className="text-surface-600">Lv.103</span></div>
          <div className="text-sm font-medium text-white mt-0.5">{fmtStat(stats103.atk)}</div>
          <div className="text-[10px] text-surface-600">Lv.93 {fmtStat(stats93.atk)}</div>
        </div>
        <div className="rounded-lg border border-surface-800 bg-surface-900/40 px-2.5 py-2">
          <div className="flex items-center gap-1 text-[10px] text-surface-500"><Swords size={10} />挑战出场</div>
          <div className="text-sm font-medium text-white mt-0.5">{apps.length}</div>
          <div className="text-[10px] text-surface-600">{groupedApps.length} 类玩法</div>
        </div>
      </div>
      <div className="mt-1 text-[9px] leading-relaxed text-surface-600">
        生命/攻击为大世界等级倍率换算值，默认 Lv.103（世界 9），括号内保留 Lv.93（世界 8）；挑战倍率另见出场记录。
      </div>

      <div className="mt-4">
        <div className="flex items-center gap-1.5 text-xs text-surface-300 mb-2">
          <Shield size={13} className="text-surface-500" />基础抗性
          <span className="text-[10px] text-surface-600 font-normal">（大世界常规；未标注按 10%）</span>
        </div>
        <ResistGrid enemy={enemy} />
        {enemy.res_states?.length > 0 && (
          <div className="mt-2 space-y-1">
            {enemy.res_states.map((state, i) => (
              <div key={i} className="rounded-lg border border-surface-800 bg-surface-900/40 px-2.5 py-1.5 text-[11px] text-surface-400">
                <span className="text-surface-300">{state.state || '特殊状态'}</span>
                <span className="ml-2 text-surface-500">
                  {(state.values || []).map(v => {
                    const meta = RES_META.find(r => r.key === String(v.key).toLowerCase())
                    return `${meta?.cn || v.key} ${pct(v.value)}`
                  }).join(' · ') || '抗性变化见机制说明'}
                </span>
              </div>
            ))}
          </div>
        )}
        {enemy.immune?.length > 0 && (
          <div className="mt-1.5 text-[10px] text-amber-300/80">
            免疫：{enemy.immune.map(k => RES_META.find(r => r.key === String(k).toLowerCase())?.cn || k).join('、')}
          </div>
        )}
      </div>

      {(enemy.guide?.sections?.length > 0 || noteLines.length > 0 || enemy.custom_notes) && (
        <div className="mt-3">
          <Section title="机制与特性" icon={BookOpen} defaultOpen
            count={[
              enemy.guide?.sections?.length ? `${enemy.guide.sections.length} 段` : '',
              noteLines.length ? `摹忆中枢 ${noteLines.length} 条` : '',
              enemy.custom_notes ? '含手动补充' : '',
            ].filter(Boolean).join(' + ')}>
            <div className="space-y-2.5">
              {(enemy.guide?.sections || []).map((section, i) => (
                <div key={i} className="rounded-lg border border-surface-800/80 bg-surface-900/30 px-3 py-2">
                  {section.title && <div className="text-[11px] font-medium text-primary-200 mb-1">{section.title}</div>}
                  <div className="space-y-1">
                    {(section.lines || []).map((line, j) => (
                      <p key={j} className="text-[11px] leading-relaxed text-surface-400">{line}</p>
                    ))}
                  </div>
                </div>
              ))}
              {noteLines.length > 0 && (
                <div className="rounded-lg border border-surface-800/80 bg-surface-900/30 px-3 py-2">
                  <div className="text-[11px] font-medium text-teal-200/90 mb-1">摹忆中枢 · 手写机制与成就</div>
                  <div className="space-y-1">
                    {noteLines.map((line, i) => (
                      <p key={i} className="text-[11px] leading-relaxed text-surface-400">{line}</p>
                    ))}
                  </div>
                </div>
              )}
              {enemy.custom_notes && (
                <div className="rounded-lg border border-amber-500/20 bg-amber-500/[0.04] px-3 py-2">
                  <div className="text-[11px] font-medium text-amber-200/90 mb-1">手动补充</div>
                  <p className="whitespace-pre-line text-[11px] leading-relaxed text-surface-400">{enemy.custom_notes}</p>
                </div>
              )}
            </div>
          </Section>
        </div>
      )}

      {enemy.tutorial?.length > 0 && (
        <div className="mt-1">
          <Section title="攻略提示" icon={Sparkles} count={`${enemy.tutorial.length} 条`}>
            <div className="space-y-1.5">
              {enemy.tutorial.map((tip, i) => (
                <div key={i} className="rounded-lg border border-surface-800/80 bg-surface-900/30 px-3 py-2 text-[11px] leading-relaxed text-surface-400">
                  {tip.text}
                </div>
              ))}
            </div>
          </Section>
        </div>
      )}

      {locs.length > 0 && (
        <div className="mt-1">
          <Section title="摹忆中枢标点" icon={MapPin} defaultOpen count={`${locs.length} 处`}>
            <div className="space-y-2">
              {locGroups.map(([kind, list]) => (
                <div key={kind}>
                  <div className="flex items-center gap-1.5 mb-1">
                    <span className={`px-1.5 py-0.5 rounded border text-[10px] ${MAP_KIND_META[kind]?.cls || 'border-surface-700 text-surface-400'}`}>
                      {MAP_KIND_META[kind]?.label || kind || '标点'}
                    </span>
                    <span className="text-[10px] text-surface-600">{list.length} 处</span>
                  </div>
                  <div className="space-y-1.5">
                    {list.map(loc => (
                      <div key={loc.id} className="rounded-lg border border-surface-800 bg-surface-900/40 px-3 py-2">
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5">
                              <span className="text-[11px] text-surface-200 truncate">{loc.tooltip_title || enemy.name_zh}</span>
                              {loc.manual && <span className="shrink-0 rounded border border-teal-500/30 bg-teal-500/10 px-1 py-0.5 text-[9px] text-teal-300">手动</span>}
                            </div>
                            <div className="text-[10px] text-surface-600 mt-0.5">
                              {loc.map_name || '地图'} · {Number(loc.world_x).toFixed(0)}, {Number(loc.world_y).toFixed(0)}
                            </div>
                            {loc.manual_note && <div className="mt-1 text-[10px] text-surface-400">备注：{loc.manual_note}</div>}
                          </div>
                          <button
                            type="button"
                            onClick={() => onLocate(loc)}
                            className="shrink-0 inline-flex items-center gap-1 px-2 py-1 rounded border border-surface-700
                                       text-[10px] text-surface-300 hover:text-white hover:border-primary-500/60 transition-colors"
                          >
                            <Crosshair size={10} />定位
                          </button>
                        </div>
                        {loc.world_hp?.length > 0 && (
                          <div className="mt-1.5 flex flex-wrap gap-x-3 gap-y-0.5 text-[10px] text-surface-500">
                            {loc.world_hp.map((line, i) => <span key={i}>{line}</span>)}
                          </div>
                        )}
                        {loc.res_note && <div className="mt-1 text-[10px] text-amber-300/70">抗性：{loc.res_note}</div>}
                        {loc.achievements?.length > 0 && (
                          <details className="mt-1.5">
                            <summary className="text-[10px] text-surface-500 cursor-pointer hover:text-surface-300">成就条件</summary>
                            <div className="mt-1 space-y-0.5">
                              {loc.achievements.map((line, i) => <div key={i} className="text-[10px] text-surface-500">{line}</div>)}
                            </div>
                          </details>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          </Section>
        </div>
      )}

      {apps.length > 0 && (
        <div className="mt-1">
          <Section title="挑战出场记录" icon={Swords} defaultOpen count={`${apps.length} 条`}>
            <div className="space-y-3">
              {groupedApps.map(([mode, list]) => {
                const meta = MODE_META[mode] || { label: mode, short: mode, cls: 'border-surface-700 text-surface-400' }
                const visible = showAllApps ? list : list.slice(0, 8)
                return (
                  <div key={mode}>
                    <div className="flex items-center gap-1.5 mb-1">
                      <span className={`px-1.5 py-0.5 rounded border text-[10px] ${meta.cls}`}>{meta.label}</span>
                      <span className="text-[10px] text-surface-600">{list.length} 次</span>
                    </div>
                    <div className="space-y-1">
                      {visible.map(app => (
                        <div key={app.id} className="rounded-lg border border-surface-800 bg-surface-900/40 overflow-hidden">
                          <div className="flex items-stretch">
                            <button
                              type="button"
                              onClick={() => onOpenChallenge(app)}
                              className="flex-1 min-w-0 text-left px-2.5 py-1.5 hover:bg-surface-800/50 transition-colors"
                            >
                              <div className="flex items-center justify-between gap-2">
                                <span className="text-[11px] text-surface-300 truncate">{app.phase}</span>
                                <span className="text-[10px] text-surface-600 shrink-0">{app.version}</span>
                              </div>
                              <div className="flex items-center justify-between gap-2 mt-0.5">
                                <span className="text-[10px] text-surface-500 truncate">{app.location || app.period}</span>
                                <span className="text-[10px] text-surface-500 shrink-0">{app.hp ? `${app.hp} HP` : ''}</span>
                              </div>
                              {app.note && <div className="text-[10px] text-surface-600 truncate mt-0.5">{app.note}</div>}
                            </button>
                            {app.variant && (
                              <button
                                type="button"
                                aria-label="版本信息"
                                data-variant-mult={app.variant?.hp_mult != null ? '1' : undefined}
                                onClick={() => onToggleApp(app.id)}
                                className="shrink-0 px-2 border-l border-surface-800 text-surface-500 hover:text-primary-300 hover:bg-surface-800/50"
                              >
                                <ChevronDown size={12} className={`transition-transform ${expandedApp === app.id ? 'rotate-180' : ''}`} />
                              </button>
                            )}
                          </div>
                          {expandedApp === app.id && <VariantPanel variant={app.variant} />}
                        </div>
                      ))}
                    </div>
                  </div>
                )
              })}
              {apps.length > 8 && (
                <button type="button" onClick={() => setShowAllApps(v => !v)}
                  className="text-[10px] text-primary-300 hover:text-primary-200">
                  {showAllApps ? '收起较早记录' : `展开全部 ${apps.length} 条`}
                </button>
              )}
            </div>
          </Section>
        </div>
      )}

      {apps.length === 0 && locs.length === 0 && (
        <div className="mt-4 flex items-start gap-2 rounded-lg border border-surface-800 bg-surface-900/40 px-3 py-2 text-[11px] text-surface-500">
          <Info size={13} className="mt-0.5 shrink-0" />
          该敌人暂未收录挑战出场或地图标点；基础属性来自大世界版本。
        </div>
      )}
      {lightbox && createPortal(
        <Lightbox filename={lightbox.filename} label={lightbox.label} remoteSrc={enemy.image_url?.replace(/([?&])w=\d+/, '$1w=256')} onClose={() => setLightbox(null)} />,
        document.body,
      )}
    </div>
  )
}
