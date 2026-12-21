import { Play } from 'lucide-react'
import { useAppearanceEffects } from '../hooks/useAppearanceEffects'
import { setCardOpen } from '../utils/appearanceEffects.mjs'

// ═════════════════════════════════════════════════════════════════
// CardOpenPanel.jsx — 设置 → 外观 → 卡片打开动画
//
// 从「测试功能」转正：默认开启；默认自然模式（放大详情页克隆）。
// 开屏动画模式保留为可选项（元素色底 + 128px 头像 logo + 角色名 / 称号）。
// ═════════════════════════════════════════════════════════════════

const MODES = [
  { value: 'natural', label: '自然模式', hint: '放大的是详情页自己的克隆，铺满即 1:1 接手' },
  { value: 'launch', label: '开屏动画模式', hint: '元素色底 + 128px 头像 logo + 角色名 / 称号' },
]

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

export default function CardOpenPanel() {
  const { cardOpen } = useAppearanceEffects()
  return (
    <div className="bg-surface-900/60 border border-surface-800 rounded-xl p-5 space-y-4">
      <div className="flex items-start justify-between gap-4">
        <div className="min-w-0">
          <h3 className="text-sm font-medium flex items-center gap-2">
            <Play className="w-5 h-5 text-primary-400" />
            卡片打开动画
          </h3>
          <p className="text-xs text-surface-400 mt-1 leading-relaxed">
            点击角色画廊卡片时，从卡片那一格放大到详情页；默认开启，关闭时直接进入详情。
          </p>
        </div>
        <Switch
          checked={cardOpen.enabled}
          label="开启卡片打开动画"
          onChange={v => setCardOpen({ enabled: v })}
        />
      </div>

      <div className={`space-y-2 transition-opacity ${cardOpen.enabled ? '' : 'opacity-55'}`}>
        <p className="text-xs font-medium text-surface-200">动画模式</p>
        <div className="flex flex-col gap-2">
          {MODES.map(m => (
            <button
              key={m.value}
              type="button"
              aria-pressed={cardOpen.mode === m.value}
              onClick={() => setCardOpen({ mode: m.value })}
              className={`text-left px-3 py-2 rounded-lg border transition-colors
                ${cardOpen.mode === m.value
                  ? 'bg-primary-500/15 border-primary-400/40 text-primary-200'
                  : 'bg-surface-800/40 border-surface-700 text-surface-400 hover:text-surface-200 hover:border-surface-500'}`}
            >
              <span className="text-xs font-medium">{m.label}</span>
              <span className="block text-[10px] mt-0.5 opacity-75">{m.hint}</span>
            </button>
          ))}
        </div>
      </div>

      <p className="text-[10px] leading-relaxed text-surface-600">
        默认开启；默认使用自然模式。两种模式都支持点击浮层跳过动画。
      </p>
    </div>
  )
}
