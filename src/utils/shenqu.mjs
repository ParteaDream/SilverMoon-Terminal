// ═════════════════════════════════════════════════════════════════
// shenqu.mjs — 「神区话鉴」纯逻辑（node 可直接单测）
//
// 这一层不依赖 React / DOM / Electron，只负责：
//   1. 五个档位 + 四个「之间」区（纵横两式共用同一套容器顺序）
//   2. 可选范围（整板块开关 + 逐件追加 + 整板块内的逐件排除）
//   3. 排行板数据归一化、加入 / 移动 / 移出、拖拽落点解算
//   4. 外观变体（角色时装头像 / 立绘、武器装备图 / 武器图、
//      圣遗物生之花 / 理之冠、幽境怪物头像 / N6 立绘）
//   5. 幽境危战怪物按「·」前的本体名去重
//   6. 存档封面快照（存档库缩略图无需再加载全量目录）
// ═════════════════════════════════════════════════════════════════

// ── 板块 ────────────────────────────────────────────────────────
// 顺序即界面顺序，也是范围解析结果的稳定顺序。
export const SECTION_DEFS = [
  { id: 'characters', label: '角色', keyPrefix: 'char' },
  { id: 'weapons', label: '武器', keyPrefix: 'weapon' },
  { id: 'artifacts', label: '圣遗物', keyPrefix: 'artifact' },
  { id: 'materials', label: '背包', keyPrefix: 'material' },
  { id: 'books', label: '书籍', keyPrefix: 'book' },
  { id: 'foods', label: '食物', keyPrefix: 'food' },
  { id: 'perilous', label: '幽境危战', keyPrefix: 'perilous' },
  { id: 'data', label: '数据', keyPrefix: 'data' },
  { id: 'websites', label: '站点', keyPrefix: 'website' },
  { id: 'custom', label: '自定义', keyPrefix: 'custom' },
]
export const SECTION_IDS = SECTION_DEFS.map(s => s.id)
export const SECTION_LABELS = Object.fromEntries(SECTION_DEFS.map(s => [s.id, s.label]))
const KEY_PREFIX_SECTION = Object.fromEntries(SECTION_DEFS.map(s => [s.keyPrefix, s.id]))

// ── 五档 ────────────────────────────────────────────────────────
// 颜色从红到绿：夯 = 红，拉完了 = 绿。
export const TIERS = [
  { id: 'hang', label: '夯', color: '#ef4444' },
  { id: 'top', label: '顶级', color: '#f97316' },
  { id: 'human', label: '人上人', color: '#eab308' },
  { id: 'npc', label: 'NPC', color: '#84cc16' },
  { id: 'la', label: '拉完了', color: '#22c55e' },
]
export const TIER_IDS = TIERS.map(t => t.id)
export const TIER_BY_ID = Object.fromEntries(TIERS.map(t => [t.id, t]))

// ── 四个「之间」区 ──────────────────────────────────────────────
export const GAPS = TIERS.slice(0, -1).map((tier, i) => {
  const next = TIERS[i + 1]
  return {
    id: `${tier.id}-${next.id}`,
    label: `${tier.label}与${next.label}之间`,
    short: `${tier.label} × ${next.label}`,
    before: tier.id,
    after: next.id,
  }
})
export const GAP_BY_ID = Object.fromEntries(GAPS.map(g => [g.id, g]))
export const CONTAINER_SEQUENCE = (() => {
  const out = []
  for (let i = 0; i < TIERS.length; i++) {
    out.push(TIERS[i].id)
    if (GAPS[i]) out.push(GAPS[i].id)
  }
  return out
})()
export const CONTAINER_IDS = CONTAINER_SEQUENCE
export const CONTAINER_KIND = Object.fromEntries([
  ...TIERS.map(t => [t.id, 'tier']),
  ...GAPS.map(g => [g.id, 'gap']),
])
export const CONTAINER_LABELS = Object.fromEntries([
  ...TIERS.map(t => [t.id, t.label]),
  ...GAPS.map(g => [g.id, g.label]),
])
export function isGapContainer(id) { return CONTAINER_KIND[id] === 'gap' }
export function isTierContainer(id) { return CONTAINER_KIND[id] === 'tier' }
/** 相邻容器：上一档/下一档（含「之间」区）。越界返回 null。 */
export function nextContainerId(id, delta = 1) {
  const idx = CONTAINER_SEQUENCE.indexOf(id)
  if (idx < 0) return null
  return CONTAINER_SEQUENCE[idx + delta] || null
}

