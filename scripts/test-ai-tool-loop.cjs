#!/usr/bin/env electron
/**
 * AI 工具调用端到端：本地假 LLM 返回 tool_calls（不带 [DONE]），
 * 验证工具结果回传后第二轮能正常生成最终回答，而不是卡在工具面板。
 *
 * Run: SILVERMOON_TEST_BACKGROUND=1 env -u ELECTRON_RUN_AS_NODE electron scripts/test-ai-tool-loop.cjs
 */
const { app } = require('electron')
const fs = require('fs')
const http = require('http')
const os = require('os')
const path = require('path')

app.commandLine.appendSwitch('no-sandbox')
app.commandLine.appendSwitch('disable-gpu')
app.commandLine.appendSwitch('disable-gpu-sandbox')
app.disableHardwareAcceleration()

const PROJECT_ROOT = path.resolve(__dirname, '..')
const REAL_DATA = '/Users/stargomia/Files/GenshinWikiData'
const { sweepLeftovers, makeCleanup, installCleanupHook } = require('./lib/sandbox.cjs')
sweepLeftovers(['silvermoon-ai-loop-'])

const requests = []
function sse(obj) { return `data: ${JSON.stringify(obj)}\n\n` }

function startFakeLlm() {
  return new Promise((resolve) => {
    const server = http.createServer(async (req, res) => {
      let raw = ''
      for await (const chunk of req) raw += chunk
      let body = {}
      try { body = JSON.parse(raw) } catch (_) {}
      requests.push(body)
      res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache' })
      if (requests.length === 1) {
        const sql = "SELECT entry_key, title, substr(content,1,600) AS c FROM northland_entries WHERE content LIKE '%王座%' LIMIT 15"
        res.write(sse({ choices: [{ delta: { reasoning_content: '第一轮思考：先定位北陆图书馆。' }, finish_reason: null }] }))
        const sql2 = "SELECT entry_key, substr(content, instr(content,'第二王座')-260, 520) AS ctx FROM northland_entries WHERE content LIKE '%第二王座%'"
        res.write(sse({ choices: [{ delta: { tool_calls: [
          { index: 0, id: 'call_1', function: { name: 'query_database', arguments: JSON.stringify({ sql, explain: '查北陆图书馆王座词条' }) } },
          { index: 1, id: 'call_2', function: { name: 'query_database', arguments: JSON.stringify({ sql: sql2, explain: '查第二王座上下文' }) } },
        ] }, finish_reason: null }] }))
        res.write(sse({ choices: [{ delta: {}, finish_reason: 'tool_calls' }] }))
        // 故意不 end、不补 [DONE]
        return
      }
      // 第二轮：只有在收到工具结果后才应到这里
      res.write(sse({ choices: [{ delta: { reasoning_content: '第二轮思考：整理王座词条。' }, finish_reason: null }] }))
      await new Promise(resolve => setTimeout(resolve, 900))
      const longText = '工具链测试完成。\n\n' + '北陆图书馆王座词条整理。'.repeat(500)
      res.write(sse({ choices: [{ delta: { content: longText }, finish_reason: null }] }))
      await new Promise(resolve => setTimeout(resolve, 700))
      // 后续继续流式追加，模拟用户向上翻阅时仍有新 token 到达
      for (let i = 0; i < 6; i++) {
        res.write(sse({ choices: [{ delta: { content: `补充第 ${i + 1} 段：王座词条整理。` }, finish_reason: null }] }))
        await new Promise(resolve => setTimeout(resolve, 100))
      }
      await new Promise(resolve => setTimeout(resolve, 300))
      res.write(sse({ choices: [{ delta: {}, finish_reason: 'stop' }] }))
      // 同样不 end、不补 [DONE]
    })
    server.listen(0, '127.0.0.1', () => resolve({ server, port: server.address().port }))
  })
}

