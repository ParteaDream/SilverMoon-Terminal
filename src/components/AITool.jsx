import { useState, useEffect, useRef, useCallback, memo } from 'react'
import { createPortal } from 'react-dom'
import {
  Bot, Sparkles, Send, Square, Settings2, Plus, Trash2, MessageSquare, KeyRound,
  Eye, EyeOff, RotateCcw, ChevronLeft, PanelLeft, Database, Check, Loader2, Wand2, Cpu, Link2,
  Copy, Brain, Zap, Server, RefreshCw, ArrowDown, Pencil, Undo2
} from 'lucide-react'
import AIMarkdown from './AIMarkdown'
import Menu from './Menu'
import { AI_PROVIDERS, getProvider, DEFAULT_SYSTEM_PROMPT, defaultAiSettings, migrateAiSettings, newConversationId, retiredModelNames } from '../utils/aiProviders'
import { AI_DB_TOOLS, QUICK_DB_TOOLS, buildApiMessages } from '../utils/aiMessages'
import { DB_GUIDE_BRIEF, DEEP_MODE_GUIDE, QUICK_MODE_GUIDE, buildDatabaseGuideMarkdown, buildQuestionRoutingHint, getDatabaseGuide, getTableNote, searchDatabaseTables } from '../utils/aiDatabaseGuide'
import { replaceMessageAndTruncate, withdrawFromMessage } from '../utils/aiConversation.mjs'
import { LORE_DOSSIERS, LORE_PROMPT_BLOCK, buildLoreTurnHint, getLoreDossier, readLoreDossier, searchLore } from '../utils/loreData.mjs'

const MAX_HISTORY = 30
const TOOL_ROUND_LIMIT = { deep: 24, quick: 4 }
const DATABASE_GUIDE_MARKDOWN = buildDatabaseGuideMarkdown()


// ── 工具函数 ──
function fmtTime(ts) {
  if (!ts) return ''
  const d = new Date(ts.replace(' ', 'T'))
  if (isNaN(d.getTime())) return ts
  const now = new Date()
  const sameDay = d.toDateString() === now.toDateString()
  if (sameDay) {
    return d.getHours().toString().padStart(2, '0') + ':' + d.getMinutes().toString().padStart(2, '0')
  }
  const diffDays = Math.floor((now - d) / 86400000)
  if (diffDays === 1) return '昨天'
  if (diffDays < 7) return diffDays + '天前'
  return (d.getMonth() + 1) + '月' + d.getDate() + '日'
}

function genRequestId() {
  return 'ai_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 10)
}

