import ShenquGlyph, { SHENQU_APP_COLOR, SHENQU_APP_ICON_CLASS } from './shenqu/ShenquGlyph'
import {
  Calculator, FileText, FolderOpen, Settings2, Swords, Globe, Images, BarChart3, Landmark, LibraryBig, Star, Compass, Hourglass, LayoutGrid, Bot, Flame, Sparkles, Hammer, Search, Crosshair, Network, CalendarDays, BookOpen
} from 'lucide-react'

/**
 * 应用程序注册表 — 终端板块的权威定义。
 *
 * 这里只放静态元数据：id / 名称 / 图标 / 重要性 / 配色。
 * 不要往这里塞 React 组件：组件映射在 pages/TerminalPage.jsx 里单独维护，
 * 否则所有小程序又会被 eagerly import，启动拆包就失去意义。
 */
export const APPS = [
  { id: 'traincalc', name: '养成计算器', icon: Calculator, importance: 'important', placeholder: false, color: 'from-gray-700 to-orange-400', iconClass: 'text-white drop-shadow-md' },
  { id: 'betamemo', name: 'Beta备忘录', icon: FileText, importance: 'important', placeholder: false, color: 'from-white to-gray-100', iconClass: 'text-yellow-500 drop-shadow-sm' },
  { id: 'dragonsnake', name: '非完备证明', icon: Swords, importance: 'normal', placeholder: false, color: 'from-emerald-700 to-teal-400', iconClass: 'text-white drop-shadow-md' },
  { id: 'nightsoulrace', name: '归火圣夜巡礼', icon: Flame, importance: 'normal', placeholder: false, color: 'from-orange-600 to-amber-300', iconClass: 'text-white drop-shadow-md' },
  { id: 'worldtree', name: '世界树', icon: Globe, importance: 'important', placeholder: false, color: 'from-green-600 to-emerald-400', iconClass: 'text-white drop-shadow-sm' },
  { id: 'combatlab', name: '提瓦特实战分析局', icon: Crosshair, importance: 'important', placeholder: false, color: 'from-amber-600 to-rose-500', iconClass: 'text-white drop-shadow-md' },
  { id: 'album', name: '切片辖域·鸽', icon: Images, importance: 'normal', placeholder: false, color: 'from-pink-500 to-rose-600', iconClass: 'text-white drop-shadow-md' },
  { id: 'ratefetcher', name: 'RateFetcher', icon: BarChart3, importance: 'normal', placeholder: false, color: 'from-cyan-700 to-blue-400', iconClass: 'text-white drop-shadow-md' },
  { id: 'northlandbank', name: '北国银行', icon: Landmark, importance: 'important', placeholder: false, color: 'from-amber-700 to-yellow-500', iconClass: 'text-white drop-shadow-md' },
  { id: 'gachastation', name: '祈愿捕捉站', icon: Star, importance: 'important', placeholder: false, color: 'from-blue-600 to-cyan-400', iconClass: 'text-white drop-shadow-md' },
  { id: 'youyiqiyuan', name: '游逸奇缘', icon: Network, importance: 'important', placeholder: false, color: 'from-violet-600 to-fuchsia-400', iconClass: 'text-white drop-shadow-md' },
  { id: 'memoryhub', name: '摹忆中枢', icon: Compass, importance: 'important', placeholder: false, color: 'from-amber-500 to-yellow-400', iconClass: 'text-white drop-shadow-md' },
  { id: 'hourglass', name: '时之沙', icon: Hourglass, importance: 'normal', placeholder: false, color: 'from-indigo-600 to-violet-500', iconClass: 'text-white drop-shadow-md' },
  { id: 'simulanka', name: '希穆兰卡', icon: Sparkles, importance: 'normal', placeholder: false, color: 'from-fuchsia-500 to-sky-400', iconClass: 'text-white drop-shadow-md' },
  { id: 'wisehall', name: '智慧宫', icon: LibraryBig, importance: 'important', placeholder: false, color: 'from-indigo-900 to-amber-500', iconClass: 'text-amber-100 drop-shadow-md' },
  { id: 'xigouwanli', name: '析构万理', icon: Hammer, importance: 'normal', placeholder: false, color: 'from-slate-700 to-cyan-500', iconClass: 'text-white drop-shadow-md' },
  { id: 'shenquhuajian', name: '神区话鉴', icon: ShenquGlyph, importance: 'normal', placeholder: false, color: SHENQU_APP_COLOR, iconClass: SHENQU_APP_ICON_CLASS },
  { id: 'birthday', name: '生日日历', icon: CalendarDays, importance: 'normal', placeholder: false, color: 'from-rose-600 to-orange-300', iconClass: 'text-white drop-shadow-md' },
  { id: 'reader', name: '阅览', icon: BookOpen, importance: 'important', placeholder: false, color: 'from-slate-800 to-amber-300', iconClass: 'text-amber-50 drop-shadow-md' },
]

export const IMPORTANT_APP_IDS = APPS.filter((app) => app.importance === 'important').map((app) => app.id)

export function isImportantApp(app) {
  return app?.importance === 'important'
}

export const SYS_TOOLS = [
  { id: 'search', name: '全局搜索', icon: Search, system: true, color: 'from-sky-500 to-indigo-500', iconClass: 'text-white drop-shadow-md' },
  { id: 'ai', name: 'AI', icon: Bot, system: true, color: 'from-indigo-600 to-violet-500', iconClass: 'text-white drop-shadow-md' },
  { id: 'resources', name: '资源', icon: FolderOpen, system: true, color: 'from-blue-500 to-sky-300', iconClass: 'text-white drop-shadow-md' },
  { id: 'customize', name: '自定义', icon: Settings2, system: true, color: 'from-purple-500 to-pink-400', iconClass: 'text-white drop-shadow-md' },
  { id: 'library', name: '资源库', icon: LayoutGrid, system: true, color: 'from-slate-500 to-slate-300', iconClass: 'text-white drop-shadow-md' },
]

// 快捷键解析/匹配已迁移至 src/utils/keymap.mjs（全键盘适配基建 M0）。
// 此处保留重导出以兼容历史导入点；语义与实现完全一致。
export { parseShortcut, matchShortcut } from '../utils/keymap'
