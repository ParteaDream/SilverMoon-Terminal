import { useEffect, useMemo, useRef, useState } from 'react'
import {
  AlertTriangle, ChevronDown, Crosshair, Loader2, MapPin, Search, Trash2, X,
} from 'lucide-react'

import useOverlay from '../hooks/useOverlay'

const REASON_LABELS = {
  'missing-template': '模板已删除',
  'missing-map': '地图已删除',
}

function formatCreatedAt(value) {
  if (!value) return ''
  const text = String(value)
  return text.length >= 16 ? text.slice(0, 16) : text
}

function normalizeSearch(value) {
  return String(value || '').trim().toLowerCase()
}

export default function MarkerInstancesModal({
  mode = 'template',
  template = null,
  items = [],
  templates = [],
  maps = [],
  loading = false,
  onClose,
  onLocate,
  onDelete,
  onDeleteMany,
}) {
  const isAnomalyMode = mode === 'anomalies'
  const title = isAnomalyMode
    ? '异常标点实例'
    : `「${template?.name_zh || '未命名标点'}」的实例`
  const ov = useOverlay({
    open: true,
    onClose,
    label: title,
    initialFocus: 'auto',
  })
  const searchRef = useRef(null)
  const [query, setQuery] = useState('')
  const [limit, setLimit] = useState(50)
  const [deletingId, setDeletingId] = useState(null)
  const [deletingAll, setDeletingAll] = useState(false)
  const [locatingId, setLocatingId] = useState(null)

  useEffect(() => {
    const raf = requestAnimationFrame(() => searchRef.current?.focus())
    return () => cancelAnimationFrame(raf)
  }, [])

  useEffect(() => {
    setLimit(50)
  }, [query, mode, template?.id])

  const templateMap = useMemo(() => {
    const map = new Map()
    for (const item of templates) map.set(item.id, item)
    return map
  }, [templates])

  const mapMap = useMemo(() => {
    const map = new Map()
    for (const item of maps) map.set(item.id, item)
    return map
  }, [maps])

  const enriched = useMemo(() => items.map((item) => {
    const placement = item.placement
    const map = mapMap.get(placement.map_id) || null
    const templateForInstance = templateMap.get(placement.marker_id) || null
    const layers = Array.isArray(map?.config?.layers) ? map.config.layers : []
    const layer = layers.find(candidate => candidate.id === placement.layer_id) || null
    const name = placement.custom_name || templateForInstance?.name_zh || '未命名标点'
    const reasons = item.reasons || []
    const searchText = normalizeSearch([
      name,
      placement.custom_name,
      placement.id,
      placement.marker_id,
      placement.map_id,
      placement.layer_id,
      map?.name_zh,
      layer?.name,
      placement.world_x,
      placement.world_y,
      ...reasons.map(reason => REASON_LABELS[reason] || reason),
    ].join(' '))
    return {
      placement,
      reasons,
      map,
      mapName: map?.name_zh || placement.map_id || '未知地图',
      layerName: layer?.name || placement.layer_id || '基础层',
      template: templateForInstance,
      name,
      searchText,
    }
  }), [items, mapMap, templateMap])

  const filtered = useMemo(() => {
    const keyword = normalizeSearch(query)
    if (!keyword) return enriched
    return enriched.filter(item => item.searchText.includes(keyword))
  }, [enriched, query])

  const visible = useMemo(() => filtered.slice(0, limit), [filtered, limit])

  const groups = useMemo(() => {
    const grouped = new Map()
    for (const item of visible) {
      const key = item.placement.map_id || 'unknown'
      if (!grouped.has(key)) {
        grouped.set(key, { mapId: key, mapName: item.mapName, items: [] })
      }
      grouped.get(key).items.push(item)
    }
    return [...grouped.values()]
  }, [visible])

  const mapCount = useMemo(() => {
    const ids = new Set()
    for (const item of items) {
      const mapId = item.placement.map_id
      if (mapId && mapMap.has(mapId)) ids.add(mapId)
    }
    return ids.size
  }, [items, mapMap])
  const missingMapInstanceCount = useMemo(
    () => items.filter(item => !mapMap.has(item.placement.map_id)).length,
    [items, mapMap]
  )

  const remaining = Math.max(0, filtered.length - visible.length)

  const handleDeleteOne = async (item) => {
    const desc = `${item.name}（${item.mapName} · ${Number(item.placement.world_x).toFixed(1)}, ${Number(item.placement.world_y).toFixed(1)}）`
    if (!confirm(`确定删除实例 ${desc}？\n删除后不可恢复。`)) return
    setDeletingId(item.placement.id)
    try {
      const res = await onDelete?.(item.placement)
      if (res?.error) alert(`删除失败：${res.error}`)
    } catch (e) {
      alert(`删除失败：${e?.message || e}`)
    } finally {
      setDeletingId(null)
    }
  }

  const handleDeleteAll = async () => {
    if (items.length === 0) return
    const label = isAnomalyMode ? '异常实例' : '该标点的全部实例'
    if (!confirm(`确定删除${label}？共 ${items.length} 个，删除后不可恢复。`)) return
    setDeletingAll(true)
    try {
      const res = await onDeleteMany?.(items.map(item => item.placement.id))
      if (res?.error) alert(`删除失败：${res.error}`)
      else onClose?.()
    } catch (e) {
      alert(`删除失败：${e?.message || e}`)
    } finally {
      setDeletingAll(false)
    }
  }

  const handleLocate = async (item) => {
    if (!item.map) return
    setLocatingId(item.placement.id)
    try {
      await onLocate?.(item.placement, item.template)
    } catch (e) {
      alert(`定位失败：${e?.message || e}`)
    } finally {
      setLocatingId(null)
    }
  }

  return (
    <div
      data-overlay
      ref={ov.overlayRef}
      {...ov.overlayProps}
      className="absolute inset-0 z-40 flex items-center justify-center bg-black/50 backdrop-blur-sm"
      onClick={onClose}
    >
      <div
        className="w-[720px] max-w-[94vw] max-h-[88vh] flex flex-col rounded-xl bg-surface-900 border border-white/10 shadow-2xl"
        onClick={event => event.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3 px-5 pt-4 pb-3 border-b border-white/5">
          <div className="min-w-0">
            <h3 className="text-sm font-semibold text-white flex items-center gap-2">
              <MapPin className="w-4 h-4 text-amber-400 shrink-0" />
              <span className="truncate">{title}</span>
              <span className="text-[11px] font-normal text-surface-400 shrink-0">
                {items.length} 个
              </span>
            </h3>
            <p className="text-[11px] text-surface-500 mt-1">
              {isAnomalyMode
                ? '模板或地图已被删除，这类实例不会显示在地图上，也无法通过右键删除。'
                : `分布在 ${mapCount} 张地图${missingMapInstanceCount > 0 ? `，另有 ${missingMapInstanceCount} 个实例所属地图已删除` : ''}；幽灵实例会用红色标记。`}
            </p>
          </div>
          <button
            onClick={onClose}
            className="p-1.5 rounded-lg text-surface-400 hover:text-white hover:bg-white/10 transition-colors shrink-0"
            title="关闭"
            aria-label="关闭"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="px-5 py-3 border-b border-white/5 flex items-center gap-2">
          <div className="relative flex-1">
            <Search className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-surface-500" />
            <input
              ref={searchRef}
              value={query}
              onChange={event => setQuery(event.target.value)}
              placeholder="搜索名称、地图、坐标或实例 ID"
              className="w-full pl-8 pr-3 py-1.5 rounded-lg bg-surface-800 border border-white/10 text-xs text-surface-200 placeholder:text-surface-600 focus:outline-none focus:border-amber-500/40 focus:ring-1 focus:ring-amber-500/40"
            />
          </div>
          {query && (
            <button
              onClick={() => setQuery('')}
              className="text-[10px] text-surface-400 hover:text-surface-200 shrink-0"
            >
              清除
            </button>
          )}
        </div>

        <div className="flex-1 min-h-0 overflow-y-auto px-4 py-3">
          {loading && items.length === 0 ? (
            <div className="py-14 flex flex-col items-center gap-2 text-surface-500">
              <Loader2 className="w-5 h-5 animate-spin" />
              <p className="text-xs">正在读取实例…</p>
            </div>
          ) : filtered.length === 0 ? (
            <div className="py-14 flex flex-col items-center gap-2 text-surface-500">
              <MapPin className="w-7 h-7 opacity-30" />
              <p className="text-xs">
                {query ? '没有符合搜索条件的实例' : (isAnomalyMode ? '没有异常实例，地图很干净' : '这个标点还没有任何实例')}
              </p>
            </div>
          ) : (
            <div className="space-y-3">
              {groups.map(group => (
                <div key={group.mapId}>
                  <div className="flex items-center justify-between px-1 mb-1">
                    <p className="text-[10px] font-medium text-surface-400">{group.mapName}</p>
                    <span className="text-[9px] text-surface-600">{group.items.length} 个</span>
                  </div>
                  <div className="space-y-1">
                    {group.items.map((item) => {
                      const { placement } = item
                      const busy = deletingId === placement.id
                      const locating = locatingId === placement.id
                      const canLocate = Boolean(item.map)
                      return (
                        <div
                          key={placement.id}
                          className="flex items-center gap-2 px-2.5 py-2 rounded-lg bg-surface-800/40 hover:bg-surface-800/70 border border-white/5 transition-colors"
                        >
                          <div className="w-6 h-6 rounded-md bg-surface-700/60 flex items-center justify-center shrink-0">
                            {item.template?.image_filename ? (
                              <img
                                src={`local-media://${String(item.template.image_filename).trim()}`}
                                alt=""
                                className="w-4 h-4 object-contain"
                                draggable={false}
                              />
                            ) : (
                              <MapPin className="w-3.5 h-3.5 text-red-400" />
                            )}
                          </div>
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-1.5 min-w-0">
                              <span className="text-[11px] text-surface-200 truncate">{item.name}</span>
                              {item.reasons.map(reason => (
                                <span
                                  key={reason}
                                  className="text-[9px] px-1 py-0.5 rounded bg-red-500/15 text-red-400 border border-red-500/20 shrink-0"
                                >
                                  {REASON_LABELS[reason] || reason}
                                </span>
                              ))}
                            </div>
                            <div className="flex items-center gap-2 text-[9px] text-surface-500 mt-0.5 flex-wrap">
                              <span className="font-mono">
                                {Number(placement.world_x).toFixed(1)}, {Number(placement.world_y).toFixed(1)}
                              </span>
                              <span>{item.layerName}</span>
                              <span>{placement.created_by_dev ? '开发者' : '用户'}</span>
                              {placement.created_at && <span>{formatCreatedAt(placement.created_at)}</span>}
                              <span className="font-mono opacity-60">{placement.id}</span>
                            </div>
                          </div>
                          <button
                            onClick={() => handleLocate(item)}
                            disabled={!canLocate || locating}
                            title={canLocate ? '在地图上定位这个实例' : '所属地图已删除，无法定位'}
                            className="flex items-center gap-1 text-[10px] px-2 py-1 rounded-md bg-sky-500/15 text-sky-400 hover:bg-sky-500/25 disabled:opacity-30 disabled:cursor-not-allowed transition-colors shrink-0"
                          >
                            {locating ? <Loader2 className="w-3 h-3 animate-spin" /> : <Crosshair className="w-3 h-3" />}
                            定位
                          </button>
                          <button
                            onClick={() => handleDeleteOne(item)}
                            disabled={busy || deletingAll}
                            title="删除这个实例"
                            className="flex items-center gap-1 text-[10px] px-2 py-1 rounded-md bg-red-500/10 text-red-400 hover:bg-red-500/20 disabled:opacity-30 disabled:cursor-not-allowed transition-colors shrink-0"
                          >
                            {busy ? <Loader2 className="w-3 h-3 animate-spin" /> : <Trash2 className="w-3 h-3" />}
                            删除
                          </button>
                        </div>
                      )
                    })}
                  </div>
                </div>
              ))}
              {remaining > 0 && (
                <button
                  onClick={() => setLimit(current => current + 50)}
                  className="w-full flex items-center justify-center gap-1 py-2 rounded-lg bg-surface-800/60 hover:bg-surface-800 text-[11px] text-surface-300 transition-colors"
                >
                  <ChevronDown className="w-3.5 h-3.5" />
                  加载更多（剩余 {remaining} 个）
                </button>
              )}
            </div>
          )}
        </div>

        <div className="px-5 py-3 border-t border-white/5 flex items-center justify-between gap-3">
          <p className="text-[10px] text-surface-500 flex items-center gap-1">
            {isAnomalyMode && <AlertTriangle className="w-3 h-3 text-red-400" />}
            {isAnomalyMode
              ? '建议先定位确认，再清理。'
              : '删除实例不会删除标点模板。'}
          </p>
          <div className="flex items-center gap-2 shrink-0">
            <button
              onClick={onClose}
              className="px-3 py-1.5 rounded-lg bg-surface-800 border border-white/10 text-xs text-surface-300 hover:bg-surface-700 transition-colors"
            >
              关闭
            </button>
            <button
              onClick={handleDeleteAll}
              disabled={items.length === 0 || deletingAll}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-red-500/15 text-red-400 border border-red-500/25 hover:bg-red-500/25 disabled:opacity-30 disabled:cursor-not-allowed text-xs transition-colors"
            >
              {deletingAll ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Trash2 className="w-3.5 h-3.5" />}
              {isAnomalyMode ? '清理全部异常' : '删除全部实例'}（{items.length}）
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}
