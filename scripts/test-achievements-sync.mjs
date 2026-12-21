// 成就目录转换 / 运行时同步单测：不依赖 Electron、网络与用户数据。
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const core = require('../electron/achievements-core.js')
const {
  createAchievementStore,
  AUTO_CHECK_INTERVAL_MS,
  FAILURE_RETRY_MS,
} = require('../electron/achievements-store.js')

let passed = 0
async function test(name, fn) {
  await fn()
  passed += 1
  console.log(`  ✓ ${name}`)
}

function tempRoot() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'silvermoon-achievements-'))
}

/**
 * 构造一组 amos-data 形态的原始数据（含多阶段 preStage / postStage 链）。
 * @param {{ extra?: boolean }} options
 */
function rawFixture({ extra = false } = {}) {
  const textMap = {
    0: '测试组·其一',
    17: '测试组·其二',
    1: '单阶段成就',
    11: '完成 {param0} 次挑战',
    2: '多阶段成就',
    21: '完成 {param0} 次挑战',
    3: '新增成就',
    31: '在版本更新后完成 {param0} 次冒险',
  }
  const group = (id, nameKey, order, achievements) => ({
    id,
    name: nameKey,
    key: `group-${id}`,
    order,
    achievements,
  })
  const groups = [
    group(0, 0, 1, [
      {
        id: 1, name: 1, desc: 11, total: 1, reward: 5, hidden: false, order: 1,
        preStage: null, postStage: null,
      },
      {
        id: 2, name: 2, desc: 21, total: 1, reward: 5, hidden: false, order: 2,
        preStage: null, postStage: 4,
      },
      {
        id: 4, name: 2, desc: 21, total: 10, reward: 10, hidden: false, order: 3,
        preStage: 2, postStage: null,
      },
    ]),
    group(17, 17, 2, [
      {
        id: 5, name: 1, desc: 11, total: 3, reward: 5, hidden: true, order: 1,
        preStage: null, postStage: null,
      },
    ]),
  ]
  if (extra) {
    groups[0].achievements.push({
      id: 3, name: 3, desc: 31, total: 1, reward: 5, hidden: false, order: 4,
      preStage: null, postStage: null,
    })
  }
  return { rawAchievements: groups, textMap }
}

const COMMIT_A = 'a'.repeat(40)
const COMMIT_B = 'b'.repeat(40)
const COMMIT_C = 'd'.repeat(40)

function catalogFromRaw(raw, commit, generatedAt) {
  return core.transformAmosData(raw.rawAchievements, raw.textMap, {
    sourceCommit: commit,
    generatedAt,
    minAchievements: 1,
    minGroups: 1,
    minStages: 1,
  })
}

function writeJson(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, JSON.stringify(value), 'utf8')
}

console.log('achievements sync')

await test('transformAmosData 串起多阶段并替换 {param0}', () => {
  const raw = rawFixture()
  const catalog = catalogFromRaw(raw, COMMIT_A, '2026-12-17')
  assert.equal(catalog.format, core.FORMAT)
  assert.equal(catalog.groups.length, 2)
  assert.equal(catalog.achievements.length, 3)
  assert.deepEqual(core.countStats(catalog), { achievements: 3, groups: 2, stages: 4 })
  const multi = catalog.achievements.find((item) => item.name === '多阶段成就')
  assert.deepEqual(multi.ids, [2, 4])
  assert.equal(multi.stages[0].description, '完成 1 次挑战')
  assert.equal(multi.stages[1].description, '完成 10 次挑战')
  assert.equal(multi.stages[1].progress, 10)
})

await test('validateAchievementData 拒绝缺失组引用与重复阶段', () => {
  const catalog = catalogFromRaw(rawFixture(), COMMIT_A, '2026-12-17')
  const badGroup = structuredClone(catalog)
  badGroup.achievements[0].groupId = 999
  assert.equal(core.validateAchievementData(badGroup, { minAchievements: 1, minGroups: 1, minStages: 1 }).ok, false)

  const duplicate = structuredClone(catalog)
  duplicate.achievements[1].stages[0].id = 1
  assert.equal(core.validateAchievementData(duplicate, { minAchievements: 1, minGroups: 1, minStages: 1 }).ok, false)
})

