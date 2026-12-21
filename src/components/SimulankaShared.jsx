// ═════════════════════════════════════════════════════════════════
// 希穆兰卡 · 共享原语
//   - useSimImages：批量图片加载（终端窗口不在 <main> 滚动容器内，
//     useLazyImage 的视口判定不适用，故按祈愿捕捉站的做法直接走 readImage + 本地缓存）
//   - 稀有度视觉规范 / 物品图标 / 物品卡 / 资源栏
// ═════════════════════════════════════════════════════════════════
import { useState, useEffect, useRef, useMemo } from 'react'
import { useDb } from '../context/DbContext'
import { Sparkles, Star as StarIcon } from 'lucide-react'
import { SETTINGS_ELEM_ORDER } from '../utils/colorMarkup'

// ── 稀有度视觉（对齐原版祈愿结果配色：五星金、四星紫、三星蓝）──
export const RARITY = {
  5: {
    hex: '#ffb13f',
    soft: '#ffe3ad',
    grad: 'from-[#8a4b1f] via-[#c1743a] to-[#e7a75c]',
    text: 'text-amber-100',
    border: 'border-amber-300/70',
    ring: 'ring-amber-300/60',
    glow: 'shadow-[0_0_28px_rgba(255,177,63,0.55)]',
    chip: 'bg-amber-400/15 text-amber-200 border-amber-300/40',
    label: '五星',
  },
  4: {
    hex: '#a256e1',
    soft: '#dcc0f7',
    grad: 'from-[#3f2363] via-[#6b3fa0] to-[#9b6ad0]',
    text: 'text-purple-100',
    border: 'border-purple-300/60',
    ring: 'ring-purple-300/50',
    glow: 'shadow-[0_0_22px_rgba(162,86,225,0.45)]',
    chip: 'bg-purple-400/15 text-purple-200 border-purple-300/40',
    label: '四星',
  },
  3: {
    hex: '#5b8fd6',
    soft: '#c6dcf7',
    grad: 'from-[#22374f] via-[#33587f] to-[#4f7fb5]',
    text: 'text-sky-100',
    border: 'border-sky-300/40',
    ring: 'ring-sky-300/40',
    glow: 'shadow-[0_0_16px_rgba(91,143,214,0.32)]',
    chip: 'bg-sky-400/15 text-sky-200 border-sky-300/40',
    label: '三星',
  },
}
export const rarityStyle = (r) => RARITY[r] || RARITY[3]

// ── 元素配色（用于卡池主题色与角色角标）——取自游戏内元素识别色 ──
export const ELEMENT_COLOR = {
  火: '#ef7938', 水: '#4cc2f1', 风: '#74c2a8', 雷: '#b08fc7',
  草: '#a5c83b', 冰: '#9fd6e3', 岩: '#d4a72c',
}
export const elementColor = (name) => ELEMENT_COLOR[name] || '#94a3b8'

/**
 * 卡池主题色（决定合成卡池背景的配色）
 *   - 角色活动祈愿 / 角色活动祈愿-2：由该池五星 UP 角色的元素决定
 *   - 武器活动祈愿：固定橙色
 *   - 集录祈愿：统一蓝色
 *   - 常驻祈愿：统一紫色
 */
export function poolTheme(pool) {
  if (!pool) return { main: '#7c8aa5', from: '#2b3446', to: '#101725', label: '祈愿' }
  if (pool.kind === 'weapon') return { main: '#ff9b3d', from: '#4a2c14', to: '#170f08' }
  if (pool.kind === 'chronicled') return { main: '#4a9ee8', from: '#12395e', to: '#08131f' }
  if (pool.kind === 'standard') return { main: '#a06ee0', from: '#33204f', to: '#120b1c' }
  const el = pool.up5?.[0]?.element
  const main = el ? elementColor(el) : '#d8c08a'
  return { main, from: shade(main, -0.66), to: shade(main, -0.85), label: el || '角色' }
}

/** 颜色明暗调整（f<0 变暗，f>0 变亮） */
export function shade(hex, f) {
  const h = String(hex || '#888888').replace('#', '')
  const full = h.length === 3 ? h.split('').map(c => c + c).join('') : h
  const n = parseInt(full, 16)
  const ch = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map(v => {
    const t = f < 0 ? 0 : 255
    return Math.round(v + (t - v) * Math.abs(f))
  })
  return `#${ch.map(v => v.toString(16).padStart(2, '0')).join('')}`
}

