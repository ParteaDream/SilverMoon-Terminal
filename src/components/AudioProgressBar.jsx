import { useCallback, useEffect, useRef, useState } from 'react'
import { audioProgressPercent, audioProgressRatio } from '../utils/audioProgress.mjs'
import { formatAudioTime } from '../utils/voiceAudio.mjs'

/**
 * AudioProgressBar.jsx — 自绘音频进度条（替代 input[type=range]）
 *
 * 为什么不用原生 range：
 *   · 原生 range 的填充只画到手柄中心，播完时进度条永远差一丝；
 *   · 声音的 timeupdate 只有 ~4Hz，手柄一格一格跳，看着像卡顿。
 * 这里在播放中用 rAF 直接读音频时间写 style，不经过 React state，
 * 进度条按屏幕刷新率连续推进；暂停 / 拖动时才回到 props 落位。
 *
 * 交互：点击定位、按住拖动、键盘 ←/→（5s，Shift 1s）/ Home / End。
 */

const SEEK_STEP_SECONDS = 5
const SEEK_FINE_STEP_SECONDS = 1

/** 把主题色按比例调淡——兼容 hex / rgb() / currentColor，交给浏览器算 */
function softColor(color, alpha) {
  if (!color) return `rgba(255, 255, 255, ${alpha})`
  return `color-mix(in srgb, ${color} ${Math.round(alpha * 100)}%, transparent)`
}

export default function AudioProgressBar({
  playing = false,
  time = 0,
  duration = 0,
  getTime,
  onSeek,
  accent = 'currentColor',
  label = '播放进度',
  className = 'h-4',
  barClassName = 'h-1',
}) {
  const barRef = useRef(null)
  const fillRef = useRef(null)
  const thumbRef = useRef(null)
  const getTimeRef = useRef(getTime)
  const onSeekRef = useRef(onSeek)
  const durationRef = useRef(0)
  const timeRef = useRef(0)
  const draggingRef = useRef(false)
  // 最近一次画到界面上的秒数：连续按方向键时用它做基准，避免读到 4Hz 的旧 props
  const lastValueRef = useRef(0)
  const [hovering, setHovering] = useState(false)
  const [dragging, setDragging] = useState(false)

  // 回调与数值都走 ref：rAF 循环与事件处理里读到的永远是最新值
  getTimeRef.current = getTime
  onSeekRef.current = onSeek
  durationRef.current = Number.isFinite(Number(duration)) ? Number(duration) : 0
  timeRef.current = Number.isFinite(Number(time)) ? Number(time) : 0

  const paint = useCallback((value) => {
    if (Number.isFinite(value)) lastValueRef.current = value
    const percent = audioProgressPercent(audioProgressRatio(value, durationRef.current))
    if (fillRef.current) fillRef.current.style.width = percent
    if (thumbRef.current) thumbRef.current.style.left = percent
  }, [])

  // 暂停 / 拖动中不跟 props？暂停时按父组件的时间落位（拖动时以手指为准）
  useEffect(() => {
    if (playing || draggingRef.current) return
    paint(timeRef.current)
  }, [playing, time, duration, paint])

  // 播放中：每帧直读音频时间，绕开 ~4Hz 的 timeupdate
  useEffect(() => {
    if (!playing) return undefined
    let frame = 0
    const tick = () => {
      if (!draggingRef.current) {
        const value = getTimeRef.current?.()
        if (Number.isFinite(value)) paint(value)
      }
      frame = requestAnimationFrame(tick)
    }
    frame = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(frame)
  }, [playing, paint])

  const seekToRatio = useCallback((ratio) => {
    const total = durationRef.current
    if (!(total > 0)) return
    const next = Math.max(0, Math.min(total, ratio * total))
    paint(next)
    onSeekRef.current?.(next)
  }, [paint])

  const ratioFromClientX = useCallback((clientX) => {
    const rect = barRef.current?.getBoundingClientRect()
    if (!rect || rect.width <= 0) return 0
    return Math.max(0, Math.min(1, (clientX - rect.left) / rect.width))
  }, [])

  function handlePointerDown(event) {
    if (!(durationRef.current > 0) || (event.button !== undefined && event.button !== 0)) return
    event.currentTarget.focus?.({ preventScroll: true })
    draggingRef.current = true
    setDragging(true)
    event.currentTarget.setPointerCapture?.(event.pointerId)
    seekToRatio(ratioFromClientX(event.clientX))
  }

  function handlePointerMove(event) {
    if (!draggingRef.current) return
    seekToRatio(ratioFromClientX(event.clientX))
  }

  function endDrag(event) {
    if (!draggingRef.current) return
    draggingRef.current = false
    setDragging(false)
    const target = event?.currentTarget
    if (target?.hasPointerCapture?.(event.pointerId)) target.releasePointerCapture(event.pointerId)
  }

  function handleKeyDown(event) {
    const total = durationRef.current
    if (!(total > 0)) return
    const step = event.shiftKey ? SEEK_FINE_STEP_SECONDS : SEEK_STEP_SECONDS
    const base = lastValueRef.current
    let next = null
    if (event.key === 'ArrowRight' || event.key === 'ArrowUp') next = Math.min(total, base + step)
    else if (event.key === 'ArrowLeft' || event.key === 'ArrowDown') next = Math.max(0, base - step)
    else if (event.key === 'Home') next = 0
    else if (event.key === 'End') next = total
    if (next === null) return
    event.preventDefault()
    event.stopPropagation()
    seekToRatio(next / total)
  }

  const ready = durationRef.current > 0
  const showThumb = ready && (hovering || dragging)

  return (
    <div
      role="slider"
      tabIndex={ready ? 0 : -1}
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={Math.round(durationRef.current)}
      aria-valuenow={Math.round(Math.min(timeRef.current, durationRef.current))}
      aria-valuetext={`${formatAudioTime(timeRef.current)} / ${formatAudioTime(durationRef.current)}`}
      aria-disabled={ready ? undefined : true}
      data-audio-progress=""
      data-audio-progress-playing={playing ? '' : undefined}
      className={`relative flex w-full select-none items-center outline-none ${ready ? 'cursor-pointer' : 'cursor-default'} ${className}`}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={endDrag}
      onPointerCancel={endDrag}
      onLostPointerCapture={endDrag}
      onPointerEnter={() => setHovering(true)}
      onPointerLeave={() => setHovering(false)}
      onFocus={() => setHovering(true)}
      onBlur={() => setHovering(false)}
      onKeyDown={handleKeyDown}
    >
      <div
        ref={barRef}
        className={`relative w-full overflow-hidden rounded-full ${barClassName}`}
        style={{ backgroundColor: softColor(accent, 0.22) }}
      >
        <div
          ref={fillRef}
          className="absolute inset-y-0 left-0 rounded-full"
          style={{ width: '0%', backgroundColor: accent }}
        />
      </div>
      <span
        ref={thumbRef}
        aria-hidden="true"
        className={`pointer-events-none absolute top-1/2 h-2.5 w-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full transition-opacity duration-150 ${showThumb ? 'opacity-100' : 'opacity-0'}`}
        style={{ left: '0%', backgroundColor: accent, boxShadow: `0 0 0 2px ${softColor(accent, 0.35)}` }}
      />
    </div>
  )
}
