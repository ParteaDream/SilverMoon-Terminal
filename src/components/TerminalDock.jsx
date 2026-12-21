import { useState, useEffect, useRef, useCallback } from 'react'
import { useLocation } from 'react-router-dom'
import { useTerminal } from '../context/TerminalContext'
import { useDb } from '../context/DbContext'
import AppLibrary from './AppLibrary'
import { APPS, SYS_TOOLS } from './appRegistry'
import { useShortcut } from '../context/ShortcutContext'
import { Play, X } from 'lucide-react'

/**
 * 底部 Dock 菜单栏
 */
export default function TerminalDock({ visible }) {
  const { runningApps, toggleApp, closeApp, hasRunningNonSystem, summonApp, updateAppState, dockSuppressed } = useTerminal()
  const { devMode } = useDb()
  const location = useLocation()
  const [hovered, setHovered] = useState(null)
  const [sidebarWidth, setSidebarWidth] = useState(() => {
    const stored = localStorage.getItem('sidebar_collapsed')
    return stored === '1' ? 56 : 224
  })
  const [contextMenu, setContextMenu] = useState(null)
  const menuJustOpened = useRef(false)
  const dockRef = useRef(null)
  const [libraryOpen, setLibraryOpen] = useState(false)
  const [libraryShortcut, setLibraryShortcut] = useState('ctrl+tab')
  // 右键侧栏「终端」临时唤出的 Dock：普通页面按原逻辑短时出现；
  // 全屏窗口之上唤出时改为常驻，只有点击空白处才收起。
  const [peek, setPeek] = useState(false)
  const peekTimerRef = useRef(null)
  const peekHoverRef = useRef(false)
  const contextMenuRef = useRef(false)
  // 全屏时唤出的 Dock 是「常驻」的：不因超时/移出而收起，只在点击空白处时收起
  const peekPersistentRef = useRef(false)

  const isOnTerminal = location.pathname === '/terminal'
  const dockItems = [...SYS_TOOLS, ...runningApps.filter(a => !a.system)]

  // 当前页面是否有可见的全屏小程序。Dock 平时要给全屏窗口让位；
  // 右键「终端」强行唤出时要浮到全屏窗口之上，并且保持可交互。
  const anyFullscreenVisible = runningApps.some(a => {
    if (!a.state?.fullscreen || a.state?.hidden) return false
    const page = a.state?.showOnPage || '/terminal'
    return page === '*' || page === location.pathname
  })

  // ── 所有 hooks 必须在此处、条件返回之前 ──

  useEffect(() => { contextMenuRef.current = !!contextMenu }, [contextMenu])

  // 追踪侧栏宽度
  useEffect(() => {
    const updateWidth = () => {
      const stored = localStorage.getItem('sidebar_collapsed')
      setSidebarWidth(stored === '1' ? 56 : 224)
    }
    window.addEventListener('sidebar-toggled', updateWidth)
    return () => window.removeEventListener('sidebar-toggled', updateWidth)
  }, [])

  // 加载资源库快捷键配置（user.json）
  useEffect(() => {
    (async () => {
      try {
        const res = await window.electronAPI?.getUserConfig()
        if (res?.config?.libraryShortcut) setLibraryShortcut(res.config.libraryShortcut)
      } catch (_) {}
    })()
  }, [])

  // 清理历史遗留的 library 窗口（资源库是系统工具，不应作为窗口存在）
  useEffect(() => {
    const existing = runningApps.find(a => a.id === 'library')
    if (existing) closeApp('library')
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // 全局快捷键唤起资源库（经注册中心 ShortcutContext，行为与原 window 监听一致：
  // scope:'system' 弹层中仍生效；allowInInput 保持输入框内可触发；键位可自定义）
  useShortcut('dock.toggle-library', libraryShortcut ? {
    keys: [libraryShortcut],
    scope: 'system',
    allowInInput: true,
    allowDuringComposition: true,
    handler: (e) => {
      e.preventDefault()
      setLibraryOpen(prev => !prev)
    },
  } : null)

  // 快捷键配置变化时同步（自定义面板修改后，事件直接携带新值，避免防抖写入未完成读到旧值）
  useEffect(() => {
    const handler = (e) => {
      if (e.detail) setLibraryShortcut(e.detail)
    }
    window.addEventListener('library-shortcut-changed', handler)
    return () => window.removeEventListener('library-shortcut-changed', handler)
  }, [])

  // ── 临时 Dock（右键侧栏「终端」）──
  const clearPeekTimer = useCallback(() => {
    if (peekTimerRef.current) {
      clearTimeout(peekTimerRef.current)
      peekTimerRef.current = null
    }
  }, [])

  const dismissPeek = useCallback(() => {
    peekHoverRef.current = false
    peekPersistentRef.current = false
    clearPeekTimer()
    setPeek(false)
  }, [clearPeekTimer])

  const showPeek = useCallback(() => {
    clearPeekTimer()
    peekHoverRef.current = false
    // 全屏窗口之上的 Dock 必须留到用户点空白处：此时开计时器会让它
    // 在用户还没移到图标上时突然消失，点开的小程序也没法继续操作。
    peekPersistentRef.current = anyFullscreenVisible
    setPeek(true)
    if (!anyFullscreenVisible) {
      // 非全屏的临时 Dock 保留原行为：光标没进 Dock 就 5 秒后收起
      peekTimerRef.current = setTimeout(() => {
        if (!peekHoverRef.current && !contextMenuRef.current) setPeek(false)
      }, 5000)
    }
  }, [clearPeekTimer, anyFullscreenVisible])

  useEffect(() => {
    const handler = () => showPeek()
    window.addEventListener('terminal-dock-peek', handler)
    return () => window.removeEventListener('terminal-dock-peek', handler)
  }, [showPeek])

  useEffect(() => () => clearPeekTimer(), [clearPeekTimer])

  // 切换板块 / 进入终端页后，临时状态立即让位给正常显隐规则
  useEffect(() => {
    dismissPeek()
  }, [location.pathname, dismissPeek])

  // 临时 Dock 期间点空白处收起；点 Dock 内部的图标不经过这里（persistent 时也不收起）
  useEffect(() => {
    if (!peek) return undefined
    const onDocClick = (e) => {
      if (dockRef.current?.contains(e.target)) return
      // 资源库 / Dock 右键菜单都是 Dock 的延伸交互，不算「点空白」
      if (e.target.closest?.('[data-app-library], [data-dock-context-menu]')) return
      dismissPeek()
    }
    window.addEventListener('click', onDocClick)
    return () => window.removeEventListener('click', onDocClick)
  }, [peek, dismissPeek])

  const handleDockEnter = useCallback(() => {
    peekHoverRef.current = true
    clearPeekTimer()
  }, [clearPeekTimer])

  const handleDockLeave = useCallback(() => {
    peekHoverRef.current = false
    if (!peek || peekPersistentRef.current || contextMenuRef.current) return
    clearPeekTimer()
    peekTimerRef.current = setTimeout(() => setPeek(false), 900)
  }, [peek, clearPeekTimer])

  // 全局搜索里点「资源库」结果：搜索窗会先关闭，再通过事件让常驻的 Dock 展开资源库
  useEffect(() => {
    const handler = () => setLibraryOpen(true)
    window.addEventListener('open-app-library', handler)
    return () => window.removeEventListener('open-app-library', handler)
  }, [])

  // 关闭右键菜单（仅监听 click，延迟添加避免打开立即关闭）
  useEffect(() => {
    if (!contextMenu) return
    menuJustOpened.current = true
    const timer = setTimeout(() => { menuJustOpened.current = false }, 0)
    const close = (e) => {
      if (menuJustOpened.current) return
      setContextMenu(null)
    }
    window.addEventListener('click', close)
    return () => {
      clearTimeout(timer)
      window.removeEventListener('click', close)
    }
  }, [contextMenu])

  // 图片查看器打开时临时隐藏 Dock，关闭后自动恢复
  if (dockSuppressed) return null
  const showDock = libraryOpen || visible || isOnTerminal || hasRunningNonSystem || runningApps.length > 0 || peek
  if (!showDock) return null
  // 全屏窗口通常压住 Dock；临时 Dock 要能浮到全屏窗口之上（z-index 在下面单独抬）
  if (!libraryOpen && !peek && anyFullscreenVisible) return null

  // ── 事件处理 ──

  // 该程序是否正显示在当前板块（可见状态）
  function isVisibleOnCurrentPage(app) {
    const existing = runningApps.find(a => a.id === app.id)
    if (!existing || existing.state?.hidden) return false
    // 全屏窗口会盖住普通窗口：就算普通窗口状态是「可见」，用户也看不到它。
    // 这时点 Dock 应该把它召唤到最前，而不是按旧逻辑把它隐藏。
    if (anyFullscreenVisible && !existing.state?.fullscreen) return false
    const page = existing.state?.showOnPage || '/terminal'
    return page === '*' || page === location.pathname
  }

  function handleClick(app) {
    // 全屏下强行唤出的 Dock 常驻：点图标不收起，只在实际点击空白处时收起。
    if (!(peek && peekPersistentRef.current)) dismissPeek()
    setContextMenu(null)
    if (app.id === 'library') {
      // 资源库：切换展开小窗
      setLibraryOpen(prev => !prev)
      return
    }
    // 点击其他程序/工具：先关闭资源库面板（在 click 完成后再卸载 Dock，避免事件丢失）
    setLibraryOpen(false)
    if (app.system) {
      // 系统工具：如果已在当前页面可见则隐藏，否则召唤到当前页面
      if (isVisibleOnCurrentPage(app)) {
        toggleApp(app)  // 隐藏
      } else {
        summonApp(app, location.pathname)  // 召唤到当前页面
      }
      return
    }
    // 普通程序：当前板块可见 → 隐藏（带吸入动画）；不可见 → 召唤到当前板块并显示
    if (isVisibleOnCurrentPage(app)) {
      updateAppState(app.id, { hidden: true })
    } else {
      summonApp(app, location.pathname)
    }
  }

  // 资源库：点击程序 → 打开并收起小窗
  function handleLibraryOpen(app) {
    if (!(peek && peekPersistentRef.current)) dismissPeek()
    setLibraryOpen(false)
    summonApp(app, location.pathname)
  }

  function handleContextMenu(e, app) {
    e.preventDefault()
    e.stopPropagation()
    const existing = runningApps.find(a => a.id === app.id)
    setLibraryOpen(false) // 右键时关闭资源库面板
    setContextMenu({ x: e.clientX, y: e.clientY, app, isRunning: !!existing })
  }

  function handleOpenApp(app) {
    if (!(peek && peekPersistentRef.current)) dismissPeek()
    setContextMenu(null)
    // 资源库不能作为窗口打开，改为展开资源库面板
    if (app.id === 'library') {
      setLibraryOpen(true)
      return
    }
    summonApp(app, location.pathname)
  }

  function handleCloseApp(app) {
    dismissPeek()
    setContextMenu(null)
    closeApp(app.id)
  }

  return (
    <>
      <div className={`fixed bottom-0 ${peek ? 'z-[10000]' : 'z-[999]'} pointer-events-none`}
        style={{
          left: `${sidebarWidth}px`,
          right: '0px',
          marginBottom: 'env(safe-area-inset-bottom, 0px)',
        }}
      >
        <div ref={dockRef} data-dock-root data-dock-peek={peek ? '1' : '0'} data-help-target="dock-root"
          onMouseEnter={handleDockEnter}
          onMouseLeave={handleDockLeave}
          className="os-glass-dock pointer-events-auto flex items-end gap-1.5 px-4 py-2 rounded-[20px] mx-auto w-fit
          bg-surface-800/60 backdrop-blur-xl border border-white/10 shadow-2xl
          animate-fade-in"
          style={{ marginBottom: devMode ? 'calc(40px + 12px)' : '12px' }}
        >
          {dockItems.map(app => {
            const AppIcon = app.icon
            const isHovered = hovered === app.id
            const running = runningApps.find(a => a.id === app.id)
            // 资源库面板打开时图标亮起（视为运行中）
            const isRunning = app.id === 'library' ? libraryOpen : (running && !running.state?.hidden)
            const showDot = app.id === 'library' ? libraryOpen : !!running
            return (
              <div
                key={app.id}
                className="relative flex flex-col items-center"
                onMouseEnter={() => setHovered(app.id)}
                onMouseLeave={() => setHovered(null)}
              >
                {isHovered && (
                  <div className="os-glass-tooltip absolute -top-8 px-2.5 py-1 rounded-xl bg-surface-950/90 border border-white/10 text-[11px] text-white whitespace-nowrap shadow-lg">
                    {app.name}
                  </div>
                )}
                <button
                  onClick={() => handleClick(app)}
                  onContextMenu={(e) => handleContextMenu(e, app)}
                  data-app-id={app.id}
                  data-app-icon-tile=""
                  data-help-target={app.id === 'library' ? 'dock-library' : undefined}
                  {...(isRunning && app.color ? { 'data-app-icon-gradient': '1' } : {})}
                  className={`terminal-dock-icon w-12 h-12 rounded-[18px] flex items-center justify-center transition-all duration-150
                    ${isHovered ? 'scale-125 -translate-y-2' : ''}
                    ${isRunning ? `bg-gradient-to-br ${app.color || 'from-white/15 to-white/10'} border border-white/20` : 'bg-white/5 border border-white/10'}
                    hover:bg-white/20 hover:shadow-lg`}
                  title={app.name}
                >
                  <AppIcon className={`w-6 h-6 ${app.iconClass || (isRunning ? 'text-white/90' : 'text-white/60')}`} />
                </button>
                {showDot && (
                  <div className={`w-1 h-1 rounded-full mt-1 ${running?.state?.hidden ? 'bg-white/20' : 'bg-white/60'}`} />
                )}
              </div>
            )
          })}
        </div>
      </div>

      {/* 资源库面板（从 Dock 图标位置展开） */}
      {libraryOpen && (
        <AppLibrary
          onClose={() => setLibraryOpen(false)}
          onOpenApp={handleLibraryOpen}
          dockBottom={devMode ? 40 + 76 : 76}
          // 全屏窗口的 z-index 是 9999：资源库必须浮到它上面才能操作
          zIndex={anyFullscreenVisible ? 10001 : 1000}
        />
      )}

      {/* 右键菜单 */}
      {contextMenu && (
        <div
          data-dock-context-menu=""
          className="os-glass-panel fixed z-[10001] w-36 py-1 rounded-2xl bg-surface-900/95 backdrop-blur-xl border border-white/10 shadow-2xl animate-scale-in"
          style={{ left: Math.min(contextMenu.x, window.innerWidth - 160), top: Math.min(contextMenu.y, window.innerHeight - 120) }}
          onClick={e => e.stopPropagation()}
        >
          {!contextMenu.isRunning ? (
            <button
              onClick={() => handleOpenApp(contextMenu.app)}
              className="w-full flex items-center gap-2.5 px-3.5 py-2 text-sm text-surface-200 hover:bg-white/10 transition-colors"
            >
              <Play className="w-3.5 h-3.5 text-surface-400" />
              打开
            </button>
          ) : (
            <button
              onClick={() => handleCloseApp(contextMenu.app)}
              className="w-full flex items-center gap-2.5 px-3.5 py-2 text-sm text-red-400 hover:bg-red-500/10 transition-colors"
            >
              <X className="w-3.5 h-3.5" />
              关闭
            </button>
          )}
        </div>
      )}
    </>
  )
}
