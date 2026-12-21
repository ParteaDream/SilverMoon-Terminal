import { RotateCcw, Sparkles, Waves } from 'lucide-react'
import { useUiGlass } from '../hooks/useUiGlass'
import { resetUiGlass, setUiGlass, uiGlassStyle } from '../utils/uiGlass.mjs'

// ═════════════════════════════════════════════════════════════════
// UiGlassPanel.jsx —「界面液态玻璃」的内容体
//
// 只负责预览 / 通透性 / 预设 / 三个子开关 / 脚注。
// 外壳、标题、总开关与折叠由 LiquidGlassSettings 统一提供：
// 设置页里三套玻璃收在同一张卡里，避免三个重复的卡片头把外观页撑长。
// ═════════════════════════════════════════════════════════════════

const PRESETS = [
  { label: '毛玻璃', value: 12, desc: '雾面更重，卡片接近原来的实色' },
  { label: '标准', value: 58, desc: 'macOS 26 的默认观感' },
  { label: '通透', value: 90, desc: '几乎只留一层反光与内缘亮线' },
]

function modeLabel(t) {
  if (t <= 20) return '毛玻璃'
  if (t <= 45) return '半磨砂'
  if (t <= 70) return '标准液态'
  if (t <= 88) return '高通透'
  return '近乎全透'
}

function Switch({ checked, onChange, label }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      onClick={() => onChange(!checked)}
      className={`relative shrink-0 w-11 h-6 rounded-full transition-colors duration-200 hover:brightness-110
        ${checked ? 'bg-primary-500' : 'bg-surface-700'}`}
    >
      <span className={`absolute top-0.5 left-0.5 w-5 h-5 rounded-full bg-white shadow transition-transform duration-200
        ${checked ? 'translate-x-5' : ''}`} />
    </button>
  )
}

function ToggleRow({ label, hint, checked, onChange, ariaLabel }) {
  return (
    <div className="flex items-center gap-3 py-1.5">
      <div className="flex-1 min-w-0">
        <p className="text-xs text-surface-200">{label}</p>
        {hint && <p className="text-[11px] text-surface-500 mt-0.5 leading-relaxed">{hint}</p>}
      </div>
      <Switch checked={checked} onChange={onChange} label={ariaLabel || label} />
    </div>
  )
}

function GlassPreview({ options }) {
  return (
    <div
      className="uig-preview"
      style={uiGlassStyle(options)}
      data-colored={options.colored ? 'on' : 'off'}
      data-grain={options.grain ? 'on' : 'off'}
      data-disp={options.dispersion ? 'on' : 'off'}
      aria-hidden="true"
    >
      <div className="uig-preview-wall" />
      <div className="uig-preview-app">
        <div className="uig-preview-sidebar">
          <span /><span /><span /><span />
        </div>
        <div className="uig-preview-main">
          <div className="uig-preview-input" />
          <div className="uig-preview-cards">
            <span className="uig-preview-card" />
            <span className="uig-preview-card" />
          </div>
        </div>
      </div>
      <div className="uig-preview-dialog" />
      <div className="uig-preview-caption">
        <Waves className="w-3 h-3" />
        界面玻璃 · 通透性 {options.transparency}%{options.colored ? ' · 有色' : ''}
      </div>
    </div>
  )
}

export default function UiGlassPanel() {
  const glass = useUiGlass()
  const enabled = glass.enabled
  const transparency = glass.transparency

  return (
    <div className="space-y-4">
      <div className={enabled ? '' : 'opacity-55 transition-opacity'}>
        <GlassPreview options={glass} />
      </div>

      <div className={`space-y-3 transition-opacity ${enabled ? '' : 'opacity-60'}`}>
        <div className="flex items-baseline justify-between gap-3">
          <label htmlFor="ui-glass-transparency" className="text-xs font-medium text-surface-200">
            通透性
          </label>
          <span className="text-[11px] text-surface-400 tabular-nums">
            {modeLabel(transparency)} · {transparency}%
          </span>
        </div>
        <input
          id="ui-glass-transparency"
          type="range"
          min="0"
          max="100"
          step="1"
          value={transparency}
          aria-label="界面液态玻璃通透性"
          onChange={(e) => setUiGlass({ transparency: Number(e.target.value) })}
          className="os-glass-range w-full"
        />
        <div className="flex items-center justify-between text-[10px] text-surface-500">
          <span>毛玻璃 · 雾面厚重</span>
          <span>液态透明 · 背景透出</span>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <span className="text-[10px] text-surface-500 mr-1">快速预设</span>
        {PRESETS.map(p => (
          <button
            key={p.value}
            type="button"
            aria-pressed={transparency === p.value}
            onClick={() => setUiGlass({ enabled: true, transparency: p.value })}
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
          onClick={() => resetUiGlass()}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[11px] text-surface-300 bg-white/5 border border-white/10 hover:bg-white/10 transition-colors"
        >
          <RotateCcw className="w-3 h-3" />
          恢复默认
        </button>
      </div>

      <div className={`pt-1 border-t border-surface-800 divide-y divide-surface-800/70 ${enabled ? '' : 'opacity-55'}`}>
        <ToggleRow
          label="有色玻璃"
          ariaLabel="开启界面有色玻璃"
          hint="玻璃面叠一层很淡的主题色；关掉后玻璃与整屏极光一起变成中性灰"
          checked={glass.colored}
          onChange={v => setUiGlass({ colored: v })}
        />
        <ToggleRow
          label="霜面颗粒"
          ariaLabel="开启界面霜面颗粒"
          hint="玻璃面上一层极淡的噪点，让半透明底不像是「一层纯色滤镜」"
          checked={glass.grain}
          onChange={v => setUiGlass({ grain: v })}
        />
        <ToggleRow
          label="色散描边"
          ariaLabel="开启界面色散描边"
          hint="玻璃边缘一圈极淡的主题色分光（亮面 + 暖面），跟着主题走，不会和配色打架"
          checked={glass.dispersion}
          onChange={v => setUiGlass({ dispersion: v })}
        />
      </div>

      <p className="flex items-start gap-1.5 text-[10px] leading-relaxed text-surface-600">
        <Sparkles className="w-3 h-3 mt-0.5 shrink-0" />
        只作用于界面本身；终端桌面 / Dock / 小程序窗口由「终端液态玻璃」控制，
        角色画廊卡由「角色卡液态玻璃」控制。三者互不覆盖，可同时开启。
      </p>
    </div>
  )
}
