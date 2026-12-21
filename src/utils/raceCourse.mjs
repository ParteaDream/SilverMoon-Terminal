// ═══════════════════════════════════════════════════════════════════════════
// 归火圣夜巡礼 · 赛道生成器
//
// 纯 JS（零 DOM 依赖）：浏览器渲染层与 Node 无头仿真测试共用同一份实现。
//
// 设计约束（保证「足够通过率」的核心）：
//   1. 每一层（chamber）的底面都是「漏斗」——从两侧墙壁向中央/偏移的缺口倾斜，
//      落在底面上的球一定会滚进缺口，不存在平地停留点。
//   2. 除终点水池外，全赛道禁止水平面：所有平台/蹦床/传送带都带 8°~22° 倾角。
//   3. 机关只允许占用局部空间（≤ 0.66 竖井宽），永远给球留下通路。
//   4. 生成后用「只许横移与下落」的有向洪水填充做可达性校验（模拟重力方向），
//      不通过的层直接重掷；连续失败则回退到必然可通的保底层。
// ═══════════════════════════════════════════════════════════════════════════

export const RACE = {
  // 窄井设计：井宽 ≈ 15 个球径，机关能横向铺满，球无法从旁边直接飘落
  shaftWidth: 460,        // 竖井内净宽（世界单位）
  wallThickness: 30,      // 侧壁视觉厚度
  ballRadius: 15,         // 球半径（球径 30）
  gravity: 1750,          // 重力加速度 px/s²
  dragK: 0.0151,          // 二次空气阻力 a = -k·|v|·v（终端速度 = √(g/k) ≈ 340）
  maxSpeed: 1250,         // 速度上限（弹射回送需要 ~1150，1/240 子步位移 5.2px 仍不穿模）
  substeps: 4,            // 每帧子步数（60fps 下 1/240 s）
  restThreshold: 52,      // 法向速度低于此值不再反弹（消除抖动）
  friction: 0.06,         // 库仑摩擦系数（越小越不容易停在圆头顶部）
  restitution: 0.34,      // 默认弹性
  chamberHeight: 620,     // 单层高度（≈ 一屏，镜头能完整跟住一层）
  chamberCount: 28,       // 层数
  preludeHeight: 300,     // 起跑加速段
  gapWidth: 96,           // 底面缺口宽度（球直径的 3.2 倍）
  funnelSlope: 0.26,      // 漏斗坡度（≈14.6°），保证球能顺畅滚入缺口
  finishOffset: 170,      // 终点线相对最后一层底面的偏移
  basinOffset: 360,       // 终点水池底面偏移
  maxRaceTime: 300,       // 硬性上限（秒），超过后强制结算
  assistStallTime: 3.0,   // 停滞判定时长（秒）——超过就该给一脚，避免观感上的「卡死」
  assistStallRadius: 62,  // 停滞判定半径：在该半径内徘徊超过时长才算卡死
  maxAssistLevel: 3,      // 达到该等级直接「夜魂转移」至本层缺口
  reworkMercy: 5,         // 同一层被流水线回送超过该次数 → 机器放行（收敛兜底）
  catchUpGap: 2,          // 领先者比最后一名多推进 N 层 → 最后一名所在层整体放行
  catchUpHold: 3.5,       // 放行后给领先者的额外缓冲（秒），避免连续触发
}

