// ═════════════════════════════════════════════════════════════════
// ShenquBoard.jsx — 排行板（纵向 / 横向两式）
//
// 五档直接紧贴在一起、不画分界线；两个档位共用的那条边就是「夹缝」。
// 夹缝物品不再缩小：它们用与档位内相同的卡片尺寸，骑在两档共用的边上；
// 相邻档位通过增加 padding 把高度（纵向）/ 宽度（横向）让出来。
// 夹缝层本身是绝对定位的，不单独占一行/一列。
// ═════════════════════════════════════════════════════════════════
import { useCallback, useLayoutEffect, useRef, useState } from 'react'
import useRovingFocus from '../../hooks/useRovingFocus'
import {
  TIERS, GAPS, GAP_BY_ID, appearanceLabel,
} from '../../utils/shenqu.mjs'
import { ItemVisual, TIER_STYLES, rarityBorder } from './ShenquShared'

const TIER_W = 168
const H_GAP_TOP = 48

export default function ShenquBoard({
  data, catalog, dropTarget, onDragOverContainer, onDropContainer,
  onDragLeaveContainer, onDragStartItem, onDragEndItem, onOpenMenu,
  draggingKey,
}) {
  const layout = data.layout === 'horizontal' ? 'horizontal' : 'vertical'
  const [gapSizes, setGapSizes] = useState({})
  const dragActive = !!draggingKey
  const sizes = gapSizes[layout] || {}

  // 尺寸按版式分开存：纵横切换时不会拿旧布局的宽高去撑新布局
  const onMeasureGap = useCallback((id, size) => {
    setGapSizes(prev => {
      const forLayout = prev[layout] || {}
      const old = forLayout[id]
      if (old && old.width === size.width && old.height === size.height) return prev
      return { ...prev, [layout]: { ...forLayout, [id]: size } }
    })
  }, [layout])

  const common = {
    catalog,
    appearance: data.appearance,
    weaponImageMode: data.weaponImageMode,
    dropTarget,
    onDragOverContainer,
    onDropContainer,
    onDragLeaveContainer,
    onDragStartItem,
    onDragEndItem,
    onOpenMenu,
    draggingKey,
    dragActive,
    onMeasureGap,
  }

  if (layout === 'vertical') {
    return (
      <div className="p-3">
        <div className="rounded-xl overflow-hidden border border-white/10">
          {TIERS.map((tier, index) => {
            const gapAbove = GAPS[index - 1] || null
            const gapBelow = GAPS[index] || null
            const above = gapAbove ? sizes[gapAbove.id] : null
            const below = gapBelow ? sizes[gapBelow.id] : null
            const padTop = above ? above.height / 2 + 8 : 0
            const padBottom = below ? below.height / 2 + 8 : 0
            const color = tier.color
            return (
              <div
                key={tier.id}
                className="relative"
                style={{
                  paddingTop: padTop,
                  paddingBottom: padBottom,
                  backgroundImage: `linear-gradient(135deg, ${hexA(color, 0.14)}, ${hexA(color, 0.06)})`,
                }}
              >
                {gapAbove && (
                  <GapOverlay
                    id={gapAbove.id}
                    layout="vertical"
                    items={data.board?.[gapAbove.id] || []}
                    {...common}
                  />
                )}
                <TierVertical
                  id={tier.id}
                  tier={tier}
                  items={data.board?.[tier.id] || []}
                  {...common}
                />
              </div>
            )
          })}
        </div>
      </div>
    )
  }

  const minHeight = Math.max(0, ...GAPS.map(g => {
    const size = sizes[g.id]
    return size && size.height ? H_GAP_TOP + size.height + 12 : 0
  }))

  return (
    <div className="p-3 min-w-max">
      <div className="rounded-xl overflow-hidden border border-white/10 flex items-stretch" style={{ minHeight }}>
        {TIERS.map((tier, index) => {
          const gapAbove = GAPS[index - 1] || null
          const gapBelow = GAPS[index] || null
          const above = gapAbove ? sizes[gapAbove.id] : null
          const below = gapBelow ? sizes[gapBelow.id] : null
          const padLeft = above && above.width ? above.width / 2 + 8 : 0
          const padRight = below && below.width ? below.width / 2 + 8 : 0
          const color = tier.color
          return (
            <div
              key={tier.id}
              className="relative flex flex-col shrink-0"
              style={{
                width: TIER_W + padLeft + padRight,
                backgroundImage: `linear-gradient(180deg, ${hexA(color, 0.14)}, ${hexA(color, 0.05)})`,
              }}
            >
              {gapAbove && (
                <GapOverlay
                  id={gapAbove.id}
                  layout="horizontal"
                  items={data.board?.[gapAbove.id] || []}
                  {...common}
                />
              )}
              <TierHorizontal
                id={tier.id}
                tier={tier}
                items={data.board?.[tier.id] || []}
                padLeft={padLeft}
                padRight={padRight}
                {...common}
              />
            </div>
          )
        })}
      </div>
    </div>
  )
}

