// ═════════════════════════════════════════════════════════════════
// perilousResist.js — 幽境危战 BOSS 抗性数据的解析 / 存储 / 展示
//
// 历史包袱：抗性以前写在怪物名称的下划线附注里
//   [note="抗性\n{6} 70%\n其他 10%"]历经百战的凛狼·韧魂[/note]
// 附注是自由文本，既没法校验也没法聚合，还会跟名称的其它标注挤在一起。
// 现在独立成一个字段（perilous_trail_bosses.resistances），格式：
//
//   { "base": 10, "1": 60, "phys": -20 }
//
//   base      未单独列出的类型适用的抗性（游戏默认 10）
//   "1".."7"  七元素覆盖值（1火 2水 3风 4雷 5草 6冰 7岩）
//   "phys"    物理抗性覆盖值
//   数值单位是百分比；100 表示免疫（游戏里抗性 100% 即免疫）
//
// 只存"与基准不同"的项，所以最常见的「全场 10%」就是一个 { base: 10 }，
// 展示时也只需要一行字。
// ═════════════════════════════════════════════════════════════════

/** 元素 id → 中文名（与 elements 表、{N} 标记一致） */
export const RESIST_ELEMENTS = [
  { key: '1', id: 1, name: '火' },
  { key: '2', id: 2, name: '水' },
  { key: '3', id: 3, name: '风' },
  { key: '4', id: 4, name: '雷' },
  { key: '5', id: 5, name: '草' },
  { key: '6', id: 6, name: '冰' },
  { key: '7', id: 7, name: '岩' },
]

/** 物理抗性的存储键与显示名 */
export const PHYS_KEY = 'phys'
export const PHYS_NAME = '物理'

/** 游戏里未特别说明时的抗性 */
export const DEFAULT_RESIST = 10

/** 免疫的数值表示 */
export const IMMUNE_VALUE = 100

/** 编辑器的快捷预设 */
export const RESIST_PRESETS = [
  { value: 0, label: '0%' },
  { value: 10, label: '10%' },
  { value: 20, label: '20%' },
  { value: 30, label: '30%' },
  { value: 50, label: '50%' },
  { value: 70, label: '70%' },
  { value: 90, label: '90%' },
  { value: IMMUNE_VALUE, label: '免疫' },
]

/** 全部类型的键（7 元素 + 物理），顺序即编辑器的展示顺序 */
export const ALL_RESIST_KEYS = [...RESIST_ELEMENTS.map(e => e.key), PHYS_KEY]

export function resistTypeName(key) {
  if (key === PHYS_KEY) return PHYS_NAME
  return RESIST_ELEMENTS.find(e => e.key === String(key))?.name || `元素${key}`
}

/**
 * 把数据库里的 TEXT 解析成规范对象。
 * 空串 / 非法 JSON 一律返回 null —— "这条 BOSS 没录抗性"与"抗性就是默认值"
 * 是两件事，展示与编辑都要能区分。
 * @returns {{base:number, overrides:Record<string, number>}|null}
 */
export function parseResistances(raw) {
  if (raw == null || raw === '') return null
  let obj = raw
  if (typeof raw === 'string') {
    const s = raw.trim()
    if (!s) return null
    // 兼容"只写了一个数"的简写：10 表示全场 10%
    if (/^-?\d+(\.\d+)?$/.test(s)) return { base: Number(s), overrides: {} }
    try { obj = JSON.parse(s) } catch (_) { return null }
  }
  if (!obj || typeof obj !== 'object') return null

  const base = Number.isFinite(Number(obj.base)) ? Number(obj.base) : DEFAULT_RESIST
  const overrides = {}
  for (const key of ALL_RESIST_KEYS) {
    const v = obj[key]
    if (v == null || v === '') continue
    const n = Number(v)
    if (!Number.isFinite(n)) continue
    if (n === base) continue          // 与基准相同的不算覆盖
    overrides[key] = n
  }
  return { base, overrides }
}