// ── 随机数 ────────────────────────────────────────────────────────────────
export function createRng(seed) {
  let a = (seed >>> 0) || 0x9e3779b9
  return function rng() {
    a |= 0
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

function rand(rng, lo, hi) { return lo + rng() * (hi - lo) }
function randInt(rng, lo, hi) { return lo + Math.floor(rng() * (hi - lo + 1)) }
function pick(rng, arr) { return arr[Math.floor(rng() * arr.length) % arr.length] }
function clamp(v, lo, hi) { return v < lo ? lo : v > hi ? hi : v }

function weightedPick(rng, items) {
  let total = 0
  for (const it of items) total += it.weight
  let r = rng() * total
  for (const it of items) {
    r -= it.weight
    if (r <= 0) return it
  }
  return items[items.length - 1]
}

// ── 碰撞体工厂 ────────────────────────────────────────────────────────────
export function seg(ax, ay, bx, by, o = {}) {
  return {
    k: 'seg', ax, ay, bx, by,
    rad: o.rad ?? 8,
    e: o.e ?? RACE.restitution,
    mu: o.mu ?? RACE.friction,
    look: o.look ?? 'stone',
    boost: o.boost ?? 0,
    svel: o.svel ?? null,
    spin: o.spin ?? null,
  }
}

export function cir(x, y, r, o = {}) {
  return {
    k: 'cir', x, y, r,
    e: o.e ?? RACE.restitution,
    mu: o.mu ?? RACE.friction,
    look: o.look ?? 'stone',
    boost: o.boost ?? 0,
    svel: o.svel ?? null,
    spin: o.spin ?? null,
  }
}

// ── 运动学机关：几何 = f(时间) ────────────────────────────────────────────
// 每个描述符都带 period（周期，秒），校验器按周期采样，物理层按仿真时间求值。
// kinematicPartsAt(desc, t, out) 会「原地填充」out 数组，避免每帧产生垃圾。

export function gearDesc(x, y, r, o = {}) {
  return {
    k: 'gear', x, y, r,
    teeth: o.teeth ?? 10,
    toothLen: o.toothLen ?? 24,
    toothRad: o.toothRad ?? 8,
    omega: o.omega ?? 2.2,
    phase: o.phase ?? 0,
    look: o.look ?? 'gear',
    period: (2 * Math.PI) / Math.abs(o.omega ?? 2.2),
  }
}

export function pendulumDesc(px, py, len, o = {}) {
  return {
    k: 'pendulum', px, py, len,
    bobR: o.bobR ?? 34,
    amp: o.amp ?? 0.62,
    freq: o.freq ?? 1.05,
    phase: o.phase ?? 0,
    look: o.look ?? 'pendulum',
    period: 1 / (o.freq ?? 1.05),
  }
}

export function rotorDesc(x, y, len, o = {}) {
  return {
    k: 'rotor', x, y, len,
    arms: o.arms ?? 2,
    armRad: o.armRad ?? 11,
    omega: o.omega ?? 1.9,
    phase: o.phase ?? 0,
    look: o.look ?? 'rotor',
    period: (2 * Math.PI) / Math.abs(o.omega ?? 1.9),
  }
}

/**
 * 往复运动平台
 * @param {'along'|'x'|'y'} axis 运动轴：along = 沿平台自身方向
 */
export function sliderDesc(ax, ay, bx, by, o = {}) {
  const freq = o.freq ?? 0.55
  const span = Math.hypot(bx - ax, by - ay)
  return {
    k: 'slider', ax, ay, bx, by,
    rad: o.rad ?? 10,
    amp: o.amp ?? span,
    axis: o.axis ?? 'along',
    wave: o.wave ?? 'sin',
    k2: o.k2 ?? 3.2,
    bias: o.bias ?? 0,
    validateAt: o.validateAt != null ? o.validateAt : null,
    freq,
    phase: o.phase ?? 0,
    look: o.look ?? 'slider',
    // 表面速度峰值 = amp * 2πf（供渲染层画残影）
    svelAmp: (o.amp ?? span) * freq * 2 * Math.PI,
    period: 1 / freq,
  }
}

/**
 * 摆动闸门：绕枢轴在「合拢 / 敞开」两个状态间翻转（方波化，保证两种状态各自稳定可读）
 * base/amp 使用画布角度（0=+x，顺时针为正）。
 * validateAt 指定「通行态」相位，可达性校验只按该相位采样。
 *
 * ⚠ 当前原型库没有使用它（物理内核与渲染层仍然完整支持，保留给后续关卡）。
 * 原因：把闸门架在洞口上，无论门板往哪边倾，球都会从门板低端滚进洞口——想挡住球
 * 就必须把门板压到离地面不足一个球径，那又会在门板与地面之间形成夹球缝；而抬高到
 * 夹不住球的高度，门板与地面之间的净距又超过球径，球直接从下面滚过去了。要再用它，
 * 请把闸门放在开阔空间里当「拍打球」，不要架在地面/洞口上方。
 */
export function flapperDesc(px, py, len, o = {}) {
  const freq = o.freq ?? 0.4
  return {
    k: 'flapper', px, py, len,
    rad: o.rad ?? 9,
    base: o.base ?? Math.PI * 1.09,
    amp: o.amp ?? -Math.PI * 0.49,
    freq,
    phase: o.phase ?? 0,
    look: o.look ?? 'door',
    k2: o.k2 ?? 3.4,
    bias: o.bias ?? 0,
    validateAt: o.validateAt ?? 0.75,
    period: 1 / freq,
  }
}

export function kinematicPartCount(desc) {
  switch (desc.k) {
    case 'gear': return 1 + desc.teeth
    case 'pendulum': return 2      // 锁链（视觉用，不参与碰撞）+ 摆锤
    case 'rotor': return desc.arms
    case 'slider': return 1
    case 'flapper': return 1
    default: return 0
  }
}

function writeSeg(out, ax, ay, bx, by, o) {
  out.k = 'seg'; out.ax = ax; out.ay = ay; out.bx = bx; out.by = by
  out.rad = o.rad ?? 8
  out.e = o.e ?? RACE.restitution
  out.mu = o.mu ?? RACE.friction
  out.look = o.look ?? 'stone'
  out.boost = o.boost ?? 0
  out.svel = o.svel ?? null
  out.spin = o.spin ?? null
  return out
}

function writeCir(out, x, y, r, o) {
  out.k = 'cir'; out.x = x; out.y = y; out.r = r
  out.e = o.e ?? RACE.restitution
  out.mu = o.mu ?? RACE.friction
  out.look = o.look ?? 'stone'
  out.boost = o.boost ?? 0
  out.svel = o.svel ?? null
  out.spin = o.spin ?? null
  return out
}

export function makePart() {
  return writeCir({}, 0, 0, 1, {})
}

/**
 * 求值机关在时刻 t 的几何。
 * @param {object} d 机关描述符
 * @param {number} t 时间（秒）
 * @param {Array} out 长度 ≥ kinematicPartCount(d) 的可复用数组
 */
export function kinematicPartsAt(d, t, out) {
  switch (d.k) {
    case 'gear': {
      const ang = d.phase + d.omega * t
      const spin = { cx: d.x, cy: d.y, omega: d.omega }
      writeCir(out[0], d.x, d.y, d.r, { look: d.look, e: 0.42, mu: 0.14, spin })
      for (let i = 0; i < d.teeth; i++) {
        const a = ang + (i / d.teeth) * Math.PI * 2
        const ca = Math.cos(a), sa = Math.sin(a)
        writeSeg(out[1 + i],
          d.x + ca * (d.r - 2), d.y + sa * (d.r - 2),
          d.x + ca * (d.r + d.toothLen), d.y + sa * (d.r + d.toothLen),
          { rad: d.toothRad, look: 'gear', e: 0.52, mu: 0.16, spin })
      }
      return out
    }
    case 'pendulum': {
      const ang = Math.PI / 2 + Math.sin(d.phase + t * d.freq * Math.PI * 2) * d.amp
      const bx = d.px + Math.cos(ang) * d.len
      const by = d.py + Math.sin(ang) * d.len
      writeSeg(out[0], d.px, d.py, bx, by, { rad: 3, look: 'chain', e: 0.2, mu: 0.1 })
      // 摆锤表面速度：绕枢轴 ω = amp * 2πf * cos(...)
      const omega = d.amp * 2 * Math.PI * d.freq * Math.cos(d.phase + t * d.freq * Math.PI * 2)
      writeCir(out[1], bx, by, d.bobR, { look: d.look, e: 0.62, mu: 0.12, spin: { cx: d.px, cy: d.py, omega } })
      return out
    }
    case 'rotor': {
      const ang = d.phase + d.omega * t
      const spin = { cx: d.x, cy: d.y, omega: d.omega }
      for (let i = 0; i < d.arms; i++) {
        const a = ang + (i / d.arms) * Math.PI * 2
        const ca = Math.cos(a), sa = Math.sin(a)
        writeSeg(out[i], d.x, d.y, d.x + ca * d.len, d.y + sa * d.len,
          { rad: d.armRad, look: d.look, e: 0.5, mu: 0.16, spin })
      }
      return out
    }
    case 'flapper': {
      const w = (d.period ? 1 / d.period : d.freq) * Math.PI * 2
      const th = d.phase + t * w
      const k = d.k2 ?? 3.4
      const s1 = Math.sin(th) - (d.bias || 0)
      const tk = Math.tanh(k)
      const u = 0.5 + 0.5 * (Math.tanh(k * s1) / tk)          // 0=合拢 1=敞开
      const sech2 = 1 - Math.tanh(k * s1) ** 2
      const dud = 0.5 * k * Math.cos(th) * sech2 / tk
      const ang = d.base + d.amp * u
      writeSeg(out[0], d.px, d.py,
        d.px + Math.cos(ang) * d.len, d.py + Math.sin(ang) * d.len,
        { rad: d.rad, look: d.look, e: 0.26, mu: 0.14, spin: { cx: d.px, cy: d.py, omega: d.amp * dud * w } })
      return out
    }
    case 'slider': {
      const w = d.freq * Math.PI * 2
      const th = d.phase + t * w
      let u, du
      if (d.wave === 'square') {
        const k = d.k2 ?? 3.2
        const s1 = Math.sin(th) - (d.bias || 0)
        const tk = Math.tanh(k)
        u = d.bias ? (Math.tanh(k * s1) / tk) : (Math.tanh(k * Math.sin(th)) / tk)
        const sech2 = 1 - Math.tanh(k * s1) ** 2
        du = k * Math.cos(th) * sech2 / tk * w
      } else {
        u = Math.sin(th)
        du = Math.cos(th) * w
      }
      const dx = d.bx - d.ax, dy = d.by - d.ay
      const len = Math.hypot(dx, dy) || 1
      let ux = 0, uy = 0
      if (d.axis === 'x') ux = 1
      else if (d.axis === 'y') uy = 1
      else { ux = dx / len; uy = dy / len }
      const ox = ux * d.amp * u, oy = uy * d.amp * u
      writeSeg(out[0], d.ax + ox, d.ay + oy, d.ax + ox + dx, d.ay + oy + dy, {
        rad: d.rad, look: d.look, e: 0.42, mu: 0.12,
        svel: { vx: ux * d.amp * du, vy: uy * d.amp * du },
      })
      return out
    }
    default:
      return out
  }
}

// ═══════════════════════════════════════════════════════════════════════════
// 装饰件（不参与碰撞）
// ═══════════════════════════════════════════════════════════════════════════
function deco(k, x, y, o = {}) {
  return { k, x, y, s: o.s ?? 1, a: o.a ?? 0, phase: o.phase ?? 0, variant: o.variant ?? 0 }
}

// ═══════════════════════════════════════════════════════════════════════════
// 关卡原型库
//
// 每个原型都必须满足同一套「不卡球」构造约束（生成后还有两道校验兜底）：
//   C1 入口走廊：入口 x 范围内、层顶往下 100px 净空（球要先落进来）。
//   C2 无平台：任何能托住球的面坡度 ≥ 0.26（≈14.6°），远大于摩擦角
//      atan(μ)=3.4°，球在斜面上停不住。
//   C3 无凸点：不出现「朝上的圆头」（胶囊端头 / 圆盘顶）——球会稳稳停在上面。
//      必要的高点用两段陡斜板拼尖顶，或把圆头埋进别的面里。
//   C4 无夹缝：任何两条碰撞面之间的净距要么 > 46px（球自由通过），要么 < 26px
//      （球根本挤不进去）；不允许出现能把球夹住的中间值。运动件的扫掠面同理。
//   C5 洞口成漏斗：地面朝出口单向汇聚，落在底面上的球一定滚进洞口。
//   C6 回送井全覆盖：回送触发区完整包住回送井内部——落进去必被弹回，不存在
//      「停在井底不动」的可能。
// ═══════════════════════════════════════════════════════════════════════════

const FLOOR_RAD = 9
const MU = RACE.friction

const LOOK = {
  floor: { rad: FLOOR_RAD, e: 0.24, mu: MU, look: 'floor' },
  hopper: { rad: 11, e: 0.2, mu: MU, look: 'hopper' },
  housing: { rad: 7, e: 0.3, mu: MU, look: 'housing' },
  divider: { rad: 6, e: 0.3, mu: MU, look: 'divider' },
  chute: { rad: 9, e: 0.24, mu: MU, look: 'chute' },
}

/** 漏斗底：两侧墙壁向洞口单向倾斜（C5） */
function funnelFloor(gapX, floorY, W, slope = RACE.funnelSlope) {
  const half = RACE.gapWidth / 2
  const out = []
  const l = gapX - half
  const r = gapX + half
  if (l > 8) out.push(seg(0, floorY - l * slope, l, floorY, LOOK.floor))
  if (r < W - 8) out.push(seg(r, floorY, W, floorY - (W - r) * slope, LOOK.floor))
  return out
}

/** 全宽接料斗：把入口落下的球汇到中段（斜坡朝井心，壁角是外凸角，不形成 V 形槽） */
function catchHopper(yTop, yBot, L, R, W) {
  return [
    seg(0, yTop, L, yBot, LOOK.hopper),
    seg(W, yTop, R, yBot, LOOK.hopper),
  ]
}

/** 井壁：顶端与料斗末端重合（拼成外凸角，不留凹槽） */
function shaftWalls(L, R, topY, endY) {
  return [
    seg(L, topY, L, endY, LOOK.housing),
    seg(R, topY, R, endY, LOOK.housing),
  ]
}

// ── 井内工位（小型机关，永不堵死通道）──────────────────────────────────────

/** 贴壁压辊 */
function stRoller(rng, L, R, y, side) {
  const r = rand(rng, 15, 20)
  const x = side < 0 ? L + 11 : R - 11
  return {
    statics: [],
    kinematics: [gearDesc(x, y, r, {
      teeth: randInt(rng, 7, 9), toothLen: 7, toothRad: 6,
      omega: (side < 0 ? 1 : -1) * rand(rng, 2.4, 4.2),
      phase: rng() * TAU,
    })],
    fields: [],
    decor: [deco('glyph', x, y, { s: 0.42, phase: rng() * 6.28 })],
    tag: 'roller', name: '压辊', height: (r + 16) * 2 + 10,
  }
}

/** 侧吹喷嘴（风场不阻挡，只改轨迹） */
function stBlower(rng, L, R, y, side) {
  const h = rand(rng, 56, 74)
  const bx = side < 0 ? L - 9 : R + 9
  const reach = R - L + 26
  return {
    statics: [cir(bx, y + h * 0.4, 15, { e: 0.35, mu: 0.2, look: 'fanbody' })],
    kinematics: [],
    fields: [{
      k: 'wind', x: side < 0 ? L - 6 : L - 20, y, w: reach, h,
      ax: side * rand(rng, 620, 860), ay: 0, look: 'wind',
    }],
    decor: [deco('fan', bx, y + h * 0.4, { s: 0.6, a: side > 0 ? 0 : Math.PI })],
    tag: 'blower', name: '风选', height: h + 14,
  }
}

/** 导向钉（半径 ≤ 10，凸点极小） */
function stPins(rng, L, R, y) {
  const side = rng() < 0.5 ? -1 : 1
  const r = rand(rng, 8, 10)
  return {
    statics: [
      cir(side < 0 ? L + 14 : R - 14, y, r, { e: 0.62, mu: 0.04, look: 'peg' }),
      cir(side < 0 ? R - 14 : L + 14, y + 30, r, { e: 0.62, mu: 0.04, look: 'peg' }),
    ],
    kinematics: [], fields: [], decor: [],
    tag: 'pins', name: '导向', height: 74,
  }
}

const STATIONS = [
  { id: 'roller', weight: 2.0, build: stRoller },
  { id: 'blower', weight: 1.6, build: stBlower },
  { id: 'pins', weight: 1.4, build: stPins },
]

/** 在井内摆放 1~2 个工位（彼此留足 46px 以上净距） */
function fillShaft(rng, L, R, yTop, yBot, maxCount = 2) {
  const statics = [], kinematics = [], fields = [], decor = [], tags = [], names = []
  let y = yTop
  const count = rng() < 0.5 ? 1 : 2
  for (let i = 0; i < Math.min(count, maxCount); i++) {
    const st = weightedPick(rng, STATIONS)
    const side = rng() < 0.5 ? -1 : 1
    const built = st.build(rng, L, R, y, side)
    if (y + built.height > yBot) break
    statics.push(...built.statics)
    kinematics.push(...built.kinematics)
    fields.push(...built.fields)
    decor.push(...built.decor)
    tags.push(built.tag); names.push(built.name)
    y += built.height + rand(rng, 28, 46)
  }
  return { statics, kinematics, fields, decor, tags, names }
}

// ── 各原型 ────────────────────────────────────────────────────────────────

/** ① 落石井：接料斗 → 短井 + 工位 → 漏斗底 → 单缺口（难度 1） */
function buildDrop(rng, ctx) {
  const { y0, y1, W } = ctx
  const halfW = 72
  const cx = clamp((ctx.entryX0 + ctx.entryX1) / 2 + rand(rng, -70, 70), halfW + 26, W - halfW - 26)
  const L = cx - halfW, R = cx + halfW
  const shaftEnd = y0 + 438
  const statics = catchHopper(y0 + 110, y0 + 250, L, R, W)
  statics.push(...shaftWalls(L, R, y0 + 250, shaftEnd))
  const works = fillShaft(rng, L, R, y0 + 268, shaftEnd - 74, 2)
  const gapX = clamp(cx + rand(rng, -76, 76), 112, W - 112)
  statics.push(...funnelFloor(gapX, y1, W))
  return {
    statics: [...statics, ...works.statics],
    kinematics: works.kinematics, fields: works.fields,
    decor: [...works.decor, deco('rune', cx, y0 + 486, { s: 0.6, phase: rng() * 6.28 })],
    tags: works.tags.length ? works.tags : ['plain'], names: works.names,
    gapX, exit0: gapX - RACE.gapWidth / 2, exit1: gapX + RACE.gapWidth / 2,
    name: '落石井', diff: 1,
  }
}

/** ② 回旋坡道：全宽交替斜板，球逐级折返（难度 2） */
function buildZigzag(rng, ctx) {
  const { y0, y1, W } = ctx
  const statics = [], decor = []
  const slope = rand(rng, 0.30, 0.36)
  const inset = rand(rng, 88, 124)
  const runLen = W - inset
  const drop = runLen * slope
  let y = y0 + 150
  let lastDir = 0
  let n = 0
  while (y + drop < y1 - 132 && n < 3) {
    const right = n % 2 === 0
    const x0 = right ? 0 : W
    const x1 = right ? W - inset : inset
    statics.push(seg(x0, y, x1, y + drop, LOOK.chute))
    decor.push(deco('rune', (x0 + x1) / 2, y + drop * 0.5 - 26, { s: 0.45, phase: rng() * 6.28 }))
    lastDir = right ? 1 : -1
    y += drop + rand(rng, 120, 148)
    n++
  }
  const gapX = clamp(lastDir > 0 ? W * rand(rng, 0.6, 0.76) : W * rand(rng, 0.24, 0.4), 112, W - 112)
  statics.push(...funnelFloor(gapX, y1, W))
  return {
    statics, kinematics: [], fields: [], decor,
    tags: ['zigzag'], names: ['回旋坡道'],
    gapX, exit0: gapX - RACE.gapWidth / 2, exit1: gapX + RACE.gapWidth / 2,
    name: '回旋坡道', diff: 2,
  }
}

/** ③ 齿轮丛林：成排同向转动的齿轮（球落上去会被甩开，停不住）（难度 2） */
function buildGearField(rng, ctx) {
  const { y0, y1, W } = ctx
  const gapX = clamp(W * 0.5 + rand(rng, -70, 70), 112, W - 112)
  const statics = funnelFloor(gapX, y1, W)
  const kinematics = [], decor = []
  const rows = rng() < 0.55 ? 2 : 3
  const cols = 3
  const span = W - 200            // 齿轮排布宽度（两侧各留 100）
  const gapXStep = span / (cols - 1)
  let y = y0 + 208
  const dir = rng() < 0.5 ? 1 : -1
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const x = 100 + gapXStep * c + rand(rng, -10, 10)
      const rad = rand(rng, 13, 17)
      kinematics.push(gearDesc(x, y, rad, {
        teeth: randInt(rng, 6, 8), toothLen: 6, toothRad: 5,
        omega: dir * rand(rng, 2.4, 4.2), phase: rng() * TAU,
      }))
      decor.push(deco('glyph', x, y, { s: 0.36, phase: rng() * 6.28 }))
    }
    y += rand(rng, 136, 164)
  }
  return {
    statics, kinematics, fields: [], decor,
    tags: ['gearfield'], names: ['齿轮丛林'],
    gapX, exit0: gapX - RACE.gapWidth / 2, exit1: gapX + RACE.gapWidth / 2,
    name: '齿轮丛林', diff: 2,
  }
}

