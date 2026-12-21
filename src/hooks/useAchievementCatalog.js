import { useSyncExternalStore } from 'react'
import bundledAchievementData from '../data/achievements-zh.json'

/**
 * 成就参考目录（运行时同步）。
 *
 * 首屏先用随包内置的成就 JSON 渲染；主进程从 userData 读到的已更新目录
 * 通过 `achievements-load` 返回，后台同步成功后广播 `achievements-catalog-updated`。
 * 模块级单例 + useSyncExternalStore，保证世界树、成就面板与数据追踪看到同一份目录。
 */

const UPSTREAM_REPO = 'YuehaiTeam/amos-data'

function countStages(catalog) {
  const list = Array.isArray(catalog?.achievements) ? catalog.achievements : []
  return list.reduce((sum, item) => sum + (Array.isArray(item?.stages) ? item.stages.length : 0), 0)
}

function buildMeta(catalog, previous = null) {
  const list = Array.isArray(catalog?.achievements) ? catalog.achievements : []
  const groups = Array.isArray(catalog?.groups) ? catalog.groups : []
  return {
    source: previous?.source || 'bundled',
    commit: String(catalog?.sourceCommit || ''),
    generatedAt: String(catalog?.generatedAt || ''),
    achievements: list.length,
    groups: groups.length,
    stages: countStages(catalog),
    license: String(catalog?.license || ''),
    upstream: String(catalog?.source || UPSTREAM_REPO),
    upstreamUrl: `https://github.com/${UPSTREAM_REPO}`,
    loadError: String(previous?.loadError || ''),
    lastAttemptAt: String(previous?.lastAttemptAt || ''),
    lastCheckAt: String(previous?.lastCheckAt || ''),
    lastSuccessAt: String(previous?.lastSuccessAt || ''),
    lastUpdatedAt: String(previous?.lastUpdatedAt || ''),
    lastError: String(previous?.lastError || ''),
  }
}

let state = {
  catalog: bundledAchievementData,
  meta: buildMeta(bundledAchievementData),
  loaded: false,
  syncing: false,
  error: '',
  notice: '',
}
let initialized = false
let pendingSync = null
const listeners = new Set()

function emit() {
  for (const listener of listeners) listener()
}

function setState(patch) {
  state = { ...state, ...patch }
  emit()
}

function subscribe(listener) {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

function getSnapshot() {
  return state
}

function applyCatalog(catalog, meta, extra = {}) {
  if (!catalog) return
  setState({
    catalog,
    meta: meta || buildMeta(catalog, state.meta),
    loaded: true,
    ...extra,
  })
}

function init() {
  if (initialized) return
  initialized = true
  const api = typeof window !== 'undefined' ? window.electronAPI : null
  if (!api) return

  if (typeof api.onAchievementsCatalogUpdated === 'function') {
    api.onAchievementsCatalogUpdated((payload) => {
      if (!payload || !payload.catalog) return
      const previousCommit = state.meta.commit
      const nextCommit = String(payload.catalog.sourceCommit || '')
      applyCatalog(payload.catalog, payload.meta, {
        error: '',
        notice: previousCommit && nextCommit && previousCommit !== nextCommit
          ? '成就数据已更新到最新版本'
          : state.notice,
      })
    })
  }

  if (typeof api.achievementsLoad === 'function') {
    api.achievementsLoad()
      .then((result) => {
        if (!result?.success || !result.catalog) {
          if (result?.error) setState({ error: result.error })
          return
        }
        applyCatalog(result.catalog, result.meta)
      })
      .catch((error) => {
        setState({ error: error?.message || String(error) })
      })
  }
}

function syncAchievements() {
  init()
  if (pendingSync) return pendingSync
  const api = typeof window !== 'undefined' ? window.electronAPI : null
  if (!api || typeof api.achievementsSync !== 'function') {
    const error = '当前环境不支持在线更新成就数据'
    setState({ error, notice: '' })
    return Promise.resolve({ success: false, error })
  }
  setState({ syncing: true, error: '', notice: '正在检查成就数据更新…' })
  pendingSync = api.achievementsSync()
    .then((result) => {
      if (!result?.success) {
        const error = result?.error || '更新成就数据失败'
        setState({ syncing: false, error, notice: '' })
        return result || { success: false, error }
      }
      applyCatalog(result.catalog, result.meta, {
        syncing: false,
        error: '',
      })
      setState({
        notice: result.updated
          ? '已更新到最新成就数据'
          : result.upToDate
            ? '已是最新成就数据'
            : result.skipped
              ? '当前未执行更新'
              : '成就数据检查完成',
      })
      return result
    })
    .catch((error) => {
      const message = error?.message || String(error)
      setState({ syncing: false, error: message, notice: '' })
      return { success: false, error: message }
    })
    .finally(() => {
      pendingSync = null
    })
  return pendingSync
}

export default function useAchievementCatalog() {
  init()
  const snapshot = useSyncExternalStore(subscribe, getSnapshot, getSnapshot)
  return { ...snapshot, sync: syncAchievements }
}

export { syncAchievements }