/**
 * 规范化后序列化。null / undefined → 空串（库里存 NULL，表示"没录"）；
 * 只要给了规格就原样存下来 —— 哪怕它正好等于默认值，那也是"录过的"，
 * 展示时该出现「抗性 10%」而不是什么都没有。
 */
export function serializeResistances(spec) {
  if (!spec) return ''
  const base = Number.isFinite(Number(spec.base)) ? Number(spec.base) : DEFAULT_RESIST
  const out = { base }
  for (const key of ALL_RESIST_KEYS) {
    const v = spec.overrides?.[key]
    if (v == null || v === '') continue
    const n = Number(v)
    if (!Number.isFinite(n) || n === base) continue
    out[key] = n
  }
  return JSON.stringify(out)
}

/** 是否录过抗性（决定展不展示） */
export function hasResistances(spec) {
  return !!spec
}

/** 给编辑器用的空白规格（表示"还没录"，用户一编辑就会落库） */
export function emptyResistances() {
  return { base: DEFAULT_RESIST, overrides: {} }
}

/** 取某个类型的实际抗性值 */
export function resistValue(spec, key) {
  if (spec?.overrides && spec.overrides[key] != null) return Number(spec.overrides[key])
  return Number.isFinite(Number(spec?.base)) ? Number(spec.base) : DEFAULT_RESIST
}

/** 某个类型是否被单独设置过 */
export function isOverridden(spec, key) {
  return spec?.overrides?.[key] != null
}

/** 数值 → 显示文本（100 显示成「免疫」） */
export function formatResistValue(v) {
  const n = Number(v)
  if (!Number.isFinite(n)) return '-'
  if (n === IMMUNE_VALUE) return '免疫'
  return `${n}%`
}

/**
 * 拆成渲染用的片段，供 UI 拼图标 + 数字。
 * 只列"被单独设置过"的类型，其余折成一条「其他 X%」；全场一致时只剩一条。
 *
 * @returns {Array<{key:string, name:string, value:number, text:string, base:boolean}>}
 *   base=true 的那项是"其他"，代表未列出的类型
 */
export function resistSegments(spec) {
  if (!hasResistances(spec)) return []
  const overrides = spec.overrides || {}
  const keys = ALL_RESIST_KEYS.filter(k => overrides[k] != null)
  const baseVal = Number.isFinite(Number(spec.base)) ? Number(spec.base) : DEFAULT_RESIST

  // 全场同值（最常见）：一条就够了，不必写"其他"
  if (keys.length === 0) {
    return [{ key: '__all__', name: '', value: baseVal, text: formatResistValue(baseVal), base: true, all: true }]
  }

  const segs = keys.map(k => ({
    key: k, name: resistTypeName(k), value: Number(overrides[k]),
    text: formatResistValue(overrides[k]), base: false, all: false,
  }))
  // 还有没被单独列出的类型时才补一条「其他」，全 8 项都覆盖了就没什么可"其他"的
  if (keys.length < ALL_RESIST_KEYS.length) {
    segs.push({ key: '__base__', name: '其他', value: baseVal, text: formatResistValue(baseVal), base: true, all: false })
  }
  return segs
}

/** 纯文本摘要（无图标场景 / title 提示 / 测试用） */
export function summarizeResistances(spec) {
  const segs = resistSegments(spec)
  if (segs.length === 0) return ''
  return segs.map(s => `${s.all ? '' : s.name}${s.text}`).join(' ')
}

// ── 旧附注 → 新格式 ──────────────────────────────────────────────

const NOTE_RE = /\[note="([\s\S]*?)"\]/g

/** 一个抗性数值 token：-20% / 70% / 免疫 / 90 */
function parseValueToken(tok) {
  if (tok == null) return null
  const t = String(tok).trim()
  if (!t) return null
  if (/免疫|免疫$/.test(t)) return IMMUNE_VALUE
  const m = t.match(/-?\d+(?:\.\d+)?/)
  return m ? Number(m[0]) : null
}

