// 角色板块外观效果（液态玻璃 / 卡片打开动画）纯逻辑回归
// 运行：node scripts/test-appearance-effects.mjs
import assert from 'node:assert/strict'

let passed = 0
function check(name, fn) {
  fn()
  passed++
  console.log(`  ✓ ${name}`)
}
async function checkAsync(name, fn) {
  await fn()
  passed++
  console.log(`  ✓ ${name}`)
}

const store = new Map()
const fakeWindow = {
  localStorage: {
    getItem: k => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: k => store.delete(k),
  },
  electronAPI: {
    getUserConfig: async () => ({ success: true, config: {} }),
    setUserConfig: async () => ({ success: true }),
  },
  dispatchEvent: () => true,
}
globalThis.window = fakeWindow
globalThis.localStorage = fakeWindow.localStorage
globalThis.CustomEvent = class CustomEvent {
  constructor(type, init) { this.type = type; this.detail = init?.detail }
}

const {
  APPEARANCE_CONFIG_KEY, APPEARANCE_STORAGE_KEY, DEFAULT_APPEARANCE,
  __resetAppearanceForTest, getAppearanceSnapshot, hydrateAppearance,
  normalizeAppearance, setCardOpen, setCharacterGlass, sameAppearance,
  subscribeAppearance,
} = await import('../src/utils/appearanceEffects.mjs')

console.log('appearanceEffects:')

check('默认：液态玻璃开 / 信息条玻璃 + 色散开；打开动画开 / 自然模式', () => {
  __resetAppearanceForTest()
  const s = getAppearanceSnapshot()
  assert.equal(s.glass.enabled, true)
  assert.equal(s.glass.bar, true)
  assert.equal(s.glass.dispersion, true)
  assert.equal('transparency' in s.glass, false)
  assert.equal(s.cardOpen.enabled, true)
  assert.equal(s.cardOpen.mode, 'natural')
})

check('归一化：旧版 transparency 被丢弃；坏值不影响布尔开关', () => {
  const s = normalizeAppearance({ glass: { transparency: 90, bar: false, dispersion: false } })
  assert.equal('transparency' in s.glass, false)
  assert.equal(s.glass.bar, false)
  assert.equal(s.glass.dispersion, false)
  assert.equal(normalizeAppearance({ glass: { enabled: false } }).glass.enabled, false)
  assert.equal(normalizeAppearance({ glass: { enabled: 'yes' } }).glass.enabled, true)
  assert.equal(normalizeAppearance({ cardOpen: { mode: 'nope' } }).cardOpen.mode, 'natural')
  assert.equal(normalizeAppearance({ v: 2, cardOpen: { mode: 'launch', enabled: 1 } }).cardOpen.mode, 'launch')
  assert.equal(normalizeAppearance({ v: 2, cardOpen: { mode: 'launch', enabled: 1 } }).cardOpen.enabled, false)
  assert.equal(normalizeAppearance({ cardOpen: { enabled: true } }).cardOpen.enabled, true)
  // v1 旧默认是关 → 本次迁移到开；v2 的显式关保持关
  assert.equal(normalizeAppearance({ v: 1, cardOpen: { enabled: false } }).cardOpen.enabled, true)
  assert.equal(normalizeAppearance({ v: 2, cardOpen: { enabled: false } }).cardOpen.enabled, false)
})

check('setCharacterGlass：写缓存 / 更新 updatedAt / 没变时快照稳定', () => {
  __resetAppearanceForTest()
  const seen = []
  const off = subscribeAppearance(s => seen.push(s))
  const before = getAppearanceSnapshot()
  const same = setCharacterGlass({ bar: true, dispersion: true })
  assert.equal(same, before, '同值不应换快照')
  assert.equal(seen.length, 0)
  const next = setCharacterGlass({ bar: false })
  assert.equal(next.glass.bar, false)
  assert.ok(next.updatedAt > 0)
  assert.equal(seen.length, 1)
  const cached = JSON.parse(store.get(APPEARANCE_STORAGE_KEY))
  assert.equal(cached.glass.bar, false)
  assert.equal('transparency' in cached.glass, false)
  off()
  __resetAppearanceForTest()
})

check('setCardOpen：默认开 / 自然；可切到 launch 与关闭', () => {
  __resetAppearanceForTest()
  assert.equal(getAppearanceSnapshot().cardOpen.enabled, true)
  const a = setCardOpen({ mode: 'launch' })
  assert.equal(a.cardOpen.mode, 'launch')
  assert.equal(a.cardOpen.enabled, true)
  const b = setCardOpen({ enabled: false })
  assert.equal(b.cardOpen.enabled, false)
  assert.equal(b.cardOpen.mode, 'launch')
  __resetAppearanceForTest()
})

check('sameAppearance：字段全等 + updatedAt 才算相同', () => {
  const a = normalizeAppearance({ updatedAt: 3 })
  assert.ok(sameAppearance(a, normalizeAppearance({ updatedAt: 3 })))
  assert.ok(!sameAppearance(a, normalizeAppearance({ updatedAt: 4 })))
  assert.ok(!sameAppearance(a, normalizeAppearance({ glass: { bar: false }, updatedAt: 3 })))
})

await checkAsync('hydrate：user.json 的 updatedAt 更新才覆盖本机缓存', async () => {
  __resetAppearanceForTest({ v: 2, glass: { enabled: false, bar: false }, updatedAt: 100 })
  fakeWindow.electronAPI.getUserConfig = async () => ({
    success: true,
    config: {
      [APPEARANCE_CONFIG_KEY]: {
        v: 2,
        glass: { enabled: true, bar: true, dispersion: true },
        cardOpen: { enabled: true, mode: 'launch' },
        updatedAt: 200,
      },
    },
  })
  const merged = await hydrateAppearance()
  assert.equal(merged.glass.enabled, true)
  assert.equal(merged.glass.bar, true)
  assert.equal(merged.cardOpen.mode, 'launch')
  assert.equal(merged.cardOpen.enabled, true)

  __resetAppearanceForTest({ v: 2, glass: { enabled: true, bar: false }, updatedAt: 900 })
  // 重新拿一个 hydrate 单例（reset 已清掉）
  const merged2 = await hydrateAppearance()
  assert.equal(merged2.glass.bar, false, '本机缓存更新时不被旧配置覆盖')
  __resetAppearanceForTest()
})

console.log(`\n${passed} passed`)