/** ④ 摆锤回廊：空井里悬挂的摆锤把球打散（难度 3） */
function buildGallery(rng, ctx) {
  const { y0, y1, W } = ctx
  const gapX = clamp(W * 0.5 + rand(rng, -90, 90), 112, W - 112)
  const statics = funnelFloor(gapX, y1, W)
  const kinematics = [], decor = [], fields = []
  const n = rng() < 0.5 ? 2 : 3
  const anchorY = y0 + 168
  const used = []
  for (let i = 0; i < n; i++) {
    const ax = clamp(((i + 0.5) / n) * W + rand(rng, -24, 24), 96, W - 96)
    const len = rand(rng, 116, 152)
    const bobR = rand(rng, 24, 30)
    const amp = rand(rng, 0.5, 0.78)
    const sweep = len * Math.sin(amp) + bobR
    // C4：摆锤扫掠面与侧壁之间只留 <26px（球挤不进去）
    if (ax - sweep < 24 || ax + sweep > W - 24) continue
    if (used.some(u => Math.abs(u - ax) < 104)) continue
    used.push(ax)
    kinematics.push(pendulumDesc(ax, anchorY, len, {
      bobR, amp, freq: rand(rng, 0.85, 1.25), phase: rng() * TAU,
    }))
    // 吊点座：正上方就是摆动链条，球停不住
    statics.push(cir(ax, anchorY, 10, { e: 0.3, mu: MU, look: 'peg' }))
    decor.push(deco('spark', ax, anchorY - 30, { s: 0.9, phase: rng() * 6.28 }))
  }
  if (used.length && rng() < 0.45) {
    const side = rng() < 0.5 ? -1 : 1
    fields.push({
      k: 'wind', x: side < 0 ? 0 : W - 150, y: y0 + 300, w: 150, h: 190,
      ax: side * 300, ay: 0, look: 'wind',
    })
  }
  return {
    statics, kinematics, fields, decor,
    tags: ['pendulum'], names: ['摆锤回廊'],
    gapX, exit0: gapX - RACE.gapWidth / 2, exit1: gapX + RACE.gapWidth / 2,
    name: '摆锤回廊', diff: 3,
  }
}

