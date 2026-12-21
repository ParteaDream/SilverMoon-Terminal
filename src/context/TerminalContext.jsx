import { createContext, useContext, useState, useCallback, useEffect } from 'react'
import { Calculator, FileText, FolderOpen, Settings2, Swords, Globe, Images, BarChart3, Landmark, LibraryBig, Star, Compass, Hourglass, Bot, Flame, Sparkles, Search, Crosshair, CalendarDays, BookOpen, Network } from 'lucide-react'
import ShenquGlyph, { SHENQU_APP_COLOR, SHENQU_APP_ICON_CLASS } from '../components/shenqu/ShenquGlyph'

const TerminalContext = createContext(null)

// 应用图标注册表（用于恢复序列化后的数据）
const APP_REGISTRY = {
  traincalc: { icon: Calculator, color: 'from-gray-700 to-orange-400', iconClass: 'text-white drop-shadow-md' },
  betamemo: { icon: FileText, color: 'from-white to-gray-100', iconClass: 'text-yellow-500 drop-shadow-sm' },
  dragonsnake: { icon: Swords, color: 'from-emerald-700 to-teal-400', iconClass: 'text-white drop-shadow-md' },
  nightsoulrace: { icon: Flame, color: 'from-orange-600 to-amber-300', iconClass: 'text-white drop-shadow-md' },
  worldtree: { icon: Globe, color: 'from-green-600 to-emerald-400', iconClass: 'text-white drop-shadow-sm' },
  combatlab: { icon: Crosshair, color: 'from-amber-600 to-rose-500', iconClass: 'text-white drop-shadow-md' },
  album: { icon: Images, color: 'from-pink-500 to-rose-600', iconClass: 'text-white drop-shadow-md' },
  ratefetcher: { icon: BarChart3, color: 'from-cyan-700 to-blue-400', iconClass: 'text-white drop-shadow-md' },
  northlandbank: { icon: Landmark, color: 'from-amber-700 to-yellow-500', iconClass: 'text-white drop-shadow-md' },
  gachastation: { icon: Star, color: 'from-blue-600 to-cyan-400', iconClass: 'text-white drop-shadow-md' },
  memoryhub: { icon: Compass, color: 'from-amber-500 to-yellow-400', iconClass: 'text-white drop-shadow-md' },
  hourglass: { icon: Hourglass, color: 'from-indigo-600 to-violet-500', iconClass: 'text-white drop-shadow-md' },
  simulanka: { icon: Sparkles, color: 'from-fuchsia-500 to-sky-400', iconClass: 'text-white drop-shadow-md' },
  shenquhuajian: { icon: ShenquGlyph, color: SHENQU_APP_COLOR, iconClass: SHENQU_APP_ICON_CLASS },
  wisehall: { icon: LibraryBig, color: 'from-indigo-900 to-amber-500', iconClass: 'text-amber-100 drop-shadow-md' },
  search: { icon: Search, color: 'from-sky-500 to-indigo-500', iconClass: 'text-white drop-shadow-md' },
  resources: { icon: FolderOpen, color: 'from-blue-500 to-sky-300', iconClass: 'text-white drop-shadow-md' },
  customize: { icon: Settings2, color: 'from-purple-500 to-pink-400', iconClass: 'text-white drop-shadow-md' },
  ai: { icon: Bot, color: 'from-indigo-600 to-violet-500', iconClass: 'text-white drop-shadow-md' },
}

