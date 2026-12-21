/**
 * 挑战敌人与敌情档案的关联层。
 *
 * 挑战数据在历史上是「字符串数组」：深渊把等级和血量直接写进名字
 * （"历经百战的虹彩史莱姆 Lv. 95 / HP: 6646213"），剧诗只写名字。
 * 新格式是结构化对象 { enemy_id, name, level, hp }，其中 `name` 是显示名，
 * 可以和敌情档案里的本名不同（深渊的「历经百战的 xxx」就是这种情况）。
 * 这里同时负责旧字符串解析、敌情档案匹配、默认等级和出场血量补全。
 */

export const ABYSS_LEVELS = [95, 98, 100]
export const THEATER_LEVELS = { round3: 90, round6: 92, round8: 95, round10: 100, card1: 95, card2: 100 }
export const PERILOUS_LEVELS = { treacherous: 100, fearless: 105, desperate: 110 }

export const THEATER_NODES = [
  { key: 'round3', label: '回合3' },
  { key: 'round6', label: '回合6' },
  { key: 'round8', label: '回合8' },
  { key: 'round10', label: '回合10' },
  { key: 'card1', label: '圣牌1' },
  { key: 'card2', label: '圣牌2' },
]

/** 剧诗回合键 → alioth 出场记录里的 location 前缀 */
const THEATER_LOCATION = {
  round3: 'Boss 战 1',
  round6: 'Boss 战 2',
  round8: 'Boss 战 3',
  round10: 'Boss 战 4',
  card1: '奥义战 1',
  card2: '奥义战 2',
}

export function isTheaterKey(key) {
  return Object.prototype.hasOwnProperty.call(THEATER_LEVELS, key)
}

export function defaultLevel(mode, context = {}) {
  if (mode === 'spiral_abyss') {
    const i = Math.max(0, Math.min(2, Number(context.chamber || 1) - 1))
    return ABYSS_LEVELS[i]
  }
  if (mode === 'imaginarium_theater') return THEATER_LEVELS[context.key] ?? null
  if (mode === 'perilous_trail') return PERILOUS_LEVELS[context.difficulty] ?? null
  return null
}

function toNumber(value) {
  if (value == null || value === '') return null
  if (typeof value === 'number') return Number.isFinite(value) ? value : null
  if (/系数|×|\*/.test(String(value))) return null
  let text = String(value).replace(/,/g, '')
  // 挑战数据里 HP 常用点号当千分位：890.492 / 2.907.434 / 133.085
  const dots = (text.match(/\./g) || []).length
  if (dots > 1 || (dots === 1 && /\.\d{3}(?:\D|$)/.test(text))) text = text.replace(/\./g, '')
  const m = text.match(/-?\d+(?:\.\d+)?/)
  if (!m) return null
  const n = Number(m[0])
  return Number.isFinite(n) ? n : null
}

function intOrNull(value) {
  const n = toNumber(value)
  return n == null ? null : Math.round(n)
}

export function normalizeName(value) {
  return String(value || '')
    .replace(/<[^>]+>/g, '')
    .replace(/[「」『』\s·•・\-—_/（）()、,，.。:：]/g, '')
    .toLowerCase()
}

/** 旧字符串 → { name, level, hp } 或 { note }；已经结构化的对象原样补齐字段 */
export function parseEnemyEntry(rawValue) {
  if (rawValue == null || rawValue === '') return null
  if (typeof rawValue === 'object') {
    if (Object.prototype.hasOwnProperty.call(rawValue, 'note')) return { note: String(rawValue.note ?? '') }
    return {
      enemy_id: rawValue.enemy_id != null ? String(rawValue.enemy_id) : null,
      name: String(rawValue.name || rawValue.enemy_name || '').trim(),
      level: intOrNull(rawValue.level),
      hp: toNumber(rawValue.hp),
    }
  }

  let s = String(rawValue).trim()
  if (!s) return null
  if (/^[（(]/.test(s) && /[）)]$/.test(s)) return { note: s }

  let level = null
  const levelMatch = s.match(/\bLv\.?\s*(\d{1,3})\b/i)
  if (levelMatch) {
    level = Number(levelMatch[1])
    s = s.replace(levelMatch[0], ' ')
  }

  let hp = null
  const hpMatch = s.match(/\bHP\s*[:：]?\s*([\d.,]+)/i)
  if (hpMatch) {
    hp = toNumber(hpMatch[1])
    s = s.replace(hpMatch[0], ' ')
  } else {
    // 旧数据里还有 "丘丘水行游侠 851,787" 这种没有 HP: 前缀的尾巴数值
    const tail = s.match(/^(.*?)[\s:：]+(\d{1,3}(?:[.,]\d{3})+(?:[.,]\d+)?|\d{4,})\s*$/)
    if (tail) {
      hp = toNumber(tail[2])
      s = tail[1]
    }
  }

  s = s.replace(/\s*[/|｜]\s*$/, '').replace(/\s+/g, ' ').trim()
  return { enemy_id: null, name: s, level, hp }
}