/** ⑤ 碾磨机：侧壁大齿轮 + 中央风车（难度 3） */
function buildMill(rng, ctx) {
  const { y0, y1, W } = ctx
  const gapX = clamp(W * 0.5 + rand(rng, -70, 70), 112, W - 112)
  const statics = funnelFloor(gapX, y1, W)
  const kinematics = [], decor = []
  const wheelY = y0 + 306
  const rad = rand(rng, 36, 44)
  for (const side of [-1, 1]) {
    const x = side < 0 ? rad - 16 : W - rad + 16
    // 转向必须让「靠墙一侧的齿面朝井心走」：否则齿面会把球往墙上带，
    // 球会被夹在侧壁与齿面之间原地打转（实测卡顿点）。
    kinematics.push(gearDesc(x, wheelY, rad, {
      teeth: randInt(rng, 9, 11), toothLen: 13, toothRad: 8,
      omega: -side * rand(rng, 1.5, 2.1), phase: rng() * TAU,
    }))
    decor.push(deco('rune', side < 0 ? 20 : W - 20, wheelY - rad - 40, { s: 0.7, phase: rng() * 6.28 }))
  }
  const armLen = rand(rng, 54, 62)
  kinematics.push(rotorDesc(W / 2, y0 + 470, armLen, {
    arms: rng() < 0.5 ? 2 : 3, armRad: 10,
    omega: (rng() < 0.5 ? 1 : -1) * rand(rng, 1.7, 2.4), phase: rng() * TAU,
  }))
  return {
    statics, kinematics, fields: [], decor,
    tags: ['mill'], names: ['碾磨机'],
    gapX, exit0: gapX - RACE.gapWidth / 2, exit1: gapX + RACE.gapWidth / 2,
    name: '碾磨机', diff: 3,
  }
}

/** ⑥ 双级漏斗：上层漏斗 → 中层洞口 → 下层漏斗 → 出口（难度 2） */
function buildTwoStage(rng, ctx) {
  const { y0, y1, W } = ctx
  const midY = y0 + 344
  const midX = clamp((ctx.entryX0 + ctx.entryX1) / 2 + rand(rng, -70, 70), 112, W - 112)
  const gapX = clamp(W - midX + rand(rng, -46, 46), 112, W - 112)
  const statics = [
    ...funnelFloor(midX, midY, W, rand(rng, 0.3, 0.4)),
    ...funnelFloor(gapX, y1, W),
  ]
  const kinematics = []; const decor = []
  // 中层侧壁挂两台压辊，让上层漏斗的下滑不再单调
  for (const side of [-1, 1]) {
    if (rng() < 0.45) continue
    const x = side < 0 ? 30 : W - 30
    kinematics.push(gearDesc(x, midY - 62, rand(rng, 14, 18), {
      teeth: randInt(rng, 6, 8), toothLen: 6, toothRad: 5,
      omega: side * rand(rng, 2.2, 3.6), phase: rng() * TAU,
    }))
    decor.push(deco('glyph', x, midY - 62, { s: 0.4, phase: rng() * 6.28 }))
  }
  decor.push(deco('rune', midX, midY + 30, { s: 0.6, phase: rng() * 6.28 }))
  return {
    statics, kinematics, fields: [], decor,
    tags: ['twostage'], names: ['双级漏斗'],
    gapX, exit0: gapX - RACE.gapWidth / 2, exit1: gapX + RACE.gapWidth / 2,
    name: '双级漏斗', diff: 2,
  }
}

