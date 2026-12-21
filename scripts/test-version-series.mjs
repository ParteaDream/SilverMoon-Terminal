/**
 * 版本系列（大版本 → 主舞台地区）纯逻辑单测（node，无 DOM）
 * Run: npm run test:changelog
 */
import assert from 'node:assert/strict'
import {
  SERIES_COLOR, SERIES_REGION, SERIES_TONE,
  accentOf, colorOf, isSeriesStart, labelOf, majorOf, minorOf, regionOf, toneOf,
} from '../src/utils/versionSeries.js'

let passed = 0
function test(name, fn) {
  try {
    fn()
    passed += 1
    console.log(`  ✓ ${name}`)
  } catch (err) {
    console.error(`  ✗ ${name}`)
    console.error(err)
    process.exitCode = 1
  }
}

console.log('versionSeries')

test('每个大版本都有地区名，且不再是元素名', () => {
  for (const major of [1, 2, 3, 4, 5, 6, 7]) {
    const region = regionOf(major)
    assert.ok(region.length > 0, `${major}.x 缺少地区名`)
    for (const element of ['风', '岩', '雷', '草', '水', '火', '冰']) {
      assert.ok(!region.includes(element), `${major}.x 的地区名仍含元素「${element}」：${region}`)
    }
  }
  assert.equal(regionOf(1), '蒙德 · 璃月')
  assert.equal(regionOf(2), '稻妻')
  assert.equal(regionOf(3), '须弥')
  assert.equal(regionOf(4), '枫丹')
  assert.equal(regionOf(5), '纳塔')
  assert.equal(regionOf(6), '挪德卡莱')
  assert.equal(regionOf(7), '至冬')
})

test('labelOf 是 regionOf 的别名，未知大版本返回空串', () => {
  assert.equal(labelOf(3), regionOf(3))
  assert.equal(labelOf(0), '')
  assert.equal(labelOf(undefined), '')
})

test('地区配色齐全，6.x 与 7.x 不再共用同一枚圆点', () => {
  for (const major of [1, 2, 3, 4, 5, 6, 7]) {
    assert.ok(SERIES_TONE[major], `${major}.x 缺少 tone`)
    assert.match(SERIES_COLOR[major], /^#[0-9a-f]{6}$/i, `${major}.x 缺少实色`)
  }
  assert.notEqual(SERIES_TONE[6], SERIES_TONE[7])
  assert.notEqual(SERIES_COLOR[6], SERIES_COLOR[7])
  // 至冬比挪德卡莱更浅的冰色
  assert.equal(colorOf(7), '#a5f3fc')
})

test('未知大版本走中性回退，不抛错', () => {
  assert.equal(toneOf(99), 'bg-surface-400')
  assert.equal(colorOf(99), '#94a3b8')
  assert.equal(regionOf(99), '')
})

test('1.x 顶部色条是蒙德青 → 璃月金的双色渐变', () => {
  const accent = accentOf(1)
  assert.match(accent, /^linear-gradient\(/)
  assert.ok(accent.includes(colorOf(1)))
  assert.ok(accent.includes('#facc15'))
  // 其余系列单色收尾
  const single = accentOf(4)
  assert.ok(single.startsWith(`linear-gradient(90deg, ${colorOf(4)} 0%`))
})

test('版本号解析', () => {
  assert.equal(majorOf('7.1'), 7)
  assert.equal(minorOf('7.1'), 1)
  assert.equal(majorOf('6.0'), 6)
  assert.equal(minorOf('6'), 0)
  assert.equal(majorOf(''), 0)
  assert.equal(isSeriesStart('5.0'), true)
  assert.equal(isSeriesStart('5.3'), false)
})

test('地区表没有多余键', () => {
  assert.deepEqual(Object.keys(SERIES_REGION).map(Number).sort(), [1, 2, 3, 4, 5, 6, 7])
})

console.log(`\n${passed} passed`)
