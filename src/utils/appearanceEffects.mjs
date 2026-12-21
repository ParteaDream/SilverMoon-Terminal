// ═════════════════════════════════════════════════════════════════
// appearanceEffects.mjs — 角色板块「外观」效果的状态（纯逻辑，无 React）
//
// 这两项以前放在「设置 → 测试功能」里（localStorage 的 test_features），
// 现在转正成**用户配置**，和终端液态玻璃（terminalGlass）同一档：
//   · characterGlass  角色画廊卡的液态玻璃（默认开启，固定标准观感）
//   · cardOpen        卡片打开动画（默认开启 / 自然模式）
//
// 持久化在 user.json（键 appearanceEffects），localStorage 只做冷启动缓存：
// IPC 是异步的，如果只认 user.json，首帧会先按默认渲染再闪一下。
// 两份都有 updatedAt，新者胜（避免刚改完 500ms 内退出被旧值反超）。
// ═════════════════════════════════════════════════════════════════

export const APPEARANCE_STORAGE_KEY = 'appearance_effects'
export const APPEARANCE_CONFIG_KEY = 'appearanceEffects'
export const APPEARANCE_STATE_VERSION = 2
export const APPEARANCE_EVENT = 'appearance-effects-changed'

/** 角色卡液态玻璃：默认开启；只有开关与信息条 / 色散两个子项 */
export const DEFAULT_CHARACTER_GLASS = Object.freeze({
  enabled: true,
  bar: true,
  dispersion: true,
})

/** 卡片打开动画：默认开启；关闭时点击卡片直接进详情 */
export const DEFAULT_CARD_OPEN = Object.freeze({
  enabled: true,
  mode: 'natural',
})

export const CARD_OPEN_MODES = Object.freeze(['natural', 'launch'])

export const DEFAULT_APPEARANCE = Object.freeze({
  v: APPEARANCE_STATE_VERSION,
  glass: DEFAULT_CHARACTER_GLASS,
  cardOpen: DEFAULT_CARD_OPEN,
  updatedAt: 0,
})

export function normalizeCharacterGlass(raw) {
  const src = raw && typeof raw === 'object' ? raw : {}
  return {
    enabled: src.enabled !== false,
    bar: src.bar !== false,
    dispersion: src.dispersion !== false,
  }
}

export function normalizeCardOpen(raw) {
  const src = raw && typeof raw === 'object' ? raw : {}
  return {
    enabled: src.enabled === true,
    mode: CARD_OPEN_MODES.includes(src.mode) ? src.mode : DEFAULT_CARD_OPEN.mode,
  }
}

/** 任意来源（user.json / localStorage / 手改值）→ 固定形状 */
export function normalizeAppearance(raw) {
  const src = raw && typeof raw === 'object' ? raw : {}
  const updatedAt = Number.isFinite(Number(src.updatedAt)) ? Math.max(0, Number(src.updatedAt)) : 0
  const srcVersion = Number(src.v) || 1
  const cardOpen = normalizeCardOpen(src.cardOpen)
  // v1 的卡片打开动画默认是关；本次改为默认开后，旧状态统一迁移一次，
  // 否则已经存过 v1（哪怕只是改过液态玻璃）的安装会一直保持关。之后用户仍可关。
  if (srcVersion < APPEARANCE_STATE_VERSION) cardOpen.enabled = true
  return {
    v: APPEARANCE_STATE_VERSION,
    glass: normalizeCharacterGlass(src.glass ?? src.characterGlass),
    cardOpen,
    updatedAt,
  }
}

/** 两份状态是否等价（用于「没变就不广播」/ 快照引用稳定） */
export function sameAppearance(a, b) {
  if (!a || !b) return false
  return a.updatedAt === b.updatedAt
    && a.glass?.enabled === b.glass?.enabled
    && a.glass?.bar === b.glass?.bar
    && a.glass?.dispersion === b.glass?.dispersion
    && a.cardOpen?.enabled === b.cardOpen?.enabled
    && a.cardOpen?.mode === b.cardOpen?.mode
}

