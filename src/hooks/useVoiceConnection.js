// ═════════════════════════════════════════════════════════════════
// useVoiceConnection.js — 角色语音在线音频连接状态
//
// 状态：checking（检测中）/ online（可达）/ offline（不可达）。
// 探测走主进程 net.fetch（HEAD，不受渲染层 CORS 限制、跟随系统代理）；
// 浏览器 / 非 Electron 环境回退到 no-cors HEAD。挂载时检测一次，
// 之后每 30 秒复检；系统 online / offline 事件与页面重新可见时立即复检。
// 后台轮询不把指示灯打回「检测中」，避免每 30 秒闪一下。
// ═════════════════════════════════════════════════════════════════
import { useCallback, useEffect, useRef, useState } from 'react'

const PROBE_TIMEOUT_MS = 6000
const POLL_INTERVAL_MS = 30000

function isBrowserOffline() {
  return typeof navigator !== 'undefined' && navigator.onLine === false
}

function nowMs() {
  return Date.now()
}

function probeInRenderer(url) {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), PROBE_TIMEOUT_MS)
  const startedAt = typeof performance !== 'undefined' ? performance.now() : nowMs()
  return fetch(url, {
    method: 'HEAD',
    mode: 'no-cors',
    cache: 'no-store',
    signal: controller.signal,
  }).then(() => ({
    latencyMs: Math.max(0, Math.round((typeof performance !== 'undefined' ? performance.now() : nowMs()) - startedAt)),
    status: null,
  })).finally(() => clearTimeout(timer))
}

async function probeVoiceUrl(url) {
  const api = window.electronAPI?.probeVoiceAudioConnection
  if (typeof api === 'function') {
    const result = await api(url)
    if (!result?.success) throw new Error(result?.error || '连接检测失败')
    const latency = Number(result.data?.latencyMs)
    const status = Number(result.data?.status)
    return {
      latencyMs: Number.isFinite(latency) ? latency : null,
      status: Number.isFinite(status) ? status : null,
    }
  }
  return probeInRenderer(url)
}

function describeProbeError(error) {
  const message = String(error?.message || '')
  if (error?.name === 'AbortError' || /ERR_ABORTED|ERR_TIMED_OUT|aborted/i.test(message)) return '连接超时'
  if (/failed to fetch|networkerror|load failed|ERR_FAILED|ERR_NAME_NOT_RESOLVED|ERR_INTERNET_DISCONNECTED/i.test(message)) return '网络不可达'
  return message || '连接检测失败'
}

export default function useVoiceConnection({
  probeUrl,
  enabled = true,
  intervalMs = POLL_INTERVAL_MS,
} = {}) {
  const [state, setState] = useState(() => ({
    status: isBrowserOffline() ? 'offline' : 'checking',
    latencyMs: null,
    checkedAt: 0,
    error: isBrowserOffline() ? '系统网络已断开' : '',
  }))
  const runRef = useRef(0)

  const check = useCallback(async (showChecking = false) => {
    if (!enabled || !probeUrl) return
    const runId = ++runRef.current
    if (isBrowserOffline()) {
      setState({ status: 'offline', latencyMs: null, checkedAt: nowMs(), error: '系统网络已断开' })
      return
    }
    if (showChecking) {
      setState(prev => ({ ...prev, status: 'checking', error: '' }))
    }
    try {
      const result = await probeVoiceUrl(probeUrl)
      if (runId !== runRef.current) return
      setState({
        status: 'online',
        latencyMs: result.latencyMs,
        checkedAt: nowMs(),
        error: '',
      })
    } catch (error) {
      if (runId !== runRef.current) return
      setState({
        status: 'offline',
        latencyMs: null,
        checkedAt: nowMs(),
        error: describeProbeError(error),
      })
    }
  }, [enabled, probeUrl])

  useEffect(() => {
    if (!enabled) return undefined
    check(true)
    const timer = setInterval(() => {
      if (typeof document === 'undefined' || !document.hidden) check(false)
    }, intervalMs)
    const onOnline = () => check(true)
    const onOffline = () => {
      runRef.current += 1
      setState({ status: 'offline', latencyMs: null, checkedAt: nowMs(), error: '系统网络已断开' })
    }
    const onVisible = () => {
      if (typeof document !== 'undefined' && !document.hidden) check(false)
    }
    window.addEventListener('online', onOnline)
    window.addEventListener('offline', onOffline)
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      runRef.current += 1
      clearInterval(timer)
      window.removeEventListener('online', onOnline)
      window.removeEventListener('offline', onOffline)
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [check, enabled, intervalMs])

  return {
    ...state,
    probing: state.status === 'checking',
    refresh: useCallback(() => check(true), [check]),
  }
}
