// ═════════════════════════════════════════════════════════════════
// VoiceConnectionLight.jsx — 角色语音在线音频连接指示灯
//
// 圆点 + 状态文字本身就是重试按钮：检测中 / 已连接 / 未连接。
// 颜色不跟随阅读主题（红绿是状态语义），外框与文字跟随调用方主题。
// ═════════════════════════════════════════════════════════════════

const DOT_CLASS = {
  checking: 'bg-amber-300',
  online: 'bg-emerald-400',
  offline: 'bg-rose-400',
}

const LABEL = {
  checking: '连接中',
  online: '已连接',
  offline: '未连接',
}

function statusTitle(status, { host, latencyMs, error, checkedAt }) {
  const time = checkedAt
    ? new Date(checkedAt).toLocaleTimeString('zh-CN', { hour12: false })
    : ''
  const suffix = host ? `（${host}）` : ''
  if (status === 'online') {
    const latency = Number.isFinite(latencyMs) ? ` · ${latencyMs}ms` : ''
    return `在线音频源连接正常${suffix}${latency}${time ? ` · ${time}` : ''} · 点击重新检测`
  }
  if (status === 'offline') {
    return `在线音频源不可达${suffix}：${error || '网络异常'}${time ? ` · ${time}` : ''} · 点击重试`
  }
  return `正在检测在线音频源${suffix}…`
}

export default function VoiceConnectionLight({
  status = 'checking',
  latencyMs = null,
  checkedAt = 0,
  error = '',
  host = '',
  onRefresh,
  theme,
}) {
  const t = theme || {}
  const title = statusTitle(status, { host, latencyMs, error, checkedAt })
  const dotClass = DOT_CLASS[status] || DOT_CLASS.checking
  return (
    <button
      type="button"
      onClick={onRefresh}
      title={title}
      aria-label={title}
      className={`inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full border px-2.5 text-[10px] font-medium transition-colors ${
        t.borderSubtle || 'border-white/10'
      } ${t.textMuted || 'text-white/60'} ${t.buttonBg || ''} ${t.buttonHover || 'hover:bg-white/5'}`}
    >
      <span className="relative flex h-2 w-2 shrink-0" aria-hidden="true">
        {status === 'online' && (
          <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400 opacity-40" />
        )}
        {status === 'checking' && (
          <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-amber-300 opacity-30" />
        )}
        <span className={`relative inline-flex h-2 w-2 rounded-full ${dotClass}`} />
      </span>
      <span aria-live="polite">{LABEL[status] || LABEL.checking}</span>
      {status === 'online' && Number.isFinite(latencyMs) && (
        <span className="hidden tabular-nums opacity-60 sm:inline">{latencyMs}ms</span>
      )}
    </button>
  )
}
