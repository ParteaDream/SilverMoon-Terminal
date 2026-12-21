'use strict'

/**
 * 米游社版本与 DS salt 自适配。
 *
 * 米游社 App 大约每 1~2 周发一次版，每次发版通常伴随一套新的 DS salt；
 * 但只要旧版本（版本 + salt 配对）还能被接口接受，就不必跟着每次发版改代码。
 * 这里做三件事：
 *   1. 内置一组已验证可用的 (版本, salt) profile；
 *   2. 启动 / 登录时从 App Store 与社区上游配置自动刷新最新版本号与 salt 表，
 *      结果缓存到数据库（长时间离线也能复用上次结果）；
 *   3. 请求层按 profile 顺序自动回退，并在登录态失效时用 stoken 自动换新凭据。
 *
 * 环境变量 MIYOUSHE_OFFLINE=1 可完全跳过网络刷新（测试或离线排查用）。
 */

const ITUNES_LOOKUP_URL = 'https://itunes.apple.com/lookup?id=1470182559&country=cn'
const UPSTREAM_SETTINGS_URLS = [
  'https://raw.githubusercontent.com/Womsxd/MihoyoBBSTools/master/setting.py',
  'https://cdn.jsdelivr.net/gh/Womsxd/MihoyoBBSTools@master/setting.py',
]
const CACHE_KEY = 'mihoyo_auth_config_v1'
const CACHE_TTL_MS = 12 * 60 * 60 * 1000
const FAILURE_RETRY_MS = 60 * 60 * 1000
const FETCH_TIMEOUT_MS = 4000

const BUNDLED_APP_VERSION = '2.121.0'
/** HYPContainer 是米游社 App 内的容器版本，与 App 版本号不同步；旧的 1.1.4.133 仍可用，留作兜底 */
const BUNDLED_HYP_VERSIONS = ['1.3.3.182', '1.1.4.133']

/**
 * 内置 profile：最新已知可用的一套在前，旧的 2.95.1 作为兜底。
 * 这些 salt 来源：UIGF 接口文档 / BennettChina/mihoyo-login 2.120.0 配置。
 */
const BUNDLED_PROFILES = [
  {
    version: '2.120.0',
    source: 'bundled',
    salts: {
      x4: 'xV8v4Qu54lUKrEYFZkJhB8cuOh9Asafs',
      x6: 't0qEgfub6cvueAPgR5m9aQWWVciEer7v',
      lk2: '889d885a0eaf7c0188237957232f3982',
      k2: '556f72237e1afa7b2ae61ca859441f11',
      web: '4751cb5557bfad5e249e58462c39fb0a',
      prod: 'JwYDpKvLj6MrMqqYU6jTKF17KNO2PXoS',
    },
  },
  {
    version: '2.95.1',
    source: 'bundled-legacy',
    salts: {
      x4: 'xV8v4Qu54lUKrEYFZkJhB8cuOh9Asafs',
      x6: 't0qEgfub6cvueAPgR5m9aQWWVciEer7v',
      lk2: 't0qEgfub6kuefrUSD8VkOjRLQ4IfDqId',
      k2: 't0qEgfub6kuefrUSD8VkOjRLQ4IfDqId',
      web: '4751cb5557bfad5e249e58462c39fb0a',
      prod: 'JwYDpKvLj6MrMqqYU6jTKF17KNO2PXoS',
    },
  },
]

const SALT_KEYS = ['x4', 'x6', 'lk2', 'k2', 'web', 'prod']

let cacheAdapter = { load: () => null, save: () => {} }
let state = { config: null, refreshing: null, lastAttempt: 0, lastError: '' }

function isVersionString(value) {
  return typeof value === 'string' && /^\d+\.\d+\.\d+$/.test(value)
}

function isSalt(value) {
  return typeof value === 'string' && /^[A-Za-z0-9]{32}$/.test(value)
}

function compareVersionsDesc(a, b) {
  const pa = String(a).split('.').map(Number)
  const pb = String(b).split('.').map(Number)
  for (let i = 0; i < 3; i += 1) {
    const diff = (pb[i] || 0) - (pa[i] || 0)
    if (diff) return diff
  }
  return 0
}

