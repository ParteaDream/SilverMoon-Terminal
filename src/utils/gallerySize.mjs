// ═════════════════════════════════════════════════════════════════
// gallerySize.mjs — 画廊卡片「显示大小」的两层取值（纯逻辑，无 React / DOM）
//
// 画廊里的卡片是流式铺满格子的（`grid-template-columns: repeat(N, minmax(0,1fr))`），
// 所以「卡片多大」归根到底是「每格至少多宽」——也就是 columnsForWidth 的 `min`。
// 但 `min` 有两个来源，不该混在一起：
//
//   ① 默认值（每板块一个最小格宽，px）
//      —— 存在**基准库**的 settings 表（key: gallery_card_size），随基准库导出/分享，
//         由开发者工具栏调整。它属于「这份数据该怎么显示」的一部分，换台机器也在。
//   ② 用户缩放（0.5×~2.5×）
//      —— 界面上随时可调，只记在本机 localStorage，不动基准库；
//         默认值改了之后，用户那档缩放依然按同一比例生效。
//
// 两者相乘得到实际最小格宽：effectiveMin(base, scale) = clamp(round(base × scale))。
// 另外 `max`（列数上限）与 `minCols`（列数下限）必须跟着**反向**缩放，否则调大调小
// 会在宽窗格上失效：columnsForWidth 返回 clamp(floor((w+gap)/(min+gap)), minCols, max)，
// 窗格够宽时先被 `max` 顶住、够窄时先被 `minCols` 顶住，只动 `min` 等于什么都没动。
// 例：站点 max=4、minCols=1，窗格 1248px 以上时每格 ~490px，此时把 min 从 300 调到 600
// 列数仍是 4 —— 只有把 max 一起降到 2，卡片才真的变大。
// ═════════════════════════════════════════════════════════════════

/** 画廊板块（与 Sidebar / 页面 storageKey 同名，顺序 = 开发者工具栏里的展示顺序） */
export const GALLERY_SECTIONS = [
  'characters', 'weapons', 'artifacts', 'materials', 'foods', 'books', 'websites',
]

export const GALLERY_SECTION_LABELS = {
  characters: '角色',
  weapons: '武器',
  artifacts: '圣遗物',
  materials: '背包',
  foods: '食物',
  books: '书籍',
  websites: '站点',
}

/**
 * 内置默认最小格宽（px）—— 与各页面此前的硬编码值一一对应，
 * 基准库 settings 里没有对应键（老基准库）时用它兜底。
 */
export const BUILTIN_GALLERY_SIZES = {
  characters: 150,
  weapons: 150,
  artifacts: 150,
  materials: 96,
  foods: 150,
  books: 150,
  websites: 300,
}

/**
 * 卡片「占位高度」参考值（px，缩放 1× 时）—— 与各页面卡片上的
 * `containIntrinsicSize: 'auto Npx'` 一致。缩放后由页面写进 `--gallery-card-h`，
 * 卡片读这个变量：content-visibility 的占位高度若与真实高度差太多，滚动条会跳。
 */
export const GALLERY_CARD_HEIGHTS = {
  characters: 250,
  weapons: 250,
  artifacts: 200,
  materials: 90,
  foods: 140,
  books: 140,
  websites: 260,
}

/** 最小格宽的允许区间（px）——低于 48 图标就糊成一团，高于 600 一屏放不下两张 */
export const SIZE_MIN = 48
export const SIZE_MAX = 600

/** 用户缩放区间与步长 */
export const SCALE_MIN = 0.5
export const SCALE_MAX = 2.5
export const SCALE_STEP = 0.05   // 滑块
export const WHEEL_STEP = 0.1    // Ctrl+滚轮每格

/** 面板上的快捷档位 */
export const SCALE_PRESETS = [
  { value: 0.75, label: '小' },
  { value: 1, label: '标准' },
  { value: 1.25, label: '大' },
  { value: 1.5, label: '特大' },
]

/** 基准库 settings 里的键名（值为 JSON：{ 板块: 最小格宽 px }） */
export const SIZES_SETTING_KEY = 'gallery_card_size'
/** 本机 localStorage 的键名（值为 JSON：{ 板块: 缩放倍数 }） */
export const SCALE_STORAGE_KEY = 'gallery_card_scale'

export function clampSize(v) {
  const n = Number(v)
  if (!Number.isFinite(n)) return SIZE_MIN
  return Math.min(SIZE_MAX, Math.max(SIZE_MIN, Math.round(n)))
}

export function clampScale(v) {
  const n = Number(v)
  if (!Number.isFinite(n)) return 1
  // 避免 0.1+0.2 之类的浮点毛刺（显示成 110.00000000000001%）
  return Math.min(SCALE_MAX, Math.max(SCALE_MIN, Math.round(n * 100) / 100))
}

/** 1.25 → '125%' */
export function formatScale(scale) {
  return `${Math.round(clampScale(scale) * 100)}%`
}

