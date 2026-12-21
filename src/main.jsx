import React from 'react'
import ReactDOM from 'react-dom/client'
import { HashRouter } from 'react-router-dom'
import App from './App'
import ErrorBoundary from './components/ErrorBoundary'
import { DbProvider } from './context/DbContext'
import { NavProvider } from './context/NavContext'
import { ThemeProvider } from './context/ThemeContext'
import { ShortcutProvider } from './context/ShortcutContext'
import './index.css'

// 安全模式：主进程用 --safe-mode 启动时通过 additionalArguments 传进来。
// 只关闭毛玻璃和动效，不动数据与业务逻辑，用来排除 GPU / 合成层导致的崩溃。
if (window.electronAPI?.safeMode) {
  document.documentElement.dataset.safeMode = '1'
}

// React 边界接不住的错误（事件回调、setTimeout、Promise）走这里，同样写进 crash.log。
// 同一错误只报一次，避免某些每帧抛错的组件把日志刷爆。
const reportedErrors = new Set()
function reportGlobalError(source, error) {
  try {
    const message = (error && error.message) || String(error || '未知错误')
    const key = `${source}:${message}`
    if (reportedErrors.has(key)) return
    reportedErrors.add(key)
    if (reportedErrors.size > 50) reportedErrors.clear()
    window.electronAPI?.logRendererError?.({
      source,
      message,
      stack: (error && error.stack) || '',
      url: window.location.href,
    })
  } catch (_) { /* 日志本身不能再抛错 */ }
}

window.addEventListener('error', (event) => {
  // 图片 / 字体加载失败也会触发 error，但没有 error 对象，这里只记脚本错误
  if (!event.error && !event.message) return
  reportGlobalError('window-error', event.error || event.message)
})
window.addEventListener('unhandledrejection', (event) => {
  reportGlobalError('unhandled-rejection', event.reason)
})

ReactDOM.createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <ErrorBoundary label="root">
      <HashRouter>
        <DbProvider>
          <NavProvider>
            <ThemeProvider>
              <ShortcutProvider>
                <App />
              </ShortcutProvider>
            </ThemeProvider>
          </NavProvider>
        </DbProvider>
      </HashRouter>
    </ErrorBoundary>
  </React.StrictMode>
)
