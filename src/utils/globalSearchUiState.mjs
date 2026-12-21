// ═════════════════════════════════════════════════════════════════
// globalSearchUiState.mjs — 全局搜索窗口的「上次状态」缓存
//
// Spotlight 的关键手感之一：关掉之后再次唤出，上一次搜的词和筛选/视图还在。
// 搜索窗口在点击结果后会**关闭并卸载**（TerminalContext.closeApp），React state
// 随之消失；所以这里用模块级单例把 UI 状态留在渲染进程里。
//
// 存的东西：
//   text       搜索框内容
//   category   分类筛选（'all' 或 SEARCH_CATEGORIES.key）
//   sort       排序（relevance / category / name）
//   view       list / gallery
//   limit      已加载到第几页（“加载更多”）
//   scrollTop  结果区滚动位置
//
// 为什么 sort/view 同时写 localStorage：
//   这两个是「长期偏好」，重启后也保留；query / scroll 只属于本次会话，
//   重启后 Spotlight 不会自动把你上次搜的词再搜一遍。
//
// 纯逻辑、无 React / DOM 依赖，node 可直接测；localStorage 只在有 window 时读写。
// ═════════════════════════════════════════════════════════════════

export const SEARCH_UI_DEFAULT_LIMIT = 72
const SORT_KEYS = new Set(['relevance', 'category', 'name'])

const safeStorage = () => {
  try { return typeof window !== 'undefined' ? window.localStorage : null } catch (_) { return null }
}

function readStored(key, fallback) {
  try {
    const storage = safeStorage()
    const value = storage ? storage.getItem(key) : null
    return value == null ? fallback : value
  } catch (_) { return fallback }
}

function initialSort() {
  const value = readStored('global_search_sort', 'relevance')
  return SORT_KEYS.has(value) ? value : 'relevance'
}

// 新默认：列表视图（Spotlight 的简洁列表观感）。用新 key 避免沿用旧版默认写入的 gallery。
function initialView() {
  return readStored('global_search_view2', 'list') === 'gallery' ? 'gallery' : 'list'
}

function clampLimit(value) {
  const n = Number(value)
  if (!Number.isFinite(n)) return SEARCH_UI_DEFAULT_LIMIT
  return Math.max(SEARCH_UI_DEFAULT_LIMIT, Math.min(720, Math.round(n)))
}

function clampScroll(value) {
  const n = Number(value)
  return Number.isFinite(n) && n > 0 ? Math.round(n) : 0
}

let state = {
  text: '',
  category: 'all',
  sort: initialSort(),
  view: initialView(),
  limit: SEARCH_UI_DEFAULT_LIMIT,
  scrollTop: 0,
}

/** 稳定快照（组件初始化时读一次；写入口只替换对象） */
export function getSearchUiState() {
  return state
}

/** 合并 UI 状态；只接受已知形状，坏值一律收敛回默认 */
export function patchSearchUiState(patch) {
  if (!patch || typeof patch !== 'object') return state
  const next = { ...state }
  if ('text' in patch) next.text = String(patch.text ?? '')
  if ('category' in patch) next.category = String(patch.category || 'all')
  if ('sort' in patch) next.sort = SORT_KEYS.has(patch.sort) ? patch.sort : 'relevance'
  if ('view' in patch) next.view = patch.view === 'gallery' ? 'gallery' : 'list'
  if ('limit' in patch) next.limit = clampLimit(patch.limit)
  if ('scrollTop' in patch) next.scrollTop = clampScroll(patch.scrollTop)
  state = next
  // 长期偏好写 localStorage（重启后仍记住视图/排序）
  try {
    const storage = safeStorage()
    if (storage) {
      if ('sort' in patch) storage.setItem('global_search_sort', state.sort)
      if ('view' in patch) storage.setItem('global_search_view2', state.view)
    }
  } catch (_) {}
  return state
}

/** 测试 / 用户主动清空搜索状态用 */
export function resetSearchUiState() {
  state = {
    text: '',
    category: 'all',
    sort: 'relevance',
    view: 'list',
    limit: SEARCH_UI_DEFAULT_LIMIT,
    scrollTop: 0,
  }
  return state
}