function makeMessage(role, content, extra) {
  return { id: 'm_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6), role, content, createdAt: new Date().toISOString(), ...extra }
}

// ── 主组件 ──
export default function AITool({ initialData }) {
  const [settings, setSettings] = useState(() => defaultAiSettings())
  const [showSettings, setShowSettings] = useState(false)
  const [conversations, setConversations] = useState([])
  const [activeId, setActiveId] = useState(null)
  const [input, setInput] = useState('')
  const [schema, setSchema] = useState('')
  const [schemaTables, setSchemaTables] = useState([])
  const [showGuide, setShowGuide] = useState(false)
  const [busy, setBusy] = useState(false)
  const [pending, setPending] = useState(null)
  const [sidebarOpen, setSidebarOpen] = useState(true)
  const [notice, setNotice] = useState(null)
  const messagesRef = useRef(null)
  const stickBottomRef = useRef(true)
  const lastScrollTopRef = useRef(0)
  const [atBottom, setAtBottom] = useState(true)
  const appliedPrefillRef = useRef('')

  // 阅读页「问 AI」等入口通过 app.data.prefill 预填问题；只落进输入框，不自动发送
  useEffect(() => {
    const prefill = typeof initialData?.prefill === 'string' ? initialData.prefill.trim() : ''
    if (!prefill || prefill === appliedPrefillRef.current) return
    appliedPrefillRef.current = prefill
    setInput(prefill)
    setTimeout(() => textareaRef.current?.focus(), 60)
  }, [initialData])
  const [editing, setEditing] = useState(null) // { id, role, text }
  const textareaRef = useRef(null)
  const busyRef = useRef(false)
  const abortRef = useRef(null)
  const convRef = useRef(null)
  const streamTextRef = useRef('')
  // 流式渲染节流：chunk 事件只累积到 ref，由 rAF 统一刷新 state，
  // 避免每个 IPC 块触发一次整树重渲染（长回答时会导致卡顿/内存暴涨，且并发渲染中穿插 setState 触发 React 警告）
  const pendingRef = useRef(null)
  const reasoningRef = useRef('')
  const flushRafRef = useRef(null)

  const activeConv = conversations.find(c => c.id === activeId) || null
  const provider = getProvider(settings.provider)
  // 当前供应商的独立配置（API Key / 地址 / 模型）
  const providerCfg = settings.providers?.[settings.provider] || { apiKey: '', baseUrl: '', model: '' }
  const mode = settings.mode === 'deep' ? 'deep' : 'quick'

  // ── 初始化：设置 + 会话 + 表结构 ──
  useEffect(() => {
    (async () => {
      try {
        const res = await window.electronAPI?.getUserConfig()
        if (res?.config?.aiSettings) {
          const migrated = migrateAiSettings(res.config.aiSettings)
          setSettings(migrated)
          // 旧结构（平铺 apiKey）迁移后立即持久化新结构
          window.electronAPI?.setUserConfig('aiSettings', migrated).catch(() => {})
        }
      } catch (_) {}
    })()
    window.electronAPI?.aiLoadConversations().then(list => {
      if (Array.isArray(list)) setConversations(list)
    }).catch(() => {})
    window.electronAPI?.aiGetSchema().then(res => {
      if (res?.success) {
        setSchema(res.schema)
        setSchemaTables(Array.isArray(res.tables) ? res.tables : [])
      }
    }).catch(() => {})
  }, [])

  // ── 兜底保存 ──
  const persistRef = useRef(null)
  useEffect(() => {
    persistRef.current = (conv) => {
      if (!conv) return
      window.electronAPI?.aiSaveConversation({ id: conv.id, title: conv.title, messages: conv.messages }).catch(() => {})
    }
  }, [])

  useEffect(() => { setEditing(null) }, [activeId])

  // ── 自动保存（对话内容或标题变化时）──
  useEffect(() => {
    if (!activeConv) return
    const timer = setTimeout(() => persistRef.current?.(activeConv), 400)
    return () => clearTimeout(timer)
  }, [activeConv?.messages?.length, activeConv?.title])

  // ── 卸载兜底：中止请求 + 保存 ──
  useEffect(() => {
    return () => {
      if (flushRafRef.current) cancelAnimationFrame(flushRafRef.current)
      if (busyRef.current && abortRef.current) window.electronAPI?.aiChatAbort(abortRef.current).catch(() => {})
      if (convRef.current) persistRef.current?.(convRef.current)
    }
  }, [])

  // ── 订阅流式事件（节流版）：事件只写 ref，rAF 合帧后统一刷新 ──
  const setPendingState = useCallback((next) => {
    pendingRef.current = next
    setPending(next)
  }, [])

  const scheduleFlush = useCallback(() => {
    if (flushRafRef.current) return
    flushRafRef.current = requestAnimationFrame(() => {
      flushRafRef.current = null
      const p = pendingRef.current
      if (!p) return
      setPendingState({ ...p, text: streamTextRef.current, reasoning: reasoningRef.current })
    })
  }, [setPendingState])

  useEffect(() => {
    const off = window.electronAPI?.onAiChatEvent?.(payload => {
      if (!payload || payload.requestId !== abortRef.current) return
      if (payload.type === 'chunk') streamTextRef.current += payload.text || ''
      else if (payload.type === 'reasoning') reasoningRef.current += payload.text || ''
      scheduleFlush()
    })
    return off
  }, [scheduleFlush])

  // ── 自动滚动：只有用户原本就在底部时才跟随；向上翻阅时完全不打扰 ──
  const handleMessagesScroll = useCallback(() => {
    const el = messagesRef.current
    if (!el) return
    const top = el.scrollTop
    const previous = lastScrollTopRef.current
    lastScrollTopRef.current = top
    const nearBottom = el.scrollHeight - top - el.clientHeight < 80
    // 只要用户主动向上滚，就立刻停止跟随，哪怕只滚了几像素；
    // 向下滚回底部附近时再恢复自动跟随。
    if (top < previous - 1) stickBottomRef.current = false
    else if (nearBottom) stickBottomRef.current = true
    setAtBottom(stickBottomRef.current)
  }, [])

  const scrollToBottom = useCallback((smooth = false) => {
    const el = messagesRef.current
    if (!el) return
    stickBottomRef.current = true
    setAtBottom(true)
    if (smooth) el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' })
    else el.scrollTop = el.scrollHeight
  }, [])

  useEffect(() => {
    if (!stickBottomRef.current) return
    const el = messagesRef.current
    if (el) el.scrollTop = el.scrollHeight
  }, [pending?.text, pending?.reasoning, pending?.toolRuns?.length, activeId, activeConv?.messages?.length])

  // ── 设置持久化（user.json）：apiKey/baseUrl/model 归属当前供应商分桶，temperature/systemPrompt 为全局 ──
  const BUCKET_KEYS = ['apiKey', 'baseUrl', 'model']
  function updateSettings(patch) {
    setSettings(prev => {
      const next = { ...prev, providers: { ...prev.providers } }
      const pid = next.provider
      for (const [k, v] of Object.entries(patch || {})) {
        if (BUCKET_KEYS.includes(k)) {
          next.providers[pid] = { ...(next.providers[pid] || {}), [k]: v }
        } else {
          next[k] = v
        }
      }
      window.electronAPI?.setUserConfig('aiSettings', next).catch(() => {})
      return next
    })
  }

  const commitConversation = useCallback((next) => {
    if (!next) return
    convRef.current = next
    setConversations(prev => prev.map(c => c.id === next.id ? next : c))
    persistRef.current?.(next)
  }, [])

  const startEdit = useCallback((msg) => {
    if (busy || !msg?.content || !activeConv) return
    const index = activeConv.messages.findIndex(m => m.id === msg.id)
    if (index < 0) return
    const after = activeConv.messages.length - index - 1
    const isQuestion = msg.role === 'user'
    const message = [
      isQuestion
        ? '编辑并保存这条提问后会重置它及其之后的记录，并重新发送。'
        : '编辑并保存这条回答后会重置它及其之后的记录。',
      after > 0 ? `将同时删除之后 ${after} 条记录。` : '',
      '是否继续？',
    ].filter(Boolean).join('\n')
    if (!window.confirm(message)) return
    setEditing({ id: msg.id, role: msg.role, text: msg.content })
  }, [activeConv, busy])

  const cancelEdit = useCallback(() => setEditing(null), [])

  const updateEditingText = useCallback((text) => {
    setEditing(prev => prev ? { ...prev, text } : prev)
  }, [])

  const saveEdit = useCallback(async (msg, text) => {
    if (!activeConv || busy) return
    const edited = replaceMessageAndTruncate(activeConv.messages, msg.id, text)
    if (!edited) return
    const updatedAt = new Date().toISOString()
    if (msg.role === 'user') {
      const next = {
        ...activeConv,
        title: edited.index === 0 ? edited.message.content.slice(0, 24) : activeConv.title,
        messages: edited.messages,
        updatedAt,
      }
      setEditing(null)
      commitConversation(next)
      setInput('')
      stickBottomRef.current = true
      setAtBottom(true)
      await runChat(next)
      return
    }
    const next = {
      ...activeConv,
      messages: edited.messages,
      updatedAt,
    }
    setEditing(null)
    commitConversation(next)
    setNotice({ type: 'ok', text: '已编辑该气泡，之后的记录已重置。' })
  }, [activeConv, busy, commitConversation, runChat])

  const withdrawFrom = useCallback((msg) => {
    if (!activeConv || busy) return
    const withdrawn = withdrawFromMessage(activeConv.messages, msg.id)
    if (!withdrawn) return
    const after = activeConv.messages.length - withdrawn.index - 1
    const isQuestion = msg.role === 'user'
    const message = [
      isQuestion
        ? '撤回这条提问及其之后的全部记录；原文会放回输入框。'
        : '撤回这条回答及其之后的全部记录。',
      after > 0 ? `将同时删除之后 ${after} 条记录。` : '',
      '是否继续？',
    ].filter(Boolean).join('\n')
    if (!window.confirm(message)) return
    const next = {
      ...activeConv,
      title: withdrawn.messages.length ? activeConv.title : '新对话',
      messages: withdrawn.messages,
      updatedAt: new Date().toISOString(),
    }
    setEditing(null)
    commitConversation(next)
    if (msg.role === 'user') {
      setInput(msg.content || '')
      setTimeout(() => textareaRef.current?.focus(), 50)
      setNotice({ type: 'ok', text: '已撤回该提问，之后的记录已重置。' })
    } else {
      setNotice({ type: 'ok', text: '已撤回该回答，之后的记录已重置。' })
    }
  }, [activeConv, busy, commitConversation])

  // ── 会话操作 ──
  function newChat() {
    if (busy) return
    const conv = { id: newConversationId(), title: '新对话', messages: [], createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() }
    setConversations(prev => [conv, ...prev])
    setActiveId(conv.id)
    convRef.current = conv
    setEditing(null)
    stickBottomRef.current = true
    setAtBottom(true)
    setShowSettings(false)
    setTimeout(() => textareaRef.current?.focus(), 50)
  }

  function selectConversation(id) {
    if (busy) return
    if (convRef.current) persistRef.current?.(convRef.current)
    setActiveId(id)
    setEditing(null)
    stickBottomRef.current = true
    setAtBottom(true)
    setShowSettings(false)
    const conv = conversations.find(c => c.id === id)
    convRef.current = conv || null
  }

  async function deleteConversation(id) {
    if (busy) return
    const conv = conversations.find(c => c.id === id)
    if (conv && conv.messages.length > 0) {
      if (!window.confirm('确定删除该会话？此操作不可撤销。')) return
    }
    await window.electronAPI?.aiDeleteConversation(id).catch(() => {})
    setConversations(prev => prev.filter(c => c.id !== id))
    if (activeId === id) {
      setActiveId(null)
      convRef.current = null
    }
  }
  // ── 发送消息：准备会话后进入对话循环 ──
  async function sendMessage(textOverride) {
    const text = (textOverride ?? input).trim()
    if (!text || busy || editing) return

    let conv = activeConv
    if (!conv) {
      conv = { id: newConversationId(), title: '新对话', messages: [], createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() }
      setConversations(prev => [conv, ...prev])
      setActiveId(conv.id)
    }
    convRef.current = conv
    setEditing(null)
    const firstMsg = conv.messages.length === 0
    const userMsg = makeMessage('user', text)
    conv.messages = [...conv.messages, userMsg]
    if (firstMsg) conv.title = text.slice(0, 24)
    setConversations(prev => prev.map(c => c.id === conv.id ? conv : c))
    stickBottomRef.current = true
    setAtBottom(true)
    setInput('')
    setNotice(null)
    persistRef.current?.(conv)
    await runChat(conv)
  }

  // ── 对话循环（含数据库工具调用）──
  async function runChat(conv) {
    setBusy(true)
    busyRef.current = true

    let toolRuns = []
    const runMode = settings.mode === 'deep' ? 'deep' : 'quick'
    const maxRounds = runMode === 'deep' ? TOOL_ROUND_LIMIT.deep : TOOL_ROUND_LIMIT.quick
    const toolsForMode = runMode === 'deep' ? AI_DB_TOOLS : QUICK_DB_TOOLS
    const modeGuide = runMode === 'deep' ? DEEP_MODE_GUIDE : QUICK_MODE_GUIDE
    // 当前供应商的请求配置（provider + 分桶 API Key/地址/模型 + 全局温度 + 模式预算）
    const requestSettings = {
      provider: settings.provider,
      ...providerCfg,
      temperature: settings.temperature,
      mode: runMode,
      maxTokens: runMode === 'deep' ? 8192 : 3072,
      idleTimeoutMs: runMode === 'deep' ? 120000 : 30000,
      totalTimeoutMs: runMode === 'deep' ? 180000 : 50000,
    }
    // contextMsgs 累积所有轮次（含工具调用链），确保第 N 轮能看到前面所有查询结果
    reasoningRef.current = '' // 一次提问内跨工具轮次累积，思考块不因轮次切换而卸载
    let contextMsgs = [...conv.messages]
    const lastUserText = contextMsgs[contextMsgs.length - 1]?.content || ''
    const questionHint = buildQuestionRoutingHint(lastUserText, schemaTables, runMode === 'deep' ? 6 : 2)
    const loreHint = buildLoreTurnHint(lastUserText)
    const guideForTurn = DB_GUIDE_BRIEF + '\n\n' + modeGuide + questionHint
      + '\n\n' + LORE_PROMPT_BLOCK + loreHint
    let apiMessages = buildApiMessages(contextMsgs.slice(0, -1), lastUserText, settings.systemPrompt, schema, DEFAULT_SYSTEM_PROMPT, guideForTurn)
    let finalContent = ''
    let finalToolCalls = null
    let finalToolResults = null
    let wasAborted = false

    try {
      for (let round = 0; round < maxRounds; round++) {
        const requestId = genRequestId()
        abortRef.current = requestId
        streamTextRef.current = ''
        setPendingState({ requestId, text: '', toolRuns: [...toolRuns], reasoning: reasoningRef.current })

        let guardTimer = null
        let res
        try {
          const call = window.electronAPI?.aiChat({ requestId, messages: apiMessages, settings: requestSettings, tools: toolsForMode })
          const timeoutMs = runMode === 'deep' ? 185000 : 55000
          res = await Promise.race([
            call,
            new Promise((_, reject) => {
              guardTimer = setTimeout(() => {
                window.electronAPI?.aiChatAbort(requestId).catch(() => {})
                reject(new Error(runMode === 'deep'
                  ? `AI 请求超时（${Math.round(timeoutMs / 1000)} 秒）。请重试，或切换到快速模式。`
                  : `AI 请求超时（${Math.round(timeoutMs / 1000)} 秒）。请缩小问题范围后重试。`))
              }, timeoutMs)
            }),
          ])
        } finally {
          if (guardTimer) clearTimeout(guardTimer)
        }
        if (!res || res.error) {
          const err = res?.error || '请求失败'
          setNotice({ type: 'error', text: err })
          finalContent = '❌ ' + err
          break
        }
        if (res.aborted) {
          wasAborted = true
          finalContent = streamTextRef.current
          break
        }

        finalContent = res.content || ''
        const toolCalls = res.toolCalls || []
        finalToolCalls = toolCalls.length ? toolCalls : null
        if (toolCalls.length === 0) break

        // 执行工具调用（SQL / schema 导航）——单个工具 try/catch，任何异常也产出结果消息，保证与 tool_calls 配对完整
        finalToolResults = []
        for (const tc of toolCalls) {
          let content
          let ok = false
          let rowCount = 0
          let cellCut = false
          try {
            let parsed = {}
            try { parsed = JSON.parse(tc.arguments || '{}') } catch (_) {}
            const name = String(tc.name || '')
            const sql = String(parsed.sql || '').trim()
            const explain = String(
              parsed.explain
              || (name === 'search_database_schema' ? `搜索表结构：${parsed.query || ''}` : '')
              || (name === 'describe_database_table' ? `查看表：${parsed.table || ''}` : '')
              || (name === 'get_database_guide' ? `读取数据库导览${parsed.section ? '：' + parsed.section : ''}` : '')
              || (name === 'query_quest_database' ? '查询旅记正文库' : '')
              || (name === 'search_lore_index' ? `检索认知层：${parsed.query || ''}` : '')
              || (name === 'read_lore_dossier' ? `读取认知层条目：${parsed.id || ''}` : '')
              || '查询数据库',
            ).slice(0, 120)
            const maxCellChars = Number(parsed.max_cell_chars) > 0 ? Number(parsed.max_cell_chars) : undefined
            toolRuns = [...toolRuns, { id: tc.id, name, sql, explain, status: 'running', maxCellChars }]
            setPendingState({ requestId: abortRef.current, text: finalContent, toolRuns: [...toolRuns], reasoning: reasoningRef.current })

            if (name === 'search_database_schema') {
              const query = String(parsed.query || '').trim()
              const limit = Math.max(1, Math.min(20, Number(parsed.limit) || 8))
              const results = searchDatabaseTables(schemaTables, query, limit)
              content = JSON.stringify({ query, results })
              ok = true
              rowCount = results.length
            } else if (name === 'describe_database_table') {
              const table = String(parsed.table || '').trim()
              const desc = await window.electronAPI?.aiDescribeTable(table) || {}
              const note = getTableNote(table)
              content = JSON.stringify({
                ...desc,
                guide: note ? { purpose: note.purpose, relations: note.relations, keywords: note.keywords, example: note.example } : null,
              })
              ok = !!desc.success
              rowCount = Array.isArray(desc.sample) ? desc.sample.length : 0
            } else if (name === 'query_quest_database') {
              if (!sql) {
                content = JSON.stringify({ error: 'SQL 为空' })
              } else {
                const q = await window.electronAPI?.questQuery(sql, maxCellChars ? { maxCellChars } : undefined) || {}
                if (!q.ok || q.error) {
                  content = JSON.stringify({ error: q.error || '旅记数据库查询失败' })
                } else {
                  ok = true
                  rowCount = (q.rows || []).length
                  content = JSON.stringify({ rows: q.rows, rowCount: q.rowCount, truncated: q.truncated })
                }
              }
            } else if (name === 'search_lore_index') {
              const query = String(parsed.query || '').trim()
              const category = String(parsed.category || '').trim() || undefined
              const results = searchLore(query, { limit: parsed.limit, category })
              content = JSON.stringify({ query, results, note: '这是目录级结果；需要引文与置信度时调用 read_lore_dossier。' })
              ok = true
              rowCount = results.length
            } else if (name === 'read_lore_dossier') {
              const id = String(parsed.id || '').trim()
              const text = readLoreDossier(id)
              if (!text) {
                content = JSON.stringify({ error: '认知层没有这个条目', id, available: LORE_DOSSIERS.map(item => item.id) })
              } else {
                content = text
                ok = true
                rowCount = getLoreDossier(id)?.claims?.length || 0
              }
            } else if (name === 'get_database_guide') {
              const section = String(parsed.section || '').trim()
              const guide = getDatabaseGuide(section)
              content = JSON.stringify({ section, guide })
              ok = true
              rowCount = 0
            } else if (!sql) {
              content = JSON.stringify({ error: 'SQL 为空' })
            } else {
              const q = await window.electronAPI?.aiQueryDb(sql, [], maxCellChars ? { maxCellChars } : undefined) || {}
              if (q.error) {
                content = JSON.stringify({ error: q.error })
              } else {
                ok = true
                rowCount = (q.data || []).length
                cellCut = !!q.cellTruncated
                content = JSON.stringify({ rows: q.data, truncated: q.truncated, cellTruncated: q.cellTruncated, sizeTruncated: q.sizeTruncated })
              }
            }
            toolRuns = toolRuns.map(t => t.id === tc.id ? { ...t, status: ok ? 'done' : 'error', rowCount, cellCut } : t)
          } catch (err) {
            // 工具执行异常：仍产出错误结果，保证每个 tool_call 都有响应
            content = JSON.stringify({ error: '工具执行异常: ' + (err?.message || '未知错误') })
            toolRuns = toolRuns.map(t => t.id === tc.id ? { ...t, status: 'error', error: err?.message } : t)
          }
          setPendingState({ requestId: abortRef.current, text: finalContent, toolRuns: [...toolRuns], reasoning: reasoningRef.current })
          finalToolResults.push({ tool_call_id: tc.id, content })
        }

        // 携带工具结果继续下一轮（assistant 消息累积进 contextMsgs，保证后续轮上下文完整）
        const assistantMsg = makeMessage('assistant', finalContent, { toolCalls, toolResults: finalToolResults })
        contextMsgs = [...contextMsgs, assistantMsg]
        apiMessages = buildApiMessages(contextMsgs, '', settings.systemPrompt, schema, DEFAULT_SYSTEM_PROMPT, guideForTurn)
      }
      // 轮次用尽：如果最后停在工具调用，给出可操作提示，而不是空白气泡
      if (!finalContent.trim() && finalToolCalls) {
        finalContent = runMode === 'deep'
          ? `已达到本轮工具调用上限（${TOOL_ROUND_LIMIT.deep} 轮）。请缩小问题范围，或把问题拆成几个小问题继续查。`
          : '快速模式检索轮次有限；结果不够时请切换到深度模式继续。'
      }
    } catch (e) {
      setNotice({ type: 'error', text: '请求出错: ' + (e.message || '未知错误') })
      finalContent = (finalContent || '') + '\n\n> ❌ ' + (e.message || '未知错误')
    }

    // 空回答兜底：模型既没输出文本也没调用工具时给出提示，避免空白气泡
    if (!finalContent.trim() && !finalToolCalls && !wasAborted) {
      finalContent = '⚠️ 模型未生成有效回答，请重试一次或换个问法。'
      setNotice({ type: 'error', text: '模型未生成回答，已提示' })
    }

    // 提交助手消息（回答过长时截断保存，保护数据库与界面）
    const MAX_MSG_CHARS = 200000
    let commitContent = finalContent
    if (commitContent.length > MAX_MSG_CHARS) {
      commitContent = commitContent.slice(0, MAX_MSG_CHARS) + '\n\n> ⚠️ 回答过长，已截断保存'
      setNotice({ type: 'error', text: '回答过长，已截断保存' })
    }
    // 配对完整性兜底：toolResults 必须覆盖每个 tool_call_id，防止残缺历史在下次请求触发 API 400
    const toolCallsFinal = finalToolCalls || []
    const toolResultsFinal = [...(finalToolResults || [])]
    for (const tc of toolCallsFinal) {
      if (!toolResultsFinal.some(tr => tr && tr.tool_call_id === tc.id)) {
        toolResultsFinal.push({ tool_call_id: tc.id, content: JSON.stringify({ error: '工具结果缺失' }) })
      }
    }
    const assistantMsg = makeMessage('assistant', commitContent, {
      toolCalls: toolCallsFinal,
      toolResults: toolResultsFinal,
      reasoning: reasoningRef.current ? reasoningRef.current.slice(0, 50000) : undefined,
      aborted: wasAborted,
    })
    conv.messages = [...conv.messages, assistantMsg]
    conv.updatedAt = new Date().toISOString()
    setConversations(prev => prev.map(c => c.id === conv.id ? conv : c))
    persistRef.current?.(conv)
    setPendingState(null)
    setBusy(false)
    busyRef.current = false
    abortRef.current = null
    setTimeout(() => textareaRef.current?.focus(), 50)
  }

  // ── 停止生成 ──
  function stopGenerating() {
    if (abortRef.current) {
      window.electronAPI?.aiChatAbort(abortRef.current).catch(() => {})
    }
  }

  // ── 重新生成 ──
  const regenerate = useCallback(async () => {
    if (!activeConv || busy) return
    const last = activeConv.messages[activeConv.messages.length - 1]
    if (!last || last.role !== 'assistant') return
    const userMsg = [...activeConv.messages].reverse().find(m => m.role === 'user')
    if (!userMsg) return
    const conv = { ...activeConv, messages: activeConv.messages.slice(0, -1) }
    setEditing(null)
    setConversations(prev => prev.map(c => c.id === conv.id ? conv : c))
    convRef.current = conv
    await runChat(conv)
  }, [activeConv, busy])

  // ── 复制文本 ──
  const copyText = useCallback(async (text) => {
    try {
      await navigator.clipboard.writeText(text)
      setNotice({ type: 'ok', text: '已复制' })
      setTimeout(() => setNotice(null), 1500)
    } catch (_) {}
  }, [])

  // ── 设置：测试连接 ──
  const [testing, setTesting] = useState(false)
  const [testResult, setTestResult] = useState(null)
  async function testConnection() {
    setTesting(true)
    setTestResult(null)
    try {
      const api = window.electronAPI
      if (!api?.aiTestConnection) {
        setTestResult({ ok: false, text: '连接失败：主进程接口未就绪，请完全退出应用后重新启动' })
        return
      }
      const res = await api.aiTestConnection({ provider: settings.provider, ...providerCfg, temperature: settings.temperature })
      if (res?.success) setTestResult({ ok: true, text: '连接成功 · ' + res.model + (res.reply ? ' · ' + res.reply : '') })
      // 未拿到结果时给一句可操作的提示：主进程代码改动需重启应用才生效
      else setTestResult({ ok: false, text: res?.error || '连接失败：主进程未返回结果（若刚更新过程序，请完全退出应用后重试）' })
    } catch (e) {
      setTestResult({ ok: false, text: e.message || '连接失败（未知错误）' })
    } finally {
      setTesting(false)
    }
  }

  // ── 输入框自适应高度 ──
  function handleInput(e) {
    setInput(e.target.value)
    const el = e.target
    el.style.height = 'auto'
    el.style.height = Math.min(el.scrollHeight, 160) + 'px'
  }

  function handleKeyDown(e) {
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault()
      sendMessage()
    }
  }
  // ═══════════════ 渲染 ═══════════════
  if (showGuide) {
    return <DatabaseGuideView tableCount={schemaTables.length} onBack={() => setShowGuide(false)} />
  }
  if (showSettings) {
    return <SettingsView settings={settings} updateSettings={updateSettings} onBack={() => setShowSettings(false)}
      testing={testing} testResult={testResult} testConnection={testConnection}
      onReset={() => { setTestResult(null); updateSettings({ systemPrompt: DEFAULT_SYSTEM_PROMPT }) }} />
  }

  return (
    <div className="h-full flex bg-surface-900/40">
      {/* ── 会话侧栏 ── */}
      {sidebarOpen && (
        <div className="w-52 flex-shrink-0 flex flex-col border-r border-white/5 bg-surface-900/60">
          <div className="p-2.5 border-b border-white/5">
            <button onClick={newChat}
              className="w-full flex items-center justify-center gap-2 px-3 py-2 rounded-xl text-xs font-medium
              bg-gradient-to-r from-primary-600 to-primary-500 text-white shadow-lg shadow-primary-900/30
              hover:brightness-110 active:scale-[0.98] transition-all">
              <Plus className="w-3.5 h-3.5" /> 新对话
            </button>
          </div>
          <div className="flex-1 overflow-y-auto p-2 space-y-1">
            <div className="px-2 pt-1 pb-1 text-[10px] font-medium text-surface-500 flex items-center gap-1.5">
              <MessageSquare className="w-3 h-3" /> 会话记录 · {conversations.length}
            </div>
            {conversations.length === 0 && (
              <div className="px-3 py-6 text-center text-[11px] text-surface-600">
                暂无会话<br />点击「新对话」开始
              </div>
            )}
            {conversations.map(c => (
              <div key={c.id}
                onClick={() => selectConversation(c.id)}
                className={`group flex items-center gap-2 px-2.5 py-2 rounded-lg cursor-pointer transition-colors ${
                  c.id === activeId ? 'bg-primary-500/15 border border-primary-500/25' : 'hover:bg-white/5 border border-transparent'} ${
                  busy ? 'pointer-events-none opacity-60' : ''}`}>
                <div className="flex-1 min-w-0">
                  <p className="text-xs text-surface-200 truncate">{c.title || '新对话'}</p>
                  <p className="text-[10px] text-surface-500 mt-0.5">{c.messages.length} 条 · {fmtTime(c.updatedAt)}</p>
                </div>
                <button onClick={(e) => { e.stopPropagation(); deleteConversation(c.id) }}
                  className="p-1 rounded text-surface-500 hover:text-red-400 opacity-0 group-hover:opacity-100 transition-opacity">
                  <Trash2 className="w-3 h-3" />
                </button>
              </div>
            ))}
          </div>
          {/* 底部：供应商状态 */}
          <div className="p-2.5 border-t border-white/5">
            <div className="flex items-center gap-2 px-2 py-1.5 rounded-lg bg-white/[0.03]">
              <span className={`w-1.5 h-1.5 rounded-full ${providerCfg.apiKey ? 'bg-emerald-400 shadow-[0_0_6px] shadow-emerald-400/60' : 'bg-amber-400 shadow-[0_0_6px] shadow-amber-400/60'}`} />
              <div className="flex-1 min-w-0">
                <p className="text-[10px] text-surface-300 truncate">{provider.name} · {providerCfg.model || '未选模型'}</p>
                <p className="text-[9px] text-surface-600">{providerCfg.apiKey ? '已配置 API Key' : '未配置 API Key'}</p>
              </div>
              <button onClick={() => setShowSettings(true)} className="p-1 rounded text-surface-500 hover:text-white hover:bg-white/10 transition-colors" title="设置">
                <Settings2 className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── 主聊天区 ── */}
      <div className="flex-1 flex flex-col min-w-0">
        {/* 顶栏 */}
        <div className="flex items-center gap-2 px-3 py-2 border-b border-white/5 bg-surface-900/70 backdrop-blur-sm">
          <button onClick={() => setSidebarOpen(v => !v)}
            className={`p-1.5 rounded-lg transition-colors ${sidebarOpen ? 'text-surface-400 hover:text-white hover:bg-white/10' : 'text-surface-300 hover:bg-white/10'}`}
            title={sidebarOpen ? '收起会话列表' : '展开会话列表'}>
            <PanelLeft className="w-4 h-4" />
          </button>
          <div className="flex items-center gap-2 min-w-0">
            <div className={`w-6 h-6 rounded-lg bg-gradient-to-br ${provider.gradient} flex items-center justify-center shadow-md flex-shrink-0`}>
              <Bot className="w-3.5 h-3.5 text-white" />
            </div>
            <div className="min-w-0">
              <p className="text-xs font-semibold text-white truncate">{activeConv?.title || '银月 AI · 数据库助手'}</p>
              <p className="text-[10px] text-surface-500 truncate">本地数据库智能体 · schema 导航 + 只读查询</p>
            </div>
          </div>
          <div className="flex-1" />
          <div className="flex items-center rounded-lg border border-surface-700/60 bg-surface-800/70 p-0.5" role="group" aria-label="回答模式">
            <button
              type="button"
              onClick={() => updateSettings({ mode: 'quick' })}
              disabled={busy}
              aria-pressed={mode === 'quick'}
              aria-label="快速模式"
              title="快速模式：1–3 轮工具调用，快速浏览数据并给出简短回答"
              className={`flex items-center gap-1 rounded-md px-2 py-1 text-[10px] transition-colors ${mode === 'quick' ? 'bg-sky-500/20 text-sky-200' : 'text-surface-400 hover:text-white hover:bg-white/5'} disabled:opacity-50`}
            >
              <Zap className="w-3 h-3" /> <span className="hidden lg:inline">快速</span>
            </button>
            <button
              type="button"
              onClick={() => updateSettings({ mode: 'deep' })}
              disabled={busy}
              aria-pressed={mode === 'deep'}
              aria-label="深度思考模式"
              title={`深度模式：最多 ${TOOL_ROUND_LIMIT.deep} 轮检索，交叉验证表 / 子表 / 用户存档，回答更全面`}
              className={`flex items-center gap-1 rounded-md px-2 py-1 text-[10px] transition-colors ${mode === 'deep' ? 'bg-violet-500/20 text-violet-200' : 'text-surface-400 hover:text-white hover:bg-white/5'} disabled:opacity-50`}
            >
              <Brain className="w-3 h-3" /> <span className="hidden lg:inline">深度</span>
            </button>
          </div>
          <span className={`hidden md:flex items-center gap-1.5 px-2 py-1 rounded-lg text-[10px] border ${provider.chip}`}>
            <Cpu className="w-3 h-3" /> {providerCfg.model || '未选模型'}
          </span>
          {notice && (
            <span className={`px-2 py-1 rounded-lg text-[10px] ${notice.type === 'error' ? 'bg-red-500/15 text-red-300' : 'bg-emerald-500/15 text-emerald-300'}`}>
              {notice.text}
            </span>
          )}
          <button onClick={() => setShowGuide(true)}
            className="flex items-center gap-1.5 px-2 sm:px-2.5 py-1.5 rounded-lg text-xs text-surface-300 hover:text-white hover:bg-white/10 transition-colors"
            title="查看 AI 使用的数据库导览" aria-label="查看数据库导览">
            <Database className="w-3.5 h-3.5" /> <span className="hidden sm:inline">库导览</span>
          </button>
          <button onClick={() => setShowSettings(true)}
            className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs text-surface-300 hover:text-white hover:bg-white/10 transition-colors">
            <Settings2 className="w-3.5 h-3.5" /> 设置
          </button>
        </div>

        {/* 消息区 */}
        <div className="relative flex-1 min-h-0">
          <div ref={messagesRef} onScroll={handleMessagesScroll} data-ai-messages="" className="h-full overflow-y-auto px-4 py-4">
            {!activeConv || activeConv.messages.length === 0 ? (
            <EmptyState onAsk={sendMessage} settingsConfigured={!!providerCfg.apiKey && !!providerCfg.model}
              onOpenSettings={() => setShowSettings(true)} onNewChat={newChat} />
          ) : (
            <div className="max-w-3xl mx-auto space-y-5">
              {activeConv.messages.map(m => (
                <MessageBubble key={m.id} msg={m} onCopy={copyText} onRegenerate={regenerate}
                  busy={busy} isLast={m === activeConv.messages[activeConv.messages.length - 1]}
                  editing={editing?.id === m.id}
                  editingText={editing?.id === m.id ? editing.text : ''}
                  onEditingTextChange={updateEditingText}
                  onSaveEdit={saveEdit}
                  onCancelEdit={cancelEdit}
                  onEdit={startEdit}
                  onWithdraw={withdrawFrom} />
              ))}
                {pending && <StreamingBubble pending={pending} />}
              </div>
            )}
          </div>
          {!atBottom && (
            <button
              type="button"
              onClick={() => scrollToBottom()}
              data-ai-jump-bottom=""
              className="absolute bottom-3 right-4 z-10 flex items-center gap-1 rounded-full border border-surface-600/60 bg-surface-800/95 px-2.5 py-1.5 text-[10px] text-surface-200 shadow-lg backdrop-blur-sm hover:bg-surface-700"
              title="回到最新内容"
              aria-label="回到最新内容"
            >
              <ArrowDown className="w-3 h-3" /> 回到底部
            </button>
          )}
        </div>

        {/* 输入区 */}
        <div className="px-4 pb-3 pt-1 border-t border-white/5 bg-surface-900/50">
          <div className="max-w-3xl mx-auto">
            {!providerCfg.apiKey && (
              <div className="mb-2 flex items-center gap-2 px-3 py-2 rounded-xl bg-amber-500/10 border border-amber-500/25 text-[11px] text-amber-300">
                <KeyRound className="w-3.5 h-3.5 flex-shrink-0" />
                <span className="flex-1">尚未配置 AI 模型，先去设置里填入 API Key 吧</span>
                <button onClick={() => setShowSettings(true)} className="px-2.5 py-1 rounded-lg bg-amber-500/20 hover:bg-amber-500/30 text-amber-200 font-medium transition-colors">去设置</button>
              </div>
            )}
            <div className={`flex items-end gap-2 rounded-2xl border bg-surface-800/80 p-2 transition-colors ${
              busy ? 'border-primary-500/40' : 'border-surface-700 focus-within:border-primary-500/50'}`}>
              <textarea
                ref={textareaRef}
                value={input}
                onChange={handleInput}
                onKeyDown={handleKeyDown}
                rows={1}
                placeholder={busy ? '正在生成回答…' : editing ? '先保存或取消当前编辑…' : '问问数据库里的任何信息…'}
                disabled={busy || !!editing}
                className="flex-1 resize-none bg-transparent text-sm text-surface-100 placeholder-surface-500 outline-none px-2 py-1.5 max-h-40"
              />
              {busy ? (
                <button onClick={stopGenerating}
                  className="flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-medium bg-red-500/80 hover:bg-red-500 text-white transition-colors flex-shrink-0">
                  <Square className="w-3.5 h-3.5 fill-current" /> 停止
                </button>
              ) : (
                <button onClick={() => sendMessage()} disabled={!input.trim() || !!editing}
                  className="flex items-center justify-center w-9 h-9 rounded-xl bg-gradient-to-br from-primary-500 to-primary-600 text-white shadow-lg shadow-primary-900/40
                  disabled:opacity-40 disabled:shadow-none hover:brightness-110 active:scale-95 transition-all flex-shrink-0"
                  title="发送 (Enter)">
                  <Send className="w-4 h-4" />
                </button>
              )}
            </div>
            <p className="text-[10px] text-surface-600 mt-1.5 text-center">
              Enter 发送 · Shift+Enter 换行 · AI 先定位表，再只读查询本地数据库
            </p>
          </div>
        </div>
      </div>
    </div>
  )
}

// ═══════════════ 消息气泡（memo：流式输出期间历史气泡不重渲染）═══
const MessageBubble = memo(function MessageBubble({
  msg, onCopy, onRegenerate, busy, isLast,
  editing = false, editingText = '', onEditingTextChange, onSaveEdit, onCancelEdit, onEdit, onWithdraw,
}) {
  const isUser = msg.role === 'user'
  const [copied, setCopied] = useState(false)
  const [ctxMenu, setCtxMenu] = useState(null)
  const hasTool = msg.toolCalls && msg.toolCalls.length > 0

  async function handleCopy() {
    await onCopy(msg.content || '')
    setCopied(true)
    setTimeout(() => setCopied(false), 1500)
  }

  // 右键菜单关闭/键盘导航由 Menu 组件统一处理（M2）

  function handleContextMenu(e) {
    e.preventDefault()
    e.stopPropagation()
    setCtxMenu({ x: e.clientX, y: e.clientY })
  }

  return (
    <div data-message-role={isUser ? 'user' : 'assistant'} data-message-id={msg.id}
      className={`flex gap-2.5 ${isUser ? 'flex-row-reverse' : ''}`} onContextMenu={handleContextMenu}>
      {/* 头像 */}
      <div className={`w-7 h-7 rounded-xl flex items-center justify-center flex-shrink-0 shadow-md ${
        isUser
          ? 'bg-gradient-to-br from-surface-600 to-surface-700'
          : 'bg-gradient-to-br from-primary-500 via-indigo-500 to-violet-500'}`}>
        {isUser ? <Sparkles className="w-3.5 h-3.5 text-surface-300" /> : <Bot className="w-3.5 h-3.5 text-white" />}
      </div>
      <div className={`flex-1 min-w-0 ${isUser ? 'items-end' : 'items-start'} flex flex-col`}>
        <div className={`group relative max-w-[82%] rounded-2xl px-3.5 py-2.5 text-[13px] leading-relaxed break-words ${
          isUser
            ? 'bg-gradient-to-br from-primary-600/90 to-primary-500/80 text-white rounded-tr-sm shadow-lg shadow-primary-900/20'
            : 'bg-surface-800/90 border border-surface-700/60 text-surface-200 rounded-tl-sm shadow-md'
        }`}>
          {msg.reasoning && <ThinkingBlock text={msg.reasoning} defaultOpen={isLast} />}
          {editing ? (
            <div className="space-y-2">
              <textarea
                value={editingText}
                onChange={(e) => onEditingTextChange?.(e.target.value)}
                autoFocus
                rows={Math.min(8, Math.max(2, String(editingText || '').split('\n').length))}
                aria-label={isUser ? '编辑提问' : '编辑回答'}
                className="w-full resize-y min-h-[72px] rounded-lg border border-primary-500/40 bg-surface-950/70 px-2.5 py-2 text-[13px] leading-relaxed text-surface-100 outline-none focus:border-primary-400/70"
                onKeyDown={(e) => {
                  if (e.key === 'Escape') { e.preventDefault(); onCancelEdit?.() }
                  else if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
                    e.preventDefault()
                    if (String(editingText || '').trim()) onSaveEdit?.(msg, editingText)
                  }
                }}
              />
              <div className="flex items-center justify-end gap-1.5">
                <button type="button" onClick={() => onCancelEdit?.()}
                  className="rounded-md px-2 py-1 text-[10px] text-surface-400 hover:text-white hover:bg-white/10 transition-colors">
                  取消
                </button>
                <button type="button" onClick={() => onSaveEdit?.(msg, editingText)}
                  disabled={!String(editingText || '').trim()}
                  className="rounded-md bg-primary-500/80 px-2 py-1 text-[10px] text-white hover:bg-primary-500 disabled:opacity-40 transition-colors">
                  {isUser ? '保存并重发' : '保存'}
                </button>
              </div>
            </div>
          ) : isUser ? (
            <p className="whitespace-pre-wrap">{msg.content}</p>
          ) : (
            <AIMarkdown text={msg.content} />
          )}
          {hasTool && <ToolCallPanel toolCalls={msg.toolCalls} toolResults={msg.toolResults} />}
          {msg.error && <p className="mt-1.5 text-[11px] text-red-400">{msg.error}</p>}
        </div>
        {/* 操作行：复制 / 编辑 / 撤回；编辑时由气泡内的保存 / 取消接管 */}
        {!editing && (
          <div data-message-actions="" className={`flex items-center gap-1 mt-1 opacity-70 group-hover:opacity-100 focus-within:opacity-100 transition-opacity ${isUser ? 'flex-row-reverse' : ''}`}>
            {msg.content && (
              <button onClick={handleCopy} title="复制这条消息"
                className="flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] text-surface-500 hover:text-surface-200 hover:bg-white/5 transition-colors">
                {copied ? <Check className="w-2.5 h-2.5 text-emerald-400" /> : <Copy className="w-2.5 h-2.5" />} 复制
              </button>
            )}
            {msg.content && (
              <button onClick={() => onEdit?.(msg)} disabled={busy} title="编辑并重置之后的记录"
                className="flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] text-surface-500 hover:text-surface-200 hover:bg-white/5 disabled:opacity-40 transition-colors">
                <Pencil className="w-2.5 h-2.5" /> 编辑
              </button>
            )}
            <button onClick={() => onWithdraw?.(msg)} disabled={busy} title="撤回这条及之后的记录"
              className="flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] text-surface-500 hover:text-red-300 hover:bg-red-500/10 disabled:opacity-40 transition-colors">
              <Undo2 className="w-2.5 h-2.5" /> 撤回
            </button>
            {!isUser && isLast && !busy && msg.content && (!hasTool || msg.error || msg.aborted) && (
              <button onClick={onRegenerate} className="flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] text-surface-500 hover:text-surface-200 hover:bg-white/5 transition-colors">
                <RefreshCw className="w-2.5 h-2.5" /> 重新生成
              </button>
            )}
          </div>
        )}
      </div>

      {/* 右键菜单：统一 Menu 组件（方向键/Esc/焦点还原） */}
      {ctxMenu && (
        <Menu
          open={!!ctxMenu}
          anchor={ctxMenu}
          onClose={() => setCtxMenu(null)}
          items={[
            ...(msg.content ? [{ id: 'copy', label: '拷贝文本', icon: Copy }] : []),
            ...(msg.content && !busy ? [{ id: 'edit', label: '编辑', icon: Pencil }] : []),
            ...(!busy ? [{ id: 'withdraw', label: '撤回', icon: Undo2 }] : []),
          ]}
          onSelect={async (id) => {
            if (id === 'copy') await handleCopy()
            else if (id === 'edit') onEdit?.(msg)
            else if (id === 'withdraw') onWithdraw?.(msg)
            setCtxMenu(null)
          }}
        />
      )}
    </div>
  )
})

