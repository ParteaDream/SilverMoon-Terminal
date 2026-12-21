import { useEffect } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'

function fallbackFor(pathname) {
  const parts = String(pathname || '').split('/').filter(Boolean)
  if (!parts.length) return null
  if (parts.length === 1) return '/'
  if (parts[0] === 'terminal' && parts.length > 1) return '/terminal'
  if (parts[0] === 'settings' && parts.length > 1) return '/settings'
  return `/${parts[0]}`
}

/** Edge-swipe back (iOS style) with an interactive page slide. */
export default function SwipeBack() {
  const navigate = useNavigate()
  const location = useLocation()

  useEffect(() => {
    let startX = 0
    let startY = 0
    let dx = 0
    let tracking = false
    let horizontal = false
    let committing = false
    let main = null
    let tabbar = null
    let commitTimer = 0
    const edge = 28

    const resetTabbar = () => {
      if (tabbar) tabbar.style.opacity = ''
    }

    const resetPage = (animated = true) => {
      resetTabbar()
      if (!main) return
      main.style.transition = animated ? 'transform .22s cubic-bezier(.2,.8,.2,1), opacity .22s' : 'none'
      main.style.transform = ''
      main.style.opacity = ''
      window.setTimeout(() => { if (main) main.style.transition = '' }, 240)
    }

    const onStart = event => {
      if (committing || event.touches.length !== 1) return
      if (!fallbackFor(location.pathname)) return
      const target = event.target
      if (target.closest?.('input, textarea, select, [contenteditable="true"], [data-no-swipe], .chip-row, .segmented, .month-strip, .image-strip, .wallpaper-strip, .game-table-scroll')) return
      const touch = event.touches[0]
      if (touch.clientX > edge) return
      startX = touch.clientX
      startY = touch.clientY
      dx = 0
      tracking = true
      horizontal = false
      main = document.querySelector('.app-main')
      tabbar = document.querySelector('.tabbar')
      if (main) main.style.transition = 'none'
    }

    const onMove = event => {
      if (!tracking || committing || event.touches.length !== 1) return
      const touch = event.touches[0]
      dx = Math.max(0, touch.clientX - startX)
      const dy = touch.clientY - startY
      if (!horizontal && dx > 10 && dx > Math.abs(dy) * 1.25) horizontal = true
      if (!horizontal) return
      if (event.cancelable) event.preventDefault()
      if (!main) main = document.querySelector('.app-main')
      if (!main) return
      main.style.transform = `translate3d(${dx}px, 0, 0)`
      main.style.opacity = String(Math.max(0.55, 1 - dx / 720))
      if (tabbar) tabbar.style.opacity = String(Math.max(0.15, 1 - dx / 260))
    }

    const onEnd = event => {
      if (!tracking) return
      tracking = false
      if (!horizontal || !main) {
        horizontal = false
        if (main) main.style.transition = ''
        resetTabbar()
        return
      }
      const touch = event.changedTouches?.[0]
      const finalDx = touch ? Math.max(dx, touch.clientX - startX) : dx
      const dy = touch ? touch.clientY - startY : 0
      horizontal = false
      if (finalDx < 88 || Math.abs(dy) > 70) {
        resetPage(true)
        return
      }
      const fallback = fallbackFor(location.pathname)
      if (!fallback) { resetPage(true); return }
      committing = true
      main.style.transition = 'transform .18s cubic-bezier(.2,.8,.2,1), opacity .18s'
      main.style.transform = 'translate3d(100vw, 0, 0)'
      main.style.opacity = '0'
      if (tabbar) tabbar.style.opacity = '0'
      commitTimer = window.setTimeout(() => {
        if (location.key && location.key !== 'default') navigate(-1)
        else navigate(fallback, { replace: true })
        window.setTimeout(() => { if (tabbar) tabbar.style.opacity = '' }, 60)
      }, 170)
    }

    const onCancel = () => {
      if (!tracking) return
      tracking = false
      horizontal = false
      resetPage(true)
    }

    window.addEventListener('touchstart', onStart, { passive: true })
    window.addEventListener('touchmove', onMove, { passive: false })
    window.addEventListener('touchend', onEnd, { passive: true })
    window.addEventListener('touchcancel', onCancel, { passive: true })
    return () => {
      window.clearTimeout(commitTimer)
      resetTabbar()
      window.removeEventListener('touchstart', onStart)
      window.removeEventListener('touchmove', onMove)
      window.removeEventListener('touchend', onEnd)
      window.removeEventListener('touchcancel', onCancel)
    }
  }, [location.key, location.pathname, navigate])

  return null
}
