// ═════════════════════════════════════════════════════════════════
// 希穆兰卡 · 祈愿动画层
// ─────────────────────────────────────────────────────────────────
// 还原原版祈愿动画的节奏（全部由代码绘制，素材取自本地图包）：
//   ① 蓄力  暗场 + 光尘汇聚
//   ② 星轨  一颗光点拖曳长尾划过画面（Canvas 逐帧绘制拖尾）
//           —— 若本批触发了「捕获明光」，流星飞行途中会绽放出彩色光芒
//   ③ 爆发  白闪 + 冲击环 + 星屑（五星金色 / 四星紫色 / 三星蓝色）
//   ④ 逐件展示  一次只出 1 件，参照原版：
//           剪影从「虚、大」被拍成「实、小」（像把东西从脸前拍到桌上），
//           带稀有度色辉光（比旧版克制）；落定后整层向右挪一点、
//           剪影淡出由原图接手，同时放**一次**稀有度强光（播完即灭，不常驻）；
//           名称与星级显示在左侧（图一）。点击任意位置弹下一件
//   ⑤ 罗列  本批全部结果排成「长条一排」（参照常驻祈愿的阵容条，图二）：
//           四星以上按稀有度发辉光、五星最强，点击任意位置关闭
// 关闭「抽卡动画」时跳过 ①②③④，直接进入无动画的罗列。
//
// 说明：官方抽卡动画的星芒/光效是引擎内粒子特效（非 UI 贴图），公开图源
// 并不提供可用的透明序列帧，故这里以 Canvas + CSS 复刻其视觉语言，
// 而角色立绘 / 武器图全部使用图包原图。
// ═════════════════════════════════════════════════════════════════
import { useEffect, useRef, useState, useCallback, useMemo } from 'react'
import { SkipForward } from 'lucide-react'
import { useShortcut } from '../context/ShortcutContext'
import useOverlay from '../hooks/useOverlay'
import { beginHeavyAnimation } from '../utils/animPerf'
import {
  rarityStyle, useSimImages, useElementIcons, SimKindBadge, SimCurrencyIcon, byproductsOf, hexToRgba,
  useArtBox, artFitTransform,
  GACHA_SETTLE_BG, GACHA_SLOT_BG, GACHA_SLOT_ASPECT, gachaTypeBgOf, slotMaskBoxStyle,
} from './SimulankaShared'

// 时间轴（ms）
const T_CHARGE = 520
const T_STREAK = 900
const T_BURST = 620
const T_END = T_CHARGE + T_STREAK + T_BURST
/** 剪影「拍」到桌面 → 让位给原图 → 一次性强光 的总时长
 *  （必须与 index.css 的 simulankaNudge / simulankaSlam / simulankaRekindle 对齐） */
const T_IGNITE = 1150
/** 「落地」时刻：与上面那组关键帧的 46% 对齐，一次性强光也从这一刻开始 */
const T_LAND = Math.round(T_IGNITE * 0.46)

/** 捕获明光彩虹配色（流星绽放后使用） */
const RAINBOW = ['#ff6b9d', '#ffd166', '#6ee7b7', '#67c9ff', '#a78bfa', '#f0abfc']

const TONE = {
  5: { core: '#fffaf0', glow: '#ffb13f', trail: '#ffd68a', spark: '#ffe9bd' },
  4: { core: '#f8f0ff', glow: '#a256e1', trail: '#c79bf0', spark: '#e3ccff' },
  3: { core: '#eef6ff', glow: '#5b8fd6', trail: '#9dc0ea', spark: '#d3e5fb' },
}
const toneOf = (r) => TONE[r] || TONE[3]
const rainbowAt = (u) => RAINBOW[((Math.floor(u * 6) % 6) + 6) % 6]

function hexRgb(hex) {
  const h = String(hex).replace('#', '')
  const n = parseInt(h.length === 3 ? h.split('').map(c => c + c).join('') : h, 16)
  return `${(n >> 16) & 255},${(n >> 8) & 255},${n & 255}`
}