/**
 * 解析旧附注正文 → 抗性规格。
 * 支持这些实际出现过的写法：
 *   抗性 10%                        → { base: 10 }
 *   抗性 90%                        → { base: 90 }
 *   抗性\n{2} 免疫\n其他 10%         → { base: 10, 2: 100 }
 *   抗性\n物理 -20%\n其他 10%        → { base: 10, phys: -20 }
 *   抗性\n{3} 50%\n{4} 50%\n其他 10% → { base: 10, 3: 50, 4: 50 }
 * 正文里没有「抗性」字样时返回 null（表示这条附注不是抗性信息，不要动它）。
 */
export function parseLegacyResistNote(body) {
  if (!body) return null
  const text = String(body).trim()
  if (!/抗性/.test(text)) return null

  // 去掉开头的「抗性」标签，剩下的按空白（含换行）切 token
  const rest = text.replace(/^\s*抗性\s*/, '')
  const tokens = rest.split(/[\s\n\r]+/).filter(Boolean)

  let base = null
  const overrides = {}
  for (let i = 0; i < tokens.length; i++) {
    const tok = tokens[i]
    let m
    if ((m = tok.match(/^其他[：:]?$/))) {
      const v = parseValueToken(tokens[i + 1]); i++
      if (v != null) base = v
    } else if ((m = tok.match(/^其他[：:]?(.+)$/))) {
      const v = parseValueToken(m[1]); if (v != null) base = v
    } else if ((m = tok.match(/^\{(\d)\}$/))) {
      const v = parseValueToken(tokens[i + 1]); i++
      if (v != null) overrides[m[1]] = v
    } else if (tok === '物理') {
      const v = parseValueToken(tokens[i + 1]); i++
      if (v != null) overrides[PHYS_KEY] = v
    } else if (tokens.length === 1) {
      // 「抗性 90%」这种单值写法：全场同值
      const v = parseValueToken(tok); if (v != null) base = v
    }
  }

  if (base == null) base = DEFAULT_RESIST
  const spec = { base, overrides }
  // 覆盖值等于基准的就别留了
  for (const k of Object.keys(spec.overrides)) {
    if (spec.overrides[k] === base) delete spec.overrides[k]
  }
  return spec
}

/**
 * 遍历文本里的附注，把"抗性类"附注抽出来并去掉（连同包裹它的 [note][/note]）。
 * 非抗性附注原样保留。返回 { text, specs }，specs 是所有抗性附注解析结果
 * （同一字段出现多条时取第一条，其余也会被剥掉——附注本身就是自由文本，
 * 留着只会重复展示同一份数据）。
 */
export function extractLegacyResistNotes(text) {
  if (!text || !text.includes('[note=')) return { text: text || '', specs: [] }
  const specs = []
  let out = ''
  let last = 0
  NOTE_RE.lastIndex = 0
  let m
  while ((m = NOTE_RE.exec(text))) {
    const body = m[1]
    const spec = parseLegacyResistNote(body)
    if (!spec) continue
    // 附注的闭合标记在正文之后：形如 [note="..."]正文[/note]
    const closeIdx = text.indexOf('[/note]', m.index + m[0].length)
    const inner = closeIdx >= 0 ? text.slice(m.index + m[0].length, closeIdx) : ''
    specs.push(spec)
    out += text.slice(last, m.index) + inner
    last = closeIdx >= 0 ? closeIdx + '[/note]'.length : m.index + m[0].length
    NOTE_RE.lastIndex = last
  }
  if (specs.length === 0) return { text, specs: [] }
  out += text.slice(last)
  return { text: out, specs }
}

/** 从多个字段里挑出第一条抗性规格（名称 / 详情 / 血量都可能挂过附注） */
export function pickLegacySpec(fields) {
  for (const f of fields) {
    const { specs } = extractLegacyResistNotes(f)
    if (specs.length > 0) return specs[0]
  }
  return null
}
