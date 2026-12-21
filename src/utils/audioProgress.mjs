/**
 * audioProgress.mjs — 音频进度条的纯逻辑
 *
 * 单独抽出来是为了两件事：
 *   · 间距固定（SNAP 秒）把「播完还差一丝」吃掉：原生 range 的填充只画到手柄中心，
 *     时间再差 0.1s 就永远填不满；这里到末尾 80ms 内直接按 100% 画。
 *   · 纯函数可在 node 里单测，不依赖 DOM（见 scripts/test-audio-progress.mjs）。
 */

/** 末尾吸附阈值（秒）：距结尾不到这个值就当已经播完 */
export const AUDIO_PROGRESS_SNAP = 0.08

export function audioProgressRatio(time, duration) {
  const total = Number(duration)
  const current = Number(time)
  if (!Number.isFinite(total) || total <= 0) return 0
  if (!Number.isFinite(current)) return 0
  if (current >= total - AUDIO_PROGRESS_SNAP) return 1
  return Math.max(0, Math.min(1, current / total))
}

/** 进度条画到百分比时用的小数位（0.01% 足够细，避免每帧改样式字符串） */
export function audioProgressPercent(ratio) {
  const value = Number(ratio)
  if (!Number.isFinite(value)) return '0%'
  return `${(Math.max(0, Math.min(1, value)) * 100).toFixed(2)}%`
}
