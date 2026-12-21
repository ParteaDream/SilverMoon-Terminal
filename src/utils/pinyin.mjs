// ═════════════════════════════════════════════════════════════════
// pinyin.mjs — 本地搜索用的拼音 / 首字母展开
//
// 数据由 pypinyin 0.55 离线生成（见 pinyin-table.mjs），不依赖网络。
// 只处理搜索匹配：多音字会展开成多个候选串，ASCII 按原字符保留。
// ═════════════════════════════════════════════════════════════════
// 拼音表约 190KB，只有真正打开搜索时才需要。静态 import 会把它塞进
// 主入口，抵消掉路由懒加载的收益，所以这里走动态 import：
// 搜索组件挂载时预热，表到齐后重建一次索引即可。
let CHAR_READINGS = null
let tablePromise = null

function parseTable(table) {
  const readings = new Map()
  for (const line of table.split('\n')) {
    const sep = line.indexOf(':')
    if (sep !== 1) continue
    readings.set(line[0], line.slice(sep + 1).split('|').filter(Boolean))
  }
  return readings
}

export function isPinyinReady() {
  return !!CHAR_READINGS
}

export function loadPinyinTable() {
  if (CHAR_READINGS) return Promise.resolve(true)
  if (!tablePromise) {
    tablePromise = import('./pinyin-table.mjs')
      .then(mod => {
        CHAR_READINGS = parseTable(mod.PINYIN_TABLE || '')
        formCache.clear()
        return true
      })
      .catch(err => {
        tablePromise = null
        throw err
      })
  }
  return tablePromise
}

// 多音字组合的上限：姓名 / 标题通常 2–6 个字，16 个候选足够覆盖常见读音，
// 同时避免长文本把索引撑成几十 MB。
const MAX_VARIANTS = 16
const formCache = new Map()

function buildForms(text) {
  const source = String(text || '')
  if (!source || !CHAR_READINGS) return { full: [], initials: [] }
  const cached = formCache.get(source)
  if (cached) return cached

  let fullVariants = ['']
  let initialVariants = ['']
  let wordStart = true

  for (const ch of source) {
    const readings = CHAR_READINGS.get(ch)
    let options
    if (readings && readings.length) {
      options = readings.map(reading => ({ full: reading, initial: reading[0] }))
      wordStart = true
    } else {
      const lower = ch.toLowerCase()
      if (!/[a-z0-9]/.test(lower)) {
        wordStart = true
        continue
      }
      options = [{ full: lower, initial: wordStart ? lower : '' }]
      wordStart = false
    }

    const nextFull = []
    const nextInitials = []
    outer: for (let i = 0; i < fullVariants.length; i++) {
      for (const option of options) {
        nextFull.push(fullVariants[i] + option.full)
        nextInitials.push(initialVariants[i] + option.initial)
        if (nextFull.length >= MAX_VARIANTS) break outer
      }
    }
    fullVariants = nextFull
    initialVariants = nextInitials
    if (!fullVariants.length) break
  }

  const result = {
    full: [...new Set(fullVariants)].filter(Boolean),
    initials: [...new Set(initialVariants)].filter(Boolean),
  }
  if (formCache.size > 8000) formCache.clear()
  formCache.set(source, result)
  return result
}

/**
 * 把一段文字展开成可检索的拼音候选串。
 * @returns {{ pinyin: string, initials: string }}
 */
export function buildPinyinFields(text) {
  const forms = buildForms(text)
  return {
    pinyin: forms.full.join(' '),
    initials: forms.initials.join(' '),
  }
}

/** 查询里是否含可用拼音检索的 ASCII 词（纯中文查询不启用，保持原行为）。 */
export function isPinyinQuery(query) {
  const compact = String(query || '').toLowerCase().replace(/\s+/g, '')
  return compact.length >= 2 && /^[a-z0-9]+$/.test(compact)
}
