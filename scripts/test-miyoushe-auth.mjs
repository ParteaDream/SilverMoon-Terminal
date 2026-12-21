import assert from 'node:assert/strict'
import auth from '../electron/miyoushe-auth.js'
import version from '../electron/miyoushe-version.js'

// ── 版本配置：bundled 默认值 / 上游解析 / 排序 / 合并 ──
version._resetForTests()
assert.match(version.getAppVersion(), /^\d+\.\d+\.\d+$/)
assert.ok(version.getHypVersions().length >= 1)
assert.ok(version.getPreferredProfile().salts.x4, '默认 profile 应带有 x4 salt')

assert.deepEqual(version.parseAppleLookup({ results: [{ version: '2.121.0' }] }), { version: '2.121.0', releaseDate: '' })
assert.equal(version.parseAppleLookup({ results: [] }), null)
assert.equal(version.parseAppleLookup(null), null)

const upstream = `
mihoyobbs_version = "2.120.0"
mihoyobbs_salt_x4 = "xV8v4Qu54lUKrEYFZkJhB8cuOh9Asafs"
mihoyobbs_salt_x6 = "t0qEgfub6cvueAPgR5m9aQWWVciEer7v"
mihoyobbs_salt_web = "4751cb6008fda383e22dacb601f65ef5"
mihoyobbs_salt_passport = "JwYDpKvLj6MrMqqYU6jTKF17KNO2PXoS"
`
const parsed = version.parseUpstreamSettings(upstream)
assert.equal(parsed.version, '2.120.0')
assert.equal(parsed.salts.x4, 'xV8v4Qu54lUKrEYFZkJhB8cuOh9Asafs')
assert.equal(parsed.salts.x6, 't0qEgfub6cvueAPgR5m9aQWWVciEer7v')
assert.equal(parsed.salts.lk2, 't0qEgfub6cvueAPgR5m9aQWWVciEer7v')
assert.equal(parsed.salts.prod, 'JwYDpKvLj6MrMqqYU6jTKF17KNO2PXoS')

const merged = version.mergeProfiles(
  [{ version: '2.95.1', salts: { x4: 'a'.repeat(32), prod: 'p'.repeat(32), lk2: 'l'.repeat(32) } }],
  [{ version: '2.121.0', salts: { x4: 'b'.repeat(32), prod: 'p'.repeat(32), lk2: 'm'.repeat(32) } }],
  [{ version: '2.95.1', salts: { lk2: 'n'.repeat(32) } }],
)
assert.equal(merged[0].version, '2.121.0', 'profile 应按版本号从新到旧排序')
assert.equal(merged[1].version, '2.95.1')
assert.equal(merged[1].salts.x4, 'a'.repeat(32))
assert.equal(merged[1].salts.lk2, 'n'.repeat(32), '后出现的同版本 profile 应覆盖 salt')

// ── DS 签名格式 ──
const ds = auth.createDS('{"a":1}')
assert.match(ds, /^\d+,[a-z0-9]{6},[0-9a-f]{32}$/)
const [t, r, hash] = ds.split(',')
const salt = version.getPreferredProfile().salts.prod
const crypto = await import('node:crypto')
const expected = crypto.createHash('md5').update(`salt=${salt}&t=${t}&r=${r}&b={"a":1}&q=`).digest('hex')
assert.equal(hash, expected)

// ── Cookie 解析 / 拼装 / V2 判定 ──
assert.deepEqual(auth.parseCookieString('a=1; b=x=y; c='), { a: '1', b: 'x=y', c: '' })
assert.deepEqual(auth.parseCookieString(null), {})

const legacyCookie = auth.composeCookie({
  cookieToken: 'ct', ltoken: 'lt', accountId: '123', mid: 'm1', stoken: 's1', stuid: '123',
})
assert.equal(legacyCookie, 'cookie_token=ct;account_id=123;ltoken=lt;ltuid=123;mid=m1;stoken=s1;stuid=123')
assert.equal(auth.hasV2Token(legacyCookie), false)

const v2Cookie = auth.composeCookie({
  cookieToken: 'ct', ltoken: 'lt', accountId: '123', mid: 'm1', stoken: 's1', stuid: '123',
  cookieTokenV2: 'ct2', ltokenV2: 'lt2', accountIdV2: '123', midV2: 'm1',
})
const map = auth.parseCookieString(v2Cookie)
assert.equal(map.cookie_token_v2, 'ct2')
assert.equal(map.ltoken_v2, 'lt2')
assert.equal(map.ltmid_v2, 'm1')
assert.equal(map.account_mid_v2, 'm1')
assert.equal(map.cookie_token, 'ct')
assert.equal(auth.hasV2Token(v2Cookie), true)

