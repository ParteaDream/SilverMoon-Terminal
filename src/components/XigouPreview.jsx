import { useState, useEffect, useRef, useCallback } from 'react'
import { X, FolderOpen, ZoomIn, ZoomOut, RotateCcw, Info } from 'lucide-react'
import { useShortcut } from '../context/ShortcutContext'

/**
 * 析构万理 — 贴图预览。
 *
 * 一个容易被误判的细节：原神 UI 贴图**大量使用透明通道**，而透明区域的 RGB
 * 往往残留压缩噪声（游戏内 alpha=0 不可见）。若预览直接把 RGBA 画在白底上，
 * 那些区域会呈现为白块与彩色噪点，看起来像「解包坏了」—— 实测中我自己就
 * 先入为主地把它当成了解码 bug，逐像素比对后才确认解码是逐字节正确的。
 *
 * 因此这里强制把图片叠在**棋盘格**上：透明即透明，一眼可辨。
 */

const MIN_ZOOM = 0.1
const MAX_ZOOM = 8

export default function XigouPreview({ path, onClose, onReveal }) {
  const [dims, setDims] = useState(null)
  const [zoom, setZoom] = useState(1)
  const [fit, setFit] = useState(true)
  const [offset, setOffset] = useState({ x: 0, y: 0 })
  const [showAlphaHint, setShowAlphaHint] = useState(false)
  const [loadError, setLoadError] = useState(null)

  const imgRef = useRef(null)
  const viewRef = useRef(null)
  const dragRef = useRef(null)

  const src = `xigou-media://${encodeURIComponent(path)}`
  const name = String(path || '').split(/[/\\]/).pop()

  const applyDims = useCallback((img) => {
    if (!img || !img.naturalWidth) return
    setDims({ w: img.naturalWidth, h: img.naturalHeight })
    setShowAlphaHint(true)
  }, [])

  const onImgLoad = useCallback((e) => applyDims(e.currentTarget), [applyDims])

  // onLoad 兜底（防御性）。
  //
  // load 事件**不冒泡**，React 只能把监听器直接挂在元素上；若图片在监听器挂上之前
  // 就已加载完成（xigou-media 读本地文件、或再次打开时命中缓存），onLoad 不会再触发，
  // dims 就会一直为 null —— 标题栏不显示「宽 × 高」，缩放也回不到 100%。
  // 这是 React 处理图片时的已知陷阱。
  //
  // 说明：加这段是因为我在排查测试失败时一度怀疑是这个原因。后来查明那次
  // 失败是测试自身的正则写错（模板字符串把 \d 吃掉了），并非此处漏事件。
  // 保留是因为该竞态客观存在且代价极低（complete 时补一次即可），
  // 但**没有实测复现过**，不要把它当成已验证的修复。
  useEffect(() => {
    const el = imgRef.current
    if (el && el.complete) applyDims(el)
  }, [src, applyDims])

  const zoomBy = useCallback((factor) => {
    setFit(false)
    setZoom((z) => Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, z * factor)))
  }, [])

  const reset = useCallback(() => {
    setFit(true)
    setZoom(1)
    setOffset({ x: 0, y: 0 })
  }, [])

  // 滚轮缩放（挂在视图容器上，不劫持全局）
  const onWheel = useCallback((e) => {
    if (!e.ctrlKey && !e.metaKey) return
    e.preventDefault()
    zoomBy(e.deltaY < 0 ? 1.1 : 1 / 1.1)
  }, [zoomBy])

  // 拖拽平移
  const onMouseDown = useCallback((e) => {
    if (e.button !== 0) return
    dragRef.current = { startX: e.clientX, startY: e.clientY, ox: offset.x, oy: offset.y }
    setFit(false)
  }, [offset])

  useEffect(() => {
    const onMove = (e) => {
      const d = dragRef.current
      if (!d) return
      setOffset({ x: d.ox + (e.clientX - d.startX), y: d.oy + (e.clientY - d.startY) })
    }
    const onUp = () => { dragRef.current = null }
    window.addEventListener('mousemove', onMove)
    window.addEventListener('mouseup', onUp)
    return () => {
      window.removeEventListener('mousemove', onMove)
      window.removeEventListener('mouseup', onUp)
    }
  }, [])

  // 快捷键：这里只管缩放，Esc 关闭走 useShortcut 的弹层栈
  useShortcut('xigouwanli.preview.zoomin', {
    keys: ['='],
    scope: 'app',
    handler: (e) => { e.preventDefault(); zoomBy(1.25) },
  })
  useShortcut('xigouwanli.preview.zoomout', {
    keys: ['-'],
    scope: 'app',
    handler: (e) => { e.preventDefault(); zoomBy(1 / 1.25) },
  })
  useShortcut('xigouwanli.preview.reset', {
    keys: ['0'],
    scope: 'app',
    handler: (e) => { e.preventDefault(); reset() },
  })

  return (
    <div
      className="w-full h-full max-w-6xl max-h-full flex flex-col bg-surface-900 border border-white/10 rounded-lg overflow-hidden shadow-2xl"
    >
      {/* 标题栏 */}
      <div className="flex items-center gap-2 px-3 py-2 border-b border-white/10 shrink-0">
        <span className="text-xs font-medium text-surface-200 truncate flex-1" title={path}>{name}</span>
        {dims && (
          <span className="text-[10px] text-surface-500 shrink-0">
            {dims.w} × {dims.h}
            {!fit && ` · ${Math.round(zoom * 100)}%`}
          </span>
        )}
        <button
          type="button"
          aria-label="缩小"
          onClick={() => zoomBy(1 / 1.25)}
          className="p-1 rounded hover:bg-white/10 text-surface-400 transition-colors"
        >
          <ZoomOut className="w-3.5 h-3.5" />
        </button>
        <button
          type="button"
          aria-label="放大"
          onClick={() => zoomBy(1.25)}
          className="p-1 rounded hover:bg-white/10 text-surface-400 transition-colors"
        >
          <ZoomIn className="w-3.5 h-3.5" />
        </button>
        <button
          type="button"
          aria-label="适应窗口"
          onClick={reset}
          className="p-1 rounded hover:bg-white/10 text-surface-400 transition-colors"
        >
          <RotateCcw className="w-3.5 h-3.5" />
        </button>
        <button
          type="button"
          aria-label="在访达中显示"
          onClick={() => onReveal?.(path)}
          className="p-1 rounded hover:bg-white/10 text-surface-400 transition-colors"
        >
          <FolderOpen className="w-3.5 h-3.5" />
        </button>
        <button
          type="button"
          aria-label="关闭预览"
          onClick={onClose}
          className="p-1 rounded hover:bg-white/10 text-surface-400 transition-colors"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      </div>

      {/* 画布：棋盘格背景 */}
      <div
        ref={viewRef}
        onWheel={onWheel}
        onMouseDown={onMouseDown}
        className="flex-1 min-h-0 overflow-hidden relative cursor-grab active:cursor-grabbing"
        style={{
          // 棋盘格：透明区域一眼可辨，避免把 alpha=0 的残留 RGB 误判为解码损坏
          backgroundColor: '#1a1a1a',
          backgroundImage:
            'linear-gradient(45deg, #2a2a2a 25%, transparent 25%), ' +
            'linear-gradient(-45deg, #2a2a2a 25%, transparent 25%), ' +
            'linear-gradient(45deg, transparent 75%, #2a2a2a 75%), ' +
            'linear-gradient(-45deg, transparent 75%, #2a2a2a 75%)',
          backgroundSize: '16px 16px',
          backgroundPosition: '0 0, 0 8px, 8px -8px, -8px 0px',
        }}
      >
        {loadError ? (
          <div className="absolute inset-0 flex items-center justify-center">
            <p className="text-xs text-rose-300">{loadError}</p>
          </div>
        ) : (
          <img
            ref={imgRef}
            src={src}
            alt={name}
            draggable={false}
            onLoad={onImgLoad}
            onError={() => setLoadError('无法读取该文件（可能已被移动或删除）')}
            className="absolute select-none"
            style={fit ? {
              maxWidth: '100%',
              maxHeight: '100%',
              left: '50%',
              top: '50%',
              transform: 'translate(-50%, -50%)',
              objectFit: 'contain',
              // 使用 image-rendering: pixelated 让放大后的像素质感真实，便于检查细节
              imageRendering: zoom > 2 ? 'pixelated' : 'auto',
            } : {
              left: '50%',
              top: '50%',
              width: dims ? dims.w * zoom : undefined,
              height: dims ? dims.h * zoom : undefined,
              maxWidth: 'none',
              maxHeight: 'none',
              transform: `translate(calc(-50% + ${offset.x}px), calc(-50% + ${offset.y}px))`,
              imageRendering: zoom > 2 ? 'pixelated' : 'auto',
            }}
          />
        )}
      </div>

      {/* 提示条：说明透明通道的显示方式 */}
      {showAlphaHint && (
        <div className="flex items-center gap-1.5 px-3 py-1.5 border-t border-white/10 shrink-0">
          <Info className="w-3 h-3 text-surface-500 shrink-0" />
          <p className="text-[10px] text-surface-500 leading-relaxed">
            灰白棋盘格代表透明区域。透明处的杂色是原资源自身的残留数据，游戏内不可见，并非解包错误。
          </p>
        </div>
      )}
    </div>
  )
}
