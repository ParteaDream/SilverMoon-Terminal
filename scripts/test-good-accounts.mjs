import assert from 'node:assert/strict'
import { parseGoodDocument } from '../src/utils/goodImport.mjs'
import { buildGoodOwned, currencyValues, materialCounts } from '../src/utils/goodAccounts.mjs'

const doc = {
  format: 'GOOD', version: 3, source: 'ggcapture',
  characters: [], weapons: [], artifacts: [], achievements: [],
  materials: [{ id: 202, count: 1234567 }, { id: 201, count: 888 }],
  currencies: { primogems: 888, mora: 1234567, genesis_crystals: 160, intertwined_fates: 12 },
}
const parsed = parseGoodDocument(doc)
assert.equal(parsed.ok, true)
const counts = materialCounts(parsed)
assert.equal(counts.get(202), 1234567)
assert.equal(counts.get(201), 888)
const currencies = currencyValues(parsed)
assert.equal(currencies.primogems, 888)
assert.equal(currencies.mora, 1234567)
assert.equal(currencies.genesisCrystals, 160)
assert.equal(currencies.intertwinedFates, 12)
assert.equal(currencies.starglitter, 0)

// snake_case 与 camelCase 都接受
const legacy = parseGoodDocument({ ...doc, currencies: { genesisCrystals: 5, intertwinedFates: 2 } })
assert.equal(currencyValues(legacy).genesisCrystals, 5)
assert.equal(currencyValues(legacy).intertwinedFates, 2)

// ── 养成计算器「填入已有材料」：摩拉不在物品包里时不能清零 ──
const ROWS = [
  { key: '202', id: 202, kind: 'mora' },
  { key: '104003', id: 104003, kind: 'expBook' },
  { key: '112038', id: 112038, kind: 'common' },
]
const previous = { 202: 456789, 112038: 99 }

// 物品包没有摩拉、currencies 也没有 mora → 保留用户已填的摩拉；其它材料照常覆盖
const noMora = parseGoodDocument({
  ...doc, materials: [{ id: 104003, count: 5 }], currencies: { primogems: 1 },
})
const kept = buildGoodOwned(noMora, ROWS, previous)
assert.equal(kept.owned['202'], 456789)
assert.equal(kept.owned['104003'], 5)
assert.equal(kept.owned['112038'], 0)
assert.equal(kept.matched, 1)
assert.equal(kept.moraMissing, true)
assert.equal(kept.keptMora, 456789)

// 之前没填过摩拉 → 不入库（保持输入框的 0），但明确标记缺失
const emptyPrevious = buildGoodOwned(noMora, ROWS)
assert.equal('202' in emptyPrevious.owned, false)
assert.equal(emptyPrevious.moraMissing, true)
assert.equal(emptyPrevious.keptMora, null)

// currencies.mora 可作为物品包缺失时的后备
const currencyOnly = parseGoodDocument({
  ...doc, materials: [{ id: 104003, count: 5 }], currencies: { mora: 777 },
})
const fromCurrency = buildGoodOwned(currencyOnly, ROWS, previous)
assert.equal(fromCurrency.owned['202'], 777)
assert.equal(fromCurrency.matched, 2)
assert.equal(fromCurrency.moraMissing, false)

// 物品包里直接有 202 时优先用 materials
const materialOnly = parseGoodDocument({
  ...doc, materials: [{ id: 202, count: 999 }], currencies: { mora: 777 },
})
assert.equal(buildGoodOwned(materialOnly, ROWS).owned['202'], 999)

// currencies.mora 明确为 0 是有效数据，不能当成缺失并沿用旧值
const zeroMora = parseGoodDocument({
  ...doc, materials: [{ id: 104003, count: 5 }], currencies: { mora: 0 },
})
const fromZero = buildGoodOwned(zeroMora, ROWS, previous)
assert.equal(fromZero.owned['202'], 0)
assert.equal(fromZero.moraMissing, false)

// null 是「没抓到」而不是 0；解析时就应丢弃，后续才会走保留逻辑
const nullMora = parseGoodDocument({
  ...doc, materials: [{ id: 104003, count: 5 }], currencies: { mora: null },
})
assert.equal('mora' in nullMora.data.currencies, false)
const fromNull = buildGoodOwned(nullMora, ROWS, previous)
assert.equal(fromNull.owned['202'], 456789)
assert.equal(fromNull.moraMissing, true)

console.log('good accounts/materials ok')
