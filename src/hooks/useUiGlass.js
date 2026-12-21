// ═════════════════════════════════════════════════════════════════
// useUiGlass.js — 全局界面级液态玻璃的 React 读侧
//
// 与 useOsGlass 同一套思路：useSyncExternalStore 直接吃 uiGlass.mjs 的
// 订阅与稳定快照；任何组件调用都会幂等地回灌 user.json 并把
// data-ui-glass / --ui-glass-* 写到 <html>。
//
// App 用 bootstrap 版：它不订阅状态，拖通透性滑杆时不会重渲染整棵路由树。
// 设置页的开关 / 滑杆用 useUiGlass()，需要实时状态做预览。
// ═════════════════════════════════════════════════════════════════
import { useEffect, useSyncExternalStore } from 'react'
import {
  applyUiGlassToDocument, getUiGlassSnapshot, hydrateUiGlass, subscribeUiGlass,
} from '../utils/uiGlass.mjs'

export function useUiGlass() {
  const state = useSyncExternalStore(subscribeUiGlass, getUiGlassSnapshot, getUiGlassSnapshot)

  useEffect(() => {
    hydrateUiGlass()
  }, [])

  useEffect(() => {
    applyUiGlassToDocument(state)
  }, [state])

  return state
}

/**
 * 只做「把主题写到 <html>」的引导，不返回状态、不触发所在组件重渲染。
 * App 用它 —— 设备上的所有界面样式都由 html 上的 data 属性驱动。
 */
export function useUiGlassBootstrap() {
  useEffect(() => {
    hydrateUiGlass()
    applyUiGlassToDocument(getUiGlassSnapshot())
    const off = subscribeUiGlass((next) => {
      applyUiGlassToDocument(next)
    })
    return () => { off() }
  }, [])
}

export default useUiGlass
