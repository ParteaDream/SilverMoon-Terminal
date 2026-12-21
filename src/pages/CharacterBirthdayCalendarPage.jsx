import { useEffect, useRef } from 'react'
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom'
import { useTerminal } from '../context/TerminalContext'

/**
 * 兼容入口：/characters/birthdays
 * 生日日历已经是终端小程序；旧链接进入后直接召唤「生日日历」窗口，
 * 再把底层路由换回角色列表，避免留下一个空页面。
 */
export default function CharacterBirthdayCalendarPage() {
  const { launchBirthday } = useTerminal()
  const [searchParams] = useSearchParams()
  const navigate = useNavigate()
  const location = useLocation()
  const launched = useRef(false)

  useEffect(() => {
    if (launched.current) return
    launched.current = true
    const month = Number(searchParams.get('month'))
    const focus = searchParams.get('focus') || ''
    const from = location.state?.from
    const target = typeof from === 'string' && from.startsWith('/') && from !== '/characters/birthdays'
      ? from
      : '/characters'
    launchBirthday({
      month: Number.isInteger(month) && month >= 1 && month <= 12 ? month : undefined,
      focus: focus || undefined,
    }, target)
    navigate(target, { replace: true })
  }, [launchBirthday, location.state, navigate, searchParams])

  return null
}
