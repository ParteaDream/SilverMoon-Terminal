import assert from 'node:assert/strict'
import http from 'node:http'
import { createRequire } from 'node:module'

// electron/image-source.js 是 CommonJS（主进程模块），直接按源码 require，不经过打包
const require = createRequire(import.meta.url)
const imageSource = require('../electron/image-source.js')

const {
  LOCAL_ICON_SERVER,
  normalizeIconName,
  isLocalFirstIcon,
  candidateUrls,
  describeFetchError,
  shouldRetry,
  createLimiter,
  createLocalServerProbe,
  downloadIconFromSources,
} = imageSource

let failures = 0
function test(name, fn) {
  try {
    fn()
    console.log(`  ✓ ${name}`)
  } catch (e) {
    failures++
    console.log(`  ✗ ${name}\n      ${e.message}`)
  }
}
async function testAsync(name, fn) {
  try {
    await fn()
    console.log(`  ✓ ${name}`)
  } catch (e) {
    failures++
    console.log(`  ✗ ${name}\n      ${e.message}`)
  }
}

// ── 真实回环探测：拿到任何 HTTP 响应（含 404）都算在线 ──
function probePort(port) {
  return () => new Promise((resolve) => {
    const req = http.get({ host: '127.0.0.1', port, path: '/', timeout: 1500 }, (res) => {
      res.resume()
      resolve(true)
    })
    req.on('error', () => resolve(false))
    req.on('timeout', () => { req.destroy(); resolve(false) })
  })
}

async function listen(server) {
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  return server.address().port
}
const close = (server) => new Promise(resolve => server.close(() => resolve()))

// ═══════════════════════════════════════════════════════════════════
console.log('\n图标来源选择（角色爬虫技能/天赋图标）')
// ═══════════════════════════════════════════════════════════════════

test('技能/天赋图标识别为本地镜像优先', () => {
  assert.equal(isLocalFirstIcon('UI_Talent_S_Danica_03'), true)
  assert.equal(isLocalFirstIcon('Skill_S_Danica_01'), true)
  assert.equal(isLocalFirstIcon('UI_AvatarIcon_Danica'), false)
  assert.equal(isLocalFirstIcon(''), false)
})

test('本地镜像在线：先本地 png，再 nanoka webp', () => {
  const urls = candidateUrls('UI_Talent_S_Danica_03', { localAvailable: true })
  assert.deepEqual(urls.map(c => c.label), ['local', 'cdn'])
  assert.ok(urls[0].url.startsWith(LOCAL_ICON_SERVER))
  assert.ok(urls[0].url.endsWith('UI_Talent_S_Danica_03.png'))
  assert.equal(urls[1].url, 'https://static.nanoka.cc/assets/gi/UI_Talent_S_Danica_03.webp')
})

test('本地镜像离线：不生成任何 localhost 候选（发布版每台机器都是这条路径）', () => {
  for (const icon of ['UI_Talent_S_Danica_03', 'UI_Talent_U_Danica_02', 'Skill_S_Danica_01']) {
    const urls = candidateUrls(icon, { localAvailable: false })
    assert.equal(urls.length, 1, `${icon} 应只有 CDN 一个候选`)
    assert.ok(urls.every(c => !c.url.includes('localhost')), `${icon} 不应再尝试本地镜像`)
    assert.ok(urls[0].url.startsWith('https://static.nanoka.cc/assets/gi/'))
  }
  // 没探测过（undefined）时也按离线处理，避免默认路径又去敲一个不存在的端口
  assert.ok(candidateUrls('UI_Talent_S_Danica_03').every(c => !c.url.includes('localhost')))
})

test('非技能图标从不尝试本地镜像', () => {
  const urls = candidateUrls('UI_AvatarIcon_Danica', { localAvailable: true })
  assert.equal(urls.length, 1)
  assert.equal(urls[0].label, 'cdn')
})

test('圣遗物部件图标只走 nanoka（本地镜像里没有圣遗物目录）', () => {
  // 爬圣遗物时保存部件图标走的就是这条：UI_RelicIcon_<套装>_<部位>.webp
  const urls = candidateUrls('UI_RelicIcon_15049_2', { localAvailable: true })
  assert.equal(urls.length, 1)
  assert.equal(urls[0].url, 'https://static.nanoka.cc/assets/gi/UI_RelicIcon_15049_2.webp')
  // 上游真的没有这张图时，报错要能看出是 404 而不是空白
  assert.match(describeFetchError(new Error(`HTTP 404: ${urls[0].url}`)), /HTTP 404/)
})

test('图标名归一：去掉目录与扩展名，不产生重名后缀', () => {
  assert.equal(normalizeIconName('Char-Talent/UI_Talent_S_Danica_03.png'), 'UI_Talent_S_Danica_03')
  assert.equal(normalizeIconName('UI_Talent_S_Danica_03.webp'), 'UI_Talent_S_Danica_03')
  assert.equal(normalizeIconName('  UI_Talent_S_Danica_03  '), 'UI_Talent_S_Danica_03')
  const urls = candidateUrls('UI_Talent_S_Danica_03.png', { localAvailable: true })
  assert.ok(urls.every(c => !/\.(png|webp)\.(png|webp)$/.test(c.url)))
  assert.deepEqual(candidateUrls('', {}), [])
  assert.deepEqual(candidateUrls(null, {}), [])
})

