/**
 * 音频进度条纯逻辑单测（node，无 DOM）
 * Run: npm run test:audio
 */
import assert from 'node:assert/strict'
import {
  AUDIO_PROGRESS_SNAP, audioProgressPercent, audioProgressRatio,
} from '../src/utils/audioProgress.mjs'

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

console.log('audioProgress')

test('正常进度按比例返回', () => {
  assert.equal(audioProgressRatio(0, 100), 0)
  assert.equal(audioProgressRatio(25, 100), 0.25)
  assert.equal(audioProgressRatio(50, 40), 1)
})

test('播完那一刻正好填满', () => {
  assert.equal(audioProgressRatio(100, 100), 1)
})

test('末尾吸附：差一丝也算 100%', () => {
  const duration = 137.42
  assert.equal(audioProgressRatio(duration - 0.05, duration), 1)
  assert.equal(audioProgressRatio(duration - AUDIO_PROGRESS_SNAP, duration), 1)
  // 超出吸附阈值才按真实比例画
  assert.ok(audioProgressRatio(duration - AUDIO_PROGRESS_SNAP - 0.02, duration) < 1)
})

test('时长未知 / 非法值时归零', () => {
  assert.equal(audioProgressRatio(3, 0), 0)
  assert.equal(audioProgressRatio(3, -1), 0)
  assert.equal(audioProgressRatio(3, NaN), 0)
  assert.equal(audioProgressRatio(NaN, 10), 0)
  assert.equal(audioProgressRatio(undefined, 10), 0)
})

test('负数与越界时间被夹紧', () => {
  assert.equal(audioProgressRatio(-5, 10), 0)
  assert.equal(audioProgressRatio(30, 10), 1)
})

test('百分比字符串保留两位小数', () => {
  assert.equal(audioProgressPercent(0), '0.00%')
  assert.equal(audioProgressPercent(1), '100.00%')
  assert.equal(audioProgressPercent(1 / 3), '33.33%')
  assert.equal(audioProgressPercent(NaN), '0%')
  assert.equal(audioProgressPercent(-2), '0.00%')
  assert.equal(audioProgressPercent(2), '100.00%')
})

test('吸附阈值小于一次 timeupdate 的步长', () => {
  assert.ok(AUDIO_PROGRESS_SNAP > 0 && AUDIO_PROGRESS_SNAP <= 0.2)
})

console.log(`\n${passed} passed`)
