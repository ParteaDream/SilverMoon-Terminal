/**
 * 世界树账号列表合并：扫码账号（genshin_accounts）+ GOOD 快照（good_snapshots）。
 *
 * 规则：
 *   - 同一个 UID 取最新一份 GOOD 快照；
 *   - 只有 GOOD 的 UID 也进入账号列表（sources=['good']）；
 *   - 两边都有时 sources=['login','good']；
 *   - 没有 UID 的快照放 unbound，等待用户绑定。
 */

export function mergeWorldtreeAccounts(apiAccounts = [], snapshots = []) {
  const latestByUid = new Map()
  const unbound = []

  for (const snapshot of Array.isArray(snapshots) ? snapshots : []) {
    if (!snapshot) continue
    if (snapshot.uid) {
      const uid = String(snapshot.uid)
      const current = latestByUid.get(uid)
      if (!current || String(snapshot.created_at || '') > String(current.created_at || '')) {
        latestByUid.set(uid, snapshot)
      }
    } else {
      unbound.push(snapshot)
    }
  }

  const merged = new Map()
  for (const account of Array.isArray(apiAccounts) ? apiAccounts : []) {
    if (!account) continue
    const uid = String(account.uid)
    merged.set(uid, {
      ...account,
      uid,
      sources: latestByUid.has(uid) ? ['login', 'good'] : ['login'],
      good: latestByUid.get(uid) || null,
    })
  }

  for (const [uid, snapshot] of latestByUid) {
    if (merged.has(uid)) continue
    merged.set(uid, {
      uid,
      nickname: 'GOOD 数据',
      level: null,
      sources: ['good'],
      good: snapshot,
      updated_at: snapshot.created_at,
    })
  }

  const accounts = [...merged.values()]
    .map((account) => {
      const times = [account.updated_at, account.good?.created_at].filter(Boolean).sort()
      return { ...account, updated_at: times[times.length - 1] || account.updated_at }
    })
    .sort((a, b) => String(b.updated_at || '').localeCompare(String(a.updated_at || '')))

  return { accounts, unbound }
}
