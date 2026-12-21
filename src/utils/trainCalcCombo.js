/**
 * trainCalcCombo.js — 组合（多角色 / 多武器）计算
 *
 * 组合是一份**存档**：成员（角色/武器 + 各自的进度条区间）+ 用户输入（已有材料、合成加成）
 * 都存在 user.db 的 traincalc_states 里（key = combo_<id>），可命名、随时打开。
 *
 * 本模块只做纯逻辑：
 *   · 把多个成员的需求行按材料合并成一份总需求
 *   · 存档的形状规范化 / 新建 / 命名
 */

import { expToOres } from './trainCalcMath.js'

/** 成员 key：角色与武器可能同 id，故带前缀 */
export const memberKey = (mode, id) => `${mode === 'weapon' ? 'w' : 'c'}${id}`

/** 新建一个空存档 */
export function createArchive(name) {
  return {
    v: 1,
    name: name || '未命名组合',
    members: [],          // [{ key, mode, id, ranges? , range?, travelerElement? }]
    owned: {},            // 组合级「已有材料」（一份库存，合计需求一起抵扣）
    bonus: {},            // 组合级合成加成选人
    createdAt: Date.now(),
    updatedAt: Date.now(),
  }
}

/** 兼容旧/坏存档：补齐字段、去掉重复成员 */
export function normalizeArchive(raw) {
  const base = createArchive(String(raw?.name || '').trim())
  if (!raw || typeof raw !== 'object') return base
  const seen = new Set()
  const members = []
  for (const m of (Array.isArray(raw.members) ? raw.members : [])) {
    if (!m || !m.id) continue
    const mode = m.mode === 'weapon' ? 'weapon' : 'character'
    const key = memberKey(mode, m.id)
    if (seen.has(key)) continue
    seen.add(key)
    members.push({ ...m, key, mode, id: m.id })
  }
  return {
    ...base,
    ...raw,
    v: 1,
    name: String(raw.name || '').trim() || base.name,
    members,
    owned: raw.owned && typeof raw.owned === 'object' ? raw.owned : {},
    bonus: raw.bonus && typeof raw.bonus === 'object' ? raw.bonus : {},
    createdAt: raw.createdAt || Date.now(),
    updatedAt: raw.updatedAt || Date.now(),
  }
}

/**
 * 合并多个成员的需求结果
 * @param {Array<{result: {rows:Array, exp:number}|null}>} parts
 * @returns {{ rows: Array, exp: number }}
 */
export function aggregateTotals(parts) {
  const map = new Map()
  const oreRows = new Map()   // 精锻矿：不能把各成员的分解结果直接相加，要按经验合计后重新分解
  let exp = 0
  for (const part of parts || []) {
    const res = part?.result
    if (!res || res.empty) continue
    exp += res.exp || 0
    for (const r of (res.rows || [])) {
      if (r.optional) {
        // 其它「只作输入」的行：组合里保留一份即可
        if (!map.has(r.key)) map.set(r.key, { ...r, count: 0, remaining: 0 })
        continue
      }
      if (r.kind === 'ore' && r.oreExp) {
        // 每把武器的矿需求是它自己经验值的分解，直接相加会把余数重复计算
        if (!oreRows.has(r.key)) oreRows.set(r.key, { ...r, count: 0, remaining: 0, oreExp: r.oreExp, _exp: 0 })
        oreRows.get(r.key)._exp += (r.count || 0) * r.oreExp
        continue
      }
      const cur = map.get(r.key)
      if (cur) { cur.count += r.count; continue }
      map.set(r.key, { ...r, owned: 0, remaining: 0 })
    }
  }
  if (oreRows.size) {
    const list = [...oreRows.values()]
    const total = list.reduce((sum, r) => sum + r._exp, 0)
    const comb = expToOres(total, list.map(r => ({ id: r.key, exp: r.oreExp })))
    for (const r of list) {
      r.count = comb[r.key] || 0
      delete r._exp
      map.set(r.key, r)
    }
  }
  // 保持与原实现一致的排序（mora → exp 道具 → 元素石 → 突破 → …）
  const order = {
    mora: 0, exp: 1, expBook: 2, ore: 3, gem: 4, weaponAsc: 5, boss: 6, specialty: 7,
    talentBook: 8, weekly: 9, crown: 10, talentCommon: 11, weaponElite: 12, weaponCommon: 13, common: 14,
  }
  const rows = [...map.values()].sort((a, b) => {
    const oa = order[a.kind] ?? 50
    const ob = order[b.kind] ?? 50
    if (oa !== ob) return oa - ob
    const ra = a.rarity || 0
    const rb = b.rarity || 0
    if (ra !== rb) return ra - rb
    return String(a.name).localeCompare(String(b.name), 'zh')
  })
  return { rows, exp, empty: rows.length === 0 }
}

/** 组合里用到的合成加成类别（按材料类别决定，UI 只显示用得上的） */
export function comboBonusCategories(rows) {
  const cats = new Set()
  for (const r of (rows || [])) {
    if (r.kind === 'talentBook') cats.add('talent')
    else if (r.kind === 'weaponAsc') cats.add('weaponAsc')
    else if (['talentCommon', 'weaponElite', 'weaponCommon', 'common'].includes(r.kind)) cats.add('common')
  }
  return ['talent', 'weaponAsc', 'common'].filter(c => cats.has(c))
}

/** 存档列表排序：最近更新在前 */
export function sortArchives(list) {
  return [...(list || [])].sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0))
}