// ── Canvas 绘制 ──
function drawFrame(ctx, w, h, t, tone, radiance) {
  ctx.clearRect(0, 0, w, h)
  ctx.globalCompositeOperation = 'lighter'

  const cx = w * 0.5
  const cy = h * 0.46
  // 捕获明光：流星飞行到 55% 后开始绽放彩色光芒
  const bloom = radiance ? Math.max(0, Math.min(1, (t - (T_CHARGE + T_STREAK * 0.55)) / (T_STREAK * 0.45))) : 0
  const glow = bloom > 0 ? rainbowAt(t / 420) : tone.glow
  const trail = bloom > 0 ? rainbowAt(t / 420 + 0.3) : tone.trail
  const spark = bloom > 0 ? rainbowAt(t / 420 + 0.6) : tone.spark

  if (t < T_CHARGE) {
    // ① 蓄力：细碎光尘向中心汇聚
    const p = t / T_CHARGE
    const n = 46
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2 + p * 1.6
      const r0 = Math.max(w, h) * (0.42 + (i % 7) * 0.035)
      const r = r0 * (1 - p * 0.72)
      ctx.beginPath()
      ctx.fillStyle = `rgba(${hexRgb(spark)},${(0.10 + p * 0.42).toFixed(3)})`
      ctx.arc(cx + Math.cos(a) * r * 1.15, cy + Math.sin(a) * r * 0.78, 1.1 + (i % 3) * 0.7, 0, Math.PI * 2)
      ctx.fill()
    }
    return
  }

  if (t < T_CHARGE + T_STREAK) {
    // ② 星轨：光点沿贝塞尔曲线飞入，拖尾按历史点绘制
    const p = (t - T_CHARGE) / T_STREAK
    const ease = p < 0.5 ? 2 * p * p : 1 - Math.pow(-2 * p + 2, 2) / 2
    const x0 = -w * 0.18, y0 = h * 0.94
    const x1 = cx, y1 = cy
    const mx = w * 0.42, my = h * 0.12
    const bez = (u) => ({
      x: (1 - u) * (1 - u) * x0 + 2 * (1 - u) * u * mx + u * u * x1,
      y: (1 - u) * (1 - u) * y0 + 2 * (1 - u) * u * my + u * u * y1,
    })
    const head = bez(ease)
    const pts = []
    for (let i = 0; i < 34; i++) pts.push(bez(Math.max(0, ease - i * 0.016)))

    ctx.lineCap = 'round'
    for (let i = pts.length - 1; i > 0; i--) {
      const a = 1 - i / pts.length
      const seg = bloom > 0 ? rainbowAt(i / pts.length + t / 520) : trail
      ctx.beginPath()
      ctx.strokeStyle = `rgba(${hexRgb(seg)},${(a * a * (bloom > 0 ? 1 : 0.85)).toFixed(3)})`
      ctx.lineWidth = Math.max(0.6, 8 * a * (0.4 + p * 0.6) * (bloom > 0 ? 1.3 : 1))
      ctx.moveTo(pts[i].x, pts[i].y)
      ctx.lineTo(pts[i - 1].x, pts[i - 1].y)
      ctx.stroke()
    }
    const coreR = 74 + bloom * 46
    const g = ctx.createRadialGradient(head.x, head.y, 0, head.x, head.y, coreR)
    g.addColorStop(0, `rgba(255,255,255,${0.85 + 0.15 * p})`)
    g.addColorStop(0.22, `rgba(${hexRgb(bloom > 0 ? rainbowAt(t / 320) : tone.core)},0.75)`)
    g.addColorStop(0.55, `rgba(${hexRgb(glow)},${0.32 + bloom * 0.3})`)
    g.addColorStop(1, `rgba(${hexRgb(glow)},0)`)
    ctx.beginPath(); ctx.fillStyle = g
    ctx.arc(head.x, head.y, coreR, 0, Math.PI * 2); ctx.fill()
    const spike = 46 + 30 * Math.sin(p * Math.PI) + bloom * 44
    ctx.strokeStyle = `rgba(255,255,255,${(0.5 * p).toFixed(3)})`
    ctx.lineWidth = 1.6
    ctx.beginPath()
    ctx.moveTo(head.x - spike, head.y); ctx.lineTo(head.x + spike, head.y)
    ctx.moveTo(head.x, head.y - spike * 0.85); ctx.lineTo(head.x, head.y + spike * 0.85)
    ctx.stroke()
    if (bloom > 0) {
      for (let k = 0; k < 6; k++) {
        const a0 = t / 900 + (k / 6) * Math.PI * 2
        ctx.beginPath()
        ctx.strokeStyle = `rgba(${hexRgb(RAINBOW[k])},${(0.6 * bloom).toFixed(3)})`
        ctx.lineWidth = 2.6
        ctx.arc(head.x, head.y, 40 + bloom * 130, a0, a0 + 1.0)
        ctx.stroke()
      }
    }
    return
  }

  // ③ 爆发：白闪 → 冲击环 → 星屑
  const p = Math.min(1, (t - T_CHARGE - T_STREAK) / T_BURST)

  if (p < 0.28) {
    ctx.fillStyle = `rgba(255,255,255,${((1 - p / 0.28) * 0.5).toFixed(3)})`
    ctx.fillRect(0, 0, w, h)
  }
  for (let k = 0; k < 3; k++) {
    const rp = Math.max(0, p - k * 0.13)
    if (rp <= 0) continue
    ctx.beginPath()
    ctx.strokeStyle = radiance
      ? `rgba(${hexRgb(rainbowAt(k / 3 + t / 320))},${(0.6 * (1 - rp)).toFixed(3)})`
      : `rgba(${hexRgb(tone.glow)},${(0.5 * (1 - rp)).toFixed(3)})`
    ctx.lineWidth = Math.max(1, 9 * (1 - rp))
    ctx.arc(cx, cy, Math.min(w, h) * 0.62 * rp, 0, Math.PI * 2)
    ctx.stroke()
  }
  const halo = ctx.createRadialGradient(cx, cy, 0, cx, cy, 200 * (0.35 + p))
  halo.addColorStop(0, `rgba(255,255,255,${(0.75 * (1 - p)).toFixed(3)})`)
  halo.addColorStop(0.3, `rgba(${hexRgb(radiance ? rainbowAt(t / 280) : tone.glow)},${(0.5 * (1 - p)).toFixed(3)})`)
  halo.addColorStop(1, `rgba(${hexRgb(tone.glow)},0)`)
  ctx.beginPath(); ctx.fillStyle = halo
  ctx.arc(cx, cy, 200 * (0.35 + p), 0, Math.PI * 2); ctx.fill()

  const N = 64
  for (let i = 0; i < N; i++) {
    const a = (i / N) * Math.PI * 2 + (i % 5) * 0.31
    const speed = 0.5 + ((i * 37) % 100) / 100
    const r = Math.min(w, h) * 0.7 * p * speed
    const alpha = Math.max(0, 0.85 * (1 - p * 1.15))
    if (alpha <= 0) continue
    ctx.beginPath()
    ctx.fillStyle = `rgba(${hexRgb(radiance ? RAINBOW[i % RAINBOW.length] : tone.spark)},${alpha.toFixed(3)})`
    ctx.arc(cx + Math.cos(a) * r, cy + Math.sin(a) * r * 0.82, 1.6 * (1 - p) + 0.4, 0, Math.PI * 2)
    ctx.fill()
  }
}

// ═════════════════════════════════════════════════════════════════
// 动画层
// ═════════════════════════════════════════════════════════════════
/**
 * @param {object[]} records 本次抽卡记录（1 条 = 单抽，10 条 = 十连）
 * @param {() => void} onDone 动画结束（含跳过）
 * @param {string} poolName 卡池名
 * @param {boolean} active 本应用是否为当前顶层窗口（全局键位闸门）
 * @param {boolean} animations 抽卡动画开关；关闭时直接进入无动画罗列
 */