// ── 排行板 ──────────────────────────────────────────────────────
export function createEmptyBoard() {
  const board = {}
  for (const id of CONTAINER_SEQUENCE) board[id] = []
  return board
}

/**
 * 归一化排行板：
 *   · 只保留已知容器与字符串 key
 *   · 同一件物品在整个板里只出现一次（按容器顺序，先出现者保留）
 *   · 缺失容器补空数组
 */
export function normalizeBoard(raw) {
  const out = createEmptyBoard()
  const seen = new Set()
  for (const cid of CONTAINER_SEQUENCE) {
    const arr = raw && Array.isArray(raw[cid]) ? raw[cid] : []
    for (const key of arr) {
      if (typeof key !== 'string' || !key || seen.has(key)) continue
      seen.add(key)
      out[cid].push(key)
    }
  }
  return out
}

export function countBoardItems(board) {
  let n = 0
  for (const cid of CONTAINER_SEQUENCE) n += (board?.[cid]?.length || 0)
  return n
}

export function flattenBoard(board) {
  const out = []
  for (const cid of CONTAINER_SEQUENCE) {
    for (const key of board?.[cid] || []) out.push(key)
  }
  return out
}

export function findBoardLocation(board, key) {
  for (const cid of CONTAINER_SEQUENCE) {
    const idx = (board?.[cid] || []).indexOf(key)
    if (idx >= 0) return { container: cid, index: idx }
  }
  return null
}

function clampIndex(index, length) {
  const n = Number(index)
  if (!Number.isFinite(n)) return length
  return Math.max(0, Math.min(length, Math.trunc(n)))
}

/**
 * 把物品移动到目标容器/位置。
 *   · 不在板上 → 直接插入
 *   · 已在板上 → 先从原位置移除，再插入；同容器内向后移动时自动补偿 -1
 * 返回新 board（不修改入参）。
 */
export function moveBoardItem(board, key, targetContainer, targetIndex) {
  const next = normalizeBoard(board)
  if (typeof key !== 'string' || !key) return next
  if (!CONTAINER_SEQUENCE.includes(targetContainer)) return next
  const from = findBoardLocation(next, key)
  if (from) next[from.container].splice(from.index, 1)
  let idx = Number.isFinite(Number(targetIndex))
    ? Math.trunc(Number(targetIndex))
    : next[targetContainer].length
  // 同一容器内向后移动时，目标索引是按「移除前」的列表给的，需要补偿 -1
  if (from && from.container === targetContainer && from.index < idx) idx -= 1
  idx = clampIndex(idx, next[targetContainer].length)
  next[targetContainer].splice(idx, 0, key)
  return next
}

/** 加入排行板（已存在则移动，不会产生重复条目）。 */
export function addBoardItem(board, key, targetContainer, targetIndex) {
  return moveBoardItem(board, key, targetContainer, targetIndex)
}

export function removeBoardItem(board, key) {
  const next = normalizeBoard(board)
  const loc = findBoardLocation(next, key)
  if (loc) next[loc.container].splice(loc.index, 1)
  return next
}

/**
 * 用「允许的 key 集合」清洗排行板（改范围 / 数据库条目消失后调用）。
 * 返回 { board, removed }，removed 为被移出的件数。
 */
export function reconcileBoard(board, allowedKeys) {
  const allowed = allowedKeys instanceof Set ? allowedKeys : new Set(allowedKeys || [])
  const normalized = normalizeBoard(board)
  const next = createEmptyBoard()
  let removed = 0
  for (const cid of CONTAINER_SEQUENCE) {
    for (const key of normalized[cid]) {
      if (allowed.has(key)) next[cid].push(key)
      else removed++
    }
  }
  return { board: next, removed }
}

// ── 可选范围 ────────────────────────────────────────────────────
// scope.sections: { [sectionId]: boolean }  —— 整个板块开 / 关
// scope.items:    string[]                  —— 关掉的板块里逐件勾选的物品
// scope.excluded: string[]                  —— 打开的板块里逐件排除的物品
//
// 这样「整板块」与「随便挑几件」可以共存；数据库后来新增的角色/武器
// 只要板块开着就会自动进入可选范围。

export function createDefaultScope() {
  const sections = {}
  for (const id of SECTION_IDS) sections[id] = id === 'characters'
  return { sections, items: [], excluded: [] }
}

