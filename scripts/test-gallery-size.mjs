// 画廊卡片大小（默认值 × 本机缩放）的纯逻辑回归测试
// 运行：node scripts/test-gallery-size.mjs
//
// 覆盖三个容易出错的地方：
//   1) 默认值归一：老基准库没有 settings 键、键值缺失或写了乱七八糟的数，都要能回落/夹紧；
//   2) 缩放摊到网格参数上：只放大 min 是不够的 —— 宽窗格先被 max 顶住、窄窗格先被 minCols
//      顶住，两者必须反向缩放，否则滑块拖了等于没拖（列数由 columnsForWidth 决定）；
//   3) 本机缩放只记在 localStorage，且 1× 时不留下垃圾键。
//
// columnsForWidth 的真实列数在这里一并验算：它才是「卡片多大」的最终决定者。
import assert from 'node:assert/strict'
import { columnsForWidth } from '../src/hooks/useElementWidth.js'
import {
  BUILTIN_GALLERY_SIZES, GALLERY_CARD_HEIGHTS, GALLERY_SECTIONS,
  SCALE_MAX, SCALE_MIN, SCALE_STORAGE_KEY, SIZES_SETTING_KEY, SIZE_MAX, SIZE_MIN,
  clampScale, clampSize, effectiveCardHeight, effectiveMin, formatScale, imageHint,
  normalizeSizes, readScale, readScales, scaleGridOpts, sizesDelta, writeScale,
} from '../src/utils/gallerySize.mjs'

let passed = 0
function check(name, fn) {
  fn()
  passed++
  console.log(`  ✓ ${name}`)
}

// 假的 localStorage：模块内部只在调用时读它，所以注入后即可直接测持久化
const store = new Map()
globalThis.localStorage = {
  getItem: k => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => store.set(k, String(v)),
  removeItem: k => store.delete(k),
}

console.log('gallerySize:')

check('七个板块齐全，默认值与各页面原硬编码值一致', () => {
  assert.deepEqual(GALLERY_SECTIONS, ['characters', 'weapons', 'artifacts', 'materials', 'foods', 'books', 'websites'])
  assert.deepEqual(BUILTIN_GALLERY_SIZES, {
    characters: 150, weapons: 150, artifacts: 150, materials: 96, foods: 150, books: 150, websites: 300,
  })
  for (const s of GALLERY_SECTIONS) assert.ok(GALLERY_CARD_HEIGHTS[s] > 0, `${s} 缺占位高度参考值`)
  assert.equal(SIZES_SETTING_KEY, 'gallery_card_size')
})

check('normalizeSizes：缺键回落到内置默认，非法值夹紧，多余键丢掉', () => {
  assert.deepEqual(normalizeSizes(null), BUILTIN_GALLERY_SIZES)
  assert.deepEqual(normalizeSizes(undefined), BUILTIN_GALLERY_SIZES)
  assert.deepEqual(normalizeSizes('{bad json'), BUILTIN_GALLERY_SIZES)
  // settings 表里存的是 JSON 字符串
  const fromJson = normalizeSizes('{"characters":220}')
  assert.equal(fromJson.characters, 220)
  assert.equal(fromJson.materials, 96)          // 未写的键回落
  const clamped = normalizeSizes({ characters: 5, materials: 99999, foods: 'abc', unknown: 300 })
  assert.equal(clamped.characters, SIZE_MIN)
  assert.equal(clamped.materials, SIZE_MAX)
  assert.equal(clamped.foods, BUILTIN_GALLERY_SIZES.foods)
  assert.equal('unknown' in clamped, false)
})

check('sizesDelta 只留下与内置默认不同的项', () => {
  assert.deepEqual(sizesDelta(BUILTIN_GALLERY_SIZES), {})
  assert.deepEqual(sizesDelta({ characters: 220 }), { characters: 220 })
  assert.deepEqual(sizesDelta({ characters: 220, weapons: 150 }), { characters: 220 })
})

check('clampScale / formatScale 边界与读数', () => {
  assert.equal(clampScale(0.1), SCALE_MIN)
  assert.equal(clampScale(99), SCALE_MAX)
  assert.equal(clampScale('x'), 1)
  assert.equal(clampScale(1.204), 1.2)
  assert.equal(formatScale(1), '100%')
  assert.equal(formatScale(1.25), '125%')
  assert.equal(formatScale(0.75), '75%')
})

check('effectiveMin 与 effectiveCardHeight 随缩放线性变化', () => {
  assert.equal(effectiveMin(150, 1), 150)
  assert.equal(effectiveMin(150, 1.5), 225)
  assert.equal(effectiveMin(96, 0.5), 48)
  assert.equal(effectiveMin(150, 0.5), 75)
  assert.equal(clampSize(10), SIZE_MIN)
  assert.equal(effectiveCardHeight('materials', 1), 90)
  assert.equal(effectiveCardHeight('materials', 2), 180)
  assert.equal(effectiveCardHeight('characters', 2), 500)
})

