import assert from 'node:assert/strict'
import { goodCharacterRowKey } from '../src/utils/worldtreeKeys.mjs'

const anemo = { key: 'Traveler', name: '旅行者', element: 'Anemo' }
const geo = { key: 'Traveler', name: '旅行者', element: 'Geo' }
const other = { key: 'HuTao', name: '胡桃' }

assert.notEqual(goodCharacterRowKey(anemo, 0), goodCharacterRowKey(geo, 1))
assert.equal(goodCharacterRowKey(anemo, 0), 'Traveler::Anemo::0')
assert.equal(goodCharacterRowKey(other, 3), 'HuTao::::3')
assert.notEqual(goodCharacterRowKey(anemo, 0), goodCharacterRowKey(anemo, 1))

console.log('✓ GOOD 角色 key：旅行者多元素/重复 key 已唯一')