export default function SimulankaWishFx({
  records = [], onDone, poolName = '', active = true, animations = true,
}) {
  const canvasRef = useRef(null)
  const [phase, setPhase] = useState(animations === false ? 'grid' : 'charge')  // charge | showcase | grid
  const [showIdx, setShowIdx] = useState(0)
  const rafRef = useRef(0)
  const startRef = useRef(0)
  const doneRef = useRef(false)

  const isTen = records.length > 1
  const bestRarity = useMemo(() => records.reduce((m, r) => Math.max(m, r.rarity || 3), 3), [records])
  /** 本批是否触发捕获明光（五彩流星） */
  const radiance = useMemo(() => records.some(r => r.crTriggered), [records])
  const tone = toneOf(bestRarity)
  const st = rarityStyle(bestRarity)

  const finish = useCallback(() => {
    if (doneRef.current) return
    doneRef.current = true
    cancelAnimationFrame(rafRef.current)
    onDone?.()
  }, [onDone])

  /** 跳过祈愿动画：只结束「星轨/爆发」，进入逐件展示（不直接跳到罗列） */
  const skipAnimation = useCallback(() => {
    cancelAnimationFrame(rafRef.current)
    setPhase('showcase')
  }, [])

  /** 跳过剩余的逐件展示：直接进入罗列 */
  const skipShowcase = useCallback(() => {
    setPhase('grid')
  }, [])

  /** 推进：蓄力 → 逐件展示 → 罗列 */
  const advance = useCallback(() => {
    if (phase === 'charge') {
      cancelAnimationFrame(rafRef.current)
      setPhase(animations === false ? 'grid' : 'showcase')
      return
    }
    if (phase === 'showcase') {
      if (showIdx + 1 < records.length) setShowIdx(i => i + 1)
      else setPhase('grid')
      return
    }
    finish()
  }, [phase, showIdx, records.length, animations, finish])

  const ov = useOverlay({
    open: true,
    onClose: advance,
    label: '祈愿动画',
    initialFocus: 'none',
    trap: false,
  })

  // 空格 = 点击推进
  useShortcut('simulanka.fx-advance', {
    keys: [' '],
    scope: 'app',
    when: () => active,
    handler: (e) => { e.preventDefault(); advance() },
  })

  // Canvas 逐帧（仅蓄力阶段）
  useEffect(() => {
    if (phase !== 'charge') return
    const canvas = canvasRef.current
    if (!canvas) return
    const dpr = Math.min(window.devicePixelRatio || 1, 2)
    const resize = () => {
      const r = canvas.getBoundingClientRect()
      canvas.width = Math.max(1, Math.round(r.width * dpr))
      canvas.height = Math.max(1, Math.round(r.height * dpr))
    }
    resize()
    const ctx = canvas.getContext('2d')
    const stopHeavy = beginHeavyAnimation(T_END + 400)
    startRef.current = performance.now()
    const loop = (now) => {
      const t = now - startRef.current
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
      const r = canvas.getBoundingClientRect()
      drawFrame(ctx, r.width, r.height, t, tone, radiance)
      if (t >= T_END) { setPhase(animations === false ? 'grid' : 'showcase'); return }
      rafRef.current = requestAnimationFrame(loop)
    }
    rafRef.current = requestAnimationFrame(loop)
    const onResize = () => resize()
    window.addEventListener('resize', onResize)
    return () => {
      cancelAnimationFrame(rafRef.current)
      window.removeEventListener('resize', onResize)
      stopHeavy()
    }
  }, [phase, tone, radiance, animations])

  const artFiles = useMemo(() => records.flatMap(r => [r.splash || r.art]).filter(Boolean), [records])
  const imgMap = useSimImages(artFiles)
  const elemIcons = useElementIcons()

  const current = records[showIdx]

  return (
    <div ref={ov.overlayRef} {...ov.overlayProps}
      className="absolute inset-0 z-40 overflow-hidden select-none"
      style={{
        // 原版「祈愿结算」背景：从抽卡动画一路用到罗列展示（见 public/Img）
        backgroundColor: '#07070c',
        backgroundImage: `url(${GACHA_SETTLE_BG})`,
        backgroundSize: 'cover',
        backgroundPosition: 'center',
      }}>

      {/* 压暗层：原版背景本身很糊很暗，压一层之后物品与长条才跳得出来 */}
      <div className="absolute inset-0 pointer-events-none" style={{ background: 'rgba(6,6,11,0.62)' }} />

      {/* 背景氛围（稀有度色 / 捕获明光彩虹） */}
      <div
        className="absolute inset-0 transition-opacity duration-500 pointer-events-none"
        style={{
          background: radiance
            ? `radial-gradient(58% 48% at 50% 46%, #ffffff20 0%, transparent 70%),
               conic-gradient(from 0deg at 50% 46%, #ff6b9d26, #ffd16626, #6ee7b726, #67c9ff26, #a78bfa26, #f0abfc26, #ff6b9d26)`
            : `radial-gradient(60% 50% at 50% 46%, ${tone.glow}2e 0%, transparent 70%),
               radial-gradient(100% 80% at 50% 120%, ${tone.glow}18 0%, transparent 60%)`,
          opacity: phase === 'charge' ? 1 : 0.9,
        }}
      />
      <canvas ref={canvasRef} className={`absolute inset-0 w-full h-full ${phase === 'charge' ? '' : 'hidden'}`} />

      {/* ── ① ② ③ 祈愿动画阶段：点按任意位置 = 跳过动画，进入逐件展示 ── */}
      {phase === 'charge' && (
        <>
          {/*
            ⚠️ 整屏按钮必须显式写 hover: 类。
            index.css 有一条全局规则 `button:where(:not([class*="hover:"])):hover`
            会给按钮刷上 surface-800 底色 —— 整屏按钮漏了它就变成一整块深灰，
            把底下的 Canvas 动画全盖住，用户观感就是「抽卡动画消失了」。
            注意：测试脚本用 element.click() 不触发 :hover，端到端测试永远发现不了，
            所以补了 audit 规则 overlayButtonNoHover 做静态兜底。
          */}
          <button
            type="button"
            aria-label="跳过祈愿动画"
            onClick={skipAnimation}
            className="absolute inset-0 z-10 cursor-pointer bg-transparent hover:bg-transparent"
          />
          <p className="absolute bottom-5 inset-x-0 z-10 text-center text-[10px] text-white/40 pointer-events-none">
            点击任意位置跳过
          </p>
        </>
      )}

      {/* ── ④ 逐件展示 ── */}
      {phase === 'showcase' && current && (
        <ShowcaseItem
          key={current.seq ?? showIdx}
          record={current}
          index={showIdx}
          total={records.length}
          imgMap={imgMap}
          elemIcons={elemIcons}
          onNext={advance}
        />
      )}

      {/* ── ⑤ 罗列 ── */}
      {phase === 'grid' && (
        <ResultRow
          records={records}
          imgMap={imgMap}
          elemIcons={elemIcons}
          animations={animations}
          isTen={isTen}
          st={st}
          onDone={finish}
        />
      )}

      {/* 顶部：卡池名 + 跳过 */}
      <div className="absolute top-0 inset-x-0 flex items-center justify-between px-4 py-3 pointer-events-none">
        <span className="text-[11px] text-white/45 tracking-wider">
          {poolName}
          {radiance && phase !== 'grid' && (
            <span className="ml-2 px-1.5 py-0.5 rounded border border-white/25 text-white/85"
              style={{ background: 'linear-gradient(90deg,#ff6b9d44,#ffd16644,#6ee7b744,#67c9ff44,#a78bfa44)' }}>
              捕获明光
            </span>
          )}
        </span>
        {phase === 'showcase' && (
          <button
            type="button"
            onClick={skipShowcase}
            className="pointer-events-auto flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] bg-white/5 hover:bg-white/10 border border-white/15 text-white/70 transition-colors"
          >
            <SkipForward className="w-3 h-3" aria-hidden="true" />
            跳过剩余
          </button>
        )}
      </div>
    </div>
  )
}

