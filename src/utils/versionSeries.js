/**
 * 游戏版本系列（x.0 → x.9）的解析、地区名与配色。
 *
 * 每个大版本对应一段「主舞台地区」，索引条、版本卡与右侧时间轴都按地区区分：
 *   1.x 蒙德 · 璃月   2.x 稻妻   3.x 须弥   4.x 枫丹   5.x 纳塔
 *   6.x 挪德卡莱（至冬的自治地区）   7.x 至冬本土
 *
 * 配色跟着地区走（蒙德青金渐变 → 稻妻紫 → 须弥绿 → 枫丹蓝 → 纳塔红 → 冰原冷色），
 * 与 components/WorldTree.jsx 的 EC 表 / Tailwind 元素色同源：页面里的系列胶囊、
 * 版本卡顶部细线和右侧版本时间轴共用这一份，避免三处各写一套。
 */

export const SERIES_TONE = {
  1: 'bg-gradient-to-r from-cyan-400 to-yellow-400', // 蒙德（风）+ 璃月（岩）
  2: 'bg-purple-400', // 稻妻
  3: 'bg-green-400',  // 须弥
  4: 'bg-blue-400',   // 枫丹
  5: 'bg-red-400',    // 纳塔
  6: 'bg-sky-300',    // 挪德卡莱
  7: 'bg-cyan-200',   // 至冬
}

/** 与 SERIES_TONE 对应的实色，给 inline gradient / radial 使用 */
export const SERIES_COLOR = {
  1: '#22d3ee',
  2: '#c084fc',
  3: '#4ade80',
  4: '#60a5fa',
  5: '#f87171',
  6: '#7dd3fc',
  7: '#a5f3fc',
}

/** 系列地区名（只用于胶囊文字 / title / aria，不占版面） */
export const SERIES_REGION = {
  1: '蒙德 · 璃月',
  2: '稻妻',
  3: '须弥',
  4: '枫丹',
  5: '纳塔',
  6: '挪德卡莱',
  7: '至冬',
}

/** 旧名保留：以前这里是元素名（风·岩 / 雷…），现在语义是地区 */
export const SERIES_LABEL = SERIES_REGION

export const toneOf = major => SERIES_TONE[major] || 'bg-surface-400'

export const colorOf = major => SERIES_COLOR[major] || '#94a3b8'

/** 该系列的主舞台地区名 */
export const regionOf = major => SERIES_REGION[major] || ''

/** 地区名（历史别名，调用方仍按「标签」使用） */
export const labelOf = regionOf

/** 版本卡顶部 2px 系列色条：1.x 从蒙德青过渡到璃月金，其余向透明收尾 */
export const accentOf = major => (
  major === 1
    ? 'linear-gradient(90deg, #22d3ee 0%, #facc15 48%, rgba(250, 204, 21, 0) 100%)'
    : `linear-gradient(90deg, ${colorOf(major)} 0%, ${colorOf(major)}66 38%, rgba(0, 0, 0, 0) 100%)`
)

export const majorOf = version => Number(String(version).split('.')[0]) || 0

export const minorOf = version => Number(String(version).split('.')[1] ?? 0) || 0

export const isSeriesStart = version => minorOf(version) === 0
