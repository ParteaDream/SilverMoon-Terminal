// ═════════════════════════════════════════════════════════════════
// osGlass.mjs — 终端操作系统级「液态玻璃」的主题状态（纯逻辑，无 React）
//
// 与「设置 → 外观」里的角色卡液态玻璃（appearanceEffects）不是同一件事：
//   · 角色卡液态玻璃只叠在角色板块的画廊卡上，属于**卡片装饰**，存 user.json；
//   · 这里管的是**整台终端**的外观：桌面、Dock、所有小程序窗口，属于用户配置，
//     存 user.json（key: terminalGlass），换台机器也应该跟着走。
// 两者可以同时开，互不干扰。
//
// 有色玻璃（colored）：窗框 / Dock / 面板 / 内容区叠一层主题色（半透明），
// App 图标恢复各自的彩色渐变（约 38% 可见度）；关掉仍是现在的中性玻璃。
//
// ── 通透性口径（用户要求）─────────────────────────────────────────
//   transparency = 100 → 最「液态」：玻璃面几乎透明、只留一层很薄的折射与高光；
//   transparency = 0   → 最「毛玻璃」：磨砂更重、白雾更厚、背后的东西糊成一片。
// 所以数值越高 = 越通透，不是越高越模糊。所有派生值都只在 osGlassTokens() 里算，
// CSS 只消费变量，滑杆拖动时不需要改任何一条样式规则。
//
// ── 为什么要有 localStorage 缓存 ────────────────────────────────
// 真正的持久化在 user.json，但 IPC 是异步的（且主进程写入还有 500ms 合并延迟）。
// 如果界面只认 user.json，冷启动会先按「关」渲染一帧再闪成「开」。
// 因此这里把最后一份状态同时写 localStorage，启动先用缓存出画面，再拿 user.json
// 里更新的那份覆盖 —— updatedAt 新者胜，避免刚改完就退出（500ms 内）被旧值反超。
// ═════════════════════════════════════════════════════════════════

export const OS_GLASS_STORAGE_KEY = 'os_glass'
/** user.json 里的键名（用户配置，随数据库文件夹走，不写基准库） */
export const OS_GLASS_CONFIG_KEY = 'terminalGlass'
export const OS_GLASS_STATE_VERSION = 3
export const OS_GLASS_EVENT = 'os-glass-changed'

/** 默认口径：开启；通透性 58；有色玻璃开启 */
export const DEFAULT_OS_GLASS = Object.freeze({
  v: OS_GLASS_STATE_VERSION,
  enabled: true,
  transparency: 58,
  colored: true,
  updatedAt: 0,
})

const clamp = (n, lo, hi) => (n < lo ? lo : n > hi ? hi : n)

/**
 * 把任意来源（user.json / localStorage / 手改的值）收敛成固定形状。
 * 越界 / 非数字一律掰回默认，避免一个坏值让整台终端变成全透明或全雾面。
 */
export function normalizeOsGlass(raw) {
  const src = raw && typeof raw === 'object' ? raw : {}
  const t = Number(src.transparency)
  const transparency = Number.isFinite(t) ? clamp(Math.round(t), 0, 100) : DEFAULT_OS_GLASS.transparency
  const updatedAt = Number.isFinite(Number(src.updatedAt)) ? Math.max(0, Number(src.updatedAt)) : 0
  const srcVersion = Number(src.v) || 1
  // v1 的终端液态玻璃默认是关；v2 起默认开。v2 的状态严格遵循用户开关。
  const enabled = srcVersion < 2 ? true : src.enabled === true
  // 有色玻璃 v3 起默认开；v1 / v2 的旧状态统一迁移一次，之后仍可手动关。
  const colored = srcVersion < 3
    ? true
    : (src.colored === undefined ? DEFAULT_OS_GLASS.colored : src.colored === true)
  return {
    v: OS_GLASS_STATE_VERSION,
    enabled,
    transparency,
    colored,
    updatedAt,
  }
}

/** 两份状态是否等价（用于「没变就不广播」，保持 React 快照引用稳定） */
export function sameOsGlass(a, b) {
  return !!a && !!b &&
    a.enabled === b.enabled &&
    a.transparency === b.transparency &&
    a.colored === b.colored &&
    a.updatedAt === b.updatedAt
}

