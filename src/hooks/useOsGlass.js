// ═════════════════════════════════════════════════════════════════
// useOsGlass.js — 终端级液态玻璃的 React 读侧
//
// 与 appearanceEffects 的读侧同一套思路：useSyncExternalStore 直接吃 osGlass.mjs 的
// 订阅与快照，快照只在真变了时换对象，因此可以作为 useMemo / memo 的稳定依赖。
//
// 任何组件调用本 hook 都会做两件事（都是幂等的）：
//   ① 首次挂载时从 user.json 回灌一次配置（hydrateOsGlass 内部有单例保护）；
//   ② 把 enabled / 通透性变量写到 <html>，CSS 侧统一按 data-os-glass 出样式。
// 这样 App 只调用一次就能覆盖 Dock / 窗口 / 资源库等所有全局浮层，
// CustomizationTool 再调用一次即可拿到实时状态做预览。
//
// ── 滚动降级（bootstrap 挂一次，全局生效）────────────────────────────
// 窗口内容区里还散落着吸顶表头 / 浮动 HUD 的 backdrop-blur。它们跟着内容滚，
// 每帧都要重新采样；滚动期间在 <html> 上挂 data-os-glass-scrolling='1'，
// 由 index.css 把内容区的工具类滤镜整体摘掉，停手 140ms 后恢复。
// 监听用捕获阶段（scroll 不冒泡），且只认落在 [data-os-glass-content] 里的滚动，
// 普通页面滚动不会误伤已经打开的小程序窗口。
// ═════════════════════════════════════════════════════════════════
import { useEffect, useSyncExternalStore } from 'react'
import {
  applyOsGlassToDocument, getOsGlassSnapshot, hydrateOsGlass, subscribeOsGlass,
} from '../utils/osGlass.mjs'
import { installAmbientPause } from '../utils/ambientPause.mjs'

/** 滚动停止多久后恢复滤镜（与 LiquidGlass 的卡片滚动降级同一口径） */
export const OS_GLASS_SCROLL_IDLE_MS = 140

/**
 * 安装全局滚动降级监听。返回卸载函数。
 * 独立导出是为了让 e2e / 单测可以直接驱动，而不必挂载整个 React 树。
 */
export function installOsGlassScrollGuard() {
  if (typeof window === 'undefined' || typeof document === 'undefined') return () => {}
  const root = document.documentElement
  let timer = 0

  const restore = () => {
    clearTimeout(timer)
    timer = 0
    root.removeAttribute('data-os-glass-scrolling')
  }

  const onScroll = (e) => {
    if (root.getAttribute('data-os-glass') !== 'on') return
    const target = e.target
    if (!target || typeof target.closest !== 'function') return
    // 只认小程序内容区（含其内部嵌套滚动容器）的滚动
    if (!target.closest('[data-os-glass-content]')) return
    if (root.getAttribute('data-os-glass-scrolling') !== '1') {
      root.setAttribute('data-os-glass-scrolling', '1')
    }
    clearTimeout(timer)
    timer = setTimeout(restore, OS_GLASS_SCROLL_IDLE_MS)
  }

  window.addEventListener('scroll', onScroll, { capture: true, passive: true })
  return () => {
    window.removeEventListener('scroll', onScroll, true)
    restore()
  }
}

export function useOsGlass() {
  const state = useSyncExternalStore(subscribeOsGlass, getOsGlassSnapshot, getOsGlassSnapshot)

  useEffect(() => {
    hydrateOsGlass()
  }, [])

  useEffect(() => {
    applyOsGlassToDocument(state)
  }, [state])

  return state
}

/**
 * 只做「把主题写到 <html>」的引导，不返回状态、不触发所在组件重渲染。
 * App 用它 —— App 一旦订阅状态，拖通透性滑杆时整棵路由树都会重渲染；
 * 需要读状态的组件（自定义面板 / 终端桌面）再用 useOsGlass()。
 */
export function useOsGlassBootstrap() {
  useEffect(() => {
    hydrateOsGlass()
    applyOsGlassToDocument(getOsGlassSnapshot())
    const offScrollGuard = installOsGlassScrollGuard()
    // 窗口失焦 / 被盖住时冻住环境光晕（同理只为省下每帧的样式重算，见 ambientPause.mjs）
    const offAmbientPause = installAmbientPause()
    const off = subscribeOsGlass((next) => {
      applyOsGlassToDocument(next)
      // 关掉玻璃时立刻摘掉滚动降级标记，别让它留在 <html> 上
      if (!next.enabled) document.documentElement.removeAttribute('data-os-glass-scrolling')
    })
    return () => { off(); offScrollGuard(); offAmbientPause() }
  }, [])
}

export default useOsGlass
