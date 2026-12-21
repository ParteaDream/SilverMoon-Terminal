import assert from 'node:assert/strict'
import { mergeWorldtreeAccounts } from '../src/utils/worldtreeAccounts.mjs'

const api = [
  { uid: '100000001', nickname: '旅行者', level: 60, updated_at: '2026-10-19 10:00:00' },
  { uid: '100000009', nickname: '只有扫码', level: 55, updated_at: '2026-10-18 09:00:00' },
]
const snapshots = [
  { id: 'a', uid: '100000001', source: 'old.json', created_at: '2026-10-19 09:00:00', stats: { artifacts: 1 } },
  { id: 'b', uid: '100000001', source: 'new.json', created_at: '2026-10-19 12:00:00', stats: { artifacts: 2 } },
  { id: 'c', uid: 100000002, source: 'good-only.json', created_at: '2026-10-19 11:00:00', stats: { artifacts: 3 } },
  { id: 'd', uid: null, source: 'unbound.json', created_at: '2026-10-19 08:00:00', stats: { artifacts: 4 } },
]

const { accounts, unbound } = mergeWorldtreeAccounts(api, snapshots)
assert.equal(accounts.length, 3)
assert.equal(unbound.length, 1)
assert.equal(unbound[0].id, 'd')

const dual = accounts.find((account) => account.uid === '100000001')
assert.deepEqual(dual.sources, ['login', 'good'])
assert.equal(dual.good.id, 'b') // 最新快照
assert.equal(dual.nickname, '旅行者')

const loginOnly = accounts.find((account) => account.uid === '100000009')
assert.deepEqual(loginOnly.sources, ['login'])
assert.equal(loginOnly.good, null)

const goodOnly = accounts.find((account) => account.uid === '100000002')
assert.deepEqual(goodOnly.sources, ['good'])
assert.equal(goodOnly.nickname, 'GOOD 数据')
assert.equal(goodOnly.good.stats.artifacts, 3)

assert.equal(accounts[0].uid, '100000001') // 12:00 最新
assert.equal(accounts[1].uid, '100000002') // 11:00
assert.equal(accounts[2].uid, '100000009') // 10-18

const empty = mergeWorldtreeAccounts([], [])
assert.deepEqual(empty, { accounts: [], unbound: [] })

console.log('worldtree accounts merge ok')
