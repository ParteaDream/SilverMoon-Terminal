'use strict'

/**
 * 米游社通行证换票：stoken → cookie_token / ltoken。
 *
 * 2026-11 起扫码确认拿到的是 v2 stoken（`v2_...`）。旧的
 * `getCookieAccountInfoBySToken` / `getLTokenBySToken` 对 v2 stoken 分别返回
 * -464 与 1002，必须改走通行证 V2 换票接口
 * `POST /account/ma-cn-session/app/exchange`（mid 必填）。
 *
 * 这个模块只做纯网络请求与 Cookie 拼装，设备名 / 设备 ID 由调用方传入，
 * 便于在主进程之外单独验证。
 */

const crypto = require('crypto')
const { getAppVersion, getPreferredProfile } = require('./miyoushe-version')

const PASSPORT_API = 'https://passport-api.mihoyo.com'
/** 通行证 SDK 的 DS salt（长期稳定，与 App 版本无关） */
const PASSPORT_DS_SALT = 'JwYDpKvLj6MrMqqYU6jTKF17KNO2PXoS'
const BBS_APP_ID = 'bll8iq97cem8'
const BBS_PASSPORT_VERSION = '2.44.0'
/** 旧版换票接口只对 v1 stoken 有效，客户端版本保持 2.95.1 */
const LEGACY_APP_VERSION = '2.95.1'
const LEGACY_USER_AGENT = `Mozilla/5.0 (Linux; Android 15) Mobile miHoYoBBS/${LEGACY_APP_VERSION}`
const DEVICE_NAME = 'Xiaomi 14'
const DEVICE_MODEL = '23127PN0CC'
/** 同一进程内固定，模拟 App 的一次运行周期 */
const LIFECYCLE_ID = crypto.randomUUID()

function currentAppVersion() {
  try {
    return getAppVersion() || LEGACY_APP_VERSION
  } catch (_) {
    return LEGACY_APP_VERSION
  }
}

function bbsUserAgent(version = currentAppVersion()) {
  return `Mozilla/5.0 (Linux; Android 12) Mobile miHoYoBBS/${version}`
}

function passportSalt() {
  try {
    return getPreferredProfile().salts?.prod || PASSPORT_DS_SALT
  } catch (_) {
    return PASSPORT_DS_SALT
  }
}

const TOKEN_TYPE = { STOKEN: 1, LTOKEN: 2, COOKIE_TOKEN: 4 }

function createDS(body) {
  const t = Math.floor(Date.now() / 1000)
  const alphabet = 'abcdefghijklmnopqrstuvwxyz0123456789'
  let r = ''
  for (let i = 0; i < 6; i += 1) r += alphabet[crypto.randomInt(alphabet.length)]
  const hash = crypto.createHash('md5').update(`salt=${passportSalt()}&t=${t}&r=${r}&b=${body}&q=`).digest('hex')
  return `${t},${r},${hash}`
}

function describeFailure(result) {
  if (result.retcode === undefined) return result.message
  return `${result.retcode}${result.message ? `（${result.message}）` : ''}`
}

/**
 * 通行证 V2 换票。
 * @param {object} options
 * @param {string} options.stoken
 * @param {string} options.mid
 * @param {number} options.target TOKEN_TYPE.LTOKEN 或 TOKEN_TYPE.COOKIE_TOKEN
 * @param {string} options.deviceId
 * @param {typeof fetch} [options.fetchImpl]
 * @returns {Promise<{ok: boolean, token?: string, aid?: string, mid?: string, retcode?: number, message?: string}>}
 */
async function exchangeStokenV2({ stoken, mid, target, deviceId, fetchImpl = fetch }) {
  const appVersion = currentAppVersion()
  const body = JSON.stringify({
    dst_token_type: target,
    src_token: { token: stoken, token_type: TOKEN_TYPE.STOKEN },
    mid,
  })
  const headers = {
    accept: 'application/json',
    'content-type': 'application/json',
    DS: createDS(body),
    'user-agent': bbsUserAgent(appVersion),
    'x-rpc-app_id': BBS_APP_ID,
    'x-rpc-client_type': '2',
    'x-rpc-app_version': appVersion,
    'x-rpc-game_biz': 'bbs_cn',
    'x-rpc-sys_version': '12',
    'x-rpc-sdk_version': BBS_PASSPORT_VERSION,
    'x-rpc-account_version': BBS_PASSPORT_VERSION,
    'x-rpc-lifecycle_id': LIFECYCLE_ID,
    'x-rpc-device_id': deviceId,
    'x-rpc-device_name': DEVICE_NAME,
    'x-rpc-device_model': DEVICE_MODEL,
  }
  try {
    const resp = await fetchImpl(`${PASSPORT_API}/account/ma-cn-session/app/exchange`, { method: 'POST', headers, body })
    const data = await resp.json()
    if (data.retcode !== 0) return { ok: false, retcode: data.retcode, message: data.message }
    const token = data.data?.token?.token
    if (!token) return { ok: false, retcode: -1, message: '换票响应缺少 token' }
    return {
      ok: true,
      token,
      aid: data.data?.user_info?.aid,
      mid: data.data?.user_info?.mid,
    }
  } catch (e) {
    return { ok: false, message: `请求失败：${e.message}` }
  }
}