const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'silvermoon-ai-loop-'))
const profileDir = path.join(tmpRoot, 'profile')
const dataDir = path.join(tmpRoot, 'data')
fs.mkdirSync(profileDir, { recursive: true })
fs.mkdirSync(dataDir, { recursive: true })
for (const f of ['silvermoon_terminal.db', 'user.db', 'user.json']) {
  const src = path.join(REAL_DATA, f)
  if (fs.existsSync(src)) fs.copyFileSync(src, path.join(dataDir, f))
}
fs.writeFileSync(path.join(profileDir, 'config.json'),
  JSON.stringify({ dbDir: dataDir, activeBaseDb: 'silvermoon_terminal.db' }, null, 2))
app.setPath('userData', profileDir)
Object.defineProperty(app, 'isPackaged', { value: true, configurable: true })
process.env.SILVERMOON_DISABLE_DEVTOOLS = '1'

let finished = false
const cleanup = makeCleanup(tmpRoot)
installCleanupHook(cleanup)
function finish(payload, code) {
  if (finished) return
  finished = true
  try { fakeServer?.closeAllConnections?.(); fakeServer?.close() } catch (_) {}
  cleanup()
  try { fs.writeSync(1, `\n===AI-TOOL-LOOP===\n${JSON.stringify(payload, null, 2)}\n`) } catch (_) {}
  process.exitCode = code
  setTimeout(() => { try { app.exit(code) } catch (_) { process.exit(code) } }, 150)
}

const wait = ms => new Promise(r => setTimeout(r, ms))
const exec = (win, code) => win.webContents.executeJavaScript(code, true)
async function waitFor(win, expression, label, timeoutMs = 30000) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    try { if (await exec(win, expression)) return } catch (_) {}
    await wait(120)
  }
  throw new Error(`timeout waiting for ${label}`)
}