function getDefaultPosition(index, appId) {
  const collapsed = localStorage.getItem('sidebar_collapsed') === '1'
  const sidebarW = collapsed ? 56 : 224
  const isCalc = appId === 'traincalc'
  const isMemo = appId === 'betamemo'
  const isSnake = appId === 'dragonsnake'
  const isRace = appId === 'nightsoulrace'
  const isWorldTree = appId === 'worldtree'
  const isAlbum = appId === 'album'
  const isRateFetcher = appId === 'ratefetcher'
  const isNorthlandBank = appId === 'northlandbank'
  const isGachaStation = appId === 'gachastation'
  const isYouyi = appId === 'youyiqiyuan'      // 游逸奇缘：关系画布 + 详情侧栏 + 播放器，需要宽窗
  const isMemoryHub = appId === 'memoryhub'
  const isHourglass = appId === 'hourglass'
  const isCustomize = appId === 'customize'
  const isAI = appId === 'ai'
  const isXigou = appId === 'xigouwanli'    // 解包台：左栏参数 + 右栏进度/结果，需要宽窗
  const isSimulanka = appId === 'simulanka'   // 祈愿模拟器：卡池横幅 + 十连网格需要宽窗
  const isShenqu = appId === 'shenquhuajian'  // 神区话鉴：可选区 + 五档排行板，需要宽窗
  const isWisehall = appId === 'wisehall'      // 智慧宫：双馆切换 + 阅读/时间线矩阵，需要最宽的窗
  const isCombatLab = appId === 'combatlab'   // 实战分析局：角色栏 + 配装编辑器 / 工作台，需要宽窗
  const isBirthday = appId === 'birthday'      // 生日日历：月历 + 当月/全年两个侧栏
  const isReader = appId === 'reader'          // 阅览：目录 + 正文 + 工具条
  const width = isCalc ? 460 : isMemo ? 900 : isSnake ? 520 : isRace ? 820 : isWorldTree ? 940 : isAlbum ? 860 : isRateFetcher ? 720 : isNorthlandBank ? 800 : isGachaStation ? 620 : isYouyi ? 1180 : isMemoryHub ? 960 : isHourglass ? 860 : isCustomize ? 560 : isAI ? 880 : isSimulanka ? 1100 : isShenqu ? 1120 : isXigou ? 1040 : isWisehall ? 1160 : isCombatLab ? 1180 : isBirthday ? 1080 : isReader ? 1180 : 600
  const height = isCalc ? 640 : isMemo ? 680 : isSnake ? 660 : isRace ? 820 : isWorldTree ? 700 : isAlbum ? 620 : isRateFetcher ? 640 : isNorthlandBank ? 660 : isGachaStation ? 620 : isYouyi ? 800 : isMemoryHub ? 700 : isHourglass ? 680 : isCustomize ? 620 : isAI ? 640 : isSimulanka ? 740 : isShenqu ? 760 : isXigou ? 680 : isWisehall ? 800 : isCombatLab ? 800 : isBirthday ? 760 : isReader ? 820 : 420
  // 宽窗类应用（北陆图书馆 / 实战分析局等）默认位置可能超出当前屏幕；
  // 初始位置必须夹在视口内，否则右侧内容会被窗口边缘裁掉。
  const maxLeft = Math.max(12, (window.innerWidth || 1440) - width - 12)
  const maxTop = Math.max(12, (window.innerHeight || 900) - height - 12)
  return {
    left: Math.min(sidebarW + 30 + index * 30, maxLeft),
    top: Math.min(50 + index * 30, maxTop),
    width,
    height,
  }
}

/**
 * 全屏窗口的内联 z-index 是 9999，普通窗口最高只到 998。任何「把某个应用
 * 带到前台」的入口都要先把同页面的其它全屏窗口还原，否则新窗口会被全屏层
 * 整个盖住（Dock / 资源库 / 全局搜索 / 材料来源跳转共用这一口径）。
 * 目标应用自己若是全屏则保留全屏，只处理其它应用。
 */
function leaveFullscreenFor(list, appId, targetPage = '/terminal') {
  if (!appId || appId === 'search') return list
  return list.map(app => {
    if (app.id === appId) return app
    if (!app.state?.fullscreen || app.state?.hidden) return app
    const pageOfApp = app.state.showOnPage || '/terminal'
    if (pageOfApp !== '*' && pageOfApp !== targetPage) return app
    return { ...app, state: { ...app.state, fullscreen: false } }
  })
}

