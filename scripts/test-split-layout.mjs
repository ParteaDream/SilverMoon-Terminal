// 「列表 + 详情栏」宽度解算回归测试
// 运行：node scripts/test-split-layout.mjs
//
// 覆盖的既有 bug 风险：
//   1) 窗口缩小时列表被详情栏挤没（列表宽度必须始终 ≥ LIST_MIN_W）
//   2) 窗口放大后详情栏无限变宽（必须被 DETAIL_MAX_W 封顶）
//   3) 用户手动拖过的宽度在窗口变化后丢失或被放大到不合理值
//   4) 容器窄到放不下两栏时仍然硬并排（必须退化到覆盖式）
import assert from 'node:assert/strict'
import {
  resolveSplitLayout,
  clampDetailWidth,
  DETAIL_RATIO,
  DETAIL_MIN_W,
  DETAIL_MAX_W,
  LIST_MIN_W,
} from '../src/utils/splitLayout.mjs'

let passed = 0
function check(name, fn) {
  fn()
  passed++
  console.log(`  ✓ ${name}`)
}

console.log('splitLayout:')

// ── 自动模式：按容器宽度的比例 ──
check('自动模式按比例给宽度（1600 → 640）', () => {
  const r = resolveSplitLayout({ container: 1600 })
  assert.equal(r.width, 1600 * DETAIL_RATIO)
  assert.equal(r.overlay, false)
  assert.equal(r.auto, true)
})

check('自动模式宽度不超过 DETAIL_MAX_W（2400 → 780 封顶）', () => {
  const r = resolveSplitLayout({ container: 2400 })
  assert.equal(r.width, DETAIL_MAX_W)
  assert.equal(r.maxWidth, DETAIL_MAX_W)
})

check('自动模式宽度不低于 DETAIL_MIN_W（900 → 380 保底）', () => {
  const r = resolveSplitLayout({ container: 900 })
  assert.equal(r.width, DETAIL_MIN_W)
  // 列表仍拿到 520px
  assert.ok(900 - r.width >= LIST_MIN_W)
})

// ── 列表保底：任何容器宽度下列表都不能被挤没 ──
check('列表永远保留 LIST_MIN_W（并排区间内逐点扫描）', () => {
  for (let c = DETAIL_MIN_W + LIST_MIN_W; c <= 2600; c += 7) {
    const r = resolveSplitLayout({ container: c })
    assert.equal(r.overlay, false, `container=${c} 不该退化`)
    assert.ok(c - r.width >= LIST_MIN_W, `container=${c} 列表只剩 ${c - r.width}`)
    assert.ok(r.width >= DETAIL_MIN_W, `container=${c} 详情只有 ${r.width}`)
    assert.ok(r.width <= DETAIL_MAX_W, `container=${c} 详情宽达 ${r.width}`)
  }
})

// ── 覆盖模式：容器放不下两栏 ──
check('容器窄于 min+listMin 时退化为覆盖式（700 → overlay）', () => {
  const r = resolveSplitLayout({ container: 700 })
  assert.equal(r.overlay, true)
  assert.equal(r.width, DETAIL_MIN_W)
  // 覆盖式下详情可以铺到容器宽度，但不超过 DETAIL_MAX_W
  assert.ok(r.maxWidth <= 700)
})

check('覆盖式下极窄容器不会横向溢出（300 → width=300）', () => {
  const r = resolveSplitLayout({ container: 300 })
  assert.equal(r.overlay, true)
  assert.equal(r.width, 300)
  assert.equal(r.maxWidth, 300)
})

check('覆盖式下 maxWidth 跟随容器（500 → maxWidth=500）', () => {
  const r = resolveSplitLayout({ container: 500 })
  assert.equal(r.maxWidth, 500)
})

// ── 首帧：还没有测到容器宽度 ──
check('容器宽度未知时给最小宽度而不是 0', () => {
  const r = resolveSplitLayout({ container: 0 })
  assert.equal(r.width, DETAIL_MIN_W)
  assert.equal(r.overlay, false)
})

// ── 手动宽度 ──
check('手动宽度生效且标记为非自动', () => {
  const r = resolveSplitLayout({ container: 1600, manual: 520 })
  assert.equal(r.width, 520)
  assert.equal(r.auto, false)
})

check('手动宽度超上限时被夹到 maxWidth', () => {
  const r = resolveSplitLayout({ container: 1600, manual: 2000 })
  assert.equal(r.width, DETAIL_MAX_W)
})

check('手动宽度小于最小宽时被抬到 DETAIL_MIN_W', () => {
  const r = resolveSplitLayout({ container: 1600, manual: 120 })
  assert.equal(r.width, DETAIL_MIN_W)
})

check('手动宽度在窗口缩小后仍然保证列表宽度（800 下 manual 600 → 440）', () => {
  const r = resolveSplitLayout({ container: 800, manual: 600 })
  assert.equal(r.width, 800 - LIST_MIN_W)   // 被列表保底夹住
  assert.ok(800 - r.width >= LIST_MIN_W)
})

check('窗口放大后手动宽度不被放大，但被上限约束（manual 300 → 380）', () => {
  const r = resolveSplitLayout({ container: 2400, manual: 300 })
  assert.equal(r.width, DETAIL_MIN_W)
})

check('窗口先缩后放，手动宽度能回到原值（400 → 1400）', () => {
  const shrunk = resolveSplitLayout({ container: 760, manual: 700 })
  assert.equal(shrunk.width, 400)          // 760 - 360
  const grown = resolveSplitLayout({ container: 1400, manual: 700 })
  assert.equal(grown.width, 700)           // 手动的 700 在 1400 下合法
})

// ── clampDetailWidth：与 resolveSplitLayout 边界一致 ──
check('clampDetailWidth 与解算上限一致（逐点扫描）', () => {
  for (let c = 200; c <= 2000; c += 11) {
    const cl = clampDetailWidth(99999, { container: c })
    assert.equal(cl, resolveSplitLayout({ container: c }).maxWidth, `container=${c}`)
  }
})

check('clampDetailWidth 无容器信息时只保证下限', () => {
  assert.equal(clampDetailWidth(100), DETAIL_MIN_W)
  assert.equal(clampDetailWidth(900), 900)
})

// ── 参数可覆盖 ──
check('自定义 min/max/listMin 生效', () => {
  const r = resolveSplitLayout({ container: 1000, min: 300, max: 500, listMin: 200 })
  assert.equal(r.width, 400)               // 1000 * 0.4
  assert.equal(resolveSplitLayout({ container: 1000, manual: 900, min: 300, max: 500, listMin: 200 }).width, 500)
  assert.equal(resolveSplitLayout({ container: 400, min: 300, max: 500, listMin: 200 }).overlay, true)
})

// ── 边界：非数字/负值输入 ──
check('非法输入不产生 NaN 或负宽', () => {
  for (const bad of [NaN, -100, undefined, null, 'abc']) {
    const r = resolveSplitLayout({ container: bad, manual: bad })
    assert.ok(Number.isFinite(r.width) && r.width > 0, `container=${bad} → ${r.width}`)
    assert.ok(Number.isFinite(r.maxWidth) && r.maxWidth > 0)
  }
})

console.log(`\n${passed} passed`)
