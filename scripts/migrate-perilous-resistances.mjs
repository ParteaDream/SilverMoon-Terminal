// ═════════════════════════════════════════════════════════════════
// migrate-perilous-resistances.mjs — 把幽境危战的抗性数据从「名称附注」搬到独立字段
//
// 旧数据长这样（抗性写在怪物名称的下划线附注里）：
//   [note="抗性\n{6} 70%\n其他 10%"]历经百战的凛狼·韧魂[/note]
// 迁移后：
//   boss_name = '历经百战的凛狼·韧魂'
//   resistances = '{"base":10,"6":70}'
//
// 说明：
//   · 应用在前端也有一份等价的自愈式迁移（见 ChallengesPage 的 migratePerilousResistances），
//     这个脚本是给"不想开应用 / 要批量处理别的库"的场景用的，两边共用同一套解析规则。
//   · 默认只预览；确认无误后加 --apply 才写库（写之前自动备份一份 .bak-<时间戳>）。
//
// 用法：
//   node scripts/migrate-perilous-resistances.mjs                       # 预览默认库
//   node scripts/migrate-perilous-resistances.mjs --apply              # 实际写入
//   node scripts/migrate-perilous-resistances.mjs --db <路径> [--apply]
//   node scripts/migrate-perilous-resistances.mjs --db <路径> --list   # 逐条列出将要改动的内容
// ═════════════════════════════════════════════════════════════════
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { pickLegacySpec, extractLegacyResistNotes, serializeResistances, summarizeResistances } from '../src/utils/perilousResist.js'

const ARGS = process.argv.slice(2)
const APPLY = ARGS.includes('--apply')
const LIST = ARGS.includes('--list')
const dbArgIdx = ARGS.indexOf('--db')
const DEFAULT_DB = path.join(os.homedir(), 'Library/Application Support/silvermoon-terminal/config.json')

function resolveDbPath() {
  if (dbArgIdx >= 0 && ARGS[dbArgIdx + 1]) return path.resolve(ARGS[dbArgIdx + 1])
  // 没给就跟着应用自己的配置走，避免"迁移了另一个库"
  try {
    const cfg = JSON.parse(fs.readFileSync(DEFAULT_DB, 'utf8'))
    if (cfg.dbDir && cfg.activeBaseDb) return path.join(cfg.dbDir, cfg.activeBaseDb)
  } catch (_) {}
  return null
}

const dbPath = resolveDbPath()
if (!dbPath || !fs.existsSync(dbPath)) {
  console.error(`找不到数据库：${dbPath || '(未能从 config.json 解析)'}`)
  console.error('用 --db <数据库路径> 指定。')
  process.exit(2)
}

const db = new DatabaseSync(dbPath)

// 目标列可能还不存在（老库）：先补上，与应用里的 ensureSchemaColumns 一致
const cols = db.prepare('PRAGMA table_info(perilous_trail_bosses)').all().map(c => c.name)
const hasResistCol = cols.includes('resistances')
if (!hasResistCol) {
  if (!APPLY) {
    console.log('（预览）数据库还没有 resistances 列，--apply 时会先 ALTER TABLE 补上')
  } else {
    db.exec('ALTER TABLE perilous_trail_bosses ADD COLUMN resistances TEXT')
    console.log('已补列：perilous_trail_bosses.resistances')
  }
}

// 预览时列可能还不存在，别把 SELECT 写死
const selectCols = ['id', 'challenge_id', 'difficulty', 'boss_index', 'boss_name', 'details', 'boss_hp']
if (hasResistCol) selectCols.push('resistances')
const rows = db.prepare(`SELECT ${selectCols.join(', ')} FROM perilous_trail_bosses`).all()

const changes = []
for (const row of rows) {
  if (hasResistCol && row.resistances) continue           // 已经是新格式，不覆盖
  const spec = pickLegacySpec([row.boss_name, row.details, row.boss_hp])
  if (!spec) continue
  const next = {}
  for (const [col, val] of [['boss_name', row.boss_name], ['details', row.details], ['boss_hp', row.boss_hp]]) {
    const { text, specs } = extractLegacyResistNotes(val || '')
    if (specs.length > 0) next[col] = text
  }
  if (Object.keys(next).length === 0) continue
  changes.push({ id: row.id, difficulty: row.difficulty, idx: row.boss_index, before: row.boss_name, fields: next, spec })
}

console.log(`数据库：${dbPath}`)
console.log(`BOSS 记录 ${rows.length} 条，需要迁移 ${changes.length} 条\n`)

if (LIST || !APPLY) {
  for (const c of changes.slice(0, LIST ? changes.length : 12)) {
    console.log(`#${c.id} [${c.difficulty}#${c.idx}]`)
    console.log(`   名称  ${JSON.stringify(c.before)}`)
    console.log(`   →    ${JSON.stringify(c.fields.boss_name ?? c.before)}`)
    console.log(`   抗性  ${JSON.stringify(serializeResistances(c.spec))}  (${summarizeResistances(c.spec)})`)
  }
  if (!LIST && changes.length > 12) console.log(`... 其余 ${changes.length - 12} 条省略（--list 可全部展开）`)
}

if (!APPLY) {
  console.log('\n以上为预览。确认无误后加 --apply 写入（会自动备份）。')
  process.exit(0)
}

if (changes.length === 0) {
  console.log('没有需要迁移的记录。')
  process.exit(0)
}

const backup = `${dbPath}.bak-${new Date().toISOString().replace(/[:.]/g, '-')}`
fs.copyFileSync(dbPath, backup)
console.log(`已备份：${backup}`)

db.exec('BEGIN')
try {
  for (const c of changes) {
    const keys = Object.keys(c.fields)
    const sets = keys.map(k => `${k} = ?`).join(', ')
    db.prepare(`UPDATE perilous_trail_bosses SET ${sets}, resistances = ? WHERE id = ?`)
      .run(...keys.map(k => c.fields[k]), serializeResistances(c.spec), c.id)
  }
  db.exec('COMMIT')
  console.log(`迁移完成：${changes.length} 条`)
} catch (e) {
  db.exec('ROLLBACK')
  console.error('迁移失败，已回滚：', e.message)
  process.exit(1)
}
db.close()