export function sectionOfKey(key) {
  if (typeof key !== 'string') return null
  const idx = key.indexOf(':')
  if (idx <= 0) return null
  return KEY_PREFIX_SECTION[key.slice(0, idx)] || null
}

function uniqueStrings(value) {
  if (!Array.isArray(value)) return []
  const seen = new Set()
  const out = []
  for (const raw of value) {
    if (typeof raw !== 'string') continue
    const s = raw.trim()
    if (!s || seen.has(s)) continue
    seen.add(s)
    out.push(s)
  }
  return out
}

export function normalizeScope(raw) {
  const src = raw && typeof raw === 'object' ? raw : null
  const sections = {}
  for (const id of SECTION_IDS) {
    sections[id] = src && src.sections && typeof src.sections === 'object'
      ? !!src.sections[id]
      : id === 'characters'
  }
  // 显式物品只在「板块关着」时有意义；排除项只在「板块开着」时有意义。
  const items = uniqueStrings(src?.items).filter(key => {
    const sec = sectionOfKey(key)
    return !!sec && !sections[sec]
  })
  const excluded = uniqueStrings(src?.excluded).filter(key => {
    const sec = sectionOfKey(key)
    return !!sec && sections[sec] && !items.includes(key)
  })
  return { sections, items, excluded }
}

export function toggleScopeSection(scope, section, on) {
  if (!SECTION_IDS.includes(section)) return normalizeScope(scope)
  const next = normalizeScope(scope)
  next.sections[section] = !!on
  // 整板块开关切换时，清掉该板块的逐件状态（重新打开 = 全选）
  next.items = next.items.filter(k => sectionOfKey(k) !== section)
  next.excluded = next.excluded.filter(k => sectionOfKey(k) !== section)
  return next
}

export function toggleScopeItem(scope, key) {
  const sec = sectionOfKey(key)
  if (!sec) return normalizeScope(scope)
  const next = normalizeScope(scope)
  if (next.sections[sec]) {
    next.excluded = next.excluded.includes(key)
      ? next.excluded.filter(k => k !== key)
      : [...next.excluded, key]
  } else {
    next.items = next.items.includes(key)
      ? next.items.filter(k => k !== key)
      : [...next.items, key]
  }
  return normalizeScope(next)
}

/** 某板块当前选中状态：'all' | 'some' | 'none'。 */
export function sectionSelectionState(scope, section, allKeys) {
  const s = normalizeScope(scope)
  const keys = Array.isArray(allKeys) ? allKeys : []
  const inSection = keys.filter(k => sectionOfKey(k) === section)
  if (s.sections[section]) {
    const excluded = new Set(s.excluded)
    const selected = inSection.filter(k => !excluded.has(k))
    if (selected.length === 0) return 'none'
    return selected.length === inSection.length ? 'all' : 'some'
  }
  const picked = new Set(s.items)
  const selected = inSection.filter(k => picked.has(k))
  if (selected.length === 0) return 'none'
  return 'some'
}

export function selectedKeysForSection(scope, section, allKeys) {
  const s = normalizeScope(scope)
  const keys = Array.isArray(allKeys) ? allKeys : []
  if (s.sections[section]) {
    const excluded = new Set(s.excluded)
    return keys.filter(k => !excluded.has(k))
  }
  const picked = new Set(s.items)
  return keys.filter(k => picked.has(k))
}

export function isItemInScope(scope, key) {
  const sec = sectionOfKey(key)
  if (!sec) return false
  const s = scope || createDefaultScope()
  if (s.sections?.[sec]) return !(s.excluded || []).includes(key)
  return (s.items || []).includes(key)
}

/**
 * 按目录顺序解析可选物品。
 * catalog.sections[sectionId] = [item...]，item.key 必须唯一。
 */
export function resolveScopeItems(scope, catalog) {
  if (!catalog || !catalog.sections) return []
  const out = []
  for (const def of SECTION_DEFS) {
    for (const item of catalog.sections[def.id] || []) {
      if (item && item.key && isItemInScope(scope, item.key)) out.push(item)
    }
  }
  return out
}

export function resolveScopeKeys(scope, catalog) {
  return resolveScopeItems(scope, catalog).map(item => item.key)
}

// ── 幽境危战 ────────────────────────────────────────────────────
export function stripGameMarkup(text) {
  return String(text ?? '')
    .replace(/\[\/?[a-zA-Z]+(?:\s*=[^\]]*)?\]/g, '')
    .replace(/\[\/?color(?:\s*=[^\]]*)?\]/gi, '')
    .replace(/\s+/g, ' ')
    .trim()
}