function sanitizeProfile(profile) {
  if (!profile || !isVersionString(profile.version)) return null
  const salts = {}
  for (const key of SALT_KEYS) {
    if (isSalt(profile.salts?.[key])) salts[key] = profile.salts[key]
  }
  if (!salts.x4 || !salts.prod) return null
  if (!salts.x6) salts.x6 = salts.x4
  if (!salts.web) salts.web = salts.x4
  if (!salts.lk2) salts.lk2 = salts.x6
  if (!salts.k2) salts.k2 = salts.x6
  return {
    version: profile.version,
    source: profile.source || 'remote',
    salts,
  }
}

/** 合并多组 profile：同版本合并 salt，按版本号从新到旧排序 */
function mergeProfiles(...lists) {
  const byVersion = new Map()
  for (const list of lists) {
    for (const raw of list || []) {
      if (!raw || !isVersionString(raw.version)) continue
      const prev = byVersion.get(raw.version) || {
        version: raw.version,
        source: raw.source || 'remote',
        salts: {},
      }
      const salts = { ...prev.salts }
      for (const key of SALT_KEYS) {
        if (isSalt(raw.salts?.[key])) salts[key] = raw.salts[key]
      }
      byVersion.set(raw.version, {
        version: raw.version,
        source: raw.source || prev.source,
        salts,
      })
    }
  }
  return [...byVersion.values()]
    .map(sanitizeProfile)
    .filter(Boolean)
    .sort((a, b) => compareVersionsDesc(a.version, b.version))
}

function defaultConfig() {
  return {
    appVersion: BUNDLED_APP_VERSION,
    releaseDate: '',
    profiles: mergeProfiles(BUNDLED_PROFILES),
    hypVersions: [...BUNDLED_HYP_VERSIONS],
    fetchedAt: 0,
    source: 'bundled',
  }
}

function parseCachedConfig(raw) {
  try {
    const data = typeof raw === 'string' ? JSON.parse(raw) : raw
    if (!data || typeof data !== 'object') return null
    const profiles = mergeProfiles(BUNDLED_PROFILES, data.profiles || [])
    const hypVersions = Array.isArray(data.hypVersions)
      ? data.hypVersions.filter((v) => typeof v === 'string' && v)
      : []
    return {
      appVersion: isVersionString(data.appVersion) ? data.appVersion : BUNDLED_APP_VERSION,
      releaseDate: typeof data.releaseDate === 'string' ? data.releaseDate : '',
      profiles,
      hypVersions: [...new Set([...hypVersions, ...BUNDLED_HYP_VERSIONS])],
      fetchedAt: Number.isFinite(data.fetchedAt) ? data.fetchedAt : 0,
      source: data.source || 'cache',
    }
  } catch (_) {
    return null
  }
}

function loadConfig() {
  if (state.config) return state.config
  let cached = null
  try {
    cached = parseCachedConfig(cacheAdapter.load(CACHE_KEY))
  } catch (_) {}
  state.config = cached || defaultConfig()
  return state.config
}

/**
 * 注册持久化缓存适配器（主进程传入 getAppIdentity / setAppIdentity）。
 * @param {{load: (key: string) => string|null, save: (key: string, value: string) => void}} adapter
 */
function setAuthConfigCache(adapter) {
  cacheAdapter = {
    load: typeof adapter?.load === 'function' ? adapter.load : () => null,
    save: typeof adapter?.save === 'function' ? adapter.save : () => {},
  }
  state.config = null
}

async function fetchWithTimeout(url, fetchImpl, asText) {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS)
  try {
    const resp = await fetchImpl(url, {
      method: 'GET',
      headers: { Accept: asText ? 'text/plain' : 'application/json' },
      signal: controller.signal,
    })
    if (!resp || !resp.ok) throw new Error(`HTTP ${resp?.status || 'error'}`)
    return asText ? await resp.text() : await resp.json()
  } finally {
    clearTimeout(timer)
  }
}

/** 解析 App Store 查询结果 */
function parseAppleLookup(data) {
  const item = Array.isArray(data?.results) ? data.results[0] : null
  const version = item?.version
  if (!isVersionString(version)) return null
  return {
    version,
    releaseDate: typeof item.currentVersionReleaseDate === 'string' ? item.currentVersionReleaseDate : '',
  }
}

