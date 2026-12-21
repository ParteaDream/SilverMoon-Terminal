import { Sparkles } from 'lucide-react'
import { useAppearanceEffects } from '../hooks/useAppearanceEffects'
import { setCharacterGlass } from '../utils/appearanceEffects.mjs'
import { LiquidGlassPreview } from './LiquidGlass'

// ═════════════════════════════════════════════════════════════════
// CharacterGlassPanel.jsx —「角色卡液态玻璃」的内容体
//
// 外壳、标题、总开关与折叠由 LiquidGlassSettings 统一提供。
// 固定标准观感，不提供通透性 / 强度调节；保留信息条玻璃 / 色散两个开关。
// ═════════════════════════════════════════════════════════════════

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

function ToggleRow({ label, hint, checked, onChange }) {
  return (
    <div className="flex items-center gap-3 py-1.5">
      <div className="flex-1 min-w-0">
        <p className="text-xs text-surface-200">{label}</p>
        {hint && <p className="text-[11px] text-surface-500 mt-0.5 leading-relaxed">{hint}</p>}
      </div>
      <Switch checked={checked} onChange={onChange} label={label} />
    </div>
  )
}

export default function CharacterGlassPanel() {
  const { glass } = useAppearanceEffects()
  return (
    <div className="space-y-4">
      <div className={glass.enabled ? '' : 'opacity-55 transition-opacity'}>
        <LiquidGlassPreview options={glass} />
      </div>

      <div className={`pt-1 border-t border-surface-800 divide-y divide-surface-800/70 ${glass.enabled ? '' : 'opacity-55'}`}>
        <ToggleRow
          label="信息条玻璃"
          hint="底部信息条改成半透明玻璃（顶缘高光 + 元素色半透明块），文字对比度口径不变"
          checked={glass.bar}
          onChange={v => setCharacterGlass({ bar: v })}
        />
        <ToggleRow
          label="色散描边"
          hint="边缘一圈极淡的青 / 品红分光，玻璃的厚度感"
          checked={glass.dispersion}
          onChange={v => setCharacterGlass({ dispersion: v })}
        />
      </div>

      <p className="flex items-start gap-1.5 text-[10px] leading-relaxed text-surface-600">
        <Sparkles className="w-3 h-3 mt-0.5 shrink-0" />
        默认开启。固定标准观感，不再有通透性 / 强度调节；也不再使用背景光晕 / 边缘折射 /
        指针高光 / 信息条压住立绘 / 光晕流动。卡片本身不挂 backdrop-filter，开销更低。
      </p>
    </div>
  )
}
