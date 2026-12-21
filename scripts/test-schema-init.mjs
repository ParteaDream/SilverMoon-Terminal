#!/usr/bin/env node
/**
 * 全新数据库初始化回归：
 *   schema.sql 必须包含 seed.sql 用到的 perilous_trail_bosses.resistances，
 *   否则 SetupWizard 初始化会在第一次执行 seed 时报 no column named resistances。
 *
 * 这里用 sql.js 真正执行一遍 schema + seed，确保不是“只检查字符串”。
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import initSqlJs from 'sql.js'

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const SQL = await initSqlJs({
  locateFile: (file) => path.join(projectRoot, 'node_modules', 'sql.js', 'dist', file),
})
const db = new SQL.Database()
try {
  db.exec(fs.readFileSync(path.join(projectRoot, 'electron', 'schema.sql'), 'utf8'))
  const columns = db.exec('PRAGMA table_info(perilous_trail_bosses)')[0]?.values?.map((row) => row[1]) || []
  assert.ok(columns.includes('resistances'), 'schema missing perilous_trail_bosses.resistances')

  // 这一步就是 SetupWizard initSchema 失败的位置；完整执行 seed 才能覆盖真实列列表。
  db.exec(fs.readFileSync(path.join(projectRoot, 'electron', 'seed.sql'), 'utf8'))
  const count = db.exec('SELECT COUNT(*) FROM perilous_trail_bosses')[0].values[0][0]
  assert.ok(Number(count) > 0, 'perilous_trail_bosses seed rows missing')
  console.log(`✓ schema + seed 初始化：perilous_trail_bosses ${count} 行，resistances 列存在`)
} finally {
  db.close()
}