/**
 * normalizeSizes(raw) — 把基准库里的值归一成「七个板块齐全、都在区间内」的表
 *
 * raw 允许是 JSON 字符串（settings 表里存的就是字符串）、对象、null/undefined（老基准库）。
 * 缺的键用内置默认补，多的键丢掉，非法的值 clamp —— 上层永远拿到一张完整的表。
 */
export function normalizeSizes(raw) {
  let obj = raw
  if (typeof raw === 'string') {
    try { obj = JSON.parse(raw) } catch { obj = null }
  }
  const out = {}
  for (const section of GALLERY_SECTIONS) {
    const v = obj && typeof obj === 'object' ? obj[section] : undefined
    const n = Number(v)
    out[section] = Number.isFinite(n) && n > 0
      ? clampSize(n)
      : BUILTIN_GALLERY_SIZES[section]
  }
  return out
}

/** 只保留与内置默认不同的项（写进基准库时干净些；没差异就返回空对象） */
export function sizesDelta(sizes) {
  const normalized = normalizeSizes(sizes)
  const out = {}
  for (const section of GALLERY_SECTIONS) {
    if (normalized[section] !== BUILTIN_GALLERY_SIZES[section]) out[section] = normalized[section]
  }
  return out
}

// ── 本机缩放：localStorage（读写都容错，隐私模式下不该让页面崩） ──

export function readScales() {
  try {
    const raw = localStorage.getItem(SCALE_STORAGE_KEY)
    if (!raw) return {}
    const obj = JSON.parse(raw)
    if (!obj || typeof obj !== 'object') return {}
    const out = {}
    for (const section of GALLERY_SECTIONS) {
      if (obj[section] == null) continue
      const v = Number(obj[section])
      if (Number.isFinite(v) && v > 0) out[section] = clampScale(v)
    }
    return out
  } catch (_) { return {} }
}

export function readScale(section) {
  return readScales()[section] ?? 1
}

export function writeScale(section, scale) {
  try {
    const all = readScales()
    const v = clampScale(scale)
    if (Math.abs(v - 1) < 1e-6) delete all[section]
    else all[section] = v
    if (Object.keys(all).length === 0) localStorage.removeItem(SCALE_STORAGE_KEY)
    else localStorage.setItem(SCALE_STORAGE_KEY, JSON.stringify(all))
  } catch (_) { /* 无 localStorage 时只是不记住，不影响本次会话 */ }
}

// ── 组合：默认值 × 缩放 ──

/** 实际最小格宽（px） */
export function effectiveMin(base, scale) {
  const b = Number(base) > 0 ? Number(base) : 150
  return clampSize(b * clampScale(scale))
}

/** 卡片占位高度（px）—— 供 --gallery-card-h 用 */
export function effectiveCardHeight(section, scale) {
  const h = GALLERY_CARD_HEIGHTS[section] || 140
  return Math.max(40, Math.round(h * clampScale(scale)))
}

/**
 * scaleGridOpts(opts, scale) — 把缩放摊到整份网格参数上
 *
 * min 正比放大；max / minCols 是「列数」口径，必须反比缩放，
 * 否则宽窗格被 max 顶住、窄窗格被 minCols 顶住，用户拖了滑块却看不到变化。
 * 返回新对象（调用方可能同时把它交给 useListColumns 与 gridCols）。
 */
export function scaleGridOpts(opts, scale) {
  const s = clampScale(scale)
  const { min, gap = 8, max = 10, minCols = 2, ...rest } = opts || {}
  if (Math.abs(s - 1) < 1e-6) {
    return { ...rest, min, gap, max, minCols }
  }
  const nextMin = effectiveMin(min, s)
  const nextMinCols = Math.max(1, Math.round(minCols / s))
  const nextMax = Math.max(1, Math.round(max / s))
  return {
    ...rest,
    min: nextMin,
    gap,
    // 两端夹一下，保证 minCols ≤ max（columnsForWidth 里 max 先取 min、再取 max）
    max: Math.max(nextMinCols, nextMax),
    minCols: Math.min(nextMinCols, nextMax),
  }
}

/**
 * imageHint(baseHint, scale) — 图片解码尺寸提示随卡片放大
 *
 * 各卡片原本按「卡片约 150~300px 宽」给了固定提示（256 / 300 / 512），
 * 放大到 2× 以上时后端已把图缩到提示尺寸，再拉大就是糊的。
 * 只放大不缩小（缩小方向留余量即可，还能避免来回改尺寸把图片缓存洗掉），
 * 并按 step 量化，让 128/192/256… 这些档位复用同一份缓存。
 */
export function imageHint(baseHint, scale, step = 64) {
  const base = Number(baseHint) > 0 ? Number(baseHint) : 256
  const want = base * Math.max(1, clampScale(scale))
  return Math.min(2048, Math.max(base, Math.ceil(want / step) * step))
}
