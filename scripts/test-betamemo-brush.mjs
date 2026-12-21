#!/usr/bin/env node
/**
 * 回归测试 —— Beta 备忘录画笔笔迹必须与窗口大小无关。
 *
 * 用户反馈：
 *   「OK 画笔笔迹在小程序窗口较大和较小时不统一，默认窗口大小下几条笔记是紧凑
 *     在一起的，但是窗口放大后就会产生间隙。」
 *
 * 根因（已修）：
 *   笔迹 y 坐标存的是「图片自然像素」，而条带粗细（height=13）和自由画笔半径
 *   （radius=10）存的是「显示像素」，绘制时却直接当作自然像素用：
 *       fillRect(0, minY - hh, w, (maxY - minY) + 13)   // 13 是显示像素！
 *   于是 13 在窄窗口（scale 0.5）相当于 6.5 自然像素，在宽窗口（scale 1.5）相当于
 *   19.5 自然像素 —— 笔记之间的间隔不变、条带却随窗口变粗，视觉上就是「放大后
 *   挤在一起 / 出现间隙」。悬停预览同样画在显示像素上，落笔后又按自然像素绘制，
 *   所以预览和实际笔迹也对不上。
 *
 * 判定标准（只看用户能看到的东西）：
 *   同一份笔迹数据，在任意窗口大小下 ——
 *   A1 条带粗细与图片尺寸成固定比例（不随窗口忽粗忽细）
 *   A2 条带之间的间隔与条带粗细的比例一致（不会放大后挤在一起）
 *   A3 悬停预览条带与落笔后的条带粗细一致（预览即所得）
 *   A4 旧格式笔迹（无 points，只有 y/height）行为与新格式一致
 *   A5/A6 自由画笔圆点同样与图片成比例，且与悬停预览一致
 *
 * Run:
 *   npm run test:betamemo
 */
import { execFileSync } from 'child_process'
import { existsSync, mkdirSync } from 'fs'
import { dirname, join } from 'path'
import { fileURLToPath, pathToFileURL } from 'url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const outDir = join(root, 'scripts', '.betamemo-brush-test')
const outFile = join(outDir, 'BetaMemo.mjs')

// ── 1. 用 esbuild 把组件打成可导入的 ESM（不触碰 dist/）──
const esbuild = join(root, 'node_modules', '.bin', 'esbuild')
if (!existsSync(esbuild)) {
  console.error('[test] 找不到 esbuild，请先 npm install')
  process.exit(1)
}
mkdirSync(outDir, { recursive: true })
execFileSync(esbuild, [
  'src/components/BetaMemo.jsx',
  '--bundle', '--format=esm', '--platform=neutral',
  '--loader:.jsx=jsx', '--jsx=automatic',
  '--external:react', '--external:react-dom', '--external:lucide-react',
  '--log-level=error',
  `--outfile=${outFile}`,
], { cwd: root, stdio: ['ignore', 'ignore', 'inherit'] })

const { drawAllStrokes, BRUSH_BAND_HEIGHT, BRUSH_RADIUS } = await import(pathToFileURL(outFile).href)

// ── 2. 极简 canvas 替身：只记录被绘制的矩形（取并集，忽略描边/填充的差异）──
function mockCtx(arcs = []) {
  let rect = null
  const union = (x, y, w, h) => {
    if (!rect) rect = { left: x, top: y, right: x + w, bottom: y + h }
    else {
      rect.left = Math.min(rect.left, x)
      rect.right = Math.max(rect.right, x + w)
      rect.top = Math.min(rect.top, y)
      rect.bottom = Math.max(rect.bottom, y + h)
    }
  }
  return {
    get rect() { return rect },
    arcs,
    // 画布尺寸与状态：不关心实现，只要不抛错
    clearRect() {}, save() {}, restore() {}, beginPath() {}, moveTo() {}, lineTo() {},
    stroke() {}, fill() {}, setLineDash() {},
    arc(x, y, r) { arcs.push({ x, y, r }) },
    fillRect: union,
    strokeRect: union,
  }
}

/** 图片自然尺寸：800×1167（与用户实际截图一致） */
const NAT = { w: 800, h: 1167 }
/** 同一份数据：三条笔记，相邻 26 自然像素（= 条带高 13 + 间隔 13） */
const STROKES = [
  { id: 'a', type: 'ok', height: BRUSH_BAND_HEIGHT, globalAlpha: 1, points: [{ y: 100 }, { y: 100 }] },
  { id: 'b', type: 'ok', height: BRUSH_BAND_HEIGHT, globalAlpha: 1, points: [{ y: 126 }, { y: 126 }] },
  { id: 'c', type: 'ok', height: BRUSH_BAND_HEIGHT, globalAlpha: 1, points: [{ y: 152 }, { y: 152 }] },
]
/** 旧格式：只有 y/height，没有 points */
const LEGACY = [{ id: 'l', type: 'ok', height: BRUSH_BAND_HEIGHT, y: 100 }]

const failures = []
function check(name, ok, detail) {
  console.log(`  ${ok ? '✓' : '✗'} ${name}${detail ? ` — ${detail}` : ''}`)
  if (!ok) failures.push(name)
}
const near = (a, b, eps = 0.51) => Math.abs(a - b) <= eps

/** 在指定显示宽度下绘制，返回各矩形的显示像素几何 */
function render(strokes, dispW, opts = {}) {
  const dispH = dispW * NAT.h / NAT.w
  const ctx = mockCtx()
  drawAllStrokes(ctx, dispW, dispH, strokes, NAT, true, opts.previewY ?? null, null, opts.pausePreview ?? null)
  return { ctx, dispW, dispH, scale: dispW / NAT.w }
}

