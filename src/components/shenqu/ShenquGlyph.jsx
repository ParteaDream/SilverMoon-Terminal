// 神区话鉴的图标：暖墨 / 香槟金背景 + 文字「夯」
// app.color / 终端注册表 / 存档库头部 / 空榜提示共用，避免同一处改漏。
export const SHENQU_APP_COLOR = 'from-[#3a2b1e] via-[#1a1c22] to-[#0a0e13]'
export const SHENQU_APP_ICON_CLASS = 'text-[#f3dfb3] drop-shadow-md text-[20px]'

export default function ShenquGlyph({ className = '' }) {
  return (
    <span
      className={`inline-flex items-center justify-center font-black leading-none select-none ${className}`}
      aria-hidden="true"
    >
      夯
    </span>
  )
}
