// ═════════════════════════════════════════════════════════════════
// ShareImage.jsx — 分享卡里的图片
//
// 和页面里的 LocalImage 不同，这里额外做了两件事：
//   · 文件名 → data URL 的模块级缓存，同一张图在多张卡 / 多次重绘间只读一次；
//   · 渲染 data-ready 标记，让分享弹窗在截图前能等到所有图片真正解码完成。
// ═════════════════════════════════════════════════════════════════
import { useEffect, useMemo, useRef, useState } from 'react'
import { useDb } from '../../context/DbContext'

const promiseCache = new Map()
const resolvedCache = new Map()
const flattenedCache = new Map()
const flattenedPromiseCache = new Map()

const FLATTEN_MAX_SIDE = 900
const FLATTEN_DEFAULT_BG = '#0a0e13'
const FLATTEN_DEFAULT_CUT = 96

function hexRgb(hex) {
  const h = String(hex || '').replace('#', '')
  const v = h.length === 3 ? h.split('').map(c => c + c).join('') : h
  const n = parseInt(v, 16)
  if (!Number.isFinite(n)) return [10, 14, 19]
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255]
}

/** 每次打开分享弹窗时清一次：编辑过图片后不会拿到上一轮的旧 data URL */
export function clearShareImageCache() {
  promiseCache.clear()
  resolvedCache.clear()
  flattenedCache.clear()
  flattenedPromiseCache.clear()
}

function loadOriginalImageData(file, readImage) {
  if (!file) return Promise.resolve(null)
  if (resolvedCache.has(file)) return Promise.resolve(resolvedCache.get(file))
  if (!promiseCache.has(file)) {
    const promise = (async () => {
      try {
        const data = await readImage(file, 1600)
        if (data) resolvedCache.set(file, data)
        return data || null
      } catch (_) {
        return null
      }
    })()
    promiseCache.set(file, promise)
  }
  return promiseCache.get(file)
}

/**
 * 取消分享卡图片的透明通道。
 *
 * 游戏 PNG 里大量半透明像素（尤其 BOSS 的烟雾）叠在深色卡面上时，会被背景
 * 吃成一层"灰雾"，看起来像整张图被降低了透明度。这里直接把 alpha 二值化：
 *   · alpha 低于阈值 → 用卡片底色填实；
 *   · alpha 高于阈值 → 保留原色并强制 alpha=255。
 * 不叠任何渐变/光晕，也不再把半透明颜色和卡片背景混合，图片不会再变淡。
 */
function flattenImageData(data, background, cut) {
  return new Promise((resolve) => {
    const img = new Image()
    img.onload = () => {
      try {
        const naturalW = img.naturalWidth || img.width
        const naturalH = img.naturalHeight || img.height
        if (!naturalW || !naturalH) return resolve(data)
        const scale = Math.min(1, FLATTEN_MAX_SIDE / Math.max(naturalW, naturalH))
        const w = Math.max(1, Math.round(naturalW * scale))
        const h = Math.max(1, Math.round(naturalH * scale))
        const canvas = document.createElement('canvas')
        canvas.width = w
        canvas.height = h
        const ctx = canvas.getContext('2d', { willReadFrequently: true })
        ctx.drawImage(img, 0, 0, w, h)
        const pixels = ctx.getImageData(0, 0, w, h)
        const d = pixels.data
        const [br, bg, bb] = hexRgb(background)
        const threshold = Number.isFinite(cut) ? cut : FLATTEN_DEFAULT_CUT
        let hasAlpha = false
        for (let i = 0; i < d.length; i += 4) {
          const a = d[i + 3]
          if (a < 255) hasAlpha = true
          if (a < threshold) {
            d[i] = br
            d[i + 1] = bg
            d[i + 2] = bb
          }
          d[i + 3] = 255
        }
        if (!hasAlpha) return resolve(data)
        ctx.putImageData(pixels, 0, 0)
        resolve(canvas.toDataURL('image/webp', 0.94))
      } catch (_) {
        resolve(data)
      }
    }
    img.onerror = () => resolve(data)
    img.src = data
  })
}

function loadImageData(file, readImage, flattenBg, flattenCut) {
  if (!file) return Promise.resolve(null)
  if (!flattenBg) return loadOriginalImageData(file, readImage)
  const key = `${file}|${flattenBg}|${flattenCut}`
  if (flattenedCache.has(key)) return Promise.resolve(flattenedCache.get(key))
  if (!flattenedPromiseCache.has(key)) {
    const promise = (async () => {
      const data = await loadOriginalImageData(file, readImage)
      if (!data) return null
      const out = await flattenImageData(data, flattenBg, flattenCut)
      if (out) flattenedCache.set(key, out)
      return out
    })()
    flattenedPromiseCache.set(key, promise)
  }
  return flattenedPromiseCache.get(key)
}

/**
 * @param {object} props
 * @param {string} [props.file] 单个文件名
 * @param {string[]} [props.files] 候选文件名（按顺序尝试，用于「头像 → 立绘」这类兜底）
 * @param {'cover'|'contain'} [props.fit]
 * @param {string} [props.className]
 * @param {React.ReactNode} [props.fallback] 读不到图 / 没有文件名时的占位内容
 */
export default function ShareImage({
  file, files, fit = 'cover', className = '', fallback = null, alt = '', style,
  flatten = true,
  flattenBg = FLATTEN_DEFAULT_BG,
  flattenCut = FLATTEN_DEFAULT_CUT,
}) {
  const { readImage } = useDb()
  const candidates = useMemo(() => {
    const list = Array.isArray(files) && files.length ? files : (file ? [file] : [])
    return [...new Set(list.filter(Boolean))]
  }, [file, files])
  const flattenColor = flatten ? (flattenBg || '') : ''
  const key = `${candidates.join('|')}::${flattenColor || 'raw'}::${flattenCut}`
  const [state, setState] = useState(() => ({
    key: '',
    src: null,
    ready: false,
    failed: false,
  }))
  const aliveRef = useRef(true)

  useEffect(() => {
    aliveRef.current = true
    let cancelled = false
    setState({ key, src: null, ready: false, failed: false })
    ;(async () => {
      for (const candidate of candidates) {
        if (cancelled) return
        const data = await loadImageData(candidate, readImage, flattenColor, flattenCut)
        if (cancelled) return
        if (data) {
          setState({ key, src: data, ready: false, failed: false })
          return
        }
      }
      if (!cancelled) setState({ key, src: null, ready: true, failed: true })
    })()
    return () => { cancelled = true }
  }, [key, readImage, candidates, flattenColor, flattenCut])

  const current = state.key === key ? state : { key, src: null, ready: false, failed: false }

  if (candidates.length === 0) return fallback
  if (current.failed) {
    return (
      <span data-share-image data-ready="1" className={className} style={style}>
        {fallback}
      </span>
    )
  }
  if (!current.src) {
    return (
      <span
        data-share-image
        data-ready="0"
        className={className}
        style={{ ...style, background: flattenColor || 'rgba(255,255,255,0.04)' }}
        aria-hidden="true"
      />
    )
  }
  return (
    <img
      data-share-image
      data-ready={current.ready ? '1' : '0'}
      src={current.src}
      alt={alt}
      draggable={false}
      className={className}
      style={{ ...style, objectFit: fit }}
      onLoad={() => {
        if (aliveRef.current) setState(prev => (prev.key === key ? { ...prev, ready: true } : prev))
      }}
      onError={() => {
        if (aliveRef.current) setState(prev => (prev.key === key ? { ...prev, failed: true, ready: true } : prev))
      }}
    />
  )
}
