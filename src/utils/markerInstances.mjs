// 摹忆中枢标点实例的纯逻辑：统计、异常检测、定位缩放选择。
// 不依赖 React / Electron，便于单测。

export const DEFAULT_LEVEL_THRESHOLDS = Object.freeze({ 1: 0.5, 2: 1.5, 3: 3 })

const MIN_ZOOM = 0.01
// 层级判定使用开区间（如 zoom > 1.5 才算第 2 级），定位时向内收一点，
// 避免落在临界值上时标点仍被过滤掉。
const ZOOM_EPSILON = 0.01

function toFiniteNumber(value, fallback) {
  const n = typeof value === 'number' ? value : Number(value)
  return Number.isFinite(n) ? n : fallback
}

// 把 '1,2,3' / '2, 3' / 数组解析成去重、升序的层级数组。
// 空值或完全无法识别的值返回 []（调用方回退到默认视图）。
export function parseVisibilityLevels(visibility) {
  if (visibility === null || visibility === undefined || visibility === '') return []
  const raw = Array.isArray(visibility) ? visibility : String(visibility).split(',')
  const levels = []
  for (const item of raw) {
    const n = Number(String(item).trim())
    if (Number.isInteger(n) && n >= 0 && n <= 3 && !levels.includes(n)) levels.push(n)
  }
  return levels.sort((a, b) => a - b)
}

// 选择一个能让该标点可见、又尽量接近当前默认缩放的层级。
// 模板缺失（visibility 为空）时直接返回默认缩放，幽灵实例也能被定位。
export function pickLocateZoom(
  visibility,
  thresholds = DEFAULT_LEVEL_THRESHOLDS,
  defaultZoom = 1,
  maxZoom = 4,
) {
  const maxZ = Math.max(MIN_ZOOM, toFiniteNumber(maxZoom, 4))
  const target = Math.min(maxZ, Math.max(MIN_ZOOM, toFiniteNumber(defaultZoom, 1)))
  const levels = parseVisibilityLevels(visibility)
  if (levels.length === 0) return target

  const limits = { ...DEFAULT_LEVEL_THRESHOLDS }
  for (const key of ['1', '2', '3']) {
    const value = toFiniteNumber(thresholds?.[key], null)
    if (value !== null) limits[key] = value
  }

  const intervals = []
  const addInterval = (lo, hi) => {
    const left = Math.max(MIN_ZOOM, lo)
    const right = Math.min(maxZ, hi)
    if (right >= left) intervals.push([left, right])
  }

  for (const level of levels) {
    if (level === 0) addInterval(MIN_ZOOM, limits[1])
    else if (level === 1) addInterval(limits[1] + ZOOM_EPSILON, limits[2])
    else if (level === 2) addInterval(limits[2] + ZOOM_EPSILON, limits[3])
    else if (level === 3) addInterval(limits[3] + ZOOM_EPSILON, maxZ)
  }

  // 当前缩放上限比所有可见区间都小时，至少给到最大缩放。
  if (intervals.length === 0) return maxZ

  for (const [lo, hi] of intervals) {
    if (target >= lo && target <= hi) return target
  }

  let best = intervals[0][0]
  let bestDistance = Math.abs(best - target)
  for (const [lo, hi] of intervals) {
    const candidate = Math.min(hi, Math.max(lo, target))
    const distance = Math.abs(candidate - target)
    if (distance < bestDistance) {
      best = candidate
      bestDistance = distance
    }
  }
  return best
}

// 按模板统计实例，并找出两类「地图上永远看不到」的异常实例：
// 1) 模板已删除（孤儿 placement）；2) 所属地图已删除。
// 返回的 byTemplate / countByTemplate 只包含模板仍存在的实例。
export function buildPlacementInventory({ placements = [], templates = [], maps = [] } = {}) {
  const templateIds = new Set()
  for (const template of templates) {
    if (template?.id) templateIds.add(template.id)
  }
  const mapIds = new Set()
  for (const map of maps) {
    if (map?.id) mapIds.add(map.id)
  }

  const byTemplate = new Map()
  const countByTemplate = new Map()
  const orphanPlacements = []
  const missingMapPlacements = []
  const anomalyMap = new Map()

  const addAnomaly = (placement, reason) => {
    let entry = anomalyMap.get(placement.id)
    if (!entry) {
      entry = { placement, reasons: [] }
      anomalyMap.set(placement.id, entry)
    }
    if (!entry.reasons.includes(reason)) entry.reasons.push(reason)
  }

  for (const placement of placements) {
    if (!placement?.id) continue
    if (templateIds.has(placement.marker_id)) {
      if (!byTemplate.has(placement.marker_id)) byTemplate.set(placement.marker_id, [])
      byTemplate.get(placement.marker_id).push(placement)
      countByTemplate.set(
        placement.marker_id,
        (countByTemplate.get(placement.marker_id) || 0) + 1,
      )
    } else {
      orphanPlacements.push(placement)
      addAnomaly(placement, 'missing-template')
    }
    if (!mapIds.has(placement.map_id)) {
      missingMapPlacements.push(placement)
      addAnomaly(placement, 'missing-map')
    }
  }

  const anomalies = [...anomalyMap.values()]
  return {
    byTemplate,
    countByTemplate,
    orphanPlacements,
    missingMapPlacements,
    anomalies,
    total: placements.length,
    orphanCount: orphanPlacements.length,
    missingMapCount: missingMapPlacements.length,
    anomalyCount: anomalies.length,
  }
}
