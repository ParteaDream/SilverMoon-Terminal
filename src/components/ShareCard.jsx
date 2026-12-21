// ═════════════════════════════════════════════════════════════════
// ShareCard.jsx — 通用「条目分享为图片」弹窗
//
// 业务页面只需要：
//   const share = useShareCard()
//   share.open({ title, buildSpec, options })
//
// 和上一版（canvas 重画）不同，这里把 ShareCardDocument 真的渲染在
// 屏幕外，等图片解码、字体就绪后用 html-to-image 截成 PNG。这样
// 数据库里的 [color]/[b]/[i] 富文本、图标、图片、应用字体和排版
// 都会原样留在分享图里。
//
// 预览图不会自动写盘，只有点保存才会弹文件选择。
// ═════════════════════════════════════════════════════════════════
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { toPng } from 'html-to-image'
import { AlertCircle, CheckCircle2, ImageDown, Loader2, Share2, X } from 'lucide-react'
import useOverlay from '../hooks/useOverlay'
import ShareCardDocument from './share/ShareCardDocument'
import { clearShareImageCache } from './share/ShareImage'
import { shareCardFileName } from '../utils/shareCardMeta.mjs'

const ShareCardContext = createContext(null)
const CARD_WIDTH = 1120
const MAX_CAPTURE_SIDE = 30000

export function useShareCard() {
  const ctx = useContext(ShareCardContext)
  if (!ctx) throw new Error('useShareCard must be used within ShareCardProvider')
  return ctx
}