/**
 * 通透性 → CSS 变量。
 *
 * 映射刻意都写成「n 的一次函数」，这样滑杆是线性手感；各档之间的相对关系见注释。
 * @param {{transparency?: number, enabled?: boolean}} config
 * @returns {Record<string, string>} 可直接写进 element.style 的键值
 */
export function osGlassTokens(config) {
  const cfg = normalizeOsGlass(config)
  const n = cfg.transparency / 100
  const round = (v, digits = 3) => Number(v.toFixed(digits))
  const px = (v) => `${round(v, 1)}px`
  return {
    // 原始通透度（0=毛玻璃，1=液态），个别地方要按它插值
    '--os-glass-t': String(round(n)),
    // 玻璃面底色 alpha：毛玻璃 0.78 → 液态 0.16
    '--os-glass-alpha': String(round(0.78 - 0.62 * n)),
    // Dock 更通透一点（macOS 的 Dock 比窗口薄）
    '--os-glass-dock-alpha': String(round(0.68 - 0.50 * n)),
    // 浮层面板（资源库 / 右键菜单）介于两者之间
    '--os-glass-panel-alpha': String(round(0.76 - 0.52 * n)),
    // 小程序内容底：比窗框实一点，保证正文可读
    '--os-glass-app-alpha': String(round(0.86 - 0.58 * n)),
    // 小程序内部卡片/输入框：保持较高不透明度，只在液态档轻轻透出背景
    '--os-glass-surface-alpha': String(round(0.92 - 0.22 * n)),
    // 磨砂半径：毛玻璃 30px → 液态 10px（液态不是不磨，只是磨得薄）
    '--os-glass-blur': px(30 - 20 * n),
    '--os-glass-blur-dock': px(36 - 24 * n),
    // 饱和度：液态档把背景颜色顶出来（macOS 的观感来源之一）
    '--os-glass-sat': String(round(1.15 + 0.55 * n)),
    // 内缘高光 / 指针掠过时的高光
    '--os-glass-rim': String(round(0.18 + 0.28 * n)),
    '--os-glass-spec': String(round(0.12 + 0.28 * n)),
    // 描边与投影
    '--os-glass-border': String(round(0.10 + 0.14 * n)),
    '--os-glass-shadow': String(round(0.25 + 0.15 * n)),
    // 桌面壁纸压暗层：越通透越要把桌面底色压住，否则浅色壁纸会把白字吃掉
    '--os-glass-veil': String(round(0.20 - 0.08 * n)),
    // 有色玻璃：主题色叠层的 alpha；0 = 当前中性玻璃
    '--os-glass-tint': String(round(cfg.colored ? 0.14 : 0)),
  }
}

/** 预览 / 文档用：返回内联 style 对象（含全部变量） */
export function osGlassStyle(config) {
  return osGlassTokens(config)
}

// ── 本机状态（模块级单例，供 useSyncExternalStore 使用）──────────────

function readLocal() {
  if (typeof window === 'undefined' || !window.localStorage) return null
  try {
    const raw = window.localStorage.getItem(OS_GLASS_STORAGE_KEY)
    if (!raw) return null
    return normalizeOsGlass(JSON.parse(raw))
  } catch (_) {
    return null
  }
}

function writeLocal(state) {
  if (typeof window === 'undefined' || !window.localStorage) return
  try { window.localStorage.setItem(OS_GLASS_STORAGE_KEY, JSON.stringify(state)) } catch (_) {}
}

let state = readLocal() || { ...DEFAULT_OS_GLASS }
const listeners = new Set()

// 模块加载即先按本机缓存写一次 <html>，避免冷启动第一帧还是「未开玻璃」再闪成玻璃。
// user.json 的权威值稍后由 hydrateOsGlass() 覆盖；这里只是把首帧对齐缓存。
if (typeof document !== 'undefined') applyOsGlassToDocument(state)

/** 稳定快照：只有状态真的变了才换对象（useSyncExternalStore 用 Object.is 比对） */
export function getOsGlassSnapshot() {
  return state
}