/** ⑦ 分流回送机：分料风车 → 左半出口 / 右半回送井（难度 3，回送来源） */
function buildSorter(rng, ctx) {
  const { y0, y1, W } = ctx
  const halfW = 72
  const cx = clamp((ctx.entryX0 + ctx.entryX1) / 2 + rand(rng, -44, 44), 168, W - 168)
  const L = cx - halfW, R = cx + halfW
  const exitW = rand(rng, 148, 164)
  const retW = rand(rng, 132, 148)
  const openL = cx - exitW
  const openR = cx + retW
  const statics = []
  statics.push(seg(0, y1 - openL * RACE.funnelSlope, openL, y1, LOOK.floor))
  statics.push(seg(openR, y1, W, y1 - (W - openR) * RACE.funnelSlope, LOOK.floor))
  // 分界柱：柱顶埋到层底标高以下 14px（C3：球不可能停在上面）
  statics.push(seg(cx, y1 + 14, cx, y1 + 150, LOOK.divider))
  statics.push(...catchHopper(y0 + 110, y0 + 232, L, R, W))
  const shaftEnd = y1 - 216
  statics.push(...shaftWalls(L, R, y0 + 232, shaftEnd))
  const works = fillShaft(rng, L, R, y0 + 250, shaftEnd - 84, 1)
  const kinematics = [...works.kinematics]
  kinematics.push(rotorDesc(cx, y1 - 96, 66, {
    arms: 2, armRad: 10, omega: (rng() < 0.5 ? 1 : -1) * rand(rng, 1.9, 2.6), phase: rng() * TAU,
  }))
  const relaunchers = [{
    chamber: ctx.index,
    x0: cx - 2, x1: Math.min(W - 4, openR + 6),
    y0: y1 - 82, y1: y1 + 190,
    targetX: (ctx.entryX0 + ctx.entryX1) / 2 || cx,
    targetY: y0 + 46,
    speed: 1150,
    passX: cx - exitW * 0.5, passY: y1 - 46,
  }]
  return {
    statics: [...statics, ...works.statics],
    kinematics, fields: works.fields,
    decor: [...works.decor, deco('rune', openR + 20, y1 - 138, { s: 0.7, phase: rng() * 6.28 })],
    tags: ['sorter', ...works.tags], names: ['分流回送机', ...works.names],
    gapX: (openL + cx) / 2, exit0: openL, exit1: cx,
    relaunchers,
    name: '分流回送机', diff: 3,
  }
}

/** ⑧ 往复滑台：斜滑台来回送球，落下后由固定斜板导向洞口（难度 2） */
function buildLift(rng, ctx) {
  const { y0, y1, W } = ctx
  const gapX = clamp(W * 0.5 + rand(rng, -60, 60), 112, W - 112)
  const statics = funnelFloor(gapX, y1, W)
  const kinematics = [], decor = []
  const dir = rng() < 0.5 ? 1 : -1        // +1：滑台高的一头在左
  const slope = rand(rng, 0.32, 0.4)
  const len = 190
  const xa = dir > 0 ? 118 : W - 118 - len
  const xb = xa + len
  const ya = y0 + 226
  const yb = ya + len * slope
  const amp = rand(rng, 34, 52)
  kinematics.push(sliderDesc(xa, ya, xb, yb, {
    rad: 11, amp, axis: 'along', freq: rand(rng, 0.42, 0.6), phase: rng() * TAU,
    look: 'belt',
  }))
  // 固定斜板：把球导向层底漏斗
  const shelfRight = dir < 0
  const sx0 = shelfRight ? W : 0
  const sx1 = shelfRight ? 104 : W - 104
  const sy = y0 + 400
  statics.push(seg(sx0, sy, sx1, sy + Math.abs(sx1 - sx0) * 0.32, LOOK.chute))
  decor.push(deco('rune', (sx0 + sx1) / 2, sy - 28, { s: 0.5, phase: rng() * 6.28 }))
  return {
    statics, kinematics, fields: [], decor,
    tags: ['lift'], names: ['往复滑台'],
    gapX, exit0: gapX - RACE.gapWidth / 2, exit1: gapX + RACE.gapWidth / 2,
    name: '往复滑台', diff: 2,
  }
}

/** 原型表：weight 决定出现频率，diff 为难度分级（1 轻松 / 2 中等 / 3 困难） */
const ARCHETYPES = [
  { id: 'drop', weight: 2.0, diff: 1, build: buildDrop },
  { id: 'zigzag', weight: 2.2, diff: 2, build: buildZigzag },
  { id: 'gearfield', weight: 1.7, diff: 2, build: buildGearField },
  { id: 'gallery', weight: 1.5, diff: 3, build: buildGallery },
  { id: 'mill', weight: 1.5, diff: 3, build: buildMill },
  { id: 'twostage', weight: 1.8, diff: 2, build: buildTwoStage },
  { id: 'sorter', weight: 1.7, diff: 3, build: buildSorter },
  { id: 'lift', weight: 1.3, diff: 2, build: buildLift },
]

export const ARCHETYPE_IDS = ARCHETYPES.map(a => a.id)

/**
 * 排出整条赛道的原型序列（难度曲线 + 结构多样性 + 回送机保底）。
 *   · 开局 2 层、结尾 3 层只用难度 ≤2 的原型，中段才放开高难度
 *   · 相邻两层不重复，尽量铺开种类
 *   · 中段固定安排 2~3 层「分流回送机」，保证「被判不合格弹回起点」的戏份存在
 */
export function planArchetypes(rng, chambers) {
  const sorters = clamp(Math.round(chambers / 9), 2, 3)
  const forced = new Set()
  if (sorters === 2) {
    forced.add(Math.round(chambers * 0.38))
    forced.add(Math.round(chambers * 0.74))
  } else {
    forced.add(Math.round(chambers * 0.22))
    forced.add(Math.round(chambers * 0.52))
    forced.add(Math.round(chambers * 0.82))
  }
  const plan = []
  let lastId = ''
  const seen = new Map()
  for (let i = 0; i < chambers; i++) {
    if (forced.has(i)) {
      plan.push('sorter')
      seen.set('sorter', (seen.get('sorter') || 0) + 1)
      lastId = 'sorter'
      continue
    }
    const t = i / Math.max(1, chambers - 1)
    const ceiling = (i < 2 || i > chambers - 4) ? 2 : 3
    const items = ARCHETYPES
      .filter(a => a.diff <= ceiling && a.id !== lastId && a.id !== 'sorter')
      .map(a => ({
        ...a,
        // 高难度原型在中段权重更高；出现次数少的原型加权，保证种类铺开
        weight: a.weight
          * (a.diff >= 3 ? (t > 0.15 && t < 0.85 ? 1.3 : 0.25) : 1)
          * (1 + 1.2 / (1 + (seen.get(a.id) || 0))),
      }))
    const picked = weightedPick(rng, items)
    plan.push(picked.id)
    seen.set(picked.id, (seen.get(picked.id) || 0) + 1)
    lastId = picked.id
  }
  return plan
}

const ARCH_BY_ID = Object.fromEntries(ARCHETYPES.map(a => [a.id, a]))

// ═══════════════════════════════════════════════════════════════════════════
// 可达性校验：只允许「横向 + 下落」的有向洪水填充
// 这是「通过率」的硬保证 —— 只要校验通过，就存在一条仅靠重力即可走完的路径。
// ═══════════════════════════════════════════════════════════════════════════

const VALIDATE_CELL = 15
// 入口净空走廊高度：球从上一层缺口落下后必须无阻碍地直落这么远，
// 否则蹦床 / 壁架会把它直接弹回缺口，形成永久循环。
const ENTRY_CORRIDOR = 100

function rasterizeCapsule(blocked, cols, rows, gx0, gy0, cell, ax, ay, bx, by, rad) {
  const minX = Math.min(ax, bx) - rad, maxX = Math.max(ax, bx) + rad
  const minY = Math.min(ay, by) - rad, maxY = Math.max(ay, by) + rad
  const c0 = Math.max(0, Math.floor((minX - gx0) / cell))
  const c1 = Math.min(cols - 1, Math.ceil((maxX - gx0) / cell))
  const r0 = Math.max(0, Math.floor((minY - gy0) / cell))
  const r1 = Math.min(rows - 1, Math.ceil((maxY - gy0) / cell))
  const dx = bx - ax, dy = by - ay
  const l2 = dx * dx + dy * dy
  for (let r = r0; r <= r1; r++) {
    const py = gy0 + (r + 0.5) * cell
    for (let c = c0; c <= c1; c++) {
      const px = gx0 + (c + 0.5) * cell
      let t = 0
      if (l2 > 1e-9) t = clamp(((px - ax) * dx + (py - ay) * dy) / l2, 0, 1)
      const qx = ax + dx * t, qy = ay + dy * t
      const ddx = px - qx, ddy = py - qy
      if (ddx * ddx + ddy * ddy < rad * rad) blocked[r * cols + c] = 1
    }
  }
}

