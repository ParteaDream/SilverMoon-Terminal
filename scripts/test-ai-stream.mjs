// AI 流式客户端回归：工具调用 finish_reason 后不补 [DONE] 也不能挂死
import assert from 'node:assert/strict'
import http from 'node:http'
import { streamChat } from '../electron/ai-client.js'

let passed = 0
const failures = []
async function test(name, fn) {
  try { await fn(); passed += 1; console.log('  ✓', name) } catch (error) { failures.push({ name, error }); console.error('  ✗', name, '\n   ', error.message) }
}

function startServer(handler) {
  return new Promise((resolve) => {
    const server = http.createServer(async (req, res) => {
      let body = ''
      for await (const chunk of req) body += chunk
      let json = {}
      try { json = JSON.parse(body) } catch (_) {}
      await handler(req, res, json)
    })
    server.listen(0, '127.0.0.1', () => {
      const port = server.address().port
      resolve({ server, baseUrl: `http://127.0.0.1:${port}` })
    })
  })
}

async function closeServer(server) {
  try { server.closeAllConnections?.() } catch (_) {}
  await new Promise((resolve) => server.close(resolve))
}

const sse = (obj) => `data: ${JSON.stringify(obj)}\n\n`

await test('工具调用 finish_reason 后不补 [DONE] 也能正常返回', async () => {
  const { server, baseUrl } = await startServer(async (_req, res) => {
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache' })
    res.write(sse({ choices: [{ delta: { tool_calls: [{ index: 0, id: 'call_1', function: { name: 'query_database', arguments: '{"sql":"SELECT 1"}' } }] }, finish_reason: null }] }))
    res.write(sse({ choices: [{ delta: {}, finish_reason: 'tool_calls' }] }))
    // 故意不 end / 不补 [DONE]
  })
  try {
    const result = await Promise.race([
      streamChat({ provider: 'custom', baseUrl, apiKey: 'test', model: 'test-model', messages: [{ role: 'user', content: 'hi' }], idleTimeoutMs: 5000 }),
      new Promise((_, reject) => setTimeout(() => reject(new Error('streamChat 挂死')), 1500)),
    ])
    assert.equal(result.error, undefined)
    assert.equal(result.finishReason, 'tool_calls')
    assert.equal(result.toolCalls[0]?.name, 'query_database')
    assert.equal(result.toolCalls[0]?.arguments, '{"sql":"SELECT 1"}')
  } finally { await closeServer(server) }
})

await test('多个工具调用缺 id / index 有空洞时自动补齐并去重', async () => {
  const { server, baseUrl } = await startServer(async (_req, res) => {
    res.writeHead(200, { 'Content-Type': 'text/event-stream' })
    res.write(sse({ choices: [{ delta: { tool_calls: [
      { index: 0, function: { name: 'query_database', arguments: '{"sql":"SELECT 1"}' } },
      { index: 2, function: { name: 'search_database_schema', arguments: '{"query":"角色"}' } },
    ] }, finish_reason: null }] }))
    res.write(sse({ choices: [{ delta: {}, finish_reason: 'tool_calls' }] }))
  })
  try {
    const result = await Promise.race([
      streamChat({ provider: 'custom', baseUrl, apiKey: 'test', model: 'test-model', messages: [{ role: 'user', content: 'hi' }], idleTimeoutMs: 5000 }),
      new Promise((_, reject) => setTimeout(() => reject(new Error('streamChat 挂死')), 1500)),
    ])
    assert.equal(result.toolCalls.length, 2)
    const ids = result.toolCalls.map(call => call.id)
    assert.ok(ids.every(Boolean))
    assert.equal(new Set(ids).size, 2)
    assert.deepEqual(result.toolCalls.map(call => call.name), ['query_database', 'search_database_schema'])
  } finally { await closeServer(server) }
})

