// ═════════════════════════════════════════════════════════════════
// useVoiceVolume.js — 角色语音音量偏好（全屏页 / 详情页小栏共用）
//
// 音量与静音写入 localStorage，并在同一页面的多个播放器实例之间同步：
// 小栏与全屏页同时挂载时，任意一处调节都会立刻作用到另一处。
// 音频元素通过 ref 直接设置 volume / muted，不依赖播放器重新加载。
// ═════════════════════════════════════════════════════════════════
import { useCallback, useEffect, useState } from 'react'

const STORAGE_KEY = 'voicePlaybackVolume'
const DEFAULT_PREFS = { volume: 1, muted: false }

function clampVolume(value) {
  const num = Number(value)
  if (!Number.isFinite(num)) return 1
  return Math.min(1, Math.max(0, Math.round(num * 100) / 100))
}

function readPrefs() {
  if (typeof window === 'undefined') return { ...DEFAULT_PREFS }
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY)
    if (!raw) return { ...DEFAULT_PREFS }
    const parsed = JSON.parse(raw)
    return {
      volume: clampVolume(parsed?.volume),
      muted: Boolean(parsed?.muted),
    }
  } catch (_) {
    return { ...DEFAULT_PREFS }
  }
}

let cachedPrefs = readPrefs()
const listeners = new Set()

function publish(next) {
  cachedPrefs = next
  try { window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next)) } catch (_) { /* 忽略隐私模式限制 */ }
  for (const listener of listeners) {
    try { listener(next) } catch (_) { /* 单个订阅者异常不影响其它播放器 */ }
  }
}

function updatePrefs(patch) {
  const next = typeof patch === 'function' ? patch(cachedPrefs) : { ...cachedPrefs, ...patch }
  const normalized = { volume: clampVolume(next?.volume), muted: Boolean(next?.muted) }
  if (normalized.volume === cachedPrefs.volume && normalized.muted === cachedPrefs.muted) return
  publish(normalized)
}

function subscribe(listener) {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

/**
 * @param {{ current: HTMLAudioElement | null }} audioRef 播放器唯一的 audio 元素
 */
export default function useVoiceVolume(audioRef) {
  const [prefs, setPrefs] = useState(() => cachedPrefs)

  useEffect(() => subscribe(setPrefs), [])

  useEffect(() => {
    const audio = audioRef?.current
    if (!audio) return
    audio.volume = prefs.volume
    audio.muted = prefs.muted
  }, [prefs, audioRef])

  const setVolume = useCallback((value) => {
    updatePrefs(current => ({ volume: clampVolume(value), muted: false }))
  }, [])

  const toggleMute = useCallback(() => {
    updatePrefs(current => ({ ...current, muted: !current.muted }))
  }, [])

  // 音频元素可能在首次渲染后才挂载（例如语音异步加载完成），
  // 在 loadedmetadata 时再套一次当前偏好，避免首帧用默认音量播放。
  const applyTo = useCallback((audio) => {
    if (!audio) return
    audio.volume = cachedPrefs.volume
    audio.muted = cachedPrefs.muted
  }, [])

  return {
    volume: prefs.volume,
    muted: prefs.muted,
    effectiveVolume: prefs.muted ? 0 : prefs.volume,
    setVolume,
    toggleMute,
    applyTo,
  }
}
