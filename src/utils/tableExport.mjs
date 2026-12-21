// ═════════════════════════════════════════════════════════════════
// tableExport.mjs — 业务表格 → XLSX 工作表行数据（纯函数）
//
// 页面只负责按钮与文件名，行列展开、JSON 字段解析放在这里，方便 Node 单测。
// ═════════════════════════════════════════════════════════════════

/** 技能表可能来自数据库 JSON 字符串，也可能是编辑中的对象 */
export function parseSkillRows(skillTable) {
  let parsed = skillTable
  if (typeof parsed === 'string') {
    try { parsed = JSON.parse(parsed) } catch (_) { return [] }
  }
  return Array.isArray(parsed?.rows) ? parsed.rows : []
}

/** 技能倍率的等级列数：固有天赋（特殊）只有 1 级，其余 15 级 */
export function skillLevelCount(talentType) {
  return talentType === 'passive_special' ? 1 : 15
}

/** 一张技能表 → XLSX sheet（第一行是表头，第一列是属性名） */
export function buildSkillSheet(talent, fallbackName = '技能倍率') {
  const rows = parseSkillRows(talent?.skill_table ?? talent)
  if (!rows.length) return null
  const levels = skillLevelCount(talent?.type)
  const body = rows
    .filter(row => row && (
      String(row.label || '').trim()
      || (Array.isArray(row.values) && row.values.slice(0, levels).some(v => String(v ?? '').trim()))
    ))
    .map(row => {
      const values = Array.isArray(row.values) ? row.values : []
      return [
        row.label || '',
        ...Array.from({ length: levels }, (_, i) => values[i] ?? ''),
      ]
    })
  if (body.length === 0) return null
  return {
    name: talent?.name_zh || fallbackName,
    rows: [
      ['属性', ...Array.from({ length: levels }, (_, i) => `Lv.${i + 1}`)],
      ...body,
    ],
  }
}

/** 全部非固有天赋 → 工作簿里的多张 sheet（沿用传入顺序） */
export function buildSkillSheets(talents) {
  const sheets = []
  const used = new Set()
  for (const talent of talents || []) {
    if (!talent || talent.type === 'passive') continue
    const sheet = buildSkillSheet(talent)
    if (!sheet) continue
    let name = sheet.name
    if (used.has(name)) name = `${name} (${used.size + 1})`
    used.add(name)
    sheets.push({ ...sheet, name })
  }
  return sheets
}

/**
 * 导出选择界面用的技能条目：保留类型标签和行/等级数，sheet 直接交给 XLSX 生成。
 * typeMeta 传入页面自己的 TALENT_TYPES，避免这个纯数据模块知道 UI 配色。
 */
export function buildSkillExportItems(talents, typeMeta = {}) {
  const items = []
  for (const talent of talents || []) {
    if (!talent || talent.type === 'passive') continue
    const sheet = buildSkillSheet(talent)
    if (!sheet) continue
    const meta = typeMeta[talent.type] || {}
    items.push({
      id: talent.id ?? `skill-${items.length + 1}`,
      name: talent.name_zh || sheet.name,
      typeLabel: meta.label || talent.type || '技能',
      typeColor: meta.color || 'bg-surface-800 text-surface-300 border-surface-700',
      levels: Math.max(0, (sheet.rows[0]?.length || 1) - 1),
      rows: Math.max(0, sheet.rows.length - 1),
      sheet,
    })
  }
  return items
}

/** 数据板块的 tables JSON → 多张 sheet */
export function buildDataTableSheets(tables) {
  let parsed = tables
  if (typeof parsed === 'string') {
    try { parsed = JSON.parse(parsed) } catch (_) { return [] }
  }
  if (!Array.isArray(parsed)) return []
  const sheets = []
  for (let i = 0; i < parsed.length; i++) {
    const table = parsed[i] || {}
    const headers = Array.isArray(table.headers) ? table.headers : []
    const rows = Array.isArray(table.rows) ? table.rows.filter(Array.isArray) : []
    if (headers.length === 0 && rows.length === 0) continue
    const colCount = Math.max(1, headers.length, ...rows.map(row => row.length))
    const headerRow = Array.from(
      { length: colCount },
      (_, ci) => String(headers[ci] ?? '').trim() || `列${ci + 1}`,
    )
    sheets.push({
      name: table.title || `表格${i + 1}`,
      rows: [headerRow, ...rows.map(row => (
        Array.from({ length: colCount }, (_, ci) => row[ci] ?? '')
      ))],
      // 没有任何内容的空表不导出
      _empty: rows.every(row => row.every(cell => !String(cell ?? '').trim())),
    })
  }
  return sheets.filter(sheet => !sheet._empty).map(({ _empty, ...sheet }) => sheet)
}

function parseTags(tags) {
  let parsed = tags
  if (typeof parsed === 'string') {
    try { parsed = JSON.parse(parsed) } catch (_) { parsed = String(tags).split(',') }
  }
  return Array.isArray(parsed) ? parsed.filter(Boolean) : []
}

/** 数据板块左列列表 → 一张 sheet（保留完整正文，导出后可继续编辑） */
export function buildGameDataListSheet(rows, categoryLabels = {}) {
  const body = (rows || []).map(row => [
    categoryLabels[row.category] || row.category || '',
    row.title_zh || '',
    row.content || '',
    parseTags(row.tags).join('、'),
    row.updated_at || '',
  ])
  return {
    name: '游戏数据',
    rows: [['分类', '标题', '内容', '标签', '更新时间'], ...body],
  }
}

/** 角色技能导出文件名：<角色>_技能倍率.xlsx / <角色>_<技能>_倍率.xlsx */
export function skillFileName(characterName, talentName, all = false) {
  const parts = [characterName, all ? '技能倍率' : talentName, all ? '' : '倍率']
    .map(part => String(part || '').trim())
    .filter(Boolean)
  return `${parts.join('_')}.xlsx`
}
