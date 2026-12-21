// ═════════════════════════════════════════════════════════════════
// 希穆兰卡 · 商城
// ─────────────────────────────────────────────────────────────────
// 模拟进行中的资源获取入口，对应原版游戏内「商城」：
//   原石兑换   160 原石 → 1 纠缠之缘 / 1 相遇之缘（数量用进度条调）
//   星辉兑换   5 无主的星辉 → 1 纠缠之缘 / 1 相遇之缘
//   凝取结晶   六个档位充值创世结晶；顶部「首充双倍」开关决定该档实际到账
//              双倍总数（base×2）还是非双倍总数（base+赠送）；卡面只写 base，
//              多出来的部分由左上角标单独表示，避免和卡面数字重复计数
//
// 档位数额（价格 / 基础 / 非双倍赠送）取自游戏内商城：
//   ￥6→60+0   ￥30→300+30   ￥98→980+110
//   ￥198→1980+260   ￥328→3280+600   ￥648→6480+1600
// ═════════════════════════════════════════════════════════════════
import { useMemo, useRef, useState } from 'react'
import { X, Minus, Plus, Check, Lock, Receipt } from 'lucide-react'
import useOverlay from '../hooks/useOverlay'
import {
  GENESIS_TIERS, PRIMOGEM_PER_FATE, GLITTER_PER_FATE, FATE_LABEL,
  exchangePrimogemForFate, exchangeStarglitterForFate,
  purchaseGenesis, rechargeSummary,
} from '../utils/wishSimulator.js'
import { SimButton, SimCurrencyIcon, CURRENCY_LABEL } from './SimulankaShared'
import { UiIcon } from './UiIcon'

// 页签图标：三个兑换/充值页签改用官方 UI 图标，账单保持 lucide 的 Receipt
// （ui = UiIcon 的键；Lucide = 直接渲染的组件）
const TABS = [
  { id: 'primogem', label: '原石兑换', ui: 'exchangePrimogem' },
  { id: 'glitter', label: '星辉兑换', ui: 'exchangeStarglitter' },
  { id: 'genesis', label: '凝取结晶', ui: 'genesis' },
  { id: 'bill', label: '账单', Lucide: Receipt },
]

// 六档充值卡面（public/Img）：档位越高水晶簇越大。
//
// 画布是 376×376，但实心内容只占其中一条横带（下表 y0..y1 为逐行「alpha>100 像素
// 占比 ≥30%」的首/末行），下方一大段是全透明的 —— 直接 object-cover 会在框里留下
// 大片空底，看起来就是「图没撑满边框」。所以记下每条内容带，渲染时把这条带子
// 铺满内框（左右各裁掉一点边缘辉光，水晶本体完整）。
const ART_CANVAS = 376
const TIER_ART = {
  g60: { src: './Img/UI_Mall_Purchase_Primogem1ststall.png', y0: 60, y1: 259 },
  g300: { src: './Img/UI_Mall_Purchase_Primogem2ndstall.png', y0: 60, y1: 259 },
  g980: { src: './Img/UI_Mall_Purchase_Primogem3rdstall.png', y0: 60, y1: 285 },
  g1980: { src: './Img/UI_Mall_Purchase_Primogem4thstall.png', y0: 60, y1: 285 },
  g3280: { src: './Img/UI_Mall_Purchase_Primogem5thstall.png', y0: 60, y1: 285 },
  g6480: { src: './Img/UI_Mall_Purchase_Primogem6thstall.png', y0: 60, y1: 285 },
}

// 卡面框几何（比例对齐游戏内 UI，见下面 GenesisTab 的卡片结构）：
//   道具槽 UI_MallSlotA_Bg0 是 400×300；卡面在槽内「上/左/右各留一点空隙」，
//   下方留给「N枚创世结晶」；人民币底 UI_MallSlotA_RealMoney_S 与槽同宽、紧贴其下。
const SLOT_AR = 4 / 3           // 槽宽 / 槽高
const MONEY_RATIO = 0.18        // 人民币底高 / 槽宽
const ART_GAP = 0.03            // 卡面左/右空隙（占槽宽）
const ART_TOP = 0.04            // 卡面上空隙（占槽高）
const ART_HEIGHT = 0.74         // 卡面高（占槽高）
const ART_AR = (1 - 2 * ART_GAP) / (ART_HEIGHT / SLOT_AR)   // 卡面框宽高比

// ── 档位卡片用的官方贴图（public/Img）──
const SLOT_BG = './Img/UI_MallSlotA_Bg0.png'                 // 道具槽底（400×300）
const MONEY_BAR = './Img/UI_MallSlotA_RealMoney_S.png'       // 人民币价格底（160×48）
const DOUBLED_BADGE = './Img/UI_First_Recharge_Doubled.png'  // 首充双倍角标（143×138）
const EXTRA_BADGE = './Img/UI_Extra_Genesis_Crystal.png'     // 额外增角标底（81×56）

