// ═════════════════════════════════════════════════════════════════
// useGallerySize.js — 画廊卡片大小的读侧（默认值来自基准库 + 本机缩放）
//
// 页面用法（7 个画廊板块都一样）：
//
//   const gallery = useGallerySize('weapons', {
//     min: 150, gap: 8, max: 10, minCols: 2,   // 该板块原有的网格参数
//     wheelRef: split.listRef,                 // 列表滚动容器：Ctrl+滚轮在它上面生效
//     imageBase: 300,                          // 卡片图片原本的解码尺寸提示
//   })
//   const cols = useListColumns({ ref: split.listRef, opts: gallery.opts })
//   ...
//   <GallerySizeControl {...gallery} />
//   <div style={{ gridTemplateColumns: gridCols(cols, gallery.opts, LIST_COLS_VAR),
//                 '--gallery-card-h': gallery.cardHeight + 'px' }}>
//
// 三件事在这里合流：
//   ① 基准库里的默认最小格宽（DbContext.gallerySizeDefaults，见 utils/gallerySize.mjs 顶部说明）
//   ② 本机缩放（localStorage）——用户拖滑块 / Ctrl+滚轮改的就是它
//   ③ 两者相乘后的网格参数（opts）与卡片尺寸提示（cardHeight / imgWidth）
//
// ⚠️ opts 必须是稳定引用：调用方会把它同时交给 useListColumns 与 gridCols，
//    每次渲染新建对象会让 memo 化的卡片白白重渲染。所以这里用 useMemo 锁住。
// ═════════════════════════════════════════════════════════════════
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useDb } from '../context/DbContext'
import {
  BUILTIN_GALLERY_SIZES, WHEEL_STEP,
  clampScale, effectiveCardHeight, effectiveMin, imageHint,
  readScale, scaleGridOpts, writeScale,
} from '../utils/gallerySize.mjs'

/**
 * Ctrl（macOS 上 ⌘）+ 滚轮 —— 把滚轮事件绑到指定元素上缩放
 *
 * ref 指向的节点是「晚一帧才挂上」的（SplitDetail 的左列在首屏渲染时可能还没有），
 * 所以这里沿用 useElementWidth 的做法：effect 不写依赖数组，每次渲染都核对
 * 「被绑的节点是否换了」，换了就解绑重绑；组件卸载时统一解绑。
 * 用 passive:false 才能 preventDefault —— 否则 Ctrl+滚轮会连带缩放整个界面。
 */
export function useGalleryWheel(ref, onZoom, enabled = true) {
  const zoomRef = useRef(onZoom)
  zoomRef.current = onZoom

  const boundRef = useRef(null)
  const unbind = useCallback(() => {
    const bound = boundRef.current
    if (!bound) return
    bound.el.removeEventListener('wheel', bound.handler)
    boundRef.current = null
  }, [])

  useLayoutEffect(() => {
    const el = enabled && ref ? ref.current : null
    if (boundRef.current && boundRef.current.el === el) return
    unbind()
    if (!el) return
    const handler = (e) => {
      if (!(e.ctrlKey || e.metaKey) || !e.deltaY) return
      // 只吃「缩放」这一种意图：纵向滚动照旧交给容器
      e.preventDefault()
      zoomRef.current(e.deltaY < 0 ? 1 : -1)
    }
    el.addEventListener('wheel', handler, { passive: false })
    boundRef.current = { el, handler }
  })

  useEffect(() => unbind, [unbind])
}

/**
 * @param {string} section 板块名（'weapons' / 'materials' / …，与 storageKey 同名）
 * @param {object} opts
 * @param {number} opts.min      该板块的默认最小格宽（基准库没写时的兜底值）
 * @param {number} [opts.gap]    网格间距（px，与容器上的 gap-* 类保持一致）
 * @param {number} [opts.max]    列数上限
 * @param {number} [opts.minCols] 列数下限
 * @param {{current: HTMLElement|null}} [opts.wheelRef] Ctrl+滚轮绑定的元素
 * @param {number} [opts.imageBase] 卡片图片的解码尺寸提示基准值
 * @param {boolean} [opts.wheel] 是否绑定 Ctrl+滚轮（默认绑定）
 */
export default function useGallerySize(section, {
  min, gap = 8, max = 10, minCols = 2, wheelRef = null, imageBase = 256, wheel = true,
} = {}) {
  const { gallerySizeDefaults } = useDb()
  const base = Number(gallerySizeDefaults?.[section]) > 0
    ? Number(gallerySizeDefaults[section])
    : (Number(min) > 0 ? Number(min) : BUILTIN_GALLERY_SIZES[section] || 150)

  // 首帧就按本机记录渲染：否则打开板块会先按 100% 画一遍再跳一下
  const [scale, setScaleState] = useState(() => readScale(section))

  const setScale = useCallback((next) => {
    setScaleState(prev => {
      const v = clampScale(typeof next === 'function' ? next(prev) : next)
      if (v !== prev) writeScale(section, v)
      return v
    })
  }, [section])

  /** Ctrl+滚轮一格：dir = +1 放大 / -1 缩小 */
  const zoomBy = useCallback((dir) => {
    setScale(prev => clampScale(Math.round((prev + dir * WHEEL_STEP) * 100) / 100))
  }, [setScale])

  const reset = useCallback(() => setScale(1), [setScale])

  useGalleryWheel(wheelRef, zoomBy, wheel)

  const opts = useMemo(
    () => scaleGridOpts({ min: base, gap, max, minCols }, scale),
    [base, gap, max, minCols, scale],
  )

  return {
    section,
    /** 基准库里的默认最小格宽（px）——面板上「默认 150px」那一行用它 */
    base,
    scale,
    /** 实际最小格宽（px）= base × scale */
    min: effectiveMin(base, scale),
    /** 缩放过后的网格参数，交给 useListColumns / gridCols */
    opts,
    /** 未缩放的网格参数（同页另有不做缩放的密集视图时用，如武器的「装备」视图） */
    baseOpts: useMemo(() => ({ min: base, gap, max, minCols }), [base, gap, max, minCols]),
    /** 卡片占位高度（px）——写进 --gallery-card-h，供 content-visibility 用 */
    cardHeight: effectiveCardHeight(section, scale),
    /** 图片解码尺寸提示——放大后不至于糊，缩小方向不动（省一次重新解码） */
    imgWidth: imageHint(imageBase, scale),
    isDefault: Math.abs(scale - 1) < 1e-6,
    setScale,
    zoomBy,
    reset,
  }
}