check('scaleGridOpts：1× 原样返回，缩放时 max / minCols 反向跟着走', () => {
  const base = { min: 150, gap: 8, max: 10, minCols: 2 }
  assert.deepEqual(scaleGridOpts(base, 1), base)

  // 放大：列数上限必须变小，否则宽窗格上列数被 max 顶住，卡片根本大不了
  const big = scaleGridOpts(base, 2)
  assert.equal(big.min, 300)
  assert.equal(big.max, 5)
  assert.equal(big.minCols, 1)
  assert.equal(big.gap, 8)

  // 缩小：列数上限变大，能塞下更多更小的卡片
  const small = scaleGridOpts(base, 0.5)
  assert.equal(small.min, 75)
  assert.equal(small.max, 20)
  assert.equal(small.minCols, 4)

  // 站点：max=4 / minCols=1，宽窗格下 max 先顶住，反向缩放才有效
  const site = scaleGridOpts({ min: 300, gap: 16, max: 4, minCols: 1 }, 2)
  assert.equal(site.min, 600)
  assert.equal(site.max, 2)

  // 背包：minCols=4 是「格子不能超过容器 1/4」的硬约束，放大后必须放开
  const mat = scaleGridOpts({ min: 96, gap: 4, max: 16, minCols: 4 }, 2.5)
  assert.equal(mat.min, 240)
  assert.equal(mat.minCols, 2)
  assert.ok(mat.minCols <= mat.max, 'minCols 不能超过 max')

  // 极端缩放也不能出现 minCols > max（columnsForWidth 里会互相打架）
  for (const scale of [SCALE_MIN, 0.75, 1, 1.5, SCALE_MAX]) {
    for (const opts of [base, { min: 300, gap: 16, max: 4, minCols: 1 }, { min: 96, gap: 4, max: 16, minCols: 4 }]) {
      const o = scaleGridOpts(opts, scale)
      assert.ok(o.minCols <= o.max, `${JSON.stringify(opts)} @${scale} → minCols ${o.minCols} > max ${o.max}`)
    }
  }
})

check('缩放真的改变列数：以 1440px 宽的列表容器验算', () => {
  const w = 1440
  const base = { min: 150, gap: 8, max: 10, minCols: 2 }
  const colsAt = (scale) => columnsForWidth(w, scaleGridOpts(base, scale))
  assert.equal(colsAt(1), 9)          // floor((1440+8)/158) = 9
  assert.ok(colsAt(0.5) > colsAt(1), '缩小后列数应变多')
  assert.ok(colsAt(2) < colsAt(1), '放大后列数应变少')

  // 站点：1900px 宽的列表里 max=4 先顶住（min 300 → 本可放 6 列，被压到 4），
  // 此时只把 min 抬到 450 列数仍是 4 —— 老做法（只放大 min）在宽窗格上完全无效
  const siteBase = { min: 300, gap: 16, max: 4, minCols: 1 }
  const siteCols = (scale) => columnsForWidth(1900, scaleGridOpts(siteBase, scale))
  assert.equal(columnsForWidth(1900, siteBase), 4)
  assert.equal(columnsForWidth(1900, { ...siteBase, min: 450 }), 4, '只放大 min 的旧做法确实无效')
  assert.equal(siteCols(1.5), 3, '反向缩放 max 之后列数才会跟着变')
  assert.equal(siteCols(0.5), 8, '缩小则能塞下更多列')
})

check('imageHint 只放大不缩小，并按 64px 量化', () => {
  assert.equal(imageHint(256, 1), 256)
  assert.equal(imageHint(256, 0.5), 256)     // 缩小方向不动：省一次重新解码
  assert.equal(imageHint(256, 1.5), 384)
  assert.equal(imageHint(300, 2), 640)
  assert.equal(imageHint(512, 2.5), 1280)
  assert.equal(imageHint(2048, 2.5), 2048)   // 上限
})

check('本机缩放：localStorage 往返，1× 时不留键', () => {
  assert.deepEqual(readScales(), {})
  writeScale('weapons', 1.25)
  assert.equal(readScale('weapons'), 1.25)
  assert.deepEqual(readScales(), { weapons: 1.25 })
  writeScale('materials', 0.75)
  assert.equal(store.get(SCALE_STORAGE_KEY), '{"weapons":1.25,"materials":0.75}')
  // 拖回 100% 即视为「没改过」，把键删掉
  writeScale('weapons', 1)
  assert.deepEqual(readScales(), { materials: 0.75 })
  writeScale('materials', 1)
  assert.equal(store.get(SCALE_STORAGE_KEY), undefined)
  // 越界值写入后被夹紧
  writeScale('books', 99)
  assert.equal(readScale('books'), SCALE_MAX)
  // 坏数据不炸
  store.set(SCALE_STORAGE_KEY, '{oops')
  assert.deepEqual(readScales(), {})
  store.set(SCALE_STORAGE_KEY, '{"books":"x","foods":1.5}')
  assert.deepEqual(readScales(), { foods: 1.5 })
})

console.log(`\n${passed} passed`)