export function TerminalProvider({ children }) {
  const [runningApps, setRunningApps] = useState([])
  const [nextZ, setNextZ] = useState(100)
  const [selectedAppIds, setSelectedAppIds] = useState([])
  // 图片查看器打开期间临时隐藏 Dock（计数式，支持多个查看器叠层）
  const [dockSuppressCount, setDockSuppressCount] = useState(0)

  // 启动时清除上次遗留的状态
  useEffect(() => {
    localStorage.removeItem('terminal_running_apps')
  }, [])

  const updateAppState = useCallback((appId, partial) => {
    setRunningApps(prev => prev.map(a =>
      a.id === appId ? { ...a, state: { ...a.state, ...partial } } : a
    ))
  }, [])

  const clearSelection = useCallback(() => setSelectedAppIds([]), [])

  const suppressDock = useCallback(() => setDockSuppressCount(c => c + 1), [])
  const releaseDock = useCallback(() => setDockSuppressCount(c => Math.max(0, c - 1)), [])

  const bringToFront = useCallback((appId) => {
    setNextZ(z => {
      // 上限 998：保证 Dock(200) 与资源库小窗(1000) 永远在窗口之上
      const nz = Math.min(z + 1, 998)
      setRunningApps(prev => prev.map(a =>
        a.id === appId ? { ...a, state: { ...a.state, zIndex: nz } } : a
      ))
      return nz
    })
  }, [])

  // 桌面启动 — 绑定到终端板块
  const launchApp = useCallback((app, extraData) => {
    setSelectedAppIds([])
    setRunningApps(prev => {
      const existing = prev.find(a => a.id === app.id)
      if (existing) {
        return prev.map(a => a.id === app.id
          ? { ...a, state: { ...a.state, hidden: false, showOnPage: '/terminal' }, data: extraData || a.data }
          : a
        )
      }
      const pos = getDefaultPosition(prev.length, app.id)
      const newApp = {
        ...app,
        data: extraData || null,
        state: {
          ...pos,
          hidden: false, fullscreen: false,
          zIndex: 100 + prev.length + 1,
          showOnPage: '/terminal',
        }
      }
      return [...prev, newApp]
    })
    setNextZ(z => {
      const nz = z + 1
      setRunningApps(prev => prev.map(a =>
        a.id === app.id ? { ...a, state: { ...a.state, zIndex: nz } } : a
      ))
      return nz
    })
  }, [])

  const closeApp = useCallback((appId) => {
    setRunningApps(prev => prev.filter(a => a.id !== appId))
    setSelectedAppIds(prev => prev.filter(id => id !== appId))
  }, [])

  // Dock 召唤 — 将应用带到当前板块
  //
  // 全屏窗口的内联 z-index 是 9999，普通窗口最高只到 998；如果直接召唤，
  // 新窗口会被全屏窗口整个盖住，表现为「点了 Dock 图标但什么都没发生」。
  // 因此召唤另一个应用时，先把当前页面的全屏窗口还原（Dock / 资源库 /
  // 全局搜索都走这一条路径）。召唤 search 叠层本身不需要还原全屏。
  const summonApp = useCallback((app, page) => {
    setSelectedAppIds([])
    const targetPage = page || '/terminal'
    setRunningApps(prev => {
      const existing = prev.find(a => a.id === app.id)
      if (existing) {
        return leaveFullscreenFor(prev.map(a => a.id === app.id
          ? { ...a, state: { ...a.state, hidden: false, showOnPage: targetPage } }
          : a
        ), app.id, targetPage)
      }
      const pos = getDefaultPosition(prev.length, app.id)
      const newApp = {
        ...app,
        state: {
          ...pos,
          hidden: false, fullscreen: false,
          zIndex: 100 + prev.length + 1,
          showOnPage: targetPage,
        }
      }
      return leaveFullscreenFor([...prev, newApp], app.id, targetPage)
    })
    setNextZ(z => {
      const nz = z + 1
      setRunningApps(prev => prev.map(a =>
        a.id === app.id ? { ...a, state: { ...a.state, zIndex: nz } } : a
      ))
      return nz
    })
  }, [])

  // 系统工具切换
  const toggleApp = useCallback((app) => {
    setSelectedAppIds([])
    setRunningApps(prev => {
      const existing = prev.find(a => a.id === app.id)
      if (existing) {
        if (existing.state?.hidden) {
          return prev.map(a => a.id === app.id
            ? { ...a, state: { ...a.state, hidden: false, showOnPage: '/terminal' } }
            : a
          )
        } else {
          return prev.map(a => a.id === app.id
            ? { ...a, state: { ...a.state, hidden: true } }
            : a
          )
        }
      }
      const pos = getDefaultPosition(prev.length, app.id)
      const newApp = {
        ...app,
        state: {
          ...pos,
          hidden: false, fullscreen: false,
          zIndex: 100 + prev.length + 1,
          showOnPage: '/terminal',
        }
      }
      return [...prev, newApp]
    })
    setNextZ(z => {
      const nz = z + 1
      setRunningApps(prev => prev.map(a =>
        a.id === app.id ? { ...a, state: { ...a.state, zIndex: nz } } : a
      ))
      return nz
    })
  }, [])

  const hasRunningNonSystem = runningApps.some(a => !a.system)

  // 从外部页面启动养成计算器并预选对象
  // target: 角色ID（数字/字符串，兼容旧调用）| { characterId } | { weaponId }
  const launchTrainCalc = useCallback((target, pagePath) => {
    const data = (target && typeof target === 'object')
      ? (target.weaponId ? { weaponId: Number(target.weaponId) } : { characterId: Number(target.characterId) })
      : { characterId: Number(target) }
    setSelectedAppIds([])
    const app = { id: 'traincalc', name: '养成计算器', icon: Calculator, placeholder: false, color: 'from-gray-700 to-orange-400', iconClass: 'text-white drop-shadow-md' }
    setRunningApps(prev => {
      const existing = prev.find(a => a.id === 'traincalc')
      if (existing) {
        return leaveFullscreenFor(prev.map(a => a.id === 'traincalc'
          ? { ...a, data, state: { ...a.state, hidden: false, showOnPage: pagePath } }
          : a
        ), 'traincalc', pagePath || '/terminal')
      }
      const pos = getDefaultPosition(prev.length, app.id)
      pos.width = 460; pos.height = 640 // 养成计算器窄高窗口
      return leaveFullscreenFor(
        [...prev, { ...app, data, state: { ...pos, hidden: false, fullscreen: false, zIndex: 100 + prev.length + 1, showOnPage: pagePath } }],
        'traincalc', pagePath || '/terminal',
      )
    })
    setNextZ(z => { const nz = z + 1; setRunningApps(prev => prev.map(a => a.id === 'traincalc' ? { ...a, state: { ...a.state, zIndex: nz } } : a)); return nz })
  }, [])

  // 从全局搜索 / 阅读页打开智慧宫；data: { module: 'northland' | 'moon', moonTab?, pageKey?, northland? }
  const launchWisehall = useCallback((data, pagePath) => {
    setSelectedAppIds([])
    const app = { id: 'wisehall', name: '智慧宫', icon: LibraryBig, placeholder: false, color: 'from-indigo-900 to-amber-500', iconClass: 'text-amber-100 drop-shadow-md' }
    setRunningApps(prev => {
      const existing = prev.find(a => a.id === 'wisehall')
      if (existing) {
        return leaveFullscreenFor(prev.map(a => a.id === 'wisehall'
          ? { ...a, data, state: { ...a.state, hidden: false, showOnPage: pagePath } }
          : a
        ), 'wisehall', pagePath || '/terminal')
      }
      const pos = getDefaultPosition(prev.length, 'wisehall')
      return leaveFullscreenFor(
        [...prev, { ...app, data, state: { ...pos, hidden: false, fullscreen: false, zIndex: 100 + prev.length + 1, showOnPage: pagePath } }],
        'wisehall', pagePath || '/terminal',
      )
    })
    setNextZ(z => {
      const nz = Math.min(z + 1, 998)
      setRunningApps(prev => prev.map(a => a.id === 'wisehall' ? { ...a, state: { ...a.state, zIndex: nz } } : a))
      return nz
    })
  }, [])

  // 打开 AI 并预填问题（阅读页「问 AI」使用；只预填，不自动发送）
  const launchAi = useCallback((data, pagePath) => {
    setSelectedAppIds([])
    const app = { id: 'ai', name: 'AI', icon: Bot, placeholder: false, system: true, color: 'from-indigo-600 to-violet-500', iconClass: 'text-white drop-shadow-md' }
    setRunningApps(prev => {
      const existing = prev.find(a => a.id === 'ai')
      if (existing) {
        return leaveFullscreenFor(prev.map(a => a.id === 'ai'
          ? { ...a, data, state: { ...a.state, hidden: false, showOnPage: pagePath } }
          : a
        ), 'ai', pagePath || '/terminal')
      }
      const pos = getDefaultPosition(prev.length, 'ai')
      return leaveFullscreenFor(
        [...prev, { ...app, data, state: { ...pos, hidden: false, fullscreen: false, zIndex: 100 + prev.length + 1, showOnPage: pagePath } }],
        'ai', pagePath || '/terminal',
      )
    })
    setNextZ(z => {
      const nz = Math.min(z + 1, 998)
      setRunningApps(prev => prev.map(a => a.id === 'ai' ? { ...a, state: { ...a.state, zIndex: nz } } : a))
      return nz
    })
  }, [])

  // 从外部页面启动摹忆中枢并定位到指定地图的标点（材料/圣遗物「获取来源」跳转）
  // data: { mapId, placementId?, worldX, worldY, markerName? }
  const launchMemoryHub = useCallback((data, pagePath) => {
    setSelectedAppIds([])
    const app = { id: 'memoryhub', name: '摹忆中枢', icon: Compass, placeholder: false, color: 'from-amber-500 to-yellow-400', iconClass: 'text-white drop-shadow-md' }
    setRunningApps(prev => {
      const existing = prev.find(a => a.id === 'memoryhub')
      if (existing) {
        return leaveFullscreenFor(prev.map(a => a.id === 'memoryhub'
          ? { ...a, data, state: { ...a.state, hidden: false, showOnPage: pagePath } }
          : a
        ), 'memoryhub', pagePath || '/terminal')
      }
      const pos = getDefaultPosition(prev.length, 'memoryhub')
      return leaveFullscreenFor(
        [...prev, { ...app, data, state: { ...pos, hidden: false, fullscreen: false, zIndex: 100 + prev.length + 1, showOnPage: pagePath } }],
        'memoryhub', pagePath || '/terminal',
      )
    })
    setNextZ(z => {
      const nz = z + 1
      setRunningApps(prev => prev.map(a => a.id === 'memoryhub' ? { ...a, state: { ...a.state, zIndex: nz } } : a))
      return nz
    })
  }, [])

  // 从世界树圣遗物分配建议打开实战分析局：带入当前面板 + 推荐配装
  const launchCombatLab = useCallback((data, pagePath) => {
    setSelectedAppIds([])
    const app = { id: 'combatlab', name: '提瓦特实战分析局', icon: Crosshair, placeholder: false, color: 'from-amber-600 to-rose-500', iconClass: 'text-white drop-shadow-md' }
    setRunningApps(prev => {
      const existing = prev.find(a => a.id === 'combatlab')
      if (existing) {
        return leaveFullscreenFor(prev.map(a => a.id === 'combatlab'
          ? { ...a, data, state: { ...a.state, hidden: false, showOnPage: pagePath } }
          : a
        ), 'combatlab', pagePath || '/terminal')
      }
      const pos = getDefaultPosition(prev.length, 'combatlab')
      return leaveFullscreenFor(
        [...prev, { ...app, data, state: { ...pos, hidden: false, fullscreen: false, zIndex: 100 + prev.length + 1, showOnPage: pagePath } }],
        'combatlab', pagePath || '/terminal',
      )
    })
    setNextZ(z => {
      const nz = z + 1
      setRunningApps(prev => prev.map(a => a.id === 'combatlab' ? { ...a, state: { ...a.state, zIndex: nz } } : a))
      return nz
    })
  }, [])

  // 通用「从任意页面召唤一个带数据的窗口」：生日日历 / 阅览 / 游逸奇缘共用。
  // 每次传入新 data 时带 __ts，保证应用内 effect 能识别「又一次打开请求」。
  const launchDedicated = useCallback((appDef, data, pagePath) => {
    const targetPage = pagePath || '/terminal'
    const payload = data ? { ...data, __ts: Date.now() } : data
    setSelectedAppIds([])
    setRunningApps(prev => {
      const existing = prev.find(a => a.id === appDef.id)
      if (existing) {
        return leaveFullscreenFor(prev.map(a => a.id === appDef.id
          ? { ...a, data: payload, state: { ...a.state, hidden: false, showOnPage: targetPage } }
          : a
        ), appDef.id, targetPage)
      }
      const pos = getDefaultPosition(prev.length, appDef.id)
      return leaveFullscreenFor(
        [...prev, { ...appDef, data: payload, state: { ...pos, hidden: false, fullscreen: false, zIndex: 100 + prev.length + 1, showOnPage: targetPage } }],
        appDef.id, targetPage,
      )
    })
    setNextZ(z => {
      const nz = z + 1
      setRunningApps(prev => prev.map(a => a.id === appDef.id ? { ...a, state: { ...a.state, zIndex: nz } } : a))
      return nz
    })
  }, [])

  const BIRTHDAY_APP = { id: 'birthday', name: '生日日历', icon: CalendarDays, placeholder: false, color: 'from-rose-600 to-orange-300', iconClass: 'text-white drop-shadow-md' }
  const READER_APP = { id: 'reader', name: '阅览', icon: BookOpen, placeholder: false, color: 'from-slate-800 to-amber-300', iconClass: 'text-amber-50 drop-shadow-md' }
  const YOUYI_APP = { id: 'youyiqiyuan', name: '游逸奇缘', icon: Network, placeholder: false, color: 'from-violet-600 to-fuchsia-400', iconClass: 'text-white drop-shadow-md' }

  const launchBirthday = useCallback((data, pagePath) => launchDedicated(BIRTHDAY_APP, data, pagePath), [launchDedicated])
  const launchReader = useCallback((data, pagePath) => launchDedicated(READER_APP, data, pagePath), [launchDedicated])
  const launchYouyi = useCallback((data, pagePath) => launchDedicated(YOUYI_APP, data, pagePath), [launchDedicated])

  return (
    <TerminalContext.Provider value={{
      runningApps,
      selectedAppIds, setSelectedAppIds, clearSelection,
      launchApp, closeApp, updateAppState,
      toggleApp, summonApp, bringToFront, launchTrainCalc, launchMemoryHub, launchCombatLab, launchWisehall, launchAi,
      launchBirthday, launchReader, launchYouyi,
      hasRunningNonSystem,
      dockSuppressed: dockSuppressCount > 0,
      suppressDock, releaseDock,
    }}>
      {children}
    </TerminalContext.Provider>
  )
}

export function useTerminal() {
  const ctx = useContext(TerminalContext)
  if (!ctx) throw new Error('useTerminal must be used within TerminalProvider')
  return ctx
}

/** 可选读取（无 Provider 时返回 null），供可脱离终端使用的通用组件调用 */
export function useTerminalOptional() {
  return useContext(TerminalContext)
}
