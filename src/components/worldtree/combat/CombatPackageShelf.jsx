import { useEffect, useMemo, useRef, useState } from 'react'
import { Archive, ChevronDown, Layers, Package, Save, Swords, Trash2, UserRound, X } from 'lucide-react'
import { ImageThumb, SourceBadge, MiniField } from './combatV2Shared.jsx'
import { summarizeEntry } from '../../../utils/combatV2.mjs'
import { variantLabel, variantSortValue } from '../../../utils/combatPackages.mjs'

const PANEL_FIELDS = [['atk', '攻击'], ['hp', '生命'], ['def', '防御'], ['em', '精通'], ['critRate', '暴击'], ['critDMG', '暴伤'], ['er', '充能']]

function OwnerThumb({ instance, size = 26 }) {
  const fallback = instance.ownerType === 'weapon'
    ? <Swords className="h-4 w-4 text-surface-400" />
    : instance.ownerType === 'artifact'
      ? <Layers className="h-4 w-4 text-surface-400" />
      : <UserRound className="h-4 w-4 text-surface-400" />
  return <ImageThumb filename={instance.ownerImage} size={size} fallback={fallback} />
}

function VariantWheel({ variants, currentId, onPick }) {
  if (!variants.length) return null
  const size = 112
  const radius = 40
  return (
    <div className="relative mx-auto shrink-0" style={{ width: size, height: size }}>
      <div className="absolute inset-2 rounded-full border border-surface-700/60 bg-surface-950/40" />
      <div className="absolute left-1/2 top-1/2 flex h-9 w-9 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full border border-surface-600/60 bg-surface-800">
        <Package className="h-4 w-4 text-amber-300" />
      </div>
      {variants.map((row, index) => {
        const angle = (-90 + (360 / variants.length) * index) * Math.PI / 180
        const x = size / 2 + Math.cos(angle) * radius
        const y = size / 2 + Math.sin(angle) * radius
        const active = row.id === currentId
        const storageBorder = row.storage === 'baseline' ? 'border-amber-500/50' : 'border-sky-500/40'
        return (
          <button key={row.id} type="button" onClick={() => onPick(row)}
            title={`${variantLabel(row)}${row.baseVariant ? ' · base' : ''} · ${row.storage === 'baseline' ? '基准库' : '用户库'}`}
            className={`absolute flex h-7 min-w-7 max-w-[92px] -translate-x-1/2 -translate-y-1/2 items-center justify-center truncate rounded-full border px-1 text-[7px] font-medium transition-colors ${active ? 'border-sky-300 bg-sky-500/25 text-sky-100' : `${storageBorder} bg-surface-800 text-surface-300 hover:border-sky-400/60 hover:text-white`}`}
            style={{ left: x, top: y }}>
            {variantLabel(row)}
          </button>
        )
      })}
    </div>
  )
}