export function buildEnemyIndex(rows = []) {
  const byId = new Map()
  const byName = new Map()
  const byVariant = new Map()
  for (const row of rows) {
    if (!row || row.id == null) continue
    const id = String(row.id)
    const item = { ...row, id }
    byId.set(id, item)
    const key = normalizeName(row.name_zh)
    if (!key) continue
    if (row.is_variant) byVariant.set(key, item)
    else if (!byName.has(key)) byName.set(key, item)
  }
  const bases = [...byId.values()].filter(r => !r.is_variant)
    .sort((a, b) => (Number(a.sort_order) || 0) - (Number(b.sort_order) || 0))
  return { byId, byName, byVariant, bases }
}

function baseOf(row, index) {
  if (!row) return null
  if (row.is_variant && row.base_id && index.byId.has(String(row.base_id))) {
    return index.byId.get(String(row.base_id))
  }
  return row
}

export function resolveEnemy(nameOrId, index) {
  if (!index || nameOrId == null) return null
  const id = String(nameOrId)
  if (index.byId.has(id)) return baseOf(index.byId.get(id), index)

  const raw = String(nameOrId).trim()
  const candidates = [
    raw,
    raw.replace(/^历经百战的?/, ''),
    raw.replace(/^百战兽众[·•・]/, ''),
    raw.split(/[·•・]/)[0],
  ].filter(Boolean)

  for (const candidate of candidates) {
    const key = normalizeName(candidate)
    if (!key) continue
    if (index.byName.has(key)) return index.byName.get(key)
    if (index.byVariant.has(key)) return baseOf(index.byVariant.get(key), index)
  }

  // 「历经百战的机关·算力增幅器」这类名字在档案里可能只剩「机关·算力增幅器」，
  // 精确匹配失败后做一次包含匹配；先查基础档案，再查变体。
  for (const candidate of candidates) {
    const key = normalizeName(candidate)
    if (!key || key.length < 2) continue
    for (const row of index.byName.values()) {
      const rk = normalizeName(row.name_zh)
      if (rk && (rk.includes(key) || key.includes(rk))) return row
    }
    for (const row of index.byVariant.values()) {
      const rk = normalizeName(row.name_zh)
      if (rk && (rk.includes(key) || key.includes(rk))) return baseOf(row, index)
    }
  }
  return null
}

export function enemyImageFile(enemy) {
  if (!enemy) return ''
  if (enemy.local_image) return enemy.local_image
  if (enemy.icon) return `${enemy.icon}.webp`
  return ''
}

export function formatEnemyHp(value) {
  const n = toNumber(value)
  if (n == null) return ''
  if (n >= 1e8) return `${(n / 1e8).toFixed(2).replace(/\.?0+$/, '')}亿`
  if (n >= 1e4) return `${(n / 1e4).toFixed(1).replace(/\.0$/, '')}万`
  return n.toLocaleString('zh-CN')
}

function locationMatches(location, mode, context) {
  const text = String(location || '')
  if (mode === 'spiral_abyss') {
    const chamber = Number(context.chamber)
    if (!chamber) return false
    const halfText = Number(context.half) === 1 ? '上半' : '下半'
    return text.includes(halfText) && new RegExp(`-\\s*${chamber}(?:\\s|·|$)`).test(text)
  }
  if (mode === 'imaginarium_theater') {
    const prefix = THEATER_LOCATION[context.key]
    return !!prefix && text.startsWith(prefix)
  }
  return true
}

