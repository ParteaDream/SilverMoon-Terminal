#!/usr/bin/env node
/**
 * 材料爬虫落库规则的单测（纯 Node，不起 Electron）。
 *
 * 重点挡住：空值覆盖已有文案、中文名撞 UNIQUE、误改主键 / 类型、图片下载失败时
 * 把 image 写成空。Run: node scripts/test-material-save.mjs
 */
import { strict as assert } from 'node:assert'
import { buildMaterialUpdate, saveMaterialData } from '../src/utils/materialCrawlSave.mjs'

let passed = 0
const failures = []
async function test(name, fn) {
  try { await fn(); passed++ } catch (e) { failures.push({ name, error: e.message }) }
}

function makeQuery(routes = []) {
  const log = []
  const query = async (sql, params = []) => {
    log.push({ sql: sql.replace(/\s+/g, ' ').trim(), params })
    for (const [re, handler] of routes) {
      if (re.test(sql)) return typeof handler === 'function' ? handler(params) : handler
    }
    return { data: [] }
  }
  query.log = log
  query.find = (re) => log.find(l => re.test(l.sql))
  return query
}

const base = {
  id: 101237,
  name_zh: '幽光星星',
  name_en: 'Lumitoile',
  rarity: 3,
  description: '在水中会发出柔浅微光的软体动物。',
  source: '推荐：黎翡区采集',
  icon: 'UI_ItemIcon_101237',
  type: '区域特产',
}

await test('buildMaterialUpdate：正常文字字段全部进入 UPDATE', () => {
  const { fields, values, skipped } = buildMaterialUpdate(base, { currentName: '幽光星星', imageName: 'UI_ItemIcon_101237.png' })
  assert.deepEqual(fields, ['name_en = ?', 'rarity = ?', 'description_zh = ?', 'source = ?', 'image = ?'])
  assert.equal(values.length, fields.length)
  assert.equal(skipped.length, 0)
  assert.ok(!fields.some(f => f.startsWith('type')), '不应改 type')
})

await test('buildMaterialUpdate：空说明 / 空来源不覆盖已有内容', () => {
  const { fields } = buildMaterialUpdate({ ...base, description: '', source: '' }, { currentName: '幽光星星' })
  assert.ok(!fields.some(f => f.startsWith('description_zh')))
  assert.ok(!fields.some(f => f.startsWith('source')))
})

await test('buildMaterialUpdate：稀有度缺失或越界时不覆盖原值', () => {
  for (const rarity of [null, undefined, 0, 6, 'x']) {
    const { fields } = buildMaterialUpdate({ ...base, rarity }, { currentName: '幽光星星' })
    assert.ok(!fields.some(f => f.startsWith('rarity')), `rarity=${String(rarity)} 不应写库`)
  }
})

await test('buildMaterialUpdate：改名撞到其它材料时跳过 name_zh', () => {
  const { fields, skipped } = buildMaterialUpdate(base, { currentName: '旧名字', takenNames: ['幽光星星'] })
  assert.ok(!fields.some(f => f.startsWith('name_zh')))
  assert.ok(skipped.some(s => s.includes('已被其它材料占用')))
})

await test('buildMaterialUpdate：同名不重复写 name_zh，缺图不写 image', () => {
  const { fields } = buildMaterialUpdate(base, { currentName: '幽光星星' })
  assert.ok(!fields.some(f => f.startsWith('name_zh')))
  assert.ok(!fields.some(f => f.startsWith('image')))
})

await test('saveMaterialData：按 id 原地更新，不动主键', async () => {
  const query = makeQuery([
    [/^SELECT id, name_zh FROM materials WHERE id = \?$/, { data: [{ id: 101237, name_zh: '幽光星星' }] }],
    [/^SELECT id FROM materials WHERE name_zh = \? AND id <> \?$/, { data: [] }],
  ])
  const out = await saveMaterialData(query, base, { materialId: '101237', imageName: 'UI_ItemIcon_101237.png' })
  assert.equal(out.materialId, 101237)
  assert.equal(out.updated, true)
  const update = query.find(/^UPDATE materials SET/)
  assert.ok(update, '应发出 UPDATE')
  assert.ok(!/SET id\s*=/.test(update.sql), 'UPDATE 不应改主键')
  assert.ok(!/type\s*=/.test(update.sql), 'UPDATE 不应改 type')
  assert.deepEqual(update.params.slice(-1), [101237])
})

await test('saveMaterialData：条目已被删除时抛错而不是新建', async () => {
  const query = makeQuery([
    [/^SELECT id, name_zh FROM materials WHERE id = \?$/, { data: [] }],
  ])
  await assert.rejects(
    () => saveMaterialData(query, base, { materialId: 101237 }),
    /已不存在/
  )
  assert.ok(!query.find(/^UPDATE materials SET/))
})

if (failures.length > 0) {
  console.error(`✗ ${failures.length} failed, ${passed} passed`)
  for (const f of failures) console.error(`  - ${f.name}: ${f.error}`)
  process.exit(1)
}
console.log(`✓ material save: ${passed} passed`)