// 数量 / 价格的文字：字号用 cqw（跟着卡片宽度缩放），比例取自游戏内 UI 实测
// （两处文字的墨高都约占卡宽 8%，字号取 8.6%）。
const COUNT_STYLE = { fontSize: '8.6cqw', color: '#3a3a3c' }
const PRICE_STYLE = { fontSize: '8.6cqw', color: '#454734' }
// 卡面底部渐隐：游戏里卡面下缘是淡出到槽底的米色，不是一条硬边
const ART_FADE = 'linear-gradient(to bottom, #000 72%, rgba(0,0,0,0) 100%)'

// 左上角标：尺寸与位置同样跟着卡片宽度走（cqw）。
//
// 首充双倍：沿用已确认好看的原位置（按角标画布贴卡角，蓝色结晶会略高于卡框）。
// 额外增：它的画布透明边很小，原位置会让粉色标签整个浮在卡框外；改为按可见
// 内容 bbox 定位，让标签压在卡角上。可见边比卡框再向外 1cqw —— 完全贴边会显得
// 太"缩进去"，压出一点点才像游戏里别在卡角上的标签。
const BADGE_W = 35              // 首充双倍角标宽（占卡宽 %，对齐游戏内实测的 36）
const DOUBLED_AR = 143 / 138    // UI_First_Recharge_Doubled 画布宽高比
const EXTRA_H = 13.6            // 额外增角标高（占卡宽 %）

const DOUBLED_L = -6.35         // 首充双倍：角标画布左边缘相对卡框（原位置）
const DOUBLED_T = -5.92         // 首充双倍：角标画布上边缘相对卡框（原位置）

// 额外增：三段式贴图按高度缩放，1 个素材像素 = EXTRA_H / 56 cqw；
// 可见内容从 x=1、y=3 开始。EXTRA_EDGE 为正 = 可见边在卡框内，负 = 向外压出。
const EXTRA_EDGE = -1.0         // 可见边相对卡框（占卡宽 %）
const EXTRA_L = EXTRA_EDGE - (1 / 56) * EXTRA_H
const EXTRA_T = EXTRA_EDGE - (3 / 56) * EXTRA_H
const BADGE_RED_W = 0.78        // 星芒红色实心区可用宽 / 角标宽
const BADGE_CHAR_W = 0.70       // 数字字符宽 / 字号（按最宽的 6/4/8/0 标定）
const BADGE_NUM_MAX = 10        // 数字字号上限（占卡宽 %）

/**
 * 首充双倍角标里的「+xxx」字号：按字符数自动缩，保证不冲出星芒的红色实心区。
 * 数字不带千位分隔符——「+6,480」是 6 个字符，字号只能给到 7.5cqw，
 * 比短数字小一大截；去掉分隔符后 5 个字符，各档字号才能拉平。
 */
function doubledNumSize(text) {
  const fit = (BADGE_W * BADGE_RED_W) / (text.length * BADGE_CHAR_W)
  return `${Math.min(BADGE_NUM_MAX, fit).toFixed(2)}cqw`
}

/**
 * 档位卡面：把源图的内容带（y0..y1）等比铺满卡面框（ART_AR）。
 *
 * 在内容带里取一块宽高比等于卡面框的最大矩形（等价 object-fit: cover 但只在带内取）：
 *   带子比框宽 → 按高度铺满、左右各裁一点；带子比框窄 → 按宽度铺满、上下各裁一点。
 * 尺寸与位移都用百分比（位移相对图片自身尺寸），因此框随卡片宽度变化时裁切窗口
 * 自动跟着走，不需要读 DOM、也不需要预裁图片。
 *
 * 注意：本组件必须挂在「卡面框」那一层——绝对定位元素的百分比尺寸是以最近定位
 * 祖先的 padding box 为基准的，挂到别的层上基准就变了。
 */
function TierArt({ tier }) {
  const { src, y0, y1 } = tier
  const bandH = y1 - y0 + 1
  let cropW, cropH, x0, cropY0
  if (ART_CANVAS / bandH >= ART_AR) {
    cropH = bandH; cropW = cropH * ART_AR
    x0 = (ART_CANVAS - cropW) / 2; cropY0 = y0
  } else {
    cropW = ART_CANVAS; cropH = cropW / ART_AR
    x0 = 0; cropY0 = y0 + (bandH - cropH) / 2
  }
  return (
    <img
      src={src}
      alt=""
      draggable={false}
      className="absolute left-0 top-0 max-w-none"
      style={{
        width: `${(ART_CANVAS / cropW) * 100}%`,
        transform: `translate(${(-x0 / ART_CANVAS) * 100}%, ${(-cropY0 / ART_CANVAS) * 100}%)`,
      }}
    />
  )
}

