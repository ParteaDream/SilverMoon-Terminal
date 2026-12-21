// 终端级液态玻璃（OS 外观）纯逻辑回归测试
// 运行：node scripts/test-os-glass.mjs
//
// 重点：
//   1) 通透性是 0~100 且越高越透明（alpha / blur 递减），别把方向搞反；
//      有色玻璃 v3 起默认开；开启时叠固定 0.14 的主题色 alpha；
//   2) 坏数据必须被归一，一个字符串就能让整台终端变全透或全雾面；
//   3) 状态快照引用稳定（React useSyncExternalStore 依赖它）；
//   4) localStorage 只做冷启动缓存，user.json 里更新时间更晚的那份才该覆盖。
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

// 模块在 import 时就会读 localStorage，所以先铺好假环境再动态 import
const store = new Map()
const fakeWindow = {
  localStorage: {
    getItem: k => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: k => store.delete(k),
  },
  electronAPI: {
    // 默认没有任何 user.json 配置；具体测试里覆盖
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
  DEFAULT_OS_GLASS, OS_GLASS_CONFIG_KEY, OS_GLASS_STORAGE_KEY,
  __resetOsGlassForTest, applyOsGlassToDocument, getOsGlassSnapshot,
  hydrateOsGlass, normalizeOsGlass, osGlassStyle, osGlassTokens,
  resetOsGlass, setOsGlass, sameOsGlass, subscribeOsGlass,
} = await import('../src/utils/osGlass.mjs')

console.log('osGlass:')

check('默认：开启，通透性 58，有色玻璃开', () => {
  __resetOsGlassForTest()
  const s = getOsGlassSnapshot()
  assert.equal(s.enabled, true)
  assert.equal(s.transparency, DEFAULT_OS_GLASS.transparency)
  assert.equal(s.colored, true)
})

check('归一化：越界通透性钳到 0~100，非数字回默认，v2 只有 true 才算开', () => {
  assert.equal(normalizeOsGlass({ transparency: -20 }).transparency, 0)
  assert.equal(normalizeOsGlass({ transparency: 320 }).transparency, 100)
  assert.equal(normalizeOsGlass({ transparency: 'abc' }).transparency, DEFAULT_OS_GLASS.transparency)
  assert.equal(normalizeOsGlass({ v: 3, enabled: 'yes' }).enabled, false)
  assert.equal(normalizeOsGlass({ v: 3, enabled: 1 }).enabled, false)
  assert.equal(normalizeOsGlass({ v: 3, enabled: true }).enabled, true)
  assert.equal(normalizeOsGlass(null).enabled, true)
  // v1 旧状态统一迁移到「开」；v2 / v3 显式关保持关
  assert.equal(normalizeOsGlass({ v: 1, enabled: false }).enabled, true)
  assert.equal(normalizeOsGlass({ v: 2, enabled: false }).enabled, false)
  assert.equal(normalizeOsGlass({ v: 3, enabled: false }).enabled, false)
  assert.equal(normalizeOsGlass({ updatedAt: -9 }).updatedAt, 0)
  // 有色玻璃 v3 起默认开；v1 / v2 旧状态迁移为开，v3 显式关保持关
  assert.equal(normalizeOsGlass({ v: 3, colored: true }).colored, true)
  assert.equal(normalizeOsGlass({ v: 3, colored: false }).colored, false)
  assert.equal(normalizeOsGlass({ v: 2, colored: false }).colored, true)
  assert.equal(normalizeOsGlass({ v: 1, colored: false }).colored, true)
  assert.equal(normalizeOsGlass({ v: 3, colored: 'yes' }).colored, false)
})

check('通透性方向：数值越高 → 玻璃越透明、磨砂越薄、饱和度越高', () => {
  const frosted = osGlassTokens({ transparency: 0 })
  const clear = osGlassTokens({ transparency: 100 })
  assert.equal(Number(frosted['--os-glass-alpha']), 0.78)
  assert.equal(Number(clear['--os-glass-alpha']), 0.16)
  assert.equal(frosted['--os-glass-blur'], '30px')
  assert.equal(clear['--os-glass-blur'], '10px')
  assert.equal(Number(frosted['--os-glass-dock-alpha']), 0.68)
  assert.equal(Number(clear['--os-glass-dock-alpha']), 0.18)
  assert.ok(Number(clear['--os-glass-sat']) > Number(frosted['--os-glass-sat']))
  assert.ok(Number(clear['--os-glass-spec']) > Number(frosted['--os-glass-spec']))
  // 内容底始终比窗框实（正文可读）
  assert.ok(Number(osGlassTokens({ transparency: 100 })['--os-glass-app-alpha'])
    > Number(osGlassTokens({ transparency: 100 })['--os-glass-alpha']))
  // 有色玻璃：v3 默认开；显式 colored=false 时 tint 为 0
  assert.equal(Number(osGlassTokens({ v: 3, transparency: 58 })['--os-glass-tint']), 0.14)
  assert.equal(Number(osGlassTokens({ v: 3, transparency: 58, colored: false })['--os-glass-tint']), 0)
  assert.equal(Number(osGlassTokens({ v: 3, transparency: 58, colored: true })['--os-glass-tint']), 0.14)
})

check('osGlassStyle 与 tokens 同源，预览不会和真实窗口漂', () => {
  assert.deepEqual(osGlassStyle({ transparency: 66 }), osGlassTokens({ transparency: 66 }))
  assert.deepEqual(osGlassStyle({ transparency: 66, colored: true }), osGlassTokens({ transparency: 66, colored: true }))
})

check('setOsGlass：写 localStorage、更新 updatedAt、快照稳定（没变不换对象）', () => {
  __resetOsGlassForTest()
  const seen = []
  const off = subscribeOsGlass(s => seen.push(s))
  const before = getOsGlassSnapshot()
  const same = setOsGlass({ enabled: true, transparency: 58 })
  assert.equal(same, before, '没有变化时不应换快照对象')
  assert.equal(seen.length, 0)

  const next = setOsGlass({ enabled: false, transparency: 80 })
  assert.equal(next.enabled, false)
  assert.equal(next.transparency, 80)
  assert.ok(next.updatedAt > 0)
  assert.equal(seen.length, 1, '真变化时应广播一次')
  assert.equal(seen[0], next)
  const untinted = setOsGlass({ colored: false })
  assert.equal(untinted.colored, false)
  assert.equal(seen.length, 2, '有色玻璃变化也应广播')
  const cached = JSON.parse(store.get(OS_GLASS_STORAGE_KEY))
  assert.equal(cached.enabled, false)
  assert.equal(cached.transparency, 80)
  assert.equal(cached.colored, false)
  off()
  __resetOsGlassForTest()
})

check('sameOsGlass：enabled / transparency / colored 全等才算相同', () => {
  const a = normalizeOsGlass({ enabled: true, transparency: 50, colored: true, updatedAt: 3 })
  assert.ok(sameOsGlass(a, { ...a }))
  assert.ok(!sameOsGlass(a, { ...a, transparency: 51 }))
  assert.ok(!sameOsGlass(a, { ...a, enabled: false }))
  assert.ok(!sameOsGlass(a, { ...a, colored: false }))
})

check('resetOsGlass：回到默认口径', () => {
  __resetOsGlassForTest({ enabled: true, transparency: 100, updatedAt: 99 })
  const s = resetOsGlass()
  assert.equal(s.enabled, true)
  assert.equal(s.transparency, DEFAULT_OS_GLASS.transparency)
  assert.equal(s.colored, true)
  __resetOsGlassForTest()
})

check('applyOsGlassToDocument：写 data 属性与全部变量', () => {
  const attrs = {}
  const vars = {}
  const prev = globalThis.document
  globalThis.document = {
    documentElement: {
      setAttribute: (k, v) => { attrs[k] = v },
      style: { setProperty: (k, v) => { vars[k] = v } },
    },
  }
  applyOsGlassToDocument({ v: 3, enabled: true, transparency: 40, colored: true })
  assert.equal(attrs['data-os-glass'], 'on')
  assert.equal(attrs['data-os-glass-colored'], 'on')
  assert.equal(vars['--os-glass-alpha'], osGlassTokens({ transparency: 40 })['--os-glass-alpha'])
  assert.equal(vars['--os-glass-tint'], '0.14')
  assert.ok('--os-glass-blur-dock' in vars)
  applyOsGlassToDocument({ v: 3, enabled: false, transparency: 40, colored: false })
  assert.equal(attrs['data-os-glass'], 'off')
  assert.equal(attrs['data-os-glass-colored'], 'off')
  assert.equal(vars['--os-glass-tint'], '0')
  globalThis.document = prev
})

await checkAsync('hydrate：user.json 更新时间更晚才覆盖本机缓存', async () => {
  __resetOsGlassForTest({ v: 3, enabled: false, transparency: 58, colored: false, updatedAt: 100 })
  fakeWindow.electronAPI.getUserConfig = async () => ({
    success: true,
    config: { [OS_GLASS_CONFIG_KEY]: { v: 3, enabled: true, transparency: 90, colored: true, updatedAt: 200 } },
  })
  const merged = await hydrateOsGlass()
  assert.equal(merged.enabled, true)
  assert.equal(merged.transparency, 90)
  assert.equal(merged.colored, true)
  __resetOsGlassForTest()
})

await checkAsync('hydrate：本机缓存更新时不回退到旧配置', async () => {
  __resetOsGlassForTest({ v: 3, enabled: true, transparency: 75, colored: true, updatedAt: 900 })
  fakeWindow.electronAPI.getUserConfig = async () => ({
    success: true,
    config: { [OS_GLASS_CONFIG_KEY]: { v: 3, enabled: false, transparency: 10, colored: false, updatedAt: 100 } },
  })
  const merged = await hydrateOsGlass()
  assert.equal(merged.enabled, true)
  assert.equal(merged.transparency, 75)
  assert.equal(merged.colored, true)
  __resetOsGlassForTest()
})

console.log(`\n${passed} passed`)