function rasterizeCircle(blocked, cols, rows, gx0, gy0, cell, cx, cy, rad) {
  const c0 = Math.max(0, Math.floor((cx - rad - gx0) / cell))
  const c1 = Math.min(cols - 1, Math.ceil((cx + rad - gx0) / cell))
  const r0 = Math.max(0, Math.floor((cy - rad - gy0) / cell))
  const r1 = Math.min(rows - 1, Math.ceil((cy + rad - gy0) / cell))
  const rad2 = rad * rad
  for (let r = r0; r <= r1; r++) {
    const py = gy0 + (r + 0.5) * cell
    for (let c = c0; c <= c1; c++) {
      const px = gx0 + (c + 0.5) * cell
      const ddx = px - cx, ddy = py - cy
      if (ddx * ddx + ddy * ddy < rad2) blocked[r * cols + c] = 1
    }
  }
}

/**
 * 校验单层：入口（上一层缺口）→ 出口（本层缺口）是否存在「只横移/下落」通路。
 * @returns {{ok:boolean, pathLen:number, reason:string}}
 */
export function validateChamber(chamber, opt) {
  const W = opt.W ?? RACE.shaftWidth
  const ballR = opt.ballR ?? RACE.ballRadius
  const { y0, y1, gapX } = opt
  const cell = VALIDATE_CELL
  const cols = Math.ceil(W / cell)
  const rows = Math.ceil((y1 - y0) / cell) + 1
  const blocked = new Uint8Array(cols * rows)

  // 出口洞口半宽：默认标准洞口，回送机这类宽洞口由调用方传入 gapW
  const half = Math.max(10, (opt.gapW ?? RACE.gapWidth) / 2 - 6)

  const paint = (parts, dilate) => {
    for (const p of parts) {
      if (p.k === 'seg') {
        // 链条等纯视觉部件不参与校验
        if (p.look === 'chain') continue
        rasterizeCapsule(blocked, cols, rows, 0, y0, cell, p.ax, p.ay, p.bx, p.by, p.rad + dilate)
      } else if (p.k === 'cir') {
        rasterizeCircle(blocked, cols, rows, 0, y0, cell, p.x, p.y, p.r + dilate)
      }
    }
  }

  paint(chamber.statics, ballR)
  // 侧壁（球心必须在 [ballR, W-ballR] 内）
  const cEdge = Math.ceil(ballR / cell)
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cEdge; c++) {
      blocked[r * cols + c] = 1
      blocked[r * cols + (cols - 1 - c)] = 1
    }
  }
  // 机关按运动周期采样：扫掠范围内全部标记为阻挡（保守，确保静止区域一定安全）
  const SAMPLES = 12
  for (const d of chamber.kinematics) {
    const n = kinematicPartCount(d)
    const parts = new Array(n).fill(null).map(() => makePart())
    const period = d.period || 1
    if (d.validateAt != null) {
      // 阀门类机关（活动盖板）：只校验「通行态」相位，否则开关并集必然把路堵死。
      // 失败分支由物理层兜底送回起点，不要求几何连通。
      kinematicPartsAt(d, d.validateAt * period, parts)
      paint(parts, ballR)
      continue
    }
    for (let s = 0; s < SAMPLES; s++) {
      kinematicPartsAt(d, (s / SAMPLES) * period, parts)
      paint(parts, ballR)
    }
  }
  // 力场不阻挡（风只改变轨迹，不会困死）

  // 有向 BFS：允许 左 / 右 / 下
  const startRow = 0
  const entry0 = Math.max(0, Math.floor((opt.entryX0 ?? 0) / cell))
  const entry1 = Math.min(cols - 1, Math.ceil((opt.entryX1 ?? W) / cell))
  const visited = new Int32Array(cols * rows).fill(-1)
  const queue = new Int32Array(cols * rows)
  let qh = 0, qt = 0
  for (let c = entry0; c <= entry1; c++) {
    const idx = startRow * cols + c
    if (!blocked[idx] && visited[idx] < 0) { visited[idx] = 0; queue[qt++] = idx }
  }
  if (qt === 0) return { ok: false, pathLen: -1, reason: 'entry-blocked' }

  const exitC0 = Math.max(0, Math.floor((gapX - half) / cell))
  const exitC1 = Math.min(cols - 1, Math.ceil((gapX + half) / cell))
  let best = -1
  while (qh < qt) {
    const idx = queue[qh++]
    const r = (idx / cols) | 0
    const c = idx - r * cols
    const d = visited[idx]
    if (r >= rows - 2 && c >= exitC0 && c <= exitC1) {
      best = d
      break
    }
    // 左
    if (c > 0) { const n = idx - 1; if (!blocked[n] && visited[n] < 0) { visited[n] = d + 1; queue[qt++] = n } }
    // 右
    if (c < cols - 1) { const n = idx + 1; if (!blocked[n] && visited[n] < 0) { visited[n] = d + 1; queue[qt++] = n } }
    // 下
    if (r < rows - 1) { const n = idx + cols; if (!blocked[n] && visited[n] < 0) { visited[n] = d + 1; queue[qt++] = n } }
  }
  if (best < 0) return { ok: false, pathLen: -1, reason: 'unreachable', pockets: 0 }

  // ── 入口走廊必须净空 ──
  // 球从上一层缺口落下后必须有一段无阻碍的直落区，否则蹦床之类会把球直接
  // 弹回缺口，形成永久循环。
  const CORRIDOR = ENTRY_CORRIDOR
  const cc0 = Math.max(cEdge, Math.floor(((opt.entryX0 ?? 0) - 10) / cell))
  const cc1 = Math.min(cols - 1 - cEdge, Math.ceil(((opt.entryX1 ?? W) + 10) / cell))
  const cr1 = Math.min(rows - 1, Math.floor(CORRIDOR / cell))
  for (let r = 0; r <= cr1 && cc0 <= cc1; r++) {
    for (let c = cc0; c <= cc1; c++) {
      if (blocked[r * cols + c]) return { ok: false, pathLen: best, reason: 'corridor-blocked', pockets: 0 }
    }
  }

  // ── 口袋检测 ──
  // 左右下三个方向全被堵死的可达空格 = 球可能永久停驻的「死点」。
  // 机器层有回送滑道/弹射坑等刻意保留的凹角，容许 ≤2 个；再多说明布局有问题。
  let pockets = 0
  for (let r = 0; r < rows - 2; r++) {
    for (let c = 1; c < cols - 1; c++) {
      const idx = r * cols + c
      if (blocked[idx] || visited[idx] < 0) continue
      if (blocked[idx - 1] && blocked[idx + 1] && blocked[idx + cols]) pockets++
    }
  }
  return { ok: pockets <= 2, pathLen: best, reason: pockets > 2 ? 'pocket' : 'ok', rows, pockets }
}

// ═══════════════════════════════════════════════════════════════════════════
// 静止点扫描：解析地形 + 「只滚不跳」模拟
//
// 洪水填充只保证「存在一条重力通路」，不保证「球不会停在半路」。这里直接模拟
// 一颗球从层顶各个横向位置落下后会滚到哪里：
//   · 能滚进洞口 / 回送井 → 通过
//   · 滚到某个位置后两侧都不再下降（平地、浅槽、被竖壁挡住的死角）→ 判为静止点
// 判定下降的门槛是摩擦角（μ=0.06 → 3.4°），比几何坡度判定严格得多。
// ═══════════════════════════════════════════════════════════════════════════

const ROLL_STEP = 2            // 横向采样步长
const ROLL_MU = 0.08           // 判定「会下滑」的最小坡度（略高于真实摩擦系数）

/** 收集某个 x 处所有碰撞体「球心可停留 y」（= 膨胀后的顶面） */
function surfacesAt(parts, x, R) {
  const out = []
  for (let i = 0; i < parts.length; i++) {
    const s = parts[i]
    if (s.k === 'seg') {
      const dx = s.bx - s.ax, dy = s.by - s.ay
      const l2 = dx * dx + dy * dy
      let t = 0
      if (l2 > 1e-9) t = clamp(((x - s.ax) * dx) / l2, 0, 1)
      const px = s.ax + dx * t
      const d = Math.abs(px - x)
      const rr = s.rad + R
      if (d >= rr) continue
      out.push(s.ay + dy * t - Math.sqrt(rr * rr - d * d))
    } else {
      const rr = s.r + R
      const d = Math.abs(x - s.x)
      if (d >= rr) continue
      out.push(s.y - Math.sqrt(rr * rr - d * d))
    }
  }
  out.sort((a, b) => a - b)
  return out
}