/**
 * 官方 UI 的「三段式」贴图：左右两端是固定花纹、中间是一段平直可拉伸区。
 *
 * 用 border-image 实现最贴切——左右切片按同一个缩放比 k 落进左右边框区
 * （横竖同一个 k，所以花纹只等比缩小、不会拉变形），中间切片被横向拉长
 * 填满内容区（所以整块能随文字长度变宽）。`fill` 关键字必须带上：
 * 否则 border-image 默认丢弃中段，卡片中间会空掉。
 *
 * @param {string} src 图片路径
 * @param {number} imgW 图片原始宽（px）
 * @param {number} imgH 图片原始高（px）
 * @param {number} capL 左侧固定花纹宽（图片像素）
 * @param {number} capR 右侧固定花纹宽（图片像素）
 * @param {string} height 渲染高度，任意长度（px / cqw / calc 都行）
 */
function threeSlice(src, { imgW, imgH, capL, capR, height }) {
  // 切片落在边框区，宽度按同一比例 k = height / imgH 换算，因此写 calc
  const len = n => `calc(${n} * ${height} / ${imgH})`
  return {
    height,
    borderStyle: 'solid',
    borderWidth: `0 ${len(capR)} 0 ${len(capL)}`,
    borderImageSource: `url(${src})`,
    borderImageSlice: `0 ${capR} 0 ${capL} fill`,
    borderImageWidth: `0 ${len(capR)} 0 ${len(capL)}`,
    borderImageRepeat: 'stretch',
    borderImageOutset: 0,
  }
}

/**
 * 首充双倍角标：官方星芒底图，两行文字都压在红色实心区里
 * （正上方被结晶占住，所以整体下移；行位取自游戏内 UI 实测）。
 */
function DoubledBadge({ value }) {
  const num = `+${value}`
  return (
    <span
      className="relative block"
      style={{
        width: `${BADGE_W}cqw`, aspectRatio: `${DOUBLED_AR}`,
        backgroundImage: `url(${DOUBLED_BADGE})`, backgroundSize: '100% 100%', backgroundRepeat: 'no-repeat',
      }}
      title="首充双倍"
    >
      <span
        className="absolute inset-x-0 text-center font-semibold text-white"
        style={{ top: '34%', transform: 'translateY(-50%)', fontSize: '8.2cqw', lineHeight: 1, textShadow: '0 1px 2px rgba(120,20,30,0.5)' }}
      >
        双倍！
      </span>
      <span
        className="absolute inset-x-0 text-center font-semibold text-white tabular-nums"
        style={{ top: '66%', transform: 'translateY(-50%)', fontSize: doubledNumSize(num), lineHeight: 1, textShadow: '0 1px 2px rgba(120,20,30,0.5)' }}
      >
        {num}
      </span>
    </span>
  )
}

/** 额外增角标：官方晶体标签底图，随「额外增 + 结晶图标 + 数量」的长度三段式拉长 */
function ExtraBadge({ value }) {
  return (
    <span
      className="inline-flex items-center gap-1 pl-1 pr-1.5 font-medium leading-none text-white"
      style={{
        ...threeSlice(EXTRA_BADGE, { imgW: 81, imgH: 56, capL: 30, capR: 42, height: `${EXTRA_H}cqw` }),
        fontSize: '6.6cqw',
        textShadow: '0 1px 1px rgba(120,20,30,0.4)',
      }}
    >
      额外增
      {/* 创世结晶图标：素材是 256×256、图形只占中间 ~71%，所以盒子要给得比字大
          （9.4cqw 盒 ≈ 6.7cqw 的可见图形），否则视觉上会比旁边的文字小一圈 */}
      <span className="inline-flex" style={{ width: '9.4cqw', height: '9.4cqw' }}>
        <SimCurrencyIcon kind="genesis" size={11} className="w-full h-full" />
      </span>
      <span className="tabular-nums">{value.toLocaleString()}</span>
    </span>
  )
}

// ═════════════════════════════════════════════════════════════════
// 点空白关闭
// ═════════════════════════════════════════════════════════════════

/**
 * 遮罩层「点空白关闭」：只有按下与抬起都落在遮罩本身时才关。
 *
 * 只看 click.target 不够——在面板里按下（比如拖数量进度条）、拖到遮罩上松手时，
 * click 的目标会算成两者的共同祖先（也就是遮罩），于是一拖就把商城关了。
 */
function useBackdropClose(onClose) {
  const armedRef = useRef(false)
  return {
    onMouseDown: e => { armedRef.current = e.target === e.currentTarget },
    onClick: e => {
      if (armedRef.current && e.target === e.currentTarget) onClose()
      armedRef.current = false
    },
  }
}

