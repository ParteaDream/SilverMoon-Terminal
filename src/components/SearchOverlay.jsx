import { useState } from 'react'
import GlobalSearch from './GlobalSearch'
import useOverlay from '../hooks/useOverlay'

/**
 * SearchOverlay.jsx — 全局搜索的 Spotlight 外壳
 *
 * 与普通小程序不同，搜索没有标题栏、没有红绿灯、不拖拽/缩放：
 *   · 全屏半透明遮罩 + 居中偏上的无边框面板；
 *   · 点击遮罩空白处关闭（面板内 mousedown 不冒泡到遮罩）；
 *   · useOverlay 负责初始聚焦搜索框、Tab 圈闭、弹层栈与关闭后焦点还原；
 *      Esc 交给 GlobalSearch 自己处理（先清空、再关闭），所以 escCloses=false。
 *
 * 搜索窗口在 App 的 GlobalWindows 里被单独分流，不再走 TerminalWindow，
 * 因此不会有标题栏；关闭仍然走 TerminalContext.closeApp('search')。
 */
export default function SearchOverlay({ onClose }) {
  // 鼠标点击后进入 pointer 模式：搜索面板内所有 focus 框/阴影都不画；
  // 键盘 keyup 退出（不在 window 上挂 keydown，避免绕开项目的快捷键/审计约定），
  // 键盘 focus-visible 仍然保留。解决「点一下出现浏览器框框」。
  // 初始即 pointer 模式：点击左上角图标/ Dock 唤出时 autofocus 了输入框，
  // 但不该给一个「正在输入」的 focus 框；第一次键盘 keyup 后恢复键盘样式。
  const [pointerMode, setPointerMode] = useState(true)

  const ov = useOverlay({
    open: true,
    onClose,
    label: '全局搜索',
    initialFocus: 'input[aria-label="全局搜索"]',
    escCloses: false,
    dialog: true,
    trap: true,
  })

  return (
    <div
      ref={ov.overlayRef}
      {...ov.overlayProps}
      data-overlay
      data-search-backdrop
      className="fixed inset-0 z-[10000] flex items-start justify-center pt-[12vh]
        bg-black/35 backdrop-blur-[3px] animate-fade-in"
      onMouseDown={onClose}
    >
      <div
        data-search-panel
        data-search-pointer={pointerMode ? '1' : '0'}
        onPointerDownCapture={() => setPointerMode(true)}
        onKeyUpCapture={() => setPointerMode(false)}
        className="os-glass-panel w-[min(820px,calc(100vw-2rem))] max-h-[min(560px,78vh)]
          flex flex-col overflow-hidden rounded-[20px] border border-white/15
          bg-surface-900/95 shadow-2xl animate-scale-in"
        onMouseDown={e => e.stopPropagation()}
      >
        <GlobalSearch />
      </div>
    </div>
  )
}
