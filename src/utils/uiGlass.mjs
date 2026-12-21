// ═════════════════════════════════════════════════════════════════
// uiGlass.mjs — 全局界面级「液态玻璃」的主题状态（纯逻辑，无 React）
//
// 这是第三套玻璃，和另外两套分工明确：
//   · 角色卡液态玻璃（appearanceEffects.glass）——画廊卡的卡片装饰；
//   · 终端液态玻璃（osGlass）——终端桌面 / Dock / 小程序窗口；
//   · **界面液态玻璃（这里）**——除终端桌面外的整个软件：侧栏、页面卡片、
//     表格、输入框、右键菜单、弹窗、设置面板、页面指南……
//
// 三套都在「设置 → 外观 → 液态玻璃」里开关；终端 → 自定义 → 液态玻璃
// 直接复用 osGlass，所以两边永远是同一个开关、同一份状态。
//
// ── 为什么界面玻璃不记录「强度 / 色散 / 颗粒」以外的参数 ──────────
// 通透性够用了：0 = 厚磨砂（接近原来的实色面板），100 = 几乎全透。
// 色散描边 / 霜面颗粒是观感开关，不影响布局，也不增加滤镜数量。
//
// ── 性能口径（重要）───────────────────────────────────────────────
// 页面里可能有上百张卡片。这里**只给侧栏 / 详情栏 / 弹窗 / 菜单这类
// 「少量、大面」的元素挂 backdrop-filter**；卡片玻璃由
// 「半透明底 + 斜向高光 + 内缘亮线 + 噪点」合成，不开滤镜。
// 变量只在这里算一次，滑杆拖动时 CSS 不需要改任何一条规则。
//
// 持久化在 user.json（键 uiGlass），localStorage 只做冷启动缓存：
// IPC 异步 + 主进程 500ms 合并写入，只认 user.json 会先渲染一帧「无玻璃」
// 再闪成玻璃。两边都带 updatedAt，新者胜。
// ═════════════════════════════════════════════════════════════════

export const UI_GLASS_STORAGE_KEY = 'ui_glass'
/** user.json 里的键名（用户配置，随数据库文件夹走） */
export const UI_GLASS_CONFIG_KEY = 'uiGlass'
export const UI_GLASS_STATE_VERSION = 1
export const UI_GLASS_EVENT = 'ui-glass-changed'

/** 默认口径：开启；通透性 58（与终端玻璃同一档观感）；有色 / 颗粒 / 色散全开 */
export const DEFAULT_UI_GLASS = Object.freeze({
  v: UI_GLASS_STATE_VERSION,
  enabled: true,
  transparency: 58,
  colored: true,
  grain: true,
  dispersion: true,
  updatedAt: 0,
})

const clamp = (n, lo, hi) => (n < lo ? lo : n > hi ? hi : n)
const bool = (v, fallback = true) => (v === undefined ? fallback : v === true)

/**
 * 把任意来源（user.json / localStorage / 手改值）收敛成固定形状。
 * 坏数据只影响自己那一项，不会让整个界面变成全透或没有底。
 */
export function normalizeUiGlass(raw) {
  const src = raw && typeof raw === 'object' ? raw : {}
  const t = Number(src.transparency)
  const transparency = Number.isFinite(t) ? clamp(Math.round(t), 0, 100) : DEFAULT_UI_GLASS.transparency
  const updatedAt = Number.isFinite(Number(src.updatedAt)) ? Math.max(0, Number(src.updatedAt)) : 0
  return {
    v: UI_GLASS_STATE_VERSION,
    enabled: bool(src.enabled),
    transparency,
    colored: bool(src.colored),
    grain: bool(src.grain),
    dispersion: bool(src.dispersion),
    updatedAt,
  }
}

/** 两份状态是否等价（没变就不广播，保持 React 快照引用稳定） */
export function sameUiGlass(a, b) {
  return !!a && !!b &&
    a.enabled === b.enabled &&
    a.transparency === b.transparency &&
    a.colored === b.colored &&
    a.grain === b.grain &&
    a.dispersion === b.dispersion &&
    a.updatedAt === b.updatedAt
}

