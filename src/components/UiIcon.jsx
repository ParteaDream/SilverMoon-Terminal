// ═════════════════════════════════════════════════════════════════
// UiIcon —— 新版 UI 图标（public/UI/*.png）的统一入口
// ─────────────────────────────────────────────────────────────────
// 这些 PNG 都是「纯白图形 + 透明通道」，直接当 <img> 用会恒为白色，
// 丢掉侧栏原有的选中 / 悬停配色。因此这里统一走 CSS mask：
//   mask-image 取图形轮廓，background: currentColor 上色，
//   text-* 类照常生效，颜色行为与之前的 lucide 图标完全一致。
//
// scale 用来补偿画布留白：图标被裁切成 bbox 时图形满幅（scale=1），
// 但 UI_ZhanDian 是 256×256 画布、图形只占 193×193，按原样会明显偏小。
// scale 走 transform，只放大渲染、不改变布局盒子。
//
// 资源路径沿用 public 静态资源的既有写法（见 utils/rarity.js 的
// './background/xstar.webp'）：'./UI/xxx.png' 相对 index.html，
// dev（vite root）与生产（loadFile dist/index.html）都成立。
// ═════════════════════════════════════════════════════════════════

/** name → 图标定义。name 与路由/语义对齐，方便 Changelog 专栏直接映射。 */
export const UI_ICONS = {
  // ── 侧栏板块 ──
  characters: { file: 'UI_JueSe.png' },
  weapons: { file: 'UI_WuQi.png' },
  artifacts: { file: 'UI_ShengYiWu.png' },
  inventory: { file: 'UI_BeiBao.png' },       // 背包（原「材料」板块）
  foods: { file: 'UI_ShiWu.png' },
  books: { file: 'UI_ShuJi.png' },
  quests: { file: 'UI_RenWu.png' },   // 旅记（任务档案）
  wishes: { file: 'UI_QiYuan.png' },
  challenges: { file: 'UI_TiaoZhan_Swords.png' },
  enemies: { file: 'UI_TiaoZhan.png' },
  data: { file: 'UI_JiaoCheng.png' },
  websites: { file: 'UI_ZhanDian.png', scale: 1.326 },
  settings: { file: 'UI_SheZhi.png' },
  terminal: { file: 'UI_ZhongDuan.png' },
  changelog: { file: 'UI_Changelog.png' },
  outfit: { file: 'UI_ZhuangBan.png' },      // 角色衣装（Changelog 专栏）

  // ── 希穆兰卡 · 商城 ──
  shop: { file: 'UI_ShangCheng.png' },
  exchangePrimogem: { file: 'UI_YuanShiDuiHuan.png', scale: 1.068 },
  exchangeStarglitter: { file: 'UI_XingHuiDuiHuan.png' },
  genesis: { file: 'UI_ChuangShiJieJing.png' },
}

const MASK_BASE = './UI/'

/**
 * 新版 UI 图标。
 * @param {object} props
 * @param {string} props.name  UI_ICONS 的键
 * @param {number} [props.size=16] 边长（正方形盒子，图形按 contain 居中）
 * @param {string} [props.className] 追加类名（用 text-* 控制颜色）
 */
export function UiIcon({ name, size = 16, className = '', style, ...rest }) {
  const def = UI_ICONS[name]
  if (!def) return null
  const url = `url("${MASK_BASE}${def.file}")`
  return (
    <span
      aria-hidden="true"
      className={`inline-block shrink-0 bg-current ${className}`}
      style={{
        width: size,
        height: size,
        WebkitMaskImage: url,
        maskImage: url,
        WebkitMaskRepeat: 'no-repeat',
        maskRepeat: 'no-repeat',
        WebkitMaskPosition: 'center',
        maskPosition: 'center',
        WebkitMaskSize: 'contain',
        maskSize: 'contain',
        transform: def.scale && def.scale !== 1 ? `scale(${def.scale})` : undefined,
        ...style,
      }}
      {...rest}
    />
  )
}

export default UiIcon
