import { useState, useEffect, useCallback, lazy, Suspense } from 'react'
import { Routes, Route, Navigate, useLocation } from 'react-router-dom'
import { useDb } from './context/DbContext'
import { useNav } from './context/NavContext'
import { ChevronLeft, ChevronRight, ArrowUp, Minus, Square, X } from 'lucide-react'
import SetupWizard from './components/SetupWizard'
import Sidebar from './components/Sidebar'
import AppShortcuts from './components/AppShortcuts'
import DevToolbar from './components/DevToolbar'
import ErrorBoundary from './components/ErrorBoundary'
import UpdateToast from './components/UpdateToast'
// 路由页面全部按需加载：首屏只保留侧栏 / 搜索 / 终端 Dock 等骨架，
// 避免一启动就把 25 个页面和 19 个终端小程序全部解析执行。
const CharactersPage = lazy(() => import('./pages/CharactersPage'))
const CharacterDetailPage = lazy(() => import('./pages/CharacterDetailPage'))
const CharacterBirthdayCalendarPage = lazy(() => import('./pages/CharacterBirthdayCalendarPage'))
const WeaponsPage = lazy(() => import('./pages/WeaponsPage'))
const ArtifactsPage = lazy(() => import('./pages/ArtifactsPage'))
const MaterialsPage = lazy(() => import('./pages/MaterialsPage'))
const FoodsPage = lazy(() => import('./pages/FoodsPage'))
const BooksPage = lazy(() => import('./pages/BooksPage'))
const QuestCatalogPage = lazy(() => import('./pages/QuestCatalogPage'))
const QuestDetailPage = lazy(() => import('./pages/QuestDetailPage'))
const WishesPage = lazy(() => import('./pages/WishesPage'))
const ChallengesPage = lazy(() => import('./pages/ChallengesPage'))
const EnemiesPage = lazy(() => import('./pages/EnemiesPage'))
const GameDataPage = lazy(() => import('./pages/GameDataPage'))
const WebsitesPage = lazy(() => import('./pages/WebsitesPage'))
const TerminalPage = lazy(() => import('./pages/TerminalPage'))
const SettingsPage = lazy(() => import('./pages/SettingsPage'))
const ChangelogPage = lazy(() => import('./pages/ChangelogPage'))
const TerminalWindow = lazy(() => import('./pages/TerminalPage').then(m => ({ default: m.TerminalWindow })))
import { setIgnoredColors } from './utils/colorMarkup'
import { notifyUserScrollIntent } from './utils/scrollMemory.mjs'
import useDevToolbarReserve from './hooks/useDevToolbarReserve'
import { useOsGlassBootstrap } from './hooks/useOsGlass'
import { useUiGlassBootstrap } from './hooks/useUiGlass'
import { TerminalProvider, useTerminal } from './context/TerminalContext'
import TerminalDock from './components/TerminalDock'
import SearchOverlay from './components/SearchOverlay'
import { CardOpenHost } from './components/CardOpenTransition'
import SearchHighlightHost from './components/SearchHighlightHost'
import PageHelpOverlay from './components/PageHelpOverlay'
import { ShareCardProvider } from './components/ShareCard'

// macOS hiddenInset titlebar: reserve 38px for traffic light buttons
const TITLEBAR_HEIGHT = 38
// Windows 无边框窗口：顶部固定拖拽条的高度（见下方 drag-region）
const WIN_TITLEBAR_HEIGHT = 32

