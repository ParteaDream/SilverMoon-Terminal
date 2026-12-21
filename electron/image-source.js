/**
 * 图标下载的「来源选择」纯逻辑（无 Electron 依赖，可单测）。
 *
 * 背景：`Skill_*` / `UI_Talent_*`（技能与天赋图标）早期只从维护者本机的
 * HomDGCat 镜像 `http://localhost:2601` 取，取不到才回落 nanoka CDN。镜像只存在于
 * 开发机，于是每台用户机器上**每个**技能/天赋图标都会先白跑一次本地请求、打一行
 * `failed: , trying next...`，再靠一次 15s 超时的 CDN 请求兜底 —— 这就是"角色爬虫
 * 下载大量失败"的主要噪声来源。
 *
 * 另外 Node 20 的 happy-eyeballs（autoSelectFamily）在连接被拒时抛 AggregateError，
 * 其 `message` 是空串，日志里就成了 `failed: ,`。这里统一把错误翻译成人话。
 *
 * 本模块只做决策，不碰网络与文件：网络由调用方注入（main.js 用 Chromium net.fetch
 * 探测 / fetchBinary 取图），因此 scripts/test-image-download.mjs 能直接跑真实
 * fixture 服务器来验证行为。
 */

'use strict'

/** 维护者本机的 HomDGCat 资源镜像（发布版通常不存在） */
const LOCAL_ICON_SERVER = 'http://localhost:2601'
/** nanoka 官方 CDN：图标本体实际是 webp */
const CDN_ASSET_BASE = 'https://static.nanoka.cc'
/** 只有这些前缀的图标早期走本地镜像；其余一开始就在 CDN 上 */
const LOCAL_FIRST_PREFIXES = ['Skill_', 'UI_Talent_']
/** 本地服务活性探测的超时：本机回环，慢一点就当作不可用 */
const LOCAL_PROBE_TIMEOUT_MS = 2500
/** 探测结果缓存时长：避免每个图标都去敲一次 */
const LOCAL_PROBE_TTL_MS = 5 * 60 * 1000
/** CDN 下载并发上限：角色爬虫会一次性排队几十个图标，全放开会把连接池打满 */
const MATERIAL_DOWNLOAD_CONCURRENCY = 4

/** 统一图标名：去掉可能带上的目录与扩展名 */
function normalizeIconName(raw) {
  return String(raw == null ? '' : raw)
    .split(/[\\/]/)
    .pop()
    .replace(/\.(png|webp|jpg|jpeg|gif|bmp|svg)$/i, '')
    .trim()
}

/** 该图标是否属于「本地镜像优先」的技能/天赋图标 */
function isLocalFirstIcon(iconName) {
  const name = normalizeIconName(iconName)
  return LOCAL_FIRST_PREFIXES.some(prefix => name.startsWith(prefix))
}

/** 本地镜像里该图标的位置（镜像按 AvatarSkill 目录摆放 png） */
function localIconUrl(iconName) {
  return `${LOCAL_ICON_SERVER}/homdgcat-res/AvatarSkill/${normalizeIconName(iconName)}.png`
}

/** nanoka CDN 上该图标的位置 */
function cdnIconUrl(iconName) {
  return `${CDN_ASSET_BASE}/assets/gi/${normalizeIconName(iconName)}.webp`
}

/**
 * 依次尝试的候选来源。
 *
 * @param {string} iconName
 * @param {{localAvailable?: boolean}} [options] 本地镜像是否可用（由探测结果给出）
 * @returns {Array<{url: string, label: 'local'|'cdn'}>}
 */
function candidateUrls(iconName, options = {}) {
  const name = normalizeIconName(iconName)
  if (!name) return []
  const list = []
  if (options.localAvailable && isLocalFirstIcon(name)) {
    list.push({ url: localIconUrl(name), label: 'local' })
  }
  list.push({ url: cdnIconUrl(name), label: 'cdn' })
  return list
}

/**
 * 把任意抓取错误翻译成一句可读的话（AggregateError 的 message 常为空）。
 *
 * @param {any} err
 * @returns {string}
 */
function describeFetchError(err) {
  if (!err) return '未知错误'
  const code = err.code || (Array.isArray(err.errors) && err.errors[0] && err.errors[0].code) || ''
  const raw = String(err.message || '').trim()
  if (raw) return code && !raw.includes(code) ? `${code}: ${raw}` : raw
  if (code) {
    if (code === 'ECONNREFUSED') return '连接被拒绝（ECONNREFUSED）'
    if (code === 'ENOTFOUND' || code === 'EAI_AGAIN') return `域名解析失败（${code}）`
    if (code === 'ETIMEDOUT') return '连接超时（ETIMEDOUT）'
    if (code === 'ECONNRESET') return '连接被重置（ECONNRESET）'
    return code
  }
  if (err.name && err.name !== 'Error') return err.name
  const text = String(err).replace(/^Error:?\s*/, '').trim()
  return text && text !== '[object Object]' ? text : '未知错误'
}

/**
 * 是否值得重试：4xx（除 408/429）说明资源真的没有，重试只是浪费时间。
 *
 * @param {any} err 错误对象或描述字符串
 * @returns {boolean}
 */
function shouldRetry(err) {
  const text = typeof err === 'string' ? err : describeFetchError(err)
  const m = /\bHTTP (\d{3})\b/.exec(text)
  if (m) {
    const status = Number(m[1])
    return status === 408 || status === 429 || status >= 500
  }
  return true
}

/**
 * 拿不到图片魔数时，判断这段字节是不是"200 但不含图片"的错误页 / 错误 JSON。
 * 代理、镜像站和 CDN 兜底页常这么干；把 HTML 存成 .png 会让同名文件此后一直被当成
 * 已下载（查找只按 basename 匹配），等于永久坏图。
 *
 * @param {Buffer|null|undefined} buf
 * @returns {boolean}
 */