function appearanceFor(ref, context, rows = []) {
  if (!rows.length) return null
  const mode = context.mode
  const enemyId = ref.enemy_id != null ? String(ref.enemy_id) : ''
  const key = normalizeName(ref.name)
  const matched = rows.filter(row => {
    if (mode && row.mode && row.mode !== mode) return false
    const rowId = row.enemy_id != null ? String(row.enemy_id) : ''
    const sameEnemy = enemyId ? rowId === enemyId : (key && normalizeName(row.enemy_name) === key)
    return sameEnemy && locationMatches(row.location, mode, context)
  })
  if (!matched.length) return null
  // 同一只怪可能分多波出现；展示单只血量时取最高的一档，避免把召唤物算进去
  return matched.reduce((best, row) => {
    const hp = toNumber(row.hp)
    const bestHp = best ? toNumber(best.hp) : null
    if (!best) return row
    return hp != null && (bestHp == null || hp > bestHp) ? row : best
  }, null)
}

/**
 * 把原始数组（旧字符串/新对象混用）补全为渲染用的引用：
 * - 匹配敌情档案（变体回挂基础怪）
 * - 缺失等级用公式默认值
 * - 缺失血量从该期出场记录补
 */
export function prepareEnemyRefs(rawList, context = {}, enemyIndex = null, appearanceRows = []) {
  const list = Array.isArray(rawList) ? rawList : []
  const parsed = list.map(parseEnemyEntry).filter(Boolean)
  // 早期深渊数据把多只怪挤在一行（"圣骸牙兽 圣骸毒蝎 ..."），
  // 整行匹配不到敌情档案时按空格拆成多条，能拆出至少两只就分别展示。
  const expanded = []
  for (const ref of parsed) {
    if (ref.note === undefined && !resolveEnemy(ref.enemy_id || ref.name, enemyIndex) && /\s/.test(ref.name || '')) {
      const parts = String(ref.name).split(/\s+/).filter(Boolean)
      const hits = parts.map(p => resolveEnemy(p, enemyIndex))
      if (parts.length > 1 && hits.filter(Boolean).length >= 2) {
        parts.forEach(p => expanded.push({ ...ref, name: p, enemy_id: null }))
        continue
      }
    }
    expanded.push(ref)
  }
  return expanded.map(ref => {
    if (ref.note !== undefined) return ref
    const enemy = resolveEnemy(ref.enemy_id || ref.name, enemyIndex)
    const appearance = appearanceFor({ ...ref, enemy_id: enemy?.id ?? ref.enemy_id }, context, appearanceRows)
    return {
      ...ref,
      enemy_id: enemy?.id != null ? String(enemy.id) : ref.enemy_id || null,
      name: ref.name || enemy?.name_zh || '',
      level: ref.level ?? intOrNull(appearance?.level) ?? defaultLevel(context.mode, context),
      // 玉璃出场记录的 HP 是实测值，优先于 enemies_data 里存档的 HP；
      // 存档 HP 可能来自 nanoka 测试服默认值（见 challenges 爬虫）。
      hp: toNumber(appearance?.hp) ?? ref.hp,
      enemy,
    }
  })
}

/** 编辑器回写：去掉渲染用的 enemy 对象，只保留可持久化字段 */
export function serializeEnemyRefs(refs = []) {
  return refs.map(ref => {
    if (ref.note !== undefined) return { note: String(ref.note) }
    const name = String(ref.name || '').trim()
    const out = { name }
    if (ref.enemy_id != null && ref.enemy_id !== '') out.enemy_id = String(ref.enemy_id)
    if (ref.level != null && ref.level !== '') out.level = intOrNull(ref.level)
    if (ref.hp != null && ref.hp !== '') {
      const hp = toNumber(ref.hp)
      if (hp != null) out.hp = hp
    }
    return out
  }).filter(ref => ref.note !== undefined || ref.name || ref.enemy_id)
}
