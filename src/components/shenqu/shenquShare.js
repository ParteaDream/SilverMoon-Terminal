// ═════════════════════════════════════════════════════════════════
// shenquShare.js — 把当前排行板画成一张 PNG（分享用）
//
// 分享图只保留三样东西：排行板、存档名称、时间。
// 五档紧贴、不画分界线；夹缝物品用与档位内相同的卡片尺寸，骑在两档
// 共用的边上，相邻档位让出空间（纵向让高度、横向让宽度）。
// 不依赖 html2canvas：直接按当前版式重绘，图片走 readImage 的 data URL。
// ═════════════════════════════════════════════════════════════════
import { TIERS, GAPS, resolveItemImage } from '../../utils/shenqu.mjs'

const SCALE = 2
const PAD = 40
const HEADER_H = 64
const CONTENT_TOP = PAD + HEADER_H

const FONT = '"PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", system-ui, sans-serif'
const BG_TOP = '#0f131a'
const BG_BOTTOM = '#090c11'
const TEXT = '#eef1f6'
const MUTED = '#8a93a3'
const CARD_BG = '#171d26'
const CARD_BORDER = 'rgba(255,255,255,0.08)'
const BOARD_RADIUS = 16

// 竖向
const V_WIDTH = 1280
const V_CONTENT_W = V_WIDTH - PAD * 2
const V_LABEL_W = 112
const V_ITEMS_X = V_LABEL_W + 16
const V_ITEMS_W = V_CONTENT_W - V_ITEMS_X
const V_CARD_W = 92
const V_CARD_H = 112
const V_IMG = 64
const V_GAP = 10
const V_PAD = 16
const V_MIN_CONTENT = 96

// 横向
const H_TIER_W = 206
const H_CARD_W = 190
const H_CARD_H = 134
const H_GAP = 8
const H_HEADER = 40
const H_ITEMS_TOP = H_HEADER + 12
const H_GAP_TOP = H_HEADER + 12
const H_MIN_CONTENT = 180
const GAP_MARGIN = 8