async function run(win) {
  await waitFor(win, `!!document.querySelector('main')`, 'app shell')
  await wait(1000)
  await exec(win, `location.hash = '#/terminal'`)
  await waitFor(win, `location.hash.includes('/terminal') && !!document.querySelector('[data-app-id="ai"]')`, 'terminal AI dock', 20000)
  await exec(win, `document.querySelector('[data-app-id="ai"]').click()`)
  await waitFor(win, `!!document.querySelector('textarea[placeholder*="问问"]')`, 'AI input', 20000)
  await wait(1000)

  const typed = await exec(win, `(() => {
    const textarea = document.querySelector('textarea[placeholder*="问问"]')
    if (!textarea) return false
    const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set
    setter.call(textarea, '帮我查一下北陆图书馆里和「王座」有关的词条')
    textarea.dispatchEvent(new Event('input', { bubbles: true }))
    return true
  })()`)
  await wait(250)
  const sent = typed && await exec(win, `(() => {
    const button = [...document.querySelectorAll('button')].find(b => (b.getAttribute('title') || '').includes('发送'))
    if (!button || button.disabled) return false
    button.click()
    return true
  })()`)

  await waitFor(win, `document.body.innerText.includes('第一轮思考')`, 'first reasoning', 10000).catch(() => {})
  const thinkingFirst = await exec(win, `(() => {
    const block = document.querySelector('[data-thinking-block]')
    return {
      found: !!block,
      open: block?.getAttribute('data-thinking-open') || '',
      text: block?.innerText || '',
    }
  })()`)
  await waitFor(win, `document.body.innerText.includes('第二轮思考')`, 'second reasoning', 15000).catch(() => {})
  const thinkingSecond = await exec(win, `(() => {
    const block = document.querySelector('[data-thinking-block]')
    return {
      found: !!block,
      open: block?.getAttribute('data-thinking-open') || '',
      text: block?.innerText || '',
    }
  })()`)
  await waitFor(win, `document.body.innerText.includes('工具链测试完成')`, 'streaming answer', 15000).catch(() => {})
  await wait(250)
  const scrollBefore = await exec(win, `(() => {
    const el = document.querySelector('[data-ai-messages]')
    if (!el) return { found: false }
    return { found: true, top: el.scrollTop, height: el.scrollHeight, client: el.clientHeight }
  })()`)
  await exec(win, `(() => {
    const el = document.querySelector('[data-ai-messages]')
    if (!el) return false
    el.scrollTop = 0
    el.dispatchEvent(new Event('scroll', { bubbles: true }))
    return true
  })()`)
  await wait(1200)
  const scrollAfter = await exec(win, `(() => {
    const el = document.querySelector('[data-ai-messages]')
    const jump = document.querySelector('[data-ai-jump-bottom]')
    return {
      top: el?.scrollTop ?? -1,
      jumpVisible: !!jump,
      jumpText: jump?.textContent || '',
    }
  })()`)
  if (scrollAfter.jumpVisible) {
    await exec(win, `document.querySelector('[data-ai-jump-bottom]')?.click()`)
    await wait(700)
  }
  const scrollRestored = await exec(win, `(() => {
    const el = document.querySelector('[data-ai-messages]')
    return el ? { top: el.scrollTop, bottom: el.scrollHeight - el.scrollTop - el.clientHeight } : null
  })()`)
  await waitFor(win, `!document.querySelector('textarea[placeholder*="正在生成"]')`, 'AI idle', 15000).catch(() => {})
  const ui = await exec(win, `(() => {
    const text = document.body.innerText || ''
    const busy = !!document.querySelector('textarea[placeholder*="正在生成"]')
    const stop = [...document.querySelectorAll('button')].some(b => (b.textContent || '').trim() === '停止')
    return {
      hasFinal: text.includes('工具链测试完成'),
      hasTool: text.includes('query_database') || text.includes('查询了') || text.includes('调用了') || text.includes('返回'),
      busy,
      stop,
      thinkingOpenAfter: [...document.querySelectorAll('[data-thinking-block]')].pop()?.getAttribute('data-thinking-open') || '',
      text: text.slice(-1200),
    }
  })()`)

  // 气泡操作：复制 / 编辑 / 撤回；撤回/编辑会重置该气泡及之后的记录
  await exec(win, `(() => {
    window.__aiConfirms = []
    window.confirm = (message) => {
      window.__aiConfirms.push(String(message || ''))
      return true
    }
    return true
  })()`)
  const actions = await exec(win, `(() => {
    const rows = [...document.querySelectorAll('[data-message-id]')]
    return rows.map(row => ({
      role: row.getAttribute('data-message-role') || '',
      id: row.getAttribute('data-message-id') || '',
      buttons: [...row.querySelectorAll('[data-message-actions] button')].map(b => (b.textContent || '').trim()),
    }))
  })()`)
  const actionButtonsReady = actions.length >= 2 && actions.every(row => row.buttons.includes('复制') && row.buttons.includes('编辑') && row.buttons.includes('撤回'))
  // 编辑用户气泡并重发：应截断原提问及其后的回答，再生成新一轮
  const editSaveClicked = await exec(win, `(() => {
    const user = document.querySelector('[data-message-role="user"]')
    const edit = [...(user?.querySelectorAll('button') || [])].find(b => (b.textContent || '').trim() === '编辑')
    if (!edit) return false
    edit.click()
    return true
  })()`)
  await wait(200)
  const editSaved = await exec(win, `(() => {
    const editor = document.querySelector('[data-message-role="user"] textarea[aria-label="编辑提问"]')
    if (!editor) return false
    const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set
    setter.call(editor, '编辑后的提问：北陆图书馆王座')
    editor.dispatchEvent(new Event('input', { bubbles: true }))
    return true
  })()`)
  await wait(150)
  const editSendClicked = await exec(win, `(() => {
    const user = document.querySelector('[data-message-role="user"]')
    const button = [...(user?.querySelectorAll('button') || [])].find(b => (b.textContent || '').includes('保存并重发'))
    if (!button || button.disabled) return false
    button.click()
    return true
  })()`)
  await waitFor(win, `document.querySelectorAll('[data-message-role="assistant"]').length >= 1 && !document.querySelector('textarea[placeholder*="正在生成"]')`, 'edited AI answer', 20000).catch(() => {})
  const editedState = await exec(win, `(() => {
    const users = [...document.querySelectorAll('[data-message-role="user"]')]
    const assistants = [...document.querySelectorAll('[data-message-role="assistant"]')]
    return {
      userCount: users.length,
      assistantCount: assistants.length,
      userText: users[0]?.innerText || '',
      assistantText: assistants[assistants.length - 1]?.innerText || '',
    }
  })()`)
  // 编辑回答：只保存内容，不应再发请求
  const assistantEditOpened = await exec(win, `(() => {
    const assistant = [...document.querySelectorAll('[data-message-role="assistant"]')].pop()
    const button = [...(assistant?.querySelectorAll('button') || [])].find(b => (b.textContent || '').trim() === '编辑')
    if (!button) return false
    button.click()
    return true
  })()`)
  await wait(200)
  const assistantEdited = await exec(win, `(() => {
    const editor = document.querySelector('[data-message-role="assistant"] textarea[aria-label="编辑回答"]')
    if (!editor) return false
    const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set
    setter.call(editor, '编辑后的回答')
    editor.dispatchEvent(new Event('input', { bubbles: true }))
    return true
  })()`)
  await wait(150)
  const assistantSaveClicked = await exec(win, `(() => {
    const assistant = [...document.querySelectorAll('[data-message-role="assistant"]')].pop()
    const button = [...(assistant?.querySelectorAll('button') || [])].find(b => (b.textContent || '').trim() === '保存')
    if (!button || button.disabled) return false
    button.click()
    return true
  })()`)
  await wait(300)
  const afterAssistantEdit = await exec(win, `(() => ({
    assistantText: [...document.querySelectorAll('[data-message-role="assistant"]')].pop()?.innerText || '',
    requests: 0,
  }))()`)
  afterAssistantEdit.requests = requests.length
  const assistantWithdrawn = await exec(win, `(() => {
    const assistant = [...document.querySelectorAll('[data-message-role="assistant"]')].pop()
    const button = [...(assistant?.querySelectorAll('button') || [])].find(b => (b.textContent || '').includes('撤回'))
    if (!button) return false
    button.click()
    return true
  })()`)
  await wait(300)
  const afterAssistantWithdraw = await exec(win, `(() => ({
    assistants: document.querySelectorAll('[data-message-role="assistant"]').length,
    users: document.querySelectorAll('[data-message-role="user"]').length,
    hasFinal: (document.body.innerText || '').includes('工具链测试完成'),
  }))()`)
  const userEditOpened = await exec(win, `(() => {
    const user = document.querySelector('[data-message-role="user"]')
    const button = [...(user?.querySelectorAll('button') || [])].find(b => (b.textContent || '').trim() === '编辑')
    if (!button) return false
    button.click()
    return true
  })()`)
  await wait(250)
  const userEditor = await exec(win, `(() => {
    const editor = document.querySelector('[data-message-role="user"] textarea[aria-label="编辑提问"]')
    return { found: !!editor, value: editor?.value || '' }
  })()`)
  const editCanceled = await exec(win, `(() => {
    const user = document.querySelector('[data-message-role="user"]')
    const button = [...(user?.querySelectorAll('button') || [])].find(b => (b.textContent || '').trim() === '取消')
    if (!button) return false
    button.click()
    return true
  })()`)
  await wait(200)
  const userWithdrawn = await exec(win, `(() => {
    const user = document.querySelector('[data-message-role="user"]')
    const button = [...(user?.querySelectorAll('button') || [])].find(b => (b.textContent || '').trim() === '撤回')
    if (!button) return false
    button.click()
    return true
  })()`)
  await wait(300)
  const afterUserWithdraw = await exec(win, `(() => ({
    users: document.querySelectorAll('[data-message-role="user"]').length,
    assistants: document.querySelectorAll('[data-message-role="assistant"]').length,
    input: document.querySelector('textarea[placeholder*="问问"]')?.value || '',
  }))()`)
  const confirmMessages = await exec(win, `window.__aiConfirms || []`)
  const actionFlow = {
    actionButtonsReady,
    confirmMessages,
    editSaveClicked,
    editSaved,
    editSendClicked,
    editedState,
    assistantEditOpened,
    assistantEdited,
    assistantSaveClicked,
    afterAssistantEdit,
    assistantWithdrawn,
    afterAssistantWithdraw,
    userEditOpened,
    userEditor,
    editCanceled,
    userWithdrawn,
    afterUserWithdraw,
  }

  const first = requests[0] || {}
  const second = requests[1] || {}
  const secondTools = (second.messages || []).filter(m => m.role === 'tool')
  const secondTool = secondTools[0]
  const third = requests[2] || {}
  const thirdUser = [...(third.messages || [])].reverse().find(m => m.role === 'user')
  const thirdHasEdited = String(thirdUser?.content || '').includes('编辑后的提问')
  const result = {
    ok: Boolean(
      sent && requests.length >= 2 && ui.hasFinal && !ui.busy && !ui.stop &&
      thinkingFirst.found && thinkingFirst.open === '1' &&
      thinkingSecond.found && thinkingSecond.open === '1' &&
      thinkingSecond.text.includes('第一轮思考') && thinkingSecond.text.includes('第二轮思考') &&
      ui.thinkingOpenAfter === '1' &&
      actionButtonsReady && confirmMessages.length >= 4 &&
      confirmMessages.some(message => message.includes('编辑并保存这条提问')) &&
      confirmMessages.some(message => message.includes('编辑并保存这条回答')) &&
      confirmMessages.some(message => message.includes('撤回这条提问')) &&
      confirmMessages.some(message => message.includes('撤回这条回答')) &&
      editSaveClicked && editSaved && editSendClicked && editedState.userCount === 1 && editedState.assistantCount === 1 && editedState.userText.includes('编辑后的提问') &&
      assistantEditOpened && assistantEdited && assistantSaveClicked && afterAssistantEdit.assistantText.includes('编辑后的回答') && afterAssistantEdit.requests === 3 &&
      assistantWithdrawn && afterAssistantWithdraw.assistants === 0 && !afterAssistantWithdraw.hasFinal &&
      userEditOpened && userEditor.found && userEditor.value.includes('北陆图书馆') && editCanceled &&
      userWithdrawn && afterUserWithdraw.users === 0 && afterUserWithdraw.assistants === 0 && afterUserWithdraw.input.includes('编辑后的提问') &&
      scrollBefore.found && scrollAfter.jumpVisible && scrollAfter.top < 120 && scrollRestored?.bottom < 160 &&
      Array.isArray(first.tools) && first.tools.some(t => t.function?.name === 'query_database') &&
      secondTool && String(secondTool.content || '').includes('rows') && secondTools.length === 2 && thirdHasEdited
    ),
    sent,
    requestCount: requests.length,
    firstToolNames: (first.tools || []).map(t => t.function?.name).filter(Boolean),
    secondHasToolResult: Boolean(secondTool),
    secondToolCount: secondTools.length,
    thirdHasEdited,
    secondToolPreview: secondTool ? String(secondTool.content || '').slice(0, 300) : '',
    thinkingFirst, thinkingSecond, scrollBefore, scrollAfter, scrollRestored,
    actionFlow,
    ui,
  }
  return result
}

