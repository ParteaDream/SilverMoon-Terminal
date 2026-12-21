import assert from 'node:assert/strict'
import {
  apiArtifactTotals, apiSubstatTotals, goodArtifactTotals, goodSubstatTotals,
  estimateCharacterPanel, parsePropValue,
} from '../src/utils/characterPanel.mjs'

assert.equal(parsePropValue('11.2%'), 11.2)
assert.equal(parsePropValue('15588'), 15588)
assert.equal(parsePropValue(''), 0)

const relics = [
  { main_property: { property_type: 3, value: '46.6%' }, sub_property_list: [{ property_type: 20, value: '10.5%' }, { property_type: 22, value: '14.0%' }] },
]
const current = apiArtifactTotals(relics)
assert.equal(current.hp_, 46.6)
assert.equal(current.critRate_, 10.5)
assert.equal(current.critDMG_, 14)
const currentSubs = apiSubstatTotals(relics)
assert.equal(currentSubs.critRate_, 10.5)
assert.equal(currentSubs.critDMG_, 14)
assert.equal(currentSubs.hp_, undefined) // 主词条不计入零词条基线

const newArtifacts = [
  { mainStatKey: 'critRate_', rarity: 5, level: 20, substats: [{ key: 'critDMG_', value: 20 }, { key: 'hp_', value: 10 }] },
]
const next = goodArtifactTotals(newArtifacts, () => 31.1)
assert.equal(next.critRate_, 31.1)
assert.equal(next.critDMG_, 20)
assert.equal(next.hp_, 10)
const nextSubs = goodSubstatTotals(newArtifacts)
assert.equal(nextSubs.critRate_, undefined)
assert.equal(nextSubs.critDMG_, 20)
assert.equal(nextSubs.hp_, 10)

const charDetail = {
  relics,
  selected_properties: [
    { property_type: 2000, base: '10000', add: '5000', final: '15000' },
    { property_type: 2001, base: '1000', add: '500', final: '1500' },
    { property_type: 2002, base: '800', add: '200', final: '1000' },
    { property_type: 20, base: '5.0%', add: '', final: '15.5%' },
    { property_type: 22, base: '50.0%', add: '', final: '64.0%' },
    { property_type: 23, base: '100.0%', add: '', final: '100.0%' },
    { property_type: 28, base: '0', add: '', final: '0' },
    { property_type: 40, base: '0.0%', add: '', final: '0.0%' },
  ],
}
const panel = estimateCharacterPanel(charDetail, newArtifacts, 'Pyro', () => 31.1)
assert.equal(panel.ok, true)
const cr = panel.rows.find((row) => row.key === 'critRate_')
assert.equal(cr.current, '15.5%')
assert.equal(cr.next, '36.1%')
assert.equal(cr.delta, 20.6)
const hp = panel.rows.find((row) => row.key === 'hp')
assert.equal(hp.next, '11,340') // 15000 + 10000 * (10 - 46.6)/100
const pyro = panel.rows.find((row) => row.key === 'pyro_dmg_')
assert.equal(pyro.label, '火元素伤害加成')
assert.match(panel.note, /套装效果变化未计入/)

console.log('character panel ok')