export default function App() {
  const { dbReady, needsSetup, devMode } = useDb()
  const { canGoBack, canGoForward, goBack, goForward } = useNav()
  const location = useLocation()
  // 终端级液态玻璃：挂载时从 user.json 回灌，并把 data-os-glass / 变量写到 <html>。
  // Dock、窗口、资源库等全局浮层都按这个属性出样式，无需逐个传 props。
  // 用 bootstrap 版而不是 useOsGlass()：App 不订阅状态，拖通透性滑杆时不会重渲染整棵路由树。
  useOsGlassBootstrap()
  // 界面级液态玻璃：侧栏 / 页面卡片 / 弹窗等（设置 → 外观 → 液态玻璃）。
  // 同样只把状态写到 <html>，样式全部由 CSS 消费。
  useUiGlassBootstrap()
  // 数字输入统一体验：聚焦到值为 0 的数字框时，直接把显示清空（不改 React state），
  // 用户可以直接键入新数字，不需要先退格删掉 0；空着离开时再恢复 0。
  // 不能依赖 input.select()：Chromium 的 number input 不暴露 selection，
  // 直接 select 无效（实测键入会变成 05）。
  useEffect(() => {
    const onFocusIn = (event) => {
      const el = event.target
      if (!(el instanceof HTMLInputElement) || el.type !== 'number' || el.disabled || el.readOnly) return
      if (el.value === '' || Number(el.value) !== 0) return
      el.dataset.numberZeroCleared = '1'
      el.value = ''
    }
    const onPointerDown = (event) => {
      const el = event.target
      if (!(el instanceof HTMLInputElement) || el.type !== 'number' || el.disabled || el.readOnly) return
      if (el.value === '' || Number(el.value) !== 0) return
      el.dataset.numberZeroCleared = '1'
      el.value = ''
    }
    const onFocusOut = (event) => {
      const el = event.target
      if (!(el instanceof HTMLInputElement) || el.dataset?.numberZeroCleared !== '1') return
      delete el.dataset.numberZeroCleared
      if (el.value.trim() !== '') return
      const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')?.set
      if (!setter) return
      setter.call(el, '0')
      el.dispatchEvent(new Event('input', { bubbles: true }))
    }
    document.addEventListener('pointerdown', onPointerDown, true)
    document.addEventListener('focusin', onFocusIn)
    document.addEventListener('focusout', onFocusOut)
    return () => {
      document.removeEventListener('pointerdown', onPointerDown, true)
      document.removeEventListener('focusin', onFocusIn)
      document.removeEventListener('focusout', onFocusOut)
    }
  }, [])
  const [showBackToTop, setShowBackToTop] = useState(false)
  const [mainEl, setMainEl] = useState(null)
  // 侧栏设置快捷轮盘里的「帮助」：打开当前页面的 PPT 式操作指南
  const [pageHelpOpen, setPageHelpOpen] = useState(false)
  // 每次渲染直接从 localStorage 读取默认启动页，确保冷启动和即时更新都正确
  const defaultPage = localStorage.getItem('default_page') || '/characters'

  // 开发者模式下底部工具栏不占布局，由 useDevToolbarReserve 在滚动内容末尾补出预留空间
  useDevToolbarReserve(mainEl, devMode)

  // 禁用浏览器默认的滚动恢复，使用自定义恢复逻辑
  useEffect(() => {
    if ('scrollRestoration' in history) {
      history.scrollRestoration = 'manual'
    }
  }, [])

  // 初始化时加载字体颜色忽略配置
  useEffect(() => {
    (async () => {
      try {
        const res = await window.electronAPI?.getUserConfig()
        if (res?.config?.ignoredFontColors && Array.isArray(res.config.ignoredFontColors)) {
          setIgnoredColors(res.config.ignoredFontColors)
        }
      } catch (_) {}
    })()
  }, [])

  // 监听主滚动容器，控制返回顶部按钮显隐
  const handleScroll = useCallback((e) => {
    setShowBackToTop(e.target.scrollTop > 400)
  }, [])

  function scrollToTop() {
    const main = document.querySelector('main')
    if (!main) return
    // 用户主动回到顶部：正在进行的滚动恢复让位
    notifyUserScrollIntent()
    main.scrollTo({ top: 0, behavior: 'smooth' })
  }

  const isWin = !/Mac/i.test(navigator.platform || '')
  // Mac: 为红绿灯留出顶部空间；Win: 无边框无需额外 padding
  const wrapperStyle = { paddingTop: isWin ? 0 : TITLEBAR_HEIGHT, height: '100vh' }
  // Windows 顶部是固定 32px 的全宽拖拽条（z-100）。侧栏本身在 z-52，子元素的 z-101
  // 也逃不出这个 stacking context，所以必须把侧栏内容整体下移 32px，
  // 否则左上角全局搜索 logo 的上半部分会落在 -webkit-app-region: drag 区域里，点击被窗口拖拽吞掉。
  const sidebarTopInset = isWin ? WIN_TITLEBAR_HEIGHT : 0

  const content = needsSetup ? (
    <SetupWizard />
  ) : !dbReady ? (
    <div className="h-full flex items-center justify-center">
      <div className="text-center animate-fade-in">
        <div className="w-12 h-12 mx-auto mb-4 rounded-full border-2 border-primary-500 border-t-transparent animate-spin" />
        <p className="text-surface-400 text-sm">正在初始化数据库...</p>
      </div>
    </div>
  ) : (
    <div className="h-full flex overflow-hidden">
      <Sidebar onOpenHelp={() => setPageHelpOpen(true)} topInset={sidebarTopInset} />
      {/* pb-10：开发者工具栏(h-10)盖住的是 main 的 padding 区，满高页面（终端/数据/…）
          因此停在工具栏上方。会滚动的页面 padding 会被溢出内容吃掉，
          改由 dev-reserve-bottom 在内容流末尾补空间（见 index.css） */}
      <main ref={setMainEl} className={`flex-1 overflow-y-auto overflow-x-hidden relative ${devMode ? 'pb-10 dev-reserve-bottom' : ''}`} onScroll={handleScroll}>
        <div key={location.key} data-page-host="" className="animate-slide-up h-full">
        {/* 页面级兜底：一个页面崩了，侧栏 / 终端 / 搜索仍然可用 */}
        <ErrorBoundary label="route" inline>
        <Suspense fallback={<div className="h-full flex items-center justify-center text-sm text-slate-400">正在加载…</div>}>
        <Routes>
          <Route path="/" element={<Navigate to={defaultPage} replace />} />
          <Route path="/characters" element={<CharactersPage />} />
          {/* 静态路由必须在 /characters/:id 之前声明，避免把 birthdays 当成角色 id */}
          <Route path="/characters/birthdays" element={<CharacterBirthdayCalendarPage />} />
          <Route path="/characters/:id" element={<CharacterDetailPage />} />
          <Route path="/weapons" element={<WeaponsPage />} />
          {/* 详情已并入列表页右侧详情栏；带 id 的路由保留，打开列表时详情栏直接定位到该条目 */}
          <Route path="/weapons/:id" element={<WeaponsPage />} />
          <Route path="/artifacts" element={<ArtifactsPage />} />
          <Route path="/artifacts/:id" element={<ArtifactsPage />} />
          <Route path="/materials" element={<MaterialsPage />} />
          <Route path="/materials/:id" element={<MaterialsPage />} />
          <Route path="/foods" element={<FoodsPage />} />
          {/* 详情已并入列表页右侧详情栏；带 id 的路由保留，打开列表时详情栏直接定位到该条目 */}
          <Route path="/foods/:id" element={<FoodsPage />} />
          <Route path="/books" element={<BooksPage />} />
          {/* 详情已并入列表页右侧详情栏；带 id 的路由保留，打开列表时详情栏直接定位到该条目 */}
          <Route path="/books/:id" element={<BooksPage />} />
          <Route path="/quests" element={<QuestCatalogPage />} />
          <Route path="/quests/:id" element={<QuestDetailPage />} />
          <Route path="/wishes" element={<WishesPage />} />
          <Route path="/challenges" element={<ChallengesPage />} />
          <Route path="/enemies" element={<EnemiesPage />} />
          <Route path="/enemies/:id" element={<EnemiesPage />} />
          <Route path="/data" element={<GameDataPage />} />
          <Route path="/websites" element={<WebsitesPage />} />
          <Route path="/terminal" element={<TerminalPage />} />
          <Route path="/settings" element={<SettingsPage />} />
          <Route path="/changelog" element={<ChangelogPage />} />
        </Routes>
        </Suspense>
        </ErrorBoundary>
        </div>

        {/* 返回顶部浮动按钮 — 开发者工具栏(bottom-0 h-10 z-60)会盖住它，开启时整体抬高 */}
        {showBackToTop && (
          <button
            onClick={scrollToTop}
            className={`fixed ${devMode ? 'bottom-16' : 'bottom-6'} z-40 p-2 rounded-lg border
                       bg-surface-800/90 border-surface-600 text-surface-300
                       hover:text-white hover:bg-surface-700 hover:border-surface-500
                       shadow-lg transition-all animate-fade-in`}
            // 有版本导航条的页面把完整偏移写进变量；两栏板块收起详情栏时
            // 右缘还有一条展开导轨（--split-rail-w），浮动按钮要一并让开
            style={{ right: 'calc(var(--page-rail-reserve-w, 0.5rem) + var(--split-rail-w, 0px))' }}
            title="返回顶部"
            aria-label="返回顶部"
            data-cursor-exempt
            data-ui-glass-chip=""
          >
            <ArrowUp className="w-5 h-5" />
          </button>
        )}

        {/* 右侧上一步/下一步浮动按钮 */}
        <div className="fixed top-1/2 -translate-y-1/2 z-40 flex flex-col gap-1" data-cursor-exempt
          style={{ right: 'calc(var(--page-rail-reserve-w, 0.5rem) + var(--split-rail-w, 0px))' }}>
          <button
            onClick={goBack}
            disabled={!canGoBack}
            className={`p-2 rounded-lg border transition-all ${
              canGoBack
                ? 'bg-surface-800/90 border-surface-600 text-surface-300 hover:text-white hover:bg-surface-700 hover:border-surface-500 shadow-lg'
                : 'bg-surface-800/40 border-surface-700/30 text-surface-600 cursor-not-allowed'
            }`}
            title="上一步"
            aria-label="上一步"
            data-ui-glass-chip=""
          >
            <ChevronLeft className="w-5 h-5" />
          </button>
          <button
            onClick={goForward}
            disabled={!canGoForward}
            className={`p-2 rounded-lg border transition-all ${
              canGoForward
                ? 'bg-surface-800/90 border-surface-600 text-surface-300 hover:text-white hover:bg-surface-700 hover:border-surface-500 shadow-lg'
                : 'bg-surface-800/40 border-surface-700/30 text-surface-600 cursor-not-allowed'
            }`}
            title="下一步"
            aria-label="下一步"
            data-ui-glass-chip=""
          >
            <ChevronRight className="w-5 h-5" />
          </button>
        </div>
      </main>
      <DevToolbar />
      <UpdateToast />
      <TerminalDock />
      {/* 卡片打开动画的浮层：必须挂在路由外面 —— 点卡片会 push 到详情页，
          列表页当场卸载，浮层放页面里会跟着没（见 CardOpenTransition.jsx 顶部说明） */}
      <CardOpenHost />
    </div>
  )


  return (
    <TerminalProvider>
      <ShareCardProvider>
      <div data-app-root="" className="relative bg-surface-950" style={wrapperStyle}>
        {/* 界面液态玻璃的环境光：固定铺在所有页面 / 侧栏后面，
            半透明玻璃面才有东西可以「透」。关闭玻璃时整层不显示。 */}
        <div className="ui-glass-ambient" aria-hidden="true" />
        <div className="relative z-[1] h-full">
        <AppShortcuts />
        {/* 顶部拖拽条 */}
      <div
        className="drag-region"
        style={{
          position: 'fixed', top: 0, left: isWin ? 0 : 72, right: 0,
          height: isWin ? WIN_TITLEBAR_HEIGHT : TITLEBAR_HEIGHT, zIndex: 100,
          display: 'flex', alignItems: 'center',
          justifyContent: 'flex-end', paddingRight: 4,
        }}
      >
        {isWin && <WinControls />}
      </div>
      {content}
      <SearchHighlightHost />
      <PageHelpOverlay
        open={pageHelpOpen}
        onClose={() => setPageHelpOpen(false)}
        pathname={location.pathname}
      />
      <GlobalWindows />
        </div>
    </div>
      </ShareCardProvider>
    </TerminalProvider>
  )
}

