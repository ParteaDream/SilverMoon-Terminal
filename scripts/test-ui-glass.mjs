// 全局界面液态玻璃（设置 → 外观）纯逻辑回归测试
// 运行：node scripts/test-ui-glass.mjs
//
// 重点：
//   1) 通透性 0~100，越高越透明（alpha / blur 递减，饱和度递增）；
//   2) 有色玻璃关闭时 tint 归零；颗粒 / 色散开关归一化；
//   3) 坏数据必须被归一，一个字符串不能让整个界面变成全透；
//   4) 快照引用稳定；localStorage 只做冷启动缓存，user.json 新者胜。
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

// 模块在 import 时就会读 localStorage，先铺好假环境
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
  addEventListener: () => {},
  removeEventListener: () => {},
}
globalThis.window = fakeWindow
globalThis.localStorage = fakeWindow.localStorage
globalThis.CustomEvent = class CustomEvent {
  constructor(type, init) { this.type = type; this.detail = init?.detail }
}

const {
  DEFAULT_UI_GLASS, UI_GLASS_CONFIG_KEY, UI_GLASS_STORAGE_KEY,
  __resetUiGlassForTest, applyUiGlassToDocument, getUiGlassSnapshot,
  hydrateUiGlass, normalizeUiGlass, resetUiGlass, sameUiGlass,
  setUiGlass, subscribeUiGlass, uiGlassStyle, uiGlassTokens,
} = await import('../src/utils/uiGlass.mjs')

console.log('uiGlass:')

check('默认：开启，通透性 58，有色 / 颗粒 / 色散全开', () => {
  __resetUiGlassForTest()
  const s = getUiGlassSnapshot()
  assert.equal(s.enabled, true)
  assert.equal(s.transparency, DEFAULT_UI_GLASS.transparency)
  assert.equal(s.colored, true)
  assert.equal(s.grain, true)
  assert.equal(s.dispersion, true)
})

check('归一化：越界通透性钳到 0~100，非数字回默认，布尔只认 true', () => {
  assert.equal(normalizeUiGlass({ transparency: -20 }).transparency, 0)
  assert.equal(normalizeUiGlass({ transparency: 320 }).transparency, 100)
  assert.equal(normalizeUiGlass({ transparency: 'abc' }).transparency, DEFAULT_UI_GLASS.transparency)
  assert.equal(normalizeUiGlass({ v: 1, enabled: 'yes' }).enabled, false)
  assert.equal(normalizeUiGlass({ v: 1, enabled: 1 }).enabled, false)
  assert.equal(normalizeUiGlass({ v: 1, enabled: true }).enabled, true)
  assert.equal(normalizeUiGlass({ grain: 'yes' }).grain, false)
  assert.equal(normalizeUiGlass({ dispersion: 0 }).dispersion, false)
  assert.equal(normalizeUiGlass({ updatedAt: -9 }).updatedAt, 0)
  assert.equal(normalizeUiGlass(null).enabled, true)
})

check('通透性方向：数值越高 → 玻璃越透明、磨砂越薄、饱和度越高', () => {
  const frosted = uiGlassTokens({ transparency: 0 })
  const clear = uiGlassTokens({ transparency: 100 })
  assert.equal(Number(frosted['--ui-glass-panel-alpha']), 0.90)
  assert.equal(Number(clear['--ui-glass-panel-alpha']), 0.34)
  assert.equal(Number(frosted['--ui-glass-card-alpha']), 0.88)
  assert.equal(Number(clear['--ui-glass-card-alpha']), 0.34)
  assert.equal(frosted['--ui-glass-blur'], '26px')
  assert.equal(clear['--ui-glass-blur'], '12px')
  assert.ok(Number(clear['--ui-glass-sat']) > Number(frosted['--ui-glass-sat']))
  assert.ok(Number(clear['--ui-glass-spec']) > Number(frosted['--ui-glass-spec']))
  // 输入框始终比卡片实（正文可读）
  assert.ok(Number(clear['--ui-glass-input-alpha']) > Number(clear['--ui-glass-card-alpha']))
  // 有色玻璃：关闭时 tint 为 0
  assert.equal(Number(uiGlassTokens({ colored: true })['--ui-glass-tint']), 0.14)
  assert.equal(Number(uiGlassTokens({ colored: false })['--ui-glass-tint']), 0)
})

check('uiGlassStyle 与 tokens 同源，预览不会和真实界面漂', () => {
  assert.deepEqual(uiGlassStyle({ transparency: 66 }), uiGlassTokens({ transparency: 66 }))
  assert.deepEqual(uiGlassStyle({ transparency: 66, colored: false }), uiGlassTokens({ transparency: 66, colored: false }))
})