function pad2(n) { return String(n).padStart(2, '0') }
function dateLabel(d = new Date()) {
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`
}

export function shenquShareFileName(name) {
  const safe = String(name || '话鉴')
    .replace(/[\\/:*?"<>|\n\r\t]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 40) || '话鉴'
  const d = new Date()
  return `从夯到拉-${safe}-${d.getFullYear()}${pad2(d.getMonth() + 1)}${pad2(d.getDate())}-${pad2(d.getHours())}${pad2(d.getMinutes())}.png`
}

// ── 绘图基础 ────────────────────────────────────────────────────
function hexToRgb(hex) {
  const h = String(hex || '').replace('#', '')
  const v = h.length === 3 ? h.split('').map(c => c + c).join('') : h
  const n = parseInt(v, 16)
  if (!Number.isFinite(n)) return [255, 255, 255]
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255]
}
function rgba(hex, alpha) {
  const [r, g, b] = hexToRgb(hex)
  return `rgba(${r},${g},${b},${alpha})`
}
function mix(hex, targetHex, t) {
  const a = hexToRgb(hex)
  const b = hexToRgb(targetHex)
  const v = a.map((x, i) => Math.round(x + (b[i] - x) * t))
  return `rgb(${v[0]},${v[1]},${v[2]})`
}
function roundRectPath(ctx, x, y, w, h, r = 0) {
  const [tl, tr, br, bl] = Array.isArray(r) ? r : [r, r, r, r]
  ctx.beginPath()
  ctx.moveTo(x + tl, y)
  ctx.lineTo(x + w - tr, y)
  ctx.quadraticCurveTo(x + w, y, x + w, y + tr)
  ctx.lineTo(x + w, y + h - br)
  ctx.quadraticCurveTo(x + w, y + h, x + w - br, y + h)
  ctx.lineTo(x + bl, y + h)
  ctx.quadraticCurveTo(x, y + h, x, y + h - bl)
  ctx.lineTo(x, y + tl)
  ctx.quadraticCurveTo(x, y, x + tl, y)
  ctx.closePath()
}
function fillRoundRect(ctx, x, y, w, h, r, fill, stroke = null, lineWidth = 1) {
  roundRectPath(ctx, x, y, w, h, r)
  if (fill) { ctx.fillStyle = fill; ctx.fill() }
  if (stroke) { ctx.strokeStyle = stroke; ctx.lineWidth = lineWidth; ctx.stroke() }
}
function setFont(ctx, size, weight = 400) { ctx.font = `${weight} ${size}px ${FONT}` }
function measure(ctx, text, size, weight = 400) {
  setFont(ctx, size, weight)
  return ctx.measureText(String(text ?? '')).width
}
function truncateText(ctx, text, maxWidth, size, weight = 400) {
  const s = String(text ?? '')
  if (measure(ctx, s, size, weight) <= maxWidth) return s
  const chars = Array.from(s)
  while (chars.length > 0 && measure(ctx, chars.join('') + '…', size, weight) > maxWidth) chars.pop()
  return chars.join('') + '…'
}
function wrapText(ctx, text, maxWidth, maxLines, size, weight = 400) {
  const s = String(text ?? '').trim()
  if (!s) return []
  const chars = Array.from(s)
  const lines = []
  let line = ''
  let consumed = 0
  for (let i = 0; i < chars.length; i++) {
    const next = line + chars[i]
    if (line && measure(ctx, next, size, weight) > maxWidth) {
      lines.push(line)
      line = chars[i]
      consumed = i
      if (lines.length >= maxLines) break
    } else {
      line = next
    }
  }
  if (lines.length < maxLines && line) {
    lines.push(line)
    consumed = chars.length
  }
  if (lines.length === maxLines && consumed < chars.length) {
    lines[maxLines - 1] = truncateText(ctx, lines[maxLines - 1] + '…', maxWidth, size, weight)
  }
  return lines
}
function drawTextLines(ctx, lines, cx, top, lineHeight, size, weight, color, align = 'center') {
  setFont(ctx, size, weight)
  ctx.fillStyle = color
  ctx.textAlign = align
  ctx.textBaseline = 'top'
  lines.forEach((line, i) => ctx.fillText(line, cx, top + i * lineHeight))
}
function rarityStroke(rarity) {
  const r = Number(rarity)
  if (r >= 5) return 'rgba(212,168,83,0.85)'
  if (r === 4) return 'rgba(168,85,247,0.75)'
  if (r === 3) return 'rgba(59,130,246,0.70)'
  if (r === 2) return 'rgba(34,197,94,0.65)'
  if (r === 1) return 'rgba(148,163,184,0.55)'
  return 'rgba(255,255,255,0.12)'
}
function hashHue(text) {
  let h = 0
  const s = String(text || '')
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0
  return h % 360
}
function drawPlaceholder(ctx, item, x, y, w, h, radius) {
  const hue = hashHue(item.key || item.name)
  const grad = ctx.createLinearGradient(x, y, x + w, y + h)
  grad.addColorStop(0, `hsl(${hue} 45% 30%)`)
  grad.addColorStop(1, `hsl(${(hue + 40) % 360} 45% 19%)`)
  fillRoundRect(ctx, x, y, w, h, radius, grad)
  const initial = String(item.name || '?').trim().slice(0, 1) || '?'
  setFont(ctx, Math.max(10, Math.min(w, h) * 0.34), 700)
  ctx.fillStyle = 'rgba(255,255,255,0.82)'
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillText(initial, x + w / 2, y + h / 2 + 1)
}
function drawImageFit(ctx, img, x, y, w, h, mode, radius) {
  if (!img) return
  const iw = img.naturalWidth || img.width
  const ih = img.naturalHeight || img.height
  if (!iw || !ih) return
  const boxRatio = w / h
  const imgRatio = iw / ih
  let dw, dh, dx, dy
  if ((mode === 'cover') === (imgRatio > boxRatio)) {
    dh = h
    dw = h * imgRatio
    dx = x + (w - dw) / 2
    dy = y
  } else {
    dw = w
    dh = w / imgRatio
    dx = x
    dy = y + (h - dh) / 2
  }
  ctx.save()
  if (radius) { roundRectPath(ctx, x, y, w, h, radius); ctx.clip() } else { ctx.beginPath(); ctx.rect(x, y, w, h); ctx.clip() }
  ctx.drawImage(img, dx, dy, dw, dh)
  ctx.restore()
}
function imageKey(resolved) {
  return resolved?.file ? `${resolved.kind || 'db'}::${resolved.file}` : null
}
function isSplash(item, resolved, data) {
  const app = data?.appearance?.[item.key]
  return resolved?.label === '立绘' || resolved?.label === 'N6 立绘'
    || ((item.section === 'characters' || item.section === 'perilous') && app?.type === 'splash')
}

// ── 图片加载 ────────────────────────────────────────────────────
function loadHtmlImage(src) {
  return new Promise(resolve => {
    const img = new Image()
    img.onload = () => resolve(img)
    img.onerror = () => resolve(null)
    img.src = src
  })
}
async function loadBoardImages(boardItems, data, readImageData) {
  const resolved = new Map()
  const unique = new Map()
  for (const item of boardItems) {
    if (!item) continue
    const r = resolveItemImage(item, data.appearance?.[item.key], data.weaponImageMode)
    resolved.set(item.key, r)
    const key = imageKey(r)
    if (key) unique.set(key, r)
  }
  const images = new Map()
  const queue = [...unique.entries()]
  const workers = Array.from({ length: 6 }, async () => {
    while (queue.length) {
      const [key, r] = queue.shift()
      let img = null
      try {
        const src = await readImageData(r.file, r.kind || 'db')
        if (src) img = await loadHtmlImage(src)
      } catch (_) { img = null }
      images.set(key, img)
    }
  })
  await Promise.all(workers)
  return { resolved, images }
}

// ── 规划 ────────────────────────────────────────────────────────
function itemsFor(data, catalog, cid) {
  return (data.board?.[cid] || []).map(key => catalog.byKey?.get(key)).filter(Boolean)
}
function allBoardItems(data, catalog) {
  const out = []
  for (const tier of TIERS) out.push(...itemsFor(data, catalog, tier.id))
  for (const gap of GAPS) out.push(...itemsFor(data, catalog, gap.id))
  return out
}

function planGapVertical(items) {
  const count = items.length
  if (!count) return { items, count: 0, rows: 0, cols: 0, height: 0, width: 0 }
  const cols = Math.max(1, Math.floor((V_ITEMS_W + V_GAP) / (V_CARD_W + V_GAP)))
  const usedCols = Math.min(count, cols)
  const rows = Math.ceil(count / cols)
  const width = usedCols * V_CARD_W + (usedCols - 1) * V_GAP
  const height = rows * V_CARD_H + (rows - 1) * V_GAP
  return { items, count, rows, cols, height, width }
}

function planVertical(data, catalog) {
  const gapPlan = GAPS.map(gap => ({
    gap,
    ...planGapVertical(itemsFor(data, catalog, gap.id)),
  }))
  const tiers = TIERS.map(tier => {
    const items = itemsFor(data, catalog, tier.id)
    const cols = Math.max(1, Math.floor((V_ITEMS_W + V_GAP) / (V_CARD_W + V_GAP)))
    const rows = Math.max(1, Math.ceil(items.length / cols))
    const contentH = Math.max(V_MIN_CONTENT, V_PAD * 2 + rows * V_CARD_H + (rows - 1) * V_GAP)
    return { tier, items, cols, rows, contentH }
  })

  let y = CONTENT_TOP
  tiers.forEach((row, i) => {
    const above = i > 0 ? gapPlan[i - 1] : null
    const below = i < gapPlan.length ? gapPlan[i] : null
    row.extraTop = above?.height ? above.height / 2 + GAP_MARGIN : 0
    row.extraBottom = below?.height ? below.height / 2 + GAP_MARGIN : 0
    row.height = row.extraTop + row.contentH + row.extraBottom
    row.y = y
    row.contentY = y + row.extraTop
    y += row.height
  })
  gapPlan.forEach((g, i) => { g.boundaryY = tiers[i + 1].y })

  return {
    layout: 'vertical', width: V_WIDTH,
    height: CONTENT_TOP + (y - CONTENT_TOP) + PAD,
    boardTop: CONTENT_TOP, boardH: y - CONTENT_TOP,
    tiers, gapPlan,
  }
}

function planGapHorizontal(items) {
  const count = items.length
  if (!count) return { items, count: 0, height: 0, width: 0 }
  return { items, count, height: count * H_CARD_H + (count - 1) * H_GAP, width: H_CARD_W }
}

function planHorizontal(data, catalog) {
  const gapPlan = GAPS.map(gap => ({
    gap,
    ...planGapHorizontal(itemsFor(data, catalog, gap.id)),
  }))
  const tiers = TIERS.map((tier, i) => {
    const items = itemsFor(data, catalog, tier.id)
    const above = i > 0 ? gapPlan[i - 1] : null
    const below = i < gapPlan.length ? gapPlan[i] : null
    const extraLeft = above?.width ? above.width / 2 + GAP_MARGIN : 0
    const extraRight = below?.width ? below.width / 2 + GAP_MARGIN : 0
    const contentH = Math.max(H_MIN_CONTENT, H_ITEMS_TOP + items.length * (H_CARD_H + H_GAP) + 12)
    return { tier, items, extraLeft, extraRight, contentH, width: H_TIER_W + extraLeft + extraRight }
  })
  const boardH = Math.max(
    H_MIN_CONTENT,
    ...tiers.map(t => t.contentH),
    ...gapPlan.map(g => g.height ? H_GAP_TOP + g.height + 12 : 0),
  )
  let x = PAD
  const columns = tiers.map(row => {
    const col = { ...row, x }
    x += row.width
    return col
  })
  gapPlan.forEach((g, i) => { g.boundaryX = columns[i + 1].x })

  return {
    layout: 'horizontal', width: x + PAD,
    height: CONTENT_TOP + boardH + PAD,
    boardTop: CONTENT_TOP, boardH, columns, gapPlan,
  }
}

// ── 绘制 ────────────────────────────────────────────────────────
function drawBackground(ctx, w, h) {
  const bg = ctx.createLinearGradient(0, 0, 0, h)
  bg.addColorStop(0, BG_TOP)
  bg.addColorStop(1, BG_BOTTOM)
  ctx.fillStyle = bg
  ctx.fillRect(0, 0, w, h)
}

function drawShareHeader(ctx, w, name, dateStr) {
  setFont(ctx, 28, 700)
  ctx.fillStyle = TEXT
  ctx.textAlign = 'left'
  ctx.textBaseline = 'middle'
  const label = truncateText(ctx, name || '未命名话鉴', w - PAD * 2 - 160, 28, 700)
  ctx.fillText(label, PAD, PAD + 20)
  setFont(ctx, 12, 400)
  ctx.fillStyle = MUTED
  ctx.textAlign = 'right'
  ctx.fillText(dateStr, w - PAD, PAD + 21)
}

function drawCard(ctx, item, resolved, img, data, x, y, w, h, imgW, imgH, nameSize, nameLines) {
  fillRoundRect(ctx, x, y, w, h, 10, CARD_BG, CARD_BORDER, 1)
  const ix = x + (w - imgW) / 2
  const iy = y + 8
  fillRoundRect(ctx, ix - 1, iy - 1, imgW + 2, imgH + 2, 8, '#0a0e13', rarityStroke(item.rarity), 1.2)
  if (img) drawImageFit(ctx, img, ix, iy, imgW, imgH, isSplash(item, resolved, data) ? 'cover' : 'contain', 7)
  else drawPlaceholder(ctx, item, ix, iy, imgW, imgH, 7)
  const lines = wrapText(ctx, item.name, w - 10, nameLines, nameSize, 400)
  drawTextLines(ctx, lines, x + w / 2, iy + imgH + 7, nameSize + 3, nameSize, 400, '#cfd6e2', 'center')
}

function drawTierLabel(ctx, tier, x, y, w, h) {
  const color = tier.color
  const grad = ctx.createLinearGradient(x, y, x + w, y + h)
  grad.addColorStop(0, color)
  grad.addColorStop(1, mix(color, '#ffffff', 0.20))
  ctx.fillStyle = grad
  ctx.fillRect(x, y, w, h)
  setFont(ctx, 22, 700)
  ctx.fillStyle = '#ffffff'
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillText(tier.label, x + w / 2, y + h / 2)
}

function drawVertical(ctx, plan, data, loaded) {
  const boardW = plan.width - PAD * 2
  ctx.save()
  roundRectPath(ctx, PAD, plan.boardTop, boardW, plan.boardH, BOARD_RADIUS)
  ctx.clip()

  for (const row of plan.tiers) {
    const color = row.tier.color
    const grad = ctx.createLinearGradient(PAD, row.y, PAD + boardW, row.y + row.height)
    grad.addColorStop(0, rgba(color, 0.14))
    grad.addColorStop(1, rgba(color, 0.06))
    ctx.fillStyle = grad
    ctx.fillRect(PAD, row.y, boardW, row.height)

    drawTierLabel(ctx, row.tier, PAD, row.y, V_LABEL_W, row.height)

    const areaX = PAD + V_ITEMS_X
    for (let i = 0; i < row.items.length; i++) {
      const item = row.items[i]
      const col = i % row.cols
      const r = Math.floor(i / row.cols)
      const x = areaX + col * (V_CARD_W + V_GAP)
      const y = row.contentY + V_PAD + r * (V_CARD_H + V_GAP)
      const res = loaded.resolved.get(item.key)
      drawCard(ctx, item, res, loaded.images.get(imageKey(res)), data, x, y, V_CARD_W, V_CARD_H, V_IMG, V_IMG, 10, 2)
    }
  }

  // 夹缝卡片骑在共用边上：与档位内同尺寸，不画线/标签
  for (const g of plan.gapPlan) {
    if (!g.height) continue
    const startY = g.boundaryY - g.height / 2
    for (let i = 0; i < g.items.length; i++) {
      const item = g.items[i]
      const col = i % g.cols
      const row = Math.floor(i / g.cols)
      const x = PAD + V_ITEMS_X + col * (V_CARD_W + V_GAP)
      const y = startY + row * (V_CARD_H + V_GAP)
      const res = loaded.resolved.get(item.key)
      drawCard(ctx, item, res, loaded.images.get(imageKey(res)), data, x, y, V_CARD_W, V_CARD_H, V_IMG, V_IMG, 10, 2)
    }
  }

  ctx.restore()
}

function drawHorizontal(ctx, plan, data, loaded) {
  const boardW = plan.width - PAD * 2
  ctx.save()
  roundRectPath(ctx, PAD, plan.boardTop, boardW, plan.boardH, BOARD_RADIUS)
  ctx.clip()

  for (const col of plan.columns) {
    const color = col.tier.color
    const grad = ctx.createLinearGradient(col.x, plan.boardTop, col.x + col.width, plan.boardTop + plan.boardH)
    grad.addColorStop(0, rgba(color, 0.14))
    grad.addColorStop(1, rgba(color, 0.05))
    ctx.fillStyle = grad
    ctx.fillRect(col.x, plan.boardTop, col.width, plan.boardH)

    const head = ctx.createLinearGradient(col.x, plan.boardTop, col.x + col.width, plan.boardTop)
    head.addColorStop(0, color)
    head.addColorStop(1, mix(color, '#ffffff', 0.20))
    ctx.fillStyle = head
    ctx.fillRect(col.x, plan.boardTop, col.width, H_HEADER)
    setFont(ctx, 14, 700)
    ctx.fillStyle = '#ffffff'
    ctx.textAlign = 'left'
    ctx.textBaseline = 'middle'
    ctx.fillText(col.tier.label, col.x + 12, plan.boardTop + H_HEADER / 2)

    const cardX = col.x + col.extraLeft + 8
    let y = plan.boardTop + H_ITEMS_TOP
    for (const item of col.items) {
      const res = loaded.resolved.get(item.key)
      drawCard(ctx, item, res, loaded.images.get(imageKey(res)), data, cardX, y, H_CARD_W, H_CARD_H, H_CARD_W - 16, 84, 11, 2)
      y += H_CARD_H + H_GAP
    }
  }

  // 夹缝卡片骑在两列共用的竖边上：与档位内同尺寸
  for (const g of plan.gapPlan) {
    if (!g.height) continue
    const x = g.boundaryX - H_CARD_W / 2
    const top = plan.boardTop + H_GAP_TOP
    for (let i = 0; i < g.items.length; i++) {
      const item = g.items[i]
      const y = top + i * (H_CARD_H + H_GAP)
      const res = loaded.resolved.get(item.key)
      drawCard(ctx, item, res, loaded.images.get(imageKey(res)), data, x, y, H_CARD_W, H_CARD_H, H_CARD_W - 16, 84, 11, 2)
    }
  }

  ctx.restore()
}

// ── 入口 ────────────────────────────────────────────────────────
/**
 * @param {object} opts
 * @param {string} opts.name 存档名
 * @param {object} opts.data 存档数据
 * @param {object} opts.catalog 目录（byKey）
 * @param {(file:string, kind:'db'|'user')=>Promise<string|null>} opts.readImageData
 * @returns {Promise<{dataUrl:string,width:number,height:number}>}
 */
export async function renderShenquShare({ name, data, catalog, readImageData }) {
  const boardItems = allBoardItems(data, catalog)
  const loaded = await loadBoardImages(boardItems, data, readImageData)
  const plan = data.layout === 'horizontal'
    ? planHorizontal(data, catalog)
    : planVertical(data, catalog)

  if (plan.width * SCALE > 16000 || plan.height * SCALE > 16000) {
    throw new Error('排行板物品太多，单张分享图会超过 16000px，请减少一些物品后再导出')
  }

  const canvas = document.createElement('canvas')
  canvas.width = Math.round(plan.width * SCALE)
  canvas.height = Math.round(plan.height * SCALE)
  const ctx = canvas.getContext('2d')
  ctx.scale(SCALE, SCALE)

  drawBackground(ctx, plan.width, plan.height)
  drawShareHeader(ctx, plan.width, name || '未命名话鉴', dateLabel())
  if (plan.layout === 'horizontal') drawHorizontal(ctx, plan, data, loaded)
  else drawVertical(ctx, plan, data, loaded)

  return {
    dataUrl: canvas.toDataURL('image/png'),
    width: canvas.width,
    height: canvas.height,
  }
}