// ═══════════════ 数据库工具调用展示 ═══════════════
function ToolCallPanel({ toolCalls, toolResults }) {
  const [open, setOpen] = useState(false)
  return (
    <div className="mt-2.5 pt-2 border-t border-white/10">
      <button onClick={() => setOpen(v => !v)}
        className="flex items-center gap-1.5 text-[11px] text-primary-300 hover:text-primary-200 transition-colors">
        <Database className="w-3 h-3" />
        调用了 {toolCalls.length} 次检索工具
        <span className="text-surface-500">{open ? '▲' : '▼'}</span>
      </button>
      {open && toolCalls.map((tc, i) => {
        const tr = toolResults?.[i]
        let summary = ''
        let isErr = false
        let args = {}
        try { args = JSON.parse(tc.arguments || '{}') } catch (_) {}
        try {
          const parsed = JSON.parse(tr?.content || '{}')
          if (parsed.error) { isErr = true; summary = parsed.error }
          else if (tc.name === 'search_database_schema') summary = `命中 ${parsed.results?.length || 0} 张表`
          else if (tc.name === 'search_lore_index') summary = `命中 ${parsed.results?.length || 0} 个条目`
          else if (tc.name === 'describe_database_table') summary = `表 ${parsed.table || args.table || ''} · ${parsed.sample?.length || 0} 行样例`
          else if (tc.name === 'get_database_guide') summary = `导览 ${parsed.section || '全文'} · ${String(parsed.guide || '').length} 字`
          else summary = '返回 ' + (parsed.rows?.length || 0) + ' 行' + (parsed.truncated || parsed.cellTruncated || parsed.sizeTruncated ? '（有截断）' : '')
        } catch (_) {
          if (tc.name === 'read_lore_dossier') summary = `条目 ${args.id || ''} · ${String(tr?.content || '').length} 字`
          else summary = '—'
        }
        const detail = String(
          (tc.name === 'query_database' ? args.sql : '')
          || (tc.name === 'search_database_schema' ? args.query : '')
          || (tc.name === 'describe_database_table' ? args.table : '')
          || (tc.name === 'get_database_guide' ? (args.section || '全文') : '')
          || (tc.name === 'search_lore_index' ? args.query : '')
          || (tc.name === 'read_lore_dossier' ? args.id : '')
          || '',
        )
        return (
          <div key={i} className="mt-1.5 rounded-lg bg-surface-950/60 border border-surface-700/60 overflow-hidden">
            <div className="flex items-center gap-1.5 px-2.5 py-1.5">
              {isErr ? <span className="text-[10px] text-red-400">⚠ {summary}</span> : <span className="text-[10px] text-emerald-400">✓ {summary}</span>}
            </div>
            {detail && <pre className="px-2.5 pb-2 text-[10px] font-mono text-surface-400 overflow-x-auto whitespace-pre-wrap">{detail}</pre>}
          </div>
        )
      })}
    </div>
  )
}

