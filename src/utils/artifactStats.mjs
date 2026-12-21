/**
 * 圣遗物主词条数值。
 *
 * GOOD 只导出 mainStatKey / rarity / level，不导出主词条数值。
 * 本地表 src/data/artifact-main-stats.json 来自 genshin-optimizer（MIT），
 * 按 1-5 星、0-最大等级列出每个主词条的值（百分比为小数）。
 */

export function mainStatNumber(data, rarity, level, key) {
  const table = data?.[String(rarity)]?.[key]
  if (!Array.isArray(table) || !table.length) return null
  const index = Math.max(0, Math.min(table.length - 1, Math.round(Number(level) || 0)))
  const value = Number(table[index])
  if (!Number.isFinite(value)) return null
  if (String(key).endsWith('_')) return Math.round(value * 1000) / 10
  return Math.round(value)
}

export function formatMainStat(data, rarity, level, key) {
  const value = mainStatNumber(data, rarity, level, key)
  if (value == null) return null
  return String(key).endsWith('_') ? `${value}%` : String(value)
}