/**
 * 从 (x0, yTop) 放开一颗球，看它最终停在哪里。
 * @returns {{ok:boolean, x:number, y:number, exit?:boolean, zone?:boolean}}
 */
function rollFrom(profile, x0, yTop, W, holes, zones) {
  let x = clamp(x0, 0, W)
  let y = support(profile, x, yTop)
  if (y == null) return { ok: true, x, y: yTop, exit: true }
  for (let iter = 0; iter < 3000; iter++) {
    let bestY = y, bestX = x, exitAt = -1
    for (const dir of [-1, 1]) {
      const nx = x + dir * ROLL_STEP
      if (nx < 0 || nx > W) continue
      // 逐 1px 检查中间位置：竖壁会把球挡回去
      let blockedPath = false
      for (let k = 1; k <= ROLL_STEP; k++) {
        const mx = x + dir * k
        const ms = support(profile, mx, y - 1)
        if (ms == null) break                     // 中间就是洞口 → 直接掉进去
        if (ms > y + 1) { blockedPath = true; break }
      }
      if (blockedPath) continue
      const ny = support(profile, nx, y - 1)
      if (ny == null) { exitAt = nx; break }       // 邻格没有支撑 → 滚出洞口
      if (ny - y > ROLL_STEP * ROLL_MU && ny > bestY) { bestY = ny; bestX = nx }
    }
    if (exitAt >= 0) {
      if (inRanges(exitAt, zones)) return { ok: true, x: exitAt, y, zone: true }
      return { ok: true, x: exitAt, y, exit: true }
    }
    if (bestX === x) {
      // 滚不动了：若所在位置已被回送井触发区覆盖则安全，否则视为静止点
      if (inZones(zones, x, y)) return { ok: true, x, y, zone: true }
      if (inRanges(x, holes)) return { ok: true, x, y, exit: true }
      return { ok: false, x, y }
    }
    x = bestX; y = bestY
  }
  return { ok: false, x, y }
}

function support(profile, x, yMin) {
  const list = profile[Math.round(clamp(x, 0, profile.length - 1))]
  if (!list || !list.length) return null
  for (let i = 0; i < list.length; i++) if (list[i] >= yMin - 0.001) return list[i]
  return null
}

function inRanges(x, ranges) {
  if (!ranges) return false
  for (const r of ranges) if (x >= r[0] && x <= r[1]) return true
  return false
}

function inZones(zones, x, y) {
  if (!zones) return false
  for (const z of zones) if (x >= z.x0 && x <= z.x1 && y >= z.y0 && y <= z.y1) return true
  return false
}

/**
 * 校验单层的「无静止点」。
 * @param {object} chamber { statics, relaunchers }
 * @param {object} opt { W, y0, y1, holes:[[x0,x1]...] }
 */
export function validateRestPoints(chamber, opt) {
  const W = opt.W ?? RACE.shaftWidth
  const { y0, y1 } = opt
  const holes = opt.holes || []
  const zones = chamber.relaunchers || []
  // 只取本层范围内的静态件（运动件始终在动，不会永久托住球）
  const parts = chamber.statics.filter(s => {
    const ys = s.k === 'seg' ? [s.ay, s.by] : [s.y]
    return ys.some(v => v > y0 - 260 && v < y1 + 2000) && ys.some(v => v < y1 + 30 && v > y0 - 400)
  })
  const n = Math.ceil(W / ROLL_STEP) + 1
  const profile = new Array(n)
  for (let i = 0; i < n; i++) profile[i] = surfacesAt(parts, i * ROLL_STEP, RACE.ballRadius)
  // 从层顶一排横向起点分别放球
  const bad = []
  for (let i = 1; i < n - 1; i++) {
    const r = rollFrom(profile, i * ROLL_STEP, y0 + 4, W, holes, zones)
    if (!r.ok) bad.push({ x: +r.x.toFixed(1), y: +(r.y - y0).toFixed(1) })
  }
  return { ok: bad.length === 0, bad }
}

// ═══════════════════════════════════════════════════════════════════════════
// 整条赛道生成
// ═══════════════════════════════════════════════════════════════════════════

function hashSeed(seed, i, k) {
  let h = (seed ^ 0x9e3779b9) >>> 0
  h = Math.imul(h ^ (i + 0x85ebca6b), 0xc2b2ae35) >>> 0
  h = Math.imul(h ^ (k + 0x27d4eb2f), 0x165667b1) >>> 0
  return h >>> 0
}

