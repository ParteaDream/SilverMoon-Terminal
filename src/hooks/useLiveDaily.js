import { useEffect, useMemo, useState } from 'react'
import { projectDailyNote } from '../utils/dailyProjection.mjs'

/** 5 秒一跳：树脂按 8 分钟 1 点增长，这个频率足够让回满倒计时和派遣状态及时变化。 */
const TICK_MS = 5000

/**
 * 把 dailyNote 快照按「快照时刻 + 恢复速度」推算到当前时刻。
 * @param {object|null} daily 原始 dailyNote.data
 * @param {number|null} recordedAt 快照记录时刻（毫秒时间戳）
 */
export default function useLiveDaily(daily, recordedAt) {
  const [now, setNow] = useState(() => Date.now())
  const active = Boolean(daily) && Number(recordedAt) > 0

  useEffect(() => {
    if (!active) return undefined
    setNow(Date.now())
    const timer = setInterval(() => setNow(Date.now()), TICK_MS)
    return () => clearInterval(timer)
  }, [active, daily, recordedAt])

  return useMemo(
    () => (active ? projectDailyNote(daily, recordedAt, now) : daily),
    [active, daily, recordedAt, now],
  )
}