// ═════════════════════════════════════════════════════════════════
// 描边语义（全商城统一）
//   未选中 —— 几乎不可见的描边，只用来划分卡片边界
//   选中   —— 主题色描边 + 外发光 + 右上角对勾，是唯一的强调信号
// 之前未选中用的是白色描边，视觉上比主题色还抢眼，会被误读成"强调框"，
// 所以这里刻意把常态压到最弱、把选中抬到最强。
// ═════════════════════════════════════════════════════════════════
const CARD_IDLE = 'border-white/10 bg-black/20 hover:border-white/20 hover:bg-white/5'
const CARD_ON = 'border-primary-400 bg-primary-500/15 ring-2 ring-primary-400/30 shadow-[0_0_20px_-4px_rgb(var(--primary-400)/0.55)]'

/**
 * 数量调节条 —— 对应原版商城购买弹窗里的进度条。
 * 键盘可达：range 原生支持方向键；−/+ 为普通按钮。
 */
export function QuantityBar({ value, max, onChange, label = '购买数量' }) {
  const safeMax = Math.max(0, Math.floor(max))
  const v = Math.min(Math.max(0, Math.floor(value)), safeMax)
  const clamp = (n) => Math.min(safeMax, Math.max(0, Math.floor(n)))
  return (
    <div className="space-y-2">
      <div className="text-center text-[11px] text-white/55">{label}</div>
      <div className="text-center text-2xl font-medium text-white tabular-nums">{v}</div>
      <div className="flex items-center gap-3">
        <button
          type="button" aria-label="减少数量" disabled={v <= 0}
          onClick={() => onChange(clamp(v - 1))}
          className="w-7 h-7 shrink-0 rounded-full border border-white/15 bg-white/5 hover:bg-white/10 disabled:opacity-30 flex items-center justify-center text-white/80"
        >
          <Minus className="w-3.5 h-3.5" aria-hidden="true" />
        </button>
        <input
          type="range" min={0} max={safeMax} value={v} aria-label={label}
          onChange={e => onChange(clamp(Number(e.target.value)))}
          className="flex-1 accent-primary-400 cursor-pointer"
        />
        <span className="w-14 shrink-0 text-right text-xs text-white/60 tabular-nums">{safeMax}</span>
        <button
          type="button" aria-label="增加数量" disabled={v >= safeMax}
          onClick={() => onChange(clamp(v + 1))}
          className="w-7 h-7 shrink-0 rounded-full border border-white/15 bg-white/5 hover:bg-white/10 disabled:opacity-30 flex items-center justify-center text-white/80"
        >
          <Plus className="w-3.5 h-3.5" aria-hidden="true" />
        </button>
      </div>
    </div>
  )
}

/** 商品卡（原石/星辉兑换里的缘） */
function FateCard({ fateKey, cost, currency, count, selected, disabled, onClick }) {
  return (
    <button
      type="button" disabled={disabled} onClick={onClick}
      className={`relative flex flex-col items-center gap-2 px-4 py-3 rounded-xl border transition-colors disabled:opacity-40 ${
        selected ? CARD_ON : CARD_IDLE}`}
    >
      {selected && (
        <span className="absolute -top-1.5 -right-1.5 w-5 h-5 rounded-full bg-primary-500 border border-primary-300 flex items-center justify-center">
          <Check className="w-3 h-3 text-white" aria-hidden="true" />
        </span>
      )}
      <div className="w-14 h-14 rounded-lg flex items-center justify-center"
        style={{ background: 'linear-gradient(180deg, rgba(255,190,90,0.28), rgba(255,190,90,0.06))' }}>
        <SimCurrencyIcon kind={fateKey} size={40} />
      </div>
      <div className="text-xs text-white/90">{FATE_LABEL[fateKey]}</div>
      <div className="flex items-center gap-1 text-[11px] text-white/70">
        <SimCurrencyIcon kind={currency} size={13} />
        <span className="tabular-nums">{cost}</span>
      </div>
      {count > 0 && <div className="text-[10px] text-primary-300">持有 {count}</div>}
    </button>
  )
}

