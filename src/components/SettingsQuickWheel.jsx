// ═════════════════════════════════════════════════════════════════
// SettingsQuickWheel.jsx — 悬停侧栏「设置」时展开的快捷轮盘
//
// 结构沿用之前的 portal + 锚点 + 玻璃圆盘动作按钮；视觉换成原神「时钟 / 星盘」素材：
//   UI_Img_Horoscope04  轮盘（透明底的齿轮/星盘外圈）
//   UI_Img_Horoscope06  两个快捷按钮的环形边框
//   UI_Clock_TimeMask    做轮盘上的柔和光弧
//   UI_Clock_Circle      轮盘背后的白色光晕
//
// 为什么用 portal：侧栏 nav 是 overflow-y-auto，轮盘必须溢出到右侧内容区。
// 关闭时由 Sidebar 在动画结束后卸掉整个 portal，避免旋转/模糊特效残留在合成层。
// ═════════════════════════════════════════════════════════════════
import { useEffect } from 'react'
import { createPortal } from 'react-dom'
import { CircleHelp, Keyboard } from 'lucide-react'

export const WHEEL_ITEMS = [
  { id: 'help', label: '帮助', icon: CircleHelp, action: 'help', hint: '当前页面的操作指南' },
  { id: 'shortcuts', label: '快捷键', icon: Keyboard, action: 'shortcuts', hint: '快捷键速查（F1）' },
]

const CLOCK = './Img/Clock/'
const PRELOAD = [
  `${CLOCK}UI_Img_Horoscope04.png`,
  `${CLOCK}UI_Img_Horoscope06.png`,
  `${CLOCK}UI_Clock_Circle.png`,
  `${CLOCK}UI_Clock_TimeMask.png`,
]

/** 预热轮盘素材：portal 第一次挂载时再开始下载会出现「转场都完了图才出来」的跳变 */
const PRELOADED = []
export function preloadWheelAssets() {
  if (typeof Image === 'undefined') return
  for (const src of PRELOAD) {
    const img = new Image()
    img.decoding = 'async'
    img.src = src
    PRELOADED.push(img)
    if (typeof img.decode === 'function') img.decode().catch(() => {})
  }
}
const RADIUS = 102
const START_DEG = -55
const END_DEG = 55

export default function SettingsQuickWheel({
  anchor,
  open,
  onMouseEnter,
  onMouseLeave,
  onAction,
  onClose,
}) {
  useEffect(() => {
    if (!open) return undefined
    const onKey = (e) => {
      if (e.key !== 'Escape') return
      e.preventDefault()
      e.stopPropagation()
      onClose?.()
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [open, onClose])

  if (!anchor) return null
  const count = WHEEL_ITEMS.length
  const angles = count === 1
    ? [0]
    : WHEEL_ITEMS.map((_, i) => START_DEG + ((END_DEG - START_DEG) * i) / (count - 1))

  return createPortal(
    <div
      className={`settings-wheel-root settings-clock ${open ? 'is-open' : ''}`}
      style={{ left: anchor.x, top: anchor.y }}
      role="menu"
      aria-label="设置快捷轮盘"
      onMouseEnter={onMouseEnter}
      onMouseLeave={onMouseLeave}
      onFocus={onMouseEnter}
      onBlur={onMouseLeave}
    >
      {/* 环境光 + 星盘外圈 + 白色光晕；中心留给设置按钮本身，不盖任何填充层 */}
      <div className="settings-clock-aura" aria-hidden="true" />
      <div
        className="settings-clock-wheel"
        aria-hidden="true"
        style={{ backgroundImage: `url('${CLOCK}UI_Img_Horoscope04.png')` }}
      />
      <div
        className="settings-clock-glow"
        aria-hidden="true"
        style={{ backgroundImage: `url('${CLOCK}UI_Clock_Circle.png')` }}
      />
      <div
        className="settings-clock-ring"
        aria-hidden="true"
        style={{
          WebkitMaskImage: `url('${CLOCK}UI_Clock_TimeMask.png')`,
          maskImage: `url('${CLOCK}UI_Clock_TimeMask.png')`,
          WebkitMaskSize: '100% 100%',
          maskSize: '100% 100%',
        }}
      >
        <div className="settings-clock-ring-spin" />
      </div>

      {WHEEL_ITEMS.map((item, i) => {
        const Icon = item.icon
        const rad = (angles[i] * Math.PI) / 180
        const x = Math.cos(rad) * RADIUS
        const y = Math.sin(rad) * RADIUS
        return (
          <div
            key={item.id}
            className="settings-wheel-slot"
            style={{
              transform: open ? `translate(${x}px, ${y}px)` : 'translate(0px, 0px)',
              transitionDelay: open ? `${i * 42}ms` : `${(count - 1 - i) * 26}ms`,
            }}
          >
            <button
              type="button"
              role="menuitem"
              tabIndex={open ? 0 : -1}
              aria-label={`${item.label}：${item.hint}`}
              title={item.hint}
              data-help-target={item.id === 'help' ? 'help-wheel' : undefined}
              className="settings-wheel-action"
              onClick={() => onAction?.(item.action)}
            >
              <span
                className="settings-wheel-disc"
                style={{ backgroundImage: `url('${CLOCK}UI_Img_Horoscope06.png')` }}
              >
                <span className="settings-wheel-disc-core">
                  <Icon className="settings-wheel-icon w-5 h-5" aria-hidden="true" />
                </span>
              </span>
              <span className="settings-wheel-label">{item.label}</span>
            </button>
          </div>
        )
      })}
    </div>,
    document.body,
  )
}