/**
 * 通透性 → CSS 变量。
 *
 * 和 osGlassTokens 一样全部写成 n 的一次函数：滑杆线性，方向统一为
 * 「数值越高越透明」。alpha 是**玻璃面底色**，不是最终不透明度；页面
 * 底下永远有一层深色环境光，所以 alpha 低到 0.4 仍然可读。
 */
export function uiGlassTokens(config) {
  const cfg = normalizeUiGlass(config)
  const n = cfg.transparency / 100
  const round = (v, digits = 3) => Number(v.toFixed(digits))
  const px = (v) => `${round(v, 1)}px`
  return {
    // 原始通透度（0=磨砂，1=液态）
    '--ui-glass-t': String(round(n)),
    // 侧栏 / 顶栏这类大面积窗口 chrome
    '--ui-glass-chrome-alpha': String(round(0.84 - 0.54 * n)),
    // 设置卡片 / 页面面板 / 表格容器
    '--ui-glass-panel-alpha': String(round(0.90 - 0.56 * n)),
    // 列表项 / 小卡片 / 工具条
    '--ui-glass-card-alpha': String(round(0.88 - 0.54 * n)),
    // 输入框：始终比卡片实一档，正文输入要清楚
    '--ui-glass-input-alpha': String(round(0.97 - 0.32 * n)),
    // 详情栏正文底：比窗框实，长文本可读
    '--ui-glass-content-alpha': String(round(0.94 - 0.36 * n)),
    // 真实模糊半径（只挂在少量 chrome 上）
    '--ui-glass-blur': px(26 - 14 * n),
    '--ui-glass-blur-chrome': px(32 - 18 * n),
    // 饱和度：液态档把背景颜色顶出来
    '--ui-glass-sat': String(round(1.12 + 0.55 * n)),
    // 内缘高光 / 斜向反光
    '--ui-glass-rim': String(round(0.20 + 0.30 * n)),
    '--ui-glass-spec': String(round(0.14 + 0.32 * n)),
    // 描边与投影
    '--ui-glass-border': String(round(0.08 + 0.10 * n)),
    '--ui-glass-shadow': String(round(0.22 + 0.16 * n)),
    // 整屏环境光的浓度：越通透，背后的颜色越该透出来
    '--ui-glass-ambient-opacity': String(round(0.86 + 0.08 * n)),
    // 有色玻璃：主题色叠层 alpha；0 = 中性玻璃
    '--ui-glass-tint': String(round(cfg.colored ? 0.14 : 0)),
    // 色散描边的强度（0 / 1，CSS 用它拼两条 inset 反光）
    '--ui-glass-disp': String(cfg.dispersion ? 1 : 0),
  }
}

/** 预览 / 文档用：返回内联 style 对象（含全部变量） */
export function uiGlassStyle(config) {
  return uiGlassTokens(config)
}

// ── 本机状态（模块级单例，供 useSyncExternalStore 使用）──────────────

function readLocal() {
  if (typeof window === 'undefined' || !window.localStorage) return null
  try {
    const raw = window.localStorage.getItem(UI_GLASS_STORAGE_KEY)
    if (!raw) return null
    return normalizeUiGlass(JSON.parse(raw))
  } catch (_) {
    return null
  }
}

function writeLocal(state) {
  if (typeof window === 'undefined' || !window.localStorage) return
  try { window.localStorage.setItem(UI_GLASS_STORAGE_KEY, JSON.stringify(state)) } catch (_) {}
}

let state = readLocal() || normalizeUiGlass(DEFAULT_UI_GLASS)
const listeners = new Set()

// 模块加载即先按本机缓存写一次 <html>，避免冷启动第一帧还是「无玻璃」再闪。
// user.json 的权威值稍后由 hydrateUiGlass() 覆盖。
if (typeof document !== 'undefined') applyUiGlassToDocument(state)