// ═════════════════════════════════════════════════════════════════
// 逐件展示：图片 + 左侧「类型标记 + 名称 + 星级」 + 右侧「额外获得」
//   所有稀有度同一套「剪影拍桌」动作：从虚、大 → 实、小；
//   落定后整层向右挪一点，剪影淡出、原图接手，**名称就在这一刻出现**，
//   星级再一颗颗「拍」出来（每颗自己弹一下，间隔 110ms）；
//   四/五星另放**一次**稀有度强光（落地那一刻），播完即灭；
//   本抽结算出星辉/星尘/命星时，右侧竖排「额外获得」。
//   点击任意位置推进（无按钮），底部只给小字提示
// ═════════════════════════════════════════════════════════════════
function ShowcaseItem({ record, index, total, imgMap, elemIcons, onNext }) {
  const r = record.rarity || 3
  const st = rarityStyle(r)
  const file = record.splash || record.art
  const src = imgMap[file]
  const isChar = (record.itemType || record.type) === 'character'
  const fancy = r === 5 || r === 4

  // 终端窗口大小可变：字号按自身实测高度解算，窄窗不会顶到边
  const boxRef = useRef(null)
  const [box, setBox] = useState({ w: 1100, h: 560 })
  useEffect(() => {
    const el = boxRef.current
    if (!el) return
    const update = () => {
      const b = el.getBoundingClientRect()
      if (b.width > 0 && b.height > 0) setBox({ w: b.width, h: b.height })
    }
    update()
    const ro = new ResizeObserver(update)
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  const nameSize = Math.round(Math.max(17, Math.min(34, box.h * 0.05)))
  const starSize = Math.round(nameSize * (r === 5 ? 0.74 : 0.64))
  // 类型标记（武器星芒 / 元素图标）比名称略大一圈，并与名称那一行居中
  const badgeSize = Math.round(nameSize * 2.15)
  const badgeGap = Math.round(nameSize * 0.42)
  /** 武器物品展示的背景（Gacha Type BG *），剪影变真图时淡入 */
  const typeBg = gachaTypeBgOf(record)
  // 图片区现在铺满整个祈愿界面，所以按「可见内容」定尺寸：
  //   物品图：可见部分最多占 92% 宽 / 94% 高（角色立绘本来就是整幅构图，保持 contain 铺满）
  //   类型底图：允许出血，铺到 125% 宽 / 120% 高，像原版那样顶出画面
  const artInfo = useArtBox(src)
  const bgInfo = useArtBox(typeBg)
  // 目标比例之外还有一道硬上限（capW/capH 默认 1）：**整幅图（含透明边）不得超出界面**，
  // 所以缩放系数天然 ≤ 1，只会往小里调，不会像上一版那样把画布撑到 129% 高度。
  //   物品：可见内容最多占 60% 宽 / 72% 高（角色立绘是整幅构图，按 86% 宽铺开）
  //   类型底图：可见内容最多占 96%×96%，正好铺满但不越界
  const artFit = useMemo(
    () => artFitTransform(artInfo, box.w, box.h, isChar ? 0.86 : 0.60, isChar ? 0.90 : 0.72, 0),
    [artInfo, isChar, box.w, box.h]
  )
  const bgFit = useMemo(
    () => artFitTransform(bgInfo, box.w, box.h, 0.96, 0.96, 0),
    [bgInfo, box.w, box.h]
  )

  return (
    <div ref={boxRef} className="absolute inset-0 animate-fade-in"
      data-sim-item="true" data-sim-rarity={r} data-sim-name={record.name}
      data-sim-index={index} data-sim-total={total}>
      {/* 整屏点击推进（透明、无 hover 底色，避免整屏发灰） */}
      <button type="button" aria-label="下一件" onClick={onNext}
        className="absolute inset-0 cursor-pointer bg-transparent hover:bg-transparent" />

      {/* 落地那一刻的一次性强光（四/五星）：与物品一起向右偏同样的距离。
          不需要计时器收尾：每个特效关键帧都停在 opacity:0（fill: both），放完自然看不见。 */}
      {fancy && (
        <div className="absolute inset-0 pointer-events-none" aria-hidden="true"
          style={{ transform: 'translateX(4.2%)' }}>
          <RarityBurst rarity={r} color={st.hex} delay={T_LAND} />
        </div>
      )}

      {/* 徽标（UP / 大保底 / 捕获明光） */}
      <div className="absolute top-[38px] inset-x-0 flex items-center justify-center gap-2 pointer-events-none" style={{ minHeight: 22 }}>
        {record.isUp && (
          <span className="text-[11px] px-2.5 py-0.5 rounded-full bg-amber-400/25 border border-amber-300/50 text-amber-100">UP</span>
        )}
        {record.guaranteeUsed && (
          <span className="text-[11px] px-2.5 py-0.5 rounded-full bg-white/10 border border-white/25 text-white/80">大保底</span>
        )}
        {record.crTriggered && (
          <span className="text-[11px] px-2.5 py-0.5 rounded-full border border-white/30 text-white/90"
            style={{ background: 'linear-gradient(90deg,#ff6b9d55,#ffd16655,#6ee7b755,#67c9ff55,#a78bfa55)' }}>
            捕获明光
          </span>
        )}
      </div>

      {/*
        图片区：外层负责裁切与留白，内层铺满（绝对定位 → 宽高确定），
        再由它做 100%/100% 的宫格把两层图叠在同一格：
        图片的 height:100% 才能真正解析（此前用 auto 行 + 百分比高度，
        竖构图的武器图会按原始尺寸渲染而溢出下边缘）。
        剪影层与原图层共用同一套 transform（缩放只写在剪影层，位移写在整层），
        所以交叉淡入淡出时不会出现两层错位的重影。
      */}
      {/*
        图片区：**直接铺满整个祈愿界面**（此前上下各留 52/64px，图片被限制在一个
        明显更小的矩形里，且滑到边缘就被裁出硬边）。铭牌、星级、进度点都在更上层，
        不会被压住。图片本身按可见内容缩放，见 artFit / bgFit。
      */}
      <div className="absolute inset-0 overflow-hidden pointer-events-none">
        <div className="absolute inset-0"
          style={{
            // 落地后向右让一点位置，给左侧的名称留出呼吸；百分比随窗口宽度等比缩放
            animation: `simulankaNudge ${T_IGNITE}ms cubic-bezier(0.25,0.85,0.35,1) both`,
            willChange: 'transform',
          }}>
          {/* 武器类型底图：剪影落定、变真图的那一刻淡入，垫在物品后面（允许出血到画面外） */}
          {typeBg && (
            <img src={typeBg} alt="" aria-hidden="true" draggable={false} data-sim-bgfit="1"
              style={{
                // ⚠️ 必须是「盒子铺满 + object-fit: contain」而不是「height:100% + width:auto」：
                //    后者的元素盒子会按原图宽高比撑出去（2048×1024 的立绘在 900 高的盒子里宽 1800），
                //    artFitTransform 里按 contain 推的缩放就会整体偏大 25%。
                position: 'absolute', inset: 0, width: '100%', height: '100%',
                objectFit: 'contain', maxWidth: 'none',
                transform: bgFit || undefined, transformOrigin: 'center',
                animation: `simulankaRekindle ${T_IGNITE}ms ease-out both`,
                filter: 'drop-shadow(0 0 40px rgba(0,0,0,0.45))',
              }} />
          )}
          {/* 物品图：整层套一个 fit transform（缩放/位移），剪影与原图各自只做 opacity/scale 动画 */}
          <div className="absolute inset-0" data-sim-artfit="1"
            style={{ transform: artFit || undefined, transformOrigin: 'center' }}>
            {src && (
              <>
                <img
                  src={src} alt="" aria-hidden="true" draggable={false}
                  style={{
                    position: 'absolute', inset: 0, width: '100%', height: '100%',
                    objectFit: 'contain', maxWidth: 'none',
                    animation: `simulankaSlam ${T_IGNITE}ms cubic-bezier(0.3,0.9,0.3,1) both`,
                    // 提到独立合成层：滤镜只栅格化一次，缩放交给合成器（否则 drop-shadow 每帧重算）
                    willChange: 'transform, opacity',
                    // 辉光比旧版克制：半径与不透明度都减半
                    filter: `brightness(0) drop-shadow(0 0 6px ${st.hex}b0) drop-shadow(0 0 16px ${st.hex}66)`,
                  }}
                />
                <img
                  src={src} alt={record.name} draggable={false}
                  style={{
                    position: 'absolute', inset: 0, width: '100%', height: '100%',
                    objectFit: 'contain', maxWidth: 'none',
                    animation: `simulankaRekindle ${T_IGNITE}ms ease-out both`,
                    willChange: 'opacity',
                    filter: fancy ? `drop-shadow(0 0 10px ${st.hex}59)` : 'none',
                  }}
                />
              </>
            )}
          </div>
        </div>
      </div>

      {/* 名称 + 星级：显示在左侧（参照原版祈愿的获得展示）。
          名称在「剪影变真图」那一刻出现，星级随后一颗颗拍出来。
          类型标记与**名称那一行**居中对齐（不是与名称+星级整块对齐），
          星级再缩进到与名称左对齐。 */}
      <div className="absolute flex flex-col items-start pointer-events-none"
        style={{
          left: '5.5%', top: '54%',
          gap: Math.round(nameSize * 0.22),
          animation: `simulankaNameIn 0.42s ease-out ${T_LAND}ms both`,
        }}>
        <div className="flex items-center" style={{ gap: badgeGap }}>
          <SimKindBadge item={record} elemIcons={elemIcons} size={badgeSize}
            className="shrink-0 drop-shadow-[0_2px_10px_rgba(0,0,0,0.75)]" />
          <span className="font-medium leading-tight"
            style={{
              fontSize: nameSize,
              color: r === 5 ? '#fff6e2' : '#ffffff',
              textShadow: `0 2px 14px rgba(0,0,0,0.9)${fancy ? `, 0 0 18px ${st.hex}55` : ''}`,
            }}>
            {record.name}
          </span>
        </div>
        <PopStars count={r} size={starSize} delayBase={T_LAND + 90}
          color={r === 5 ? '#ffd77a' : r === 4 ? '#d9b6f5' : '#9dc0ea'}
          style={{ marginLeft: badgeSize + badgeGap }} />
      </div>

      {/* 额外获得：本抽转化出的角色命星 / 无主的命星 / 星辉 / 星尘（原版在右侧竖排） */}
      <ExtraGains record={record} delay={T_LAND} box={box} />

      {/* 进度点 + 底部提示 */}
      <div className="absolute bottom-[10px] inset-x-0 flex flex-col items-center gap-1 pointer-events-none">
        <div className="flex items-center gap-1.5">
          {Array.from({ length: total }, (_, i) => (
            <span key={i} className="w-1.5 h-1.5 rounded-full"
              style={{ background: i < index ? 'rgba(255,255,255,0.5)' : i === index ? st.hex : 'rgba(255,255,255,0.16)' }} />
          ))}
        </div>
        <p className="text-[10px] text-white/40">点击任意位置{index + 1 < total ? `（${index + 2}/${total}）` : '查看全部'}</p>
      </div>
    </div>
  )
}

/**
 * 星级：一颗颗「拍」出来。
 * 每颗星自带 simulankaStarPop（从大到小 + 轻微回弹），间隔 STEP ms，
 * 与物品落地的动作同一种手感；不吃 transform 的父级容器由调用方保证。
 */
function PopStars({ count = 3, size = 14, color = '#ffd77a', gap = 3, delayBase = 0, step = 110, style }) {
  return (
    <span className="inline-flex items-center" style={{ gap, ...style }}>
      {Array.from({ length: count }, (_, i) => (
        <svg key={i} width={size} height={size} viewBox="0 0 24 24" aria-hidden="true"
          style={{
            display: 'block',
            filter: `drop-shadow(0 0 ${Math.round(size * 0.35)}px ${color}88)`,
            animation: `simulankaStarPop 0.34s cubic-bezier(0.22,1.2,0.36,1) ${delayBase + i * step}ms both`,
          }}>
          <path d="M12 2.6l2.9 6.1 6.7.9-4.9 4.6 1.2 6.6L12 17.6 6.1 20.8l1.2-6.6L2.4 9.6l6.7-.9z" fill={color} />
        </svg>
      ))}
    </span>
  )
}

/**
 * 右侧「额外获得」：本抽结算出的星辉 / 星尘 / 命星。
 * 版式对齐原版：左侧物品图标，右侧「额外获得 / 物品名 / xN」三行。
 */
function ExtraGains({ record, delay = 0, box }) {
  const gains = byproductsOf(record)
  if (!gains.length) return null
  const h = box?.h || 560
  const iconSize = Math.round(Math.max(40, Math.min(76, h * 0.088)))
  const nameSize = Math.round(Math.max(13, Math.min(22, h * 0.026)))
  return (
    // width: max-content —— 面板是「右对齐 + 自适应宽度」的绝对定位盒子，
    // 靠 shrink-to-fit 会被压窄、文字溢出到框外（实测框只有 135px 而内容要 230px），
    // 直接按内容定宽，右边缘始终贴在 right 偏移上。
    <div data-sim-extra="true" className="absolute flex flex-col items-end pointer-events-none"
      style={{ right: '4%', bottom: '6%', width: 'max-content', justifyContent: 'flex-end', gap: Math.round(iconSize * 0.42) }}>
      {gains.map((g, i) => {
        const gs = rarityStyle(g.rarity)
        const hex = gs.hex
        return (
          <div key={`${g.kind}-${g.label}`}
            className="flex items-center"
            style={{
              gap: Math.round(iconSize * 0.34),
              padding: `${Math.round(iconSize * 0.18)}px ${Math.round(iconSize * 0.34)}px`,
              borderRadius: Math.round(iconSize * 0.26),
              // 对应稀有度颜色的半透明底（原本只有一行文字，压在原版背景上看不清）
              background: `linear-gradient(90deg, ${hexToRgba(hex, 0.30)} 0%, ${hexToRgba(hex, 0.14)} 72%, ${hexToRgba(hex, 0.05)} 100%)`,
              border: `1px solid ${hexToRgba(hex, 0.45)}`,
              boxShadow: `0 2px 16px ${hexToRgba('#000000', 0.45)}, inset 0 0 18px ${hexToRgba(hex, 0.16)}`,
              animation: `simulankaExtraIn 0.45s ease-out ${delay + 120 + i * 130}ms both`,
            }}>
            <CrossGlowIcon kind={g.kind} file={g.icon} size={iconSize} color={hex} cross={!g.constellation} />
            <div className="flex flex-col items-start leading-tight" style={{ flexShrink: 0 }}>
              <span className="text-white/60 whitespace-nowrap" style={{ fontSize: Math.round(nameSize * 0.66) }}>额外获得</span>
              <span className="font-medium whitespace-nowrap" style={{ fontSize: nameSize, color: hex, textShadow: '0 2px 12px rgba(0,0,0,0.9)' }}>
                {g.label}
              </span>
              <span className="tabular-nums whitespace-nowrap" style={{ fontSize: Math.round(nameSize * 0.8), color: hex, opacity: 0.85 }}>
                x{g.count}
              </span>
            </div>
          </div>
        )
      })}
    </div>
  )
}

/**
 * 「额外获得」里的物品图标。
 * 星辉 / 星尘（cross=true）：图标背后一道以图片为中心的十字辉光 + 一层同色柔光，
 * 用稀有度色，和底衬呼应；命星类不再叠十字（避免整块面板都在发光）。
 */
function CrossGlowIcon({ kind, file, size, color, cross }) {
  return (
    <div className="relative shrink-0" style={{ width: size, height: size }}>
      {cross && (
        <>
          {/* 柔光 */}
          <span aria-hidden="true" className="absolute rounded-full"
            style={{
              left: '50%', top: '50%', width: size * 1.9, height: size * 1.9,
              marginLeft: -size * 0.95, marginTop: -size * 0.95,
              background: `radial-gradient(circle, ${hexToRgba(color, 0.55)} 0%, ${hexToRgba(color, 0)} 68%)`,
            }} />
          {/* 竖向光带 */}
          <span aria-hidden="true" className="absolute"
            style={{
              left: '50%', top: '50%', width: Math.max(2, Math.round(size * 0.07)), height: size * 2.5,
              marginLeft: -Math.max(2, Math.round(size * 0.07)) / 2, marginTop: -size * 1.25,
              background: `linear-gradient(180deg, ${hexToRgba(color, 0)} 0%, ${hexToRgba(color, 0.85)} 50%, ${hexToRgba(color, 0)} 100%)`,
              filter: `blur(${Math.max(1, Math.round(size * 0.05))}px)`,
            }} />
          {/* 横向光带 */}
          <span aria-hidden="true" className="absolute"
            style={{
              left: '50%', top: '50%', width: size * 2.5, height: Math.max(2, Math.round(size * 0.07)),
              marginLeft: -size * 1.25, marginTop: -Math.max(2, Math.round(size * 0.07)) / 2,
              background: `linear-gradient(90deg, ${hexToRgba(color, 0)} 0%, ${hexToRgba(color, 0.85)} 50%, ${hexToRgba(color, 0)} 100%)`,
              filter: `blur(${Math.max(1, Math.round(size * 0.05))}px)`,
            }} />
        </>
      )}
      <SimCurrencyIcon kind={kind} file={file} size={size}
        className="relative drop-shadow-[0_2px_10px_rgba(0,0,0,0.8)]" />
    </div>
  )
}
// ═════════════════════════════════════════════════════════════════
// 罗列：本批全部结果排成「长条一排」（参照原版十连结算）
//   槽位 = UI_Img_SlotBgSky1 做底 + Gacha Slot Mask 做外形（见 public/Img）
//   物品图比槽位大一圈（原版武器会横向出血）；槽内只留「类型标记 + 星级」，
//   名称默认不显示，鼠标悬停时长条放大并补出名称与垫池抽数；
//   四星以上在框的上下边缘向外发辉光，五星最强、延伸最远。
//   点击任意位置关闭
// ═════════════════════════════════════════════════════════════════

/** 各稀有度的辉光档位：ext = 上下外扩距离（占长条高度比例），五星最强最远 */
const STRIP_GLOW = {
  // ray：上下中心光束的强度倍率（0 = 不放）；5★ 最粗最亮，4★ 同样有一束但明显弱一档
  5: { ext: 0.22, alpha: 'e6', blur1: 16, blur2: 46, rim: '#fff3d6', rimAlpha: 'cc', ray: 1, rayAlpha: 'b3' },
  4: { ext: 0.13, alpha: 'b3', blur1: 11, blur2: 30, rim: '#e6d2ff', rimAlpha: '99', ray: 0.62, rayAlpha: '6b' },
  3: { ext: 0, alpha: '00', blur1: 0, blur2: 0, rim: '#bfe0ff', rimAlpha: '5c', ray: 0, rayAlpha: '00' },
}

function ResultRow({ records, imgMap, elemIcons, animations, isTen, st, onDone }) {
  const boxRef = useRef(null)
  const [box, setBox] = useState({ w: 1100, h: 560 })
  useEffect(() => {
    const el = boxRef.current
    if (!el) return
    const update = () => {
      const r = el.getBoundingClientRect()
      if (r.width > 0 && r.height > 0) setBox({ w: r.width, h: r.height })
    }
    update()
    const ro = new ResizeObserver(update)
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  const n = Math.max(1, records.length)
  const GAP_MIN = 4
  const GAP_MAX = 14
  const GAP_RATIO = 0.09
  const titleH = 24   // text-xs 行高 16 + mb-2 8
  const hintH = 46    // h-[46px]
  const padY = 32     // py-4 上下各 16
  const availW = Math.max(120, box.w - 40)          // px-4 左右各 16 + 余量
  const availH = Math.max(160, box.h - titleH - hintH - padY)
  // 长条高宽比 = **槽位底图 UI_Img_SlotBgSky1 的原始比例**（120×520 ≈ 1:4.33）：
  // 底图不能被压扁；比它矮的 Gacha Slot Mask 用九宫格切片贴住上下两顶帽、只拉长中段
  const aspect = GACHA_SLOT_ASPECT
  // 宽度解算：间距同样取 max(GAP_MIN, 宽 × GAP_RATIO)，必须与下面渲染用的 gap 同源，
  // 否则「按 4px 排、按 9px 画」会让整排右侧越出可视范围
  const gapT = GAP_MIN / GAP_RATIO                       // 两种情形切换的临界宽度
  const wProp = availW / (n + (n - 1) * GAP_RATIO)       // 情形 A：间距 = 宽 × GAP_RATIO
  const wMin = n > 1 ? (availW - (n - 1) * GAP_MIN) / n : availW   // 情形 B：间距 = GAP_MIN
  const byW = n > 1 ? Math.min(wMin, Math.max(wProp, gapT)) : wMin
  const cardW = Math.max(40, Math.floor(Math.min(byW, availH / aspect)))
  const cardH = Math.round(cardW * aspect)
  // 间距按长条宽度等比，窄窗自动收紧
  const gap = Math.max(GAP_MIN, Math.min(GAP_MAX, cardW * GAP_RATIO))

  return (
    <div ref={boxRef} className="absolute inset-0 flex flex-col items-center justify-center px-4 py-4">
      <div className={`mb-2 text-xs tracking-[0.4em] ${st.text} opacity-85 shrink-0`}>
        {isTen ? '十 连 祈 愿' : '祈 愿 结 果'}
      </div>

      <div data-sim-striprow="true" className="flex-1 min-h-0 w-full flex items-center justify-center">
        <div className="flex items-start justify-center" style={{ gap }}>
          {records.map((r, i) => (
            <ResultStrip
              key={r.seq ?? i}
              record={r}
              index={i}
              src={imgMap[r.splash || r.art]}
              elemIcons={elemIcons}
              cardW={cardW}
              cardH={cardH}
              animations={animations}
              onDone={onDone}
            />
          ))}
        </div>
      </div>

      <div className="h-[46px] flex items-center justify-center shrink-0 pointer-events-none">
        <p className="text-[10px] text-white/40">点击任意位置继续</p>
      </div>

      {/* 整屏点击继续（压在长条之下：长条自己也能点，且要能收到 hover） */}
      <button type="button" aria-label="继续" onClick={onDone}
        className="absolute inset-0 cursor-pointer bg-transparent hover:bg-transparent" />
    </div>
  )
}

/** 紧凑星级：用 svg 画，靠负外边距把每颗挤在一起（字符 ★ 自带边距挤不紧） */
function TightStars({ count = 3, size = 14, color = '#ffd77a' }) {
  const overlap = Math.round(size * 0.16)
  return (
    <span className="inline-flex items-center" style={{ filter: 'drop-shadow(0 1px 3px rgba(0,0,0,0.75))' }}>
      {Array.from({ length: count }, (_, i) => (
        <svg key={i} width={size} height={size} viewBox="0 0 24 24" aria-hidden="true"
          style={{ display: 'block', marginLeft: i === 0 ? 0 : -overlap }}>
          <path d="M12 2.6l2.9 6.1 6.7.9-4.9 4.6 1.2 6.6L12 17.6 6.1 20.8l1.2-6.6L2.4 9.6l6.7-.9z" fill={color} />
        </svg>
      ))}
    </span>
  )
}

/**
 * 单根长条（原版十连结算的一个槽位）：
 *   底 = UI_Img_SlotBgSky1，外形 = Gacha Slot Mask；
 *   外圈 2px 用稀有度色当描边，四/五星再在上下边缘外扩辉光；
 *   物品图比槽位大一圈（横向出血，和原版一样）；
 *   槽内底部放「武器类型星芒 / 元素图标」+ 星级；
 *   名称默认不显示，悬停整条放大并补出名称与垫池抽数。
 */
function ResultStrip({ record, index, src, elemIcons, cardW, cardH, animations, onDone }) {
  const rs = rarityStyle(record.rarity)
  const [hover, setHover] = useState(false)
  const isChar = (record.itemType || record.type) === 'character'
  const g = STRIP_GLOW[record.rarity] || STRIP_GLOW[3]
  const ext = Math.round(cardH * g.ext)
  // 武器图四周是一大圈透明外框：按「可见内容」定尺寸，让它铺满框宽
  // （透明的那圈跟着放大、被遮罩裁掉，所以不会真的出框）
  const artInfo = useArtBox(isChar ? null : src)
  const artStyle = useMemo(() => {
    if (isChar) return { objectFit: 'cover', objectPosition: 'center' }
    if (!artInfo) return { objectFit: 'contain', padding: '3% 2%' }
    // 只缩放、不按 bbox 平移（理由见 SimulankaShared.artFitTransform 的注释）。
    // capW/capH 放到 6：槽位里图是被遮罩裁切的，画布溢出无所谓，
    // 要的正是「透明边随便超出、可见部分铺满 71% 宽 / 65% 高」。
    const transform = artFitTransform(artInfo, cardW, cardH, 0.71, 0.65, -0.055, 6, 6) ||
      `scale(1)`
    return { objectFit: 'contain', transformOrigin: 'center', transform }
  }, [isChar, artInfo, cardW, cardH])
  const maskBox = slotMaskBoxStyle(cardW)
  const maskBoxInner = slotMaskBoxStyle(Math.max(8, cardW - 4))
  const badgeSize = Math.round(cardW * (record.rarity >= 5 ? 0.58 : 0.50))
  const starSize = Math.max(10, Math.round(cardW * 0.19))
  const hoverName = Math.max(11, Math.min(15, Math.round(cardW * 0.135)))

  return (
    // 入场动画与悬停放大必须分成两层：scaleIn 关键帧写的是 transform，
    // 和悬停的 scale 挤在同一元素上会互相覆盖（悬停会打断入场动画）。
    // z-index 也只能挂在这一层 —— 入场动画的 transform 会生成层叠上下文，
    // 挂在里层就管不到兄弟节点，放大后仍会被右边的长条压住。
    <div className={animations === false ? '' : 'animate-[scaleIn_0.32s_ease-out_both]'}
      style={{
        position: 'relative',
        zIndex: hover ? 30 : 1,
        ...(animations === false ? null : { animationDelay: `${index * 45}ms` }),
      }}>
      <div
        data-sim-strip="true"
        data-sim-rarity={record.rarity}
        data-sim-name={record.name}
        onMouseEnter={() => setHover(true)}
        onMouseLeave={() => setHover(false)}
        className="relative transition-transform duration-200 ease-out"
        style={{ width: cardW, height: cardH, transform: hover ? 'scale(1.12)' : 'scale(1)' }}
      >
        {/* 上下外扩辉光（四/五星）：径向渐变铺在槽位上下方，五星最强、延伸最远 */}
        {ext > 0 && (
          <>
            <span aria-hidden="true" className="absolute pointer-events-none"
              style={{
                left: '-26%', right: '-26%', bottom: `calc(100% - ${Math.round(ext * 0.5)}px)`, height: ext * 2,
                background: `radial-gradient(50% 62% at 50% 82%, ${rs.hex}${g.alpha} 0%, ${rs.hex}00 72%)`,
                filter: `blur(${Math.round(cardW * 0.06)}px)`,
              }} />
            <span aria-hidden="true" className="absolute pointer-events-none"
              style={{
                left: '-26%', right: '-26%', top: `calc(100% - ${Math.round(ext * 0.5)}px)`, height: ext * 2,
                background: `radial-gradient(50% 62% at 50% 18%, ${rs.hex}${g.alpha} 0%, ${rs.hex}00 72%)`,
                filter: `blur(${Math.round(cardW * 0.06)}px)`,
              }} />
            {g.ray > 0 && (() => {
              // 中心光束：从框的上下顶点向外打出去的一道竖直光柱（四星细一档、淡一档）
              const rayW = Math.max(6, Math.round(cardW * 0.32 * g.ray))
              const rayH = Math.round(ext * (1.2 + 0.3 * g.ray))
              return (
                <>
                  <span aria-hidden="true" className="absolute pointer-events-none"
                    style={{
                      left: '50%', bottom: '100%', width: rayW, height: rayH,
                      marginLeft: -Math.round(rayW / 2),
                      background: `linear-gradient(180deg, ${rs.hex}00, ${rs.hex}${g.rayAlpha})`,
                      filter: `blur(${Math.max(2, Math.round(cardW * 0.05 * g.ray))}px)`,
                    }} />
                  <span aria-hidden="true" className="absolute pointer-events-none"
                    style={{
                      left: '50%', top: '100%', width: rayW, height: rayH,
                      marginLeft: -Math.round(rayW / 2),
                      background: `linear-gradient(0deg, ${rs.hex}00, ${rs.hex}${g.rayAlpha})`,
                      filter: `blur(${Math.max(2, Math.round(cardW * 0.05 * g.ray))}px)`,
                    }} />
                </>
              )
            })()}
          </>
        )}

        {/* 槽位：外圈 = 稀有度描边，内芯 = SlotBgSky1（按原始比例，不压扁），
            两层都用同一套九宫格遮罩（见 slotMaskBoxStyle） */}
        <div className="absolute inset-0 transition-[filter] duration-200"
          style={{
            ...maskBox,
            background: `linear-gradient(180deg, ${g.rim}${g.rimAlpha} 0%, ${rs.hex}${g.rimAlpha} 45%, ${g.rim}${g.rimAlpha} 100%)`,
            filter: `drop-shadow(0 0 ${g.blur1}px ${rs.hex}${g.alpha}) drop-shadow(0 0 ${g.blur2}px ${rs.hex}${g.alpha})`,
          }}>
          <div className="absolute inset-[2px]"
            style={{
              ...maskBoxInner,
              backgroundImage: `url(${GACHA_SLOT_BG})`,
              backgroundSize: '100% 100%',
              backgroundRepeat: 'no-repeat',
            }} />
          {/* 底图上再压一层稀有度色，让四/五星的槽位自己就带颜色 */}
          <div className="absolute inset-[2px]"
            style={{ ...maskBoxInner, background: `linear-gradient(180deg, ${rs.hex}00 30%, ${rs.hex}2e 100%)` }} />

          {/* 物品图：放进这一层（父级带遮罩，子元素同样被裁），
              所以无论 contain 还是 cover 都不可能越出框的轮廓。
              武器 contain（图集原图四周是透明外框）；角色立绘 2:1 横幅，cover 竖向取中。 */}
          {src && (
            <img src={src} alt={record.name} draggable={false} data-sim-rowart="1"
              style={{
                position: 'absolute', inset: 0, width: '100%', height: '100%',
                objectPosition: 'center',
                filter: 'drop-shadow(0 6px 18px rgba(0,0,0,0.55))',
                ...artStyle,
              }} />
          )}
        </div>

        {/* 类型标记：武器 = 该武器类型的星芒底图；角色 = 元素图标 */}
        <div className="absolute inset-x-0 flex justify-center pointer-events-none" style={{ bottom: '16%' }}>
          <SimKindBadge item={record} elemIcons={elemIcons} size={badgeSize}
            className="drop-shadow-[0_2px_8px_rgba(0,0,0,0.6)]" />
        </div>

        {/* 星级：小图标排一排，比字符 ★ 更紧凑（字符自带左右边距，挤不紧） */}
        <div className="absolute inset-x-0 flex justify-center pointer-events-none" style={{ bottom: '6.5%' }}>
          <TightStars count={record.rarity || 3} size={starSize} />
        </div>

        {/* 悬停才出现的名称 + 垫池抽数（原版长条不写字） */}
        {hover && (
          <div className="absolute left-1/2 -translate-x-1/2 top-full mt-1.5 text-center pointer-events-none whitespace-nowrap"
            style={{ animation: 'simulankaHoverIn 0.16s ease-out both' }}>
            <div className="px-2 py-0.5 rounded bg-black/75 border border-white/15 backdrop-blur-sm"
              style={{ fontSize: hoverName, color: record.rarity >= 5 ? '#ffe9bd' : 'rgba(255,255,255,0.92)' }}>
              {record.name}
            </div>
            {(record.rarity === 5 || record.rarity === 4) && (
              <div className={`mt-0.5 text-[10px] ${rs.text} tabular-nums`}>
                第 {record.rarity === 5 ? record.pity5 : record.pity4} 抽
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  )
}

// ═════════════════════════════════════════════════════════════════
// 落地那一刻的一次性稀有度强光
//   只放一次：核心白闪 + 扩散冲击环 + 放射光 + 星屑，
//   每条都停在 opacity:0（fill: both），所以「放完即灭」，不需要常驻辉光。
//   五星比四星更亮、环更多、星屑更多。
// ═════════════════════════════════════════════════════════════════
function RarityBurst({ rarity, color, delay = 0 }) {
  const five = rarity === 5
  const rayCount = five ? 20 : 10
  const rays = Array.from({ length: rayCount }, (_, i) => {
    const a = i * (360 / rayCount)
    const w = five ? (i % 2 === 0 ? 4.4 : 2.4) : 3.6
    const alpha = five ? (i % 2 === 0 ? 0x70 : 0x44) : 0x46
    return `${color}00 ${a}deg, ${color}${alpha.toString(16).padStart(2, '0')} ${a + w / 2}deg, ${color}00 ${a + w}deg`
  }).join(', ')

  const sparkCount = five ? 18 : 10
  const sparks = Array.from({ length: sparkCount }, (_, i) => {
    const a = (i / sparkCount) * Math.PI * 2 + (i % 3) * 0.4
    const dist = five ? 74 + ((i * 37) % 92) : 52 + ((i * 29) % 64)
    return {
      key: i,
      // 用 px 而不是 vw/vh：终端窗口只占视口一部分，vw 会让星屑飞出窗口被裁掉
      dx: `${Math.round(Math.cos(a) * dist)}px`,
      dy: `${Math.round(Math.sin(a) * dist * 0.66)}px`,
      size: five ? 3 + (i % 3) : 2 + (i % 2),
      delay: delay + (i % 5) * 22,
    }
  })

  return (
    <div className="absolute inset-0 pointer-events-none" aria-hidden="true">
      {/* 核心白闪 / 扩散冲击环：一律用负 margin 做居中。
          ⚠️ 不能用 transform: translate(-50%,-50%) 居中 —— 关键帧里的 transform
             会整体覆盖它，圆会先出现在右下角再瞬移回中心（旧版 CenteredFx 踩过同一个坑）。 */}
      <span className="absolute rounded-full"
        style={{
          left: '50%', top: '48%', width: five ? '58%' : '44%',
          aspectRatio: '1', marginLeft: five ? '-29%' : '-22%', marginTop: five ? '-29%' : '-22%',
          background: `radial-gradient(circle, #ffffff 0%, ${color}d9 22%, ${color}59 48%, transparent 72%)`,
          opacity: 0,
          animation: `simulankaFlash ${five ? 0.95 : 0.78}s cubic-bezier(0.16,0.9,0.3,1) ${delay}ms both`,
        }} />
      <span className="absolute rounded-full"
        style={{
          left: '50%', top: '48%', width: five ? '46%' : '38%',
          aspectRatio: '1', marginLeft: five ? '-23%' : '-19%', marginTop: five ? '-23%' : '-19%',
          border: `${five ? 3 : 2}px solid ${color}b3`,
          boxShadow: `0 0 34px ${color}80, inset 0 0 34px ${color}4d`,
          animation: `simulankaRing ${five ? 1.05 : 0.88}s cubic-bezier(0.16,0.85,0.3,1) ${delay}ms both`,
        }} />
      {five && (
        <span className="absolute rounded-full"
          style={{
            left: '50%', top: '48%', width: '64%',
            aspectRatio: '1', marginLeft: '-32%', marginTop: '-32%',
            border: `1px solid ${color}73`,
            animation: `simulankaRing 1.25s cubic-bezier(0.16,0.85,0.3,1) ${delay + 90}ms both`,
          }} />
      )}
      {/* 放射光 */}
      <span className="absolute inset-0"
        style={{
          background: `conic-gradient(from 0deg at 50% 48%, ${rays})`,
          maskImage: 'radial-gradient(circle at 50% 48%, #000 6%, rgba(0,0,0,0.45) 30%, transparent 62%)',
          WebkitMaskImage: 'radial-gradient(circle at 50% 48%, #000 6%, rgba(0,0,0,0.45) 30%, transparent 62%)',
          opacity: 0,
          animation: `simulankaRays ${five ? 1.1 : 0.9}s ease-out ${delay}ms both`,
        }} />
      {/* 星屑 */}
      {sparks.map(sp => (
        <span key={sp.key} className="absolute rounded-full"
          style={{
            left: '50%', top: '48%',
            width: sp.size, height: sp.size,
            background: sp.key % 3 === 0 ? '#fff6dd' : color,
            boxShadow: `0 0 8px ${color}`,
            '--dx': sp.dx, '--dy': sp.dy,
            opacity: 0,
            animation: `simulankaSpark ${five ? 1.0 : 0.82}s ease-out ${sp.delay}ms both`,
          }} />
      ))}
    </div>
  )
}