// ── 纵向档位 ────────────────────────────────────────────────────
function TierVertical({
  id, tier, items, catalog, appearance, weaponImageMode, dropTarget,
  onDragOverContainer, onDropContainer, onDragLeaveContainer,
  onDragStartItem, onDragEndItem, onOpenMenu, draggingKey,
}) {
  const style = TIER_STYLES[id] || TIER_STYLES.hang
  const validItems = (items || []).filter(key => catalog.byKey?.has(key))
  const dropActive = dropTarget?.container === id
  const dropIndex = dropActive ? Math.min(dropTarget.index, validItems.length) : -1

  const roving = useRovingFocus({
    count: validItems.length,
    onActivate: (index) => onOpenMenu(validItems[index], document.activeElement),
    onOpenMenu: (index) => onOpenMenu(validItems[index], document.activeElement),
  })

  const dropProps = {
    onDragOver: (e) => onDragOverContainer(e, id),
    onDrop: (e) => onDropContainer(e, id),
    onDragLeave: (e) => onDragLeaveContainer(e, id),
    'data-shenqu-container': id,
  }

  function renderItems() {
    return validItems.map((key, i) => {
      const item = catalog.byKey.get(key)
      if (!item) return null
      return (
        <BoardItemCard
          key={key}
          item={item}
          appearance={appearance?.[key]}
          weaponImageMode={weaponImageMode}
          itemProps={roving.itemProps(i)}
          dragging={draggingKey === key}
          onDragStart={onDragStartItem}
          onDragEnd={onDragEndItem}
          onOpenMenu={onOpenMenu}
        />
      )
    })
  }

  return (
    <>
      {/* 档位色条贯穿整行（含夹缝让出的 padding），两档色条在夹缝处相接 */}
      <div className={`absolute left-0 top-0 bottom-0 w-[88px] px-1 bg-gradient-to-br ${style.gradient} flex flex-col items-center justify-center gap-0.5`}>
        <span className="text-[13px] font-semibold text-white drop-shadow-sm">{tier.label}</span>
      </div>
      <div
        {...roving.containerProps}
        {...dropProps}
        data-drop-active={dropActive ? '1' : undefined}
        role="group"
        aria-label={`${tier.label}档`}
        className={`relative ml-[88px] min-w-0 min-h-[94px] p-2 flex flex-wrap gap-1.5 content-start transition-colors
          ${dropActive ? 'bg-primary-500/10 ring-2 ring-primary-400/40 ring-inset' : ''}`}
      >
        {renderItems()}
        {dropActive && validItems.length > 0 && <DropMarker index={dropIndex} count={validItems.length} axis="x" />}
        {validItems.length === 0 && dropIndex < 0 && (
          <div className="flex items-center text-[10px] text-surface-500 px-1">从可选区拖入物品</div>
        )}
      </div>
    </>
  )
}