let fakeServer = null
let started = false
app.on('browser-window-created', (_event, win) => {
  if (started) return
  win.webContents.once('did-finish-load', async () => {
    if (started) return
    started = true
    try {
      const result = await run(win)
      finish(result, result.ok ? 0 : 1)
    } catch (error) {
      finish({ ok: false, error: error.message, stack: error.stack, requests }, 1)
    }
  })
})

async function boot() {
  const { server, port } = await startFakeLlm()
  fakeServer = server
  // 必须在主进程/AI 组件读取 user.json 之前写好假 LLM 配置
  const userCfg = path.join(dataDir, 'user.json')
  let cfg = {}
  try { cfg = JSON.parse(fs.readFileSync(userCfg, 'utf8')) } catch (_) {}
  cfg.aiSettings = {
    provider: 'custom',
    mode: 'quick',
    temperature: 0.1,
    systemPrompt: '',
    providers: {
      deepseek: { apiKey: '', baseUrl: '', model: 'deepseek-flash' },
      chatgpt: { apiKey: '', baseUrl: '', model: 'gpt-5.6-luna' },
      custom: { apiKey: 'test', baseUrl: `http://127.0.0.1:${port}`, model: 'test-model' },
    },
  }
  fs.writeFileSync(userCfg, JSON.stringify(cfg, null, 2))
  require(path.join(PROJECT_ROOT, 'electron', 'main.js'))
}

boot().catch((error) => finish({ ok: false, error: error.message, stack: error.stack }, 1))
