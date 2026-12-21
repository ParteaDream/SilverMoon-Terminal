import { NavLink } from 'react-router-dom'
import { Compass, Home, Search, Settings, TerminalSquare } from 'lucide-react'

const TABS = [
  { to: '/', label: '首页', icon: Home, end: true },
  { to: '/library', label: '资料', icon: Compass },
  { to: '/terminal', label: '终端', icon: TerminalSquare },
  { to: '/search', label: '搜索', icon: Search },
  { to: '/settings', label: '设置', icon: Settings },
]

export default function TabBar() {
  return (
    <nav className="tabbar" aria-label="主导航">
      {TABS.map(tab => {
        const Icon = tab.icon
        return (
          <NavLink key={tab.to} to={tab.to} end={tab.end} className={({ isActive }) => (isActive ? 'active' : '')}>
            <span className="tab-glow" />
            <Icon size={21} strokeWidth={1.9} />
            <span>{tab.label}</span>
          </NavLink>
        )
      })}
    </nav>
  )
}
