import { useLocation } from 'react-router-dom'
import { useState, useEffect, useCallback, useRef } from 'react'
import { flushSync } from 'react-dom'
import { notifySidebarToggled } from '../context/SidebarContext'
import { useNav } from '../context/NavContext'
import { clearSplitDetailMemory } from '../hooks/useSplitDetail'
import { useTerminal } from '../context/TerminalContext'
import { getSidebarControls, focusPageZone } from '../utils/pageKeyboard'
import { beginHeavyAnimation } from '../utils/animPerf'
import { Database, Info, PanelLeftClose, PanelLeftOpen } from 'lucide-react'
import { UiIcon } from './UiIcon'
import { SYS_TOOLS } from './appRegistry'
import SettingsQuickWheel, { preloadWheelAssets } from './SettingsQuickWheel'

// 左上角软件图标 = 任意界面唤出全局搜索（Spotlight 式入口）
const SEARCH_TOOL = SYS_TOOLS.find(tool => tool.id === 'search')

// 板块图标改用 public/UI 下的官方 UI 图标（见 components/UiIcon.jsx）：
// icon 为 UI_ICONS 的键，颜色跟随按钮文字（选中=主题色 / 未选中=灰 / 悬停=白）。
const navItems = [
  { to: '/characters', icon: 'characters', label: '角色' },
  { to: '/weapons', icon: 'weapons', label: '武器' },
  { to: '/artifacts', icon: 'artifacts', label: '圣遗物' },
  { to: '/materials', icon: 'inventory', label: '背包' },
  { to: '/foods', icon: 'foods', label: '食物' },
  { to: '/books', icon: 'books', label: '书籍' },
  { to: '/quests', icon: 'quests', label: '旅记' },
  { to: '/wishes', icon: 'wishes', label: '祈愿' },
  { to: '/challenges', icon: 'challenges', label: '挑战' },
  { to: '/enemies', icon: 'enemies', label: '敌情' },
  { to: '/data', icon: 'data', label: '数据' },
  { to: '/websites', icon: 'websites', label: '站点' },
  { to: '/settings', icon: 'settings', label: '设置' },
]

