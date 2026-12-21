// ═════════════════════════════════════════════════════════════════
// hourglassDiff.mjs — 时之沙（基准库对比）的纯逻辑：读两份数据库快照 → 差异结果
//
// 从 components/Hourglass.jsx 里抽出来，有两个原因：
//   ① 对比规则要能单测（npm run test:hourglass），不必起 Electron 走界面；
//   ② 「适用范围」是数据驱动的：加一个板块只需要在 TABLES 里加一条，
//      对比循环、子表前缀、图片取值、名称取值全都跟着走，不会各写一份而走偏。
//
// 目前覆盖四类：
//   角色   characters        + 天赋 / 命之座 / 额外效果 / 衣装
//   武器   weapons
//   圣遗物 artifacts         + 来源关联（炼武秘境标点 tooltip.artifacts）
//   幽境危战 perilous_trail  （challenges 里 type='perilous_trail' 的期次）+ 三难度 BOSS 子表
//
// 口径与界面一致：只比「两个库都有的条目」（按 id 配对），新增/删除整条不在此列 ——
// 时之沙是「同一条数据在两份基准库里写法有何不同」的对比器，不是增量导出工具。
// ═════════════════════════════════════════════════════════════════

/** 字段名 → 中文标签映射（差异路径的可读化，展示层用） */
export const FIELD_LABELS = {
  // 通用
  name: '名称', name_zh: '中文名', name_en: '英文名', rarity: '稀有度',
  description_zh: '描述', story: '背景故事', sort_order: '排序',
  release_date: '上线日期', birthday: '生日', affiliation: '所属',
  title_zh: '称号', constellation_zh: '命之座',
  // 角色属性
  hp_80: '生命值(Lv80)', hp_90: '生命值(Lv90)', hp_100: '生命值(Lv100)',
  atk_80: '攻击力(Lv80)', atk_90: '攻击力(Lv90)', atk_100: '攻击力(Lv100)',
  def_80: '防御力(Lv80)', def_90: '防御力(Lv90)', def_100: '防御力(Lv100)',
  ascension_stat: '突破属性', ascension_stat_value: '突破属性值',
  element_id: '元素', weapon_type_id: '武器类型', region_id: '地区',
  model_type: '模型类型', join_date: '加入日期',
  // 武器
  base_atk: '基础攻击力', max_base_atk: '满级攻击力',
  secondary_stat: '副属性', secondary_stat_value: '副属性值',
  max_secondary_stat_value: '满级副属性值',
  passive_name_zh: '被动技能', passive_description_zh: '被动描述',
  weapon_series_id: '武器系列',
  // 圣遗物
  max_rarity: '最高稀有度',
  two_piece_bonus: '2件套效果', four_piece_bonus: '4件套效果',
  flower_name_zh: '生之花(名)', plume_name_zh: '死之羽(名)',
  sands_name_zh: '时之沙(名)', goblet_name_zh: '空之杯(名)', circlet_name_zh: '理之冠(名)',
  // 天赋技能
  type: '类型', skill_table: '技能倍率表', icon: '图标',
  // 命之座
  level: '等级', effect: '效果',
  // 图片字段
  splash_art: '立绘', card_art: '头像', namecard_art: '名片',
  simple_art: '装备图',
  flower_image: '生之花图', circlet_image: '理之冠图',
  // 额外效果
  content: '效果正文',
  // 额外 data_json 内部常见字段
  talent_type: '天赋类型', description: '描述',
  upgrades: '升级材料', materials: '材料',
  value: '数值', values: '数值列表',
  // 圣遗物来源关联（炼武秘境标点）
  sourceLink: '来源关联（炼武秘境）',
  // 幽境危战
  version: '版本', start_date: '开始日期', end_date: '结束日期',
  upper_buff: '上半Buff', lower_buff: '下半Buff', moon_blessing: '渊月祝福',
  difficulty: '难度', boss_index: '序号', boss_name: 'BOSS 名称', boss_image: 'BOSS 图片',
  boss_level: '等级', boss_hp: '血量',
  advantages: '优势', disadvantages: '劣势', details: '详情',
  hidden_info: '隐藏信息', resistances: '抗性',
  // 子表容器（子表前缀经 formatPath 转成 BOSS1 / 技能1 …）
  bosses: 'BOSS',
}

