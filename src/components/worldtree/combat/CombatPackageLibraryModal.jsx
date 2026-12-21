import { useEffect, useMemo, useState } from 'react'
import { createPortal } from 'react-dom'
import {
  Archive, Check, Download, Layers, Plus, RefreshCw, Search, Swords, Trash2, Upload, UserRound, X,
} from 'lucide-react'
import useOverlay from '../../../hooks/useOverlay'
import {
  accountConfigForOwner, diffPackageBuffs, groupPackagesBySeries, packagePanel,
  standardVariantFor, summarizePackageSeries, variantLabel,
} from '../../../utils/combatPackages.mjs'
import { summarizeEntry } from '../../../utils/combatV2.mjs'
import { Chip, fixed, ImageThumb, SourceBadge } from './combatV2Shared.jsx'
import { useWorldTreeOverlayHost } from '../WorldTreeOverlayHost'

const OWNER_LABELS = { character: '角色', weapon: '武器', artifact: '圣遗物', other: '其他' }
const PANEL_LABELS = [['atk', '攻击'], ['hp', '生命'], ['def', '防御'], ['em', '精通'], ['critRate', '暴击'], ['critDMG', '暴伤'], ['er', '充能']]

function OwnerIcon({ series, size = 30 }) {
  const fallback = series.ownerType === 'weapon' ? <Swords className="h-4 w-4 text-surface-400" />
    : series.ownerType === 'artifact' ? <Layers className="h-4 w-4 text-surface-400" />
      : <UserRound className="h-4 w-4 text-surface-400" />
  return <ImageThumb filename={series.ownerImage} size={size} fallback={fallback} />
}

function StorageBadge({ storage }) {
  if (storage === 'baseline') return <span className="rounded bg-amber-500/15 px-1 py-0.5 text-[7px] text-amber-200">基准库</span>
  return <span className="rounded bg-sky-500/15 px-1 py-0.5 text-[7px] text-sky-200">用户库</span>
}

function readBuffList(row) {
  return Array.isArray(row?.data?.buffs) ? row.data.buffs : []
}

