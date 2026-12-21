// ═════════════════════════════════════════════════════════════════
// ambientPause.mjs — 窗口不在前台时把环境光晕冻住
//
// 背景：界面 / 桌面那两层环境光晕（.ui-glass-ambient / .os-glass-ambient）
// 是几十秒一轮的极慢漂移。只要它在动，Chromium 每帧都要为页面上每个
// backdrop-filter 元素重算一遍样式（实测材料页 122 次/秒、空闲 GPU 3.7%）。
//
// 窗口被别的应用盖住 / 失焦时，这点动画没人看得到，却还在烧 GPU 与电池。
// 这里只做一件事：失焦或被遮住时给 <html> 挂 data-ambient-paused="1"，
// 由 index.css 把两层光晕的 animation-play-state 切成 paused；回来再摘掉。
// 结合 index.css 里已有的 html[data-animating='1'] 规则，重动画期间同样会冻住。
//
// 用 animation-play-state 而不是 animation:none：冻住的是当前位置，
// 解冻后从原处接着漂，不会「跳回起点」。位置差在几百毫秒里不到 1px。
// ═════════════════════════════════════════════════════════════════

/** <html> 上的暂停标记，index.css 按它切 animation-play-state */
export const AMBIENT_PAUSED_ATTR = 'data-ambient-paused'

/** 当前是否应该冻住环境光晕（隐藏 / 失焦 / 被遮住） */
export function shouldPauseAmbient(doc = typeof document === 'undefined' ? null : document) {
  if (!doc) return false
  if (doc.visibilityState && doc.visibilityState !== 'visible') return true
  if (typeof doc.hasFocus === 'function' && !doc.hasFocus()) return true
  return false
}

let refs = 0
let detach = null

/**
 * 安装监听：聚焦状态 / 可见性变化时同步 data-ambient-paused。
 * 幂等（多次调用共享一份监听、按引用计数卸载），返回卸载函数。
 */
export function installAmbientPause() {
  if (typeof window === 'undefined' || typeof document === 'undefined') return () => {}
  const root = document.documentElement
  if (!root) return () => {}

  const sync = () => {
    if (shouldPauseAmbient()) {
      if (root.getAttribute(AMBIENT_PAUSED_ATTR) !== '1') root.setAttribute(AMBIENT_PAUSED_ATTR, '1')
    } else if (root.hasAttribute(AMBIENT_PAUSED_ATTR)) {
      root.removeAttribute(AMBIENT_PAUSED_ATTR)
    }
  }

  if (!detach) {
    window.addEventListener('focus', sync)
    window.addEventListener('blur', sync)
    document.addEventListener('visibilitychange', sync)
    sync()
    detach = () => {
      window.removeEventListener('focus', sync)
      window.removeEventListener('blur', sync)
      document.removeEventListener('visibilitychange', sync)
      root.removeAttribute(AMBIENT_PAUSED_ATTR)
      detach = null
    }
  }
  refs++

  let released = false
  return () => {
    if (released) return
    released = true
    refs--
    if (refs <= 0 && detach) { refs = 0; detach() }
  }
}