/** 元数据字段名 — 过滤不展示（外键与排序键：两库不同不代表数据不同） */
const METADATA_FIELDS = ['id', 'sort_order', 'character_id', 'weapon_id', 'element_id', 'element', 'challenge_id']

/** 存储 JSON 字符串的字段名 — 跳过 stripFormatTags，直接比较原始值
 *  （展示层同样要判断「这段文本该不该去格式标记」，所以导出） */
export const JSON_STRING_FIELDS = new Set(['skill_table', 'gallery_images'])

/** 富文本格式标记白名单（与 colorMarkup 的 tokenize/stripFormatting 保持一致）：
 *  [color=#xxx]/[color=name]/[/color]、[b]/[/b]、[i]/[/i]、[note="..."]/[/note]
 *  其余方括号内容（如武器精炼数值 [52/65/78/91/104]、[effect:名称] 引用等）
 *  属于数据本身，一律原样保留，避免误过滤重要信息 */
const FORMAT_TAG_PATTERNS = [
  /\[color=(?:#[0-9a-fA-F]{3,8}|[a-zA-Z]+)\]/g,
  /\[\/color\]/g,
  /\[b\]/g,
  /\[\/b\]/g,
  /\[i\]/g,
  /\[\/i\]/g,
  /\[note="[^"]*"\]/g,
  /\[\/note\]/g,
]

/** 去除富文本格式标记（白名单制），保留数据型方括号内容 */
export function stripFormatTags(str) {
  if (typeof str !== 'string') return str
  let out = str
  for (const re of FORMAT_TAG_PATTERNS) out = out.replace(re, '')
  return out
}

/** 递归深度比较两个 JSON 值，返回差异路径列表 */
export function deepDiff(a, b, path = '') {
  const diffs = []
  // 如果一个是 null/undefined 而另一个不是
  if (a == null && b != null) { diffs.push({ path, type: 'changed', oldVal: a, newVal: b }); return diffs }
  if (a != null && b == null) { diffs.push({ path, type: 'changed', oldVal: a, newVal: b }); return diffs }
  if (typeof a !== typeof b) { diffs.push({ path, type: 'changed', oldVal: a, newVal: b }); return diffs }

  if (typeof a === 'object' && a !== null && b !== null) {
    if (Array.isArray(a) && Array.isArray(b)) {
      const maxLen = Math.max(a.length, b.length)
      for (let i = 0; i < maxLen; i++) {
        if (i >= a.length) { diffs.push({ path: `${path}[${i}]`, type: 'added', oldVal: undefined, newVal: b[i] }); continue }
        if (i >= b.length) { diffs.push({ path: `${path}[${i}]`, type: 'removed', oldVal: a[i], newVal: undefined }); continue }
        diffs.push(...deepDiff(a[i], b[i], `${path}[${i}]`))
      }
    } else {
      const allKeys = new Set([...Object.keys(a), ...Object.keys(b)])
      for (const k of allKeys) {
        if (!(k in a)) { diffs.push({ path: `${path}.${k}`, type: 'added', oldVal: undefined, newVal: b[k] }); continue }
        if (!(k in b)) { diffs.push({ path: `${path}.${k}`, type: 'removed', oldVal: a[k], newVal: undefined }); continue }
        diffs.push(...deepDiff(a[k], b[k], `${path}.${k}`))
      }
    }
  } else if (a !== b) {
    diffs.push({ path, type: 'changed', oldVal: a, newVal: b })
  }
  return diffs
}

/** 解析 data_json 字段并对比两条记录 */
export function compareRecords(extRecord, curRecord) {
  try {
    const extData = typeof extRecord.data_json === 'string' ? JSON.parse(extRecord.data_json) : extRecord.data_json || extRecord
    const curData = typeof curRecord.data_json === 'string' ? JSON.parse(curRecord.data_json) : curRecord.data_json || curRecord
    return deepDiff(extData, curData)
  } catch {
    return deepDiff(extRecord, curRecord)
  }
}

/**
 * 圣遗物 ↔ 炼武秘境标点 关联索引
 * 从 map_marker_placements.special_function.tooltip.artifacts 提取；
 * 展示名称优先取标点自定义名称（custom_name），为空时回退标点模板名。
 * 返回 Map<artifactId, Array<{ key, markerName }>>，key = map_id|marker_id|custom_name
 * （同一标点模板可放置多个不同自定义名称的标点，如多个炼武秘境，因此 key 含自定义名称）
 */
export function buildSourceLinkIndex(placements, markers) {
  const markerNameMap = new Map()
  for (const m of markers || []) markerNameMap.set(m.id, m.name_zh || '')
  const index = new Map()
  const push = (map, id, entry) => {
    if (!map.has(id)) map.set(id, [])
    map.get(id).push(entry)
  }
  for (const p of placements || []) {
    let sf = null
    try {
      sf = typeof p.special_function === 'string' ? JSON.parse(p.special_function) : p.special_function
    } catch { continue }
    const arts = sf?.tooltip?.artifacts
    if (!Array.isArray(arts) || arts.length === 0) continue
    const customName = (p.custom_name || '').trim()
    const markerName = customName || markerNameMap.get(p.marker_id) || '未命名标点'
    const key = `${p.map_id}|${p.marker_id}|${customName}`
    for (const id of arts) push(index, Number(id), { key, markerName })
  }
  // 排序保证跨库对比顺序确定
  for (const arr of index.values()) {
    arr.sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0))
  }
  return index
}

