// ═════════════════════════════════════════════════════════════════
// GallerySizeDefaults.jsx — 开发者工具栏：画廊卡片大小「默认值」面板
//
// 这里改的是**基准库**（settings 表 key = gallery_card_size）里那份默认最小格宽，
// 也就是七个画廊「标准」档位下的卡片大小 —— 它随基准库导出/分享，别人拿到同一份
// 基准库看到的就是同一套排版。用户在界面上拖的滑块（GallerySizeControl）只改本机
// 缩放倍数，乘在这份默认值上，不会反写基准库。
//
// 面板不即时生效：改完点「保存到基准库」才落盘并让在挂的画廊跟着变，
// 免得拖滑块的过程中反复写库（每次写都是一次 SQLite 导出 + 落盘）。
// ═════════════════════════════════════════════════════════════════
import { useEffect, useRef, useState } from 'react'
import { Database, LayoutGrid, Loader2, RotateCcw, Save, X } from 'lucide-react'
import useOverlay from '../hooks/useOverlay'
import { useDb } from '../context/DbContext'
import {
  BUILTIN_GALLERY_SIZES, GALLERY_SECTIONS, GALLERY_SECTION_LABELS,
  SIZE_MAX, SIZE_MIN, clampSize, formatScale, normalizeSizes, readScales,
} from '../utils/gallerySize.mjs'

