/** 世界树账号 / GOOD-only 账号 / GOOD 数据读取的共享工具。 */
import { parseGoodDocument } from './goodImport.mjs'
import { mergeWorldtreeAccounts } from './worldtreeAccounts.mjs'

export async function listGoodAccounts() {
  const [apiRes, goodRes] = await Promise.all([
    window.electronAPI?.genshinListAccounts ? window.electronAPI.genshinListAccounts() : Promise.resolve(null),
    window.electronAPI?.goodImportList ? window.electronAPI.goodImportList() : Promise.resolve(null),
  ])
  const api = apiRes?.success ? (apiRes.accounts || []) : []
  const snapshots = goodRes?.success ? (goodRes.snapshots || []) : []
  return mergeWorldtreeAccounts(api, snapshots).accounts
}

export async function loadLatestGood(uid) {
  if (!uid) return null
  const res = await window.electronAPI?.goodImportLatest?.(String(uid))
  if (!res?.success || !res.snapshot) return null
  const parsed = parseGoodDocument(res.snapshot.text)
  if (!parsed.ok) return null
  return { snapshot: res.snapshot, parsed }
}

export function materialCounts(parsed) {
  return new Map((parsed?.data?.materials || []).map((item) => [Number(item.id), Number(item.count) || 0]))
}

export function currencyValues(parsed) {
  const raw = parsed?.data?.currencies || {}
  const pick = (...keys) => {
    for (const key of keys) {
      if (raw[key] != null) return Number(raw[key]) || 0
    }
    return 0
  }
  return {
    primogems: pick('primogems'),
    mora: pick('mora'),
    genesisCrystals: pick('genesis_crystals', 'genesisCrystals'),
    intertwinedFates: pick('intertwined_fates', 'intertwinedFates'),
    acquaintFates: pick('acquaint_fates', 'acquaintFates'),
    starglitter: pick('starglitter'),
    stardust: pick('stardust'),
  }
}

/**
 * 从 GOOD 快照构造养成计算器的「已有」映射。
 *
 * 摩拉（物品 ID 202）是特例：GGScanner / ggcapture 只能从**物品包**导出
 * `materials`，而游戏物品包不含摩拉；新版会把 202 额外映射到 `currencies.mora`，
 * 但两者都可能缺失。此时若像普通材料一样写 0，用户刚填好的摩拉就会被一次
 * 「填入已有材料」清零，所以**没有摩拉数据时保留原值**（没有原值则不入库）。
 *
 * @param {object} parsed parseGoodDocument() 的结果
 * @param {Array<{key:string,id:number,kind?:string}>} rows 计算器的需求行
 * @param {object} previous 当前「已有」映射，用于保留无法抓取的摩拉
 * @returns {{owned:object, matched:number, moraMissing:boolean, keptMora:number|null}}
 *          matched 只统计真正来自快照的行；keptMora 是保留下来的非零摩拉。
 */
export function buildGoodOwned(parsed, rows, previous = {}) {
  const counts = materialCounts(parsed)
  const currencies = parsed?.data?.currencies || null
  const currencyMora = currencies && currencies.mora != null ? Number(currencies.mora) || 0 : null
  const owned = {}
  let matched = 0
  let moraMissing = false
  let keptMora = null

  for (const row of rows || []) {
    if (!row || row.key == null) continue
    const key = String(row.key)
    const count = counts.get(Number(row.id))
    if (count != null) {
      owned[key] = count
      matched += 1
      continue
    }
    if (row.kind === 'mora') {
      if (currencyMora != null) {
        owned[key] = currencyMora
        matched += 1
      } else {
        moraMissing = true
        const prev = Number(previous?.[key])
        if (previous?.[key] != null && Number.isFinite(prev)) {
          const value = Math.max(0, Math.trunc(prev))
          owned[key] = value
          if (value > 0) keptMora = value
        }
      }
      continue
    }
    owned[key] = 0
  }

  return { owned, matched, moraMissing, keptMora }
}