// ═══════════════ 思考过程折叠块（思维链默认收起，可展开查看）═══
function ThinkingBlock({ text, live, defaultOpen = false }) {
  // 直播中的思考块默认展开；用户主动收起后保持收起，不因 token 更新重新弹开
  const [open, setOpen] = useState(live || defaultOpen)
  const bodyRef = useRef(null)
  const bodyStickRef = useRef(true)

  const handleBodyScroll = () => {
    const el = bodyRef.current
    if (!el) return
    bodyStickRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 40
  }

  // 展开时回到最新思考；用户往上翻阅后不再强制拉回
  useEffect(() => {
    if (!open) return
    const el = bodyRef.current
    if (!el) return
    bodyStickRef.current = true
    el.scrollTop = el.scrollHeight
  }, [open])

  useEffect(() => {
    if (!open || !live || !bodyStickRef.current) return
    const el = bodyRef.current
    if (el) el.scrollTop = el.scrollHeight
  }, [text, open, live])

  return (
    <div className="mb-2" data-thinking-block="" data-thinking-open={open ? '1' : '0'}>
      <button onClick={() => setOpen(v => !v)}
        className="flex items-center gap-1.5 text-[10px] text-surface-500 hover:text-surface-300 transition-colors group">
        <Brain className={`w-3 h-3 ${live ? 'text-violet-400 animate-pulse' : 'text-violet-400/70'}`} />
        <span className="font-medium">思考过程</span>
        {live && !open && (
          <span className="flex items-center gap-0.5 ml-0.5">
            <span className="w-1 h-1 rounded-full bg-surface-500 animate-pulse" />
            <span className="w-1 h-1 rounded-full bg-surface-500 animate-pulse [animation-delay:150ms]" />
            <span className="w-1 h-1 rounded-full bg-surface-500 animate-pulse [animation-delay:300ms]" />
          </span>
        )}
        <span className="text-surface-600 group-hover:text-surface-400 transition-colors">{open ? '▾' : '▸'}</span>
      </button>
      {open && (
        <div ref={bodyRef} onScroll={handleBodyScroll} data-thinking-body=""
          className="mt-1.5 max-h-64 overflow-y-auto rounded-lg bg-surface-950/50 border border-surface-700/60 p-2.5 text-[11px] leading-relaxed text-surface-400">
          <AIMarkdown text={text} />
        </div>
      )}
    </div>
  )
}

