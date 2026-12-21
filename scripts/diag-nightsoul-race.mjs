// 归火圣夜巡礼 · 卡球诊断器
//
//   node scripts/diag-nightsoul-race.mjs [--races=6] [--seed=1000] [--ascii=3] [--min=1.2]
//
// 作用：跑无头仿真，找出「球在原地长时间不动」的片段，统计出热点区域，
// 并把热点所在的层以 ASCII 几何图打印出来（可直接看出卡在哪个机关上）。
//
// 与 test-nightsoul-race.mjs 的区别：回归测试看的是「最终能不能跑完」，
// 本工具看的是「过程里有没有观感很差的停顿」，两者互补。
import { RACE, generateCourse } from '../src/utils/raceCourse.mjs'
import { createRace, stepRace } from '../src/utils/racePhysics.mjs'

const argv = process.argv.slice(2)
const arg = (k, d) => {
  const hit = argv.find(a => a.startsWith(`--${k}=`))
  return hit ? Number(hit.split('=')[1]) : d
}
const RACES = arg('races', 6)
const SEED0 = arg('seed', 1000)
const MIN_STALL = arg('min', 1.2)
const ASCII = argv.some(a => a === '--ascii' || a.startsWith('--ascii=')) ? arg('ascii', -1) : null
const DT = 1 / 60
const WIN = 0.9          // 观察窗（秒）
const MOVE_EPS = 26      // 窗口内位移小于该值 → 视为「没动」

function fmt(t) {
  if (t == null) return 'DNF'
  const m = Math.floor(t / 60)
  return `${m}:${(t - m * 60).toFixed(2).padStart(5, '0')}`
}

function chamberOf(course, y) {
  const list = course.chambersInfo
  for (let i = 0; i < list.length; i++) if (y < list[i].y1) return list[i]
  return list[list.length - 1]
}

/** 列出球附近的碰撞体（判断卡在什么上） */
function nearColliders(course, x, y, rad = 44) {
  const out = []
  const dist = (px, py) => Math.hypot(px - x, py - y)
  for (const s of course.statics) {
    if (s.k === 'seg') {
      const dx = s.bx - s.ax, dy = s.by - s.ay
      const l2 = dx * dx + dy * dy
      let t = l2 > 1e-9 ? ((x - s.ax) * dx + (y - s.ay) * dy) / l2 : 0
      t = t < 0 ? 0 : t > 1 ? 1 : t
      const px = s.ax + dx * t, py = s.ay + dy * t
      const d = dist(px, py)
      if (d < rad + s.rad) {
        out.push({ d: +(d - s.rad).toFixed(1), what: `${s.look} seg(${s.ax.toFixed(0)},${s.ay.toFixed(0)})-(${s.bx.toFixed(0)},${s.by.toFixed(0)}) r${s.rad}` })
      }
    } else {
      const d = dist(s.x, s.y)
      if (d < rad + s.r) out.push({ d: +(d - s.r).toFixed(1), what: `${s.look} cir(${s.x.toFixed(0)},${s.y.toFixed(0)}) r${s.r}` })
    }
  }
  out.sort((a, b) => a.d - b.d)
  return out.slice(0, 4).map(o => `${o.what} Δ${o.d}`).join(' | ')
}

// ── 采集 ─────────────────────────────────────────────────────────────────
const episodes = []      // { chamber, idx, t0, dur, x, y, rx, ry, speed }
const perChamber = new Map()

for (let r = 0; r < RACES; r++) {
  const seed = SEED0 + r * 7919
  const course = generateCourse({ seed })
  const state = createRace(course, Array.from({ length: 7 }, (_, k) => ({ name: `C${k}` })))
  const hist = state.balls.map(() => [])   // { t, x, y }
  let frames = 0
  const maxFrames = Math.ceil((RACE.maxRaceTime + 5) / DT)
  while (!state.over && frames < maxFrames) {
    stepRace(state, DT)
    frames++
    const t = state.t
    for (let i = 0; i < state.balls.length; i++) {
      const b = state.balls[i]
      const h = hist[i]
      h.push({ t, x: b.x, y: b.y, fin: b.finished })
      // 淘汰过旧样本
      while (h.length > 2 && t - h[0].t > WIN) h.shift()
      if (h.length < 2 || b.finished) continue
      const oldest = h[0]
      const moved = Math.hypot(b.x - oldest.x, b.y - oldest.y)
      if (moved > MOVE_EPS) { h.stalled = 0; continue }
      h.stalled = (h.stalled || 0) + DT
      if (h.stalled >= MIN_STALL) {
        const ci = chamberOf(course, b.y)
        const rec = {
          seed, ball: i, chamber: ci.index, name: ci.name,
          t0: t - h.stalled, dur: h.stalled,
          x: b.x, y: b.y,
          rx: b.x - (ci.entryX0 + ci.entryX1) / 2,
          ry: b.y - ci.y0,
          near: nearColliders(course, b.x, b.y),
        }
        episodes.push(rec)
        const key = ci.index
        const e = perChamber.get(key) || { n: 0, dur: 0, xs: [], ys: [], names: new Set(), total: 0 }
        e.n++; e.dur += rec.dur; e.xs.push(rec.x); e.ys.push(rec.ry); e.names.add(ci.name)
        perChamber.set(key, e)
        h.stalled = 0    // 重新计数，避免同一段反复计入
      }
    }
  }
  for (const ci of course.chambersInfo) {
    let e = perChamber.get(ci.index)
    if (!e) { e = { n: 0, dur: 0, xs: [], ys: [], names: new Set(), total: 0 }; perChamber.set(ci.index, e) }
    e.total++
  }
  console.log(`race#${r} seed=${seed} 总时长 ${fmt(state.t)} 佑护 ${state.assistTotal} 回送 ${state.relaunchTotal} 卡顿片段 ${episodes.length}`)
}