await test('stop finish_reason 后不补 [DONE] 也能正常返回', async () => {
  const { server, baseUrl } = await startServer(async (_req, res) => {
    res.writeHead(200, { 'Content-Type': 'text/event-stream' })
    res.write(sse({ choices: [{ delta: { content: '你好' }, finish_reason: null }] }))
    res.write(sse({ choices: [{ delta: {}, finish_reason: 'stop' }] }))
  })
  try {
    const result = await Promise.race([
      streamChat({ provider: 'custom', baseUrl, apiKey: 'test', model: 'test-model', messages: [{ role: 'user', content: 'hi' }], idleTimeoutMs: 5000 }),
      new Promise((_, reject) => setTimeout(() => reject(new Error('streamChat 挂死')), 1500)),
    ])
    assert.equal(result.content, '你好')
    assert.equal(result.finishReason, 'stop')
  } finally { await closeServer(server) }
})

await test('流长时间无新数据会超时返回错误', async () => {
  const { server, baseUrl } = await startServer(async (_req, res) => {
    res.writeHead(200, { 'Content-Type': 'text/event-stream' })
    res.write(sse({ choices: [{ delta: { content: '半截' }, finish_reason: null }] }))
    // 保持连接，不再发数据
  })
  try {
    const started = Date.now()
    const result = await Promise.race([
      streamChat({ provider: 'custom', baseUrl, apiKey: 'test', model: 'test-model', messages: [{ role: 'user', content: 'hi' }], idleTimeoutMs: 1000 }),
      new Promise((_, reject) => setTimeout(() => reject(new Error('streamChat 没有超时')), 4000)),
    ])
    assert.match(result.error || '', /响应超时/)
    assert.ok(Date.now() - started < 3500)
    assert.equal(result.content, '半截')
  } finally { await closeServer(server) }
})

await test('SSE 内嵌 error 会立即返回，不等待 [DONE]', async () => {
  const { server, baseUrl } = await startServer(async (_req, res) => {
    res.writeHead(200, { 'Content-Type': 'text/event-stream' })
    res.write(sse({ error: { message: '模型服务返回错误' } }))
    // 不 end / 不补 [DONE]
  })
  try {
    const result = await Promise.race([
      streamChat({ provider: 'custom', baseUrl, apiKey: 'test', model: 'test-model', messages: [{ role: 'user', content: 'hi' }], idleTimeoutMs: 5000 }),
      new Promise((_, reject) => setTimeout(() => reject(new Error('streamChat 挂死')), 1500)),
    ])
    assert.match(result.error || '', /模型服务返回错误/)
  } finally { await closeServer(server) }
})

await test('keepalive 注释不断重置空闲计时，也不能突破总时长', async () => {
  let timer = null
  const { server, baseUrl } = await startServer(async (_req, res) => {
    res.writeHead(200, { 'Content-Type': 'text/event-stream' })
    res.write(': hello\n\n')
    timer = setInterval(() => { try { res.write(': ping\n\n') } catch (_) {} }, 250)
  })
  try {
    const started = Date.now()
    const result = await Promise.race([
      streamChat({ provider: 'custom', baseUrl, apiKey: 'test', model: 'test-model', messages: [{ role: 'user', content: 'hi' }], idleTimeoutMs: 1000, totalTimeoutMs: 1800 }),
      new Promise((_, reject) => setTimeout(() => reject(new Error('streamChat 没有总时长超时')), 5000)),
    ])
    assert.match(result.error || '', /总时长超时/)
    assert.ok(Date.now() - started < 4500)
  } finally {
    if (timer) clearInterval(timer)
    await closeServer(server)
  }
})

await test('maxTokens 会传到请求体', async () => {
  let body = null
  const { server, baseUrl } = await startServer(async (_req, res, json) => {
    body = json
    res.writeHead(200, { 'Content-Type': 'text/event-stream' })
    res.write(sse({ choices: [{ delta: { content: 'ok' }, finish_reason: null }] }))
    res.write(sse({ choices: [{ delta: {}, finish_reason: 'stop' }] }))
  })
  try {
    await streamChat({ provider: 'custom', baseUrl, apiKey: 'test', model: 'test-model', messages: [{ role: 'user', content: 'hi' }], maxTokens: 1234, idleTimeoutMs: 5000 })
    assert.equal(body.max_tokens, 1234)
  } finally { await closeServer(server) }
})

if (failures.length) {
  console.error(`\n✗ AI 流式客户端：${passed} 通过，${failures.length} 失败`)
  process.exit(1)
}
console.log(`✓ AI 流式客户端：${passed} 项全部通过`)