await test('store 无更新时不下载文件，并在冷却期内跳过自动检查', async () => {
  const root = tempRoot()
  const bundledPath = path.join(root, 'bundled.json')
  const base = catalogFromRaw(rawFixture(), COMMIT_A, '2026-01-01')
  writeJson(bundledPath, base)

  let now = Date.parse('2026-01-02T00:00:00Z')
  let commitCalls = 0
  let textCalls = 0
  const store = createAchievementStore({
    userDataDir: path.join(root, 'user'),
    bundledPath,
    now: () => now,
    env: {},
    minAchievements: 1,
    minGroups: 1,
    minStages: 1,
    fetchJson: async () => {
      commitCalls += 1
      return [{ sha: COMMIT_A, commit: { committer: { date: '2026-01-01T00:00:00Z' } } }]
    },
    fetchText: async () => {
      textCalls += 1
      throw new Error('不应下载数据文件')
    },
  })
  assert.equal(store.getSnapshot().meta.source, 'bundled')

  const first = await store.sync({ automatic: true })
  assert.equal(first.success, true)
  assert.equal(first.upToDate, true)
  assert.equal(first.updated, false)
  assert.equal(commitCalls, 1)
  assert.equal(textCalls, 0)

  const second = await store.sync({ automatic: true })
  assert.equal(second.skipped, true)
  assert.equal(second.reason, 'cooldown')
  assert.equal(commitCalls, 1)

  now += AUTO_CHECK_INTERVAL_MS + 1
  const third = await store.sync({ automatic: true })
  assert.equal(third.success, true)
  assert.equal(commitCalls, 2)
})

await test('store 有更新时写入 userData、通知订阅者并保留上次状态', async () => {
  const root = tempRoot()
  const bundledPath = path.join(root, 'bundled.json')
  writeJson(bundledPath, catalogFromRaw(rawFixture(), COMMIT_A, '2026-01-01'))
  const updatedRaw = rawFixture({ extra: true })
  let remoteRaw = updatedRaw
  let remoteCommit = COMMIT_B
  let now = Date.parse('2026-01-02T00:00:00Z')
  const store = createAchievementStore({
    userDataDir: path.join(root, 'user'),
    bundledPath,
    now: () => now,
    env: {},
    minAchievements: 1,
    minGroups: 1,
    minStages: 1,
    fetchJson: async () => [{ sha: remoteCommit, commit: { committer: { date: now } } }],
    fetchText: async (url) => {
      if (url.includes(core.UPSTREAM_PATHS.index)) return JSON.stringify(remoteRaw.rawAchievements)
      return JSON.stringify(remoteRaw.textMap)
    },
  })
  const updates = []
  store.onUpdate((payload) => updates.push(payload))

  const result = await store.sync({ automatic: true })
  assert.equal(result.success, true)
  assert.equal(result.updated, true)
  assert.equal(result.upToDate, false)
  assert.equal(result.meta.source, 'user')
  assert.equal(result.meta.commit, COMMIT_B)
  assert.equal(result.meta.achievements, 4)
  assert.equal(updates.length, 1)
  assert.equal(updates[0].catalog.sourceCommit, COMMIT_B)
  assert.ok(fs.existsSync(path.join(root, 'user', 'achievements-zh.json')))
  assert.ok(fs.existsSync(path.join(root, 'user', 'achievements-sync.json')))

  // 网络失败：保留已更新的目录，只记录错误
  const userFile = path.join(root, 'user', 'achievements-zh.json')
  const before = fs.readFileSync(userFile, 'utf8')
  const offlineStore = createAchievementStore({
    userDataDir: path.join(root, 'user'),
    bundledPath,
    now: () => now,
    env: {},
    minAchievements: 1,
    minGroups: 1,
    minStages: 1,
    fetchJson: async () => { throw new Error('network down') },
    fetchText: async () => { throw new Error('network down') },
  })
  const failure = await offlineStore.sync({ automatic: false, force: true })
  assert.equal(failure.success, false)
  assert.match(failure.error, /network down/)
  assert.equal(failure.catalog.sourceCommit, COMMIT_B)
  assert.equal(fs.readFileSync(userFile, 'utf8'), before)
  assert.match(offlineStore.getMeta().lastError, /network down/)
  // 失败后自动冷却缩短到 1 小时
  const retryWindow = Date.parse(offlineStore.getMeta().lastAttemptAt) + FAILURE_RETRY_MS + 1
  assert.ok(retryWindow > now)
})

