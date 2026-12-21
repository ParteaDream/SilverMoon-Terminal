// ═════════════════════════════════════════════════════════════════
// useSplitDetail.js — 「左侧列表 + 右侧详情栏」布局的状态中枢
//
// 一个 hook 负责四件事，7 个板块（武器/圣遗物/背包/食物/书籍/数据/站点）
// 共用同一套行为，避免各写一份而慢慢跑偏：
//
//   1. 选中项   —— 进入板块默认打开第一个条目的详情；路由带 id（深链）时以路由为准，
//                  并强制展开详情栏（全局搜索内容命中需要在详情栏里定位正文）；
//                  当前条目被删掉（或筛选掉）时自动回退到可见的第一条；
//                  从别处"上一步"回来时回到上次看的那条（侧栏进入则会清掉这份记忆）
//   2. 展开收起 —— 详情栏可手动收起/展开，选择结果按板块记在 localStorage
//   3. 宽度     —— 宽度解算交给 utils/splitLayout.mjs（自动比例 + 列表保底），
//                  拖拽后转为手动宽度，同样过一遍 clamp，窗口变化不会失衡
//   4. 容器过窄 —— 放不下并排两栏时自动退化为覆盖式（overlay），不再硬挤列表
// ═════════════════════════════════════════════════════════════════
import { useCallback, useEffect, useRef, useState } from 'react'
import useElementWidth, { measureContentWidth } from './useElementWidth'
import { resolveSplitLayout, clampDetailWidth } from '../utils/splitLayout.mjs'
import { revealItem } from '../utils/scrollMemory.mjs'

/** 拖拽/方向键单步调整量（px） */
export const RESIZE_STEP = 24

const widthKey = (k) => `split_detail_width:${k}`
const collapsedKey = (k) => `split_detail_collapsed:${k}`
const activeKey = (k) => `split_detail_active:${k}`

/** 侧栏切换板块时清掉"上次看的是哪条"，让下次进入回到第一个条目 */
export const SPLIT_DETAIL_ACTIVE_PREFIX = 'split_detail_active:'
export function clearSplitDetailMemory() {
  try {
    const keys = []
    for (let i = 0; i < sessionStorage.length; i++) {
      const k = sessionStorage.key(i)
      if (k && k.startsWith(SPLIT_DETAIL_ACTIVE_PREFIX)) keys.push(k)
    }
    keys.forEach(k => sessionStorage.removeItem(k))
  } catch (_) {}
}

function readNumber(storage, key) {
  try {
    const v = Number(storage.getItem(key))
    return Number.isFinite(v) && v > 0 ? v : 0
  } catch (_) { return 0 }
}
function readFlag(storage, key) {
  try { return storage.getItem(key) === '1' } catch (_) { return false }
}
/** 读三态布尔：没存过返回 null（用于区分"默认收起"和"用户收起了"） */
function readFlagOrNull(storage, key) {
  try {
    const v = storage.getItem(key)
    return v == null ? null : v === '1'
  } catch (_) { return null }
}
function readActive(storageKey) {
  try { return sessionStorage.getItem(activeKey(storageKey)) } catch (_) { return null }
}
function writeValue(storage, key, value) {
  try { storage.setItem(key, String(value)) } catch (_) {}
}

/** 把路由/查询参数里的 id 对齐到列表里真实存在的那个（类型可能不同：'12' vs 12） */
function matchId(list, raw) {
  if (raw == null || raw === '') return null
  if (list.includes(raw)) return raw
  const n = Number(raw)
  if (Number.isFinite(n) && list.includes(n)) return n
  const s = String(raw)
  if (list.includes(s)) return s
  return null
}