// ═══════════════════════════════════════════════════════════════════
console.log('\n失败原因可读性（原先是 failed: , 空字符串）')
// ═══════════════════════════════════════════════════════════════════

await testAsync('真实 ECONNREFUSED（AggregateError）能翻译成非空说明', async () => {
  const server = http.createServer((_req, res) => res.end('x'))
  const port = await listen(server)
  await close(server)

  const err = await new Promise((resolve) => {
    const req = http.get({ host: 'localhost', port, path: '/' }, () => resolve(null))
    req.on('error', resolve)
    req.setTimeout(3000, () => { req.destroy(); resolve(new Error('probe timeout')) })
  })
  assert.ok(err, '连接已关闭的端口应报错')

  const raw = String(err.message || '').trim()
  const described = describeFetchError(err)
  assert.ok(described.trim().length > 0, '错误说明不能为空')
  assert.ok(/ECONNREFUSED|连接被拒绝/.test(described), `说明里应含失败原因，实际：${described}`)
  console.log(`      （原始 message ${raw ? `为 "${raw}"` : '为空 —— 复现了日志里的 failed: ,'}）`)
})

test('HTTP 状态码错误保持原文（带 URL 便于定位）', () => {
  const error = new Error('HTTP 404: https://static.nanoka.cc/assets/gi/X.webp')
  assert.equal(describeFetchError(error), 'HTTP 404: https://static.nanoka.cc/assets/gi/X.webp')
})

test('只剩错误码 / 空对象也有中文兜底', () => {
  assert.equal(describeFetchError({ code: 'ECONNREFUSED' }), '连接被拒绝（ECONNREFUSED）')
  assert.equal(describeFetchError({ code: 'ENOTFOUND' }), '域名解析失败（ENOTFOUND）')
  assert.ok(describeFetchError({ code: 'EACCES' }).length > 0)
  assert.equal(describeFetchError(null), '未知错误')
  assert.equal(describeFetchError({}), '未知错误')
  assert.equal(describeFetchError(new Error('')), '未知错误')
})

test('重试策略：404/403 不重试，超时/5xx/429 重试', () => {
  assert.equal(shouldRetry('HTTP 404: https://cdn/x.webp'), false)
  assert.equal(shouldRetry('HTTP 403: https://cdn/x.webp'), false)
  assert.equal(shouldRetry('HTTP 500: https://cdn/x.webp'), true)
  assert.equal(shouldRetry('HTTP 429: https://cdn/x.webp'), true)
  assert.equal(shouldRetry('Request timeout: https://cdn/x.webp'), true)
  assert.equal(shouldRetry('连接被拒绝（ECONNREFUSED）'), true)
})

test('200 但内容是 HTML/JSON 错误页：识别为非图片（避免把错误页存成永久坏图）', () => {
  assert.equal(imageSource.looksLikeMarkup(Buffer.from('<!DOCTYPE html><title>404</title>')), true)
  assert.equal(imageSource.looksLikeMarkup(Buffer.from('\uFEFF  <html></html>')), true)
  assert.equal(imageSource.looksLikeMarkup(Buffer.from('{"ok":false,"msg":"denied"}')), true)
  assert.equal(imageSource.looksLikeMarkup(Buffer.alloc(0)), true)
  const webp = Buffer.concat([Buffer.from('RIFF'), Buffer.alloc(4), Buffer.from('WEBPVP8 '), Buffer.alloc(20)])
  assert.equal(imageSource.looksLikeMarkup(webp), false)
  const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(20)])
  assert.equal(imageSource.looksLikeMarkup(png), false)
})

// ═══════════════════════════════════════════════════════════════════
console.log('\n下载编排')
// ═══════════════════════════════════════════════════════════════════

await testAsync('本地镜像离线：只打 CDN，失败只重试一次（不再每个图标刷两条日志）', async () => {
  const calls = []
  const result = await downloadIconFromSources(
    candidateUrls('UI_Talent_S_Danica_03', { localAvailable: false }),
    async (url, attempt) => { calls.push({ url, attempt }); return { ok: false, error: `Request timeout: ${url}` } },
    { retryDelayMs: 0 },
  )
  assert.equal(calls.length, 2, '只有一个 CDN 来源 × 2 次尝试')
  assert.ok(calls.every(c => c.url.includes('static.nanoka.cc')), '不应再出现 localhost 请求')
  assert.equal(result.ok, false)
  assert.equal(result.failures.length, 1, '聚合成一条失败原因')
  assert.match(result.failures[0], /nanoka/)
  assert.match(result.failures[0], /timeout/i)
})

