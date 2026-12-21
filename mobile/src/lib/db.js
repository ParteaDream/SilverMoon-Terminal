import initSqlJs from 'sql.js'

let database = null
let loading = null
const cache = new Map()

function baseUrl(path) {
  return new URL(path, document.baseURI).href
}

async function fetchWithProgress(url, onProgress) {
  const response = await fetch(url, { cache: 'no-store' })
  if (!response.ok) throw new Error(`无法载入数据库 (${response.status})`)
  const total = Number(response.headers.get('content-length')) || 0
  if (!response.body || !total) {
    const buffer = await response.arrayBuffer()
    return new Uint8Array(buffer)
  }
  const reader = response.body.getReader()
  const chunks = []
  let received = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    chunks.push(value)
    received += value.length
    onProgress?.(Math.min(1, received / total))
  }
  const out = new Uint8Array(received)
  let offset = 0
  for (const chunk of chunks) {
    out.set(chunk, offset)
    offset += chunk.length
  }
  return out
}

export async function loadDatabase(onProgress) {
  if (database) return database
  if (loading) return loading
  loading = (async () => {
    onProgress?.(0.02)
    const SQL = await initSqlJs({ locateFile: file => baseUrl(`vendor/${file}`) })
    const bytes = await fetchWithProgress(baseUrl('data/core.db'), ratio => onProgress?.(0.05 + ratio * 0.88))
    onProgress?.(0.96)
    database = new SQL.Database(bytes)
    // Warm the page cache a little; keeps the first list scroll smooth.
    try {
      database.exec('SELECT count(*) FROM characters')
    } catch (_) { /* noop */ }
    onProgress?.(1)
    return database
  })().catch(error => {
    loading = null
    throw error
  })
  return loading
}

export function isReady() {
  return Boolean(database)
}

export function query(sql, params = []) {
  if (!database) throw new Error('数据库尚未就绪')
  const stmt = database.prepare(sql)
  try {
    if (params.length) stmt.bind(params)
    const rows = []
    while (stmt.step()) rows.push(stmt.getAsObject())
    return rows
  } finally {
    stmt.free()
  }
}

export function queryCached(key, sql, params = []) {
  if (cache.has(key)) return cache.get(key)
  const rows = query(sql, params)
  cache.set(key, rows)
  return rows
}

export function invalidate(prefix = '') {
  for (const key of [...cache.keys()]) {
    if (!prefix || key.startsWith(prefix)) cache.delete(key)
  }
}

export function dbSizeLabel() {
  return database ? '本地资料库' : '未载入'
}
