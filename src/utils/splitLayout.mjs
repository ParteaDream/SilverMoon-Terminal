// ═════════════════════════════════════════════════════════════════
// splitLayout.mjs — 「左侧列表 + 右侧详情栏」两栏布局的宽度解算
//
// 纯函数，不依赖 React，便于 node 侧回归测试（scripts/test-split-layout.mjs）。
//
// 要解决的问题：
//   · 详情栏宽度写死（w-[420px] / w-[50vw]）在不同窗口尺寸下或过窄或过宽
//   · 窗口变小时不知道让谁先让位
//   · 用户手动拖过之后，窗口再变化时不能把宽度丢掉、也不能把列表挤没
//
// 解算顺序：
//   1. 容器宽度拿不到（首帧）→ 先给最小宽度，避免闪一个错误宽度
//   2. 容器放不下「详情最小宽 + 列表最小宽」→ 退化成覆盖式（详情浮在列表上）
//   3. 并排模式：详情宽 = clamp(手动宽 或 容器宽×比例, 最小宽, 容器宽−列表最小宽)
//      —— 步进 3 里的上限保证列表永远拿得到 listMin
//
// 「手动宽」为 0 表示自动模式（按比例），拖拽后写入像素值；
// 无论哪种模式都要过同一套 clamp，所以窗口缩小不会出现列表被吃掉的情况。
// ═════════════════════════════════════════════════════════════════

/** 详情栏占容器宽度的比例（自动模式） */
export const DETAIL_RATIO = 0.4
/** 详情栏最小宽度：低于这个宽度，正文（表格/卡片网格）会开始横向溢出 */
export const DETAIL_MIN_W = 380
/** 详情栏最大宽度：再宽就是浪费，列表反而不好用 */
export const DETAIL_MAX_W = 780
/** 列表至少保留的宽度：搜索框 + 工具按钮一行的最小可用宽度 */
export const LIST_MIN_W = 360

function clamp(value, lo, hi) {
  return Math.min(Math.max(value, lo), hi)
}

/**
 * 解算详情栏宽度与呈现方式。
 *
 * @param {object} opts
 * @param {number} opts.container 两栏容器的可用宽度（px）
 * @param {number} [opts.manual]  用户拖拽得到的宽度（px），0/缺省 = 自动
 * @param {number} [opts.ratio]   自动模式下的占比
 * @param {number} [opts.min]     详情栏最小宽度
 * @param {number} [opts.max]     详情栏最大宽度
 * @param {number} [opts.listMin] 列表最小宽度
 * @returns {{ width:number, maxWidth:number, overlay:boolean, auto:boolean }}
 *   width    详情栏最终宽度（px）
 *   maxWidth 当前容器下允许的最大宽度（拖拽上限，供 UI 提示/键盘调节使用）
 *   overlay  是否退化为覆盖式（容器太窄，放不下并排两栏）
 *   auto     是否处于自动宽度模式（用户没有手动拖过）
 */
export function resolveSplitLayout({
  container = 0,
  manual = 0,
  ratio = DETAIL_RATIO,
  min = DETAIL_MIN_W,
  max = DETAIL_MAX_W,
  listMin = LIST_MIN_W,
} = {}) {
  const c = Math.max(0, Math.round(Number(container) || 0))
  const m = Number(manual) > 0 ? Number(manual) : 0
  const auto = m === 0

  // 首帧还没测到宽度：给最小宽度即可，测到之后立刻会被重算
  if (c <= 0) return { width: min, maxWidth: max, overlay: false, auto }

  // 并排放不下「详情最小 + 列表最小」→ 详情改成浮层，不再挤压列表
  const overlay = c < min + listMin

  // 覆盖模式详情可以铺满容器；并排模式必须给列表留下 listMin
  const cap = overlay ? Math.min(max, c) : Math.min(max, c - listMin)
  const maxWidth = Math.max(1, Math.round(cap))
  // 容器比 min 还窄时，最小宽度也要跟着降，否则会横向溢出
  const lo = Math.min(min, maxWidth)
  const width = Math.round(clamp(m > 0 ? m : c * ratio, lo, maxWidth))

  return { width, maxWidth, overlay, auto }
}

/**
 * 拖拽/键盘调节时把候选宽度收进合法区间。
 * 单独抽出来是因为拖拽过程里要反复调用，且必须与 resolveSplitLayout 用同一套边界。
 */
export function clampDetailWidth(candidate, { container = 0, min = DETAIL_MIN_W, max = DETAIL_MAX_W, listMin = LIST_MIN_W } = {}) {
  const c = Math.max(0, Math.round(Number(container) || 0))
  if (c <= 0) return Math.max(min, Math.round(Number(candidate) || 0))
  const overlay = c < min + listMin
  const cap = overlay ? Math.min(max, c) : Math.min(max, c - listMin)
  const maxWidth = Math.max(1, Math.round(cap))
  const lo = Math.min(min, maxWidth)
  return Math.round(clamp(Number(candidate) || 0, lo, maxWidth))
}