/** 解析 MihoyoBBSTools setting.py 中的版本与 salt 常量 */
function parseUpstreamSettings(text) {
  if (typeof text !== 'string') return null
  const read = (name) => {
    const match = text.match(new RegExp(`^\\s*${name}\\s*=\\s*(['"])([^'"]+)\\1`, 'm'))
    return match ? match[2].trim() : ''
  }
  const version = read('mihoyobbs_version')
  if (!isVersionString(version)) return null
  const x4 = read('mihoyobbs_salt_x4')
  const x6 = read('mihoyobbs_salt_x6')
  const web = read('mihoyobbs_salt_web')
  const prod = read('mihoyobbs_salt_passport')
  if (!isSalt(x4) || !isSalt(prod)) return null
  // 上游脚本不区分 LK2 / K2，先用 X6 兜底；若不匹配会在请求层自动回退到内置 profile
  const fallback = isSalt(x6) ? x6 : x4
  return {
    version,
    source: 'womsxd',
    salts: {
      x4,
      x6: fallback,
      web: isSalt(web) ? web : x4,
      prod,
      lk2: fallback,
      k2: fallback,
    },
  }
}

/**
 * 从官方 App Store 与社区上游刷新版本 / salt 配置。
 * 网络失败时保留现有配置（不会清空内置 profile），并缓存失败时间避免频繁重试。
 * @param {{force?: boolean, fetchImpl?: typeof fetch}} [options]
 */
function refreshAuthConfig({ force = false, fetchImpl = fetch } = {}) {
  const current = loadConfig()
  const now = Date.now()
  if (!force && current.fetchedAt && now - current.fetchedAt < CACHE_TTL_MS) {
    return Promise.resolve(current)
  }
  if (!force && state.lastAttempt && now - state.lastAttempt < FAILURE_RETRY_MS && !state.refreshing) {
    return Promise.resolve(current)
  }
  if (state.refreshing) return state.refreshing
  state.lastAttempt = now
  if (process.env.MIYOUSHE_OFFLINE === '1') return Promise.resolve(current)

  state.refreshing = (async () => {
    let appVersion = current.appVersion
    let releaseDate = current.releaseDate
    let profiles = mergeProfiles(BUNDLED_PROFILES, current.profiles)
    let changed = false
    let lastError = ''

    const appleTask = (async () => {
      try {
        const json = await fetchWithTimeout(ITUNES_LOOKUP_URL, fetchImpl, false)
        const meta = parseAppleLookup(json)
        if (meta) {
          appVersion = meta.version
          releaseDate = meta.releaseDate
          changed = true
        }
      } catch (e) {
        lastError = e.message
      }
    })()

    const upstreamTask = (async () => {
      for (const url of UPSTREAM_SETTINGS_URLS) {
        try {
          const text = await fetchWithTimeout(url, fetchImpl, true)
          const profile = parseUpstreamSettings(text)
          if (profile) {
            profiles = mergeProfiles(profiles, [profile])
            changed = true
            return
          }
        } catch (e) {
          lastError = e.message
        }
      }
    })()

    await Promise.allSettled([appleTask, upstreamTask])

    const next = {
      appVersion,
      releaseDate,
      profiles,
      hypVersions: [...new Set([...(current.hypVersions || []), ...BUNDLED_HYP_VERSIONS])],
      fetchedAt: changed ? now : current.fetchedAt,
      source: changed ? 'remote' : current.source,
    }
    state.config = next
    state.lastError = lastError
    if (changed) {
      try {
        cacheAdapter.save(CACHE_KEY, JSON.stringify(next))
      } catch (_) {}
    }
    return next
  })().finally(() => {
    state.refreshing = null
  })

  return state.refreshing
}

function getAuthConfig() {
  return loadConfig()
}

function getAuthProfiles() {
  return loadConfig().profiles
}

function getPreferredProfile() {
  return getAuthProfiles()[0] || mergeProfiles(BUNDLED_PROFILES)[0]
}

function getAppVersion() {
  return loadConfig().appVersion || BUNDLED_APP_VERSION
}

function getHypVersions() {
  const versions = loadConfig().hypVersions
  return Array.isArray(versions) && versions.length ? versions : [...BUNDLED_HYP_VERSIONS]
}

/** 仅供单元测试重置模块内状态 */
function _resetForTests() {
  state = { config: null, refreshing: null, lastAttempt: 0, lastError: '' }
  cacheAdapter = { load: () => null, save: () => {} }
}

module.exports = {
  CACHE_KEY,
  BUNDLED_APP_VERSION,
  BUNDLED_HYP_VERSIONS,
  BUNDLED_PROFILES,
  setAuthConfigCache,
  refreshAuthConfig,
  getAuthConfig,
  getAuthProfiles,
  getPreferredProfile,
  getAppVersion,
  getHypVersions,
  parseAppleLookup,
  parseUpstreamSettings,
  mergeProfiles,
  _resetForTests,
}