export default function GallerySizeDefaultsModal({ isOpen, onClose }) {
  const ov = useOverlay({ open: isOpen, onClose, label: '画廊卡片大小默认值' })
  const { gallerySizeDefaults, gallerySizeStored, saveGallerySizeDefaults } = useDb()
  const [draft, setDraft] = useState(() => normalizeSizes(gallerySizeDefaults))
  const [saving, setSaving] = useState(false)
  const [message, setMessage] = useState(null)
  // 本机各板块的缩放倍数（只读展示：默认值改了以后，用户那档缩放依然乘在上面）
  const [scales, setScales] = useState(() => readScales())

  // 每次打开都从当前基准库值重新起草（上次未保存的改动不该跨次累积）。
  // ⚠️ 依赖里刻意只有 isOpen：保存成功后 gallerySizeDefaults 会变，
  // 若把它写进依赖，这次同步会顺手把「已保存到基准库」的成功提示擦掉 ——
  // 用户点了保存却看不到任何反馈。默认值用 ref 取最新的那份即可。
  const latestDefaults = useRef(gallerySizeDefaults)
  latestDefaults.current = gallerySizeDefaults
  useEffect(() => {
    if (!isOpen) return
    setDraft(normalizeSizes(latestDefaults.current))
    setScales(readScales())
    setMessage(null)
  }, [isOpen])

  if (!isOpen) return null

  const saved = normalizeSizes(gallerySizeDefaults)
  // 基准库里还没有这一行时也算「可保存」：把内置默认固化进去
  const dirty = !gallerySizeStored || GALLERY_SECTIONS.some(s => draft[s] !== saved[s])

  function setOne(section, value) {
    setDraft(prev => ({ ...prev, [section]: clampSize(value) }))
    setMessage(null)
  }

  async function handleSave() {
    setSaving(true)
    setMessage(null)
    const res = await saveGallerySizeDefaults(draft)
    setSaving(false)
    if (res?.success) {
      setMessage({ type: 'success', text: '已保存到基准库 settings.gallery_card_size' })
    } else {
      setMessage({ type: 'error', text: res?.error || '保存失败' })
    }
  }

  return (
    <div
      data-overlay
      data-gallery-size-defaults=""
      ref={ov.overlayRef}
      {...ov.overlayProps}
      className="fixed inset-0 z-[70] flex items-end justify-center bg-black/60"
      onClick={onClose}
    >
      <div
        className="w-full max-w-lg max-h-[70vh] bg-surface-900 border border-surface-700 rounded-t-2xl shadow-2xl flex flex-col overflow-hidden"
        onClick={e => e.stopPropagation()}
      >
        {/* 头部 */}
        <div className="flex items-center justify-between px-5 py-3 border-b border-surface-700">
          <div className="flex items-center gap-2">
            <LayoutGrid className="w-4 h-4 text-primary-400" />
            <h3 className="text-sm font-semibold">画廊卡片大小 · 默认值</h3>
          </div>
          <button
            onClick={onClose}
            aria-label="关闭"
            className="p-1 rounded text-surface-400 hover:text-surface-200 hover:bg-surface-700"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* 正文 */}
        <div className="flex-1 overflow-y-auto px-5 py-4 space-y-3">
          <p className="text-xs text-surface-500 leading-relaxed">
            每个板块一个「最小格宽」（px）：卡片是流式铺满格子的，这个值决定一屏能放几列。
            默认值存在基准库（<span className="font-mono text-surface-400">settings.gallery_card_size</span>），
            随基准库导出/分享；界面上的滑块只改本机缩放倍数，乘在这个默认值上。
          </p>

          {GALLERY_SECTIONS.map(section => {
            const builtin = BUILTIN_GALLERY_SIZES[section]
            const value = draft[section]
            const scale = scales[section]
            return (
              <div key={section}>
                <div className="flex items-center gap-2 mb-1">
                  <span className="text-[11px] text-surface-300 w-12 shrink-0">{GALLERY_SECTION_LABELS[section]}</span>
                  <input
                    type="range"
                    data-gallery-size-default={section}
                    min={SIZE_MIN}
                    max={SIZE_MAX}
                    step={2}
                    value={value}
                    onChange={e => setOne(section, e.target.value)}
                    aria-label={`${GALLERY_SECTION_LABELS[section]}卡片最小格宽`}
                    className="flex-1 h-1.5 accent-primary-500 cursor-pointer"
                  />
                  <input
                    type="number"
                    min={SIZE_MIN}
                    max={SIZE_MAX}
                    value={value}
                    onChange={e => setOne(section, e.target.value === '' ? builtin : Number(e.target.value))}
                    aria-label={`${GALLERY_SECTION_LABELS[section]}卡片最小格宽（数值）`}
                    className="w-16 px-2 py-0.5 rounded bg-surface-800 border border-surface-600 text-xs text-right font-mono
                               focus:border-primary-500 outline-none"
                  />
                  <span className="text-[10px] text-surface-500 w-4 shrink-0">px</span>
                  {value !== builtin && (
                    <button
                      onClick={() => setOne(section, builtin)}
                      title={`恢复内置默认 ${builtin}px`}
                      className="p-1 rounded text-surface-500 hover:text-surface-200 hover:bg-surface-700"
                    >
                      <RotateCcw className="w-3 h-3" />
                    </button>
                  )}
                </div>
                <p className="text-[10px] text-surface-600 pl-14">
                  内置默认 {builtin}px
                  {scale ? ` · 本机缩放 ${formatScale(scale)} → 实际 ${clampSize(value * scale)}px` : ' · 本机未缩放'}
                </p>
              </div>
            )
          })}

          {message && (
            <div className={`px-3 py-2 rounded-lg text-xs border ${
              message.type === 'success'
                ? 'bg-green-500/10 text-green-400 border-green-500/20'
                : 'bg-red-500/10 text-red-400 border-red-500/20'
            }`}>
              {message.text}
            </div>
          )}
        </div>

        {/* 底部操作 */}
        <div className="px-5 py-3 border-t border-surface-700 flex items-center justify-between gap-2">
          <button
            onClick={() => { setDraft(normalizeSizes(null)); setMessage(null) }}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs bg-surface-700 hover:bg-surface-600 text-surface-300"
          >
            <RotateCcw className="w-3 h-3" />
            全部恢复内置
          </button>
          <div className="flex items-center gap-2">
            <span className="text-[10px] text-surface-500 flex items-center gap-1">
              <Database className="w-3 h-3" />
              {gallerySizeStored ? '写入当前基准库' : '基准库中尚无此项，保存即固化当前值'}
            </span>
            <button
              onClick={handleSave}
              disabled={saving || !dirty}
              className="flex items-center gap-1.5 px-4 py-1.5 rounded-lg text-xs bg-primary-600 hover:bg-primary-500
                         disabled:opacity-50 text-white"
            >
              {saving ? <Loader2 className="w-3 h-3 animate-spin" /> : <Save className="w-3 h-3" />}
              {dirty ? '保存到基准库' : '已是最新'}
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}
