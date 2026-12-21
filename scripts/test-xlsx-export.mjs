#!/usr/bin/env node
/**
 * 单测 — XLSX 导出与业务表格展开（无外部依赖）
 *
 * 覆盖：
 *   1. 技能倍率表（普通技能 15 级 / 固有天赋特殊 1 级）
 *   2. 数据板块多表格、空表过滤、缺省表头
 *   3. 数据列表（完整正文 + 标签 JSON）
 *   4. 最小 XLSX 包结构、ZIP store 读取、中文/XML 转义、sheet 名去重
 *
 * Run: npm run test:xlsx
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { buildXlsxWorkbook, sanitizeSheetName } from '../src/utils/xlsxExport.mjs'
import {
  buildSkillSheet,
  buildSkillSheets,
  buildSkillExportItems,
  buildDataTableSheets,
  buildGameDataListSheet,
  skillFileName,
} from '../src/utils/tableExport.mjs'

const checks = []
function check(name, fn) {
  try {
    fn()
    checks.push({ name, pass: true })
    console.log(`✓ ${name}`)
  } catch (err) {
    checks.push({ name, pass: false, error: err.message })
    console.error(`✗ ${name}: ${err.message}`)
  }
}

/** 读取本测试生成的 store 模式 ZIP（只用于自检，不依赖 unzip） */
function readStoredZip(buf) {
  const files = new Map()
  let pos = 0
  while (pos + 30 <= buf.length && buf.readUInt32LE(pos) === 0x04034B50) {
    const nameLen = buf.readUInt16LE(pos + 26)
    const extraLen = buf.readUInt16LE(pos + 28)
    const size = buf.readUInt32LE(pos + 18)
    const name = buf.subarray(pos + 30, pos + 30 + nameLen).toString('utf8')
    const start = pos + 30 + nameLen + extraLen
    files.set(name, buf.subarray(start, start + size).toString('utf8'))
    pos = start + size
  }
  return files
}

check('技能表：15 级普通技能', () => {
  const sheet = buildSkillSheet({
    skill_table: JSON.stringify({ rows: [{ label: '一段伤害', values: ['100%', '110%', '', '130%'] }] }),
    type: 'normal_attack',
    name_zh: '普通攻击·往生秘传枪法',
  })
  assert.equal(sheet.name, '普通攻击·往生秘传枪法')
  assert.equal(sheet.rows.length, 2)
  assert.equal(sheet.rows[0].length, 16)
  assert.equal(sheet.rows[0][0], '属性')
  assert.equal(sheet.rows[0][15], 'Lv.15')
  assert.deepEqual(sheet.rows[1].slice(0, 5), ['一段伤害', '100%', '110%', '', '130%'])
})

check('技能表：固有天赋（特殊）只有 1 级', () => {
  const sheet = buildSkillSheet({
    skill_table: { rows: [{ label: '倍率', values: ['200%', '300%'] }] },
    type: 'passive_special',
    name_zh: '特殊天赋',
  })
  assert.equal(sheet.rows[0].length, 2)
  assert.equal(sheet.rows[0][1], 'Lv.1')
  assert.deepEqual(sheet.rows[1], ['倍率', '200%'])
})

check('技能表：全空表被跳过，固有天赋不参与全部导出', () => {
  assert.equal(buildSkillSheet({ skill_table: { rows: [{ label: '', values: [] }] }, type: 'normal_attack' }), null)
  const sheets = buildSkillSheets([
    { name_zh: '空表', type: 'elemental_skill', skill_table: { rows: [{ label: '', values: [] }] } },
    { name_zh: '普通攻击', type: 'normal_attack', skill_table: { rows: [{ label: '伤害', values: ['1'] }] } },
    { name_zh: '固有天赋', type: 'passive', skill_table: { rows: [{ label: '伤害', values: ['1'] }] } },
  ])
  assert.deepEqual(sheets.map(s => s.name), ['普通攻击'])
  assert.equal(skillFileName('胡桃', '普通攻击'), '胡桃_普通攻击_倍率.xlsx')
  assert.equal(skillFileName('胡桃', null, true), '胡桃_技能倍率.xlsx')
})