// ═══════════════ 流式生成气泡 ═══════════════
function StreamingBubble({ pending }) {
  const runningTool = pending.toolRuns?.filter(t => t.status === 'running')[0] || null
  const finishedTools = pending.toolRuns?.filter(t => t.status !== 'running') || []
  return (
    <div className="flex gap-2.5">
      <div className="w-7 h-7 rounded-xl bg-gradient-to-br from-primary-500 via-indigo-500 to-violet-500 flex items-center justify-center flex-shrink-0 shadow-md">
        <Bot className="w-3.5 h-3.5 text-white" />
      </div>
      <div className="flex-1 min-w-0 flex flex-col">
        <div className="max-w-[82%] rounded-2xl rounded-tl-sm px-3.5 py-2.5 bg-surface-800/90 border border-surface-700/60 shadow-md">
          {pending.reasoning && <ThinkingBlock text={pending.reasoning} live />}
          {runningTool && (
            <div className="mb-2 flex items-center gap-2 px-2.5 py-1.5 rounded-lg bg-primary-500/10 border border-primary-500/25">
              <Loader2 className="w-3 h-3 text-primary-300 animate-spin flex-shrink-0" />
              <div className="min-w-0">
                <p className="text-[11px] text-primary-300">{runningTool.explain || '调用数据工具…'}</p>
                <p className="text-[10px] font-mono text-surface-500 truncate">{runningTool.sql}</p>
              </div>
            </div>
          )}
          {finishedTools.length > 0 && (
            <div className="mb-2 space-y-1">
              {finishedTools.map((t, i) => (
                <div key={i} className="flex items-center gap-1.5 text-[10px] text-surface-500">
                  {t.status === 'done' ? <Check className="w-3 h-3 text-emerald-400" /> : <span className="text-red-400">✕</span>}
                  <span className="truncate font-mono">{t.sql}</span>
                </div>
              ))}
            </div>
          )}
          {!pending.text && !runningTool && !pending.reasoning && finishedTools.length > 0 && (
            <p className="mb-1 text-[10px] text-surface-400">工具已返回，模型正在生成回答…</p>
          )}
          {pending.text ? (
            <div className="flex items-start">
              <div className="flex-1 min-w-0"><AIMarkdown text={pending.text} /></div>
              <span className="inline-block w-[2px] h-[1em] mt-1 ml-1 bg-primary-400 animate-pulse flex-shrink-0" />
            </div>
          ) : (!runningTool && !pending.reasoning) ? (
            <div className="flex items-center gap-1.5 py-1 text-surface-400">
              <span className="w-1.5 h-1.5 rounded-full bg-surface-500 animate-pulse" />
              <span className="w-1.5 h-1.5 rounded-full bg-surface-500 animate-pulse [animation-delay:150ms]" />
              <span className="w-1.5 h-1.5 rounded-full bg-surface-500 animate-pulse [animation-delay:300ms]" />
            </div>
          ) : null}
        </div>
      </div>
    </div>
  )
}

