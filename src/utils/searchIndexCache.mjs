// ═════════════════════════════════════════════════════════════════
// searchIndexCache.mjs — 全局搜索数据库索引的持久化缓存（IndexedDB）
//
// 为什么不再「每次打开搜索都扫一遍全库」：
//   全局搜索会把角色故事、书卷正文、BOSS 详情等长文本一起读进内存，扫描本身要发
//   十几个 SQL（含 GROUP_CONCAT），既慢又会和窗口动画抢主进程。改成手动编制一次、
//   把结果存进 IndexedDB，之后打开搜索只读缓存，不再碰数据库。
//
// 缓存内容：SEARCH_SOURCES 映射后的 DB 条目（纯对象，不含 React 图标）。
// 静态的板块/小程序/设置不缓存 —— 它们很小，每次在内存里现建。
//
// key 用数据库文件夹路径：切换基准库/数据库位置后自然读不到旧索引，
// 需要用户重新点一次「编制索引」。数据结构变更时 bump SEARCH_INDEX_VERSION。
// ═════════════════════════════════════════════════════════════════

export const SEARCH_INDEX_DB_NAME = 'silvermoon_search_index'
export const SEARCH_INDEX_STORE = 'index'
export const SEARCH_INDEX_VERSION = 5

/** 索引超过这个时间就提示重新编制（数据库持续更新，太久不重建会漏掉新词条） */
export const SEARCH_INDEX_STALE_MS = 7 * 24 * 60 * 60 * 1000

/** 上次编制时间是否已经过期；缺少 savedAt 也视为过期 */
export function isSearchIndexStale(savedAt, now = Date.now()) {
  const ts = Number(savedAt) || 0
  return !ts || now - ts > SEARCH_INDEX_STALE_MS
}

/** 距离上次编制过去了几天（用于提示文案；至少 1 天） */
export function searchIndexAgeDays(savedAt, now = Date.now()) {
  const ts = Number(savedAt) || 0
  if (!ts) return 0
  return Math.max(1, Math.floor((now - ts) / (24 * 60 * 60 * 1000)))
}

let _dbPromise = null

function openDb() {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null)
  if (_dbPromise) return _dbPromise
  _dbPromise = new Promise((resolve) => {
    let req
    try {
      req = indexedDB.open(SEARCH_INDEX_DB_NAME, 1)
    } catch (_) {
      resolve(null)
      return
    }
    req.onupgradeneeded = () => {
      const db = req.result
      if (!db.objectStoreNames.contains(SEARCH_INDEX_STORE)) {
        db.createObjectStore(SEARCH_INDEX_STORE, { keyPath: 'key' })
      }
    }
    req.onsuccess = () => {
      const db = req.result
      // 外部删除/升级数据库时主动断开，避免 deleteDatabase 被 blocked
      db.onversionchange = () => { try { db.close() } catch (_) {} ; _dbPromise = null }
      resolve(db)
    }
    req.onerror = () => resolve(null)
    req.onblocked = () => resolve(null)
  })
  return _dbPromise
}

/**
 * 读取某个数据库路径对应的索引。
 * @returns {Promise<{key:string,savedAt:number,items:Array}|null>}
 */
export async function loadSearchIndexCache(key) {
  const db = await openDb()
  if (!db) return null
  return new Promise((resolve) => {
    let req
    try {
      req = db.transaction(SEARCH_INDEX_STORE, 'readonly').objectStore(SEARCH_INDEX_STORE).get(key)
    } catch (_) {
      resolve(null)
      return
    }
    req.onsuccess = () => {
      const value = req.result
      if (!value || value.version !== SEARCH_INDEX_VERSION || !Array.isArray(value.items)) {
        resolve(null)
        return
      }
      resolve(value)
    }
    req.onerror = () => resolve(null)
  })
}

/**
 * 写入索引。保存失败不影响本次会话（内存里仍然可用）。
 * @returns {Promise<boolean>}
 */
export async function saveSearchIndexCache(key, items, savedAt = Date.now()) {
  const db = await openDb()
  if (!db) return false
  return new Promise((resolve) => {
    let tx
    try {
      tx = db.transaction(SEARCH_INDEX_STORE, 'readwrite')
      tx.objectStore(SEARCH_INDEX_STORE).put({
        key,
        version: SEARCH_INDEX_VERSION,
        savedAt,
        count: items.length,
        items,
      })
    } catch (_) {
      resolve(false)
      return
    }
    tx.oncomplete = () => resolve(true)
    tx.onerror = () => resolve(false)
    tx.onabort = () => resolve(false)
  })
}

export async function clearSearchIndexCache(key) {
  const db = await openDb()
  if (!db) return false
  return new Promise((resolve) => {
    let tx
    try {
      tx = db.transaction(SEARCH_INDEX_STORE, 'readwrite')
      tx.objectStore(SEARCH_INDEX_STORE).delete(key)
    } catch (_) {
      resolve(false)
      return
    }
    tx.oncomplete = () => resolve(true)
    tx.onerror = () => resolve(false)
    tx.onabort = () => resolve(false)
  })
}