check('技能表：导出选择条目带类型与行列统计', () => {
  const items = buildSkillExportItems([
    { id: 1, name_zh: '普通攻击', type: 'normal_attack', skill_table: { rows: [{ label: '伤害', values: ['100%'] }, { label: '体力', values: ['20'] }] } },
    { id: 2, name_zh: '固有天赋', type: 'passive', skill_table: { rows: [{ label: 'x', values: ['1'] }] } },
    { id: 3, name_zh: '特殊天赋', type: 'passive_special', skill_table: { rows: [{ label: 'y', values: ['2'] }] } },
  ], {
    normal_attack: { label: '普通攻击', color: 'bg-sky-500/10' },
    passive_special: { label: '固有天赋（特殊）', color: 'bg-amber-500/10' },
  })
  assert.equal(items.length, 2)
  assert.deepEqual(items.map(i => i.id), [1, 3])
  assert.equal(items[0].typeLabel, '普通攻击')
  assert.equal(items[0].levels, 15)
  assert.equal(items[0].rows, 2)
  assert.equal(items[1].typeLabel, '固有天赋（特殊）')
  assert.equal(items[1].levels, 1)
  assert.equal(items[1].sheet.rows[0].length, 2)
})

check('数据表：多表、缺省表头、空表过滤', () => {
  const sheets = buildDataTableSheets([
    { title: '伤害公式', headers: ['等级', '倍率'], rows: [['1', '100%'], ['2', '110%']] },
    { title: '', headers: [], rows: [['a', 'b']] },
    { title: '空表', headers: ['x'], rows: [['']] },
    { title: '只有表头', headers: ['A', 'B'], rows: [] },
  ])
  assert.deepEqual(sheets.map(s => s.name), ['伤害公式', '表格2'])
  assert.deepEqual(sheets[1].rows[0], ['列1', '列2'])
  assert.equal(sheets[0].rows[2][1], '110%')
})

check('数据列表：完整正文与标签 JSON', () => {
  const sheet = buildGameDataListSheet([
    { category: 'stat', title_zh: '暴击', content: '**正文**', tags: '["伤害","机制"]', updated_at: '2026-01-01 10:00:00' },
    { category: 'custom', title_zh: '自定义', content: '', tags: 'a,b', updated_at: '' },
  ], { stat: '游戏机制' })
  assert.deepEqual(sheet.rows[0], ['分类', '标题', '内容', '标签', '更新时间'])
  assert.deepEqual(sheet.rows[1], ['游戏机制', '暴击', '**正文**', '伤害、机制', '2026-01-01 10:00:00'])
  assert.deepEqual(sheet.rows[2].slice(0, 3), ['custom', '自定义', ''])
})

check('工作表名：非法字符、长度与唯一性', () => {
  const used = new Set()
  const first = sanitizeSheetName('a/b:c*d?e[f]g\\h', used)
  assert.equal(first, 'a_b_c_d_e_f_g_h')
  const long = sanitizeSheetName('x'.repeat(50), used)
  assert.equal(long.length, 31)
  const dupA = sanitizeSheetName('同名', used)
  const dupB = sanitizeSheetName('同名', used)
  assert.equal(dupA, '同名')
  assert.equal(dupB, '同名 (2)')
})

check('XLSX：包结构、ZIP store、XML 转义', () => {
  const buf = Buffer.from(buildXlsxWorkbook([
    { name: '技能倍率', rows: [['属性', 'Lv.1'], ['<&"特殊>', 123], ['中文', 4.5]] },
    { name: '第二表', rows: [['列1'], ['a\nb']] },
    { name: '同名', rows: [['x']] },
    { name: '同名', rows: [['y']] },
  ]))
  assert.equal(buf.readUInt32LE(0), 0x04034B50)
  assert.equal(buf.readUInt32LE(buf.length - 22), 0x06054B50)
  const files = readStoredZip(buf)
  for (const required of [
    '[Content_Types].xml', '_rels/.rels', 'xl/workbook.xml',
    'xl/_rels/workbook.xml.rels', 'xl/styles.xml',
    'xl/worksheets/sheet1.xml', 'xl/worksheets/sheet2.xml',
    'docProps/core.xml', 'docProps/app.xml',
  ]) {
    assert.ok(files.has(required), `缺少 ${required}`)
  }
  assert.ok(files.get('xl/workbook.xml').includes('name="技能倍率"'))
  assert.ok(files.get('xl/workbook.xml').includes('name="同名 (2)"'))
  const sheet1 = files.get('xl/worksheets/sheet1.xml')
  assert.ok(sheet1.includes('&lt;&amp;&quot;特殊&gt;'))
  assert.ok(sheet1.includes('<v>123</v>'))
  assert.ok(sheet1.includes('<v>4.5</v>'))
  assert.ok(files.get('xl/worksheets/sheet2.xml').includes('a\nb'))

  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'silvermoon-xlsx-'))
  try {
    const file = path.join(tmp, 'sample.xlsx')
    fs.writeFileSync(file, buf)
    assert.ok(fs.statSync(file).size > 1000)
    console.log(`  （样例：${file}）`)
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true })
  }
})

const failed = checks.filter(c => !c.pass)
console.log(`\n${checks.length - failed.length}/${checks.length} 通过`)
if (failed.length > 0) process.exitCode = 1