// ═══════════════ 空状态 ═══════════════
function EmptyState({ onAsk, settingsConfigured, onOpenSettings, onNewChat }) {
  const suggestions = [
    { icon: '👥', text: '数据库里有多少位角色？' },
    { icon: '⚔️', text: '有哪些五星武器？' },
    { icon: '⚡', text: '介绍元素反应体系' },
    { icon: '📊', text: '列出数据库的所有表' },
  ]
  return (
    <div className="h-full flex flex-col items-center justify-center px-6">
      {/* 氛围光晕 */}
      <div className="relative mb-6">
        <div className="absolute inset-0 bg-gradient-to-br from-primary-500/30 via-indigo-500/20 to-violet-500/30 blur-3xl scale-150 rounded-full" />
        <div className="relative w-20 h-20 rounded-3xl bg-gradient-to-br from-primary-500 via-indigo-500 to-violet-600 flex items-center justify-center shadow-2xl shadow-indigo-900/50 rotate-3 hover:rotate-0 transition-transform duration-300">
          <Bot className="w-10 h-10 text-white" />
        </div>
        <div className="absolute -right-2 -bottom-1 w-7 h-7 rounded-xl bg-gradient-to-br from-amber-400 to-orange-500 flex items-center justify-center shadow-lg">
          <Wand2 className="w-3.5 h-3.5 text-white" />
        </div>
      </div>
      <h2 className="text-xl font-bold text-white tracking-wide">银月 · 数据库 AI</h2>
      <p className="text-xs text-surface-500 mt-2 max-w-md text-center leading-relaxed">
        直接问你的本地数据库——角色、武器、圣遗物、材料、元素反应、游戏机制、祈愿记录……
        <br />AI 会在需要时自动查询数据库，基于真实数据回答你。
      </p>
      {!settingsConfigured && (
        <button onClick={onOpenSettings}
          className="mt-5 flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-medium bg-amber-500/15 border border-amber-500/30 text-amber-300 hover:bg-amber-500/25 transition-colors animate-pulse">
          <KeyRound className="w-3.5 h-3.5" /> 先配置 AI 模型（DeepSeek / ChatGPT）
        </button>
      )}
      <div className="mt-7 grid grid-cols-1 sm:grid-cols-2 gap-2 w-full max-w-md">
        {suggestions.map((s, i) => (
          <button key={i} onClick={() => onAsk(s.text)}
            className="flex items-center gap-2.5 px-3.5 py-2.5 rounded-xl bg-surface-800/60 border border-surface-700/60 hover:border-primary-500/40 hover:bg-surface-800 text-left text-xs text-surface-300 hover:text-white transition-all group">
            <span className="text-base">{s.icon}</span>
            <span className="flex-1 group-hover:translate-x-0.5 transition-transform">{s.text}</span>
            <Send className="w-3 h-3 text-surface-600 group-hover:text-primary-400 transition-colors" />
          </button>
        ))}
      </div>
      <button onClick={onNewChat} className="mt-6 text-[11px] text-surface-600 hover:text-surface-400 transition-colors">
        + 开启一个新对话
      </button>
    </div>
  )
}

