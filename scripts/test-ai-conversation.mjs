// AI 会话撤回 / 编辑纯逻辑测试
import assert from 'node:assert/strict'
import { replaceMessageAndTruncate, withdrawFromMessage } from '../src/utils/aiConversation.mjs'

let passed = 0
const failures = []
function test(name, fn) {
  try { fn(); passed += 1; console.log('  ✓', name) } catch (error) { failures.push({ name, error }); console.error('  ✗', name, '\n   ', error.message) }
}

const messages = [
  { id: 'u1', role: 'user', content: '第一问' },
  { id: 'a1', role: 'assistant', content: '第一答' },
  { id: 'u2', role: 'user', content: '第二问' },
  { id: 'a2', role: 'assistant', content: '第二答' },
]

test('撤回中间气泡会删除它和之后的所有记录', () => {
  const result = withdrawFromMessage(messages, 'a1')
  assert.deepEqual(result.messages.map(m => m.id), ['u1'])
  assert.equal(result.removed.id, 'a1')
  assert.equal(result.index, 1)
})

test('撤回最后一颗气泡只删除自己', () => {
  const result = withdrawFromMessage(messages, 'a2')
  assert.deepEqual(result.messages.map(m => m.id), ['u1', 'a1', 'u2'])
})

test('撤回不存在的气泡返回 null', () => {
  assert.equal(withdrawFromMessage(messages, 'missing'), null)
  assert.equal(withdrawFromMessage([], 'u1'), null)
})

test('编辑用户气泡会替换内容并删除之后的记录', () => {
  const result = replaceMessageAndTruncate(messages, 'u2', '  修改后的第二问  ')
  assert.equal(result.index, 2)
  assert.equal(result.message.content, '修改后的第二问')
  assert.deepEqual(result.messages.map(m => m.id), ['u1', 'a1', 'u2'])
  assert.equal(result.messages[2].content, '修改后的第二问')
})

test('编辑回答气泡保留以前记录，删除之后的记录', () => {
  const result = replaceMessageAndTruncate(messages, 'a1', '修改后的第一答')
  assert.deepEqual(result.messages.map(m => m.id), ['u1', 'a1'])
  assert.equal(result.messages[1].content, '修改后的第一答')
})

test('空内容 / 未知 id 不产生编辑结果', () => {
  assert.equal(replaceMessageAndTruncate(messages, 'u1', '   '), null)
  assert.equal(replaceMessageAndTruncate(messages, 'missing', 'x'), null)
})

test('不修改原消息数组', () => {
  const snapshot = JSON.stringify(messages)
  withdrawFromMessage(messages, 'u2')
  replaceMessageAndTruncate(messages, 'u1', '改')
  assert.equal(JSON.stringify(messages), snapshot)
})

if (failures.length) {
  console.error(`\n✗ AI 会话操作：${passed} 通过，${failures.length} 失败`)
  process.exit(1)
}
console.log(`✓ AI 会话操作：${passed} 项全部通过`)
