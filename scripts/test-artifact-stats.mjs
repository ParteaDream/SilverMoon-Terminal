import assert from 'node:assert/strict'
import fs from 'node:fs'
import { formatMainStat } from '../src/utils/artifactStats.mjs'

const data = JSON.parse(fs.readFileSync(new URL('../src/data/artifact-main-stats.json', import.meta.url), 'utf8'))

assert.equal(formatMainStat(data, 5, 20, 'hp'), '4780')
assert.equal(formatMainStat(data, 5, 20, 'atk'), '311')
assert.equal(formatMainStat(data, 5, 20, 'atk_'), '46.6%')
assert.equal(formatMainStat(data, 5, 20, 'critRate_'), '31.1%')
assert.equal(formatMainStat(data, 5, 20, 'critDMG_'), '62.2%')
assert.equal(formatMainStat(data, 5, 20, 'eleMas'), '187')
assert.equal(formatMainStat(data, 5, 20, 'enerRech_'), '51.8%')
assert.equal(formatMainStat(data, 4, 16, 'hp'), '3571')
assert.equal(formatMainStat(data, 5, 0, 'hp'), '717')
assert.equal(formatMainStat(data, 5, 999, 'hp'), '4780')
assert.equal(formatMainStat(data, 5, 20, 'unknown'), null)
assert.equal(formatMainStat(data, 9, 20, 'hp'), null)

console.log('artifact main stat values ok')