// ── 横向档位 ────────────────────────────────────────────────────
function TierHorizontal({
  id, tier, items, catalog, appearance, weaponImageMode, dropTarget,
  onDragOverContainer, onDropContainer, onDragLeaveContainer,
  onDragStartItem, onDragEndItem, onOpenMenu, draggingKey,
  padLeft = 0, padRight = 0,
}) {
  const style = TIER_STYLES[id] || TIER_STYLES.hang
  const validItems = (items || []).filter(key => catalog.byKey?.has(key))
  const dropActive = dropTarget?.container === id
  const dropIndex = dropActive ? Math.min(dropTarget.index, validItems.length) : -1

  const roving = useRovingFocus({
    count: validItems.length,
    onActivate: (index) => onOpenMenu(validItems[index], document.activeElement),
    onOpenMenu: (index) => onOpenMenu(validItems[index], document.activeElement),
  })

  const dropProps = {
    onDragOver: (e) => onDragOverContainer(e, id),
    onDrop: (e) => onDropContainer(e, id),
    onDragLeave: (e) => onDragLeaveContainer(e, id),
    'data-shenqu-container': id,
  }

  function renderItems() {
    return validItems.map((key, i) => {
      const item = catalog.byKey.get(key)
      if (!item) return null
      return (
        <BoardItemCard
          key={key}
          item={item}
          appearance={appearance?.[key]}
          weaponImageMode={weaponImageMode}
          wide
          itemProps={roving.itemProps(i)}
          dragging={draggingKey === key}
          onDragStart={onDragStartItem}
          onDragEnd={onDragEndItem}
          onOpenMenu={onOpenMenu}
        />
      )
    })
  }

  return (
    <div className="flex flex-col flex-1 min-h-0">
      <div className={`h-9 shrink-0 px-2.5 bg-gradient-to-r ${style.gradient} flex items-center gap-1`}>
        <span className="text-xs font-semibold text-white drop-shadow-sm">{tier.label}</span>
      </div>
      <div
        {...roving.containerProps}
        {...dropProps}
        data-drop-active={dropActive ? '1' : undefined}
        role="group"
        aria-label={`${tier.label}档`}
        style={{ paddingLeft: padLeft + 6, paddingRight: padRight + 6 }}
        className={`relative flex-1 min-h-[96px] py-1.5 flex flex-col items-center gap-1.5 transition-colors
          ${dropActive ? 'bg-primary-500/10 ring-2 ring-primary-400/40 ring-inset' : ''}`}
      >
        {renderItems()}
        {dropActive && validItems.length > 0 && <DropMarker index={dropIndex} count={validItems.length} axis="y" />}
        {validItems.length === 0 && dropIndex < 0 && (
          <span className="text-[10px] text-surface-500 text-center leading-tight mt-2">拖入物品</span>
        )}
      </div>
    </div>
  )
}

