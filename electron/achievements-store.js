'use strict'

/**
 * 成就目录运行时存储与同步。
 *
 * 层次：
 *   - 随包内置：src/data/achievements-zh.json（L1 快照，至少能保证离线可用）；
 *   - 用户更新：<userData>/achievements-zh.json（L3 用户数据，由本模块写入）；
 *   - 同步状态：<userData>/achievements-sync.json（冷却、失败退避、最后错误）。
 *
 * 设计约束：
 *   - 网络失败绝不能影响启动或清空已有目录；
 *   - 只有新数据校验通过、且数量不比当前少时才替换；
 *   - 自动检查有冷却时间，失败后按更短间隔重试；手动更新不受冷却限制。
 */

const fs = require('fs')
const path = require('path')
const core = require('./achievements-core')

const USER_FILE_NAME = 'achievements-zh.json'
const STATE_FILE_NAME = 'achievements-sync.json'
const AUTO_CHECK_INTERVAL_MS = 12 * 60 * 60 * 1000
const FAILURE_RETRY_MS = 60 * 60 * 1000
const DEFAULT_FETCH_TIMEOUT_MS = 45000
const DEFAULT_AUTO_DELAY_MS = 12000

const GITHUB_JSON_HEADERS = Object.freeze({
  Accept: 'application/vnd.github+json',
  'User-Agent': 'SilverMoon-Terminal',
  'X-GitHub-Api-Version': '2022-11-28',
})
const GITHUB_RAW_API_HEADERS = Object.freeze({
  Accept: 'application/vnd.github.raw+json',
  'User-Agent': 'SilverMoon-Terminal',
  'X-GitHub-Api-Version': '2022-11-28',
})

function emptyCatalog() {
  return {
    format: core.FORMAT,
    version: core.VERSION,
    source: core.REPO,
    sourceCommit: '',
    license: core.LICENSE,
    generatedAt: '',
    groups: [],
    achievements: [],
  }
}

function safeReadJson(filePath) {
  try {
    if (!fs.existsSync(filePath)) return { data: null, error: '文件不存在' }
    const text = fs.readFileSync(filePath, 'utf8')
    return { data: JSON.parse(text), error: '' }
  } catch (error) {
    return { data: null, error: error.message || String(error) }
  }
}

function atomicWriteFile(filePath, text) {
  const dir = path.dirname(filePath)
  fs.mkdirSync(dir, { recursive: true })
  const tmp = path.join(dir, `.${path.basename(filePath)}.${process.pid}.${Date.now()}.tmp`)
  let fd = null
  try {
    fd = fs.openSync(tmp, 'wx')
    fs.writeFileSync(fd, text)
    try { fs.fsyncSync(fd) } catch (_) {}
    fs.closeSync(fd)
    fd = null
    fs.renameSync(tmp, filePath)
  } catch (error) {
    try { if (fd !== null) fs.closeSync(fd) } catch (_) {}
    try { fs.unlinkSync(tmp) } catch (_) {}
    throw error
  }
}

function compareGeneratedAt(a, b) {
  const left = String(a || '')
  const right = String(b || '')
  if (left === right) return 0
  return left > right ? 1 : -1
}

function isCommitSha(value) {
  return /^[0-9a-f]{40}$/i.test(String(value || ''))
}

/**
 * 创建成就目录存储。
 * @param {{
 *   userDataDir: string,
 *   bundledPath?: string,
 *   fetchJson?: (url: string, timeoutMs?: number, headers?: Record<string,string>) => Promise<any>,
 *   fetchText?: (url: string, timeoutMs?: number, headers?: Record<string,string>) => Promise<string>,
 *   logger?: Pick<Console, 'warn' | 'info' | 'error'>,
 *   now?: () => number,
 *   env?: NodeJS.ProcessEnv,
 *   fetchTimeoutMs?: number,
 *   autoCheckIntervalMs?: number,
 *   failureRetryMs?: number,
 *   minAchievements?: number,
 *   minGroups?: number,
 *   minStages?: number,
 * }} options
 */
