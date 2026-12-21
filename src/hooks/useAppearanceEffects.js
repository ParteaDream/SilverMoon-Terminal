// ═════════════════════════════════════════════════════════════════
// useAppearanceEffects.js — 角色板块「外观」效果的 React 读侧
//
// useSyncExternalStore 直接吃 appearanceEffects.mjs 的订阅与稳定快照。
// 首次挂载时从 user.json 回灌一次（模块内单例保护），之后所有读侧组件共享。
// ═════════════════════════════════════════════════════════════════
import { useEffect, useSyncExternalStore } from 'react'
import {
  getAppearanceSnapshot, hydrateAppearance, subscribeAppearance,
} from '../utils/appearanceEffects.mjs'

export function useAppearanceEffects() {
  const state = useSyncExternalStore(subscribeAppearance, getAppearanceSnapshot, getAppearanceSnapshot)
  useEffect(() => { hydrateAppearance() }, [])
  return state
}

export default useAppearanceEffects