export function hexToRgba(hex, a = 1) {
  const h = String(hex || '#888888').replace('#', '')
  const full = h.length === 3 ? h.split('').map(c => c + c).join('') : h
  const n = parseInt(full, 16)
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`
}

/** 四芒星（祈愿类型标签前的装饰图案，代码绘制） */
export function FourPointStar({ size = 12, color = 'currentColor', className = '' }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" className={className} aria-hidden="true">
      <path
        d="M12 0.5 L14.1 9.9 L23.5 12 L14.1 14.1 L12 23.5 L9.9 14.1 L0.5 12 L9.9 9.9 Z"
        fill={color}
      />
    </svg>
  )
}

/** 五颗星（稀有度标识） */
export function StarRow({ count = 5, size = 12, color = '#ffd77a', gap = 2 }) {
  return (
    <span className="inline-flex items-center" style={{ gap }}>
      {Array.from({ length: count }, (_, i) => (
        <svg key={i} width={size} height={size} viewBox="0 0 24 24" aria-hidden="true">
          <path d="M12 2.6l2.9 6.1 6.7.9-4.9 4.6 1.2 6.6L12 17.6 6.1 20.8l1.2-6.6L2.4 9.6l6.7-.9z" fill={color} />
        </svg>
      ))}
    </span>
  )
}

// ═════════════════════════════════════════════════════════════════
// 批量图片加载
// ═════════════════════════════════════════════════════════════════
const _imgCache = new Map()   // `${filename}::${maxWidth}` → dataURL
const _pending = new Map()    // 同上 → Promise

function cacheKey(filename, maxWidth) { return `${filename}::${maxWidth || 0}` }

/**
 * 批量加载图片，返回 { [filename]: dataURL }
 * @param {string[]} filenames
 * @param {number} [maxWidth] 尺寸提示（缩略以减小 IPC 载荷）
 */
export function useSimImages(filenames, maxWidth) {
  const { readImage } = useDb()
  const list = useMemo(() => [...new Set((filenames || []).filter(Boolean))], [filenames])
  const key = list.join('|') + '::' + (maxWidth || 0)
  const [map, setMap] = useState(() => {
    const init = {}
    for (const f of list) {
      const hit = _imgCache.get(cacheKey(f, maxWidth))
      if (hit) init[f] = hit
    }
    return init
  })

  useEffect(() => {
    let cancelled = false
    const next = {}
    const tasks = []
    for (const f of list) {
      const k = cacheKey(f, maxWidth)
      const hit = _imgCache.get(k)
      if (hit) { next[f] = hit; continue }
      let p = _pending.get(k)
      if (!p) {
        p = readImage(f, maxWidth).then(data => {
          _pending.delete(k)
          if (data) _imgCache.set(k, data)
          return data
        }).catch(() => { _pending.delete(k); return null })
        _pending.set(k, p)
      }
      tasks.push(p.then(data => { if (data) next[f] = data }))
    }
    if (tasks.length === 0) { setMap(next); return }
    Promise.all(tasks).then(() => { if (!cancelled) setMap(next) })
    return () => { cancelled = true }
  }, [key, readImage, maxWidth]) // eslint-disable-line react-hooks/exhaustive-deps

  return map
}

/** 单图（内部走同一套缓存） */
export function useSimImage(filename, maxWidth) {
  const map = useSimImages(filename ? [filename] : [], maxWidth)
  return filename ? (map[filename] || null) : null
}

// ═════════════════════════════════════════════════════════════════
// 物品图标 / 物品卡
// ═════════════════════════════════════════════════════════════════

/**
 * 物品图标（方形，按稀有度着色底）
 * @param {{ item: object, size?: number, className?: string, showStars?: boolean }} props
 */
export function SimItemIcon({ item, size = 56, className = '', showStars = false, imgMap }) {
  const st = rarityStyle(item?.rarity)
  const local = useSimImage(imgMap ? null : (item?.art || null), size <= 64 ? Math.max(size * 2, 96) : undefined)
  const src = imgMap ? imgMap[item?.art] : local
  return (
    <div
      className={`relative rounded-lg overflow-hidden bg-gradient-to-br ${st.grad} ${st.border} border ${className}`}
      style={{ width: size, height: size }}
      title={item?.name}
    >
      <div className="absolute inset-0 flex items-center justify-center">
        {src
          ? <img src={src} alt={item?.name || ''} className="w-full h-full object-contain" draggable={false} />
          : <Sparkles className="w-1/2 h-1/2 text-white/30" />}
      </div>
      {showStars && (
        <div className="absolute bottom-0 inset-x-0 flex justify-center pb-[1px] bg-gradient-to-t from-black/60 to-transparent">
          <span className={`text-[8px] leading-[10px] ${st.text}`}>{'★'.repeat(item?.rarity || 3)}</span>
        </div>
      )}
    </div>
  )
}

/**
 * 原版风格的物品卡（抽卡结果 / 详情用）
 * 角色用立绘，武器用卡池图，底部压名称与星级
 */
export function SimItemCard({ item, width = 132, imgMap, sizeHint = 220, compact = false }) {
  const st = rarityStyle(item?.rarity)
  const file = item?.splash || item?.art
  const local = useSimImage(imgMap ? null : file, sizeHint)
  const src = imgMap ? imgMap[file] : local
  // 抽卡记录字段为 itemType，卡池内容字段为 type，两种来源都要能识别
  const kind = item?.type || item?.itemType
  const isChar = kind === 'character'
  const artH = Math.round(width * (compact ? 0.86 : 0.96))
  return (
    <div
      className={`relative rounded-xl overflow-hidden border ${st.border} bg-gradient-to-b ${st.grad} ${st.glow}`}
      style={{ width }}
    >
      {/* 光晕 */}
      <div
        className="absolute inset-0 opacity-70 pointer-events-none"
        style={{ background: `radial-gradient(120% 80% at 50% 12%, ${st.hex}44 0%, transparent 62%)` }}
      />
      {/* 角色立绘是 2:1 横幅构图、人物居中：用 object-cover 竖向裁切取中，
          否则在竖版卡面里会缩成小小一条（武器图需要完整轮廓，保持 contain）。 */}
      <div className="relative overflow-hidden" style={{ height: artH }}>
        {src
          ? <img
              src={src}
              alt={item?.name || ''}
              className={isChar
                ? 'w-full h-full object-cover object-center'
                : 'w-full h-full object-contain p-1.5'}
              draggable={false}
            />
          : <div className="w-full h-full flex items-center justify-center"><Sparkles className="w-1/3 h-1/3 text-white/30" /></div>}
        {/* 底部渐隐，衔接名称区 */}
        <div className="absolute inset-x-0 bottom-0 h-8 bg-gradient-to-t from-black/55 to-transparent" />
      </div>
      <div className="relative px-2 pb-1.5 pt-1 bg-gradient-to-t from-black/75 via-black/45 to-transparent">
        <div className={`truncate font-medium ${st.text}`} style={{ fontSize: compact ? 11 : 13 }}>{item?.name}</div>
        <div className="flex items-center gap-1.5 mt-0.5">
          <span className="text-[10px] tracking-tight" style={{ color: st.hex }}>{'★'.repeat(item?.rarity || 3)}</span>
          {item?.element && (
            <span className="text-[9px] px-1 rounded" style={{ color: elementColor(item.element), background: `${elementColor(item.element)}22` }}>
              {item.element}
            </span>
          )}
          {item?.weaponType && isChar && <span className="text-[9px] text-white/50">{item.weaponType}</span>}
        </div>
      </div>
    </div>
  )
}

// ═════════════════════════════════════════════════════════════════
// 图片「可见内容」外框（alpha bbox）
//   武器图（512×1024）四周有一大圈全透明外框，直接 contain 进槽位会显得很小。
//   这里量一次 visible 像素的外框并缓存，调用方就能按「看得见的部分」定尺寸，
//   透明的那圈随便溢出（反正外面还有遮罩裁着）。
// ═════════════════════════════════════════════════════════════════
const _artBoxCache = new Map()   // dataURL → { iw, ih, box } | null

export function useArtBox(src) {
  const [info, setInfo] = useState(() => (src ? (_artBoxCache.get(src) ?? null) : null))
  useEffect(() => {
    if (!src) { setInfo(null); return }
    if (_artBoxCache.has(src)) { setInfo(_artBoxCache.get(src)); return }
    let cancelled = false
    const img = new Image()
    img.onload = () => {
      let out = null
      try {
        const w = img.naturalWidth, h = img.naturalHeight
        const cv = document.createElement('canvas')
        cv.width = w; cv.height = h
        const ctx = cv.getContext('2d', { willReadFrequently: true })
        ctx.drawImage(img, 0, 0)
        const d = ctx.getImageData(0, 0, w, h).data
        let x0 = w, y0 = h, x1 = -1, y1 = -1
        for (let y = 0; y < h; y++) {
          const row = y * w * 4
          for (let x = 0; x < w; x++) {
            if (d[row + x * 4 + 3] > 8) {
              if (x < x0) x0 = x
              if (x > x1) x1 = x
              if (y < y0) y0 = y
              if (y > y1) y1 = y
            }
          }
        }
        if (x1 >= x0 && y1 >= y0) {
          out = { iw: w, ih: h, box: { x: x0 / w, y: y0 / h, w: (x1 - x0 + 1) / w, h: (y1 - y0 + 1) / h } }
        }
      } catch (_) { out = null }
      _artBoxCache.set(src, out)
      if (!cancelled) setInfo(out)
    }
    img.onerror = () => { _artBoxCache.set(src, null); if (!cancelled) setInfo(null) }
    img.src = src
    return () => { cancelled = true }
  }, [src])
  return info
}

// ═════════════════════════════════════════════════════════════════
// 资源栏
// ═════════════════════════════════════════════════════════════════
export const CURRENCY_ICON = {
  genesis: 'UI_ItemIcon_203.webp',      // 创世结晶
  primogem: 'UI_ItemIcon_201.webp',     // 原石
  intertwined: 'UI_ItemIcon_223.webp',  // 纠缠之缘
  acquaint: 'UI_ItemIcon_224.webp',     // 相遇之缘
  starglitter: 'UI_ItemIcon_221.webp',  // 无主的星辉（材料 221）
  stardust: 'UI_ItemIcon_222.webp',     // 无主的星尘（材料 222）
  crown: 'UI_ItemIcon_8629.png',        // 无主的命星（材料 8629，满命后再出五星角色）
  // 角色的命星（重复获取角色时转化，五星 / 四星两种，背包板块里的同名材料）
  constellation5: 'UI_ItemIcon_1103.webp',   // 命星（材料 1103）
  constellation4: 'UI_ItemIcon_1106.webp',   // 命星（四星）（材料 1106）
}
export const CURRENCY_LABEL = {
  genesis: '创世结晶', primogem: '原石', intertwined: '纠缠之缘',
  acquaint: '相遇之缘', starglitter: '无主的星辉', stardust: '无主的星尘', crown: '无主的命星',
  constellation5: '命星', constellation4: '命星（四星）',
}

/** 命星类（角色的命星 / 无主的命星）：同稀有度时排在星辉、星尘之上 */
const isConstellationKind = (kind) => kind === 'constellation' || kind === 'crown'

/**
 * 一次抽卡结算出的「额外获得」（原版在揭示画面右侧竖排显示）。
 * 排序：稀有度高的在上；同稀有度时命星在星辉 / 星尘之上。
 * 角色的命星按角色自身稀有度取「命星（五星）」或「命星（四星）」图标，
 * 名称按原版显示为「{角色名}的命星」。
 */
export function byproductsOf(record) {
  const r = Number(record?.rarity) || 3
  const list = []
  if (record?.constellation > 0 && (record.itemType || record.type) === 'character') {
    list.push({
      kind: 'constellation',
      label: `${record.name}的命星`,
      count: record.constellation,
      rarity: r,
      icon: r >= 5 ? CURRENCY_ICON.constellation5 : CURRENCY_ICON.constellation4,
      constellation: true,
    })
  }
  if (record?.crown > 0) {
    list.push({ kind: 'crown', label: CURRENCY_LABEL.crown, count: record.crown, rarity: 5, constellation: true })
  }
  if (record?.glitter > 0) {
    list.push({ kind: 'starglitter', label: CURRENCY_LABEL.starglitter, count: record.glitter, rarity: 5 })
  }
  if (record?.stardust > 0) {
    list.push({ kind: 'stardust', label: CURRENCY_LABEL.stardust, count: record.stardust, rarity: 4 })
  }
  return list
    .map(x => ({ ...x, icon: x.icon || CURRENCY_ICON[x.kind], _c: isConstellationKind(x.kind) ? 0 : 1 }))
    .sort((a, b) => (b.rarity - a.rarity) || (a._c - b._c))
}

// ═════════════════════════════════════════════════════════════════
// 原版祈愿贴图（public/Img）
//   UI_GachaSettlement_Bg2 抽卡动画到罗列全程的背景
//   UI_Img_SlotBgSky1      罗列长条的槽位底图
//   Gacha Slot Mask        罗列长条的槽位外形（用 alpha 当 mask，见 SimulankaWishFx）
//   Gacha Type BG *        五种武器类型的星芒底图（角色改用元素图标）
// 路径写成 './Img/xxx'（相对 index.html）：dev 与生产（loadFile dist/index.html）都成立；
// 文件名里的空格一律 encodeURIComponent，避免打包后 file:// 下解析失败。
// ═════════════════════════════════════════════════════════════════
const imgUrl = (file) => `./Img/${encodeURIComponent(file)}`

export const GACHA_SETTLE_BG = imgUrl('UI_GachaSettlement_Bg2.png')
export const GACHA_SLOT_BG = imgUrl('UI_Img_SlotBgSky1.png')
export const GACHA_SLOT_MASK = imgUrl('Gacha Slot Mask.png')

/** 槽位底图 / 遮罩的原始尺寸与「帽」高（见 slotMaskBoxStyle） */
export const GACHA_SLOT_BG_SIZE = { w: 120, h: 520 }
export const GACHA_SLOT_MASK_SIZE = { w: 161, h: 524 }
/** 遮罩上下两端的装饰帽各占多少原图像素（中段是等宽矩形，可以随意拉长） */
export const GACHA_SLOT_MASK_CAP = 62

/**
 * 长条的槽位高宽比 = **底图的原始比例**。
 * 底图（120×520）不能被压扁，所以框子按它的比例来；遮罩（161×524）比框子矮，
 * 用九宫格切片（-webkit-mask-box-image）把上下两顶「帽」按原比例贴住、只拉长中段，
 * 这样既保住底图，又不会把遮罩的尖角拉变形。
 */
export const GACHA_SLOT_ASPECT = GACHA_SLOT_BG_SIZE.h / GACHA_SLOT_BG_SIZE.w

/** 按当前槽位宽度算出九宫格遮罩样式（帽高随宽度等比缩放） */
export function slotMaskBoxStyle(width) {
  const cap = Math.max(6, Math.round(GACHA_SLOT_MASK_CAP * (width / GACHA_SLOT_MASK_SIZE.w)))
  const v = `url(${GACHA_SLOT_MASK}) ${GACHA_SLOT_MASK_CAP} 0 ${GACHA_SLOT_MASK_CAP} 0 / ${cap}px 0 ${cap}px 0 stretch`
  return { WebkitMaskBoxImage: v, maskBoxImage: v }
}

/**
 * 武器类型（weapon_types.name_zh）→ 类型图标（128×128 的官方白色图形）。
 * 用在揭示画面名称左侧与罗列长条槽位里。
 */
export const GACHA_TYPE_ICON = {
  单手剑: imgUrl('UI_GachaTypeIcon_Sword.png'),
  双手剑: imgUrl('UI_GachaTypeIcon_Claymore.png'),
  长柄武器: imgUrl('UI_GachaTypeIcon_Pole.png'),
  弓: imgUrl('UI_GachaTypeIcon_Bow.png'),
  法器: imgUrl('UI_GachaTypeIcon_Catalyst.png'),
}

/**
 * 武器类型 → 该类型的星芒底图（约 900×900 的大光斑）。
 * 这是**武器物品展示的背景**：逐件展示里剪影变真图时垫在物品后面。
 */
export const GACHA_TYPE_BG = {
  单手剑: imgUrl('Gacha Type BG Sword.png'),
  双手剑: imgUrl('Gacha Type BG Claymore.png'),
  长柄武器: imgUrl('Gacha Type BG Polearm.png'),
  弓: imgUrl('Gacha Type BG Bow.png'),
  法器: imgUrl('Gacha Type BG Catalyst.png'),
}

/** 该物品在揭示画面里要垫的类型底图（只有武器有） */
export const gachaTypeBgOf = (item) =>
  isWeaponItem(item) ? (GACHA_TYPE_BG[item?.weaponType] || null) : null

/** 物品是否为武器（记录里字段名是 itemType，卡池内容里是 type） */
export const isWeaponItem = (item) => (item?.itemType || item?.type) === 'weapon'

/**
 * 按「可见内容」算缩放位移：把 alpha bbox 放大到目标的框宽/框高比例，并让 bbox 中心
 * 落在框中心（可再纵向偏移 dyRatio × 框高）。
 * 目标写 >1 就是允许出血（类型底图那种要铺满屏幕、被裁掉一圈的用法）。
 * @returns {string|null} CSS transform；info 为空时返回 null（调用方退回普通 contain）
 */
export function artFitTransform(info, boxW, boxH, targetW = 0.96, targetH = 0.9, dyRatio = 0, capW = 1, capH = 1) {
  if (!info || !boxW || !boxH) return null
  const { iw, ih, box } = info
  const s0 = Math.min(boxW / iw, boxH / ih)          // object-fit: contain 的基准缩放
  const rw = iw * s0, rh = ih * s0
  const bw = Math.max(1, box.w * rw), bh = Math.max(1, box.h * rh)
  // 上限：整幅画布（含四周透明边）也不超过 capW/capH × 框子
  const kCap = Math.min((boxW * capW) / rw, (boxH * capH) / rh)
  const k = Math.min((boxW * targetW) / bw, (boxH * targetH) / bh, kCap)
  /*
   * ⚠️ 只按画布中心缩放，**绝不用 bbox 重新居中**。
   *    官方原画的构图是按「画布中心」摆的：迪奥娜的立绘整体偏画布右侧（bbox 中心 +8.3%），
   *    讨龙英杰谭的册子偏右上（-15.5% / +12.6%）。早先按 bbox 中心平移，
   *    等于把这 200 多张构图不居中的图整体挪了位（113 张角色立绘里 33 张、
   *    333 张武器图里 163 张偏移超过 3%），看起来就是「图片位置不对」。
   *    bbox 只用来决定「放多大」，位置一律交给画布。
   */
  const dy = boxH * dyRatio
  return dy
    ? `translate(0px, ${dy.toFixed(1)}px) scale(${k.toFixed(3)})`
    : `scale(${k.toFixed(3)})`
}

/**
 * 元素图标：数据库 elements 表没有图标列，图标来自「设置 → 元素配色」里
 * 配置的文件名（settings.element_colors = [{color, icon}]，顺序见 colorMarkup.SETTINGS_ELEM_ORDER）。
 * 未配置 / 文件缺失时返回 null，由调用方回退到色块。
 * @returns {Record<string, string|null>} 元素中文名 → dataURL
 */
export function useElementIcons() {
  const { query } = useDb()
  const [files, setFiles] = useState({})
  useEffect(() => {
    let cancelled = false
    ;(async () => {
      try {
        const res = await query(`SELECT value FROM settings WHERE key = 'element_colors'`)
        const arr = JSON.parse(res?.data?.[0]?.value || '[]')
        const next = {}
        SETTINGS_ELEM_ORDER.forEach((name, i) => {
          const f = arr?.[i]?.icon
          if (f) next[name] = f
        })
        if (!cancelled) setFiles(next)
      } catch (_) { if (!cancelled) setFiles({}) }
    })()
    return () => { cancelled = true }
  }, [query])

  const list = useMemo(() => Object.values(files).filter(Boolean), [files])
  const map = useSimImages(list, 64)
  return useMemo(() => {
    const out = {}
    for (const [name, file] of Object.entries(files)) out[name] = map[file] || null
    return out
  }, [files, map])
}

/**
 * 物品的「类型标记」：
 *   武器 → 该武器类型的星芒底图（Gacha Type BG *）
 *   角色 → 元素图标（未配置时回退到元素色圆牌）
 * 揭示画面（名称左侧）与罗列长条（槽位内）共用。
 */
export function SimKindBadge({ item, elemIcons, size = 40, className = '' }) {
  const weapon = isWeaponItem(item)
  const typeIcon = weapon ? GACHA_TYPE_ICON[item?.weaponType] : null
  const elem = item?.element
  const elemSrc = !weapon && elem ? elemIcons?.[elem] : null
  if (typeIcon) {
    return (
      <img src={typeIcon} alt={item?.weaponType || ''} title={item?.weaponType || ''}
        draggable={false} className={`object-contain ${className}`} style={{ width: size, height: size }} />
    )
  }
  if (elemSrc) {
    return (
      <img src={elemSrc} alt={elem || ''} title={elem || ''}
        draggable={false} className={`object-contain ${className}`} style={{ width: size, height: size }} />
    )
  }
  if (!elem) return null
  // 回退：元素色圆牌（设置里没配图标时，至少还能一眼看出元素）
  const c = elementColor(elem)
  return (
    <span className={`inline-flex items-center justify-center rounded-full ${className}`}
      title={elem} aria-label={elem}
      style={{
        width: size, height: size, fontSize: Math.round(size * 0.52), color: '#fff', lineHeight: 1,
        background: `radial-gradient(circle at 50% 32%, ${hexToRgba(c, 0.95)}, ${hexToRgba(c, 0.45)} 70%, ${hexToRgba(c, 0.15)})`,
        boxShadow: `0 0 10px ${hexToRgba(c, 0.55)}, inset 0 0 0 1px ${hexToRgba('#ffffff', 0.35)}`,
        textShadow: '0 1px 3px rgba(0,0,0,0.65)',
      }}>
      {elem}
    </span>
  )
}

export function SimCurrencyIcon({ kind, file, size = 20, className = '' }) {
  const src = useSimImage(file || CURRENCY_ICON[kind], 128)
  return src
    ? <img src={src} alt={CURRENCY_LABEL[kind]} width={size} height={size} className={`object-contain ${className}`} draggable={false} />
    : <StarIcon width={size} height={size} className={className} />
}

// ═════════════════════════════════════════════════════════════════
// 小工具
// ═════════════════════════════════════════════════════════════════

/** 保底进度条（距硬保底） */
export function PityBar({ value, max, label, tone = 'primary' }) {
  const pct = max > 0 ? Math.min(100, (value / max) * 100) : 0
  const color = tone === 'gold' ? '#ffb13f' : tone === 'purple' ? '#a256e1' : 'rgb(var(--primary-400))'
  return (
    <div className="w-full">
      <div className="flex justify-between text-[10px] text-white/55 mb-1">
        <span>{label}</span>
        <span className="tabular-nums">{value} / {max}</span>
      </div>
      <div className="h-1.5 rounded-full bg-white/10 overflow-hidden">
        <div className="h-full rounded-full transition-[width] duration-300" style={{ width: `${pct}%`, background: color }} />
      </div>
    </div>
  )
}

/** 统一的次级按钮 */
export function SimButton({ children, onClick, variant = 'ghost', size = 'md', disabled, className = '', ...rest }) {
  const base = 'inline-flex items-center justify-center gap-1.5 rounded-lg font-medium transition-colors disabled:opacity-40 disabled:cursor-not-allowed'
  const sizes = { sm: 'px-2.5 py-1 text-[11px]', md: 'px-3 py-1.5 text-xs', lg: 'px-4 py-2 text-sm' }
  const variants = {
    ghost: 'bg-white/5 hover:bg-white/10 text-white/80 border border-white/10',
    primary: 'bg-primary-500/85 hover:bg-primary-500 text-white border border-primary-300/30',
    gold: 'bg-gradient-to-b from-amber-300 to-amber-500 text-[#3b2607] border border-amber-200/70 hover:brightness-110',
    danger: 'bg-rose-500/15 hover:bg-rose-500/25 text-rose-200 border border-rose-400/35',
  }
  return (
    <button type="button" onClick={onClick} disabled={disabled}
      className={`${base} ${sizes[size]} ${variants[variant] || variants.ghost} ${className}`} {...rest}>
      {children}
    </button>
  )
}

/** 空状态 */
export function SimEmpty({ icon: Icon = Sparkles, title, hint }) {
  return (
    <div className="flex flex-col items-center justify-center gap-3 py-12 text-center">
      <div className="w-14 h-14 rounded-2xl bg-white/5 border border-white/10 flex items-center justify-center">
        <Icon className="w-7 h-7 text-white/25" />
      </div>
      <div>
        <p className="text-sm text-white/70">{title}</p>
        {hint && <p className="text-xs text-white/40 mt-1">{hint}</p>}
      </div>
    </div>
  )
}