function createAchievementStore(options = {}) {
  const userDataDir = options.userDataDir
  if (!userDataDir) throw new Error('createAchievementStore 需要 userDataDir')
  const bundledPath = options.bundledPath
    || path.join(__dirname, '..', 'src', 'data', 'achievements-zh.json')
  const fetchJson = options.fetchJson
  const fetchText = options.fetchText
  const logger = options.logger || console
  const now = options.now || (() => Date.now())
  const env = options.env || process.env
  const fetchTimeoutMs = options.fetchTimeoutMs ?? DEFAULT_FETCH_TIMEOUT_MS
  const autoCheckIntervalMs = options.autoCheckIntervalMs ?? AUTO_CHECK_INTERVAL_MS
  const failureRetryMs = options.failureRetryMs ?? FAILURE_RETRY_MS
  const minAchievements = options.minAchievements ?? core.MIN_ACHIEVEMENTS
  const minGroups = options.minGroups ?? core.MIN_GROUPS
  const minStages = options.minStages ?? core.MIN_STAGES

  const userFilePath = path.join(userDataDir, USER_FILE_NAME)
  const stateFilePath = path.join(userDataDir, STATE_FILE_NAME)
  const listeners = new Set()
  let syncPromise = null
  let current = emptyCatalog()
  let currentSource = 'bundled'
  let currentLoadError = ''
  let currentMeta = null
  let syncState = loadSyncState()

  function loadSyncState() {
    const { data } = safeReadJson(stateFilePath)
    if (!data || typeof data !== 'object' || Array.isArray(data)) return {}
    return {
      lastAttemptAt: String(data.lastAttemptAt || ''),
      lastCheckAt: String(data.lastCheckAt || ''),
      lastSuccessAt: String(data.lastSuccessAt || ''),
      lastUpdatedAt: String(data.lastUpdatedAt || ''),
      lastCommit: String(data.lastCommit || ''),
      lastError: String(data.lastError || ''),
    }
  }

  function persistState() {
    try {
      atomicWriteFile(stateFilePath, JSON.stringify(syncState, null, 2))
    } catch (error) {
      logger.warn('[achievements] 写入同步状态失败:', error.message)
    }
  }

  function setState(patch) {
    syncState = { ...syncState, ...patch }
    persistState()
  }

  function buildMeta() {
    const stats = core.countStats(current)
    return {
      source: currentSource,
      commit: String(current.sourceCommit || ''),
      generatedAt: String(current.generatedAt || ''),
      achievements: stats.achievements,
      groups: stats.groups,
      stages: stats.stages,
      license: String(current.license || ''),
      upstream: String(current.source || core.REPO),
      upstreamUrl: `https://github.com/${core.REPO}`,
      loadError: currentLoadError || '',
      lastAttemptAt: syncState.lastAttemptAt || '',
      lastCheckAt: syncState.lastCheckAt || '',
      lastSuccessAt: syncState.lastSuccessAt || '',
      lastUpdatedAt: syncState.lastUpdatedAt || '',
      lastError: syncState.lastError || '',
    }
  }

  function loadCatalogFile(filePath) {
    const { data, error } = safeReadJson(filePath)
    if (!data) return { data: null, error: error || '文件不存在' }
    const validation = core.validateAchievementData(data, { minAchievements, minGroups, minStages })
    if (!validation.ok) return { data: null, error: validation.error }
    return { data, error: '' }
  }

  function load() {
    const bundled = loadCatalogFile(bundledPath)
    let chosen = bundled.data
    let source = 'bundled'
    let loadError = ''
    if (!bundled.data) {
      chosen = emptyCatalog()
      loadError = `内置成就数据不可用：${bundled.error}`
      logger.warn('[achievements]', loadError)
    }

    const user = loadCatalogFile(userFilePath)
    if (user.data) {
      const useUser = !bundled.data
        || compareGeneratedAt(user.data.generatedAt, bundled.data.generatedAt) >= 0
      if (useUser) {
        chosen = user.data
        source = 'user'
        loadError = ''
      }
    } else if (user.error && fs.existsSync(userFilePath)) {
      logger.warn('[achievements] 用户成就数据无效，已回退内置数据:', user.error)
    }

    current = chosen
    currentSource = source
    currentLoadError = loadError
    currentMeta = buildMeta()
  }

  function snapshotPayload() {
    return { catalog: current, meta: { ...currentMeta } }
  }

  function notify() {
    const payload = snapshotPayload()
    for (const listener of listeners) {
      try {
        listener(payload)
      } catch (error) {
        logger.warn('[achievements] 更新回调失败:', error.message)
      }
    }
  }

  function isAutoCheckDue() {
    const last = Date.parse(syncState.lastAttemptAt || '')
    if (!Number.isFinite(last)) return true
    const interval = syncState.lastError ? failureRetryMs : autoCheckIntervalMs
    return now() - last >= interval
  }

  async function resolveRemoteCommit(timeoutMs) {
    const urls = [
      `https://api.github.com/repos/${core.REPO}/commits?path=${encodeURIComponent(core.UPSTREAM_PATHS.index)}&per_page=1`,
      `https://api.github.com/repos/${core.REPO}/commits/main`,
    ]
    let lastError = null
    for (const url of urls) {
      try {
        const data = await fetchJson(url, timeoutMs, GITHUB_JSON_HEADERS)
        const first = Array.isArray(data) ? data[0] : data
        const sha = String(first?.sha || '')
        if (!isCommitSha(sha)) throw new Error('提交记录缺少 sha')
        return {
          commit: sha,
          date: first.commit?.committer?.date || first.commit?.author?.date || '',
          url: `https://github.com/${core.REPO}/commit/${sha}`,
        }
      } catch (error) {
        lastError = error
      }
    }
    throw new Error(`无法获取上游提交：${lastError?.message || '未知错误'}`)
  }

  async function fetchUpstreamPair(commit, timeoutMs) {
    const ref = commit || 'main'
    const candidates = []
    if (commit) {
      candidates.push({
        name: `raw@${commit.slice(0, 12)}`,
        url: pathName => `https://raw.githubusercontent.com/${core.REPO}/${commit}/${pathName}`,
        headers: {},
      })
    }
    candidates.push({
      name: 'raw@main',
      url: pathName => `https://raw.githubusercontent.com/${core.REPO}/main/${pathName}`,
      headers: {},
    })
    if (commit) {
      candidates.push({
        name: `jsdelivr@${commit.slice(0, 12)}`,
        url: pathName => `https://cdn.jsdelivr.net/gh/${core.REPO}@${commit}/${pathName}`,
        headers: {},
      })
    }
    candidates.push({
      name: `api-contents@${ref.slice(0, 12)}`,
      url: pathName => `https://api.github.com/repos/${core.REPO}/contents/${pathName}?ref=${encodeURIComponent(ref)}`,
      headers: GITHUB_RAW_API_HEADERS,
    })

    const errors = []
    for (const candidate of candidates) {
      try {
        const [indexText, mapText] = await Promise.all([
          fetchText(candidate.url(core.UPSTREAM_PATHS.index), timeoutMs, candidate.headers),
          fetchText(candidate.url(core.UPSTREAM_PATHS.text), timeoutMs, candidate.headers),
        ])
        return {
          rawAchievements: JSON.parse(indexText),
          textMap: JSON.parse(mapText),
        }
      } catch (error) {
        errors.push(`${candidate.name}: ${error.message}`)
      }
    }
    throw new Error(`无法下载上游成就数据：${errors.slice(0, 2).join('；')}`)
  }

  function skippedResult(reason) {
    return {
      success: true,
      updated: false,
      upToDate: false,
      skipped: true,
      reason,
      ...snapshotPayload(),
    }
  }

  async function runSync({ automatic, timeoutMs }) {
    if (automatic) {
      if (env.SILVERMOON_OFFLINE === '1' || env.MIYOUSHE_OFFLINE === '1') return skippedResult('offline')
      if (!isAutoCheckDue()) return skippedResult('cooldown')
    }
    if (typeof fetchJson !== 'function' || typeof fetchText !== 'function') {
      return { success: false, updated: false, upToDate: false, error: '缺少网络请求实现', ...snapshotPayload() }
    }

    setState({ lastAttemptAt: new Date(now()).toISOString() })
    try {
      const remote = await resolveRemoteCommit(timeoutMs)
      const currentCommit = String(current.sourceCommit || '')
      if (remote.commit === currentCommit && current.groups.length > 0) {
        const time = new Date(now()).toISOString()
        setState({
          lastCheckAt: time,
          lastSuccessAt: time,
          lastError: '',
          lastCommit: remote.commit,
        })
        currentMeta = buildMeta()
        return { success: true, updated: false, upToDate: true, ...snapshotPayload() }
      }

      const { rawAchievements, textMap } = await fetchUpstreamPair(remote.commit, timeoutMs)
      const currentStats = core.countStats(current)
      const thresholds = {
        minAchievements: Math.max(minAchievements, currentStats.achievements),
        minGroups: Math.max(minGroups, currentStats.groups),
        minStages: Math.max(minStages, currentStats.stages),
      }
      const next = core.transformAmosData(rawAchievements, textMap, {
        source: core.REPO,
        sourceCommit: remote.commit,
        license: core.LICENSE,
        generatedAt: new Date(now()).toISOString().slice(0, 10),
        ...thresholds,
      })
      const validation = core.validateAchievementData(next, { ...thresholds, requireCommit: true })
      if (!validation.ok) throw new Error(`上游成就数据校验失败：${validation.error}`)

      atomicWriteFile(userFilePath, JSON.stringify(next))
      const time = new Date(now()).toISOString()
      current = next
      currentSource = 'user'
      currentLoadError = ''
      setState({
        lastCheckAt: time,
        lastSuccessAt: time,
        lastUpdatedAt: time,
        lastError: '',
        lastCommit: remote.commit,
      })
      currentMeta = buildMeta()
      notify()
      return { success: true, updated: true, upToDate: false, ...snapshotPayload() }
    } catch (error) {
      const message = error?.message || String(error)
      const time = new Date(now()).toISOString()
      setState({ lastCheckAt: time, lastError: message })
      currentMeta = buildMeta()
      logger.warn('[achievements] 同步失败:', message)
      return { success: false, updated: false, upToDate: false, error: message, ...snapshotPayload() }
    }
  }

  function sync(syncOptions = {}) {
    if (syncPromise) return syncPromise
    const automatic = syncOptions.automatic === true && syncOptions.force !== true
    const timeoutMs = syncOptions.timeoutMs ?? fetchTimeoutMs
    syncPromise = runSync({ automatic, timeoutMs }).finally(() => {
      syncPromise = null
    })
    return syncPromise
  }

  function startAutoSync(startOptions = {}) {
    if (env.SILVERMOON_TEST_BACKGROUND === '1' || env.SILVERMOON_OFFLINE === '1') return null
    const delayMs = startOptions.delayMs ?? DEFAULT_AUTO_DELAY_MS
    const timer = setTimeout(() => {
      sync({ automatic: true }).catch((error) => {
        logger.warn('[achievements] 自动检查失败:', error?.message || String(error))
      })
    }, delayMs)
    if (typeof timer.unref === 'function') timer.unref()
    return timer
  }

  function onUpdate(listener) {
    if (typeof listener !== 'function') return () => {}
    listeners.add(listener)
    return () => listeners.delete(listener)
  }

  load()

  return {
    getSnapshot() {
      return snapshotPayload()
    },
    getMeta() {
      return { ...currentMeta }
    },
    sync,
    startAutoSync,
    onUpdate,
    isAutoCheckDue,
    paths: {
      bundled: bundledPath,
      userCatalog: userFilePath,
      state: stateFilePath,
    },
  }
}

module.exports = {
  USER_FILE_NAME,
  STATE_FILE_NAME,
  AUTO_CHECK_INTERVAL_MS,
  FAILURE_RETRY_MS,
  createAchievementStore,
}
