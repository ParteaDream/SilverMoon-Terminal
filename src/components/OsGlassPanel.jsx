import { Droplets, Sparkles, Waves } from 'lucide-react'
import { useOsGlass } from '../hooks/useOsGlass'
import { osGlassStyle, setOsGlass } from '../utils/osGlass.mjs'

// ═════════════════════════════════════════════════════════════════
// OsGlassPanel.jsx — 「自定义 → 液态玻璃」面板
//
// 结构：总开关 → 预览 → 通透性滑杆 → 有色玻璃开关。
// 预览不是静态图：它读的就是 osGlassStyle() 生成的那组 CSS 变量，
// 滑杆或有色玻璃一动，预览里的窗框 / 内容底 / Dock 三层同时变 —— 用户在点「应用」之前
// 就能判断当前通透度是不是自己想要的。
//
// 预设按钮会把总开关一起打开（用户点「通透」显然是想看效果，不是只想改一个
// 看不见的数字）。
// ═════════════════════════════════════════════════════════════════

const PRESETS = [
  { label: '毛玻璃', value: 12, desc: '雾面更重，背后几乎糊成一片' },
  { label: '标准', value: 58, desc: 'macOS 26 的默认观感' },
  { label: '通透', value: 90, desc: '几乎只留一层折射与高光' },
]

function modeLabel(t) {
  if (t <= 20) return '毛玻璃'
  if (t <= 45) return '半磨砂'
  if (t <= 70) return '标准液态'
  if (t <= 88) return '高通透'
  return '近乎全透'
}

function GlassPreview({ transparency, colored }) {
  const style = osGlassStyle({ transparency, colored })
  return (
    <div className="os-glass-preview" style={style} data-colored={colored ? '1' : '0'} aria-hidden="true">
      {/* 桌面壁纸：几个大的色斑，玻璃才有东西可折射 */}
      <div className="os-glass-preview-wall" />
      <div className="os-glass-preview-blob os-glass-preview-blob-a" />
      <div className="os-glass-preview-blob os-glass-preview-blob-b" />
      <div className="os-glass-preview-blob os-glass-preview-blob-c" />

      {/* 模拟一个小程序窗口：标题栏 + 左侧栏 + 内容卡片 */}
      <div className="os-glass-preview-window">
        <div className="os-glass-preview-titlebar">
          <span className="os-glass-preview-dot bg-red-400/90" />
          <span className="os-glass-preview-dot bg-amber-300/90" />
          <span className="os-glass-preview-dot bg-emerald-400/90" />
          <span className="os-glass-preview-title">小程序</span>
        </div>
        <div className="os-glass-preview-body">
          <div className="os-glass-preview-sidebar">
            <span /><span /><span /><span />
          </div>
          <div className="os-glass-preview-content">
            <div className="os-glass-preview-hero" />
            <div className="os-glass-preview-lines">
              <span /><span /><span />
            </div>
          </div>
        </div>
      </div>

      {/* Dock：与真实 Dock 共用同一组 alpha / blur 变量；图标也按真实桌面的
          「玻璃化 + 去色化」样式画成中性玻璃片，不再用彩色渐变 */}
      <div className="os-glass-preview-dock">
        {['a', 'b', 'c', 'd'].map(k => (
          <span key={k} className={`os-glass-preview-icon os-glass-preview-icon-${k}`} />
        ))}
      </div>
      <div className="os-glass-preview-caption">
        <Waves className="w-3 h-3" />
        通透性 {transparency}%{colored ? ' · 有色' : ''}
      </div>
    </div>
  )
}