// ── 夹缝层：绝对定位在共用边上，不占行/列 ─────────────────────
function GapOverlay({
  id, layout, items, catalog, appearance, weaponImageMode, dropTarget,
  onDragOverContainer, onDropContainer, onDragLeaveContainer,
  onDragStartItem, onDragEndItem, onOpenMenu, draggingKey, dragActive,
  onMeasureGap,
}) {
  const gap = GAP_BY_ID[id]
  const horizontal = layout === 'horizontal'
  const validItems = (items || []).filter(key => catalog.byKey?.has(key))
  const dropActive = dropTarget?.container === id
  const dropIndex = dropActive ? Math.min(dropTarget.index, validItems.length) : -1
  const innerRef = useRef(null)

  const roving = useRovingFocus({
    count: validItems.length,
    onActivate: (index) => onOpenMenu(validItems[index], document.activeElement),
    onOpenMenu: (index) => onOpenMenu(validItems[index], document.activeElement),
  })

  const dropProps = {
    onDragOver: (e) => onDragOverContainer(e, id),
    onDrop: (e) => onDropContainer(e, id),
    onDragLeave: (e) => onDragLeaveContainer(e, id),
    'data-shenqu-container': id,
  }

  useLayoutEffect(() => {
    const el = innerRef.current
    if (!el) return
    const report = () => {
      // 夹缝的让位尺寸只由真实物品决定：拖动经过 / 命中夹缝时不能再改变档位
      // padding，否则整块榜单会跟着鼠标一起抽动。
      const show = validItems.length > 0
      onMeasureGap(id, {
        width: show ? el.offsetWidth : 0,
        height: show ? el.offsetHeight : 0,
      })
    }
    report()
    let ro = null
    if (typeof ResizeObserver !== 'undefined') {
      ro = new ResizeObserver(report)
      ro.observe(el)
    }
    return () => { if (ro) ro.disconnect() }
  }, [id, onMeasureGap, layout, validItems.length])

  function renderItems() {
    return validItems.map((key, i) => {
      const item = catalog.byKey.get(key)
      if (!item) return null
      return (
        <BoardItemCard
          key={key}
          item={item}
          appearance={appearance?.[key]}
          weaponImageMode={weaponImageMode}
          wide={horizontal}
          itemProps={roving.itemProps(i)}
          dragging={draggingKey === key}
          onDragStart={onDragStartItem}
          onDragEnd={onDragEndItem}
          onOpenMenu={onOpenMenu}
        />
      )
    })
  }

  const showDropGuide = !validItems.length && dragActive

  // 拖拽命中区和松手判定区是同一个整行/整列带子：
  // 纵向版式是贯穿整行、以分界线为中线的一条横带；横向版式是贯穿整列的一条竖带。
  // 之前只有中间那一小块内容区，鼠标偏右时会先进入「大提示区」再掉进「小容器」，
  // 状态在「有目标 / 没目标」之间反复横跳。
  const bandClass = horizontal
    ? `absolute inset-y-0 left-0 z-30 w-12 -translate-x-1/2 ${dragActive ? 'pointer-events-auto' : 'pointer-events-none'}`
    : `absolute inset-x-0 top-0 z-30 h-12 -translate-y-1/2 ${dragActive ? 'pointer-events-auto' : 'pointer-events-none'}`

  const innerClass = horizontal
    ? `pointer-events-auto absolute left-1/2 top-[48px] z-10 flex -translate-x-1/2 flex-col items-center gap-1.5 ${
        validItems.length ? 'w-[150px]' : 'w-[30px]'
      }`
    : 'pointer-events-auto absolute left-[96px] right-2 top-1/2 z-10 flex -translate-y-1/2 flex-wrap items-center justify-start gap-1.5'

  const guideClass = horizontal
    ? 'pointer-events-none absolute left-1/2 top-[48px] z-20 h-[82px] w-[30px] -translate-x-1/2 rounded-lg border-2 border-dashed py-2 text-center text-[8px] leading-tight'
    : 'pointer-events-none absolute left-[96px] top-1/2 z-20 -translate-y-1/2 whitespace-nowrap rounded-full border-2 border-dashed px-3 py-1 text-[9px] leading-tight'

  return (
    <div
      className={horizontal
        ? 'absolute inset-y-0 left-0 z-30 pointer-events-none'
        : 'absolute inset-x-0 top-0 z-30 pointer-events-none'}
    >
      <div
        {...roving.containerProps}
        {...dropProps}
        data-drop-active={dropActive ? '1' : undefined}
        role="group"
        aria-label={gap.label}
        className={bandClass}
      >
        {/* 整行/整列的命中提示：只给底色，不占布局 */}
        <div
          className={`pointer-events-none absolute inset-0 transition-colors ${
            dropActive
              ? 'bg-primary-500/12 ring-2 ring-primary-400/45 ring-inset'
              : dragActive
                ? 'bg-white/[0.025]'
                : ''
          }`}
          aria-hidden="true"
        />
        <div ref={innerRef} className={innerClass}>
          {renderItems()}
          {dropActive && validItems.length > 0 && (
            <DropMarker index={dropIndex} count={validItems.length} axis={horizontal ? 'y' : 'x'} />
          )}
        </div>
        {showDropGuide && (
          <div
            className={`${guideClass} ${dropActive
              ? 'border-primary-300 bg-primary-500/25 text-white'
              : 'border-primary-400/70 bg-primary-500/10 text-surface-300'}`}
            style={horizontal ? { writingMode: 'vertical-rl' } : undefined}
          >
            {dropActive ? '松开加入' : `放到「${horizontal ? gap.short : gap.label}」`}
          </div>
        )}
      </div>
    </div>
  )
}

/**
 * 拖动插入位指示线。
 *
 * 旧实现往 flex 容器里插一个 DropSlot，卡片会被挤开、夹缝高度也会跟着变，
 * 鼠标一抖就出现「让位 → 复位 → 再让位」的抽搐。现在指示线是绝对定位的，
 * 不参与排版：物品保持原位，只画一条线告诉用户会插到哪里。
 */
