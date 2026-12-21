import { Component } from 'react'
import { AlertTriangle, Check, Copy, Home, RotateCcw, ShieldCheck } from 'lucide-react'

/**
 * 渲染错误兜底。
 *
 * 之前任何一个页面抛错都会让整棵 React 树卸载，用户只看到白屏，
 * 主进程也拿不到任何线索。这里做三件事：
 *   1. 把错误限制在当前页面 / 当前区域，侧栏和终端窗口还能用；
 *   2. 把 message / stack / componentStack 交给主进程写进 logs/crash.log；
 *   3. 给用户「回到终端 / 重新加载 / 安全模式重启」三个出口。
 *
 * 注意：ErrorBoundary 只能接住渲染期、生命周期和构造函数里的错误，
 * 事件回调 / 异步 Promise 里的错误由 main.jsx 的全局监听兜底。
 */

const overlayStyle = (inline) => ({
  position: inline ? 'absolute' : 'fixed',
  inset: 0,
  zIndex: 2147483000,
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'center',
  padding: 24,
  background: inline
    ? 'color-mix(in srgb, var(--color-bg) 84%, transparent)'
    : 'var(--color-bg)',
  color: 'var(--color-text)',
  overflow: 'auto',
})

const cardStyle = {
  width: 'min(600px, 100%)',
  border: '1px solid var(--color-border)',
  borderRadius: 16,
  padding: '26px 28px',
  background: 'var(--color-surface)',
  boxShadow: '0 24px 80px rgba(0, 0, 0, 0.45)',
}

const buttonStyle = {
  display: 'inline-flex',
  alignItems: 'center',
  gap: 6,
  height: 34,
  padding: '0 14px',
  borderRadius: 8,
  border: '1px solid var(--color-border)',
  background: 'transparent',
  color: 'var(--color-text)',
  fontSize: 13,
  cursor: 'pointer',
  fontFamily: 'inherit',
}

const primaryButtonStyle = {
  ...buttonStyle,
  borderColor: 'rgb(var(--color-1) / 0.65)',
  background: 'rgb(var(--color-1) / 0.16)',
}

function formatError(error, info) {
  const parts = []
  if (error?.stack) parts.push(String(error.stack))
  else parts.push(`${error?.name || 'Error'}: ${error?.message || String(error)}`)
  if (info?.componentStack) parts.push(`\nComponent stack:${info.componentStack}`)
  parts.push(`\nURL: ${window.location.href}`)
  return parts.join('\n')
}

async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text)
    return true
  } catch (_) { /* 继续走兜底 */ }
  try {
    const ta = document.createElement('textarea')
    ta.value = text
    ta.style.position = 'fixed'
    ta.style.opacity = '0'
    document.body.appendChild(ta)
    ta.select()
    const ok = document.execCommand('copy')
    ta.remove()
    return ok
  } catch (_) {
    return false
  }
}

export default class ErrorBoundary extends Component {
  constructor(props) {
    super(props)
    this.state = { error: null, info: null, copied: false }
    this.copyTimer = null
  }

  static getDerivedStateFromError(error) {
    return { error }
  }

  componentDidCatch(error, info) {
    // 同一棵子树里 componentDidCatch 可能被调用多次，日志侧不再重复刷屏。
    if (this.reported) return
    this.reported = true
    this.setState({ info })
    try {
      window.electronAPI?.logRendererError?.({
        source: 'react-boundary',
        boundary: this.props.label || 'app',
        message: error?.message || String(error),
        stack: error?.stack || '',
        componentStack: info?.componentStack || '',
        url: window.location.href,
      })
    } catch (_) { /* 日志失败不能影响兜底界面 */ }
    console.error('[ErrorBoundary]', error, info)
  }

  componentWillUnmount() {
    if (this.copyTimer) clearTimeout(this.copyTimer)
  }

  handleCopy = async () => {
    const ok = await copyText(formatError(this.state.error, this.state.info))
    if (!ok) return
    this.setState({ copied: true })
    if (this.copyTimer) clearTimeout(this.copyTimer)
    this.copyTimer = setTimeout(() => this.setState({ copied: false }), 1800)
  }

  handleHome = () => {
    this.reported = false
    this.setState({ error: null, info: null, copied: false })
    if (window.location.hash !== '#/terminal') window.location.hash = '#/terminal'
  }

  handleReload = () => {
    window.location.reload()
  }

  handleSafeMode = () => {
    window.electronAPI?.relaunchSafeMode?.()
  }

  render() {
    const { error, info, copied } = this.state
    if (!error) return this.props.children

    return (
      <div style={overlayStyle(this.props.inline)} role="alert" data-error-boundary={this.props.label || 'app'}>
        <div style={cardStyle}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 14 }}>
            <div style={{
              width: 38, height: 38, borderRadius: 10, flex: 'none',
              display: 'flex', alignItems: 'center', justifyContent: 'center',
              background: 'rgb(239 68 68 / 0.12)',
              border: '1px solid rgb(239 68 68 / 0.28)',
              color: '#ef4444',
            }}>
              <AlertTriangle size={20} />
            </div>
            <div style={{ minWidth: 0 }}>
              <div style={{ fontSize: 16, fontWeight: 600, lineHeight: 1.35 }}>这个界面遇到了一点问题</div>
              <div style={{ fontSize: 12, color: 'var(--color-text-muted)', marginTop: 2 }}>
                错误已被拦截，其他页面和数据不受影响
              </div>
            </div>
          </div>

          <div style={{
            fontSize: 12, lineHeight: 1.55, color: 'var(--color-text-muted)',
            background: 'rgba(0, 0, 0, 0.18)', border: '1px solid var(--color-border)',
            borderRadius: 10, padding: '10px 12px', marginBottom: 16,
            maxHeight: 168, overflow: 'auto', whiteSpace: 'pre-wrap', wordBreak: 'break-word',
            fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace',
          }}>
            {String(error?.message || error?.name || error).slice(0, 600)}
            {info?.componentStack ? `\n\n组件栈：${String(info.componentStack).trim().split('\n').slice(0, 3).join(' ')}` : ''}
          </div>

          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
            <button type="button" style={primaryButtonStyle} onClick={this.handleHome}>
              <Home size={14} /> 回到终端
            </button>
            <button type="button" style={buttonStyle} onClick={this.handleReload}>
              <RotateCcw size={14} /> 重新加载界面
            </button>
            <button type="button" style={buttonStyle} onClick={this.handleCopy}>
              {copied ? <Check size={14} /> : <Copy size={14} />}
              {copied ? '已复制' : '复制错误信息'}
            </button>
            <button type="button" style={buttonStyle} onClick={this.handleSafeMode} title="关闭毛玻璃与动效后重启，用于排除渲染问题">
              <ShieldCheck size={14} /> 安全模式重启
            </button>
          </div>

          <div style={{ marginTop: 14, fontSize: 11, color: 'var(--color-text-muted)', lineHeight: 1.6 }}>
            如果反复出现，可把复制的信息反馈给开发者；崩溃日志在应用数据目录的 logs/crash.log。
          </div>
        </div>
      </div>
    )
  }
}
