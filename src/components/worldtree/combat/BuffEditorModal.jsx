import { useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { ChevronDown, Layers, Search, Skull, Sparkles, Swords, UserRound, X } from 'lucide-react'
import useOverlay from '../../../hooks/useOverlay'
import { useWorldTreeOverlayHost } from '../WorldTreeOverlayHost'
import { clearZeroOnNumberFocus, restoreZeroOnNumberBlur } from '../../../utils/numberInput.js'
import { useDb } from '../../../context/DbContext'
import { ELEMENT_LABELS, DAMAGE_TYPE_LIST, STAT_DEFINITIONS, STAT_GROUPS, summarizeEntry } from '../../../utils/combatV2.mjs'
import { Chip, ImageThumb, MiniField, SelectField, SourceBadge, artifactSetImage } from './combatV2Shared.jsx'

const SKILL_TAG_LABELS = { normal: '普通攻击', charged: '重击', plunge: '下落', skill: '元素战技', burst: '元素爆发' }
const DEBUFF_STAT_KEYS = new Set(
  Object.entries(STAT_DEFINITIONS).filter(([, def]) => def.group === 'enemy').map(([key]) => key),
)
const ELEMENT_SCOPE = ['pyro', 'hydro', 'cryo', 'electro', 'anemo', 'geo', 'dendro', 'physical']

function clone(value) {
  return value == null ? value : JSON.parse(JSON.stringify(value))
}

function makeDraft(entry, kind, fallbackSource) {
  if (entry) {
    return {
      ...clone(entry),
      id: entry.id || `entry-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      stats: clone(entry.stats) || {},
      scope: clone(entry.scope) || {},
      source: clone(entry.source) || fallbackSource,
      feather: clone(entry.feather) || null,
      label: entry.label || entry.name || '',
      enabled: entry.enabled !== false,
      kind: entry.kind || kind || 'buff',
    }
  }
  return {
    id: `entry-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    kind: kind || 'buff',
    label: '',
    enabled: true,
    stats: {},
    scope: {},
    source: clone(fallbackSource) || { type: kind === 'debuff' ? 'enemy' : 'manual', name: kind === 'debuff' ? '敌方' : '手动', tag: '' },
    feather: null,
    condition: '',
  }
}

function hasValue(value) {
  return value !== '' && value != null && Number.isFinite(Number(value)) && Number(value) !== 0
}

export function SourcePickerModal({ open, initialType = 'character', title = '选择来源', zIndex = 100040, onClose, onPick }) {
  const { query } = useDb()
  const { host, embedded } = useWorldTreeOverlayHost()
  const ov = useOverlay({ open, onClose, label: '选择增益来源' })
  const [type, setType] = useState(initialType)
  const [search, setSearch] = useState('')
  const [items, setItems] = useState([])
  const [loading, setLoading] = useState(false)
  const [otherName, setOtherName] = useState('')

  useEffect(() => {
    if (!open) return
    const valid = ['character', 'weapon', 'artifact', 'enemy', 'other']
    setType(valid.includes(initialType) ? initialType : (initialType === 'enemy' ? 'enemy' : 'character'))
    setSearch('')
  }, [open, initialType])

  useEffect(() => {
    if (!open) return undefined
    if (type === 'other' || type === 'enemy') {
      setItems([])
      return undefined
    }
    let cancelled = false
    setLoading(true)
    const sql = type === 'character'
      ? 'SELECT id, name_zh, card_art, element_id FROM characters ORDER BY id'
      : type === 'weapon'
        ? 'SELECT id, name_zh, simple_art, image, rarity FROM weapons ORDER BY id'
        : 'SELECT id, name_zh, image, flower_image, plume_image, sands_image, goblet_image, circlet_image FROM artifacts ORDER BY id'
    query(sql).then((res) => {
      if (cancelled) return
      setItems((res?.data || []).map((row) => ({
        key: `${type}-${row.id}`,
        id: row.id,
        name: row.name_zh,
        image: type === 'character' ? row.card_art : type === 'weapon' ? (row.simple_art || row.image) : artifactSetImage(row),
        sub: type === 'weapon' ? `★${row.rarity || ''}` : '',
      })))
    }).catch(() => { if (!cancelled) setItems([]) }).finally(() => { if (!cancelled) setLoading(false) })
    return () => { cancelled = true }
  }, [open, type, query])

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase()
    if (!q) return items
    return items.filter((item) => String(item.name || '').toLowerCase().includes(q) || String(item.sub || '').toLowerCase().includes(q))
  }, [items, search])

  if (!open) return null
  return createPortal(
    <div ref={ov.overlayRef} {...ov.overlayProps}
      className={`${embedded ? 'absolute' : 'fixed'} inset-0 flex items-center justify-center bg-black/80 p-3 pointer-events-auto animate-fade-in`} style={{ zIndex }}>
      <div data-ui-glass-dialog="" className="flex h-[min(680px,88vh)] w-[min(820px,96vw)] max-h-[calc(100%-1.5rem)] max-w-[calc(100%-1.5rem)] flex-col overflow-hidden rounded-xl border border-surface-600/60 bg-surface-950 shadow-2xl"
        onClick={(event) => event.stopPropagation()}>
        <div className="flex shrink-0 flex-wrap items-center gap-2 border-b border-surface-700/50 px-3 py-2.5">
          <span className="text-[12px] font-semibold text-surface-100">{title}</span>
          <div className="flex flex-wrap gap-1">
            {[['character', '角色'], ['weapon', '武器'], ['artifact', '圣遗物'], ['enemy', '敌人'], ['other', '其他']].map(([key, label]) => (
              <Chip key={key} active={type === key} onClick={() => setType(key)}>{label}</Chip>
            ))}
          </div>
          <div className="relative ml-auto min-w-[160px] max-w-[260px] flex-1">
            <Search className="pointer-events-none absolute left-2 top-1/2 h-3 w-3 -translate-y-1/2 text-surface-400" />
            <input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="搜索名称…" aria-label="搜索来源名称"
              className="h-7 w-full rounded border border-surface-700/60 bg-surface-800 pl-7 pr-2 text-[10px] text-surface-100 placeholder:text-surface-500 focus:border-sky-400/60 focus:outline-none" />
          </div>
          <button onClick={onClose} aria-label="关闭来源选择" className="rounded p-1 text-surface-400 hover:bg-surface-800 hover:text-white"><X className="h-4 w-4" /></button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto p-3">
          {type === 'other' ? (
            <div className="mx-auto mt-10 max-w-sm space-y-2">
              <p className="text-[10px] text-surface-400">手动填写一个来源名称；图标会退化为文字标记。</p>
              <input value={otherName} onChange={(event) => setOtherName(event.target.value)} placeholder="例如：深渊祝福 / 料理 / 活动" aria-label="自定义来源名称"
                className="h-8 w-full rounded border border-surface-700/60 bg-surface-800 px-2 text-[11px] text-surface-100 focus:border-sky-400/60 focus:outline-none" />
              <button type="button" disabled={!otherName.trim()}
                onClick={() => onPick({ type: 'other', name: otherName.trim(), image: '', tag: '' })}
                className="h-8 rounded bg-sky-600 px-3 text-[10px] text-white hover:bg-sky-500 disabled:opacity-40">使用这个来源</button>
            </div>
          ) : type === 'enemy' ? (
            <div className="mx-auto mt-10 max-w-sm space-y-2">
              <p className="text-[10px] text-surface-400">减益默认挂在敌人身上；这里只用于展示来源。</p>
              <button type="button" onClick={() => onPick({ type: 'enemy', name: '敌方', image: '', tag: '' })}
                className="flex h-9 items-center gap-2 rounded border border-rose-500/30 bg-rose-500/10 px-3 text-[11px] text-rose-100 hover:bg-rose-500/15">
                <Skull className="h-4 w-4" /> 使用「敌方」
              </button>
            </div>
          ) : loading ? (
            <div className="py-16 text-center text-[10px] text-surface-400">正在读取数据库…</div>
          ) : filtered.length === 0 ? (
            <div className="py-16 text-center text-[10px] text-surface-400">没有匹配项</div>
          ) : (
            <div className="grid gap-2" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(92px, 1fr))' }}>
              {filtered.map((item) => (
                <button key={item.key} type="button" onClick={() => onPick({ type, id: item.id, name: item.name, image: item.image || '', tag: '' })}
                  className="flex min-w-0 flex-col items-center gap-1 rounded-lg border border-surface-700/50 bg-surface-800/40 p-1.5 text-center transition-colors hover:border-sky-400/50 hover:bg-surface-800">
                  <ImageThumb filename={item.image} size={48}
                    fallback={type === 'character' ? <UserRound className="h-5 w-5 text-surface-400" /> : type === 'weapon' ? <Swords className="h-5 w-5 text-surface-400" /> : <Layers className="h-5 w-5 text-surface-400" />} />
                  <span className="line-clamp-2 w-full text-[9px] leading-tight text-surface-200">{item.name || '未命名'}</span>
                  {item.sub && <span className="w-full truncate text-[8px] text-surface-500">{item.sub}</span>}
                </button>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>,
    host || document.body,
  )
}

function ScopeChips({ scope, onChange }) {
  const damageTypes = Array.isArray(scope.damageTypes) ? scope.damageTypes : []
  const skillTags = Array.isArray(scope.skillTags) ? scope.skillTags : []
  const elements = Array.isArray(scope.elements) ? scope.elements : []
  const toggle = (key, value) => {
    const current = Array.isArray(scope[key]) ? scope[key] : []
    const next = current.includes(value) ? current.filter((item) => item !== value) : [...current, value]
    onChange({ ...scope, [key]: next })
  }
  const clear = (key) => onChange({ ...scope, [key]: [] })
  return (
    <div className="space-y-2">
      <div>
        <div className="mb-1 flex items-center gap-2 text-[9px] text-surface-400">
          伤害类型 <button type="button" onClick={() => clear('damageTypes')} className="text-[8px] text-sky-300 hover:underline">全部</button>
          {damageTypes.length > 0 && <span className="text-[8px] text-surface-500">已限定 {damageTypes.length} 种</span>}
        </div>
        <div className="flex flex-wrap gap-1">
          {DAMAGE_TYPE_LIST.map((item) => (
            <Chip key={item.key} active={damageTypes.includes(item.key)} onClick={() => toggle('damageTypes', item.key)}>{item.short || item.label}</Chip>
          ))}
        </div>
      </div>
      <div>
        <div className="mb-1 flex items-center gap-2 text-[9px] text-surface-400">
          技能类型 <button type="button" onClick={() => clear('skillTags')} className="text-[8px] text-sky-300 hover:underline">全部</button>
        </div>
        <div className="flex flex-wrap gap-1">
          {Object.entries(SKILL_TAG_LABELS).map(([key, label]) => (
            <Chip key={key} active={skillTags.includes(key)} onClick={() => toggle('skillTags', key)}>{label}</Chip>
          ))}
        </div>
      </div>
      <div>
        <div className="mb-1 flex items-center gap-2 text-[9px] text-surface-400">
          生效元素 <button type="button" onClick={() => clear('elements')} className="text-[8px] text-sky-300 hover:underline">全部</button>
          <span className="text-[8px] text-surface-500">抗性降低 / 元素增伤用</span>
        </div>
        <div className="flex flex-wrap gap-1">
          {ELEMENT_SCOPE.map((key) => (
            <Chip key={key} active={elements.includes(key)} onClick={() => toggle('elements', key)}>{ELEMENT_LABELS[key]}</Chip>
          ))}
        </div>
      </div>
    </div>
  )
}

export default function BuffEditorModal({
  open, entry, kind = 'buff', onClose, onSave, onDelete,
  char, charImage, currentPanel, defaultSource = null, zIndex = 100030,
}) {
  const { host, embedded } = useWorldTreeOverlayHost()
  const ov = useOverlay({ open, onClose, label: entry ? '编辑增益' : '添加增益' })
  const [draft, setDraft] = useState(() => makeDraft(entry, kind, defaultSource || {
    type: 'character',
    name: char?.name_zh || char?.name || '当前角色',
    image: charImage,
    tag: '',
  }))
  const [tab, setTab] = useState(kind === 'debuff' ? 'enemy' : 'basic')
  const [pickerOpen, setPickerOpen] = useState(false)
  const [showScope, setShowScope] = useState(false)
  const [notice, setNotice] = useState('')
  // 值为 0 的词条聚焦时把显示清空（与全局数字框体验一致），但清空要以
  // React state 表达：全局 pointerdown 只改 DOM，一旦此刻有重渲染（窗口
  // 置顶），受控输入框会把 0 写回来，用户键入就变成 1230。
  const [zeroFocusKey, setZeroFocusKey] = useState('')
  const featherBackupRef = useRef(null)

  // 来源角色只在「重新打开 / 换编辑对象」时取一次最新值：char / charImage /
  // defaultSource 可能是父级每次渲染都新建的对象（例如实战分析局的
  // syntheticChar、增减益包的 owner 字面量），放进重置依赖会让父级任何一次
  // 重渲染（窗口置顶、悬浮层刷新…）都把正在填的草稿整份清空——表现为勾选
  // 词条后点数字框，勾选自己取消、输入框变回禁用。
  const sourceRef = useRef({ char, charImage, defaultSource })
  sourceRef.current = { char, charImage, defaultSource }

  useEffect(() => {
    if (!open) return
    const { char: currentChar, charImage: currentCharImage, defaultSource: currentDefaultSource } = sourceRef.current
    setDraft(makeDraft(entry, kind, currentDefaultSource || {
      type: 'character',
      name: currentChar?.name_zh || currentChar?.name || '当前角色',
      image: currentCharImage,
      tag: '',
    }))
    setTab(kind === 'debuff' ? 'enemy' : 'basic')
    setShowScope(false)
    setNotice('')
    setZeroFocusKey('')
    featherBackupRef.current = null
  }, [open, entry, kind])

  const stats = draft.stats || {}
  const feather = draft.feather || null
  const scope = draft.scope || {}

  function patch(patchValue) {
    setDraft((current) => ({ ...current, ...patchValue }))
  }
  function patchStats(key, value) {
    setDraft((current) => {
      const next = { ...(current.stats || {}) }
      if (value === '' || value == null) delete next[key]
      else next[key] = Number(value) || 0
      return { ...current, stats: next }
    })
  }
  function toggleStat(key) {
    setDraft((current) => {
      const next = { ...(current.stats || {}) }
      if (key in next) delete next[key]
      else next[key] = 0
      return { ...current, stats: next }
    })
  }
  function toggleFeather(enabled) {
    patch({
      feather: enabled
        ? { basis: 'panel', stat: 'atk', ratio: 0, flat: 0, hits: 1, sourcePanel: { atk: 0, hp: 0, def: 0, em: 0 } }
        : null,
    })
  }
  function patchFeather(patchValue) {
    setDraft((current) => ({ ...current, feather: { ...(current.feather || {}), ...patchValue } }))
  }
  function changeKind(nextKind) {
    if (nextKind === draft.kind) return
    const allowed = nextKind === 'debuff'
      ? DEBUFF_STAT_KEYS
      : new Set(Object.keys(STAT_DEFINITIONS).filter((key) => STAT_DEFINITIONS[key].group !== 'enemy'))
    const removed = Object.keys(stats || {}).filter((key) => !allowed.has(key))
    const nextStats = Object.fromEntries(Object.entries(stats || {}).filter(([key]) => allowed.has(key)))
    if (nextKind === 'debuff') featherBackupRef.current = draft.feather
    const restoredFeather = nextKind === 'buff' ? (featherBackupRef.current || draft.feather) : null
    setDraft((current) => ({ ...current, kind: nextKind, stats: nextStats, feather: restoredFeather }))
    setTab(nextKind === 'debuff' ? 'enemy' : 'basic')
    setNotice(removed.length ? `已切换为${nextKind === 'debuff' ? '减益' : '增益'}，移除了 ${removed.length} 项不适用词条。` : '')
  }
  function toggleScopeElement(element) {
    const elements = Array.isArray(scope.elements) ? scope.elements : []
    const next = elements.includes(element) ? elements.filter((item) => item !== element) : [...elements, element]
    patch({ scope: { ...scope, elements: next } })
  }

  const statGroups = useMemo(() => STAT_GROUPS.filter((group) => (
    draft.kind === 'debuff' ? group.key === 'enemy' : group.key !== 'enemy'
  )), [draft.kind])

  useEffect(() => {
    // 切到当前 kind 没有的分组时回到第一个可用分组
    if (!statGroups.some((group) => group.key === tab)) setTab(statGroups[0]?.key || 'basic')
  }, [statGroups, tab])

  function save() {
    const cleanStats = {}
    for (const [key, value] of Object.entries(stats || {})) {
      if (Number.isFinite(Number(value)) && Number(value) !== 0) cleanStats[key] = Number(value)
    }
    const hasFeather = Boolean(feather && (Number(feather.ratio) || Number(feather.flat)))
    if (!Object.keys(cleanStats).length && !hasFeather && !draft.condition?.trim()) {
      setNotice('至少填写一项数值，或填写条件说明。')
      return
    }
    const next = {
      ...draft,
      stats: cleanStats,
      feather: hasFeather ? { ...feather, ratio: Number(feather.ratio) || 0, flat: Number(feather.flat) || 0, hits: Math.max(1, Number(feather.hits) || 1) } : null,
      label: draft.label?.trim() || summarizeEntry({ ...draft, stats: cleanStats, feather: hasFeather ? feather : null }),
      enabled: draft.enabled !== false,
    }
    onSave?.(next)
    onClose?.()
  }

  if (!open) return null
  return createPortal(
    <div ref={ov.overlayRef} {...ov.overlayProps}
      className={`${embedded ? 'absolute' : 'fixed'} inset-0 flex items-center justify-center bg-black/80 p-3 pointer-events-auto animate-fade-in`} style={{ zIndex }}>
      <div data-ui-glass-dialog="" className="flex h-[min(860px,92vh)] w-[min(960px,96vw)] max-h-[calc(100%-1.5rem)] max-w-[calc(100%-1.5rem)] flex-col overflow-hidden rounded-xl border border-surface-600/60 bg-surface-950 shadow-2xl"
        onClick={(event) => event.stopPropagation()}>
        <div className="flex shrink-0 items-center gap-2 border-b border-surface-700/50 px-3 py-2.5">
          <Sparkles className="h-4 w-4 text-amber-300" />
          <span className="text-[12px] font-semibold text-surface-100">{entry ? '编辑' : '添加'}{draft.kind === 'debuff' ? '减益' : '增益'}</span>
          <span className="text-[9px] text-surface-500">{draft.kind === 'debuff' ? '减益只列敌方受影响的属性；来源与条件照常填写' : '同名词条相加；多项数值可写在同一条目里'}</span>
          <button onClick={onClose} aria-label="关闭编辑" className="ml-auto rounded p-1 text-surface-400 hover:bg-surface-800 hover:text-white"><X className="h-4 w-4" /></button>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto p-3 space-y-3">
          {notice && <div className="rounded border border-amber-500/30 bg-amber-500/10 px-2 py-1 text-[10px] text-amber-200">{notice}</div>}

          <div className="grid gap-2 md:grid-cols-[1fr_auto]">
            <label className="flex flex-col gap-0.5">
              <span className="text-[9px] text-surface-400">条目名称（留空自动生成）</span>
              <input value={draft.label || ''} onChange={(event) => patch({ label: event.target.value })}
                placeholder={draft.kind === 'debuff' ? '例如：敌人防御 -20% / 火抗 -40%（来自钟离）' : '例如：班尼特 Q 攻击力加成 / 黑曜秘典 4 件套'}
                className="h-8 rounded border border-surface-700/60 bg-surface-800 px-2 text-[11px] text-surface-100 focus:border-sky-400/60 focus:outline-none" />
            </label>
            <div className="flex items-end gap-1.5">
              <Chip active={draft.kind === 'buff'} onClick={() => changeKind('buff')}>增益</Chip>
              <Chip active={draft.kind === 'debuff'} onClick={() => changeKind('debuff')}>减益</Chip>
            </div>
          </div>

          <div className="rounded-lg border border-surface-700/50 bg-surface-900/30 p-2">
            <div className="flex flex-wrap items-stretch gap-2">
              <button type="button" onClick={() => setPickerOpen(true)}
                aria-label={`选择${draft.kind === 'debuff' ? '减益' : '增益'}来源`}
                className="group flex min-w-[240px] flex-1 items-center gap-2 rounded-lg border border-sky-500/40 bg-sky-500/10 px-2.5 py-2 text-left transition-colors hover:border-sky-400/70 hover:bg-sky-500/15 focus:border-sky-300 focus:outline-none">
                <SourceBadge source={draft.source} size={30} showType />
                <span className="min-w-0 flex-1">
                  <span className="block text-[10px] font-medium text-sky-100">选择来源</span>
                  <span className="block text-[8px] text-sky-300/80">角色 / 武器 / 圣遗物 / 敌人 / 其他 · 点击更换</span>
                </span>
                <ChevronDown className="h-4 w-4 shrink-0 text-sky-300" aria-hidden="true" />
              </button>
              <label className="flex min-w-[128px] flex-col gap-0.5">
                <span className="text-[9px] text-surface-400">来源 tag</span>
                <input value={draft.source?.tag || ''} onChange={(event) => patch({ source: { ...(draft.source || {}), tag: event.target.value } })}
                  placeholder="C2 / R3 / 4pc / A4" aria-label="来源 tag"
                  className="h-8 rounded border border-surface-700/60 bg-surface-800 px-2 text-[9px] text-surface-100 focus:border-sky-400/60 focus:outline-none" />
              </label>
            </div>
            <label className="mt-1.5 flex flex-col gap-0.5">
              <span className="text-[9px] text-surface-400">触发条件 / 备注（可选）</span>
              <input value={draft.condition || ''} onChange={(event) => patch({ condition: event.target.value })}
                placeholder={draft.kind === 'debuff' ? '例如：玉璋护盾附近、受到火元素伤害时、减防持续期间' : '例如：Q 领域内、护盾庇护下、满层、触发融化后'}
                className="h-7 rounded border border-surface-700/60 bg-surface-800 px-2 text-[10px] text-surface-100 focus:border-sky-400/60 focus:outline-none" />
            </label>
          </div>

          <div className="rounded-lg border border-surface-700/50 bg-surface-900/30">
            <div className="flex flex-wrap items-center gap-1 border-b border-surface-700/40 px-2 py-1.5">
              {statGroups.map((group) => (
                <Chip key={group.key} active={tab === group.key} onClick={() => setTab(group.key)}>{group.label}</Chip>
              ))}
              <span className="ml-auto text-[8px] text-surface-500">{STAT_GROUPS.find((group) => group.key === tab)?.hint || ''}</span>
            </div>
            <div className="grid gap-1.5 p-2 sm:grid-cols-2 lg:grid-cols-3">
              {Object.entries(STAT_DEFINITIONS)
                .filter(([, def]) => def.group === tab)
                .map(([key, def]) => {
                  const active = key in stats
                  const zeroFocused = zeroFocusKey === key
                  return (
                    <div key={key} className={`flex items-center gap-1.5 rounded border px-1.5 py-1 ${active ? 'border-sky-500/30 bg-sky-500/5' : 'border-surface-800/60 bg-surface-900/20'}`}>
                      <input type="checkbox" checked={active} onChange={() => toggleStat(key)} aria-label={`启用 ${def.label}`} className="accent-sky-500" />
                      <span className="min-w-0 flex-1 truncate text-[9px] text-surface-200" title={def.label}>{def.label}</span>
                      <span className="flex w-[104px] shrink-0 items-center gap-0.5 rounded border border-surface-700/60 bg-surface-900/80 px-1">
                        <input type="number" value={active ? (zeroFocused ? '' : (stats[key] ?? '')) : ''} disabled={!active}
                          onPointerDown={() => {
                            // 指针按下时就切到「空显示」：全局 pointerdown 只清 DOM，
                            // 紧接着的置顶重渲染会在 focus 之前把 0 写回来。
                            if (Number(stats[key] ?? 0) === 0) setZeroFocusKey(key)
                          }}
                          onFocus={(event) => {
                            if (Number(stats[key] ?? 0) === 0) setZeroFocusKey(key)
                            clearZeroOnNumberFocus(event)
                          }}
                          onBlur={(event) => {
                            if (zeroFocused) setZeroFocusKey('')
                            restoreZeroOnNumberBlur(event)
                          }}
                          onChange={(event) => {
                            if (zeroFocused) setZeroFocusKey('')
                            patchStats(key, event.target.value)
                          }}
                          placeholder={def.unit === 'percent' ? '%' : '数值'} aria-label={`${def.label}数值`}
                          className="h-6 min-w-0 flex-1 bg-transparent text-right text-[9px] text-surface-100 tabular-nums focus:outline-none disabled:opacity-40" />
                        <span className="text-[8px] text-surface-500">{def.unit === 'percent' ? '%' : ''}</span>
                      </span>
                    </div>
                  )
                })}
            </div>
            {tab === 'enemy' && (
              <div className="border-t border-surface-700/40 px-2 py-1.5">
                <div className="mb-1 flex flex-wrap items-center gap-1.5 text-[9px] text-surface-400">
                  抗性降低的生效元素
                  <button type="button" onClick={() => patch({ scope: { ...scope, elements: [] } })} className="text-[8px] text-sky-300 hover:underline">全元素</button>
                  <span className="text-[8px] text-surface-500">（不选 = 全元素）</span>
                </div>
                <div className="flex flex-wrap gap-1">
                  {ELEMENT_SCOPE.map((key) => (
                    <Chip key={key} active={(scope.elements || []).includes(key)} onClick={() => toggleScopeElement(key)}>{ELEMENT_LABELS[key]}</Chip>
                  ))}
                </div>
              </div>
            )}
            {tab === 'special' && (
              <div className="border-t border-surface-700/40 px-2 py-1.5 text-[8px] leading-relaxed text-surface-500">
                基础增福只作用于月曜/星烁直伤的基础区；擢升在全部伤害之后独立相乘。羽毛在下方单独填写。
              </div>
            )}
          </div>

          {draft.kind !== 'debuff' && (
          <div className="rounded-lg border border-surface-700/50 bg-surface-900/30 p-2">
            <label className="flex items-center gap-1.5 text-[10px] text-surface-200">
              <input type="checkbox" checked={Boolean(feather)} onChange={(event) => toggleFeather(event.target.checked)} className="accent-amber-500" />
              额外基础伤害（羽毛）
              <span className="text-[8px] text-surface-500">常规伤害加在基础区；月/星直伤加在精通与专属增伤之后</span>
            </label>
            {feather && (
              <div className="mt-2 space-y-2">
                <div className="grid gap-1.5 sm:grid-cols-4">
                  <SelectField label="基准" value={feather.basis || 'panel'} onChange={(value) => patchFeather({ basis: value })}>
                    <option value="panel">当前分析角色面板</option>
                    <option value="source">来源提供者面板</option>
                    <option value="fixed">固定值</option>
                  </SelectField>
                  <SelectField label="属性" value={feather.stat || 'atk'} onChange={(value) => patchFeather({ stat: value })} disabled={feather.basis === 'fixed'}>
                    <option value="atk">攻击力</option><option value="hp">生命值</option><option value="def">防御力</option><option value="em">元素精通</option>
                  </SelectField>
                  <MiniField label="比例" value={feather.ratio ?? 0} onChange={(value) => patchFeather({ ratio: Number(value) || 0 })} suffix="%" disabled={feather.basis === 'fixed'} />
                  <MiniField label="固定加值" value={feather.flat ?? 0} onChange={(value) => patchFeather({ flat: Number(value) || 0 })} />
                  <MiniField label="段数" value={feather.hits ?? 1} onChange={(value) => patchFeather({ hits: Math.max(1, Number(value) || 1) })} />
                </div>
                {feather.basis === 'source' && (
                  <div className="grid gap-1.5 sm:grid-cols-4">
                    <MiniField label="提供者攻击力" value={feather.sourcePanel?.atk ?? 0} onChange={(value) => patchFeather({ sourcePanel: { ...(feather.sourcePanel || {}), atk: Number(value) || 0 } })} />
                    <MiniField label="提供者生命值" value={feather.sourcePanel?.hp ?? 0} onChange={(value) => patchFeather({ sourcePanel: { ...(feather.sourcePanel || {}), hp: Number(value) || 0 } })} />
                    <MiniField label="提供者防御力" value={feather.sourcePanel?.def ?? 0} onChange={(value) => patchFeather({ sourcePanel: { ...(feather.sourcePanel || {}), def: Number(value) || 0 } })} />
                    <MiniField label="提供者精通" value={feather.sourcePanel?.em ?? 0} onChange={(value) => patchFeather({ sourcePanel: { ...(feather.sourcePanel || {}), em: Number(value) || 0 } })} />
                  </div>
                )}
                {feather.basis === 'panel' && (
                  <div className="text-[8px] text-surface-500">「当前分析角色面板」= 工作台正在分析的角色，当前/配装方案各自用自己的面板重算；「来源提供者面板」= 这个条目/包关联的角色、武器或圣遗物持有者。</div>
                )}
              </div>
            )}
          </div>

          )}
          <div className="rounded-lg border border-surface-700/50 bg-surface-900/30 p-2">
            <button type="button" onClick={() => setShowScope((value) => !value)} className="flex w-full items-center gap-1.5 text-left text-[10px] text-surface-200">
              <ChevronDown className={`h-3 w-3 transition-transform ${showScope ? 'rotate-180' : ''}`} />
              高级：作用范围
              <span className="text-[8px] text-surface-500">默认全部；可限定伤害类型 / 技能类型 / 元素</span>
            </button>
            {showScope && <div className="mt-2"><ScopeChips scope={scope} onChange={(next) => patch({ scope: next })} /></div>}
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-2 border-t border-surface-700/50 px-3 py-2">
          {entry && onDelete && (
            <button type="button" onClick={() => { onDelete(entry); onClose() }}
              className="rounded border border-red-500/30 px-2 py-1 text-[10px] text-red-300 hover:bg-red-500/10">删除</button>
          )}
          <span className="text-[8px] text-surface-500">{draft.kind === 'debuff' ? '减益填绝对值：防御力降低 20 填 20，抗性降低 40 填 40；受到伤害/受到双暴提高也填正数。' : '数值为正表示提高，为负表示降低。'}</span>
          <button type="button" onClick={onClose} className="ml-auto rounded border border-surface-700/60 px-3 py-1.5 text-[10px] text-surface-300 hover:bg-surface-800">取消</button>
          <button type="button" onClick={save} className="rounded bg-sky-600 px-3 py-1.5 text-[10px] font-medium text-white hover:bg-sky-500">保存条目</button>
        </div>
      </div>
      <SourcePickerModal open={pickerOpen} initialType={draft.source?.type || 'character'} zIndex={zIndex + 10}
        onPick={(source) => { patch({ source }); setPickerOpen(false) }} onClose={() => setPickerOpen(false)} />
    </div>,
    host || document.body,
  )
}