await testAsync('瞬时错误在第一次重试就成功', async () => {
  const calls = []
  const result = await downloadIconFromSources(
    candidateUrls('UI_Talent_S_Danica_03', { localAvailable: false }),
    async (url, attempt) => {
      calls.push(attempt)
      return attempt === 1
        ? { ok: false, error: `Request timeout: ${url}` }
        : { ok: true, filename: 'UI_Talent_S_Danica_03.webp' }
    },
    { retryDelayMs: 0 },
  )
  assert.deepEqual(calls, [1, 2])
  assert.equal(result.ok, true)
  assert.equal(result.result.filename, 'UI_Talent_S_Danica_03.webp')
})

await testAsync('404 直接放弃，不做无谓重试', async () => {
  const calls = []
  const result = await downloadIconFromSources(
    candidateUrls('UI_Talent_S_Danica_03', { localAvailable: false }),
    async (url) => { calls.push(url); return { ok: false, error: `HTTP 404: ${url}` } },
    { retryDelayMs: 0 },
  )
  assert.equal(calls.length, 1)
  assert.equal(result.ok, false)
  assert.match(result.failures[0], /404/)
})

await testAsync('本地镜像在线但缺这张图：自动落到 CDN', async () => {
  const calls = []
  const result = await downloadIconFromSources(
    candidateUrls('UI_Talent_S_Danica_03', { localAvailable: true }),
    async (url) => {
      calls.push(url)
      return url.includes('localhost')
        ? { ok: false, error: `HTTP 404: ${url}` }
        : { ok: true, filename: 'UI_Talent_S_Danica_03.webp' }
    },
    { retryDelayMs: 0 },
  )
  assert.equal(calls.length, 2)
  assert.ok(calls[0].includes('localhost'))
  assert.equal(result.ok, true)
  assert.match(result.result.filename, /\.webp$/)
})

await testAsync('并发闸：同时最多 4 个下载（角色爬虫一次会排几十个图标）', async () => {
  const limiter = createLimiter(4)
  let active = 0
  let peak = 0
  const tasks = Array.from({ length: 12 }, () => limiter(async () => {
    active++
    peak = Math.max(peak, active)
    await new Promise(resolve => setTimeout(resolve, 5))
    active--
    return true
  }))
  const results = await Promise.all(tasks)
  assert.equal(results.length, 12)
  assert.equal(peak, 4, `并发上限应为 4，实际峰值 ${peak}`)
  assert.equal(active, 0)
})

await testAsync('并发闸：任务抛错不会卡死队列', async () => {
  const limiter = createLimiter(1)
  const first = limiter(async () => { throw new Error('boom') })
  const second = limiter(async () => 'ok')
  await assert.rejects(first, /boom/)
  assert.equal(await second, 'ok')
})

// ═══════════════════════════════════════════════════════════════════
console.log('\n本地镜像活性探测')
// ═══════════════════════════════════════════════════════════════════

await testAsync('回环服务返回 404 也算在线（只有传输层失败才算离线）', async () => {
  const server = http.createServer((_req, res) => { res.statusCode = 404; res.end('nope') })
  const port = await listen(server)
  try {
    const probe = createLocalServerProbe({ probe: probePort(port) })
    assert.equal(await probe.isAvailable(), true)
    assert.equal(probe.peek(), true)
  } finally {
    await close(server)
  }
})

await testAsync('服务关闭后判为离线，且整轮爬取只提示一次', async () => {
  const server = http.createServer((_req, res) => res.end('x'))
  const port = await listen(server)
  await close(server)

  const logs = []
  let probes = 0
  const probe = createLocalServerProbe({
    probe: async () => { probes++; return probePort(port)() },
    ttlMs: 0, // 每次调用都重新探测，模拟"过期后仍未恢复"
    log: (level, message) => logs.push({ level, message }),
  })
  assert.equal(await probe.isAvailable(), false)
  assert.equal(await probe.isAvailable(), false)
  assert.equal(await probe.isAvailable(), false)
  assert.equal(probes, 3)
  assert.equal(logs.length, 1, `状态没变就不该重复提示，实际 ${logs.length} 条`)
  assert.match(logs[0].message, /本地图标镜像/)
  assert.match(logs[0].message, /nanoka/)
})

await testAsync('TTL 内复用结论，过期后重探', async () => {
  let clock = 1000
  let probes = 0
  const probe = createLocalServerProbe({
    probe: async () => { probes++; return true },
    ttlMs: 60 * 1000,
    now: () => clock,
  })
  await probe.isAvailable()
  await probe.isAvailable()
  await probe.isAvailable()
  assert.equal(probes, 1, 'TTL 内不应重复探测')
  clock += 61 * 1000
  await probe.isAvailable()
  assert.equal(probes, 2, 'TTL 过期后应重新探测')
})

await testAsync('并发探测只发一次请求', async () => {
  let probes = 0
  const probe = createLocalServerProbe({
    probe: async () => { probes++; await new Promise(r => setTimeout(r, 20)); return false },
    log: () => {},
  })
  const results = await Promise.all([probe.isAvailable(), probe.isAvailable(), probe.isAvailable()])
  assert.deepEqual(results, [false, false, false])
  assert.equal(probes, 1)
})

// ═══════════════════════════════════════════════════════════════════
if (failures > 0) {
  console.log(`\n✗ ${failures} 个用例失败\n`)
  process.exit(1)
}
console.log('\n✓ 全部通过\n')