// ═══════════════ 设置视图 ═══════════════
function DatabaseGuideView({ tableCount, onBack }) {
  return (
    <div className="h-full flex flex-col bg-surface-950">
      <div className="flex items-center gap-3 px-4 py-3 border-b border-white/5 bg-surface-900/70">
        <button onClick={onBack} className="p-1.5 rounded-lg text-surface-400 hover:text-white hover:bg-white/10 transition-colors" title="返回对话" aria-label="返回对话">
          <ChevronLeft className="w-4 h-4" />
        </button>
        <div className="w-7 h-7 rounded-lg bg-gradient-to-br from-primary-500 to-violet-500 flex items-center justify-center">
          <Database className="w-4 h-4 text-white" />
        </div>
        <div className="min-w-0">
          <p className="text-xs font-semibold text-white">AI 数据库导览</p>
          <p className="text-[10px] text-surface-500">
            {tableCount > 0 ? `覆盖 ${tableCount} 张表` : '正在读取数据库结构'} · 领域路由 / 表目录 / 查询配方
          </p>
        </div>
        <div className="flex-1" />
        <span className="hidden sm:inline rounded-lg border border-emerald-500/25 bg-emerald-500/10 px-2 py-1 text-[10px] text-emerald-300">
          每次对话自动注入导航简报
        </span>
      </div>
      <div className="flex-1 overflow-y-auto px-4 py-4">
        <div className="max-w-4xl mx-auto rounded-2xl border border-surface-700/60 bg-surface-900/50 p-4">
          <AIMarkdown text={DATABASE_GUIDE_MARKDOWN} />
        </div>
      </div>
    </div>
  )
}