// ── 换票 + 会话刷新（mock fetch，不联网）──
const calls = []
function makeFetch({ failV2 = false } = {}) {
  return async (url, init = {}) => {
    calls.push({ url, init })
    if (url.includes('/account/ma-cn-session/app/exchange')) {
      if (failV2) return { json: async () => ({ retcode: -100, message: '登录状态失效，请重新登录' }) }
      const body = JSON.parse(init.body)
      return {
        json: async () => ({
          retcode: 0,
          data: {
            token: { token: body.dst_token_type === auth.TOKEN_TYPE.LTOKEN ? 'lt2' : 'ct2' },
            user_info: { aid: '123', mid: 'm1' },
          },
        }),
      }
    }
    if (url.includes('getCookieAccountInfoBySToken')) {
      return { json: async () => ({ retcode: 0, data: { cookie_token: 'ct1', uid: '123' } }) }
    }
    if (url.includes('getLTokenBySToken')) {
      return { json: async () => ({ retcode: 0, data: { ltoken: 'lt1' } }) }
    }
    throw new Error(`unexpected url: ${url}`)
  }
}

const ok = await auth.buildCookieFromStoken({ stoken: 'v2_x', stuid: '123', mid: 'm1', deviceId: 'dev-1', fetchImpl: makeFetch() })
assert.equal(ok.success, true)
assert.equal(ok.stokenObj.stoken, 'v2_x')
assert.equal(ok.stokenObj.mid, 'm1')
const okMap = auth.parseCookieString(ok.cookieStr)
assert.equal(okMap.cookie_token_v2, 'ct2')
assert.equal(okMap.ltoken_v2, 'lt2')
assert.equal(okMap.ltmid_v2, 'm1')
assert.equal(okMap.stuid, '123')
const v2Call = calls.find(c => c.url.includes('/account/ma-cn-session/app/exchange'))
assert.match(v2Call.init.headers['x-rpc-app_version'], /^\d+\.\d+\.\d+$/)
assert.equal(v2Call.init.headers['x-rpc-app_id'], 'bll8iq97cem8')
assert.equal(v2Call.init.headers['x-rpc-client_type'], '2')
assert.equal(v2Call.init.headers['x-rpc-device_id'], 'dev-1')

const legacyFallback = await auth.buildCookieFromStoken({ stoken: 'v1_x', stuid: '123', mid: '', deviceId: 'dev-1', fetchImpl: makeFetch() })
assert.equal(legacyFallback.success, true)
assert.equal(auth.hasV2Token(legacyFallback.cookieStr), false)
assert.match(legacyFallback.cookieStr, /cookie_token=ct1/)
assert.match(legacyFallback.cookieStr, /ltoken=lt1/)

const fallbackAfterV2 = await auth.buildCookieFromStoken({ stoken: 'v2_x', stuid: '123', mid: 'm1', deviceId: 'dev-1', fetchImpl: makeFetch({ failV2: true }) })
assert.equal(fallbackAfterV2.success, true)
assert.equal(auth.hasV2Token(fallbackAfterV2.cookieStr), false, 'V2 失败后回退旧接口得到的 Cookie 不含 V2 字段')
assert.match(fallbackAfterV2.cookieStr, /cookie_token=ct1/)

const failed = await auth.buildCookieFromStoken({
  stoken: 'v2_x', stuid: '123', mid: 'm1', deviceId: 'dev-1',
  fetchImpl: async () => ({ json: async () => ({ retcode: -464, message: 'bad stoken' }) }),
})
assert.equal(failed.success, false)
assert.match(failed.error, /stoken 兑换 cookie 失败/)

const refreshed = await auth.refreshSessionCookie(
  { cookieStr: 'mid=m1;stoken=v2_x;stuid=123', stokenObj: {} },
  { deviceId: 'dev-1', fetchImpl: makeFetch() },
)
assert.equal(auth.hasV2Token(refreshed.cookieStr), true)
assert.equal(refreshed.stokenObj.stoken, 'v2_x')
assert.equal(await auth.refreshSessionCookie({ cookieStr: 'stuid=1;stoken=s' }, { deviceId: 'dev-1' }), null)

console.log('test:auth OK')