/** 原石兑换 / 星辉兑换 —— 两者只差货币与单价 */
function FateExchangeTab({ runtime, currency, rate, onApply }) {
  const res = runtime.resources
  const [fateKey, setFateKey] = useState('intertwined')
  const [count, setCount] = useState(1)
  const balance = res[currency] || 0
  const max = Math.floor(balance / rate)
  const n = Math.min(count, max)
  const cost = n * rate
  const canBuy = n > 0

  const buy = () => {
    const r = currency === 'primogem'
      ? exchangePrimogemForFate(res, fateKey, n)
      : exchangeStarglitterForFate(res, fateKey, n)
    if (r.ok) { onApply({ resources: r.resources }, `已兑换 ${n} 个${FATE_LABEL[fateKey]}`); setCount(1) }
    else onApply(null, r.reason || '兑换失败', true)
  }

  return (
    <div className="space-y-4">
      <div className="flex items-start gap-4">
        <div className="flex gap-3">
          {['intertwined', 'acquaint'].map(k => (
            <FateCard
              key={k} fateKey={k} cost={rate} currency={currency}
              count={res[k]} selected={fateKey === k}
              disabled={max <= 0}
              onClick={() => { setFateKey(k); setCount(Math.min(1, max)) }}
            />
          ))}
        </div>
        <p className="text-[11px] text-white/45 leading-relaxed flex-1">
          {currency === 'primogem'
            ? `每 ${PRIMOGEM_PER_FATE} 原石可兑换 1 个缘。`
            : `每 ${GLITTER_PER_FATE} 个无主的星辉可兑换 1 个缘。`}
          <br />
          当前持有 {balance.toLocaleString()} {CURRENCY_LABEL[currency]}，最多可兑换 <span className="text-white/80 tabular-nums">{max}</span> 个。
        </p>
      </div>

      {max <= 0 ? (
        <div className="flex items-center gap-2 px-3 py-3 rounded-lg bg-amber-500/10 border border-amber-400/25">
          <Lock className="w-3.5 h-3.5 text-amber-300 shrink-0" aria-hidden="true" />
          <span className="text-[11px] text-amber-100/85">
            {CURRENCY_LABEL[currency]}不足，无法兑换。可到「凝取结晶」补充创世结晶后在货币栏转换为原石。
          </span>
        </div>
      ) : (
        <div className="px-3 py-3 rounded-lg bg-black/25 border border-white/10 space-y-3">
          <QuantityBar value={n} max={max} onChange={setCount} />
          <div className="flex items-center justify-center gap-1.5 text-xs text-white/80">
            <span className="text-white/50">消耗</span>
            <SimCurrencyIcon kind={currency} size={16} />
            <span className="tabular-nums font-medium">{cost.toLocaleString()}</span>
            <span className="text-white/30 mx-1">→</span>
            <SimCurrencyIcon kind={fateKey} size={16} />
            <span className="tabular-nums font-medium">{n}</span>
          </div>
          <div className="flex justify-center">
            <SimButton variant="primary" disabled={!canBuy} onClick={buy}>
              <Check className="w-3.5 h-3.5" aria-hidden="true" />兑换
            </SimButton>
          </div>
        </div>
      )}
    </div>
  )
}