function SettingsView({ settings, updateSettings, onBack, testing, testResult, testConnection, onReset }) {
  const [showKey, setShowKey] = useState(false)
  const provider = getProvider(settings.provider)
  const isCustom = settings.provider === 'custom'
  const providerCfg = settings.providers?.[settings.provider] || { apiKey: '', baseUrl: '', model: '' }
  const mode = settings.mode === 'deep' ? 'deep' : 'quick'
  // 文档里出现过、但已下线的旧模型名（服务端仍做别名）：展示出来，但不混进可选预设
  const retiredNames = retiredModelNames(settings.provider)

  function selectProvider(id) {
    const p = getProvider(id)
    const cfg = settings.providers?.[id]
    // 各供应商配置独立：仅切换激活供应商；该供应商尚未配过模型时补默认模型
    if (!cfg || !cfg.model) updateSettings({ provider: id, model: p.defaultModel })
    else updateSettings({ provider: id })
  }

  return (
    <div className="h-full flex flex-col">
      {/* 头部 */}
      <div className="flex items-center gap-2 px-3 py-2 border-b border-white/5 bg-surface-900/70">
        <button onClick={onBack} className="p-1.5 rounded-lg text-surface-400 hover:text-white hover:bg-white/10 transition-colors" title="返回对话" aria-label="返回对话">
          <ChevronLeft className="w-4 h-4" />
        </button>
        <Settings2 className="w-4 h-4 text-primary-400" />
        <span className="text-xs font-semibold text-white">AI 设置</span>
        <span className="text-[10px] text-surface-600">· 设置保存在 user.json · 会话保存在 user.db</span>
      </div>

      <div className="flex-1 overflow-y-auto px-5 py-4">
        <div className="max-w-2xl mx-auto space-y-6">

          {/* 供应商选择 */}
          <section>
            <h3 className="text-xs font-semibold text-surface-300 mb-2.5 flex items-center gap-1.5">
              <Server className="w-3.5 h-3.5 text-primary-400" /> AI 供应商
            </h3>
            <div className="grid grid-cols-3 gap-2.5">
              {AI_PROVIDERS.map(p => (
                <button key={p.id} onClick={() => selectProvider(p.id)}
                  className={`relative rounded-2xl border p-3 text-left transition-all ${
                    settings.provider === p.id
                      ? 'border-primary-500/60 bg-primary-500/10 shadow-lg shadow-primary-900/20 ring-1 ring-primary-500/30'
                      : 'border-surface-700 bg-surface-800/50 hover:border-surface-500 hover:bg-surface-800'}`}>
                  <div className={`w-8 h-8 rounded-xl bg-gradient-to-br ${p.gradient} flex items-center justify-center mb-2 shadow-md`}>
                    <Bot className="w-4 h-4 text-white" />
                  </div>
                  <p className="text-xs font-semibold text-white">{p.name}</p>
                  <p className="text-[10px] text-surface-500 mt-0.5 leading-snug">{p.tagline}</p>
                  {settings.provider === p.id && (
                    <span className="absolute top-2 right-2 w-4 h-4 rounded-full bg-primary-500 flex items-center justify-center">
                      <Check className="w-2.5 h-2.5 text-white" />
                    </span>
                  )}
                </button>
              ))}
            </div>
            <p className="text-[11px] text-surface-500 mt-2 leading-relaxed">{provider.desc}</p>
          </section>

          {/* 回答模式 */}
          <section>
            <h3 className="text-xs font-semibold text-surface-300 mb-2.5 flex items-center gap-1.5">
              <Zap className="w-3.5 h-3.5 text-primary-400" /> 回答模式
            </h3>
            <div className="grid grid-cols-2 gap-2.5">
              <button type="button" onClick={() => updateSettings({ mode: 'quick' })}
                aria-pressed={mode === 'quick'}
                className={`rounded-2xl border p-3 text-left transition-all ${mode === 'quick' ? 'border-sky-500/60 bg-sky-500/10 ring-1 ring-sky-500/30' : 'border-surface-700 bg-surface-800/50 hover:border-surface-500'}`}>
                <div className="flex items-center gap-1.5 text-xs font-semibold text-sky-200"><Zap className="w-3.5 h-3.5" /> 快速模式</div>
                <p className="mt-1 text-[10px] leading-relaxed text-surface-400">1–3 轮工具调用，优先浏览数据后直接回答；不保证全量检索，适合“查一下 / 有哪些”。</p>
              </button>
              <button type="button" onClick={() => updateSettings({ mode: 'deep' })}
                aria-pressed={mode === 'deep'}
                className={`rounded-2xl border p-3 text-left transition-all ${mode === 'deep' ? 'border-violet-500/60 bg-violet-500/10 ring-1 ring-violet-500/30' : 'border-surface-700 bg-surface-800/50 hover:border-surface-500'}`}>
                <div className="flex items-center gap-1.5 text-xs font-semibold text-violet-200"><Brain className="w-3.5 h-3.5" /> 深度思考</div>
                <p className="mt-1 text-[10px] leading-relaxed text-surface-400">最多 {TOOL_ROUND_LIMIT.deep} 轮检索，交叉验证主表 / 子表 / 存档字段；回答带来源、口径与未覆盖项。</p>
              </button>
            </div>
          </section>

          {/* API Key */}
          <section>
            <h3 className="text-xs font-semibold text-surface-300 mb-2 flex items-center justify-between">
              <span className="flex items-center gap-1.5"><KeyRound className="w-3.5 h-3.5 text-primary-400" /> API Key</span>
              {provider.apiKeyUrl && (
                <a href={provider.apiKeyUrl} onClick={(e) => { e.preventDefault(); window.electronAPI?.openExternal(provider.apiKeyUrl) }}
                  className="flex items-center gap-1 text-[10px] text-primary-400 hover:text-primary-300">
                  <Link2 className="w-3 h-3" /> 获取 {provider.name} API Key
                </a>
              )}
            </h3>
            <div className="flex items-center gap-2 rounded-xl bg-surface-800 border border-surface-700 focus-within:border-primary-500/50 px-3 py-2 transition-colors">
              <input type={showKey ? 'text' : 'password'} value={providerCfg.apiKey}
                onChange={e => updateSettings({ apiKey: e.target.value })}
                placeholder="sk-..."
                className="flex-1 bg-transparent text-xs text-surface-100 placeholder-surface-500 outline-none font-mono" />
              <button onClick={() => setShowKey(v => !v)} className="text-surface-500 hover:text-surface-300 transition-colors" title={showKey ? '隐藏' : '显示'}>
                {showKey ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
              </button>
            </div>
            <p className="text-[10px] text-surface-600 mt-1.5">各供应商的 API Key / 地址 / 模型配置相互独立、互不影响；Key 仅保存在本机 user.json 中，请求直接从本机发出。</p>
          </section>

          {/* 模型 */}
          <section>
            <h3 className="text-xs font-semibold text-surface-300 mb-2 flex items-center gap-1.5">
              <Cpu className="w-3.5 h-3.5 text-primary-400" /> 模型
            </h3>
            {isCustom && (
              <div className="mb-2.5">
                <label className="block text-[11px] text-surface-400 mb-1.5">API 地址（OpenAI 兼容，如 https://your-api.com/v1）</label>
                <input type="text" value={providerCfg.baseUrl}
                  onChange={e => updateSettings({ baseUrl: e.target.value })}
                  placeholder="https://api.example.com/v1"
                  className="w-full px-3 py-2 rounded-xl bg-surface-800 border border-surface-700 focus:border-primary-500/50 text-xs text-surface-100 placeholder-surface-500 outline-none transition-colors" />
              </div>
            )}
            <div className="flex gap-2">
              <select value={providerCfg.model}
                onChange={e => updateSettings({ model: e.target.value })}
                className="flex-1 px-3 py-2 rounded-xl bg-surface-800 border border-surface-700 focus:border-primary-500/50 text-xs text-surface-100 outline-none transition-colors appearance-none">
                {provider.models.length > 0 ? provider.models.map(m => <option key={m} value={m}>{m}</option>) : null}
                {!provider.models.includes(providerCfg.model) && providerCfg.model ? <option value={providerCfg.model}>{providerCfg.model}（自定义）</option> : null}
              </select>
              <input type="text" value={providerCfg.model}
                onChange={e => updateSettings({ model: e.target.value })}
                placeholder="或直接输入模型名"
                className="w-44 px-3 py-2 rounded-xl bg-surface-800 border border-surface-700 focus:border-primary-500/50 text-xs text-surface-100 placeholder-surface-500 outline-none transition-colors" />
            </div>
            <p className="text-[10px] text-surface-600 mt-1.5">
              {retiredNames.length > 0
                ? <>旧名仍可调用、但对应模型已下线，请求会被服务端转到现用模型：{retiredNames.map(([old, now]) => `${old} → ${now}`).join('、')}（填旧名会在下次启动时自动迁移）。</>
                : <>支持函数调用（数据库查询工具）的模型体验最佳。</>}
            </p>
          </section>

          {/* 温度 */}
          <section>
            <h3 className="text-xs font-semibold text-surface-300 mb-2 flex items-center justify-between">
              <span className="flex items-center gap-1.5"><Zap className="w-3.5 h-3.5 text-primary-400" /> 温度</span>
              <span className="text-[11px] text-surface-500 font-mono">{(settings.temperature ?? 0.7).toFixed(1)}</span>
            </h3>
            <input type="range" min="0" max="1" step="0.1" value={settings.temperature ?? 0.7}
              onChange={e => updateSettings({ temperature: Number(e.target.value) })}
              className="w-full accent-primary-500" />
            <p className="text-[10px] text-surface-600 mt-1">较低 = 更稳定精确（适合数据问答），较高 = 更有创造性。</p>
          </section>

          {/* 系统提示词 */}
          <section>
            <h3 className="text-xs font-semibold text-surface-300 mb-2 flex items-center justify-between">
              <span className="flex items-center gap-1.5"><Brain className="w-3.5 h-3.5 text-primary-400" /> 系统提示词</span>
              <button onClick={onReset}
                className="flex items-center gap-1 px-2 py-1 rounded-lg text-[10px] text-surface-500 hover:text-primary-300 hover:bg-white/5 transition-colors">
                <RotateCcw className="w-3 h-3" /> 恢复默认
              </button>
            </h3>
            <textarea value={settings.systemPrompt}
              onChange={e => updateSettings({ systemPrompt: e.target.value })}
              rows={10}
              className="w-full px-3 py-2.5 rounded-xl bg-surface-800 border border-surface-700 focus:border-primary-500/50 text-xs text-surface-200 placeholder-surface-500 outline-none transition-colors resize-y leading-relaxed font-mono" />
            <p className="text-[10px] text-surface-600 mt-1.5">
              提示词决定了 AI 的角色与回答风格。默认提示词将 AI 定位为「本地数据库智能体」，
              并约定信息不足时向你提问澄清。
            </p>
          </section>

          {/* 测试连接 */}
          <section className="pb-2">
            <button onClick={testConnection} disabled={testing || !providerCfg.apiKey}
              className="flex items-center gap-2 px-4 py-2.5 rounded-xl text-xs font-medium bg-primary-500/15 border border-primary-500/30 text-primary-300
              hover:bg-primary-500/25 disabled:opacity-40 transition-colors">
              {testing ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Zap className="w-3.5 h-3.5" />}
              {testing ? '正在测试…' : '测试连接'}
            </button>
            {testResult && (
              <p className={`mt-2.5 text-[11px] px-3 py-2 rounded-xl border ${
                testResult.ok ? 'text-emerald-300 border-emerald-500/25 bg-emerald-500/10' : 'text-red-300 border-red-500/25 bg-red-500/10'} break-words`}>
                {testResult.ok ? '✓ ' : '✕ '}{testResult.text}
              </p>
            )}
          </section>
        </div>
      </div>
    </div>
  )
}