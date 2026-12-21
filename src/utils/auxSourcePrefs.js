/**
 * 辅助数据源偏好（玉璃 / 观测枢）
 *
 * nanoka 是主源，辅助源只在它缺内容时补空。选择状态按「爬虫模块」共用一份，
 * 存 localStorage，这样在角色页选完切到武器页仍然是同一组辅助源。
 */
export const AUX_SOURCE_IDS = ['alioth', 'mihoyoWiki']
const STORAGE_KEY = 'crawler_aux_sources'

export function loadAuxSources() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (!raw) return []
    const parsed = JSON.parse(raw)
    if (!Array.isArray(parsed)) return []
    return parsed.filter(id => AUX_SOURCE_IDS.includes(id))
  } catch (_) {
    return []
  }
}

export function saveAuxSources(list) {
  try {
    const value = (Array.isArray(list) ? list : []).filter(id => AUX_SOURCE_IDS.includes(id))
    localStorage.setItem(STORAGE_KEY, JSON.stringify(value))
  } catch (_) {
    // 隐私模式等场景写不了，忽略即可
  }
}

export function toggleAuxSource(list, id) {
  if (!AUX_SOURCE_IDS.includes(id)) return list
  return list.includes(id) ? list.filter(item => item !== id) : [...list, id]
}