await test('上游数据变少或校验失败时不覆盖当前目录', async () => {
  const root = tempRoot()
  const bundledPath = path.join(root, 'bundled.json')
  writeJson(bundledPath, catalogFromRaw(rawFixture(), COMMIT_A, '2026-01-01'))
  const store = createAchievementStore({
    userDataDir: path.join(root, 'user'),
    bundledPath,
    env: {},
    minAchievements: 1,
    minGroups: 1,
    minStages: 1,
    fetchJson: async () => [{ sha: COMMIT_C }],
    fetchText: async (url) => {
      const raw = rawFixture()
      raw.rawAchievements[0].achievements = raw.rawAchievements[0].achievements.slice(0, 1)
      raw.rawAchievements[1].achievements = []
      if (url.includes(core.UPSTREAM_PATHS.index)) return JSON.stringify(raw.rawAchievements)
      return JSON.stringify(raw.textMap)
    },
  })
  const before = store.getSnapshot()
  const result = await store.sync({ automatic: false, force: true })
  assert.equal(result.success, false)
  assert.equal(store.getSnapshot().catalog.sourceCommit, before.catalog.sourceCommit)
  assert.equal(result.meta.commit, before.meta.commit)
  assert.equal(fs.existsSync(path.join(root, 'user', 'achievements-zh.json')), false)
})

await test('store 加载时优先较新的 userData 目录，忽略损坏文件', async () => {
  const root = tempRoot()
  const bundledPath = path.join(root, 'bundled.json')
  writeJson(bundledPath, catalogFromRaw(rawFixture(), COMMIT_A, '2026-01-01'))
  const userDir = path.join(root, 'user')
  const userFile = path.join(userDir, 'achievements-zh.json')
  writeJson(userFile, catalogFromRaw(rawFixture({ extra: true }), COMMIT_B, '2026-02-01'))
  const store = createAchievementStore({
    userDataDir: userDir,
    bundledPath,
    env: {},
    minAchievements: 1,
    minGroups: 1,
    minStages: 1,
    fetchJson: async () => { throw new Error('offline') },
    fetchText: async () => { throw new Error('offline') },
  })
  assert.equal(store.getSnapshot().meta.source, 'user')
  assert.equal(store.getSnapshot().meta.commit, COMMIT_B)

  fs.writeFileSync(userFile, '{ broken', 'utf8')
  const fallback = createAchievementStore({
    userDataDir: userDir,
    bundledPath,
    env: {},
    minAchievements: 1,
    minGroups: 1,
    minStages: 1,
  })
  assert.equal(fallback.getSnapshot().meta.source, 'bundled')
  assert.equal(fallback.getSnapshot().meta.commit, COMMIT_A)
})

await test('离线开关跳过自动检查，手动仍可执行', async () => {
  const root = tempRoot()
  const bundledPath = path.join(root, 'bundled.json')
  writeJson(bundledPath, catalogFromRaw(rawFixture(), COMMIT_A, '2026-01-01'))
  let calls = 0
  const store = createAchievementStore({
    userDataDir: path.join(root, 'user'),
    bundledPath,
    env: { SILVERMOON_OFFLINE: '1' },
    minAchievements: 1,
    minGroups: 1,
    minStages: 1,
    fetchJson: async () => { calls += 1; return [{ sha: COMMIT_A }] },
    fetchText: async () => { throw new Error('unused') },
  })
  const skipped = await store.sync({ automatic: true })
  assert.equal(skipped.skipped, true)
  assert.equal(skipped.reason, 'offline')
  assert.equal(calls, 0)
  const manual = await store.sync({ automatic: false, force: true })
  assert.equal(manual.success, true)
  assert.equal(calls, 1)
})

await test('并发 sync 复用同一个 Promise', async () => {
  const root = tempRoot()
  const bundledPath = path.join(root, 'bundled.json')
  writeJson(bundledPath, catalogFromRaw(rawFixture(), COMMIT_A, '2026-01-01'))
  let resolveCommit
  const gate = new Promise((resolve) => { resolveCommit = resolve })
  let calls = 0
  const store = createAchievementStore({
    userDataDir: path.join(root, 'user'),
    bundledPath,
    env: {},
    minAchievements: 1,
    minGroups: 1,
    minStages: 1,
    fetchJson: async () => {
      calls += 1
      await gate
      return [{ sha: COMMIT_A }]
    },
    fetchText: async () => { throw new Error('unused') },
  })
  const one = store.sync({ automatic: false, force: true })
  const two = store.sync({ automatic: false, force: true })
  assert.equal(one, two)
  resolveCommit()
  await Promise.all([one, two])
  assert.equal(calls, 1)
})

console.log(`  ok  ${passed} passed`)
console.log('all passed')