/** 凝取结晶 —— 六个档位；顶部开关决定是否按首充双倍结算 */
function GenesisTab({ runtime, onApply }) {
  // 首充双倍是存档状态（每个人首充用了多少不一样），默认关闭
  const doubleFirst = runtime.firstChargeDouble === true
  const res = runtime.resources

  const buy = (tier) => {
    const r = purchaseGenesis(runtime, tier.id, doubleFirst)
    if (r.ok) {
      onApply({
        resources: r.resources,
        recharges: [...(runtime.recharges || []), r.entry],
      }, `充值 ￥${tier.price.toFixed(2)}，获得 ${r.gained.toLocaleString()} 创世结晶`)
    } else onApply(null, r.reason || '充值失败', true)
  }

  return (
    <div className="space-y-4">
      <div className="flex items-center gap-3 px-3 py-2.5 rounded-lg bg-white/5 border border-white/10">
        <label className="flex items-center gap-2 text-xs text-white/80 cursor-pointer">
          <input
            type="checkbox" checked={doubleFirst} className="accent-primary-500"
            onChange={e => onApply({ firstChargeDouble: e.target.checked })}
          />
          首充双倍
        </label>
        <span className="text-[10px] text-white/45">
          {doubleFirst
            ? '按首次充值结算，各档到账数量翻倍（原版每周年庆版本重置一次）'
            : '按非首充结算，各档在基础数量上额外赠送固定数额'}
          <span className="text-[10px] text-white/30">· 该状态随存档保存</span>
        </span>
      </div>

      <div className="grid grid-cols-3 gap-x-4 gap-y-5">
        {GENESIS_TIERS.map(t => {
          const extra = doubleFirst ? t.base : t.bonus
          return (
            <button
              key={t.id} type="button" onClick={() => buy(t)}
              className="group relative flex flex-col transition-[filter] duration-150 hover:brightness-[1.06] active:brightness-95"
              style={{ containerType: 'inline-size' }}
            >
              {/* 左上角标：首充双倍沿用原位置；额外增按可见边定位，略压出卡角。 */}
              <span
                className="absolute z-10"
                style={doubleFirst
                  ? { left: `${DOUBLED_L}cqw`, top: `${DOUBLED_T}cqw` }
                  : { left: `${EXTRA_L}cqw`, top: `${EXTRA_T}cqw` }}
              >
                {doubleFirst ? <DoubledBadge value={extra} /> : <ExtraBadge value={extra} />}
              </span>

              {/* 道具槽：官方底图决定整张卡的大小与比例 */}
              <div
                className="relative w-full"
                style={{ aspectRatio: `${SLOT_AR}`, backgroundImage: `url(${SLOT_BG})`, backgroundSize: '100% 100%' }}
              >
                {/* 卡面：上/左/右各留一点空隙，下缘渐隐进槽底 */}
                <div
                  className="absolute overflow-hidden"
                  style={{
                    left: `${ART_GAP * 100}%`, right: `${ART_GAP * 100}%`,
                    top: `${ART_TOP * 100}%`, height: `${ART_HEIGHT * 100}%`,
                    WebkitMaskImage: ART_FADE, maskImage: ART_FADE,
                  }}
                >
                  {TIER_ART[t.id]
                    ? <TierArt tier={TIER_ART[t.id]} />
                    : <div className="w-full h-full flex items-center justify-center"><SimCurrencyIcon kind="genesis" size={96} /></div>}
                </div>

                {/* 卡面只写基础数量；双倍 / 额外增由左上角标表达，避免重复计数 */}
                <div className="absolute inset-x-0 text-center font-semibold" style={{ bottom: '1.2%', lineHeight: 1.15, ...COUNT_STYLE }}>
                  {t.base.toLocaleString()}枚创世结晶
                </div>
              </div>

              {/* 人民币价格：与道具槽同宽、紧贴其下，与槽一起构成一个档位 */}
              <div
                className="w-full flex items-center justify-center font-semibold"
                style={{
                  aspectRatio: `${1 / MONEY_RATIO}`,
                  backgroundImage: `url(${MONEY_BAR})`, backgroundSize: '100% 100%',
                  ...PRICE_STYLE,
                }}
              >
                ￥{t.price.toFixed(2)}
              </div>
            </button>
          )
        })}
      </div>

      <p className="text-[10px] text-white/35 leading-relaxed">
        标准价格为人民币 1:10。卡面数字为基础数量；首充双倍到账 = 基础数量 × 2，非首充到账 = 基础数量 + 额外赠送（多出来的部分看左上角标）。
        原版每次周年庆版本重置首充双倍，用上方开关表示你当前是否还有首充机会。
      </p>
    </div>
  )
}