export default function CombatPackageShelf({
  packages = [], catalog = [], onOpenLibrary, onSaveCurrent, onRemove, onToggleEnabled,
  onToggleBuff, onSwitchVariant, onPanelChange, onSaveVariant, onEditBuff,
}) {
  const [openId, setOpenId] = useState(null)
  const hoverTimer = useRef(null)
  const closeTimer = useRef(null)
  useEffect(() => () => { clearTimeout(hoverTimer.current); clearTimeout(closeTimer.current) }, [])

  const variantsBySeries = useMemo(() => {
    const map = new Map()
    for (const row of catalog || []) {
      const key = String(row.seriesId || row.id)
      if (!map.has(key)) map.set(key, [])
      map.get(key).push(row)
    }
    for (const list of map.values()) list.sort((a, b) => Number(b.baseVariant) - Number(a.baseVariant) || variantSortValue(a) - variantSortValue(b) || String(a.id).localeCompare(String(b.id)))
    return map
  }, [catalog])

  function scheduleOpen(instance) {
    clearTimeout(closeTimer.current)
    clearTimeout(hoverTimer.current)
    hoverTimer.current = setTimeout(() => setOpenId(instance.instanceId), 120)
  }
  function scheduleClose() {
    clearTimeout(hoverTimer.current)
    clearTimeout(closeTimer.current)
    closeTimer.current = setTimeout(() => setOpenId(null), 260)
  }

  return (
    <div className="rounded-lg border border-surface-700/40 bg-surface-900/30 p-2">
      <div className="mb-1.5 flex flex-wrap items-center gap-1.5">
        <Package className="h-3 w-3 text-amber-300" />
        <span className="text-[9px] font-medium text-surface-200">已导入的增减益包</span>
        <span className="text-[8px] text-surface-500">{packages.length} 个</span>
        <div className="ml-auto flex flex-wrap gap-1">
          <button type="button" onClick={onSaveCurrent} className="rounded border border-surface-700/60 px-1.5 py-0.5 text-[8px] text-surface-300 hover:border-sky-400/50 hover:text-white">
            <Save className="mr-0.5 inline h-2.5 w-2.5" />保存当前为包
          </button>
          <button type="button" onClick={onOpenLibrary} className="rounded border border-sky-500/40 bg-sky-500/10 px-1.5 py-0.5 text-[8px] text-sky-200 hover:bg-sky-500/20">
            <Archive className="mr-0.5 inline h-2.5 w-2.5" />包仓库
          </button>
        </div>
      </div>

      {packages.length === 0 ? (
        <div className="rounded border border-dashed border-surface-700/50 py-3 text-center text-[8px] text-surface-500">
          还没有导入包。把常用的角色/武器/圣遗物增减益存成包，之后悬停图标即可勾选启用。
        </div>
      ) : (
        <div className="grid gap-2 sm:grid-cols-2">
          {packages.map((instance, index) => {
            const variants = variantsBySeries.get(String(instance.seriesId)) || []
            const activeCount = (instance.buffs || []).filter((buff) => buff.enabled !== false).length
            const totalCount = (instance.buffs || []).length
            const open = openId === instance.instanceId
            return (
              <div key={instance.instanceId} className="relative"
                onMouseEnter={() => scheduleOpen(instance)}
                onMouseLeave={scheduleClose}>
                <button type="button" onClick={() => setOpenId(open ? null : instance.instanceId)}
                  aria-expanded={open}
                  className={`flex w-full items-center gap-1.5 rounded-lg border px-2 py-1.5 text-left transition-colors ${open ? 'border-sky-400/60 bg-sky-500/10' : 'border-surface-700/50 bg-surface-900/40 hover:border-sky-400/40'} ${instance.enabled === false ? 'opacity-50' : ''}`}>
                  <OwnerThumb instance={instance} size={30} />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[9px] font-medium text-surface-100">{instance.seriesName}</span>
                    <span className="flex flex-wrap items-center gap-1 text-[7px] text-surface-500">
                      <span className="rounded bg-surface-700/50 px-1 py-0.5 text-surface-300">{instance.variantLabel || variantLabel(instance)}</span>
                      <span>{activeCount}/{totalCount} 条</span>
                      <span className={instance.storage === 'baseline' ? 'text-amber-300' : 'text-sky-300'}>{instance.storage === 'baseline' ? '基准库' : '用户库'}</span>
                    </span>
                  </span>
                  <ChevronDown className={`h-3.5 w-3.5 shrink-0 text-surface-400 transition-transform ${open ? 'rotate-180' : ''}`} />
                </button>

                {open && (
                  <div className={`absolute top-full z-30 mt-1 w-[min(480px,94vw)] rounded-xl border border-surface-600/60 bg-surface-950 p-2 shadow-2xl ${index % 2 === 1 ? 'right-0' : 'left-0'}`}
                    onMouseEnter={() => { clearTimeout(closeTimer.current); clearTimeout(hoverTimer.current) }}
                    onMouseLeave={scheduleClose}
                    onClick={(event) => event.stopPropagation()}>
                    <div className="flex items-start gap-1.5">
                      <OwnerThumb instance={instance} size={34} />
                      <div className="min-w-0 flex-1">
                        <div className="truncate text-[10px] font-semibold text-surface-100">{instance.seriesName}</div>
                        <div className="text-[8px] text-surface-500">
                          {instance.ownerType === 'artifact' ? '圣遗物' : instance.ownerType === 'weapon' ? '武器' : instance.ownerType === 'character' ? '角色' : '其他'}
                          {' · '}{instance.ownerName || '未命名'} · {instance.variantLabel || variantLabel(instance)}
                        </div>
                      </div>
                      <label className="flex items-center gap-1 text-[8px] text-surface-400">
                        <input type="checkbox" checked={instance.enabled !== false} onChange={() => onToggleEnabled?.(instance)} className="accent-sky-500" />
                        启用
                      </label>
                      <button type="button" onClick={() => setOpenId(null)} aria-label="关闭包面板" className="rounded p-0.5 text-surface-500 hover:bg-surface-800 hover:text-white"><X className="h-3 w-3" /></button>
                    </div>

                    {variants.length > 1 && (
                      <div className="mt-1.5 flex items-center gap-2 rounded border border-surface-700/40 bg-surface-900/30 p-1.5">
                        <VariantWheel variants={variants} currentId={instance.variantId} onPick={(row) => onSwitchVariant?.(instance, row)} />
                        <div className="min-w-0 flex-1 text-[8px] leading-relaxed text-surface-400">
                          <div className="text-[9px] text-surface-200">变体轮盘</div>
                          <div>悬停包图标展开；点圆环上的 C/R/条件切换差分。标准包按当前账号命座/精炼动态选择。</div>
                          <div className="mt-0.5 text-[7px] text-surface-500">圆环外的 {variantLabel(variants[0])} 是 base；带账号匹配的变体会在仓库里标记。</div>
                        </div>
                      </div>
                    )}

                    <div className="mt-1.5 grid grid-cols-4 gap-1 sm:grid-cols-7">
                      {PANEL_FIELDS.map(([key, label]) => (
                        <MiniField key={key} label={label} value={instance.panel?.[key] ?? 0}
                          onChange={(value) => onPanelChange?.(instance, key, Number(value) || 0)} />
                      ))}
                    </div>
                    <div className="mt-0.5 text-[7px] text-surface-500">包面板用于「来源提供者面板」羽毛；导入后可随时调整。</div>

                    <div className="mt-1.5 max-h-[220px] space-y-0.5 overflow-y-auto rounded border border-surface-700/40 bg-surface-900/30 p-1">
                      {(instance.buffs || []).map((buff) => (
                        <div key={buff.id} className="flex items-start gap-1.5 rounded px-1 py-0.5 hover:bg-surface-800/50">
                          <input type="checkbox" checked={buff.enabled !== false} onChange={() => onToggleBuff?.(instance, buff)} aria-label={`启用包内 ${buff.label || '条目'}`} className="mt-0.5 accent-sky-500" />
                          <SourceBadge source={buff.source} size={16} />
                          <span className="min-w-0 flex-1 text-[8px] leading-relaxed">
                            <span className={buff.kind === 'debuff' ? 'text-rose-200' : 'text-surface-100'}>{buff.label || '未命名条目'}</span>
                            <span className="ml-1 text-surface-400">{summarizeEntry(buff)}</span>
                          </span>
                          <button type="button" onClick={() => onEditBuff?.(instance, buff)} aria-label={`编辑包内 ${buff.label || '条目'}`}
                            className="shrink-0 rounded px-1 py-0.5 text-[7px] text-surface-500 hover:bg-surface-700/50 hover:text-surface-100">编辑</button>
                        </div>
                      ))}
                      {!(instance.buffs || []).length && <div className="py-2 text-center text-[8px] text-surface-500">包内没有条目</div>}
                    </div>

                    <div className="mt-1.5 flex flex-wrap items-center gap-1">
                      <button type="button" onClick={() => onSaveVariant?.(instance)}
                        className="inline-flex items-center gap-0.5 rounded border border-sky-500/40 bg-sky-500/10 px-1.5 py-0.5 text-[8px] text-sky-200 hover:bg-sky-500/20">
                        <Save className="h-2.5 w-2.5" />{instance.storage === 'baseline' ? '另存为我的差分' : '覆盖到包'}
                      </button>
                      <button type="button" onClick={() => onRemove?.(instance)}
                        className="inline-flex items-center gap-0.5 rounded border border-red-500/30 px-1.5 py-0.5 text-[8px] text-red-300 hover:bg-red-500/10">
                        <Trash2 className="h-2.5 w-2.5" />移除包
                      </button>
                      <span className="ml-auto text-[7px] text-surface-500">勾选只影响本次分析，不修改包本身</span>
                    </div>
                  </div>
                )}
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
}