check('setUiGlass：写 localStorage、更新 updatedAt、快照稳定（没变不换对象）', () => {
  __resetUiGlassForTest()
  const seen = []
  const off = subscribeUiGlass(s => seen.push(s))
  const before = getUiGlassSnapshot()
  const same = setUiGlass({ enabled: true, transparency: 58 })
  assert.equal(same, before, '没有变化时不应换快照对象')
  assert.equal(seen.length, 0)

  const next = setUiGlass({ enabled: false, transparency: 80 })
  assert.equal(next.enabled, false)
  assert.equal(next.transparency, 80)
  assert.ok(next.updatedAt > 0)
  assert.equal(seen.length, 1, '真变化时应广播一次')
  assert.equal(seen[0], next)

  const grained = setUiGlass({ grain: false })
  assert.equal(grained.grain, false)
  assert.equal(seen.length, 2, '颗粒开关变化也应广播')
  const cached = JSON.parse(store.get(UI_GLASS_STORAGE_KEY))
  assert.equal(cached.enabled, false)
  assert.equal(cached.transparency, 80)
  assert.equal(cached.grain, false)
  off()
  __resetUiGlassForTest()
})

check('sameUiGlass：全部字段相等才算相同', () => {
  const a = normalizeUiGlass({ enabled: true, transparency: 50, colored: true, grain: true, dispersion: true, updatedAt: 3 })
  assert.ok(sameUiGlass(a, { ...a }))
  assert.ok(!sameUiGlass(a, { ...a, transparency: 51 }))
  assert.ok(!sameUiGlass(a, { ...a, enabled: false }))
  assert.ok(!sameUiGlass(a, { ...a, colored: false }))
  assert.ok(!sameUiGlass(a, { ...a, grain: false }))
  assert.ok(!sameUiGlass(a, { ...a, dispersion: false }))
})

check('resetUiGlass：回到默认口径', () => {
  __resetUiGlassForTest({ enabled: false, transparency: 100, grain: false, updatedAt: 99 })
  const s = resetUiGlass()
  assert.equal(s.enabled, true)
  assert.equal(s.transparency, DEFAULT_UI_GLASS.transparency)
  assert.equal(s.grain, true)
  assert.equal(s.dispersion, true)
  __resetUiGlassForTest()
})

check('applyUiGlassToDocument：写 data 属性与全部变量', () => {
  const attrs = {}
  const vars = {}
  const prev = globalThis.document
  globalThis.document = {
    documentElement: {
      setAttribute: (k, v) => { attrs[k] = v },
      style: { setProperty: (k, v) => { vars[k] = v } },
    },
  }
  applyUiGlassToDocument({ v: 1, enabled: true, transparency: 40, colored: true, grain: false, dispersion: true })
  assert.equal(attrs['data-ui-glass'], 'on')
  assert.equal(attrs['data-ui-glass-colored'], 'on')
  assert.equal(attrs['data-ui-glass-grain'], 'off')
  assert.equal(attrs['data-ui-glass-disp'], 'on')
  assert.equal(vars['--ui-glass-panel-alpha'], uiGlassTokens({ transparency: 40 })['--ui-glass-panel-alpha'])
  assert.equal(vars['--ui-glass-tint'], '0.14')
  assert.ok('--ui-glass-blur-chrome' in vars)
  applyUiGlassToDocument({ v: 1, enabled: false, transparency: 40, colored: false, grain: true, dispersion: false })
  assert.equal(attrs['data-ui-glass'], 'off')
  assert.equal(attrs['data-ui-glass-colored'], 'off')
  assert.equal(attrs['data-ui-glass-grain'], 'on')
  assert.equal(attrs['data-ui-glass-disp'], 'off')
  assert.equal(vars['--ui-glass-tint'], '0')
  globalThis.document = prev
})

await checkAsync('hydrate：user.json 更新时间更晚才覆盖本机缓存', async () => {
  __resetUiGlassForTest({ v: 1, enabled: false, transparency: 58, colored: false, grain: false, dispersion: false, updatedAt: 100 })
  fakeWindow.electronAPI.getUserConfig = async () => ({
    success: true,
    config: { [UI_GLASS_CONFIG_KEY]: { v: 1, enabled: true, transparency: 90, colored: true, grain: true, dispersion: true, updatedAt: 200 } },
  })
  const merged = await hydrateUiGlass()
  assert.equal(merged.enabled, true)
  assert.equal(merged.transparency, 90)
  assert.equal(merged.colored, true)
  assert.equal(merged.grain, true)
  __resetUiGlassForTest()
})

await checkAsync('hydrate：本机缓存更新时不回退到旧配置', async () => {
  __resetUiGlassForTest({ v: 1, enabled: true, transparency: 75, colored: true, grain: true, dispersion: false, updatedAt: 900 })
  fakeWindow.electronAPI.getUserConfig = async () => ({
    success: true,
    config: { [UI_GLASS_CONFIG_KEY]: { v: 1, enabled: false, transparency: 10, colored: false, grain: false, dispersion: false, updatedAt: 100 } },
  })
  const merged = await hydrateUiGlass()
  assert.equal(merged.enabled, true)
  assert.equal(merged.transparency, 75)
  assert.equal(merged.dispersion, false)
  __resetUiGlassForTest()
})

console.log(`\n${passed} passed`)