export function generateCourse({ seed = 20240828, chambers = RACE.chamberCount } = {}) {
  const W = RACE.shaftWidth
  const CH = RACE.chamberHeight
  const prelude = RACE.preludeHeight
  const rootRng = createRng(seed)
  const statics = []
  const kinematics = []
  const fields = []
  const decor = []
  const chambersInfo = []
  const report = { attempts: 0, fallbacks: 0, pathLens: [], names: [], reasons: {} }

  // 预赛段：纯竖直井道，让 7 颗球同时加速
  for (let i = 0; i < 4; i++) {
    decor.push(deco('banner', W * (0.16 + i * 0.23), 92 + (i % 2) * 46, { s: 1, variant: i % 3 }))
  }
  decor.push(deco('gate', W * 0.5, 66, { s: 1 }))

  const floorYs = []
  const gapXs = []
  const chamberExit = []
  const relaunchers = []
  const plan = planArchetypes(rootRng, chambers)

  for (let i = 0; i < chambers; i++) {
    const y0 = prelude + i * CH
    const y1 = y0 + CH
    // 上一层出口洞口的实际横向范围 = 本层入口走廊
    const entryX0 = i === 0 ? 60 : Math.max(0, chamberExit[i - 1][0])
    const entryX1 = i === 0 ? W - 60 : Math.min(W, chamberExit[i - 1][1])
    let chosen = null
    let v = null
    let vRest = null
    for (let attempt = 0; attempt < 14 && !chosen; attempt++) {
      const rng = createRng(hashSeed(seed, i * 131 + attempt, 17))
      const arch = ARCH_BY_ID[plan[i]] || ARCH_BY_ID.drop
      const built = arch.build(rng, { y0, y1, W, entryX0, entryX1, index: i })
      if (built.exit0 == null) continue
      built.archetypeId = arch.id
      const gapCenter = (built.exit0 + built.exit1) / 2
      const r = validateChamber(
        { statics: built.statics, kinematics: built.kinematics, fields: built.fields },
        {
          W, ballR: RACE.ballRadius, y0: y0 - 4, y1: y1 + 4,
          gapX: gapCenter, gapW: built.exit1 - built.exit0,
          entryX0, entryX1,
        },
      )
      report.attempts++
      const rows = r.rows || Math.ceil(CH / VALIDATE_CELL)
      const maxPath = rows * 2.8 + 60
      if (!r.ok || r.pathLen > maxPath) {
        const key = r.ok ? 'too-winding' : r.reason
        report.reasons[key] = (report.reasons[key] || 0) + 1
        continue
      }
      // 第二道校验：解析静止点扫描（洞口与回送井除外，任何能停住球的位置都判负）
      const rr = validateRestPoints(built, {
        W, y0, holes: [[built.exit0, built.exit1]],
      })
      if (!rr.ok) {
        report.reasons['rest-point'] = (report.reasons['rest-point'] || 0) + 1
        report.restSamples = rr.bad.slice(0, 3)
        continue
      }
      chosen = built
      v = r
      vRest = rr
    }
    if (!chosen) {
      // 保底层：最简单的落石井（构造上必然可通、必然无静止点）
      report.fallbacks++
      const safe = buildDrop(createRng(hashSeed(seed, i, 991)), { y0, y1, W, entryX0, entryX1, index: i })
      safe.archetypeId = 'drop'
      const res = validateChamber(safe, {
        W, ballR: RACE.ballRadius, y0: y0 - 4, y1: y1 + 4,
        gapX: (safe.exit0 + safe.exit1) / 2, gapW: safe.exit1 - safe.exit0,
        entryX0, entryX1,
      })
      chosen = safe
      v = res
    }
    // 逐件打上本层主题色（渲染层据此区分层与层之间的观感）
    const theme = Math.floor(rootRng() * 5)
    for (const o of chosen.statics) o.theme = theme
    for (const o of chosen.kinematics) o.theme = theme
    for (const o of chosen.decor) o.theme = theme
    for (const o of chosen.fields) { o.theme = theme; o.chamber = i }
    if (chosen.relaunchers) for (const z of chosen.relaunchers) z.theme = theme
    statics.push(...chosen.statics)
    kinematics.push(...chosen.kinematics)
    fields.push(...chosen.fields)
    decor.push(...chosen.decor)
    if (chosen.relaunchers) relaunchers.push(...chosen.relaunchers)
    const finalGapX = (chosen.exit0 + chosen.exit1) / 2
    floorYs.push(y1)
    gapXs.push(finalGapX)
    chamberExit.push([chosen.exit0, chosen.exit1])
    report.pathLens.push(v?.pathLen ?? 0)
    report.names.push(chosen.name)
    chambersInfo.push({
      index: i, y0, y1,
      gapX: finalGapX,
      gapX0: chosen.exit0, gapX1: chosen.exit1,
      entryX0, entryX1,
      archetype: chosen.archetypeId || '',
      name: chosen.name,
      tags: chosen.tags,
      theme,
    })
  }

  const lastFloor = floorYs[floorYs.length - 1]
  const finishY = lastFloor + RACE.finishOffset
  const basinY = lastFloor + RACE.basinOffset
  const height = basinY + 160

  // ── 燃素试炼门（惩罚机制）──
  // 在若干层的底面缺口处架设「火墙」：球在火焰燃起时穿过缺口会被灼烧，
  // 直接送回本层起点重走。这是排名翻盘的主要来源。
  const hazards = []
  const trialIdx = pickTrialChambers(rootRng, chambers)
  for (let k = 0; k < trialIdx.length; k++) {
    const ci = trialIdx[k]
    const info = chambersInfo[ci]
    const rng = createRng(hashSeed(seed, ci, 7717))
    const kind = rng() < 0.45 ? 'swing' : 'flame'
    const h = buildHazard(rng, { kind, info })
    h.chamber = ci
    hazards.push(h)
    info.trial = true
    info.hazardKind = kind
    info.baseName = info.name
    info.name = kind === 'swing' ? `灼风试炼·${info.baseName}` : `燃素试炼·${info.baseName}`
  }
  // 试炼层在入口处立两根图腾柱做视觉预告（不参与碰撞，由 drawTrialGate 绘制）

  // 侧壁
  statics.push(seg(0, -240, 0, height + 240, { rad: 0, e: 0.3, mu: 0.05, look: 'wall' }))
  statics.push(seg(W, -240, W, height + 240, { rad: 0, e: 0.3, mu: 0.05, look: 'wall' }))

  // 终点水池：浅 V 形（唯一允许的近似平面，比赛已结束）
  const basinSlope = 0.06
  statics.push(seg(0, basinY - (W / 2) * basinSlope, W / 2, basinY, { rad: 12, e: 0.16, mu: 0.3, look: 'basin' }))
  statics.push(seg(W / 2, basinY, W, basinY - (W / 2) * basinSlope, { rad: 12, e: 0.16, mu: 0.3, look: 'basin' }))

  // 终点门装饰 + 每层墙面装饰
  decor.push(deco('finish', W * 0.5, finishY, { s: 1 }))
  for (let i = 0; i < chambers; i++) {
    decor.push(deco('rune', 0, prelude + i * CH + CH * 0.5, { s: 1, variant: chambersInfo[i].theme }))
    decor.push(deco('rune', W, prelude + i * CH + CH * 0.5, { s: 1, variant: chambersInfo[i].theme, phase: Math.PI }))
  }

  const course = {
    seed, chambers, W,
    chamberHeight: CH,
    preludeHeight: prelude,
    floorYs, gapXs, chamberExit, chambersInfo,
    height, finishY, basinY, lastFloor,
    statics, kinematics, fields, decor, hazards, relaunchers,
    spawn: {
      y: 84,
      xs: Array.from({ length: 7 }, (_, i) => W * 0.5 + (i - 3) * 44),
    },
    report,
  }
  return course
}

// ═══════════════════════════════════════════════════════════════════════════
// 燃素试炼门
// ═══════════════════════════════════════════════════════════════════════════

export const TRIAL = {
  count: 3,        // 试炼层数量
  minIndex: 2,     // 前几层不设试炼（开局给一点缓冲）
  mercy: 2,        // 同一层被送回 N 次后获得「夜魂庇佑」，该层免疫
  height: 58,      // 灼烧判定带高度
  floorGap: 10,    // 判定带底边距地板的高度
  pad: 24,         // 判定带横向外扩
}

/** 挑出试炼层：把赛道均分成 count 段，每段随机取一层，保证惩罚分布均匀 */
function pickTrialChambers(rng, chambers) {
  const count = Math.max(1, Math.min(TRIAL.count, chambers - TRIAL.minIndex - 1))
  const lo = TRIAL.minIndex
  const hi = chambers - 2
  const span = hi - lo
  const out = []
  for (let i = 0; i < count; i++) {
    const a = lo + Math.floor((span * i) / count)
    const b = lo + Math.floor((span * (i + 1)) / count) - 1
    out.push(a + Math.floor(rng() * Math.max(1, b - a + 1)))
  }
  return out
}

function buildHazard(rng, { kind, info }) {
  const y1 = info.y1 - TRIAL.floorGap
  const y0 = y1 - TRIAL.height
  const cx = (info.gapX0 + info.gapX1) / 2
  const halfW = (info.gapX1 - info.gapX0) / 2
  if (kind === 'swing') {
    // 灼风柱：横向往复扫过缺口，永不熄灭 —— 找准空档才能过
    return {
      k: 'swingGate',
      cx, y0, y1,
      w: 76,
      amp: halfW + rand(rng, 34, 62),
      period: rand(rng, 2.0, 3.0),
      phase: rng() * TAU,
    }
  }
  // 燃素火墙：周期性燃起，熄灭时才能穿过
  return {
    k: 'flameGate',
    cx, y0, y1,
    w: halfW * 2 + TRIAL.pad * 2,
    period: rand(rng, 2.3, 3.1),
    duty: rand(rng, 0.27, 0.34),
    phase: rng(),
  }
}

const TAU = Math.PI * 2

/**
 * 求某一时刻试炼门的横向范围与是否致命（渲染与判定共用同一份实现，
 * 保证「看到的火焰」就是「会灼烧的火焰」）。
 * @returns {{x0:number,x1:number,active:boolean,intensity:number}}
 */
export function hazardSpan(h, t) {
  if (h.k === 'swingGate') {
    const cx = h.cx + Math.sin(h.phase + (t / h.period) * TAU) * h.amp
    return { x0: cx - h.w / 2, x1: cx + h.w / 2, active: true, intensity: 0.75 + 0.25 * Math.sin(t * 7) }
  }
  const ph = (((t / h.period) + h.phase) % 1 + 1) % 1
  const active = ph < h.duty
  // 边缘做出「渐燃」过渡，避免视觉与判定不一致
  const rise = Math.min(1, ph / 0.08)
  const fall = Math.min(1, (h.duty - ph) / 0.08)
  const k = active ? Math.max(0.15, Math.min(rise, fall)) : 0
  return { x0: h.cx - h.w / 2, x1: h.cx + h.w / 2, active, intensity: k }
}

/** 判定带是否命中球心（球心进入即算触碰） */
export function hazardHits(h, t, x, y) {
  if (y < h.y0 || y > h.y1) return false
  const s = hazardSpan(h, t)
  if (!s.active) return false
  return x >= s.x0 && x <= s.x1
}

