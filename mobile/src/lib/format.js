export const ELEMENTS = {
  1: { name: '火', key: 'pyro', color: '#ff7a6b' },
  2: { name: '水', key: 'hydro', color: '#68a8ff' },
  3: { name: '风', key: 'anemo', color: '#64e3cf' },
  4: { name: '雷', key: 'electro', color: '#c08bff' },
  5: { name: '草', key: 'dendro', color: '#8ddb6e' },
  6: { name: '冰', key: 'cryo', color: '#9cecf5' },
  7: { name: '岩', key: 'geo', color: '#f2cc6b' },
}

export const WEAPON_TYPES = {
  1: { name: '单手剑', icon: '⚔️' },
  2: { name: '双手剑', icon: '🗡️' },
  3: { name: '长柄武器', icon: '🔱' },
  4: { name: '弓', icon: '🏹' },
  5: { name: '法器', icon: '📖' },
}

export const REGIONS = {
  1: '蒙德', 2: '璃月', 3: '稻妻', 4: '须弥', 5: '枫丹', 6: '纳塔', 7: '至冬', 8: '其他', 9: '挪德卡莱',
}

export const MATERIAL_TYPES = {
  character_ascension: '角色突破',
  weapon_ascension: '武器突破',
  talent: '天赋培养',
  cooking: '烹饪食材',
  local_specialty: '地方特产',
  common: '通用素材',
  boss_drop: '首领掉落',
  weekly_boss_drop: '周本掉落',
  event: '活动素材',
  other: '其他',
}

export const ENEMY_CATEGORIES = {
  common: '普通',
  elite: '精英',
  boss: '首领',
  weekly: '周本',
  event: '活动',
}

export function parseJson(value, fallback) {
  if (value == null || value === '') return fallback
  if (typeof value === 'object') return value
  try {
    const parsed = JSON.parse(value)
    return parsed == null ? fallback : parsed
  } catch (_) {
    return fallback
  }
}

export function rarityColor(rarity) {
  const n = Number(rarity) || 1
  if (n >= 5) return '#f5c56d'
  if (n === 4) return '#c69bff'
  if (n === 3) return '#78b7ff'
  if (n === 2) return '#79d8a2'
  return '#aab3c8'
}

export function stars(n) {
  const count = Math.max(0, Math.min(5, Number(n) || 0))
  return '★'.repeat(count) + '☆'.repeat(5 - count)
}

export function fmtNumber(value) {
  if (value == null || value === '') return '—'
  const n = Number(value)
  if (!Number.isFinite(n)) return String(value)
  if (Math.abs(n) >= 10000) return `${(n / 10000).toFixed(n % 10000 === 0 ? 0 : 1)}万`
  return n.toLocaleString('zh-CN')
}

export function fmtExactNumber(value) {
  if (value == null || value === '') return '—'
  const n = Number(value)
  if (!Number.isFinite(n)) return String(value)
  return Math.round(n).toLocaleString('zh-CN')
}

export function fmtDate(value) {
  if (!value) return '—'
  return String(value).slice(0, 10)
}

export function birthdayText(value) {
  if (!value) return '—'
  const [month, day] = String(value).split('-')
  return `${Number(month)} 月 ${Number(day)} 日`
}

export function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

/** Genshin-flavoured [color=#fff]…[/color], [b]…[/b], [i]…[/i] → safe HTML. */
function noteLabel(note) {
  // Genshin encodes keyword notes as [effect:草露]; the visible label is in the
  // body, so keep the note payload as a friendly tooltip title.
  return String(note || '')
    .replace(/^\[[a-zA-Z]+:/, '')
    .replace(/\]$/, '')
    .replace(/\[\/?[^\]]+\]/g, '')
    .trim()
}

export function richTextHtml(value) {
  let text = escapeHtml(value)
  // Notes must be parsed before the generic tag stripper: their payload itself
  // contains a closing bracket, e.g. [note="[effect:草露]"]草露[/note].
  text = text.replace(/\[note=(?:&quot;|")([\s\S]*?)(?:&quot;|")\]([\s\S]*?)\[\/note\]/g, (_, note, body) => {
    const label = noteLabel(note)
    return `<span class="note" data-note="${label}" title="${label}" role="button" tabindex="0">${body}</span>`
  })
  text = text.replace(/\[color=(#[0-9a-fA-F]{3,8})\]([\s\S]*?)\[\/color\]/g, '<span style="color:$1">$2</span>')
  text = text.replace(/\[b\]([\s\S]*?)\[\/b\]/g, '<strong>$1</strong>')
  text = text.replace(/\[i\]([\s\S]*?)\[\/i\]/g, '<em>$1</em>')
  // Weapon refinement values are stored as [20%/25%/30%/35%/40%]; show them
  // as a highlighted value list instead of literal brackets.
  text = text.replace(/\[([0-9][0-9.%/]*)\]/g, '<span class="refine-values">$1</span>')
  text = text.replace(/\[\/?[a-zA-Z]+(?:=[^\]]*)?\]/g, '')
  text = text.replace(/\n/g, '<br/>')
  return text
}

export function clampText(value, max = 80) {
  const text = String(value || '').replace(/\s+/g, ' ').trim()
  return text.length > max ? `${text.slice(0, max)}…` : text
}

export function todayMonthDay(date = new Date()) {
  return `${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
}

export function versionSort(a, b) {
  const pa = String(a || '').split('.').map(Number)
  const pb = String(b || '').split('.').map(Number)
  for (let i = 0; i < Math.max(pa.length, pb.length); i += 1) {
    const diff = (pb[i] || 0) - (pa[i] || 0)
    if (diff) return diff
  }
  return 0
}

export function elementOf(id) {
  return ELEMENTS[id] || { name: '未知', key: 'none', color: '#9aa3b8' }
}


const ASCENSION_STAT_LABELS = {
  element_mastery: '元素精通',
  elemental_mastery: '元素精通',
  FIGHT_PROP_ELEMENT_MASTERY: '元素精通',
}
export function ascensionStatLabel(value) {
  const raw = String(value ?? '').trim()
  return ASCENSION_STAT_LABELS[raw] || raw
}