/** 怪物本体名：取「·」之前的部分（三种难度后缀不同，本体名统一）。 */
export function bossBaseName(name) {
  const clean = stripGameMarkup(name)
  const idx = clean.search(/[·・]/)
  return (idx >= 0 ? clean.slice(0, idx) : clean).trim()
}

/**
 * 把 perilous_trail_bosses 的原始行按本体名去重。
 *   · 名称使用本体名（不带难度后缀）
 *   · 默认图片取 N5（无畏）头像，其次 N4（险恶）；N6 立绘作为可切换外观
 *   · 同一本体只产出一个条目
 */
export function dedupePerilousBosses(rows) {
  const map = new Map()
  let order = 0
  for (const row of rows || []) {
    if (!row) continue
    const base = bossBaseName(row.boss_name)
    if (!base) continue
    let entry = map.get(base)
    if (!entry) {
      entry = { base, rows: {}, order: order++ }
      map.set(base, entry)
    }
    const diff = row.difficulty || 'unknown'
    if (!entry.rows[diff]) entry.rows[diff] = row
  }
  const items = []
  for (const entry of [...map.values()].sort((a, b) => a.order - b.order)) {
    const avatarRow = entry.rows.fearless || entry.rows.treacherous || entry.rows.desperate || null
    const splashRow = entry.rows.desperate || null
    const avatar = avatarRow?.boss_image || null
    const splash = splashRow?.boss_image || null
    const hasSplashVariant = !!splash && splash !== avatar
    items.push({
      key: `perilous:${entry.base}`,
      section: 'perilous',
      id: entry.base,
      name: entry.base,
      sublabel: '幽境危战',
      image: avatar || splash || null,
      imageKind: 'db',
      splashImage: hasSplashVariant ? splash : null,
      variants: hasSplashVariant
        ? [{ id: 'splash', label: 'N6 立绘', image: splash, imageKind: 'db' }]
        : [],
      rarity: null,
    })
  }
  return items
}

// ── 外观 ────────────────────────────────────────────────────────
export function normalizeAppearance(raw) {
  const out = {}
  if (!raw || typeof raw !== 'object') return out
  for (const [key, value] of Object.entries(raw)) {
    if (!key || !value || typeof value !== 'object') continue
    const type = value.type
    if (type === 'outfit') {
      if (value.outfitId == null) continue
      out[key] = { type: 'outfit', outfitId: value.outfitId }
    } else if (type === 'splash' || type === 'circlet' || type === 'avatar') {
      out[key] = { type }
    }
  }
  return out
}

function lookupItem(itemMap, key) {
  if (!itemMap || !key) return null
  if (itemMap instanceof Map) return itemMap.get(key) || null
  return itemMap[key] || null
}

/**
 * 解析物品最终显示的图片。
 * 返回 { file, kind: 'db'|'user', label }；file 为 null 时界面显示文字占位。
 */
export function resolveItemImage(item, appearance, weaponImageMode) {
  if (!item) return { file: null, kind: 'db', label: '' }
  const section = item.section
  if (section === 'characters') {
    if (appearance?.type === 'splash' && item.splashImage) {
      return { file: item.splashImage, kind: 'db', label: '立绘' }
    }
    if (appearance?.type === 'outfit') {
      const variant = (item.variants || []).find(v => String(v.id) === String(appearance.outfitId))
      if (variant?.image) {
        return { file: variant.image, kind: variant.imageKind || 'db', label: variant.label || '时装头像' }
      }
    }
    return { file: item.image || null, kind: item.imageKind || 'db', label: item.defaultVariantLabel || '头像' }
  }
  if (section === 'weapons') {
    if (weaponImageMode === 'icon' && item.altImage) {
      return { file: item.altImage, kind: 'db', label: '武器图片' }
    }
    return { file: item.image || null, kind: item.imageKind || 'db', label: item.defaultVariantLabel || '装备图' }
  }
  if (section === 'artifacts') {
    if (appearance?.type === 'circlet' && item.altImage) {
      return { file: item.altImage, kind: 'db', label: '理之冠' }
    }
    return { file: item.image || null, kind: item.imageKind || 'db', label: item.defaultVariantLabel || '生之花' }
  }
  if (section === 'perilous') {
    if (appearance?.type === 'splash' && item.splashImage) {
      return { file: item.splashImage, kind: 'db', label: 'N6 立绘' }
    }
    return { file: item.image || null, kind: 'db', label: item.defaultVariantLabel || '头像' }
  }
  return { file: item.image || null, kind: item.imageKind || 'db', label: item.defaultVariantLabel || '' }
}