function GlobalWindows() {
  const { runningApps, closeApp, updateAppState, bringToFront, clearSelection } = useTerminal()
  const location = useLocation()
  // 全局搜索不是普通小程序：单独渲染成无标题栏的 Spotlight 浮层，
  // 点击遮罩空白处关闭；其余应用仍走可拖拽/缩放的 TerminalWindow。
  const searchApp = runningApps.find(app => app.id === 'search')
  const searchPage = searchApp?.state?.showOnPage || '/terminal'
  const searchVisible = !!searchApp
    && !searchApp.state?.hidden
    && (searchPage === '*' || searchPage === location.pathname)
  return (
    <>
      <Suspense fallback={null}>
      {runningApps.filter(app => app.id !== 'search').map(app => {
        const page = app.state?.showOnPage || '/terminal'
        const pageVisible = page === '*' || page === location.pathname
        return (
          <TerminalWindow
            key={app.id}
            app={app}
            state={app.state}
            zIndex={app.state?.zIndex}
            pageVisible={pageVisible}
            onClose={() => closeApp(app.id)}
            onHide={() => updateAppState(app.id, { hidden: true })}
            onUpdateState={(partial) => updateAppState(app.id, partial)}
            onFocus={() => bringToFront(app.id)}
            onClearSelection={clearSelection}
          />
        )
      })}
      </Suspense>
      {searchVisible && <SearchOverlay onClose={() => closeApp('search')} />}
    </>
  )
}

function WinControls() {
  const [isMax, setIsMax] = useState(false)

  useEffect(() => {
    window.electronAPI?.isMaximized().then(setIsMax).catch(() => {})
    const onResize = () => {
      window.electronAPI?.isMaximized().then(setIsMax).catch(() => {})
    }
    window.addEventListener('resize', onResize)
    return () => window.removeEventListener('resize', onResize)
  }, [])

  const btn = 'no-drag w-8 h-7 flex items-center justify-center text-surface-400 hover:text-white hover:bg-surface-700/60 rounded transition-colors'

  return (
    <div className="flex items-center gap-0.5">
      <button className={btn} onClick={() => window.electronAPI?.minimizeWindow()} title="最小化">
        <Minus className="w-3 h-3" />
      </button>
      <button className={btn} onClick={() => window.electronAPI?.maximizeWindow()} title={isMax ? '还原' : '最大化'}>
        <Square className="w-2.5 h-2.5" />
      </button>
      <button className={`${btn} hover:bg-red-500/40 hover:text-red-300`} onClick={() => window.electronAPI?.closeWindow()} title="关闭">
        <X className="w-3.5 h-3.5" />
      </button>
    </div>
  )
}