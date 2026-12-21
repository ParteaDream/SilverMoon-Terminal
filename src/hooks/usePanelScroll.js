// ═════════════════════════════════════════════════════════════════
// usePanelScroll.js — 详情栏自身的滚动位置记忆
//
// 为什么不复用 PageMemoryContext：那一套是围着 <main> 写的（getScroller 直接
// querySelector('main')），而详情栏现在是页内独立的滚动容器，两栏并存时
// "谁的位置"必须分开记。
//
// 记法：key = `${板块}:${条目 id}`，位置存内存 Map（会话内有效，刷新即失效）。
// 详情正文往往很长（武器/圣遗物详情都是几千像素），来回切条目时不回到原处
// 会非常难用；条目之间互不影响，切到没看过的条目则从顶部开始。
// ═════════════════════════════════════════════════════════════════
import { useEffect, useLayoutEffect, useRef } from 'react'

/** 位置表容量上限：超了丢最早的一条，避免长会话里无限增长 */
const MAX_ENTRIES = 400

/** key → scrollTop */
const positions = new Map()

function remember(key, top) {
  if (!key) return
  if (positions.has(key)) positions.delete(key)   // 重新插入以刷新 LRU 顺序
  positions.set(key, top)
  while (positions.size > MAX_ENTRIES) {
    const oldest = positions.keys().next().value
    positions.delete(oldest)
  }
}

/**
 * @param {string} key  当前条目的记忆键（`${板块}:${id}`）
 * @param {{current: HTMLElement|null}} ref 详情栏滚动容器
 * @param {boolean} [active] 详情栏是否处于打开状态
 */
export default function usePanelScroll(key, ref, active = true) {
  const keyRef = useRef(key)
  const posRef = useRef(0)
  // 内容替换到布局生效之间的间隙里可能派发 scroll（scrollTop 被夹小），
  // 这段时间的读数属于"新条目"，不能记到旧条目头上
  const switchingRef = useRef(false)
  // 恢复后用户是否自己滚过（滚过就不再补校正，绝不和用户抢）
  const userScrolledRef = useRef(false)
  if (keyRef.current !== key) switchingRef.current = true

  // 滚动时只更新内存，切条目/收起时再归位
  useEffect(() => {
    const el = ref.current
    if (!el || !active) return undefined
    const onScroll = () => {
      posRef.current = el.scrollTop
      if (switchingRef.current) return
      userScrolledRef.current = true
      remember(keyRef.current, el.scrollTop)
    }
    el.addEventListener('scroll', onScroll, { passive: true })
    return () => {
      el.removeEventListener('scroll', onScroll)
      // 收起/卸载前把最后一次位置留下
      if (!switchingRef.current) remember(keyRef.current, posRef.current)
    }
  }, [ref, active])

  /** 把位置落到元素上；内容高度不够时会被夹小，返回是否真的到位 */
  const apply = (el, target) => {
    el.scrollTop = target
    posRef.current = el.scrollTop
    return Math.abs(el.scrollTop - target) < 2
  }

  // 切条目：恢复该条目上次的位置（没看过则回顶部）
  useLayoutEffect(() => {
    if (keyRef.current === key) return undefined
    keyRef.current = key
    switchingRef.current = false
    userScrolledRef.current = false
    const el = ref.current
    if (!el) return undefined
    const target = positions.get(key) || 0
    if (target <= 0) { el.scrollTop = 0; posRef.current = 0; return undefined }
    if (apply(el, target)) return undefined

    // 正文里的图片是异步读出来的，刚切换时 scrollHeight 可能还不够高，
    // 位置被夹住 → 下一帧高度长出来后再对一次（用户已经自己滚过就不动）
    const raf = requestAnimationFrame(() => {
      if (switchingRef.current || userScrolledRef.current) return
      apply(el, target)
    })
    return () => cancelAnimationFrame(raf)
  }, [key, ref])

  // 详情栏从收起变回展开时也回到该条目的位置
  useLayoutEffect(() => {
    if (!active) return
    const el = ref.current
    if (!el) return
    const target = positions.get(keyRef.current) || 0
    if (Math.abs(el.scrollTop - target) < 2) return
    userScrolledRef.current = false
    apply(el, target)
  }, [active, ref])
}