function DropMarker({ index = 0, count = 0, axis = 'x' }) {
  const ref = useRef(null)
  const [box, setBox] = useState(null)

  useLayoutEffect(() => {
    const el = ref.current
    const parent = el?.parentElement
    if (!el || !parent) return undefined

    const measure = () => {
      const cards = [...parent.querySelectorAll('[data-shenqu-card]')]
      const pr = parent.getBoundingClientRect()
      const safeIndex = Math.max(0, Math.min(Number(index) || 0, cards.length))
      let next = null
      if (axis === 'x') {
        const card = cards[safeIndex] || cards[cards.length - 1]
        if (card) {
          const r = card.getBoundingClientRect()
          const atEnd = safeIndex >= cards.length
          next = {
            left: (atEnd ? r.right - pr.left + 2 : r.left - pr.left - 2),
            top: r.top - pr.top - 2,
            height: r.height + 4,
          }
        } else {
          next = { left: pr.width / 2 - 1.5, top: 8, height: Math.max(56, pr.height - 16) }
        }
      } else {
        const card = cards[safeIndex] || cards[cards.length - 1]
        if (card) {
          const r = card.getBoundingClientRect()
          const atEnd = safeIndex >= cards.length
          next = {
            left: 8,
            top: (atEnd ? r.bottom - pr.top + 2 : r.top - pr.top - 2),
            width: Math.max(32, pr.width - 16),
          }
        } else {
          next = { left: 8, top: pr.height / 2 - 1.5, width: Math.max(32, pr.width - 16) }
        }
      }
      setBox(prev => {
        if (!prev || !next) return next
        return ['left', 'top', 'width', 'height'].every(k => prev[k] === next[k]) ? prev : next
      })
    }

    measure()
    let ro = null
    if (typeof ResizeObserver !== 'undefined') {
      ro = new ResizeObserver(measure)
      ro.observe(parent)
    }
    window.addEventListener('resize', measure)
    return () => {
      if (ro) ro.disconnect()
      window.removeEventListener('resize', measure)
    }
  }, [index, count, axis])

  return (
    <div
      ref={ref}
      data-shenqu-drop-marker=""
      aria-hidden="true"
      className="pointer-events-none absolute z-20 rounded-full bg-primary-400 shadow-[0_0_12px_2px_rgba(99,102,241,0.45)]"
      style={!box
        ? { display: 'none' }
        : axis === 'x'
          ? { left: box.left, top: box.top, width: 3, height: box.height }
          : { left: box.left, top: box.top, width: box.width, height: 3 }}
    />
  )
}

function BoardItemCard({
  item, appearance, weaponImageMode, wide = false, itemProps,
  dragging, onDragStart, onDragEnd, onOpenMenu,
}) {
  const label = appearanceLabel(item, appearance, weaponImageMode)
  return (
    <div
      data-shenqu-card=""
      data-shenqu-key={item.key}
      className={`relative group shrink-0 ${wide ? 'w-full max-w-[150px]' : 'w-[78px]'} ${dragging ? 'opacity-40' : ''}`}
    >
      <button
        type="button"
        {...itemProps}
        draggable
        onDragStart={(e) => onDragStart(e, item.key)}
        onDragEnd={onDragEnd}
        onContextMenu={(e) => { e.preventDefault(); e.stopPropagation(); onOpenMenu(item.key, { x: e.clientX, y: e.clientY }) }}
        title={`${item.name}${label ? ` · ${label}` : ''}\n右键切换外观 / 移动`}
        className="w-full text-left rounded-lg border border-white/10 bg-surface-800/90 hover:bg-surface-800 hover:border-white/20 transition-colors p-1
          focus:outline-none focus:ring-2 focus:ring-primary-400/60"
      >
        <div className={`${wide ? 'h-[86px]' : 'h-[70px]'} w-full rounded-md overflow-hidden border ${rarityBorder(item.rarity)} bg-black/25 p-0.5`}>
          <ItemVisual
            item={item}
            appearance={appearance}
            weaponImageMode={weaponImageMode}
            maxWidth={160}
            className="w-full h-full"
          />
        </div>
        <div className="mt-1 text-[10px] leading-tight line-clamp-2 text-center text-surface-200 break-words">{item.name}</div>
      </button>
    </div>
  )
}

function hexA(hex, alpha) {
  const s = String(hex || '').replace('#', '')
  const v = s.length === 3 ? s.split('').map(c => c + c).join('') : s
  const n = parseInt(v, 16)
  if (!Number.isFinite(n)) return `rgba(148,163,184,${alpha})`
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${alpha})`
}
