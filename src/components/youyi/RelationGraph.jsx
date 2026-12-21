import { useEffect, useRef } from 'react'
import { Plus, Minus, RotateCcw } from 'lucide-react'

// 元素兜底色（数据库 elements.color 缺失时使用）
const ELEMENT_COLORS = {
  火: '#ef4444',
  水: '#3b82f6',
  风: '#22d3ee',
  雷: '#a855f7',
  草: '#22c55e',
  冰: '#67e8f9',
  岩: '#eab308',
}

const clamp = (value, min, max) => Math.min(max, Math.max(min, value))

function hashString(value) {
  let hash = 2166136261
  const text = String(value ?? '')
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i)
    hash = Math.imul(hash, 16777619)
  }
  return hash >>> 0
}

function withAlpha(hex, alpha) {
  const color = String(hex || '').trim()
  const short = color.match(/^#([0-9a-f]{3})$/i)
  const full = color.match(/^#([0-9a-f]{6})$/i)
  let r = 100
  let g = 116
  let b = 139
  if (short) {
    r = parseInt(short[1][0] + short[1][0], 16)
    g = parseInt(short[1][1] + short[1][1], 16)
    b = parseInt(short[1][2] + short[1][2], 16)
  } else if (full) {
    r = parseInt(full[1].slice(0, 2), 16)
    g = parseInt(full[1].slice(2, 4), 16)
    b = parseInt(full[1].slice(4, 6), 16)
  }
  return `rgba(${r}, ${g}, ${b}, ${alpha})`
}

function roundedRect(ctx, x, y, width, height, radius) {
  const r = Math.min(radius, width / 2, height / 2)
  ctx.beginPath()
  ctx.moveTo(x + r, y)
  ctx.arcTo(x + width, y, x + width, y + height, r)
  ctx.arcTo(x + width, y + height, x, y + height, r)
  ctx.arcTo(x, y + height, x, y, r)
  ctx.arcTo(x, y, x + width, y, r)
  ctx.closePath()
}

function nodeRadius(node) {
  return 7 + Math.min(9, Math.sqrt(Number(node?.degree) || 0) * 2.05)
}

/**
 * 关系网画布：自写力导向布局 + 平移 / 缩放 / 拖拽 / 点击。
 * 不引入 d3 / cytoscape，120 角色 + 700 条边用 Canvas 足够。
 */
export default function RelationGraph({
  nodes,
  edges,
  avatars,
  selectedId,
  onSelect,
  focusRequest,
  relayoutToken = 0,
}) {
  const wrapRef = useRef(null)
  const canvasRef = useRef(null)
  const simRef = useRef(null)
  const positionsRef = useRef(new Map())
  const viewRef = useRef({ x: 0, y: 0, scale: 1 })
  const sizeRef = useRef({ width: 0, height: 0 })
  const selectedRef = useRef(selectedId)
  const onSelectRef = useRef(onSelect)
  const hoverRef = useRef(null)
  const pointerRef = useRef({ x: 0, y: 0 })
  const imagesRef = useRef(new Map())
  const apiRef = useRef({ zoom: () => {}, reset: () => {} })
  const lastRelayoutRef = useRef(relayoutToken)

  selectedRef.current = selectedId
  onSelectRef.current = onSelect

  // 头像异步加载；画布循环会自然把新图片画出来，不需要 setState
  useEffect(() => {
    const images = imagesRef.current
    for (const node of nodes || []) {
      const src = avatars?.[node.id]
      if (!src) continue
      const current = images.get(node.id)
      if (current?.src === src) continue
      const image = new Image()
      image.decoding = 'async'
      image.src = src
      images.set(node.id, image)
    }
  }, [avatars, nodes])

  // 聚焦某个角色：把相机中心移过去
  useEffect(() => {
    const sim = simRef.current
    const target = sim?.nodeById?.get(Number(focusRequest?.id))
    if (!target) return
    const { width, height } = sizeRef.current
    const scale = Math.max(viewRef.current.scale, 1.05)
    viewRef.current = {
      x: width / 2 - target.x * scale,
      y: height / 2 - target.y * scale,
      scale,
    }
    sim.alpha = Math.max(sim.alpha, 0.42)
  }, [focusRequest])

  useEffect(() => {
    const canvas = canvasRef.current
    const wrap = wrapRef.current
    if (!canvas || !wrap) return undefined
    const ctx = canvas.getContext('2d')
    if (!ctx) return undefined

    let width = Math.max(1, wrap.clientWidth || 640)
    let height = Math.max(1, wrap.clientHeight || 480)
    let dpr = Math.min(window.devicePixelRatio || 1, 2)
    sizeRef.current = { width, height }

    const previousView = viewRef.current
    if (!previousView.x && !previousView.y) {
      viewRef.current = { x: width / 2, y: height / 2, scale: 1 }
    }

    const resetPositions = lastRelayoutRef.current !== relayoutToken
    lastRelayoutRef.current = relayoutToken
    if (resetPositions) positionsRef.current.clear()

    // 地区簇：同地区的角色先在附近落位，力导向再决定最终形态
    const regionNames = [...new Set((nodes || []).map(node => node.region || '其他'))]
    const anchorRadius = Math.min(width, height) * 0.3
    const anchors = new Map()
    regionNames.forEach((region, index) => {
      const angle = (index / Math.max(1, regionNames.length)) * Math.PI * 2 - Math.PI / 2
      anchors.set(region, {
        x: Math.cos(angle) * anchorRadius,
        y: Math.sin(angle) * anchorRadius * 0.78,
      })
    })
    const regionSeen = new Map()

    const nodeList = (nodes || []).map(node => {
      const prior = positionsRef.current.get(node.id)
      const region = node.region || '其他'
      const anchor = anchors.get(region) || { x: 0, y: 0 }
      const seen = regionSeen.get(region) || 0
      regionSeen.set(region, seen + 1)
      const angle = seen * 2.399963 + (hashString(node.id) % 100) / 100
      const radius = 24 + Math.sqrt(seen) * 19
      const x = prior?.x ?? anchor.x + Math.cos(angle) * radius
      const y = prior?.y ?? anchor.y + Math.sin(angle) * radius * 0.8
      return {
        ...node,
        id: Number(node.id),
        x,
        y,
        vx: 0,
        vy: 0,
        r: nodeRadius(node),
        anchor,
        fixed: false,
      }
    })
    const nodeById = new Map(nodeList.map(node => [node.id, node]))
    const indexById = new Map(nodeList.map((node, index) => [node.id, index]))
    const edgeList = (edges || [])
      .map(edge => ({
        ...edge,
        ai: nodeById.get(Number(edge.a)),
        bi: nodeById.get(Number(edge.b)),
        aiIndex: indexById.get(Number(edge.a)),
        biIndex: indexById.get(Number(edge.b)),
      }))
      .filter(edge => edge.ai && edge.bi)

    const sim = {
      nodes: nodeList,
      edges: edgeList,
      nodeById,
      alpha: 1,
      width,
      height,
    }
    simRef.current = sim

    function resizeCanvas() {
      const rect = wrap.getBoundingClientRect()
      const nextWidth = Math.max(1, Math.round(rect.width))
      const nextHeight = Math.max(1, Math.round(rect.height))
      const grewX = nextWidth - width
      const grewY = nextHeight - height
      width = nextWidth
      height = nextHeight
      dpr = Math.min(window.devicePixelRatio || 1, 2)
      canvas.width = Math.round(width * dpr)
      canvas.height = Math.round(height * dpr)
      canvas.style.width = `${width}px`
      canvas.style.height = `${height}px`
      sizeRef.current = { width, height }
      viewRef.current = {
        ...viewRef.current,
        x: viewRef.current.x + grewX / 2,
        y: viewRef.current.y + grewY / 2,
      }
      sim.width = width
      sim.height = height
    }
    resizeCanvas()
    if (resetPositions) {
      // 筛选后节点集合变了，沿用旧相机可能把新节点全留在视口外。
      viewRef.current = { x: width / 2, y: height / 2, scale: 1 }
    }

    function step() {
      const active = sim.nodes
      if (sim.alpha < 0.018) return
      const alpha = sim.alpha
      const ax = new Float32Array(active.length)
      const ay = new Float32Array(active.length)

      // 两两斥力（O(n²)，120 个节点足够）
      for (let i = 0; i < active.length; i++) {
        const a = active[i]
        for (let j = i + 1; j < active.length; j++) {
          const b = active[j]
          let dx = a.x - b.x
          let dy = a.y - b.y
          let d2 = dx * dx + dy * dy
          if (d2 < 1) {
            dx = (hashString(`${a.id}-${b.id}`) % 7) - 3 || 1
            dy = (hashString(`${b.id}-${a.id}`) % 7) - 3 || 1
            d2 = dx * dx + dy * dy
          }
          const distance = Math.sqrt(d2)
          const force = Math.min(3.2, 2350 / Math.max(d2, 36)) * alpha
          const fx = (dx / distance) * force
          const fy = (dy / distance) * force
          ax[i] += fx
          ay[i] += fy
          ax[j] -= fx
          ay[j] -= fy
        }
      }

      // 关系边弹簧
      for (const edge of sim.edges) {
        const a = edge.ai
        const b = edge.bi
        const dx = b.x - a.x
        const dy = b.y - a.y
        const distance = Math.sqrt(dx * dx + dy * dy) || 0.01
        const desired = 66 + Math.min(34, (edge.voiceCount || 1) * 4)
        const force = (distance - desired) * 0.0115 * alpha
        const fx = (dx / distance) * force
        const fy = (dy / distance) * force
        ax[edge.aiIndex] += fx
        ay[edge.aiIndex] += fy
        ax[edge.biIndex] -= fx
        ay[edge.biIndex] -= fy
      }

      const limitX = Math.max(180, width * 0.47)
      const limitY = Math.max(160, height * 0.47)
      const damping = 0.86
      for (let i = 0; i < active.length; i++) {
        const node = active[i]
        // 地区锚点 + 中心弱引力
        ax[i] += (node.anchor.x - node.x) * 0.0028 * alpha
        ay[i] += (node.anchor.y - node.y) * 0.0028 * alpha
        ax[i] += -node.x * 0.0007 * alpha
        ay[i] += -node.y * 0.0007 * alpha
        // 边界软约束
        if (node.x > limitX) ax[i] -= (node.x - limitX) * 0.03
        if (node.x < -limitX) ax[i] += (-limitX - node.x) * 0.03
        if (node.y > limitY) ay[i] -= (node.y - limitY) * 0.03
        if (node.y < -limitY) ay[i] += (-limitY - node.y) * 0.03
        node.vx = (node.vx + ax[i]) * damping
        node.vy = (node.vy + ay[i]) * damping
        node.vx = clamp(node.vx, -7, 7)
        node.vy = clamp(node.vy, -7, 7)
        if (!node.fixed) {
          node.x = clamp(node.x + node.vx, -limitX, limitX)
          node.y = clamp(node.y + node.vy, -limitY, limitY)
        }
        positionsRef.current.set(node.id, { x: node.x, y: node.y })
      }
      sim.alpha *= 0.991
    }

    function draw(now) {
      const dprNow = dpr
      ctx.setTransform(dprNow, 0, 0, dprNow, 0, 0)
      ctx.clearRect(0, 0, width, height)
      const view = viewRef.current
      ctx.save()
      ctx.translate(view.x, view.y)
      ctx.scale(view.scale, view.scale)
      const scale = view.scale
      const selected = nodeById.get(Number(selectedRef.current))
      const hover = nodeById.get(Number(hoverRef.current))
      const neighbors = new Set()
      if (selected) {
        for (const edge of sim.edges) {
          if (edge.a === selected.id) neighbors.add(edge.b)
          if (edge.b === selected.id) neighbors.add(edge.a)
        }
      }

      // 边
      const drawEdge = edge => {
        const incident = selected && (edge.a === selected.id || edge.b === selected.id)
        let alpha = edge.mutual ? 0.17 : 0.1
        if (selected) alpha = incident ? 0.72 : 0.035
        if (hover && !selected && (edge.a === hover.id || edge.b === hover.id)) alpha = 0.5
        ctx.strokeStyle = withAlpha(edge.relationColor || '#94a3b8', alpha)
        ctx.lineWidth = (incident ? 1.65 : edge.mutual ? 0.9 : 0.7) / scale
        ctx.beginPath()
        ctx.moveTo(edge.ai.x, edge.ai.y)
        ctx.lineTo(edge.bi.x, edge.bi.y)
        ctx.stroke()

        if (incident) {
          // 双向关系各画一个箭头，提示语音从谁指向谁
          for (const sideId of edge.sideIds || []) {
            const from = nodeById.get(sideId)
            const to = nodeById.get(sideId === edge.a ? edge.b : edge.a)
            if (!from || !to) continue
            const t = 0.58
            const px = from.x + (to.x - from.x) * t
            const py = from.y + (to.y - from.y) * t
            const angle = Math.atan2(to.y - from.y, to.x - from.x)
            const size = 4.6 / scale
            ctx.fillStyle = withAlpha(edge.relationColor || '#94a3b8', 0.9)
            ctx.beginPath()
            ctx.moveTo(px + Math.cos(angle) * size, py + Math.sin(angle) * size)
            ctx.lineTo(px + Math.cos(angle + 2.5) * size, py + Math.sin(angle + 2.5) * size)
            ctx.lineTo(px + Math.cos(angle - 2.5) * size, py + Math.sin(angle - 2.5) * size)
            ctx.closePath()
            ctx.fill()
          }
        }
      }
      for (const edge of sim.edges) {
        if (!selected || (edge.a !== selected.id && edge.b !== selected.id)) drawEdge(edge)
      }
      if (selected) {
        for (const edge of sim.edges) {
          if (edge.a === selected.id || edge.b === selected.id) drawEdge(edge)
        }
      }

      // 节点：非选中先画，选中的最后画
      const ordered = selected
        ? [...sim.nodes].sort((a, b) => (a.id === selected.id ? 1 : 0) - (b.id === selected.id ? 1 : 0))
        : sim.nodes
      for (const node of ordered) {
        const isSelected = selected?.id === node.id
        const isHover = hover?.id === node.id
        const isNeighbor = neighbors.has(node.id)
        const color = node.element_color || ELEMENT_COLORS[node.element] || '#94a3b8'
        const image = imagesRef.current.get(node.id)
        ctx.save()
        ctx.translate(node.x, node.y)
        if (isSelected) {
          const pulse = 4 + (Math.sin(now / 320) + 1) * 2.2
          ctx.beginPath()
          ctx.arc(0, 0, node.r + pulse, 0, Math.PI * 2)
          ctx.strokeStyle = withAlpha(color, 0.45)
          ctx.lineWidth = 2 / scale
          ctx.stroke()
          ctx.shadowColor = withAlpha(color, 0.65)
          ctx.shadowBlur = 18 / scale
        } else if (isHover) {
          ctx.shadowColor = withAlpha(color, 0.5)
          ctx.shadowBlur = 12 / scale
        }

        ctx.beginPath()
        ctx.arc(0, 0, node.r, 0, Math.PI * 2)
        ctx.fillStyle = '#0b111d'
        ctx.fill()
        if (image?.complete && image.naturalWidth) {
          ctx.save()
          ctx.clip()
          const size = node.r * 2
          const cover = Math.max(size / image.naturalWidth, size / image.naturalHeight)
          const dw = image.naturalWidth * cover
          const dh = image.naturalHeight * cover
          ctx.drawImage(image, -dw / 2, -dh / 2, dw, dh)
          ctx.restore()
        } else {
          ctx.fillStyle = withAlpha(color, 0.22)
          ctx.fill()
          ctx.fillStyle = withAlpha(color, 0.95)
          ctx.font = `600 ${Math.max(8, node.r * 0.95)}px system-ui, "PingFang SC", "Microsoft YaHei", sans-serif`
          ctx.textAlign = 'center'
          ctx.textBaseline = 'middle'
          ctx.fillText(String(node.name || '?').slice(0, 1), 0, 0.5)
        }
        ctx.beginPath()
        ctx.arc(0, 0, node.r, 0, Math.PI * 2)
        ctx.strokeStyle = isSelected || isHover ? '#ffffff' : withAlpha(color, isNeighbor ? 0.95 : 0.75)
        ctx.lineWidth = (isSelected ? 2.4 : isNeighbor ? 1.8 : 1.25) / scale
        ctx.stroke()
        ctx.restore()

      }
      ctx.restore()

      // 名称标签：在屏幕坐标系里做碰撞检测，避免标签互相压住或在 (0,0) 叠成一团。
      // 选中 / 悬停的标签强制显示；其余按优先级让位，放大后再逐步显示更多。
      const labelNodes = [...sim.nodes].sort((a, b) => {
        const rank = node => node.id === selected?.id ? 0 : node.id === hover?.id ? 1 : neighbors.has(node.id) ? 2 : 3
        return rank(a) - rank(b) || b.degree - a.degree || a.name.localeCompare(b.name)
      })
      const placedLabels = []
      const nodeCircles = sim.nodes.map(node => ({
        x: view.x + node.x * scale,
        y: view.y + node.y * scale,
        r: node.r * scale,
      }))
      const intersectsCircle = (rect, circle) => {
        const cx = Math.max(rect.x, Math.min(circle.x, rect.x + rect.w))
        const cy = Math.max(rect.y, Math.min(circle.y, rect.y + rect.h))
        return (cx - circle.x) ** 2 + (cy - circle.y) ** 2 < circle.r ** 2
      }
      for (const node of labelNodes) {
        const isSelected = selected?.id === node.id
        const isHover = hover?.id === node.id
        const isNeighbor = neighbors.has(node.id)
        const forced = isSelected || isHover
        const showLabel = forced || isNeighbor || scale > 1.55 || (node.degree >= 12 && scale >= 0.85)
        if (!showLabel) continue
        const fontPx = isSelected ? 12 : 10.5
        ctx.font = `${isSelected ? 600 : 500} ${fontPx}px system-ui, "PingFang SC", "Microsoft YaHei", sans-serif`
        const tw = ctx.measureText(node.name).width
        const sx = view.x + node.x * scale
        const sy = view.y + (node.y + node.r) * scale + 5
        const rect = { x: sx - tw / 2 - 3, y: sy - 1, w: tw + 6, h: fontPx + 4 }
        if (!forced) {
          const hitLabel = placedLabels.some(other => !(
            rect.x + rect.w < other.x || rect.x > other.x + other.w ||
            rect.y + rect.h < other.y || rect.y > other.y + other.h
          ))
          const hitNode = nodeCircles.some(circle => intersectsCircle(rect, circle))
          if (hitLabel || hitNode) continue
        }
        placedLabels.push({ ...rect, text: node.name, sx, sy, fontPx, isSelected, isNeighbor })
      }
      for (const label of placedLabels) {
        ctx.font = `${label.isSelected ? 600 : 500} ${label.fontPx}px system-ui, "PingFang SC", "Microsoft YaHei", sans-serif`
        ctx.textAlign = 'center'
        ctx.textBaseline = 'top'
        ctx.fillStyle = label.isSelected ? 'rgba(255,255,255,0.98)' : label.isNeighbor ? 'rgba(226,232,240,0.95)' : 'rgba(203,213,225,0.82)'
        ctx.shadowColor = 'rgba(0,0,0,0.9)'
        ctx.shadowBlur = 4
        ctx.fillText(label.text, label.sx, label.sy)
      }
      ctx.shadowBlur = 0

      // 悬停提示（屏幕坐标，不随缩放变大）
      if (hover) {
        const px = (hover.x * scale + view.x)
        const py = (hover.y * scale + view.y)
        const line1 = hover.name
        const line2 = `${hover.degree} 条关系 · ${hover.voiceCount} 条语音`
        ctx.font = '600 11px system-ui, "PingFang SC", sans-serif'
        const w1 = ctx.measureText(line1).width
        ctx.font = '9px system-ui, "PingFang SC", sans-serif'
        const w2 = ctx.measureText(line2).width
        const boxW = Math.max(w1, w2) + 16
        const boxH = 34
        const bx = clamp(px + 12, 6, width - boxW - 6)
        const by = clamp(py + 12, 6, height - boxH - 6)
        roundedRect(ctx, bx, by, boxW, boxH, 7)
        ctx.fillStyle = 'rgba(8, 13, 23, 0.92)'
        ctx.fill()
        ctx.strokeStyle = 'rgba(148, 163, 184, 0.22)'
        ctx.lineWidth = 1
        ctx.stroke()
        ctx.textAlign = 'left'
        ctx.textBaseline = 'top'
        ctx.fillStyle = 'rgba(248,250,252,0.96)'
        ctx.font = '600 11px system-ui, "PingFang SC", sans-serif'
        ctx.fillText(line1, bx + 8, by + 6)
        ctx.fillStyle = 'rgba(148,163,184,0.95)'
        ctx.font = '9px system-ui, "PingFang SC", sans-serif'
        ctx.fillText(line2, bx + 8, by + 20)
      }

      if (!sim.nodes.length) {
        ctx.fillStyle = 'rgba(148,163,184,0.75)'
        ctx.font = '12px system-ui, "PingFang SC", sans-serif'
        ctx.textAlign = 'center'
        ctx.textBaseline = 'middle'
        ctx.fillText('没有符合筛选条件的角色', width / 2, height / 2)
      }
    }

    let raf = 0
    let lastPhysics = 0
    const frame = now => {
      if (now - lastPhysics > 16) {
        step()
        lastPhysics = now
      }
      draw(now)
      raf = requestAnimationFrame(frame)
    }
    draw(performance.now())
    raf = requestAnimationFrame(frame)

    const resizeObserver = new ResizeObserver(() => {
      resizeCanvas()
      sim.alpha = Math.max(sim.alpha, 0.32)
    })
    resizeObserver.observe(wrap)

    const worldPoint = event => {
      const rect = canvas.getBoundingClientRect()
      const sx = event.clientX - rect.left
      const sy = event.clientY - rect.top
      const view = viewRef.current
      return {
        sx,
        sy,
        x: (sx - view.x) / view.scale,
        y: (sy - view.y) / view.scale,
      }
    }

    const hitTest = point => {
      for (let i = sim.nodes.length - 1; i >= 0; i--) {
        const node = sim.nodes[i]
        const dx = point.x - node.x
        const dy = point.y - node.y
        if (dx * dx + dy * dy <= (node.r + 4 / viewRef.current.scale) ** 2) return node
      }
      return null
    }

    let drag = null
    const handlePointerDown = event => {
      if (event.button !== undefined && event.button !== 0) return
      const point = worldPoint(event)
      const node = hitTest(point)
      canvas.setPointerCapture?.(event.pointerId)
      if (node) {
        node.fixed = true
        drag = { type: 'node', node, startX: event.clientX, startY: event.clientY, moved: false }
        sim.alpha = Math.max(sim.alpha, 0.75)
      } else {
        drag = {
          type: 'pan',
          startX: event.clientX,
          startY: event.clientY,
          viewX: viewRef.current.x,
          viewY: viewRef.current.y,
          moved: false,
        }
      }
    }

    const handlePointerMove = event => {
      const point = worldPoint(event)
      pointerRef.current = { x: point.sx, y: point.sy }
      if (!drag) {
        const node = hitTest(point)
        hoverRef.current = node?.id ?? null
        canvas.style.cursor = node ? 'pointer' : 'grab'
        return
      }
      if (drag.type === 'node') {
        if (Math.hypot(event.clientX - drag.startX, event.clientY - drag.startY) > 4) drag.moved = true
        drag.node.x = point.x
        drag.node.y = point.y
        drag.node.vx = 0
        drag.node.vy = 0
        positionsRef.current.set(drag.node.id, { x: point.x, y: point.y })
        sim.alpha = Math.max(sim.alpha, 0.6)
      } else {
        const dx = event.clientX - drag.startX
        const dy = event.clientY - drag.startY
        if (Math.hypot(dx, dy) > 3) drag.moved = true
        viewRef.current = { ...viewRef.current, x: drag.viewX + dx, y: drag.viewY + dy }
        canvas.style.cursor = drag.moved ? 'grabbing' : 'grab'
      }
    }

    const handlePointerUp = event => {
      if (drag?.type === 'node') {
        const node = drag.node
        node.fixed = false
        if (!drag.moved) onSelectRef.current?.(node.id)
      }
      if (drag?.type === 'pan' && !drag.moved) {
        canvas.style.cursor = 'grab'
      }
      drag = null
      if (canvas.hasPointerCapture?.(event.pointerId)) canvas.releasePointerCapture(event.pointerId)
    }

    const handlePointerLeave = () => {
      if (!drag) hoverRef.current = null
    }

    const handleWheel = event => {
      event.preventDefault()
      const rect = canvas.getBoundingClientRect()
      const mx = event.clientX - rect.left
      const my = event.clientY - rect.top
      const view = viewRef.current
      const nextScale = clamp(view.scale * (event.deltaY < 0 ? 1.12 : 0.89), 0.35, 3)
      const wx = (mx - view.x) / view.scale
      const wy = (my - view.y) / view.scale
      viewRef.current = {
        x: mx - wx * nextScale,
        y: my - wy * nextScale,
        scale: nextScale,
      }
    }

    canvas.addEventListener('pointerdown', handlePointerDown)
    canvas.addEventListener('pointermove', handlePointerMove)
    canvas.addEventListener('pointerup', handlePointerUp)
    canvas.addEventListener('pointercancel', handlePointerUp)
    canvas.addEventListener('pointerleave', handlePointerLeave)
    canvas.addEventListener('wheel', handleWheel, { passive: false })

    const zoomBy = factor => {
      const view = viewRef.current
      const mx = width / 2
      const my = height / 2
      const nextScale = clamp(view.scale * factor, 0.35, 3)
      const wx = (mx - view.x) / view.scale
      const wy = (my - view.y) / view.scale
      viewRef.current = { x: mx - wx * nextScale, y: my - wy * nextScale, scale: nextScale }
    }
    const resetView = () => {
      viewRef.current = { x: width / 2, y: height / 2, scale: 1 }
      sim.alpha = Math.max(sim.alpha, 0.4)
    }
    apiRef.current = { zoom: zoomBy, reset: resetView }

    return () => {
      cancelAnimationFrame(raf)
      resizeObserver.disconnect()
      canvas.removeEventListener('pointerdown', handlePointerDown)
      canvas.removeEventListener('pointermove', handlePointerMove)
      canvas.removeEventListener('pointerup', handlePointerUp)
      canvas.removeEventListener('pointercancel', handlePointerUp)
      canvas.removeEventListener('pointerleave', handlePointerLeave)
      canvas.removeEventListener('wheel', handleWheel)
      simRef.current = null
    }
  }, [nodes, edges, relayoutToken])

  return (
    <div ref={wrapRef} className="relative flex-1 min-w-0 min-h-0 overflow-hidden">
      <div
        className="absolute inset-0"
        style={{
          backgroundImage: 'radial-gradient(circle at 1px 1px, rgba(148,163,184,0.13) 1px, transparent 0)',
          backgroundSize: '24px 24px',
        }}
      />
      <canvas
        ref={canvasRef}
        className="absolute inset-0 block touch-none"
        style={{ cursor: 'grab' }}
      />
      <div className="absolute right-2 top-2 z-10 flex flex-col gap-1">
        <button
          type="button"
          title="放大"
          onClick={() => apiRef.current.zoom(1.22)}
          className="w-7 h-7 rounded-md border border-surface-600/40 bg-surface-900/80 text-surface-300 hover:text-white hover:bg-surface-700/80 backdrop-blur flex items-center justify-center"
        >
          <Plus className="w-3.5 h-3.5" />
        </button>
        <button
          type="button"
          title="缩小"
          onClick={() => apiRef.current.zoom(0.82)}
          className="w-7 h-7 rounded-md border border-surface-600/40 bg-surface-900/80 text-surface-300 hover:text-white hover:bg-surface-700/80 backdrop-blur flex items-center justify-center"
        >
          <Minus className="w-3.5 h-3.5" />
        </button>
        <button
          type="button"
          title="重置视图"
          onClick={() => apiRef.current.reset()}
          className="w-7 h-7 rounded-md border border-surface-600/40 bg-surface-900/80 text-surface-300 hover:text-white hover:bg-surface-700/80 backdrop-blur flex items-center justify-center"
        >
          <RotateCcw className="w-3.5 h-3.5" />
        </button>
      </div>
      <div className="absolute left-2 bottom-2 z-10 text-[8px] text-surface-500/80 pointer-events-none select-none">
        拖拽平移 · 滚轮缩放 · 点击角色查看关系
      </div>
    </div>
  )
}