export default function OsGlassPanel({
  title = '液态玻璃',
  description,
  showSyncHint = true,
  /** 只渲染内容体：设置页的折叠分组自己提供标题与开关 */
  embedded = false,
}) {
  const glass = useOsGlass()
  const enabled = glass.enabled
  const transparency = glass.transparency
  const desc = description ?? (
    <>
      参考 macOS 26 的液态玻璃：磨砂 + 内缘高光 + 镜面反光 + 边缘色散。
      开启后作用于<strong className="text-surface-300 font-medium">终端桌面、Dock 栏与所有小程序窗口</strong>，
      桌面 / Dock / 资源库的软件图标默认玻璃化；有色玻璃开启时玻璃面叠回主题色，带 App 颜色的图标恢复半透明原色，没有配色的工具保持中性。
    </>
  )

  return (
    <div className="space-y-5">
      {!embedded && (
        <div className="flex items-start justify-between gap-4">
          <div className="min-w-0">
            <h3 className="text-sm font-semibold text-white flex items-center gap-2">
              <Droplets className="w-4 h-4 text-sky-300" />
              {title}
            </h3>
            <p className="text-xs text-surface-500 mt-1 leading-relaxed">
              {desc}
            </p>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={enabled}
            aria-label="开启液态玻璃"
            onClick={() => setOsGlass({ enabled: !enabled })}
            className={`relative shrink-0 w-11 h-6 rounded-full transition-colors duration-200 hover:brightness-110 ${enabled ? 'bg-primary-500' : 'bg-surface-700'}`}
          >
            <span
              className={`absolute top-0.5 left-0.5 w-5 h-5 rounded-full bg-white shadow transition-transform duration-200 ${enabled ? 'translate-x-5' : ''}`}
            />
          </button>
        </div>
      )}

      <GlassPreview transparency={transparency} colored={glass.colored} />

      <div className={`space-y-3 transition-opacity ${enabled ? '' : 'opacity-60'}`}>
        <div className="flex items-baseline justify-between gap-3">
          <label htmlFor="os-glass-transparency" className="text-xs font-medium text-surface-200">
            通透性
          </label>
          <span className="text-[11px] text-surface-400 tabular-nums">
            {modeLabel(transparency)} · {transparency}%
          </span>
        </div>
        <input
          id="os-glass-transparency"
          type="range"
          min="0"
          max="100"
          step="1"
          value={transparency}
          aria-label="液态玻璃通透性"
          onChange={(e) => setOsGlass({ transparency: Number(e.target.value) })}
          className="os-glass-range w-full"
        />
        <div className="flex items-center justify-between text-[10px] text-surface-500">
          <span>毛玻璃 · 雾面厚重</span>
          <span>液态透明 · 折射清晰</span>
        </div>
        <p className="text-[10px] leading-relaxed text-surface-600">
          拉满时玻璃几乎全透、背景颜色与轮廓直接透出来；拉低时磨砂变厚，接近毛玻璃。
          Dock 与窗口标题栏比内容区更通透一档，正文区域会保留更多底色以保证可读性。
        </p>
      </div>

      <div className={`flex items-start justify-between gap-4 rounded-xl border border-white/5 bg-white/[0.03] p-3 transition-opacity ${enabled ? '' : 'opacity-60'}`}>
        <div className="min-w-0">
          <p className="text-xs font-medium text-surface-200">有色玻璃 <span className="text-surface-500 font-normal">（默认开启）</span></p>
          <p className="text-[11px] text-surface-500 mt-1 leading-relaxed">
            窗框 / 标题栏 / Dock / 浮层面板叠很淡的主题色，小程序内容区保持透明；只有本来有 App 颜色的图标会恢复渐变（约 22% 可见度）；
            关掉恢复中性玻璃。
          </p>
        </div>
        <button
          type="button"
          role="switch"
          aria-checked={glass.colored}
          aria-label="开启有色玻璃"
          onClick={() => setOsGlass({ colored: !glass.colored, ...(glass.colored ? {} : { enabled: true }) })}
          className={`relative shrink-0 w-11 h-6 rounded-full transition-colors duration-200 hover:brightness-110 ${glass.colored ? 'bg-primary-500' : 'bg-surface-700'}`}
        >
          <span className={`absolute top-0.5 left-0.5 w-5 h-5 rounded-full bg-white shadow transition-transform duration-200 ${glass.colored ? 'translate-x-5' : ''}`} />
        </button>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <span className="text-[10px] text-surface-500 mr-1">快速预设</span>
        {PRESETS.map(p => (
          <button
            key={p.value}
            type="button"
            aria-pressed={transparency === p.value}
            onClick={() => setOsGlass({ enabled: true, transparency: p.value })}
            title={p.desc}
            className={`px-3 py-1.5 rounded-lg text-[11px] border transition-colors ${
              transparency === p.value
                ? 'bg-primary-500/15 border-primary-400/40 text-primary-200'
                : 'bg-white/5 border-white/10 text-surface-400 hover:bg-white/10 hover:text-surface-200'
            }`}
          >
            {p.label}
          </button>
        ))}
        <span className="flex-1" />
        <button
          type="button"
          onClick={() => setOsGlass({ enabled: true })}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[11px] text-surface-300 bg-white/5 border border-white/10 hover:bg-white/10 transition-colors"
        >
          <Sparkles className="w-3 h-3" />
          {enabled ? '已应用' : '开启并应用'}
        </button>
      </div>

      {showSyncHint && (
        <p className="flex items-start gap-1.5 text-[10px] leading-relaxed text-surface-500">
          <Sparkles className="w-3 h-3 mt-0.5 shrink-0" />
          {embedded
            ? '与终端 → 自定义 → 液态玻璃共用同一份状态：任意一边修改，另一边立即同步。'
            : '这个开关与「设置 → 外观 → 液态玻璃 → 终端液态玻璃」共用同一份状态：任意一边修改，另一边立即同步。'}
        </p>
      )}
    </div>
  )
}