/** 对比某圣遗物在两个库中的来源关联标点，生成差异条目（以标点自定义名称呈现） */
export function buildSourceLinkDiffs(extLinks, curLinks) {
  const diffs = []
  const extKeyed = new Map(extLinks.map(l => [l.key, l]))
  const curKeyed = new Map(curLinks.map(l => [l.key, l]))
  // 当前库新增的关联标点
  for (const [key, l] of curKeyed) {
    const old = extKeyed.get(key)
    if (!old) {
      diffs.push({ path: '.sourceLink', type: 'added', oldVal: undefined, newVal: l.markerName })
    } else if (old.markerName !== l.markerName) {
      diffs.push({ path: '.sourceLink', type: 'changed', oldVal: old.markerName, newVal: l.markerName })
    }
  }
  // 导入库中存在、当前库已移除的关联标点
  for (const [key, l] of extKeyed) {
    if (!curKeyed.has(key)) {
      diffs.push({ path: '.sourceLink', type: 'removed', oldVal: l.markerName, newVal: undefined })
    }
  }
  return diffs
}

/** 格式化路径为可读标签 */
export function formatPath(path) {
  // 保留前导点用于匹配嵌套结构
  let p = path
  // 将 .skills[N] 转换为 > 技能N
  p = p.replace(/\.skills\[(\d+)\]/g, (_, idx) => ` > 技能${parseInt(idx) + 1}`)
  p = p.replace(/\.constellations\[(\d+)\]/g, (_, idx) => ` > 命之座${parseInt(idx) + 1}`)
  p = p.replace(/\.talents\[(\d+)\]/g, (_, idx) => ` > 天赋${parseInt(idx) + 1}`)
  p = p.replace(/\.relatedEffects\[(\d+)\]/g, (_, idx) => ` > 额外效果${parseInt(idx) + 1}`)
  p = p.replace(/\.outfits\[(\d+)\]/g, (_, idx) => ` > 衣装${parseInt(idx) + 1}`)
  p = p.replace(/\.bosses\[(\d+)\]/g, (_, idx) => ` > BOSS${parseInt(idx) + 1}`)
  p = p.replace(/\.(\w+)/g, (_, field) => {
    const label = FIELD_LABELS[field]
    return label ? ` > ${label}` : ` > ${field}`
  })
  // 去掉开头的 >
  p = p.replace(/^ > /, '')
  // 处理数组索引
  p = p.replace(/\[(\d+)\]/g, (_, idx) => `[${idx}]`)
  return p
}