function looksLikeMarkup(buf) {
  if (!buf || !buf.length) return true
  const head = buf.toString('utf8', 0, Math.min(buf.length, 512)).replace(/^\uFEFF/, '').trimStart()
  return head.startsWith('<') || head.startsWith('{') || head.startsWith('[')
}

/**
 * 并发闸：同时最多跑 `max` 个任务，其余排队。
 *
 * @param {number} max
 * @returns {<T>(task: () => Promise<T> | T) => Promise<T>}
 */
function createLimiter(max) {
  const limit = Math.max(1, Math.floor(Number(max) || 1))
  let active = 0
  const waiting = []

  const next = () => {
    if (active >= limit) return
    const start = waiting.shift()
    if (!start) return
    start()
  }

  return function run(task) {
    return new Promise((resolve, reject) => {
      const start = () => {
        active++
        Promise.resolve()
          .then(task)
          .then(
            value => { active--; next(); resolve(value) },
            error => { active--; next(); reject(error) }
          )
      }
      if (active < limit) start()
      else waiting.push(start)
    })
  }
}

/**
 * 本地镜像活性探测（带 TTL 缓存 + 只在状态变化时打一行日志）。
 *
 * 探测成功与否由注入的 `probe()` 决定：`main.js` 里用 Chromium net.fetch 打一次
 * 回环请求，**只要拿到 HTTP 响应（哪怕是 404）就算服务在线**，只有传输层失败才算离线。
 *
 * @param {{
 *   probe: () => Promise<boolean>,
 *   ttlMs?: number,
 *   now?: () => number,
 *   log?: (level: 'info'|'warn', message: string) => void,
 * }} options
 */
function createLocalServerProbe(options = {}) {
  const probe = options.probe
  if (typeof probe !== 'function') throw new TypeError('createLocalServerProbe 需要 probe()')
  const ttlMs = options.ttlMs == null ? LOCAL_PROBE_TTL_MS : options.ttlMs
  const now = options.now || Date.now
  const log = options.log || (() => {})

  let state = null // { available: boolean, checkedAt: number }
  let inflight = null

  return {
    /** 最近一次探测结论；还没探过则为 null */
    peek() {
      return state ? state.available : null
    },
    /**
     * @param {{force?: boolean}} [opts]
     * @returns {Promise<boolean>}
     */
    async isAvailable(opts = {}) {
      if (!opts.force && state && now() - state.checkedAt < ttlMs) return state.available
      if (inflight) return inflight
      inflight = (async () => {
        let available = false
        let reason = ''
        try {
          available = (await probe()) !== false
        } catch (e) {
          reason = describeFetchError(e)
        }
        const first = state === null
        const changed = first || state.available !== available
        state = { available, checkedAt: now() }
        if (!changed) return available
        if (available) {
          // 本地镜像可用是开发机专属路径，首次探测成功不必进日志
          if (!first) log('info', `[image-source] 本地图标镜像恢复：${LOCAL_ICON_SERVER}`)
        } else {
          log(first ? 'info' : 'warn',
            `[image-source] 未检测到本地图标镜像（${reason || '探测失败'}），技能/天赋图标改由 nanoka 提供：${LOCAL_ICON_SERVER}`)
        }
        return available
      })()
      try {
        return await inflight
      } finally {
        inflight = null
      }
    },
  }
}

/**
 * 按候选顺序逐个来源下载，瞬时错误重试，4xx 不重试。
 *
 * @param {Array<{url: string, label?: string}>} candidates
 * @param {(url: string, attempt: number) => Promise<{ok?: boolean, error?: string} & Record<string, any>>} download
 * @param {{retries?: number, retryDelayMs?: number, wait?: (ms: number) => Promise<any>,
 *          label?: (source: {url: string, label?: string}) => string,
 *          shouldRetry?: (error: string) => boolean}} [options]
 *   `retries` 为**总尝试次数**（默认 2：最多重试一次），`retryDelayMs` 按次数线性递增（默认 400ms）
 * @returns {Promise<{ok: true, result: any, source: {url: string, label?: string}} | {ok: false, failures: string[]}>}
 */
async function downloadIconFromSources(candidates, download, options = {}) {
  const retries = Math.max(1, Math.floor(Number(options.retries) || 2))
  const retryDelayMs = options.retryDelayMs == null ? 400 : options.retryDelayMs
  const wait = options.wait || (ms => new Promise(resolve => setTimeout(resolve, ms)))
  const label = options.label || (source => (source.label === 'local' ? '本地镜像' : 'nanoka'))
  const failures = []

  for (const source of candidates) {
    for (let attempt = 1; attempt <= retries; attempt++) {
      const result = await download(source.url, attempt)
      if (result && result.ok) return { ok: true, result, source }
      const error = (result && result.error) || '未知错误'
      const retryable = (options.shouldRetry || shouldRetry)(error)
      if (attempt >= retries || !retryable) {
        failures.push(`${label(source)}：${error}`)
        break
      }
      await wait(retryDelayMs * attempt)
    }
  }
  return { ok: false, failures }
}

module.exports = {
  LOCAL_ICON_SERVER,
  CDN_ASSET_BASE,
  LOCAL_PROBE_TIMEOUT_MS,
  LOCAL_PROBE_TTL_MS,
  MATERIAL_DOWNLOAD_CONCURRENCY,
  normalizeIconName,
  isLocalFirstIcon,
  localIconUrl,
  cdnIconUrl,
  candidateUrls,
  describeFetchError,
  shouldRetry,
  looksLikeMarkup,
  createLimiter,
  createLocalServerProbe,
  downloadIconFromSources,
}