/** 旧版换票：只对 v1 stoken 有效，保留作为兜底。 */
async function exchangeStokenLegacy({ stoken, stuid, mid, path, fetchImpl = fetch }) {
  const cookie = `mid=${mid};stoken=${stoken};stuid=${stuid}`
  const headers = {
    Cookie: cookie,
    'User-Agent': LEGACY_USER_AGENT,
    'x-rpc-app_version': LEGACY_APP_VERSION,
    'x-rpc-client_type': '5',
    DS: createDS(''),
  }
  try {
    const resp = await fetchImpl(`${PASSPORT_API}${path}`, { method: 'GET', headers })
    const data = await resp.json()
    if (data.retcode !== 0) return { ok: false, retcode: data.retcode, message: data.message }
    return { ok: true, data: data.data || {} }
  } catch (e) {
    return { ok: false, message: `请求失败：${e.message}` }
  }
}

/**
 * 把凭据拼成米游社业务可直接使用的 Cookie。
 *
 * 米游社新版登录会下发 V2 凭据：`ltoken_v2` / `ltuid_v2` /
 * `cookie_token_v2` / `account_id_v2` / `ltmid_v2` / `account_mid_v2`。
 * 部分接口目前仍接受旧字段，但会用 V2 换票持续下发并同时保留 V1 字段，
 * 以兼容仍读取旧字段的页面与脚本。
 *
 * `cookieTokenV2` / `ltokenV2` 既可以传 V2 token 字符串，也可以传
 * boolean（true 时复用同名 V1 token，兼容旧调用方）。
 */
function composeCookie({
  cookieToken,
  ltoken,
  accountId,
  mid,
  stoken,
  stuid,
  cookieTokenV2,
  ltokenV2,
  accountIdV2,
  midV2,
}) {
  const aid = String(accountId || stuid || '')
  const midValue = String(mid || midV2 || '')
  const v2Cookie = typeof cookieTokenV2 === 'string' ? cookieTokenV2 : (cookieTokenV2 === true ? cookieToken : '')
  const v2Ltoken = typeof ltokenV2 === 'string' ? ltokenV2 : (ltokenV2 === true ? ltoken : '')
  const aidV2 = String(accountIdV2 || (v2Cookie || v2Ltoken ? aid : ''))
  const midV2Value = String(midV2 || (v2Cookie || v2Ltoken ? midValue : ''))
  const parts = []
  if (cookieToken) parts.push(`cookie_token=${cookieToken}`)
  if (aid) parts.push(`account_id=${aid}`)
  if (ltoken) parts.push(`ltoken=${ltoken}`)
  if (aid) parts.push(`ltuid=${aid}`)
  if (v2Cookie) {
    parts.push(`cookie_token_v2=${v2Cookie}`, `account_id_v2=${aidV2}`)
    if (midV2Value) parts.push(`account_mid_v2=${midV2Value}`)
  }
  if (v2Ltoken) {
    parts.push(`ltoken_v2=${v2Ltoken}`, `ltuid_v2=${aidV2}`)
    if (midV2Value) parts.push(`ltmid_v2=${midV2Value}`)
  }
  if (midValue) parts.push(`mid=${midValue}`)
  if (stoken) parts.push(`stoken=${stoken}`)
  const finalStuid = String(stuid || aid)
  if (finalStuid) parts.push(`stuid=${finalStuid}`)
  return parts.join(';')
}

/** 解析 Cookie 字符串为键值表（保留值中的 '='） */
function parseCookieString(cookieStr) {
  const map = {}
  if (typeof cookieStr !== 'string') return map
  for (const part of cookieStr.split(';')) {
    const index = part.indexOf('=')
    if (index < 0) continue
    const key = part.slice(0, index).trim()
    if (!key) continue
    map[key] = part.slice(index + 1).trim()
  }
  return map
}

/** Cookie 中是否包含 V2 登录凭据 */
function hasV2Token(cookieStr) {
  const map = typeof cookieStr === 'string' ? parseCookieString(cookieStr) : (cookieStr || {})
  return Boolean(map.ltoken_v2 || map.cookie_token_v2 || map.ltuid_v2 || map.account_id_v2)
}

/**
 * stoken → 完整 Cookie（cookie_token + ltoken + stoken）。
 *
 * 优先走 V2 换票；没有 mid 或 V2 失败时回退旧接口（仅 v1 stoken 可用）。
 *
 * @param {object} options
 * @param {string} options.stoken
 * @param {string|number} options.stuid
 * @param {string} [options.mid]
 * @param {string} options.deviceId
 * @param {typeof fetch} [options.fetchImpl]
 * @returns {Promise<{success: boolean, cookieStr?: string, stokenObj?: object, error?: string}>}
 */
