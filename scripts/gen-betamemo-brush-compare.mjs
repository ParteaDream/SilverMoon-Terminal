#!/usr/bin/env node
/**
 * 生成 Beta 备忘录 OK 画笔「修复前 / 修复后」几何对比图（SVG）。
 * 数据与 scripts/test-betamemo-brush.mjs 的测试夹具一致：
 *   图片 800×1167，三条笔记（自然像素 y = 100 / 126 / 152，间隔 26）。
 * 只做几何示意图，不含真实截图内容。
 *
 * Run: node scripts/gen-betamemo-brush-compare.mjs [输出路径]
 */
import { writeFileSync } from 'fs'
import { dirname, join } from 'path'
import { fileURLToPath } from 'url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const out = process.argv[2] || join(root, 'scripts', '.betamemo-brush-compare.svg')

const NAT_W = 800
const BAND = 13          // OK 画笔条带高度（自然像素）
const NOTE_Y = [100, 126, 152]
const WIDTHS = [700, 1000, 1400, 1900]

/** 修复前：粗细当成显示像素 → 屏幕上恒为 13px，自然粗细随缩放漂移 */
const oldBandNatural = scale => 13 / scale
/** 修复后：粗细与位置同坐标系 → 自然粗细恒定 */
const newBandNatural = () => BAND

const PANEL_W = 250
const PANEL_H = 230
const IMG_H = 141          // 图片显示高度
const IMG_TOP = 32         // 图片区在面板内的 y 偏移
// 视窗：三条笔记（含最坏情况 1900px 窗口）必须全部落在图内，且任何窗口下都可见
const VIEW_SCALE = 0.72    // 自然像素 → 面板像素（每栏一致，保证可比）
const VIEW_TOP = 76        // 视窗上沿（自然像素）：最坏情况 top = 100 - 30.7/2 ≈ 84.6
const VIEW_HALF = IMG_H / VIEW_SCALE / 2
const VIEW_CENTER = VIEW_TOP + VIEW_HALF
const GAP = 16

/** 把「屏幕像素粗细」换算成该栏视窗里的等效自然粗细：视觉间隔因此随窗口等比变化 */
const effectiveNatural = (bandNatural, scale) => bandNatural / scale

function panel(x, y, dispW, isOld, title, sub) {
  const scale = dispW / NAT_W
  const clipId = `clip-${x}-${y}`
  // 面板内的相对 y（0 = 面板顶边），视窗上沿固定在 IMG_TOP
  const yOf = ny => IMG_TOP + (ny - VIEW_TOP) * VIEW_SCALE
  const natural = (isOld ? oldBandNatural : newBandNatural)(scale)
  const nH = effectiveNatural(natural, scale)   // 显示用等效自然高
  const rows = NOTE_Y.map(ny => {
    const top = yOf(ny - nH / 2)
    const h = Math.max(nH * VIEW_SCALE, 0.5)
    return `<rect x="${x}" y="${(y + top).toFixed(2)}" width="${PANEL_W}" height="${h.toFixed(2)}" fill="rgba(34,197,94,0.75)" stroke="rgba(34,197,94,0.9)" stroke-width="0.5"/>`
  }).join('')
  return `
  <g>
    <rect x="${x}" y="${y}" width="${PANEL_W}" height="${PANEL_H}" rx="6" fill="#0f172a" stroke="#334155" stroke-width="1"/>
    <text x="${x + 8}" y="${y + 18}" fill="#e2e8f0" font-size="12" font-family="ui-sans-serif,system-ui">${title}</text>
    <defs><clipPath id="${clipId}">
      <rect x="${x}" y="${y + IMG_TOP}" width="${PANEL_W}" height="${IMG_H}"/>
    </clipPath></defs>
    <g clip-path="url(#${clipId})">${rows}</g>
    <text x="${x + 8}" y="${y + PANEL_H - 24}" fill="#94a3b8" font-size="10" font-family="ui-sans-serif,system-ui">${sub[0]}</text>
    <text x="${x + 8}" y="${y + PANEL_H - 9}" fill="#94a3b8" font-size="10" font-family="ui-sans-serif,system-ui">${sub[1]}</text>
  </g>`
}

const panels = []
let maxX = 0
for (const [row, rowName] of [[0, '修复前（粗细=显示像素 13px）'], [1, '修复后（粗细=自然像素 13）']]) {
  WIDTHS.forEach((w, col) => {
    const x = GAP + col * (PANEL_W + GAP)
    const y = 40 + row * (PANEL_H + GAP)
    maxX = Math.max(maxX, x + PANEL_W)
    const scale = w / NAT_W
    const isOld = row === 0
    const natural = (isOld ? oldBandNatural : newBandNatural)(scale)
    const gapRatio = (26 - natural) / natural // 间隔 / 粗细
    panels.push(panel(
      x, y, w, isOld,
      `${rowName} · 窗口 ${w}px`,
      [
        `图片缩放 ${scale.toFixed(2)}× · 条带 ${natural.toFixed(1)} 自然 / ${(natural * scale).toFixed(1)} 屏幕px`,
        `笔记间隔 26 自然px → 间隔 ÷ 粗细 = ${gapRatio.toFixed(2)}`,
      ],
    ))
  })
}

const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${maxX + GAP}" height="${40 + 2 * (PANEL_H + GAP) + 40}"
  viewBox="0 0 ${maxX + GAP} ${40 + 2 * (PANEL_H + GAP) + 40}">
  <rect width="100%" height="100%" fill="#020617"/>
  <text x="${GAP}" y="24" fill="#f8fafc" font-size="14" font-family="ui-sans-serif,system-ui">
    Beta 备忘录 · OK 画笔：同一份笔迹数据（y=100/126/152，间隔 26 自然像素）× 四种窗口宽度</text>
  ${panels.join('')}
  <text x="${GAP}" y="${40 + 2 * (PANEL_H + GAP) + 24}" fill="#94a3b8" font-size="11" font-family="ui-sans-serif,system-ui">
    修复前：条带在屏幕上恒为 13px，窗口越宽自然高越小 → 间隔/粗细比例 0.75→3.75，笔记由「挤在一起」漂移到「出现间隙」。修复后：比例恒为 1.00。</text>
</svg>`

writeFileSync(out, svg)
console.log('wrote', out)
