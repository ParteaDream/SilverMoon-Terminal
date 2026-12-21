// ═════════════════════════════════════════════════════════════════
// LiquidGlass.jsx — 角色卡液态玻璃的渲染底座（设置 → 外观 → 液态玻璃）
//
// 固定标准观感，不再提供通透性 / 强度调节：
//   · 卡片背景是半透明元素色底 + 白霜 + 内缘高光 / 色散 + 霜面颗粒 + 信息条玻璃；
//   · 卡片的 backdrop-filter 已删除（背景光晕 / 边缘折射都删了，背后是统一的
//     页面底色，模糊它没有视觉收益；这也顺带干掉了 126 张卡各一层滤镜的开销）；
//   · 指针高光 / 信息条压住立绘 / 光晕流动一并删除。
// 设置页预览与真实卡片共用 src/index.css 里的 .lg-* 固定变量。
// ═════════════════════════════════════════════════════════════════

/** 卡片要挂的 data 属性：色散描边开关（信息条开关挂在信息条自己身上） */
export function liquidGlassAttrs(options = {}) {
  return {
    'data-lg-card': '',
    'data-lg-disp': options.dispersion === false ? 'off' : 'on',
  }
}

/**
 * 设置页里的效果预览：用同一套 .lg-* 样式画一张缩小的角色卡。
 * @param {{ options?: { bar?: boolean, dispersion?: boolean } }} props
 */
export function LiquidGlassPreview({ options = {} }) {
  const barOn = options.bar !== false
  return (
    <div className="lg-grid relative h-60 rounded-xl overflow-hidden border border-surface-700 bg-surface-950">
      <div className="relative h-full flex items-center justify-center p-4">
        <div
          className="lg-card w-[120px] rounded-xl overflow-hidden border border-[color:rgba(255,255,255,0.18)]"
          {...liquidGlassAttrs(options)}
        >
          <div className="relative aspect-[3/4] overflow-hidden">
            <div className="absolute inset-0 lg-art-base" style={{ '--tc-art-rgb': '239 68 68' }} />
            <span className="lg-grain" aria-hidden="true" />
            <div className="absolute left-1/2 bottom-0 -translate-x-1/2 w-16 h-24 rounded-t-full"
              style={{ background: 'linear-gradient(180deg, rgba(255,240,214,0.95), rgba(190,150,120,0.9))' }} />
            <div className="absolute top-0 left-0 right-0 h-[2px]" style={{ background: 'rgba(239,68,68,0.6)' }} />
          </div>
          <div className="relative h-px">
            <div className="absolute inset-0 bg-gradient-to-r from-transparent via-accent-gold/60 to-transparent" />
            <span className="absolute left-1/2 bottom-[-3px] w-1.5 h-1.5 -translate-x-1/2 rotate-45 bg-accent-gold/70" />
          </div>
          <div
            className={`relative p-2 ${barOn ? 'lg-bar' : 'bg-surface-800'}`}
            {...(barOn ? { 'data-lg-bar': 'on', style: { '--lg-bar-color': '82 22 22' } } : {})}
          >
            <p className="text-[10px] font-semibold text-white truncate">预览角色</p>
            <p className="text-[9px] text-white/60 truncate">液态玻璃 · 标准</p>
          </div>
        </div>
      </div>
    </div>
  )
}

export default LiquidGlassPreview
