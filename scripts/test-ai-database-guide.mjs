// AI 数据库导览 / schema 搜索纯逻辑测试（不需要 Electron）
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  DB_GUIDE_BRIEF, DEEP_MODE_GUIDE, QUICK_MODE_GUIDE, TABLE_NOTES, TASK_ROUTING, buildDatabaseGuideMarkdown, buildQuestionRoutingHint,
  getDatabaseGuide, getTableNote, searchDatabaseTables,
} from '../src/utils/aiDatabaseGuide.mjs'
import { AI_DB_TOOLS, QUICK_DB_TOOLS, buildApiMessages } from '../src/utils/aiMessages.js'
import { defaultAiSettings, migrateAiSettings } from '../src/utils/aiProviders.js'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
let passed = 0
const failures = []
function test(name, fn) {
  try { fn(); passed += 1; console.log('  ✓', name) } catch (error) { failures.push({ name, error }); console.error('  ✗', name, '\n   ', error.message) }
}

function tablesFrom(file, regex) {
  const source = fs.readFileSync(path.join(root, file), 'utf8')
  return [...source.matchAll(regex)].map((match) => match[1])
}

const schemaTables = tablesFrom('electron/schema.sql', /CREATE TABLE(?: IF NOT EXISTS)?\s+"?(\w+)"?\s*\(/g)
const userTables = tablesFrom('electron/main.js', /CREATE TABLE IF NOT EXISTS\s+"?(\w+)"?\s*\(/g)
const allTables = [...new Set([...schemaTables, ...userTables])].sort()

test('导览覆盖 schema.sql 与 user.db 的全部表', () => {
  const missing = allTables.filter((table) => !TABLE_NOTES[table])
  assert.deepEqual(missing, [], `缺少表导览：${missing.join(', ')}`)
})

test('导览表名没有拼写错误 / 多余项', () => {
  const known = new Set(allTables)
  const extra = Object.keys(TABLE_NOTES).filter((table) => !known.has(table))
  // 允许说明性表名，但当前不应有
  assert.deepEqual(extra, [], `多出未知表：${extra.join(', ')}`)
})

test('任务路由引用的表都在导览里', () => {
  for (const item of TASK_ROUTING) {
    for (const table of item.tables) {
      assert.ok(TABLE_NOTES[table], `${item.label} 引用了未登记的表 ${table}`)
    }
  }
})

test('导航简报包含工具链与关键领域', () => {
  for (const needle of ['search_database_schema', 'describe_database_table', 'query_database', 'get_database_guide', 'characters', '世界树', '北陆图书馆']) {
    assert.ok(DB_GUIDE_BRIEF.includes(needle), `简报缺少 ${needle}`)
  }
  assert.ok(!DB_GUIDE_BRIEF.includes('${'), '简报里残留未求值的模板表达式')
})

test('全文导览包含所有领域和关键约定', () => {
  const guide = buildDatabaseGuideMarkdown()
  for (const domain of ['角色与养成', '武器', '圣遗物与实战', '祈愿', '世界树', '提瓦特实战分析局', '北陆图书馆', '地图', '数据库底层']) {
    assert.ok(guide.includes(`### ${domain}`), `全文缺少领域 ${domain}`)
  }
  assert.ok(guide.includes('max_cell_chars'))
  assert.ok(guide.includes('直接查主表'))
  assert.ok(!guide.includes('${'), '导览里残留未求值的模板表达式')
})

test('按任务关键词能定位到正确表', () => {
  const cases = [
    ['胡桃的天赋倍率', ['character_talents']],
    ['圣遗物两件套效果', ['artifacts']],
    ['世界树推荐配装方案', ['worldtree_artifact_plans', 'combat_lab_loadouts']],
    ['最近的抽卡记录', ['gacha_items', 'wishes', 'gacha_archives']],
    ['北陆图书馆词条', ['northland_entries']],
    ['日月全事篇目', ['wisehall_pages']],
    ['日月全事时间线', ['wisehall_timeline']],
    ['地图标点', ['map_markers', 'map_marker_placements']],
    ['角色突破材料', ['character_ascension_materials', 'materials']],
  ]
  for (const [query, expected] of cases) {
    const results = searchDatabaseTables([], query)
    const names = results.map((row) => row.table)
    assert.ok(expected.some((table) => names.includes(table)), `${query} 没命中 ${expected.join('/')}，实际：${names.join(', ')}`)
  }
})

test('schema 搜索会带上实时列 / 行数 / 命中理由', () => {
  const metadata = [
    { name: 'characters', columns: [{ name: 'id' }, { name: 'name_zh' }, { name: 'hp_90' }], rowCount: 126 },
    { name: 'weapons', columns: [{ name: 'id' }, { name: 'name_zh' }], rowCount: 200 },
  ]
  const results = searchDatabaseTables(metadata, '角色白值 hp_90')
  const characters = results.find((row) => row.table === 'characters')
  assert.ok(characters, '未命中 characters')
  assert.equal(characters.rowCount, 126)
  assert.ok(characters.columns.includes('hp_90'))
  assert.ok(characters.matched.length > 0)
})

test('快速 / 深度模式有独立策略与工具集', () => {
  assert.ok(QUICK_MODE_GUIDE.includes('1–3 次工具调用'))
  assert.ok(DEEP_MODE_GUIDE.includes('交叉验证'))
  assert.equal(QUICK_DB_TOOLS.length, 6)
  assert.equal(AI_DB_TOOLS.length, 7)
  assert.equal(defaultAiSettings().mode, 'quick')
  assert.equal(migrateAiSettings({ mode: 'deep' }).mode, 'deep')
  assert.equal(migrateAiSettings({}).mode, 'quick')
  const deepHint = buildQuestionRoutingHint('角色天赋和命座以及材料', [], 2)
  assert.ok(deepHint.split('\n').filter((line) => line.startsWith('- ')).length <= 2)
})

test('本轮问题会预检索候选表', () => {
  const hint = buildQuestionRoutingHint('胡桃的天赋倍率')
  assert.ok(hint.includes('本轮问题候选表'))
  assert.ok(hint.includes('character_talents'))
  assert.equal(buildQuestionRoutingHint(''), '')
})

test('系统提示词按「用户提示 → 导航简报 → 表结构」注入', () => {
  const messages = buildApiMessages([], '你好', '自定义提示词', 'characters(id, name_zh)', '默认提示词', '## 数据库导航\n\n## 本轮问题候选表')
  assert.equal(messages[0].role, 'system')
  assert.ok(messages[0].content.startsWith('自定义提示词'))
  assert.ok(messages[0].content.includes('## 数据库导航'))
  assert.ok(messages[0].content.includes('本轮问题候选表'))
  assert.ok(messages[0].content.includes('characters(id, name_zh)'))
  assert.ok(messages[0].content.indexOf('## 数据库导航') < messages[0].content.indexOf('数据库表结构'))
})

test('工具调用与结果会完整配对进下一轮 API 消息', () => {
  const messages = buildApiMessages([
    { role: 'user', content: '查一下' },
    {
      role: 'assistant',
      content: '',
      toolCalls: [{ id: 'call_1', name: 'query_database', arguments: '{"sql":"SELECT 1"}' }],
      toolResults: [{ tool_call_id: 'call_1', content: '{"rows":[{"x":1}]}' }],
    },
  ], '', '提示词', 'characters(id)', '默认')
  assert.ok(messages.some((message) => message.role === 'assistant' && Array.isArray(message.tool_calls)))
  assert.ok(messages.some((message) => message.role === 'tool' && message.tool_call_id === 'call_1'))
})

test('工具定义包含认知层 + SQL + schema 导航', () => {
  const names = AI_DB_TOOLS.map((tool) => tool.function.name)
  assert.deepEqual(names, ['search_lore_index', 'read_lore_dossier', 'query_database', 'search_database_schema', 'describe_database_table', 'get_database_guide', 'query_quest_database'])
})

test('按领域取导览只返回该领域', () => {
  const guide = getDatabaseGuide('角色')
  assert.ok(guide.includes('### `characters`'))
  assert.ok(!guide.includes('### `weapons`'))
  assert.equal(getTableNote('character_talents').domain, '角色与养成')
  assert.equal(getTableNote('not_a_table'), null)
})

if (failures.length) {
  console.error(`\n✗ AI 数据库导览测试：${passed} 通过，${failures.length} 失败`)
  process.exit(1)
}
console.log(`✓ AI 数据库导览 / schema 搜索：${passed} 项全部通过`)
