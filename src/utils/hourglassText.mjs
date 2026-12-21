// ═════════════════════════════════════════════════════════════════
// hourglassText.mjs — 时之沙的文本差异工具（从 components/Hourglass.jsx 抽出）
//
// 字段差异视图（DetailView）与页面视图（PageCompareView）共用同一套：
//   wordDiff           词级 LCS 差异
//   compareSkillRows   技能倍率表逐格对比
//   safeParse / isSkillTable
//   mergeSkillTableDiffs  把 .skill_table.* 子差异归并成一条表格差异
// ═════════════════════════════════════════════════════════════════

/** 基于 LCS 的词级文本差异：返回分段数组 [{ type: 'same'|'added'|'removed', text }] */
export function wordDiff(oldText, newText) {
  if (typeof oldText !== 'string' || typeof newText !== 'string') return null
  // 分词：按词边界分割，保留分隔符（含 [ ]，使精炼数值 [52/65/78/91/104] 等可按单元高亮）
  const tokenize = (s) => {
    const tokens = []
    let last = 0
    const re = /(\s+|[,.!?;:，。！？；：、()（）【】·\n\r+\-*/×%\[\]])/g
    let m
    while ((m = re.exec(s)) !== null) {
      if (m.index > last) tokens.push(m.input.slice(last, m.index))
      tokens.push(m[0])
      last = m.index + m[0].length
    }
    if (last < s.length) tokens.push(s.slice(last))
    return tokens
  }

  const oldTokens = tokenize(oldText)
  const newTokens = tokenize(newText)
  const m = oldTokens.length, n = newTokens.length

  // DP 求 LCS
  const dp = Array.from({ length: m + 1 }, () => new Uint16Array(n + 1))
  for (let i = 1; i <= m; i++) {
    for (let j = 1; j <= n; j++) {
      dp[i][j] = oldTokens[i - 1] === newTokens[j - 1]
        ? dp[i - 1][j - 1] + 1
        : Math.max(dp[i - 1][j], dp[i][j - 1])
    }
  }

  // 回溯构建分段
  const segments = []
  let i = m, j = n
  const stack = []
  while (i > 0 || j > 0) {
    if (i > 0 && j > 0 && oldTokens[i - 1] === newTokens[j - 1]) {
      stack.push({ type: 'same', text: oldTokens[i - 1] })
      i--; j--
    } else if (j > 0 && (i === 0 || dp[i][j - 1] >= dp[i - 1][j])) {
      stack.push({ type: 'added', text: newTokens[j - 1] })
      j--
    } else {
      stack.push({ type: 'removed', text: oldTokens[i - 1] })
      i--
    }
  }
  // 合并连续的相同类型
  const result = []
  for (const seg of stack.reverse()) {
    const lastIdx = result.length - 1
    if (lastIdx >= 0 && result[lastIdx].type === seg.type) {
      result[lastIdx].text += seg.text
    } else {
      result.push({ ...seg })
    }
  }
  return result
}

/** 归并 skill_table 子路径的差异为一条表格差异 */
export function mergeSkillTableDiffs(diffs) {
  const merged = []
  const tableGroups = {}

  for (const d of diffs) {
    // 匹配 .skills[N].skill_table.rows[...] 或 .skills[N].skill_table（整表变化）
    const match = d.path.match(/^(.*\.skill_table)(\.|$)/)
    if (match) {
      const prefix = match[1]
      if (!tableGroups[prefix]) {
        tableGroups[prefix] = { idx: merged.length }
        merged.push({ __tableDiff: true, path: prefix, subDiffs: [] })
      }
      merged[tableGroups[prefix].idx].subDiffs.push(d)
    } else {
      merged.push(d)
    }
  }
  return merged
}

/** 对比两个 skill_table rows 数组，返回变化信息 */
export function compareSkillRows(extRows, curRows) {
  const changedCells = new Set()   // "ri-ci" 格式，ri 在各自的 rows 数组中的索引
  const rowStatus = new Map()      // ri → 'modified' | 'added' | 'removed'
  const labelChanged = new Set()   // ri — label 不同的行

  // 阶段一：按 label 精确匹配
  const curByLabel = new Map()
  curRows.forEach((r, i) => { if (r.label) curByLabel.set(r.label, i) })
  const matchedExt = new Set()
  const matchedCur = new Set()

  for (let ei = 0; ei < extRows.length; ei++) {
    const extRow = extRows[ei]
    const ci = curByLabel.get(extRow.label)
    if (ci !== undefined && !matchedCur.has(ci)) {
      matchedExt.add(ei)
      matchedCur.add(ci)
      const curRow = curRows[ci]
      // 逐值对比
      const maxVals = Math.max(extRow.values?.length || 0, curRow.values?.length || 0)
      let hasDiff = false
      for (let vi = 0; vi < maxVals; vi++) {
        if (extRow.values?.[vi] !== curRow.values?.[vi]) {
          changedCells.add(`${ei}-${vi}`)
          changedCells.add(`${ci}-${vi}`)
          hasDiff = true
        }
      }
      if (hasDiff) {
        rowStatus.set(ei, 'modified')
        rowStatus.set(ci, 'modified')
      }
    }
  }

  // 阶段二：未匹配的行按位置索引 fallback（处理 label 被修改等场景）
  const maxLen = Math.max(extRows.length, curRows.length)
  for (let i = 0; i < maxLen; i++) {
    const extRow = extRows[i]
    const curRow = curRows[i]
    const extUnmatched = extRow && !matchedExt.has(i)
    const curUnmatched = curRow && !matchedCur.has(i)

    if (extUnmatched && curUnmatched) {
      // 位置匹配：label 不同但在同一位置 → 修改（label 可能变了）
      matchedExt.add(i)
      matchedCur.add(i)
      rowStatus.set(i, 'modified')
      if (extRow.label !== curRow.label) {
        labelChanged.add(i)
      }
      // 逐值对比
      const maxVals = Math.max(extRow.values?.length || 0, curRow.values?.length || 0)
      for (let vi = 0; vi < maxVals; vi++) {
        if (extRow.values?.[vi] !== curRow.values?.[vi]) {
          changedCells.add(`${i}-${vi}`)
        }
      }
    } else if (extUnmatched) {
      // extRows 中独有的行 → old 侧为 removed
      rowStatus.set(i, 'removed')
      for (let vi = 0; vi < (extRow.values?.length || 0); vi++) {
        changedCells.add(`${i}-${vi}`)
      }
    } else if (curUnmatched) {
      // curRows 中独有的行 → new 侧为 added
      rowStatus.set(i, 'added')
      for (let vi = 0; vi < (curRow.values?.length || 0); vi++) {
        changedCells.add(`${i}-${vi}`)
      }
    }
  }

  return { changedCells, rowStatus, labelChanged }
}

export function safeParse(v) {
  if (typeof v === 'object' && v !== null) return v
  if (typeof v !== 'string') return null
  try { return JSON.parse(v) } catch { return null }
}

/** 检测值是否为 skill_table 对象 { rows: [{ label, values }] } */
export function isSkillTable(val) {
  if (!val || typeof val !== 'object' || Array.isArray(val)) return false
  const obj = typeof val === 'string' ? safeParse(val) : val
  if (!obj || !Array.isArray(obj.rows) || obj.rows.length === 0) return false
  return obj.rows.every(r => r && typeof r.label === 'string' && Array.isArray(r.values))
}