/** 判断值是否为简单类型（可直接展示） */
export function isSimple(val) {
  return val === null || val === undefined || typeof val === 'string' || typeof val === 'number' || typeof val === 'boolean'
}

/** 将值转为展示文本 */
export function valToText(val, maxLen = 200) {
  if (val === null || val === undefined) return '—'
  if (typeof val === 'string') return val.length > maxLen ? val.slice(0, maxLen) + '…' : val
  if (typeof val === 'object') {
    try { return JSON.stringify(val, null, 1).slice(0, maxLen) } catch { return String(val) }
  }
  return String(val)
}

// ── 对比范围（数据驱动：加板块只需要在这里加一条）──

/** 幽境危战：期次排序用的难度顺序（与 ChallengesPage 的三档一致）
 *  真实数据是 treacherous / fearless / desperate；normal / hard 是旧测试
 *  fixture 的叫法，一并保留别名，避免两边排序口径分叉。 */
const PERILOUS_DIFFICULTY_ORDER = {
  treacherous: 0, normal: 0,
  fearless: 1, hard: 1,
  desperate: 2,
}

export const TABLE_SPECS = [
  {
    key: 'characters',
    label: '角色',
    subTables: [
      { table: 'character_talents', prefix: 'skills' },
      { table: 'character_constellations', prefix: 'constellations' },
      { table: 'character_related_effects', prefix: 'relatedEffects' },
      { table: 'character_outfits', prefix: 'outfits' },
    ],
    image: row => row.card_art || row.splash_art || null,
  },
  {
    key: 'weapons',
    label: '武器',
    image: row => row.simple_art || null,
  },
  {
    key: 'artifacts',
    label: '圣遗物',
    image: row => row.flower_image || row.circlet_image || null,
    /** 来源关联标点：只有圣遗物有这份「炼武秘境」关联 */
    sourceLink: true,
  },
  {
    key: 'perilous_trail',
    label: '幽境危战',
    /** 主表是 challenges，只取幽境危战的期次（同表还放着深境螺旋 / 幻想真境剧诗） */
    sourceTable: 'challenges',
    filter: row => row.type === 'perilous_trail',
    /** 期次名称带上版本号：列表里「7.1 烁煌之役」比「烁煌之役」好认 */
    name: row => [row.version, row.name_zh].filter(Boolean).join(' '),
    subTables: [{
      table: 'perilous_trail_bosses',
      prefix: 'bosses',
      fk: 'challenge_id',
      sort: (a, b) => {
        const da = PERILOUS_DIFFICULTY_ORDER[a.difficulty] ?? 99
        const db = PERILOUS_DIFFICULTY_ORDER[b.difficulty] ?? 99
        if (da !== db) return da - db
        return (a.boss_index || 0) - (b.boss_index || 0)
      },
    }],
    /** 期次本身没有图：拿第一个有图的 BOSS 顶在列表上 */
    image: (row, id, ctx) => firstBossImage(ctx?.curData, id) || firstBossImage(ctx?.extData, id),
  },
]

/** 某期幽境危战第一个有图的 BOSS 图（按难度 + 序号排序后取） */
function firstBossImage(data, challengeId) {
  const spec = TABLE_SPECS.find(s => s.key === 'perilous_trail')
  const sub = spec.subTables[0]
  const rows = (data?.[sub.table] || [])
    .filter(r => r.challenge_id == challengeId)
    .slice()
    .sort(sub.sort)
  const hit = rows.find(r => r.boss_image)
  return hit ? hit.boss_image : null
}

