import assert from 'node:assert/strict'
import {
  WEEK_LABELS,
  buildBirthdayIndex,
  buildMonthCells,
  birthdaysForCell,
  countBirthdaysByMonth,
  daysInMonth,
  formatBirthday,
  isLeapYear,
  normalizeBirthday,
  parseBirthday,
} from '../src/utils/birthdayCalendar.mjs'

let passed = 0
function check(name, fn) {
  fn()
  passed++
  console.log(`  ✓ ${name}`)
}

console.log('生日日历纯逻辑')

check('解析标准生日', () => {
  assert.deepEqual(parseBirthday('02-02'), { month: 2, day: 2 })
  assert.deepEqual(parseBirthday(' 2 - 9 '), { month: 2, day: 9 })
  assert.deepEqual(parseBirthday('12-31'), { month: 12, day: 31 })
})

check('兼容未补零的旧生日', () => {
  assert.deepEqual(parseBirthday('1-14'), { month: 1, day: 14 })
  assert.equal(normalizeBirthday('1-14'), '01-14')
  assert.equal(formatBirthday({ month: 2, day: 9 }), '02-09')
})

check('允许 02-29，拒绝非法日期', () => {
  assert.deepEqual(parseBirthday('02-29'), { month: 2, day: 29 })
  for (const raw of ['', null, undefined, '13-01', '00-10', '02-30', '04-31', '2026-02-02', '2/2', 'abc']) {
    assert.equal(parseBirthday(raw), null, `应拒绝 ${String(raw)}`)
  }
})

check('闰年与每月天数', () => {
  assert.equal(isLeapYear(2024), true)
  assert.equal(isLeapYear(2026), false)
  assert.equal(isLeapYear(1900), false)
  assert.equal(isLeapYear(2000), true)
  assert.equal(daysInMonth(2026, 2), 28)
  assert.equal(daysInMonth(2024, 2), 29)
  assert.equal(daysInMonth(2026, 4), 30)
  assert.equal(daysInMonth(2026, 13), 0)
})

check('月历周一开头且补齐整行', () => {
  assert.deepEqual(WEEK_LABELS, ['一', '二', '三', '四', '五', '六', '日'])
  const nov = buildMonthCells(2026, 11)
  assert.equal(nov.length % 7, 0)
  assert.ok(nov.length >= 35 && nov.length <= 42)
  // 2026-11-01 是周日，周一开头应空 6 格
  assert.equal(nov[6], 1)
  assert.equal(nov[35], 30)

  const feb = buildMonthCells(2026, 2)
  assert.equal(feb[6], 1)
  assert.equal(feb[33], 28)
  assert.equal(feb[34], null)

  const leapFeb = buildMonthCells(2024, 2)
  assert.equal(leapFeb[31], 29)
})

check('索引会补零、排序且不修改原对象', () => {
  const raw = [
    { id: 2, name_zh: '琳妮特', birthday: '2-2' },
    { id: 1, name_zh: '林尼', birthday: '02-02' },
    { id: 3, name_zh: '班尼特', birthday: '02-29' },
    { id: 4, name_zh: '无生日', birthday: '' },
  ]
  const index = buildBirthdayIndex(raw)
  assert.equal(index.size, 2)
  assert.deepEqual(index.get('02-02').map(c => c.name_zh), ['林尼', '琳妮特'])
  assert.equal(index.get('02-02')[0].birthday, '02-02')
  assert.equal(raw[0].birthday, '2-2')
})

check('平年把 02-29 顺延到 02-28', () => {
  const index = buildBirthdayIndex([
    { id: 1, name_zh: '班尼特', birthday: '02-29' },
  ])
  assert.deepEqual(birthdaysForCell(index, 2026, 2, 28).map(c => c.name_zh), ['班尼特'])
  assert.deepEqual(birthdaysForCell(index, 2024, 2, 28), [])
  assert.deepEqual(birthdaysForCell(index, 2024, 2, 29).map(c => c.name_zh), ['班尼特'])
  assert.deepEqual(birthdaysForCell(index, 2026, 2, 29), [])
})

check('按月统计包含闰日', () => {
  const index = buildBirthdayIndex([
    { id: 1, name_zh: 'A', birthday: '01-14' },
    { id: 2, name_zh: 'B', birthday: '02-29' },
    { id: 3, name_zh: 'C', birthday: '02-02' },
  ])
  const counts = countBirthdaysByMonth(index)
  assert.equal(counts.length, 12)
  assert.equal(counts[0], 1)
  assert.equal(counts[1], 2)
  assert.equal(counts.filter(Boolean).length, 2)
})

console.log(`\n${passed} 项通过`)