export default function Sidebar({ onOpenHelp, topInset = 0 }) {
  const [appIcon, setAppIcon] = useState('./UI_Talent_U_Columbina_02.webp')
  const [collapsed, setCollapsed] = useState(() => {
    return localStorage.getItem('sidebar_collapsed') === '1'
  })
  const [appVersion, setAppVersion] = useState('1.0')
  // 宽度过渡期间暂停 backdrop-blur：模糊在动画每帧都要重新采样背后的页面内容，
  // 画廊视图（材料/武器等数百张图片）下会明显掉帧；过渡结束后恢复原效果
  const [animating, setAnimating] = useState(false)
  const blurTimerRef = useRef(null)
  // 设置按钮的快捷轮盘：portal 锚在按钮右缘，鼠标悬停展开、离开延迟收起
  const [wheelOpen, setWheelOpen] = useState(false)
  const [wheelAnchor, setWheelAnchor] = useState(null)
  const settingsBtnRef = useRef(null)
  const wheelCloseTimerRef = useRef(null)
  const wheelUnmountTimerRef = useRef(null)
  const wheelOpenRafRef = useRef(null)
  const wheelMountedRef = useRef(false)
  // 每次 open/close 递增；旧定时器/旧 rAF 回调发现代数不符就直接放弃，
  // 避免「刚展开又被上一轮的关闭定时器关掉」这种竞态。
  const wheelSessionRef = useRef(0)
  const { push } = useNav()
  const { clearSelection, summonApp } = useTerminal()
  const location = useLocation()

  useEffect(() => {
    preloadWheelAssets()
  }, [])

  useEffect(() => () => {
    if (blurTimerRef.current) clearTimeout(blurTimerRef.current)
    if (wheelCloseTimerRef.current) clearTimeout(wheelCloseTimerRef.current)
    if (wheelUnmountTimerRef.current) clearTimeout(wheelUnmountTimerRef.current)
    if (wheelOpenRafRef.current) cancelAnimationFrame(wheelOpenRafRef.current)
  }, [])

  const openWheel = useCallback(() => {
    const session = ++wheelSessionRef.current
    if (wheelCloseTimerRef.current) {
      clearTimeout(wheelCloseTimerRef.current)
      wheelCloseTimerRef.current = null
    }
    if (wheelUnmountTimerRef.current) {
      clearTimeout(wheelUnmountTimerRef.current)
      wheelUnmountTimerRef.current = null
    }
    if (wheelOpenRafRef.current) {
      cancelAnimationFrame(wheelOpenRafRef.current)
      wheelOpenRafRef.current = null
    }
    const el = settingsBtnRef.current
    if (!el) return
    const rect = el.getBoundingClientRect()
    const nextAnchor = {
      x: Math.round(rect.left + rect.width / 2),
      y: Math.round(rect.top + rect.height / 2),
    }
    // 第一次挂载：用 flushSync 把 closed 的 DOM 同步提交，再下一帧打开。
    // 只用 rAF 的话，重渲染繁忙时 anchor 和 is-open 可能一起提交，浏览器
    // 没有"上一帧样式"可过渡，展开动画会被跳过（表现为有时没有动画）。
    if (!wheelMountedRef.current) {
      wheelMountedRef.current = true
      flushSync(() => {
        setWheelAnchor(nextAnchor)
        setWheelOpen(false)
      })
      wheelOpenRafRef.current = requestAnimationFrame(() => {
        wheelOpenRafRef.current = null
        if (wheelSessionRef.current !== session) return
        setWheelOpen(true)
      })
    } else {
      setWheelAnchor(nextAnchor)
      setWheelOpen(true)
    }
  }, [])

  const closeWheel = useCallback(() => {
    const session = ++wheelSessionRef.current
    if (wheelCloseTimerRef.current) {
      clearTimeout(wheelCloseTimerRef.current)
      wheelCloseTimerRef.current = null
    }
    if (wheelOpenRafRef.current) {
      cancelAnimationFrame(wheelOpenRafRef.current)
      wheelOpenRafRef.current = null
    }
    setWheelOpen(false)
    // 收起动画结束后把 portal 整个卸掉：旋转/模糊效果留在 DOM 里即便 opacity:0
    // 仍会占合成层，用户会看到轮盘位置有残留。留 620ms 给样式提交和 460ms 过渡
    // 一点余量，避免机器忙时在最后一帧把元素拔掉（收起看起来像瞬间消失）。
    if (wheelUnmountTimerRef.current) clearTimeout(wheelUnmountTimerRef.current)
    wheelUnmountTimerRef.current = setTimeout(() => {
      wheelUnmountTimerRef.current = null
      if (wheelSessionRef.current !== session) return
      wheelMountedRef.current = false
      setWheelAnchor(null)
    }, 620)
  }, [])

  const scheduleCloseWheel = useCallback(() => {
    const session = wheelSessionRef.current
    if (wheelOpenRafRef.current) {
      cancelAnimationFrame(wheelOpenRafRef.current)
      wheelOpenRafRef.current = null
    }
    if (wheelCloseTimerRef.current) clearTimeout(wheelCloseTimerRef.current)
    wheelCloseTimerRef.current = setTimeout(() => {
      wheelCloseTimerRef.current = null
      if (wheelSessionRef.current !== session) return
      closeWheel()
    }, 190)
  }, [closeWheel])

  // 路由切换 / 侧栏收起时收起轮盘；锚点会随按钮位置变化
  useEffect(() => { closeWheel() }, [location.pathname, collapsed, closeWheel])

  // 点击轮盘和设置按钮之外的任何地方都收起（触屏/键盘没有 mouseleave 时也能关）
  useEffect(() => {
    if (!wheelOpen) return undefined
    const onDown = (e) => {
      const t = e.target
      if (t?.closest?.('.settings-wheel-root') || t?.closest?.('[data-help-target="sidebar-settings"]')) return
      closeWheel()
    }
    document.addEventListener('mousedown', onDown, true)
    return () => document.removeEventListener('mousedown', onDown, true)
  }, [wheelOpen, closeWheel])

  const handleWheelAction = useCallback((action) => {
    closeWheel()
    // 轮盘按钮在收起后会变成 opacity:0 / tabIndex=-1；先让焦点回到 body，
    // 免得浮层关闭时 useOverlay 把焦点还原到一个看不见的按钮上。
    const active = document.activeElement
    if (active && active !== document.body && typeof active.blur === 'function') active.blur()
    if (action === 'help') onOpenHelp?.()
    else if (action === 'shortcuts') {
      window.dispatchEvent(new CustomEvent('open-keyboard-help'))
    }
  }, [closeWheel, onOpenHelp])

  const nav = useCallback((to) => {
    clearSelection()
    // 侧栏是"重新进入板块"的入口：清掉两栏详情栏记住的条目，
    // 于是每次从侧栏进来都落在第一个条目上（返回/上一步则仍回到原条目）。
    clearSplitDetailMemory()
    push(to)
  }, [push, clearSelection])

  // 点击左上角软件图标：在任意界面唤出全局搜索。窗口已存在（可能隐藏/在别的板块）
  // 就召唤到当前页并置顶；随后派发聚焦事件，让已挂载的搜索框把上次的词全选起来。
  const openGlobalSearch = useCallback(() => {
    if (!SEARCH_TOOL) return
    summonApp(SEARCH_TOOL, location.pathname)
    setTimeout(() => {
      window.dispatchEvent(new CustomEvent('focus-global-search'))
    }, 80)
  }, [summonApp, location.pathname])

  // 右键侧栏「终端」：不导航，只把 Dock 临时叫到当前页（见 TerminalDock 的 peek）。
  const peekDock = useCallback((e) => {
    e.preventDefault()
    e.stopPropagation()
    window.dispatchEvent(new CustomEvent('terminal-dock-peek'))
  }, [])

  useEffect(() => {
    if (window.electronAPI?.getAppVersion) {
      window.electronAPI.getAppVersion().then(r => {
        if (r?.version) setAppVersion(r.version)
      }).catch(() => {})
    }
  }, [])

  function toggleCollapsed() {
    setAnimating(true)
    // 宽度过渡期间同时暂停图片滤镜（材料/武器画廊数百张图，见 utils/animPerf.js）
    beginHeavyAnimation(260)
    if (blurTimerRef.current) clearTimeout(blurTimerRef.current)
    blurTimerRef.current = setTimeout(() => setAnimating(false), 260)
    setCollapsed(prev => {
      const next = !prev
      localStorage.setItem('sidebar_collapsed', next ? '1' : '0')
      setTimeout(() => notifySidebarToggled(), next ? 200 : 50)
      return next
    })
  }

  useEffect(() => {
    const stored = localStorage.getItem('app_icon')
    if (stored) { loadCustomIcon(stored); return }
    if (window.electronAPI) {
      window.electronAPI.dbQuery("SELECT value FROM settings WHERE key = 'app_icon'")
        .then(res => {
          if (res?.data?.length > 0) {
            try {
              const filename = JSON.parse(res.data[0].value)
              if (filename) {
                localStorage.setItem('app_icon', filename)
                loadCustomIcon(filename)
              }
            } catch (_) {}
          }
        }).catch(() => {})
    }
  }, [])

  async function loadCustomIcon(filename) {
    try {
      const res = await window.electronAPI.readUserImage(filename)
      if (res?.data) setAppIcon(res.data)
    } catch (_) {}
  }

  useEffect(() => {
    const handler = () => {
      const stored = localStorage.getItem('app_icon')
      if (stored) loadCustomIcon(stored)
      else setAppIcon('./UI_Talent_U_Columbina_02.webp')
    }
    window.addEventListener('app-icon-changed', handler)
    return () => window.removeEventListener('app-icon-changed', handler)
  }, [])

  // 只过渡 width（transition-all 会在动画每帧对布局属性做全量样式重算，
  // 图片较多的页面（材料/武器画廊等）展开/收缩时会非常卡）。
  // 配合画廊卡片上的 content-visibility，动画期间离屏卡片跳过布局，
  // 每帧只重排可视区内容，动画保持流畅。
  // 侧栏键盘：W/S 或 ↑/↓ 在全部侧栏控制（板块+收起/展开+版本信息）间移动；
  // Enter 打开板块；若 Enter 落在"已是当前板块"上则进入页面主区域（与全局 Tab 循环同集）
  function handleSidebarKeys(e) {
    const k = e.key
    const isUp = k === 'ArrowUp' || k === 'w' || k === 'W'
    const isDown = k === 'ArrowDown' || k === 's' || k === 'S'
    if (isUp || isDown) {
      const items = getSidebarControls()
      const idx = items.indexOf(e.target)
      if (idx < 0) return
      const next = isDown ? Math.min(idx + 1, items.length - 1) : Math.max(idx - 1, 0)
      if (next === idx) return
      e.preventDefault()
      items[next].focus()
      return
    }
    if (k === 'Enter') {
      const t = e.target
      const to = t && t.getAttribute ? t.getAttribute('data-nav-to') : null
      if (to && (location.pathname === to || location.pathname.startsWith(to + '/'))) {
        // 已是当前板块：Enter = 聚焦页面主区域首个条目（搜索仅由 '/' 触发）
        e.preventDefault()
        focusPageZone()
      }
    }
  }

  return (
    <aside
      data-ui-glass-sidebar=""
      onKeyDown={handleSidebarKeys}
      style={topInset ? { paddingTop: topInset } : undefined}
      className={`relative z-[52] ${collapsed ? 'w-14' : 'w-56'} flex-shrink-0 border-r border-surface-800 flex flex-col transition-[width] duration-200 ease-out will-change-[width] drag-region ${animating ? 'bg-surface-900' : 'bg-surface-900/80 backdrop-blur-xl'}`}>
      {/* Header */}
      {/* Windows 顶部拖拽条是 fixed z-100、高 32px；App 通过 topInset 把整个侧栏下移 32px，
          避免左上角全局搜索图标上半部分与标题栏重叠。侧栏自身在 z-52、内部 z-101，
          逃不出拖拽条的根级 z-100，所以不能只靠 z-index 把 logo 提到拖拽条上面。 */}
      <div className={`relative z-[101] h-12 flex items-center border-b border-surface-800 flex-shrink-0 ${collapsed ? 'justify-center px-2' : 'px-4'}`}>
        <button
          type="button"
          onClick={openGlobalSearch}
          title="全局搜索"
          aria-label="打开全局搜索"
          data-help-target="sidebar-logo"
          className={`group flex items-center gap-2 no-drag min-w-0 rounded-md transition-colors
            hover:bg-white/10 active:bg-white/15 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary-400/60
            ${collapsed ? 'justify-center p-1' : '-m-1 p-1'}`}
        >
          <span className="w-6 h-6 rounded-md flex items-center justify-center overflow-hidden shrink-0 app-icon-bg
            origin-center transition-transform duration-200 ease-out will-change-transform
            ring-1 ring-white/10 group-hover:scale-125 group-active:scale-95
            group-hover:ring-white/30 group-hover:shadow-lg group-hover:shadow-black/40">
            {appIcon ? (
              <img src={appIcon} alt="" className="w-full h-full object-cover" />
            ) : (
              <Database className="w-3.5 h-3.5 text-white" />
            )}
          </span>
          {!collapsed && (
            <span className="overflow-hidden whitespace-nowrap animate-sidebar-text text-sm font-semibold tracking-tight transition-colors group-hover:text-white">银月终端</span>
          )}
        </button>
      </div>

      {/* Navigation */}
      <nav
        onScroll={closeWheel}
        className={`flex-1 py-4 space-y-0.5 overflow-y-auto ${collapsed ? 'px-2' : 'px-3'}`}
      >
        {navItems.map(item => {
          const isActive = location.pathname === item.to || location.pathname.startsWith(item.to + '/')
          const isSettings = item.to === '/settings'
          return (
          <button
            key={item.to}
            data-nav-to={item.to}
            data-help-target={isSettings ? 'sidebar-settings' : undefined}
            ref={isSettings ? settingsBtnRef : undefined}
            onClick={() => { closeWheel(); nav(item.to) }}
            onMouseEnter={isSettings ? openWheel : undefined}
            onMouseLeave={isSettings ? scheduleCloseWheel : undefined}
            onFocus={isSettings ? openWheel : undefined}
            onBlur={isSettings ? scheduleCloseWheel : undefined}
            onKeyDown={isSettings ? (e) => {
              if (e.key !== 'ArrowRight') return
              e.preventDefault()
              openWheel()
              setTimeout(() => {
                document.querySelector('[data-help-target="help-wheel"]')?.focus()
              }, 120)
            } : undefined}
            aria-haspopup={isSettings ? 'menu' : undefined}
            aria-expanded={isSettings ? wheelOpen : undefined}
            title={collapsed ? item.label : undefined}
            className={`flex items-center rounded-lg text-sm font-medium w-full
               transition-all duration-200 no-drag min-w-0
               ${collapsed
                 ? 'justify-center px-0 py-2.5'
                 : 'gap-3 px-3 py-2.5'
               }
               ${isActive
                 ? 'bg-primary-500/10 text-primary-400 shadow-sm'
                 : 'text-surface-400 hover:bg-[rgb(var(--scrollbar-thumb))] hover:text-[rgb(var(--btn-text-4th))] hover:ring-2 hover:ring-[rgb(var(--color-1))] hover:shadow-lg'
               }`
            }
          >
            <UiIcon name={item.icon} size={18} />
            {!collapsed && <span className="overflow-hidden whitespace-nowrap animate-sidebar-text">{item.label}</span>}
          </button>
        )})}
      </nav>

      {/* Terminal */}
      <div className={`flex-shrink-0 ${collapsed ? 'px-2' : 'px-3'} pb-1`}>
        <button
          data-nav-to="/terminal"
          onClick={() => nav('/terminal')}
          onContextMenu={peekDock}
          title="终端 · 右键临时调出 Dock"
          data-dock-peek-trigger
          data-help-target="sidebar-terminal"
          className={`flex items-center rounded-lg w-full no-drag transition-all duration-200 min-w-0
            ${collapsed
              ? 'justify-center px-0 py-3'
              : 'gap-3 px-3 py-3.5'
            }
            ${location.pathname.startsWith('/terminal')
              ? 'bg-primary-500/10 text-primary-400 shadow-sm'
              : 'text-surface-400 hover:bg-[rgb(var(--scrollbar-thumb))] hover:text-[rgb(var(--btn-text-4th))] hover:ring-2 hover:ring-[rgb(var(--color-1))] hover:shadow-lg'
            }`
          }
        >
          <UiIcon name="terminal" size={22} />
          {!collapsed && <span className="overflow-hidden whitespace-nowrap animate-sidebar-text text-lg font-bold italic tracking-wide pr-1">终端</span>}
        </button>
      </div>

      {/* Changelog */}
      <div className={`flex-shrink-0 ${collapsed ? 'px-2' : 'px-3'} pb-1`}>
        <button
          data-nav-to="/changelog"
          onClick={() => nav('/changelog')}
          title={collapsed ? 'Changelog' : undefined}
          className={`flex items-center rounded-lg w-full no-drag transition-all duration-200 min-w-0
            ${collapsed
              ? 'justify-center px-0 py-3'
              : 'gap-3 px-3 py-3.5'
            }
            ${location.pathname.startsWith('/changelog')
              ? 'bg-primary-500/10 text-primary-400 shadow-sm'
              : 'text-surface-400 hover:bg-[rgb(var(--scrollbar-thumb))] hover:text-[rgb(var(--btn-text-4th))] hover:ring-2 hover:ring-[rgb(var(--color-1))] hover:shadow-lg'
            }`
        }
        >
          <UiIcon name="changelog" size={22} />
          {!collapsed && <span className="overflow-hidden whitespace-nowrap animate-sidebar-text text-lg font-bold italic tracking-wide pr-1">Changelog</span>}
        </button>
      </div>

      {/* Toggle button */}
      <div className="p-2 border-t border-surface-800 flex-shrink-0">
        <button
          onClick={toggleCollapsed}
          data-help-target="sidebar-collapse"
          className={`w-full flex items-center rounded-lg text-xs text-surface-500 hover:text-surface-300 hover:bg-surface-800/50 transition-colors no-drag min-w-0 ${collapsed ? 'justify-center py-2' : 'gap-2 px-2 py-2'}`}
          title={collapsed ? '展开侧栏' : '收起侧栏'}
        >
          {collapsed ? <PanelLeftOpen className="w-4 h-4" /> : <PanelLeftClose className="w-4 h-4" />}
          {!collapsed && <span className="overflow-hidden whitespace-nowrap animate-sidebar-text">收起侧栏</span>}
        </button>
      </div>

      {/* Footer */}
      <div className={`p-3 border-t border-surface-800 flex-shrink-0 ${collapsed ? 'text-center' : ''}`}>
        <button
          onClick={() => nav('/settings?module=version')}
          title="版本信息"
          className={`flex items-center text-xs text-surface-500 hover:text-primary-400 transition-colors no-drag min-w-0 ${collapsed ? 'w-full justify-center' : 'gap-2 px-2'}`}
        >
          <Info className="w-3.5 h-3.5 flex-shrink-0" />
          {!collapsed && <span className="overflow-hidden whitespace-nowrap animate-sidebar-text">SilverMoon Terminal v{appVersion}</span>}
        </button>
      </div>

      <SettingsQuickWheel
        anchor={wheelAnchor}
        open={wheelOpen}
        onMouseEnter={openWheel}
        onMouseLeave={scheduleCloseWheel}
        onAction={handleWheelAction}
        onClose={closeWheel}
      />
    </aside>
  )
}