// ── 汇总 ─────────────────────────────────────────────────────────────────
const totalDur = episodes.reduce((a, e) => a + e.dur, 0)
console.log(`\n══ 卡顿片段 ${episodes.length} 段 · 合计 ${totalDur.toFixed(1)}s · 每场 ${(episodes.length / RACES).toFixed(1)} 段 ══`)
const rows = [...perChamber.entries()]
  .map(([idx, e]) => ({
    idx,
    n: (e.n / e.total),
    dur: (e.dur / e.total),
    x: e.xs.length ? e.xs.reduce((a, b) => a + b, 0) / e.xs.length : 0,
    y: e.ys.length ? e.ys.reduce((a, b) => a + b, 0) / e.ys.length : 0,
    name: [...e.names][0] || '',
  }))
  .sort((a, b) => b.n - a.n)
console.log('层号  每场片段  平均时长  平均位置(世界 x, 层内 y)  层名')
for (const r of rows) {
  if (r.n <= 0) continue
  console.log(`${String(r.idx + 1).padStart(4)}  ${r.n.toFixed(2).padStart(8)}  ${r.dur.toFixed(2).padStart(8)}  (${r.x.toFixed(0).padStart(4)}, ${r.y.toFixed(0).padStart(4)})  ${r.name}`)
}

if (argv.includes('--near')) {
  console.log('\n── 采样卡点（按层内 y 排序）──')
  const sample = episodes.slice().sort((a, b) => a.ry - b.ry).slice(0, 40)
  for (const e of sample) {
    console.log(`层${e.chamber + 1} 球${e.ball} y=${e.ry.toFixed(0)} x=${e.x.toFixed(0)} 停${e.dur.toFixed(1)}s ← ${e.near}`)
  }
}

// ── 单层几何图 ───────────────────────────────────────────────────────────
function asciiChamber(course, idx) {
  const info = course.chambersInfo[idx]
  if (!info) return
  const W = course.W
  const y0 = info.y0, y1 = info.y1
  const cell = 12
  const cols = Math.ceil(W / cell)
  const rows = Math.ceil((y1 - y0) / cell) + 1
  const g = Array.from({ length: rows }, () => new Array(cols).fill(' '))
  const mark = (x, y, ch) => {
    const c = Math.floor(x / cell), r = Math.floor((y - y0) / cell)
    if (r >= 0 && r < rows && c >= 0 && c < cols) g[r][c] = ch
  }
  for (const s of course.statics) {
    if (s.k === 'seg') {
      const n = Math.max(2, Math.ceil(Math.hypot(s.bx - s.ax, s.by - s.ay) / (cell * 0.5)))
      for (let i = 0; i <= n; i++) {
        const t = i / n
        mark(s.ax + (s.bx - s.ax) * t, s.ay + (s.by - s.ay) * t, '#')
      }
    } else if (Math.abs(s.y - (y0 + y1) / 2) < RACE.chamberHeight) {
      const rr = Math.ceil(s.r / cell)
      for (let dy = -rr; dy <= rr; dy++) for (let dx = -rr; dx <= rr; dx++) mark(s.x + dx * cell, s.y + dy * cell, 'o')
    }
  }
  for (const k of course.kinematics) {
    if (k.k === 'gear') {
      const rr = Math.ceil((k.r + k.toothLen) / cell)
      for (let dy = -rr; dy <= rr; dy++) for (let dx = -rr; dx <= rr; dx++) mark(k.x + dx * cell, k.y + dy * cell, 'G')
    } else if (k.k === 'flapper') {
      for (const a of [k.base, k.base + k.amp]) {
        for (let i = 0; i <= 8; i++) mark(k.px + Math.cos(a) * k.len * i / 8, k.py + Math.sin(a) * k.len * i / 8, 'D')
      }
    }
  }
  for (const e of episodes) {
    if (e.chamber === idx) mark(e.x, e.y, 'X')
  }
  // 缺口
  for (let i = info.gapX0; i <= info.gapX1; i += cell) mark(i, y1, '=')
  console.log(`\n── 层 ${idx + 1} (${info.name}) y0=${y0} y1=${y1} 缺口L=${info.gapXL} R=${info.gapXR} ──`)
  console.log('   ' + '0123456789'.repeat(Math.ceil(cols / 10)).slice(0, cols))
  for (let r = 0; r < rows; r++) {
    const y = y0 + r * cell
    console.log(String(Math.round(y - y0)).padStart(4) + '|' + g[r].join(''))
  }
}

if (ASCII != null) {
  const course = generateCourse({ seed: SEED0 })
  const idx = ASCII >= 0 ? ASCII : rows[0]?.idx ?? 0
  asciiChamber(course, idx)
}