export function subscribeOsGlass(listener) {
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
  // 主进程本身还有 500ms 合并写入；这里再防手抖，避免拖滑杆时连续发 IPC
  persistTimer = setTimeout(() => {
    try {
      // IPC 返回 Promise；用户配置写入失败不该冒泡成未处理 rejection
      window.electronAPI?.setUserConfig?.(OS_GLASS_CONFIG_KEY, state)?.catch?.(() => {})
    } catch (_) {}
  }, 220)
}

function commit(next, { persist = true, broadcast = true } = {}) {
  const normalized = normalizeOsGlass(next)
  if (sameOsGlass(state, normalized)) return state
  state = normalized
  writeLocal(state)
  if (broadcast) {
    emit()
    try {
      window.dispatchEvent(new CustomEvent(OS_GLASS_EVENT, { detail: state }))
    } catch (_) {}
  }
  if (persist) schedulePersist()
  return state
}

/**
 * 更新配置。传 partial 即可：setOsGlass({ transparency: 80 })。
 * @param {object} patch
 * @param {{persist?: boolean, broadcast?: boolean}} opts persist=false 用于从 user.json 回灌
 */
export function setOsGlass(patch, opts = {}) {
  const base = state || DEFAULT_OS_GLASS
  const next = { ...base, ...(patch || {}) }
  // 只改了「同一个值」时不要制造一次状态变更：否则每次挂载 / 点「已应用」都会
  // 换快照对象，useSyncExternalStore 会把所有读侧组件重新渲染一遍。
  const normalized = normalizeOsGlass(next)
  if (normalized.enabled === base.enabled && normalized.transparency === base.transparency
    && normalized.colored === base.colored) {
    return state
  }
  if (patch && !('updatedAt' in patch)) normalized.updatedAt = Date.now()
  return commit(normalized, opts)
}

/** 恢复默认（开启 + 58） */
export function resetOsGlass(opts = {}) {
  return setOsGlass({ ...DEFAULT_OS_GLASS, updatedAt: Date.now() }, opts)
}

/** 把主题写到 <html> 上：data 属性给 CSS 选择器，变量给具体样式 */
export function applyOsGlassToDocument(config = state) {
  if (typeof document === 'undefined' || !document.documentElement) return
  const root = document.documentElement
  // 显式 apply 的是调用方已经决定的状态：补上当前版本，避免 v1 迁移把 "关" 又拉回开。
  const next = normalizeOsGlass({ v: OS_GLASS_STATE_VERSION, ...config })
  root.setAttribute('data-os-glass', next.enabled ? 'on' : 'off')
  root.setAttribute('data-os-glass-colored', next.colored ? 'on' : 'off')
  const tokens = osGlassTokens(next)
  for (const key of Object.keys(tokens)) root.style.setProperty(key, tokens[key])
}

let hydratePromise = null
/**
 * 启动时把 user.json 里的配置合并进来。
 * 只读一次；localStorage 里 updatedAt 更新时以本机缓存为准（见文件头说明）。
 */
export function hydrateOsGlass() {
  if (hydratePromise) return hydratePromise
  hydratePromise = (async () => {
    // 浏览器模式 / 无 electronAPI：用缓存即可
    const api = typeof window !== 'undefined' ? window.electronAPI : null
    if (!api?.getUserConfig) return state
    try {
      const res = await api.getUserConfig()
      const remoteRaw = res?.config?.[OS_GLASS_CONFIG_KEY]
      if (!remoteRaw) return state
      const remote = normalizeOsGlass(remoteRaw)
      // user.json 里没有时间戳（老数据）→ 当作 0；本机缓存较新时不要被旧值覆盖
      if (remote.updatedAt >= state.updatedAt) {
        return commit(remote, { persist: false })
      }
    } catch (_) { /* 非致命：按本机缓存显示 */ }
    return state
  })()
  return hydratePromise
}

/** 测试用：清掉模块级单例，模拟冷启动 */
export function __resetOsGlassForTest(raw = null) {
  state = normalizeOsGlass(raw || { ...DEFAULT_OS_GLASS, updatedAt: 0 })
  listeners.clear()
  hydratePromise = null
  clearTimeout(persistTimer)
}