/** 取第 i 条笔迹的矩形（每次 save/restore 一笔，真实实现里每笔只画一个矩形） */
function bandsOf(strokes, dispW) {
  const rects = []
  for (let i = 0; i < strokes.length; i++) {
    const one = render([strokes[i]], dispW)
    rects.push(one.ctx.rect)
  }
  return rects
}

console.log('\n[1] 同一份数据在不同窗口宽度下 —— 条带粗细必须与图片等比')
const widths = [700, 1000, 1400, 1900]
const onScreen = widths.map(w => {
  const b = bandsOf(STROKES, w)[0]
  const scale = w / NAT.w
  return { w, screen: b.bottom - b.top, natural: (b.bottom - b.top) / scale }
})
console.log('    ' + onScreen.map(o => `w=${o.w}:屏幕${o.screen.toFixed(2)}px/自然${o.natural.toFixed(2)}`).join('  '))
check('A1 条带自然粗细恒定', onScreen.every(o => near(o.natural, BRUSH_BAND_HEIGHT, 0.02)),
  `${Math.min(...onScreen.map(o => o.natural)).toFixed(2)} ~ ${Math.max(...onScreen.map(o => o.natural)).toFixed(2)} 自然像素（期望 ${BRUSH_BAND_HEIGHT}）`)
check('A1b 屏幕粗细随图片等比缩放', onScreen.every(o => near(o.screen, BRUSH_BAND_HEIGHT * o.w / NAT.w, 0.02)))

console.log('\n[2] 条带粗细 / 笔记间隔 的比例必须恒定（放大后不能挤在一起）')
const ratios = widths.map(w => {
  const b = bandsOf(STROKES, w)
  const thickness = b[0].bottom - b[0].top
  const gap = (b[1].top - b[0].bottom + b[2].top - b[1].bottom) / 2
  return { w, ratio: gap / thickness }
})
console.log('    ' + ratios.map(o => `w=${o.w}:${o.ratio.toFixed(2)}`).join('  '))
check('A2 间隔/粗细比例一致', ratios.every(o => near(o.ratio, ratios[0].ratio, 0.02)),
  `${Math.min(...ratios.map(o => o.ratio)).toFixed(2)} ~ ${Math.max(...ratios.map(o => o.ratio)).toFixed(2)}`)

console.log('\n[3] 悬停预览条带与落笔后的条带必须一样粗')
const previewChecks = widths.map(w => {
  const hover = render([], w, { previewY: 100 }).ctx.rect
  const committed = bandsOf(STROKES, w)[0]
  return { w, hover: hover.bottom - hover.top, committed: committed.bottom - committed.top }
})
console.log('    ' + previewChecks.map(o => `w=${o.w}:预览${o.hover.toFixed(2)}/笔迹${o.committed.toFixed(2)}`).join('  '))
check('A3 预览 = 实际笔迹', previewChecks.every(o => near(o.hover, o.committed, 0.02)))

console.log('\n[4] 旧格式笔迹（无 points）与新格式行为一致')
const legacyChecks = widths.map(w => {
  const legacy = render(LEGACY, w).ctx.rect
  const newer = bandsOf(STROKES, w)[0]
  return { w, dTop: legacy.top - newer.top, dH: (legacy.bottom - legacy.top) - (newer.bottom - newer.top) }
})
console.log('    ' + legacyChecks.map(o => `w=${o.w}:Δtop=${o.dTop.toFixed(2)} Δh=${o.dH.toFixed(2)}`).join('  '))
check('A4 旧格式位置/粗细一致', legacyChecks.every(o => near(o.dTop, 0, 0.02) && near(o.dH, 0, 0.02)))

console.log('\n[5] 自由画笔圆点：与图片等比，且与悬停预览一致')
const dots = widths.map(w => {
  const stroke = { id: 'p', type: 'pause', color: '#f97316', radius: BRUSH_RADIUS, globalAlpha: 0.55, points: [{ x: 400, y: 300 }] }
  const arcs = []
  const dispH = w * NAT.h / NAT.w
  drawAllStrokes(mockCtx(arcs), w, dispH, [stroke], NAT, true, null, null, null)
  const hoverArcs = []
  drawAllStrokes(mockCtx(hoverArcs), w, dispH, [], NAT, true, null, null, { x: 400, y: 300, color: '#f97316', radius: BRUSH_RADIUS })
  return { w, dot: arcs[0].r, hover: hoverArcs[0].r, natural: arcs[0].r / (w / NAT.w) }
})
console.log('    ' + dots.map(o => `w=${o.w}:圆点${o.dot.toFixed(2)}/预览${o.hover.toFixed(2)}`).join('  '))
check('A5 圆点自然半径恒定', dots.every(o => near(o.natural, BRUSH_RADIUS, 0.02)),
  `${Math.min(...dots.map(o => o.natural)).toFixed(2)} ~ ${Math.max(...dots.map(o => o.natural)).toFixed(2)} 自然像素（期望 ${BRUSH_RADIUS}）`)
check('A6 圆点与悬停预览一致', dots.every(o => near(o.dot, o.hover, 0.02)))

console.log('')
if (failures.length) {
  console.error(`✗ Beta 备忘录画笔几何测试失败：${failures.join('、')}\n`)
  process.exit(1)
}
console.log('✓ Beta 备忘录画笔几何测试全部通过\n')