/** 稳定快照：只有状态真的变了才换对象 */
export function getUiGlassSnapshot() {
  return state
}

export function subscribeUiGlass(listener) {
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
  // 主进程还有 500ms 合并写入；这里再防手抖，拖滑杆时不连续发 IPC
  persistTimer = setTimeout(() => {
    try {
      window.electronAPI?.setUserConfig?.(UI_GLASS_CONFIG_KEY, state)?.catch?.(() => {})
    } catch (_) {}
  }, 220)
}

function commit(next, { persist = true, broadcast = true } = {}) {
  const normalized = normalizeUiGlass(next)
  if (sameUiGlass(state, normalized)) return state
  state = normalized
  writeLocal(state)
  if (broadcast) {
    emit()
    try {
      window.dispatchEvent(new CustomEvent(UI_GLASS_EVENT, { detail: state }))
    } catch (_) {}
  }
  if (persist) schedulePersist()
  return state
}

/**
 * 更新配置。传 partial 即可：setUiGlass({ transparency: 80 })。
 * persist=false 用于从 user.json 回灌。
 */
export function setUiGlass(patch, opts = {}) {
  const base = state || DEFAULT_UI_GLASS
  const next = { ...base, ...(patch || {}) }
  const normalized = normalizeUiGlass(next)
  if (normalized.enabled === base.enabled
    && normalized.transparency === base.transparency
    && normalized.colored === base.colored
    && normalized.grain === base.grain
    && normalized.dispersion === base.dispersion) {
    return state
  }
  if (patch && !('updatedAt' in patch)) normalized.updatedAt = Date.now()
  return commit(normalized, opts)
}

/** 恢复默认（开启 + 58 + 有色 / 颗粒 / 色散） */
export function resetUiGlass(opts = {}) {
  return setUiGlass({ ...DEFAULT_UI_GLASS, updatedAt: Date.now() }, opts)
}

/** 把主题写到 <html> 上：data 属性给 CSS 选择器，变量给具体样式 */
export function applyUiGlassToDocument(config = state) {
  if (typeof document === 'undefined' || !document.documentElement) return
  const root = document.documentElement
  const next = normalizeUiGlass({ v: UI_GLASS_STATE_VERSION, ...config })
  root.setAttribute('data-ui-glass', next.enabled ? 'on' : 'off')
  root.setAttribute('data-ui-glass-colored', next.colored ? 'on' : 'off')
  root.setAttribute('data-ui-glass-grain', next.grain ? 'on' : 'off')
  root.setAttribute('data-ui-glass-disp', next.dispersion ? 'on' : 'off')
  const tokens = uiGlassTokens(next)
  for (const key of Object.keys(tokens)) root.style.setProperty(key, tokens[key])
}

let hydratePromise = null
/**
 * 启动时把 user.json 里的配置合并进来。
 * 只读一次；localStorage 里 updatedAt 更新时以本机缓存为准。
 */
export function hydrateUiGlass() {
  if (hydratePromise) return hydratePromise
  hydratePromise = (async () => {
    const api = typeof window !== 'undefined' ? window.electronAPI : null
    if (!api?.getUserConfig) return state
    try {
      const res = await api.getUserConfig()
      const remoteRaw = res?.config?.[UI_GLASS_CONFIG_KEY]
      if (!remoteRaw) return state
      const remote = normalizeUiGlass(remoteRaw)
      if (remote.updatedAt >= state.updatedAt) {
        return commit(remote, { persist: false })
      }
    } catch (_) { /* 非致命：按本机缓存显示 */ }
    return state
  })()
  return hydratePromise
}

/** 测试用：清掉模块级单例，模拟冷启动 */
export function __resetUiGlassForTest(raw = null) {
  state = normalizeUiGlass(raw || { ...DEFAULT_UI_GLASS, updatedAt: 0 })
  listeners.clear()
  hydratePromise = null
  clearTimeout(persistTimer)
}