/** 通用分享按钮：详情页头部用（与「编辑」按钮同尺寸） */
export function ShareButton({ onClick, className = '', children = '分享', title = '把条目整理成一张图片分享' }) {
  return (
    <button
      type="button"
      onClick={onClick}
      title={title}
      aria-label={title}
      className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs whitespace-nowrap
        bg-white/10 border border-white/15 text-surface-100 hover:bg-white/20 hover:text-white
        hover:scale-105 transition-all ${className}`}
    >
      <Share2 className="w-3.5 h-3.5" aria-hidden="true" />
      {children}
    </button>
  )
}

/** 小图标分享按钮：卡片头部 / 工具条用 */
export function ShareIconButton({ onClick, title = '分享为图片', className = '' }) {
  return (
    <button
      type="button"
      onClick={onClick}
      title={title}
      aria-label={title}
      className={`p-1.5 rounded-lg text-surface-400 hover:text-white hover:bg-white/10 transition-colors ${className}`}
    >
      <Share2 className="w-3.5 h-3.5" aria-hidden="true" />
    </button>
  )
}

export function ShareCardProvider({ children }) {
  const [session, setSession] = useState(null)
  const seqRef = useRef(0)

  const openShareCard = useCallback((config) => {
    if (!config || typeof config.buildSpec !== 'function') {
      console.warn('[share] openShareCard 缺少 buildSpec')
      return
    }
    clearShareImageCache()
    seqRef.current += 1
    setSession({ ...config, _key: seqRef.current })
  }, [])
  const closeShareCard = useCallback(() => setSession(null), [])
  const api = useMemo(() => ({ open: openShareCard, close: closeShareCard }), [openShareCard, closeShareCard])

  return (
    <ShareCardContext.Provider value={api}>
      {children}
      {session && (
        <ShareCardDialog
          key={session._key}
          session={session}
          onClose={closeShareCard}
        />
      )}
    </ShareCardContext.Provider>
  )
}

// ── 字体：把应用里的 Genshin Impact 字体嵌成 data URL ──────────
let fontCssPromise = null
function blobToDataUrl(blob) {
  return new Promise(resolve => {
    try {
      const reader = new FileReader()
      reader.onload = () => resolve(String(reader.result || ''))
      reader.onerror = () => resolve('')
      reader.readAsDataURL(blob)
    } catch (_) {
      resolve('')
    }
  })
}
async function fetchAsDataUrl(url) {
  try {
    const res = await fetch(url)
    if (!res.ok) return ''
    return await blobToDataUrl(await res.blob())
  } catch (_) {
    return ''
  }
}
async function buildAppFontCss() {
  const faces = []
  for (const sheet of Array.from(document.styleSheets)) {
    let rules
    try { rules = Array.from(sheet.cssRules || []) } catch (_) { continue }
    for (const rule of rules) {
      if (rule.type !== CSSRule.FONT_FACE_RULE) continue
      const family = rule.style?.getPropertyValue('font-family') || ''
      if (!/Genshin/i.test(family)) continue
      let css = rule.cssText
      const urls = Array.from(css.matchAll(/url\((['"]?)([^'")]+)\1\)/g))
      for (const match of urls) {
        let abs
        try { abs = new URL(match[2], sheet.href || document.baseURI).href } catch (_) { continue }
        const data = await fetchAsDataUrl(abs)
        if (data) css = css.split(match[0]).join(`url("${data}")`)
      }
      faces.push(css)
    }
  }
  return faces.join('\n')
}
function getAppFontCss() {
  if (!fontCssPromise) fontCssPromise = buildAppFontCss().catch(() => '')
  return fontCssPromise
}

function nextFrame() {
  return new Promise(resolve => {
    requestAnimationFrame(() => requestAnimationFrame(resolve))
  })
}
async function waitForShareCard(node) {
  const deadline = Date.now() + 20000
  while (Date.now() < deadline) {
    if (!node?.querySelector?.('[data-share-image][data-ready="0"]')) break
    await new Promise(resolve => setTimeout(resolve, 100))
  }
  try { await document.fonts.ready } catch (_) {}
  try { await document.fonts.load('16px "Genshin Impact"') } catch (_) {}
  await nextFrame()
}

async function captureShareCard(node) {
  if (!node) throw new Error('分享卡还没渲染完成')
  const height = Math.ceil(node.getBoundingClientRect().height || node.scrollHeight || 0)
  if (!height) throw new Error('分享卡高度为 0')
  if (height > 32000) throw new Error('内容太长，单张分享图会超过画布上限，请缩短正文后再试')

  const ratio = Math.max(1, Math.min(2, MAX_CAPTURE_SIDE / height))
  const width = CARD_WIDTH
  const fontCss = await getAppFontCss()
  const baseOptions = {
    width,
    height,
    pixelRatio: ratio,
    backgroundColor: '#080a0f',
    cacheBust: false,
    skipAutoScale: true,
  }
  try {
    const dataUrl = await toPng(node, fontCss ? { ...baseOptions, fontEmbedCSS: fontCss } : { ...baseOptions, skipFonts: true })
    return {
      dataUrl,
      width: Math.round(width * ratio),
      height: Math.round(height * ratio),
      scale: ratio,
    }
  } catch (e) {
    // 字体嵌入失败时退回不嵌字体，至少保证图片能生成
    const fallbackRatio = Math.max(1, Math.min(1.5, MAX_CAPTURE_SIDE / height))
    const dataUrl = await toPng(node, {
      ...baseOptions,
      pixelRatio: fallbackRatio,
      skipFonts: true,
    })
    return {
      dataUrl,
      width: Math.round(width * fallbackRatio),
      height: Math.round(height * fallbackRatio),
      scale: fallbackRatio,
      fontFallback: true,
    }
  }
}

// ── 弹窗本体 ────────────────────────────────────────────────────
function ShareCardDialog({ session, onClose }) {
  const {
    title = '分享为图片', subtitle = '', options = [], buildSpec,
    fileName, exportTitle = '导出分享图',
  } = session

  const [optionValues, setOptionValues] = useState(() => {
    const initial = {}
    for (const opt of options) initial[opt.key] = opt.default ?? false
    return { ...initial, ...(session.initialOptions || {}) }
  })
  const [spec, setSpec] = useState(null)
  const [preview, setPreview] = useState(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)
  const [saveMessage, setSaveMessage] = useState(null)
  const cardRef = useRef(null)
  const buildSeqRef = useRef(0)
  const captureSeqRef = useRef(0)

  const ov = useOverlay({ open: true, onClose, label: title })

  // 1) 勾选项变化 → 重新构建分享卡模型
  useEffect(() => {
    const seq = ++buildSeqRef.current
    let cancelled = false
    setLoading(true)
    setError('')
    setSaveMessage(null)
    setPreview(null)

    const timer = setTimeout(async () => {
      try {
        const nextSpec = await buildSpec(optionValues)
        if (cancelled || seq !== buildSeqRef.current) return
        if (!nextSpec) throw new Error('没有可分享的内容')
        setSpec(nextSpec)
      } catch (e) {
        if (cancelled || seq !== buildSeqRef.current) return
        console.error('[share] 构建分享卡失败:', e)
        setError(e?.message || '构建分享卡失败')
        setLoading(false)
      }
    }, 16)

    return () => {
      cancelled = true
      clearTimeout(timer)
    }
  }, [buildSpec, optionValues])

  // 2) DOM 卡片渲染完 → 等图片/字体 → 截图
  useEffect(() => {
    if (!spec) return undefined
    const node = cardRef.current
    if (!node) return undefined
    const seq = ++captureSeqRef.current
    let cancelled = false
    setLoading(true)
    setError('')
    setPreview(null)

    ;(async () => {
      await nextFrame()
      await waitForShareCard(node)
      if (cancelled || seq !== captureSeqRef.current) return
      const result = await captureShareCard(node)
      if (cancelled || seq !== captureSeqRef.current) return
      setPreview(result)
      setLoading(false)
    })().catch(e => {
      if (cancelled || seq !== captureSeqRef.current) return
      console.error('[share] 生成分享图失败:', e)
      setError(e?.message || '生成分享图失败')
      setLoading(false)
    })

    return () => { cancelled = true }
  }, [spec])

  async function handleSave() {
    if (!preview?.dataUrl || saving) return
    setSaving(true)
    setSaveMessage(null)
    try {
      const base64 = String(preview.dataUrl).replace(/^data:image\/png;base64,/, '')
      const defaultName = fileName || (spec ? shareCardFileName(spec) : '分享卡片.png')
      const api = window.electronAPI?.shareCardExport || window.electronAPI?.shenquExportImage
      if (!api) throw new Error('当前环境不支持保存图片')
      const res = await api({ base64, defaultName, title: exportTitle })
      if (res?.success) {
        setSaveMessage({ type: 'success', text: `已保存到 ${res.path || '所选位置'}` })
      } else if (res?.error) {
        setSaveMessage({ type: 'error', text: res.error })
      } else {
        setSaveMessage({ type: 'info', text: res?.message || '已取消保存' })
      }
    } catch (e) {
      setSaveMessage({ type: 'error', text: e?.message || '保存失败' })
    } finally {
      setSaving(false)
    }
  }

  const sizeLabel = preview ? `${preview.width} × ${preview.height} px` : ''

  return createPortal(
    <div
      ref={ov.overlayRef}
      {...ov.overlayProps}
      className="fixed inset-0 flex items-center justify-center p-4"
      style={{ zIndex: 300 }}
      onMouseDown={(e) => { if (e.target === e.currentTarget) onClose() }}
    >
      <div
        className="absolute inset-0 bg-black/70 backdrop-blur-sm"
        aria-hidden="true"
        onMouseDown={onClose}
      />

      {/* 屏幕外的分享卡本体：留在文档里才能被 html-to-image 完整克隆 */}
      <div
        aria-hidden="true"
        style={{
          position: 'fixed',
          left: '-20000px',
          top: 0,
          width: `${CARD_WIDTH}px`,
          pointerEvents: 'none',
          zIndex: -1,
        }}
      >
        {spec && <ShareCardDocument spec={spec} innerRef={cardRef} />}
      </div>

      <div
        className="relative flex w-[min(1120px,95vw)] h-[min(900px,92vh)] flex-col overflow-hidden
          rounded-2xl border border-white/10 bg-surface-900 shadow-2xl"
      >
        {/* 头部 */}
        <div className="flex items-start justify-between gap-4 border-b border-white/10 px-5 py-3.5">
          <div className="min-w-0">
            <h2 className="text-sm font-semibold text-white">{title}</h2>
            <p className="mt-0.5 truncate text-[11px] text-surface-500">
              {subtitle || '整理成一张竖版卡片，可直接保存或发送'}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="关闭"
            className="rounded-lg p-1.5 text-surface-400 transition-colors hover:bg-white/10 hover:text-white"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex min-h-0 flex-1 flex-col md:flex-row">
          {/* 预览 */}
          <div className="relative flex min-h-[220px] flex-1 items-start justify-center overflow-auto bg-[#07090d] p-4">
            <div
              className="absolute inset-0 opacity-40"
              aria-hidden="true"
              style={{
                backgroundImage:
                  'linear-gradient(45deg, #10141b 25%, transparent 25%, transparent 75%, #10141b 75%),' +
                  'linear-gradient(45deg, #10141b 25%, transparent 25%, transparent 75%, #10141b 75%)',
                backgroundSize: '24px 24px',
                backgroundPosition: '0 0, 12px 12px',
              }}
            />
            {preview && (
              <img
                src={preview.dataUrl}
                alt={`${spec?.title || '条目'}分享图预览`}
                className="relative z-10 h-auto w-full max-w-[880px] rounded-lg shadow-[0_18px_60px_-18px_rgba(0,0,0,0.9)]"
              />
            )}
            {loading && (
              <div className="absolute inset-0 z-20 flex flex-col items-center justify-center gap-2 bg-black/35 text-surface-300 backdrop-blur-[1px]">
                <Loader2 className="w-7 h-7 animate-spin text-primary-400" aria-hidden="true" />
                <span className="text-xs">正在生成分享图…</span>
                <span className="text-[10px] text-surface-500">保留富文本、图标、图片与字体</span>
              </div>
            )}
            {!preview && !loading && error && (
              <div className="relative z-10 max-w-sm text-center">
                <AlertCircle className="mx-auto mb-2 w-8 h-8 text-red-400" aria-hidden="true" />
                <p className="text-xs text-red-300">{error}</p>
              </div>
            )}
          </div>

          {/* 侧栏 */}
          <div className="flex w-full shrink-0 flex-col border-t border-white/10 md:w-[290px] md:border-l md:border-t-0">
            <div className="flex-1 space-y-4 overflow-y-auto px-4 py-4">
              {options.length > 0 && (
                <div>
                  <h3 className="mb-2 text-[11px] font-medium uppercase tracking-wider text-surface-500">导出选项</h3>
                  <div className="space-y-2">
                    {options.map(opt => (
                      <label
                        key={opt.key}
                        className="flex cursor-pointer items-start gap-2.5 rounded-lg border border-white/5 bg-white/[0.03] px-3 py-2.5 hover:border-white/10"
                      >
                        <input
                          type="checkbox"
                          checked={!!optionValues[opt.key]}
                          onChange={(e) => setOptionValues(prev => ({ ...prev, [opt.key]: e.target.checked }))}
                          className="mt-0.5 h-3.5 w-3.5 rounded border-surface-500 bg-surface-800 accent-primary-500"
                        />
                        <span className="min-w-0">
                          <span className="block text-xs text-surface-200">{opt.label}</span>
                          {opt.hint && <span className="mt-0.5 block text-[10px] leading-relaxed text-surface-500">{opt.hint}</span>}
                        </span>
                      </label>
                    ))}
                  </div>
                </div>
              )}

              <div>
                <h3 className="mb-2 text-[11px] font-medium uppercase tracking-wider text-surface-500">图片信息</h3>
                <div className="space-y-1.5 rounded-lg border border-white/5 bg-white/[0.03] px-3 py-2.5 text-[11px]">
                  <div className="flex justify-between gap-3">
                    <span className="text-surface-500">尺寸</span>
                    <span className="text-surface-300 tabular-nums">{sizeLabel || '—'}</span>
                  </div>
                  <div className="flex justify-between gap-3">
                    <span className="text-surface-500">格式</span>
                    <span className="text-surface-300">PNG</span>
                  </div>
                  <div className="flex justify-between gap-3">
                    <span className="text-surface-500">版式</span>
                    <span className="text-surface-300">竖版一图流</span>
                  </div>
                  <div className="flex justify-between gap-3">
                    <span className="text-surface-500">预览</span>
                    <span className="text-surface-300">长图可上下滚动</span>
                  </div>
                </div>
              </div>

              {error && (
                <div className="flex items-start gap-2 rounded-lg border border-red-500/25 bg-red-500/10 px-3 py-2 text-[11px] text-red-300">
                  <AlertCircle className="mt-0.5 w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                  <span>{error}</span>
                </div>
              )}
              {saveMessage && (
                <div className={`flex items-start gap-2 rounded-lg border px-3 py-2 text-[11px]
                  ${saveMessage.type === 'success'
                    ? 'border-emerald-500/25 bg-emerald-500/10 text-emerald-300'
                    : saveMessage.type === 'error'
                      ? 'border-red-500/25 bg-red-500/10 text-red-300'
                      : 'border-white/10 bg-white/5 text-surface-400'}`}>
                  {saveMessage.type === 'success'
                    ? <CheckCircle2 className="mt-0.5 w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                    : <AlertCircle className="mt-0.5 w-3.5 h-3.5 shrink-0" aria-hidden="true" />}
                  <span className="break-all">{saveMessage.text}</span>
                </div>
              )}

              <p className="text-[10px] leading-relaxed text-surface-600">
                分享图只在本地生成，不会上传。保存时可选择任意位置。
              </p>
            </div>

            <div className="border-t border-white/10 px-4 py-3">
              <button
                type="button"
                onClick={handleSave}
                disabled={!preview || saving || loading}
                className="flex w-full items-center justify-center gap-2 rounded-lg bg-primary-600 px-3 py-2.5 text-xs font-medium text-white
                  transition-colors hover:bg-primary-500 disabled:cursor-not-allowed disabled:opacity-40"
              >
                {saving ? <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" /> : <ImageDown className="w-4 h-4" aria-hidden="true" />}
                {saving ? '正在保存…' : '保存图片'}
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>,
    document.body,
  )
}
