/**
 * trainCalcStore.js — 养成计算器状态持久化（user.db: traincalc_states）
 *
 * 需求：任何角色/武器计算页的输入值、进度条调整都要「即时保存」，
 * 以后任何时候打开该页面都能完全复原。
 *
 * 设计：
 *   · 打开计算器时一次性 loadAllStates() 进内存缓存，之后同步读取，避免逐条 IPC；
 *   · 每次改动先更新缓存，再 debounce(300ms) 批量写盘 —— 交互无延迟，掉电最多丢 300ms；
 *   · 组件卸载 / 窗口关闭时 flushStates() 立即落盘；
 *   · 浏览器调试（无 electronAPI）时退化为 localStorage。
 *
 * key 约定：'char_<charId>' / 'weapon_<weaponId>' / 'ui'
 */

const FLUSH_DELAY = 300
const LS_PREFIX = 'traincalc_state:'

let cache = null
let loaded = false
let loading = null
let timer = null
const dirty = new Set()

const hasIpc = () => typeof window !== 'undefined' && !!window.electronAPI?.trainCalcStateSave
const lsKey = key => `${LS_PREFIX}${key}`

function readLocal(key) {
  try {
    const raw = localStorage.getItem(lsKey(key))
    return raw ? JSON.parse(raw) : null
  } catch (_) { return null }
}

function writeLocal(key, state) {
  try { localStorage.setItem(lsKey(key), JSON.stringify(state)) } catch (_) {}
}

/** 载入全部状态进缓存（重复调用只真正执行一次） */
export async function loadAllStates() {
  if (loaded) return cache
  if (loading) return loading
  loading = (async () => {
    let states = {}
    try {
      if (hasIpc()) {
        const res = await window.electronAPI.trainCalcStateLoadAll()
        if (res?.success) states = res.states || {}
      } else if (typeof localStorage !== 'undefined') {
        for (let i = 0; i < localStorage.length; i++) {
          const k = localStorage.key(i)
          if (k && k.startsWith(LS_PREFIX)) {
            const key = k.slice(LS_PREFIX.length)
            const v = readLocal(key)
            if (v) states[key] = v
          }
        }
      }
    } catch (e) {
      console.warn('[trainCalcStore] load failed:', e)
    }
    cache = states
    loaded = true
    loading = null
    return cache
  })()
  return loading
}

/** 同步读取某个 key 的状态（缓存未就绪时返回 null） */
export function getState(key) {
  if (!key) return null
  if (!loaded) return hasIpc() ? null : readLocal(key)
  return cache?.[key] || null
}

async function flushNow() {
  if (timer) { clearTimeout(timer); timer = null }
  const keys = [...dirty]
  dirty.clear()
  if (!keys.length || !cache) return
  for (const key of keys) {
    const state = cache[key]
    if (state == null) continue
    try {
      if (hasIpc()) await window.electronAPI.trainCalcStateSave(key, state)
      else writeLocal(key, state)
    } catch (e) {
      console.warn('[trainCalcStore] save failed:', key, e)
    }
  }
}

function schedule() {
  if (timer) return
  timer = setTimeout(() => { timer = null; flushNow() }, FLUSH_DELAY)
}

/** 写入并安排落盘（交互路径调用，同步返回） */
export function saveState(key, state) {
  if (!key || !state) return
  if (!cache) cache = {}
  cache[key] = state
  dirty.add(key)
  schedule()
}

/** 立即落盘（组件卸载 / 窗口关闭） */
export function flushStates() {
  return flushNow()
}

/** 删除某个实体的状态（重置用） */
export function clearState(key) {
  if (cache) delete cache[key]
  dirty.delete(key)
  try {
    if (hasIpc()) window.electronAPI.trainCalcStateClear(key)
    else localStorage.removeItem(lsKey(key))
  } catch (_) {}
}

/** 仅清除缓存（配合 flushStates 用于测试） */
export function _resetCache() {
  cache = null
  loaded = false
  loading = null
  dirty.clear()
  if (timer) { clearTimeout(timer); timer = null }
}

/** 实体 key */
export function entityKeyFor(mode, id) {
  if (!id) return null
  return `${mode === 'weapon' ? 'weapon' : 'char'}_${id}`
}

export const UI_KEY = 'ui'

if (typeof window !== 'undefined') {
  window.addEventListener('beforeunload', () => { flushNow() })
}