async function buildCookieFromStoken({ stoken, stuid, mid, deviceId, fetchImpl = fetch }) {
  if (!stoken) return { success: false, error: '缺少 stoken' }
  let accountId = String(stuid || '')
  let resolvedMid = String(mid || '')
  const failures = []

  let cookieToken = ''
  let ltoken = ''
  let cookieTokenV2 = false
  let ltokenV2 = false

  if (resolvedMid) {
    const cookieResult = await exchangeStokenV2({
      stoken, mid: resolvedMid, target: TOKEN_TYPE.COOKIE_TOKEN, deviceId, fetchImpl,
    })
    if (cookieResult.ok) {
      cookieToken = cookieResult.token
      cookieTokenV2 = true
      if (cookieResult.aid) accountId = String(cookieResult.aid)
    } else {
      failures.push(`cookie_token ${describeFailure(cookieResult)}`)
      console.log('[login] v2 exchange cookie_token failed:', cookieResult.retcode, cookieResult.message)
    }
    const ltokenResult = await exchangeStokenV2({
      stoken, mid: resolvedMid, target: TOKEN_TYPE.LTOKEN, deviceId, fetchImpl,
    })
    if (ltokenResult.ok) {
      ltoken = ltokenResult.token
      ltokenV2 = true
      if (ltokenResult.aid) accountId = String(ltokenResult.aid)
    } else {
      failures.push(`ltoken ${describeFailure(ltokenResult)}`)
      console.log('[login] v2 exchange ltoken failed:', ltokenResult.retcode, ltokenResult.message)
    }
  } else {
    failures.push('缺少 mid')
    console.log('[login] stoken exchange skipped v2: no mid')
  }

  if (!cookieToken || !ltoken) {
    const legacyStuid = accountId || String(stuid || '')
    if (!cookieToken) {
      const legacyCookie = await exchangeStokenLegacy({
        stoken, stuid: legacyStuid, mid: resolvedMid, path: '/account/auth/api/getCookieAccountInfoBySToken', fetchImpl,
      })
      if (legacyCookie.ok) {
        cookieToken = legacyCookie.data.cookie_token
        if (legacyCookie.data.uid) accountId = String(legacyCookie.data.uid)
      } else {
        failures.push(`cookie_token(旧接口) ${describeFailure(legacyCookie)}`)
        console.log('[login] legacy cookie_token failed:', legacyCookie.retcode, legacyCookie.message)
      }
    }
    if (!ltoken) {
      const legacyLtoken = await exchangeStokenLegacy({
        stoken, stuid: legacyStuid, mid: resolvedMid, path: '/account/auth/api/getLTokenBySToken', fetchImpl,
      })
      if (legacyLtoken.ok) {
        ltoken = legacyLtoken.data.ltoken
      } else {
        failures.push(`ltoken(旧接口) ${describeFailure(legacyLtoken)}`)
        console.log('[login] legacy ltoken failed:', legacyLtoken.retcode, legacyLtoken.message)
      }
    }
  }

  if (!cookieToken || !ltoken) {
    // 界面空间有限，只列前两条失败原因，避免一次性塞四行错误把提示框撑爆
    const reasons = failures.slice(0, 2).join('；')
    const rest = failures.length > 2 ? `；等 ${failures.length} 项失败` : ''
    return { success: false, error: `stoken 兑换 cookie 失败：${reasons}${rest}` }
  }

  const finalAccountId = accountId || String(stuid || '')
  const cookieStr = composeCookie({
    cookieToken,
    ltoken,
    accountId: finalAccountId,
    mid: resolvedMid,
    stoken,
    stuid: finalAccountId,
    cookieTokenV2: cookieTokenV2 ? cookieToken : '',
    ltokenV2: ltokenV2 ? ltoken : '',
  })
  return {
    success: true,
    cookieStr,
    stokenObj: { stoken, stuid: finalAccountId, mid: resolvedMid },
  }
}

/**
 * 用会话里的 stoken 重新跑一次 V2 换票，返回新的会话对象。
 * 游戏接口返回 10001 / -100 时调用；没有 stoken 或 mid 时返回 null。
 */
async function refreshSessionCookie(session, { deviceId, fetchImpl = fetch } = {}) {
  const stored = session?.stokenObj || {}
  const cookieMap = parseCookieString(session?.cookieStr || '')
  const stoken = stored.stoken || cookieMap.stoken || ''
  const stuid = String(stored.stuid || cookieMap.stuid || cookieMap.account_id_v2 || cookieMap.account_id || '')
  const mid = String(stored.mid || cookieMap.mid || cookieMap.ltmid_v2 || cookieMap.account_mid_v2 || '')
  if (!stoken || !mid) return null
  const result = await buildCookieFromStoken({ stoken, stuid, mid, deviceId, fetchImpl })
  if (!result.success) return null
  return {
    cookieStr: result.cookieStr,
    stokenObj: { ...stored, ...result.stokenObj },
  }
}

module.exports = {
  TOKEN_TYPE,
  createDS,
  exchangeStokenV2,
  exchangeStokenLegacy,
  composeCookie,
  parseCookieString,
  hasV2Token,
  buildCookieFromStoken,
  refreshSessionCookie,
}