/**
 * @param {object} opts
 * @param {string} opts.storageKey  持久化命名空间（板块名，如 'weapons'）
 * @param {Array}  opts.items       当前可见条目（顺序即列表顺序，用于默认选中）
 * @param {(item:any)=>any} [opts.getId] 取 id
 * @param {any}    [opts.initialId] 路由/查询参数指定的条目 id
 * @param {boolean} [opts.enabled]  数据是否已就绪（未就绪不做默认选中）
 * @param {{current: HTMLElement|null}} [opts.listRef] 外部自带的列表滚动容器 ref。
 *   页面若另有滚动记忆（useScrollMemory 的 scrollerRef）需要提前拿到同一个 ref，
 *   就由页面建好传进来；不传则 hook 自己建一个。
 * @param {boolean} [opts.defaultCollapsed] 首次进入时是否收起（用户手动改过就以用户的为准）。
 *   幽境危战用它做到"详情栏默认隐藏"，展开后与其它板块完全一致。
 */
export default function useSplitDetail({
  storageKey,
  items,
  getId = (item) => item?.id,
  initialId = null,
  enabled = true,
  listRef: externalListRef = null,
  defaultCollapsed = false,
}) {
  const [containerRef, containerWidth] = useElementWidth()
  const ownListRef = useRef(null)
  const listRef = externalListRef || ownListRef

  const [manual, setManual] = useState(() => readNumber(localStorage, widthKey(storageKey)))
  const [collapsed, setCollapsed] = useState(() => {
    const saved = readFlagOrNull(localStorage, collapsedKey(storageKey))
    return saved == null ? !!defaultCollapsed : saved
  })
  const [activeId, setActiveId] = useState(null)
  const [dragging, setDragging] = useState(false)

  // ── 选中项 ──
  // idsRef 每次渲染同步刷新，这样下面的校验 effect 不必依赖 items 的数组引用
  // （列表页的 processed 多来自 useMemo，引用不稳定，进依赖会每帧重跑）
  const idsRef = useRef([])
  idsRef.current = (items || []).map(getId).filter(v => v != null)
  const initialAppliedRef = useRef(undefined)
  // 路由条目刚写入 activeId 时，state 可能还没落到下一次渲染；
  // 这期间绝不能让下面的“默认选中”分支用第一条覆盖它。
  const routePendingRef = useRef(null)

  useEffect(() => {
    if (!enabled) return
    const list = idsRef.current

    // 路由上的 id 已清空（回到纯列表页）时，不要再用上一次深链的等待状态挡住默认选中。
    if (initialId == null || initialId === '') routePendingRef.current = null

    // 路由带了 id（/weapons/12 或 ?detail=12）：数据到位后套用一次
    const pending = initialId != null && initialId !== '' && initialAppliedRef.current !== initialId
    if (pending) {
      // 列表还没有任何条目时不能消费掉这个 id —— 数据是异步来的，首帧必为空，
      // 这时候消费掉就再也匹配不上，深链会静默退化成"第一条"。
      if (list.length === 0) return
      initialAppliedRef.current = initialId
      const matched = matchId(list, initialId)
      if (matched != null) {
        routePendingRef.current = matched
        setActiveId(matched)
        // 深链（全局搜索内容命中 / 外部跳转 / 上一步）必须真的把详情栏打开：
        // 用户可以手动收起详情栏，选择结果记在 localStorage 里；只 setActiveId
        // 不展开的话，详情栏仍是收起的，正文定位层找不到 [data-detail-id]，
        // 高亮和取景框就都不会出现。
        setCollapsed(false)
        // 深链常常来自角色/武器详情里的素材、全局搜索或外部链接：详情栏虽然切到了
        // 目标条目，但列表仍停在原位（甚至是顶部），用户不知道右侧这条在列表哪里。
        // 这里把目标卡片滚到视口中间。revealItem 自带重试，能等到懒渲染的行出现。
        revealItem(listRef.current, matched)
        return
      }
      // 条目不存在（已删除 / 链接失效）→ 落到默认分支
    }

    // 路由条目已经匹配、但 activeId 还没完成渲染落位：先等它，不能被默认选中抢走。
    if (routePendingRef.current != null) {
      if (activeId === routePendingRef.current) {
        routePendingRef.current = null
      } else if (activeId == null) {
        return
      } else {
        // 用户已经主动选了别的条目，尊重用户选择
        routePendingRef.current = null
      }
    }

    if (activeId != null && list.includes(activeId)) return

    // 回到这个板块时优先回到上次看的条目（上一步 / 跨板块跳转回来）；
    // 从侧栏点进来时这份记忆已被清掉，因此永远是第一个条目。
    const remembered = matchId(list, readActive(storageKey))
    const next = remembered != null ? remembered : (list.length ? list[0] : null)
    if (next !== activeId) setActiveId(next)
  })

  // 记住选中项：跨板块跳转再返回（上一步）时能回到原条目。
  // 侧栏切换板块会先清掉这份记忆，所以"从侧栏打开"永远是第一个条目。
  useEffect(() => {
    if (activeId == null) return
    writeValue(sessionStorage, activeKey(storageKey), activeId)
  }, [storageKey, activeId])

  // ── 宽度 ──
  // manual 存的是"用户想要的宽度"，layout.width 是"当前容器下能给到的宽度"。
  // 两者刻意不写回同步：窗口缩小只是暂时压窄，放大后能回到用户选的宽度，
  // 而不是把 700px 永久改写成缩小瞬间的 440px。
  const layout = resolveSplitLayout({ container: containerWidth, manual })

  useEffect(() => { writeValue(localStorage, widthKey(storageKey), manual) }, [storageKey, manual])
  useEffect(() => { writeValue(localStorage, collapsedKey(storageKey), collapsed ? 1 : 0) }, [storageKey, collapsed])

  const setWidth = useCallback((next) => {
    const container = containerRef.current
    // 与 useElementWidth 同口径（内容盒），否则拖到上限时会有半个 padding 的偏差
    const cw = container ? measureContentWidth(container) : containerWidth
    setManual(clampDetailWidth(next, { container: cw }))
  }, [containerRef, containerWidth])

  /** 恢复自动宽度（双击分隔条 / 回车） */
  const resetWidth = useCallback(() => { setManual(0) }, [])

  const startResize = useCallback((e) => {
    if (e && e.button != null && e.button !== 0) return
    const container = containerRef.current
    if (!container) return
    if (e) e.preventDefault()
    const rect = container.getBoundingClientRect()
    const cw = measureContentWidth(container)
    setDragging(true)

    const onMove = (ev) => {
      // 详情栏贴右边：指针到容器右缘的距离就是详情栏宽度
      setManual(clampDetailWidth(rect.right - ev.clientX, { container: cw }))
    }
    const stop = () => {
      setDragging(false)
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', stop)
      window.removeEventListener('pointercancel', stop)
      document.body.style.removeProperty('cursor')
      document.body.style.removeProperty('user-select')
    }
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', stop)
    window.addEventListener('pointercancel', stop)
    // 拖拽期间全局改光标并禁选中，否则指针移出分隔条后会选中正文文字
    document.body.style.cursor = 'col-resize'
    document.body.style.userSelect = 'none'
  }, [containerRef])

  const toggleCollapsed = useCallback(() => setCollapsed(prev => !prev), [])
  const expand = useCallback(() => setCollapsed(false), [])
  const collapse = useCallback(() => setCollapsed(true), [])

  /**
   * 打开某一条目的详情（并确保详情栏是展开的）。
   * 侧栏默认收起时，光 setActiveId 是看不到东西的 —— 调用方一律用这个。
   */
  const openDetail = useCallback((id) => {
    setActiveId(id)
    setCollapsed(false)
  }, [])

  const open = enabled && !collapsed && activeId != null

  // 广播"当前详情条目"：点列表不再改 URL，开发者工具栏的"爬取当前条目"靠这个
  // 才知道现在看的是哪一条（收起详情栏时广播 null，等同于"没有当前条目"）。
  useEffect(() => {
    window.dispatchEvent(new CustomEvent('split-detail-active', {
      detail: { module: storageKey, id: open ? activeId : null },
    }))
  }, [storageKey, open, activeId])

  return {
    containerRef,
    listRef,
    activeId,
    setActiveId,
    // 宽度
    width: layout.width,
    maxWidth: layout.maxWidth,
    overlay: layout.overlay,
    auto: layout.auto,
    dragging,
    startResize,
    setWidth,
    resetWidth,
    // 展开收起
    collapsed,
    open,
    collapse,
    expand,
    toggleCollapsed,
    openDetail,
  }
}
