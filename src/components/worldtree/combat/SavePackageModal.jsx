import { useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { ChevronDown, PackagePlus, Plus, RotateCcw, X } from 'lucide-react'
import useOverlay from '../../../hooks/useOverlay'
import { useDb } from '../../../context/DbContext'
import BuffEditorModal, { SourcePickerModal } from './BuffEditorModal'
import { MiniField, SelectField, SourceBadge } from './combatV2Shared.jsx'
import {
  accountConfigForOwner, clone, currentPackageOwner, inferPackageOwner, packageOwnerFromSource,
  packagePanel, packageSourceOptions, samePackageOwner,
} from '../../../utils/combatPackages.mjs'
import { elementKey, panelFromFinals, summarizeEntry } from '../../../utils/combatV2.mjs'
import { buildTeammatePanel } from '../../../utils/combatAnalysis.mjs'
import { goodArtifactTotals } from '../../../utils/characterPanel.mjs'
import artifactMainStats from '../../../data/artifact-main-stats.json'
import { mainStatNumber } from '../../../utils/artifactStats.mjs'
import { useWorldTreeOverlayHost } from '../WorldTreeOverlayHost'

const OWNER_LABELS = { character: '角色', weapon: '武器', artifact: '圣遗物', other: '其他' }
const PANEL_FIELDS = [
  ['atk', '攻击力'], ['hp', '生命值'], ['def', '防御力'], ['em', '元素精通'],
  ['critRate', '暴击率'], ['critDMG', '暴击伤害'], ['er', '充能效率'],
]

function defaultConfigFor(owner, accountConfig = {}) {
  if (owner?.type === 'character') return { constellation: Number(accountConfig.constellation) || 0 }
  if (owner?.type === 'weapon') return { refinement: Number(accountConfig.refinement) || 1 }
  if (owner?.type === 'artifact') return { condition: '', order: 0 }
  return { label: '' }
}

function autoSeriesName(owner) {
  return `${owner?.name || '增减益'} 增减益包`
}

function makeDraft({ mode, parent, context, accountConfig, initialEntries = null }) {
  if (parent) {
    const config = clone(parent.config) || {}
    let nextConfig = clone(config)
    if (mode === 'variant') {
      if (parent.ownerType === 'character') nextConfig.constellation = Math.min(6, (Number(config.constellation) || 0) + 1)
      else if (parent.ownerType === 'weapon') nextConfig.refinement = Math.min(5, (Number(config.refinement) || 1) + 1)
      else if (parent.ownerType === 'artifact') {
        nextConfig.condition = config.condition ? `${config.condition} · 差分` : '差分'
        nextConfig.order = (Number(config.order) || 0) + 1
      } else nextConfig.label = config.label ? `${config.label} · 差分` : '差分'
      // 同一命座/精炼可以有多个方案；新差分默认带一个可编辑 tag，避免同名。
      nextConfig.tag = config.tag ? `${config.tag} · 差分` : ''
    }
    return {
      name: parent.name || '未命名增减益包',
      owner: {
        type: parent.ownerType, id: parent.ownerKey, key: parent.ownerKey,
        name: parent.ownerName || parent.name, image: parent.ownerImage || '',
      },
      config: nextConfig,
      panel: packagePanel(parent.data?.panel),
      entries: clone(parent.data?.buffs) || [],
      mode,
    }
  }
  const entries = clone(initialEntries || context.currentBuffs) || []
  const activeSourceEntries = entries.filter((entry) => entry.enabled !== false)
  const owner = inferPackageOwner(activeSourceEntries.length ? activeSourceEntries : entries, context)
  const ownerAccount = accountConfigForOwner(owner.type, owner.key || owner.id, owner.name, context)
  const sameAsCurrent = samePackageOwner(owner, currentPackageOwner(context))
  return {
    name: autoSeriesName(owner),
    owner,
    config: defaultConfigFor(owner, {
      constellation: ownerAccount ?? 0,
      refinement: ownerAccount ?? 1,
    }),
    panel: sameAsCurrent ? packagePanel(context.currentPanel) : packagePanel({}),
    entries,
    mode: 'create',
  }
}

function PackageEntryRow({ entry, onToggle, onRemove, onEdit }) {
  const enabled = entry.enabled !== false
  return (
    <div className={`flex items-start gap-1.5 rounded border px-1.5 py-1 ${enabled ? 'border-surface-700/40 bg-surface-900/30' : 'border-surface-800/50 bg-surface-950/20 opacity-55'}`}>
      <input type="checkbox" checked={enabled} onChange={() => onToggle(entry)} aria-label={`包含 ${entry.label || '条目'}`} className="mt-0.5 accent-sky-500" />
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-1">
          <SourceBadge source={entry.source} size={18} />
          <span className="min-w-0 truncate text-[9px] text-surface-100">{entry.label || '未命名条目'}</span>
          {entry.kind === 'debuff' && <span className="rounded bg-rose-500/15 px-1 py-0.5 text-[7px] text-rose-200">减益</span>}
        </div>
        <div className="mt-0.5 text-[8px] leading-relaxed text-surface-400">{summarizeEntry(entry)}</div>
      </div>
      <div className="flex shrink-0 items-center gap-0.5">
        <button type="button" onClick={() => onEdit(entry)} aria-label={`编辑包内 ${entry.label || '条目'}`}
          className="rounded border border-surface-700/60 px-1.5 py-0.5 text-[8px] text-surface-300 hover:border-sky-400/50 hover:text-white">编辑</button>
        <button type="button" onClick={() => onRemove(entry)} aria-label={`从包中移除 ${entry.label || '条目'}`}
          className="rounded px-1 py-0.5 text-[8px] text-surface-500 hover:bg-red-500/10 hover:text-red-300">移除</button>
      </div>
    </div>
  )
}

export default function SavePackageModal({
  open, mode = 'create', parent = null, context = {}, initialEntries = null, autoCandidates = null, devMode = false,
  onClose, onSave,
}) {
  const { query } = useDb()
  const { host, embedded } = useWorldTreeOverlayHost()
  const ov = useOverlay({ open, onClose, label: '保存增减益包' })
  const contextRef = useRef(context)
  contextRef.current = context
  const panelTokenRef = useRef(0)
  const panelTouchedRef = useRef(false)
  const [draft, setDraft] = useState(() => makeDraft({ mode, parent, context, initialEntries, accountConfig: { constellation: context.activeConstellation, refinement: context.activeRefinement } }))
  const [ownerPickerOpen, setOwnerPickerOpen] = useState(false)
  const [addPickerOpen, setAddPickerOpen] = useState(false)
  const [entryEditorOpen, setEntryEditorOpen] = useState(false)
  const [entryBeingEdited, setEntryBeingEdited] = useState(null)
  const [notice, setNotice] = useState('')
  const [saving, setSaving] = useState(false)
  const [loadingPanel, setLoadingPanel] = useState(false)
  const [loadingCandidates, setLoadingCandidates] = useState(false)

  useEffect(() => {
    if (!open) return undefined
    const token = ++panelTokenRef.current
    const nextDraft = makeDraft({ mode, parent, context: contextRef.current, initialEntries, accountConfig: { constellation: contextRef.current.activeConstellation, refinement: contextRef.current.activeRefinement } })
    setDraft(nextDraft)
    setNotice('')
    setSaving(false)
    setLoadingPanel(false)
    setLoadingCandidates(false)
    setAddPickerOpen(false)
    setEntryEditorOpen(false)
    setEntryBeingEdited(null)
    panelTouchedRef.current = false
    const current = currentPackageOwner(contextRef.current)
    if (nextDraft.mode === 'create' && nextDraft.owner && !samePackageOwner(nextDraft.owner, current)) {
      setLoadingPanel(true)
      resolvePanelForOwner(nextDraft.owner).then((panel) => {
        if (token !== panelTokenRef.current || panelTouchedRef.current) return
        if (!panel) {
          setNotice('已从条目来源自动关联包来源；但没有从账号读到该来源的面板，请手动填写，或让相关羽毛保持 0。')
          return
        }
        setDraft((currentDraft) => (
          samePackageOwner(currentDraft.owner, nextDraft.owner)
            ? { ...currentDraft, panel }
            : currentDraft
        ))
      }).catch(() => {}).finally(() => {
        if (token === panelTokenRef.current) setLoadingPanel(false)
      })
    }
    return () => {
      if (panelTokenRef.current === token) panelTokenRef.current++
    }
  }, [open, mode, parent, initialEntries])

  const readonlyBaseline = Boolean(parent && parent.storage === 'baseline' && !devMode)
  const effectiveMode = mode === 'overwrite' && readonlyBaseline ? 'variant' : mode
  const ownerType = draft.owner?.type || 'other'
  const title = effectiveMode === 'overwrite' ? '覆盖增减益包' : effectiveMode === 'variant' ? (readonlyBaseline ? '另存为我的差分' : '新建差分包') : '新建增减益包'

  function patch(value) {
    setDraft((current) => ({ ...current, ...value }))
  }
  function patchOwner(owner) {
    const nextName = effectiveMode === 'create' && (!draft.name || draft.name === autoSeriesName(draft.owner))
      ? autoSeriesName(owner)
      : draft.name
    const ownerAccount = accountConfigForOwner(owner.type, owner.key || owner.id, owner.name, context)
    const token = ++panelTokenRef.current
    panelTouchedRef.current = false
    setDraft((current) => ({
      ...current,
      owner,
      name: nextName,
      config: defaultConfigFor(owner, {
        constellation: ownerAccount ?? 0,
        refinement: ownerAccount ?? 1,
      }),
    }))
    setLoadingPanel(true)
    resolvePanelForOwner(owner).then((panel) => {
      if (token !== panelTokenRef.current || panelTouchedRef.current) return
      if (panel) {
        setDraft((current) => (samePackageOwner(current.owner, owner) ? { ...current, panel } : current))
      } else {
        setNotice('没有从账号读到该来源的面板，请手动填写；如果不需要基于面板的羽毛，可以保持 0。')
      }
    }).catch(() => {}).finally(() => {
      if (token === panelTokenRef.current) setLoadingPanel(false)
    })
  }
  function patchConfig(value) {
    setDraft((current) => ({ ...current, config: { ...(current.config || {}), ...value } }))
  }
  function patchPanel(key, value) {
    panelTouchedRef.current = true
    setDraft((current) => ({ ...current, panel: { ...(current.panel || {}), [key]: Number(value) || 0 } }))
  }
  function toggleEntry(entry) {
    setDraft((current) => ({
      ...current,
      entries: (current.entries || []).map((item) => (item === entry || item.id === entry.id ? { ...item, enabled: item.enabled === false } : item)),
    }))
  }
  function removeEntry(entry) {
    setDraft((current) => ({ ...current, entries: (current.entries || []).filter((item) => item.id !== entry.id) }))
  }
  function setAllEntries(enabled) {
    setDraft((current) => ({ ...current, entries: (current.entries || []).map((entry) => ({ ...entry, enabled })) }))
  }
  function useCurrentEntries() {
    const entries = clone(context.currentBuffs) || []
    setDraft((current) => ({ ...current, entries }))
    setNotice(entries.length ? `已用当前分析的 ${entries.length} 条增益替换包内容。` : '当前分析没有独立增益条目。')
  }
  function addCurrentEntry(entry) {
    setDraft((current) => {
      if ((current.entries || []).some((item) => item.id === entry.id)) return current
      return { ...current, entries: [...(current.entries || []), { ...clone(entry), enabled: true }] }
    })
    setNotice(`已添加「${entry.label || '条目'}」；保存包时生效。`)
  }
  function editPackageEntry(entry) {
    setEntryBeingEdited(entry)
    setEntryEditorOpen(true)
  }
  function keepOnlyCurrentSource() {
    const kept = (draft.entries || []).filter((entry) => {
      const owner = packageOwnerFromSource(entry.source, context)
      return owner && samePackageOwner(owner, draft.owner)
    })
    if (!kept.length) {
      setNotice('当前条目里没有能解析为这个来源的条目。')
      return
    }
    setDraft((current) => ({ ...current, entries: kept }))
    setNotice(`已只保留「${draft.owner?.name || '当前来源'}」的 ${kept.length} 条条目。`)
  }

  function findGoodCharacter(owner) {
    const good = context.good || {}
    const chars = good.characters || []
    if (owner.id != null) {
      const byId = chars.find((item) => Number(item.id) === Number(owner.id))
      if (byId) return byId
    }
    if (owner.key) {
      const byKey = chars.find((item) => item.key && String(item.key) === String(owner.key))
      if (byKey) return byKey
    }
    return chars.find((item) => item.name === owner.name || item.name_zh === owner.name) || null
  }

  function artifactsForCharacter(goodChar) {
    const good = context.good || {}
    return (good.artifacts || []).filter((item) => (
      (goodChar?.key && item.location === goodChar.key)
      || Number(item.locationId) === Number(goodChar?.id)
      || (goodChar?.name && item.locationName === goodChar.name)
    ))
  }

  function weaponForCharacter(goodChar) {
    const good = context.good || {}
    return (good.weapons || []).find((item) => (
      (goodChar?.key && item.location === goodChar.key)
      || Number(item.locationId) === Number(goodChar?.id)
    )) || null
  }

  async function buildPanelForGoodCharacter(goodChar, weapon, artifacts) {
    if (!goodChar) return null
    let charRow = null
    try {
      if (goodChar.id != null) {
        const res = await query('SELECT * FROM characters WHERE id = ?', [goodChar.id])
        charRow = res?.data?.[0] || null
      }
      if (!charRow && goodChar.name) {
        const res = await query('SELECT * FROM characters WHERE name_zh = ?', [goodChar.name])
        charRow = res?.data?.[0] || null
      }
    } catch (_) { charRow = null }
    if (!charRow) return null
    const element = elementKey(goodChar.element || 'pyro')
    const raw = buildTeammatePanel({
      charRow,
      weapon: weapon || null,
      artifacts: artifacts || [],
      level: Number(goodChar.level) || 90,
      element,
      mainStatTable: artifactMainStats,
    })
    const totals = goodArtifactTotals(artifacts || [], (artifact) => mainStatNumber(artifactMainStats, artifact.rarity, artifact.level, artifact.mainStatKey))
    return raw ? packagePanel(panelFromFinals(raw, totals)) : null
  }

  async function resolvePanelForOwner(owner) {
    if (!owner) return null
    const current = currentPackageOwner(context)
    if (owner.type === 'character' && samePackageOwner(owner, current)) {
      return packagePanel(context.currentPanel)
    }
    if (owner.type === 'character') {
      const goodChar = findGoodCharacter(owner)
      if (!goodChar) return null
      if (Number(goodChar.id) === Number(context.char?.id)) return packagePanel(context.currentPanel)
      return buildPanelForGoodCharacter(goodChar, weaponForCharacter(goodChar), artifactsForCharacter(goodChar))
    }
    if (owner.type === 'weapon') {
      const weapon = (context.good?.weapons || []).find((item) => (
        (owner.id != null && Number(item.id) === Number(owner.id))
        || (owner.key && item.key === owner.key)
        || (owner.name && item.name === owner.name)
      ))
      if (!weapon) return null
      const holder = findGoodCharacter({ id: weapon.locationId, key: weapon.location, name: weapon.locationName })
      if (!holder) return null
      if (Number(holder.id) === Number(context.char?.id)) return packagePanel(context.currentPanel)
      return buildPanelForGoodCharacter(holder, weapon, artifactsForCharacter(holder))
    }
    if (owner.type === 'artifact') {
      const artifact = (context.good?.artifacts || []).find((item) => (
        (owner.id != null && Number(item.setId) === Number(owner.id))
        || (owner.name && (item.setName === owner.name || owner.name.includes(item.setName)))
        || (owner.key && item.setKey === owner.key)
      ))
      if (!artifact) return null
      const holder = findGoodCharacter({ id: artifact.locationId, key: artifact.location, name: artifact.locationName })
      if (!holder) return null
      return buildPanelForGoodCharacter(holder, weaponForCharacter(holder), artifactsForCharacter(holder))
    }
    return null
  }

  async function refillPanel() {
    setLoadingPanel(true)
    const token = ++panelTokenRef.current
    panelTouchedRef.current = false
    try {
      const panel = await resolvePanelForOwner(draft.owner)
      if (token !== panelTokenRef.current) return
      if (panel) {
        setDraft((current) => (samePackageOwner(current.owner, draft.owner) ? { ...current, panel } : current))
        setNotice('已按账号中该来源的当前面板填入；可在导入后继续调整。')
      } else {
        setNotice('没有从账号读到该来源的面板；角色/武器不在当前账号里时请手动填写。')
      }
    } finally {
      setLoadingPanel(false)
    }
  }

  async function autoFillCandidates() {
    if (typeof autoCandidates !== 'function' || !draft.owner) return
    setLoadingCandidates(true)
    try {
      const entries = await autoCandidates(draft.owner)
      if (!entries?.length) {
        setNotice('没有识别到该来源的候选；可以换一个关联对象，或手动添加/用当前分析增益替换。')
        return
      }
      setDraft((current) => ({ ...current, entries }))
      setNotice(`已生成 ${entries.length} 条候选，默认全部勾选；请逐条核对条件与数值后再保存。`)
    } catch (e) {
      setNotice(`自动识别失败：${e.message || e}`)
    } finally {
      setLoadingCandidates(false)
    }
  }

  const activeEntries = useMemo(() => (draft.entries || []).filter((entry) => entry.enabled !== false), [draft.entries])
  const sourceOptions = useMemo(() => {
    const active = (draft.entries || []).filter((entry) => entry.enabled !== false)
    return packageSourceOptions(active.length ? active : draft.entries, context)
  }, [draft.entries, context])
  const availableCurrentEntries = useMemo(() => {
    const existing = new Set((draft.entries || []).map((entry) => entry.id))
    return (context.currentBuffs || []).filter((entry) => !existing.has(entry.id))
  }, [draft.entries, context.currentBuffs])
  const ownerLabel = OWNER_LABELS[ownerType] || ownerType

  async function save() {
    if (!draft.name?.trim()) { setNotice('请填写包名称。'); return }
    if (!draft.owner?.name) { setNotice('请选择包关联的角色/武器/圣遗物。'); return }
    if (!activeEntries.length) { setNotice('至少保留一条增益/减益条目。'); return }
    setSaving(true)
    try {
      const payload = {
        id: effectiveMode === 'overwrite' ? parent.id : undefined,
        seriesId: effectiveMode === 'create' ? undefined : parent.seriesId,
        name: draft.name.trim(),
        ownerType,
        ownerKey: draft.owner.id != null ? String(draft.owner.id) : (draft.owner.key || draft.owner.name || ''),
        ownerName: draft.owner.name || ownerLabel,
        ownerImage: draft.owner.image || '',
        config: draft.config || {},
        baseVariant: effectiveMode === 'create' ? true : (effectiveMode === 'overwrite' ? Boolean(parent.baseVariant) : false),
        data: {
          version: 2,
          panel: packagePanel(draft.panel),
          buffs: activeEntries.map((entry) => ({ ...entry, enabled: entry.enabled !== false })),
        },
        storage: effectiveMode === 'overwrite' && !readonlyBaseline ? (parent.storage || 'user') : 'user',
      }
      const result = await onSave?.(payload)
      if (result?.success === false) {
        setNotice(result.error || '保存失败')
        return
      }
      onClose?.()
    } catch (e) {
      setNotice(`保存失败：${e.message || e}`)
    } finally {
      setSaving(false)
    }
  }

  if (!open) return null
  return createPortal(
    <div ref={ov.overlayRef} {...ov.overlayProps}
      className={`${embedded ? 'absolute' : 'fixed'} inset-0 z-[100035] flex items-center justify-center bg-black/80 p-3 pointer-events-auto animate-fade-in`}>
      <div data-ui-glass-dialog="" className="flex h-[min(880px,92vh)] w-[min(980px,96vw)] max-h-[calc(100%-1.5rem)] max-w-[calc(100%-1.5rem)] flex-col overflow-hidden rounded-xl border border-surface-600/60 bg-surface-950 shadow-2xl"
        onClick={(event) => event.stopPropagation()}>
        <div className="flex shrink-0 items-center gap-2 border-b border-surface-700/50 px-3 py-2.5">
          <PackagePlus className="h-4 w-4 text-amber-300" />
          <span className="text-[12px] font-semibold text-surface-100">{title}</span>
          <span className="text-[9px] text-surface-500">{effectiveMode === 'create' ? '保存到全局仓库 user.db' : readonlyBaseline ? '基准库包只读，将保存为用户差分' : '同一系列下保存为差分变体'}</span>
          <button onClick={onClose} aria-label="关闭保存包" className="ml-auto rounded p-1 text-surface-400 hover:bg-surface-800 hover:text-white"><X className="h-4 w-4" /></button>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto p-3 space-y-3">
          {notice && <div className="rounded border border-amber-500/30 bg-amber-500/10 px-2 py-1 text-[10px] text-amber-200">{notice}</div>}

          <div className="grid gap-2 md:grid-cols-[1fr_auto]">
            <label className="flex flex-col gap-0.5">
              <span className="text-[9px] text-surface-400">包名称 / 系列名称</span>
              <input value={draft.name || ''} readOnly={effectiveMode !== 'create'}
                onChange={(event) => patch({ name: event.target.value })}
                className="h-8 rounded border border-surface-700/60 bg-surface-800 px-2 text-[11px] text-surface-100 focus:border-sky-400/60 focus:outline-none read-only:opacity-70" />
            </label>
            <div className="flex items-end gap-1.5">
              {effectiveMode !== 'create' && <span className="rounded bg-surface-800 px-2 py-1 text-[9px] text-surface-400">差分 · {parent?.seriesId || ''}</span>}
            </div>
          </div>

          <div className="rounded-lg border border-surface-700/50 bg-surface-900/30 p-2">
            <div className="flex flex-wrap items-center gap-2">
              <button type="button" onClick={() => setOwnerPickerOpen(true)} disabled={effectiveMode !== 'create'}
                className="group flex min-w-[260px] flex-1 items-center gap-2 rounded-lg border border-sky-500/40 bg-sky-500/10 px-2.5 py-2 text-left transition-colors hover:border-sky-400/70 hover:bg-sky-500/15 disabled:opacity-60">
                <SourceBadge source={{ type: ownerType, name: draft.owner?.name, image: draft.owner?.image, tag: '' }} size={30} showType />
                <span className="min-w-0 flex-1">
                  <span className="block text-[10px] font-medium text-sky-100">包关联来源 · {OWNER_LABELS[ownerType] || '关联对象'}{effectiveMode !== 'create' ? ' · 沿用系列' : ''}</span>
                  <span className="block text-[8px] text-sky-300/80">{effectiveMode === 'create' ? '从包内条目来源自动关联；点击可更换' : '差分变体沿用系列关联对象'}</span>
                </span>
                {effectiveMode === 'create' && <ChevronDown className="h-4 w-4 shrink-0 text-sky-300" />}
              </button>
              <div className="flex flex-col gap-0.5">
                <span className="text-[9px] text-surface-400">变体配置</span>
                <div className="flex flex-wrap items-center gap-1">
                  {ownerType === 'character' ? (
                    <SelectField label="" value={draft.config?.constellation ?? 0} onChange={(value) => patchConfig({ constellation: Number(value) })}>
                      {[0,1,2,3,4,5,6].map((level) => <option key={level} value={level}>C{level}</option>)}
                    </SelectField>
                  ) : ownerType === 'weapon' ? (
                    <SelectField label="" value={draft.config?.refinement ?? 1} onChange={(value) => patchConfig({ refinement: Number(value) })}>
                      {[1,2,3,4,5].map((level) => <option key={level} value={level}>R{level}</option>)}
                    </SelectField>
                  ) : ownerType === 'artifact' ? (
                    <input value={draft.config?.condition || ''} onChange={(event) => patchConfig({ condition: event.target.value })}
                      placeholder="条件名，例如 满辉/4件套触发" className="h-7 w-40 rounded border border-surface-700/60 bg-surface-800 px-2 text-[9px] text-surface-100" />
                  ) : (
                    <input value={draft.config?.label || ''} onChange={(event) => patchConfig({ label: event.target.value })}
                      placeholder="变体标签" className="h-7 w-40 rounded border border-surface-700/60 bg-surface-800 px-2 text-[9px] text-surface-100" />
                  )}
                  <input value={draft.config?.tag || ''} onChange={(event) => patchConfig({ tag: event.target.value })}
                    placeholder="自定义 tag" aria-label="变体自定义 tag"
                    className="h-7 w-28 rounded border border-surface-700/60 bg-surface-800 px-2 text-[9px] text-surface-100 placeholder:text-surface-500" />
                </div>
                <span className="text-[7px] text-surface-500">同一命座/精炼可用 tag 区分多个方案</span>
              </div>
            </div>
            {effectiveMode === 'create' && (
              <div className="mt-1 flex flex-wrap items-center gap-1">
                <span className="text-[8px] text-surface-500">包内来源</span>
                {sourceOptions.length ? sourceOptions.map((owner) => {
                  const active = samePackageOwner(owner, draft.owner)
                  return (
                    <button key={`${owner.type}-${owner.id ?? owner.key ?? owner.name}`} type="button" onClick={() => patchOwner(owner)}
                      className={`inline-flex items-center gap-0.5 rounded border px-1 py-0.5 text-[8px] transition-colors ${active ? 'border-sky-400/60 bg-sky-500/15 text-sky-100' : 'border-surface-700/60 text-surface-300 hover:border-sky-400/40 hover:text-white'}`}>
                      <SourceBadge source={{ type: owner.type, name: owner.name, image: owner.image, tag: '' }} size={14} />
                      {owner.name}
                    </button>
                  )
                }) : <span className="text-[8px] text-surface-500">没有识别到可用来源，默认当前角色；可手动更换。</span>}
                {sourceOptions.length > 1 && (
                  <button type="button" onClick={keepOnlyCurrentSource} className="rounded border border-surface-700/60 px-1 py-0.5 text-[7px] text-surface-400 hover:border-sky-400/40 hover:text-white">仅保留此来源条目</button>
                )}
              </div>
            )}
            <div className="mt-1 text-[8px] text-surface-500">包关联的是提供这些增减益的角色、武器或圣遗物，不是当前分析角色；新建包会从包内条目来源中自动选择出现最多的来源。</div>
            <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
              <span className="text-[8px] text-surface-500">角色/武器包的面板是「来源提供者面板」，用于以提供者面板为基准的羽毛；导入后可在包悬停面板里继续调整。包内羽毛若以「当前分析角色面板」为基准，会随正在分析的角色/配装方案变化；队友/武器包通常应改为「来源提供者面板」。</span>
              <button type="button" onClick={refillPanel} disabled={loadingPanel}
                className="inline-flex items-center gap-0.5 rounded border border-surface-700/60 px-2 py-0.5 text-[8px] text-surface-300 hover:border-sky-400/50 hover:text-white disabled:opacity-50">
                <RotateCcw className={`h-2.5 w-2.5 ${loadingPanel ? 'animate-spin' : ''}`} />从账号重填面板
              </button>
            </div>
            <div className="mt-1.5 grid gap-1.5 sm:grid-cols-4 lg:grid-cols-7">
              {PANEL_FIELDS.map(([key, label]) => (
                <MiniField key={key} label={label} value={draft.panel?.[key] ?? 0} onChange={(value) => patchPanel(key, value)} />
              ))}
            </div>
          </div>

          <div className="rounded-lg border border-surface-700/50 bg-surface-900/30">
            <div className="flex flex-wrap items-center gap-1.5 border-b border-surface-700/40 px-2 py-1.5">
              <span className="text-[10px] font-medium text-surface-200">包内增益 / 减益</span>
              <span className="text-[8px] text-surface-500">{activeEntries.length}/{draft.entries?.length || 0} 启用</span>
              <div className="ml-auto flex flex-wrap gap-1">
                <button type="button" onClick={() => setAddPickerOpen((value) => !value)} className="inline-flex items-center gap-0.5 rounded border border-sky-500/40 bg-sky-500/10 px-1.5 py-0.5 text-[8px] text-sky-200 hover:bg-sky-500/20"><Plus className="h-2.5 w-2.5" />从当前分析添加</button>
                <button type="button" onClick={() => { setEntryBeingEdited(null); setEntryEditorOpen(true) }} className="inline-flex items-center gap-0.5 rounded border border-emerald-500/40 bg-emerald-500/10 px-1.5 py-0.5 text-[8px] text-emerald-200 hover:bg-emerald-500/20"><Plus className="h-2.5 w-2.5" />新建条目</button>
                <button type="button" onClick={() => setAllEntries(true)} className="rounded border border-surface-700/60 px-1.5 py-0.5 text-[8px] text-surface-300 hover:border-sky-400/50">全选</button>
                <button type="button" onClick={() => setAllEntries(false)} className="rounded border border-surface-700/60 px-1.5 py-0.5 text-[8px] text-surface-300 hover:border-sky-400/50">全不选</button>
                <button type="button" onClick={useCurrentEntries} className="rounded border border-sky-500/40 bg-sky-500/10 px-1.5 py-0.5 text-[8px] text-sky-200 hover:bg-sky-500/20">用当前分析增益替换</button>
                <button type="button" onClick={autoFillCandidates} disabled={loadingCandidates || typeof autoCandidates !== 'function'}
                  className="rounded border border-purple-500/40 bg-purple-500/10 px-1.5 py-0.5 text-[8px] text-purple-200 hover:bg-purple-500/20 disabled:opacity-50">
                  {loadingCandidates ? '识别中…' : '自动识别候选'}
                </button>
              </div>
            </div>
            {addPickerOpen && (
              <div className="border-b border-surface-700/40 bg-surface-950/40 p-1.5">
                <div className="mb-1 flex items-center gap-1.5">
                  <span className="text-[9px] text-surface-300">从当前分析添加</span>
                  <span className="text-[8px] text-surface-500">只加入包，不会从工作台删除原条目</span>
                  <button type="button" onClick={() => setAddPickerOpen(false)} aria-label="收起可添加条目" className="ml-auto rounded p-0.5 text-surface-500 hover:bg-surface-800 hover:text-white"><X className="h-3 w-3" /></button>
                </div>
                {availableCurrentEntries.length ? (
                  <div className="max-h-[150px] space-y-1 overflow-y-auto">
                    {availableCurrentEntries.map((entry) => (
                      <button key={entry.id} type="button" onClick={() => addCurrentEntry(entry)}
                        className="flex w-full items-start gap-1.5 rounded border border-surface-700/40 bg-surface-900/30 px-1.5 py-1 text-left hover:border-sky-400/40 hover:bg-surface-800/50">
                        <Plus className="mt-0.5 h-2.5 w-2.5 shrink-0 text-sky-300" />
                        <SourceBadge source={entry.source} size={16} />
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-[9px] text-surface-100">{entry.label || '未命名条目'}</span>
                          <span className="block truncate text-[8px] text-surface-400">{summarizeEntry(entry)}</span>
                        </span>
                      </button>
                    ))}
                  </div>
                ) : (
                  <div className="py-1 text-[8px] text-surface-500">当前分析没有更多独立条目；可以点「新建条目」。</div>
                )}
              </div>
            )}
            <div className="max-h-[260px] space-y-1 overflow-y-auto p-2">
              {(draft.entries || []).map((entry) => (
                <PackageEntryRow key={entry.id} entry={entry} onToggle={toggleEntry} onRemove={removeEntry} onEdit={editPackageEntry} />
              ))}
              {!(draft.entries || []).length && (
                <div className="py-6 text-center text-[9px] text-surface-500">包里还没有条目。可点「从当前分析添加」或「新建条目」；也可以在工作台先添加增益，再点「用当前分析增益替换」。</div>
              )}
            </div>
          </div>

          <div className="rounded-lg border border-surface-700/40 bg-surface-900/20 px-2 py-1.5 text-[8px] leading-relaxed text-surface-500">
            保存后可在「增减益包仓库」里导入、查看差分、删除；开发者模式还能把整个系列转入基准库随 seed 分发。基准库包在非开发者模式下只读。
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-2 border-t border-surface-700/50 px-3 py-2">
          <span className="text-[8px] text-surface-500">{draft.entries?.length ? `包内 ${draft.entries.length} 条，保存 ${activeEntries.length} 条启用项` : '包内没有条目'}</span>
          <button type="button" onClick={onClose} className="ml-auto rounded border border-surface-700/60 px-3 py-1.5 text-[10px] text-surface-300 hover:bg-surface-800">取消</button>
          <button type="button" onClick={save} disabled={saving || loadingPanel}
            className="rounded bg-sky-600 px-3 py-1.5 text-[10px] font-medium text-white hover:bg-sky-500 disabled:opacity-50">{saving ? '保存中…' : loadingPanel ? '读取来源面板…' : '保存包'}</button>
        </div>
      </div>
      <SourcePickerModal open={ownerPickerOpen} initialType={ownerType === 'other' ? 'character' : ownerType} title="选择包关联来源"
        onPick={(source) => {
          setOwnerPickerOpen(false)
          patchOwner({ ...source, key: source.id != null ? String(source.id) : source.name })
        }}
        onClose={() => setOwnerPickerOpen(false)} />
      <BuffEditorModal
        open={entryEditorOpen}
        entry={entryBeingEdited}
        kind={entryBeingEdited?.kind || 'buff'}
        defaultSource={{ type: ownerType, name: draft.owner?.name || '', image: draft.owner?.image || '', tag: '' }}
        char={context.char}
        charImage={context.charImage}
        currentPanel={context.currentPanel}
        zIndex={100045}
        onClose={() => { setEntryEditorOpen(false); setEntryBeingEdited(null) }}
        onDelete={entryBeingEdited ? (target) => {
          setDraft((current) => ({ ...current, entries: (current.entries || []).filter((item) => item.id !== target.id) }))
          setNotice(`已从包中移除「${target.label || '条目'}」。`)
          setEntryEditorOpen(false)
          setEntryBeingEdited(null)
        } : undefined}
        onSave={(entry) => {
          if (entryBeingEdited) {
            setDraft((current) => ({
              ...current,
              entries: (current.entries || []).map((item) => (
                item.id === entryBeingEdited.id ? { ...entry, enabled: item.enabled !== false } : item
              )),
            }))
            setNotice(`已更新包内「${entry.label || entryBeingEdited.label || '条目'}」；保存包时生效。`)
          } else {
            setDraft((current) => ({ ...current, entries: [...(current.entries || []), { ...entry, enabled: true }] }))
            setNotice(`已添加「${entry.label || '条目'}」；保存包时生效。`)
          }
          setEntryEditorOpen(false)
          setEntryBeingEdited(null)
        }}
      />
    </div>,
    host || document.body,
  )
}
