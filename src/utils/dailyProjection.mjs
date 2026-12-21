/**
 * 实时便笺的本地推算（纯函数，Node 可直接单测）。
 *
 * 米游社 dailyNote 返回的是「某一时刻」的快照：
 *   current_resin / max_resin / resin_recovery_time（距回满的秒数）
 *   current_home_coin / max_home_coin / home_coin_recovery_time
 *   expeditions[].remained_time / transformer.recovery_time
 *
 * 两次 API 同步之间（或 API 不可用时），按快照自带的恢复速度把数值推算到当前时刻：
 *   恢复速度 = (max - current) / recovery_time
 * 如果接口没给 recovery_time，树脂退回已知的 8 分钟 1 点；其它资源不猜。
 */

const RESIN_SECONDS_PER_POINT = 480

function toElapsed(seconds) {
  const value = Number(seconds)
  return Number.isFinite(value) && value > 0 ? value : 0
}

function toBase(value) {
  const n = Number(value)
  return Number.isFinite(n) && n > 0 ? n : 0
}

/**
 * 把一个资源从快照时刻推算到 elapsedSeconds 秒之后。
 * @returns {{current:number, remaining:number|null}} remaining 为距回满秒数（未知时为 null）
 */
export function projectResource(current, max, recoverySeconds, elapsedSeconds, fallbackSecondsPerPoint = null) {
  const cap = toBase(max)
  const base = toBase(current)
  const ttlRaw = Number(recoverySeconds)
  const ttl = Number.isFinite(ttlRaw) && ttlRaw > 0 ? ttlRaw : null
  const elapsed = toElapsed(elapsedSeconds)

  if (!(elapsed > 0) || cap <= 0) {
    return { current: Math.floor(base + 1e-6), remaining: ttl }
  }
  if (base >= cap) return { current: cap, remaining: 0 }

  let rate = null
  if (ttl != null) rate = (cap - base) / ttl
  else if (Number(fallbackSecondsPerPoint) > 0) rate = 1 / Number(fallbackSecondsPerPoint)
  if (!(rate > 0)) return { current: Math.floor(base + 1e-6), remaining: ttl }

  const next = Math.min(cap, base + elapsed * rate)
  const remaining = ttl != null
    ? Math.max(0, ttl - elapsed)
    : Math.max(0, (cap - next) / rate)
  return {
    current: Math.floor(next + 1e-6),
    // 已经回满时 remaining 固定为 0，避免浮点残留
    remaining: remaining > 0 ? Math.round(remaining) : 0,
  }
}

function projectExpeditions(expeditions, elapsed) {
  if (!Array.isArray(expeditions)) return expeditions
  return expeditions.map((expedition) => {
    const raw = Number(expedition?.remained_time)
    if (!Number.isFinite(raw)) return expedition
    const remaining = Math.max(0, raw - elapsed)
    const finished = expedition.status === 'Finished' || remaining <= 0
    return {
      ...expedition,
      remained_time: Math.max(0, Math.round(remaining)),
      status: finished ? 'Finished' : (expedition.status || 'Ongoing'),
    }
  })
}

function projectTransformer(transformer, elapsed) {
  const recovery = transformer?.recovery_time
  if (!transformer?.obtained || !recovery || recovery.reached) return transformer
  const total = (Number(recovery.Day) || 0) * 86400
    + (Number(recovery.Hour) || 0) * 3600
    + (Number(recovery.Minute) || 0) * 60
    + (Number(recovery.Second) || 0)
  if (!(total > 0)) return transformer
  const remaining = Math.max(0, total - elapsed)
  const reached = remaining <= 0
  return {
    ...transformer,
    recovery_time: {
      ...recovery,
      Day: Math.floor(remaining / 86400),
      Hour: Math.floor((remaining % 86400) / 3600),
      Minute: Math.floor((remaining % 3600) / 60),
      Second: Math.floor(remaining % 60),
      reached,
    },
  }
}

/**
 * 把整份 dailyNote 快照推算到 now 时刻。
 * recordedAt 缺失时原样返回，避免把「上传时间未知」的旧数据当成刚抓到的。
 */
export function projectDailyNote(daily, recordedAt, now = Date.now()) {
  if (!daily) return daily
  const base = Number(recordedAt)
  const nowMs = Number(now)
  if (!Number.isFinite(base) || base <= 0 || !Number.isFinite(nowMs)) return daily
  const elapsed = Math.max(0, (nowMs - base) / 1000)
  if (elapsed <= 0) return daily

  const resin = projectResource(daily.current_resin, daily.max_resin, daily.resin_recovery_time, elapsed, RESIN_SECONDS_PER_POINT)
  const homeCoin = projectResource(daily.current_home_coin, daily.max_home_coin, daily.home_coin_recovery_time, elapsed)

  return {
    ...daily,
    current_resin: resin.current,
    resin_recovery_time: resin.remaining ?? daily.resin_recovery_time,
    current_home_coin: homeCoin.current,
    home_coin_recovery_time: homeCoin.remaining ?? daily.home_coin_recovery_time,
    expeditions: projectExpeditions(daily.expeditions, elapsed),
    transformer: projectTransformer(daily.transformer, elapsed),
  }
}