export default function CombatPackageLibraryModal({
  open, catalog = [], accountContext = {}, devMode = false,
  onClose, onReload, onImportVariant, onImportVariants, onCreateNew, onCreateVariant, onEditVariant, onDeleteVariant, onTransferSeries,
}) {
  const ov = useOverlay({ open, onClose, label: '增减益包仓库' })
  const { host, embedded } = useWorldTreeOverlayHost()
  const [type, setType] = useState('all')
  const [search, setSearch] = useState('')
  const [selectedSeriesId, setSelectedSeriesId] = useState(null)
  const [selectedVariantId, setSelectedVariantId] = useState(null)
  const [notice, setNotice] = useState('')
  const [busy, setBusy] = useState(false)
  const [selectedIds, setSelectedIds] = useState([])

  const groups = useMemo(() => groupPackagesBySeries(catalog || []), [catalog])
  const enriched = useMemo(() => groups.map((series) => {
    const accountConfig = accountConfigForOwner(series.ownerType, series.ownerKey, series.ownerName, accountContext)
    return summarizePackageSeries(series, accountConfig)
  }), [groups, accountContext])
  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase()
    return enriched.filter((series) => {
      if (type !== 'all' && series.ownerType !== type) return false
      if (!q) return true
      return String(series.name || '').toLowerCase().includes(q)
        || String(series.ownerName || '').toLowerCase().includes(q)
        || series.variants.some((row) => String(variantLabel(row)).toLowerCase().includes(q))
    })
  }, [enriched, type, search])

  const selectedSeries = enriched.find((series) => series.seriesId === selectedSeriesId) || filtered[0] || null
  const selectedVariant = selectedSeries
    ? (selectedSeries.variants.find((row) => row.id === selectedVariantId) || selectedSeries.standard)
    : null
  const selectedRows = useMemo(() => (catalog || []).filter((row) => selectedIds.includes(row.id)), [catalog, selectedIds])
  const selectedSeriesIds = useMemo(() => new Set(selectedRows.map((row) => row.seriesId)), [selectedRows])

  useEffect(() => {
    if (!open) return
    setNotice('')
    if (!selectedSeriesId && enriched.length) {
      setSelectedSeriesId(enriched[0].seriesId)
      setSelectedVariantId(enriched[0].standard?.id || null)
    }
  }, [open, enriched, selectedSeriesId])

  useEffect(() => {
    if (!selectedSeries) return
    if (!selectedSeries.variants.some((row) => row.id === selectedVariantId)) {
      setSelectedVariantId(selectedSeries.standard?.id || selectedSeries.variants[0]?.id || null)
    }
  }, [selectedSeries, selectedVariantId])

  useEffect(() => {
    const ids = new Set((catalog || []).map((row) => row.id))
    setSelectedIds((current) => {
      const next = current.filter((id) => ids.has(id))
      return next.length === current.length ? current : next
    })
  }, [catalog])

  function toggleSeries(series) {
    const standard = series.standard || series.variants?.[0]
    if (!standard) return
    setSelectedIds((current) => {
      const seriesRowIds = new Set((series.variants || []).map((row) => row.id))
      if (current.some((id) => seriesRowIds.has(id))) return current.filter((id) => !seriesRowIds.has(id))
      return [...current.filter((id) => !seriesRowIds.has(id)), standard.id]
    })
  }

  function toggleVariant(row) {
    setSelectedIds((current) => {
      if (current.includes(row.id)) return current.filter((id) => id !== row.id)
      const sameSeries = new Set((catalog || []).filter((item) => item.seriesId === row.seriesId).map((item) => item.id))
      return [...current.filter((id) => !sameSeries.has(id)), row.id]
    })
    setSelectedSeriesId(row.seriesId)
    setSelectedVariantId(row.id)
  }

  function selectAllStandard() {
    setSelectedIds((current) => {
      const next = new Set(current)
      for (const series of filtered) {
        const standard = series.standard || series.variants?.[0]
        if (!standard) continue
        for (const row of series.variants || []) next.delete(row.id)
        next.add(standard.id)
      }
      return [...next]
    })
  }

  async function importSelected() {
    if (!selectedRows.length || typeof onImportVariants !== 'function') return
    setBusy(true)
    try {
      const result = await onImportVariants(selectedRows)
      if (result?.success === false) setNotice(result.error || '批量导入失败')
      else {
        setNotice(`已批量导入 ${result?.count ?? selectedRows.length} 个包。`)
        setSelectedIds([])
      }
    } catch (e) {
      setNotice(e.message || String(e))
    } finally {
      setBusy(false)
    }
  }

  async function run(action, successMessage) {
    if (typeof action !== 'function') return
    setBusy(true)
    try {
      const result = await action()
      if (result?.success === false) setNotice(result.error || '操作失败')
      else {
        if (successMessage) setNotice(successMessage)
        await onReload?.()
      }
    } catch (e) {
      setNotice(e.message || String(e))
    } finally {
      setBusy(false)
    }
  }

  function selectSeries(series) {
    setSelectedSeriesId(series.seriesId)
    setSelectedVariantId(series.standard?.id || series.variants[0]?.id || null)
  }

  async function importVariant(row) {
    setBusy(true)
    try {
      const result = await onImportVariant?.(row)
      if (result?.success === false) setNotice(result.error || '导入失败')
      else setNotice(`已导入「${row.name} · ${variantLabel(row)}」到当前分析。`)
    } catch (e) { setNotice(e.message || String(e)) } finally { setBusy(false) }
  }

  if (!open) return null
  return createPortal(
    <div ref={ov.overlayRef} {...ov.overlayProps}
      className={`${embedded ? 'absolute' : 'fixed'} inset-0 z-[100032] flex items-center justify-center bg-black/80 p-3 pointer-events-auto animate-fade-in`}
      onClick={(event) => event.stopPropagation()}>
      <div data-ui-glass-dialog="" className="relative flex h-[min(840px,92vh)] w-[min(1180px,97vw)] max-h-[calc(100%-1.5rem)] max-w-[calc(100%-1.5rem)] flex-col overflow-hidden rounded-xl border border-surface-600/60 bg-surface-950 shadow-2xl"
        onClick={(event) => event.stopPropagation()}>
        {notice && (
          <div className="pointer-events-none absolute left-1/2 top-14 z-30 -translate-x-1/2 rounded-lg border border-sky-500/40 bg-surface-900/95 px-3 py-1.5 text-[9px] text-sky-100 shadow-2xl">
            {notice}
          </div>
        )}
        <div className="flex shrink-0 flex-wrap items-center gap-2 border-b border-surface-700/50 px-3 py-2.5">
          <Archive className="h-4 w-4 text-amber-300" />
          <span className="text-[12px] font-semibold text-surface-100">增减益包仓库</span>
          <span className="text-[9px] text-surface-500">全局 user.db · 基准库只读 · 标准包按账号命座/精炼动态选择</span>
          <div className="ml-auto flex items-center gap-1.5">
            <button type="button" onClick={() => run(onReload, '仓库已刷新')} className="inline-flex items-center gap-0.5 rounded border border-surface-700/60 px-2 py-1 text-[9px] text-surface-300 hover:border-sky-400/50">
              <RefreshCw className={`h-3 w-3 ${busy ? 'animate-spin' : ''}`} />刷新
            </button>
            <button type="button" onClick={selectAllStandard} className="inline-flex items-center gap-0.5 rounded border border-surface-700/60 px-2 py-1 text-[9px] text-surface-300 hover:border-sky-400/50">
              <Check className="h-3 w-3" />全选标准
            </button>
            <button type="button" onClick={importSelected} disabled={!selectedIds.length || busy}
              className="inline-flex items-center gap-0.5 rounded bg-green-600 px-2 py-1 text-[9px] font-medium text-white hover:bg-green-500 disabled:opacity-40">
              <Download className="h-3 w-3" />批量导入{selectedIds.length ? ` ${selectedIds.length}` : ''}
            </button>
            <button type="button" onClick={() => onCreateNew?.()} className="inline-flex items-center gap-0.5 rounded border border-sky-500/40 bg-sky-500/10 px-2 py-1 text-[9px] text-sky-200 hover:bg-sky-500/20">
              <Plus className="h-3 w-3" />从当前分析新建包
            </button>
            <button type="button" onClick={onClose} aria-label="关闭包仓库" className="rounded p-1 text-surface-400 hover:bg-surface-800 hover:text-white"><X className="h-4 w-4" /></button>
          </div>
        </div>

        <div className="flex shrink-0 flex-wrap items-center gap-2 border-b border-surface-700/40 px-3 py-1.5">
          <div className="flex flex-wrap gap-1">
            {[['all', '全部'], ['character', '角色'], ['weapon', '武器'], ['artifact', '圣遗物'], ['other', '其他']].map(([key, label]) => (
              <Chip key={key} active={type === key} onClick={() => setType(key)}>{label}</Chip>
            ))}
          </div>
          <div className="relative ml-auto min-w-[180px] max-w-[300px] flex-1">
            <Search className="pointer-events-none absolute left-2 top-1/2 h-3 w-3 -translate-y-1/2 text-surface-400" />
            <input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="搜索包名 / owner / 变体标签…" aria-label="搜索增减益包"
              className="h-7 w-full rounded border border-surface-700/60 bg-surface-800 pl-7 pr-2 text-[9px] text-surface-100 placeholder:text-surface-500 focus:border-sky-400/60 focus:outline-none" />
          </div>
          <span className="text-[8px] text-surface-500">{filtered.length} 个系列 / {catalog.length} 个变体</span>
          {selectedIds.length > 0 && (
            <button type="button" onClick={() => setSelectedIds([])} className="text-[8px] text-surface-400 hover:text-white">清空已选 {selectedIds.length}</button>
          )}
        </div>

        <div className="min-h-0 flex-1 overflow-hidden">
          <div className="grid h-full min-h-0 grid-cols-[minmax(280px,0.9fr)_minmax(360px,1.4fr)]">
            <div className="min-h-0 overflow-y-auto border-r border-surface-700/40 p-2 space-y-1.5">
              {filtered.length === 0 ? (
                <div className="rounded border border-dashed border-surface-700/50 py-16 text-center text-[9px] text-surface-500">
                  仓库为空。先在实战分析里添加增益，点「保存为包」或在右上角新建。
                </div>
              ) : filtered.map((series) => {
                const selected = selectedSeries?.seriesId === series.seriesId
                const checked = selectedSeriesIds.has(series.seriesId)
                return (
                  <div key={series.seriesId} className="flex items-start gap-1">
                    <button type="button" onClick={() => toggleSeries(series)}
                      aria-label={`${checked ? '取消选择' : '选择'}系列 ${series.name}`}
                      className={`mt-1 flex h-4 w-4 shrink-0 items-center justify-center rounded border ${checked ? 'border-amber-400 bg-amber-500/25 text-amber-100' : 'border-surface-600 text-transparent hover:border-sky-400/50'}`}>
                      <Check className="h-3 w-3" />
                    </button>
                    <button type="button" onClick={() => selectSeries(series)}
                      className={`min-w-0 flex-1 rounded-lg border px-2 py-1.5 text-left transition-colors ${selected ? 'border-sky-400/60 bg-sky-500/10' : 'border-surface-700/40 bg-surface-900/30 hover:border-surface-500/60 hover:bg-surface-800/40'}`}>
                      <div className="flex items-center gap-2">
                        <OwnerIcon series={series} />
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-[10px] font-medium text-surface-100">{series.name}</span>
                          <span className="block truncate text-[8px] text-surface-500">
                            {OWNER_LABELS[series.ownerType] || series.ownerType} · {series.ownerName || '未命名'} · {series.variantCount} 个变体
                          </span>
                        </span>
                        <span className="flex shrink-0 flex-wrap justify-end gap-0.5">
                          <StorageBadge storage={series.standard?.storage || series.base?.storage || 'user'} />
                          {series.hasMixedStorage && <span className="rounded bg-purple-500/15 px-1 py-0.5 text-[7px] text-purple-200">双库</span>}
                        </span>
                      </div>
                      <div className="mt-1 flex flex-wrap items-center gap-1">
                        <span className="rounded bg-amber-500/15 px-1 py-0.5 text-[7px] text-amber-200">标准 {series.standardLabel}</span>
                        {series.hasAccountMatch && <span className="rounded bg-green-500/15 px-1 py-0.5 text-[7px] text-green-200">账号匹配</span>}
                        <span className="text-[7px] text-surface-500">{series.buffCount} 条启用项</span>
                      </div>
                    </button>
                  </div>
                )
              })}
            </div>

            <div className="min-h-0 overflow-y-auto p-2.5">
              {!selectedSeries || !selectedVariant ? (
                <div className="flex h-full items-center justify-center text-[9px] text-surface-500">选择左侧的包查看详情</div>
              ) : (
                <div className="space-y-2">
                  <div className="flex flex-wrap items-start gap-2 rounded-lg border border-surface-700/50 bg-surface-900/30 p-2">
                    <OwnerIcon series={selectedSeries} size={42} />
                    <div className="min-w-0 flex-1">
                      <div className="text-[12px] font-semibold text-surface-100">{selectedSeries.name}</div>
                      <div className="text-[8px] text-surface-500">
                        {OWNER_LABELS[selectedSeries.ownerType] || selectedSeries.ownerType} · {selectedSeries.ownerName || '未命名'} · 系列 {selectedSeries.variants.length} 个变体
                      </div>
                      <div className="mt-1 flex flex-wrap gap-1">
                        <StorageBadge storage={selectedVariant.storage} />
                        {selectedVariant.baseVariant && <span className="rounded bg-amber-500/15 px-1 py-0.5 text-[7px] text-amber-200">base</span>}
                        {selectedSeries.standard?.id === selectedVariant.id && <span className="rounded bg-green-500/15 px-1 py-0.5 text-[7px] text-green-200">当前标准</span>}
                        {selectedVariant.id === selectedSeries.standard?.id && selectedSeries.hasAccountMatch && <span className="rounded bg-green-500/15 px-1 py-0.5 text-[7px] text-green-200">账号匹配</span>}
                        <span className="rounded bg-surface-700/50 px-1 py-0.5 text-[7px] text-surface-300">{variantLabel(selectedVariant)}</span>
                      </div>
                    </div>
                    <div className="flex flex-wrap gap-1">
                      <button type="button" onClick={() => importVariant(selectedVariant)} disabled={busy}
                        className="inline-flex items-center gap-0.5 rounded bg-sky-600 px-2 py-1 text-[9px] text-white hover:bg-sky-500 disabled:opacity-50"><Download className="h-3 w-3" />导入此变体</button>
                      <button type="button" onClick={() => onCreateVariant?.(selectedVariant)} className="inline-flex items-center gap-0.5 rounded border border-surface-700/60 px-2 py-1 text-[9px] text-surface-300 hover:border-sky-400/50"><Plus className="h-3 w-3" />新建差分</button>
                      <button type="button" onClick={() => onEditVariant?.(selectedVariant)} className="rounded border border-surface-700/60 px-2 py-1 text-[9px] text-surface-300 hover:border-sky-400/50">{selectedVariant.storage === 'baseline' && !devMode ? '另存差分' : '编辑/覆盖'}</button>
                    </div>
                  </div>

                  <div className="flex flex-wrap gap-1">
                    {selectedSeries.variants.map((row) => {
                      const active = row.id === selectedVariant.id
                      const checked = selectedIds.includes(row.id)
                      const diff = row.id === selectedSeries.base?.id ? null : diffPackageBuffs(readBuffList(selectedSeries.base), readBuffList(row))
                      return (
                        <div key={row.id} className="flex items-start gap-1">
                          <button type="button" onClick={() => toggleVariant(row)}
                            aria-label={`${checked ? '取消选择' : '选择'}变体 ${variantLabel(row)}`}
                            className={`mt-1 flex h-4 w-4 shrink-0 items-center justify-center rounded border ${checked ? 'border-amber-400 bg-amber-500/25 text-amber-100' : 'border-surface-600 text-transparent hover:border-sky-400/50'}`}>
                            <Check className="h-3 w-3" />
                          </button>
                          <button type="button" onClick={() => { setSelectedVariantId(row.id); setSelectedSeriesId(selectedSeries.seriesId) }}
                            className={`rounded-lg border px-2 py-1 text-left text-[8px] transition-colors ${active ? 'border-sky-400/60 bg-sky-500/10 text-sky-100' : 'border-surface-700/40 bg-surface-900/30 text-surface-300 hover:border-surface-500/60'}`}>
                            <span className="block font-medium">{variantLabel(row)}</span>
                            <span className="block text-[7px] text-surface-500">
                              {row.baseVariant ? 'base' : diff ? `+${diff.added}/-${diff.removed}` : '差分'}
                              {selectedSeries.standard?.id === row.id ? ' · 标准' : ''}
                            </span>
                          </button>
                        </div>
                      )
                    })}
                  </div>

                  <div className="grid gap-1.5 sm:grid-cols-7">
                    {PANEL_LABELS.map(([key, label]) => (
                      <div key={key} className="rounded border border-surface-700/40 bg-surface-900/30 px-1.5 py-1">
                        <div className="text-[7px] text-surface-500">{label}</div>
                        <div className="font-mono text-[9px] text-surface-200">{fixed(packagePanel(selectedVariant.data?.panel)?.[key] || 0, key === 'critRate' || key === 'critDMG' || key === 'er' ? 1 : 0)}</div>
                      </div>
                    ))}
                  </div>

                  <div className="rounded-lg border border-surface-700/50 bg-surface-900/30">
                    <div className="flex items-center gap-2 border-b border-surface-700/40 px-2 py-1.5">
                      <span className="text-[9px] font-medium text-surface-200">包内条目</span>
                      <span className="text-[8px] text-surface-500">{readBuffList(selectedVariant).length} 条</span>
                      {selectedSeries.base && selectedVariant.id !== selectedSeries.base.id && (
                        <span className="ml-auto text-[8px] text-amber-200">
                          相对 base：{diffPackageBuffs(readBuffList(selectedSeries.base), readBuffList(selectedVariant)).added} 新增 / {diffPackageBuffs(readBuffList(selectedSeries.base), readBuffList(selectedVariant)).removed} 移除
                        </span>
                      )}
                    </div>
                    <div className="max-h-[280px] space-y-1 overflow-y-auto p-2">
                      {readBuffList(selectedVariant).map((entry, index) => (
                        <div key={`${entry.id || index}`} className={`flex items-start gap-1.5 rounded border px-1.5 py-1 ${entry.enabled === false ? 'border-surface-800/50 bg-surface-950/20 opacity-55' : 'border-surface-700/40 bg-surface-950/30'}`}>
                          <SourceBadge source={entry.source} size={18} />
                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-1">
                              <span className="text-[9px] text-surface-100">{entry.label || '未命名条目'}</span>
                              {entry.kind === 'debuff' && <span className="rounded bg-rose-500/15 px-1 py-0.5 text-[7px] text-rose-200">减益</span>}
                            </div>
                            <div className="mt-0.5 text-[8px] leading-relaxed text-surface-400">{summarizeEntry(entry)}</div>
                          </div>
                        </div>
                      ))}
                      {!readBuffList(selectedVariant).length && <div className="py-6 text-center text-[9px] text-surface-500">这个变体没有条目</div>}
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5 border-t border-surface-700/40 pt-2">
                    {devMode && (selectedSeries.variants.some((row) => row.storage === 'user')) && (
                      <button type="button" onClick={() => {
                        if (!confirm(`把系列「${selectedSeries.name}」的全部 ${selectedSeries.variants.length} 个变体转入基准库？\n基准库内容会覆盖同系列旧变体。`)) return
                        run(() => onTransferSeries?.(selectedSeries.seriesId, 'toBaseline'), '已转入基准库')
                      }} className="inline-flex items-center gap-0.5 rounded border border-amber-500/40 bg-amber-500/10 px-2 py-1 text-[9px] text-amber-200 hover:bg-amber-500/20">
                        <Upload className="h-3 w-3" />转入基准库
                      </button>
                    )}
                    {devMode && (selectedSeries.variants.some((row) => row.storage === 'baseline')) && (
                      <button type="button" onClick={() => {
                        if (!confirm(`把系列「${selectedSeries.name}」的全部 ${selectedSeries.variants.length} 个变体转出到用户库？\n用户库内容会覆盖同系列旧变体。`)) return
                        run(() => onTransferSeries?.(selectedSeries.seriesId, 'toUser'), '已转出到用户库')
                      }} className="inline-flex items-center gap-0.5 rounded border border-sky-500/40 bg-sky-500/10 px-2 py-1 text-[9px] text-sky-200 hover:bg-sky-500/20">
                        <Upload className="h-3 w-3 rotate-180" />转出基准库
                      </button>
                    )}
                    {selectedVariant.storage !== 'baseline' || devMode ? (
                      <button type="button" onClick={() => {
                        if (!confirm(`删除「${selectedSeries.name} · ${variantLabel(selectedVariant)}」这个变体？`)) return
                        run(() => onDeleteVariant?.(selectedVariant), '已删除变体')
                      }} className="inline-flex items-center gap-0.5 rounded border border-red-500/30 px-2 py-1 text-[9px] text-red-300 hover:bg-red-500/10">
                        <Trash2 className="h-3 w-3" />删除变体
                      </button>
                    ) : (
                      <span className="text-[8px] text-surface-500">基准库变体只读；开发者模式可删除/转移</span>
                    )}
                    {!devMode && <span className="ml-auto text-[8px] text-surface-500">非开发者模式：基准库包只读，用户包可编辑/删除</span>}
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>,
    host || document.body,
  )
}
