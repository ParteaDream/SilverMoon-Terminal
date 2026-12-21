// ═════════════════════════════════════════════════════════════════
// dataTracking.mjs — 数据追踪的纯比对逻辑
//
// 远程抓取留在主进程；本地清单由渲染进程用 dbQuery 读（会合并 user.db）。
// 这里只做「线上目录/版本 vs 本地」的判定，方便单测，不碰 React / IPC。
// ═════════════════════════════════════════════════════════════════

export const TRACKING_STATUSES = Object.freeze({
  NEW: 'new',
  PENDING: 'pending',
  REVISION: 'revision',
  LATEST: 'latest',
  BASELINE: 'baseline',
  UNKNOWN: 'unknown',
  RUNNING: 'running',
})

const MOON_VERSION = {
  '月之一': '6.0', '月之二': '6.1', '月之三': '6.2', '月之四': '6.3',
  '月之五': '6.4', '月之六': '6.5', '月之七': '6.6', '月之八': '6.7',
}

/** 书名 / 角色名归一化：去首尾书名号、空格与常见标点，避免 wiki 与本地写法不同被误报。 */
export function normalizeName(name) {
  return String(name || '')
    .trim()
    .replace(/^[《「『【\[]+|[》」』】\]]+$/g, '')
    .replace(/[\s·・\-—_:：,，.。!！?？'"“”‘’/\\]/g, '')
    .toLowerCase()
}

/** 版本号比较：3.0.0-beta 只取数字段；返回 -1 / 0 / 1。 */
export function compareVersions(a, b) {
  const parse = (value) => {
    const m = String(value || '').replace(/^v/i, '').match(/(\d+(?:\.\d+)*)/)
    return m ? m[1].split('.').map(Number) : []
  }
  const av = parse(a)
  const bv = parse(b)
  const len = Math.max(av.length, bv.length)
  for (let i = 0; i < len; i += 1) {
    const x = av[i] ?? 0
    const y = bv[i] ?? 0
    if (x !== y) return x > y ? 1 : -1
  }
  return 0
}

function toTime(value) {
  if (!value) return NaN
  const n = Date.parse(String(value))
  return Number.isNaN(n) ? NaN : n
}

/** 最新一期/最新日期的比较；支持 {date|timestamp|begin}、{version,phase}、{key}。 */
export function compareLatest(a, b) {
  if (!a && !b) return 0
  if (!a) return 1
  if (!b) return -1
  const at = toTime(a.timestamp || a.date || a.begin)
  const bt = toTime(b.timestamp || b.date || b.begin)
  if (!Number.isNaN(at) && !Number.isNaN(bt) && at !== bt) return at > bt ? 1 : -1
  if (a.version != null && b.version != null) {
    const cmp = compareVersions(a.version, b.version)
    if (cmp !== 0) return cmp
    const ap = Number(a.phase) || 0
    const bp = Number(b.phase) || 0
    if (ap !== bp) return ap > bp ? 1 : -1
    return 0
  }
  const ak = String(a.key || a.label || '')
  const bk = String(b.key || b.label || '')
  if (ak && bk) return ak.localeCompare(bk)
  return 0
}

export function parseWishHeader(header) {
  const text = String(header || '').trim()
  const abs = text.match(/^(\d+)\.(\d+)·第([一二三123])期$/)
  if (abs) {
    return {
      version: `${abs[1]}.${abs[2]}`,
      phase: { 一: 1, 二: 2, 三: 3, 1: 1, 2: 2, 3: 3 }[abs[3]] || 1,
    }
  }
  const moon = text.match(/^(月之[一二三四五六七八])·第([一二三123])期$/)
  if (moon) {
    return {
      version: MOON_VERSION[moon[1]] || '',
      phase: { 一: 1, 二: 2, 三: 3, 1: 1, 2: 2, 3: 3 }[moon[2]] || 1,
    }
  }
  return { version: '', phase: 0 }
}

function itemKey(source, item) {
  if (source.kind === 'nameCatalog') return normalizeName(item?.name)
  return String(item?.id ?? item?.name ?? '')
}

/** 快照只记录可重建的字段；失败项不要覆盖旧快照。 */
export function buildSnapshotEntry(source, remote) {
  const entry = { checkedAt: remote?.checkedAt || new Date().toISOString() }
  const items = Array.isArray(remote?.items) ? remote.items : null
  if (items) entry.remoteKeys = items.map(item => itemKey(source, item))
  if (remote?.latest) entry.latest = remote.latest
  if (remote?.revision) entry.revision = String(remote.revision)
  if (remote?.commit) entry.commit = String(remote.commit)
  if (remote?.tag) entry.tag = String(remote.tag)
  if (remote?.version) entry.version = String(remote.version)
  if (remote?.lastmod) entry.lastmod = String(remote.lastmod)
  if (Array.isArray(remote?.newFiles)) entry.newFiles = remote.newFiles.length
  return entry
}

function baseResult(status, detail = '', extra = {}) {
  return {
    status,
    newItems: [],
    pendingItems: [],
    localCount: 0,
    remoteCount: 0,
    detail,
    error: '',
    ...extra,
  }
}

function catalogResult(source, local, remote, previous) {
  const kind = source.kind
  const localItems = Array.isArray(local?.items) ? local.items : []
  const remoteItems = Array.isArray(remote?.items) ? remote.items : []
  if (!remoteItems.length) {
    return baseResult(TRACKING_STATUSES.UNKNOWN, '线上目录为空', { localCount: localItems.length })
  }
  const localKeys = new Set(localItems.map(item => itemKey(source, item)))
  const remoteView = remoteItems.map(item => ({ ...item, key: itemKey(source, item) }))
  const pendingItems = remoteView.filter(item => !localKeys.has(item.key))
  const previousKeys = Array.isArray(previous?.remoteKeys) ? new Set(previous.remoteKeys) : null
  const newItems = previousKeys ? remoteView.filter(item => !previousKeys.has(item.key)) : []

  let status = TRACKING_STATUSES.LATEST
  if (!previousKeys) status = pendingItems.length ? TRACKING_STATUSES.PENDING : TRACKING_STATUSES.BASELINE
  else if (newItems.length) status = TRACKING_STATUSES.NEW
  else if (pendingItems.length) status = TRACKING_STATUSES.PENDING

  const unit = source.itemLabel || '条'
  let detail = `本地 ${localItems.length} / 线上 ${remoteItems.length} ${unit}`
  if (pendingItems.length) detail += ` · 待补 ${pendingItems.length}`
  if (previousKeys && newItems.length) detail += ` · 本次新增 ${newItems.length}`

  return baseResult(status, detail, {
    newItems,
    pendingItems,
    localCount: localItems.length,
    remoteCount: remoteItems.length,
  })
}

function latestResult(local, remote) {
  if (!remote?.latest) return baseResult(TRACKING_STATUSES.UNKNOWN, '线上没有最新一期信息')
  const localLatest = local?.latest || null
  const remoteLatest = remote.latest
  const remoteLabel = remoteLatest.label || remoteLatest.name || remoteLatest.key || remoteLatest.date || '—'
  if (!localLatest) {
    return baseResult(TRACKING_STATUSES.PENDING, `本地无记录 · 线上 ${remoteLabel}`, {
      remoteCount: remote.count || 0,
    })
  }
  const cmp = compareLatest(remoteLatest, localLatest)
  const localLabel = localLatest.label || localLatest.key || localLatest.date || '—'
  const status = cmp > 0 ? TRACKING_STATUSES.NEW : TRACKING_STATUSES.LATEST
  return baseResult(status, `本地 ${localLabel} / 线上 ${remoteLabel}`, {
    newItems: cmp > 0 ? [remoteLatest] : [],
    localCount: local?.items?.length || 0,
    remoteCount: remote.count || 0,
  })
}

function revisionResult(local, remote) {
  const localRev = String(local?.revision || '')
  const remoteRev = String(remote?.revision || '')
  if (!remoteRev) return baseResult(TRACKING_STATUSES.UNKNOWN, '线上没有 revision')
  if (!localRev) {
    return baseResult(TRACKING_STATUSES.PENDING, `本地无 revision · 线上 ${remoteRev}`, {
      remoteCount: remote.count || 0,
    })
  }
  const status = localRev !== remoteRev ? TRACKING_STATUSES.REVISION : TRACKING_STATUSES.LATEST
  return baseResult(status, `本地 ${localRev} / 线上 ${remoteRev}`, {
    localCount: local?.count || 0,
    remoteCount: remote.count || 0,
  })
}

function timestampResult(local, remote) {
  const localDate = String(local?.lastSyncedAt || local?.timestamp || '')
  const remoteDate = String(remote?.lastmod || remote?.timestamp || '')
  if (!remoteDate) return baseResult(TRACKING_STATUSES.UNKNOWN, '线上没有 lastmod')
  if (!localDate) {
    return baseResult(TRACKING_STATUSES.PENDING, `本地无同步时间 · 线上 ${remoteDate}`, {
      remoteCount: remote.count || 0,
    })
  }
  const lt = toTime(localDate)
  const rt = toTime(remoteDate)
  const cmp = !Number.isNaN(lt) && !Number.isNaN(rt) ? (rt > lt ? 1 : rt < lt ? -1 : 0) : String(remoteDate).localeCompare(String(localDate))
  const status = cmp > 0 ? TRACKING_STATUSES.REVISION : TRACKING_STATUSES.LATEST
  return baseResult(status, `本地同步 ${localDate} / 线上 ${remoteDate}`, {
    localCount: local?.count || 0,
    remoteCount: remote.count || 0,
  })
}

function commitResult(local, remote) {
  const localCommit = String(local?.commit || '')
  const remoteCommit = String(remote?.commit || '')
  if (!remoteCommit) return baseResult(TRACKING_STATUSES.UNKNOWN, '线上没有提交信息')
  if (!localCommit) {
    return baseResult(TRACKING_STATUSES.PENDING, `本地无记录 · 线上 ${remoteCommit.slice(0, 8)}`)
  }
  const status = localCommit !== remoteCommit ? TRACKING_STATUSES.REVISION : TRACKING_STATUSES.LATEST
  return baseResult(status, `本地 ${localCommit.slice(0, 8)} / 线上 ${remoteCommit.slice(0, 8)}`)
}

function versionResult(local, remote) {
  const localVersion = String(local?.version || '')
  const remoteVersion = String(remote?.version || '')
  if (!remoteVersion) return baseResult(TRACKING_STATUSES.UNKNOWN, '线上没有版本号')
  if (!localVersion) {
    return baseResult(TRACKING_STATUSES.PENDING, `本地无版本 · 线上 v${remoteVersion}`)
  }
  const cmp = compareVersions(remoteVersion, localVersion)
  const status = cmp > 0 ? TRACKING_STATUSES.NEW : TRACKING_STATUSES.LATEST
  return baseResult(status, `本地 v${localVersion} / 线上 v${remoteVersion}`)
}

function releaseResult(local, remote, previous) {
  const tag = String(remote?.tag || '')
  if (!tag) return baseResult(TRACKING_STATUSES.UNKNOWN, '线上没有 release tag')
  const prevTag = String(previous?.tag || '')
  const status = !prevTag
    ? TRACKING_STATUSES.BASELINE
    : (prevTag !== tag ? TRACKING_STATUSES.NEW : TRACKING_STATUSES.LATEST)
  return baseResult(status, `最新 ${tag}`, { newItems: prevTag && prevTag !== tag ? [{ name: tag }] : [] })
}

function packResult(remote) {
  const files = Array.isArray(remote?.newFiles) ? remote.newFiles : []
  const total = Number(remote?.totalRemote) || 0
  const status = files.length ? TRACKING_STATUSES.NEW : TRACKING_STATUSES.LATEST
  return baseResult(status, files.length ? `新增 ${files.length} 个文件 / 线上 ${total} 个` : `已是最新 / 线上 ${total} 个`, {
    newItems: files.slice(0, 200).map(file => ({ name: file.path, size: file.size })),
    remoteCount: total,
  })
}

/**
 * 判定一个数据源。
 * @param source 元数据（kind/itemLabel/...）
 * @param local 本地清单
 * @param remote 主进程返回的线上数据（含 checkedAt）
 * @param previous 上一次快照项（可选）
 */
export function evaluateTrackingSource(source, local, remote, previous) {
  const checkedAt = remote?.checkedAt || new Date().toISOString()
  const kind = source?.kind
  let result
  if (kind === 'catalog' || kind === 'nameCatalog') result = catalogResult(source, local, remote, previous)
  else if (kind === 'latest') result = latestResult(local, remote)
  else if (kind === 'revision') result = revisionResult(local, remote)
  else if (kind === 'timestamp') result = timestampResult(local, remote)
  else if (kind === 'commit') result = commitResult(local, remote)
  else if (kind === 'version') result = versionResult(local, remote)
  else if (kind === 'release') result = releaseResult(local, remote, previous)
  else if (kind === 'pack') result = packResult(remote)
  else if (kind === 'unsupported') {
    result = baseResult(TRACKING_STATUSES.UNKNOWN, source.unsupportedReason || '暂未接入在线检查')
  } else {
    result = baseResult(TRACKING_STATUSES.UNKNOWN, '未知的数据源类型')
  }

  // 旅记正文缺失不计入“目录待补”，但仍是需要同步的内容；有新增章节时优先显示“本次新增”。
  const bodyMissing = Number(local?.bodyMissing) || 0
  if (kind === 'catalog' && bodyMissing > 0) {
    if (result.status === TRACKING_STATUSES.LATEST || result.status === TRACKING_STATUSES.BASELINE) {
      result.status = TRACKING_STATUSES.PENDING
    }
    result.detail = `${result.detail} · 正文缺 ${bodyMissing} 章`
  }

  return { ...result, checkedAt }
}

export function summarizeTrackingResults(results) {
  const counts = {
    new: 0, pending: 0, revision: 0, latest: 0, baseline: 0, unknown: 0, running: 0,
  }
  for (const result of Object.values(results || {})) {
    const status = result?.status
    if (status && counts[status] != null) counts[status] += 1
  }
  const total = Object.values(counts).reduce((sum, n) => sum + n, 0)
  return { counts, total, attention: counts.new + counts.pending + counts.revision }
}

export function trackingStatusText(source, status) {
  switch (status) {
    case TRACKING_STATUSES.NEW:
      return source?.kind === 'version' || source?.kind === 'release' ? '有新版本' : '本次新增'
    case TRACKING_STATUSES.PENDING: return '待补齐'
    case TRACKING_STATUSES.REVISION: return '有修订'
    case TRACKING_STATUSES.LATEST: return '已是最新'
    case TRACKING_STATUSES.BASELINE: return '已建立基线'
    case TRACKING_STATUSES.RUNNING: return '检测中'
    default: return '无法确认'
  }
}