/** 差异过滤：元数据字段不展示；纯格式标记差异（两库只是标记写法不同）不算差异 */
function isReportableDiff(d) {
  const leafField = d.path.split('.').pop()
  if (METADATA_FIELDS.includes(leafField)) return false
  if (typeof d.oldVal !== 'string' || typeof d.newVal !== 'string') return true
  if (JSON_STRING_FIELDS.has(leafField)) return d.oldVal !== d.newVal
  return stripFormatTags(d.oldVal) !== stripFormatTags(d.newVal)
}

/** 取主表某条的差异（含各子表，子表路径带前缀） */
function diffOneItem(spec, id, extMap, curMap, extData, curData, linkIndexes) {
  const diffs = compareRecords(extMap[id], curMap[id]).filter(isReportableDiff)

  for (const sub of spec.subTables || []) {
    const sortFn = sub.sort || ((a, b) => (a.sort_order || 0) - (b.sort_order || 0))
    // 子表归属键：角色子表是 character_id，幽境危战 BOSS 是 challenge_id
    const fk = sub.fk || 'character_id'
    const keyOf = sub.filter || (r => r[fk] == id)
    const extSubs = (extData[sub.table] || []).filter(keyOf).slice().sort(sortFn)
    const curSubs = (curData[sub.table] || []).filter(keyOf).slice().sort(sortFn)
    const maxLen = Math.max(extSubs.length, curSubs.length)
    for (let i = 0; i < maxLen; i++) {
      const prefix = `.${sub.prefix}[${i}]`
      const subDiffs = compareRecords(extSubs[i] || {}, curSubs[i] || {}).filter(isReportableDiff)
      for (const d of subDiffs) diffs.push({ ...d, path: prefix + d.path })
    }
  }

  // 圣遗物来源关联标点对比（新增/移除/改名，以关联标点的自定义名称呈现）
  if (spec.sourceLink && linkIndexes) {
    diffs.push(...buildSourceLinkDiffs(
      linkIndexes.ext.get(Number(id)) || [],
      linkIndexes.cur.get(Number(id)) || [],
    ))
  }
  return diffs
}

/**
 * compareDatabases(extData, curData) — 两份数据库快照（表名 → 行数组）的差异结果
 *
 * @returns {{ [table]: { label: string, items: Array, total: number } }}
 *   items: [{ id, name, diffs, count, imageFile, table }]，按差异条数降序
 */
export function compareDatabases(extData, curData) {
  const result = {}
  const linkIndexes = {
    ext: buildSourceLinkIndex(extData?.map_marker_placements, extData?.map_markers),
    cur: buildSourceLinkIndex(curData?.map_marker_placements, curData?.map_markers),
  }

  for (const spec of TABLE_SPECS) {
    const sourceTable = spec.sourceTable || spec.key
    const filterRow = spec.filter || (() => true)
    const extRows = (extData?.[sourceTable] || []).filter(filterRow)
    const curRows = (curData?.[sourceTable] || []).filter(filterRow)
    const extMap = {}
    for (const r of extRows) if (r.id != null) extMap[r.id] = r
    const curMap = {}
    for (const r of curRows) if (r.id != null) curMap[r.id] = r

    const items = []
    for (const id of Object.keys(extMap)) {
      if (!(id in curMap)) continue   // 只比两库共有的条目
      const diffs = diffOneItem(spec, id, extMap, curMap, extData, curData, linkIndexes)
      if (diffs.length === 0) continue

      const row = curMap[id] || extMap[id]
      const name = spec.name ? spec.name(row) : (row?.name_zh || id)
      const imageFile = spec.image ? spec.image(row, id, { extData, curData }) : null
      items.push({ id, name: name || id, diffs, count: diffs.length, imageFile, table: spec.key })
    }
    items.sort((a, b) => b.count - a.count)
    result[spec.key] = { label: spec.label, items, total: items.length }
  }
  return result
}

/** 有差异的分类键（按 TABLE_SPECS 顺序），第一个用来做默认 Tab */
export function firstTabWithDiff(result) {
  for (const spec of TABLE_SPECS) {
    if ((result?.[spec.key]?.total || 0) > 0) return spec.key
  }
  return TABLE_SPECS[0].key
}