// ── 存档数据 ────────────────────────────────────────────────────
export function normalizeArchiveData(raw) {
  const src = raw && typeof raw === 'object' ? raw : {}
  return {
    version: 1,
    layout: src.layout === 'horizontal' ? 'horizontal' : 'vertical',
    scope: normalizeScope(src.scope),
    board: normalizeBoard(src.board),
    appearance: normalizeAppearance(src.appearance),
    weaponImageMode: src.weaponImageMode === 'icon' ? 'icon' : 'equip',
  }
}

/**
 * 生成存档库缩略图快照。
 * 每档最多取 N 件，带解析后的图片与来源（db / user），列表页无需加载全量目录。
 */
export function buildCover(board, itemMap, appearance, weaponImageMode, layout, maxPerTier = 3) {
  const safeBoard = normalizeBoard(board)
  const tiers = []
  for (const tier of TIERS) {
    const keys = safeBoard[tier.id] || []
    let count = 0
    const items = []
    for (const key of keys) {
      const item = lookupItem(itemMap, key)
      if (!item) continue
      count++
      if (items.length >= maxPerTier) continue
      const resolved = resolveItemImage(item, appearance?.[key], weaponImageMode)
      const useCover = (item.section === 'characters' || item.section === 'perilous')
        && appearance?.[key]?.type === 'splash'
      items.push({
        key,
        name: item.name || '',
        section: item.section || 'custom',
        image: resolved.file || null,
        imageKind: resolved.kind || 'db',
        fit: useCover ? 'cover' : 'contain',
      })
    }
    tiers.push({ id: tier.id, label: tier.label, count, items })
  }
  // 封面总件数必须包含四个「之间」区；否则存档库显示的件数会少算档间区
  let total = 0
  let gapTotal = 0
  const gapIds = new Set(GAPS.map(g => g.id))
  for (const cid of CONTAINER_SEQUENCE) {
    for (const key of safeBoard[cid] || []) {
      if (!lookupItem(itemMap, key)) continue
      total++
      if (gapIds.has(cid)) gapTotal++
    }
  }
  return {
    version: 1,
    layout: layout === 'horizontal' ? 'horizontal' : 'vertical',
    tiers,
    total,
    gapTotal,
  }
}

// ── 拖拽落点 ────────────────────────────────────────────────────
/**
 * 智能吸附：用鼠标到各卡片的中心距离找最近卡片，再按主方向决定插在它前面还是后面。
 * rects 可传 DOMRect 或 { left, top, width, height }。
 * axis='x'（纵向版式，卡片横向排列）/ 'y'（横向版式，卡片纵向排列）。
 */
export function computeInsertionIndex(rects, x, y, axis = 'x') {
  if (!Array.isArray(rects) || rects.length === 0) return 0
  const box = (r) => {
    if (!r) return null
    const left = Number.isFinite(r.left) ? r.left : 0
    const top = Number.isFinite(r.top) ? r.top : 0
    const w = Number.isFinite(r.width) ? r.width : Math.max(0, (r.right ?? left) - left)
    const h = Number.isFinite(r.height) ? r.height : Math.max(0, (r.bottom ?? top) - top)
    return { left, top, w, h, cx: left + w / 2, cy: top + h / 2 }
  }
  let best = 0
  let bestDist = Infinity
  let bestBox = null
  for (let i = 0; i < rects.length; i++) {
    const b = box(rects[i])
    if (!b) continue
    const dx = x - b.cx
    const dy = y - b.cy
    const dist = dx * dx + dy * dy
    if (dist < bestDist) { bestDist = dist; best = i; bestBox = b }
  }
  if (!bestBox) return 0
  if (axis === 'y') return y >= bestBox.cy ? best + 1 : best
  return x >= bestBox.cx ? best + 1 : best
}

/** 根据版式取卡片流的主轴：纵向版式逐行横排 → x；横向版式逐列竖排 → y。 */
export function flowAxis(layout) {
  return layout === 'horizontal' ? 'y' : 'x'
}

/** 某件物品当前的外观标签（用于 tooltip / 右键菜单打勾）。 */
export function appearanceLabel(item, appearance, weaponImageMode) {
  return resolveItemImage(item, appearance, weaponImageMode).label
}