// ── 本机状态（模块级单例，供 useSyncExternalStore 使用）──────────────

function readLocal() {
  if (typeof window === 'undefined' || !window.localStorage) return null
  try {
    const raw = window.localStorage.getItem(APPEARANCE_STORAGE_KEY)
    if (!raw) return null
    return normalizeAppearance(JSON.parse(raw))
  } catch (_) {
    return null
  }
}

function writeLocal(state) {
  if (typeof window === 'undefined' || !window.localStorage) return
  try { window.localStorage.setItem(APPEARANCE_STORAGE_KEY, JSON.stringify(state)) } catch (_) {}
}

let state = readLocal() || normalizeAppearance(DEFAULT_APPEARANCE)
const listeners = new Set()

export function getAppearanceSnapshot() {
  return state
}

export function subscribeAppearance(listener) {
  if (typeof listener !== 'function') return () => {}
  listeners.add(listener)
  return () => listeners.delete(listener)
}

function emit() {
  for (const fn of listeners) {
    try { fn(state) } catch (_) {}
  }
}

let persistTimer = 0
function schedulePersist() {
  if (typeof window === 'undefined') return
  clearTimeout(persistTimer)
  persistTimer = setTimeout(() => {
    try {
      window.electronAPI?.setUserConfig?.(APPEARANCE_CONFIG_KEY, state)?.catch?.(() => {})
    } catch (_) {}
  }, 220)
}

function commit(next, { persist = true, broadcast = true } = {}) {
  const normalized = normalizeAppearance(next)
  if (sameAppearance(state, normalized)) return state
  state = normalized
  writeLocal(state)
  if (broadcast) {
    emit()
    try {
      window.dispatchEvent(new CustomEvent(APPEARANCE_EVENT, { detail: state }))
    } catch (_) {}
  }
  if (persist) schedulePersist()
  return state
}

/** 更新角色卡液态玻璃。传 partial：setCharacterGlass({ bar: false }) */
export function setCharacterGlass(patch, opts = {}) {
  const cur = state.glass
  const nextGlass = normalizeCharacterGlass({ ...cur, ...(patch || {}) })
  // 没变就返回原快照
  if (nextGlass.enabled === cur.enabled
    && nextGlass.bar === cur.bar && nextGlass.dispersion === cur.dispersion) return state
  return commit({ ...state, glass: nextGlass, updatedAt: Date.now() }, opts)
}

/** 更新卡片打开动画。传 partial：setCardOpen({ mode: 'launch' }) */
export function setCardOpen(patch, opts = {}) {
  const cur = state.cardOpen
  const nextCardOpen = normalizeCardOpen({ ...cur, ...(patch || {}) })
  if (nextCardOpen.enabled === cur.enabled && nextCardOpen.mode === cur.mode) return state
  return commit({ ...state, cardOpen: nextCardOpen, updatedAt: Date.now() }, opts)
}

/** 恢复两项的默认（液态玻璃开 / 打开动画关 / 自然模式） */
export function resetAppearance(opts = {}) {
  return commit({ ...DEFAULT_APPEARANCE, updatedAt: Date.now() }, opts)
}

let hydratePromise = null
export function hydrateAppearance() {
  if (hydratePromise) return hydratePromise
  hydratePromise = (async () => {
    const api = typeof window !== 'undefined' ? window.electronAPI : null
    if (!api?.getUserConfig) return state
    try {
      const res = await api.getUserConfig()
      const remoteRaw = res?.config?.[APPEARANCE_CONFIG_KEY]
      if (!remoteRaw) return state
      const remote = normalizeAppearance(remoteRaw)
      if (remote.updatedAt >= state.updatedAt) return commit(remote, { persist: false })
    } catch (_) { /* 非致命：按本机缓存显示 */ }
    return state
  })()
  return hydratePromise
}

/** 测试用：重置模块级单例 */
export function __resetAppearanceForTest(raw = null) {
  state = raw ? normalizeAppearance(raw) : normalizeAppearance(DEFAULT_APPEARANCE)
  listeners.clear()
  hydratePromise = null
  clearTimeout(persistTimer)
}