/** 账单 —— 本存档的全部充值记录 */
function BillTab({ runtime }) {
  const list = Array.isArray(runtime.recharges) ? runtime.recharges : []
  const sum = rechargeSummary(list)

  if (list.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center py-12 gap-2 text-center">
        <Receipt className="w-7 h-7 text-white/20" aria-hidden="true" />
        <p className="text-[11px] text-white/40">本存档还没有充值记录</p>
        <p className="text-[10px] text-white/25">到「凝取结晶」充值后会在这里逐笔列出</p>
      </div>
    )
  }

  return (
    <div className="space-y-3">
      <div className="flex items-center gap-4 px-3 py-2.5 rounded-lg border border-white/10 bg-black/20">
        <div>
          <div className="text-[10px] text-white/40">累计充值</div>
          <div className="text-sm text-amber-200 tabular-nums font-medium">￥{sum.totalRmb.toFixed(2)}</div>
        </div>
        <div>
          <div className="text-[10px] text-white/40">共</div>
          <div className="text-sm text-white/90 tabular-nums font-medium">{sum.count} 笔</div>
        </div>
        <div className="ml-auto text-right">
          <div className="text-[10px] text-white/40">累计获得</div>
          <div className="flex items-center gap-1 justify-end">
            <SimCurrencyIcon kind="genesis" size={14} />
            <span className="text-sm text-white/90 tabular-nums font-medium">{sum.totalCrystals.toLocaleString()}</span>
          </div>
        </div>
      </div>

      <div className="rounded-lg border border-white/10 overflow-hidden">
        <table className="w-full text-[11px]">
          <thead className="bg-white/5 text-white/45">
            <tr>
              <th className="text-left font-normal px-3 py-1.5">时间</th>
              <th className="text-right font-normal px-3 py-1.5">档位</th>
              <th className="text-right font-normal px-3 py-1.5">人民币</th>
              <th className="text-right font-normal px-3 py-1.5">获得创世结晶</th>
              <th className="text-right font-normal px-3 py-1.5">类型</th>
            </tr>
          </thead>
          <tbody>
            {[...list].reverse().map(e => (
              <tr key={e.id} className="border-t border-white/5">
                <td className="px-3 py-1.5 text-white/50 font-mono">
                  {String(e.time || '').slice(5, 16).replace('T', ' ')}
                </td>
                <td className="px-3 py-1.5 text-right text-white/70 tabular-nums">
                  {Number(e.base).toLocaleString()}
                </td>
                <td className="px-3 py-1.5 text-right text-amber-200 tabular-nums">￥{Number(e.price).toFixed(2)}</td>
                <td className="px-3 py-1.5 text-right text-white/90 tabular-nums">
                  {Number(e.gained).toLocaleString()}
                  {!e.doubled && Number(e.bonus) > 0 && (
                    <span className="text-white/35 ml-1">(含赠 {Number(e.bonus).toLocaleString()})</span>
                  )}
                </td>
                <td className="px-3 py-1.5 text-right">
                  <span className={`px-1.5 py-0.5 rounded text-[10px] ${
                    e.doubled ? 'bg-rose-500/25 text-rose-100' : 'bg-white/10 text-white/50'}`}>
                    {e.doubled ? '首充双倍' : '常规'}
                  </span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="text-[10px] text-white/30">账单随本存档保存，仅记录充值（兑换原石/星辉不产生账单）。</p>
    </div>
  )
}

/**
 * 商城主体
 * @param {object} runtime 运行态（读 resources）
 * @param {(patch, msg, isError) => void} onApply 提交运行态补丁（如 { resources } / { firstChargeDouble } / { recharges }）；null 表示只提示
 */
export default function SimulankaShop({ runtime, onClose, onApply, onOpenConvert }) {
  const ov = useOverlay({ open: true, onClose, label: '商城', initialFocus: 'auto' })
  const backdrop = useBackdropClose(onClose)
  const [tab, setTab] = useState('primogem')
  const res = runtime.resources

  const head = useMemo(() => ([
    { k: 'genesis', v: res.genesis },
    { k: 'primogem', v: res.primogem },
    { k: 'intertwined', v: res.intertwined },
    { k: 'acquaint', v: res.acquaint },
    { k: 'starglitter', v: res.starglitter },
  ]), [res])

  return (
    <div ref={ov.overlayRef} {...ov.overlayProps} {...backdrop}
      className="absolute inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4">
      <div className="w-full max-w-[820px] h-[86%] flex flex-col rounded-xl bg-surface-900 border border-white/10 shadow-2xl overflow-hidden">
        {/* 顶栏：标题 + 货币 + 关闭 */}
        <div className="flex items-center gap-3 px-4 py-2.5 border-b border-white/10 shrink-0">
          <UiIcon name="shop" size={16} className="text-primary-300" />
          <h3 className="text-sm font-medium text-white">商城</h3>
          <span className="text-[10px] text-white/35">请适度娱乐，理性消费</span>
          <div className="ml-auto flex items-center gap-2.5">
            {head.map(({ k, v }) => (
              <div key={k} className="flex items-center gap-1" title={CURRENCY_LABEL[k]}>
                <SimCurrencyIcon kind={k} size={15} />
                <span className="text-[11px] text-white/90 tabular-nums">{v.toLocaleString()}</span>
                {k === 'primogem' && onOpenConvert && (
                  <button
                    type="button" aria-label="创世结晶转换为原石"
                    onClick={onOpenConvert}
                    title="用创世结晶转换原石"
                    className="w-4 h-4 ml-0.5 rounded-full border border-white/25 bg-white/10 hover:bg-primary-500/35 flex items-center justify-center text-white/85"
                  >
                    <Plus className="w-2.5 h-2.5" aria-hidden="true" />
                  </button>
                )}
              </div>
            ))}
            <button type="button" onClick={onClose} aria-label="关闭商城" className="p-1 rounded hover:bg-white/10 text-white/60">
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        <div className="flex-1 flex min-h-0">
          {/* 左侧栏 */}
          <nav className="w-[132px] shrink-0 border-r border-white/10 bg-black/20 p-2 space-y-1">
            {TABS.map(t => {
              const on = tab === t.id
              return (
                <button
                  key={t.id} type="button" onClick={() => setTab(t.id)}
                  className={`w-full flex items-center gap-2 px-2.5 py-2 rounded-lg text-[11px] border transition-colors ${
                    on ? 'bg-primary-500/20 border-primary-400/45 text-primary-100'
                       : 'bg-transparent border-transparent text-white/55 hover:bg-white/10'}`}
                >
                  {t.ui
                    ? <UiIcon name={t.ui} size={14} />
                    : <t.Lucide className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />}
                  <span className="truncate">{t.label}</span>
                </button>
              )
            })}
          </nav>

          {/* 右侧内容 */}
          <div className="flex-1 min-w-0 overflow-y-auto p-4">
            {tab === 'primogem' && (
              <FateExchangeTab runtime={runtime} currency="primogem" rate={PRIMOGEM_PER_FATE} onApply={onApply} />
            )}
            {tab === 'glitter' && (
              <FateExchangeTab runtime={runtime} currency="starglitter" rate={GLITTER_PER_FATE} onApply={onApply} />
            )}
            {tab === 'genesis' && <GenesisTab runtime={runtime} onApply={onApply} />}
            {tab === 'bill' && <BillTab runtime={runtime} />}
          </div>
        </div>
      </div>
    </div>
  )
}

/**
 * 创世结晶 → 原石 转换面板（1:1）。
 * 入口是货币栏「原石」右侧的 + 按钮，商城与抽卡界面共用。
 */
export function GenesisConvertPanel({ resources, onClose, onApply }) {
  const ov = useOverlay({ open: true, onClose, label: '创世结晶转换为原石', initialFocus: 'auto' })
  const backdrop = useBackdropClose(onClose)
  const max = Math.max(0, Math.floor(resources.genesis))
  const [n, setN] = useState(Math.min(160, max))
  const v = Math.min(n, max)

  return (
    <div ref={ov.overlayRef} {...ov.overlayProps} {...backdrop}
      className="absolute inset-0 z-[60] flex items-center justify-center bg-black/60 backdrop-blur-sm p-4">
      <div className="w-full max-w-[380px] rounded-xl bg-surface-900 border border-white/10 shadow-2xl overflow-hidden">
        <div className="flex items-center justify-between px-4 py-2.5 border-b border-white/10">
          <h3 className="text-sm font-medium text-white">创世结晶 → 原石</h3>
          <button type="button" onClick={onClose} aria-label="关闭" className="p-1 rounded hover:bg-white/10 text-white/60">
            <X className="w-4 h-4" />
          </button>
        </div>
        <div className="p-4 space-y-3">
          <div className="flex items-center justify-center gap-4">
            <div className="flex items-center gap-1.5 text-xs text-white/80">
              <SimCurrencyIcon kind="genesis" size={18} />
              <span className="tabular-nums">{resources.genesis.toLocaleString()}</span>
            </div>
            <span className="text-white/25">→</span>
            <div className="flex items-center gap-1.5 text-xs text-white/80">
              <SimCurrencyIcon kind="primogem" size={18} />
              <span className="tabular-nums">{resources.primogem.toLocaleString()}</span>
            </div>
          </div>

          {max <= 0 ? (
            <p className="text-center text-[11px] text-amber-100/85 py-3">没有可用的创世结晶</p>
          ) : (
            <>
              <QuantityBar value={v} max={max} onChange={setN} label="转换数量" />
              <div className="flex items-center justify-center gap-1.5 text-xs text-white/80">
                <span className="text-white/50">消耗</span>
                <SimCurrencyIcon kind="genesis" size={16} />
                <span className="tabular-nums font-medium">{v.toLocaleString()}</span>
                <span className="text-white/30 mx-1">→</span>
                <SimCurrencyIcon kind="primogem" size={16} />
                <span className="tabular-nums font-medium">{v.toLocaleString()}</span>
              </div>
              <p className="text-[10px] text-white/35 text-center">创世结晶与原石 1:1 兑换</p>
              <div className="flex justify-center">
                <SimButton variant="primary" disabled={v <= 0} onClick={() => onApply(v)}>
                  <Check className="w-3.5 h-3.5" aria-hidden="true" />确认转换
                </SimButton>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  )
}

/** 货币栏：数字右侧带 + 的版本（原石用于打开结晶转换） */
export function CurrencyChipsWithPlus({ resources, onPlusPrimogem }) {
  const items = [
    { k: 'genesis', v: resources.genesis },
    { k: 'primogem', v: resources.primogem },
    { k: 'intertwined', v: resources.intertwined },
    { k: 'acquaint', v: resources.acquaint },
    { k: 'starglitter', v: resources.starglitter },
    { k: 'stardust', v: resources.stardust },
  ]
  return (
    <div className="flex items-center gap-2.5">
      {items.map(({ k, v }) => (
        <div key={k} className="flex items-center gap-1" title={CURRENCY_LABEL[k]}>
          <SimCurrencyIcon kind={k} size={16} />
          <span className="text-[11px] text-white/90 tabular-nums">{v.toLocaleString()}</span>
          {k === 'primogem' && onPlusPrimogem && (
            <button
              type="button" aria-label="创世结晶转换为原石" onClick={onPlusPrimogem}
              title="用创世结晶转换原石"
              className="w-4 h-4 ml-0.5 rounded-full border border-white/25 bg-white/10 hover:bg-primary-500/35 flex items-center justify-center text-white/85"
            >
              <Plus className="w-2.5 h-2.5" aria-hidden="true" />
            </button>
          )}
        </div>
      ))}
    </div>
  )
}
