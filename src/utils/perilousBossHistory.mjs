// ═════════════════════════════════════════════════════════════════
// perilousBossHistory.mjs — 幽境危战往期 BOSS 汇总（编辑页「复用往期 BOSS」）
//
// 危战每期三个位置只是当期的展示顺序，同一个 BOSS 返场时位置可以不同，
// 所以只能按 BOSS 本体名归并，不能按 boss_index 归组。
// 同一 BOSS 的三个难度分别从各自的历史里汇总：显示名取该难度最新一期
// （后缀可能随版本改名），其余字段按「字段」取该难度最新非空值，最新
// 一期缺项时用更早版本兜底，详情取该难度历史最长一版。
// 不同难度的 BOSS 图片并不一样（N4/N5 是怪物图标，N6 是剧情横幅），
// 优劣势、抗性等也随难度变化，所以字段只在同难度内取值，不能跨难度混用；
// 「信息补充」只有 N6（绝境）有。
// ═════════════════════════════════════════════════════════════════

import { stripFormatting } from './stripMarkup.mjs'

// 绝境（N6）的 BOSS 图是剧情横幅；N4/N5 用的是怪物图标。
// N4/N5 的记录里若出现这个前缀（例如被旧版复用错误写入），不能采用。
const DESPERATE_IMAGE_PREFIX = 'UI_Img_LeyLineChallenge_'

function compareVersion(a, b) {
  const pa = String(a || '').split('.').map(n => Number(n) || 0)
  const pb = String(b || '').split('.').map(n => Number(n) || 0)
  const len = Math.max(pa.length, pb.length)
  for (let i = 0; i < len; i++) {
    const diff = (pa[i] || 0) - (pb[i] || 0)
    if (diff) return diff
  }
  return 0
}

/**
 * 在同一难度的一组往期行里按字段取「最新非空」的值。
 * 最新一期可能整体缺图 / 缺信息补充，不能让更早版本的非空值因为版本较旧被丢掉。
 */
function pickLatestValue(rows, field, normalize) {
  let best = ''
  let bestVersion = null
  for (const row of rows) {
    const raw = row[field]
    const value = normalize ? normalize(raw) : raw
    if (!value) continue
    const version = String(row.version || '')
    const cmp = bestVersion === null ? 1 : compareVersion(version, bestVersion)
    if (cmp > 0) {
      best = value
      bestVersion = version
    }
  }
  return best
}

function pickLongestValue(rows, field) {
  let best = ''
  for (const row of rows) {
    if (String(row[field] || '').length > best.length) best = row[field]
  }
  return best
}

/**
 * 汇总同一难度下的往期记录：每个字段都取该难度的最新非空值。
 * 调用方保证 rows 非空，且来自同一个 BOSS 本体 + 同一个难度。
 * difficulty 用于避免把 N6 的横幅图 / 信息补充误当成 N4、N5 的字段。
 */
function mergeBossRows(rows, difficulty) {
  let latestRow = rows[0]
  for (const row of rows) {
    if (compareVersion(row.version, latestRow.version) >= 0) latestRow = row
  }
  const image = pickLatestValue(rows, 'boss_image', raw => {
    const value = String(raw || '').trim()
    if (!value) return ''
    if (difficulty !== 'desperate' && value.startsWith(DESPERATE_IMAGE_PREFIX)) return ''
    return value
  })
  return {
    name: latestRow.fullName,
    version: latestRow.version,
    image,
    level: pickLatestValue(rows, 'boss_level', v => String(v || '').trim()),
    hp: pickLatestValue(rows, 'boss_hp', v => String(v || '').trim()),
    details: pickLongestValue(rows, 'details'),
    advantages: pickLatestValue(rows, 'advantages'),
    disadvantages: pickLatestValue(rows, 'disadvantages'),
    hidden_info: difficulty === 'desperate' ? pickLatestValue(rows, 'hidden_info') : '',
    resistances: pickLatestValue(rows, 'resistances'),
  }
}

/**
 * 把 perilous_trail_bosses 的往期行汇总成 BOSS 列表。
 * 任意行的 boss_index（位置）都不参与分组。
 */
export function buildPerilousBossHistory(rows = []) {
  const groups = new Map()
  for (const row of rows || []) {
    if (!row) continue
    const fullName = stripFormatting(row.boss_name).trim()
    if (!fullName) continue
    // 危战不同难度会给同一个 BOSS 加不同后缀（·奋进 / ·狂飙突噬），
    // 复用时按基础名归一组，再按难度分别记名字与数值。
    const name = fullName.split('·')[0].trim() || fullName
    const key = name.replace(/\s+/g, '')
    if (!key) continue
    let group = groups.get(key)
    if (!group) {
      group = { key, name, rows: [] }
      groups.set(key, group)
    }
    group.rows.push({ ...row, fullName, version: String(row.version || '') })
  }

  const items = []
  for (const group of groups.values()) {
    const groupRows = group.rows
    let latest = ''
    for (const row of groupRows) {
      if (!latest || compareVersion(row.version, latest) > 0) latest = row.version
    }
    const item = {
      key: group.key,
      name: group.name,
      count: groupRows.length,
      latest,
      byDiff: {},
    }

    const diffRows = new Map()
    for (const row of groupRows) {
      const diff = row.difficulty
      if (!diff) continue
      if (!diffRows.has(diff)) diffRows.set(diff, [])
      diffRows.get(diff).push(row)
    }
    for (const [diff, rowsOfDiff] of diffRows) {
      item.byDiff[diff] = mergeBossRows(rowsOfDiff, diff)
    }
    items.push(item)
  }
  return items.sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, 'zh-Hans-CN'))
}
